// Lower the same bounded, side-effect-free expression grammar used by Workbench.
// No external module bytes, arbitrary imports, loops, linear memory or start function.
import {compileScalar,scalarMath} from './component-math.mjs';
const u=n=>n<128?[n]:[128|(n&127),...u(Math.floor(n/128))];
const block=a=>[...u(a.length),...a];
const str=s=>block([...new TextEncoder().encode(s)]);
const section=(n,a)=>[n,...block(a)];
const f64=0x7c;
const number=x=>{
  const b=new ArrayBuffer(8);
  new DataView(b).setFloat64(0,x,true);
  return [0x44,...new Uint8Array(b)];
};
const binary={'+':0xa0,'-':0xa1,'*':0xa2,'/':0xa3,'==':0x61,'!=':0x62,'<':0x63,'>':0x64,'<=':0x65,'>=':0x66};
const signature=n=>[0x60,...u(n),...Array(n).fill(f64),1,f64];
const modules=new Map();
function build(text,names){
  const args=[],imports=[],tree=[];
  const add=(op,...children)=>tree.push({op,children})-1;
  const root=compileScalar(text,names,{
    literal:x=>add(number(x)),
    variable:k=>{
      if(!args.includes(k))args.push(k);
      return add([0x20,...u(args.indexOf(k))]);
    },
    unary:(k,x)=>k==='+'?x:add([0x9a],x),
    binary:(k,a,b)=>add(k==='^'?'pow':binary[k]<0x80?[binary[k],0xb7]:[binary[k]],a,b),
    call:(k,children)=>add(k,...children)
  });
  // Scratch local retains the result. Reject non-finite intermediates even if
  // a later comparison or min() would otherwise turn them into a finite value.
  const idx=u(args.length);
  const guard=[0x22,...idx,0x99,...number(Number.MAX_VALUE),0x65,0x45,0x04,0x40,...number(NaN),0x0f,0x0b,0x20,...idx];
  const code=[1,1,f64],stack=[root];
  while(stack.length){
    const item=stack.pop();
    if(Array.isArray(item)){code.push(...item);continue;}
    const {op,children:c}=tree[item];
    if(op==='if'){
      stack.push([0x0b],c[2],[0x05],c[1],[...number(0),0x62,0x04,f64],c[0]);
    }else{
      if(c.length)stack.push(guard);
      if(typeof op==='string'){
        if(!imports.includes(op))imports.push(op);
        stack.push([0x10,...u(imports.indexOf(op))]);
      }else stack.push(op);
      for(let i=c.length-1;i>=0;i--)stack.push(c[i]);
    }
  }
  code.push(0x0b);
  const bytes=Uint8Array.from([0,97,115,109,1,0,0,0,
    ...section(1,[4,...signature(1),...signature(2),...signature(3),...signature(args.length)]),
    ...section(2,[...u(imports.length),...imports.flatMap(k=>[...str('math'),...str(k),0,scalarMath[k].length-1])]),
    ...section(3,[1,3]),...section(7,[1,...str('step'),0,...u(imports.length)]),
    ...section(10,[1,...block(code)])]);
  const {step}=new WebAssembly.Instance(new WebAssembly.Module(bytes),{math:scalarMath}).exports;
  return {size:bytes.length,run:values=>{
    const x=step(...args.map(k=>values[k]));
    return Number.isFinite(x)?x:null;
  }};
}
let total=0;
export function equation(text,names,engine){
  const fallback=compileScalar(text,names);
  if(engine==='js')return fallback;
  let cached;
  return values=>{
    if(!cached){
      cached=modules.get(text);
      if(!cached)try{
        cached=build(text,names);
        if(cached.size<=2**20){
          while(total+cached.size>2**20){
            const oldest=modules.keys().next().value;
            total-=modules.get(oldest).size;modules.delete(oldest);
          }
          modules.set(text,cached);total+=cached.size;
        }
      }catch(err){
        if(engine==='wasm')throw Error('WebAssembly controller unavailable: '+err.message);
        cached={run:fallback};
      }
    }
    return cached.run(values);
  };
}
