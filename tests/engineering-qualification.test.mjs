import assert from 'node:assert/strict';
import {test} from 'node:test';
import {defaultVehicle,createVehicleState,stepVehicle} from '../public/engineering-vehicle.mjs';
import {defaultOperations} from '../public/engineering-settings.mjs';
import {qualificationDose,qualificationDefaults,qualify,panelShadePct} from '../public/engineering-qualification.mjs';

const near=(a,b,tol=1e-9)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b);
const make=()=>[defaultVehicle(),qualificationDefaults(),defaultOperations()];
test('deployment computes the first clearance violation in either direction without an angular sample grid',()=>{
  const [v,q,o]=make();
  near(qualify(v,q,o).metrics.clearanceMarginMm,5.5);
  v.panel.travelDeg=145;
  Object.assign(q.sweep,{requiredGapMm:0,thicknessMm:0,stopDeg:145});
  const a=qualify(v,q,o);
  assert.equal(a.metrics.deploymentPass,false);
  // First tangent line crosses the lower right corner of the body from
  // the hinge, whose X and Z coordinates exceed the corner by 1 and 33 cm.
  near(a.metrics.firstContactDeg,90+Math.atan2(.01,.33)*180/Math.PI,1e-6);
  Object.assign(q.sweep,{startDeg:145,stopDeg:-90});
  near(qualify(v,q,o).metrics.firstContactDeg,145);
  Object.assign(q.sweep,{startDeg:-90,stopDeg:90});
  const box=q.obstacles[0];
  Object.assign(box,{enabled:true,part:'bus',dxMm:460,dyMm:400,dzMm:180,widthMm:40,depthMm:40,heightMm:40});
  near(qualify(v,q,o).deployment[1].minimumGapMm,120);
  box.dyMm=0;
  assert.equal(qualify(v,q,o).deployment[1].pass,false);
});

test('spatial shadow integration clips to the panel and feeds the shared electrical and thermal state',()=>{
  const [v,q]=make();
  const sun={sunlight:1,sunProjection:1,sunAngleDeg:0,sunCross:0,dtS:5};
  Object.assign(q.obstacles[0],{enabled:true,part:'bus',dxMm:360,dyMm:0,dzMm:380,
    widthMm:500,depthMm:520,heightMm:10});
  const blockedPct=panelShadePct(v,q,sun,0,0);
  near(blockedPct,50);
  const full=stepVehicle(v,createVehicleState(v),sun);
  const half=stepVehicle(v,createVehicleState(v),{...sun,blockedPct});
  near(half.solarW,full.solarW/2);near(half.thermalBalanceW,0,1e-6);
  assert.ok(half.panelK<full.panelK);
  q.obstacles[0].dzMm=10;
  near(panelShadePct(v,q,sun,0,0),0);
  near(panelShadePct(v,q,{...sun,sunlight:0},0,0),0);
  q.sweep.applyShadow=false;near(panelShadePct(v,q,sun,0,0),0);
});

test('mount loads include whole-vehicle inertia force, bending arm and root-sum-square modal peaks',()=>{
  const [v,q,o]=make();
  const horizontal=qualify(v,q,o);
  q.mechanics.panelLaunchDeg=90;
  const vertical=qualify(v,q,o);
  assert.ok(horizontal.metrics.minStressMarginMpa<0&&vertical.metrics.minStressMarginMpa>0);
  near(horizontal.components.find(x=>x.part==='panel').armMm,508);
  near(vertical.components.find(x=>x.part==='panel').armMm,8);
  o.structure.forcingHz=o.structure.modeHz;
  const resonant=qualify(v,q,o);
  const factor=Math.hypot(1,2*.03)/(2*.03);
  near(resonant.modes[0].transmissibility,factor);
  near(resonant.components[0].forceN,9.96*9.80665*(8+.35*factor));
  q.modes[0].enabled=true;
  const both=qualify(v,q,o);
  near(both.metrics.peakResponseG,8+Math.hypot(...both.modes.map(v=>v.responseG)));
  q.mounts[0].fasteners=0;
  assert.throws(()=>qualify(v,q,o),/fasteners/);
});

test('same-victim coupling adds in linear power or worst-case amplitude, never directly in dB',()=>{
  const [v,q,o]=make();
  const first=qualify(v,q,o);
  near(first.metrics.minEmcMarginDb,19);
  q.coupling.push({...q.coupling[0],source:'payload'});
  near(qualify(v,q,o).metrics.minEmcMarginDb,19-10*Math.log10(2));
  q.compatibility.aggregation='coherent';
  near(qualify(v,q,o).metrics.minEmcMarginDb,19-20*Math.log10(2));
  q.coupling[1].victim='missing';
  assert.throws(()=>qualify(v,q,o),/installed components/);
});

test('radiation integrates time-varying rates, clips the terminal year and inverts the accumulated dose',()=>{
  const [v,q,o]=make();
  Object.assign(o.environment,{designYears:2.5,shieldFactor:.5,partLimitKrad:1.5});
  q.radiation.doseSource='history';
  q.exposureHistory=[{year:0,rateKradPerYear:1},{year:1,rateKradPerYear:3},{year:4,rateKradPerYear:9}];
  near(qualificationDose(q,o).integratedKrad,2.5+2.5**2);
  const result=qualify(v,q,o);
  near(result.metrics.projectedMissionDoseKrad,4.375);
  near(result.metrics.minDoseMarginKrad,-2.875);
  near(result.metrics.doseLimitYears,(Math.sqrt(13)-1)/2,1e-8);
  o.environment.designYears=5;
  assert.throws(()=>qualify(v,q,o),/span/);
});

test('thickness response uses the six principal directions, material outside table coverage remains unknown',()=>{
  const [v,q,o]=make();
  Object.assign(o.environment,{designYears:2,doseKradPerYear:5});
  q.radiation.shieldModel='sectors';
  q.shieldCurve=[{mmAl:0,responsePct:100},{mmAl:2,responsePct:50}];
  q.radiation.plusZMmAl=2;
  const result=qualify(v,q,o);
  assert.equal(result.exposure.length,6*v.components.length);
  const clock=result.components.find(o=>o.part==='clock');
  near(clock.doseKrad,(5*.75+.50)*10/6);
  // Positive X wing center sits above and outside the bus. The principal
  // directions never intersect its envelope in this horizontal configuration.
  near(result.components.find(o=>o.part==='panel').doseKrad,10);
  q.radiation.minusXMmAl=3;
  const unknown=qualify(v,q,o);
  assert.equal(unknown.metrics.minDoseMarginKrad,null);
  assert.equal(unknown.components.find(o=>o.part==='clock').doseKrad,null);
});
