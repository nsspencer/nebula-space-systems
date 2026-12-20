import test from 'node:test';
import assert from 'node:assert/strict';
import * as sat from 'satellite.js';
import {coverageExperiment,experimentBatches,engineeringExperiment,engineeringDesign,engineeringChanges,
  promoteEngineeringDesign,revisionOf} from '../analysis.mjs';
import {tradeDesign} from '../public/trades.mjs';
import {coverageDefinition} from '../public/definitions.mjs';
import {createScenario} from '../analysis.mjs';
import {coverageRecipe,labTradePlan,solveLabTrade} from '../public/lab-trade.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {pntExample} from '../public/pnt-example.mjs';
import {engineeringFixture} from '../public/engineering-mission.mjs';
import {designCases} from '../public/engineering-trades.mjs';
import {designSeries} from '../public/experiment.mjs';
const start=Date.UTC(2026,6,1);
test('a billion-point design supports exact random access, sharding and cancellation without enumerating the product',()=>{
  const values=Array.from({length:1000},(_,i)=>i);
  const series=designSeries({method:'grid',dimensions:['x','y','z'].map(id=>({id,values}))});
  assert.equal(series.length,1e9);
  assert.deepEqual(series.at(-1),{x:999,y:999,z:999});
  const controller=new AbortController();
  const batches=experimentBatches(series,{start:111222333,size:2,stride:3,signal:controller.signal});
  assert.deepEqual(batches.next().value.map(v=>v.parameters),[{x:111,y:222,z:333},{x:111,y:222,z:336}]);
  controller.abort();assert.throws(()=>batches.next(),{name:'AbortError'});
});
test('coverage and Workbench share typed inputs, constraints, RNG and exact sample order',()=>{
  for(const method of ['latin','monte-carlo','grid']){
    const d=coverageDefinition({id:'region',sweep:{method,seed:123,samples:3507,
      dimensions:[{parameter:'mask',values:[1,10,25]},{parameter:'inclination',values:[30,45,60]}],
      constraints:[{metric:'longestGapS',relation:'lte',threshold:5000}]}});
    const p=createScenario({start,end:start+86400000,records:[{kind:'ideal',epoch:start,name:'Survey',perigeeKm:550,inclination:60}],
      targets:[{latitude:20,longitude:50,label:'Station'}],coverageDefinitions:[d]});
    const g=buildGraph(p),recipe=coverageRecipe(g,'coverage:region');
    const coverage=coverageExperiment(d.sweep),workbench=labTradePlan(g,recipe),vectors=tradeDesign(d);
    assert.equal(coverage.parameters[0].unit,'°');
    assert.equal(workbench.experiment.parameters[0].type,'number');
    assert.equal(coverage.seed,workbench.experiment.seed);
    assert.equal(coverage.constraints[0].threshold,workbench.experiment.constraints[0].threshold);
    assert.equal(coverage.estimate.evaluations,workbench.cases.length);
    for(const [i,v] of vectors.entries())assert.deepEqual(workbench.cases[i],{p0:v.mask,p1:v.inclination});
  }
});
test('revision keys ignore JSON ordering and change with constraints',()=>{
  assert.equal(revisionOf({k:1,m:2}),revisionOf({m:2,k:1}));
  const a={parameter:'mask',values:[0,5,10]},b={...a,values:[0,6,10]};
  assert.notEqual(coverageExperiment(a).revision,coverageExperiment(b).revision);
});
test('scalar studies pass the old channel limit and preserve extrema',()=>{
  const p=createScenario({start,end:start+21000000,lab:{nodes:[makeNode('x','constant',{params:{value:2}})]}});
  const result=solveLabTrade(p,{method:'grid',stepSeconds:.1,dimensions:[{node:'x',key:'value',values:[1,2]}],
    metrics:[{node:'x',stat:'max',direction:'max'}]},sat);
  assert.deepEqual(result.rows.map(r=>r.m0),[2,1]);
});
test('engineering preserves typed design changes and creates an independent scenario',()=>{
  const p=pntExample(),c=engineeringFixture(p),original=structuredClone(p);
  c.study.alternatives=[];
  c.study.variables=[{enabled:true,path:'operations.instrument.angularLimitDeg',low:20,high:75}];
  Object.assign(c.study,{search:'grid',designBudget:50000,levels:50000});
  const plan=engineeringExperiment(c,p),cases=designCases(c),selected=engineeringDesign(c,'Search 50000');
  assert.equal(plan.estimate.count,50001);
  assert.equal(64,plan.inputRevision.length);
  assert.equal(cases.at(-1).name,selected.name);
  assert.equal(selected.config.operations.instrument.angularLimitDeg,75);
  assert.equal(engineeringChanges(plan,c,selected)[0].after,75);
  const next=promoteEngineeringDesign(p,c,selected.name);
  assert.notEqual(next.id,p.id);assert.deepEqual(p,original);
  assert.equal(next.workspace.engineering.operations.instrument.angularLimitDeg,75);
});
