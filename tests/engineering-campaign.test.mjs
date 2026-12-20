import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {flight,campaignSettings} from '../public/engineering-orbit.mjs';
import {meridianStudy} from '../public/engineering-meridian.mjs';
import {createMission,runMission} from '../public/engineering-mission.mjs';

function scenario(){
  const p=meridianStudy(),c=p.workspace.engineering;
  const record=p.records.find(r=>r[0]===c.spacecraft);
  const settings={...c.operations.orbit,propagation:'Campaign',projectedAreas:false};
  c.operations.orbit=settings;
  c.operations.campaign=campaignSettings();
  const epoch=p.start,massKg=9.96;
  const newFlight=(options={},snapshot)=>flight(record,lib,snapshot,settings,{epoch,massKg,...options});
  return {p,c,newFlight,epoch,massKg};
}
const coast=(f,s,dt,massKg)=>f.advance(s,dt,0,null,0,null,{massKg,endMassKg:massKg,thrustN:0});
const burn=(f,s,dt,mass,axis)=>{
  const thrustN=.05,exhaust=225*9.80665;
  const endMassKg=mass-thrustN*dt/exhaust;
  f.advance(s,dt,exhaust*Math.log(mass/endMassKg),axis,0,null,{massKg:mass,endMassKg,thrustN});
  return endMassKg;
};
test('campaign uses one matched no-burn plan, then carries a separate advanced trajectory past a burn',()=>{
  const {newFlight,epoch,massKg}=scenario(),f=newFlight(),g=newFlight();
  const at=t=>epoch+1000*t;
  coast(f,f.at(epoch),1000,massKg);
  assert.deepEqual(f.at(at(1000)),f.plan.at(at(1000)));
  const mass=burn(f,f.at(at(1000)),30,massKg,'forward');
  coast(f,f.at(at(1030)),8970,mass);
  const state=f.at(at(10000));
  assert.ok(state.offsetM>1000);
  assert.deepEqual(f.plan.at(at(10000)),g.plan.at(at(10000)));
  const resumed=newFlight({},structuredClone(f.snapshot()));
  for(const run of [f,resumed])coast(run,run.at(at(10000)),500,mass);
  assert.deepEqual(resumed.at(at(10500)),f.at(at(10500)));
});
test('seeded impulse and pointing dispersions are constant across subdivisions and checkpoint boundaries',()=>{
  const {newFlight,epoch,massKg}=scenario(),o={burnErrorPct:3,pointingErrorDeg:.25};
  const f=newFlight(o),g=newFlight(o);
  burn(f,f.at(epoch),30,massKg,'forward');
  const mass=burn(g,g.at(epoch),15,massKg,'forward');
  const restored=newFlight(o,structuredClone(g.snapshot()));
  burn(restored,restored.at(epoch+15000),15,mass,'forward');
  const p=f.at(epoch+30000).p,q=restored.at(epoch+30000).p;
  assert.ok(Math.hypot(...p.map((x,i)=>x-q[i]))<1e-7);
  assert.ok(Math.abs(f.metrics().executedDeltaVMps-restored.metrics().executedDeltaVMps)<1e-10);
  assert.equal(restored.snapshot().guidance.burns,1);
  const changed=newFlight({...o,seed:301});
  burn(changed,changed.at(epoch),30,massKg,'forward');
  assert.notEqual(changed.metrics().executedDeltaVMps,f.metrics().executedDeltaVMps);
});
test('feedback requests bounded, opposing corrections with noise disabled and exact subsecond cutoff',()=>{
  const {newFlight,epoch,massKg}=scenario();
  const f=newFlight({stationkeeping:true,deadbandM:1,maxCorrectionMps:.004,checkEveryS:6000});
  const mass=burn(f,f.at(epoch),30,massKg,'forward');
  coast(f,f.at(epoch+30000),5970,mass);
  const s=f.at(epoch+6000000);
  const action=f.control(6000,s,mass,.05);
  assert.equal(action.axis,'retrograde');
  assert.ok(action.durationS>0&&action.durationS<1);
  burn(f,s,action.durationS,mass,action.axis);
  assert.equal(f.metrics().stationkeepingCommands,1);
  assert.ok(f.metrics().stationkeepingDeltaVMps>0&&f.metrics().stationkeepingDeltaVMps<=.004);
});
test('campaign guidance passes through mission power, propellant, scoring and restore logic',()=>{
  const {p,c}=scenario();
  c.operations.timing.durationS=2700;
  Object.assign(c.operations.campaign,{stationkeeping:true,checkEveryS:2600,deadbandM:1,maxCorrectionMps:.003});
  const options={compact:true,skipLab:true};
  const run=runMission(p,c,lib,options);
  assert.equal(run.metrics.stationkeepingCommands,1);
  assert.ok(run.metrics.stationkeepingDeltaVMps>0);
  assert.equal(run.metrics.deltaVMps,run.metrics.executedDeltaVMps);
  const partial=createMission(p,c,lib);
  partial.advanceTo(2530);
  const resumed=createMission(p,c,lib,partial.checkpoint());
  resumed.advanceTo(2700);
  const recovered=resumed.finish(options);
  assert.deepEqual(recovered.finalState,run.finalState);
  assert.deepEqual(recovered.metrics,run.metrics);
  c.operations.campaign.stationkeeping=false;
  const open=runMission(p,c,lib,options);
  assert.ok(open.metrics.propellantKg>run.metrics.propellantKg);
});
test('campaign rejects invalid timing and bad error inputs',()=>{
  const {newFlight}=scenario();
  for(const options of [{checkEveryS:0},{settlingS:0},{odPositionM:-1},{seed:NaN}])
    assert.throws(()=>newFlight(options),/Check campaign/);
});
