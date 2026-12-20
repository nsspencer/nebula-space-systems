import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {readFileSync} from 'node:fs';
import {shellRecords} from '../public/trades.mjs';
import {coverageTimeStep,gridReaders,coverageEstimate,coverageAccumulator,attachCoverageTimeline,
  computeCoverage,appendContactBlock} from '../public/coverage.mjs';
import {streamCoverage} from '../public/coverage-stream.mjs';
import {runtimeFor} from '../public/compute-engine.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {createReport,exportReport,importReport} from '../public/reports.mjs';

const start=Date.UTC(2026,10,1),day=86400000;
const records=shellRecords({planes:1,perPlane:1,inclination:53,altitudeKm:600,phase:0,propagator:'j2'},start,lib);
const settings={grid:{spacing:90,mode:'sampled'},stepSeconds:137,mask:10,halfCone:90,attitude:'nadir',daylight:'any'};
const block=coverageTimeStep(settings.grid,settings.stepSeconds);

test('time blocks preserve the original sample grid, a seam pass and the final short bin',()=>{
  const end=start+2*block+12007;
  const times=[],step=settings.stepSeconds*1000;
  const model={record:records[0],start,end,state(t){
    times.push(t);
    return {p:{x:Math.abs(t-start-block)<=step||t>=end-12007?7000:-7000,y:0,z:0}};
  }};
  const [reader]=gridReaders([model],settings,lib);
  assert.equal(reader.parts,3);
  const target={x:6378,y:0,z:0,nx:1,ny:0,nz:0};
  const contacts=reader.tile([target])[0];
  assert.deepEqual(contacts.intervals,[{start:start+block-step,end:start+block+step},{start:end-12007,end}]);
  assert.deepEqual(reader(target),contacts);
  assert.equal(times.length,Math.ceil((end-start)/step));
  assert.ok(times.every((t,i)=>t===start+i*step+Math.floor(Math.min(end-start-i*step,step)/2)));
});

test('stitching retains individual stage cuts and joins only adjoining equal pointing phases',()=>{
  const a={id:'a',geometric:[{start:1,end:10}],intervals:[{start:2,end:9}],pointing:[{start:5,end:10,phase:'slew'}]};
  const b={id:'a',geometric:[{start:10,end:26}],intervals:[{start:11,end:26}],pointing:[{start:10,end:15,phase:'slew'},{start:15,end:16,phase:'settle'}]};
  const joined=appendContactBlock(appendContactBlock(null,a),b);
  assert.deepEqual(joined.geometric,[{start:1,end:26}]);
  assert.equal(a.geometric[0].end,10);
  assert.equal(joined.intervals.length,2);
  assert.deepEqual(joined.pointing,[{start:5,end:15,phase:'slew'},{start:15,end:16,phase:'settle'}]);
});

test('J2 custom coverage over 50 days survives reload, interruption, extension, and a frozen report',async()=>{
  const end=start+51*day+313;
  const project=createScenario({start,end:end+15*day,records,coverageDefinitions:[{id:'long',settings,window:{start,end}}]});
  const input=coverageInputs(importScenario(exportScenario(project,{includePrivate:true})),'long');
  assert.equal(coverageEstimate(input).windows,8);
  const chunks=new Map();
  const store={load:async keys=>keys.map(k=>chunks.get(k)),commit:async list=>{
    for(const item of list)chunks.set(item.key,structuredClone(item));
  }};
  const stop=new AbortController();
  const runtime=await runtimeFor({engine:'wasm',verify:true},{binary:readFileSync('public/compute-kernel.wasm')});
  try{
    const opts={runtime,store};
    await assert.rejects(streamCoverage(input,lib,{...opts,signal:stop.signal,onTile:({block})=>{
      if(block===3)stop.abort();
    }}),{name:'AbortError'});
    assert.equal(chunks.size,3);
    let last;
    const result=await streamCoverage(input,lib,{...opts,onTile:t=>last=t});
    assert.equal(last.reused,24);
    assert.equal(last.total,64);
    assert.equal(result.satellites[0].missingMs,0);
    assert.ok(result.cells.some(s=>s.intervals.at(-1)?.end>start+50*day));
    assert.deepEqual(result,computeCoverage(input,lib));
    const report=createReport('Long study',input,result,project.coverageDefinitions[0]);
    assert.deepEqual(importReport(exportReport(report,{includePrivate:true})).result,result);
    const extended=await streamCoverage({...input,end:end+8*day},lib,{...opts,onTile:t=>last=t});
    assert.equal(last.reused,7*8);
    assert.equal(last.blocks,9);
    assert.equal(extended.missingMs,0);
  }finally{runtime.close();}
});

test('compact curves cross hourly boundaries without dropping coincident times or partial milliseconds',()=>{
  const packets=[],end=start+day;
  const regular=coverageAccumulator(start,end,2);
  const compact=coverageAccumulator(start,end,2,false,chunk=>packets.push(structuredClone(chunk,{transfer:[chunk.buffer]})));
  const intervals=Array.from({length:38000},(_,i)=>({start:start+i*2000,end:start+i*2000+135.5}));
  for(const acc of [regular,compact])for(let j=0;j<2;j++)acc.add({intervals,areaKm2:1,coveragePct:4});
  const result=compact.finish();
  assert.ok(packets.length>=3);
  attachCoverageTimeline(result,packets);
  assert.deepEqual(result,regular.finish());
  assert.equal(result.series.length,76001);
  assert.equal(packets.length,0);
});
