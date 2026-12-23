// One execution path for Studio, workflow jobs and SDKs. The trusted caller
// resolves Workbench requests. A Python program receives only projected values.
import {newId,snapshot} from './scenario-contract.mjs';
import {calculationKey,currentRuns,ensure,lookupDataset,outputFile,valuesFor,withRun,orderedDefinitions} from './science-model.mjs';
import {scienceDigest,freezeDataset,datasetPages,restoreDataset,scriptDataset,scriptPages,datasetPageCount,scriptAxes} from './science-data.mjs';
import {scienceEnvironment,runPython,runPythonStream} from './science-python.mjs';

const native={id:'report-transform-v1',digest:scienceDigest('report-transform-v1')};
export function environmentFor(d){
  if(d.engine==='transform')return native;
  if(d.engine==='python')return scienceEnvironment(d.packages);
  throw Object.assign(Error('External definitions run only through the authorized local SDK.'),{code:'EXTERNAL_REQUIRED'});
}
export function freshness(key){
  return {requestKey:r=>{
    const k=key(r);
    return k?scienceDigest(k):null;
  },environmentKey:d=>{
    try{return environmentFor(d).digest}catch{return null}
  }};
}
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
      ensure(binding,'Cannot resolve Workbench input '+port.id+'.','MISSING_INPUT');
      file=await freezeDataset(await request(port.request),{signal,columns:port.columns,maxBytes:limits.bufferBytes});
    }else{
      file=port.dataset?lookupDataset(model,port.dataset):outputFile(model,current.get(port.analysis),port.output);
      binding=d.mode==='stream'?file.sha256:file.contentSha256;
      if(port.columns)file=await freezeDataset(file,{signal,columns:port.columns,maxBytes:limits.bufferBytes});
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
async function checksFor(d,outputs,files,signal){
  const checks=[];
  for(const c of d.checks){
    const file=files[outputs.find(o=>o.id===c.output).digest];
    const col=file.table.columns.findIndex(f=>f.id===c.column),row=c.row??0;
    ensure(col>=0&&row<file.total,'Missing validation cell '+c.output+'.'+c.column+' at '+row);
    let actual=null;
    for await(const page of datasetPages(file,{signal})){
      const i=row-page.offset;
      if(i<0||i>=page.rows.length)continue;
      const q=page.quality[i]?.[c.column];
      if(q!=='missing'&&q!=='excluded')actual=page.rows[i][col];
      break;
    }
    const tolerance=(c.atol??0)+(c.rtol??0)*Math.abs(c.expected);
    checks.push({...c,actual,passed:Number.isFinite(actual)&&Math.abs(actual-c.expected)<=tolerance});
  }
  return checks;
}
async function transform(d,bound,parameters,{signal,transform,limits}){
  const sources=[];
  let remaining=limits.bufferBytes;
  for(const [id,file] of Object.entries(bound)){
    const includeAxes=d.inputs.find(p=>p.id===id).includeAxes===true;
    const input=await restoreDataset(file,{signal,maxBytes:remaining,includeAxes});
    const extra=input.table.columns.length-file.table.columns.length;
    remaining-=file.bytes+file.total*extra*24;
    input.table.id=id;
    sources.push(input);
  }
  const result=await transform(sources,substitute(d.spec,parameters));
  const o=d.outputs[0];
  const frozen=await freezeDataset(result,{kind:o.kind,axes:o.axes,shape:o.shape,signal,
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
async function python(d,bound,parameters,environment,ctx,diagnostics,study,publish){
  const {signal,limits,progress,authorize}=ctx,stream=d.mode==='stream';
  const selected=Object.entries(bound);
  ensure(!stream||selected.length===1,'A page transform accepts one aligned input. Join other clocks in Report Designer first.');
  const caseSize=stream?datasetPageCount(selected[0][1]):1;
  const count=caseSize*(study?.count??1);
  ensure(caseSize>0&&Number.isSafeInteger(count),'Empty input stream or invalid study size.');
  const projection=id=>({includeAxes:d.inputs.find(p=>p.id===id).includeAxes===true,signal,maxAxisBytes:limits.bufferBytes});
  const inputs=selected.map(([id,file])=>{
    const {axes,bytes}=scriptAxes(file,projection(id));
    return {id,rows:file.total,bytes:file.bytes,digest:file.contentSha256,snapshot:file.sha256,
      axisBytes:bytes,...(axes&&{axes:axes.map(a=>a.id)}),
      columns:file.table.columns.map(({id,type,unit,frame})=>({id,type,unit,frame}))};
  });
  const inputBytes=stream?inputs[0].axisBytes+selected[0][1].pages.reduce((n,p)=>Math.max(n,p.bytes),0):inputs.reduce((n,p)=>n+p.bytes+p.axisBytes,0);
  ensure(inputBytes<=limits.bufferBytes,'Selected inputs exceed the batch allowance. Use streaming or reduce selected columns.','MEMORY');
  const consent={definition:d,parameters,environment,inputs,count,limits,inputBytes,...(study&&{sweep:study.summary})};
  progress(.05,'Waiting for operator approval');
  ensure(await authorize(consent)===true,'The operator did not approve this Python execution.','DENIED');
  signal.throwIfAborted();ctx.guard();
  const args={source:d.source,parameters,packages:d.packages,seed:d.seed,
    outputBytes:limits.outputBytes,timeoutMs:limits.timeoutMs,memoryMiB:limits.memoryMiB,
    automaticMemory:limits.automaticMemory};
  // Compare each transfer to a separate deterministic walk through the same
  // approved plan. Only the declared input projection ever reaches the worker.
  const approved=study?.cases[Symbol.iterator]();
  let expected;
  const hooks={signal,onProgress:(fraction,stage)=>progress(.1+.75*fraction,stage),
    authorize:plan=>{
      ctx.guard();
      if(plan.batchIndex%caseSize===0)expected=approved?approved.next().value:{parameters};
      return expected&&plan.count===count&&plan.caseSize===caseSize&&plan.source===d.source&&
        plan.seed===d.seed&&plan.environment.digest===environment.digest&&
        scienceDigest(plan.parameters)===scienceDigest(expected.parameters)&&
        selected.every(([id,file],i)=>file.sha256===inputs[i].snapshot&&Object.hasOwn(plan.inputs,id));
    }};
  const empty=()=>Object.fromEntries(d.outputs.map(o=>[o.id,[]]));
  let returns=empty();
  async function snapshots(){
    const outputs={};
    for(const o of d.outputs){
      const pages=returns[o.id],detected=pages[0]?.shape;
      const shape=o.shape??(!stream&&detected?.length>1?detected:undefined);
      const table={name:o.name??o.id,columns:o.columns,time:o.time,epoch:o.epoch};
      outputs[o.id]=await freezeDataset({...table,pages},{kind:o.kind,shape,axes:o.axes,signal,maxBytes:limits.bufferBytes});
    }
    return outputs;
  }
  async function processBatch(result,index){
    signal.throwIfAborted();
    ctx.guard();
    checkReturn(d,result.outputs);
    if(result.log)diagnostics.log=(diagnostics.log+String(result.log)).slice(0,16384);
    diagnostics.warnings.push(...result.warnings.slice(0,16-diagnostics.warnings.length).map(s=>String(s).slice(0,512)));
    for(const o of d.outputs)returns[o.id].push(resultRows(o,result.outputs[o.id]));
    if(study&&(index+1)%caseSize===0){
      const outputs=await snapshots();
      returns=empty();
      await publish({id:expected.id,outputs});
    }
  }
  const data={};
  if(!stream)for(const [id,file] of selected)data[id]=await scriptDataset(file,projection(id));
  if(stream||study){
    async function* batches(){
      for(const item of study?.cases??[{parameters}]){
        signal.throwIfAborted();ctx.guard();
        if(!stream)yield {inputs:data,parameters:item.parameters};
        else{
          const [name,file]=selected[0];
          for await(const page of scriptPages(file,projection(name)))yield {inputs:{[name]:page},parameters:item.parameters};
        }
      }
    }
    await runPythonStream(args,batches(),{...hooks,count,caseSize,onBatch:processBatch});
  }else await processBatch(await runPython({...args,inputs:data},hooks),0);
  if(!study)return snapshots();
}

async function studyResults(d,bound,parameters,environment,ctx,diagnostics,spec){
  const {signal,limits,progress}=ctx;
  const {planStudy,summarizeStudy}=await import('./science-study.mjs');
  const plan=planStudy(d,spec,{parameters,signal,maxBytes:limits.bufferBytes});
  // Reduce each case before starting the next. Dropping the reader on any
  // validation error closes the writer and aborts the sequence at that case.
  async function* cases(){
    if(d.engine==='transform'){
      for(const item of plan.cases){
        signal.throwIfAborted();ctx.guard();
        yield {id:item.id,outputs:await transform(d,bound,item.parameters,ctx)};
      }
      return;
    }
    const {readable,writable}=new TransformStream();
    const writer=writable.getWriter(),reader=readable.getReader();
    const publish=item=>new Promise((accept,reject)=>writer.write({item,accept,reject}).catch(reject));
    const run=python(d,bound,parameters,environment,ctx,diagnostics,plan,publish)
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
  const {table,best,feasible}=await summarizeStudy(plan,cases(),{signal,
    progress:f=>{if(d.engine==='transform')progress(.1+.75*f,'Evaluating study cases')}});
  signal.throwIfAborted();ctx.guard();
  if(d.checks.length)diagnostics.warnings.push('Single-run validation checks do not apply to a study summary.');
  const study=await freezeDataset(table,{signal,maxBytes:Math.min(limits.bufferBytes,limits.outputBytes)});
  return {study,best,feasible};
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
  const diagnostics={log:'',warnings:[]};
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
  const checks=spec?[]:await checksFor(d,outputs,files,signal);
  const run=snapshot({id:'run-'+newId(),analysis:d.id,definition:d,key:calculationKey(d),environment,
    created:Date.now(),inputs,outputs,parameters,checks,...diagnostics,elapsedMs:Math.round(performance.now()-start),
    ...(spec&&{study:spec,best:results.best,feasible:results.feasible}),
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
  for(const [index,d] of pending.entries()){
    ctx.guard();
    const stage=await computeAnalysis(model,d,{...ctx,current,overrides:d.id===id?ctx.overrides:undefined,study:d.id===id?ctx.study:undefined,
      progress:(f,label)=>ctx.progress((index+f)/pending.length,d.name+' · '+label)});
    results.push(stage);current.set(d.id,stage.run);model=withRun(model,stage);
  }
  return {results,model,run:results.at(-1).run};
}
