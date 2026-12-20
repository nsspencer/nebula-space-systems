// Reproduce the CPU benchmark in separate processes to isolate each peak RSS.
// No feeds, browser or shared server needed. Run node validation/coverage-scale.mjs.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {shellRecords} from '../public/trades.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {streamCoverage} from '../public/coverage-stream.mjs';

const specifications=[
  [1,1,120,10,60],[2,4,120,10,60],[8,8,120,10,60],[16,16,120,10,60],
  [2,4,60,2,60],[1,1,20,1,60],[1,1,120,null,null],[2,4,120,10,10,'refined']
];
const start=Date.UTC(2026,3,1);
function task(index){
  const [planes,perPlane,minutes,spacing,stepSeconds,mode='sampled']=specifications[index];
  const records=shellRecords({planes,perPlane,altitudeKm:600,inclination:53,phase:10,propagator:'two-body'},start,lib,new Set(),256);
  const grid=spacing?{mode,spacing,streamed:true}:null;
  const targets=grid?[]:Array.from({length:512},(_,i)=>({latitude:5*Math.floor(i/32)-37.5,longitude:11*i%360-180,label:'Station '+i}));
  return {records,start,end:start+minutes*60000,targets,grid,stepSeconds:stepSeconds??60,mask:5};
}
const round=v=>+v.toFixed(4);
async function sample(index){
  const input=task(index);
  const base=process.memoryUsage().rss;
  const before=process.cpuUsage(),t=performance.now();
  let tiles=0;
  const result=await streamCoverage(input,lib,{store:null,onTile:v=>{if(v.cells)tiles++;}});
  const wall=performance.now()-t,cpu=process.cpuUsage(before);
  const rss=process.resourceUsage().maxRSS/1024;
  const direct=computeCoverage(input,lib);
  // Check every boundary, stage and contributor. Do this after measuring
  // memory so the simultaneous reference result does not affect peak RSS.
  assert.deepEqual(result,direct);
  const rows=result.cells.length?result.cells:result.targets;
  const record={
    satellites:input.records.length,minutes:(input.end-input.start)/60000,locations:rows.length,
    mode:input.grid?input.grid.mode:'points',tiles,
    contacts:rows.reduce((n,r)=>n+r.intervals.length,0),
    meanPct:round(result.meanCoveragePct),wallMs:Math.round(wall),cpuMs:Math.round((cpu.user+cpu.system)/1000),
    baselineMiB:round(base/1048576),peakRssMiB:round(rss),
  };
  if(input.grid?.mode==='refined'){
    record.sampling=[];
    for(const stepSeconds of [60,30,10]){
      const trial=await streamCoverage({...input,stepSeconds,grid:{...input.grid,mode:'sampled'}},lib,{store:null});
      const errors=rows.map((r,i)=>Math.abs(r.contactMs-trial.cells[i].contactMs)/1000);
      record.sampling.push({stepSeconds,meanPct:round(trial.meanCoveragePct),
        absolutePp:round(Math.abs(trial.meanCoveragePct-result.meanCoveragePct)),
        averageContactErrorS:round(errors.reduce((a,b)=>a+b,0)/errors.length),maxContactErrorS:round(Math.max(...errors))});
    }
  }
  return record;
}

if(process.argv[2]!==undefined)console.log(JSON.stringify(await sample(+process.argv[2])));
else{
  console.log(JSON.stringify({node:process.version,cpu:os.cpus()[0].model,os:os.platform(),arch:os.arch()}));
  for(let i=0;i<specifications.length;i++){
    const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),String(i)],{encoding:'utf8',timeout:180000});
    if(child.status!==0)throw Error(child.stderr||child.error?.message);
    console.log(child.stdout.trim());
  }
}
