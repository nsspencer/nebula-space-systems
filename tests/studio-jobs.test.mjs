import test from 'node:test';
import assert from 'node:assert/strict';
import * as sat from 'satellite.js';
import {buildGraph} from '../public/lab-engine.mjs';
import {archivedStudy,labTradePlan,labTradeProject,solveLabTrade,finishLabTrade} from '../public/lab-trade.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {makeNode} from '../public/studio-script.mjs';

const start=Date.UTC(2026,2,20);
const project=createScenario({start,end:start+60000,lab:{nodes:[
  makeNode('x','constant',{params:{value:2}}),
  makeNode('y','constant',{params:{value:4}}),
  makeNode('cost','expression',{params:{formula:'(a-2.2345)*(a-2.2345)'},refs:{a:'x',b:'y'}}),
]}});
const graph=buildGraph(project);
const recipe={method:'optimize',samples:90,dimensions:[{node:'x',key:'value',min:0,max:6}],
  metrics:[{node:'cost',stat:'mean',direction:'min'}]};

test('adaptive search promotes the evaluated optimum, obeys limits and replays from a checkpoint',()=>{
  const cases=[];
  const full=solveLabTrade(project,recipe,sat,null,{onCase:r=>cases.push(r)});
  assert.ok(full.rows[0].m0<1e-10);
  const best=full.rows[0],promoted=labTradeProject(project,recipe,best.index,sat,best.parameters);
  assert.equal(promoted.lab.nodes[0].params.value,best.parameters.p0);
  assert.equal(project.lab.nodes[0].params.value,2);
  let fresh=0;
  assert.deepEqual(solveLabTrade(project,recipe,sat,null,{prior:cases.slice(0,40),onCase:()=>fresh++}),full);
  assert.equal(fresh,full.rows.length-40);
  const limited=solveLabTrade(project,{...recipe,metrics:[...recipe.metrics,{node:'x',stat:'mean',relation:'gte',threshold:3}]},sat);
  assert.ok(limited.rows[0].parameters.p0>=3&&limited.rows[0].parameters.p0<3.001);
});
test('correlated sampling has reproducible bounded draws and the requested correlation',()=>{
  const r={...recipe,method:'correlated',rho:-.75,samples:2048,dimensions:[...recipe.dimensions,{node:'y',key:'value',min:-1,max:1}]};
  const {cases}=labTradePlan(graph,r);
  assert.deepEqual(cases,labTradePlan(graph,r).cases);
  assert.equal(cases.length,2048);
  let x=0,y=0,xy=0;
  for(const {p0,p1} of cases){
    assert.ok(p0>=0&&p0<=6&&Math.abs(p1)<=1);
    x+=(p0-3)**2;y+=p1**2;xy+=(p0-3)*p1;
  }
  assert.ok(Math.abs(xy/Math.sqrt(x*y)-r.rho)<.04);
  assert.throws(()=>labTradePlan(graph,{...r,rho:4}),/correlation/);
});
test('reassembling parallel batches keeps ranks and statistics identical to sequential execution',()=>{
  const r={...recipe,method:'latin',samples:320};
  const parts=Array.from({length:4},(_,index)=>solveLabTrade(project,r,sat,null,{shard:{index,count:4}}));
  assert.ok(parts[0].baseline);
  assert.ok(parts.slice(1).every(p=>p.baseline===null));
  const restored=solveLabTrade(project,r,sat,null,{priorBaseline:parts[0].baseline,shard:{index:0,count:4},prior:parts[0].summaries});
  assert.deepEqual(restored,parts[0]);
  const summaries=parts.flatMap(p=>p.summaries).sort((a,b)=>a.index-b.index);
  assert.deepEqual(finishLabTrade({...parts[0],summaries}),solveLabTrade(project,r,sat));
});
test('archives use recorded measurements and recalculate ranks without trusting saved rankings',()=>{
  const result=solveLabTrade(project,recipe,sat),study={version:1,recipe,result};
  result.rows[0].rank=100;
  assert.equal(archivedStudy(project,study).rows[0].rank,1);
  result.rows[0].parameters.p0=-65;
  assert.throws(()=>archivedStudy(project,study),/parameter/);
});
test('use a bounded burn as a control, target the final altitude and flag unreachable goals',()=>{
  const id='3000000056',owner='sat:'+id;
  const record=createVehicle({id,kind:'ideal',epoch:start,name:'Test',perigeeKm:550,inclination:0,
    sequence:{massKg:100,propellantKg:20,ispSeconds:310,segments:[{type:'impulse',ricMps:[0,50,0]}]}},sat);
  const p=createScenario({records:[record],start,end:start+2900000,lab:{nodes:[makeNode('alt','altitude',{refs:{satellite:owner}})]}});
  const goal={method:'optimize',samples:68,stepSeconds:60,dimensions:[{node:owner,key:'seq1_ricMps1',min:1,max:135}],
    metrics:[{node:'alt',stat:'final',direction:'target',goal:845,tolerance:.01}]};
  const solved=solveLabTrade(p,goal,sat),best=solved.rows[0];
  assert.ok(best.converged&&Math.abs(best.m0-845)<=.01);
  const candidate=labTradeProject(p,goal,best.index,sat,best.parameters);
  assert.equal(candidate.records[0][16].sequence.segments[0].ricMps[1],best.parameters.p0);
  assert.ok(archivedStudy(p,{version:1,recipe:goal,result:solved}).rows[0].converged);
  goal.metrics[0].goal=2600;
  assert.equal(solveLabTrade(p,goal,sat).rows[0].converged,false);
  goal.metrics[0].tolerance=0;
  assert.throws(()=>solveLabTrade(p,goal,sat),/tolerance/);
});
test('joint targets are compared in units of their individual tolerance',()=>{
  const r={...recipe,samples:190,dimensions:[...recipe.dimensions,{node:'y',key:'value',min:1,max:5}],
    metrics:[{node:'x',stat:'mean',direction:'target',goal:1.55,tolerance:.01},
      {node:'y',stat:'mean',direction:'target',goal:4.22,tolerance:.005}]};
  const best=solveLabTrade(project,r,sat).rows[0];
  assert.ok(best.converged,JSON.stringify(best));
  assert.equal(best.targetError,Math.max(Math.abs(best.m0-1.55)/.01,Math.abs(best.m1-4.22)/.005));
});
