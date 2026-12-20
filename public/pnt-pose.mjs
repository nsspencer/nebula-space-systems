// A PNT mount uses a right-handed deck frame. Its LVLH axes are forward,
// orbit normal, zenith. Studio payloads use forward, opposite normal, nadir.
import {movingStation,routeBreaks} from './geography.mjs';
import {RAD,add,sub,scale,cross,dot,norm,unit,rotate,compose,resolve,attitudeAxes} from './component-math.mjs';
import {parseAttitude,quaternionAxes,slerp} from './attitude-history.mjs';
import {profileAt} from './mission-sequence.mjs';
import {geometricSun,satelliteRecord,busPointing,stateAt} from './astro.mjs';
import {preciseEarthFixed,dateAxes,temeRateVelocity} from './forces.mjs';
import {trajectoryBounds} from './trajectory.mjs';
import {gnssLocalFrame} from './pnt-gnss.mjs';

export const poseDefaults=Object.freeze({
  mode:'studio',yawDeg:0,pitchDeg:0,rollDeg:0,rateXDegS:0,rateYDegS:0,rateZDegS:0,csv:''
});
const modes=['studio','lvlh','solar','inertial','local','tumble','file','systems'];
const basis=[[1,0,0],[0,1,0],[0,0,1]],zero=[0,0,0];
const xyz=({x,y,z})=>[x,y,z],vector=([x,y,z])=>({x,y,z});
const change=(axes,frame)=>axes.map(axis=>compose(frame,axis));
const deck=([x,y,z])=>[x,scale(y,-1),scale(z,-1)];
const check=(ok,message)=>{if(!ok)throw RangeError(message);};

function settings(raw={}){
  check(raw&&typeof raw==='object'&&!Array.isArray(raw),'Check the receiver attitude settings.');
  const c={...poseDefaults};
  for(const key of Object.keys(c)){
    if(raw[key]!==undefined)c[key]=raw[key];
    if(typeof poseDefaults[key]!=='number')continue;
    const limit=key.startsWith('rate')?3600:360;
    check(Number.isFinite(c[key])&&Math.abs(c[key])<=limit,'Check receiver attitude '+key+' (±'+limit+').');
  }
  check(modes.includes(c.mode),'Choose a receiver attitude mode.');
  check(typeof c.csv==='string'&&c.csv.length<=4000000,'Choose an attitude CSV up to 4 MB.');
  const table=c.mode==='file'||c.mode==='systems'?parseAttitude(c.csv):null;
  return {c,table};
}
export function normalizePose(raw){return settings(raw).c;}

// Transform both an axis and its time derivative. The frame term includes
// sidereal rotation and the same optional pole / UT1 inputs as readPlatform.
function earthFixed(time,forces,axes,rates){
  const values=axes.map((v,i)=>preciseEarthFixed({position:vector(v),velocity:vector(rates?.[i]??zero)},time,forces));
  return {axes:values.map(v=>xyz(v.position)),rates:values.map(v=>xyz(v.velocity))};
}
function orbitalAxes(position,velocity,frame,time,forces){
  // Recover the inertial track in ECEF axes, removing the frame velocity.
  const r=resolve(frame.axes,position);
  let track=sub(velocity,compose(frame.rates,r));
  if(forces?.inertialAxes&&forces.iau)track=sub(track,compose(frame.axes,temeRateVelocity(time,vector(r))));
  const axes=attitudeAxes(position,track);
  check(axes,'LVLH requires a nonzero orbit normal. Choose a different receiver attitude.');
  return axes;
}
function localAxes(position){
  const {east,north,up}=gnssLocalFrame(position);
  return [east,north,up];
}

// The active relative rotation is b * conjugate(a). Its shortest-arc rate
// is constant in TEME throughout this interval, including very short arcs.
function playback(rows,t,start,forces,systems){
  // Reverse the study grid's ms → seconds conversion at exact CSV knots.
  if(Math.abs(t-Math.round(t))<=Number.EPSILON*Math.abs(t))t=Math.round(t);
  const time=start+t;
  if(t<rows[0].t||t>rows.at(-1).t)
    throw RangeError('Attitude CSV must cover the receiver run. No data at '+new Date(time).toISOString()+'.');
  let lo=0,hi=rows.length-1;
  while(hi-lo>1){const mid=(lo+hi)>>>1;if(rows[mid].t<=t)lo=mid;else hi=mid;}
  const a=rows[lo],b=rows[hi],dt=b.t-a.t;
  const raw=quaternionAxes(slerp(a.q,b.q,(t-a.t)/dt)),axes=systems?deck(raw):raw;
  const u=a.q.slice(0,3),v=b.q.slice(0,3),w=dot(u,v)+a.q[3]*b.q[3];
  const delta=add(sub(scale(v,a.q[3]),scale(u,b.q[3])),cross(u,v)),s=norm(delta);
  const omega=s?scale(delta,(w<0?-1:1)*2000*Math.atan2(s,Math.abs(w))/(s*dt)):zero;
  return earthFixed(time,forces,axes,axes.map(axis=>cross(omega,axis)));
}

// Hold the initial axes in J2000. A constant angular velocity in body
// coordinates acts on the right, after the fixed mounting biases.
function inertial(initial,epoch,forces,bias,c){
  const frame=earthFixed(epoch,forces,basis),dated=dateAxes(epoch);
  const frozen=change(bias,initial).map(axis=>resolve(dated,resolve(frame.axes,axis)));
  const omega=c.mode==='tumble'?scale([c.rateXDegS,c.rateYDegS,c.rateZDegS],RAD):zero;
  const speed=norm(omega),axis=unit(omega);
  return (time,t)=>{
    const motion=axis?basis.map(v=>rotate(v,axis,(speed*t/RAD)%360)):basis;
    const axes=change(change(motion,frozen),dateAxes(time));
    const spin=compose(axes,omega);
    const rates=axes.map(v=>add(cross(spin,v),temeRateVelocity(time,vector(v))));
    return earthFixed(time,forces,axes,rates);
  };
}

// Find the uninterrupted arc containing the query. Use the outgoing arc
// at a waypoint or attitude change and the incoming arc at a final sample.
function arcBounds(breaks,time){
  let lo=0,hi=breaks.length-1;
  while(hi-lo>1){const mid=(lo+hi)>>>1;if(breaks[mid]<=time)lo=mid;else hi=mid;}
  return [breaks[lo],breaks[hi]];
}
function differentiate(sample,t,axes,bounds,start){
  const [left,right]=bounds;
  const at=dt=>{
    const time=start+1000*(t+dt);
    return time>=left&&time<right?sample(t+dt)?.axes:null;
  };
  // Center when possible, otherwise use a three-point one-sided stencil.
  // Project the differences onto a single rigid-body angular velocity.
  for(let h=.0625;h>=.00001;h/=2){
    const a=at(-h),b=at(h);
    if(!a&&!b)continue;
    const dt=b?h:-h,next=b??a,other=a&&b?a:at(2*dt);
    if(!other)continue;
    const omega=axes.reduce((w,v,i)=>{
      const diff=a&&b?sub(next[i],other[i]):sub(scale(sub(next[i],v),4),sub(other[i],v));
      return add(w,cross(v,diff));
    },zero);
    const rate=scale(omega,1/(4*dt));
    return axes.map(v=>cross(rate,v));
  }
  throw RangeError('Insufficient trajectory data to evaluate the antenna velocity at +'+t+' s.');
}

// start is UTC milliseconds, read(t) receives study seconds and returns the
// platform ECEF position (m) and velocity (m/s). Returned columns are
// simultaneous ECEF body axes and their derivatives per second.
export function makePoseReader({object,start,lib,read,pose}){
  const {c,table}=settings(pose),record=object.record,spec=record?.[16],forces=spec?.forces;
  const bias=basis.map(v=>rotate(rotate(rotate(v,basis[0],c.rollDeg),basis[1],c.pitchDeg),basis[2],c.yawDeg));
  const biased=({axes,rates},mode)=>({axes:change(bias,axes),rates:change(bias,rates),mode});
  if(table){
    // Keep interpolation offsets small even for sub-millisecond evaluations.
    if(table.absolute)for(const row of table.rows)row.t-=start;
    return t=>biased(playback(table.rows,t*1000,start,forces,c.mode==='systems'),c.mode);
  }

  const mission=spec?.sequence?(read.orbit??satelliteRecord(record,lib)).mission:null;
  const scheduled=c.mode==='studio'&&(spec&&read.orbit||mission||spec?.attitudeProgram||spec?.attitude==='solar'&&spec.solarReference&&spec.solarReference!=='geometric'||spec?.busRateDegS||spec?.busAcceleration||
    spec?.attitude&&!['auto','inertial','solar','lvlh'].includes(spec.attitude));
  const bus=scheduled&&(read.orbit??satelliteRecord(record,lib));
  let mode=c.mode==='studio'?(['inertial','solar'].includes(spec?.attitude)?spec.attitude:'lvlh'):c.mode;
  if(!record&&mode==='lvlh')mode='local';
  const route=object.point?.geometry?.kind==='route'?object.point.geometry.vertices:null;
  const bounds=trajectoryBounds(record);
  const knots=mission?.boundaries()??
    (spec?.kind==='ephemeris'?spec.samples.map(r=>r[0]):[]);
  const breaks=route?routeBreaks(object.point.geometry):[bounds.analysisStart,
    ...knots.filter(t=>t>bounds.analysisStart&&t<bounds.end),bounds.end];
  function sample(t,follow=scheduled){
    const time=start+t*1000;
    if(route&&c.mode==='studio'&&object.point.geometry.attitude?.length){
      const sample=movingStation(object.point,time,lib);
      if(!sample?.body)return null;
      const [forward,right,down]=sample.body;
      return {mode:'route',axes:[right,forward,down.map(v=>-v)]};
    }
    const explicit=spec&&read.orbit&&['lvlh','solar'].includes(c.mode);
    if(follow||explicit){
      const state=explicit&&stateAt(read.orbit,time,lib);
      const goal=explicit?state?.velocity&&profileAt(c.mode,time,state,geometricSun,spec.forces,undefined,spec):busPointing(bus,time,lib);
      if(!goal)return null;
      const body=deck(attitudeAxes(goal.primary,goal.reference));
      if(goal.attitude==='inertial'&&!goal.realized){
        const rates=body.map(v=>temeRateVelocity(time,vector(v)));
        return {mode:goal.attitude,...earthFixed(time,forces,body,rates)};
      }
      return {mode:goal.attitude,segment:goal.segment,axes:earthFixed(time,forces,body).axes};
    }
    const state=read(t);
    if(!state)return null;
    const {position,velocity}=state;
    if(mode==='local')return {mode,axes:localAxes(position)};
    const frame=earthFixed(time,forces,basis);
    const axes=record?orbitalAxes(position,velocity,frame,time,forces):localAxes(position);
    if(mode!=='solar')return {mode,axes};
    const sun=scale(compose(frame.axes,xyz(geometricSun(time,lib))),1000);
    const z=unit(sub(position,sun));
    const x=norm(cross(z,axes[0]))>1e-8?axes[0]:axes[1];
    return {mode,axes:attitudeAxes(z,x)};
  }
  if(!scheduled&&(mode==='inertial'||mode==='tumble')){
    const epoch=c.mode==='studio'?Math.max(record[2],bounds.analysisStart):start;
    const initial=sample((epoch-start)/1000);
    check(initial,'Missing trajectory at the inertial attitude epoch.');
    const held=inertial(initial.axes,epoch,forces,bias,c);
    return t=>({...held(start+t*1000,t),mode});
  }
  return t=>{
    const value=sample(t);
    check(value,'Missing receiver attitude at +'+t+' s.');
    const {axes}=value,time=start+1000*t;
    // The very last command can expire exactly at the trajectory stop.
    // Differentiate the resumed spacecraft law over the incoming orbit.
    const terminal=scheduled&&!spec?.attitudeProgram&&!spec?.busRateDegS&&!spec?.busAcceleration&&time===bounds.end&&time===mission?.end;
    const nearby=terminal?s=>sample(s,false):s=>{
      const neighbor=sample(s);
      return neighbor?.segment===value.segment?neighbor:null;
    };
    const rates=value.rates??(mode==='local'&&!record&&!route?[zero,zero,zero]:
      differentiate(nearby,t,axes,arcBounds(breaks,time),start));
    return biased({axes,rates},value.mode);
  };
}
