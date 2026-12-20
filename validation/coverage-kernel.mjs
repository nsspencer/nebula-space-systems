// Isolate the sampled contact kernel, including interval creation. This
// deliberately excludes orbit setup, voting, checkpoints, reports and UI.
// Run node validation/coverage-kernel.mjs on the machine of interest.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {runtimeFor,simdKernel} from '../public/compute-engine.mjs';
import {coverageGrid,coveragePlan,gridReaders,targetVectors} from '../public/coverage.mjs';
import {shellRecords} from '../public/trades.mjs';

const binary=await readFile(new URL('../public/compute-kernel.wasm',import.meta.url));
const runtime=await runtimeFor({engine:'auto',parallel:'never'},{binary});
const {instance}=await WebAssembly.instantiate(binary);
const kernel=simdKernel(instance,32*1024*1024);
// Same f64 implementation and event decoder, explicitly scan every time.
const full={settings:runtime.settings,tile(spec,targets,baseline,masked){
  const data=kernel.prepare(spec);
  return targets.map(t=>masked(t,data.read(t),0,false));
}};
const grid={spacing:1,mode:'sampled',streamed:true};
const sites=coverageGrid(grid).map(c=>targetVectors(c,lib));
const start=Date.UTC(2026,3,1);
const records=shellRecords({planes:2,perPlane:4,altitudeKm:600,inclination:53,
  phase:10,propagator:'two-body'},start,lib,new Set(),256);
const tiles=[];
for(let i=0;i<sites.length;i+=512)tiles.push(sites.slice(i,i+512));
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
for(const hours of [2,24]){
  const input={grid,start,end:start+hours*3600000,stepSeconds:60,records,mask:5};
  const {orbits,settings}=coveragePlan(input,lib).next().value;
  const all=gridReaders(orbits,settings,lib,full),fast=gridReaders(orbits,settings,lib,runtime);
  let contacts=0;
  for(const tile of tiles)for(let j=0;j<all.length;j++){
    const rows=fast[j].tile(tile);
    assert.deepEqual(rows,all[j].tile(tile));
    for(const row of rows)contacts+=row?.geometric.length??0;
  }
  function measure(readers){
    const t=performance.now();
    for(const tile of tiles)for(const solve of readers)solve.tile(tile);
    return performance.now()-t;
  }
  const a=[],b=[];
  for(let i=0;i<5;i++){
    a.push(measure(all));
    b.push(measure(fast));
  }
  assert.equal(runtime.stats.fallbacks.length,0);
  console.log({hours,spacecraft:records.length,centers:sites.length,contacts,
    fullScanMs:Math.round(median(a)),groupedMs:Math.round(median(b)),speedup:+(median(a)/median(b)).toFixed(2)});
}
