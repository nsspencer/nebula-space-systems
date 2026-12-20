import test from 'node:test';
import assert from 'node:assert/strict';
import {compareDeliveryPolicies,deliveryProblem,planSchedule} from '../analysis.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {importReport,exportReport,createReport} from '../public/reports.mjs';
import {stageFile} from './coverage-stage-fixture.mjs';
import * as lib from 'satellite.js';

const problem={
  start:0,end:8,
  delivery:{stations:['east'],exposureS:.001,deadlineS:.007,rateMbps:8,slewS:0,settleS:0},
  requests:[['a',3,1],['b',3,7],['c',1,4]].map(([satId,size,priority])=>
    ({satId,release:0,latest:0,imageMB:size/1000,priority})),
  contacts:[['a',1,5],['b',1,6],['c',2,3]].map(([satId,start,end])=>({satId,start,end,station:'east'}))
};
// Independent tiny discrete reference: exhaust every possible assignment of
// the receiver per millisecond, including idle, with no EDF assumptions.
function bruteForce(input){
  const remaining=input.requests.map(x=>Math.round(x.imageMB*1000));
  function visit(now){
    if(now>=input.end)return remaining.reduce((s,v,i)=>s+(v?0:input.requests[i].priority),0);
    let best=visit(now+1);
    for(const [i,c] of input.contacts.entries()){
      if(now<c.start||now>=c.end||!remaining[i])continue;
      remaining[i]--;best=Math.max(best,visit(now+1));remaining[i]++;
    }
    return best;
  }
  return visit(1);
}
test('enumerated subsets with EDF agree with independent exhaustive slot assignments',()=>{
  for(let i=0;i<24;i++){
    const data=structuredClone(problem);
    data.contacts[0].end=3+(i%6);data.requests[1].priority=1+Math.floor(i/6);
    const report=compareDeliveryPolicies(data,{exact:true});
    const truth=bruteForce(data);
    assert.equal(report.reference.optimum.value,truth);
    assert.ok(report.bounds.upperValue+1e-10>=truth);
    for(const run of report.runs){
      assert.ok(run.value<=truth);
      assert.ok(run.delivered<=report.bounds.upperCount);
      assert.ok(run.terminals[0].idleMs>=0);
    }
  }
});
test('two spacecraft, one station, transfer conflict, priority change and report replay',()=>{
  const p=importScenario(stageFile(false,true)),d=p.coverageDefinitions[0],input=coverageInputs(p,d);
  const result=computeCoverage(input,lib);
  const priorities=[{satId:p.records[1][0],priority:9}];
  const report=compareDeliveryPolicies(deliveryProblem(result),{priorities,exact:true});
  const [base,priority]=report.runs;
  assert.equal(base.tasks[1].reason,'Ground station busy');
  assert.equal(base.tasks[1].conflicts[0].id,base.tasks[0].id);
  assert.equal(base.value,1);
  assert.equal(priority.value,9);
  assert.equal(priority.value,report.reference.optimum.value);
  assert.equal(report.reference.cases,'4');
  assert.equal(priority.terminals[0].usedMs,8000);
  assert.equal(priority.terminals[0].receivedBytes,2e6);
  assert.equal(base.deliveredPct,priority.deliveredPct);
  assert.equal(result.delivery.observations[1].arrival,null);
  input.delivery={...input.delivery,policy:'priority',priorities};
  const changed=computeCoverage(input,lib);
  assert.deepEqual(result.targets[0].intervals,changed.targets[0].intervals);
  assert.equal(changed.delivery.observations[1].arrival,priority.tasks[1].arrival);
  const saved=createReport('Changed priority',input,changed);
  assert.deepEqual(importReport(exportReport(saved,{includePrivate:true})).result.delivery,changed.delivery);
});
test('partial data, reservations, repeated spacecraft and battery limits cannot claim an unsupported optimum',()=>{
  const p=structuredClone(problem);
  p.delivery.blackouts=[{station:'east',start:2,end:4}];
  const r=compareDeliveryPolicies(p,{exact:true});
  assert.equal(r.runs[0].terminals[0].availableMs,3);
  assert.match(r.reference.reason,/contiguous/);
  assert.equal(r.reference.optimum,undefined);
  p.requests[0].satId='b';
  assert.match(compareDeliveryPolicies(p).reference.reason,/one image/);
  p.requests[0].satId='a';p.delivery.blackouts=[];
  Object.assign(p.delivery,{initialWh:40.0001,transmitW:10000,chargeW:0});
  assert.match(compareDeliveryPolicies(p).reference.reason,/energy/);
  assert.throws(()=>compareDeliveryPolicies(p,{policies:['unknown']}),/policy/);
  assert.throws(()=>compareDeliveryPolicies(p,{signal:AbortSignal.abort()}),{name:'AbortError'});
});
test('resource scheduler handles 32 definitions, over 5000 windows, and alternative tie breaks',()=>{
  const tasks=Array.from({length:32},(_,i)=>({event:'e',name:'Task '+i,owner:'v'+i,device:'',station:'S',powerW:0,
    rateMBs:0,durationS:.001,priority:i}));
  const yes=Array.from({length:170},(_,i)=>({start:100*i,end:100*i+40}));
  const availability=new Map([['e',{yes}]]);
  const data={start:0,end:17000,budget:{},tasks,availability};
  const result=planSchedule(data);
  assert.equal(result.rows.length,5440);
  assert.ok(result.rows.every(r=>r.accepted));
  assert.equal(result.rows[0].index,31);
  tasks[0].event='short';
  availability.set('short',{yes:[{start:0,end:1}]});
  assert.equal(planSchedule({...data,budget:{policy:'deadline'}}).rows[0].index,0);
});
