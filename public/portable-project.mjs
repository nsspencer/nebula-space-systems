import {enc,magic,prefix,block,verify,digest,bytes,sections,streams,inspectProject,scienceVolume} from './portable-index.mjs';
export {inspectProject};
const resultProject={id:'shared-results',name:'Selected results',start:Date.UTC(2000,0,1)};
const resultName=i=>({id:'result'+(i+1),name:'Result '+(i+1)});
// Derive the timeline from explicitly shared, valid time cells only. Never
// borrow the source scenario interval, a hidden axis or a run's creation time.
function resultWindow(){
  let first=Infinity,last=-Infinity;
  return {
    onTime(t){first=Math.min(first,t);last=Math.max(last,t);},
    settings(){
      if(!Number.isFinite(first))return resultProject;
      // Studio requires whole-millisecond bounds at least one minute apart.
      const start=Math.min(Math.floor(first),8.64e15-60000);
      return {...resultProject,start,end:Math.max(Math.ceil(last),start+60000),time:Math.round(first)};
    }
  };
}

// Keep unrelated page payloads out of the structured clone sent to a worker.
// Full archives retain the complete scenario. The results path has no fallback
// to the full project, even on an empty or invalid selection.
export function portableInput(source,{includePrivate=false,results}={}){
  if(results===undefined)return includePrivate===true?source:{...source,science:undefined};
  verify(!includePrivate&&Array.isArray(results)&&results.length,'Select one or more outputs without private data.');
  const available=new Map(source.science?.runs?.map(r=>[r.id,r.outputs]));
  const runs=new Map(),files={};
  for(const item of results){
    verify(item&&typeof item.run==='string'&&typeof item.output==='string'&&Object.keys(item).length===2,
      'Select a run ID and an output ID.');
    const {run,output}=item;
    const value=available.get(run)?.find(o=>o.id===output);
    verify(value&&Object.hasOwn(source.science.files,value.digest),'Unknown saved output '+run+'.'+output+'.');
    if(!runs.has(run))runs.set(run,{id:run,outputs:[]});
    const outputs=runs.get(run).outputs;
    verify(!outputs.some(o=>o.id===output),'Duplicate result selection.');
    outputs.push({id:output,digest:value.digest});
    const file=source.science.files[value.digest];
    verify(file?.sha256===value.digest,'Incorrect saved output identity.');
    files[value.digest]=file;
  }
  return {science:{runs:[...runs.values()],files}};
}
export function portableBudget(memoryMiB){
  verify(Number.isFinite(memoryMiB)&&memoryMiB>0,'Choose a positive Studio memory allowance.');
  const bytes=memoryMiB*1048576;
  return {maxIndexBytes:Math.floor(bytes/12),maxScienceBytes:Math.floor(bytes/5)};
}
export function portableWorkerMiB(source,expandedBytes=0,{maxScienceBytes}={}){
  // Account for the queued request, workspace base64 and output chunks.
  const dataBytes=Object.values(source?.science?.files??{}).reduce((a,f)=>a+f.bytes,0);
  scienceVolume(dataBytes,maxScienceBytes);
  return Math.max(96,Math.ceil((expandedBytes*4+dataBytes*5)/1048576));
}
async function selectedOutputs(source,results,createScenario){
  const {sharedDataset}=await import('./science-data.mjs');
  const {freshScience}=await import('./science-model.mjs');
  const {science:{runs,files}}=portableInput(source,{results});
  const clean=freshScience(),shared=new Map(),clock=resultWindow();
  const selected=new Map(runs.map(r=>[r.id,new Map(r.outputs.map(o=>[o.id,o.digest]))]));
  for(const [i,{run,output}] of results.entries()){
    const digest=selected.get(run).get(output);
    if(!shared.has(digest)){
      const file=await sharedDataset(files[digest],clock);
      clean.files[file.sha256]=file;
      shared.set(digest,file.sha256);
    }
    clean.datasets.push({...resultName(i),digest:shared.get(digest)});
  }
  return {...createScenario(clock.settings()),science:clean};
}
async function verifySelected(project,createScenario){
  const {scienceDigest,sharedDataset}=await import('./science-data.mjs');
  const {freshScience}=await import('./science-model.mjs');
  const {science,...other}=project,clock=resultWindow();
  const {files,...model}=science,clean=freshScience();
  const visible=new Set();
  verify(Array.isArray(model.datasets)&&model.datasets.length,'Missing shared datasets.');
  for(const [i,{digest}] of model.datasets.entries()){
    verify(Object.hasOwn(files,digest),'Missing shared dataset.');
    visible.add(digest);
    clean.datasets.push({...resultName(i),digest});
  }
  verify(Object.keys(files).length===visible.size&&scienceDigest({...model,files:{}})===scienceDigest(clean),
    'Unexpected private analysis data in a results-only project.');
  for(const digest of visible)verify((await sharedDataset(files[digest],clock)).sha256===digest,
    'Unexpected metadata or masked values in a results-only project.');
  const calculated=createScenario(clock.settings()),actual=scienceDigest(other);
  verify(actual===scienceDigest(calculated)||actual===scienceDigest(createScenario(resultProject)),
    'Unexpected scenario data in a results-only project.');
  // Older results-only archives have a fixed start in 2000. Align their new
  // editable copy to the actual shared samples too, after checking the wrapper.
  Object.assign(project,calculated);
}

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
    if(key==='science'){
      const {files,...model}=value;
      for(const [k,v] of Object.entries(model))yield {path:['science',k],value:v};
      const headers={};
      for(const [id,file] of Object.entries(files))
        headers[id]={...file,pages:file.pages.map(({data,...descriptor})=>descriptor)};
      yield {path:['science','files'],value:headers};
      for(const [id,file] of Object.entries(files))for(const page of file.pages)
        yield {path:['scienceData',id],value:page};
    }else if(sections.includes(key)){
      for(const [k,v] of Object.entries(value))if(v!==undefined)yield {path:[key,k],value:v};
    }else yield {path:[key],value};
  }
}
export async function packProject(source,{includePrivate=false,results,checkpoint,progress=()=>{},maxScienceBytes,maxIndexBytes=Infinity}={}){
  const {scenarioEnvelope,createScenario}=await import('./scenarios.mjs');
  const sharing=results!==undefined;
  verify(!sharing||!includePrivate&&!checkpoint,'Results-only sharing excludes private data and checkpoints.');
  if(maxScienceBytes!==undefined)portableWorkerMiB(portableInput(source,{includePrivate,results}),0,{maxScienceBytes});
  const data=sharing?scenarioEnvelope(await selectedOutputs(source,results,createScenario),{includePrivate:true})
    :scenarioEnvelope(source,{includePrivate});
  const science=data.project.science?await import('./science-data.mjs'):null;
  const privateFile=includePrivate===true;
  const withJob=privateFile&&!!checkpoint;
  if(withJob)verify(!checkpoint.stale&&checkpoint.signature,'Select a current study checkpoint.');
  const m={scope:sharing?'results':privateFile?'full':'orbit',createdUTC:new Date().toISOString(),
    name:data.project.name,spacecraft:data.project.records.length,locations:data.project.targets.length,
    checkpoint:withJob,parts:[],chunks:[],expandedBytes:0};
  const chunks=new Map();
  let scienceBytes=0;
  async function add(path,value,append){
    const binary=path[0]==='scienceData';
    const raw=binary?science.decodeDatasetPage(value):
      path[0]==='samples'?new Uint8Array(value.length*56):enc.encode(JSON.stringify(value)),hashes=[];
    if(binary||path[0]==='science'){
      scienceBytes+=raw.length;
      scienceVolume(scienceBytes,maxScienceBytes);
    }
    if(path[0]==='samples'){
      const view=new DataView(raw.buffer);
      value.forEach((row,i)=>row.forEach((n,j)=>view.setFloat64(56*i+j*8,n,true)));
    }
    for(let i=0;i<raw.length;i+=block){
      const piece=raw.subarray(i,i+block),key=binary?value.sha256:await digest(piece);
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
    }else await add(path,value,path[0]==='scienceData');
  }
  if(withJob)await add(['checkpoint'],checkpoint,false);
  const index=enc.encode(JSON.stringify(m)),header=new Uint8Array(prefix);
  verify(index.length<=maxIndexBytes&&index.length<=4294967295,'Project index exceeds the working memory allowance.');
  header.set(enc.encode(magic));
  new DataView(header.buffer).setUint32(4,index.length);
  header.set(enc.encode(await digest(index)),8);
  const blob=new Blob([header,index,...chunks.values()],{type:'application/octet-stream'});
  return {manifest:m,blob};
}

export async function unpackProject(blob,{progress=()=>{},expectedBytes,expectedIndexSha256,maxScienceBytes,maxIndexBytes}={}){
  const {manifest:m,ranges,indexSha256}=await inspectProject(blob,{maxScienceBytes,maxIndexBytes});
  verify(expectedIndexSha256==null||expectedIndexSha256===indexSha256,'The project index changed after preview.');
  verify(expectedBytes==null||expectedBytes===m.expandedBytes,'The file size changed after preview.');
  const project={},checked=new Set(),pages=new Set(),extra={samples:{},forces:{},environment:{}};
  const filled=new Map();
  let schema,checkpoint,processed=0,encodeDatasetPage;
  for(const {path,hashes,append} of m.parts){
    const [section,key]=path;
    const decoder=new TextDecoder('utf-8',{fatal:true}),pieces=[];
    for(const hash of hashes){
      const chunk=await bytes(blob,...ranges.get(hash));
      if(!checked.has(hash)){
        verify(await digest(chunk)===hash,'Changed binary chunk in '+path.join('.')+'.');
        checked.add(hash);
      }
      if(section==='scienceData'){
        const i=filled.get(key)??0;
        const page=project.science.files[key]?.pages?.[i];
        verify(page&&page.sha256===hash&&page.bytes===chunk.byteLength&&!Object.hasOwn(page,'data'),
          'Unexpected, out-of-order or duplicate scientific page.');
        page.data=encodeDatasetPage(chunk);
        filled.set(key,i+1);
      }else if(section==='samples'){
        verify(append&&chunk.byteLength%56===0,'Invalid binary state vector.');
        const view=new DataView(chunk.buffer,chunk.byteOffset,chunk.byteLength);
        for(let i=0;i<chunk.byteLength;i+=56)pieces.push(Array.from({length:7},(_,j)=>view.getFloat64(i+8*j,true)));
      }else pieces.push(decoder.decode(chunk,{stream:true}));
      processed+=chunk.length;
      progress({section:path.join('.'),bytes:processed});
    }
    if(section==='scienceData')continue;
    const value=section==='samples'?pieces:JSON.parse(pieces.join('')+decoder.decode());
    if(section==='science'&&key==='files'){
      ({encodeDatasetPage}=await import('./science-data.mjs'));
      for(const file of Object.values(value))verify(Array.isArray(file?.pages)&&file.pages.every(p=>p&&!Object.hasOwn(p,'data')),
        'Scientific pages must use separate binary chunks.');
    }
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
  if(project.science)for(const [key,file] of Object.entries(project.science.files))
    verify((filled.get(key)??0)===file.pages.length,'Incomplete scientific file.');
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
      !project.coverageDefinitions&&!project.study&&!project.runs&&!project.reports&&!project.science&&
      project.records.every(r=>!r[16]?.samples&&r[16]?.insertion==null&&!r[16]?.exchange&&!r[16]?.positionFit),
      'Unexpected private fields in an orbit-only project.');
  }
  const {importEnvelope,createScenario}=await import('./scenarios.mjs');
  if(m.scope==='results')await verifySelected(project,createScenario);
  const restored=importEnvelope({format:schema?.format,version:schema?.version,project});
  return {project:restored,checkpoint,manifest:m};
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope&&self.location.href===import.meta.url){
  self.onmessage=async({data})=>{
    try{
      let last=-Infinity;
      const progress=message=>{if(performance.now()-last>120){last=performance.now();self.postMessage({progress:message});}};
      const result=data.file?await unpackProject(data.file,{...data.limits,expectedBytes:data.expectedBytes,expectedIndexSha256:data.expectedIndexSha256,progress})
        :await packProject(data.source,{...data.limits,includePrivate:data.full,results:data.results,checkpoint:data.checkpoint,progress});
      self.postMessage({result});
    }catch(error){self.postMessage({error:error.message});}
  };
}
