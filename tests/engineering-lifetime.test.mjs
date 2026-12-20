import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {lifetimeDefaults,lifetimeStudy} from '../public/engineering-lifetime.mjs';
import {runMission} from '../public/engineering-mission.mjs';
import {meridianStudy} from '../public/engineering-meridian.mjs';
import {groundDefaults} from '../public/engineering-ground.mjs';
const day=86400,yr=365.25;
const close=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b);
function fixture(daily=[{requested:100,delivered:100}]){
  const inputs=meridianStudy().workspace.engineering;
  inputs.context={epoch:Date.UTC(2027,0,1),record:['demo','Vehicle',Date.UTC(2027,0,1),15,0,52,79]};
  const v=inputs.vehicle;
  Object.assign(v.battery,{capacityWh:100,initialPct:100,chargeEfficiencyPct:100,dischargeEfficiencyPct:100,
    calendarFadePctPerYear:0,cycleFadePctPer1000:0});
  const metrics={durationS:day,finalMassKg:10,propellantKg:.55,altitudeKm:550,
    energyGeneratedWh:1200,energyUsedWh:240,eclipseEquivalentS:day/4,disposalMps:110,
    requested:daily.reduce((sum,r)=>sum+r.requested,0),delivered:daily.reduce((sum,r)=>sum+r.delivered,0)};
  return {inputs,metrics,operationsReport:{daily}};
}
const settings=(overrides={})=>({...lifetimeDefaults(),years:1,draws:16,runSensitivity:false,
  seasonal:false,failureLaw:'Disabled',annualDoseKrad:1,loadSigmaPct:0,solarSigmaPct:0,agingSigmaPct:0,
  lifeSigmaPct:0,dragSigmaPct:0,doseSigmaPct:0,...overrides});
test('the continuation rate excludes flown stationkeeping and uses the measured cost when larger',()=>{
  const result=fixture();
  Object.assign(result.metrics,{durationS:yr*day,stationkeepingDeltaVMps:18});
  result.inputs.program.life.stationkeepingMpsYear=1;
  const s=lifetimeStudy(result,settings({years:4}));
  close(s.summary[0].forwardMpsYear,18);
  close(s.baseline.at(-1).stationkeepingMps,54);
  const a=lifetimeStudy(result,settings({years:4,continuation:'Program budget'}));
  close(a.baseline.at(-1).stationkeepingMps,3);
  close(a.summary[0].noFaultMarginMps-s.summary[0].noFaultMarginMps,51);
});
test('five-year projection preserves mission evidence and supports sparse browser results',()=>{
  const p=meridianStudy(),c=p.workspace.engineering;
  c.operations.conditions={...groundDefaults(),weather:false,outages:false};
  c.operations.timing.keepEvery=100;
  const mission=runMission(p,c,lib,{compact:true}),m=mission.metrics;
  const minimal={inputs:mission.inputs,metrics:m,operationsReport:{daily:mission.operationsReport.daily},installation:mission.installation};
  const before=structuredClone(minimal);
  const s=settings({seasonal:true,years:5,failureLaw:'Exponential',lifeSigmaPct:20});
  const study=lifetimeStudy(minimal,s);
  assert.deepEqual(minimal,before);
  assert.deepEqual(study,lifetimeStudy(mission,s));
  assert.equal(study.summary[0].projectedDays,1826);
  assert.equal(study.summary[0].sourceRequested,52);
  assert.equal(study.summary[0].sourceDelivered,m.delivered);
  assert.equal(study.baseline.reduce((n,row)=>n+row.days,0),1826);
  assert.equal(study.baseline.reduce((n,row)=>n+row.requested,0),1826*m.requested);
  assert.ok(study.baseline.every(row=>row.eclipsePct>=0&&row.eclipsePct<=50));
  assert.ok(new Set(study.baseline.map(row=>Math.floor(row.eclipsePct))).size>4);
  assert.ok(study.baseline[0].batteryHealthPct>study.baseline.at(-1).batteryHealthPct);
  assert.ok(study.baseline[0].arrayOutputPct>study.baseline.at(-1).arrayOutputPct);
  assert.ok(study.baseline[0].remainingFuelKg>study.baseline.at(-1).remainingFuelKg);
  assert.deepEqual(study.trials,lifetimeStudy(mission,{...s,draws:20}).trials.slice(0,s.draws));
});
test('daily and calendar-month checks retain misses, skip empty days and weight by requests',()=>{
  const f=fixture([{requested:100,delivered:100},{requested:1,delivered:0},{requested:0,delivered:0}]);
  const s=settings({years:3/yr,blockDays:3}),r=lifetimeStudy(f,s);
  for(const trial of r.trials){
    close(trial.onTimePct,10000/101);assert.equal(trial.daysBelow,1);assert.equal(trial.monthsBelow,0);
    assert.equal(trial.populatedDays,2);assert.equal(trial.requested,101);assert.equal(trial.pass,false);
  }
  assert.equal(r.summary[0].lowerPct,0);
  assert.equal(r.summary[0].passed,0);
  assert.deepEqual(r.failures.map(x=>x.reason),['Daily delivery']);
  f.inputs.context.epoch=Date.UTC(2026,0,31);
  const nominal=lifetimeStudy(f,s).baseline;
  assert.deepEqual(nominal.map(row=>row.onTimePct),[100,0]);
});
test('reduced power model matches a circular reference, linear dose and rocket equation',()=>{
  const f=fixture(),s=settings({years:1/yr,annualArrayLossPct:0});
  const r=lifetimeStudy(f,s),a=r.baseline[0];
  const period=2*Math.PI*Math.sqrt(6928.137**3/398600.4418)/3600;
  close(a.minBatteryPct,100-10*period/4);
  close(a.cycles,.6);close(a.generatedWh,1200);close(a.loadWh,240);close(a.doseKrad,1/yr);
  const I=9.80665*f.inputs.vehicle.propulsion.ispS;
  close(a.disposalMarginMps,I*Math.log(10/9.45)-110-3-1/yr);
  close(a.remainingFuelKg,.55+10*Math.expm1(-1/(I*yr)));
  const e=f.inputs.operations.environment;
  Object.assign(e,{partLimitKrad:1,damagePctPerKrad:2});
  f.metrics.degradationPct=20;f.metrics.energyGeneratedWh*=.8;
  const degraded=lifetimeStudy(f,{...s,annualDoseKrad:2,years:1});
  close(degraded.baseline.at(-1).arrayOutputPct,100-4*365/yr);
  assert.equal(degraded.trials[0].reason,'Dose limit');
  f.metrics.energyGeneratedWh=0;
  const off=lifetimeStudy(f,s);
  assert.ok(off.trials[0].shortfallWh>=140-1e-8);
  assert.match(off.trials[0].reason,/Battery reserve/);
});
test('counter-keyed reliability recovers exponential series and cold standby survival',()=>{
  const f=fixture(),n=4096;
  f.installation=[{id:'downlink',mtbfHours:24}];
  const s=settings({years:1/yr,draws:n,failureLaw:'Exponential',recoveryPct:0,spareOptions:'1',switchHours:0,
    spareMassKg:0,spareCostUsd:15000,monthlyGoalPct:0,dailyGoalPct:0});
  const r=lifetimeStudy(f,s);
  close(r.designs[0].passPct,100/Math.E,2.5);
  close(r.designs[1].passPct,200/Math.E,2.5);
  assert.equal(r.pareto.length,2);
  assert.ok(r.trials.every(t=>t.hardwareAvailablePct>=0&&t.hardwareAvailablePct<=100));
  const repaired=lifetimeStudy(f,{...s,draws:64,recoveryPct:100,recoveryHours:0,failureLaw:'Weibull'});
  assert.ok(repaired.trials.some(t=>t.recoveries>0));
  assert.equal(repaired.summary[0].passPct,100);
  assert.equal(repaired.pareto.length,1);
  close(repaired.summary[0].lowerPct,100*64/(64+1.959964**2),.0001);
  assert.equal(repaired.summary[0].upperPct,100);
});
test('paired independent draws are stable across candidate order and alternatives',()=>{
  const f=fixture();
  const s=settings({years:1,draws:30,loadSigmaPct:3,dragSigmaPct:20,fuelOptions:'.02,.01',batteryOptions:'20',arrayOptions:'.1'});
  const r=lifetimeStudy(f,s);
  assert.equal(r.designs.length,12);
  assert.deepEqual(r.trials,lifetimeStudy(f,{...s,fuelOptions:'.01,.02',batteryOptions:'',arrayOptions:''}).trials);
  assert.notDeepEqual(r.trials,lifetimeStudy(f,{...s,seed:22}).trials);
  assert.ok(r.designs.some(v=>v.p05DisposalMarginMps>r.designs[0].p05DisposalMarginMps));
  assert.equal(r.designs[0].addedCostUsd,0);
  assert.ok(r.designs.slice(1).every(x=>x.addedCostUsd>0));
});
test('Latin marginals are stratified with rank correlation, no binomial inference',()=>{
  const f=fixture(),s=settings({draws:64,sampling:'Latin hypercube',loadSigmaPct:20,solarSigmaPct:20,loadSolarRho:-1});
  const r=lifetimeStudy(f,s),A=r.trials.map(v=>v.loadFactor).sort((a,b)=>a-b),B=r.trials.map(v=>v.solarFactor).sort((a,b)=>b-a);
  for(const t of r.trials)assert.equal(A.indexOf(t.loadFactor),B.indexOf(t.solarFactor));
  assert.equal(A.filter(x=>x<1/Math.sqrt(1.04)).length,32);
  assert.equal(r.summary[0].lowerPct,null);assert.equal(r.summary[0].upperPct,null);
  assert.equal(r.summary[0].criterion,'Exploratory');
});
test('Jansen indices isolate the driver and group coupled inputs, constant response is undefined',()=>{
  const f=fixture(),s=settings({runSensitivity:true,sensitivitySamples:512,sensitivityGoal:'Fuel',dragSigmaPct:20,loadSolarRho:.5});
  const r=lifetimeStudy(f,s).sensitivity;
  assert.equal(r.length,7);assert.equal(r[0].input,'load + solar');
  const drag=r.find(x=>x.input==='drag');
  close(drag.firstOrder,1);close(drag.totalOrder,1,.16);
  for(const row of r)if(row!==drag)assert.equal(row.totalOrder,0);
  const steady=lifetimeStudy(f,{...s,sensitivityGoal:'Delivery',sensitivitySamples:8}).sensitivity;
  assert.ok(steady.every(v=>v.totalOrder===null&&v.firstOrder===null));
});
test('incomplete ledgers and malformed inputs fail clearly',()=>{
  for(const patch of [{years:0},{blockDays:0},{draws:-2},{loadSolarRho:2},{sampling:'bad'},
    {spares:1,spareParts:'ghost'},{arrayOptions:'1,abc'},{fuelOptions:'2'},{paretoObjectives:'+madeUp'},
    {confidencePct:100},{failureLaw:'Weibull',weibullShape:0}]){
    assert.throws(()=>lifetimeStudy(fixture(),settings(patch)),/Lifetime/);
  }
  const f=fixture();
  f.operationsReport.daily[0].delivered=50;
  assert.throws(()=>lifetimeStudy(f,settings()),/ledger/);
});
