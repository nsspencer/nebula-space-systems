import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {checkEngineering,engineeringFixture,createMission,runMission} from '../public/engineering-mission.mjs';
import {designCases,tradeDraw,runComparison} from '../public/engineering-trades.mjs';
import {parseTelemetry,scheduleCpu} from '../public/engineering-avionics.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {telemetryUnit} from '../public/engineering-settings.mjs';
const p=pntExample(),base=()=>engineeringFixture(p);
function quick(t=1200){
  const c=base();c.operations.timing.durationS=t;return c;
}
function run(c){return runMission(p,c,lib);}
test('Meridian design change reaches physical qualification, flight, budgets and verification',()=>{
  const config=base(),ref=run(config);
  assert.equal(ref.metrics.requested,52);
  assert.equal(ref.metrics.delivered,40);
  assert.equal(ref.metrics.failed,1);
  assert.ok(ref.metrics.minStressMarginMpa<0);
  assert.ok(ref.metrics.offsetM>5000);
  config.baseline={inputs:ref.inputs,review:ref.review,metrics:ref.metrics};
  const alt=run(designCases(config).find(x=>x.name==='Combined redesign').config);
  assert.equal(alt.metrics.delivered,50);
  assert.equal(alt.metrics.requested,ref.metrics.requested);
  assert.ok(alt.metrics.minStressMarginMpa>0);
  assert.equal(alt.metrics.failed+alt.metrics.unknown,0);
  assert.deepEqual(alt.review.budgets.filter(x=>x.status!=='pass').map(x=>x.id),['CPU']);
  assert.ok(alt.review.changes.length>=4);
  assert.equal(alt.products.filter(x=>x.status==='delivered'&&x.receiptS<=x.deadlineS).length,50);
  for(const r of [ref,alt]){
    assert.ok(r.metrics.peakStorageResidualMB<1e-8);
    assert.ok(r.metrics.peakElectricalResidualW<1e-6);
    assert.ok(r.metrics.peakThermalResidualW<1e-5);
    assert.ok(r.samples.every(x=>x.sunlightPct>0||x.solarW===0));
    assert.ok(r.samples.every(x=>x.storageMB>=-1e-8&&x.storageMB<=512));
  }
});
test('shot-to-shot replay from checkpoint preserves timing, ledger and navigation',()=>{
  const c=quick(1800);
  const first=createMission(p,c,lib);first.advance(103);
  const state=structuredClone(first.checkpoint());
  const second=createMission(p,c,lib,state);
  while(first.advance(50)<1){}
  while(second.advance(103)<1){}
  const a=first.finish(),b=second.finish();
  for(const k of ['samples','metrics','products','events','transfers','navigation','review','lab'])assert.deepEqual(a[k],b[k],k);
});
test('physical power and navigation failures are visible in product availability',()=>{
  const c=quick();
  c.operations.faults=[{enabled:true,target:'clock',kind:'component',startS:0,durationS:1200,value:0}];
  const y=run(c);
  assert.equal(y.metrics.captured,0);
  assert.equal(y.metrics.availabilityPct,0);
  assert.equal(y.metrics.clockP95Ns,null);assert.equal(y.metrics.labP95M,null);
  assert.ok(y.review.requirements.some(x=>x.id==='CLK-01'&&x.status==='unknown'));
  c.operations.faults=[];c.operations.requests.requireIntegrity=true;
  c.signals.filter.enabled=false;
  assert.equal(run(c).metrics.captured,0);
});
test('no products leaves service fractions unknown',()=>{
  const c=quick(90);c.operations.beacons=[];
  const y=run(c);
  assert.equal(y.metrics.requested,0);assert.equal(y.metrics.onTimePct,null);
  assert.equal(y.review.requirements[0].status,'unknown');
});
test('shared power, thrust and orbit respond to a failed thruster',()=>{
  const c=quick(3000);
  c.operations.faults.push({enabled:true,target:'thruster',kind:'component',startS:2400,durationS:150,value:0});
  const r=run(c);
  assert.equal(r.metrics.deltaVMps,0);assert.equal(r.metrics.offsetM,0);
  assert.equal(r.metrics.initialMassKg,r.metrics.finalMassKg);
  assert.ok(r.events.some(x=>x.detail.includes('thruster')));
});
test('rehearse processor overload, reset and timed recovery with imported telemetry',()=>{
  const c=quick(300),d=c.avionics;
  d.tasks[0].enabled=true;d.tasks[0].cycles=1e8;d.computer.resetOnOverrun=true;
  assert.equal(scheduleCpu(d,'any',false).missedDeadlines,1);
  d.reference=parseTelemetry('elapsedS,metric,expected,tolerance\n10,batteryPct,85,1\n40,safe,1,0\n70,bogus,1,0');
  const r=run(c);assert.ok(r.metrics.processorResets>0);
  assert.ok(r.events.some(x=>x.event==='Watchdog reset'));assert.ok(r.metrics.protectedS>0);
  assert.deepEqual(r.avionics.tests.filter(x=>x.source==='reference').map(x=>x.status),['pass','pass','unknown']);
  assert.throws(()=>parseTelemetry('broken'));
});
test('onboard conditions only command after persistence, preserve explicit operator priority',()=>{
  const c=quick(120);
  Object.assign(c.avionics.rules[0],{enabled:true,metric:'batteryPct',operator:'atLeast',limit:1,persistenceS:20,durationS:50,action:'coast'});
  const r=run(c);
  assert.equal(r.avionics.actions[0].tS,20);assert.equal(r.samples[0].action,'charge');
  assert.equal(r.samples.find(x=>x.tS===20).action,'coast');
  assert.equal(r.samples.find(x=>x.tS===70).action,'charge');
});
test('portable mission definition survives private export and fails closed on unsafe paths',()=>{
  const config=quick();const project=structuredClone(p);project.workspace.engineering=config;
  const reloaded=importScenario(exportScenario(project,{includePrivate:true}));
  assert.deepEqual(reloaded.workspace.engineering,config);
  assert.equal(importScenario(exportScenario(project)).workspace?.engineering,undefined);
  config.study.alternatives[0].path='vehicle.__proto__.polluted';
  assert.throws(()=>designCases(config));assert.equal(({}).polluted,undefined);
  config.vehicle.components[0].rail='broken';assert.throws(()=>checkEngineering(p,config));
});
test('multi-input study pairs draws and reports sensitivity and infeasible alternatives',()=>{
  const config=quick(120);config.study.draws=4;config.study.objective='minBatteryPct';
  config.study.criteria=[{metric:'minBatteryPct',operator:'atLeast',limit:0}];
  config.study.alternatives=[{enabled:true,name:'Larger','path':'vehicle.battery.capacityWh',value:'240'}];
  for(const x of config.study.uncertainties)x.enabled=true;
  assert.deepEqual(tradeDraw(config,1),tradeDraw(config,1));
  const r=runComparison(p,config,lib);assert.equal(r.trials.length,8);
  for(let i=0;i<8;i+=2)assert.equal(r.trials[i]['vehicle.battery.initialPct'],r.trials[i+1]['vehicle.battery.initialPct']);
  assert.ok(r.sensitivity.some(x=>x.correlation>.99));
  assert.ok(r.summary.every(x=>x.passPct===100&&x.lowPct<100));
});
test('no timing message crosses a zero-capacity or unavailable ground link',()=>{
  const c=quick(1800);c.signals.clock.discipline='transfer';
  assert.ok(run(c).metrics.timingPackets>0);
  c.operations.network.downlinkMbps=0;assert.equal(run(c).metrics.timingPackets,0);
  c.operations.network.downlinkMbps=9;c.operations.network.weatherLossPct=100;
  assert.equal(run(c).metrics.timingPackets,0);
  c.operations.network.weatherLossPct=0;c.operations.behavior.timingLatencyS=360;
  assert.equal(run(c).metrics.timingPackets,0);
});
test('optical payload requires illumination at the site even when spacecraft is sunlit',()=>{
  const c=quick(60),o=c.operations;
  o.timing.offsetS=1620;o.requests.product='image';o.stations=[];
  Object.assign(o.beacons[0],{latDeg:51.9984,lonDeg:77.9492});o.beacons.length=1;
  const y=run(c);
  assert.equal(y.metrics.requested,1);assert.equal(y.metrics.captured,0);
  assert.ok(y.samples.some(x=>x.sunlightPct>99&&x.targetLightPct===0));
});
test('fractional request boundaries and duty windows are preserved at millisecond resolution',()=>{
  const c=quick(1),o=c.operations;
  o.timing.offsetS=600;o.timing.stepS=.25;
  Object.assign(o.requests,{periodS:.1,windowS:.1,exposureS:.1});
  assert.equal(run(c).metrics.requested,10);
});
test('concurrent tasks share one bus and cannot double spend capacity',()=>{
  const c=quick(),o=c.operations;
  o.processing.busMBps=1.7;o.processing.throughputMBps=1;
  Object.assign(o.requests,{periodS:20,windowS:20});
  const y=run(c);
  assert.ok(y.samples.some(x=>x.acquisitionBusMB>0));assert.ok(y.samples.some(x=>x.processingBusMB>0));
  for(const x of y.samples){
    const sent=y.transfers.filter(tr=>tr.tS===x.tS).reduce((n,tr)=>n+tr.mb,0);
    assert.ok(sent+x.acquisitionBusMB+x.processingBusMB<=o.processing.busMBps*x.dtS+1e-8);
  }
});
test('inputs can drive bounded design searches, grid or repeatable stratified',()=>{
  const c=quick(60),s=c.study;s.alternatives=[];s.search='grid';s.levels=2;
  assert.equal(designCases(c).length,5);
  assert.equal(designCases(c).at(-1).config.operations.instrument.angularLimitDeg,75);
  s.search='Latin hypercube';s.designBudget=5;
  const levels=designCases(c).slice(1).map(x=>x.config.operations.instrument.angularLimitDeg);
  assert.equal(new Set(levels.map(v=>Math.floor((v-60)/3))).size,5);
  assert.deepEqual(levels,designCases(c).slice(1).map(x=>x.config.operations.instrument.angularLimitDeg));
});
test('measurement units distinguish impulse, clock and oscillator data',()=>{
  assert.deepEqual(['impulseNs','clockNs','storageMB','frequencyPpb','batteryPct','deviceW_clock'].map(telemetryUnit),['N·s','ns','MB','ppb','%','W']);
});
test('achieved trajectory is importable, including the final state',()=>{
  const result=run(quick(2800));
  const data=result.samples.map(r=>[r.time,r.xKm,r.yKm,r.zKm,r.vxKms,r.vyKms,r.vzKms]);data.push(result.finalState);
  const sat=createVehicle({kind:'ephemeris',name:'Achieved',source:JSON.stringify(data)});
  assert.equal(sat[16].samples.length,data.length);assert.equal(sat[16].end,p.start+2800000);
});
