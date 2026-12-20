import * as library from '/assets/satellite.mjs';
import {estimateOrbit,sampleTimes,replayForecasts,recoveredVehicle} from './orbit-estimation.mjs';
import {readOrbitFile,attitudeAt,samplesInTeme} from './orbit-exchange.mjs';
import {createVehicle} from './vehicles.mjs';
import {PRECISE_FORCES} from './forces.mjs';
import {exchangeRecord} from './frame-metadata.mjs';
import {fileIdentity,estimationRun} from './estimation-provenance.mjs';

async function readProduct(file){
  if(!/\.gz$/i.test(file.name))return readOrbitFile(await file.text());
  if(!self.DecompressionStream)throw new Error('Unzip the file first in this browser.');
  const reader=file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder=new TextDecoder();
  let text='',length=0;
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    length+=value.length;
    self.postMessage({progress:'Reading '+(length/1048576).toFixed(1)+' MiB uncompressed'});
    text+=decoder.decode(value,{stream:true});
  }
  return readOrbitFile(text+decoder.decode());
}

async function run({action,file,request}){
  if(action==='read'){
    const rows=await readProduct(file),identity=await fileIdentity(file);
    return rows.map(arc=>({...arc,fileIdentity:identity}));
  }
  if(action==='trackingPreview'||action==='tracking'){
    const {readTracking,estimateTracking}=await import('./tracking-estimation.mjs');
    const {file,...config}=request,raw=await file.text();
    if(action==='tracking')return estimateTracking({...config,product:raw},library,progress=>self.postMessage({progress}));
    const {measurements,eop}=readTracking(raw);
    return {start:measurements[0].t,end:measurements.at(-1).t,count:measurements.length,eopDays:eop?.length??0,
      ids:[...new Set(measurements.map(m=>m.station))],kinds:[...new Set(measurements.map(m=>m.kind))]};
  }
  if(action==='trackingInsert'){
    const {name,rows,metadata}=request;
    const record=createVehicle({kind:'ephemeris',name,source:JSON.stringify(rows)},library);
    record[16].trackingFit=metadata;
    return record;
  }
  if(action==='oem'||action==='czml'){
    const {orbitOem,orbitCzml}=await import('./analysis-api.mjs');
    const write=action==='oem'?orbitOem:orbitCzml;
    let revision;
    const text=write(request.project,request.id,{...request.options,
      onMetadata:m=>{revision=m.run.revision;},
      onProgress:(done,total)=>self.postMessage({progress:'Sampling orbit · '+done.toLocaleString()+' / '+total.toLocaleString()})},library);
    return {text,revision};
  }
  if(action==='replay')return replayForecasts(request,library,progress=>self.postMessage({progress}));
  if(action==='recoverForecast')return recoveredVehicle(request,library);
  if(action==='compare')return estimateOrbit(request,library,progress=>self.postMessage({progress}));
  const {trial,arc,start,end,axis,stepSeconds}=request;
  const forces=trial?.[16]?.forces;
  const lower=Math.max(start,arc.start),upper=Math.min(end,arc.end);
  if(!(upper>lower))throw new Error('Select times inside this segment.');
  if(action==='attitude'){
    const times=stepSeconds?sampleTimes(lower,upper,stepSeconds):arc.rows.map(r=>r[0]).filter(t=>t>=lower&&t<=upper);
    if(!times.length)throw new Error('Select one or more attitude samples.');
    return times.map(t=>attitudeAt(arc,t,axis,forces,library));
  }
  const samples=samplesInTeme(arc,forces,library,lower,upper);
  const name=arc.name.slice(0,60);
  const record=createVehicle({name:name+' · '+arc.type,kind:'ephemeris',source:JSON.stringify(samples)},library);
  record[16].exchange=exchangeRecord(arc,forces,request.fileName,samples[0][0],samples.at(-1)[0]);
  if(action==='insert')return record;
  if(action!=='seed')throw new Error('Unknown orbit operation.');
  // Position-only products need a strictly earlier history for initialization.
  // Do not initialize at the first position with a centered velocity estimate.
  if(!arc.velocity&&samples.length<9)throw new Error('Select at least nine SP3 positions to seed an initial velocity.');
  const row=arc.velocity?samples[0]:samplesInTeme(arc,forces,library,samples[0][0],samples[8][0]).at(-1);
  const seed=createVehicle({kind:'ideal',epoch:row[0],name:name+' · seed',propagator:'advanced',
    forces:{...PRECISE_FORCES,...forces},
    definition:{sourceType:'cartesian',frame:'TEME',positionKm:row.slice(1,4),velocityKmS:row.slice(4)}},library);
  seed[16].exchange=record[16].exchange;
  return seed;
}

self.onmessage=async({data})=>{
  try{
    const manifest=await estimationRun(data.context,data.action,data.request);
    self.postMessage({result:await run(data),manifest});
  }
  catch(err){self.postMessage({error:err.message})}
};
