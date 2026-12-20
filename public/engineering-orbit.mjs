import {satelliteRecord,stateAt,geometricSun} from './astro.mjs';
import {advancedTrajectory,normalizeForces,preciseEarthFixed,sunlightFraction} from './forces.mjs';
import {EARTH_MU,trajectoryProvider} from './trajectory.mjs';
import {normalizeSequence} from './mission-sequence.mjs';
import {stationHorizon} from './station-horizon.mjs';
import {movingStation} from './geography.mjs';

const R=Math.PI/180,vec=p=>[p.x,p.y,p.z],xyz=([x,y,z])=>({x,y,z});
export const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const norm=a=>Math.hypot(...a),mul=(a,k)=>a.map(x=>x*k),unit=a=>mul(a,1/norm(a));
const add=(a,b,k=1)=>a.map((x,i)=>x+k*b[i]),sub=(a,b)=>add(a,b,-1);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const basis=(p,v)=>{const z=unit(p),y=unit(cross(p,v));return [cross(y,z),y,z];};
export function pitchAxes([x,y,z],deg){
  const c=Math.cos(deg*R),s=Math.sin(deg*R);
  return [add(mul(x,c),z,-s),y,add(mul(z,c),x,s)];
}
export function makeSites(sites,points=[],limits={}){
  return sites.map(s=>{
    const p=s.sourceId?points.find(x=>x.id===s.sourceId):null;
    if(s.sourceId&&(!p||p.geometry&&!(p.geometry.kind==='route'&&p.geometry.vertices?.length>=2)))throw Error('Choose an existing fixed point or moving route for '+s.id+'.');
    const lat=(p?.latitude??s.latDeg)*R,lon=(p?.longitude??s.lonDeg)*R,h=p?.heightKm??s.heightKm,
      n=6378.137/Math.sqrt(1-0.00669437999014*Math.sin(lat)**2),
      up=[Math.cos(lat)*Math.cos(lon),Math.cos(lat)*Math.sin(lon),Math.sin(lat)];
    const fixed=p&&limits['point:'+s.sourceId];
    const row={...s,...(p?{latDeg:p.latitude,lonDeg:p.longitude,heightKm:h}:{}),...(p?.geometry&&{route:p}),
      up,pos:up.map((d,i)=>1000*d*((i===2?n*(1-.00669437999014):n)+h))};
    if(fixed){
      row.maskDeg=Math.max(s.maskDeg,fixed.mask??0);
      row.maxRangeKm=fixed.maxRangeKm;
      if(fixed.horizon){
        const {floor}=stationHorizon(p,fixed.horizon);
        const east=[-Math.sin(lon),Math.cos(lon),0],north=cross(up,east);
        Object.defineProperty(row,'stationFloor',{value:diff=>floor(Math.atan2(-dot(east,diff),-dot(north,diff))/R)});
      }
    }
    return row;
  });
}
// Mission engineering uses metres. The common mobile endpoint uses km.
export function stationAt(s,ms){
  if(!s.route)return s;
  const q=movingStation(s.route,ms,null,true);
  if(!q)return null;
  const {latitude:b,longitude:l}=q.site;
  const up=[Math.cos(b)*Math.cos(l),Math.cos(b)*Math.sin(l),Math.sin(b)];
  return {...s,route:null,pos:mul(vec(q.fixed),1000),velocity:mul(q.rate,1000),up,latDeg:b/R,lonDeg:l/R,heightKm:q.site.height};
}
export function bestLink(sites,state,excluded=[]){
  let best=null;
  for(const site of sites){
    if(excluded.includes(site.id)||excluded.includes('*'))continue;
    const s=stationAt(site,state.ms);if(!s)continue;
    const diff=sub(s.pos,state.position),range=norm(diff),direction=mul(diff,1/range);
    const elev=Math.asin(Math.max(-1,Math.min(1,-dot(direction,s.up))))/R;
    if(elev<s.maskDeg||best&&best.elevationDeg>=elev)continue;
    if(s.maxRangeKm&&range>1000*s.maxRangeKm||s.stationFloor&&elev<s.stationFloor(diff))continue;
    const along=state.sunAngleDeg*R;
    const solar=state.axes.map((_,i)=>state.sunProjection*(Math.sin(along)*state.axes[0][i]+Math.cos(along)*state.axes[2][i])+state.sunCross*state.axes[1][i]);
    const relative=s.velocity?sub(state.velocity,s.velocity):state.velocity;
    best={id:s.id,illumination:Math.max(0,dot(s.up,solar)),direction,rangeKm:range/1000,rateMps:-dot(direction,relative),elevationDeg:elev};
  }
  return best;
}
const gravity=p=>mul(p,-EARTH_MU/norm(p)**3);
const difference=(p,d)=>sub(gravity(add(p,d)),gravity(p));
// Reference is the selected Studio trajectory. Integrate only the deviation
// caused by additional commands, using differential central gravity (TEME, km).
export const trajectoryChoices={propagation:['Studio','Integrated','Campaign'],forceSource:['Mission','Spacecraft']};
export function dynamicsSettings(){
  return {propagation:'Studio',forceSource:'Mission',projectedAreas:true,gravity:8,drag:true,cd:2.2,dragAreaM2:.15,
    srp:true,cr:1.3,srpAreaM2:.4,sun:true,moon:true,solidTides:true,relativity:true,f107:150,f107a:150,ap:4,densityScale:1,rtol:1e-10};
}
function resolveForces(record,c){
  if(!c||c.propagation==='Studio')return null;
  if(!trajectoryChoices.propagation.includes(c.propagation)||!trajectoryChoices.forceSource.includes(c.forceSource))throw Error('Select a trajectory and force source.');
  const {projectedAreas,forceSource,propagation,...fields}=c;
  const f=record[16]?.forces;
  if(forceSource==='Spacecraft'&&!f)throw Error('Choose Mission forces or select a spacecraft with advanced forces.');
  return normalizeForces(forceSource==='Spacecraft'?f:{...fields,iau:true,inertialAxes:true});
}

// A sequence owns both the dynamics and the mass history. Never add its
// thrust a second time to a state that already includes the impulse.
export function sequenceRecord(record,settings,options={}){
  const spec=record[16];
  if(!spec?.sequence||!settings||settings.propagation==='Studio')return record;
  if(settings.propagation!=='Campaign')throw Error('Use Studio replay or Campaign for sequenced trajectories. Integrated hardware thrust requires a separate unsequenced orbit.');
  if(settings.projectedAreas)throw Error('Sequence campaigns require fixed areas. Turn off projected areas under Orbit.');
  if(options.stationkeeping||options.burnErrorPct||options.pointingErrorDeg||options.odPositionM||options.odVelocityMps)
    throw Error('Sequence commands are ideal. Turn off stationkeeping and campaign dispersions before using this timeline.');
  if(settings.forceSource==='Spacecraft')return record;
  if(settings.forceSource!=='Mission')throw Error('Choose Mission or Spacecraft forces.');
  // Re-resolve the original commands and all their event stops under the
  // requested force model on a private record. Keep the input plan intact.
  const copy=record.slice(),plan=normalizeSequence(spec.sequence,spec.forces);
  const {propagation,projectedAreas,forceSource,...fields}=settings;
  const forces=normalizeForces({...fields,massKg:plan.massKg,iau:true,inertialAxes:true});
  copy[16]={...spec,propagator:'advanced',forces};
  copy[16].provider=trajectoryProvider(copy[16]);
  return copy;
}

export function sequenceTimeline(record,mission,epoch,end,settings){
  const plan=normalizeSequence(record[16].sequence,record[16].forces);
  const first=mission.at(epoch),last=mission.at(end);
  if(!first||!last)throw Error('The full analysis interval must lie within the sequence trajectory.');
  const rows=mission.segments,atStart=rows.find(seg=>seg.start===epoch);
  // At an impulse the spacecraft state is post-burn. The flight budget at
  // the opening instant includes any impulse precisely at the left edge.
  const initialMassKg=atStart?.initialMassKg??first.massKg;
  const initialDeltaVMps=atStart?.initialDeltaVMps??first.deltaVMps;
  const commands=plan.segments.map(s=>({commandId:s.uid,name:s.name,type:s.type,
    frame:s.type==='coast'?'TEME':'RIC',definition:JSON.stringify(s)}));
  const stamp=ms=>{
    const whole=Math.floor(ms),us=Math.round((ms-whole)*1000);
    if(!us||us===1000)return new Date(whole+us/1000).toISOString();
    return new Date(whole).toISOString().slice(0,-1)+String(us).padStart(3,'0')+'Z';
  };
  const events=rows.map(s=>({
    eventId:s.uid+'#'+(s.occurrence??1),commandId:s.uid,occurrence:s.occurrence??1,name:s.name,type:s.type,
    window:s.end<epoch||s.start>end||s.end===epoch&&s.start<s.end||s.start===end&&s.start<s.end?'outside':
      s.start<epoch||s.end>end?'partial':'inside',
    startUtc:stamp(s.start),endUtc:stamp(s.end),
    startMs:s.start,endMs:s.end,tS:(s.start-epoch)/1000,stop:s.stop??'',stopIndex:s.stopIndex??null,
    commandFrame:s.type==='coast'?'TEME':'RIC',ricMps:s.ric??null,direction:s.direction??null,thrustN:s.thrustN??0,
    initialMassKg:s.initialMassKg,massKg:s.massKg,propellantKg:s.propellantKg,deltaVMps:s.deltaVMps,
    cumulativeDeltaVMps:s.cumulativeDeltaVMps,stateFrame:'TEME',positionKm:vec(s.state.position),velocityKms:vec(s.state.velocity)
  }));
  const campaign=settings?.propagation==='Campaign';
  const fidelity={
    mode:campaign?'Ideal sequence campaign':'Read-only Studio replay',
    trajectory:trajectoryProvider(record[16]),source:campaign&&settings.forceSource==='Mission'?'Commands resolved again under Mission forces':'Spacecraft trajectory',
    originUtc:new Date(record[2]).toISOString(),epochMs:epoch,endMs:end,
    timing:'Exact UTC milliseconds in startMs and endMs. Telemetry boundaries round up to integer milliseconds. Impulses at both window endpoints count.',
    mass:campaign?'Sequence drives hardware mass and propellant.':'Sequence and equipment budgets are independent.',
    actuation:'Ideal RIC thrust. The plant excludes thruster loads, steering, execution errors and thrust feedback. Attitude follows engineering modes.',
    initialMassKg,initialDeltaVMps,finalMassKg:last.massKg,propellantKg:last.propellantKg,
    deltaVMps:last.deltaVMps-initialDeltaVMps,impulseNs:(initialMassKg-last.massKg)*9.80665*plan.ispSeconds
  };
  return {commands,events,fidelity};
}
// Project a rectangular bus and the two-sided panel onto wind and Sun.
export function flightAreas(c,s,axes,panel){
  const {widthM:x,depthM:y,heightM:z}=c.geometry;
  const angle=s.sunAngleDeg*R;
  const sun=s.axes[0].map((_,i)=>s.sunProjection*(Math.sin(angle)*s.axes[0][i]+Math.cos(angle)*s.axes[2][i])+s.sunCross*s.axes[1][i]);
  function project(u){
    if(!norm(u))return 0;
    const b=axes.map(a=>dot(a,u)/norm(u));
    return Math.abs(b[0])*y*z+Math.abs(b[1])*x*z+Math.abs(b[2])*x*y+c.panel.areaM2*Math.abs(dot(panel.normal,b));
  }
  return {dragAreaM2:project(s.velocity),srpAreaM2:project(sun)};
}
export function campaignSettings(){
  return {exactIgnition:true,stationkeeping:false,checkEveryS:21600,deadbandM:1000,settlingS:43200,maxCorrectionMps:.25,
    burnErrorPct:0,pointingErrorDeg:0,odPositionM:0,odVelocityMps:0,seed:7031};
}
// Counter-based noise keeps a burn's dispersion constant across clock,
// telemetry and scheduler boundaries. A resumed run uses the same draws.
function gaussian(seed,step,channel){
  let s=(seed+Math.imul(step,0x9e3779b1)+Math.imul(channel,0x85ebca6b))>>>0;
  function uniform(){
    let a=s=(s+0x6d2b79f5)>>>0;
    a=Math.imul(a^(a>>>15),a|1);
    a^=a+Math.imul(a^(a>>>7),a|61);
    return (((a^(a>>>14))>>>0)+0.5)/4294967296;
  }
  return Math.sqrt(-2*Math.log(uniform()))*Math.cos(2*Math.PI*uniform());
}
function guidance(options,ref,restore){
  const c={...campaignSettings(),...options};
  const {stationkeeping,checkEveryS,settlingS,maxCorrectionMps,deadbandM,burnErrorPct,pointingErrorDeg,odPositionM,odVelocityMps,seed}=c;
  if(typeof c.exactIgnition!=='boolean')throw Error('Select whether to integrate exactly to ignition.');
  if(typeof stationkeeping!=='boolean'||!Number.isSafeInteger(seed)||![checkEveryS,settlingS,maxCorrectionMps,deadbandM,burnErrorPct,
      pointingErrorDeg,odPositionM,odVelocityMps].every(x=>Number.isFinite(x)&&x>=0)||checkEveryS<.001||settlingS<=0||maxCorrectionMps<=0)
    throw Error('Check campaign control interval, settling time, maneuver cap, error levels and integer seed.');
  const data=restore??{check:0,corrections:0,burns:0,until:0,axis:'',burnEnd:null,lastAxis:'',lastAuto:false,
    executedDeltaVMps:0,stationkeepingDeltaVMps:0,auto:false};
  const metrics=()=>({stationkeepingCommands:data.corrections,stationkeepingDeltaVMps:data.stationkeepingDeltaVMps,
    executedDeltaVMps:data.executedDeltaVMps});
  function control(t,s,massKg,thrustN){
    data.auto=false;
    if(!stationkeeping||!(thrustN>0))return;
    const k=Math.floor(t/checkEveryS);
    if(k>data.check&&t>=data.until){
      data.check=k;
      const target=ref(s.ms),axes=basis(target.p,target.v);
      const estimate=(initial,sigma,idx)=>axes.reduce((a,u,i)=>add(a,u,sigma/1000*gaussian(seed,k,idx+i)),initial);
      const p=estimate(s.p,odPositionM,1),v=estimate(s.vel,odVelocityMps,4);
      const sma=(p,v)=>1/(2/norm(p)-dot(v,v)/EARTH_MU);
      const a=sma(target.p,target.v),n=Math.sqrt(EARTH_MU/a**3);
      if(!Number.isFinite(n)||!(sma(p,v)>0))throw Error('Campaign stationkeeping requires a bound, near-circular reference orbit.');
      // First-order near-circular along-track controller. A prograde dv
      // decreases mean relative along-track speed by approximately 3 dv.
      const phaseM=1000*a*Math.atan2(dot(p,axes[0]),dot(p,axes[2]));
      const drift=-1500*n*(sma(p,v)-a);
      const error=phaseM+settlingS*drift;
      if(Math.abs(error)>deadbandM){
        const deltaV=Math.min(maxCorrectionMps,Math.abs(error)/(3*settlingS));
        const durationMs=Math.floor(1000*deltaV*massKg/thrustN);
        if(durationMs>0){
          data.axis=error>0?'forward':'retrograde';
          data.until=(Math.round(1000*t)+durationMs)/1000;
          data.corrections++;
        }
      }
    }
    if(data.until>t){
      data.auto=true;
      return {auto:true,axis:data.axis,durationS:data.until-t};
    }
  }
  function execution(ms,end,axis,dv){
    const auto=data.auto;
    data.auto=false;
    if(!dv)return null;
    if(ms!==data.burnEnd||axis!==data.lastAxis||auto!==data.lastAuto)data.burns++;
    data.lastAxis=axis;data.lastAuto=auto;data.burnEnd=end;
    const k=data.burns,factor=Math.max(0,1+.01*burnErrorPct*gaussian(seed,k,7));
    data.executedDeltaVMps+=dv*factor;
    if(auto)data.stationkeepingDeltaVMps+=dv*factor;
    const q=pointingErrorDeg*R*gaussian(seed,k,8),r=pointingErrorDeg*R*gaussian(seed,k,9);
    const angle=Math.hypot(q,r);
    return dir=>{
      if(!angle||!norm(dir))return mul(dir,factor);
      const x=unit(dir),y=unit(cross(x,Math.abs(x[2])<.9?[0,0,1]:[1,0,0])),z=cross(x,y);
      return mul(add(mul(x,Math.cos(angle)),add(mul(y,q),z,r),Math.sin(angle)/angle),factor*norm(dir));
    };
  }
  return {data,control,metrics,execution};
}
export function flight(record,lib,restore,settings,options={}){
  const execution=sequenceRecord(record,settings,options);
  const sat=satelliteRecord(execution,lib),full=sat.mission?null:resolveForces(record,settings),forces=full??execution[16]?.forces;
  let r=restore?.r??[0,0,0],v=restore?.v??[0,0,0],cached;
  const campaign=!sat.mission&&settings?.propagation==='Campaign';
  let planned,coast,anchor=restore?.anchor;
  if(campaign){
    const {epoch,massKg}=options;
    if(!Number.isSafeInteger(epoch)||!(massKg>0))throw Error('Specify the campaign epoch and initial wet mass.');
    const initial=stateAt(sat,epoch,lib);
    if(!initial)throw Error('The campaign epoch is outside the spacecraft trajectory.');
    planned=advancedTrajectory(initial,epoch,{...full,massKg});
  }
  function reference(ms){
    if(cached?.ms===ms)return cached;
    const x=planned?planned(ms):stateAt(sat,ms,lib);
    if(!x?.position||!x?.velocity)throw Error('Trajectory unavailable at '+new Date(ms).toISOString()+'. Shorten the analysis window or extend the source trajectory.');
    return cached={ms,p:vec(x.position),v:vec(x.velocity)};
  }
  const guide=campaign?guidance(options,reference,restore?.guidance):null;
  function sample(ms,r,v){
      const a=reference(ms),p=add(a.p,r),vel=add(a.v,v),u=sub(vec(geometricSun(ms)),p);
      const sunlight=sunlightFraction(...p,...u),b=basis(p,vel),sx=dot(u,b[0]),sz=dot(u,b[2]);
      const ef=preciseEarthFixed({position:xyz(p),velocity:xyz(vel)},ms,forces);
      const position=mul(vec(ef.position),1000),velocity=mul(vec(ef.velocity),1000);
      const axes=b.map(d=>vec(preciseEarthFixed({position:xyz(d)},ms,forces).position));
      return {position,velocity,axes,sunlight,altitudeKm:norm(p)-6378.137,speedMps:1000*norm(vel),sunProjection:Math.hypot(sx,sz)/norm(u),
        sunAngleDeg:Math.atan2(sx,sz)/R,sunCross:dot(u,b[1])/norm(u),offsetM:1000*norm(r),p,vel,b,ms};
  }
  const zero=[0,0,0];
  return {
    ...(sat.mission?{
      sequence:sat.mission,
      timeline:(epoch,end)=>sequenceTimeline(execution,sat.mission,epoch,end,settings),
      plan:{at:ms=>sample(ms,zero,zero)}
    }:{}),
    ...(campaign?{plan:{at:ms=>sample(ms,zero,zero)},control:guide.control,metrics:guide.metrics}:{}),
    snapshot:()=>campaign?{r,v,anchor,guidance:{...guide.data}}:{r,v},
    at:ms=>sample(ms,r,v),
    advance(state,dt,dv,axis,pitch,bodyX,vehicle){
      if(sat.mission&&dv)throw Error('Additional thrust would duplicate the sequence. Use a single maneuver definition.');
      if(full){
        const mass=vehicle.massKg,end=state.ms+Math.round(dt*1000);
        const perturb=guide?.execution(state.ms,end,axis,dv);
        // A campaign uses a fixed effective drag and radiation area for
        // both the flown trajectory and the uncommanded request plan.
        // Reuse the adaptive solution and interpolate at subsystem events.
        if(campaign&&!dv){
          if(!anchor)return;
          coast??=advancedTrajectory(anchor.state,anchor.ms,{...full,massKg:anchor.massKg});
          const y=coast(end),ref=reference(end);
          if(!y)throw Error('Campaign trajectory unavailable at '+new Date(end).toISOString()+'. Check altitude and force table dates.');
          r=sub(vec(y.position),ref.p);v=sub(vec(y.velocity),ref.v);return;
        }
        const params={...full,massKg:mass,...(!campaign&&settings.projectedAreas?vehicle.areas:{})};
        // Restart DOP853 on actual flight boundaries. Keep direction fixed in the
        // mean attitude of the interval and vary mass continuously during a burn.
        const act={seconds:(end-state.ms)/1000,mass:ms=>mass+(vehicle.endMassKg-mass)*Math.max(0,Math.min(1,(ms-state.ms)/(end-state.ms))),
          apply:(y,out,m)=>{
            if(!dv)return;
            const b=basis(y.slice(0,3),y.slice(3,6)),dir=axis==='normal'?b[1]:axis==='radial'?b[2]:axis==='retrograde'?mul(b[0],-1):
              axis==='body X'?(bodyX??pitchAxes(b,pitch)[0]):b[0];
            const applied=perturb?perturb(dir):dir;
            for(let i=0;i<3;i++)out[i+3]+=applied[i]*vehicle.thrustN/(1000*m);
          }};
        let initial={position:xyz(state.p),velocity:xyz(state.vel)};
        // New campaign definitions opt in. Old projects without the field
        // retain the dense-output start state used by archived studies.
        if(campaign&&dv&&options.exactIgnition===true){
          if(anchor?.ms===state.ms)initial=anchor.state;
          else{
            const approach=anchor?(coast??=advancedTrajectory(anchor.state,anchor.ms,{...full,massKg:anchor.massKg})):planned;
            initial=approach(state.ms,{endpoint:true});
            if(!initial)throw Error('Cannot integrate to ignition at '+new Date(state.ms).toISOString()+'.');
          }
        }
        const y=advancedTrajectory(initial,state.ms,params,act)(end);
        if(!y)throw Error('Integrated orbit unavailable at '+new Date(end).toISOString()+'. Check altitude and force table dates.');
        if(campaign){anchor={state:y,ms:end,massKg:vehicle.endMassKg};coast=null;}
        const ref=reference(end);
        r=sub(vec(y.position),ref.p);v=sub(vec(y.velocity),ref.v);return;
      }
      if(!dv&&!norm(r)&&!norm(v))return;
      const b=state.b,dir=axis==='retrograde'?mul(b[0],-1):axis==='normal'?b[1]:
        axis==='radial'?b[2]:axis==='body X'?(bodyX??pitchAxes(b,pitch)[0]):b[0];
      const n=Math.ceil(dt/20);
      const acceleration=mul(dir,dv/1000/dt);
      let ref=reference(state.ms);
      for(let j=1;j<=n;j++){
        const next=reference(state.ms+Math.round(1000*j*dt/n)),h=(next.ms-ref.ms)/1000;
        // Cubic Hermite gives a continuous midpoint even when it falls
        // between two millisecond ephemeris epochs. Only integrate the
        // perturbation from the orbit, retaining the Studio reference.
        const mid=ref.p.map((x,i)=>(x+next.p[i])*.5+h*(ref.v[i]-next.v[i])/8);
        const a1=add(difference(ref.p,r),acceleration);
        const v2=add(v,a1,h/2),a2=add(difference(mid,add(r,v,h/2)),acceleration);
        const v3=add(v,a2,h/2),a3=add(difference(mid,add(r,v2,h/2)),acceleration);
        const v4=add(v,a3,h),a4=add(difference(next.p,add(r,v3,h)),acceleration);
        r=r.map((x,i)=>x+h*(v[i]+2*(v2[i]+v3[i])+v4[i])/6);
        v=v.map((x,i)=>x+h*(a1[i]+2*(a2[i]+a3[i])+a4[i])/6);
        ref=next;
      }
    }
  };
}
