import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {normalizeDelivery,withDeliveryValue,scheduleTransfers} from '../public/delivery.mjs';
import {deliveryReport,observationWindows} from '../public/delivery-coverage.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {createReport,exportReport,importReport} from '../public/reports.mjs';
import {deliveryCsv} from '../public/delivery-results.mjs';
import {fleet} from '../examples/tidewatch-fleet.mjs';
import {createVehicle} from '../public/vehicles.mjs';

const p={stations:['east','west'],imageMB:10,rateMbps:8,deadlineS:30,chargeW:0,slewS:0,settleS:0};
const job=(satId='a',release=0,latest=release)=>({satId,assetId:'camera',locations:[0],release,latest});
const contact=(start,end,station='east',satId='a')=>({start,end,station,satId});
const plan=(requests,contacts,d={})=>scheduleTransfers({requests,contacts,start:0,end:70000,delivery:{...p,...d}});
test('one exposure is split across contacts with a delayed successor, no simultaneous relay and exact byte conservation',()=>{
  const [r]=plan([job()],[contact(0,900),contact(4000,10000),contact(20000,30000,'west')]);
  assert.deepEqual([r.start,r.end,r.firstTransfer,r.arrival,r.received,r.reason],[0,1000,4000,24000,10000000,null]);
  assert.deepEqual(r.transfers.map(v=>v.bytes),[6000000,4000000]);
  assert.equal(r.transfers.reduce((s,t)=>s+t.bytes,0),r.bytes);
  assert.throws(()=>plan([{...job(),id:'2'},job()],[]),/observation ID/);
});
test('rate changes, reservation, deadline edge, slew and no-contact failure',()=>{
  const contacts=[contact(0,11000),{...contact(11000,40000,'west'),rateMbps:16}];
  const options={blackouts:[{station:'east',start:4000,end:11000}],slewS:1,settleS:1,deadlineS:14.5};
  const [r]=plan([job()],contacts,options);
  assert.equal(r.firstTransfer,3000);
  assert.equal(r.arrival,r.deadline);
  assert.equal(r.arrival,15500);
  const [late]=plan([job()],contacts,{...options,deadlineS:14.499});
  assert.equal(late.arrival,null);
  assert.equal(late.received,9998000);
  assert.ok(late.reason);
  assert.match(plan([job()],[])[0].reason,/No subsequent/);
  assert.match(plan([job()],[contact(0,2000)],{settleS:2})[0].reason,/settling/);
  assert.match(plan([job()],[contact(1000,3000)],{minPassS:3})[0].reason,/too short/);
});
test('ground antenna lock handles contention and simultaneous independent stations',()=>{
  const both=[job(),job('b')],passes=[contact(0,40000),contact(0,40000,'east','b')];
  assert.deepEqual(plan(both,passes).map(r=>r.arrival),[11000,21000]);
  assert.deepEqual(plan(both,[...passes,contact(0,40000,'west','b')]).map(r=>r.arrival),[11000,11000]);
  assert.match(plan(both,passes.map(c=>({...c,end:11000})))[1].reason,/station busy/);
});
test('buffer backpressure, deadline eviction and charge are enforced independently',()=>{
  const jobs=[job(),job('a',2000,17000)],cfg={storageMB:10,deadlineS:10};
  assert.equal(plan(jobs,[],cfg)[1].start,11000);
  assert.equal(plan(jobs,[contact(2000,40000)],{...cfg,deadlineS:20})[1].start,12000);
  assert.match(plan([job(),job('a',2000)],[],cfg)[1].reason,/Storage full/);
  assert.match(plan([job()],[],{storageMB:9})[0].reason,/capacity/);
  assert.match(plan([job()],[],{initialWh:40,reserveWh:40})[0].reason,/collection power/);
  const [power]=plan([job('a',0,5000)],[],{initialWh:0,reserveWh:0,chargeW:36,collectW:108});
  assert.equal(power.start,2000);
  assert.ok(Math.abs(power.chargeWh)<1e-10);
  const [partial]=plan([job()],[contact(1000,30000)],{reserveWh:0,initialWh:1,collectW:0,transmitW:720});
  assert.equal(partial.received,5000000);
  assert.match(partial.reason,/transmission power/);
});
test('common field intersects required service and coalesces locations without charging storage or area twice',()=>{
  const site=(start,end,areaKm2)=>({areaKm2,stages:{geometric:1,attitude:1,daylight:1},
    intervals:[{start,end}],assetContacts:[{id:'a',assetId:'cam',intervals:[{start:0,end:8000}]}]});
  const sites=[site(500,3000,2),site(2000,6000,3),site(5900,6500,5)];
  const requests=observationWindows(sites,1);
  assert.deepEqual(requests,[{assetId:'cam',satId:'a',release:2000,latest:2000,locations:[0,1]}]);
  const ledger=plan(requests,[contact(3000,30000)]);
  const {stats,locations}=deliveryReport(sites,ledger);
  assert.equal(stats.visiblePct,100);
  assert.equal(stats.deliveredPct,50);
  assert.equal(stats.bytes,10000000);
  assert.equal(locations[0].latencyS,10);
  assert.match(locations[2].loss,/Exposure/);
  assert.equal(deliveryReport(sites,[...ledger,...ledger]).stats.deliveredPct,50);
});
test('delivery settings preserve the reference and fail on invalid limits',()=>{
  const base=normalizeDelivery(p);
  assert.equal(withDeliveryValue(base,'delivery_imageMB',6).imageMB,6);
  assert.equal(base.imageMB,10);
  assert.throws(()=>normalizeDelivery({...p,stations:['a','a']}),/distinct/);
  assert.throws(()=>normalizeDelivery({...p,initialWh:550}),/battery/);
  assert.throws(()=>normalizeDelivery({...p,blackouts:[{station:'absent',start:1,end:4}]}),/station/);
});
test('signal delay applies to reception, deadline and station lock while preserving transmission time',()=>{
  const pass={...contact(0,50000),delayS:.0042};
  const [a,b]=plan([job(),job('b')],[pass,contact(0,50000,'east','b')]);
  assert.equal(a.arrival,11005);
  assert.equal(b.firstTransfer,a.arrival);
  const [cut]=plan([job()],[pass],{deadlineS:10});
  assert.equal(cut.received,9995000);
  assert.equal(cut.arrival,null);
  assert.equal(plan([job()],[pass],{blackouts:[{station:'east',start:0,end:7000}]})[0].firstTransfer,6995);
});
test('pair-specific adaptive link conditions govern transfer, survive report replay and diagnose zero service',()=>{
  const start=Date.UTC(2026,3,1),end=start+600000;
  const record=createVehicle({id:'3000000099',name:'Test',kind:'ideal',epoch:start,perigeeKm:600,inclination:0,
    anomaly:0,raan:lib.gstime(start/86400000+2440587.5)*180/Math.PI},lib);
  const station={id:'x',label:'East',latitude:0,longitude:0,heightKm:0};
  const run=profile=>{
    const input={start,end,records:[record],targets:[station],deliveryTerminals:[station],delivery:{stations:['x'],
      links:[{satId:record[0],station:'x',profile}],imageMB:1,rateMbps:.01,minPassS:5}};
    const result=computeCoverage(input,lib);
    return importReport(exportReport(createReport('Test service',input,result),{includePrivate:true})).result.delivery;
  };
  const r=run({clock:'transmit'}).observations[0];
  assert.ok(r.arrival<start+10000);
  assert.ok(r.transfers[0].delayMs>0);
  assert.ok(r.transfers[0].rateMbps>1);
  const blocked=run({interferenceDbw:0}).observations[0];
  assert.equal(blocked.received,0);
  assert.match(blocked.reason,/radio/);
});
test('advanced fleet report carries later passes, detects altered receipts and keeps station points separate from targets',()=>{
  const project=fleet(),d=project.coverageDefinitions[0];
  d.window={start:Date.parse('2026-12-15T18:00:00Z'),end:Date.parse('2026-12-15T18:36:00Z')};
  const inputs=coverageInputs(project,d);
  const result=computeCoverage(inputs,lib),obs=result.delivery.observations;
  assert.equal(result.targets.length,0);
  assert.equal(result.settings.deliveryTerminals.length,2);
  assert.ok(obs.some(o=>o.arrival&&o.firstTransfer-o.end>500000));
  assert.ok(obs.some(o=>o.received>0&&!o.arrival));
  assert.match(deliveryCsv(result,obs.map((_,i)=>i)),/Inuvik/);
  const json=exportReport(createReport('Flight',inputs,result,d),{includePrivate:true});
  assert.deepEqual(importReport(json).result.delivery.stats,result.delivery.stats);
  const data=JSON.parse(json);
  data.report.result.delivery.observations[0].received++;
  assert.throws(()=>importReport(JSON.stringify(data)),/ledger/);
});
