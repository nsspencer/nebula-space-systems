// One execution path for Studio, workflow jobs and SDKs. The trusted caller
// resolves Workbench requests. A Python program receives only projected values.
import {newId,snapshot} from './scenario-contract.mjs';
import {calculationKey,currentRuns,ensure,lookupDataset,outputFile,valuesFor,withRun,orderedDefinitions} from './science-model.mjs';
import {scienceDigest,freezeDataset,restoreDataset,scriptDataset,scriptPages,datasetPageCount} from './science-data.mjs';
import {assessment,checksFor,inputAssessment,reviewCurrent} from './science-validation.mjs';
import {runPython,runPythonStream} from './science-python.mjs';
import {environmentFor} from './science-environment.mjs';
export {environmentFor,freshness} from './science-environment.mjs';
export function substitute(value,params){
  if(Array.isArray(value))return value.map(x=>substitute(x,params));
  if(!value||typeof value!=='object')return value;
  if(Object.hasOwn(value,'$parameter')){
    ensure(Object.keys(value).length===1&&Object.hasOwn(params,value.$parameter),'Invalid transform parameter.');
    return params[value.$parameter];
  }
  return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,substitute(v,params)]));
}
export function validateBinding(port,file){
  for(const name of port.columns??[])ensure(file.table.columns.some(c=>c.id===name),'Unknown input column '+port.id+'.'+name+'.');
  for(const field of ['units','frames'])for(const [id,value] of Object.entries(port[field]??{})){
    const c=file.table.columns.find(c=>c.id===id);
    ensure(c&&c[field==='units'?'unit':'frame']===value,'Expected '+value+' for '+port.id+'.'+id+'. Apply an explicit conversion first.');
  }
}
async function resolveInputs(model,d,ctx,replay){
  const {signal,current,request,limits}=ctx,files={},inputs=[],bound={};
  for(const port of d.inputs){
    signal.throwIfAborted();
    let file,binding;
    if(replay){
      const saved=replay.inputs.find(f=>f.id===port.id);
      file=model.files[saved.digest];binding=saved.binding;
    }else if(port.request){
      binding=ctx.keys.requestKey(port.request);
      if(!binding&&ctx.keys.linked?.(port.request))ensure(false,'Live input '+port.id+' is stale. Refresh its producer in Dependencies.','STALE_LINK');
      ensure(binding,'Cannot resolve Workbench input '+port.id+'.','MISSING_INPUT');
      file=await freezeDataset(await request(port.request),{signal,store:ctx.store,columns:port.columns,maxBytes:limits.bufferBytes});
    }else{
      file=port.dataset?lookupDataset(model,port.dataset):outputFile(model,current.get(port.analysis),port.output);
      binding=d.mode==='stream'?file.sha256:file.contentSha256;
      if(port.columns)file=await freezeDataset(file,{signal,store:ctx.store,columns:port.columns,maxBytes:limits.bufferBytes});
    }
    validateBinding(port,file);
    inputs.push({id:port.id,binding,digest:file.sha256});
    bound[port.id]=file;files[file.sha256]=file;
  }
  return {inputs,files,bound};
}
function shapeOf(data){
  if(!Array.isArray(data))return [];
  const tail=data.length?shapeOf(data[0]):[];
  for(const item of data)ensure(JSON.stringify(shapeOf(item))===JSON.stringify(tail),'Array output is ragged.');
  return [data.length,...tail];
}
function resultRows(o,value){
  if(value&&typeof value==='object'&&!Array.isArray(value)){
    ensure(Object.keys(value).every(k=>['rows','quality'].includes(k))&&Array.isArray(value.rows),'Use rows and optional quality for '+o.id);
    ensure(value.rows.every(r=>Array.isArray(r)&&r.length===o.columns.length),'Check row width in '+o.id);
    ensure(value.quality===undefined||Array.isArray(value.quality)&&value.quality.length===value.rows.length,'Check quality length in '+o.id);
    return value;
  }
  ensure(o.columns.length===1,'Return {rows: [...]} for multi-column output '+o.id);
  const shape=shapeOf(value);
  if(['array','matrix','grid'].includes(o.kind)&&shape.length>1&&o.shape)
    ensure(scienceDigest(shape)===scienceDigest(o.shape),'Output shape mismatch for '+o.id);
  return {rows:(Array.isArray(value)?value.flat(Infinity):[value]).map(v=>[v]),shape};
}
async function transform(d,bound,parameters,{signal,transform,limits,store,decoded}){
  const sources=[];
  let remaining=limits.bufferBytes;
  for(const [id,file] of Object.entries(bound)){
    const includeAxes=d.inputs.find(p=>p.id===id).includeAxes===true;
    const key=id+'|'+file.sha256+'|'+includeAxes;
    const input=decoded?.get(key)??await restoreDataset(file,{signal,store,maxBytes:remaining,includeAxes});
    decoded?.set(key,input);
    const extra=input.table.columns.length-file.table.columns.length;
    remaining-=file.bytes+file.total*extra*24;
    input.table.id=id;
    sources.push(input);
  }
  const result=await transform(sources,substitute(d.spec,parameters));
  const o=d.outputs[0];
  const frozen=await freezeDataset(result,{kind:o.kind,axes:o.axes,shape:o.shape,signal,store:decoded?undefined:store,
    maxBytes:Math.min(limits.bufferBytes,limits.outputBytes??Infinity)});
  if(o.columns)for(const c of o.columns){
    const actual=frozen.table.columns.find(field=>field.id===c.id);
    ensure(actual&&(!c.unit||c.unit===actual.unit)&&(!c.frame||actual.frame===c.frame)&&(!c.type||actual.type===c.type),
      'Transform output differs from declared column '+c.id);
  }
  return {[o.id]:frozen};
}
function checkReturn(d,outputs){
  ensure(outputs&&typeof outputs==='object'&&!Array.isArray(outputs)&&Object.keys(outputs).length===d.outputs.length&&
    d.outputs.every(o=>Object.hasOwn(outputs,o.id)),'Return exactly these outputs: '+d.outputs.map(o=>o.id).join(', '));
}
export async function python(d,bound,parameters,environment,ctx,diagnostics,study,publish){
  const {pythonInputEstimate,pythonMemoryPlan,pythonCases,vectorPage,binaryPageSink,checkRowExpansion}=
    await import('./science-memory.mjs');
  const {pythonSource,moduleFormat}=await import('./science-modules.mjs');
  const source=pythonSource(d);
  const {signal,limits,progress,authorize,store}=ctx,stream=d.mode==='stream';
  const selected=Object.entries(bound);
  ensure(!stream||selected.length===1,'A page transform accepts one aligned input. Join other clocks in Report Designer first.');
  const caseSize=stream?datasetPageCount(selected[0][1]):1;
  const cases=study?.count??1,offset=study?.offset??0;
  ensure(!study||Number.isSafeInteger(offset)&&offset>=0&&offset%(d.vectorBatch??1)===0&&
    study.summary.count===offset+cases,'Checkpoint is not on a complete group boundary.','STALE');
  const port=id=>d.inputs.find(p=>p.id===id);
  const projection=id=>({includeAxes:port(id).includeAxes===true,signal,store,maxAxisBytes:limits.bufferBytes});
  const inputs=selected.map(([id,file])=>pythonInputEstimate(port(id),file,projection(id)));
  const estimate=pythonMemoryPlan({definition:d,parameters,inputs,caseSize,cases,sweep:study?.summary,limits,signal});
  ensure(estimate.admissible,estimate.issues.join(' '),'PYTHON_MEMORY');
  const {count,inputBytes,hostBytes,capacityBytes}=estimate;
  const consent={definition:d,parameters,environment,inputs,count,caseSize,cases,offset,limits,inputBytes,estimate,
    ...(source!==d.source&&{program:{format:moduleFormat,digest:scienceDigest(source),source}}),
    ...(study&&{sweep:study.summary})};
  signal.throwIfAborted();ctx.guard();
  progress(.05,'Waiting for operator approval');
  ensure(typeof authorize==='function'&&await authorize(consent)===true,
    'The operator did not approve this Python execution.','DENIED');
  signal.throwIfAborted();ctx.guard();
  ensure(pythonSource(d)===source&&environmentFor(d).digest===environment.digest,
    'Reviewed source or environment changed before dispatch.','STALE');
  const args={source,parameters,packages:d.packages,seed:d.seed,hostBytes,capacityBytes,
    outputBytes:limits.outputBytes,timeoutMs:limits.timeoutMs,memoryMiB:limits.memoryMiB,
    automaticMemory:limits.automaticMemory};
  const approved=pythonCases(d,parameters,study);
  let expected;
  const hooks={signal,onProgress:(fraction,stage)=>progress(.1+.75*fraction,stage),
    authorize:plan=>{
      ctx.guard();
      if(plan.batchIndex%caseSize===0)expected=approved.next().value;
      return !!expected&&plan.count===count&&plan.caseSize===caseSize&&plan.source===source&&
        plan.seed===d.seed&&plan.environment.digest===environment.digest&&
        plan.estimate.budgetMiB===estimate.budgetMiB&&plan.estimate.capacityBytes===capacityBytes&&
        scienceDigest(plan.parameters)===scienceDigest(expected.parameters)&&
        Object.keys(plan.inputs).length===selected.length&&
        selected.every(([id,file],i)=>file.sha256===inputs[i].snapshot&&Object.hasOwn(plan.inputs,id));
    }};
  const sinks=new Map();
  let outputs={},used=0;
  async function processBatch(result,index){
    signal.throwIfAborted();ctx.guard();
    checkReturn(d,result.outputs);
    checkRowExpansion(d,result.outputs,estimate.rowBytes);
    if(result.log)diagnostics.log=(diagnostics.log+String(result.log)).slice(0,16384);
    diagnostics.warnings.push(...result.warnings.slice(0,Math.max(0,16-diagnostics.warnings.length)).map(s=>String(s).slice(0,512)));
    const last=(index+1)%caseSize===0;
    const grouped=d.vectorBatch&&study;
    for(const o of d.outputs){
      const raw=result.outputs[o.id];
      const page=d.vectorBatch?vectorPage(o,raw,expected.ids.length):resultRows(o,raw);
      const shape=o.shape??(!stream&&page.shape?.length>1?page.shape:undefined);
      const table={name:o.name??o.id,columns:o.columns,time:o.time,epoch:o.epoch};
      const options={kind:o.kind,shape,axes:o.axes,signal,store,maxBytes:limits.bufferBytes-used};
      let file;
      if(stream){
        if(!sinks.has(o.id))sinks.set(o.id,binaryPageSink(table,options));
        await sinks.get(o.id).write(page);
        if(!last)continue;
        file=await sinks.get(o.id).close();
        sinks.delete(o.id);
      }else if(grouped){
        // Validate every typed column once across the whole group before
        // handing any row to the summary reducer or the checkpoint writer.
        file=await freezeDataset({...table,...page},{signal,maxBytes:options.maxBytes});
      }else file=await freezeDataset({...table,rows:page.rows,quality:page.quality},options);
      used+=file.bytes;
      ensure(used<=limits.bufferBytes,'Combined binary results exceed the working allowance.','DATASET_BUDGET');
      outputs[o.id]=grouped?page:file;
    }
    if(study&&last){
      if(grouped){
        for(const [i,id] of expected.ids.entries()){
          signal.throwIfAborted();ctx.guard();
          const row=Object.fromEntries(Object.entries(outputs).map(([name,page])=>
            [name,{rows:[page.rows[i]],...(page.quality&&{quality:[page.quality[i]]})}]));
          await publish({id,outputs:row});
        }
      }else await publish({id:expected.id,outputs});
      outputs={};used=0;
    }
  }
  const data={};
  if(!stream)for(const [id,file] of selected)data[id]=await scriptDataset(file,projection(id));
  async function* batches(){
    for(const item of pythonCases(d,parameters,study)){
      signal.throwIfAborted();ctx.guard();
      if(!stream)yield {inputs:data,parameters:item.parameters};
      else{
        const [name,file]=selected[0];
        for await(const page of scriptPages(file,projection(name)))yield {inputs:{[name]:page},parameters:item.parameters};
      }
    }
  }
  try{
    if(stream||study)await runPythonStream(args,batches(),{...hooks,count,caseSize,onBatch:processBatch,converged:study?.finished});
    else{
      const packet=pythonCases(d,parameters).next().value;
      await processBatch(await runPython({...args,parameters:packet.parameters,inputs:data},hooks),0);
    }
    ensure(approved.next().done,'The approved Python plan changed.','STALE');
    if(!study)return outputs;
  }finally{
    await Promise.allSettled([...sinks.values()].map(s=>s.close()));
  }
}

async function studyResults(d,bound,parameters,environment,ctx,diagnostics,spec){
  const {signal,limits,progress}=ctx;
  const {planStudy,summarizeStudy}=await import('./science-study.mjs');
  const plan=planStudy(d,spec,{parameters,signal,maxBytes:limits.bufferBytes});
  const {studyJournal}=await import('./science-checkpoint.mjs');
  const journal=studyJournal(plan,d,bound,environment,spec,ctx);
  const remaining=journal?.remaining??plan;
  if(journal)ctx.checkpoint?.(journal.id);
  // Reduce each case before starting the next. Dropping the reader on any
  // validation error closes the writer and aborts the sequence at that case.
  async function* cases(){
    if(d.engine==='transform'){
      // Reuse the same verified Blob chunks for every case. Do not populate
      // the persistent page cache with disposable single-case outputs.
      const context={...ctx,decoded:new Map()};
      for(const item of remaining.cases){
        signal.throwIfAborted();ctx.guard();
        yield {id:item.id,outputs:await transform(d,bound,item.parameters,context)};
      }
      return;
    }
    const {readable,writable}=new TransformStream();
    const writer=writable.getWriter(),reader=readable.getReader();
    const publish=item=>new Promise((accept,reject)=>writer.write({item,accept,reject}).catch(reject));
    const run=python(d,bound,parameters,environment,ctx,diagnostics,remaining,publish)
      .then(()=>writer.close(),error=>writer.abort(error));
    let pending;
    try{
      for(;;){
        const step=await reader.read();
        if(step.done)return;
        pending=step.value;
        yield pending.item;
        pending.accept();
        pending=null;
      }
    }finally{
      pending?.reject(Error('Study stopped while validating a case.'));
      await reader.cancel().catch(()=>{});
      await run.catch(()=>{});
    }
  }
  const {table,best,feasible,statistics}=await summarizeStudy(plan,cases(),{signal,journal,
    progress:f=>{if(d.engine==='transform')progress(.1+.75*f,'Evaluating study cases')}});
  signal.throwIfAborted();ctx.guard();
  if(d.checks.length||d.library?.tests.length||d.rules?.length)diagnostics.warnings.push('Single-run validation checks do not apply to a study summary.');
  const study=await freezeDataset(table,{signal,store:ctx.store,maxBytes:Math.min(limits.bufferBytes,limits.outputBytes)});
  return {study,best,feasible,statistics};
}

export async function computeAnalysis(model,d,context){
  const {signal,progress,revision,overrides,replay}=context;
  const start=performance.now();
  const spec=replay?.study??context.study;
  ensure(!spec||!overrides,'Set fixed parameters in the definition before a study.');
  ensure(!replay||!context.study||replay.study&&scienceDigest(replay.study)===scienceDigest(context.study),
    'Replay must use the saved study plan.','STALE');
  const parameters=valuesFor(d,overrides??replay?.parameters);
  const environment=environmentFor(d);
  if(replay)ensure(environment.digest===replay.environment.digest,'This saved run requires a different runtime. Its results remain available.','ENVIRONMENT');
  progress(.01,'Resolving scientific inputs');
  const {inputs,files,bound}=await resolveInputs(model,d,context,replay);
  if(d.engine==='transform'&&context.limits.memoryMiB){
    const {nativeEstimate}=await import('./science-estimate.mjs');
    const estimate=nativeEstimate(Object.values(bound),context.limits);
    ensure(estimate.peakBytes<=estimate.limitBytes,
      'Expanded transform inputs and outputs need approximately '+Math.ceil(estimate.peakBytes/1048576)+' MiB. Reduce columns or raise the memory budget.','MEMORY');
  }
  const diagnostics={log:'',warnings:[]};
  const dependency=context.dependency;
  if(dependency?.message&&dependency.policy==='warn')diagnostics.warnings.push(dependency.message);
  const results=spec?await studyResults(d,bound,parameters,environment,context,diagnostics,spec):
    d.engine==='transform'?await transform(d,bound,parameters,context):
    await python(d,bound,parameters,environment,context,diagnostics);
  signal.throwIfAborted();context.guard();
  const outputs=(spec?[{id:'study'}]:d.outputs).map(o=>{
    const file=results[o.id];
    files[file.sha256]=file;
    return {id:o.id,digest:file.sha256};
  });
  progress(.94,'Checking output requirements');
  const checks=spec?[]:await checksFor(d,outputs,files,signal,parameters,model.files,context.limits.bufferBytes);
  const run=snapshot({id:'run-'+newId(),analysis:d.id,definition:d,key:calculationKey(d),environment,
    created:Date.now(),inputs,outputs,parameters,checks,...diagnostics,elapsedMs:Math.round(performance.now()-start),
    ...(dependency?.failedDependencies.length&&{failedDependencies:dependency.failedDependencies}),
    ...(spec&&{study:spec,best:results.best,feasible:results.feasible}),
    ...(results.statistics&&spec&&{statistics:results.statistics}),
    seed:d.seed,sourceRevision:revision,...(replay&&{replayOf:replay.id})});
  run.digest=scienceDigest(run);
  return {run,files};
}

// A saved upstream result is used only if its complete calculation key still matches.
// Stage all new runs privately until the operator commits the complete chain.
export async function evaluateChain(model,id,ctx){
  const prior=ctx.replay?new Map():currentRuns(model,ctx.keys,id);
  const pending=ctx.replay?[ctx.replay.definition]:orderedDefinitions(model,id).filter(d=>d.id===id||!prior.has(d.id));
  const results=[],current=new Map(prior);
  const reviews=await reviewCurrent(model,current,ctx.signal,ctx.keys);
  for(const [index,d] of pending.entries()){
    ctx.guard();
    const dependency=inputAssessment(d,reviews,ctx.keys);
    ensure(!dependency.blocked,dependency.message+' Review the evidence or change the downstream policy.','UPSTREAM_VALIDATION');
    const stage=await computeAnalysis(model,d,{...ctx,current,dependency,overrides:d.id===id?ctx.overrides:undefined,study:d.id===id?ctx.study:undefined,
      progress:(f,label)=>ctx.progress((index+f)/pending.length,d.name+' · '+label)});
    results.push(stage);current.set(d.id,stage.run);model=withRun(model,stage);
    reviews.set(d.id,await assessment(d,stage.run,model.files,reviews,ctx.signal,ctx.keys));
  }
  return {results,model,run:results.at(-1).run};
}
