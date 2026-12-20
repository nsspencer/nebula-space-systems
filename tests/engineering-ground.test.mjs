import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {makeSites} from '../public/engineering-orbit.mjs';
import {meridianStudy} from '../public/engineering-meridian.mjs';
import {createMission,runMission} from '../public/engineering-mission.mjs';
import {groundDefaults,groundService,outagePlan,dailyService,stationArchive} from '../public/engineering-ground.mjs';
const start=Date.UTC(2026,0,1);
function setup(){
  const stations=['A','B'].map((id,i)=>({id,latDeg:0,lonDeg:i*3,maskDeg:6,heightKm:0,rainMm:[5,0],windMps:[0,i?20:0]}));
  const groundArchive={stations,count:2,startUtc:new Date(start).toISOString(),stepS:3600};
  const sites=makeSites(stationArchive(groundArchive));
  const conditions={...groundDefaults(),outages:false,carrierGHz:8};
  const c={operations:{conditions,requests:{stopS:0}},groundArchive};
  const s={position:[6928137,0,0],velocity:[0,7600,0],axes:[[1,0,0],[0,1,0],[0,0,1]],sunAngleDeg:0,sunProjection:1,sunCross:0};
  return {c,sites,conditions,s};
}
test('archived weather follows resolved station coordinates and rejects displaced points',()=>{
  const {c,s}=setup(),point={id:'link',latitude:0,longitude:0,heightKm:0};
  const row={...stationArchive(c.groundArchive)[0],latDeg:35,sourceId:'link'};
  const service=()=>groundService(c,makeSites([row],[point]),start,7200);
  assert.equal(service().select(s,100).id,'A');
  point.heightKm=.01;
  assert.throws(service,/location changed/);
  point.heightKm=0;point.latitude=.01;
  assert.throws(service,/location changed/);
});
test('P.838-3 Table 5 circular coefficients at 8 GHz and exact hourly transitions',()=>{
  const {c,sites,s}=setup(),g=groundService(c,sites,start,7200);
  const first=g.select(s,3599.999);
  const k=(.004115+.003450)/2,alpha=(.004115*1.3905+.003450*1.3797)/(2*k);
  assert.ok(Math.abs(first.fadeDb-3*k*5**alpha)<.00005);
  assert.equal(first.id,'A');assert.equal(g.select(s,3600).rateFactor,1);
  assert.deepEqual(g.events,[3600]);
  assert.equal(g.select(s,3599.99,['A']).id,'B');
  assert.equal(g.select(s,3600,['A']),null);g.account(3,0,false);
  const report=g.finish([],[]);
  assert.equal(report.metrics.weatherBlockedS,3);assert.equal(report.rows[1].windOverlapS,3);
});
test('a blocked contact switches to an overlapping station and never double counts network time',()=>{
  const {c,sites,s}=setup();
  const g=groundService(c,sites,start,7200);
  const state=g.checkpoint();
  state.windows.push({station:'A',startS:200,endS:300,visibleS:0});
  const run=groundService(c,sites,start,7200,state);
  assert.equal(run.select(s,200).id,'B');run.account(100,1,true);
  assert.equal(run.select(s,300).id,'A');run.account(200,1,true);
  assert.equal(run.select(s,500,['*']),null);run.account(5,0,false);
  const r=run.finish([],[]);
  assert.equal(r.metrics.divertedS,100);assert.equal(r.metrics.availableS,300);
  assert.equal(r.metrics.accessS,305);assert.equal(r.windows[0].visibleS,100);
  assert.equal(r.metrics.outageBlockedS,5);
});
test('station selection validates history coverage, missing samples and registration',()=>{
  const {c,sites,s,conditions}=setup();
  conditions.stationCount=1;
  assert.equal(groundService(c,sites,start,7200).select(s,0,['A']),null);
  conditions.includeIds='B';assert.equal(groundService(c,sites,start,7200).select(s,0).id,'B');
  conditions.includeIds='absent';assert.throws(()=>groundService(c,sites,start,7200),/missing/);
  conditions.includeIds='';assert.throws(()=>groundService(c,sites,start,7201),/cover/);
  sites[0].latDeg=1;assert.throws(()=>groundService(c,sites,start,7200),/location/);
  c.groundArchive.stations[0].rainMm[1]=null;assert.throws(()=>stationArchive(c.groundArchive),/invalid/);
});
test('per-station outage windows are reproducible across candidate networks',()=>{
  const {sites}=setup(),opts=groundDefaults();
  const plan=outagePlan(opts,sites,2592000);
  assert.equal(plan.filter(x=>x.cause==='Maintenance').length,2);
  assert.deepEqual(plan.filter(x=>x.station==='B'),outagePlan(opts,sites.slice(1),2592000));
  assert.notDeepEqual(plan,outagePlan({...opts,outageSeed:345},sites,2592000));
});
test('daily delivery assigns by request time, retaining late receipts and the unresolved tail',()=>{
  const rows=dailyService([{requestedS:86390,status:'delivered',latencyS:200,captureS:86400},
    {requestedS:86400,status:'in transit',captureS:86410},{requestedS:88400,status:'missed'}],start,172800);
  assert.equal(rows[0].onTimePct,100);assert.equal(rows[0].meanLatencyS,200);
  assert.equal(rows[1].onTimePct,0);assert.equal(rows[1].unfinished,1);assert.equal(rows[1].missedCapture,1);
});
test('service evidence is stable through checkpoint and sparse retention',()=>{
  const p=meridianStudy(),c=p.workspace.engineering;
  c.operations.timing.keepEvery=50;
  c.operations.conditions={...groundDefaults(),maintenanceHours:0,meanUptimeDays:.03,meanRepairHours:.2};
  c.groundArchive={stepS:3600,count:4,startUtc:new Date(p.start).toISOString(),stations:c.operations.stations.map(s=>({...s,rainMm:[1,12,0,0],windMps:[0,0,0,0]}))};
  const first=createMission(p,c,lib);first.advance(850);
  const second=createMission(p,c,lib,first.checkpoint());while(second.advance(256)<1){}
  const result=second.finish({compact:true});
  c.operations.timing.keepEvery=1;
  const full=runMission(p,c,lib,{compact:true});
  assert.deepEqual(result.operationsReport,full.operationsReport);
  assert.deepEqual(result.metrics,full.metrics);
  assert.equal(full.operationsReport.daily[0].requested,52);
});
