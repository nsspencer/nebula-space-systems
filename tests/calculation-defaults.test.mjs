import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import {createScenario,validateScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {calculationDefaults,reportTiming,environmentSeed} from '../public/workspace-model.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {draftFor,finishDraft} from '../public/calculation-draft.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {scaleFromUtc,utcFromScale} from '../public/orbit-exchange.mjs';

const start=Date.UTC(2025,1,1),end=start+60000;
const settings={stepSeconds:7.5,eventStep:2.25,inputFrame:'GCRF'};
function scenario(calculation=settings){
  return createScenario({start,end,workspace:{calculation},lab:{nodes:[
    makeNode('clock','elapsed',{name:'Mission elapsed'}),
    makeNode('arrived','threshold',{name:'Arrival',refs:{value:'clock'},params:{threshold:16}}),
  ]}});
}

test('UTC input scales preserve milliseconds across leap boundaries and reject unrepresentable seconds',()=>{
  const leap=Date.UTC(2017,0,1),gps=Date.UTC(1980,0,6);
  for(const [scale,offset] of Object.entries({GPS:18000,TAI:37000,TT:69184})){
    assert.equal(scaleFromUtc(start+127,scale),start+127+offset);
    assert.equal(scaleFromUtc(leap-1,scale),leap-1+offset-1000);
    assert.equal(scaleFromUtc(leap,scale),leap+offset);
    for(const t of [gps,Date.UTC(1981,5,30,23,59,59,999),Date.UTC(1981,6,1),leap-1,leap,leap+1,start+932])
      assert.equal(utcFromScale(scaleFromUtc(t,scale),scale),t);
    for(const inside of [1,1000])assert.throws(()=>utcFromScale(leap+offset-inside,scale),/leap second/);
    assert.throws(()=>scaleFromUtc(gps-1,scale),/1980/);
    assert.throws(()=>utcFromScale(scaleFromUtc(gps,scale)-1,scale),/1980/);
  }
  assert.equal(utcFromScale(scaleFromUtc(0,'UTC'),'UTC'),0);
});

test('scenario clock preference survives exchange independently of the UTC interval and cadence',()=>{
  const p=createScenario({start,end,epoch:start+125,workspace:{timeScale:'TT'}});
  const q=importScenario(exportScenario(p,{includePrivate:true}));
  assert.equal(q.workspace.timeScale,'TT');
  assert.equal(q.workspace.calculation,undefined);
  assert.equal(q.provenance.timeScale,'UTC');
  assert.deepEqual([q.epoch,q.start,q.end],[start+125,start,end]);
  assert.throws(()=>validateScenario({...p,workspace:{timeScale:'ET'}}),/time scale/);
});

test('calculation defaults validate the frame and both cadences, preserving older projects',()=>{
  const p=createScenario({start,end,workspace:{}});
  assert.equal(p.workspace.calculation,undefined);
  assert.deepEqual(calculationDefaults(p),{stepSeconds:30,eventStep:10,inputFrame:'TEME'});
  assert.equal(reportTiming(p,null,true).stepSeconds,5);
  assert.deepEqual(calculationDefaults(scenario({stepSeconds:2.1251})),{stepSeconds:2.125,eventStep:10,inputFrame:'TEME'});
  for(const bad of [[],false,'utc',{stepSeconds:.01},{eventStep:86401},{eventStep:'1'},{inputFrame:'custom'}])
    assert.throws(()=>scenario(bad),/calculation defaults|sample and event|Cartesian input/);
  const long=calculationDefaults({...p,end:start+365*86400000});
  assert.ok(31536000/long.eventStep<250000&&31536000/long.stepSeconds<200000);
  const extended=calculationDefaults({...p,end:start+36525*86400000});
  assert.equal(extended.stepSeconds,86400);
  assert.equal(extended.eventStep,180);
});

test('preferences travel in full exports without changing the pinned orbit or leaking into orbit-only files',()=>{
  const record=createVehicle({kind:'ideal',epoch:start,perigeeKm:600,inclination:40,propagator:'advanced',
    forces:{dut1Seconds:.2,xpArcsec:.11,ypArcsec:.23},name:'Survey'},satellite);
  const original=createScenario({start,end,records:[record],workspace:{}});
  const seeded=validateScenario({...original,workspace:{...original.workspace,calculation:{...settings,environmentId:record[0]}}});
  const seed=environmentSeed(importScenario(exportScenario(seeded,{includePrivate:true})));
  assert.equal(seed.forces.dut1Seconds,.2);
  assert.equal(seed.forces.xpArcsec,.11);
  assert.equal(seed.forces.massKg,undefined);
  assert.equal(seed.forces.srpAreaM2,undefined);
  const edited=validateScenario({...original,workspace:{...original.workspace,calculation:settings}});
  const copy=importScenario(exportScenario(edited,{includePrivate:true}));
  assert.deepEqual(copy.records,original.records);
  assert.deepEqual(copy.workspace.calculation,settings);
  assert.equal(importScenario(exportScenario(edited)).workspace,undefined);
});

test('reports inherit timing once, explicit overrides and legacy implicit search steps survive changes',()=>{
  const p=scenario();
  const draft=draftFor(p,buildGraph(p),{subject:'arrived',view:'events'});
  const output=finishDraft(p,draft);
  const engine=newEngine(satellite);
  const report=engine.run({...p,lab:output.lab},{id:output.id});
  assert.equal(report.stepSeconds,7.5);
  assert.equal(report.eventStep,2.25);
  assert.equal(report.times.length,9);
  assert.ok(Math.abs(report.series[0].intervals[0].start-start-16000)<=1);
  const updated=validateScenario({...p,lab:output.lab,workspace:{...p.workspace,calculation:{stepSeconds:25,eventStep:1}}});
  const edit=draftFor(updated,buildGraph(updated),{edit:output.id});
  assert.equal(edit.eventStep,2.25);
  assert.equal(edit.step,7.5);
  edit.step=10;edit.eventStep=.5;
  const newResult=finishDraft(updated,edit);
  const revised=engine.run({...updated,lab:newResult.lab},{id:output.id});
  assert.equal(revised.stepSeconds,10);
  assert.equal(revised.eventStep,.5);
  assert.deepEqual(reportTiming(updated,{stepSeconds:8}),{stepSeconds:8,eventStep:8});
  assert.deepEqual(reportTiming(updated,{stepSeconds:8,selection:{}}),{stepSeconds:8,eventStep:10});
});
