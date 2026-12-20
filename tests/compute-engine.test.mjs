import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {computeSettings,defaults,workerLimit} from '../public/compute-settings.mjs';
import {runtimeFor,poolSize,simdKernel} from '../public/compute-engine.mjs';
import {computeCoverage,withCoverageRuntime,workerReport,gridReaders} from '../public/coverage.mjs';
import {streamCoverage} from '../public/coverage-stream.mjs';
import {solveMaskIntervals} from '../public/orbit-analysis.mjs';
import {shellRecords} from '../public/trades.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {attachDevice} from '../public/studio-devices.mjs';
import {coverageInputs} from '../public/definitions.mjs';

const binary=readFileSync(new URL('../public/compute-kernel.wasm',import.meta.url));
const wasm=async options=>runtimeFor({engine:'wasm',parallel:'never',verify:true,...options},{binary});
const start=Date.UTC(2026,3,1);
const records=shellRecords({planes:2,perPlane:1,altitudeKm:600,inclination:53,
  phase:10,propagator:'two-body'},start,lib,new Set(),256);
const input={records,start,end:start+3599997,mask:5,targets:[],grid:{mode:'sampled',spacing:15},stepSeconds:30};
const observer={x:0,y:0,z:0,nx:1,ny:0,nz:0};

test('tuning defaults, hardware limits, nested workers and local overrides',()=>{
  assert.deepEqual(computeSettings({workers:-1,cacheMiB:513,parallel:'other',engine:'cmd'}),defaults);
  assert.equal(workerLimit(defaults,1),1);assert.equal(workerLimit(defaults,16),4);
  const job={grid:Array(1024),orbits:Array(12),start,end:start+3600000,settings:{grid:{mode:'refined'}}};
  assert.equal(poolSize(defaults,job,8),1);
  job.end+=3600000;
  assert.equal(poolSize(defaults,job,8),4);
  assert.equal(poolSize({...defaults,workers:2},job,8),2);
  assert.equal(poolSize({...defaults,parallel:'never'},job,8),1);
  job.settings.grid.mode='sampled';
  assert.equal(poolSize(defaults,job,8),1);
  assert.equal(poolSize({...defaults,parallel:'always'},job,8),4);
});

test('compiled visibility words retain sign, grazing equality, odd rows, and 32/64 boundaries',async()=>{
  const {instance}=await WebAssembly.instantiate(binary);
  const kernel=simdKernel(instance,32*1024*1024);
  for(const count of [1,2,3,30,31,32,33,64,65,3001]){
    for(const mask of [0,5,40,89.999999]){
      const states=new Float64Array(count*6),sine=Math.sin(mask*Math.PI/180);
      for(let i=0;i<count;i++){
        states[i*6]=[0,-1,1,sine,sine-1e-12,sine+1e-12,-2][i%7];
        states[i*6+1]=Math.sqrt(1-sine*sine);
      }
      const bits=kernel.prepare({count,stride:6,states,sine,refined:false}).read(observer);
      for(let i=0;i<count;i++){
        const x=states[i*6],y=states[i*6+1];
        assert.equal((bits[i>>>5]>>>(i%32))&1,+(x>=sine*Math.sqrt(x*x+y*y)));
      }
    }
  }
});

test('turn compression preserves all crossing brackets and extrema, including plateaus and clipped edges',async()=>{
  const {instance}=await WebAssembly.instantiate(binary),kernel=simdKernel(instance,1024*1024);
  let seed=747;
  for(let trial=0;trial<200;trial++){
    const step=31,n=3+trial%49,end=(n-1)*step+1;
    const states=new Float64Array(3*n);
    for(let i=0;i<n;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      states[3*i]=(seed>>>29)-4;states[3*i+1]=1;
    }
    const anchors=kernel.prepare({count:n,stride:3,states,sine:0,refined:true}).read(observer);
    const f=t=>{
      const left=states[3*Math.floor(t/step)],right=states[3*Math.ceil(t/step)];
      return left+(right-left)*(t%step)/step+Math.sin(Math.PI*(t%step)/step)*4;
    };
    assert.deepEqual(solveMaskIntervals(0,end,f,step,anchors),solveMaskIntervals(0,end,f,step));
  }
});

test('sampled SIMD matches aggregate, every stage, sensitivity, mounted sensors and partial end steps',async()=>{
  const runtime=await wasm();
  const project=createScenario({...input,targets:[{id:'site',label:'Site',latitude:0,longitude:0}],coverageDefinitions:[{id:'sample'}]});
  const sensor=attachDevice(project,{kind:'sensor',target:'point:site',law:'nadir',name:'Camera',
    parent:'sat:'+records[0][0],halfCone:30});
  project.lab=sensor.lab;
  project.coverageDefinitions[0].settings={assets:[{id:sensor.id}],grid:input.grid,stepSeconds:30,mask:5};
  for(const trial of [input,{...input,daylight:'day',lighting:'sunlight',sensitivity:true},
        {...input,attitude:'inertial',halfCone:35,daylight:'night'},
        {...input,attitude:'solar',halfCone:82,mask:0},
        {...input,attitude:'track',requiredCount:2},coverageInputs(project)]){
    const output=await streamCoverage(trial,lib,{runtime,store:null,tileSize:59});
    assert.deepEqual(output,computeCoverage(trial,lib));
  }
  assert.ok(runtime.stats.simdSamples>100000);
  assert.equal(runtime.stats.pairs,runtime.stats.auditPairs);
  assert.deepEqual(runtime.stats.fallbacks,[]);
});

test('refined SIMD retains millisecond intervals for fractional, 1 ms and 10 s-aligned endpoints',async()=>{
  const runtime=await wasm();
  for(const duration of [1,5000,10000,10001,1200193,3600000]){
    const trial={...input,end:start+duration,grid:{spacing:30,mode:'refined'},daylight:'day',halfCone:45};
    const output=await streamCoverage(trial,lib,{runtime,store:null});
    assert.deepEqual(output,computeCoverage(trial,lib));
  }
  assert.ok(runtime.stats.simdSamples>50000);
});

test('refined SIMD reuses the exact off-grid times for repeated queries, skipping distant extrema',async()=>{
  const runtime=await wasm();
  let calls=0;
  const orbit={record:records[0],start,end:start+60000,state(t){
    calls++;
    return {p:{x:(t-start-12345)/1000,y:100,z:0}};
  }};
  const [read]=gridReaders([orbit],{mask:0,grid:{mode:'refined'},attitude:'track',daylight:'any'},lib,runtime);
  const first=read.tile([observer]);
  assert.deepEqual(first[0].intervals,[{start:start+12345,end:start+60000}]);
  const evaluations=calls,hits=runtime.stats.reusedStates;
  assert.deepEqual(read.tile([observer]),first);
  assert.equal(calls,evaluations);
  assert.ok(runtime.stats.reusedStates>hits);
  const distant={...observer,x:6000};
  assert.deepEqual(read.tile([distant]),[null]);
  assert.equal(calls,evaluations);
});

test('GPU and WASM failures or memory pressure transparently retain the reference values',async()=>{
  for(const runtime of [await runtimeFor({engine:'gpu',parallel:'never'},{binary:new Uint8Array([0])}),
                        await wasm({scratchMiB:1})]){
    const trial=runtime.settings.engine==='gpu'?input:{...input,end:start+86400000*3,records:records.slice(0,1),stepSeconds:5,grid:{spacing:90}};
    assert.deepEqual(await streamCoverage(trial,lib,{runtime,store:null}),computeCoverage(trial,lib));
    assert.ok(runtime.stats.fallbacks.length>0);
    assert.ok(runtime.stats.doubleSamples>0);
  }
});

test('Workbench policy is scoped to one synchronous request and tracks repeated fallbacks',async()=>{
  const reference=computeCoverage(input,lib);
  const runtime=await wasm(),fallback=await runtimeFor({engine:'wasm'},{binary:new Uint8Array([7])});
  for(let i=0;i<2;i++){
    const start=performance.now();
    const answer=withCoverageRuntime(runtime,()=>{
      assert.deepEqual(withCoverageRuntime(fallback,()=>computeCoverage(input,lib)),reference);
      return computeCoverage(input,lib);
    });
    assert.deepEqual(answer,reference);
    const report=workerReport(runtime,'Workbench',start);
    const replay=workerReport(fallback,'Workbench',start);
    assert.equal(report.engine,'WASM SIMD');assert.equal(replay.engine,'JavaScript');
    assert.ok(replay.fallbacks[0].includes('SIMD'));
    assert.equal(report.simdSamples,replay.doubleSamples);
    assert.ok(report.auditPairs>0);assert.equal(report.auditPairs,report.pairs);
    assert.equal(workerReport(runtime,'Workbench',start),undefined);
  }
});

test('audit aborts a corrupt accelerated tile before checkpoint commit, including synchronous callers',async()=>{
  const runtime=await wasm();
  runtime.tile=(_spec,targets)=>targets.map(()=>null);
  const store={load:async()=>[],commit:async()=>{store.saved=true;}};
  await assert.rejects(streamCoverage(input,lib,{runtime,store}),/Exact coverage comparison failed/);
  assert.equal(store.saved,undefined);
  assert.throws(()=>withCoverageRuntime(runtime,()=>computeCoverage(input,lib)),/Exact grid comparison failed/);
  assert.ok(computeCoverage(input,lib).meanCoveragePct>0);
});
