import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {runtimeFor,simdKernel} from '../public/compute-engine.mjs';
import {gridReaders,targetVectors} from '../public/coverage.mjs';

const binary=readFileSync(new URL('../public/compute-kernel.wasm',import.meta.url));
const vector=(latitude,longitude,heightKm=0)=>targetVectors({latitude,longitude,heightKm},lib);
const start=Date.UTC(2026,3,1);
const settings={grid:{mode:'sampled'},attitude:'nadir',halfCone:90,daylight:'any',mask:0,stepSeconds:5};

test('the common horizon cannot remove a visible sample, including the grazing edge of a bundle',async()=>{
  const {instance}=await WebAssembly.instantiate(binary);
  const kernel=simdKernel(instance,1024*1024);
  let seed=95,sparse=0;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(const latitude of [-90,-85,-26,0,43,88,90]){
    const targets=Array.from({length:16},(_,i)=>vector(latitude,((i*2+347)%360)-180,i%3));
    for(const count of [32,33,96,257,1025]){
      const states=new Float64Array(count*6);
      for(let i=0;i<count;i++){
        const a=2*Math.PI*random(),z=2*random()-1;
        const r=6600+random()*800,xy=r*Math.sqrt(1-z*z);
        states.set([xy*Math.cos(a),xy*Math.sin(a),r*z],6*i);
      }
      // Exact tangent and points immediately above and below the horizon
      // for both ends of the bundle, including the odd trailing sample.
      for(const [i,t] of [[0,targets[0]],[count-3,targets.at(-1)]]){
        for(const [j,d] of [-1e-7,0,1e-7].entries()){
          states.set([t.x-1500*t.ny+d*t.nx,t.y+1500*t.nx+d*t.ny,t.z+d*t.nz],6*(i+j));
        }
      }
      for(const sine of [0,.1,.87,1-1e-14]){
        const data=kernel.prepare({states,stride:6,count,sine,refined:false});
        const size=data.bundle(targets,0,targets.length);
        if(size<0)continue;
        sparse++;
        for(const t of targets){
          const all=data.read(t).slice(),filtered=data.read(t,size);
          for(let i=0;i<count;i++)assert.equal((filtered[i>>>5]>>>i)&1,(all[i>>>5]>>>i)&1);
        }
      }
    }
  }
  assert.ok(sparse>100);
});

test('widely scattered sites, higher orbits and tight scratch budgets can use the unfiltered scan',async()=>{
  const {instance}=await WebAssembly.instantiate(binary);
  const states=new Float64Array(3*128);
  for(let i=0;i<128;i++)states[3*i]=i%2?7000:-7000;
  const spec={count:128,stride:3,refined:false,states,sine:0};
  const data=simdKernel(instance,65536).prepare(spec);
  const targets=Array.from({length:16},(_,i)=>vector(0,i*22.5));
  assert.equal(data.bundle(targets,0,16),-1);
  assert.equal(data.bundle(targets,0,4),-1);
  const tight=simdKernel(instance,128*24+16).prepare(spec);
  assert.equal(tight.bundle,null);
  assert.equal(tight.read(targets[0])[0],0xaaaaaaaa);
  const distant=simdKernel(instance,65536).prepare({...spec,states:states.map(v=>6*v)});
  assert.equal(distant.bundle,null);
  assert.equal(distant.read(targets[0])[0],0xaaaaaaaa);
});

test('sampled intervals preserve clipped edges, cross-word runs, gates, field masks and per-asset provenance',async()=>{
  const runtime=await runtimeFor({engine:'auto'},{binary});
  const sites=Array.from({length:53},(_,i)=>vector(2,i*.2-5));
  const span=(a,b)=>({start:start+a*1000,end:start+b*1000});
  for(const count of [32,33,63,64,65,127,129,257]){
    const orbit={record:['46'],start,end:start+5000*count-129,
      member:{id:'sat:46',recordId:'46'},available:[span(5,72),span(119,1400)],allowed:[span(63,1400)],
      state(time){
        const i=Math.floor((time-start)/5000);
        const visible=i<2||i===31||i===32||i===63||i===count-1||i>=125&&i<196;
        return {p:{x:visible?7100:-7100,y:0,z:0},axis:{x:-1,y:0,z:0},sun:{x:i%5?1e8:-1e8,y:0,z:0}};
      }};
    for(const trial of [settings,{...settings,mask:5,daylight:'day',halfCone:18}]){
      const fast=gridReaders([orbit],trial,lib,runtime)[0];
      const scalar=gridReaders([orbit],trial,lib)[0];
      assert.deepEqual(fast.tile(sites),sites.map(scalar));
    }
  }
  assert.ok(runtime.stats.simdSamples>0);
  assert.deepEqual(runtime.stats.fallbacks,[]);
});

test('a seven-day scan at five seconds retains every interval across three scratch budgets',async()=>{
  const sites=Array.from({length:16},(_,i)=>vector(0,170+i*.4));
  const orbit={record:['123'],start,end:start+7*86400000,
    state(time){
      const phase=(time-start)*2*Math.PI/5700000;
      return {p:{x:6900*Math.cos(phase),y:4300*Math.sin(phase),z:5400*Math.sin(phase)}};
    }};
  const baseline=gridReaders([orbit],settings,lib)[0].tile(sites);
  assert.ok(baseline.some(r=>r?.geometric.length>50));
  // The compacted scan uses 3.014 MiB, the unindexed scan 2.783 MiB.
  for(const scratchMiB of [1,3,32]){
    const runtime=await runtimeFor({engine:'auto',scratchMiB},{binary});
    assert.deepEqual(gridReaders([orbit],settings,lib,runtime)[0].tile(sites),baseline);
    const {simdSamples,doubleSamples,fallbacks}=runtime.stats;
    assert.equal(simdSamples+doubleSamples,120960*sites.length);
    assert.equal(simdSamples===0,scratchMiB===1);
    if(scratchMiB===1)assert.ok(fallbacks.some(v=>v.includes('scratch limit')));
    else assert.deepEqual(fallbacks,[]);
  }
});
