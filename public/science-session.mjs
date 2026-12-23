// Shared Studio, SDK and MCP command handler. Only explicit commits can alter
// the project. A running job is disposable until its outputs have been checked.
import {deviceBudget} from './compute-queue.mjs';
import {definitionOf,ensure,freshScience,currentRuns,lookupDataset,outputFile,orderedDefinitions,
  putNamed,withRun,withDataset,withDefinition,valuesFor} from './science-model.mjs';
import {environmentFor,evaluateChain,freshness,substitute,validateBinding} from './science-execution.mjs';
import {requestScienceConsent} from './science-consent.mjs';
import {freezeDataset,restoreDataset,scriptAxes} from './science-data.mjs';

const MiB=1048576;
const accepted={
  list:[],environment:['definition'],inspect:['id','runId','job','output','includeAxes'],
  validate:['id','definition','parameters','study'],define:['definition'],
  capture:['id','dataset','job','name','columns','allowHistorical','kind','shape','axes'],
  run:['id','runId','parameters','output','study'],open:['id','runId','output','job','allowHistorical'],
  retain:['job','allowHistorical'],style:['id','settings'],remove:['id']
};
const info=file=>({name:file.table.name,kind:file.kind,shape:file.shape,bytes:file.bytes,rows:file.total,
  digest:file.sha256,columns:file.table.columns,time:file.table.time,epoch:file.table.epoch});
const evidence=run=>({id:run.id,analysis:run.analysis,created:run.created,parameters:run.parameters,outputs:run.outputs,
  elapsedMs:run.elapsedMs,digest:run.digest,validation:run.checks?.length?run.checks.every(c=>c.passed)?'checks-passed':'checks-failed':'unchecked',
  ...(run.study&&{study:run.study,best:run.best,feasible:run.feasible})});
function find(list,id){
  const item=list.find(d=>d.id===id);
  ensure(item,'Cannot find '+(id||'this item')+' in the current project.','MISSING_INPUT');
  return item;
}
function applies(model,run,keys){
  try{
    const relevant=currentRuns({...model,runs:[...model.runs,{...run,study:undefined}]},keys,run.analysis,run.parameters);
    return relevant.get(run.analysis)?.id===run.id;
  }catch{return false}
}
async function tableResult(job,file,run,output,maxBytes){
  const loaded=await restoreDataset(file,{signal:job.controller.signal,includeAxes:true,maxBytes});
  job.chunks=loaded.chunks;
  const {table,total}=loaded;
  if(run)table.run={...table.run,sourceType:'custom',analysis:run.analysis,runId:run.id,digest:run.digest,
    validation:evidence(run).validation,environment:run.environment.digest};
  return {kind:'table',table,total,selected:output??table.name,...(run&&{runId:run.id,analysis:run.analysis,
    checks:run.checks?.map(c=>({...c,name:c.output+'.'+c.column+'['+(c.row??0)+']',
      state:c.actual===null?'unavailable':c.passed?'pass':'fail',observed:c.actual,required:c.expected})),
    warnings:run.warnings,outputs:run.outputs})};
}
export async function executeScience(a,ctx){
  const {source,expected,guard,begin,signal,typedSource,checkRevision}=ctx;
  const model=source.science??freshScience();
  const keysFor=p=>freshness(request=>{ctx.validateRequest(request);return ctx.runKey(p,request)});
  const keys=keysFor(source);
  const {mode,id,runId}=a;
  for(const field of Object.keys(a))ensure(['mode','revision','commit','limits'].includes(field)||accepted[mode].includes(field),
    'The '+mode+' operation does not accept '+field+'.','INVALID_ARGUMENT');
  if(mode==='validate')ensure(!!id!==!!a.definition,'Validate one saved ID or one definition.');
  if(mode==='inspect')ensure([id,runId,a.job].filter(Boolean).length===1,'Inspect one definition, dataset, job or run.');
  const allowance=deviceBudget(ctx.computer).memoryMiB;
  const automaticMemory=a.limits?.memoryMiB==null;
  const memoryMiB=Math.min(a.limits?.memoryMiB??allowance,allowance);
  const bufferBytes=Math.floor(Math.min(memoryMiB/8,automaticMemory?ctx.computer.scratchMiB*2:Infinity)*MiB);
  const limits={automaticMemory,memoryMiB,bufferBytes,timeoutMs:a.limits?.timeoutMs??60000,outputBytes:a.limits?.outputBytes??Math.min(bufferBytes,8*MiB)};
  ensure(limits.outputBytes<=bufferBytes,'Output exceeds the available memory allowance.','MEMORY');
  async function apply(next,preview){
    guard();
    if(a.commit)await ctx.publish({...source,science:next},expected,signal);
    return {mode,preview,committed:!!a.commit};
  }
  if(a.revision!=null)checkRevision(a.revision);
  if(a.commit){
    ensure(['define','retain','capture','style','remove'].includes(mode),'Only edit operations can be committed.');
    ctx.check('write');checkRevision(a.revision);
  }
  if(mode==='list'){
    const current=currentRuns(model,keys);
    return {mode,definitions:model.definitions.map(d=>({id:d.id,name:d.name,engine:d.engine,inputs:d.inputs,
      outputs:d.outputs,parameters:d.parameters,current:current.get(d.id)?.id??null})),
      datasets:model.datasets.map(f=>({...info(model.files[f.digest]),...f})),runs:model.runs.map(evidence),views:model.views};
  }
  if(mode==='environment')return {mode,environment:environmentFor(a.definition?definitionOf(a.definition):{engine:'python',packages:['numpy','pandas','scipy']}),limits};
  if(mode==='inspect'){
    const inspectFile=(file,includeAxes)=>{
      const detail=info(file);
      if(includeAxes){
        const {axes}=scriptAxes(file,{signal,includeAxes:true,maxAxisBytes:limits.outputBytes});
        if(axes)detail.axes=axes;
      }
      return detail;
    };
    if(runId||a.job){
      const stage=a.job?typedSource(a.job,{allowHistorical:true}).job.science:null;
      const run=a.job?stage?.run:find(model.runs,runId);
      ensure(run,'Select a custom run or a completed custom analysis job.');
      const files=stage?.model.files??model.files;
      const axesFor=a.includeAxes&&(a.output??(run.outputs.length===1?run.outputs[0].id:null));
      if(a.includeAxes)ensure(run.outputs.some(o=>o.id===axesFor),'Select one output to inspect its coordinates.');
      return {mode,run,outputs:run.outputs.map(o=>({...inspectFile(files[o.digest],o.id===axesFor),id:o.id}))};
    }
    if(!a.includeAxes&&model.definitions.some(d=>d.id===id))return {mode,definition:find(model.definitions,id)};
    return {mode,dataset:inspectFile(lookupDataset(model,id),a.includeAxes)};
  }
  if(mode==='define'||mode==='validate'){
    const next=withDefinition(model,a.definition??find(model.definitions,id));
    const definition=find(next.definitions,a.definition?.id??id);
    const parameters=valuesFor(definition,a.parameters);
    for(const input of definition.inputs){
      if(input.request)ctx.validateRequest(input.request);
      if(input.dataset)validateBinding(input,lookupDataset(next,input.dataset));
      if(input.analysis){
        const output=find(find(next.definitions,input.analysis).outputs,input.output);
        if(output.columns)validateBinding(input,{table:output});
      }
    }
    if(definition.engine==='transform')ctx.validateTransform(substitute(definition.spec,parameters));
    const environment=definition.engine==='external'?{id:'external-sdk'}:environmentFor(definition);
    const preview={definition,environment,dependencies:orderedDefinitions(next,definition.id).map(d=>d.id)};
    if(a.study){
      const {planStudy}=await import('./science-study.mjs');
      preview.study=planStudy(definition,a.study,{signal,maxBytes:bufferBytes,parameters}).summary;
    }
    if(mode==='validate')return {mode,...preview};
    return apply(next,preview);
  }
  if(mode==='capture'){
    ensure(!!a.job!==!!a.dataset,'Capture one typed job or inline dataset.');
    let input=a.dataset;
    if(a.job){
      const {job,current}=typedSource(a.job,a);
      const {captureJob}=await import('./report-input.mjs');
      input=captureJob(job,current);
    }
    const file=await freezeDataset(input,{signal,maxBytes:bufferBytes,kind:a.kind,shape:a.shape,axes:a.axes,columns:a.columns});
    const next=withDataset(model,id,a.name??file.table.name??id,file);
    return apply(next,{id,...info(file)});
  }
  if(mode==='remove'){
    find(model.definitions,id);
    const next={...model,definitions:model.definitions.filter(d=>d.id!==id)};
    orderedDefinitions(next);
    return apply(next,{id,preservedRuns:model.runs.filter(r=>r.analysis===id).length});
  }
  if(mode==='style'){
    ensure(id&&a.settings,'Choose a view and its settings.');
    ctx.validateStyle(a.settings);
    const next={...model,views:model.views.slice()};
    putNamed(next.views,{id,settings:a.settings});
    return apply(next,{id,settings:a.settings});
  }
  if(mode==='retain'){
    const {job}=typedSource(a.job,a);
    ensure(job.science?.results?.length,'Choose a completed custom analysis.');
    return apply(job.science.results.reduce(withRun,model),{runs:job.science.results.map(x=>evidence(x.run))});
  }
  if(mode==='open'){
    ensure([id,a.job,runId].filter(Boolean).length===1,'Open one saved dataset, run or completed job.');
    const prior=a.job?typedSource(a.job,a).job:null;
    const stage=prior?.science;
    const run=runId?find(model.runs,runId):stage?.run;
    ensure(id||run,'Choose a completed custom job.');
    const output=a.output??run?.outputs[0].id;
    const file=id?lookupDataset(model,id):outputFile(stage?.model??model,run,output);
    const matches=p=>id?lookupDataset(p.science,id).contentSha256===file.contentSha256:
      prior?ctx.current(prior):!!p.science&&p.science.runs.some(r=>r.digest===run.digest)&&applies(p.science,run,keysFor(p));
    ensure(a.allowHistorical||matches(source),'The requested result is historical. Set allowHistorical to inspect it.','STALE');
    return begin('customTable',source,a,job=>tableResult(job,file,run,output,bufferBytes),undefined,{matches});
  }
  ensure(mode==='run','Unsupported custom operation.');
  const replay=runId?find(model.runs,runId):undefined;
  if((a.study||replay?.study)&&a.limits?.timeoutMs==null)limits.timeoutMs=600000;
  ensure(!replay||(!a.parameters&&!id&&!a.study),'Replay uses the original analysis and exact parameters.');
  ensure(!a.study||!a.parameters,'Set fixed parameters in the definition before a sweep.');
  const d=replay?.definition??find(model.definitions,id);
  valuesFor(d,a.parameters??replay?.parameters);
  environmentFor(d);
  return begin('custom',source,a,async job=>{
    const signal=job.controller.signal;
    const progress=(n,stage)=>{job.stage=stage;job.progress=n};
    const collect=async data=>{
      const chunks=[];let bytes=0;
      const summary=await ctx.worker(data,signal,msg=>{
        if(!msg.chunk)return;
        bytes+=msg.chunk.blob.size;
        ensure(bytes<=bufferBytes,'Input exceeds the available buffer. Select fewer columns or a shorter interval.','MEMORY');
        chunks.push(msg.chunk);
      });
      ensure(summary?.table,'This request produced no typed table. Choose a metric, report or grid for the input.');
      return {table:summary.table,total:summary.total,chunks};
    };
    const stage=await evaluateChain(model,d.id,{revision:expected,keys,signal,guard,progress,limits,replay,study:a.study??replay?.study,
      overrides:a.parameters,authorize:plan=>requestScienceConsent(plan,signal),
      request:request=>collect({type:'run',project:{...source,science:undefined},request,blockSize:2048}),
      transform:(sources,spec)=>{
        ctx.validateTransform(spec);
        return collect({type:'transform',sources,spec});
      }});
    const {run}=stage;
    const output=a.output??run.outputs[0].id;
    const result=await tableResult(job,outputFile(stage.model,run,output),run,output,bufferBytes);
    guard();signal.throwIfAborted();
    job.science=stage;
    job.matches=p=>applies(stage.results.reduce(withRun,p.science??freshScience()),run,keysFor(p));
    return result;
  },{memoryMiB,outputBytes:limits.outputBytes});
}
