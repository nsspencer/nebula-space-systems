import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {missionSummary} from '../public/trajectory.mjs';
import {satelliteRecord,stateAt} from '../public/astro.mjs';
import {PRECISE_FORCES} from '../public/forces.mjs';
import {inertialPV} from '../public/studio-frames.mjs';
import {createMission,runMission,newEngineering,matchSequenceMass} from '../public/engineering-mission.mjs';
import {campaignSettings} from '../public/engineering-orbit.mjs';
import {inspectReviewPackage,reviewPackage} from '../public/engineering-program.mjs';

const epoch=Date.UTC(2026,11,15),finite={uid:11,type:'finite',seconds:133.33,direction:[.3,.97,-.22],thrustN:15};
const mixed=[{uid:1,type:'impulse',ricMps:[0,5,2]},{uid:2,type:'coast',stop:'descending'},finite,{uid:5,type:'coast',stop:'ascending'}];
const close=(v,w,tol)=>assert.ok(Math.abs(v-w)<=tol,v+' vs '+w+' within '+tol);
function vehicle(segments=mixed,options={},durationS=5900){
  const record=createVehicle({name:'Test probe',epoch,id:'3000000040',kind:'ideal',perigeeKm:550,inclination:61,
    sequence:{massKg:100,propellantKg:20,ispSeconds:310,segments},...options},lib);
  const p={records:[record],targets:[],start:epoch,end:epoch+durationS*1000};
  const c=newEngineering(p);
  c.setup.hardware='reference';
  c.operations.campaign=campaignSettings();
  return {p,c,record};
}
function matched(p,c){
  const {config}=matchSequenceMass(p,c);
  Object.assign(config.operations.orbit,{propagation:'Campaign',projectedAreas:false,forceSource:'Spacecraft'});
  return config;
}
function stateArray(state){
  return [...Object.values(state.position),...Object.values(state.velocity)];
}
test('Authored command IDs, execution times, RIC thrust, endpoint states and mass follow the Studio timeline',()=>{
  const {p,c,record}=vehicle(),original=structuredClone({p,c}),ref=missionSummary(record);
  const replay=runMission(p,c,lib),config=matched(p,c),run=runMission(p,config,lib);
  assert.deepEqual({p,c},original);
  assert.equal(replay.metrics.deltaVMps,0);
  assert.equal(replay.metrics.sequenceDeltaVMps,run.metrics.deltaVMps);
  assert.equal(run.timeline.events.length,4);
  assert.deepEqual(replay.timeline.events,run.timeline.events);
  for(const [i,row] of run.timeline.events.entries()){
    assert.equal(row.commandId,ref[i].uid);
    assert.equal(row.eventId,ref[i].uid+'#1');
    assert.equal(row.commandFrame,ref[i].type==='coast'?'TEME':'RIC');
    assert.equal(row.stateFrame,'TEME');
    assert.equal(row.startMs,ref[i].start);assert.equal(row.endMs,ref[i].end);
    close(row.massKg,ref[i].massKg,1e-9);close(row.deltaVMps,ref[i].deltaVMps,1e-9);
    assert.deepEqual([...row.positionKm,...row.velocityKms],stateArray(ref[i].state));
  }
  assert.equal(run.timeline.events[1].stop,'descending');
  assert.equal(run.timeline.events[3].stop,'ascending');
  close(run.metrics.initialMassKg,100,1e-9);close(run.metrics.finalMassKg,ref.at(-1).massKg,1e-9);
  close(run.metrics.deltaVMps,ref.at(-1).cumulativeDeltaVMps,1e-9);
  close(run.metrics.propellantKg,ref.at(-1).propellantKg,1e-9);
  const atEnd=stateAt(satelliteRecord(record,lib),p.end,lib);
  assert.deepEqual(run.finalState,[p.end,...stateArray(atEnd)]);
  const review=inspectReviewPackage(reviewPackage(run.inputs,run.review));
  assert.deepEqual(review.review.timeline,run.timeline);
  const partial=createMission(p,config,lib);
  partial.advanceTo((ref[2].start-epoch)/1000+50);
  const resumed=createMission(p,config,lib,partial.checkpoint());
  while(resumed.advance(512)<1){}
  const again=resumed.finish();
  assert.deepEqual(again.timeline,run.timeline);
  assert.deepEqual(again.finalState,run.finalState);
  close(again.metrics.deltaVMps,run.metrics.deltaVMps,1e-9);
});

test('Partial finite arc and repeat occurrences retain exact fuel accounting at analysis boundaries',()=>{
  const {p,c}=vehicle([{type:'repeat',count:2,segments:[finite]}],{},200);
  c.operations.timing.offsetS=50;c.operations.timing.durationS=100;
  const flight=runMission(p,matched(p,c),lib);
  assert.equal(flight.timeline.commands.length,1);
  assert.deepEqual(flight.timeline.events.map(e=>e.eventId),['11#1','11#2']);
  assert.ok(flight.timeline.events.every(e=>e.window==='partial'));
  const flow=15/(310*9.80665);
  close(flight.metrics.initialMassKg,100-50*flow,1e-9);
  close(flight.metrics.finalMassKg,100-150*flow,1e-9);
  close(flight.metrics.impulseNs,1500,1e-7);
  close(flight.metrics.deltaVMps,310*9.80665*Math.log((100-50*flow)/(100-150*flow)),1e-9);
});

test('No silent equipment replacement, duplicate thrust, unsupported controller or force substitution',()=>{
  const {p,c}=vehicle();
  const project=structuredClone(p),config=matched(p,c);
  assert.ok(matchSequenceMass(p,c).diff.some(x=>x.field==='tankVolumeL'));
  function rejected(change,why){
    const draft=structuredClone(config);change(draft);
    const saved=structuredClone(draft);
    assert.throws(()=>createMission(p,draft,lib),why);
    assert.deepEqual(draft,saved);assert.deepEqual(p,project);
  }
  rejected(d=>d.operations.burns.push({enabled:true,axis:'forward',startS:0,durationS:10}),/one thrust source/);
  rejected(d=>d.operations.campaign.stationkeeping=true,/ideal/);
  rejected(d=>d.operations.campaign.burnErrorPct=1,/ideal/);
  rejected(d=>d.operations.orbit.propagation='Integrated',/Studio replay/);
  rejected(d=>d.operations.orbit.projectedAreas=true,/fixed areas/);
  rejected(d=>d.vehicle.propulsion.ispS+=1,/mass, propellant/);
  const override=structuredClone(config);
  override.operations.orbit.forceSource='Mission';
  const flight=runMission(p,override,lib);
  assert.match(flight.timeline.fidelity.trajectory,/Advanced/);
  assert.notEqual(flight.timeline.events[1].endMs,missionSummary(p.records[0])[1].end);
  assert.deepEqual(p,project);
});

test('Finite thrust agrees with the independent Radau integration in mission-sequence.test.mjs',()=>{
  const {p,c}=vehicle([finite],{inclination:0},133.33);
  const run=runMission(p,matched(p,c),lib);
  const reference=[6854.78158976733,1008.9942237041715,-.28269192627695544,-1.0988253817178608,7.52345152825828,-.004239417104973589];
  run.finalState.slice(1).forEach((v,i)=>close(v,reference[i],i<3?2e-8:1e-10));
  close(run.metrics.finalMassKg,100-15*133.33/(310*9.80665),1e-9);
});

test('Matched Advanced campaign agrees with independent archived Tidewatch Orekit states, impulses and apogee',()=>{
  const ref=JSON.parse(readFileSync(new URL('../validation/tidewatch-reference.json',import.meta.url)));
  const sequence={massKg:145,propellantKg:18,ispSeconds:230,segments:[
    {type:'transfer',altitudeKm:530,targeting:'propagated'},{type:'coast',stop:'apogee'},{type:'circularize'}]};
  const {p,c}=vehicle([],{perigeeKm:475,inclination:97.55,raan:285,anomaly:270,propagator:'advanced',sequence,
    forces:{...PRECISE_FORCES,drag:true,massKg:145,...ref.environment}},3600);
  const run=runMission(p,matched(p,c),lib);
  const gcrf=(ms,p,v)=>inertialPV('GCRF',ms,p,v,false).flat().map(x=>x*1000);
  const norm=(a,b,k)=>Math.hypot(...a.slice(k,k+3).map((v,i)=>v-b[k+i]));
  for(const [i,row] of run.timeline.events.entries()){
    const b=ref.burns[i],pv=gcrf(row.endMs,row.positionKm,row.velocityKms);
    close((row.endMs-epoch)/1000,b.t,.00001);
    close(row.massKg,b.mass,1e-7);close(row.deltaVMps,b.dv,1e-7);
    close(norm(pv,b.pv,0),0,.1);close(norm(pv,b.pv,3),0,.0001);
  }
  const v=run.finalState,expected=ref.states.find(x=>x[0]===3600).slice(1);
  const actual=gcrf(v[0],v.slice(1,4),v.slice(4));
  close(norm(actual,expected,0),0,.1);close(norm(actual,expected,3),0,.0001);
  console.log('Orekit comparison',JSON.stringify({seconds:3600,positionM:norm(actual,expected,0),velocityMps:norm(actual,expected,3),
    apogeeErrorS:(run.timeline.events[1].endMs-epoch)/1000-ref.burns[1].t,
    fuelErrorKg:run.metrics.propellantKg-ref.burns[2].fuel,
    deltaVErrorMps:run.metrics.deltaVMps-ref.burns.reduce((a,b)=>a+b.dv,0)}));
});
