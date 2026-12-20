import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as satellite from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {buildGraph} from '../public/lab-engine.mjs';
import {coverageRecipe,labTradeOptions,labTradePlan,solveLabTrade,labTradeProject,archivedStudy,studyShell} from '../public/lab-trade.mjs';
import {atlanticExample} from '../public/studio-script.mjs';
import {solveTrade,varyOrbit} from '../public/trades.mjs';
import {coverageDefinition,coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {attachTrajectory,withStudyArcs} from '../public/trajectory.mjs';
import {evaluateFigures} from '../public/figures.mjs';

const node='coverage:station';
const run=(project,recipe)=>solveLabTrade(project,recipe,satellite,astronomy);
const reopen=p=>importScenario(exportScenario(p,{includePrivate:true}));
const ranked=r=>r.rows.map(row=>[row.index,row.parameters,row.rank,row.feasible,row.m0,row.m1,row.m2]);

test('a generated shell round trips legacy cases, combines repeated limits and drives live outputs',async()=>{
  const p=await atlanticExample(),i=p.coverageDefinitions.findIndex(d=>d.id==='station');
  // Use a colliding ID in a separate spacecraft to exercise deterministic ID allocation.
  const extra=structuredClone(p.records[0]);
  extra[0]='3900000000';p.records.push(extra);
  const definition=p.coverageDefinitions[i]=coverageDefinition({...p.coverageDefinitions[i],
    sweep:{constellation:{perPlane:2,phase:30},dimensions:[{parameter:'planes',values:[1,2,3]},{parameter:'altitudeKm',values:[460,510]}],
      objectives:[{metric:'meanCoveragePct',direction:'max'}],
      constraints:[{metric:'spacecraft',relation:'gte',threshold:3},{metric:'spacecraft',relation:'lte',threshold:4}]}
  });
  const expected=solveTrade(p,definition,satellite),recipe=coverageRecipe(buildGraph(p),node);
  recipe.metrics.push({node:'gap-value',stat:'mean'},{node,stat:'figure:gap'});
  const actual=run(p,recipe);
  assert.equal(actual.baseline.parameters.p0,'No shell');
  assert.equal(actual.stats.feasible,2);
  assert.deepEqual(actual.rows.map(r=>[r.index,r.m0,r.m1,r.feasible]),expected.rows.map(r=>[r.index,r.meanCoveragePct,r.spacecraft,r.feasible]));
  assert.ok(actual.rows.every(r=>Math.abs(r.m2-r.m3)<1e-6));
  const chosen=actual.rows[0],promoted=reopen(labTradeProject(p,recipe,chosen.index,satellite));
  assert.equal(promoted.records.length,p.records.length+4);
  assert.deepEqual(promoted.records.slice(0,p.records.length).map(r=>r[0]),p.records.map(r=>r[0]));
  const input=coverageInputs(promoted,'station');
  assert.equal(input.records.length,4);
  assert.equal(computeCoverage(input,satellite).meanCoveragePct,chosen.m0);
  for(const def of p.coverageDefinitions.filter(d=>d.id!=='station'))
    assert.deepEqual(coverageInputs(promoted,def.id).records.map(r=>r[0]),coverageInputs(p,def.id).records.map(r=>r[0]));
  assert.deepEqual(ranked(run(reopen(p),recipe)),ranked(actual));
  assert.deepEqual(ranked(archivedStudy(p,{version:1,recipe,result:actual})),ranked(actual));
});

test('mixed starting orbits retain authored property references and expose a truthful baseline',async()=>{
  const p=await atlanticExample();
  p.records[1]=varyOrbit(varyOrbit(p.records[1],'altitudeKm',630,satellite),'inclination',61,satellite);
  p.records[2]=varyOrbit(p.records[2],'propagator','j2',satellite);
  const graph=buildGraph(p),inputs=labTradeOptions(graph).inputs.filter(f=>f.node===node);
  assert.deepEqual(inputs.filter(f=>f.mixed).map(f=>f.key),['altitudeKm','inclination','propagator']);
  const sat='sat:'+p.records[0][0];
  const recipe={dimensions:[{node,key:'altitudeKm',values:[510,590]},{node,key:'inclination',values:[53]},
    {node:sat,key:'raan',values:[27]}],metrics:[{node,stat:'meanCoveragePct',direction:'max'}]};
  const result=run(p,recipe);
  assert.equal(result.baseline.parameters.p0,'Mixed');
  assert.equal(result.baseline.m0,computeCoverage(coverageInputs(p,'station'),satellite).meanCoveragePct);
  const promoted=labTradeProject(p,recipe,0,satellite);
  assert.equal(promoted.records[0][6],27);
  assert.ok(promoted.records.every(r=>r[5]===53&&r[16].definition.perigeeKm===510));
  assert.equal(p.records[1][16].definition.perigeeKm,630);
  assert.throws(()=>labTradePlan(graph,{...recipe,dimensions:[...recipe.dimensions,{node:sat,key:'perigeeKm',values:[510]}]}),/single control/);
});

test('bounded search visits small mixed discrete spaces once, rejects tampering and replays integer levels',async()=>{
  const p=await atlanticExample(),recipe={method:'optimize',samples:16,seed:188,
    shells:[studyShell(node,{mode:'extend',perPlane:1})],
    dimensions:[{node,key:'planes',min:1,max:3},{node,key:'propagator',values:['two-body','j2']}],
    metrics:[{node,stat:'meanCoveragePct',direction:'max'},
      {node,stat:'spacecraft',limits:[{relation:'gte',threshold:5},{relation:'lte',threshold:5}]}]};
  const result=run(p,recipe);
  assert.equal(result.stats.feasible,2);
  assert.equal(result.rows.length,6);
  assert.equal(new Set(result.rows.map(r=>JSON.stringify(r.parameters))).size,6);
  assert.equal(result.rows[0].parameters.p0,2);
  const winner=result.rows[0],promoted=labTradeProject(p,recipe,winner.index,satellite,winner.parameters);
  assert.equal(coverageInputs(promoted,'station').records.length,5);
  assert.deepEqual(ranked(run(reopen(p),recipe)),ranked(result));
  const archive={version:1,recipe,result};
  assert.deepEqual(ranked(archivedStudy(p,archive)),ranked(result));
  for(const corrupt of [{p0:1.5},{p1:'advanced'}]){
    const altered=structuredClone(archive),invalid=altered.result.rows[0].parameters;
    Object.assign(invalid,corrupt);
    assert.throws(()=>archivedStudy(p,altered),/archived parameter/);
    assert.throws(()=>labTradeProject(p,recipe,0,satellite,invalid),/optimized design/);
  }
});

async function tidewatch(){
  const p=importScenario(await readFile(new URL('../output/Tidewatch-fleet.json',import.meta.url),'utf8'));
  p.end=p.start+86400000;p.time=p.start;
  const d=p.coverageDefinitions[0];
  d.settings.grid.spacing=2;d.settings.grid.mode='sampled';d.settings.stepSeconds=30;
  return p;
}

test('the same advanced study varies fleet geometry, transfer target, drag, mounted camera and delivery, then replays its winner',async()=>{
  const p=await tidewatch(),d=p.coverageDefinitions[0],node='coverage:'+d.id;
  const asset='sat:'+p.records[0][0],inputs=labTradeOptions(buildGraph(p)).inputs;
  const burn=inputs.find(f=>f.node===asset&&f.key.startsWith('seq')&&f.key.endsWith('_altitudeKm'));
  const lens=inputs.find(f=>f.node.endsWith('-cone')&&f.key==='halfCone');
  const figure=metric=>'figure:'+d.figures.find(f=>f.metric===metric).id;
  const recipe={method:'optimize',samples:4,seed:404,dimensions:[
    {node,key:'altitudeKm',values:[460,480]},{node:asset,key:burn.key,values:[505,540]},
    {node:asset,key:'force_cd',min:2,max:2.7},{node:lens.node,key:lens.key,min:8,max:29},
    {node,key:'delivery_rateMbps',values:[8,16]}],
    metrics:[{node,stat:figure('deliveredPct'),direction:'max'},
      {node,stat:figure('latencyS'),relation:'lte',threshold:1800},
      {node,stat:'fuelUsedKg',relation:'lte',threshold:6.1},{node,stat:'minReserveKg'}]};
  const result=run(p,recipe),winner=result.rows[0],v=winner.parameters;
  assert.ok(winner.feasible&&winner.m0>0&&winner.m1>0);
  assert.ok(result.rows.some(r=>!r.feasible&&r.m2>6.1));
  assert.ok(result.rows.every(r=>!r.partial&&r.feasible===(r.m1<=1800&&r.m2<=6.1)));
  const promoted=reopen(labTradeProject(p,recipe,winner.index,satellite,v));
  const input=coverageInputs(promoted),records=input.records;
  assert.equal(records.length,3);
  assert.ok(records.every(r=>r[16].definition.perigeeKm===v.p0));
  assert.equal(records[0][16].sequence.segments[0].altitudeKm,v.p1);
  assert.equal(records[0][16].forces.cd,v.p2);
  assert.equal(input.sensor.nodes.find(n=>n.id===lens.node).params.halfCone,v.p3);
  assert.equal(input.delivery.rateMbps,v.p4);
  const report=withStudyArcs(()=>computeCoverage(input,satellite));
  const figures=evaluateFigures(report,d.figures);
  assert.equal(figures.find(f=>f.figure.metric==='deliveredPct').value,winner.m0);
  assert.equal(figures.find(f=>f.figure.metric==='latencyS').value,winner.m1);
  const reserves=records.map(r=>attachTrajectory(r).mission.segments.at(-1).propellantKg);
  assert.equal(Math.min(...reserves),winner.m3);
  assert.equal(records.reduce((n,r,i)=>n+(r[16].sequence.propellantKg-reserves[i]),0),winner.m2);
  assert.equal(p.records[0][16].definition.perigeeKm,475);
});

test('study arcs share identical designs, miss changed forces, and expire after cancellation',async()=>{
  const p=await tidewatch(),record=p.records[0];
  let first;
  assert.throws(()=>withStudyArcs(()=>{
    first=attachTrajectory(record).mission;
    const copy=structuredClone(record);
    assert.equal(attachTrajectory(copy).mission,first);
    copy[16].forces.cd+=.25;
    assert.notEqual(attachTrajectory(copy).mission,first);
    copy[16].forces.cd-=.25;copy[16].sequence.segments[0].altitudeKm+=1;
    assert.notEqual(attachTrajectory(copy).mission,first);
    throw Error('cancelled');
  }),/cancelled/);
  assert.notEqual(attachTrajectory(record).mission,first);
});

test('a shell alongside mounted cameras never silently contributes zero fuel',async()=>{
  const p=await tidewatch(),d=p.coverageDefinitions[0],node='coverage:'+d.id;
  p.end=p.start+600000;
  const recipe={shells:[studyShell(node,{planes:1,perPlane:1})],dimensions:[
    {node,key:'delivery_capacityWh',values:[250]},{node,key:'delivery_initialWh',values:[230]}],
    metrics:[{node,stat:'spacecraft',direction:'min'},{node,stat:'fuelUsedKg'}]};
  const row=run(p,recipe).rows[0];
  assert.equal(row.m0,4);
  assert.equal(row.m1,null);
  assert.ok(row.partial&&row.reasons.some(r=>r.includes('fuel history')));
  const input=coverageInputs(labTradeProject(p,recipe,0,satellite));
  assert.equal(input.sensor.members.length,4);
  assert.equal(input.sensor.members.filter(m=>m.sensorId).length,3);
  assert.equal(input.delivery.initialWh,230);
});
