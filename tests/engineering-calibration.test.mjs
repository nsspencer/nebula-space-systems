import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {engineeringFixture,createMission,runMission} from '../public/engineering-mission.mjs';
import {defaultSignals,createSignalState,stepSignals,runSignalLab} from '../public/engineering-signals.mjs';
import {validateResponseCsv,exampleResponseCsv,interpolateResponse,gnssStatistic,screenFix} from '../public/engineering-calibration.mjs';

const near=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol,'expected '+a+' within '+tol+' of '+b);
const epoch=(t=0,extra={})=>({t,dt:10,epochMs:Date.UTC(2026,11,15),axes:[[0,1,0],[0,0,1],[1,0,0]],
  position:[6928137,0,0],velocity:[0,7200,0],temperatureK:290,beaconVisible:true,
  beaconRangeKm:550,beaconRateMps:0,beaconDirection:[-1,0,0],...extra});
function bench(){
  const c=defaultSignals();
  Object.assign(c.clock,{discipline:'free',offsetPpb:0,frequencySigmaPpb:0,phaseSigmaNs:0,whitePpb:0,
    walkPpb:0,agingPpbDay:0,temperaturePpbPerK:0});
  Object.assign(c.receiver,{delaySigmaNs:0,frequencySigmaHz:0});
  for(const a of Object.values(c.distribution))if(typeof a==='object')Object.assign(a,{jitterNs:0,thermalNsPerK:0});
  c.distribution.enabled=true;
  return c;
}
test('Four clock paths feed the actual delay, receiver, navigation fix and thermal frequency shift',()=>{
  const c=bench(),s0=createSignalState(c);
  const r=stepSignals(c,s0,epoch());
  const d=c.distribution;
  d.trunk.delayNs+=3;d.gnss.delayNs+=4;d.payload.delayNs+=5;d.navigation.delayNs+=1e6;
  d.payload.thermalNsPerK=1.5;
  const s=createSignalState(c),a=stepSignals(c,s,epoch());
  assert.ok(r.fix&&a.detected);
  near(a.clockNs,0);near(a.gnssClockNs-r.gnssClockNs,7,1e-6);
  near(a.rfTagNs,8);near(a.receiveTagS*1e9,8);near(a.measuredDelayNs-r.measuredDelayNs,8);
  near(a.navigationTagNs,1000003);
  near(s0.observedFix.position[1]-s.observedFix.position[1],s.observedFix.velocity[1]*.001000003,1e-6);
  const b=stepSignals(c,s,epoch(10,{receiverK:294}));
  near(b.rfTagNs,14);near(b.rfRatePpb,.6);near(b.measuredFrequencyHz,-1.32);
  const off=stepSignals(c,s,epoch(20,{clockPowered:false}));
  assert.equal(off.rfTagNs,null);assert.equal(off.navigationTagNs,null);assert.equal(off.receiveTagS,null);
});
test('The simultaneous GNSS steering covariance cancels shared trunk jitter',()=>{
  const c=bench();c.clock.discipline='gnss';c.clock.phaseSigmaNs=1e4;
  const d=c.distribution;d.trunk.jitterNs=100;d.gnss.jitterNs=1;d.payload.jitterNs=3;d.navigation.jitterNs=2;
  const a=stepSignals(c,createSignalState(c),epoch());
  assert.ok(a.fix&&a.timingSigmaNs>99&&a.rfTagSigmaNs<10);
  // Scalar update, K=Ppost/R. C(error after update, trunk)=-K Var(trunk).
  const k=1-a.timingSigmaNs**2/c.clock.phaseSigmaNs**2;
  near(a.rfTagSigmaNs**2,a.timingSigmaNs**2+100**2+3**2-2*k*100**2,1e-6);
  near(a.rfTagSigmaNs**2-a.navigationSigmaNs**2,5);
});
test('Two-axis interpolation uses only the fit grid, with held-out evidence',()=>{
  const input=exampleResponseCsv(),g=validateResponseCsv(input);
  const out=interpolateResponse(g,2200,45);
  near(out.gainDbi,(4.5+4.6+2.4+2)/4);near(out.delayNs,13.1);near(out.sigmaNs,.65);
  assert.equal(interpolateResponse(g,1999,45),null);
  const c=bench();Object.assign(c.response,{responseModel:'Imported',responseCsv:input,testArticle:'Unit A'});
  const a=runSignalLab(c);
  assert.equal(a.summary.responseTests,3);assert.equal(a.responseEvidence.length,13);
  assert.equal(a.summary.responseArticle,'Unit A');
  c.response.responseCsv=input.replace('3.56,13.32','99,58');
  const b=runSignalLab(c);
  assert.deepEqual(interpolateResponse(validateResponseCsv(c.response.responseCsv),2200,45),out);
  assert.ok(b.summary.responseDelayRmsNs>a.summary.responseDelayRmsNs&&b.summary.responseContainmentPct<100);
});
test('Response ingestion rejects incomplete, non-numeric, overlapping or extrapolated coordinates',()=>{
  const src=exampleResponseCsv();
  for(const data of [src.replace('0.4',''),src.replace('0.4','NaN'),src.replace('0.4','-1'),
    src.replace('0.4','1e999'),src.replace('fit,2000,0','fit,2000,30'),
    src.replace('test,2200,15','test,2500,15'),src.replace('test,2200,15','test,2000,0'),
    src.replace('fit,2000,0','fit,2000,1'),src.replace('delayNs','delayS')])assert.throws(()=>validateResponseCsv(data));
  const c=bench();c.response.responseModel='Example';c.receiver.signalMHz=2440;
  assert.throws(()=>createSignalState(c),/Carrier outside/);
  c.response.responseModel='Analytic';c.distribution.gnss.jitterNs=-1;
  assert.throws(()=>createSignalState(c),/clock distribution/);
});
test('Mounted measured response changes Friis gain, delay, calibration uncertainty and bench',()=>{
  const c=bench();
  const r=stepSignals(c,createSignalState(c),epoch());
  Object.assign(c.response,{responseModel:'Example',tiltDeg:45});
  const u=stepSignals(c,createSignalState(c),epoch());
  near(u.responseAngleDeg,45);near(u.responseGainDbi,3.375);near(u.cn0DbHz-r.cn0DbHz,3.375-5);
  near(u.delaySigmaNs,.65);near(u.responseResidualNs,1.1);
  const a=runSignalLab(c,u);
  c.response.delayCorrection='Table';
  const v=stepSignals(c,createSignalState(c),epoch()),b=runSignalLab(c,v);
  near(v.responseResidualNs,0);near(u.measuredDelayNs-v.measuredDelayNs,1.1);
  near(a.measurements[0].toaNs-b.measurements[0].toaNs,1.1);
  near(a.measurements[1].toaNs,b.measurements[1].toaNs);
  assert.equal(a.timingEvidence.length,4);
  c.response.responseModel='Imported';
  c.response.responseCsv='split,signalMHz,angleDeg,gainDbi,delayNs,sigmaNs\nfit,2200,0,10,0,0\nfit,2200,20,9,0,0';
  const z=stepSignals(c,createSignalState(c),epoch());
  assert.equal(z.responseCovered,false);assert.equal(z.reason,'Outside calibration');assert.equal(z.detected,false);
});
test('Finite chi-square survival probabilities and exclusion limits match small analytical cases',()=>{
  const obs=n=>Array.from({length:n},(_,k)=>({id:''+k,codeResidualM:k?0:4,codeSigmaM:2,rateResidualMps:0,rateSigmaMps:1}));
  near(gnssStatistic(obs(5)).tailPct,100*Math.exp(-2));
  near(gnssStatistic(obs(6)).tailPct,300*Math.exp(-2));
  const i={monitorMode:'Exclude',falseAlarmPct:50,requireRedundancy:true};
  const data=n=>({available:true,observations:obs(n)});
  const a=screenFix(i,data(4));
  assert.equal(a.nav.available,false);assert.equal(a.test.gnssDegrees,0);
  assert.equal(screenFix(i,data(5)).nav.available,false);
  const b=screenFix(i,data(6),()=>({available:true,observations:obs(6).slice(1)}));
  assert.equal(b.nav.available,false);assert.match(b.test.gnssStatus,/Ambiguous/);
  assert.equal(screenFix({...i,requireRedundancy:false},data(4)).nav.available,true);
});
test('A faulty GNSS channel is observed, blocked, or uniquely excluded before steering and filtering',()=>{
  const c=bench();c.clock.discipline='gnss';c.clock.phaseSigmaNs=60;
  Object.assign(c.integrity,{faultEnabled:true,faultStartS:0,monitorMode:'Monitor'});
  const a=stepSignals(c,createSignalState(c),epoch());
  assert.ok(a.gnssAlert&&a.fix&&a.positionErrorM>10);
  c.integrity.monitorMode='Reject';
  const state=createSignalState(c),b=stepSignals(c,state,epoch());
  assert.equal(state.observedFix,null);assert.equal(b.fix,false);assert.equal(b.ageS,null);
  const held=stepSignals(c,state,epoch(.5));
  assert.ok(held.gnssBlocked&&!held.gnssTest&&!held.gnssAlert);
  c.integrity.monitorMode='Exclude';
  const s=createSignalState(c),e=stepSignals(c,s,epoch());
  assert.ok(e.gnssAlert&&e.fix&&!e.gnssBlocked&&e.positionErrorM<5);
  assert.equal(e.gnssExcluded,e.gnssFaultSlot);
  assert.equal(e.gnssUsed,e.tracked-1);
  assert.ok(e.gnssAfterPct>c.integrity.falseAlarmPct);
  assert.deepEqual(state.hardware,s.hardware);
});
test('Meridian distribution, calibration and GNSS exclusion recover through a serialized checkpoint',()=>{
  const p=pntExample(),c=engineeringFixture(p);
  c.operations.timing.durationS=1200;
  c.signals.distribution.enabled=true;
  c.signals.response.responseModel='Example';
  Object.assign(c.signals.integrity,{monitorMode:'Exclude',faultEnabled:true});
  const reference=runMission(p,c,lib);
  assert.ok(reference.metrics.gnssAlerts>0&&reference.metrics.gnssExclusions===reference.metrics.gnssAlerts);
  assert.equal(reference.metrics.availabilityPct,100);
  const m=createMission(p,c,lib);m.advance(35);
  const resumed=createMission(p,c,lib,JSON.parse(JSON.stringify(m.checkpoint())));
  while(resumed.advance(40)<1){}
  const replay=resumed.finish();
  assert.deepEqual(replay.metrics,reference.metrics);assert.deepEqual(replay.lab,reference.lab);
  c.signals.integrity.monitorMode='Reject';
  const blocked=runMission(p,c,lib);
  assert.ok(blocked.metrics.availabilityPct<100&&blocked.metrics.navIntegrityPct<100);
  assert.ok(blocked.samples.some(r=>r.gnssBlocked&&!r.navIntegrity&&r.navAvailable));
});
