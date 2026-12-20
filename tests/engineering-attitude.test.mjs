import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {engineeringFixture,runMission} from '../public/engineering-mission.mjs';
import {pntExample} from '../public/pnt-example.mjs';
import {defaultVehicle,createVehicleState,stepVehicle,vehicleProperties,validateVehicle} from '../public/engineering-vehicle.mjs';
import {startAttitude} from '../public/engineering-attitude.mjs';

const rad=Math.PI/180;
const near=(a,b,tol=1e-10)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b+' within '+tol);
const dark={sunlight:0,dtS:10};
function bench(){
  const c=defaultVehicle();
  Object.assign(c.dynamics,{threeAxis:true,controlLaw:'free',solarPressure:false,gravityGradient:false,
    gyroXDegHour:0,gyroZDegHour:0,gyroNoiseDegRootHour:0,trackerNoiseArcsec:0,unloading:false});
  Object.assign(c.attitude,{disturbanceMicroNm:0,gyroBiasDegHour:0});
  c.panel.tracking='hold';
  return c;
}
const run=(c,o=dark)=>stepVehicle(c,createVehicleState(c),o);
const component=(c,id)=>c.components.find(o=>o.id===id);

test('principal-axis free spin and constant torque agree with closed-form rotation and momentum',()=>{
  const c=bench();
  c.attitude.initialRateDegS=1.2;
  const spin=run(c,{...dark,dtS:20});
  near(spin.qW,Math.cos(12*rad));
  near(spin.qY,Math.sin(12*rad));
  near(spin.pitchDeg,24,2e-9);
  near(spin.qX,0);near(spin.qZ,0);
  near(spin.burnX,Math.sin(24*rad)/(24*rad),1e-10);
  near(spin.burnZ,(Math.cos(24*rad)-1)/(24*rad),1e-10);
  Object.assign(c.attitude,{initialRateDegS:0,disturbanceMicroNm:2000});
  const v=run(c),J=vehicleProperties(c).inertiaKgM2[1][1];
  near(v.momentumYNms,.002*10);
  near(v.rateYDegS,.002*10/J/rad);
  near(v.pitchDeg,.5*.002*100/J/rad,2e-9);
});

test('a spherical gyrostat resolves fast wheel-driven precession even at a slow commanded sample rate',()=>{
  const c=bench();
  Object.assign(c.geometry,{widthM:.2,depthM:.2,heightM:.2});
  for(const p of c.components)if(p.type!=='bus')p.massKg=0;
  c.dynamics.initialRollRateDegS=.5;c.attitude.initialMomentumNms=.06;
  const J=2.7*.2**2/6,phase=.06*dark.dtS/J;
  // For isotropic inertia, Euler's equation reduces to dw/dt = (h × w)/J.
  const v=run(c);
  near(v.rateXDegS,.5*Math.cos(phase),1.5e-5);
  near(v.rateZDegS,-.5*Math.sin(phase),1.5e-5);
  near(v.rateYDegS,0,1e-7);
});

test('non-principal tumble conserves angular momentum and rotational energy with a full inertia tensor',()=>{
  const c=bench();
  Object.assign(c.dynamics,{initialRollRateDegS:.2,initialYawRateDegS:.45,maxSubstepS:.1});
  c.attitude.initialRateDegS=.3;
  component(c,'cpu').yM=.035;
  const state=createVehicleState(c),J=vehicleProperties(c).inertiaKgM2;
  const w=[.2*rad,.3*rad,.45*rad],product=(x,v)=>x.reduce((s,b,i)=>s+b*v[i],0);
  const H=J.map(j=>product(j,w));
  const energy=w=>.5*product(w,J.map(j=>product(j,w)));
  for(let k=0;k<15;k++)stepVehicle(c,state,dark);
  state.rigid.H.forEach((x,k)=>near(x,H[k],1e-12));
  near(energy(state.rigid.w)/energy(w),1,2e-7);
  near(Math.hypot(...state.rigid.q),1,1e-12);
});

test('LVLH tracking includes the orbit rate while inertial hold rejects the moving reference',()=>{
  const c=bench(),orbit={p:[0,0,7000],vel:[7,0,0]};
  c.dynamics.controlLaw='lvlh';
  const v=run(c,{...dark,orbit});
  near(v.pitchDeg,0);
  near(v.rateYDegS,.001/rad);
  near(v.qY,Math.sin(.005));
  near(v.wheelYNms,0);
  c.dynamics.controlLaw='inertial';
  const hold=run(c,{...dark,dtS:60,orbit});
  near(hold.pitchDeg,-.06/rad,.0001);
  near(hold.attitudeErrorDeg,0,.0001);
  assert.ok(hold.wheelYNms>0);
});

test('mounted body axes and Sun vector transform correctly with simultaneous roll and yaw',()=>{
  const c=bench();
  c.dynamics.initialRollDeg=90;
  c.dynamics.initialYawDeg=90;
  const pose=startAttitude(c,createVehicleState(c),{axes:[[0,1,0],[-1,0,0],[0,0,1]],sunAngleDeg:90});
  // At roll and yaw of 90°, body X becomes orbital Y and body Z becomes orbital X.
  [pose.bodyX,pose.bodySun,pose.axes[0],pose.axes[2]].forEach((v,i)=>
    v.forEach((x,j)=>near(x,[[0,1,0],[0,0,1],[-1,0,0],[0,1,0]][i][j])));
});

test('an internal moving wing counter-rotates the spacecraft without adding external momentum',()=>{
  const c=bench();
  Object.assign(c.panel,{tracking:'fixed',fixedDeg:30});
  const v=run(c);
  near(v.panelDeg,20);
  near(v.angularMomentumNms,0);
  assert.ok(v.pitchDeg<-1);
  near(run(c,{...dark,faults:['hinge']}).pitchDeg,0);
});

test('wheel motor, stored momentum and faults bound control authority',()=>{
  const c=bench();
  c.dynamics.controlLaw='lvlh';
  c.attitude.wheelLimitNms=.001;
  const cmd={...dark,pitchDeg:30};
  const v=run(c,cmd);
  assert.ok(v.wheelLimited);
  near(v.wheelYPercent,100);
  near(v.wheelYNms,-.001);
  near(v.angularMomentumNms,0);
  const failed=run(c,{...cmd,faults:['wheelY']});
  near(failed.wheelYNms,0);near(failed.pitchDeg,0);near(failed.attitudeErrorDeg,30);
  Object.assign(c.attitude,{initialMomentumNms:.001,unloadMicroNm:20});
  c.dynamics.unloading=true;
  const dump=run(c);
  near(dump.unloadedNms,.0002);
  near(dump.angularMomentumNms,.0008);
  near(dump.pitchDeg,0);
});

test('tracker updates correct gyro bias, dropouts drift and JSON checkpoints resume stochastic attitude exactly',()=>{
  const c=bench();
  Object.assign(c.attitude,{gyroBiasDegHour:36,trackerGain:1});
  const drift=run(c,{...dark,faults:['tracker']});
  near(drift.trackerUpdates,0);near(drift.estimateErrorDeg,.1);
  const fixed=run(c);
  near(fixed.trackerUpdates,10);near(fixed.estimateErrorDeg,0);
  assert.ok(fixed.biasYDegHour>0);
  Object.assign(c.dynamics,{controlLaw:'lvlh',gyroNoiseDegRootHour:.1,trackerNoiseArcsec:8});
  const state=createVehicleState(c);
  stepVehicle(c,state,{...dark,rollDeg:14,yawDeg:-7,dtS:8.3});
  const saved=JSON.parse(JSON.stringify(state));
  assert.deepEqual(stepVehicle(c,state,dark),stepVehicle(c,saved,dark));
});

test('tracker exclusions respond to Sun, eclipse and Earth limb, while gyro clipping causes drift',()=>{
  const c=bench();
  Object.assign(c.dynamics,{trackerSunKeepoutDeg:25,trackerEarthLimbDeg:12});
  const sun=run(c,{dtS:10});
  assert.ok(sun.trackerPowered&&!sun.trackerOn);
  near(sun.trackerUpdates,0);near(sun.trackerBlindS,10);
  near(run(c).trackerUpdates,10);
  c.dynamics.trackerOffDeg=180;
  const earth=run(c);
  near(earth.trackerBlindS,10);
  near(earth.trackerLimbAngleDeg,-Math.asin(6378.137/6928.137)/rad);
  c.dynamics.gyroRangeDegS=1;c.attitude.initialRateDegS=2;
  const clipped=run(c);
  near(clipped.gyroYDegS,1);near(clipped.gyroClippedS,10);near(clipped.estimateErrorDeg,10,2e-9);
});

test('external loads follow projected area, pressure centers, gravity gradient and burn direction',()=>{
  const c=bench(),o={dtS:.001,altitudeKm:550};
  const {inertiaKgM2:J,centerM}=vehicleProperties(c);
  c.dynamics.gravityGradient=true;
  near(run(c,o).externalYNm,3*398600.4418*J[0][2]/6928.137**3,1e-13);
  Object.assign(c.dynamics,{gravityGradient:false,solarPressure:true,pressureCenterXM:.4});
  const solarForce=1361*(.2*.1+c.panel.areaM2)*c.dynamics.opticalCoefficient/299792458;
  near(run(c,o).externalYNm,(.4-centerM[0])*solarForce,1e-13);
  Object.assign(c.dynamics,{solarPressure:false,pressureCenterZM:.3,densityKgM3:1e-11});
  const dragForce=.5e-11*7500**2*c.dynamics.dragCoefficient*.1*.3;
  near(run(c,{...o,speedMps:7500}).externalYNm,-(.3-centerM[2])*dragForce,1e-13);
  c.dynamics.densityKgM3=0;
  const accel=axis=>run(c,{...o,burn:true,burnAxis:axis});
  const radial=accel('radial'),forward=accel('body X');
  near(radial.externalYNm,(centerM[0]-component(c,'thruster').xM)*radial.thrustN,1e-9);
  near(forward.externalYNm,-centerM[2]*forward.thrustN,1e-9);
  near(accel('retrograde').externalYNm,-forward.externalYNm,1e-12);
});

test('cold and worn cells use charge protection, temperature-sensitive aging and midpoint voltage',()=>{
  const c=bench();
  Object.assign(c.battery,{initialPct:50,initialHealthPct:80,referenceK:300,coldResistancePctPerK:2,
    wearResistancePctPer10Loss:10,ageFactorPer10K:2,chargeMinK:295,midChargeV:14.9});
  const v=run(c,{dtS:10});
  near(v.openCircuitV,14.9);
  near(v.cellResistanceOhm,.08*1.2*1.2);near(v.agingFactor,.5);
  near(v.equivalentCycles,0);near(v.batteryA,0);
  near(v.healthPct,80-.5*c.battery.calendarFadePctPerYear*10/(365.25*86400));
  assert.ok(v.chargeThermalCutout&&v.curtailedW>0);
  c.battery.dischargeMinK=295;
  const cold=run(c);
  assert.ok(cold.dischargeThermalCutout&&!cold.cpuOn&&cold.lostW>0);
});

test('navigation activation, peak inrush checks and energy accounting respect component duty',()=>{
  const c=bench();
  c.components.push({...component(c,'cpu'),type:'auxiliary',id:'patch',activation:'navigation',activeW:3});
  near(run(c,{...dark,receiver:false}).deviceW.patch,0);
  near(run(c,{...dark,receiver:true}).deviceW.patch,3);
  const load={payload:true,dtS:10};
  Object.assign(component(c,'payload'),{startupW:120,startupS:1});
  const denied=run(c,load);
  assert.ok(!denied.payloadOn&&denied.startDenied===1);
  component(c,'payload').startupW=10;
  const state=createVehicleState(c),start=stepVehicle(c,state,load),steady=stepVehicle(c,state,load);
  near(start.deviceW.payload,19);near(steady.deviceW.payload,18);
  near(start.inrushW,10/.96);
  near(start.balanceW,0,1e-8);near(start.thermalBalanceW,0,1e-7);
});

test('directional thermal surfaces see the Sun in the achieved body orientation',()=>{
  const c=bench();
  c.environment.albedo=0;c.environment.earthIRWm2=0;
  c.thermalNodes[0].surfaceNormal='+Z';
  const sun=run(c,{dtS:10});
  c.thermalNodes[0].surfaceNormal='-Z';
  const back=run(c,{dtS:10});
  assert.ok(sun.busK>back.busK);
  c.dynamics.initialRollDeg=180;
  const rolled=run(c,{dtS:10});
  assert.ok(rolled.busK>back.busK);
  near(rolled.solarW,0);
});

test('invalid dynamics and temperature settings fail validation before running, older specs still work',()=>{
  const c=bench();
  for(const [obj,key,value] of [[c.dynamics,'maxSubstepS',0],[c.dynamics,'initialWheelXNms',5],
    [c.dynamics,'gyroNoiseDegRootHour',-1],[c.battery,'dischargeMinK',2500],[c.battery,'midChargeV',20]]){
    const old=obj[key];obj[key]=value;
    assert.throws(()=>validateVehicle(c),RangeError);obj[key]=old;
  }
  delete c.dynamics;delete c.battery.ageFactorPer10K;
  for(const row of c.thermalNodes)delete row.surfaceNormal;
  for(const row of c.components){delete row.startupW;delete row.startupS;}
  assert.ok(Number.isFinite(run(c).pitchDeg));
});

test('integrated Meridian slew settles in closed loop with bounded attitude, power and thermal residuals',()=>{
  const p=pntExample(true),c=engineeringFixture(p);
  Object.assign(c.vehicle.dynamics,{threeAxis:true,initialRollDeg:7,initialYawDeg:-12});
  c.vehicle.attitude.initialPitchDeg=6;
  const {metrics:m,samples}=runMission(p,c,lib,{skipLab:true});
  assert.ok(m.steps>=1440&&m.deltaVMps>0&&m.minBatteryPct>0);
  assert.ok(samples[0].attitudeErrorDeg>1&&samples[2].attitudeErrorDeg<.1);
  assert.ok(m.peakElectricalResidualW<1e-7&&m.peakThermalResidualW<1e-6);
  for(const x of samples){
    near(Math.hypot(x.qX,x.qY,x.qZ,x.qW),1);
    assert.ok(x.estimateErrorDeg<.02&&x.wheelPct<=100+1e-9);
  }
  // On the stock coupled vehicle a prograde burn about an eccentric nozzle
  // costs enough angular impulse to saturate the pitch wheel.
  assert.ok(samples.some(x=>x.wheelPct>99.9));
  component(c.vehicle,'thruster').zM=-.047;
  const aligned=runMission(p,c,lib,{skipLab:true});
  near(aligned.metrics.deltaVMps,m.deltaVMps,1e-10);
  assert.ok(aligned.samples.every(x=>x.attitudeErrorDeg<5&&x.wheelPct<30));
  assert.ok(aligned.metrics.onTimePct>=m.onTimePct);
});
