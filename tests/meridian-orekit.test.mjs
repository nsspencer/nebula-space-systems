import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {readFileSync} from 'node:fs';
import {coverageBatch,coveragePlan,gridAssembler,withCoverageRuntime} from '../public/coverage.mjs';
import {runtimeFor} from '../public/compute-engine.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {locationMetrics} from '../public/figures.mjs';

const ref=JSON.parse(readFileSync('validation/meridian-reference.json','utf8'));
const projects=['one-or-more','two-or-more'].map(name=>
  importScenario(readFileSync('validation/inputs/Meridian/'+name+'.json','utf8')));
const original=projects.map(p=>coverageInputs(p));
const votes=[1,2];

test('Meridian J2 orbit ensemble matches Orekit at every 60 s sampled grid location and both simultaneous counts',async()=>{
  assert.deepEqual(original[0],{...original[1],requiredCount:1});
  assert.equal(original[1].requiredCount,2);
  const runtime=await runtimeFor({engine:'wasm'},{binary:readFileSync('public/compute-kernel.wasm')});
  try{
    const {grid,settings,orbits,start,end}=coveragePlan(original[0],lib).next().value;
    const solve=withCoverageRuntime(runtime,()=>coverageBatch(orbits,settings,lib));
    assert.equal(grid.length,64800);
    const assemblers=votes.map(requiredCount=>gridAssembler({...settings,requiredCount},start,end));
    const weighted=[0,0];
    for(let i=0;i<grid.length;i+=256){
      const places=grid.slice(i,i+256),rows=solve(places);
      for(const [j,place] of places.entries()){
        assert.equal(place.latitude,Math.floor((i+j)/360)-89.5);
        assert.equal(place.longitude,(i+j)%360-179.5);
        for(const count of votes){
          const site=assemblers[count-1](place,rows[j]);
          weighted[count-1]+=site.coveragePct*site.areaKm2/grid.areaKm2;
          const metrics=locationMetrics(site,{start,end});
          const expected=ref.sampled[count][i+j];
          for(const [k,key] of ref.columns.entries()){
            const a=metrics[key],b=expected[k];
            if(a!==b&&!(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-9))
              assert.fail(place.label+' · '+count+'+ '+key+' '+a+' vs '+b);
          }
        }
      }
    }
    for(const n of votes)assert.ok(Math.abs(weighted[n-1]-ref.summary[n].meanCoveragePct)<1e-9);
  }finally{runtime.close();}
});

test('refined overlap times agree with direct Orekit topocentric roots at 24 probes including grazing and polar sites',async()=>{
  const input={...original[0],grid:{...original[0].grid,mode:'refined'}};
  const {settings,orbits,start,end}=coveragePlan(input,lib).next().value;
  const runtime=await runtimeFor({engine:'wasm',verify:true},{binary:readFileSync('public/compute-kernel.wasm')});
  try{
    const places=ref.refined[1].map(({latitude,longitude})=>({latitude,longitude,heightKm:0}));
    const rows=withCoverageRuntime(runtime,()=>coverageBatch(orbits,settings,lib))(places);
    for(const n of votes){
      const assemble=gridAssembler({...settings,requiredCount:n},start,end);
      for(const [i,place] of places.entries()){
        const site=assemble(place,rows[i]),expected=ref.refined[n][i];
        assert.equal(site.intervals.length,expected.intervals.length);
        assert.equal(site.maxSimultaneous,expected.metrics[5]);
        for(const [j,w] of site.intervals.entries()){
          const [rise,set]=expected.intervals[j];
          assert.ok(Math.abs((w.start-start)-1000*rise)<2);
          assert.ok(Math.abs((w.end-start)-1000*set)<2);
        }
        assert.ok(Math.abs(site.longestGapMs-expected.metrics[1]*1000)<2);
      }
    }
  }finally{runtime.close();}
});
