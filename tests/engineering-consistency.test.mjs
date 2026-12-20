import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {meridianFleet} from '../public/pnt-example.mjs';
import {engineeringFixture,runMission} from '../public/engineering-mission.mjs';
import {designCases,runComparison} from '../public/engineering-trades.mjs';
const p=meridianFleet();
const run=c=>runMission(p,c,lib);
const design=name=>designCases(engineeringFixture(p)).find(x=>x.name===name).config;
test('CPU reserve is evaluated at peak processing demand at every resolution',()=>{
  const c=design('Combined redesign');
  c.operations.timing.durationS=1200;
  const results=[10,5,2,1].map(stepS=>{
    c.operations.timing.stepS=stepS;
    const r=run(c),cpu=r.review.budgets.find(x=>x.id==='CPU');
    return [cpu.status,cpu.value,cpu.margin];
  });
  assert.deepEqual(results,Array(4).fill(['fail',100,-5]));
});
test('sparse output retains the full evidence, including peak value and epoch',()=>{
  const c=engineeringFixture(p),a=run(c);c.operations.timing.keepEvery=100;
  const b=run(c);
  assert.ok(b.samples.length<a.samples.length/50);
  assert.deepEqual(b.review.budgets,a.review.budgets);
  for(const x of a.review.requirements){
    const y=b.review.requirements.find(row=>row.id===x.id);
    assert.equal(x.value,y.value);assert.equal(x.status,y.status);assert.equal(x.tS,y.tS);
  }
  assert.deepEqual(b.metrics,a.metrics);
  assert.equal(b.navigation.rows.length,b.samples.length);
});
test('infeasible structural design cannot win on delivery alone',()=>{
  const c=engineeringFixture(p);c.study.requireCompliance=true;
  c.operations.processing.ceilingPct=90;
  c.study.alternatives=c.study.alternatives.filter(a=>a.name==='Wide survey');
  c.study.alternatives.push({name:'Wide survey',enabled:true,path:'operations.processing.throughputMBps',value:'2.2'});
  const r=runComparison(p,c,lib),bad=r.summary.find(x=>x.design==='Wide survey');
  assert.equal(bad.pareto,false);
  assert.equal(bad.feasible,false);
  assert.equal(r.trials.find(x=>x.design==='Wide survey').pass,false);
});
test('CPU headroom is achieved through scheduling and recorded in the ledger',()=>{
  const c=design('Reserved CPU'),r=run(c);
  assert.equal(r.metrics.delivered,50);
  assert.equal(r.metrics.peakCpuPct,90);
  assert.equal(r.metrics.budgetFailures,0);
  const p=r.products.find(x=>x.processedS);
  assert.ok(Math.abs(p.processedS-p.captureS-16/(2.2*.8))<.0011);
  assert.ok(r.metrics.meanCpuPct<r.metrics.peakCpuPct);
});
