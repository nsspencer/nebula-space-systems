// Shared Studio, SDK and MCP command handler. Only explicit commits can alter
// the project. A running job is disposable until its outputs have been checked.
import {deviceBudget} from './compute-queue.mjs';
import {definitionOf,ensure,freshScience,currentRuns,lookupDataset,outputFile,orderedDefinitions,
  putNamed,withRun,withDataset,withDefinition,valuesFor,reclaimScience,scienceStorage,calculationKey} from './science-model.mjs';
import {environmentFor,evaluateChain,freshness,substitute,validateBinding} from './science-execution.mjs';
import {requestScienceConsent} from './science-consent.mjs';
import {freezeDataset,restoreDataset,scriptAxes,scienceDigest} from './science-data.mjs';
import {reviewCurrent,reviewRun,reviewSignature,verifyRun} from './science-validation.mjs';
import {rulesDigest} from './science-rules.mjs';
import {scienceGraph,assertScienceGraph} from './science-graph.mjs';
import {hasLinks,linkPlan,linkOutput,requestLinks,refreshChain,liveNode,detached,mergeStage} from './science-publish.mjs';
import {readCheckpoint,localStatus,discardCheckpoint} from './science-checkpoint.mjs';

const MiB=1048576;
let exchangeHandler;
const sharing=['id','runId','output','format','columns','includeAxes','includeCode','variable','objectId','name'];
const accepted={
  controllerPlan:['id'],controllerRun:['id'],controllerApply:['job'],
  figure:['id','runId','output','figure','columns','format','dataOnly','includeAxes'],
  disclosure:sharing,encode:[...sharing,'disclosure'],decode:['id','name','format','transfer','variable','arc'],
  batch:['edits'],patch:['id','changes'],plan:['id','edits','study','useDefaultStudy','parameters','testId','exampleId'],
  package:['id','definition','runId'],
  controls:[],verify:['runId'],
  code:['id','runId','definition','source','engine','against','otherId','otherRunId','cursor','highlight'],
  debug:['id','definition','debug','parameters'],show:['id','tab','line','datasetId','runId','output'],
  summary:['id','runId','output','columns'],compare:['id','runId','output','columns','otherId','otherRunId','otherOutput'],
  list:[],environment:['definition'],inspect:['id','runId','job','output','includeAxes'],
  validate:['id','definition','parameters','study','useDefaultStudy'],define:['definition'],reclaim:[],
  capture:['id','dataset','job','name','columns','allowHistorical','kind','shape','axes'],
  graph:['focus'],link:['id','name','runId','output','column','row','time','interpolation','gapSeconds'],
  detach:['id'],refresh:['id'],
  estimate:['id','definition','study','useDefaultStudy','parameters','testId','exampleId'],storage:[],purge:['id','all'],resume:['id'],
  run:['id','runId','parameters','output','study','useDefaultStudy','refresh','checkpointEvery','testId','exampleId'],open:['id','runId','output','job','allowHistorical'],
  retain:['job','allowHistorical'],style:['id','settings','figure'],remove:['id']
};
const info=file=>({name:file.table.name,kind:file.kind,shape:file.shape,bytes:file.bytes,rows:file.total,
  digest:file.sha256,columns:file.table.columns,time:file.table.time,epoch:file.table.epoch});
const evidence=run=>({id:run.id,analysis:run.analysis,created:run.created,parameters:run.parameters,outputs:run.outputs,
  elapsedMs:run.elapsedMs,digest:run.digest,validation:run.checks?.length?run.checks.every(c=>c.passed)?'checks-passed':'checks-failed':'unchecked',
  ...(run.study&&{study:run.study,best:run.best,feasible:run.feasible,...(run.statistics&&{statistics:run.statistics})})});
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
async function tableResult(job,file,run,output,maxBytes,review,store){
  const loaded=await restoreDataset(file,{signal:job.controller.signal,includeAxes:true,maxBytes,store});
  job.chunks=loaded.chunks;
  const {table,total}=loaded;
  if(run)table.run={...table.run,sourceType:'custom',analysis:run.analysis,runId:run.id,digest:run.digest,
    validation:review?.validation??evidence(run).validation,environment:run.environment.digest,
    failedDependencies:review?.failedDependencies??run.failedDependencies??[]};
  return {kind:'table',table,total,selected:output??table.name,...(run&&{runId:run.id,analysis:run.analysis,
    checks:(review?.checks??run.checks)?.map(c=>({...c,name:c.output+'.'+c.column+'['+(c.row??0)+']',
      state:c.actual===null?'unavailable':c.passed?'pass':'fail',observed:c.actual,required:c.expected})),
    warnings:[...new Set([...(run.warnings??[]).filter(w=>!review?.current||!String(w).startsWith('Failed upstream checks in ')),
      ...(review?.message&&(review.blocked||review.policy!=='allow')?[review.message]:[])])],outputs:run.outputs})};
}
function chainKey(project,id,keys,targetLink){
  const model=project.science;
  const plan=linkPlan(project,id,targetLink);
  const all=new Set([...plan.producers,id].flatMap(key=>orderedDefinitions(model,key)));
  return scienceDigest([[...plan.links],[...all].map(d=>[d.id,calculationKey(d),rulesDigest(d),d.failurePolicy??'warn',
    d.inputs.map(p=>p.request?keys.rawKey(p.request):p.dataset?lookupDataset(model,p.dataset).sha256:p.analysis)])]);
}
export async function executeScience(a,ctx){
  const {source,expected,guard,begin,signal,typedSource,checkRevision}=ctx;
  const model=source.science??freshScience();
  const keysFor=p=>({
    ...freshness(request=>{ctx.validateRequest(request);return ctx.runKey(p,request)}),
    rawKey:request=>ctx.runKey(p,request,true),
    linked:request=>!!requestLinks(p,request).length,
    requestFailures:request=>requestLinks(p,request).flatMap(n=>n.scienceLink.failedDependencies)
  });
  const keys=keysFor(source);
  const {mode,runId}=a;
  const local=async(fn,control=signal)=>{
    const {openScienceStore}=await import('./science-store.mjs');
    const store=await openScienceStore(source.id,{signal:control});
    try{return await fn(store)}finally{store.close()}
  };
  const checkpointIdentity=id=>scienceDigest([chainKey(source,id,keys),environmentFor(find(model.definitions,id)).digest]);
  const resume=mode==='resume'?await local(store=>readCheckpoint(store,a.id)):null;
  const targetLink=mode==='refresh'?liveNode(source,a.id):null;
  const id=resume?.analysis??targetLink?.scienceLink.analysis??a.id;
  const defaults=['run','validate','refresh','resume','estimate','debug'].includes(mode)?
    (a.definition??model.definitions.find(d=>d.id===id))?.defaults:null;
  if(a.useDefaultStudy&&mode!=='plan'){
    ensure(defaults?.study&&!a.study&&!runId,'Choose a definition with saved study settings and omit study and runId.');
    a={...a,study:defaults.study};
  }
  if(defaults?.limits)a={...a,limits:{...defaults.limits,...a.limits}};
  for(const field of Object.keys(a))ensure(['mode','revision','commit','limits'].includes(field)||accepted[mode].includes(field),
    'The '+mode+' operation does not accept '+field+'.','INVALID_ARGUMENT');
  if((a.testId||a.exampleId)&&mode!=='plan'){
    ensure(!!a.testId!==!!a.exampleId&&!a.parameters&&!a.study&&!runId,'Select one example or test instead of parameters, a study or a replay.');
    const d=a.definition?definitionOf(a.definition):find(model.definitions,id);
    const selection=find((a.testId?d.library?.tests:d.library?.examples)??[],a.testId??a.exampleId);
    a={...a,parameters:selection.parameters};
  }
  if(resume){
    ensure(resume.identity===checkpointIdentity(id),'The saved study no longer matches these inputs or this runtime.','STALE');
    a={...a,study:resume.study};
  }
  if(['validate','estimate'].includes(mode))ensure(!!id!==!!a.definition,'Choose one saved ID or one definition.');
  if(mode==='inspect')ensure([id,runId,a.job].filter(Boolean).length===1,'Inspect one definition, dataset, job or run.');
  const allowance=deviceBudget(ctx.computer).memoryMiB;
  const automaticMemory=a.limits?.memoryMiB==null;
  const memoryMiB=Math.min(a.limits?.memoryMiB??allowance,allowance);
  const bufferBytes=Math.floor(Math.min(memoryMiB/8,automaticMemory?ctx.computer.scratchMiB*2:Infinity)*MiB);
  const limits={automaticMemory,memoryMiB,bufferBytes,timeoutMs:a.limits?.timeoutMs??60000,outputBytes:a.limits?.outputBytes??Math.min(bufferBytes,8*MiB)};
  ensure(limits.outputBytes<=bufferBytes,'Output exceeds the available memory allowance.','MEMORY');
  async function apply(next,preview,lab){
    guard();
    ctx.draftApply?.({...source,science:next,...(lab&&{lab})});
    if(a.commit)await ctx.publish({...source,science:next,...(lab&&{lab})},expected,signal,{scienceOnly:!lab});
    return {mode,preview,committed:!!a.commit};
  }
  if(a.revision!=null)checkRevision(a.revision);
  if(a.commit){
    ensure(['define','retain','capture','style','remove','reclaim','link','detach','purge','patch','batch','decode','controllerApply'].includes(mode),'Only edit operations can be committed.');
    ctx.check('write');checkRevision(a.revision);
  }
  if(['controllerPlan','controllerRun','controllerApply'].includes(mode)){
    const {controllerAction}=await import('./behavior-python.mjs');
    guard();
    return controllerAction(a,ctx,apply);
  }
  if(['disclosure','encode','decode','figure'].includes(mode)){
    const exchange=exchangeHandler??=(await import('./science-exchange.mjs')).exchange;
    const result=await exchange(a,{...ctx,model,limits});
    guard();
    if(mode!=='decode')return result;
    // A transfer can be dropped while a worker reply is being delivered.
    ctx.transfers.uploaded(a.transfer,'science',signal);
    const {file}=result;
    return apply(withDataset(model,id,a.name??file.table.name??id,file),{id,...info(file),axes:file.axes?.map(x=>x.id)});
  }
  if(['code','debug','show'].includes(mode)){
    const {editorAction}=await import('./science-tools.mjs');
    return editorAction(a,ctx,limits,executeScience);
  }
  if(['plan','patch','batch'].includes(mode)){
    const {stageScience}=await import('./science-actions.mjs');
    const {project,preview,plan}=await stageScience(a,{source,expected,guard,validate:ctx.validateEdit,
      stage:async(source,args)=>{
        let staged;
        await executeScience(args,{...ctx,source,draftApply:p=>{staged=p}});
        return staged;
      },
      graphFor:async(source)=>(await executeScience({mode:'graph'},{...ctx,source})).graph,
      estimate:(source,id,options)=>executeScience({mode:'estimate',id,...options},{...ctx,source})
    });
    return plan?{mode,plan}:apply(project.science,preview,project.lab);
  }
  if(mode==='controls'){
    const {listControls}=await import('./science-controls.mjs');
    const controls=await listControls({signal,maxBytes:bufferBytes});
    guard();
    return {mode,controls};
  }
  if(mode==='verify'){
    const assessment=await verifyRun(model,find(model.runs,runId),keys,signal,bufferBytes);
    guard();
    return {mode,assessment};
  }
  if(mode==='package'){
    ensure([a.definition,id,runId].filter(Boolean).length===1,'Select a saved definition, a run or a proposed package.');
    let raw=a.definition??(id?find(model.definitions,id):find(model.runs,runId).definition);
    ensure(raw.library,'Choose an analysis with a package manifest.');
    if(a.definition&&!raw.library.lock){
      const {id,digest,python,packages}=environmentFor({...raw,packages:raw.packages??[],library:undefined});
      raw={...raw,library:{...raw.library,lock:{id,digest,...(python&&{python,packages})}}};
    }
    const definition=definitionOf(raw),digest=scienceDigest(definition);
    for(const t of definition.library.templates)ctx.validateStyle(t.settings);
    let warning;
    try{environmentFor(definition)}catch(e){warning=e.message}
    const history=[];
    for(const r of model.runs){
      if(r.definition.library?.id!==definition.library.id)continue;
      const hash=scienceDigest(r.definition);
      history.push({runId:r.id,created:r.created,version:r.definition.library.version,digest:hash,
        tests:[...new Set((r.checks??[]).map(c=>c.testId).filter(Boolean))],
        validation:evidence(r).validation,current:hash===digest});
    }
    guard();
    return {mode,package:{version:1,definition,digest,compatible:!warning,history,...(warning&&{warning})}};
  }
  if(mode==='summary'||mode==='compare'){
    const {summarizeOutput,compareOutputs}=await import('./science-summary.mjs');
    async function selected(id,runId,output){
      ensure(!!id!==!!runId,'Choose one dataset or one retained run.');
      if(id){
        ensure(!output,'Output selection requires a retained run.');
        const file=lookupDataset(model,id);
        return {file,ref:{id,digest:file.sha256}};
      }
      const run=find(model.runs,runId);
      output??=run.outputs[0].id;
      const file=outputFile(model,run,output);
      const {current,validation,blocked}=await reviewRun(model,run,keys,signal);
      return {file,ref:{runId,output,current,validation,blocked,digest:file.sha256}};
    }
    const left=await selected(id,runId,a.output),options={signal,maxBytes:bufferBytes,columns:a.columns};
    if(mode==='summary'){
      const summary=await summarizeOutput(left.file,options);
      guard();
      return {mode,summary:{...summary,source:left.ref}};
    }
    const right=await selected(a.otherId,a.otherRunId,a.otherOutput);
    const comparison=await compareOutputs(left.file,right.file,options);
    guard();
    return {mode,comparison:{...comparison,left:left.ref,right:right.ref}};
  }
  if(mode==='storage'||mode==='purge')return local(async store=>{
    const status=await localStatus(store,checkpointIdentity);
    guard();
    if(mode==='storage')return {mode,...status};
    ensure(!!a.all!==!!id,'Specify one checkpoint id or all:true.');
    const preview=id?find(status.checkpoints,id):status.storage;
    if(a.commit){
      if(id)await discardCheckpoint(store,id);
      else await store.clear();
    }
    return {mode,committed:!!a.commit,preview};
  });
  if(mode==='graph'){
    const current=currentRuns(model,keys),reviews=await reviewCurrent(model,current,signal,keys);
    return {mode,graph:scienceGraph(source,{keys,current,reviews,focus:a.focus})};
  }
  if(mode==='link'){
    const linked=await linkOutput(source,find(model.runs,runId),a,{signal,maxBytes:bufferBytes,keys});
    return apply(model,linked.preview,linked.project.lab);
  }
  if(mode==='detach'){
    const {scienceLink}=liveNode(source,id);
    return apply(model,{id,scienceLink},detached(source,id).lab);
  }
  if(mode==='list'){
    const current=currentRuns(model,keys);
    const reviews=await reviewCurrent(model,current,signal,keys);
    return {mode,storage:scienceStorage(model),definitions:model.definitions.map(d=>({id:d.id,name:d.name,engine:d.engine,inputs:d.inputs,
      failurePolicy:d.failurePolicy??'warn',...(d.defaults&&{defaults:d.defaults}),
      ...(d.library&&{library:{id:d.library.id,version:d.library.version,tests:d.library.tests.map(t=>t.id),examples:d.library.examples.map(t=>t.id)}}),
      outputs:d.outputs,parameters:d.parameters,current:current.get(d.id)?.id??null})),
      datasets:model.datasets.map(f=>({...info(model.files[f.digest]),...f})),runs:model.runs.map(run=>{
        const result=evidence(run),r=current.get(run.analysis)?.id===run.id&&reviews.get(run.analysis);
        return r?{...result,validation:r.validation,archivedValidation:r.archived,rechecked:r.rechecked,
          failedDependencies:r.failedDependencies,blocked:r.blocked}:result;
      }),views:model.views};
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
      const staged=stage?.project??source;
      const checked=stage?.model??model;
      return {mode,run,assessment:await reviewRun(checked,run,keysFor(staged),signal),
        outputs:run.outputs.map(o=>({...inspectFile(files[o.digest],o.id===axesFor),id:o.id}))};
    }
    if(!a.includeAxes&&model.definitions.some(d=>d.id===id))return {mode,definition:find(model.definitions,id)};
    return {mode,dataset:inspectFile(lookupDataset(model,id),a.includeAxes)};
  }
  if(mode==='define'||mode==='validate'||mode==='estimate'){
    const next=withDefinition(model,a.definition??find(model.definitions,id));
    if(hasLinks(source))assertScienceGraph({...source,science:next});
    const definition=find(next.definitions,a.definition?.id??id);
    for(const t of definition.library?.templates??[])ctx.validateStyle(t.settings);
    if(definition.rules?.some(r=>r.reference?.control)){
      const {controlIds}=await import('./science-controls.mjs');
      for(const r of definition.rules)if(r.reference?.control)ensure(controlIds.includes(r.reference.control),
        'Unknown built-in control '+r.reference.control+'. Choose one from controls.','INVALID_RULE');
    }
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
    const current=currentRuns(next,keys,definition.id,a.parameters);
    if(current.has(definition.id))preview.assessment=(await reviewCurrent(next,current,signal,keys)).get(definition.id);
    if(definition.defaults?.study&&mode==='define'){
      const {planStudy}=await import('./science-study.mjs');
      preview.study=planStudy(definition,definition.defaults.study,{signal,maxBytes:Number.MAX_SAFE_INTEGER}).summary;
    }
    if(a.study){
      const {planStudy}=await import('./science-study.mjs');
      preview.study=planStudy(definition,a.study,{signal,maxBytes:mode==='estimate'?Number.MAX_SAFE_INTEGER:bufferBytes,parameters}).summary;
    }
    if(mode==='estimate'){
      const {estimateExecution}=await import('./science-estimate.mjs');
      return {mode,...preview,estimate:estimateExecution(next,current,definition,parameters,environment,preview.study,limits)};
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
    const freeze=store=>freezeDataset(input,{signal,store,maxBytes:bufferBytes,kind:a.kind,shape:a.shape,axes:a.axes,columns:a.columns});
    const file=await (ctx.draftApply?freeze():local(freeze));
    const next=withDataset(model,id,a.name??file.table.name??id,file);
    return apply(next,{id,...info(file)});
  }
  if(mode==='reclaim'){
    // Report the exact pre-edit estimate to both preview and commit callers.
    return apply(reclaimScience(model),scienceStorage(model));
  }
  if(mode==='remove'){
    find(model.definitions,id);
    ensure(!source.lab?.nodes.some(n=>n.scienceLink?.analysis===id),'Detach live Workbench links before removing their producer.');
    const next={...model,definitions:model.definitions.filter(d=>d.id!==id)};
    orderedDefinitions(next);
    return apply(next,{id,preservedRuns:model.runs.filter(r=>r.analysis===id).length});
  }
  if(mode==='style'){
    if(a.figure===null){
      ensure(!a.settings&&id?.startsWith('figure/'),'Choose a saved figure style to remove.');
      find(model.views,id);
      return apply({...model,views:model.views.filter(v=>v.id!==id)},{id,removed:true});
    }
    if(a.figure){
      ensure(!a.settings&&id?.startsWith('figure/'),'Choose a figure style ID and omit settings.');
      const {validateFigure}=await import('./science-figures.mjs');
      const settings={figure:validateFigure(a.figure)};
      const next={...model,views:model.views.slice()};
      putNamed(next.views,{id,settings});
      return apply(next,{id,settings});
    }
    ensure(id&&a.settings,'Choose a view and its settings.');
    ctx.validateStyle(a.settings);
    const next={...model,views:model.views.slice()};
    putNamed(next.views,{id,settings:a.settings});
    return apply(next,{id,settings:a.settings});
  }
  if(mode==='retain'){
    const {job}=typedSource(a.job,a);
    ensure(job.science?.run,'Choose a completed custom analysis.');
    const stage=job.science;
    if(stage.changes?.size)ensure(ctx.current(job),'A live refresh can only be retained against current inputs.','STALE');
    const merged=mergeStage(source,stage);
    const runs=stage.results.map(x=>evidence(x.run));
    if(!runs.some(r=>r.id===stage.run.id))runs.push(evidence(stage.run));
    const result=await apply(merged.science,{runs,refreshed:[...(stage.changes?.keys()??[])]},merged.lab);
    if(result.committed&&stage.checkpoint)try{
      await local(store=>discardCheckpoint(store,stage.checkpoint));
    }catch{result.preview.warning='Run retained. Local checkpoint cleanup is pending.'}
    return result;
  }
  if(mode==='open'){
    ensure([id,a.job,runId].filter(Boolean).length===1,'Open one saved dataset, run or completed job.');
    const prior=a.job?typedSource(a.job,a).job:null;
    const stage=prior?.science;
    const run=runId?find(model.runs,runId):stage?.run;
    ensure(id||run,'Choose a completed custom job.');
    const output=a.output??run?.outputs[0].id;
    const file=id?lookupDataset(model,id):outputFile(stage?.model??model,run,output);
    const checked=stage?.model??model;
    const signature=run&&reviewSignature(checked,run.analysis);
    const matches=p=>id?lookupDataset(p.science,id).contentSha256===file.contentSha256:
      prior?ctx.current(prior):!!p.science&&p.science.runs.some(r=>r.digest===run.digest)&&
        reviewSignature(p.science,run.analysis)===signature&&applies(p.science,run,keysFor(p));
    ensure(a.allowHistorical||matches(source),'The requested result is historical. Set allowHistorical to inspect it.','STALE');
    return begin('customTable',source,a,job=>local(async store=>tableResult(job,file,run,output,bufferBytes,
      run&&await reviewRun(checked,run,stage?.project?keysFor(stage.project):keys,job.controller.signal),store),
      job.controller.signal),undefined,{matches});
  }
  ensure(mode==='run'||targetLink||resume,'Unsupported custom operation.');
  ensure(!a.checkpointEvery||a.study&&!a.refresh,'Choose an explicit study to checkpoint. Refresh live links before starting it.');
  ensure(!runId||!a.refresh,'A replay always uses its saved inputs.');
  const replay=runId?find(model.runs,runId):undefined;
  if((a.study||replay?.study)&&a.limits?.timeoutMs==null)limits.timeoutMs=600000;
  ensure(!replay||(!a.parameters&&!id&&!a.study),'Replay uses the original analysis and exact parameters.');
  ensure(!a.study||!a.parameters,'Set fixed parameters in the definition before a sweep.');
  const d=replay?.definition??find(model.definitions,id);
  const every=a.study&&!a.refresh?(a.checkpointEvery??defaults?.checkpointEvery):undefined;
  valuesFor(d,a.parameters??replay?.parameters);
  environmentFor(d);
  const identity=!replay&&chainKey(source,d.id,keys,targetLink?.id);
  let retainedIdentity;
  const unchanged=p=>{
    if(replay)return p.science?.runs.some(r=>r.digest===replay.digest);
    try{
      const next=chainKey(p,d.id,keysFor(p),targetLink?.id);
      return next===identity||next===retainedIdentity;
    }catch{return false}
  };
  return begin('custom',source,a,job=>local(async store=>{
    const signal=job.controller.signal;
    let last=source;
    const guard=()=>{
      signal.throwIfAborted();
      const p=ctx.jobProject();
      if(p===last)return;
      ensure(unchanged(p),'Analysis inputs, settings or validation changed while computing. Review the latest definition.','STALE');
      last=p;
    };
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
    let checkpoint;
    const context={revision:expected,keys,signal,guard,progress,limits,replay,store,study:a.study??replay?.study,
      resume,checkpointEvery:every,checkpointIdentity:(resume||every)?checkpointIdentity(id):null,
      checkpoint:key=>{checkpoint=key},
      overrides:a.parameters,authorize:plan=>requestScienceConsent(plan,signal),
      request:(request,p=source)=>collect({type:'run',project:hasLinks(p)?p:{...p,science:undefined},request,blockSize:2048}),
      transform:(sources,spec)=>{
        ctx.validateTransform(spec);
        return collect({type:'transform',sources,spec});
      }};
    const stage=targetLink||a.refresh?await refreshChain(source,d.id,{...context,keysFor,targetLink:targetLink?.id}):
      await evaluateChain(model,d.id,context);
    const {run}=stage;
    const output=a.output??targetLink?.scienceLink.output??run.outputs[0].id;
    const review=stage.project&&await reviewRun(stage.model,run,keysFor(stage.project),signal);
    const result=await tableResult(job,outputFile(stage.model,run,output),run,output,bufferBytes,review,store);
    guard();signal.throwIfAborted();
    if(stage.project)retainedIdentity=chainKey(stage.project,d.id,keysFor(stage.project),targetLink?.id);
    job.science=stage;
    if(checkpoint)stage.checkpoint=checkpoint;
    job.matches=p=>{
      if(!unchanged(p))return false;
      const merged=mergeStage(p,stage);
      return applies(merged.science,run,keysFor(merged));
    };
    return result;
  },job.controller.signal),{memoryMiB,outputBytes:limits.outputBytes});
}
