// Full three-axis option for mission engineering. State contains only numbers
// and arrays so that checkpoints contain the filter, wheel and sensor history.
import {axesQuaternion,quaternionAxes,slerp} from './attitude-history.mjs';
import {RAD,dot,cross,norm,unit,clamp,add,scale,sub,resolve,compose} from './component-math.mjs';

const xyz=['X','Y','Z'],origin=[0,0,0],basis=[[1,0,0],[0,1,0],[0,0,1]];
const mu=398600.4418;
const check=(v,m)=>{if(!v)throw new RangeError(m);};
const conjugate=q=>[-q[0],-q[1],-q[2],q[3]];
const multiply=([a,b,c,d],[x,y,z,w])=>[
  d*x+w*a+b*z-c*y,d*y+w*b+c*x-a*z,d*z+w*c+a*y-b*x,d*w-a*x-b*y-c*z];
const normalized=q=>scale(q,1/Math.hypot(...q));
const advance=(q,w,t)=>{
  const magnitude=norm(w),halfAngle=magnitude*t/2;
  if(!magnitude)return q;
  return normalized(multiply(q,[...scale(w,Math.sin(halfAngle)/magnitude),Math.cos(halfAngle)]));
};
const wrapDelta=(a,b)=>{
  const delta=multiply(conjugate(a),b),length=norm(delta);
  if(length<1e-15)return origin;
  const angle=2*Math.atan2(length,Math.abs(delta[3]))*(delta[3]<0?-1:1);
  return scale(delta.slice(0,3),angle/length);
};
// Intrinsic Z-Y-X. Positive pitch turns the zenith axis toward forward.
export function rotationZYX(roll,pitch,yaw){
  const a=yaw*RAD/2,b=pitch*RAD/2,c=roll*RAD/2;
  const i=Math.sin(a),j=Math.sin(b),k=Math.sin(c),u=Math.cos(a),v=Math.cos(b),w=Math.cos(c);
  return [u*v*k-i*j*w,u*j*w+i*v*k,i*v*w-u*j*k,u*v*w+i*j*k];
}
function components(q){
  const [x,y,z]=quaternionAxes(q);
  return [Math.atan2(y[2],z[2])/RAD,Math.asin(clamp(-x[2],-1,1))/RAD,Math.atan2(x[1],x[0])/RAD];
}
function inverse(J){
  const R=[cross(J[1],J[2]),cross(J[2],J[0]),cross(J[0],J[1])],det=dot(J[0],R[0]);
  check(det>0&&Number.isFinite(det),'Invalid body inertia tensor. Check component masses and dimensions.');
  return R.map(v=>scale(v,1/det));
}
const frameRate=o=>o.p&&o.vel?norm(cross(o.p,o.vel))/dot(o.p,o.p):0;
const clampNorm=(v,b)=>norm(v)>b?scale(v,b/norm(v)):v;
const bodyPosition=o=>[o.xM,o.yM,o.zM];

export const attitudeChoices={controlLaw:['lvlh','inertial','free']};
export function dynamicsDefaults(){
  return {threeAxis:false,controlLaw:'lvlh',maxSubstepS:.5,initialRollDeg:0,initialYawDeg:0,
    initialRollRateDegS:0,initialYawRateDegS:0,initialWheelXNms:0,initialWheelZNms:0,
    commandRollDeg:0,commandYawDeg:0,gyroXDegHour:.03,gyroZDegHour:-.04,
    gyroNoiseDegRootHour:.02,gyroRangeDegS:0,trackerNoiseArcsec:4,trackerXArcsec:0,trackerZArcsec:0,
    trackerAzDeg:0,trackerOffDeg:0,trackerSunKeepoutDeg:0,trackerEarthLimbDeg:0,
    biasGain:.02,sensorSeed:101,gravityGradient:true,unloading:true,
    torqueXMicroNm:0,torqueZMicroNm:0,solarPressure:true,opticalCoefficient:1.2,
    densityKgM3:0,dragCoefficient:2.2,pressureCenterXM:0,pressureCenterYM:0,pressureCenterZM:0,
    motorLoadScaling:true};
}
export function checkDynamics(c){
  const d=c.dynamics;
  if(d==null)return;
  for(const [key,initial] of Object.entries(dynamicsDefaults())){
    const v=d[key];
    check(typeof initial==='number'?Number.isFinite(v):typeof v===typeof initial,'Check three-axis setting '+key+'.');
  }
  check(attitudeChoices.controlLaw.includes(d.controlLaw),'Choose an attitude control law.');
  check(d.maxSubstepS>=.001,'Choose a three-axis integration step of at least 1 ms.');
  check(Number.isInteger(d.sensorSeed)&&d.sensorSeed>=0&&d.sensorSeed<=4294967295,'Choose an integer sensor seed in 0–4294967295.');
  check([d.gyroNoiseDegRootHour,d.gyroRangeDegS,d.trackerNoiseArcsec,d.densityKgM3,d.opticalCoefficient,d.dragCoefficient].every(x=>x>=0),
    'Enter nonnegative noise, density and force coefficients.');
  check([d.trackerOffDeg,d.trackerSunKeepoutDeg,d.trackerEarthLimbDeg].every(x=>x>=0&&x<=180),
    'Enter tracker tilt and exclusion angles between zero and 180 degrees.');
  check(d.biasGain>=0&&d.biasGain<=1,'Bias gain ranges from zero to one.');
  check(Math.max(Math.abs(d.initialWheelXNms),Math.abs(d.initialWheelZNms))<=c.attitude.wheelLimitNms,
    'Initial three-axis wheel momentum exceeds capacity.');
}
function inertialSun(orbit){
  const angle=(orbit.sunAngleDeg??0)*RAD,projected=orbit.sunProjection??1;
  return compose(orbit.b??basis,[projected*Math.sin(angle),orbit.sunCross??0,projected*Math.cos(angle)]);
}
function readOrientation(r,orbit){
  const b=orbit.b??basis,body=quaternionAxes(r.q);
  const local=body.map(u=>resolve(b,u));
  return {axes:local.map(v=>compose(orbit.axes??b,v)),bodySun:resolve(body,inertialSun(orbit)),
    bodyX:body[0],bodyUp:resolve(body,b[2]),localQ:axesQuaternion(local)};
}
export function startAttitude(c,s,orbit={}){
  const a=c.attitude,d=c.dynamics;
  if(!s.rigid){
    const initialFrame=axesQuaternion(orbit.b??basis);
    const q=normalized(multiply(initialFrame,rotationZYX(d.initialRollDeg,a.initialPitchDeg,d.initialYawDeg)));
    const commandRate=scale((orbit.b??basis)[1],frameRate(orbit));
    const initialRate=scale([d.initialRollRateDegS,a.initialRateDegS,d.initialYawRateDegS],RAD);
    const w=add(initialRate,resolve(quaternionAxes(q),commandRate));
    s.rigid={q,estimate:q.slice(),initialFrame,w,bias:[0,0,0],gyro:w.slice(),seed:d.sensorSeed,
      h:[d.initialWheelXNms,a.initialMomentumNms,d.initialWheelZNms],H:null,age:0,sinceFix:0};
  }
  return readOrientation(s.rigid,orbit);
}
export function endAttitude(s,orbit){return readOrientation(s.rigid,orbit);}
export function trackerDirection(d){
  const az=d.trackerAzDeg*RAD,off=d.trackerOffDeg*RAD;
  return [Math.sin(off)*Math.cos(az),Math.sin(off)*Math.sin(az),Math.cos(off)];
}

function gaussian(r){
  const next=()=>{r.seed=(Math.imul(r.seed,1664525)+1013904223)>>>0;return (r.seed+.5)/4294967296;};
  return Math.sqrt(-2*Math.log(next()))*Math.cos(2*Math.PI*next());
}
function observation(r,d,a,rate,dt,gyroOn,trackerOn){
  const noise=d.gyroNoiseDegRootHour*RAD/Math.sqrt(3600*dt);
  const drift=[d.gyroXDegHour,a.gyroBiasDegHour,d.gyroZDegHour];
  const range=d.gyroRangeDegS?d.gyroRangeDegS*RAD:Infinity;
  r.clipped=false;
  r.gyro=gyroOn?rate.map((w,i)=>{
    const raw=w+drift[i]*RAD/3600+noise*gaussian(r);
    if(Math.abs(raw)>range)r.clipped=true;
    return clamp(raw,-range,range)-r.bias[i];
  }):[0,0,0];
  r.estimate=advance(r.estimate,r.gyro,dt);
  r.age+=dt;r.sinceFix+=dt;
  if(r.age+1e-10<a.trackerPeriodS)return false;
  r.age=Math.max(0,r.age-a.trackerPeriodS);
  if(!trackerOn)return false;
  const offsets=[d.trackerXArcsec,3600*a.trackerBiasDeg,d.trackerZArcsec]
    .map(v=>(v+d.trackerNoiseArcsec*gaussian(r))*RAD/3600);
  const observed=advance(r.q,offsets,1);
  const residual=wrapDelta(r.estimate,observed);
  if(gyroOn&&r.sinceFix<=1.5*a.trackerPeriodS&&norm(residual)<.03)
    r.bias=add(r.bias,scale(residual,-d.biasGain*a.trackerGain/r.sinceFix));
  r.estimate=normalized(slerp(r.estimate,observed,a.trackerGain));
  r.sinceFix=0;
  return true;
}
function command(c,s,input){
  const d=c.dynamics;
  const target=input.safe&&input.pitchDeg!=null?input.pitchDeg:s.safe?c.attitude.safePitchDeg:(input.pitchDeg??0);
  const roll=s.safe?0:d.commandRollDeg+(input.rollDeg??0),yaw=s.safe?0:d.commandYawDeg+(input.yawDeg??0);
  check(Number.isFinite(roll)&&Number.isFinite(yaw),'Enter finite roll and yaw commands.');
  return {pitch:target,roll,yaw,offset:rotationZYX(roll,target,yaw)};
}
function feedback(a,r,goal,frameW,tensor){
  const delta=wrapDelta(r.estimate,goal),omega=a.responseRadS,kd=2*a.damping*omega;
  const correction=clampNorm(scale(delta,omega**2),kd*a.slewDegS*RAD);
  const target=resolve(quaternionAxes(r.estimate),frameW);
  const accel=add(correction,scale(sub(target,r.gyro),kd));
  return add(resolve(tensor,accel),cross(r.gyro,add(resolve(tensor,r.gyro),r.h)));
}
// Before allocation, reserve the approximate motor draw from the last measured
// rate and current command. Corrections are refreshed as the bus state changes.
export function wheelLoadFraction(c,s,input,install){
  const r=s.rigid,d=c.dynamics,a=c.attitude,o=input.orbit??{};
  if(!d.motorLoadScaling)return 1;
  if(!a.torqueNm||d.controlLaw==='free')return 0;
  const track=d.controlLaw==='lvlh'||s.safe;
  const goal=multiply(track?axesQuaternion(o.b??basis):r.initialFrame,command(c,s,input).offset);
  const torque=feedback(a,r,goal,track?scale((o.b??basis)[1],frameRate(o)):origin,install.inertiaKgM2);
  return torque.reduce((n,x)=>n+Math.min(1,Math.abs(x)/a.torqueNm),0)/3;
}

function projected(c,v,panel,lit=1){
  const {widthM:x,depthM:y,heightM:z}=c.geometry;
  return Math.abs(v[0])*y*z+Math.abs(v[1])*x*z+Math.abs(v[2])*x*y+lit*c.panel.areaM2*Math.abs(dot(v,panel.normal));
}
function torques(c,install,Q,atSun,ref,windLocal,input,thrust,cp,nozzle){
  const a=c.attitude,d=c.dynamics;
  const axes=quaternionAxes(Q),sun=resolve(axes,atSun),nadir=resolve(axes,scale(ref[2],-1));
  const wind=resolve(axes,compose(ref,windLocal));
  const distance=6378.137+(input.altitudeKm??550);
  const lit=(1-(input.blockedPct??0)/100)*(1-c.panel.shadowPct/100);
  const pressure=d.solarPressure?c.environment.solarFluxWm2*(input.sunlight??1)*
    projected(c,sun,install.panel,lit)*d.opticalCoefficient/299792458:0;
  const speed=input.orbit?.velocity?norm(input.orbit.velocity):input.speedMps??0;
  const drag=.5*d.densityKgM3*speed**2*d.dragCoefficient*projected(c,wind,install.panel);
  const gravity=d.gravityGradient?scale(cross(nadir,resolve(install.inertiaKgM2,nadir)),3*mu/distance**3):origin;
  const env=cross(sub(cp,install.centerM),add(scale(sun,-pressure),scale(wind,-drag)));
  const axis=input.burnAxis;
  const direction=!axis||axis==='body X'?[1,0,0]:resolve(axes,axis==='normal'?ref[1]:axis==='radial'?ref[2]:
    axis==='retrograde'?scale(ref[0],-1):ref[0]);
  const lever=cross(sub(nozzle,install.centerM),scale(direction,thrust));
  return add(add(lever,gravity),add(env,scale([d.torqueXMicroNm,a.disturbanceMicroNm,d.torqueZMicroNm],1e-6)));
}
function hingeMomentum(install,hingeRate,mass){
  if(!hingeRate||!mass)return origin;
  const {hingeM,along,lengthM}=install.panel,offset=scale(along,lengthM/2);
  const arm=sub(add(hingeM,offset),install.centerM);
  const H=cross(arm,cross([0,1,0],offset));
  H[1]+=lengthM*lengthM/12;
  return scale(H,hingeRate*mass);
}

// Even a slowly rotating bus can precess rapidly when there is considerable
// rotor momentum. Resolve this internal frequency separately from the command
// and sensor clocks. The symmetric inverse tensor's row norm bounds 1 / Jmin.
function momentumStep(r,invJ,load,delivered,wing,dt){
  const initial=r.q,h0=add(r.h,wing);
  const invBound=Math.max(...invJ.map(row=>Math.abs(row[0])+Math.abs(row[1])+Math.abs(row[2])));
  const phase=dt*invBound*(norm(r.H)+dt*norm(load));
  const count=Math.max(1,Math.ceil(phase/.1)),h=dt/count;
  check(Number.isFinite(phase)&&(h>=1e-8||count===1),'Momentum and inertia imply an unresolved precession rate.');
  let axis=[0,0,0];
  // Integrate the quaternion and inertial H together. All frame transforms
  // use unit quaternions. Wheel torque is internal and appears only in h(t).
  function stage(prior,t,elapsed){
    const Q=prior?add(r.q,scale(prior.q,t)):r.q;
    const axes=quaternionAxes(normalized(Q));
    const H=prior?add(r.H,scale(prior.H,t)):r.H;
    const stored=sub(h0,scale(delivered,elapsed+t));
    const rate=resolve(invJ,sub(resolve(axes,H),stored));
    return {q:scale(multiply(Q,[...rate,0]),.5),H:compose(axes,load),x:axes[0]};
  }
  for(let i=0;i<count;i++){
    const t=i*h,k1=stage(null,0,t),k2=stage(k1,h/2,t),k3=stage(k2,h/2,t),k4=stage(k3,h,t);
    const integral=k=>k1[k].map((x,j)=>h*(x+2*k2[k][j]+2*k3[k][j]+k4[k][j])/6);
    r.q=normalized(add(r.q,integral('q')));
    r.H=add(r.H,integral('H'));
    axis=add(axis,integral('x'));
  }
  r.w=scale(wrapDelta(initial,r.q),1/dt);
  return axis;
}

// R maps body vectors to the inertial axes. Integrate total angular momentum
// H = R (J w + h_wheels + h_hinge), leaving internal torques out of H.
// Hold the midpoint tensor and external body torque over each control step.
export function advanceAttitude(c,s,input,served,start,end,geometryAt,thrustN,faults){
  const a=c.attitude,d=c.dynamics,r=s.rigid,o=input.orbit??{},dt=input.dtS;
  const b=o.b??basis,n=frameRate(o),frame=axesQuaternion(b);
  const track=d.controlLaw==='lvlh'||s.safe;
  const target=command(c,s,input),frameW=track?scale(b[1],n):origin;
  const local=t=>advance(frame,[0,n,0],t);
  const goal=t=>multiply(track?local(t):r.initialFrame,target.offset);
  const atSun=inertialSun(o),q0=r.q;
  const gyroOn=served.cpu&&!faults.has('gyro'),trackerPowered=served.cpu&&!faults.has('tracker');
  const boresight=trackerDirection(d);
  const earthRadiusDeg=Math.asin(6378.137/(6378.137+(input.altitudeKm??550)))/RAD;
  const windLocal=o.axes&&o.velocity?unit(resolve(o.axes,o.velocity))??[1,0,0]:[1,0,0];
  const wheels=xyz.map(axis=>d.controlLaw!=='free'&&served.wheel&&!faults.has('wheel'+axis));
  const cp=[d.pressureCenterXM,d.pressureCenterYM,d.pressureCenterZM];
  const nozzle=bodyPosition(c.components.find(o=>o.type==='thruster'));
  const wingMass=c.components.find(o=>o.type==='panel').massKg;
  const hingeRate=(s.panelDeg-input.initialPanelDeg)*RAD/dt;
  if(!r.H)r.H=compose(quaternionAxes(r.q),add(resolve(start.inertiaKgM2,r.w),r.h));
  let elapsed=0,unloaded=0,limited=false,updates=0,maxError=norm(wrapDelta(r.q,goal(0)))/RAD;
  let trackerOn=trackerPowered,trackerBlindS=0,gyroClippedS=0,trackerSunAngleDeg=0,trackerLimbAngleDeg=0;
  let torque=[0,0,0],burnAxis=[0,0,0],external=[0,0,0];
  const maxTime=Math.min(d.maxSubstepS,.25/(a.responseRadS*Math.max(1,a.damping)));
  while(elapsed<dt-1e-12){
    const h=Math.min(dt-elapsed,maxTime,Math.max(1e-9,a.trackerPeriodS-r.age),.08/Math.max(1e-8,norm(r.w)));
    check(h>=1e-8||dt-elapsed<1e-8||a.trackerPeriodS-r.age<1e-8,'Angular velocity exceeded model range. Inspect the spacecraft inertia and disturbances.');
    const mid=elapsed+h*.5,install=geometryAt(mid/dt),J=install.inertiaKgM2,invJ=inverse(J);
    const Hwing=hingeMomentum(install,hingeRate,wingMass);
    const raw=feedback(a,r,goal(elapsed),frameW,J);
    const dump=r.h.map((value,i)=>wheels[i]&&d.unloading&&Math.abs(value)>=a.wheelLimitNms*a.unloadAtPct/100?
      -Math.sign(value)*Math.min(Math.abs(value)/h,a.unloadMicroNm*1e-6):0);
    const delivered=raw.map((value,i)=>{
      const request=value-dump[i],limit=wheels[i]?a.torqueNm:0;
      const tau=clamp(clamp(request,-limit,limit),(r.h[i]-a.wheelLimitNms)/h,(r.h[i]+a.wheelLimitNms)/h);
      if(d.controlLaw!=='free'&&Math.abs(tau-request)>1e-10)limited=true;
      return tau;
    });
    torque=add(torque,scale(delivered,h/dt));
    unloaded+=norm(dump)*h;
    const ref=quaternionAxes(local(mid));
    const perturbation=torques(c,install,advance(r.q,r.w,h/2),atSun,ref,windLocal,input,thrustN,cp,nozzle);
    const load=add(perturbation,dump);
    burnAxis=add(burnAxis,scale(momentumStep(r,invJ,load,delivered,Hwing,h),1/dt));
    check(Number.isFinite(norm(r.w))&&norm(r.w)*h<.5,'Rotation too fast for the selected three-axis substep. Reduce it or check inertia.');
    external=add(external,scale(load,h/dt));
    r.h=sub(r.h,scale(delivered,h)).map(x=>clamp(x,-a.wheelLimitNms,a.wheelLimitNms));
    elapsed+=h;
    const los=compose(quaternionAxes(r.q),boresight),up=quaternionAxes(local(elapsed))[2];
    trackerSunAngleDeg=Math.acos(clamp(dot(los,atSun),-1,1))/RAD;
    trackerLimbAngleDeg=Math.acos(clamp(-dot(los,up),-1,1))/RAD-earthRadiusDeg;
    const blind=((input.sunlight??1)>0&&trackerSunAngleDeg<d.trackerSunKeepoutDeg)||
      (d.trackerEarthLimbDeg>0&&trackerLimbAngleDeg<d.trackerEarthLimbDeg);
    if(blind)trackerBlindS+=h;
    trackerOn=trackerPowered&&!blind;
    if(observation(r,d,a,r.w,h,gyroOn,trackerOn))updates++;
    if(r.clipped)gyroClippedS+=h;
    maxError=Math.max(maxError,norm(wrapDelta(r.q,goal(elapsed)))/RAD);
  }
  const finalAxes=quaternionAxes(r.q);
  // Sample at the hold between discrete hinge commands. The next interval
  // includes its own relative hinge momentum if articulation continues.
  r.w=resolve(inverse(end.inertiaKgM2),sub(resolve(finalAxes,r.H),r.h));
  const relative=normalized(multiply(conjugate(local(dt)),r.q));
  const beginning=normalized(multiply(conjugate(frame),q0));
  const [roll,pitch,yaw]=components(relative),est=components(multiply(conjugate(local(dt)),r.estimate));
  const [startRollDeg,,startYawDeg]=components(beginning);
  const endGoal=goal(dt),pointingError=norm(wrapDelta(r.q,endGoal))/RAD;
  const wheel=r.h.map(x=>100*Math.abs(x)/a.wheelLimitNms);
  const direction=resolve(finalAxes,quaternionAxes(local(dt))[0]);
  const error=norm(wrapDelta(r.estimate,r.q))/RAD;
  s.pitchDeg=pitch;s.rateDegS=r.w[1]/RAD;s.estimatedPitchDeg=est[1];s.momentumNms=r.h[1];
  s.pitchInertia=end.inertiaKgM2[1][1];
  const out={
    qX:r.q[0],qY:r.q[1],qZ:r.q[2],qW:r.q[3],
    startLocalQx:beginning[0],startLocalQy:beginning[1],startLocalQz:beginning[2],startLocalQw:beginning[3],
    startRollDeg,startYawDeg,rollDeg:roll,pitchDeg:pitch,yawDeg:yaw,
    estimatedRollDeg:est[0],estimatedPitchDeg:est[1],estimatedYawDeg:est[2],
    commandPitchDeg:target.pitch,commandRollDeg:target.roll,commandYawDeg:target.yaw,
    estimateErrorDeg:error,attitudeErrorDeg:pointingError,maxAttitudeErrorDeg:maxError,
    pitchErrorDeg:Math.abs(components(multiply(conjugate(r.q),endGoal))[1]),
    pointingErrorDeg:Math.acos(clamp(dot(finalAxes[2],quaternionAxes(endGoal)[2]),-1,1))/RAD,
    wheelPct:Math.max(...wheel),wheelLimited:limited,unloadedNms:unloaded,wheelTorqueNm:norm(torque),
    momentumNms:r.h[1],angularRateDegS:norm(r.w)/RAD,rateDegS:s.rateDegS,
    gyroOn,gyroClippedS,trackerOn,trackerPowered,trackerBlindS,trackerSunAngleDeg,trackerLimbAngleDeg,
    trackerUpdates:updates,trackerAgeS:r.sinceFix,angularMomentumNms:norm(r.H),
    projectedAreaM2:projected(c,direction,end.panel),
    burnX:burnAxis[0],burnY:burnAxis[1],burnZ:burnAxis[2]
  };
  for(const [i,k] of xyz.entries()){
    out['rate'+k+'DegS']=r.w[i]/RAD;
    out['gyro'+k+'DegS']=r.gyro[i]/RAD;
    out['bias'+k+'DegHour']=r.bias[i]*3600/RAD;
    out['wheel'+k+'Percent']=wheel[i];
    out['wheel'+k+'Nms']=r.h[i];
    out['wheel'+k+'Nm']=torque[i];
    out['external'+k+'Nm']=external[i];
    out['momentum'+k+'Nms']=r.H[i];
  }
  return out;
}
