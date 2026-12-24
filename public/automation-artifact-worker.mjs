// Isolated artifact construction. Only immutable snapshots or authorized
// uploads cross this boundary. No library, draft or live-session lookup.
import {artifactBuilder,chunkBytes} from './automation-transfer.mjs';
import {incrementalSha256} from './local-sha256.mjs';

function details(manifest,indexSha256,bytes){
  const m=manifest;
  return {format:'OFP1',name:m.name,scope:m.scope,spacecraft:m.spacecraft,locations:m.locations,
    ...(m.coordinates&&{coordinates:true}),
    checkpoint:m.checkpoint,createdUTC:m.createdUTC,indexSha256,bytes,expandedBytes:m.expandedBytes,
    parts:m.parts.length,chunks:m.chunks.length};
}
async function packageInfo(blob,limits){
  const {inspectProject}=await import('./portable-index.mjs');
  const {manifest,indexSha256,ranges}=await inspectProject(blob,limits);
  return {manifest,indexSha256,ranges,info:details(manifest,indexSha256,blob.size)};
}
async function checksum(blob){
  const hash=incrementalSha256();
  for(let i=0;i<blob.size;i+=chunkBytes)hash.update(new Uint8Array(await blob.slice(i,i+chunkBytes).arrayBuffer()));
  return hash.digest();
}
async function portable({action,source,blob,checkpoint,options,limits},progress){
  if(action==='pack'){
    const {packProject}=await import('./portable-project.mjs');
    const packed=await packProject(source,{...limits,includePrivate:options.private===true,results:options.results,checkpoint,progress});
    const {info}=await packageInfo(packed.blob,limits);
    return {info,file:{blob:packed.blob,sha256:await checksum(packed.blob)}};
  }
  const {info,manifest,ranges}=await packageInfo(blob,limits);
  if(action==='inspect')return info;
  if(action==='parts'){
    const {offset=0,count=50}=options,parts=manifest.parts;
    const rows=parts.slice(offset,offset+count).map(({path,hashes,append})=>({
      path,append,chunks:hashes.length,bytes:hashes.reduce((n,key)=>{
        const [start,end]=ranges.get(key);
        return n+end-start;
      },0)
    }));
    return {...info,offset,total:parts.length,rows,next:offset+rows.length<parts.length?offset+rows.length:null};
  }
  const {unpackProject}=await import('./portable-project.mjs');
  const restored=await unpackProject(blob,{...limits,expectedIndexSha256:options.indexSha256,expectedBytes:options.expandedBytes,progress});
  if(action==='verify')return {...info,verified:true};
  return {info,project:restored.project,checkpoint:options.restoreCheckpoint?restored.checkpoint:undefined};
}

// A saved version is an ordinary Studio revision. Keep the immutable bytes
// in the session, and materialize the editable project only when requested.
async function version({action,source,blob,options}){
  const {makeLibraryRevision,inspectLibraryRevision}=await import('./studio-library.mjs');
  let entry,name;
  if(blob){
    entry=await inspectLibraryRevision(await blob.text());
    if(!entry.meta)throw Error('Choose a Studio version file (.ofstudio.json). Use of_import for plain project JSON.');
    if(action==='reopen')return {project:entry.project};
    name='version-'+entry.meta.id+'.ofstudio.json';
  }
  if(action==='redact'){
    // Rebuild from validated fields even for an upload marked orbit-only.
    // Extra file metadata and private version labels must never escape.
    entry=await makeLibraryRevision(entry.project,{parent:entry.meta.id});
  }else if(action==='copy'||action==='save'){
    if(action==='copy'){
      const {scenarioForSave}=await import('./scenarios.mjs');
      source=scenarioForSave(source,{copy:true,name:options.scenarioName});
    }
    entry=await makeLibraryRevision(source,{includePrivate:true,label:options.label,parent:options.parent});
  }
  if(entry.json){
    blob=new Blob([entry.json],{type:'application/json'});
    name=entry.filename;
  }
  const {meta,project:p}=entry;
  const sha256=await checksum(blob);
  const info={versionId:meta.id,label:meta.label,parent:meta.parent,scope:meta.scope,
    createdUTC:new Date(meta.createdAt).toISOString(),checksum:entry.json?'included':meta.sha256?'verified':'absent',
    name:p.name,start:p.start,end:p.end,epoch:p.epoch??p.start,time:p.time,mask:p.mask,
    spacecraft:p.records.length,locations:p.targets.length,calculations:p.lab?.nodes?.length??0,
    bytes:blob.size,sha256};
  if(p.workspace){
    const {calculationDefaults}=await import('./workspace-view.mjs');
    info.preferences={timeScale:p.workspace.timeScale??'UTC',calculation:calculationDefaults(p),
      units:p.workspace.units??{distance:'km',speed:'km/s',angle:'°'}};
  }
  return {info,name,file:{blob,sha256},project:action==='copy'?source:undefined};
}

async function arc({source,options},progress){
  const {orbitExportPlan,orbitExportBlocks}=await import('./analysis-api.mjs');
  const {format,id}=options;
  const plan=orbitExportPlan(source,id,options,format);
  const estimate={...plan,estimatedBytes:2048+plan.samples*(format==='OEM'?150:154),
    memory:'One orbit propagator and streamed blocks of 1,024 rows plus browser-managed file storage.'};
  if(options.action==='estimate')return estimate;
  const library=await import('/assets/satellite.mjs');
  let metadata;
  const opts={...options,onMetadata:m=>{metadata=m;},onProgress:(completed,total)=>progress({completed,total})};
  const file=artifactBuilder(),encoder=new TextEncoder();
  for(const block of orbitExportBlocks(source,id,opts,library,format))file.append(encoder.encode(block));
  return {estimate,metadata,file:file.finish()};
}

async function template({action,source,content,name}){
  const {templateFile,instantiate}=await import('./studio-workspace.mjs');
  const {exportScenario,importScenario}=await import('./scenarios.mjs');
  if(action==='instantiate')return {project:instantiate(content,name)};
  if(action==='redact')return {content:exportScenario(importScenario(content),{includePrivate:false})};
  const project=source??importScenario(content);
  const text=templateFile(project),bytes=new TextEncoder().encode(text);
  return {content:text,info:{name,sha256:incrementalSha256().update(bytes).digest(),bytes:bytes.length,
    spacecraft:project.records.length,locations:project.targets.length,calculations:project.lab?.nodes?.length??0,
    start:project.start,end:project.end,epoch:project.epoch??project.start}};
}

self.onmessage=async({data})=>{
  try{
    let previous=-Infinity;
    const progress=({completed,total,section,bytes})=>{
      const now=performance.now();
      if(now-previous<100)return;
      previous=now;
      self.postMessage({progress:total?completed/total:0,completed,total,section,bytes});
    };
    const result=data.type==='portable'?await portable(data,progress):
      data.type==='version'?await version(data):
      data.type==='arc'?await arc(data,progress):await template(data);
    self.postMessage({result});
  }catch(error){
    self.postMessage({failure:{message:error.message,code:typeof error.code==='string'?error.code:undefined}});
  }
};
