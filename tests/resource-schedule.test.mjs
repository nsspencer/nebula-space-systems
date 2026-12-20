import test from 'node:test';
import assert from 'node:assert/strict';
import {planSchedule,scheduledFields,scheduleCSV} from '../public/studio-schedule.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {newEngine} from '../public/lab-engine.mjs';

const start=Date.UTC(2024,0,2),end=start+3600000;
const span=(a,b)=>({start:start+a*1000,end:start+b*1000});
const task=(name,extra={})=>({name,event:'open',owner:name,station:'',device:'',powerW:0,rateMBs:0,durationS:100,priority:1,...extra});
const data=(yes,known=[{start,end}])=>({yes,known});
const plan=(tasks,budget={},windows={open:data([span(0,500)])})=>planSchedule({start,end,budget,tasks,availability:new Map(Object.entries(windows))});

test('priority wins ties, independent spacecraft may overlap and station guard delays or rejects competing tasks',()=>{
  const a=task('A',{station:'Station'}),b=task('B',{station:'Station',priority:2}),c=task('C'),d=task('D',{station:'Station',durationS:0});
  const result=plan([a,b,c,d],{guardS:15});
  const get=i=>result.rows.find(r=>r.index===i);
  assert.equal(get(1).start,start);
  assert.equal(get(2).start,start);
  assert.equal(get(0).start,start+115000);
  assert.equal(get(3).accepted,false);
  assert.match(get(3).reason,/Station busy/);
  assert.match(scheduleCSV(result),/Rejected/);
});

test('shared device lock across different pools and no preemption of an earlier booking',()=>{
  const result=plan([task('Alpha',{device:'camera'}),task('Beta',{device:'camera',priority:50,event:'other'})],{},
    {open:data([span(0,500)]),other:data([span(10,140)])});
  assert.equal(result.rows[0].accepted,true);
  assert.match(result.rows[1].reason,/Device busy/);
  assert.equal(result.rows[1].accepted,false);
});

test('gated charging accounts for gaps and min reserve without charging during active tasks',()=>{
  const budget={capacityWh:50,initialWh:10,reserveWh:10,chargeW:36,chargeGate:'light',maxW:72};
  const result=plan([task('A',{powerW:36})],budget,{
    open:data([span(0,400),span(420,800)]),light:data([span(0,40),span(100,300)])});
  const [first,second]=result.rows;
  assert.equal(first.start,start+160000);
  assert.equal(first.afterWh,10);
  assert.equal(second.accepted,false);
  assert.equal(second.reason,'Battery reserve');
  const limited=plan([task('A',{powerW:130})]);
  assert.equal(limited.rows[0].reason,'Power limit');
  assert.equal(plan([task('A',{powerW:36})],{...budget,chargeGate:'',chargeW:0}).rows[0].reason,'Battery reserve');
});

test('signed data rates enforce storage, depletion and unknown availability',()=>{
  const result=plan([task('Scene',{rateMBs:1}),task('Offload',{owner:'Scene',durationS:60,event:'link',rateMBs:-1})],
    {capacityMB:120},{open:data([span(0,100),span(200,300),span(450,550)]),link:data([span(120,180),span(340,400)],[span(0,1200)])});
  assert.equal(result.rows[1].afterMB,40);
  assert.equal(result.rows[2].reason,'Storage full');
  assert.equal(result.rows[3].reason,'Insufficient stored data');
  assert.equal(result.rows[4].reason,'Storage full');
  assert.equal(result.unknown[1].missing,2400);
});

test('exact schedule windows, including a subsecond event, survive project save and report evaluation',()=>{
  const result=plan([task('Image',{durationS:0}),task('Radio',{durationS:0,event:'link'})],{},
    {open:data([span(10,11),span(15.001,15.035)]),link:data([span(10.5,12)])});
  for(const index of [null,0]){
    const {id,nodes}=scheduledFields(result,index);
    const project=createScenario({start,end,lab:{nodes}}),restored=importScenario(exportScenario(project,{includePrivate:true}));
    const intervals=newEngine().run(restored,{mode:'intervals',id,stepSeconds:60}).yes;
    assert.deepEqual(intervals,[span(10,index===0?11:12),span(15.001,15.035)]);
  }
  assert.throws(()=>plan([task('Bad')],{capacityWh:2,initialWh:5}),/battery/);
  assert.throws(()=>plan([task('Bad')],{},{open:data([span(0,10),span(9,18)])}),/disjoint/);
});
