import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import * as lib from 'satellite.js';
import {satelliteRecord,stateAt} from '../public/astro.mjs';
import {advancedTrajectory} from '../public/forces.mjs';
import {flight} from '../public/engineering-orbit.mjs';
import {createMission,runMission} from '../public/engineering-mission.mjs';
import {meridianStudy} from '../public/engineering-meridian.mjs';
import {runAudit} from '../public/engineering-audit.mjs';

const options={compact:true,skipLab:true};
const near=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b+' within '+tol);
const sum=(rows,key)=>rows.reduce((s,x)=>s+x[key],0);
function example(mode,durationS){
  const p=meridianStudy(mode),c=p.workspace.engineering;
  c.operations.timing.durationS=durationS;
  return {p,c};
}
function forceSettings({projectedAreas,propagation,forceSource,...fields},massKg){
  return {...fields,massKg,iau:true,inertialAxes:true};
}
function compareArc(state,expected){
  const difference=(v,i)=>1e3*Math.hypot(v.x-state[i],v.y-state[i+1],v.z-state[i+2]);
  // State arrays use km and km/s. Compare in m and m/s.
  near(difference(expected.position,0),0,.005);
  near(difference(expected.velocity,3),0,5e-6);
}

test('Meridian integrated orbit restarted at flight events agrees with one continuous advanced arc',()=>{
  const {p,c}=example('meridian-flight',2200);
  const o=c.operations.orbit;
  assert.equal(o.propagation,'Integrated');
  assert.equal(o.forceSource,'Mission');
  assert.ok(o.gravity>=8&&o.drag&&o.srp&&o.sun&&o.moon);
  // Hold drag and solar-pressure areas fixed for an identical force history.
  // End before the maneuver to keep a single coast arc and constant mass.
  o.projectedAreas=false;
  const record=p.records.find(r=>r[0]===c.spacecraft);
  const initial=stateAt(satelliteRecord(record,lib),p.start,lib);
  const run=runMission(p,c,lib,options),[end,...state]=run.finalState;
  const massKg=run.samples[0].massKg;
  assert.equal(end-p.start,2200e3);
  assert.ok(run.samples.every(x=>x.massKg===massKg&&x.thrustN===0));
  assert.ok(run.metrics.steps>220&&run.metrics.offsetM>1000);
  const forces=forceSettings(o,massKg);
  const expected=advancedTrajectory(initial,p.start,forces)(end);
  compareArc(state,expected);
});

test('advanced body-X thrust follows a non-unit averaged direction and varies mass through the burn',()=>{
  const {p,c}=example('meridian-flight',60);
  const o=c.operations.orbit,record=p.records.find(r=>r[0]===c.spacecraft);
  o.projectedAreas=false;
  const vehicle=flight(record,lib,null,o);
  const initial=stateAt(satelliteRecord(record,lib),p.start,lib);
  const axis=[.75,-.24,.32],thrustN=.2,seconds=60,initialMass=10,flow=.002;
  const mass=t=>initialMass-flow*t;
  const act={seconds,mass:ms=>mass((ms-p.start)/1000),apply(_,out,m){
    for(let i=0;i<3;i++)out[i+3]+=axis[i]*thrustN/(m*1000);
  }};
  const end=p.start+seconds*1000;
  const expected=advancedTrajectory(initial,p.start,forceSettings(o,initialMass),act)(end);
  let t=0;
  for(const dt of [3.75,10,8,.25,6,12,20]){
    const a=vehicle.at(p.start+1000*t);
    const massKg=mass(t),endMassKg=mass(t+dt);
    const dv=thrustN/flow*Math.log(massKg/endMassKg);
    vehicle.advance(a,dt,dv,'body X',0,axis,{massKg,endMassKg,thrustN});
    t+=dt;
  }
  assert.equal(t,seconds);
  const at=vehicle.at(end);
  compareArc([...at.p,...at.vel],expected);
});

function checkNetwork(run){
  const {slots,contention,transfers,terminals,metrics:m,members,queue,products}=run.fleet;
  assert.equal(m.fleetSize,2);
  assert.equal(m.fleetRequested,products.length);
  assert.equal(m.fleetDelivered,products.filter(x=>x.status==='delivered').length);
  assert.equal(m.fleetDelivered,sum(members,'delivered'));
  near(m.fleetWaitS,contention.reduce((s,x)=>s+x.endS-x.tS,0));
  near(m.fleetGroundWaitS,sum(queue,'waitS'));
  near(m.fleetEnergyWh,sum(members,'energyUsedWh'));
  near(m.fleetSentMB,sum(transfers,'mb'));
  near(m.fleetStorageResidualMB,0,1e-7);
  // Verify real transmissions use grants. Every member loses transmit time
  // to contention before the vehicle energy and storage ledgers are finalized.
  const channelUse=new Map();
  for(const packet of transfers){
    const allowed=slots.some(s=>s.spacecraft===packet.spacecraft&&s.station===packet.station&&
      packet.tS>=s.tS&&packet.endS<=s.endS);
    assert.ok(allowed,'data sent without a matching terminal grant');
    // Products may finish partway through a time slice and share its capacity.
    const key=[packet.spacecraft,packet.station,packet.tS,packet.endS].join('/');
    const used=(channelUse.get(key)??0)+packet.mb/packet.rateMBps;
    assert.ok(used<=packet.endS-packet.tS+1e-7);
    channelUse.set(key,used);
  }
  for(const terminal of terminals){
    const grants=slots.filter(x=>x.station===terminal.station);
    near(terminal.busyS,grants.reduce((s,x)=>s+x.endS-x.tS,0));
    assert.ok(terminal.allocationPct>=0&&terminal.allocationPct<=100);
    for(let lane=1;lane<=terminal.channels;lane++){
      const a=grants.filter(x=>x.lane===lane);
      for(let i=1;i<a.length;i++)assert.ok(a[i].tS>=a[i-1].endS,'overlapping terminal grants');
    }
  }
  for(const job of queue){
    assert.ok(job.tS>=job.arrivalS-1e-7&&job.receiptS>=job.tS);
    near(job.waitS,job.tS-job.arrivalS);
  }
  near(run.metrics.deliveredMB,run.samples.at(-1).deliveredMB);
}

test('coupled fleet checkpoint resumes through competing transfers, with causal resource and storage effects',()=>{
  const {p,c}=example('meridian-network',1800);
  c.operations.timing.keepEvery=19;
  assert.ok(c.fleet.settings.coupled&&c.fleet.settings.channels===1);
  const first=createMission(p,c,lib);
  first.advance(239);
  const snapshot=first.checkpoint();
  assert.ok(snapshot.slots.length&&snapshot.contention.length);
  assert.ok(snapshot.flights.every(f=>f.q.transfers.length>0&&f.totals.t===snapshot.t));
  const resumed=createMission(p,c,lib,structuredClone(snapshot));
  while(first.advance(101)<1){}
  while(resumed.advance(11)<1){}
  const nominal=first.finish(options),restored=resumed.finish(options);
  for(const key of ['samples','events','metrics','fleet','navigation','products','transfers','review','finalState'])
    assert.ok(isDeepStrictEqual(nominal[key],restored[key]),'checkpoint mismatch in '+key);
  checkNetwork(nominal);
  assert.ok(nominal.fleet.contention.some(x=>x.reason==='Terminal busy'));
  assert.ok(nominal.fleet.metrics.fleetWaitS>0);
  Object.assign(c.fleet.settings,{channels:2,groundServers:2});
  const expanded=runMission(p,c,lib,options);
  checkNetwork(expanded);
  const a=nominal.fleet.metrics,b=expanded.fleet.metrics;
  assert.equal(a.fleetRequested,b.fleetRequested);
  assert.equal(b.fleetWaitS,0);
  assert.ok(b.fleetDelivered>a.fleetDelivered&&b.fleetSentMB>a.fleetSentMB);
  assert.ok(b.fleetEnergyWh>a.fleetEnergyWh);
  assert.ok(sum(expanded.fleet.members,'remainingMB')<sum(nominal.fleet.members,'remainingMB'));
});

test('resolution audit compares full evidence to the fine step and sparse telemetry to its own full run',()=>{
  const {p,c}=example('meridian-flight',1300);
  Object.assign(c.audit,{steps:'5, 10, 5',sparseEvery:100,compareSparse:true,
    metric:'delivered',secondary:'minBatteryPct',tolerance:0,secondaryTolerance:.5});
  const saved=structuredClone(c),progress=[];
  const [coarse,fine,sparse]=runAudit(p,c,lib,x=>progress.push(x));
  assert.deepEqual(progress,[1/3,2/3,1]);
  assert.ok(isDeepStrictEqual(c,saved),'audit must not edit the active mission');
  assert.equal(coarse.comparedWithStepS,5);
  assert.equal(fine.stepS,5);
  assert.ok(fine.steps>coarse.steps&&coarse.steps>100);
  near(coarse.delta,Math.abs(coarse.value-fine.value));
  near(coarse.secondaryDelta,Math.abs(coarse.secondaryValue-fine.secondaryValue));
  assert.ok(coarse.secondaryDelta>0&&coarse.secondaryDelta<.5);
  assert.equal(fine.delta,0);assert.equal(fine.secondaryDelta,0);
  assert.ok(fine.pass&&fine.value>0);
  assert.equal(sparse.comparedWithStepS,coarse.stepS);
  assert.equal(sparse.keepEvery,100);
  assert.ok(sparse.pass&&sparse.retentionMatch);
  for(const key of ['steps','value','secondaryValue','cpuPeakPct','clockP95Ns','status','budgetFailures','offsetM'])
    assert.equal(sparse[key],coarse[key],key);
});
