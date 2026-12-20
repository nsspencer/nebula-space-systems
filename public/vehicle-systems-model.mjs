// Saved settings, physics and readouts used by Studio, parameter sweeps and the browser worker.
import {satelliteRecord,stateAt,geometricSun,busSolution} from './astro.mjs';
import {earthTrack} from './mission-sequence.mjs';
import {igrf14} from './igrf14.mjs';
import {frameBasis} from './studio-frames.mjs';
import {dateAxes,sunlightFraction} from './forces.mjs';
import {trajectoryBounds,EARTH_MU} from './trajectory.mjs';

const check=(ok,why)=>{if(!ok)throw Error(why);};
const rad=Math.PI/180,g0=9.80665,sigma=5.670374419e-8,AU=149597870.7,earth=6378.137;
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const length=a=>Math.hypot(...a);
const unit=a=>{const n=length(a);check(n>1e-14,'Undefined spacecraft axis. Check trajectory, spin or step.');return a.map(v=>v/n);};
const mul=(a,b)=>a.map((v,i)=>v*b[i]);
const plus=(a,b,k=1)=>a.map((v,i)=>v+b[i]*k);
const scale=(a,k)=>a.map(v=>v*k);
const xyz=({x,y,z})=>[x,y,z];
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
const triple=(c,k)=>[c[k+'X'],c[k+'Y'],c[k+'Z']];
import {controllerChannels,controllerSampleBytes,systemsSections,systemsFields,systemsOutputs,systemsChoices,systemsVersion,normalizeSystemsWorkspace} from './systems-schema.mjs';
export {systemsSections,systemsFields,systemsOutputs,systemsChoices,systemsVersion,normalizeSystemsWorkspace};

export function systemsParameters(input={}){
  const p={};
  for(const f of systemsFields){
    const v=input[f.key]??f.default;
    check(f.type==='number'?Number.isFinite(v)&&v>=f.min&&v<=f.max:typeof v==='string'&&Object.hasOwn(f.options,v),
      f.type==='number'?'Use '+f.min+' to '+f.max+' for '+f.label+'.':'Choose '+f.label+'.');
    p[f.key]=v;
  }
  check(p.health>0&&p.dischargeEff>0&&p.chargeEff>0,'Capacity health and battery efficiencies must be positive.');
  check(p.minT<p.maxT&&p.heatOn<p.heatOff,'Check the temperature and heater bounds.');
  check(Math.abs(p.hinge0)<=p.hingeLimit,'Initial panel angle exceeds the hinge travel.');
  check(triple(p,'spin').every(x=>Math.abs(x)<=p.wheelLimit),'Initial wheel momentum exceeds capacity.');
  check(length(triple(p,'thrustAxis'))>1e-10,'Supply a nonzero thrust vector.');
  inertiaTensor(p);
  if(p.magMode==='unload'){
    check(p.unloadOn>p.unloadOff,'Unloading stop must be below the trip threshold.');
    check(!['drift','tumble'].includes(p.law),'Wheel unloading requires an active controller.');
  }
  check(p.cellEff/100<=p.panelA,'Panel conversion efficiency cannot exceed panel absorptance.');
  return p;
}
function inertiaTensor(c){
  const [x,y,z]=triple(c,'inertia'),a=c.inertiaXY,b=c.inertiaXZ,d=c.inertiaYZ;
  const J=[[x,a,b],[a,y,d],[b,d,z]];
  const cofactors=J.map((_,i)=>cross(J[(i+1)%3],J[(i+2)%3]));
  const det=dot(J[0],cofactors[0]),size=Math.max(x,y,z);
  check(x*y>a*a&&det>0,'The inertia tensor must be positive definite.');
  // Triangle inequalities on the principal moments are equivalent to
  // positive semidefiniteness of trace(J)/2 I - J. Check all minors.
  const half=(x+y+z)/2,u=half-x,v=half-y,w=half-z,tol=1e-12*size;
  check(Math.min(u,v,w)>=-tol&&Math.min(u*v-a*a,u*w-b*b,v*w-d*d)>=-tol*size&&
    u*v*w-u*d*d-v*b*b-w*a*a-2*a*b*d>=-tol*size*size,'Principal moments must obey the inertia triangle inequalities.');
  if(!a&&!b&&!d)return {apply:q=>mul([x,y,z],q),solve:q=>[q[0]/x,q[1]/y,q[2]/z]};
  const inverse=cofactors.map(row=>scale(row,1/det));
  return {apply:q=>resolve(J,q),solve:q=>resolve(inverse,q)};
}
export function normalizeVehicleSystems(project,raw={}){
  const p=systemsParameters(raw),start=project.start+Math.round(p.offsetS*1000);
  const end=Math.min(project.end,p.spanS?start+Math.round(p.spanS*1000):project.end);
  check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&end>start,'The systems run must fall inside the scenario.');
  return {...p,start,end};
}

import {axesQuaternion,quaternionAxes,slerp} from './attitude-history.mjs';
const product=([a,b,c,d],[x,y,z,w])=>[d*x+w*a+b*z-c*y,d*y+w*b+c*x-a*z,d*z+w*c+a*y-b*x,d*w-a*x-b*y-c*z];
const resolve=(axes,v)=>axes.map(axis=>dot(axis,v));
const compose=(axes,v)=>axes[0].map((_,j)=>axes.reduce((z,axis,k)=>z+axis[j]*v[k],0));
const distance=(q,r)=>{
  const [a,b,c,d]=q,err=product([-a,-b,-c,d],r),v=err.slice(0,3);
  const l=length(v);
  return l<1e-13?[0,0,0]:scale(v,Math.sign(err[3]||1)*2*Math.atan2(l,Math.abs(err[3]))/l);
};
const advance=(q,w,dt)=>{
  const a=length(w);
  if(a<1e-14)return q;
  const b=a*dt/2;
  return unit(product(q,[...scale(w,Math.sin(b)/a),Math.cos(b)]));
};
function pointing(z,r){
  const y=unit(cross(z,r));
  return axesQuaternion([cross(y,z),y,z]);
}
import {arrayNormal,faceAreas,boxProjection,earthView} from './systems-schema.mjs';
export {earthView};
function orbitSource(record,c,lib,orbit,loads){
  const start=c.start,end=c.end,step=Math.round(c.orbitS*1000);
  const bounds=trajectoryBounds(record);
  check(start>=bounds.analysisStart&&end<=bounds.end,'Choose a systems window inside the available orbital arc.');
  const mission=orbit.mission;
  check(c.propulsion!=='mission'||mission,'The selected spacecraft needs a mission sequence for mission propulsion.');
  const changes=mission?.boundaries().filter(t=>t>start&&t<=end)??[];
  const knot=t=>{
    const pt=stateAt(orbit,t,lib),axes=dateAxes(t);
    check(pt?.position&&pt.velocity,'Trajectory unavailable at '+new Date(t).toISOString()+'.');
    const r=resolve(axes,xyz(pt.position)),v=resolve(axes,xyz(pt.inertialVelocity??pt.velocity));
    const s=resolve(axes,xyz(geometricSun(t,lib)));
    let field;
    if(c.magMode!=='off'){
      const fixed=frameBasis('ECEF',t,record[16]?.forces,lib);
      const local=igrf14(resolve(fixed,xyz(pt.position)),t);
      field=resolve(axes,compose(fixed,local));
    }
    const wind=resolve(axes,earthTrack(t,pt,record[16]?.forces));
    return {t,r,v,s,field,wind};
  };
  let a,b,idx=0;
  function read(t){
    while(changes[idx]<=t)idx++;
    const boundary=changes[idx]??end;
    if(!b||t>=b.t){
      a=b&&b.t===t&&!b.before?b:knot(t);
      // Do not interpolate velocity across an instantaneous maneuver.
      const next=Math.min(t+step,boundary,end);
      const before=changes[idx]===next;
      b={...knot(before?next-1:next),before,t:next};
    }
    const f=t===a.t?0:(t-a.t)/(b.t-a.t);
    const blend=k=>a[k].map((v,i)=>v+(b[k][i]-v)*f);
    const h=(b.t-a.t)/1000;
    // Interpolate each uninterrupted orbital arc with endpoint velocities.
    const r=a.r.map((v,i)=>v+(b.r[i]-v)*f*f*(3-2*f)+h*f*(1-f)*((1-f)*a.v[i]-f*b.v[i]));
    const v=blend('v'),s=plus(blend('s'),r,-1),R=length(r);
    check(R>earth&&Number.isFinite(R),'The trajectory is missing or below the reference Earth.');
    const down=scale(r,-1/R),tangent=unit(plus(v,down,-dot(v,down))),sun=unit(s);
    const shade=sunlightFraction(...compose(dateAxes(a.t),r),...compose(dateAxes(a.t),s));
    const flux=c.solarFlux*(AU/length(s))**2;
    const wind=blend('wind');
    const reference=pointing(down,tangent);
    let desired=reference,nominal;
    if(loads.control){
      nominal=loads.reference(t);
      check(nominal,'Nominal command unavailable at '+new Date(t).toISOString()+'.');
      desired=resolveCommand(nominal,t);
    }else if(c.law==='mission'||c.law==='tumble'){
      const goal=busSolution(orbit,t,lib).realized;
      check(goal.valid,'Bus reference unavailable at '+new Date(t).toISOString()+'.');
      const axes=dateAxes(t);
      desired=pointing(unit(resolve(axes,goal.axes[2])),unit(resolve(axes,goal.axes[0])));
    }else if(c.law==='sun'){
      const roll=Math.abs(sun[2])<.98?[0,0,1]:[1,0,0];
      desired=pointing(scale(sun,-1),roll);
    }
    const density=c.density*Math.exp(clamp((c.refKm-(R-earth))/c.scaleKm,-745,30));
    return {t,r,R,sun,down,wind,field:a.field&&blend('field'),reference,desired,nominal,boundary,shade,flux,density};
  }
  return read;
}

// Passive motion. Integrate body-to-inertial orientation and inertial
// angular momentum. Retain stored wheel momentum in the rotating body.
// Environmental torques are refreshed on the outer systems step.
function freeRotation(s,dt,J,tau){
  const rate=(q,L)=>J.solve(plus(resolve(quaternionAxes(q),L),s.h,-1));
  const derivative=(q,L)=>{
    const u=unit(q),w=rate(u,L);
    return {dq:scale(product(q,[...w,0]),.5),dL:compose(quaternionAxes(u),tau)};
  };
  const stage=(k,h)=>derivative(plus(s.q,k.dq,h),plus(s.L,k.dL,h));
  const finish=(a,b,c,d,h)=>a.map((v,i)=>h*(v+2*b[i]+2*c[i]+d[i])/6);
  // Limit the angular step for high-rate releases while retaining the
  // authored thermal and systems output clocks.
  while(dt>0){
    const h=Math.min(dt,.025/Math.max(length(s.omega),1e-10));
    check(Number.isFinite(h)&&h>0&&dt-h<dt,'Check the tumble rate, applied torques and inertia tensor.');
    const a=derivative(s.q,s.L),b=stage(a,h/2),c=stage(b,h/2),d=stage(c,h);
    s.q=unit(plus(s.q,finish(a.dq,b.dq,c.dq,d.dq,h)));
    s.L=plus(s.L,finish(a.dL,b.dL,c.dL,d.dL,h));
    s.omega=rate(s.q,s.L);
    dt-=h;
  }
}
// Integrate inertial angular momentum and body orientation. Internal wheel exchange
// cancels identically in L = R*(J*omega + h). Three fixed-point corrections evaluate
// the exponential quaternion update at a centered angular velocity.
function rotateBody(s,dt,moments,torque,disturbance){
  const half=dt/2,center=plus(s.L,compose(quaternionAxes(s.q),disturbance),half);
  const spin=plus(s.h,torque,-half);
  const bodyRate=(q,L,h)=>moments.solve(plus(resolve(quaternionAxes(q),L),h,-1));
  let w=s.omega;
  for(let i=0;i<3;i++){
    w=bodyRate(advance(s.q,w,half),center,spin);
  }
  check(length(w)*dt<.5,'Body turns too far in one step. Reduce the integration step or disturbance.');
  s.L=plus(s.L,compose(quaternionAxes(advance(s.q,w,half)),disturbance),dt);
  s.q=advance(s.q,w,dt);
  s.h=plus(s.h,torque,-dt);
  s.omega=bodyRate(s.q,s.L,s.h);
}
// Coupled backward Euler heat balance, solved by a Newton iteration using the
// bus-to-leaf topology. Longwave radiative losses are nonlinear in Kelvin.
export function thermalStep(T,C,G,emission,spaceK,heat,dt){
  const old=T.slice(),t=T.slice(),weight=C.map(c=>c/dt),space4=spaceK**4;
  let emitted,links;
  for(let j=0;j<24;j++){
    emitted=t.map((v,i)=>emission[i]*sigma*(v**4-space4));
    links=G.map((g,i)=>g*(t[0]-t[i]));
    const rhs=t.map((v,i)=>heat[i]-emitted[i]+links[i]-weight[i]*(v-old[i]));
    const d=t.map((v,i)=>weight[i]+G[i]+4*emission[i]*sigma*v**3);
    for(let i=1;i<4;i++){
      rhs[0]-=links[i];
      rhs[0]+=G[i]*rhs[i]/d[i];
      d[0]+=G[i]*(1-G[i]/d[i]);
    }
    const delta=[rhs[0]/d[0]];
    for(let i=1;i<4;i++)delta.push((rhs[i]+G[i]*delta[0])/d[i]);
    if(length(delta)<1e-10)return {T:t,links,emitted,storage:t.map((v,i)=>weight[i]*(v-old[i]))};
    for(let i=0;i<4;i++){
      t[i]+=delta[i];
      check(t[i]>0&&t[i]<20000,'Thermal state left the model range. Reduce the step or check heat loads and geometry.');
    }
  }
  throw Error('Heat solver did not converge. Reduce the integration step.');
}
const sum=a=>a.reduce((x,y)=>x+y,0);
const normal=[0,0,1],angle=a=>Math.acos(clamp(a,-1,1))/rad;
const nodeKeys=['bus','battery','panel','radiator'];
function geometry(c){
  const A=faceAreas(c),bus=2*(A[0]+A[1])+A[2];
  return {A,bus,C:nodeKeys.map(k=>c[k+'C']),G:[0,c.batteryG,c.panelG,c.radiatorG],
    E:[bus*c.busE,0,2*c.panelArea*c.panelE,A[2]*c.radiatorE],
    J:inertiaTensor(c),residual:triple(c,'residual'),cp:triple(c,'cp'),bias:scale(triple(c,'bias'),1e-6),
    nozzle:cross(triple(c,'mount'),unit(triple(c,'thrustAxis'))),
    absorb:[c.busA,0,c.panelA,c.radiatorA],emiss:[c.busE,0,c.panelE,c.radiatorE]};
}
function environment(c,g,s,e){
  const axes=quaternionAxes(s.q),sun=resolve(axes,e.sun),down=resolve(axes,e.down),speed=length(e.wind);
  const ram=speed>1e-14?scale(resolve(axes,e.wind),1/speed):[0,0,0];
  const panel=c.drive==='ideal'?sun:arrayNormal(s.hinge);
  const direct=dot(panel,sun),facing=clamp(direct)*(1-c.shade/100);
  const body=v=>boxProjection(g.A,v);
  const projected=body(ram)+Math.abs(dot(panel,ram))*c.panelArea;
  const ray=body(sun)+Math.abs(direct)*c.panelArea;
  const radius=earth/e.R,view=normal=>earthView(normal,radius);
  const bodyView=sum(down.map((u,i)=>g.A[i]*(view(-u)+(i===2?0:view(u)))));
  const panelEarth=dot(panel,down);
  const seen=[bodyView,0,c.panelArea*(view(panelEarth)+view(-panelEarth)),g.A[2]*view(down[2])];
  const eflux=e.flux*e.shade;
  const reflected=c.albedo*e.flux*clamp(-dot(e.down,e.sun)); // sub-satellite cosine approximation
  const solarArea=[body(sun)-g.A[2]*clamp(sun[2]),0,
    c.panelArea*(facing+clamp(-direct)),g.A[2]*clamp(sun[2])];
  const heat=scale(mul(solarArea,g.absorb),eflux);
  const ir=scale(mul(seen,g.emiss),c.earthIR),albedo=scale(mul(seen,g.absorb),reflected);
  const radiation=plus(plus(heat,ir),albedo);
  const cellEff=clamp(c.cellEff/100*(1-(s.T[2]-298)*c.tempCoeff/100),0,c.panelA);
  const generation=facing*c.panelArea*eflux*cellEff;
  const dragN=.5*e.density*speed**2*1e6*c.dragCd*projected;
  const pressureN=eflux/299792458*(1+c.reflect)*ray;
  const pressureTorque=cross(g.cp,plus(scale(ram,-dragN),sun,-pressureN));
  const gravity=c.gradient==='on'?scale(cross(down,g.J.apply(down)),3*EARTH_MU/e.R**3):[0,0,0];
  const disturbance=plus(plus(g.bias,gravity),pressureTorque);
  return {sun,down,radiation,generation,disturbance,output:{
    sun:e.shade*100,solarFlux:eflux,albedoFlux:reflected,density:e.density,
    earthAngle:Math.asin(radius)/rad,altitude:e.R-earth,incidence:angle(direct),hinge:s.hinge/rad,
    panelProjected:facing*c.panelArea,dragArea:projected,radiationArea:ray,
    dragN,pressureN,solarIn:sum(heat),reflectedIn:sum(albedo),infraredIn:sum(ir),
    attitudeAngle:angle(down[2]),sunAngle:angle(-sun[2])
  }};
}

function initialState(c,g,e,mission){
  let q=e.desired;
  triple(c,'error').forEach((v,j)=>{const axis=[0,0,0];axis[j]=1;q=advance(q,axis,v*rad);});
  const omega=scale(triple(c,'rate'),rad),h=triple(c,'spin');
  const L=compose(quaternionAxes(q),plus(g.J.apply(omega),h));
  const mass=c.propulsion==='mission'?mission.at(c.start):null;
  return {q,L,h,omega,hold:e.reference,T:nodeKeys.map(k=>c[k+'T']),heater:false,hinge:c.hinge0*rad,
    energyWh:c.capacityWh*c.initialPct*c.health/10000,health:c.health,cycles:0,generatedWh:0,demandWh:0,
    unservedWh:0,curtailedWh:0,thermalWh:0,impulse:0,deltaV:mass?.deltaVMps??0,
    massKg:mass?.massKg??c.dryKg+c.fuelKg,fuelKg:mass?.propellantKg??c.fuelKg};
}
function storage(c,s,net,dt){
  const hours=dt/3600,initial=s.energyWh,full=c.capacityWh*s.health/100;
  const terminalW=clamp(net,-Math.min(c.dischargeW,initial*c.dischargeEff/100/hours),
    Math.min(c.chargeW,Math.max(0,full-initial)*100/c.chargeEff/hours));
  const cell=terminalW>=0?terminalW*c.chargeEff/100:terminalW*100/c.dischargeEff;
  const cycles=Math.abs(cell)*hours/(2*c.capacityWh);
  const fade=(c.calendarFade*hours/(365.25*24)+c.cycleFade*cycles/1000)*c.ageQ10**((s.T[1]-298)/10);
  const health=Math.max(0,s.health-fade);
  const energyWh=clamp(initial+cell*hours,0,c.capacityWh*health/100);
  const cellW=(energyWh-initial)/hours;
  return {energyWh,health,cycles:s.cycles+cycles,cellW,terminalW,chargeLoss:terminalW-cellW};
}
export function unloadDipole(h,B,timeConstant,limit){
  const b2=dot(B,B);
  if(!b2)return [0,0,0];
  return scale(cross(B,h),-1/(timeConstant*b2)).map(v=>clamp(v,-limit,limit));
}
function tick(c,g,s,e,goal,duty,thrust,dt){
  const env=environment(c,g,s,e);
  const delta=distance(s.q,goal);
  const v=scale(delta,Math.min(c.gain/(2*c.damping),rad*c.slewRate/Math.max(1e-14,length(delta))));
  const field=e.field?resolve(quaternionAxes(s.q),e.field):[0,0,0];
  const B=scale(field,1e-9);
  if(c.magMode==='unload'){
    const percent=Math.max(...s.h.map(Math.abs))*100/c.wheelLimit;
    s.unloading=percent>=c.unloadOn||!!s.unloading&&percent>c.unloadOff;
  }
  const dipole=s.unloading?unloadDipole(s.h,B,c.unloadTime,c.rodLimit):[0,0,0];
  const rodDemand=c.rodPower*dot(dipole,dipole)/(c.rodLimit*c.rodLimit);
  const feedback=scale(g.J.apply(plus(v,s.omega,-1)),2*c.damping*c.gain);
  const passive=c.law==='drift'||c.law==='tumble';
  const raw=passive?[0,0,0]:plus(feedback,cross(dipole,B),-1);
  const limitWheel=(u,i)=>clamp(clamp(u,-c.wheelTorque,c.wheelTorque),(s.h[i]-c.wheelLimit)/dt,(s.h[i]+c.wheelLimit)/dt);
  const requested=raw.map(limitWheel);
  const wheelDemand=passive?0:c.wheelIdleW+c.wheelPower*sum(requested.map(v=>Math.abs(v)))/(c.wheelTorque||1);
  const heater=s.T[1]<=c.heatOn||s.heater&&s.T[1]<c.heatOff;
  const demand=c.baseW+(heater?c.heaterW:0)+wheelDemand+rodDemand+(duty?c.payloadW:0)+(thrust?c.burnW:0);
  const battery=storage(c,s,env.generation-demand,dt);
  const available=Math.max(0,env.generation-battery.terminalW);
  let budget=available;
  function draw(watts){const v=Math.min(budget,watts);budget-=v;return v;}
  const base=draw(c.baseW),heatW=draw(heater?c.heaterW:0),wheelW=draw(wheelDemand),rodW=draw(rodDemand),payload=draw(duty?c.payloadW:0),thrustW=draw(thrust?c.burnW:0);
  const curtailed=budget,served=available-curtailed;
  const thrustN=thrust*(c.propulsion==='command'&&c.burnW>0?thrustW/c.burnW:1);
  const rod=scale(dipole,rodDemand>0?Math.sqrt(rodW/rodDemand):0);
  // Compensate only for torque actually delivered by the coils. Never
  // accelerate the wheels against an unpowered magnetic command.
  const feasible=rodW<rodDemand?plus(feedback,cross(rod,B),-1).map(limitWheel):requested;
  const torque=scale(feasible,wheelDemand>0?wheelW/wheelDemand:1);
  const magnetic=cross(plus(rod,g.residual),B);
  const external=plus(plus(env.disturbance,g.nozzle,thrustN),magnetic);
  const internal=base*c.busHeat/100+payload*c.payloadHeat/100+wheelW+rodW+thrustW*c.burnHeat/100;
  const batteryHeat=heatW+battery.chargeLoss;
  const input=env.radiation.slice();
  input[0]+=internal;input[1]+=batteryHeat;input[2]-=env.generation-curtailed;
  const temps=thermalStep(s.T,g.C,g.G,g.E,c.spaceK,input,dt);
  const storageW=sum(temps.storage),radiated=sum(temps.emitted);
  const residual=sum(env.radiation)-radiated-(served-internal-heatW)-storageW-battery.cellW;
  const limited=raw.some((u,i)=>Math.abs(u-torque[i])>1e-10);
  return {env,battery,heater,T:temps.T,torque,external,delta,field,rod,magnetic,output:{
    fieldNT:length(field),magTorque:length(magnetic),rodW,unloading:+!!s.unloading,
    generation:env.generation,availableLoad:served,demand,lostW:Math.max(0,demand-served),curtailed,
    cellW:battery.cellW,terminalW:battery.terminalW,chargeLoss:battery.chargeLoss,heater:heatW,wheelW,payload,thrustW,
    internal:internal+batteryHeat,radiated,storedHeat:storageW,balanceW:residual,
    batteryQ:temps.links[1],panelQ:temps.links[2],radiatorQ:temps.links[3],
    torque:length(torque),wheelLimited:+limited,thrustN
  }};
}
function readRow(c,s,e,goal,flow){
  const time=e.t;
  const usableWh=s.health*c.capacityWh/100;
  const row={time,...flow.output,...flow.env.output,
    charge:usableWh?100*s.energyWh/usableWh:0,health:s.health,energyWh:s.energyWh,usableWh,cycles:s.cycles,
    busT:s.T[0],batteryT:s.T[1],panelT:s.T[2],radiatorT:s.T[3],
    error:length(distance(s.q,goal))/rad,rate:length(s.omega)/rad,
    momentum:Math.max(...s.h.map(Math.abs))*100/c.wheelLimit,
    fuelKg:s.fuelKg,massKg:s.massKg,deltaV:s.deltaV,impulse:s.impulse,
    generatedWh:s.generatedWh,demandWh:s.demandWh,unservedWh:s.unservedWh,curtailedWh:s.curtailedWh,thermalWh:s.thermalWh,qW:s.q[3]};
  const axes=quaternionAxes(s.q),z=axes[2],panel=c.drive==='ideal'?e.sun:compose(axes,arrayNormal(s.hinge));
  for(const [i,k] of ['X','Y','Z'].entries()){
    row['field'+k]=flow.field[i];row['rod'+k]=flow.rod[i];row['magTorque'+k]=flow.magnetic[i];
    row['rate'+k]=s.omega[i]/rad;row['h'+k]=s.h[i];row['torque'+k]=flow.torque[i];
    row['external'+k]=flow.external[i];row['q'+k]=s.q[i];row['z'+k]=z[i];row['panel'+k]=panel[i];
  }
  check(Object.values(row).every(Number.isFinite),'A nonfinite spacecraft state was produced. Check step size, geometry and power.');
  return row;
}
const direct=['solarIn','reflectedIn','infraredIn','internal','radiated','storedHeat','balanceW','terminalW','wheelW','rodW',
  'payload','heater','chargeLoss','thrustW','availableLoad','batteryQ','radiatorQ','panelQ'];
function totals(c,s){
  const integratedWh=Object.fromEntries(direct.map(k=>[k,0]));
  return {integratedWh,eclipseS:0,penumbraS:0,underReserveS:0,outsideTempS:0,wheelLimitedS:0,
    unservedS:0,finiteBurnS:0,initialWh:s.energyWh,initialMass:s.massKg,initialDeltaV:s.deltaV,
    maxBalanceW:0,minCharge:c.initialPct,minBatteryK:s.T[1],maxBatteryK:s.T[1],maxPointing:0,maxMomentum:0,steps:0};
}
function accumulate(a,c,s,f,dt){
  const row=f.output;
  for(const k of direct)a.integratedWh[k]+=(row[k]??f.env.output[k])*dt/3600;
  const charge=s.health?s.energyWh*10000/(s.health*c.capacityWh):0;
  if(f.env.output.sun<=0)a.eclipseS+=dt;else if(f.env.output.sun<100)a.penumbraS+=dt;
  if(charge<c.reserve)a.underReserveS+=dt;
  if(s.T[1]<c.minT||s.T[1]>c.maxT)a.outsideTempS+=dt;
  if(row.wheelLimited)a.wheelLimitedS+=dt;
  if(row.lostW>1e-8)a.unservedS+=dt;
  if(row.thrustN>0)a.finiteBurnS+=dt;
  a.maxBalanceW=Math.max(a.maxBalanceW,Math.abs(row.balanceW));
  a.minCharge=Math.min(a.minCharge,charge);a.minBatteryK=Math.min(a.minBatteryK,s.T[1]);
  a.maxBatteryK=Math.max(a.maxBatteryK,s.T[1]);
  a.maxPointing=Math.max(a.maxPointing,length(f.delta)/rad);
  a.maxMomentum=Math.max(a.maxMomentum,Math.max(...s.h.map(Math.abs))*100/c.wheelLimit);
  a.steps++;
}
function resolveCommand(axes,t){
  const frame=dateAxes(t);
  return axesQuaternion(axes.map(v=>resolve(frame,v)));
}
// Keep the dynamics integration samples separate from the report cadence.
// Fixed-size pages avoid growing and copying a large contiguous buffer.
const stride=controllerSampleBytes/8,chunk=1024;
function controllerState(c,s){
  return {charge:s.health>0?10000*s.energyWh/(s.health*c.capacityWh):0,
    busT:s.T[0],batteryT:s.T[1],panelT:s.T[2],radiatorT:s.T[3],
    momentum:Math.max(...s.h.map(Math.abs))*100/c.wheelLimit,rate:length(s.omega)/rad,unservedWh:s.unservedWh};
}
function pushPose(path,t,s,values,flow){
  const j=path.count++%chunk;
  if(!j)path.pages.push(new Float64Array(stride*chunk));
  const a=path.pages.at(-1),offset=j*stride;
  a[offset]=t;a.set(s.q,offset+1);a[offset+5]=values.rate;
  for(const [i,k] of controllerChannels.entries())a[offset+6+i]=values[k]??flow.output[k];
}
function controllerFrame(result,time){
  const path=result.rotation;
  if(!path||time<result.settings.start||time>result.settings.end||!Number.isFinite(time))return null;
  const get=(i,k)=>path.pages[Math.floor(i/chunk)][(i%chunk)*stride+k];
  let lo=0,hi=path.count-1;
  while(hi-lo>1){const m=Math.floor((hi+lo)/2);if(get(m,0)<=time)lo=m;else hi=m;}
  const f=(time-get(lo,0))/(get(hi,0)-get(lo,0));
  return {get,lo,hi,f};
}
export function systemsPose(result,time){
  const frameAt=controllerFrame(result,time);
  if(!frameAt)return null;
  const {get,lo,hi,f}=frameAt;
  const q=i=>[1,2,3,4].map(k=>get(i,k));
  const orientation=slerp(q(lo),q(hi),f),frame=dateAxes(time);
  return {axes:quaternionAxes(orientation).map(v=>compose(frame,v)),q:orientation,rate:(1-f)*get(lo,5)+f*get(hi,5)};
}
export function runVehicleSystems(record,settings,lib,progress=()=>{},orbit=satelliteRecord(record,lib),loads={}){
  const c=normalizeVehicleSystems({start:settings.start,end:settings.end},{...settings,offsetS:0,spanS:0});
  c.offsetS=settings.offsetS??0;c.spanS=settings.spanS??0;
  const g=geometry(c),source=orbitSource(record,c,lib,orbit,loads),mission=orbit.mission;
  let t=c.start,recordAt=t,env=source(t);
  const s=initialState(c,g,env,mission),summary=totals(c,s),rows=[];
  const recordRow=loads.recordRow??(row=>rows.push(row));
  const cycle=Math.round(c.periodS*1000),on=Math.round(cycle*c.duty/100);
  const burnStart=c.start+Math.round(c.startBurnS*1000),burnEnd=burnStart+Math.round(c.burnS*1000);
  const exhaust=c.ispS*g0;
  const maxMs=Math.min(Math.round(c.stepS*1000),Math.round(c.orbitS*1000));
  const goal=e=>c.law==='inertial'?s.hold:e.desired;
  const rotation=loads.control?{count:0,pages:[]}:null;
  let flow;
  while(t<c.end){
    if(!(summary.steps%2048))progress((t-c.start)/(c.end-c.start));
    const recordPoint=t===recordAt;
    if(recordPoint)recordAt=Math.min(c.end,t+Math.round(c.sampleS*1000));
    let shed=false,measurements;
    if(rotation){
      measurements=controllerState(c,s);
      const action=loads.control(t,measurements,env.nominal);
      env.desired=resolveCommand(action.axes,t);
      env.command=action.axes===action.reference?env.desired:resolveCommand(action.reference,t);
      shed=action.shed;
    }
    const phase=(t-c.start)%cycle,duty=shed?false:loads.gate?loads.gate(t):phase<on;
    check(typeof duty==='boolean','No payload availability at '+new Date(t).toISOString()+'.');
    let next=Math.min(recordAt,t+maxMs,env.boundary);
    // Retain enough integration poses to disambiguate rotations on replay.
    if(c.law==='tumble'&&rotation)next=Math.min(next,t+Math.max(1,Math.floor(50/Math.max(1e-10,length(s.omega)))));
    if(!shed&&!loads.gate&&on&&on<cycle&&(c.payloadW||loads.power))next=Math.min(next,t+(duty?on:cycle)-phase);
    let thrust=0,geometryAtStep=g;
    if(c.propulsion==='command'){
      if(t<burnStart)next=Math.min(next,burnStart);
      else if(t<burnEnd&&s.fuelKg>1e-12){
        next=Math.min(next,burnEnd);
        if(c.thrustN>0){
          next=Math.min(next,t+Math.ceil(s.fuelKg*exhaust*1000/c.thrustN));
          thrust=Math.min(c.thrustN,s.fuelKg*exhaust*1000/(next-t));
        }
      }
    }else if(c.propulsion==='mission'){
      const burn=mission.at(t);
      thrust=burn.thrustN;
      if(burn.thrustAxis)geometryAtStep={...g,nozzle:cross(triple(c,'mount'),unit(burn.thrustAxis))};
    }
    const dt=(next-t)/1000,ref=goal(env);
    check(dt>0,'Invalid systems integration step.');
    check(c.law==='drift'||c.law==='tumble'||dt*c.gain*Math.max(1,2*c.damping)<1.6,'Controller requires a shorter step. Reduce the step or response frequency.');
    const demand=duty&&loads.power?loads.power(t):c.payloadW;
    check(Number.isFinite(demand)&&demand>=0&&demand<=1e7,'Supply finite nonnegative payload watts at '+new Date(t).toISOString()+'.');
    flow=tick(loads.power?{...c,payloadW:demand}:c,geometryAtStep,s,env,ref,duty,thrust,dt);
    if(rotation)pushPose(rotation,t,s,measurements,flow);
    if(recordPoint)recordRow(readRow(c,s,env,env.command??ref,flow));
    if(env.command&&env.command!==ref)flow.delta=distance(s.q,env.command);
    accumulate(summary,c,s,flow,dt);
    const {output:f,battery}=flow;
    s.generatedWh+=dt*f.generation/3600;s.curtailedWh+=dt*f.curtailed/3600;s.demandWh+=dt*f.demand/3600;
    s.unservedWh+=dt*f.lostW/3600;s.thermalWh+=dt*f.storedHeat/3600;
    s.energyWh=battery.energyWh;s.cycles=battery.cycles;s.health=battery.health;
    s.T=flow.T;s.heater=flow.heater;
    s.impulse+=f.thrustN*dt;
    if(c.propulsion==='mission'){
      const m=mission.at(next);s.massKg=m.massKg;s.fuelKg=m.propellantKg;s.deltaV=m.deltaVMps;
    }else if(f.thrustN>0){
      const used=Math.min(s.fuelKg,f.thrustN*dt/exhaust);
      s.deltaV-=exhaust*Math.log1p(-used/s.massKg);
      s.fuelKg-=used;s.massKg=c.dryKg+s.fuelKg;
    }
    if(c.drive==='hinge'&&env.shade>0){
      const [x,,z]=flow.env.sun;
      if(Math.hypot(x,z)>1e-10){
        const target=clamp(Math.atan2(-x,-z),-c.hingeLimit*rad,c.hingeLimit*rad),limit=c.hingeRate*dt*rad;
        s.hinge+=clamp(target-s.hinge,-limit,limit);
      }
    }
    if(c.law==='tumble')freeRotation(s,dt,g.J,flow.external);
    else rotateBody(s,dt,g.J,flow.torque,flow.external);
    t=next;env=source(t);
  }
  // The terminal state retains the last interval's flow meters. All integrals
  // include only [start,end), including when the final output step is short.
  if(rotation)pushPose(rotation,t,s,controllerState(c,s),flow);
  const last=readRow(c,s,env,goal(env),{...flow,env:environment(c,g,s,env)});
  recordRow(last);
  summary.minCharge=Math.min(summary.minCharge,last.charge);
  summary.minBatteryK=Math.min(summary.minBatteryK,last.batteryT);
  summary.maxBatteryK=Math.max(summary.maxBatteryK,last.batteryT);
  summary.maxPointing=Math.max(summary.maxPointing,last.error);
  summary.maxMomentum=Math.max(summary.maxMomentum,last.momentum);
  summary.finalWh=last.energyWh;
  summary.finalMass=s.massKg;summary.deltaV=s.deltaV-summary.initialDeltaV;
  summary.fuelUsed=summary.initialMass-s.massKg;
  summary.generatedWh=last.generatedWh;summary.curtailedWh=last.curtailedWh;
  summary.unservedWh=last.unservedWh;summary.demandWh=last.demandWh;
  summary.angularMomentum=s.L.slice();
  progress(1);
  return {version:systemsVersion,vehicle:record[0],name:record[1],settings:c,rows,summary,...(rotation&&{rotation})};
}
const held=new Set(['unloading','rodW','wheelLimited','heater','thrustN','payload','thrustW','wheelW','demand','lostW','availableLoad']);
export function systemsAt(result,time,key){
  if(!Number.isFinite(time)||time<result.settings.start||time>result.settings.end)return null;
  if(result.rotation&&controllerChannels.includes(key)){
    const {get,lo,hi,f}=controllerFrame(result,time),offset=6+controllerChannels.indexOf(key);
    if(held.has(key))return get(lo,offset);
    return get(lo,offset)*(1-f)+get(hi,offset)*f;
  }
  if(result.rotation&&(key==='rate'||['qX','qY','qZ','qW','zX','zY','zZ'].includes(key))){
    const pose=systemsPose(result,time);
    if(key==='rate')return pose.rate;
    const k='XYZW'.indexOf(key[1]);
    return key[0]==='q'?pose.q[k]:quaternionAxes(pose.q)[2][k];
  }
  if(time===result.settings.end)return result.rows.at(-1)[key];
  const rows=result.rows,i=Math.min(rows.length-1,Math.floor((time-result.settings.start)/Math.round(result.settings.sampleS*1000)));
  const a=rows[i],b=rows[i+1];
  if(!b||held.has(key)||time===a.time)return a[key];
  const f=(time-a.time)/(b.time-a.time);
  if(key[0]==='q'&&key.length===2){
    const q=v=>[v.qX,v.qY,v.qZ,v.qW];
    return slerp(q(a),q(b),f)['XYZW'.indexOf(key[1])];
  }
  return a[key]+f*(b[key]-a[key]);
}
export function systemsAxis(result,time,key){
  if(result.rotation&&key!=='panel')return systemsPose(result,time)?.axes['XYZ'.indexOf(key)]??null;
  const x=systemsAt(result,time,'qX');if(x==null)return null;
  const axes=quaternionAxes([x,...['qY','qZ','qW'].map(k=>systemsAt(result,time,k))]);
  const dated=dateAxes(time);
  if(key!=='panel')return compose(dated,axes['XYZ'.indexOf(key)]);
  if(result.settings.drive==='ideal'){
    // The stored inertial panel normal preserves spacecraft-to-Sun parallax.
    return compose(dated,unit(['X','Y','Z'].map(k=>systemsAt(result,time,'panel'+k))));
  }
  const h=systemsAt(result,time,'hinge')*rad;
  return compose(dated,compose(axes,[-Math.sin(h),0,-Math.cos(h)]));
}

// Stable ordered pages for the browser worker. Post the backing buffer by
// transfer so large systems runs never clone a complete object table.
export function sampleWriter(send,capacity=1024){
  let keys,page,count=0,total=0;
  const flush=()=>{
    if(!count)return;
    send({keys,page,count,first:total-count});
    count=0;page=null;
  };
  function write(row){
    keys??=Object.keys(row);
    page??=new Float64Array(capacity*keys.length);
    const at=count*keys.length;
    for(let j=0;j<keys.length;j++)page[at+j]=row[keys[j]];
    count++;total++;
    if(count===capacity)flush();
  }
  return {write,flush};
}
export function sampleReader(){
  const rows=[];
  let prototype,width;
  function accept({keys,page,count,first}){
    check(first===rows.length,'Unexpected systems sample page. Run the model again.');
    if(!prototype){
      width=keys.length;
      prototype={toJSON(){return Object.fromEntries(keys.map(k=>[k,this[k]]));}};
      keys.forEach((key,j)=>Object.defineProperty(prototype,key,{get(){return this.page[this.index+j];}}));
    }
    for(let i=0;i<count;i++){
      const row=Object.create(prototype);
      row.page=page;row.index=i*width;rows.push(row);
    }
  }
  return {accept,rows};
}
// Retain time order and extrema in each display column. The inspector,
// publication and export all continue to use the complete samples.
export function graphEnvelope(rows,key,columns=1272){
  if(rows.length<=4*columns)return rows;
  const result=[];
  for(let i=0;i<columns;i++){
    const begin=Math.floor(i*rows.length/columns),last=Math.floor((i+1)*rows.length/columns)-1;
    let low=begin,high=begin;
    for(let j=begin+1;j<=last;j++){
      if(rows[j][key]<rows[low][key])low=j;
      if(rows[j][key]>rows[high][key])high=j;
    }
    for(const j of new Set([begin,Math.min(low,high),Math.max(low,high),last]))result.push(rows[j]);
  }
  return result;
}
