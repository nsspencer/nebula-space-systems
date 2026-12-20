import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {makePoseReader,normalizePose,poseDefaults} from '../public/pnt-pose.mjs';
import {readPlatform} from '../public/pnt-model.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {geometricSun,satelliteRecord,stateAt} from '../public/astro.mjs';
import {preciseEarthFixed,dateAxes} from '../public/forces.mjs';
import {normalizeVehicleSystems,runVehicleSystems,systemsAxis} from '../public/vehicle-systems-model.mjs';
import {axesQuaternion} from '../public/attitude-history.mjs';
import {serializeExport} from '../public/studio-export.mjs';
import {add,sub,dot,cross,scale,norm,unit,compose,resolve,RAD} from '../public/component-math.mjs';

const start=Date.UTC(2026,11,15),identity=[[1,0,0],[0,1,0],[0,0,1]];
const orbit=options=>createVehicle({name:'Pose test',kind:'ideal',id:'3000000821',epoch:start,
  perigeeKm:550,inclination:52,raan:79,anomaly:348,...options},lib);
const reader=(object,pose,epoch=start)=>makePoseReader({object,pose,lib,start:epoch,read:readPlatform(object,epoch,lib)});
const fixed=([x,y,z],time,forces)=>xyz(preciseEarthFixed({position:{x,y,z}},time,forces).position);
const xyz=({x,y,z})=>[x,y,z];
const near=(a,b,tol=1e-11)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b+' ± '+tol);
const vector=(x,y,tol)=>near(norm(sub(x,y)),0,tol);
const matrix=(a,b,tol)=>a.forEach((v,i)=>vector(v,b[i],tol));
const site={point:{label:'Port',longitude:0,latitude:0,heightKm:.1}};
function rigid({axes,rates}){
  vector(cross(axes[0],axes[1]),axes[2]);
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){
    near(dot(axes[i],axes[j]),Number(i===j));
    near(dot(rates[i],axes[j])+dot(axes[i],rates[j]),0);
  }
}
function velocity(f,t,h=.002,tol=2e-9){
  const p=f(t),mount=[.42,-.23,.81];
  rigid(p);
  const at=x=>compose(f(x).axes,mount);
  vector(compose(p.rates,mount),scale(sub(at(t+h),at(t-h)),.5/h),tol);
}
test('settings normalize into a flat replayable pose and reject invalid rotation or file inputs',()=>{
  assert.deepEqual(normalizePose(),poseDefaults);
  assert.deepEqual(normalizePose({mode:'tumble',unknown:10,rateXDegS:-25}),{...poseDefaults,mode:'tumble',rateXDegS:-25});
  for(const bad of [{yawDeg:NaN},{pitchDeg:null},{rollDeg:361},{rateYDegS:3601},{mode:'bogus'},{csv:[]}])
    assert.throws(()=>normalizePose(bad),/attitude/i);
  assert.throws(()=>normalizePose({mode:'file',csv:'0,0,0,0,1\n1,1,1,1,1'}),/quaternion/i);
  assert.throws(()=>normalizePose({mode:'systems',csv:'0,0,0,0,1\n0,1,0,0,0'}),/increasing/i);
});
test('LVLH and lever velocity agree with circular ECEF motion, including both arc endpoints',()=>{
  const rate=.00113;
  const read=t=>{
    if(t<0||t>10)return null;
    const a=t*rate,x=7e6*Math.cos(a),y=7e6*Math.sin(a);
    return {position:[x,y,0],velocity:[-rate*y,rate*x,0]};
  };
  const f=makePoseReader({object:{record:orbit()},read,start,lib});
  for(const t of [0,.001,5.22,9.999,10]){
    const c=Math.cos(t*rate),s=Math.sin(t*rate),p=f(t);
    assert.equal(p.mode,'lvlh');
    rigid(p);
    matrix(p.axes,[[-s,c,0],[0,0,1],[c,s,0]]);
    matrix(p.rates,[[-rate*c,-rate*s,0],[0,0,0],[-rate*s,rate*c,0]]);
  }
  assert.throws(()=>f(11),/missing/i);
});
test('fixed site, yaw, pitch and roll use ENU and an intrinsic Z-Y-X rotation',()=>{
  const local=reader(site),p=local(3);
  assert.equal(p.mode,'local');
  matrix(p.axes,[[0,1,0],[0,0,1],[1,0,0]]);
  p.rates.forEach(axis=>vector(axis,[0,0,0]));
  const yaw=23*RAD,pitch=-31*RAD,roll=8*RAD;
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch),cr=Math.cos(roll),sr=Math.sin(roll);
  const b=reader(site,{yawDeg:23,pitchDeg:-31,rollDeg:8})(0);
  const body=b.axes.map(v=>resolve(p.axes,v));
  matrix(body,[[cy*cp,sy*cp,-sp],[cy*sp*sr-sy*cr,sy*sp*sr+cy*cr,cp*sr],[cy*sp*cr+sy*sr,sy*sp*cr-cy*sr,cp*cr]]);
  rigid(b);
});
test('moving routes use outgoing ENU rates at a corner and incoming rates at the final point',()=>{
  const object={point:{...site.point,geometry:{kind:'route',vertices:[
    [0,0,.1,start],[.5,0,.1,start+50000],[.5,1,.1,start+100000]]}}};
  const f=reader(object);
  for(const t of [0,25,49.999,50,100]){
    const p=f(t);
    rigid(p);
    const expected=t<50?scale(p.axes[0],.01*RAD):scale(p.axes[1],.02*RAD);
    vector(p.rates[2],expected,2e-11);
  }
});
test('LVLH recovers the inertial horizontal track with pinned Earth orientation',()=>{
  const record=orbit({propagator:'advanced',forces:{gravity:4,iau:true,inertialAxes:true,dut1Seconds:.15,xpArcsec:.32,ypArcsec:-.41}});
  const o=satelliteRecord(record,lib),f=reader({record});
  for(const dt of [0,78]){
    const t=start+dt*1000,s=stateAt(o,t,lib),p=f(dt);
    const z=unit(xyz(s.position)),y=unit(cross(z,xyz(s.inertialVelocity))),x=cross(y,z);
    matrix(p.axes,[x,y,z].map(v=>fixed(v,t,record[16].forces)),1e-10);
  }
  velocity(f,78);
});
test('Studio mission commands control deck orientation without a spurious rate at a change',()=>{
  const record=orbit({attitude:'lvlh',sequence:{massKg:100,propellantKg:4,ispSeconds:300,segments:[
    {type:'coast',seconds:10,attitude:'inertial'},
    {type:'coast',seconds:30,attitude:'solar'}]}});
  const f=reader({record}),override=reader({record},{mode:'lvlh'});
  const {mission}=satelliteRecord(record,lib);
  for(const t of [42,39.999,40,10,9.999,0,11]){
    const ms=start+t*1000,p=f(t),goal=mission.pointingAt(ms,undefined,geometricSun);
    assert.equal(p.mode,goal.attitude);
    vector(p.axes[0],fixed(goal.reference,ms));
    vector(p.axes[2],scale(fixed(goal.primary,ms),-1));
    for(const v of p.rates)assert.ok(norm(v)<.01);
    rigid(p);
  }
  assert.ok(dot(override(20).axes[2],f(20).axes[2])<.99);
  for(const t of [4,18,45])velocity(f,t);
  // There is no forward point if the last segment ends exactly on the
  // ephemeris limit. Incoming samples must use the resumed body law.
  const limited=structuredClone(record);
  limited[16].end=start+40000;
  const terminal=reader({record:limited})(40);
  matrix(terminal.axes,f(40).axes);
  matrix(terminal.rates,f(40).rates,1e-10);
});
test('a spacecraft solar law uses the Sun from the spacecraft, and inertial epochs are deterministic',()=>{
  const solar=orbit({attitude:'solar'}),t=start+30_000;
  const p=reader({record:solar})(30);
  const origin=xyz(stateAt(satelliteRecord(solar,lib),t,lib).position);
  vector(p.axes[2],fixed(unit(sub(origin,xyz(geometricSun(t,lib)))),t));
  const record=orbit({attitude:'inertial'}),held=reader({record}),late=reader({record},undefined,start+900000);
  const reset=reader({record},{mode:'inertial'},start+900000);
  const inertial=(v,time)=>resolve(dateAxes(time),resolve(identity.map(axis=>fixed(axis,time)),v));
  const initial=held(0).axes.map(axis=>inertial(axis,start));
  const later=late(10);
  matrix(later.axes,held(910).axes);
  matrix(later.axes.map(axis=>inertial(axis,start+910000)),initial);
  matrix(reset(0).axes,reader({record},{mode:'lvlh'})(900).axes);
  assert.ok(dot(later.axes[2],reset(10).axes[2])<.99);
  velocity(held,100);
});
test('a constant body rate is a single rotation vector, with no aliasing at sparse requests',()=>{
  const opts={yawDeg:30,pitchDeg:12,rollDeg:7};
  const f=reader(site,{mode:'tumble',rateXDegS:1080,rateYDegS:-1440,...opts});
  const base=reader(site,{mode:'inertial',...opts});
  for(const t of [25,0,.2]){
    const a=f(t),b=base(t);
    matrix(a.axes,b.axes);
    const omega=compose(a.axes,scale([1080,-1440,0],RAD));
    matrix(a.rates,b.rates.map((d,i)=>add(d,cross(omega,a.axes[i]))));
    rigid(a);
  }
  velocity(f,2.342,.00001,1e-6);
});
test('scalar-last TEME playback takes the shortest arc and uses the outgoing rate at file knots',()=>{
  const s=Math.SQRT1_2;
  const csv=['seconds,qx,qy,qz,qw','0,0,0,0,1',[1,0,0,-s,-s],[2,-.5,.5,-.5,-.5]].join('\n');
  const f=reader(site,{mode:'file',csv});
  const first=identity.map(axis=>fixed(axis,start));
  matrix(f(0).axes,first);
  matrix(f(.5).axes,[[s,s,0],[-s,s,0],[0,0,1]].map(v=>fixed(v,start+500)));
  // A positive 90° rotation around TEME X follows the first Z turn.
  for(const t of [1,2]){
    const p=f(t),axis=fixed([1,0,0],start+t*1000);
    for(let i=0;i<3;i++)vector(p.rates[i],cross([axis[0]*Math.PI/2,axis[1]*Math.PI/2,-7.2921158553e-5],p.axes[i]),1e-10);
  }
  // Binary-exact fractions of a UTC millisecond minimize cancellation.
  for(const t of [.25,1.8])velocity(f,t,.000125,2e-8);
  assert.throws(()=>f(-.01),/must cover/);
  assert.throws(()=>f(2.01),/must cover/);
});
test('millisecond knots keep their outgoing angular rate after seconds conversion',()=>{
  const csv='0,0,0,0,1\n1.001,0,0,0,1\n1.002,1,0,0,0';
  const f=reader(site,{mode:'file',csv});
  // 1.001 * 1000 rounds just below the knot in binary floating point.
  for(const t of [1.001,1.002]){
    const p=f(t);
    vector(p.rates[2],scale(p.axes[1],-1000*Math.PI),1e-10);
  }
});
test('Spacecraft systems CSV replays the bus axes and ignores the solar panel hinge',()=>{
  const record=orbit(),settings=normalizeVehicleSystems({start,end:start+10_000},{sampleS:5});
  const systems=runVehicleSystems(record,settings,lib);
  const axes=t=>['X','Y','Z'].map(axis=>systemsAxis(systems,t,axis));
  const csv=serializeExport([['UTC','qx','qy','qz','qw','hinge_deg'],...systems.rows.map(row=>[
    new Date(row.time).toISOString(),...axesQuaternion(axes(row.time)),row.hinge])]);
  const f=reader({record},{mode:'systems',csv},start+1000);
  for(const t of [0,4,9]){
    const ms=start+1000*(t+1),p=f(t);
    matrix(p.axes,axes(ms).map((v,i)=>scale(fixed(v,ms),i?-1:1)));
    rigid(p);
  }
  velocity(f,5);
});

test('pointing program boundaries keep GNSS lever-arm derivatives on the active segment',()=>{
  const record=orbit({attitudeProgram:{version:1,rules:[
    {kind:'fixed',frame:'TEME',stop:10},{kind:'fixed',frame:'TEME',roll:90,start:10}]}});
  const f=reader({record});
  for(const t of [9.999,10,10.001]){
    const body=f(t);
    vector(body.axes[0],fixed(t<10?[1,0,0]:[0,1,0],start+1000*t),1e-9);
    assert.ok(norm(body.rates[0])<.00008);
  }
});
