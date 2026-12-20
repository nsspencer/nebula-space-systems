import {bodies,orbitAt,ephemerisAt,lunarAxes} from './body-services.mjs';
import {asTeme,fromTeme,scaleFromUtc} from './orbit-exchange.mjs';
import {frameBasis} from './studio-frames.mjs';
import {compose,resolve,sub} from './component-math.mjs';
import {normalizeForces} from './forces.mjs';
import {zonalTrajectory} from './zonal.mjs';
import {localSha256} from './local-sha256.mjs';
import {studyRun} from './run-manifest.mjs';

const stamp=s=>Date.parse(s+'Z');
const xyz=([x,y,z])=>({x,y,z});
const km=v=>v.map(x=>x/1000);
const meters=v=>v.map(x=>x*1000);
const digest=text=>localSha256(new TextEncoder().encode(text));
export function compareGmat(text,eop,policy,override={},frameOverride={}){
  const hash=digest(text);
  const eopDigest=digest(JSON.stringify(eop));
  if(eopDigest!==policy.eopDigest)throw Error('Unexpected EOP or Orekit reference digest.');
  if(hash!==policy.sha256)throw Error('Unexpected GMAT fixture digest. Check the input bytes.');
  const ref=JSON.parse(text),limits={...policy.limits,...override},rows=[];
  const frameLimits={...policy.orekitFrameLimits,...frameOverride};
  for(const [group,defaults] of [[limits,policy.limits],[frameLimits,policy.orekitFrameLimits]])
  for(const key of Object.keys(group))if(!Object.hasOwn(defaults,key)||!Number.isFinite(group[key])||group[key]<0)
    throw Error('Choose finite nonnegative budgets.');
  const record=(model,index,t,dt,metric,unit,delta,limit=null)=>{
    if(!delta.every(Number.isFinite))throw Error('Invalid comparison for '+model);
    const error=Math.hypot(...delta);
    rows.push({model,index,t,dt,metric,unit,delta,error,limit,pass:limit==null?null:error<=limit});
  };
  function state(model,index,t,dt,calc,truth,gate=false){
    const delta=calc.map((x,k)=>x-truth[k]);
    record(model,index,t,dt,'Position','m',delta.slice(0,3),gate?limits.positionM:null);
    record(model,index,t,dt,'Velocity','m/s',delta.slice(3),gate?limits.velocityMps:null);
  }
  for(const [i,r] of ref.kepler.entries()){
    const [a,e,inc,node,peri,mean]=r.coe0,deg=180/Math.PI,t=stamp(r.epoch_utc);
    const orbit={axisKm:a/1000,eccentricity:e,inclinationDeg:inc*deg,nodeDeg:node*deg,periDeg:peri*deg,meanDeg:mean*deg};
    const native=bodies[r.body.toLowerCase()];
    for(const row of [{dt:0,cart:r.cart0},...r.propagated]){
      const {dt,cart}=row,s=Math.round(dt);
      // Keep the fractional epoch in the elements. Rounding a GMAT output
      // timestamp to integer UTC milliseconds alone can shift it by metres.
      for(const matched of [true,false]){
        const body=matched?{...native,muKm3s2:r.gm/1e9}:native;
        const sample=orbitAt({...orbit,epochOffsetS:s-dt},t,t+s*1000,body);
        state(r.body+(matched?' matched GM':' default GM'),i+1,t,dt,meters([...sample.position,...sample.velocity]),cart,matched);
      }
    }
  }
  for(const [i,r] of ref.time_scales.entries()){
    const t=stamp(r.epoch_utc),tai=scaleFromUtc(t,'TAI');
    for(const [metric,value] of [['TAI − UTC',(tai-t)/1000-r.tai_minus_utc],['TT − TAI',(scaleFromUtc(t,'TT')-tai)/1000-r.tt_minus_tai]])
      record('Time',i+1,t,0,metric,'s',[value],limits.offsetS);
  }
  for(const [i,r] of ref.frames.entries()){
    const t=stamp(r.epoch_utc),day=Math.floor(t/86400000)+40587;
    if(!eop.tables[day])throw Error('No Earth orientation data for MJD '+day+'.');
    const forces=normalizeForces({eop:eop.tables[day],iau:true});
    const teme=asTeme([t,...km([...r.r_gcrf,...r.v_gcrf])],'GCRF',forces);
    if(eop.frames[i].epoch!==r.epoch_utc)throw Error('Unexpected reference epoch.');
    const matched=normalizeForces({eop:eop.observed[day],iau:true});
    const input=asTeme([t,...km([...r.r_gcrf,...r.v_gcrf])],'GCRF',matched);
    for(const axes of ['EME2000','ITRF']){
      const key=axes.toLowerCase();
      state('GCRF → '+axes,i+1,t,0,meters(fromTeme(teme,axes,forces).slice(1)),[...r['r_'+key],...r['v_'+key]]);
      const pv=meters(fromTeme(input,axes,matched).slice(1)),expected=eop.frames[i][axes];
      const offset=sub(pv.slice(0,3),expected.slice(0,3)),model='Orekit → '+axes;
      record(model,i+1,t,0,'Position','m',offset);
      record(model,i+1,t,0,'Angular equivalent','mas',offset.map(x=>x*648000000/Math.PI/Math.hypot(...r.r_gcrf)),frameLimits.rotationMas);
      record(model,i+1,t,0,'Velocity','m/s',sub(pv.slice(3),expected.slice(3)),frameLimits.velocityMps);
    }
  }
  for(const [i,r] of ref.moon_frames.entries()){
    const t=stamp(r.epoch_utc),{moon,tt}=ephemerisAt(t);
    const centered=sub(r.r_gcrf,meters(moon));
    record('Lunar origin',i+1,t,0,'Position','m',sub(centered,r.r_moon_ci));
    record('Lunar orientation',i+1,t,0,'Position','m',sub(resolve(lunarAxes(tt),r.r_moon_ci),r.r_moon_fixed));
  }
  for(const [i,r] of ref.j2_propagation.entries()){
    const t=stamp(r.epoch_utc),basis=frameBasis('EME2000',t);
    // Model the light J2 propagator's fixed pole at the initial epoch.
    const vector=k=>xyz(compose(basis,km(r.cart0.slice(k,k+3))));
    const at=zonalTrajectory({position:vector(0),velocity:vector(3)},t,'j2');
    for(const {dt,cart} of r.propagated){
      const sample=at(t+dt*1000);
      const calc=[sample.position,sample.velocity].flatMap(({x,y,z})=>meters(resolve(basis,[x,y,z])));
      state('J2 · fixed initial pole',i+1,t,dt,calc,cart);
    }
  }
  const summary=[];
  for(const r of rows){
    let group=summary.find(g=>g.model===r.model&&g.metric===r.metric);
    if(!group)summary.push(group={model:r.model,metric:r.metric,unit:r.unit,limit:r.limit,count:0,max:0,fail:0});
    group.count++;group.max=Math.max(group.max,r.error);if(r.pass===false)group.fail++;
  }
  const start=Math.min(...rows.map(r=>r.t)),end=Math.ceil(Math.max(...rows.map(r=>r.t+1000*r.dt)));
  const run=studyRun({start,end,name:policy.fixture},'validation','@gmat',
    {hash,eopDigest,orekit:eop.orekit,policy,limits,frameLimits},[],{referenceOrbit:'Fixed GMAT test cases'});
  return {run:{...run,state:'frozen'},policy,limits,frameLimits,eopDigest,orekit:eop.orekit,reference:hash,summary,rows,
    gates:rows.filter(r=>r.pass!=null).length,failures:rows.filter(r=>r.pass===false).length};
}
