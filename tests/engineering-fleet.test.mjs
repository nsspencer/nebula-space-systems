import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {fleetDefaults,runFleet} from '../public/engineering-fleet.mjs';
import {engineeringFixture,runMission} from '../public/engineering-mission.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {pntExample} from '../public/pnt-example.mjs';

const near=(a,b,t=1e-8)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<t,a+' differs from '+b);
const request=(id=1,captureS=1,deadlineS=40)=>({id,requestedS:captureS-1,captureS,deadlineS,
  processedS:captureS,status:'delivered',source:'Calibration',reason:''});
const interval=(tS=0,dtS=60,station='A',rate=1,delay=0)=>({
  tS,dtS,station,downlinkRateMBps:rate,propagationDelayS:delay,
  processingBusMB:0,downlinkOn:true,recorderOn:true,action:'downlink'
});
const history=(products=[request()],samples=[interval()])=>({
  products,samples,metrics:{steps:samples.length,delivered:products.filter(r=>r.status==='delivered').length}
});
function fixture(){
  const fleet=fleetDefaults();
  fleet.settings.enabled=true;fleet.settings.switchS=0;
  const config={spacecraft:'one',fleet,operations:{
    requests:{startS:0,rawMB:10,compression:1},stations:[{id:'A'},{id:'B'}],
    processing:{recorderMB:50,discardExpired:true,busMBps:3},
    network:{groundProcessingS:0,relayMbps:0,relayCapacityMB:8},timing:{durationS:60,keepEvery:1}}};
  const project={records:[['one','Reference'],['two','Other']]};
  const runs={one:history(),two:history()};
  const calls=[];
  function replay(p,c){
    calls.push(c);
    assert.equal(c.fleet.settings.enabled,false);
    return runs[c.spacecraft];
  }
  return {config,fleet,runs,project,calls,run:()=>runFleet(project,config,null,replay,runs.one)};
}

function checkPlan(plan){
  // Explicitly reassemble every payload from fragments. Check for station
  // conflicts at receipt time and simultaneous transmissions per spacecraft.
  const ends=new Map(),totals=new Map();
  const reserve=(key,t,end)=>{
    assert.ok(t>=(ends.get(key)??0)-1e-8,'Overlap at '+key+' · '+t+' < '+ends.get(key));
    ends.set(key,end);
  };
  for(const row of plan.transfers){
    reserve('spacecraft '+row.spacecraft,row.tS,row.endS);
    reserve('station '+row.station+' #'+row.channel,row.receiveStartS,row.arrivalS);
    const key=row.spacecraft+'/'+row.product;
    totals.set(key,(totals.get(key)??0)+row.mb);
    near(row.mb,row.rateMBps*(row.endS-row.tS));
  }
  for(const row of plan.queue){
    reserve('server '+row.server,row.tS,row.receiptS);
    assert.ok(row.tS>=row.arrivalS);
  }
  for(const p of plan.products)near(totals.get(p.spacecraft+'/'+p.product)??0,p.sentMB);
  assert.equal(plan.metrics.fleetRequested,plan.products.length);
  assert.equal(plan.metrics.fleetDelivered,plan.products.filter(r=>r.status==='delivered').length);
  near(plan.metrics.fleetStorageResidualMB,0);
}

test('Optional execution, missing spacecraft, duplicate membership, disabled and invalid settings',()=>{
  const f=fixture();
  f.fleet.settings.enabled=false;
  assert.equal(f.run(),null);assert.equal(f.calls.length,0);
  f.fleet.settings.enabled=true;
  f.fleet.members[0].spacecraft='one';assert.throws(f.run,/once/);
  f.fleet.members[0].spacecraft='lost';assert.throws(f.run,/another existing/);
  f.fleet.members[0].enabled=false;const plan=f.run();
  assert.equal(plan.members.length,1);assert.equal(f.calls.length,0);
  f.fleet.settings.channels=0;assert.throws(f.run,/policy/);
  f.fleet.settings.channels=1;f.fleet.terminals[0].enabled=true;
  assert.throws(f.run,/Unknown fleet terminal/);
});

test('Full telemetry is regenerated for decimated records and request offsets apply to the selected member only',()=>{
  const f=fixture();
  f.config.operations.timing.keepEvery=10;
  f.fleet.members[0].requestOffsetS=5;
  const before=structuredClone(f.config);
  f.run();
  assert.equal(f.calls.length,2);
  assert.deepEqual(f.calls.map(c=>c.operations.timing.keepEvery),[1,1]);
  assert.deepEqual(f.calls.map(c=>c.operations.requests.startS),[0,5]);
  assert.deepEqual(f.config,before);
});

test('Terminal guard time, physical delays and deadline gate match a hand-computed two-request case',()=>{
  const f=fixture();
  f.fleet.settings.switchS=2;
  f.runs.one=history([request(1,1,16)],[interval(0,60,'A',1,3)]);
  f.runs.two=history([request(1,1,25)],[interval(0,60,'A',1,1)]);
  const plan=f.run();
  checkPlan(plan);
  assert.equal(plan.metrics.fleetIsolatedOnTimePct,100);
  assert.equal(plan.metrics.fleetOnTimePct,50);
  assert.equal(plan.metrics.fleetLostToSharing,1);
  assert.deepEqual(plan.transfers.map(x=>[x.tS,x.endS,x.receiveStartS,x.arrivalS]),[[1,11,4,14],[15,25,16,26]]);
  assert.equal(plan.products[1].status,'late');
  assert.equal(plan.products[1].contendedS,14);
  assert.equal(plan.contention.at(-1).reason,'Handover');
  f.fleet.settings.channels=2;
  const independent=f.run();checkPlan(independent);
  assert.equal(independent.metrics.fleetOnTimePct,100);
});

test('Priority preempts, sends only unsent bytes, and resumes after the higher-priority product',()=>{
  const f=fixture();
  f.fleet.settings.policy='priority';
  f.fleet.members[0].priority=10;
  f.runs.two=history([request(1,5,16)]);
  const plan=f.run();checkPlan(plan);
  assert.equal(plan.metrics.fleetPreemptions,1);
  assert.deepEqual(plan.transfers.map(x=>[x.spacecraft,x.mb]),[['one',4],['two',10],['one',6]]);
  assert.equal(plan.metrics.fleetDelivered,2);
  f.fleet.settings.preempt=false;
  const locked=f.run();checkPlan(locked);
  assert.equal(locked.metrics.fleetPreemptions,0);
  assert.equal(locked.metrics.fleetDelivered,1);
  assert.equal(locked.products[1].status,'expired');
  near(locked.members[1].discardedMB,5);
});

test('A partial station outage in reception time moves the remaining bytes to another terminal',()=>{
  const f=fixture();
  f.fleet.members[0].enabled=false;
  f.runs.one=history([request()],[interval(0,12,'A',1,2),interval(12,10,'B',1,1)]);
  f.fleet.terminals=[{enabled:true,station:'A',channels:1,outageStartS:7,outageDurationS:20}];
  const plan=f.run();checkPlan(plan);
  assert.deepEqual(plan.transfers.map(x=>[x.station,x.mb]),[['A',4],['B',6]]);
  assert.equal(plan.queue[0].arrivalS,19);
});

test('A shared ground queue serializes simultaneous arrivals. Unlimited processing starts on arrival.',()=>{
  const f=fixture();
  f.runs.one=history([request(1,1,20)]);
  f.runs.two=history([request(1,1,20)],[interval(0,60,'B')]);
  f.config.operations.network.groundProcessingS=6;
  const shared=f.run();checkPlan(shared);
  assert.equal(shared.metrics.fleetDelivered,1);
  assert.equal(shared.metrics.fleetGroundWaitS,6);
  for(const n of [0,2]){
    f.fleet.settings.groundServers=n;
    const separate=f.run();checkPlan(separate);
    assert.deepEqual(separate.queue.map(x=>x.receiptS),[17,17]);
    assert.equal(separate.metrics.fleetDelivered,2);
  }
});

test('Recorder backpressure rejects a capture and counts the affected request in the denominator',()=>{
  const f=fixture();
  f.runs.two=history([request(),request(2,7,30)]);
  f.config.operations.processing.recorderMB=16;
  const r=f.run();checkPlan(r);
  assert.equal(r.metrics.fleetRecorderLosses,1);
  assert.equal(r.products[2].reason,'Fleet recorder full');
  assert.equal(r.metrics.fleetRequested,3);
  assert.equal(r.metrics.fleetDelivered,2);
  assert.equal(r.metrics.fleetLostToSharing,1);
});

test('Shared relay memory limits simultaneous transmissions and releases storage on arrival',()=>{
  const f=fixture();
  f.config.operations.network.relayMbps=8;
  f.fleet.settings.channels=2;
  f.runs.one=history([request()],[interval(0,60,'Relay',1,2)]);
  f.runs.two=structuredClone(f.runs.one);
  const plan=f.run();checkPlan(plan);
  assert.equal(plan.metrics.fleetDelivered,2);
  assert.deepEqual(plan.queue.map(q=>q.arrivalS),[17,17]);
  near(plan.metrics.fleetWaitS,8);
});

test('Zero requests stay unavailable, unpowered or CPU-limited contacts cannot transmit',()=>{
  const f=fixture();
  f.runs.one=history([]);f.runs.two=history([]);
  assert.equal(f.run().metrics.fleetOnTimePct,null);
  f.runs.one=history([request()],[{...interval(),downlinkOn:false}]);
  f.runs.two=history([request()],[{...interval(),processingBusMB:180}]);
  const r=f.run();checkPlan(r);assert.equal(r.transfers.length,0);
  assert.equal(r.metrics.fleetDelivered,0);
});

test('Meridian twin: reduce rate, recover service with added channels and verify all shared resources',()=>{
  const p=pntExample(true);
  p.records.push(createVehicle({kind:'ideal',epoch:p.start,id:'3000000222',name:'Meridian 02',perigeeKm:550,
    inclination:52,raan:79,anomaly:348.45,model:'cubesat-6u-wings',attitude:'lvlh',color:'#efb971'}));
  const c=engineeringFixture(p);
  c.fleet=fleetDefaults();
  c.fleet.settings.enabled=true;c.operations.network.downlinkMbps=2;
  const first=runMission(p,c,lib);
  const shared=first.fleet;
  checkPlan(shared);
  assert.equal(first.metrics.fleetRequested,shared.members[0].requested+shared.members[1].requested);
  assert.equal(first.metrics.fleetDelivered,shared.metrics.fleetDelivered);
  assert.equal(first.products.length,shared.members[0].requested);
  assert.ok(shared.metrics.fleetLostToSharing>0);
  assert.ok(shared.contention.length>0);
  assert.ok(shared.metrics.fleetPreemptions>0);
  c.fleet.settings.channels=2;c.fleet.settings.groundServers=2;
  const more=runMission(p,c,lib).fleet;
  checkPlan(more);
  assert.ok(more.metrics.fleetDelivered>shared.metrics.fleetDelivered);
  assert.equal(more.metrics.fleetLostToSharing,0);
});
