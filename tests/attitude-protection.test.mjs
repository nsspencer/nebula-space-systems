import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {satelliteRecord,busSolution,busSystems,busSchedule} from '../public/astro.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,validateScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {createEvaluator} from '../public/components.mjs';
import {systemsAxis,systemsAt} from '../public/vehicle-systems-model.mjs';
import {solveLabTrade,labTradeProject} from '../public/lab-trade.mjs';
import {protectionController} from '../public/attitude-program.mjs';
const epoch=Date.UTC(2026,11,15),id='3000000035',satellite='sat:'+id;
const defaultGuards=[
  {name:'Reserve',source:'charge',threshold:79.51,profile:'antisolar',delay:2,shed:true},
  {name:'Fault',source:'condition',conditionId:'fault',priority:4,delay:1,recovery:2,profile:'lvlh'}
];
const testProject=(params={},guards=defaultGuards,span=60)=>{
  const record=createVehicle({name:'Flight test',epoch,id,kind:'ideal',perigeeKm:600,inclination:50,raan:30},lib);
  const start=epoch,end=start+span*1000;
  record[16].attitudeProgram={version:1,schedule:{start,end,step:1,assess:{step:.5,tolerance:180}},
    dynamics:{modelId:'hardware',guards},rules:[{kind:'fixed',frame:'TEME'}]};
  const nodes=[
    makeNode('hardware','vehicleBus',{refs:{satellite},params:{law:'mission',solarFlux:0,baseW:30,payloadW:60,duty:100,
      heaterW:0,wheelIdleW:0,wheelPower:0,capacityWh:100,initialPct:80,dischargeEff:100,calendarFade:0,cycleFade:0,
      stepS:.5,sampleS:5,gradient:'off',density:0,cpX:0,cpY:0,cpZ:0,errorX:0,errorY:0,errorZ:0,...params}}),
    makeNode('fault','window',{params:{startSeconds:30,endSeconds:40}}),
    makeNode('forward','vehicleAxis',{refs:{bus:'hardware'},params:{bodyAxis:'Z'}}),
    makeNode('payload','vehicleValue',{refs:{bus:'hardware'},params:{quantity:'payload'}}),
    makeNode('nose','missionPointing',{refs:{satellite}}),
    makeNode('mode','protectionRule',{refs:{satellite}}),
    makeNode('protected','assignmentWindow',{refs:{satellite},params:{series:'safety'}})
  ];
  return createScenario({records:[record],start,end,lab:{nodes}});
};
const near=(x,y,e=1e-9)=>assert.ok(Math.abs(x-y)<=e,x+' vs '+y);
const orbit=p=>satelliteRecord(p.records[0],lib);
const fmt=rows=>rows.map(w=>[w.rule,(w.start-epoch)/1000,(w.end-epoch)/1000,w.shed]);
test('coupled power, prioritized fault, continuous trip and recovery and shared authoritative attitude',()=>{
  const p=importScenario(exportScenario(testProject(),{includePrivate:true}));
  const o=orbit(p),plan=busSchedule(o,lib),result=busSystems(o,lib);
  // At 90 W, 100 Wh loses .025%/s. The first sample below 79.51% is 20 s.
  assert.deepEqual(fmt(plan.safety),[[0,22,31,true],[1,31,42,true],[0,42,60,true]]);
  near(result.summary.finalWh,80-(22*90+38*30)/3600);
  assert.equal(plan.decisions[0].totalMs,22000);
  const graph=buildGraph(p),e=createEvaluator({project:p,objects:graph.objects,library:lib});
  assert.ok(graph.walk('nose').has('hardware')&&graph.walk('nose').has('fault'));
  assert.deepEqual(e.intervals('protected'),[{start:epoch+22000,end:p.end}]);
  for(const [t,rule] of [[42000,1],[23123,1],[21999,0],[31450,2],[0,0],[59999,1],[31000,2],[42000,1]]){
    const time=epoch+t,s=busSolution(o,time,lib);
    assert.equal(e.at('mode',time),rule);
    assert.equal(s.realized.source,'Closed-loop rigid body');
    assert.deepEqual(s.realized.axes[2],e.at('nose',time));
    assert.deepEqual(e.at('nose',time),e.at('forward',time));
    assert.deepEqual(s.realized.axes[2],systemsAxis(result,time,'Z'));
    near(Math.hypot(...s.realized.q),1);
  }
  assert.equal(e.at('payload',epoch+21999),60);
  assert.equal(e.at('payload',epoch+22000),0);
  near(e.at('hardware',epoch+22000),80-22*.025);
  assert.equal(e.at('payload',epoch+30000),0);
  assert.equal(e.at('payload',epoch+10000),60);
  assert.equal(busSolution(o,epoch+22000,lib).mode,'Reserve');
  assert.ok(busSolution(o,epoch+22000,lib).error>1);
});
test('thermal guard and fault timers maintain qualification even while another profile wins',()=>{
  const p=testProject({batteryT:265},[{source:'batteryT',threshold:270,profile:'solar',delay:3,deadband:2},defaultGuards[1]]);
  assert.deepEqual(fmt(busSchedule(orbit(p),lib).safety),[[0,3,31,false],[1,31,42,false],[0,42,60,false]]);
  const rows=[80,70,71,70,69,71,75,76,74,76,77,80],axes=[[1,0,0],[0,1,0],[0,0,1]];
  const controller=protectionController({guards:[{source:'charge',threshold:70,delay:1,recovery:2,deadband:5}]},{},()=>axes,{});
  rows.forEach((charge,i)=>controller.control(epoch+i*1000,{charge},axes));
  assert.deepEqual(fmt(controller.finish(epoch+12000)),[[0,4,11,false]]);
  for(const failSafe of [true,false]){
    const fault=protectionController({guards:[{source:'condition',failSafe}]},{at:()=>null},()=>axes,{});
    fault.control(0,{},axes);
    assert.equal(fault.finish(1000).length,+failSafe);
  }
});
test('torque-free spin matches analytic angles between coarse output samples with no drift on reverse seeks',t=>{
  const p=testProject({wheelTorque:0,rateZ:3,sampleS:60,stepS:.25,inertiaX:7,inertiaY:7,inertiaZ:7},[],120);
  const o=orbit(p),result=busSystems(o,lib);
  let peak=0;
  for(const ms of [99900,5,90000,7680,20000,30000,99123,120000,100]){
    const time=epoch+ms,theta=3*ms/1000*Math.PI/180;
    const s=busSolution(o,time,lib);
    near(s.realized.rate,3);
    const q=k=>systemsAt(result,time,'q'+k),start=k=>systemsAt(result,epoch,'q'+k);
    const cosine=Math.abs(['X','Y','Z','W'].reduce((sum,k)=>sum+q(k)*start(k),0));
    peak=Math.max(peak,Math.abs(cosine-Math.abs(Math.cos(theta/2))));
  }
  t.diagnostic('Peak quaternion dot-product residual '+peak);
  assert.ok(peak<1e-11);
  assert.equal(result.rows.length,3);
});
test('an unavailable dynamics state stays invalid and guard inputs cannot recursively read the controlled plant',()=>{
  const p=testProject({offsetS:10,spanS:15});
  const o=orbit(p);
  assert.equal(busSolution(o,epoch,lib).realized.valid,false);
  assert.equal(busSolution(o,epoch+10000,lib).realized.valid,true);
  assert.equal(busSolution(o,epoch+25001,lib).realized.valid,false);
  const model=p.lab.nodes.find(n=>n.id==='hardware');
  model.refs.payloadSource='payload';
  assert.throws(()=>validateScenario(p),/feedback|[Cc]ircular/);
  delete model.refs.payloadSource;
  model.params.law='sun';
  assert.throws(()=>validateScenario(p),/Mission bus/);
  model.params.law='mission';
  p.records[0][16].attitudeProgram.actualCsv='bad';
  assert.throws(()=>validateScenario(p),/recorded realized/);
});
test('hardware trade varies protection duration and matches all promoted designs',()=>{
  const p=testProject(),recipe={dimensions:[{node:'hardware',key:'initialPct',values:[70,80,90]}],
    metrics:[{node:'protected',stat:'duration',direction:'min'}],stepSeconds:1};
  const result=solveLabTrade(p,recipe,lib);
  assert.deepEqual(result.rows.map(r=>r.m0).sort((a,b)=>a-b),[11,38,58]);
  for(const row of result.rows){
    const q=labTradeProject(p,recipe,row.index,lib);
    const total=busSchedule(orbit(q),lib).safety.reduce((s,w)=>s+(w.end-w.start)/1000,0);
    near(total,row.m0);
  }
});

test('half-second interruption invalidates continuous dwell even with a 60-second tracking search step',()=>{
  const p=testProject({},[{source:'condition',conditionId:'fault',profile:'lvlh'}]);
  Object.assign(p.lab.nodes.find(n=>n.id==='fault').params,{startSeconds:11,endSeconds:11.5});
  const program=p.records[0][16].attitudeProgram;
  program.rules[0].dwell=50;
  program.schedule.assess.step=60;
  program.schedule.assess.settle=1;
  const plan=busSchedule(orbit(validateScenario(p)),lib);
  assert.deepEqual(plan.executed.map(w=>[w.start-epoch,w.end-epoch]),[[0,11000],[11500,60000]]);
  assert.equal(plan.decisions[0].met,false);
  assert.equal(plan.decisions[0].longestMs,47500);
  assert.equal(plan.decisions[0].totalMs,57500);
});

test('cache supports transferred runs and invalidates after a controller change',t=>{
  const p=testProject({spanS:350,rateX:.75},defaultGuards,400);
  const start=performance.now(),first=busSystems(orbit(p),lib);
  const cold=performance.now()-start;
  structuredClone(first,{transfer:first.rotation.pages.map(a=>a.buffer)});
  const next=performance.now(),second=busSystems(orbit(structuredClone(p)),lib);
  t.diagnostic(JSON.stringify({coldMs:cold,warmMs:performance.now()-next,steps:second.summary.steps}));
  assert.ok(Math.abs(systemsAt(second,epoch,'rate')-.75)<1e-10);
  assert.ok(second.rotation.pages[0].byteLength>0);
  p.lab.nodes.find(n=>n.id==='hardware').params.rateX=.5;
  near(systemsAt(busSystems(orbit(validateScenario(p)),lib),epoch,'rate'),.5);
});
test('activation thresholds can be traded as stable spacecraft properties',()=>{
  const p=testProject();
  p.records[0][16].attitudeProgram.dynamics.guards[0].uid=22;
  const recipe={dimensions:[{node:satellite,key:'protection22_threshold',values:[40,79.51,85]}],
    metrics:[{node:'protected',stat:'duration',direction:'min'}],stepSeconds:1};
  const result=solveLabTrade(validateScenario(p),recipe,lib);
  assert.deepEqual(result.rows.map(r=>r.m0).sort((a,b)=>a-b),[11,38,58]);
});

import {readFileSync} from 'node:fs';
import {igrf14} from '../public/igrf14.mjs';
import {unloadDipole,systemsParameters} from '../public/vehicle-systems-model.mjs';
const truth=JSON.parse(readFileSync(new URL('../validation/inputs/attitude-dynamics.json',import.meta.url)));
const norm=v=>Math.hypot(...v);
const diff=(x,y)=>norm(x.map((v,i)=>v-y[i]));
test('IGRF-14 geographic Cartesian vectors vs ppigrf degree 13 and IRBEM degree 10',t=>{
  const errors=truth.field.map(({year,xyz,nT,degree10,irbem,matched})=>{
    const field=igrf14(xyz,Date.UTC(year,0,1));
    return {matched:diff(field,matched),full:diff(field,nT),native:diff(field,irbem),low:diff(degree10,irbem),knot:year!==2027?diff(field,nT):0};
  });
  const peaks=Object.fromEntries(Object.keys(errors[0]).map(k=>[k,Math.max(...errors.map(e=>e[k]))]));
  t.diagnostic(JSON.stringify(peaks));
  assert.equal(errors.length,40);
  assert.ok(peaks.matched<1e-7&&peaks.knot<1e-7&&peaks.full<.1);
  assert.ok(peaks.low<1);
  assert.ok(peaks.native<31);
  for(const sign of [-1,1]){
    const pole=igrf14([0,0,sign*7000],epoch);
    for(const [x,y] of [[1e-7,0],[-1e-7,0],[0,1e-7]])assert.ok(diff(pole,igrf14([x,y,sign*7000],epoch))<1e-5);
  }
  assert.throws(()=>igrf14([7000,0,0],Date.UTC(2031,0,1)),/IGRF/);
});
test('coupled off-diagonal torque-free inertia agrees with independent DOP853 Euler equation integration',t=>{
  const J=truth.inertia;
  const errors=[.2,.1,.05].map(stepS=>{
    const p=testProject({inertiaX:J[0][0],inertiaY:J[1][1],inertiaZ:J[2][2],inertiaXY:J[0][1],inertiaXZ:J[0][2],inertiaYZ:J[1][2],
      wheelTorque:0,rateX:1.2,rateY:-.4,rateZ:1.6,sampleS:10,stepS},[],240);
    const rows=busSystems(orbit(p),lib).rows;
    return Math.max(...truth.spin.map(({seconds,rate},i)=>{
      assert.equal(rows[i].time-epoch,seconds*1000);
      return diff(rate,['X','Y','Z'].map(k=>rows[i]['rate'+k]));
    }));
  });
  t.diagnostic(JSON.stringify({peakRateErrorDegS:errors}));
  assert.ok(errors[2]<1e-6&&errors[1]/errors[2]>3.5&&errors[0]/errors[1]>3.5);
  assert.throws(()=>systemsParameters({inertiaXY:9}),/positive definite/);
  assert.throws(()=>systemsParameters({inertiaX:5,inertiaY:5,inertiaZ:5,inertiaXY:3}),/triangle/);
});
test('rod direction, authority limits, residuals, momentum management and battery accounting',t=>{
  const B=[0,0,5e-5];
  const m=unloadDipole([.01,0,.1],B,100,5);
  near(m[0],0);near(m[1],-2);near(m[2],0);
  near(unloadDipole([.3,0,.1],B,100,5)[1],-5);
  near(norm(unloadDipole([0,0,1],B,100,5)),0);
  const options={spinX:.5,wheelLimit:.6,magMode:'unload',unloadTime:250,rodLimit:18,rodPower:1.5,
    unloadOn:65,unloadOff:25,baseW:10,payloadW:0,residualZ:.001,sampleS:1,stepS:.5};
  const active=busSystems(orbit(testProject(options,[],1200)),lib);
  const control=busSystems(orbit(testProject({...options,magMode:'off'},[],1200)),lib);
  const last=active.rows.at(-1),base=control.rows.at(-1);
  t.diagnostic(JSON.stringify({initial:active.rows[0].momentum,active:last.momentum,control:base.momentum,Wh:active.summary.integratedWh.rodW}));
  assert.ok(last.momentum<base.momentum-10);
  assert.ok(active.summary.integratedWh.rodW>0);
  near(base.energyWh-last.energyWh,active.summary.integratedWh.rodW,1e-8);
  assert.ok(active.summary.maxBalanceW<1e-5);
  for(const row of active.rows){
    assert.ok(row.rodW<=3*options.rodPower+1e-9);
    const axes=['X','Y','Z'];
    for(const k of axes)assert.ok(Math.abs(row['rod'+k])<=options.rodLimit+1e-10);
    near(axes.reduce((v,k)=>v+row['field'+k]*row['magTorque'+k],0),0,1e-10);
    assert.ok(row.fieldNT>1000&&row.fieldNT<85000);
  }
  assert.throws(()=>systemsParameters({magMode:'unload',unloadOn:10,unloadOff:20}),/stop/);
  const empty=busSystems(orbit(testProject({...options,initialPct:0,residualZ:0},[],60)),lib);
  assert.equal(empty.rows[0].rodW,0);assert.equal(empty.rows[0].magTorque,0);near(empty.rows[0].torque,0);
});

test('instant command programs expose protection windows without an assignment timeline',()=>{
  const p=testProject();
  delete p.records[0][16].attitudeProgram.schedule;
  const project=validateScenario(p),e=createEvaluator({project,library:lib,objects:buildGraph(project).objects});
  assert.deepEqual(e.intervals('protected'),[{start:epoch+22000,end:p.end}]);
});

import {busDriveTasks} from '../public/astro.mjs';
import {gimbalPath,jointAxes} from '../public/gimbal.mjs';
test('the drive can use assignments, actual execution or verified tracking after protection',()=>{
  const p=testProject(),o=orbit(p);
  for(const driveSource of ['assigned','executed','tracked']){
    const config={mountModel:'joints',driveSource,driveSettle:.25,stepSeconds:.5};
    const tasks=busDriveTasks(o,lib,config);
    const mount=gimbalPath(epoch,epoch+60000,config,()=>jointAxes([0,0,0]),tasks);
    assert.deepEqual(mount.service(),[{start:epoch+250,end:epoch+(driveSource==='assigned'?60000:22000)}]);
    assert.equal(mount.at(epoch+35000).ready,driveSource==='assigned');
  }
});
