import test from 'node:test';
import assert from 'node:assert/strict';
import {incidentIndex,pairDays} from '../public/engineering-dashboard.mjs';
import {planner,remainingPass} from '../public/engineering-service.mjs';
import {makeSites} from '../public/engineering-orbit.mjs';
import {defaultVehicle,validateVehicle,createVehicleState,stepVehicle} from '../public/engineering-vehicle.mjs';
import {defaultOperations} from '../public/engineering-settings.mjs';

test('daily comparison joins request times, preserving different denominators and empty days',()=>{
  const x=pairDays([{startUtc:'a',onTimePct:30,requested:10,captured:5},{startUtc:'b',requested:0,captured:0}],
    [{startUtc:'b',onTimePct:50},{startUtc:'a',requested:8,onTimePct:62.5}]);
  assert.equal(x[0].deltaPp,-32.5);assert.equal(x[0].previousRequested,8);assert.equal(x[0].capturePct,50);
  assert.equal(x[1].deltaPp,null);assert.equal(x[1].capturePct,null);
  assert.equal(pairDays([{startUtc:'c',requested:3,captured:1}])[0].previousPct,null);
});
test('incident rollup attributes failures to issue day and treats outage end as exclusive',()=>{
  const ledger=[{id:1,requestedS:86399,reason:'late',source:'A',status:'late'},
    {id:2,requestedS:86400,reason:'late',source:'A',status:'late'},
    {id:3,requestedS:86431,reason:'late',source:'A',status:'late'},
    {id:4,requestedS:86500,status:'delivered'}];
  const stats=incidentIndex(ledger,Date.UTC(2026,11,31),[{station:'x',startS:86100,endS:86400}]);
  assert.equal(stats.issues[1].date,'2027-01-01');assert.equal(stats.issues[1].affected,2);
  assert.equal(stats.issues[1].firstId,2);assert.equal(stats.outageDays.has(2),false);
});
test('a software tracking stop preserves physical deployment travel and respects slew',()=>{
  const v=defaultVehicle();v.panel.sunPositiveDeg=19;v.panel.sunNegativeDeg=7;
  const original=v.panel.travelDeg;validateVehicle(v);
  const s=createVehicleState(v);
  const tick=theta=>stepVehicle(v,s,{dtS:10,sunlight:1,sunAngleDeg:theta,sunProjection:1,pitchDeg:0});
  tick(85);assert.equal(s.panelDeg,19);
  tick(-80);assert.equal(s.panelDeg,-1);tick(-80);assert.equal(s.panelDeg,-7);
  assert.equal(v.panel.travelDeg,original);v.panel.sunPositiveDeg=-10;
  assert.throws(()=>validateVehicle(v),/tracking stops/);
});
test('short horizon estimate agrees with a circular equatorial overhead pass and respects booking windows',()=>{
  const site=makeSites([{latDeg:0,lonDeg:0,heightKm:0,maskDeg:6,id:'A'}])[0];
  const radius=6928137,n=Math.sqrt(3.986004418e14/radius**3)-7.292115e-5;
  const state={position:[radius,0,0],velocity:[0,radius*n,0]};
  const theta=6*Math.PI/180;
  const exact=(Math.acos(6378137/radius*Math.cos(theta))-theta)/n;
  assert.ok(Math.abs(remainingPass(state,site,20,900)-exact)<.15);
  assert.equal(remainingPass(state,{...site,bookings:'75-120'},20,900),55);
  assert.equal(remainingPass(state,site,20,50),50);
});
test('pass planner fits a short transmission before an exposure when waiting would lose the contact',()=>{
  const choose=planner({policy:'Pass planning',downlinkReserveS:0,storageWeight:0});
  const q={storage:8,pending:[0],products:[{status:'ready',remainingMB:8,priority:5,deadlineS:180}]};
  const o=defaultOperations(),job={exposedS:0,closesS:45,deadlineS:180,priority:5};
  const long=choose(o,q,0,job,true,80,2,()=>60);
  const short=choose(o,q,0,job,true,80,2,()=>8);
  assert.equal(long.observation,true);assert.equal(short.contact,true);
  assert.equal(short.replanS,4);assert.equal(short.passS,8);
  assert.equal(q.products[0].remainingMB,8);
});

import {networkInterval,checkedTransfers} from '../public/engineering-dashboard.mjs';
test('outage selection uses half-open intervals, station unions and time-weighted transfers, even across midnight',()=>{
  const flight={operationsReport:{rows:[{station:'N',sentMB:0},{station:'S',sentMB:8}],windows:[
    {station:'N',startS:86340,endS:86430,cause:'rain'},{station:'N',startS:86350,endS:86440,cause:'repair'},
    {station:'S',startS:86440,endS:86490,cause:'out of range'}]},metrics:{durationS:90000},
    inputs:{context:{epoch:0}},review:{manifest:{inputSha256:'key',metricSha256:'a'}}};
  const transfers=[{station:'S',tS:86320,endS:86360,mb:4},{station:'S',tS:86430,endS:86450,mb:4}];
  assert.equal(networkInterval(flight,null,86340,86440)[0].sentMB,null);
  const [n,s]=networkInterval(flight,checkedTransfers({rows:transfers},flight),86340,86440);
  assert.equal(n.outageS,100);assert.equal(n.sentMB,0);assert.equal(n.causes,'rain, repair');
  assert.equal(s.outageS,0);assert.equal(s.sentMB,4);assert.equal(s.transferCount,2);
  assert.throws(()=>checkedTransfers({metadata:{run:{settings:{inputSha256:'different'}}},rows:transfers},flight),/does not match/);
  assert.throws(()=>checkedTransfers(transfers.slice(1),flight),/does not match/);
});
