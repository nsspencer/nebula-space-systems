// Read-only inventory. Do not import scenario normalization or evaluate expressions.
import {readEnvelope,trajectoryProvider} from './scenario-contract.mjs';
import {unitInfo} from './unit-catalog.mjs';
import {localSha256} from './local-sha256.mjs';

const string=v=>typeof v==='string'?v:'';
const list=rows=>Array.isArray(rows)?rows:[];
const iso=t=>Number.isSafeInteger(t)&&Math.abs(t)<=8640000000000000?new Date(t).toISOString():null;
const digest=text=>localSha256(new TextEncoder().encode(text));
export function inspectScenario(input){
  const text=typeof input==='string'?input:JSON.stringify(input);
  let data;
  try{data=JSON.parse(text)}catch{throw Error('Invalid scenario JSON.')}
  const project=readEnvelope(data),{name,records,targets,lab,start,end,epoch}=project;
  if(!string(name)||!Array.isArray(records)||!Array.isArray(targets)||!iso(start)||!iso(end)||start>=end)
    throw Error('Invalid scenario header, time interval or object lists.');
  const items=[],warnings=[],seen=new Set();
  function add(id,name,kind,description,unit=''){
    if(!string(id)||seen.has(id))throw Error('Missing or duplicate scenario identity '+string(id)+'.');
    seen.add(id);
    items.push({id,name:string(name)||id,kind,description:string(description),unit});
  }
  for(const r of records){
    if(!Array.isArray(r)||!string(r[0]))throw Error('Invalid satellite record header.');
    const spec=r[16];
    let provider=string(spec?.provider);
    if(!provider)try{provider=trajectoryProvider(spec)}catch{provider='Unknown trajectory type';warnings.push(r[0]+' · '+provider)}
    add('sat:'+r[0],r[1],'Orbit',provider);
  }
  for(const [i,t] of targets.entries())add('point:'+(string(t?.id)||i),t.label,'Location',string(t.geometry?.kind)||'Fixed');
  for(const d of list(project.coverageDefinitions))add('coverage:'+d.id,d.name,'Coverage',string(d.grid?.type));
  for(const n of list(lab?.nodes)){
    const meta=n.external,unit=string(n.params?.unit??meta?.unit);
    if(unit&&(meta||n.params?.unitPolicy==='checked'))try{unitInfo(unit)}catch{warnings.push(n.id+' · unit label outside the checked catalog · '+unit)}
    if(meta&&meta.version!==1)warnings.push(n.id+' · provider metadata version unavailable. Viewing data only.');
    add(n.id,n.name,meta?'Provider':string(n.type)||'Component',
      meta?string(meta.source)+' · '+string(meta.revision):n.op,unit);
  }
  for(const group of ['groups','grids','reports'])for(const n of list(lab?.[group]))add(n.id,n.name,group,string(n.type));
  let integrity='Structural preview only. Full import checks the orbital and analysis models.';
  if(data.revision?.sha256){
    const {sha256,...revision}=data.revision;
    if(digest(JSON.stringify({...data,revision}))!==sha256)throw Error('Library revision SHA-256 mismatch.');
    integrity='Library revision SHA-256 verified. Model validation runs on import.';
  }
  return {schema:'orbital-field.inspection.v1',kind:'Scenario JSON',name,version:data.version,id:string(project.id),
    epoch:iso(epoch??start),start:iso(start),end:iso(end),spacecraft:records.length,locations:targets.length,
    frame:string(project.provenance.frame),timeScale:string(project.provenance.timeScale),
    sourceSha256:digest(text),items,warnings,integrity};
}
export async function inspectFile(file,progress=()=>{}){
  if(!file?.slice)throw Error('Select a local scenario or portable project.');
  progress('Checking file format');
  if(await file.slice(0,4).text()==='OFP1'){
    const {inspectProject}=await import('./portable-index.mjs');
    progress('Reading portable manifest');
    const {manifest:m}=await inspectProject(file);
    return {schema:'orbital-field.inspection.v1',kind:'Portable project · '+m.scope,name:m.name,
      spacecraft:m.spacecraft,locations:m.locations,expandedBytes:m.expandedBytes,checkpoint:m.checkpoint,
      integrity:'Index SHA-256 and section lengths checked. Content checksums run on import.',
      items:m.parts.map(({path,hashes},i)=>({id:String(i+1),name:path.join('.'),kind:'Section',description:hashes.length+' chunks'})),
      warnings:[]};
  }
  progress('Reading scenario metadata');
  return inspectScenario((await file.text()).replace(/^\uFEFF/,''));
}
