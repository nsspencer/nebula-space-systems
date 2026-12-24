// A finite case plan and streaming reducer. The caller owns data binding,
// operator approval, execution and retaining the resulting typed report.
import {definitionOf,valuesFor,calculationKey,ensure} from './science-model.mjs';
import {scienceDigest,datasetPages} from './science-data.mjs';
import {cellQuality} from './report-chunks.mjs';
import {studySchema,adaptiveModes,designModes,studyModes} from './science-study-schema.mjs';
import {compileFunctions} from './workflow-expressions.mjs';
import {compileMetric,extendedScore} from './science-objective.mjs';
import {sampleDesign,sampleRows} from './science-sampling.mjs';
import {validateSolver,optimize} from './science-optimize.mjs';
import {studyDiagnostics} from './science-diagnostics.mjs';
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
function metric(d,item,i,functions,number=1){
  const label=i?'constraint '+i:'objective';
  const schema=i?studySchema.properties.constraints.items:studySchema.properties.objective;
  fields(item,schema,label);
  const {min,max,direction}=item;
  const binding=compileMetric(d,item,functions);
  if(i){
    const bounds=['min','max'].filter(k=>Object.hasOwn(item,k));
    check(bounds.length&&bounds.every(k=>Number.isFinite(item[k]))&&!(min>max),
      'Give '+label+' at least one finite bound. The minimum cannot exceed the maximum.');
  }else check(['min','max'].includes(direction),'Choose min or max for the objective.');
  return {id:i?'constraint'+i:number===1?'objective':'objective'+number,...binding,rule:structuredClone(item)};
}
function* enumerate(d,summary,signal,design,maxBytes){
  const rng=random(summary.seed),grid=summary.mode==='grid';
  const samples=design&&sampleRows(design,{signal,maxBytes});
  const axes=summary.variables.map(axis=>({...axis,integer:d.parameters.find(p=>p.id===axis.id).type==='integer'}));
  const defaults=summary.parameters;
  for(let row=0;row<summary.count;row++){
    signal?.throwIfAborted();
    let cursor=row;
    const parameters={...defaults};
    const unit=samples?.next().value;
    for(let j=axes.length-1;j>=0;j--){
      const {id,values,min,max,steps,integer}=axes[j];
      if(unit){
        const x=unit[j];
        parameters[id]=values?values[Math.min(values.length-1,Math.floor(x*values.length))]:
          integer?Math.min(max,min+Math.floor(x*(max-min+1))):interpolate(min,max,x);
      }else if(grid){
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

// The planner, reducer and Python broker each walk their own cursor. A new
// point becomes visible only once the previous measurement has been checked.
function adaptiveCases(summary,signal){
  const solver=optimize(summary),issued=[];
  let report;
  function advance(value){
    signal?.throwIfAborted();
    const next=solver.next(value);
    if(next.done){report=next.value;return}
    const parameters=Object.freeze({...summary.parameters,...next.value});
    issued.push(Object.freeze({id:'case'+(issued.length+1),parameters}));
  }
  advance();
  function* cases(){
    for(let i=0;i<summary.count;i++){
      if(i===issued.length&&report)return;
      check(i<issued.length,'Complete the previous measurement before requesting the next adaptive point.');
      yield issued[i];
    }
  }
  return {cases,feedback:advance,report:()=>report};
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
  check(studyModes.includes(spec.mode)&&Array.isArray(spec.variables)&&spec.variables.length,
    'Choose a supported design and vary at least one parameter.');
  const adaptive=adaptiveModes.includes(spec.mode);
  check(adaptive||!spec.solver,'Solver controls require an adaptive study.');
  check(!adaptive||!d.vectorBatch,'Adaptive feedback is sequential. Disable vector grouping for this study.');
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
    if(adaptive)check(!axis.values&&(byId.get(item.id).type??'number')==='number','Choose continuous intervals for optimization.');
    if(spec.mode==='centralComposite')check(!axis.values&&
      (byId.get(item.id).type!=='integer'||(axis.max-axis.min)%2===0),'A central composite factor requires a range with a representable midpoint.');
    if(grid)count*=axis.values?.length??axis.steps;
    variables.push(axis);
  }
  const design=designModes.includes(spec.mode)?sampleDesign(spec.mode,variables.length,count,seed):null;
  if(design){count=design.count;charge(design.bytes*(d.engine==='python'?1.5:1))}
  check(positive(count)&&(!grid||spec.count===undefined||spec.count===count),
    'Use a positive evaluation count. Grid counts must match the product of axis lengths.');
  check(spec.constraints===undefined||Array.isArray(spec.constraints),'Supply constraints as an array.');
  check(spec.additionalObjectives===undefined||Array.isArray(spec.additionalObjectives),'Supply extra objectives as an array.');
  const functions=compileFunctions(spec.functions);
  const objectives=[spec.objective,...(spec.additionalObjectives??[])];
  const metrics=objectives.map((rule,i)=>metric(d,rule,0,functions,i+1));
  for(const [i,rule] of (spec.constraints??[]).entries())metrics.push(metric(d,rule,i+1,functions));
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
  const solver=adaptive?validateSolver({...spec,parameters:defaults}):undefined;
  if(solver?.population)charge(2*Math.min(count,solver.population)*(192+40*variables.length));
  if(adaptive)charge(count*(128+64*d.parameters.length));
  if(spec.diagnostics||design||objectives.length>1||adaptive)charge(count*112);
  charge(count*bytesPerRow);
  const summary={version:1,analysis:d.id,key:calculationKey(d),mode:spec.mode,variables,count,seed,parameters:defaults,
    objective:metrics[0].rule,constraints:metrics.slice(objectives.length).map(m=>m.rule),estimatedBytes,
    ...(objectives.length>1&&{additionalObjectives:metrics.slice(1,objectives.length).map(m=>m.rule)}),
    ...(solver&&{solver}),...(design&&{design}),...(spec.functions&&{functions:structuredClone(spec.functions)}),
    ...(spec.diagnostics&&{diagnostics:true})};
  summary.digest=scienceDigest(summary);
  immutable(summary);
  const adaptivePlan=adaptive&&adaptiveCases(summary,signal);
  const cases=Object.freeze({[Symbol.iterator]:adaptivePlan?.cases??(()=>enumerate(d,summary,signal,design,maxBytes))});
  const plan=Object.freeze({cases,count,summary,...(adaptive&&{finished:()=>!!adaptivePlan.report()})});
  plans.set(plan,{d,metrics,columns,adaptivePlan,maxBytes,design});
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
async function readMetrics(result,metrics,signal,parameters,maxBytes){
  const pages=new Map(),values=[],series=new Map(),budget={used:0,limit:maxBytes};
  for(const metric of metrics){
    if(metric.rule.statistic||metric.rule.expression!==undefined){
      values.push(await extendedScore(result,metric,parameters,series,signal,budget));
      continue;
    }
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
export async function summarizeStudy(plan,results,{signal,progress,journal}={}){
  signal?.throwIfAborted();
  check(plans.has(plan),'Provide the study plan used for these cases.');
  const {d,metrics,columns,adaptivePlan,maxBytes,design}=plans.get(plan),{summary}=plan;
  const rows=[],quality=[],iterator=plan.cases[Symbol.iterator]();
  const minimize=summary.objective.direction==='min';
  let feasible=0,best=null,bestIndex=-1,source,last=performance.now();
  async function* combined(){
    if(journal)for await(const row of journal.prefix())yield {id:row.id,saved:row.values};
    for await(const result of results)yield result;
  }
  for await(const result of combined()){
    signal?.throwIfAborted();
    const expected=iterator.next().value;
    check(expected&&result?.id===expected.id,'Missing, duplicate or out-of-order study case. Expected '+(expected?.id??'end of study')+'.');
    if(result.run){
      const identity=verifyRun(result.run,plan,expected);
      source??=identity;
      ensure(identity===source,'The study inputs, seed or environment changed between cases.','STALE');
    }
    const values=journal&&rows.length<journal.offset?result.saved:await readMetrics(result,metrics,signal,expected.parameters,maxBytes),flags={};
    check(Array.isArray(values)&&values.length===metrics.length&&values.every(v=>v&&
      (v.status==='valid'?Number.isFinite(v.value):['missing','excluded'].includes(v.status)&&v.value===null)),
      'Invalid saved metric or quality flag.');
    let ok=true,violation=0;
    for(const [i,{value,status}] of values.entries()){
      const {id,rule}=metrics[i];
      if(status!=='valid'){flags[id]=status;ok=false;violation=Infinity}
      else for(const side of ['min','max']){
        const bound=rule[side];
        if(bound==null)continue;
        const delta=side==='min'?bound-value:value-bound;
        if(delta>0){ok=false;violation+=delta/Math.max(1,Math.abs(bound))}
      }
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
    if(adaptivePlan)adaptivePlan.feedback({value:score,feasible:ok,violation});
    if(journal&&!plan.finished?.())await journal.record(rows.length,expected.id,values);
    if(performance.now()-last>16){
      progress?.(rows.length/plan.count);
      if(globalThis.scheduler?.yield)await scheduler.yield();
      else await new Promise(resolve=>setTimeout(resolve,0));
      last=performance.now();
    }
    signal?.throwIfAborted();
  }
  check(adaptivePlan?plan.finished():rows.length===plan.count,'Study is incomplete. Received '+rows.length+' of '+plan.count+' cases.');
  if(best)rows[bestIndex][columns.length-1]=true;
  const metadata={study:summary,feasible,best,...(source&&{inputDigest:source})};
  const table={version:1,name:d.name+' · study',columns:structuredClone(columns),rows,quality,metadata};
  if(design||adaptivePlan||summary.diagnostics||summary.additionalObjectives){
    metadata.statistics=await studyDiagnostics(design,summary,rows,metrics,d,adaptivePlan?.report?.(),signal);
    if(summary.additionalObjectives)table.columns.push({id:'pareto',type:'boolean',unit:''});
  }
  progress?.(1);signal?.throwIfAborted();
  return {table,best,feasible,...(metadata.statistics&&{statistics:metadata.statistics})};
}
