import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {flight} from '../public/engineering-orbit.mjs';
import {
  defaultVehicle,validateVehicle,createVehicleState,stepVehicle,
  vehicleProperties,panelGeometry,panelBlocks,solveHeatNetwork
} from '../public/engineering-vehicle.mjs';

const near=(a,b,tol=1e-9)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b+' tolerance '+tol);
const get=(c,id)=>c.components.find(o=>o.id===id);
const dark={sunlight:0,dtS:10};
const powerRig=()=>{
  const c=defaultVehicle();
  for(const row of c.components)row.activeW=row.idleW=0;
  for(const r of c.rails)r.efficiencyPct=100;
  Object.assign(c.battery,{resistanceOhm:0,emptyV:12,fullV:12,chargeEfficiencyPct:100,
    dischargeEfficiencyPct:100,calendarFadePctPerYear:0,cycleFadePctPer1000:0});
  c.attitude.disturbanceMicroNm=0;
  return c;
};

test('plant validates connections, voltages, tank ullage and physical limits',()=>{
  for(const [edit,pattern] of [
    [c=>c.components.push({...get(c,'clock')}),/Duplicate/],
    [c=>get(c,'cpu').node='missing',/thermal node/],
    [c=>get(c,'downlink').rail='missing',/power rail/],
    [c=>get(c,'cpu').rail='main',/voltage/],
    [c=>c.thermalLinks[1].from='unknown',/two different/],
    [c=>c.attitude.initialMomentumNms=5,/momentum/],
    [c=>c.propulsion.propellantKg=50,/gas space/],
    [c=>c.panel.travelDeg=250,/hinge/],
    [c=>c.battery.resumePct=c.battery.reservePct,/reserve/],
    [c=>c.rails[0].efficiencyPct=0,/efficiency/],
    [c=>c.thermalNodes[2].capacityJPerK=0,/capacity/]
  ]){
    const c=defaultVehicle();edit(c);assert.throws(()=>createVehicleState(c),pattern);
  }
  const c=defaultVehicle();
  assert.equal(validateVehicle(c),c);
  assert.throws(()=>stepVehicle(c,createVehicleState(c),{dtS:0}),/time step/);
});

test('hinge, shadow rays, clearance, center and tensor share one body frame',()=>{
  const c=defaultVehicle(),wing=get(c,'panel');
  const p=panelGeometry(c,90);
  near(p.normal[0],1);near(p.along[2],-1);
  assert.equal(panelBlocks(p,[0,0,0],[1,0,0]),true);
  assert.equal(panelBlocks(p,[0,0,0],[-1,0,0]),false);
  assert.equal(panelBlocks(p,[0,.3,0],[1,0,0]),false);
  assert.equal(panelBlocks(p,[0,0,0],[0,0,1]),false);
  const before=vehicleProperties(c),after=vehicleProperties(c,{panelDeg:90});
  near(before.centerM[0]-after.centerM[0],wing.massKg*.5/before.massKg);
  near(before.centerM[2]-after.centerM[2],wing.massKg*.5/before.massKg);
  assert.equal(after.panelConflict,false);
  assert.equal(vehicleProperties(c,{panelDeg:120}).panelConflict,true);
  // Integrate the wing using midpoint samples around its own center of mass.
  const m=before.massKg;
  near(before.dryMassKg,9.41);near(m,9.96);
  for(const i of [0,1,2]){
    assert.ok(before.inertiaKgM2[i][i]>0);
    for(const j of [0,1,2])near(before.inertiaKgM2[i][j],before.inertiaKgM2[j][i]);
  }
  const a=vehicleProperties(c,{panelDeg:37}),cm=a.centerM;
  let yy=0;
  for(const row of c.components){
    if(row===wing)continue;
    yy+=row.massKg*((row.xM-cm[0])**2+(row.zM-cm[2])**2);
  }
  yy+=c.propulsion.propellantKg*(cm[0]**2+cm[2]**2)+get(c,'bus').massKg*(.2**2+.3**2)/12;
  for(let i=0;i<5000;i++){
    const l=(i+.5)/5000;
    yy+=wing.massKg/5000*((wing.xM+a.panel.along[0]*l-cm[0])**2+(wing.zM+a.panel.along[2]*l-cm[2])**2);
  }
  near(a.inertiaKgM2[1][1],yy,1e-8);
});

test('thermal network closes for arbitrary topology and radiative equilibrium',()=>{
  // Three parallel links in a triangle, a disconnected node and heater.
  const t=solveHeatNetwork([360,270,270,260],[2,2,2,4],[[0,1,1],[0,2,1],[1,2,1]],
    [0,0,0,0],0,[0,0,0,20],2);
  near(t.T[0],315);near(t.T[1],292.5);near(t.T[2],292.5);near(t.T[3],270);near(t.storedHeatW,20);
  const eq=solveHeatNetwork([320],[1],[],[2],0,[2*5.670374419e-8*320**4],1200);
  near(eq.T[0],320);near(eq.storedHeatW,0);
});

test('closed energy accounting through shadow, bus resistance, conversion, charging and curtailment',()=>{
  const c=powerRig();get(c,'bus').activeW=20;
  c.rails[0].efficiencyPct=80;
  c.battery.resistanceOhm=.1;
  const s=createVehicleState(c),e=s.energyWh;
  const r=stepVehicle(c,s,{...dark,dtS:60});
  const amps=(12-Math.sqrt(144-4*.1*25))/.2;
  near(r.batteryA,amps);near(r.busV,12-.1*amps);
  near(r.solarW,0);near(r.powerW,25);near(r.converterLossW,5);
  near(r.batteryLossW,.1*amps**2);
  near(e-r.energyWh,12*amps/60);near(r.balanceW,0);
  const lit=stepVehicle(c,s,{dtS:30,sunlight:1});
  assert.ok(lit.solarW>lit.powerW&&lit.curtailedW>0);
  near(lit.batteryA,-3);
  near(lit.energyWh-r.energyWh,12*3/120);
  near(lit.thermalBalanceW,0,1e-6);
  const isolated=stepVehicle(c,s,{...dark,faults:['battery']});
  near(isolated.powerW,0);near(isolated.energyWh,lit.energyWh);near(isolated.lostW,25);
});

test('one equivalent cycle causes one thousandth of the declared cycle degradation',()=>{
  const c=powerRig();
  get(c,'bus').activeW=40;
  c.battery.cycleFadePctPer1000=12;
  const step=stepVehicle(c,createVehicleState(c),{...dark,dtS:120});
  near(step.healthPct,100-12/1000*(40/30)/(2*c.battery.capacityWh));
});

test('battery cutout latches and recovers, safe mode, sensor faults and cold-spare failover',()=>{
  const c=defaultVehicle();
  c.battery.initialPct=19;
  c.components.push({...get(c,'receiver'),id:'backup',priority:21});
  const s=createVehicleState(c);
  const a=stepVehicle(c,s,{...dark,payload:true,downlink:true,burn:true,faults:['receiver','gyro']});
  assert.ok(a.lowCharge&&a.safe&&!a.payloadOn&&!a.downlinkOn&&!a.burnOn);
  assert.ok(a.receiverOn&&a.deviceW.backup>0&&!a.gyroOn);
  const b=stepVehicle(c,s,{dtS:360,sunlight:1,faults:['type:receiver']});
  assert.ok(b.safe&&!b.receiverOn&&b.batteryPct>20&&b.batteryPct<35);
  for(let i=0;i<5;i++)stepVehicle(c,s,{dtS:300,sunlight:1});
  const d=stepVehicle(c,s,{...dark,payload:true,faults:['clock']});
  assert.ok(!d.safe&&d.payloadOn&&!d.receiverOn&&!d.clockOn);
});

test('rail limits, priority and tank depletion scale finite thrust and change flight',()=>{
  const c=powerRig();
  get(c,'thruster').activeW=48;get(c,'bus').activeW=12;
  c.rails[0].maxA=3; // 36 W available, including 12 W of higher-priority bus power
  const s=createVehicleState(c),m=s.massKg;
  const r=stepVehicle(c,s,{...dark,burn:true});
  near(r.thrustN,.025);near(r.impulseNs,.25);near(r.lostW,24);
  const exhaust=225*9.80665;
  near(m-r.massKg,.25/exhaust);near(r.deltaVMps,exhaust*Math.log(m/(m-.25/exhaust)));
  const p=pntExample(true),f=flight(p.records[0],lib);
  const orbit=f.at(p.start);
  f.advance(orbit,10,r.deltaVMps,'forward',0);
  // Local inertial tangent perturbation x'' = a - (μ/r³)x over this
  // short burn. Curvature adds a fourth-order correction to x = a t² / 2.
  const frequency=Math.sqrt(398600.4418/Math.hypot(...orbit.p)**3);
  const displacement=r.deltaVMps/10*(1-Math.cos(10*frequency))/frequency**2;
  near(f.at(p.start+10000).offsetM,displacement,1e-8);
  c.rails[0].maxA=1;
  const cut=stepVehicle(c,s,{...dark,burn:true});
  near(cut.deltaVMps,0);near(cut.massKg,r.massKg);near(cut.impulseNs,0);
  c.propulsion.propellantKg=1e-6;c.rails[0].maxA=6;
  const tiny=createVehicleState(c);
  const depleted=stepVehicle(c,tiny,{...dark,burn:true});
  near(depleted.propellantKg,0);near(depleted.impulseNs,exhaust*1e-6);
  near(stepVehicle(c,tiny,{...dark,burn:true}).impulseNs,0);
});

test('wheel failure, tracker outage, angular momentum and limited panel slew',()=>{
  const c=powerRig();
  c.panel.tracking='hold';c.attitude.gyroBiasDegHour=3.6;
  const s=createVehicleState(c);
  const a=stepVehicle(c,s,{...dark,pitchDeg:45,faults:['wheel','tracker']});
  near(a.pitchDeg,0);near(a.estimatedPitchDeg,.01);near(a.pitchErrorDeg,45);assert.ok(a.wheelLimited);
  const b=stepVehicle(c,s,{...dark,pitchDeg:45});
  assert.ok(b.pitchDeg>0&&b.pitchDeg<45);
  near(b.momentumNms+b.inertiaKgM2[1][1]*b.rateDegS*Math.PI/180,0);
  c.panel.tracking='sun';c.panel.rateDegS=1;
  const test=createVehicleState(c),sun={dtS:10,sunAngleDeg:75};
  near(stepVehicle(c,test,sun).panelDeg,10);
  near(stepVehicle(c,test,{...sun,faults:['hinge']}).panelDeg,10);
  near(stepVehicle(c,test,{...sun,sunlight:0}).panelDeg,10);
  near(stepVehicle(c,test,{...sun,sunProjection:0}).solarW,0);
});

test('Meridian 4 h plant conserves power, heat, fuel and resumes exactly through thermal history and a burn',()=>{
  const c=defaultVehicle(),p=pntExample(true),f=flight(p.records[0],lib),s=createVehicleState(c);
  const ledger=[];
  let copy,lit=0,dark=0;
  for(let tS=0;tS<14400;tS+=10){
    const orbit=f.at(p.start+tS*1000);
    if(tS===2500)copy=JSON.parse(JSON.stringify(s));
    const input={...orbit,tS,dtS:10,cpu:.8,receiver:true,payload:tS%1200<400,burn:tS>=2490&&tS<2520};
    const row=stepVehicle(c,s,input);
    if(copy)assert.deepEqual(stepVehicle(c,copy,input),row);
    f.advance(orbit,10,row.deltaVMps,'forward',row.pitchDeg);
    if(orbit.sunlight===0){dark++;near(row.solarW,0);}
    if(row.solarW>0)lit++;
    assert.ok(row.batteryPct>=0&&row.batteryPct<=100&&row.propellantKg>=0&&!row.panelConflict);
    near(row.balanceW,0,1e-7);near(row.thermalBalanceW,0,1e-6);
    ledger.push(row.impulseNs);
  }
  assert.ok(dark>0&&lit>0);
  near(s.totalImpulseNs,1.5);
  near(ledger.reduce((a,b)=>a+b),1.5);
  near(s.initialWh+s.solarWh-s.usedWh-s.batteryLossWh-s.curtailedWh,s.energyWh,1e-8);
  near(c.propulsion.propellantKg-s.propellantKg,1.5/(225*9.80665));
});
