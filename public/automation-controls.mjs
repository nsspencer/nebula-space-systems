// Every reference check goes through the same terminable workers as the
// dashboard. A paired tab has no access to other tabs' histories or baselines.
import {budgetWorker} from './compute-settings.mjs';
import {defaults,settings,suites,presets,newRun,score,summarize,profileFile,importProfile} from './validation-store.mjs';
import {chunkFor} from './automation-reports.mjs';
import {revisionKey} from './run-manifest.mjs';

async function gmatPolicy(){
  const response=await fetch(new URL('gmat-policy.json',import.meta.url),{cache:'no-cache'});
  if(!response.ok)throw Error('Missing local GMAT reference policy.');
  return response.json();
}
export async function controlCatalog(){
  const {loadAnnual,defaultBudgets,sourceChecks}=await import('./annual-checks.mjs');
  const {controls}=await loadAnnual();
  return {defaults:defaults(),suites,presets,
    schedule:{auto:['off','open','repeat'],minutes:[5,10080],keep:[1,30],
      scope:'One explicit job. First run starts now. Repeat requires runs >= 2. Hidden tabs skip repeat intervals. No automatic restart on reconnect.'},
    gmat:await gmatPolicy(),annual:{
    budgets:defaultBudgets,sourceChecks,controls:controls.map(({id,name,scope,reference})=>
      ({id,name,scope,days:reference.rows.filter(r=>r.day>0).map(r=>r.day)}))}};
}
function launch(job,url,input,series){
  const signal=job.controller.signal;
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker=budgetWorker(url,'Check · '+job.input.mode,{workerMiB:96,final:m=>series?m.kind==='done':m.error||!!m.result});
    const done=(f,v)=>{
      signal.removeEventListener('abort',stop);
      worker.terminate();f(v);
    };
    const stop=()=>done(reject,signal.reason);
    signal.addEventListener('abort',stop,{once:true});
    worker.onerror=e=>done(reject,Error(e.message||'Reference worker failed.'));
    worker.onmessageerror=()=>done(reject,Error('Cannot read reference result.'));
    worker.onmessage=({data:m})=>{
      if(m.error)return done(reject,Error(m.error));
      if(!series){
        if(m.result)return done(resolve,m.result);
        if(typeof m.progress==='number')job.progress=m.progress;
        if(m.day!=null)job.stage='Day '+m.day;
        return;
      }
      if(m.kind==='source')series.sources=m.sources;
      if(m.kind==='progress')job.stage='Run '+(job.completed+1)+' of '+job.total+' · '+m.text;
      if(m.kind==='result'){
        series.rows.push(...m.rows);series.timings[m.suite]=m.ms;
        job.progress=(job.completed+Object.keys(series.timings).length/series.selected.length)/job.total;
      }
      if(m.kind==='error')series.errors.push({suite:m.suite,message:m.message});
      if(m.kind==='done')done(resolve,series);
    };
    try{worker.postMessage(input)}catch(e){done(reject,e)}
  });
}

// No dashboard controller, local storage or persistent alarm. The session job
// owns both the active worker and the next timer. Wait after the prior finish,
// so a slow suite never overlaps itself or causes catch-up work.
function nextInterval(job){
  const {signal}=job.controller,plan=job.validation;
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    let timer;
    function clear(){
      clearTimeout(timer);plan.nextUTC=null;
      signal.removeEventListener('abort',stop);
    }
    function stop(){clear();reject(signal.reason)}
    function schedule(){
      const delay=plan.config.minutes*60000;
      plan.nextUTC=Date.now()+delay;
      job.stage='Waiting for run '+(job.completed+1)+' of '+job.total+' · '+new Date(plan.nextUTC).toISOString();
      timer=setTimeout(()=>{
        if(document.hidden||document.getElementById('studio')?.hidden){
          plan.skipped++;schedule();return;
        }
        clear();resolve();
      },delay);
    }
    signal.addEventListener('abort',stop,{once:true});
    schedule();
  });
}

function retain(plan,run){
  run.ended=Date.now();run.elapsed=run.ended-run.started;
  const verdict=score(run,run.config,plan.baseline);
  run.status=verdict.status;run.compared=verdict.matched;
  run.rows.forEach((row,i)=>{
    const {status,threshold,initial,over,delta,allowance}=verdict.rows[i];
    row.original={status,threshold,initial,over,delta,allowance};
  });
  // The latest complete run holds the individual samples. Before dropping
  // older samples, keep their recorded thresholds, counts and verdicts.
  const complete=run.status!=='missing';
  if(complete){
    const i=plan.history.findIndex(previous=>previous.rows[0]?.points);
    if(i>=0)plan.history[i]=summarize(plan.history[i]);
  }
  plan.history.unshift(complete?run:summarize(run));
  plan.history.length=Math.min(plan.history.length,plan.config.keep);
}

async function validatePlan(job){
  const plan=job.validation,{signal}=job.controller;
  for(let i=0;i<plan.runs;i++){
    if(i)await nextInterval(job);
    signal.throwIfAborted();
    const run=newRun(plan.config,i?'Interval':'paired',plan.baseline);
    job.stage='Run '+(i+1)+' of '+plan.runs+' · Verifying frozen references';
    try{
      await launch(job,'/validation-worker.mjs',{selected:run.selected},run);
      signal.throwIfAborted();
    }catch(e){
      if(signal.aborted)run.cancelled=true;
      else run.errors.push({suite:'worker',message:e.message});
      throw e;
    }finally{retain(plan,run)}
    if(run.errors.length&&!run.rows.length)throw Error(run.errors.map(r=>r.message).join(' · '));
    plan.completed=job.completed=i+1;
    job.progress=job.completed/plan.runs;
  }
  job.stage=plan.completed===1?'Validation finished':'Finished '+plan.completed+' validation runs';
  return plan.history[0];
}

function page(rows,{offset=0,count=50}){
  const end=Math.min(offset+count,rows.length);
  return {offset,total:rows.length,next:end<rows.length?end:null,rows:structuredClone(rows.slice(offset,end))};
}
function history(owner,args){
  const {config,runs,completed,history,skipped,nextUTC}=owner.validation;
  const rows=history.map(r=>({runId:r.id,started:r.started,ended:r.ended,elapsed:r.elapsed,origin:r.origin,
    status:r.status,cancelled:!!r.cancelled,errors:r.errors,label:r.config.label,metrics:r.rows.length,
    checks:r.rows.reduce((n,row)=>n+row.count,0),compared:r.compared,baselineId:r.baselineId,
    samples:!!r.rows[0]?.points}));
  return {job:owner.id,state:owner.state,config:structuredClone(config),runs,completed,skipped,nextUTC,...page(rows,args)};
}

const validationKeys=['selected','limits','regress','allowancePct','label'];
const planKeys=[...validationKeys,'minutes','auto','keep'];
const optionsByMode={validation:validationKeys,plan:planKeys,profile:planKeys,record:['limits','regress','allowancePct'],
  gmat:['limits','frameLimits'],annual:['id','day','refine','maxStepSeconds','rtol','positionM','crossingMs','exactIgnition','source']};
const argsByMode={catalog:[],profile:['profile','options'],validation:['options','baseline','profile'],
  plan:['options','profile','baseline','runs'],record:['job','runId','options','baseline'],
  history:['job','offset','count'],samples:['job','runId','metric','offset','count'],gmat:['options'],annual:['options']};

export async function executeControls(a,{source,begin,lookup,completed,problem,signal,checkRevision,expected}){
  const {mode,options={}}=a;
  function invalid(path,message){throw problem('INVALID_ARGUMENT',message,path,'Review of_controls catalog and supply fields for the selected mode.')}
  for(const key of Object.keys(a))if(key!=='mode'&&!argsByMode[mode].includes(key))invalid(key,'This field is unavailable for '+mode+'.');
  for(const key of Object.keys(options))if(!optionsByMode[mode].includes(key))invalid('options.'+key,'This setting is unavailable for '+mode+'.');
  if(mode==='catalog')return controlCatalog();
  let record,plan;
  if(['history','record','samples'].includes(mode)){
    if(!a.job)invalid('job','Select a validation or plan job.');
    const owner=lookup(a.job);
    plan=owner.validation;
    if(!plan)invalid('job','Use a validation or plan job in this session.');
    if(mode==='history')return history(owner,a);
    if(!a.runId)invalid('runId','Choose a retained run from history.');
    record=plan.history.find(r=>r.id===a.runId);
    if(!record)throw problem('NO_RUN','This run is outside the retained history.','runId','Read history for this job.');
    if(mode==='samples'){
      const row=record.rows.find(r=>r.id===a.metric);
      if(!row)invalid('metric','Select a metric ID from this run.');
      if(!row.points)throw problem('NO_SAMPLES','Only the latest complete run retains samples.','runId','Use history to find a run with samples.');
      const data=page(row.points,a);
      return {...data,runId:record.id,reference:record.reference,metric:row.id,unit:row.unit,threshold:row.original.threshold,
        rows:data.rows.map(([sample,current,reference,absoluteError])=>({sample,current,reference,absoluteError}))};
    }
  }
  const baseline=a.baseline?completed(a.baseline).control:plan?.baseline;
  if(a.baseline&&(!baseline||baseline.status==='missing'))invalid('baseline','Select a complete validation record with all checks available.');
  let config;
  if(['profile','validation','plan','record'].includes(mode)){
    let base=record?{...record.config,auto:'off'}:defaults();
    if(a.profile){
      try{base=importProfile(JSON.stringify(a.profile))}
      catch(e){invalid('profile',e.message)}
    }
    try{config=settings({...base,...options})}
    catch(e){invalid('options',e.message)}
    if(mode==='profile')return JSON.parse(profileFile(config));
  }
  signal.throwIfAborted();checkRevision(expected);
  const fields={matches:()=>true};
  if(mode==='validation'||mode==='plan'){
    const runs=a.runs??1;
    if(config.auto==='repeat'?runs<2:runs!==1)invalid('runs','Use runs of at least 2 with repeat. Manual and open plans run once.');
    fields.validation={config,baseline,runs,completed:0,history:[],skipped:0,nextUTC:null};
    fields.total=runs;fields.stage='Starting validation';
  }
  return begin('control',source,a,j=>runControl(j,baseline,record,config),undefined,fields);
}

export async function runControl(job,baseline,record,config){
  const {mode,options={}}=job.input;
  let data;
  if(job.validation||record){
    const run=record??await validatePlan(job);
    job.control=summarize(run);
    const {rows,...result}=score(run,config,baseline);
    const {rows:raw,...info}=job.control;
    data={...info,...result,recordedStatus:run.status,activePolicy:config,comparisonId:baseline?.id??null,
      rows:rows.map(({points,...r})=>r)};
  }else if(mode==='gmat'){
    const policy=await gmatPolicy();
    for(const [input,known] of [[options.limits,policy.limits],[options.frameLimits,policy.orekitFrameLimits]])
      for(const [key,value] of Object.entries(input??{}))
        if(!Object.hasOwn(known,key)||!Number.isFinite(value)||value<0)throw Error('Invalid reference limit '+key+'.');
    data=await launch(job,'/gmat-worker.mjs',{policy,limits:options.limits,frameLimits:options.frameLimits});
  }else{
    data=await launch(job,'/annual-worker.mjs',options);
  }
  const {rows,...summary}=data;
  const keys=[...new Set(rows.flatMap(Object.keys))];
  const revision=revisionKey(JSON.stringify(job.input),JSON.stringify(rows));
  const columns=keys.map(id=>{
    const values=rows.map(r=>r[id]).filter(x=>x!=null);
    const type=values.every(v=>Number.isFinite(v))?'number':values.every(v=>typeof v==='boolean')?'boolean':'text';
    const byName=id.endsWith('Mps')?'m/s':id.endsWith('Ms')?'ms':id.endsWith('Kg')?'kg':id.endsWith('M')?'m':null;
    // Mixed-metric tables carry their unit per row. Never declare all
    // their dimensional residuals to be dimensionless.
    const unit=byName??(['count','index','over'].includes(id)?'1':null);
    return {id,type,unit:type==='number'?unit:''};
  });
  // Keep exact heterogeneous native objects in JSON pages. Only offer fields
  // with a consistent primitive type to the table designer.
  const scalar=columns.filter(c=>c.unit!=null&&rows.every(r=>r[c.id]==null||typeof r[c.id]===(c.type==='text'?'string':c.type)));
  const run={revision,source:mode,settings:config??options,reference:summary.reference};
  for(let i=0;i<rows.length;i+=256)job.chunks.push(chunkFor(rows.slice(i,i+256),i));
  return {kind:'reference',control:mode,total:rows.length,keys,summary,revision,
    ...(scalar.length&&{table:{columns:scalar,revision,run}})};
}

export async function precision(job,reference){
  const {mode:kind,job:source,...args}=job.input;
  const options={kind,...args};
  if(reference)options.recipe=reference.recipe;
  const project={...job.project,workspace:{...job.project.workspace,desk:undefined}};
  const data=await launch(job,'/studio-precision.mjs',{project,options,reference,compute:job.compute});
  job.precision=data;
  return precisionPage(job,data,'rows');
}
export async function precisionPage(job,data,table='rows'){
  const {rows,events,changes,cells,run,...summary}=data;
  const changesGrid=Array.isArray(changes?.columns)&&Array.isArray(changes.rows);
  if(changesGrid)summary.changeTotals=changes.totals;
  const available={rows,events,changes:changesGrid?changes.rows:changes,cells};
  const tables=Object.entries(available).filter(([,r])=>Array.isArray(r)).map(([id,r])=>({id,total:r.length}));
  if(!tables.some(r=>r.id===table))throw Error('Select an available precision table.');
  const values=available[table],keys=new Set();
  for(let i=0;i<values.length;i+=512){
    job.controller.signal.throwIfAborted();
    let block=values.slice(i,i+512);
    if(changesGrid&&table==='changes')block=block.map(row=>Object.fromEntries(changes.columns.map((name,k)=>[name,row[k]])));
    for(const row of block)for(const k of Object.keys(row))keys.add(k);
    job.chunks.push(chunkFor(block,i));
    if(i&&i%8192===0)await new Promise(resolve=>setTimeout(resolve,0));
  }
  return {kind:'precision',test:summary.kind,tables,section:table,total:values.length,keys:[...keys],summary,
    run:run&&{revision:run.revision,settings:run.settings,source:run.source,epoch:run.epoch,start:run.start,end:run.end}};
}
