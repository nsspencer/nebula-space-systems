import {localSha256} from './local-sha256.mjs';
import {studyRun} from './run-manifest.mjs';

// Preserve file identity without storing another copy of external ephemerides.
// Digests are per chunk for large products, also on HTTP-only LAN clients.
export async function fileIdentity(file){
  const chunkBytes=4*1024*1024,chunks=[];
  for(let offset=0;offset<file.size;offset+=chunkBytes){
    const bytes=new Uint8Array(await file.slice(offset,offset+chunkBytes).arrayBuffer());
    chunks.push(localSha256(bytes));
  }
  return {name:file.name,bytes:file.size,...(chunks.length===1?{sha256:chunks[0]}:{chunkBytes,sha256Chunks:chunks})};
}
export async function estimationRun(p,action,request){
  if(!['attitude','compare','tracking','replay'].includes(action))return;
  const {file,arc,scenarios,references,...inputs}=request;
  if(arc){
    const {rows,...segment}=arc;
    inputs.arc=arc.fileIdentity?{...segment,samples:rows.length}:arc;
  }
  if(file)inputs.file=await fileIdentity(file);
  if(scenarios||references){
    inputs.scenarios=[];inputs.references=[];
    for(const f of scenarios)inputs.scenarios.push(await fileIdentity(f));
    for(const f of references)inputs.references.push(await fileIdentity(f));
  }
  const dependencies=[request.trial,request.reference].filter(Boolean).map(r=>'sat:'+r[0]);
  for(const id of new Set(Object.values(request.mapping??{})))if(id)dependencies.push(id.startsWith('point:')?id:'point:'+id);
  return studyRun(p,'orbit-estimation','@estimation:'+action,inputs,dependencies,
    {action,referenceOrbit:request.arc?.name??request.reference?.[1]??file?.name??'Forecast files',
      frame:request.arc?.frame??'TEME',sampleSeconds:request.stepSeconds??null});
}
