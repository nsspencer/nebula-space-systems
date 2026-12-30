import {attitudeTable} from './attitude-history.mjs';
import {rotationSampler,torqueSteps} from './free-spin.mjs';

const triple=description=>({type:'array',minItems:3,maxItems:3,items:{type:'number'},description});
export const rideMotionSchema={type:'object',additionalProperties:false,required:['mode'],
  description:'Ride model display only. Auto respects guidance. Tumble uses principal model axes X Y Z. Measured arcs override only within their time span.',
  properties:{
    mode:{type:'string',enum:['auto','mission','tumble','measured']},
    epoch:{type:'integer',minimum:-8640000000000000,maximum:8640000000000000,description:'Initial UTC milliseconds. Defaults to 2026-01-01 UTC.'},
    quaternion:{...triple('Model to TEME unit quaternion [x,y,z,w].'),minItems:4,maxItems:4},
    rateDegS:triple('Initial body rates, degrees/s. Set one component for principal-axis spin.'),
    inertiaKgM2:triple('Principal moments of inertia in kg m². Positive and satisfying triangle inequalities.'),
    torqueNm:triple('Constant applied body torque in N m from epoch for durationSec.'),
    durationSec:{type:'number',minimum:0,description:'Finite pulse duration. Torque-free before and after.'},
    csv:{type:'string',description:'Measured model-to-TEME quaternions. CSV utc,qx,qy,qz,qw or elapsed_s,qx,qy,qz,qw.'}
  }};
const rad=Math.PI/180,epoch=Date.UTC(2026,0,1);
export function validateMotion(s){
  const check=(ok,why)=>{if(!ok)throw Error(why)};
  const props=rideMotionSchema.properties;
  check(s&&Object.hasOwn(s,'mode')&&props.mode.enum.includes(s.mode),'Choose a ride motion mode.');
  const allowed=s.mode==='tumble'?['epoch','rateDegS','inertiaKgM2','quaternion','torqueNm','durationSec']:s.mode==='measured'?['epoch','csv']:[];
  for(const [k,v] of Object.entries(s)){
    if(k==='mode')continue;
    check(allowed.includes(k),'Unexpected '+k+' for '+s.mode+' motion.');
    if(props[k].type==='array')check(Array.isArray(v)&&v.length===props[k].minItems&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e15),'Check '+k+' components.');
  }
  if('epoch'in s)check(Number.isSafeInteger(s.epoch)&&Math.abs(s.epoch)<=8.64e15,'Use a valid UTC epoch.');
  if(s.mode==='measured'){
    check(typeof s.csv==='string'&&s.csv.length<=1024*1024,'Use an attitude CSV up to 1 MiB for a ride. Use a Studio attitude history for larger arcs.');
    check(!s.csv.split(/\r?\n/).some(l=>!l.trim().startsWith('#')&&l.split(',').length>5),'Supply only time and four quaternion components.');
    const table=attitudeTable(s.csv,s.epoch??epoch);
    check(table.rows.every(r=>Number.isSafeInteger(r.t)&&Math.abs(r.t)<=8.64e15),'Measured arc outside UTC range.');
    return table;
  }
  if(s.mode!=='tumble')return;
  if(s.quaternion)check(Math.abs(Math.hypot(...s.quaternion)-1)<.005,'Use a unit quaternion in x, y, z, w order.');
  const J=s.inertiaKgM2;
  if(J)check(Math.min(...J)>=1e-15&&Math.max(...J)/Math.min(...J)<=1e9&&2*Math.max(...J)<=J[0]+J[1]+J[2]+1e-12*Math.max(...J),
    'Use positive, well-conditioned moments. No moment can exceed the sum of the other two.');
  if('durationSec'in s)check(Number.isFinite(s.durationSec)&&s.durationSec>=0,'Check pulse duration.');
  if(s.torqueNm?.some(x=>x!==0)){
    check(J&&s.rateDegS&&s.durationSec>0,'Specify inertia, rates and a positive duration when applying torque.');
    torqueSteps(J,s.rateDegS.map(v=>v*rad),s.torqueNm,s.durationSec);
  }
}

export function motionClass(record,status){
  const [id,name]=record,type=record[12];
  if(type==='debris'||/\b(DEB|DEBRIS|FRAGMENT)\b/i.test(name))return 'fragment';
  if(type==='rocket-body'||/\b(R\/B|AKM|RB\/)\b/i.test(name))return 'stage';
  if(!record[16]&&(status==='-'||(!['+','P','S','B','X'].includes(status)&&String(id)==='27386'&&/^ENVISAT\b/i.test(name))))return 'defunct';
  return 'controlled';
}

// Only evaluated for a loaded close-up model. Fixed epoch and catalog seed,
// independent of the current TLE, wall clock, navigation order and frame rate.
export function motionDefaults(id,kind,size){
  let bits=2166136261;
  for(const c of String(id))bits=Math.imul(bits^c.charCodeAt(0),16777619);
  function random(){bits^=bits<<13;bits^=bits>>>17;bits^=bits<<5;return (bits>>>0)/4294967296}
  const u=random(),a=random()*Math.PI*2,b=random()*Math.PI*2;
  const quaternion=[Math.sqrt(1-u)*Math.sin(a),Math.sqrt(1-u)*Math.cos(a),Math.sqrt(u)*Math.sin(b),Math.sqrt(u)*Math.cos(b)];
  const stage=kind==='stage',small=kind==='fragment';
  const mass=small?2:stage?2000:1000;
  const longest=Math.max(...size)||1;
  const squares=size.map(d=>Math.max(d,longest*.015)**2);
  const inertiaKgM2=squares.map((_,i)=>mass*(squares[(i+1)%3]+squares[(i+2)%3])/12);
  const axis=size.indexOf(longest),direction=[random()-.5,random()-.5,random()-.5];
  if(stage){
    const major=random()<.48?axis:(axis+1)%3;
    direction[major]=(random()<.5?-1:1)*2.5;
  }
  const speed=small?6*8**random():stage?0.45*12**random():0.18*15**random();
  const rateDegS=direction.map(v=>v*speed/Math.hypot(...direction));
  return {mode:'tumble',epoch,quaternion,rateDegS,inertiaKgM2,torqueNm:[0,0,0],durationSec:0};
}

export function createRideMotion(record,status,size,spec={mode:'auto'}){
  const measured=validateMotion(spec),kind=motionClass(record,status);
  const defaults=motionDefaults(record[0],kind,size);
  const estimated=spec.mode==='auto'&&kind!=='controlled';
  const input=spec.mode==='tumble'?{...defaults,...spec}:defaults;
  const {quaternion:q,rateDegS,inertiaKgM2,torqueNm,durationSec}=input;
  const norm=Math.hypot(...q);
  const spin=estimated||spec.mode==='tumble'?rotationSampler(inertiaKgM2,q.map(x=>x/norm),rateDegS.map(x=>x*rad),torqueNm,durationSec):null;
  const title={fragment:'Debris',stage:'Rocket body',defunct:'Nonoperational payload',controlled:'Spacecraft'}[kind];
  let source='mission',pose=null;
  function sample(time,guided=false){
    pose=measured?.at(time)?.q??(spin&&(!guided||!estimated)?spin((time-input.epoch)/1000):null);
    source=pose?(measured?'measured':estimated?'estimated':'custom'):measured?'outside arc':'mission';
    return pose;
  }
  function info(){
    return {kind,title,mode:spec.mode,source,quaternion:pose,
      ...(measured?{start:measured.rows[0].t,end:measured.rows.at(-1).t,samples:measured.rows.length}:{initial:input})};
  }
  return {sample,info,defaults,spec,get source(){return source}};
}
