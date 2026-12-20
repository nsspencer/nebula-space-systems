// Repeat the shipped integrator/export and coverage solver. Keep the
// benchmark's test tiles private to this worker and release on termination.
import * as sat from '/assets/satellite.mjs';
import {createVehicle} from './vehicles.mjs';
import {PRECISE_FORCES} from './forces.mjs';
import {orbitOem} from './analysis-api.mjs';
import {shellRecords} from './trades.mjs';
import {streamCoverage,compactCheckpoint,readCheckpoint} from './coverage-stream.mjs';
import {runtimeFor,executionLabel} from './compute-engine.mjs';
import {localSha256} from './local-sha256.mjs';

const start=Date.UTC(2026,3,1),enc=new TextEncoder(),tiles=new Map();
const now=()=>performance.timeOrigin+performance.now();
let size=0;
function exportArc({days,stepSeconds}){
  const record=createVehicle({kind:'ideal',id:'3900000027',epoch:start,name:'Benchmark',perigeeKm:550,inclination:53,
    propagator:'advanced',forces:{...PRECISE_FORCES,drag:true}},sat);
  const end=start+Math.round(days*86400000);
  const text=orbitOem({start,end,records:[record]},'sat:'+record[0],{objectId:'BENCHMARK',created:start,frame:'GCRF',
    stepSeconds,maxSamples:null},sat);
  const bytes=enc.encode(text);
  // orbitOem rounds its requested spacing to integer milliseconds.
  return {bytes:bytes.length,sha256:localSha256(bytes),samples:Math.ceil((end-start)/Math.round(1000*stepSeconds))+1,
    oem:new Blob([bytes],{type:'text/plain'})};
}
async function grid({spacing,hours,compute,captureTile,checkpoint}){
  if(checkpoint){
    for(const [key,row] of checkpoint.rows)tiles.set(key,row);
    size=checkpoint.bytes;
  }
  const records=shellRecords({planes:3,perPlane:4,inclination:53,phase:10,altitudeKm:550,propagator:'two-body'},start,sat);
  const input={start,end:start+Math.round(hours*3600000),records,targets:[],mask:10,stepSeconds:20,
    grid:{spacing,mode:'refined',streamed:true}};
  const runtime=await runtimeFor({...compute,parallel:'never'});
  const cache={
    async load(keys){return keys.map(k=>{
      const row=tiles.get(k);
      return row&&{...row,value:readCheckpoint(row.compact)};
    });},
    async commit(rows){
      for(const {key,signature,geometry,value} of rows){
        const compact=compactCheckpoint(value);
        if(!compact||tiles.has(key))continue;
        const used=compact.times.byteLength+(signature.length+geometry.length)*2+128;
        if(size+used>compute.cacheMiB*1048576)continue;
        tiles.set(key,{signature,geometry,compact});size+=used;
      }
    }
  };
  try{
    let sent=false;
    const result=await streamCoverage(input,sat,{runtime,store:cache,onTile:t=>{
      if(sent||!t.cells?.length)return;
      // Only the cancellation pass sends a private copy of the first
      // committed block. No project checkpoints are read or written.
      sent=true;
      // Deliver a usable tile to the page. The transfer is part of the
      // first-tile measurement, distinct from the worker's ready time.
      const tile=new Float64Array(t.cells.length*3);
      for(let i=0;i<t.cells.length;i++){
        const {latitude,longitude,coveragePct}=t.cells[i];
        tile.set([latitude,longitude,coveragePct],i*3);
      }
      self.postMessage({progress:t.completed/t.total,tileCenters:t.cells.length,tile,tileReadyAt:now(),
        checkpoint:captureTile?{rows:[...tiles],bytes:size}:undefined},[tile.buffer]);
    }});
    const {cells,...rest}=result;
    // Hash all output fields, including each event boundary. Use bounded
    // pieces to avoid an additional full-grid JSON copy on constrained hosts.
    const digests=[];
    for(let i=0;i<cells.length;i+=128)digests.push(localSha256(enc.encode(JSON.stringify(cells.slice(i,i+128)))));
    return {centers:cells.length,engine:executionLabel(runtime.stats),cachedPairs:runtime.stats.cachedPairs,
      pairs:runtime.stats.pairs,mean:result.meanCoveragePct,tileBytes:size,
      sha256:localSha256(enc.encode(JSON.stringify([rest,digests])))};
  }finally{runtime.close();}
}
self.onmessage=async({data})=>{
  const startedAt=now();
  self.postMessage({progress:0,started:true,startedAt});
  try{
    const result=data.task==='grid'?await grid(data):exportArc(data);
    self.postMessage({result:{...result,startedAt,finishedAt:now()}});
  }
  catch(error){self.postMessage({error:error.message});}
};
