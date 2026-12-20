import test from 'node:test';
import assert from 'node:assert/strict';
import {optimizeContacts,priorityContacts,marginWindows,planPointing,validateSchedule,selectedAt} from '../public/attitude-schedule.mjs';
const fmt=rows=>rows.map(({rule,start,end})=>[rule,start,end]);
const base={start:0,end:100000,step:10};
const solve=(rules,s={},extra={})=>{
  const p={rules,schedule:{...base,...s}};
  validateSchedule(p);
  return planPointing(p,{epoch:0,...extra});
};
test('priority, protected dwell, interruptible acquisition and cooldown produce exact intervals',()=>{
  const rules=[{priority:1,dwell:12,cooldown:20},{priority:3,start:4,stop:16},{priority:5,start:50,stop:51}];
  const rows=solve(rules).selected;
  assert.deepEqual(fmt(rows),[[0,0,12000],[1,12000,16000],[0,32000,50000],[2,50000,51000],[0,70000,100000]]);
  assert.equal(rows[0].reason,'Preempted');
  assert.equal(selectedAt(rows,12000).rule,1);
  assert.equal(selectedAt(rows,16000),null);
  assert.equal(selectedAt(rows,99999).rule,0);
  assert.equal(selectedAt(rows,100000),null);
  assert.equal(solve([{...rules[0],protection:'immediate'},rules[1]]).selected[0].end,4000);
  assert.deepEqual(fmt(solve([{...rules[0],protection:'window'},rules[1]]).selected),[[0,0,100000]]);
});
test('per-contact delay, minimum window, bounded dwell and reacquisition',()=>{
  const rules=[{delay:3,dwell:6,maxDwell:10,cooldown:4},{start:50,stop:54,priority:5,dwell:5}];
  const r=solve(rules,{end:30000});
  assert.deepEqual(fmt(r.selected),[[0,3000,13000],[0,17000,27000]]);
  assert.equal(solve(rules).rejections[0].reason,'Too short for delay and dwell');
  assert.deepEqual(fmt(solve([{maxDwell:2},{priority:-1}]).selected),[[0,0,2000],[1,2000,100000]]);
});
test('weighted interval solver agrees with exhaustive subsets in 120 deterministic overlapping studies',()=>{
  let seed=3242;
  const rnd=n=>Math.floor(((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)*n);
  for(let trial=0;trial<120;trial++){
    const contacts=Array.from({length:8},(_,rule)=>{
      const start=rnd(45)*1000;
      return {rule,start,end:start+(1+rnd(20))*1000,weight:rnd(8)};
    });
    const mode=trial%2?'value':'duration',gap=rnd(6)*1000;
    const result=optimizeContacts(contacts,mode,gap);
    let max=0;
    for(let mask=0;mask<256;mask++){
      const rows=contacts.filter((_,i)=>mask>>i&1).sort((a,b)=>a.start-b.start);
      if(rows.some((r,i)=>i&&rows[i-1].end+gap>r.start))continue;
      max=Math.max(max,rows.reduce((n,r)=>n+r.weight*(mode==='value'?1:(r.end-r.start)/1000),0));
    }
    assert.equal(result.score,max);
    assert.ok(result.selected.every((r,i)=>!i||r.start>=result.selected[i-1].end+gap));
  }
});
test('absolute and repeated windows, eclipse lead and recovery, ground mask and signed beta limits',()=>{
  const env={solar:t=>({eclipse:Math.min(t-23000,38999-t),beta:t/1000-50})};
  const rules=[{light:'eclipse',lead:4,recovery:2},{startUtc:15000,stopUtc:20000,repeat:30,count:2,priority:1},{betaMin:30}];
  assert.deepEqual(fmt(solve(rules,{},env).selected),[[1,15000,20000],[0,20000,41000],[1,45000,50000],[2,80000,100000]]);
  assert.deepEqual(marginWindows(0,100000,10000,t=>22**2-(t-45123)**2),[{start:45101,end:45146}]);
  assert.deepEqual(marginWindows(0,100000,5000,t=>Math.min(t/1000-10,50-t/1000),2),[{start:10000,end:52001}]);
});
test('time units and incompatible optimization options fail before planning',()=>{
  for(const r of [{repeat:10},{maxDwell:2,dwell:3},{dwell:-1},{startUtc:2,start:0},{betaMin:92},{count:2}])
    assert.throws(()=>solve([r]),/schedule/);
  assert.throws(()=>solve([{cooldown:3}],{mode:'duration'}),/Whole-window/);
  assert.throws(()=>solve([],{step:0}),/Search step/);
});

import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {satelliteRecord,busSolution,busSchedule} from '../public/astro.mjs';
import {importScenario,validateScenario,exportScenario} from '../public/scenarios.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {createEvaluator} from '../public/components.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
const fixture=name=>readFileSync(new URL('../validation/'+name+'.json',import.meta.url),'utf8');
function blue(){
  const p=importScenario(fixture('inputs/Blue-Ridge'));
  const schedule={mode:'priority',start:p.start,end:p.end,step:30};
  const record=p.records[0];
  record[16].attitudeProgram={version:1,schedule,rules:[
    {kind:'target',target:'point:'+p.targets[0].id,mask:10,priority:3},
    {kind:'fixed',light:'eclipse'},{kind:'fixed',light:'sunlight'},{kind:'fixed',light:'penumbra'}]};
  return validateScenario(p);
}
test('Blue Ridge scheduled access and three lighting phases agree with independent Orekit edges',t=>{
  const truth=JSON.parse(fixture('orekit-reference')).blue;
  const p=blue(),record=p.records[0];
  const orbit=satelliteRecord(record,lib),schedule=busSchedule(orbit,lib);
  const errors=[];
  for(const [index,expected] of [truth.access,truth.lighting.eclipse,truth.lighting.sunlit,truth.lighting.penumbra].entries()){
    const rows=schedule.contacts.filter(c=>c.rule===index);
    assert.equal(rows.length,expected.length);
    const error=Math.max(...rows.map((w,i)=>Math.max(Math.abs(w.start-expected[i][0]),Math.abs(w.end-expected[i][1]))));
    errors.push(error);
    assert.ok(error<(index?10:25),'rule '+index+': '+error+' ms');
  }
  t.diagnostic('Peak boundary differences in ms for access, umbra, sunlight and penumbra '+errors);
  const midpoints=schedule.selected.map(w=>Math.floor((w.start+w.end)/2));
  for(const m of midpoints.reverse())assert.equal(busSolution(orbit,m,lib).segment,selectedAt(schedule.selected,m).rule);
});
test('short repeated commands survive a longer integration step, saved projects and workbench evaluation',()=>{
  const p=blue(),r=p.records[0],from=p.start;
  const spec=r[16];
  Object.assign(spec,{busStepSeconds:10,busRateDegS:2,busEpoch:from});
  spec.attitudeProgram.rules=[{kind:'fixed',frame:'TEME'},{kind:'fixed',frame:'TEME',roll:90,start:2,stop:4,repeat:10,count:2,priority:1}];
  for(const op of ['pointingRule','pointingElapsed','pointingRemaining'])
    p.lab.nodes.push(makeNode('test-'+op,op,{name:op,refs:{satellite:'sat:'+r[0]}}));
  p.lab.nodes.push(makeNode('scheduled','assignmentWindow',{name:'Assigned',refs:{satellite:'sat:'+r[0]},params:{rule:2,series:'selected'}}));
  const project=importScenario(exportScenario(p,{includePrivate:true})),orbit=satelliteRecord(project.records[0],lib);
  const graph=buildGraph(project),e=createEvaluator({project,objects:graph.objects,library:lib});
  assert.deepEqual(e.intervals('scheduled',from,from+60000,60),[{start:from+2000,end:from+4000},{start:from+12000,end:from+14000}]);
  assert.equal(e.at('test-pointingRule',from+13000),2);
  assert.equal(e.at('test-pointingElapsed',from+13500),1.5);
  assert.equal(e.at('test-pointingRemaining',from+13500),.5);
  assert.equal(e.at('test-pointingRule',from+14000),1);
  const s=busSolution(orbit,from+14000,lib);
  assert.ok(Math.abs(s.error-4)<1e-6);
  assert.equal(busSolution(orbit,from+1999,lib).error,0);
  assert.deepEqual(busSolution(orbit,from+14000,lib),s);
});

test('automatic preparation borrows unassigned time, protects earlier contacts and measures realized dwell',()=>{
  const prepare=seconds=>{
    const p=blue(),spec=p.records[0][16];
    Object.assign(spec,{busRateDegS:3,busStepSeconds:1,busEpoch:p.start,attitude:'lvlh'});
    const rules=[{kind:'fixed',frame:'TEME',start:0,stop:40},
      {kind:'fixed',frame:'TEME',roll:90,start:80,stop:100,prepare:seconds,dwell:12}];
    const schedule={mode:'priority',start:p.start,end:p.start+100000,step:5,assess:{tolerance:.01,step:.2,settle:2}};
    spec.attitudeProgram={version:1,schedule,rules};
    const o=satelliteRecord(p.records[0],lib);
    const result=busSchedule(o,lib);
    assert.equal(busSolution(o,p.start+39000,lib).segment,0);
    return {o,result,t:p.start};
  };
  const unplanned=prepare(0);
  assert.equal(unplanned.result.decisions[1].met,false);
  const {o,t,result}=prepare(65);
  assert.deepEqual(fmt(result.preparations),[[1,t+40000,t+80000]]);
  assert.equal(result.selected[1].shortfallMs,25000);
  assert.ok(busSolution(o,t+57000,lib).preparing);
  assert.ok(busSolution(o,t+80000,lib).error<1e-6);
  assert.deepEqual(fmt(result.tracked),[[0,t+2000,t+40000],[1,t+82000,t+100000]]);
  assert.ok(result.decisions.every(d=>d.met));
});
test('independent telemetry fragments do not add up to a continuous observation',()=>{
  const p=blue(),spec=p.records[0][16];
  const schedule={start:p.start,end:p.start+10000,assess:{tolerance:1,step:.1,settle:1}};
  const actualCsv='0,0,0,0,1\n4,0,0,0,1\n5,0,1,0,0\n6,0,0,0,1\n10,0,0,0,1';
  spec.attitudeProgram={version:1,epoch:p.start,schedule,actualCsv,rules:[{kind:'fixed',frame:'TEME',dwell:5}]};
  const plan=busSchedule(satelliteRecord(p.records[0],lib),lib);
  assert.equal(plan.tracked.length,2);
  assert.equal(plan.decisions[0].met,false);
  assert.ok(plan.decisions[0].totalMs>5000&&plan.decisions[0].longestMs<5000);
});

test('orbital event windows recompute from trajectory, with signed offsets and no phantom events',()=>{
  const state=t=>({position:{x:7000,y:0,z:100*Math.sin((t-12000)*Math.PI/20000)},velocity:{x:0,y:7,z:0}});
  const s=solve([{event:'ascending',openOffset:-2,closeOffset:4},{event:'descending',openOffset:-2,closeOffset:2}],{}, {state});
  const rows=fmt(s.selected);
  assert.equal(rows.length,5);
  rows.forEach(([k,a,b],i)=>{
    assert.equal(k,i%2);
    assert.ok(Math.abs(a-10000-i*20000)<=1);
    assert.equal(b-a,k?4000:6000);
  });
  assert.equal(solve([{event:'apogee',closeOffset:4}],{},{state}).selected.length,0);
  const segments=[{type:'impulse',start:15000,end:15000},{type:'finite',start:40000,end:46000}];
  assert.deepEqual(fmt(solve([{event:'burn',openOffset:-3,closeOffset:1}],{},{segments}).selected),[[0,12000,16000],[0,37000,47000]]);
});
test('UTC interval imports merge overlaps, apply signed offsets, then intersect repeated windows',()=>{
  const intervals=[{start:12300,end:14000},{start:10000,end:12000},{start:48000,end:56000}];
  const result=solve([{event:'intervals',intervals,openOffset:-1,closeOffset:.5,start:11,stop:20,repeat:40}]);
  assert.deepEqual(fmt(result.selected),[[0,11000,14500],[0,51000,56500]]);
});

test('adjacent repeated windows respect lockout and endpoint grazes are refined',()=>{
  assert.deepEqual(fmt(solve([{start:0,stop:10,repeat:10,count:3,cooldown:2}]).selected),
    [[0,0,10000],[0,12000,20000],[0,22000,30000]]);
  for(const center of [419,99419])
    assert.deepEqual(marginWindows(0,100000,10000,t=>10**2-(t-center)**2),[{start:center-10,end:center+11}]);
});

import {solveLabTrade,labTradeProject,labTradeOptions} from '../public/lab-trade.mjs';
test('trade studies refresh target bindings and promoted schedules reproduce each grid case',()=>{
  const original=blue(),record=original.records[0],owner='sat:'+record[0],site='point:'+original.targets[0].id;
  record[16].attitudeProgram.rules[0].uid=57;
  original.lab.nodes.push(makeNode('contact-time','assignmentWindow',{name:'Communicating',refs:{satellite:owner},params:{series:'selected',rule:1}}));
  const p=validateScenario(original),g=buildGraph(p);
  assert.ok(g.walk('contact-time').has(site));
  assert.ok(labTradeOptions(g).inputs.some(n=>n.key==='pointing57_mask'&&n.unit==='°'));
  const recipe={dimensions:[{node:owner,key:'pointing57_mask',values:[5,25]},{node:site,key:'latitude',values:[30,70]}],
    metrics:[{node:'contact-time',stat:'duration',direction:'max'}],stepSeconds:60};
  const cases=solveLabTrade(p,recipe,lib);
  assert.equal(cases.rows.length,4);
  assert.ok(cases.rows.some(row=>row.m0>0));
  const snapshot=JSON.stringify(p);
  for(const row of cases.rows){
    const next=labTradeProject(p,recipe,row.index,lib);
    const orbit=satelliteRecord(next.records[0],lib);
    const schedule=busSchedule(orbit,lib);
    const total=schedule.selected.filter(w=>w.rule===0).reduce((v,w)=>v+(w.end-w.start)/1000,0);
    assert.equal(orbit.custom.attitudeBindings[site].latitude,row.parameters.p1);
    assert.ok(Math.abs(total-row.m0)<1e-6,JSON.stringify({total,row}));
  }
  const stationOnly=solveLabTrade(p,{...recipe,dimensions:[recipe.dimensions[1]]},lib);
  assert.notEqual(stationOnly.rows[0].m0,stationOnly.rows[1].m0);
  assert.equal(snapshot,JSON.stringify(p));
});

function liveScenario(){
  const p=blue(),record=p.records[0],satellite='sat:'+record[0],site='point:'+p.targets[0].id;
  p.lab.nodes.push(
    makeNode('link-view','access',{refs:{from:site,to:satellite},params:{mask:10}}),
    makeNode('link-direction','vector',{refs:{from:satellite,to:site}}),
    makeNode('link-ref','fixedVector',{refs:{object:satellite},params:{frame:'TEME',x:0,y:0,z:1}}),
    makeNode('link-basis','namedFrame',{refs:{primary:'link-direction',reference:'link-ref'},params:{rollDeg:32}}),
    makeNode('link-clock','elapsed'),
    makeNode('link-fn','formula',{refs:{a:'link-clock'},params:{formula:'100 - abs(a - 100)'}}),
    makeNode('link-output','missionPointing',{refs:{satellite}}),
    makeNode('link-window','assignmentWindow',{refs:{satellite},params:{series:'selected',rule:1}})
  );
  record[16].attitudeProgram.rules=[{kind:'align',align:'workbench:link-direction',constrain:'workbench:link-ref',roll:32,conditionId:'link-view'}];
  return validateScenario(p);
}
test('live Workbench vectors, frames and gates match independent orbit contacts and survive detached records',()=>{
  const p=liveScenario(),record=p.records[0],graph=buildGraph(p),e=createEvaluator({project:p,objects:graph.objects,library:lib});
  const orbit=satelliteRecord(structuredClone(record),lib),plan=busSchedule(orbit,lib);
  const truth=JSON.parse(fixture('orekit-reference')).blue.access;
  assert.equal(plan.selected.length,truth.length);
  assert.ok(graph.walk('link-output').has('link-view'));
  assert.ok(graph.walk('link-window').has('link-direction'));
  assert.ok(!record[16].attitudeInputs.nodes.some(n=>n.id==='link-fn'));
  const copy=structuredClone(p);
  copy.records[0][16].attitudeProgram.rules=[{kind:'fixed',frame:'workbench:link-basis',conditionId:'link-view'}];
  const other=satelliteRecord(validateScenario(copy).records[0],lib);
  for(const [i,w] of plan.selected.entries()){
    assert.ok(Math.max(Math.abs(w.start-truth[i][0]),Math.abs(w.end-truth[i][1]))<100);
    const time=Math.round((w.start+w.end)/2);
    const expected=e.namedAxes('link-basis',time);
    for(const obj of [orbit,other]){
      const pose=busSolution(obj,time,lib);
      assert.equal(pose.segment,0);
      assert.deepEqual(pose.realized.axes,expected);
    }
  }
  assert.equal(JSON.stringify(validateScenario(p)),JSON.stringify(p));
  assert.ok(!exportScenario(p).includes('attitudeInputs'));
  const changed=structuredClone(p);
  changed.lab.nodes.find(n=>n.id==='link-view').params.mask=50;
  const q=validateScenario(changed);
  assert.ok(busSchedule(satelliteRecord(q.records[0],lib),lib).selected.length<plan.selected.length);
  assert.notEqual(buildGraph(q).signature('link-output'),graph.signature('link-output'));
});
test('scalar expression gates use separate release threshold, condition intersection and delay',()=>{
  const p=liveScenario(),r=p.records[0][16].attitudeProgram;
  r.rules=[{kind:'fixed',scalarId:'link-fn',threshold:70,deadband:5,delay:3}];
  r.schedule.end=p.start+180000;
  const times=()=>fmt(busSchedule(satelliteRecord(validateScenario(p).records[0],lib),lib).selected);
  assert.deepEqual(times(),[[0,p.start+73000,p.start+135001]]);
  r.rules[0].relation='below';
  assert.deepEqual(times(),[[0,p.start+3000,p.start+75001],[0,p.start+133000,p.start+180000]]);
  r.rules[0].conditionId='link-view';
  assert.deepEqual(times(),[]);
});
test('pointing dependencies reject missing sources, wrong units of data and indirect pose feedback',()=>{
  const p=liveScenario(),rule=p.records[0][16].attitudeProgram.rules[0];
  rule.align='workbench:link-fn';
  assert.throws(()=>validateScenario(p),/needs a Workbench vector/);
  rule.align='workbench:deleted';
  assert.throws(()=>validateScenario(p),/deleted/);
  rule.align='workbench:link-basis';
  p.lab.nodes.find(n=>n.id==='link-basis').refs.primary='link-output';
  assert.throws(()=>validateScenario(p),/Attitude feedback/);
  delete p.lab;
  assert.throws(()=>validateScenario(p),/Workbench/);
});
test('live condition changes flow into detached trade records and promoted cases',()=>{
  const p=liveScenario();
  const recipe={dimensions:[{node:'link-view',key:'mask',values:[5,25,85]}],
    metrics:[{node:'link-window',stat:'duration',direction:'max'}],stepSeconds:60};
  const cases=solveLabTrade(p,recipe,lib);
  assert.equal(cases.rows.length,3);
  assert.equal(new Set(cases.rows.map(r=>r.m0)).size,3);
  for(const row of cases.rows){
    const selected=labTradeProject(p,recipe,row.index,lib);
    const plan=busSchedule(satelliteRecord(selected.records[0],lib),lib);
    assert.ok(Math.abs(plan.selected.reduce((sum,w)=>sum+(w.end-w.start)/1000,0)-row.m0)<1e-6);
  }
});

test('reuse immutable schedules across orbit instances without stale scalar thresholds or cross-library sharing',t=>{
  const src=liveScenario(),program=src.records[0][16].attitudeProgram;
  program.rules[0].scalarId='link-clock';
  program.rules[0].threshold=10;
  program.rules[0].deadband=1;
  const p=validateScenario(src),record=p.records[0],g=buildGraph(p);
  const options=labTradeOptions(g).inputs;
  assert.ok(options.some(d=>d.key==='pointing1_threshold'&&d.unit==='s'));
  assert.ok(options.some(d=>d.key==='pointing1_deadband'&&d.unit==='s'));
  const plan=(r,l=lib)=>busSchedule(satelliteRecord(structuredClone(r),l),l);
  const start=performance.now(),first=plan(record),cold=performance.now()-start;
  const mark=performance.now();
  for(let i=0;i<50;i++)assert.equal(plan(record),first);
  t.diagnostic(JSON.stringify({cold,meanWarm:(performance.now()-mark)/50}));
  assert.throws(()=>first.selected.pop(),TypeError);
  assert.throws(()=>first.selected[0].start++,TypeError);
  const other={...lib};
  assert.notEqual(plan(record,other),first);
  const next=structuredClone(record);
  next[16].attitudeProgram.rules[0].threshold=86400;
  assert.equal(plan(next).selected.length,0);
  assert.equal(plan(record),first);
});
