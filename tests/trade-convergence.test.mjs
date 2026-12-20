import assert from 'node:assert/strict';
import test from 'node:test';
import * as library from 'satellite.js';
import {createScenario,makeNode,solveLabTrade} from '../analysis.mjs';
import {precisionStudy} from '../public/studio-precision.mjs';
import {decisionChanges} from '../public/trade-convergence.mjs';
import {archivedStudy,labTradeRows} from '../public/lab-trade.mjs';

const start=Date.UTC(2026,11,15);
const p=createScenario({start,end:start+60000,lab:{nodes:[
  makeNode('clock','elapsed'),makeNode('shape','constant',{name:'Shape',params:{value:1}}),
  makeNode('out','expression',{name:'Response',refs:{a:'clock',b:'shape'},params:{formula:'(1-b)*7 + b*(10-abs(a-30))'}}),
  makeNode('pulse','formula',{refs:{a:'clock'},params:{formula:'max(0,10-abs(a-30))'}}),
  makeNode('active','threshold',{refs:{value:'pulse'},params:{threshold:8}}),
]}});
const recipe={dimensions:[{node:'shape',key:'value',values:[0,1,2]}],metrics:[
  {node:'out',stat:'max',direction:'max',relation:'gte',threshold:0}],stepSeconds:20};
const compare=(axis,data=recipe,project=p)=>precisionStudy(project,{kind:'trade',recipe:data,axis},library);

test('a 10 s sample sees the 30 s peak that a 20 s sample misses, with a flip and a true pairwise reversal',()=>{
  const saved=structuredClone(p);
  const result=compare('sample');
  // At elapsed time 30 the function returns 7 + 3b. At the nearest original
  // epochs (20 and 40 seconds) it returns 7 - 7b. b = 2 changes feasibility.
  assert.deepEqual(result.cells.map(c=>[c.case,c.base,c.fine]),[[2,0,10],[3,-7,13]]);
  assert.equal(result.flips,1);
  assert.equal(result.reversals,2);
  assert.deepEqual(result.rows.map(c=>c.reversedWith),[2,1,null]);
  assert.deepEqual(result.rows.map(c=>[c.rank,c.newRank]),[[1,3],[2,2],[null,1]]);
  assert.equal(result.settings.sampleSeconds,20);assert.equal(result.refined.sampleSeconds,10);
  assert.equal(result.refined.eventSeconds,20);
  assert.equal(result.cost.original.nominalChecks,16);assert.equal(result.cost.refined.nominalChecks,28);
  assert.deepEqual(saved,p);
  assert.throws(()=>compare('event'),/refinement/);
});

test('an event-only refinement keeps the measured scalar cadence fixed',()=>{
  const active={...recipe,metrics:[...recipe.metrics,{node:'active',stat:'count',relation:'gte',threshold:1}]};
  const result=compare('event',active);
  assert.equal(JSON.parse(result.run.inputs).axis,'event');
  assert.notEqual(result.run.revision,compare('sample',active).run.revision);
  assert.equal(result.refined.eventSeconds,10);assert.equal(result.refined.sampleSeconds,20);
  assert.ok(result.cells.every(v=>v.metric==='m1'));
  assert.equal(result.flips,3);
  assert.equal(result.reversals,0);
});
const gated=structuredClone(p);
gated.lab.nodes.push(
  makeNode('windows','formula',{refs:{a:'clock'},params:{formula:'max(10-a,10-abs(a-30))'}}),
  makeNode('within','threshold',{refs:{value:'windows'},params:{threshold:8}}),
  makeNode('gated','restrict',{refs:{value:'out',source:'within'}}));
const restricted={...recipe,metrics:[{node:'gated',stat:'max',direction:'max',relation:'gte',threshold:-20}]};
test('a restricted value reveals an implicit search axis and independent steps reproduce the checked ranking',()=>{
  const coarse=solveLabTrade(gated,restricted,library),r=compare('event',restricted,gated);
  assert.equal(coarse.recipe.eventStep,undefined);
  assert.equal(r.settings.series.find(v=>v.id==='within').gate,true);
  assert.equal(r.refined.sampleSeconds,20);
  assert.equal(r.refined.eventSeconds,10);
  assert.equal(r.cost.original.scalarSamples,16);
  assert.equal(r.cost.refined.scalarSamples,16);
  assert.equal(r.cost.refined.eventProbes,28);
  assert.equal(r.flips,1);
  assert.equal(r.reversals,2);
  const fine=solveLabTrade(gated,{...restricted,eventStep:10},library);
  assert.deepEqual(fine.rows.map(c=>[c.index,c.rank]),[[2,1],[1,2],[0,3]]);
  assert.deepEqual(fine.experiment.timing,{sampleSeconds:20,eventSeconds:10,linked:false,boundaryMs:1});
  assert.equal(fine.experiment.estimate.eventProbes,28);
  assert.equal(fine.experiment.estimate.nominalSamples,44);
  assert.notEqual(fine.experiment.revision,coarse.experiment.revision);
  for(const row of r.cells)assert.equal(fine.rows.find(v=>v.index===row.case-1).m0,row.fine);
  const rows=labTradeRows(fine);
  assert.equal(rows[1][rows[0].indexOf('Event search s')],10);
  assert.equal(rows[1][rows[0].indexOf('Step s')],20);
  const sampled=compare('sample',{...restricted,eventStep:10},gated);
  assert.equal(sampled.refined.eventSeconds,10);
  assert.equal(sampled.refined.sampleSeconds,10);
  assert.equal(compare('event',{...restricted,stepSeconds:.1,eventStep:10},gated).refined.eventSeconds,5);
  assert.throws(()=>compare('event',{...restricted,eventStep:.1},gated),/supported refinement/);
  for(const eventStep of [0,-1,NaN,86401])assert.throws(()=>solveLabTrade(gated,{...restricted,eventStep},library),/event search step/);
});
test('archived measurements cannot be silently reattributed to another seed, timing or threshold',()=>{
  const result=solveLabTrade(gated,restricted,library);
  const bundle=JSON.parse(JSON.stringify({version:1,recipe:restricted,result}));
  assert.deepEqual(archivedStudy(gated,bundle).rows,result.rows);
  for(const delta of [{eventStep:2},{seed:652},{metrics:[{...restricted.metrics[0],threshold:50}]}])
    assert.throws(()=>archivedStudy(gated,{...bundle,recipe:{...restricted,...delta}}),/study revision/);
  delete bundle.result.experiment;
  assert.equal(archivedStudy(gated,bundle).stats.feasible,result.stats.feasible);
  bundle.result.recipe.eventStep=8;
  assert.throws(()=>archivedStudy(gated,bundle),/measurement recipe/);
});

test('ties, exclusions and dropped data cannot masquerade as reversals',()=>{
  const row=(index,m0,partial=false)=>({index,m0,parameters:{p0:index},partial,feasible:!partial});
  const original={recipe,titles:{m0:'Score'},rows:[row(0,9),row(1,9),row(2,8),row(3,7)]};
  const next={rows:[row(1,10),row(0,9),row(3,9),row(2,null,true)]};
  const r=decisionChanges(original,next,{objectives:[{metric:'m0'}]});
  assert.equal(r.unknown,1);assert.equal(r.flips,0);assert.equal(r.reversals,0);
  next.rows[0].parameters.p0=3;
  assert.throws(()=>decisionChanges(original,next,{objectives:[{metric:'m0'}]}),/Design changed/);
});

test('adaptive searches replay the visited designs without drawing new points or treating targets as limits',()=>{
  const search={...recipe,method:'optimize',samples:5,dimensions:[{node:'shape',key:'value',min:0,max:2}],
    metrics:[{node:'out',stat:'max',direction:'target',goal:5,tolerance:1}]};
  const coarse=solveLabTrade(p,search,library);
  const r=compare('sample',search);
  assert.deepEqual(r.rows.map(v=>v.parameters),coarse.rows.map(v=>v.parameters));
  assert.ok(r.rows.some(v=>v.reasons.includes('Target tolerance')&&v.original!==v.refined));
  assert.deepEqual(r.rows,compare('sample',search).rows);
});

const study=createScenario({start,end:start+3600000,
  records:[{kind:'ideal',epoch:start,name:'Polar',perigeeKm:550,inclination:53}],
  coverageDefinitions:[{id:'survey',name:'Survey',settings:{grid:{spacing:30},stepSeconds:120},
    figures:[{name:'Contact',metric:'longestGapS',statistic:'p95',threshold:3300,relation:'lte'}]}]});

test('resolution comparison retains changed cells, effective inputs, and threshold flips without matching centers by array order',()=>{
  for(const axis of ['spacing','time']){
    const options={kind:'coverage',id:'coverage:survey',axis};
    const r=precisionStudy(study,options,library);
    assert.ok(r.changes.totals.flips>0);
    assert.equal(r.changes.totals.removedCenters+r.changes.totals.addedCenters,0);
    assert.equal(r.changes.rows.filter(row=>(row[5]<=3300)!==(row[6]<=3300)).length,r.changes.totals.flips);
    assert.ok(r.changes.rows.every(([lat,lon,a,b])=>axis==='time'?lat===a&&lon===b:Math.abs(lat-a)===7.5&&Math.abs(lon-b)===7.5));
    assert.equal(r.run.settings.original.grid.spacing,30);
    assert.equal(r.cost.refined.count,axis==='time'?72:288);
    const compact=precisionStudy(study,{...options,saveCells:false},library);
    assert.equal(compact.changes.totals.flips,r.changes.totals.flips);
    assert.equal(compact.changes.rows.length,0);
  }
});

test('a grid trade varies resolution only for the chosen coverage definition',()=>{
  const r={dimensions:[{node:'coverage:survey',key:'mask',values:[0,10]}],
    metrics:[{node:'coverage:survey',stat:'meanCoveragePct',direction:'max'}]};
  const result=compare('spacing:coverage:survey',r,study);
  assert.equal(result.refined.grids[0].spacing,15);
  assert.equal(result.refined.grids[0].stepSeconds,120);
  assert.equal(result.cells.length,2);
  assert.equal(study.coverageDefinitions[0].settings.grid.spacing,30);
  r.dimensions=[{node:'coverage:survey',key:'spacing',values:[10,20]}];
  assert.throws(()=>compare('spacing:coverage:survey',r,study),/cannot also be refined/);
});
