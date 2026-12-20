import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import { buildGraph, newEngine } from '../public/lab-engine.mjs';
import { labTradePlan, labTradeProject, labTradeCSV, solveLabTrade } from '../public/lab-trade.mjs';
import { createScenario } from '../public/scenarios.mjs';
import { studioExample, makeNode } from '../public/studio-script.mjs';

const start=Date.UTC(2026,2,20);
const example=createScenario({start,end:start+60000,lab:{nodes:[
  makeNode('x','constant',{name:'=Column',params:{value:2}}),
  makeNode('clock','elapsed'),
  makeNode('product','expression',{params:{formula:'a*b'},refs:{a:'x',b:'clock'}}),
  makeNode('active','threshold',{params:{threshold:15},refs:{value:'clock'}}),
  makeNode('window','window',{params:{startSeconds:5,endSeconds:55}}),
  makeNode('allowed','and',{refs:{a:'active',b:'window'}}),
  makeNode('axis','fixedVector',{refs:{object:'earth'},params:{frame:'TEME',x:3,y:4,z:0}}),
]}});
const recipe={
  dimensions:[{node:'x',key:'value',values:[1,2,3]}],
  metrics:[
    {node:'product',stat:'mean',direction:'max',relation:'gte',threshold:45},
    {node:'x',stat:'parameter',key:'value',direction:'min'},
    {node:'product',stat:'final'},
    {node:'axis',stat:'rms'},
  ],
  stepSeconds:13,
};

test('grid study handles short final step, vector norm, Pareto objectives and constraints',()=>{
  const before=structuredClone(example),fractions=[];
  const result=solveLabTrade(example,recipe,satellite,null,{onProgress:v=>fractions.push(v)});
  assert.deepEqual(result.rows.map(r=>[r.index,r.rank,r.front,r.m0,r.m1,r.m2,r.m3]),[
    [2,1,1,90,3,180,5],[1,2,1,60,2,120,5],[0,null,null,30,1,60,5],
  ]);
  assert.deepEqual(fractions,[1/3,2/3,1]);
  assert.equal(result.stats.feasible,2);
  assert.equal(result.stats.p50,60);
  assert.equal(result.sensitivity[0].effect,60);
  const csv=labTradeCSV(result);
  assert.match(csv,/'=Column/);
  assert.match(csv,/Pareto front/);
  assert.equal(csv.trim().split('\r\n').length,4);
  assert.deepEqual(example,before);
  const project=labTradeProject(example,JSON.parse(JSON.stringify(result.recipe)),2);
  assert.notEqual(project.id,example.id);
  assert.equal(project.lab.nodes[0].params.value,3);
  assert.equal(example.lab.nodes[0].params.value,2);
});

test('event metrics use solved boundaries and accept menu settings',()=>{
  const result=solveLabTrade(example,{
    dimensions:[{node:'active',key:'relation',values:['gte','lte']}],
    metrics:['duration','coverage','count','longestGap','longest'].map((stat,i)=>({node:'allowed',stat,direction:i?null:'max'})),
    stepSeconds:4,
  },satellite);
  const [large,small]=result.rows;
  assert.equal(large.parameters.p0,'gte');
  assert.ok(Math.abs(large.m0-40)<.01);
  assert.ok(Math.abs(large.m1-200/3)<.02);
  assert.equal(large.m2,1);
  assert.ok(Math.abs(large.m3-15)<.01);
  assert.ok(Math.abs(small.m4-10)<.01);
  assert.ok(Math.abs(small.m3-45)<.01);
});

test('sampled designs are independent, deterministic and stratified for Latin sampling',()=>{
  const sampled={...recipe,method:'latin',samples:12,seed:7,dimensions:[{node:'x',key:'value',min:0,max:12}]};
  const plan=d=>labTradePlan(buildGraph(example),d).cases;
  const latin=plan(sampled);
  assert.equal(new Set(latin.map(p=>Math.floor(p.p0))).size,12);
  const mc={...sampled,method:'monte-carlo'};
  assert.deepEqual(plan(mc),plan({...mc}));
  assert.notDeepEqual(plan(mc),latin);
  assert.notDeepEqual(plan({...mc,seed:8}),plan(mc));
  assert.equal(labTradeProject(example,mc,8).lab.nodes[0].params.value,plan(mc)[8].p0);
});

test('power trade replays a case through the regular Studio engine and excludes unavailable orbital spans',async()=>{
  const project=await studioExample();
  project.end=project.start+3600000;
  project.time=project.start;
  const power={dimensions:[{node:'panel-watts',key:'areaM2',values:[0.1,1]},{node:'panel-charge',key:'loadW',values:[80,160]}],
    metrics:[{node:'panel-charge',stat:'min',direction:'max'},{node:'panel-low',stat:'duration'}]};
  const {rows}=solveLabTrade(project,power,satellite);
  const engine=newEngine(satellite);
  for(const row of rows) {
    const candidate=labTradeProject(project,power,row.index);
    const report=engine.run(candidate,{id:'panel-charge',stepSeconds:30});
    assert.equal(Math.min(...report.series[0].values),row.m0);
  }
  project.records.find(r=>r[0]==='3000000010')[16].start=project.start+120000;
  const partial=solveLabTrade(project,power,satellite);
  assert.ok(partial.rows.every(row=>row.partial&&!row.feasible&&row.m0===null&&row.m1===null));
  assert.equal(partial.stats.count,0);
});

test('invalid recipes and cross-parameter combinations are rejected before use',()=>{
  const plan=spec=>labTradePlan(buildGraph(example),{...recipe,...spec});
  const axis=recipe.dimensions[0];
  assert.throws(()=>plan({dimensions:[axis,axis]}),/once/);
  assert.throws(()=>plan({dimensions:[{...axis,key:'__proto__'}]}),/unsupported/);
  assert.throws(()=>plan({dimensions:[{...axis,values:[Infinity]}]}),/levels/);
  assert.throws(()=>plan({dimensions:[{node:'x',key:'value',min:0,max:1}]}),/range/);
  assert.throws(()=>plan({metrics:[{node:'clock',stat:'duration',direction:'max'}]}),/compatible/);
  assert.throws(()=>plan({metrics:[{node:'clock',stat:'mean'}]}),/objective/);
  assert.throws(()=>plan({samples:1.5}),/whole/);
  assert.equal(plan({samples:2049}).recipe.samples,2049);
  assert.throws(()=>plan({seed:-1}),/seed/);
  assert.throws(()=>plan({stepSeconds:0}),/output step/);
  assert.throws(()=>solveLabTrade(example,{dimensions:[{node:'window',key:'startSeconds',values:[5,58]}],
    metrics:[{node:'window',stat:'duration',direction:'min'}]},satellite),/Case 2/);
  assert.throws(()=>solveLabTrade(example,recipe,satellite,null,{signal:AbortSignal.abort()}),/aborted/);
});
