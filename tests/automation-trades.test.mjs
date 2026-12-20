import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {stageFile} from './coverage-stage-fixture.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {coverageDefinition} from '../public/definitions.mjs';
import {solveTrade} from '../public/trades.mjs';
import {computeTrade,executeTrades,tradesTool} from '../public/automation-trades.mjs';

const project=importScenario(stageFile(false,true)),id='coverage:coverage-1';
const ctx={source:project,check(){},signal:new AbortController().signal};
const catalog=await executeTrades({mode:'catalog',id},ctx);
const [sweep,example]=catalog.examples;
async function solve(request,source=project,prior=[]){
  const packets=[],summaries=[],pages={};
  const result=await computeTrade({project:source,request,prior},library,packet=>packets.push(packet));
  for(const {chunk,table,summary} of packets){
    if(summary)summaries.push(summary);
    if(!chunk)continue;
    const page=pages[table]??=[];
    assert.equal(page.length,chunk.offset);
    const rows=JSON.parse(await chunk.blob.text());
    assert.equal(rows.length,chunk.count);
    page.push(...rows);
  }
  for(const {id,total,columns} of result.tables??[]){
    const page=pages[id]??=[];
    assert.equal(page.length,total);
    if(total)assert.deepEqual(Object.keys(page[0]),columns.map(c=>c.id));
  }
  return {...result,summaries,pages};
}
test('catalog exposes a runnable grid, dispatch and full resource controls, and gives a large estimate without enumerating cases',async()=>{
  assert.equal(tradesTool().name,'of_trades');
  assert.equal(tradesTool().scope,'run');
  assert.ok(catalog.resources.some(c=>c.key==='storageMB'&&c.unit==='MB'));
  assert.equal(catalog.definitions[0].id,id);
  const response=await executeTrades({id,mode:'estimate',sweep:{method:'latin',seed:16,samples:10000000,
    dimensions:[{parameter:'mask',min:10,max:30}]}},ctx);
  assert.equal(response.count,10000000);
  assert.ok(response.summaryMiB>1000);
  assert.equal(response.seed,16);
  assert.equal((await executeTrades({mode:'estimate',problem:example.problem},ctx)).referenceUpperCases,'8');
  await assert.rejects(executeTrades({mode:'catalog',id:'wrong'},ctx),/existing coverage/);
  await assert.rejects(executeTrades({mode:'estimate',id,sweep:{parameter:'mask',values:[1,1]}},ctx),/distinct/);
  await assert.rejects(executeTrades({...sweep,exact:true},ctx),/Remove exact/);
});
test('rank, feasibility and every metric match synchronous Studio for shell, refined grid and seeded Latin cases',async()=>{
  const sampled={method:'latin',seed:98,samples:6,dimensions:[{parameter:'mask',min:8,max:48}],
    objectives:[{metric:'figure:figure-1',direction:'max'}],
    constraints:[{metric:'meanCoveragePct',relation:'gte',threshold:10}]};
  const designs=[[project,sweep.sweep],[project,sampled],[importScenario(stageFile(true)),{parameter:'mask',values:[10,22]}]];
  for(const [source,controls] of designs){
    const definition=coverageDefinition({...source.coverageDefinitions[0],sweep:controls});
    const expected=solveTrade(source,definition,library);
    const {run,pages:{cases,figures}}=await solve({...sweep,sweep:controls},source);
    assert.deepEqual(run.statistics,expected.stats);
    assert.deepEqual(cases.map(r=>r.index),expected.rows.map(r=>r.index));
    for(const [i,row] of cases.entries()){
      const ref=expected.rows[i];
      for(const key of ['meanCoveragePct','longestGapS','meanEclipseS','feasible','partial','rank','pareto','front','spacecraft','cells'])
        assert.equal(row[key],ref[key],key);
      assert.equal(row['figure_figure-1'],ref.figures[0].value);
      assert.equal(figures[i].value,ref.figures[0].value);
      assert.equal(figures[i].index,row.index);
      assert.equal(row.reasons,ref.reasons.join(' · '));
    }
  }
});
test('resume validates case identity and preserves result revision with normalized controls and deterministic seed',async()=>{
  const request={...sweep,sweep:{method:'monte-carlo',seed:710,samples:8,dimensions:[{parameter:'mask',min:2,max:32}]}};
  const full=await solve(request);
  const save=await solve({...request,pauseAfter:3});
  assert.equal(save.paused,true);
  const clean=JSON.parse(JSON.stringify(save.summaries));
  const resumed=await solve({...request,sweep:full.run.definition.sweep},project,clean);
  assert.equal(resumed.summaries.length,5);
  assert.equal(resumed.run.resumedCases,3);
  assert.equal(resumed.run.revision,full.run.revision);
  assert.deepEqual(resumed.pages,full.pages);
  clean[1].index=4;
  await assert.rejects(solve(request,project,clean),/Checkpoint case 1/);
  const reseeded=await solve({...request,sweep:{...request.sweep,seed:7100}});
  assert.notEqual(reseeded.run.revision,full.run.revision);
});
test('exhaustive reference reveals lost deliveries, explicit priorities and conflict bookings',async()=>{
  const {run,pages}=await solve(example);
  assert.equal(run.reference.optimum.value,11);
  assert.deepEqual([...new Set(pages.reference.map(x=>x.satId))].sort(),['b','c']);
  assert.equal(pages.policies.find(x=>x.policy==='deadline').priorityGap,10);
  assert.equal(pages.tasks.filter(t=>t.policy==='deadline'&&t.missedOptimal).length,2);
  assert.ok(pages.conflicts.every(r=>r.id!==r.blockingId));
  for(const p of pages.policies){
    const entries=pages.tasks.filter(t=>t.policy===p.policy);
    assert.equal(p.collectedBytes,p.receivedBytes+p.backlogBytes);
    assert.equal(p.backlogBytes,entries.reduce((s,t)=>s+t.backlogBytes,0));
  }
});
test('arrival times use light time, blackouts use receive UTC, weighted areas remain distinct from image counts',async()=>{
  const problem={start:0,end:10000,delivery:{stations:['east'],exposureS:1,imageMB:1,rateMbps:8,slewS:0,settleS:0},
    weights:[1,3],requests:[{id:'ob1',satId:'x',release:0,latest:0,locations:[0]}],
    contacts:[{satId:'x',station:'east',start:1000,end:7000,delayS:1.25}]};
  const {run,pages}=await solve({mode:'dispatch',problem,policies:['deadline'],exact:true,
    reservations:[{station:'east',start:2250,end:4250}]});
  assert.match(run.reference.reason,/zero delay/);
  assert.equal(run.reference.optimum,undefined);
  assert.equal(pages.policies[0].referenceValue,null);
  assert.equal(pages.policies[0].deliveredPct,25);
  assert.equal(pages.bookings[0].start,3000);
  assert.equal(pages.bookings[0].receiveStart,4250);
  assert.equal(pages.tasks[0].arrival,5250);
  assert.equal(pages.reservations[0].durationS,2);
  const replaced=await solve({mode:'dispatch',problem:{...problem,delivery:{...problem.delivery,
    blackouts:[{station:'east',start:0,end:10000}]}},replaceReservations:true});
  assert.equal(replaced.pages.tasks[0].arrival,3250);
});
test('station competition has consistent residuals, pair IDs and exact optimum after a solved orbit',async()=>{
  const request={mode:'dispatch',id,exact:true,priorities:[{satId:'3000000991',priority:9}]};
  const {run,pages}=await solve(request);
  assert.equal(run.reference.optimum.value,9);
  assert.equal(pages.policies.find(x=>x.policy==='deadline').value,1);
  assert.equal(pages.policies.find(x=>x.policy==='priority').value,9);
  assert.equal(pages.conflicts.filter(x=>x.policy==='priority')[0].blockingSatId,'3000000991');
  assert.equal(pages.reference[0].satId,'3000000991');
  const blocked=await solve({...request,reservations:[{station:'station',start:run.start,end:run.end}]});
  assert.equal(blocked.pages.policies[0].backlogBytes,4e6);
  assert.equal(blocked.pages.policies[0].receivedBytes,0);
  assert.notEqual(blocked.run.revision,run.revision);
  assert.ok(blocked.pages.terminals.every(r=>r.availableS===0));
});
test('blocks of tasks can cross multiple worker pages without omissions or duplicated task IDs',async()=>{
  const requests=Array.from({length:1029},(_,i)=>({satId:'x'+i,release:0,latest:0,id:'task'+i}));
  const {pages}=await solve({mode:'dispatch',problem:{...example.problem,requests,contacts:[]},policies:['priority']});
  assert.deepEqual(pages.tasks.map(t=>t.id),requests.map(t=>t.id));
  assert.equal(pages.policies[0].incomplete,1029);
});
test('invalid problem fields are rejected before solving',async()=>{
  await assert.rejects(solve({...example,policies:['priority','priority']}),/distinct/);
  await assert.rejects(solve({...example,priorities:[{satId:'missing',priority:9}]}),/Unknown active/);
  await assert.rejects(solve({...example,reservations:[{station:'west',start:0,end:1}]}),/reservation/);
  await assert.rejects(solve({...example,problem:{...example.problem,delivery:{stations:['east'],foo:1}}}),/Unknown direct/);
  await assert.rejects(solve({...example,problem:{...example.problem,weights:[],requests:[{satId:'a',release:0,latest:1,locations:[0]}]}}),/weight/);
});
