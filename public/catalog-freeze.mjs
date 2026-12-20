// The proposal is plain data. Producing one never mutates the live or scenario catalog.
import {satelliteRecord,stateAt} from './astro.mjs';
import {revisionKey} from './run-manifest.mjs';
const stamp=t=>Number.isFinite(t)&&Number.isFinite(new Date(t).getTime())?Math.round(t):null;
const str=x=>typeof x==='string'?x.slice(0,140):'';
const orientation='TEME → Earth fixed · GMST using UTC · no polar motion or UT1 correction';
export const elementKey=record=>revisionKey(JSON.stringify([record[0],...record.slice(2,typeof record[3]==='string'?5:12)]));

export function liveContext({weather={},lightning={},observed=Date.now(),displayTime=observed,rate=1}={}){
  weather??={};lightning??={};
  const scans=Object.entries(weather.observations??{}).filter(([,t])=>stamp(t)!=null).map(([name,t])=>({name:str(name),time:stamp(t)}));
  const mode=!scans.length?'reference':!weather.motion||weather.cloudMode==='observed'?'observed':
    weather.cloudMode==='replay'?'replay':rate>1?'simulated drift':'estimated motion';
  return {observed:stamp(observed),displayTime:stamp(displayTime),scans,mode,
    cloudRevision:str(String(weather.revision??'')),motionEpoch:stamp(weather.motion?.epoch),
    lightning:{state:str(lightning.state)||'unavailable',time:['live','partial'].includes(lightning.state)?stamp(lightning.observed):null,east:!!lightning.east,west:!!lightning.west}};
}
function receipt(r){
  const time=stamp(r.observed);
  if(time==null||!Array.isArray(r.scans)||!Array.isArray(r.feeds))throw Error('Invalid catalog capture metadata.');
  return {schema:1,revision:str(r.revision),elementEpoch:stamp(r.elementEpoch),observed:time,displayTime:stamp(r.displayTime),
    version:str(String(r.version??'')),offline:r.offline===true,orientation,mode:str(r.mode),
    scans:r.scans.map(s=>({name:str(s.name),time:stamp(s.time)})).filter(s=>s.time!=null),
    cloudRevision:str(r.cloudRevision),motionEpoch:stamp(r.motionEpoch),
    lightning:{state:str(r.lightning?.state),time:stamp(r.lightning?.time),east:!!r.lightning?.east,west:!!r.lightning?.west},
    feeds:r.feeds.map(f=>({name:str(f.name),publishedAt:stamp(f.publishedAt),cached:!!f.cached})),
    previous:r.previous?{revision:str(r.previous.revision),epoch:stamp(r.previous.epoch)}:null};
}
export function catalogReceipts(records,receipts){
  const out={};
  for(const row of records){
    const item=receipts?.[row[0]];
    if(!item||row[16])continue;
    if(item.schema!==1||item.elementEpoch!==row[2]||item.revision!==elementKey(row))
      throw Error('Catalog capture does not match pinned elements for '+row[0]+'.');
    out[row[0]]=receipt(item);
  }
  return out;
}
function difference(a,b,t,library){
  if(!library)return null;
  const state=r=>stateAt(satelliteRecord(r,library),t,library);
  try{
    const x=state(a),y=state(b),d=k=>Math.hypot(...['x','y','z'].map(j=>x[k][j]-y[k][j]));
    const km=d('position'),mps=1000*d('velocity');
    return Number.isFinite(km+mps)?{km,mps}:null;
  }catch{return null;}
}
export function catalogProposal(project,{record,metadata={},context=liveContext()},library){
  if(!record||record[16])throw Error('No live elements available for this object.');
  const old=project.records.find(r=>r[0]===record[0]);
  if(old?.[16])throw Error('A designed orbit cannot be replaced by a catalog refresh.');
  const revision=elementKey(record);
  const previous=old?{revision:elementKey(old),epoch:old[2]}:null;
  const feeds=(metadata.sources??[]).map(s=>({name:s.label??s.key,cached:!!s.error,
    publishedAt:typeof s.publishedAt==='string'?Date.parse(s.publishedAt):s.publishedAt}));
  const evidence=receipt({...context,version:metadata.version,offline:metadata.offline,feeds,elementEpoch:record[2],revision,previous});
  const times=[...new Set([project.start,project.time,project.end])].sort((a,b)=>a-b);
  return {record:structuredClone(record),evidence,scenario:project.id,
    state:!old?'new':revision===previous.revision?'unchanged':record[2]<old[2]?'older':record[2]===old[2]?'revised':'newer',
    comparisons:times.map(time=>({time,elapsedS:(time-record[2])/1000,delta:old?difference(old,record,time,library):null}))};
}
export function pinProposal(project,proposal){
  const {record,evidence,scenario}=proposal,id=record[0],old=project.records.find(r=>r[0]===id);
  if(scenario!==project.id||(old?elementKey(old):null)!==(evidence.previous?.revision??null)||elementKey(record)!==evidence.revision)
    throw Error('The project or proposed elements changed. Review the catalog proposal again.');
  const rows=old?project.records.map(r=>r===old?structuredClone(record):r):[...project.records,structuredClone(record)];
  return {...project,records:rows,selectedId:id,catalogPins:{...project.catalogPins,[id]:receipt(evidence)}};
}
export function describeCapture(r){
  const utc=t=>t==null?'unknown':new Date(t).toISOString(),since=t=>((r.observed-t)/60000).toFixed(1)+' min';
  const lines=['Element epoch · '+utc(r.elementEpoch),'Captured · '+utc(r.observed),'Display time · '+utc(r.displayTime),
    'Elements '+((r.observed-r.elementEpoch)/3600000).toFixed(2)+' h before capture · '+r.revision,
    'Catalog '+(r.version||'unknown')+(r.offline?' · offline cache':''),
    ...r.feeds.map(f=>f.name+' · '+utc(f.publishedAt)+(f.cached?' · cached':'')),r.orientation,
    'Clouds · '+r.mode+(r.cloudRevision?' · '+r.cloudRevision:'')];
  if(!r.scans.length)lines.push('No observed cloud rasters available');
  else {
    for(const s of r.scans)lines.push(s.name+' · '+utc(s.time)+' · age '+since(s.time));
    if(r.scans.length<5)lines.push('Partial cloud coverage · '+r.scans.length+' of 5 sectors');
    if(r.motionEpoch!=null)lines.push('Motion field age · '+since(r.motionEpoch)+' at capture');
  }
  lines.push('Lightning · '+r.lightning.state+(r.lightning.time==null?' · no observation time':' · '+utc(r.lightning.time)+' · age '+since(r.lightning.time)));
  return lines;
}
