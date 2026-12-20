import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as lib from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {missionSummary} from '../public/trajectory.mjs';
import {newEngineering,runMission} from '../public/engineering-mission.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {rendezvousProfile,normalizeTargeting,correctMission} from '../public/mission-targeting.mjs';
const ref=JSON.parse(await readFile(new URL('../validation/inputs/mission-rendezvous.json',import.meta.url)));
const epoch=Date.UTC(2026,11,15);
const magnitude=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const vector=state=>['position','velocity'].flatMap(k=>['x','y','z'].map(axis=>state[k][axis]*1000));
function fixture(propagator='two-body'){
  const common={kind:'ideal',epoch,inclination:51.6,raan:100,propagator,
    ...(propagator==='advanced'?{forces:{massKg:100,gravity:8,iau:true,inertialAxes:true,drag:true}}:{})};
  const chaser=createVehicle({...common,id:'3000000401',name:'Inspector',perigeeKm:540,anomaly:0,
    sequence:{massKg:100,propellantKg:20,ispSeconds:310,segments:[
      {type:'impulse',ricMps:[-25,10,10]},{type:'coast',seconds:900},
      {type:'coast',seconds:900},{type:'impulse',ricMps:[0,-10,-5]}
    ]}},lib);
  const target=createVehicle({...common,id:'3000000402',name:'Research lab',perigeeKm:550,anomaly:.1},lib);
  const profile=rendezvousProfile(chaser,target[0]);
  const solve=(profileIn=profile)=>correctMission(chaser,profileIn,lib,()=>{},{records:[target]});
  return {chaser,target,profile,solve};
}
test('two-arc correction from a poor seed matches an independent Orekit transfer and mass ledger',async()=>{
  const {chaser,profile,solve,target}=fixture();
  const r=await solve();
  assert.ok(r.success,r.reason);assert.equal(r.rank,12);assert.ok(r.continuity[0].pass);
  const before=r.history[0].residuals;
  const rows=missionSummary(r.record);
  assert.ok(Math.hypot(...before.slice(0,3))>20);
  assert.ok(Math.hypot(...before.slice(3))>.02);
  assert.equal(r.paths[0].samples,36);
  assert.ok(r.paths[0].pass);assert.ok(r.paths[0].value>530);
  const errors={
    departureMps:magnitude(r.x.slice(0,3),ref.departureRICHatMps),
    arrivalMps:magnitude(r.x.slice(3),ref.arrivalRICHatMps),
    massKg:Math.abs(r.mass.finalKg-ref.finalMassKg),
    dvMps:Math.abs(r.mass.deltaVMps-ref.deltaVMps)
  };
  for(const [k,state,truth] of [['midpoint',rows[1].state,ref.midpointSI],['terminal',rows[3].state,ref.targetSI]]){
    const v=vector(state);
    errors[k+'M']=magnitude(v.slice(0,3),truth.slice(0,3));
    errors[k+'Mps']=magnitude(v.slice(3),truth.slice(3));
  }
  console.log('Orekit independent transfer residuals',errors,'initial position / speed miss',Math.hypot(...before.slice(0,3)),Math.hypot(...before.slice(3)));
  for(const [key,value] of Object.entries(errors))assert.ok(value<(key==='massKg'?2e-6:key.endsWith('Mps')?5e-5:.1),key+' '+value);
  assert.ok(Math.abs(r.mass.rocketEquationErrorKg)<1e-11);
  assert.equal(chaser[16].sequence.segments[0].ricMps[0],-25);
  r.record[16].sequence.targeting={...profile,name:'Private service profile'};
  const project=createScenario({name:'Lab transfer',start:epoch,end:epoch+3600000,records:[r.record,target]});
  const reopened=importScenario(exportScenario(project,{includePrivate:true})).records[0];
  assert.deepEqual(reopened[16].sequence.targeting,r.record[16].sequence.targeting);
  const safe=importScenario(exportScenario(project));
  assert.equal(safe.records[0][16].sequence.targeting.name,undefined);
  assert.equal(safe.records[0][16].sequence.targeting.referenceId,target[0]);
  const engineering=newEngineering(project,r.record[0]);
  engineering.setup.hardware='reference';
  const mission=runMission(project,engineering,lib);
  assert.ok(Math.abs(mission.timeline.fidelity.deltaVMps-ref.deltaVMps)<5e-5);
  assert.ok(Math.abs(mission.timeline.fidelity.finalMassKg-ref.finalMassKg)<2e-6);
});
test('physical replay closes each component for three arcs with J2 and advanced forces',async()=>{
  for(const mode of ['j2','advanced']){
    const {chaser,solve,profile}=fixture(mode);
    profile.shooting.uids.unshift(chaser[16].sequence.segments[0].uid);
    const result=await solve();
    assert.ok(result.success,result.reason);
    assert.equal(result.continuity.length,2);
    assert.ok(result.continuity.every(c=>c.pass));
    assert.ok(result.scaled.every(v=>Math.abs(v)<=1));
    assert.ok(Math.abs(result.mass.balanceErrorKg)<1e-10);
    assert.equal(result.rank,18);
    console.log(mode,result.evaluations,result.mass.deltaVMps,result.residuals);
  }
});
test('invalid paths, missing reference, displaced shooting boundaries and impossible paths are diagnosed',async()=>{
  const {chaser,profile,solve}=fixture();
  assert.throws(()=>normalizeTargeting({...profile,referenceId:null}),/reference/);
  assert.throws(()=>normalizeTargeting({...profile,paths:[{...profile.paths[0],stepSeconds:0}]}),/sampling interval/);
  await assert.rejects(correctMission(chaser,profile,lib),/reference/);
  await assert.rejects(solve({...profile,shooting:{uids:[chaser[16].sequence.segments.at(-1).uid]}}),/boundary/);
  const r=await solve({...profile,paths:[{key:'rangeKm',relation:'max',limit:.01,tolerance:.0001,stepSeconds:17}]});
  assert.equal(r.success,false);assert.match(r.reason,/path rangeKm/);
  assert.equal(r.paths[0].pass,false);
});
test('an active path constraint corrects an orbit and discloses the limiting sample',async()=>{
  const {chaser,solve}=fixture();
  const profile={controls:[{key:'perigeeKm',min:490,max:650,step:.01}],
    goals:[{key:'elapsed',target:1800,tolerance:.01}],
    paths:[{key:'altitudeKm',relation:'min',limit:550,tolerance:.0001,stepSeconds:30}]};
  const r=await solve(profile);
  assert.ok(r.success,r.reason);assert.ok(r.x[0]>550);
  assert.ok(r.paths[0].time>chaser[2]);
});
test('public export removes a linked profile when its private ephemeris is omitted',()=>{
  const {chaser,profile,target}=fixture();
  const privateTarget=createVehicle({kind:'ephemeris',name:'Private lab',id:target[0],
    source:JSON.stringify([[epoch,7000,0,0,0,7,0],[epoch+3600000,0,7000,0,-7,0,0]])},lib);
  chaser[16].sequence.targeting=profile;
  const project=createScenario({name:'Test',start:epoch,end:epoch+3600000,records:[chaser,privateTarget]});
  const publicJSON=exportScenario(project);
  assert.ok(!publicJSON.includes(privateTarget[0]));
  assert.equal(importScenario(publicJSON).records[0][16].sequence.targeting,undefined);
  assert.ok(project.records[0][16].sequence.targeting);
});
