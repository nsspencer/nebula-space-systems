import {deviceBudget,reserveJob} from './compute-queue.mjs';
import {runTask} from './worker-protocol.mjs';
import {scriptAxes,scienceDigest} from './science-data.mjs';
import {ensure,lookupDataset,outputFile} from './science-model.mjs';
import {localSha256} from './local-sha256.mjs';
import {exchangeFormats} from './science-contract.mjs';

const extensions={hdf5:'h5',netcdf:'nc'};
const MiB=1048576;
function resolve(a,model){
  ensure(!!a.id!==!!a.runId,'Choose a single retained run or dataset.');
  if(a.id){
    ensure(!a.output,'Choose the output of a retained run.');
    return {file:lookupDataset(model,a.id),style:'figure/dataset/'+a.id};
  }
  const run=model.runs.find(r=>r.id===a.runId);
  ensure(run,'Select a retained run.','MISSING_INPUT');
  const output=a.output??run.outputs[0].id;
  return {file:outputFile(model,run,output),run,style:'figure/'+run.analysis+'/'+output};
}
function preflight(file,a,run,maxBytes){
  const columns=(a.columns??file.table.columns.map(c=>c.id)).map(id=>file.table.columns.find(c=>c.id===id));
  ensure(columns.length&&columns.every(Boolean)&&new Set(columns).size===columns.length,'Choose distinct available fields.');
  const {axes,bytes}=scriptAxes(file,{includeAxes:!!a.includeAxes,maxAxisBytes:maxBytes});
  const selected=(axes??[]).map(({values,...axis})=>({...axis,count:values?.length??0,
    ...(values?.length&&{first:values[0],last:values.at(-1)})}));
  const notebook=a.format==='ipynb';
  ensure(!a.includeCode||notebook&&run?.definition.engine==='python','Only a Python run can share notebook source.');
  ensure(!a.includeAxes||!['npy','oem','aem'].includes(a.format),'This format has no axis metadata. Choose a different format.');
  const warnings=['The selected column values, including any location or time fields, are visible. Missing and excluded cells are redacted.'];
  if(selected.length)warnings.push('All selected axis coordinates are shared, even where the corresponding measurements are missing or excluded.');
  if(a.format==='npy')warnings.push('NPY retains numerical values and shape. Invalid cells become NaN. Units, labels and mask distinctions are lost.');
  if(a.includeCode)warnings.push('The notebook contains the main Python source including literals and comments. It excludes other modules, input files and grants.');
  const estimatedBytes=file.bytes*3+file.total*(112+columns.length*48)+bytes*3;
  const plan={version:1,format:a.format??'data',rows:file.total,shape:file.shape,
    ...(file.table.epoch!=null&&a.format!=='npy'&&{epoch:file.table.epoch}),
    name:a.name??file.table.name??'Observation',columns:columns.map(({id,type,unit,frame})=>({id,type,unit,frame})),
    axes:selected,includeAxes:!!a.includeAxes,includeCode:!!a.includeCode,
    ...(a.includeCode&&{sourceDigest:scienceDigest(run.definition.source)}),estimatedBytes,
    ...(a.variable&&{variable:a.variable}),...(a.objectId&&{objectId:a.objectId}),warnings};
  return {...plan,digest:scienceDigest([file.sha256,plan])};
}
async function isolate(input,ctx){
  const {signal,limits,computer}=ctx;
  const controller=new AbortController();
  const budget=deviceBudget(computer);
  const request=reserveJob({label:'Scientific file · '+input.format.toUpperCase(),interactive:true,
    workerMiB:Math.max(1,Math.min(budget.memoryMiB,limits.memoryMiB,Math.ceil(input.options.maxBytes*3/MiB)+48)),
    cancel:()=>controller.abort(),releaseAfterTeardown:true},budget);
  const stop=()=>request.stop();
  const progress=value=>{
    request.progress(value);
    ctx.onProgress?.({progress:value,total:1,message:'Converting '+input.format.toUpperCase()});
  };
  signal.addEventListener('abort',stop,{once:true});
  try{
    signal.throwIfAborted();
    if(!await request.ready)throw new DOMException('Stopped','AbortError');
    const runSignal=controller.signal;
    runSignal.throwIfAborted();
    if(typeof Worker!=='function'){
      ensure(typeof window==='undefined','A module worker is required for file exchange.');
      const {exchangeTask}=await import('./science-codecs.mjs');
      return await exchangeTask({...input,options:{...input.options,signal:runSignal}},progress);
    }
    const worker=new Worker(new URL('./science-file-worker.mjs',import.meta.url),{type:'module'});
    return await runTask(worker,'exchange',input,{signal:runSignal,timeoutMs:limits.timeoutMs,progress});
  }finally{signal.removeEventListener('abort',stop);request.release()}
}
async function png(svg,limits){
  const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
  try{
    const image=new Image();
    image.src=url;await image.decode();
    ensure(image.width&&image.height&&image.width*image.height*12<=limits.bufferBytes,'Reduce publication dimensions.','MEMORY');
    const canvas=document.createElement('canvas');
    canvas.width=image.width;canvas.height=image.height;
    canvas.getContext('2d').drawImage(image,0,0);
    return await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed.'))));
  }finally{URL.revokeObjectURL(url)}
}
export async function exchange(a,ctx){
  const {mode,format,id,transfer}=a,{limits,transfers,guard,check,signal,model}=ctx;
  const maxBytes=limits.bufferBytes;
  const options={maxBytes,columns:a.columns,variable:a.variable,arc:a.arc,includeAxes:!!a.includeAxes,name:a.name,objectId:a.objectId};
  if(mode!=='figure')ensure(exchangeFormats.includes(format),'Choose a supported file format.');
  if(mode==='decode'){
    check('write');
    ensure(id&&transfer,'Choose the uploaded file and destination dataset ID.');
    const key=JSON.stringify([ctx.expected,id,format,options,limits]);
    return transfers.decodeScience(transfer,{signal,key,commit:a.commit,maxBytes},async blob=>{
      const result=await isolate({blob,format,options},ctx);
      guard();
      return result;
    });
  }
  const {file,run,style}=resolve(a,model);
  const preview=preflight(file,a,run,maxBytes);
  if(mode==='disclosure')return {mode,preview};
  const filename=ext=>preview.name.replace(/[^a-z0-9_-]/gi,'-').slice(0,80)+'.'+ext;
  const save=(artifact,ext,kind)=>{
    guard();
    return {mode,file:{name:filename(ext),...transfers.downloadBlob(artifact,kind,signal)}};
  };
  ensure(preview.estimatedBytes<=maxBytes,'Projected rows and metadata exceed the working allowance. Select fewer columns or raise the budget.','MEMORY');
  if(mode==='encode'){
    check('export');
    ensure(a.disclosure===preview.digest,'Review disclosure with these exact columns, options and inputs before exporting.','DISCLOSURE');
    if(a.includeCode)options.program=run.definition.source;
    const artifact=await isolate({file,format,options},ctx);
    return save(artifact,extensions[format]??format,'science');
  }
  ensure(!format||['svg','png'].includes(format)&&!a.dataOnly,'Select data only, inline SVG, or a publication file.');
  if(format)check('export');
  const {validateFigure,renderFigure}=await import('./science-figures.mjs');
  const figure=validateFigure(a.figure??model.views.find(v=>v.id===style)?.settings?.figure??{});
  const {data}=await isolate({file,format:'data',options},ctx);
  guard();
  if(a.dataOnly)return {mode,figure,data};
  const svg=renderFigure(data,figure,{maxBytes});
  if(!format){
    ensure(new Blob([svg]).size<=limits.outputBytes,'Use format svg to download a large figure via of_transfer.','MEMORY');
    return {mode,figure,svg};
  }
  const blob=format==='png'?await png(svg,limits):new Blob([svg],{type:'image/svg+xml'});
  return save({blob,sha256:localSha256(new Uint8Array(await blob.arrayBuffer()))},format,format);
}
