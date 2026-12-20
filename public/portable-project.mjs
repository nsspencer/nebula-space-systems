import {enc,magic,prefix,block,verify,digest,bytes,sections,streams,inspectProject} from './portable-index.mjs';
export {inspectProject};
function* split(data){
  const {project,format,version}=data;
  yield {path:['schema'],value:{format,version}};
  // The envelope is already a detached snapshot. Moving large arrays out of
  // it lets an edit to a spacecraft label reuse all its sampled state chunks.
  for(const [i,r] of project.records.entries()){
    for(const k of ['samples','forces'])if(r[16]?.[k]){
      yield {path:[k,String(i)],value:r[16][k]};
      delete r[16][k];
    }
  }
  for(const [i,point] of project.targets.entries())if(point.environment){
    yield {path:['environment',String(i)],value:point.environment};
    delete point.environment;
  }
  for(const [key,value] of Object.entries(project)){
    if(value===undefined)continue;
    if(sections.includes(key)){
      for(const [k,v] of Object.entries(value))if(v!==undefined)yield {path:[key,k],value:v};
    }else yield {path:[key],value};
  }
}
export async function packProject(source,{includePrivate=false,checkpoint,progress=()=>{}}={}){
  const {scenarioEnvelope}=await import('./scenarios.mjs');
  const data=scenarioEnvelope(source,{includePrivate});
  const privateFile=includePrivate===true;
  const withJob=privateFile&&!!checkpoint;
  if(withJob)verify(!checkpoint.stale&&checkpoint.signature,'Select a current study checkpoint.');
  const m={scope:privateFile?'full':'orbit',createdUTC:new Date().toISOString(),
    name:data.project.name,spacecraft:data.project.records.length,locations:data.project.targets.length,
    checkpoint:withJob,parts:[],chunks:[],expandedBytes:0};
  const chunks=new Map();
  async function add(path,value,append){
    const raw=path[0]==='samples'?new Uint8Array(value.length*56):enc.encode(JSON.stringify(value)),hashes=[];
    if(path[0]==='samples'){
      const view=new DataView(raw.buffer);
      value.forEach((row,i)=>row.forEach((n,j)=>view.setFloat64(56*i+j*8,n,true)));
    }
    for(let i=0;i<raw.length;i+=block){
      const piece=raw.subarray(i,i+block),key=await digest(piece);
      if(!chunks.has(key)){
        chunks.set(key,new Blob([piece]));
        m.chunks.push([key,piece.length]);
      }
      hashes.push(key);
      m.expandedBytes+=piece.length;
    }
    m.parts.push({path,append,hashes});
    progress({section:path.join('.'),bytes:m.expandedBytes});
  }
  // Split long histories at array boundaries, allowing each page to be decoded independently.
  for(const {path,value} of split(data)){
    if(path[0]==='samples'){
      for(let i=0;i<value.length;i+=16384)await add(path,value.slice(i,i+16384),true);
    }else if(Array.isArray(value)&&value.length>256){
      for(let i=0;i<value.length;i+=256)await add(path,value.slice(i,i+256),true);
    }else await add(path,value,false);
  }
  if(withJob)await add(['checkpoint'],checkpoint,false);
  const index=enc.encode(JSON.stringify(m)),header=new Uint8Array(prefix);
  header.set(enc.encode(magic));
  new DataView(header.buffer).setUint32(4,index.length);
  header.set(enc.encode(await digest(index)),8);
  const blob=new Blob([header,index,...chunks.values()],{type:'application/octet-stream'});
  return {manifest:m,blob};
}

export async function unpackProject(blob,{progress=()=>{},expectedBytes,expectedIndexSha256}={}){
  const {manifest:m,ranges,indexSha256}=await inspectProject(blob);
  verify(expectedIndexSha256==null||expectedIndexSha256===indexSha256,'The project index changed after preview.');
  verify(expectedBytes==null||expectedBytes===m.expandedBytes,'The file size changed after preview.');
  const project={},checked=new Set(),pages=new Set(),extra={samples:{},forces:{},environment:{}};
  let schema,checkpoint,processed=0;
  for(const {path,hashes,append} of m.parts){
    const decoder=new TextDecoder('utf-8',{fatal:true}),pieces=[];
    for(const hash of hashes){
      const chunk=await bytes(blob,...ranges.get(hash));
      if(!checked.has(hash)){
        verify(await digest(chunk)===hash,'Changed binary chunk in '+path.join('.')+'.');
        checked.add(hash);
      }
      if(path[0]==='samples'){
        verify(append&&chunk.byteLength%56===0,'Invalid binary state vector.');
        const view=new DataView(chunk.buffer,chunk.byteOffset,chunk.byteLength);
        for(let i=0;i<chunk.byteLength;i+=56)pieces.push(Array.from({length:7},(_,j)=>view.getFloat64(i+8*j,true)));
      }else pieces.push(decoder.decode(chunk,{stream:true}));
      processed+=chunk.length;
      progress({section:path.join('.'),bytes:processed});
    }
    const value=path[0]==='samples'?pieces:JSON.parse(pieces.join('')+decoder.decode());
    const [section,key]=path;
    if(section==='schema'){verify(!schema&&!append,'Duplicate project schema.');schema=value;continue;}
    if(section==='checkpoint'){verify(!checkpoint&&!append,'Duplicate checkpoint.');checkpoint=value;continue;}
    const stream=streams.includes(section);
    verify((stream||sections.includes(section))===(key!==undefined),'Invalid section path.');
    const target=stream?extra[section]:key===undefined?project:(project[section]??={}),field=key??section;
    if(append){
      const page=JSON.stringify(path);
      verify(Array.isArray(value)&&(!Object.hasOwn(target,field)||pages.has(page)),'Invalid project page.');
      if(!pages.has(page))target[field]=[];
      pages.add(page);
      for(const item of value)target[field].push(item);
    }else{
      verify(!Object.hasOwn(target,field),'Duplicate project section.');
      target[field]=value;
    }
  }
  for(const k of streams)for(const [index,value] of Object.entries(extra[k])){
    const obj=k==='environment'?project.targets?.[index]:project.records?.[index]?.[16];
    verify(obj&&typeof obj==='object'&&!Object.hasOwn(obj,k),'Missing or duplicate owner for '+k+'.');
    obj[k]=value;
  }
  verify(m.checkpoint===!!checkpoint&&m.locations===project.targets?.length&&m.spacecraft===project.records?.length&&
    m.name===project.name,'Project contents disagree with the index.');
  // OFP1 writers always emit normalized inputs for an advanced spacecraft.
  // Reject an absent stream before the JSON importer's defaults can hide it.
  for(const record of project.records)if(record[16]?.propagator==='advanced'){
    verify(Object.hasOwn(record[16],'forces'),'Missing force settings for spacecraft '+record[0]+'.');
  }
  if(m.scope==='orbit'){
    verify(!checkpoint&&!project.targets.length&&!project.workspace&&!project.lab&&!project.camera&&
      !project.coverageDefinitions&&!project.study&&!project.runs&&!project.reports&&
      project.records.every(r=>!r[16]?.samples&&r[16]?.insertion==null&&!r[16]?.exchange&&!r[16]?.positionFit),
      'Unexpected private fields in an orbit-only project.');
  }
  const {importEnvelope}=await import('./scenarios.mjs');
  const restored=importEnvelope({format:schema?.format,version:schema?.version,project});
  return {project:restored,checkpoint,manifest:m};
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope&&self.location.href===import.meta.url){
  self.onmessage=async({data})=>{
    try{
      let last=-Infinity;
      const progress=message=>{if(performance.now()-last>120){last=performance.now();self.postMessage({progress:message});}};
      const result=data.file?await unpackProject(data.file,{expectedBytes:data.expectedBytes,expectedIndexSha256:data.expectedIndexSha256,progress})
        :await packProject(data.source,{includePrivate:data.full,checkpoint:data.checkpoint,progress});
      self.postMessage({result});
    }catch(error){self.postMessage({error:error.message});}
  };
}
