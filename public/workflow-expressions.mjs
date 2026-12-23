// A closed, JSON-only expression language. Only the arguments in the
// original document are interpreted. Fetched field values remain data.
import {compileScalar,formulaFunctions} from './component-math.mjs';

export const safeName=s=>typeof s==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(s)&&!unsafe.has(s);
const unsafe=new Set(['constructor','__proto__','prototype']);
export const plain=x=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
export function keys(obj,allowed,where){
  if(!plain(obj))throw Error(where+' must be an object.');
  for(const k of Object.keys(obj))if(!allowed.includes(k))throw Error(where+' has an unknown field "'+k+'".');
}
export function read(path,inputs){
  let v=inputs;
  for(const k of path.split('.')){
    if(!k||unsafe.has(k)||!v||typeof v!=='object'||!Object.hasOwn(v,k))
      throw Error('Cannot resolve '+path+'. Check the preceding response or parameter name.');
    v=v[k];
  }
  return v;
}

// Use the Workbench grammar, including its degree conventions. Workflow
// conditionals retain their stricter boolean tests and lazy branches.
const arity={...formulaFunctions,eq:2,ne:2,lt:2,le:2,gt:2,ge:2,not:1,and:2,or:2,
  add:2,sub:2,mul:2,div:2,sum:1,mean:1,length:1,at:2,isFinite:1,coalesce:2,get:2,
  map:2,filter:2,reduce:3,slice:3,concat:2,range:3};
const math=new Map();
for(const [name,count] of Object.entries(formulaFunctions)){
  if(['if','abs','min','max'].includes(name))continue;
  const params=['x','y','z'].slice(0,count);
  math.set(name,compileScalar(name+'('+params.join(',')+')',params));
}

export function compileFunctions(definitions={}){
  if(!plain(definitions)||Object.keys(definitions).length>64)throw Error('Provide up to 64 named workflow functions.');
  const functions=new Map();
  for(const [name,definition] of Object.entries(definitions)){
    if(!safeName(name))throw Error('Invalid workflow function name '+name);
    keys(definition,['params','value','formula'],'Function '+name);
    const {params,value,formula}=definition;
    if(!Array.isArray(params)||params.length>32||!params.every(safeName)||new Set(params).size!==params.length)
      throw Error('Function '+name+' needs up to 32 distinct parameter names.');
    if((value===undefined)===(formula===undefined))throw Error('Function '+name+' needs one value or formula.');
    functions.set(name,{params,value,formula,calls:new Set()});
  }
  // Validate every definition, including unused functions and untaken
  // branches. Only explicit arguments cross a function boundary.
  for(const [name,fn] of functions){
    try{
      if(fn.formula!==undefined){
        if(typeof fn.formula!=='string'||fn.formula.length>4096)throw Error('Use a formula up to 4096 characters.');
        if(/\bt\b/.test(fn.formula)&&!fn.params.includes('t'))throw Error('Pass t as an explicit parameter.');
        fn.scalar=compileScalar(fn.formula,fn.params.filter(p=>p!=='t'));
      }else transform(fn.value,path=>{
        if(!fn.params.includes(path.split('.')[0]))throw Error('Unknown function input '+path);
      },true,callee=>{if(callee)fn.calls.add(callee)},functions);
    }catch(e){throw Error('Function '+name+' · '+e.message)}
  }
  const active=new Set(),done=new Set();
  function visit(name){
    if(done.has(name))return;
    if(active.has(name))throw Error('Recursive workflow function '+name);
    active.add(name);
    for(const callee of functions.get(name).calls)visit(callee);
    active.delete(name);
    done.add(name);
  }
  for(const name of functions.keys())visit(name);
  return functions;
}
export function bool(v){
  if(typeof v!=='boolean')throw Error('Expected a boolean test.');
  return v;
}
function number(v){
  if(!Number.isFinite(v))throw Error('Expected a finite number.');
  return v;
}
function primitive(v){
  if(v!==null&&typeof v==='object')throw Error('Compare scalar fields rather than whole records.');
  return v;
}
function array(v){
  if(!Array.isArray(v))throw Error('Expected an array.');
  return v;
}
function evaluate(op,args,walk,spend){
  const a=walk(args[0]),b=()=>walk(args[1]);
  switch(op){
    case 'if':return bool(a)?b():walk(args[2]);
    case 'not':return !bool(a);
    case 'and':return bool(a)&&bool(b());
    case 'or':return bool(a)||bool(b());
    case 'eq':return primitive(a)===primitive(b());
    case 'ne':return primitive(a)!==primitive(b());
    case 'isFinite':return Number.isFinite(a);
    case 'coalesce':return a??b();
    case 'get':{
      const k=b();
      if((typeof k!=='string'&&!Number.isSafeInteger(k))||unsafe.has(k))throw Error('Invalid field name or index.');
      if(!plain(a)&&!Array.isArray(a))throw Error('Expected a record or array.');
      return Object.hasOwn(a,k)?a[k]:null;
    }
    case 'length':return array(a).length;
    case 'at':{
      const i=b();
      if(!Number.isSafeInteger(i)||i<0||i>=array(a).length)throw Error('Invalid array index.');
      return a[i];
    }
    case 'slice':{
      const start=b(),end=walk(args[2]);
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end))throw Error('Use integer slice bounds.');
      spend(array(a).length);
      return a.slice(start,end);
    }
    case 'concat':{
      const tail=array(b());
      spend(array(a).length+tail.length);
      return a.concat(tail);
    }
    case 'range':{
      const start=number(a),stop=number(b()),step=number(walk(args[2]));
      if(!step)throw Error('Use a nonzero range step.');
      const length=Math.max(0,Math.ceil((stop-start)/step));
      spend(length);
      const result=[];
      for(let i=0;i<length;i++){
        const sample=number(start+i*step);
        // Floating-point division can round the inferred count up by one.
        if(step>0?sample>=stop:sample<=stop)break;
        result.push(sample);
      }
      return result;
    }
    case 'sum':
    case 'mean':
      spend(array(a).length);
      return number(a.reduce((sum,n)=>sum+number(n),0)/(op==='mean'?a.length:1));
    case 'abs':return Math.abs(number(a));
  }
  const x=number(a),y=args.length>1?number(b()):undefined;
  switch(op){
    case 'lt':return x<y;
    case 'le':return x<=y;
    case 'gt':return x>y;
    case 'ge':return x>=y;
    case 'add':return number(x+y);
    case 'sub':return number(x-y);
    case 'mul':return number(x*y);
    case 'div':return number(x/y);
    case 'min':return Math.min(x,y);
    case 'max':return Math.max(x,y);
    default:return number(math.get(op)({x,y,z:args.length===3?number(walk(args[2])):undefined}));
  }
}

// References can cheaply duplicate the same object many times. Count its
// expanded JSON shape before handing a constructed result to a tool or MCP.
function checkOutput(value){
  let nodes=1_000_000,chars=8_000_000;
  function visit(v,depth){
    if(typeof v==='string')chars-=v.length;
    if(depth>96||--nodes<0||chars<0)throw Error('Workflow result too large or deeply nested. Use smaller pages.');
    if(v&&typeof v==='object'){
      if(Array.isArray(v))for(const item of v)visit(item,depth+1);
      else for(const key of Object.keys(v)){chars-=key.length;visit(v[key],depth+1)}
    }
  }
  visit(value,0);
}
export function transform(value,resolve,operators=false,checking=false,functions){
  let remaining=1_000_000,constructed=false;
  function spend(cost){
    if((remaining-=cost)<0)throw Error('Workflow expression budget exceeded. Use a smaller page or of_transform.');
  }
  function walk(v,lookup,depth){
    if(operators){
      if(depth>96)throw Error('Workflow expression nesting exceeds 96 levels.');
      spend(1);
    }
    const child=value=>walk(value,lookup,depth+1);
    if(Array.isArray(v))return v.map(child);
    if(v===null||typeof v==='string'||typeof v==='boolean'||Number.isFinite(v))return v;
    if(!plain(v))throw Error('Workflow values must be JSON.');
    if(lookup&&Object.hasOwn(v,'$ref')){
      keys(v,['$ref'],'Reference');
      const path=v.$ref;
      if(operators&&typeof path==='string')spend(Math.floor(path.length/16));
      if(typeof path!=='string'||!path||path.split('.').some(k=>!k||unsafe.has(k)))throw Error('Invalid reference '+String(path));
      return lookup(path);
    }
    if(operators&&Object.hasOwn(v,'$call')){
      keys(v,['$call','args'],'Function call');
      const {$call:name,args}=v,fn=functions?.get(name);
      if(!fn)throw Error('Unknown workflow function '+String(name));
      if(!Array.isArray(args)||args.length!==fn.params.length)throw Error('Function '+name+' expects '+fn.params.length+' arguments.');
      if(checking){args.forEach(child);checking(name);return}
      constructed=true;
      const inputs={};
      fn.params.forEach((p,i)=>{inputs[p]=child(args[i])});
      if(fn.scalar){
        spend(fn.formula.length);
        return fn.scalar(inputs);
      }
      return walk(fn.value,path=>read(path,inputs),depth+1);
    }
    if(operators&&Object.hasOwn(v,'$op')){
      keys(v,['$op','args'],'Expression');
      const {$op:op,args}=v;
      if(typeof op!=='string'||!Object.hasOwn(arity,op)||!Array.isArray(args)||args.length!==arity[op])
        throw Error('Unknown workflow operator or wrong argument count.');
      if(['map','filter','reduce'].includes(op)){
        const source=child(args[0]),reduce=op==='reduce',bindings={item:null,index:0};
        if(reduce)bindings.acc=child(args[1]);
        const nested=path=>{
          if(!Object.hasOwn(bindings,path.split('.')[0]))return lookup(path);
          if(!checking)return read(path,bindings);
        };
        const body=()=>walk(args.at(-1),nested,depth+1);
        if(checking){body();checking();return}
        constructed=true;
        spend(array(source).length);
        const out=[];
        for(const item of source){
          bindings.item=item;
          const value=body();
          if(reduce)bindings.acc=value;
          else if(op==='map')out.push(value);
          else if(bool(value))out.push(item);
          bindings.index++;
        }
        return reduce?bindings.acc:out;
      }
      // Check references in both branches without executing a conditional.
      if(checking){args.forEach(child);checking();return}
      if(['slice','concat','range'].includes(op))constructed=true;
      return evaluate(op,args,child,spend);
    }
    const obj={};
    for(const [k,item] of Object.entries(v)){
      if(unsafe.has(k))throw Error('Invalid key '+k);
      obj[k]=child(item);
    }
    return obj;
  }
  const output=walk(value,resolve,0);
  if(constructed)checkOutput(output);
  return output;
}
