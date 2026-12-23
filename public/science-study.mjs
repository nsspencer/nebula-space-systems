// A finite case plan and streaming reducer. The caller owns data binding,
// operator approval, execution and retaining the resulting typed report.
import {definitionOf,valuesFor,calculationKey,ensure} from './science-model.mjs';
import {scienceDigest,datasetPages} from './science-data.mjs';
import {cellQuality} from './report-chunks.mjs';
import {studySchema} from './science-study-schema.mjs';
export {studySchema};

const plans=new WeakMap(),defaultBudget=32*1024*1024;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const plain=v=>v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const check=(ok,reason)=>ensure(ok,reason,'INVALID_STUDY');
function fields(item,schema,label){
  check(plain(item)&&schema.required.every(k=>Object.hasOwn(item,k))&&
    Object.keys(item).every(k=>Object.hasOwn(schema.properties,k)),'Check the required and optional fields of '+label+'.');
}
function immutable(value){
  if(value&&typeof value==='object'){
    for(const item of Object.values(value))immutable(item);
    Object.freeze(value);
  }
  return value;
}

// Mulberry32. Start a fresh generator on each traversal so preview and replay
// cannot advance the case sequence. Discrete draws reject the short tail.
function random(seed){
  let state=seed;
  function draw(){
    state=(state+0x6d2b79f5)>>>0;
    let t=Math.imul(state^(state>>>15),state|1);
    t^=t+Math.imul(t^(t>>>7),t|61);
    return (t^(t>>>14))>>>0;
  }
  const bits53=()=>draw()*2097152+(draw()>>>11);
  return {
    fraction:()=>bits53()/2**53,
    index:n=>{
      const range=n<=2**32?2**32:2**53,cutoff=range-range%n;
      let value;
      do value=range===2**32?draw():bits53();while(value>=cutoff);
      return value%n;
    }
  };
}
function interpolate(min,max,f){
  if(f===0)return min;
  if(f===1)return max;
  return min<0&&max>0?min*(1-f)+max*f:min+(max-min)*f;
}
function variable(item,p,grid,charge){
  const {id,min,max,steps,values}=item;
  check(p,'Unknown study parameter '+String(id)+'.');
  const validate=x=>valuesFor({parameters:[p]},{[id]:x});
  if(Object.hasOwn(item,'values')){
    check(Object.keys(item).length===2&&Array.isArray(values)&&values.length,
      'Give '+id+' either a nonempty list of values or a numeric range.');
    const seen=new Set(),choices=[];
    for(const value of values){
      charge(80+(typeof value==='string'?2*value.length:0));
      validate(value);
      check(!seen.has(value),'Duplicate choice for '+id+'.');
      seen.add(value);
      choices.push(value);
    }
    return {id,values:choices};
  }
  check(!p.options&&['number','integer'].includes(p.type??'number'),'Use explicit choices for '+id+'.');
  check(Number.isFinite(min)&&Number.isFinite(max)&&min<max,'Supply increasing finite bounds for '+id+'.');
  validate(min);validate(max);
  check(grid?positive(steps)&&steps>=2:!Object.hasOwn(item,'steps'),
    'Grid ranges need at least two steps. Monte Carlo ranges use the study count.');
  if(p.type==='integer'){
    check(positive(max-min+1),'Reduce the integer range for '+id+'.');
    if(grid)check(positive((max-min)/(steps-1)),'The spacing of '+id+' must be a whole number.');
  }else if(grid){
    check(interpolate(min,max,1/(steps-1))>min&&interpolate(min,max,(steps-2)/(steps-1))<max,
      'Grid spacing cannot be resolved for '+id+'.');
  }
  return {id,min,max,...(grid&&{steps})};
}
function metric(d,item,i){
  const label=i?'constraint '+i:'objective';
  const schema=i?studySchema.properties.constraints.items:studySchema.properties.objective;
  fields(item,schema,label);
  const {output,column,min,max,direction}=item;
  const port=d.outputs.find(o=>o.id===output);
  const index=port?.columns?.findIndex(c=>c.id===column),c=port?.columns?.[index];
  check(c&&['number','scalar'].includes(c.type??'number')&&(!port.shape||port.shape.every(n=>n===1)),
    'Choose a declared numeric column of a single-row output for '+label+'.');
  if(i){
    const bounds=['min','max'].filter(k=>Object.hasOwn(item,k));
    check(bounds.length&&bounds.every(k=>Number.isFinite(item[k]))&&!(min>max),
      'Give '+label+' at least one finite bound. The minimum cannot exceed the maximum.');
  }else check(['min','max'].includes(direction),'Choose min or max for the objective.');
  return {id:i?'constraint'+i:'objective',port,index,c,rule:{...item}};
}
function* enumerate(d,summary,signal){
  const rng=random(summary.seed),grid=summary.mode==='grid';
  const axes=summary.variables.map(axis=>({...axis,integer:d.parameters.find(p=>p.id===axis.id).type==='integer'}));
  const defaults=summary.parameters;
  for(let row=0;row<summary.count;row++){
    signal?.throwIfAborted();
    let cursor=row;
    const parameters={...defaults};
    for(let j=axes.length-1;j>=0;j--){
      const {id,values,min,max,steps,integer}=axes[j];
      if(grid){
        const n=values?.length??steps,index=cursor%n;
        cursor=Math.floor(cursor/n);
        parameters[id]=values?values[index]:integer?min+index*((max-min)/(n-1)):interpolate(min,max,index/(n-1));
      }else{
        parameters[id]=values?values[rng.index(values.length)]:integer?min+rng.index(max-min+1):
          interpolate(min,max,rng.fraction());
      }
    }
    yield {id:'case'+(row+1),parameters:Object.freeze(parameters)};
  }
}
function reportColumns(d,metrics){
  return [{id:'case',name:'Case',type:'text',unit:''},
    ...d.parameters.map(p=>({id:'param_'+p.id,name:p.name??p.id,
      type:p.type==='string'?'text':p.type==='boolean'?'boolean':'number',
      unit:p.unit??(['string','boolean'].includes(p.type)?'':'1')})),
    ...metrics.map(({id,port,c})=>({id,name:id+' · '+port.id+'.'+c.id,type:'number',unit:c.unit,
      ...(c.frame!=null&&{frame:c.frame})})),
    {id:'feasible',type:'boolean',unit:''},{id:'optimum',type:'boolean',unit:''}];
}

export function planStudy(definition,spec,{signal,maxBytes=defaultBudget,parameters}={}){
  signal?.throwIfAborted();
  fields(spec,studySchema,'the study');
  const d=definitionOf(definition),grid=spec.mode==='grid',seed=spec.seed??d.seed;
  const defaults=valuesFor(d,parameters);
  check((grid||spec.mode==='monteCarlo')&&Array.isArray(spec.variables)&&spec.variables.length,
    'Choose grid or monteCarlo and vary at least one parameter.');
  check(Number.isInteger(seed)&&seed>=0&&seed<2**32&&spec.seed!==null,'Choose an unsigned 32-bit seed.');
  check(positive(maxBytes),'Supply a positive working byte allowance.');
  let estimatedBytes=0;
  function charge(amount){
    estimatedBytes+=amount;
    ensure(Number.isSafeInteger(estimatedBytes)&&estimatedBytes<=maxBytes,
      'Study summary needs approximately '+estimatedBytes+' bytes. Increase the working byte allowance or reduce the case count.','MEMORY');
  }
  const byId=new Map(d.parameters.map(p=>[p.id,p])),seen=new Set();
  const variables=[];
  let count=grid?1:spec.count;
  for(const item of spec.variables){
    signal?.throwIfAborted();
    fields(item,studySchema.properties.variables.items,'a study variable');
    check(!seen.has(item.id),'Vary each parameter only once.');
    seen.add(item.id);
    const axis=variable(item,byId.get(item.id),grid,charge);
    if(grid)count*=axis.values?.length??axis.steps;
    variables.push(axis);
  }
  check(positive(count)&&(spec.count===undefined||spec.count===count),
    'Use a positive, safe Monte Carlo trial count. Grid counts must match the product of axis lengths.');
  check(spec.constraints===undefined||Array.isArray(spec.constraints),'Supply constraints as an array.');
  const metrics=[metric(d,spec.objective,0)];
  for(const rule of spec.constraints??[])metrics.push(metric(d,rule,metrics.length));
  const columns=reportColumns(d,metrics);
  // The inline report is retained. Input files and per-case solver memory
  // belong to the execution budget. Do not allocate the Cartesian product.
  let bytesPerRow=512+64*columns.length;
  for(const p of d.parameters)if(p.type==='string'){
    const values=variables.find(v=>v.id===p.id)?.values??[defaults[p.id]];
    let longest=0;
    for(const s of values)longest=Math.max(longest,s.length);
    bytesPerRow+=longest*4;
  }
  charge(count*bytesPerRow);
  const summary={version:1,analysis:d.id,key:calculationKey(d),mode:spec.mode,variables,count,seed,parameters:defaults,
    objective:metrics[0].rule,constraints:metrics.slice(1).map(m=>m.rule),estimatedBytes};
  summary.digest=scienceDigest(summary);
  immutable(summary);
  const cases=Object.freeze({[Symbol.iterator]:()=>enumerate(d,summary,signal)});
  const plan=Object.freeze({cases,count,summary});
  plans.set(plan,{d,metrics,columns});
  return plan;
}

async function readScalarRow(port,value,signal){
  if(value?.contentSha256){
    check(value.total===1,'Choose a single-row output for '+port.id+'.');
    for await(const page of datasetPages(value,{signal}))
      return {columns:value.table.columns,row:page.rows[0],quality:page.quality[0]};
  }
  const {columns}=port;
  if(plain(value)){
    const {rows,quality}=value;
    check(Array.isArray(rows)&&rows.length===1&&Array.isArray(rows[0])&&rows[0].length===columns.length,
      'Return exactly one row matching the columns of '+port.id+'.');
    check(quality===undefined||Array.isArray(quality)&&quality.length===1&&
      (quality[0]==null||Array.isArray(quality[0])&&quality[0].length<=columns.length||
      plain(quality[0])&&Object.keys(quality[0]).every(id=>columns.some(c=>c.id===id))),
      'Quality must align with '+port.id+'.');
    return {columns,row:rows[0],quality:quality?.[0]};
  }
  check(columns.length===1&&(!Array.isArray(value)||value.length===1),'Return one scalar for '+port.id+'.');
  return {columns,row:[Array.isArray(value)?value[0]:value]};
}
function readMetric({columns,row,quality},{port,c}){
  const index=columns.findIndex(col=>col.id===c.id),actual=columns[index];
  check(actual&&['number','scalar'].includes(actual.type??'number')&&actual.unit===c.unit&&
    (actual.frame??null)===(c.frame??null),'Unexpected units, frame or type for '+port.id+'.'+c.id+'.');
  const value=row[index],field={...actual,index,qualityIndex:columns.findIndex(col=>col.id===actual.qualityColumn)};
  const status=cellQuality(row,quality,field)??(value===null?'missing':'valid');
  check(Number.isFinite(value)||value===null&&status!=='valid','Expected a finite scalar or missing value for '+port.id+'.'+c.id+'.');
  return {status,value:status==='valid'?value:null};
}
function verifyRun(run,plan,expected){
  const {digest,...evidence}=run;
  ensure(run.analysis===plan.summary.analysis&&run.key===plan.summary.key&&scienceDigest(evidence)===digest&&
    scienceDigest(run.parameters)===scienceDigest(expected.parameters),'Study run does not match '+expected.id+'.','STALE');
  return scienceDigest({inputs:run.inputs.map(({id,binding,digest})=>({id,binding:binding??digest})),
    environment:run.environment.digest,seed:run.seed});
}
async function readMetrics(result,metrics,signal){
  const pages=new Map(),values=[];
  for(const metric of metrics){
    const {port}=metric;
    if(!pages.has(port.id)){
      let value;
      if(result.run){
        const hash=result.run.outputs.find(o=>o.id===port.id)?.digest;
        value=result.files?.[hash];
        check(value&&value.sha256===hash,'Missing snapshot of '+port.id+'.');
      }else{
        check(plain(result.outputs)&&Object.hasOwn(result.outputs,port.id),'Missing case output '+port.id+'.');
        value=result.outputs[port.id];
      }
      pages.set(port.id,await readScalarRow(port,value,signal));
    }
    values.push(readMetric(pages.get(port.id),metric));
  }
  return values;
}

// Consume exactly one set of outputs per planned case. Keep only the typed
// metric rows. A missing score or constraint is never treated as a zero.
export async function summarizeStudy(plan,results,{signal,progress}={}){
  signal?.throwIfAborted();
  check(plans.has(plan),'Provide the study plan used for these cases.');
  const {d,metrics,columns}=plans.get(plan),{summary}=plan;
  const rows=[],quality=[],iterator=plan.cases[Symbol.iterator]();
  const minimize=summary.objective.direction==='min';
  let feasible=0,best=null,bestIndex=-1,source,last=performance.now();
  for await(const result of results){
    signal?.throwIfAborted();
    const expected=iterator.next().value;
    check(expected&&result?.id===expected.id,'Missing, duplicate or out-of-order study case. Expected '+(expected?.id??'end of study')+'.');
    if(result.run){
      const identity=verifyRun(result.run,plan,expected);
      source??=identity;
      ensure(identity===source,'The study inputs, seed or environment changed between cases.','STALE');
    }
    const values=await readMetrics(result,metrics,signal),flags={};
    let ok=true;
    for(const [i,{value,status}] of values.entries()){
      const {id,rule}=metrics[i];
      if(status!=='valid'){flags[id]=status;ok=false;}
      else if(rule.min!=null&&value<rule.min||rule.max!=null&&value>rule.max)ok=false;
    }
    const score=values[0].value;
    if(ok){
      feasible++;
      // Keep the first minimum or maximum on exact ties.
      if(!best||(minimize?score<best.value:score>best.value)){
        bestIndex=rows.length;
        best={id:expected.id,parameters:{...expected.parameters},value:score};
      }
    }
    rows.push([expected.id,...d.parameters.map(p=>expected.parameters[p.id]),...values.map(m=>m.value),ok,false]);
    quality.push(flags);
    if(performance.now()-last>16){
      progress?.(rows.length/plan.count);
      if(globalThis.scheduler?.yield)await scheduler.yield();
      else await new Promise(resolve=>setTimeout(resolve,0));
      last=performance.now();
    }
    signal?.throwIfAborted();
  }
  check(rows.length===plan.count,'Study is incomplete. Received '+rows.length+' of '+plan.count+' cases.');
  if(best)rows[bestIndex][columns.length-1]=true;
  const metadata={study:summary,feasible,best,...(source&&{inputDigest:source})};
  const table={version:1,name:d.name+' · study',columns:structuredClone(columns),rows,quality,metadata};
  progress?.(1);signal?.throwIfAborted();
  return {table,best,feasible};
}
