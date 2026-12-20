import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import { coverageDefinition, coverageInputs } from '../public/definitions.mjs';
import { createScenario, exportScenario, importScenario } from '../public/scenarios.mjs';
import { computeCoverage } from '../public/coverage.mjs';
import { satelliteRecord, stateAt } from '../public/astro.mjs';
import { rankTrade, solveTrade, tradeCases, tradeCSV, tradeDesign, tradeProject, tradeSensitivity } from '../public/trades.mjs';

const start=Date.UTC(2026,2,20,12),end=start+3600000;
const scenario=createScenario({start,end,targets:[{label:'Point',latitude:38,longitude:-77}]});
const make=options=>coverageDefinition({figures:[{id:'gap',metric:'longestGapS',statistic:'max'}],sweep:{
  method:'grid',constellation:{phase:40},
  dimensions:[{parameter:'planes',values:[1,2,3]},{parameter:'perPlane',values:[2,4]}],
  constraints:[{metric:'spacecraft',relation:'lte',threshold:10}],...options,
}});

test('a full plane × slot grid produces distinct phased states and a replayable scenario for every result',()=>{
  const definition=make({});
  const project=createScenario({...scenario,coverageDefinitions:[definition]});
  const before=structuredClone(project);
  const {cases,rows,pareto,stats}=solveTrade(project,definition,satellite);
  assert.equal(cases.length,6);
  assert.deepEqual(cases.map(entry=>entry.inputs.records.length),[2,4,4,8,6,12]);
  const fleet=cases[2].inputs.records;
  assert.deepEqual(fleet.map(r=>r[6]),[0,0,180,180]);
  assert.deepEqual(fleet.map(r=>r[8]),[0,180,40,220]);
  assert.equal(new Set(fleet.map(r=>r[0])).size,4);
  const states=fleet.map(r=>stateAt(satelliteRecord(r,satellite),start+10000,satellite));
  assert.equal(new Set(states.map(s=>JSON.stringify(s.position))).size,4);
  assert.equal(stats.feasible,5);
  assert.equal(rows.at(-1).front,null);
  assert.ok(pareto.length && pareto.every(row=>row.feasible && row.front===1));
  const selected=tradeProject(project,cases[2]);
  assert.notEqual(selected.id,project.id);
  assert.deepEqual(project,before);
  const copy=importScenario(exportScenario(selected,{includePrivate:true}));
  const replay=computeCoverage(coverageInputs(copy),satellite);
  assert.equal(replay.meanCoveragePct,rows.find(row=>row.index===2).meanCoveragePct);
  assert.deepEqual(tradeDesign(importScenario(exportScenario(project,{includePrivate:true})).coverageDefinitions[0]),tradeDesign(definition));
  assert.equal(tradeCSV(definition,rows).trim().split('\n').length,7);
});

test('seeded uniform draws and Latin hypercubes reproduce choices, integer counts and strata',()=>{
  const dimensions=[{parameter:'mask',min:0,max:20},{parameter:'planes',min:1,max:4},{parameter:'propagator',values:['two-body','j2']}];
  for(const method of ['latin','monte-carlo']){
    const plan=seed=>tradeDesign(make({method,samples:32,seed,dimensions}));
    const rows=plan(987);
    assert.deepEqual(rows,plan(987));
    assert.notDeepEqual(rows,plan(988));
    for(const row of rows){
      assert.ok(row.mask>=0&&row.mask<20);
      assert.ok(Number.isInteger(row.planes)&&row.planes>=1&&row.planes<=4);
      assert.ok(['two-body','j2'].includes(row.propagator));
    }
    if(method==='latin'){
      assert.equal(new Set(rows.map(r=>Math.floor(r.mask*32/20))).size,32);
      assert.equal(rows.filter(r=>r.planes===1).length,8);
      assert.equal(rows.filter(r=>r.propagator==='j2').length,16);
    }
  }
});

test('non-dominated rankings retain ties and exclude partial, failed and undefined objective values',()=>{
  const definition=make({objectives:[{metric:'meanCoveragePct',direction:'max'},{metric:'figure:gap',direction:'min'}]});
  const pairs=[[80,15],[60,12],[70,18],[80,15],[100,0],[95,null],[90,1]];
  const rows=pairs.map(([coverage,gap],i)=>({meanCoveragePct:coverage,spacecraft:i===4?11:5,partial:i===6,
    parameters:{planes:i%2+1,perPlane:2},figures:[{figure:{id:'gap'},value:gap}]}));
  const ordered=rankTrade(definition,rows);
  assert.deepEqual(ordered.map(row=>row.index),[0,3,1,2,4,5,6]);
  assert.deepEqual(ordered.map(row=>row.front),[1,1,1,2,null,null,null]);
  assert.equal(ordered.at(-1).rank,null);
  const [s]=tradeSensitivity(definition,ordered);
  assert.equal(s.bins.length,2);
  assert.equal(s.bins.reduce((n,b)=>n+b.count,0),6);
  assert.ok(s.effect>0);
});

test('the planner refuses unbounded, ambiguous or impossible designs before scheduling work',()=>{
  assert.throws(()=>make({dimensions:[{parameter:'planes',values:[1,2]},{parameter:'planes',values:[2,3]}]}));
  assert.equal(tradeDesign(make({method:'monte-carlo',samples:257})).length,257);
  assert.throws(()=>make({method:'monte-carlo',samples:Number.MAX_SAFE_INTEGER+1}));
  assert.throws(()=>make({objectives:[{metric:'figure:missing',direction:'max'}]}));
  assert.throws(()=>make({dimensions:[{parameter:'planes',values:[1,2.5]}]}));
  assert.throws(()=>make({dimensions:[{parameter:'mask',min:0,max:60}]}));
  assert.ok(tradeCases(scenario,make({dimensions:[{parameter:'planes',values:[1,20]}]}),satellite)[1].inputs.records.length>48);
  const shell=planes=>make({dimensions:[{parameter:'planes',values:[1,planes]}]});
  assert.equal(tradeCases(scenario,shell(60000),satellite,{lazy:true})[1].estimate.assetCount,180000);
  assert.throws(()=>tradeCases(scenario,shell(500000000),satellite)[1],/Reduce the shell/);
  const abort=new AbortController();abort.abort();
  assert.throws(()=>solveTrade(scenario,make({}),satellite,{signal:abort.signal}),{name:'AbortError'});
});
