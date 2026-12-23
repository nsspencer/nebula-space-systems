// Sample only the chosen orbit. No alternate propagation model or full arc buffer.
import {satelliteRecord,stateAt,earthPosition} from './astro.mjs';
import {EARTH_MU,trajectoryBounds,trajectoryProvider,earthFixedProvider} from './trajectory.mjs';

export function screenOrbit({record,start,end,stepMs,args},lib,progress=()=>{}){
  const orbit=satelliteRecord(record,lib),bounds=trajectoryBounds(record),spec=record[16];
  const kepler=spec?.kind==='ideal'&&(!spec.propagator||spec.propagator==='two-body')&&!spec.sequence;
  const samples=1+Math.ceil((end-start)/stepMs),checks=[];
  const check=(name,pass,observed,required)=>checks.push({name,state:pass==null?'unavailable':pass?'pass':'fail',observed,required});
  const covered=bounds.analysisStart<=start&&bounds.end>=end;
  check('model interval (UTC ms)',covered,{start:Number.isFinite(bounds.analysisStart)?bounds.analysisStart:null,
    end:Number.isFinite(bounds.end)?bounds.end:null},{start,end});
  const age=Math.max(Math.abs(start-record[2]),Math.abs(end-record[2]))/3600000;
  if(args.maxEpochDistanceHours!=null)check('epoch distance (h)',age<=args.maxEpochDistanceHours,age,args.maxEpochDistanceHours);
  let valid=0,minHeight=Infinity,worstTime,first,energyError=0,hError=0;
  for(let i=0;i<samples;i++){
    if(i%128===0)progress(i/samples);
    const t=i===samples-1?end:start+i*stepMs;
    if(t<bounds.analysisStart||t>bounds.end)continue;
    const state=stateAt(orbit,t,lib),r=state?.position,v=state?.velocity;
    if(!r||!v)continue;
    const radius=Math.hypot(r.x,r.y,r.z),speed=Math.hypot(v.x,v.y,v.z);
    if(!(radius>0&&Number.isFinite(radius)&&Number.isFinite(speed)))continue;
    const fixed=earthPosition(orbit,r,t,lib,lib.gstime(t/86400000+2440587.5));
    const {height}=lib.eciToGeodetic(fixed,0);
    if(!Number.isFinite(height))continue;
    valid++;
    if(height<minHeight){minHeight=height;worstTime=t}
    if(kepler){
      const energy=.5*speed*speed-EARTH_MU/radius;
      const h=[r.y*v.z-r.z*v.y,r.z*v.x-r.x*v.z,r.x*v.y-r.y*v.x];
      first??={energy,h};
      energyError=Math.max(energyError,Math.abs(energy-first.energy)/Math.abs(first.energy));
      hError=Math.max(hError,Math.hypot(...h.map((x,k)=>x-first.h[k]))/Math.hypot(...first.h));
    }
  }
  check('finite states',valid===samples,valid,samples);
  const floor=args.minimumHeightKm??0;
  check('WGS84 height (km)',minHeight<floor?false:valid===samples?true:null,
    {minimum:valid?minHeight:null,time:worstTime},floor);
  const tolerance=args.invariantTolerance??1e-9;
  for(const [name,error] of [['relative specific energy drift',energyError],['relative angular momentum vector drift',hError]]){
    const usable=kepler&&valid===samples&&valid>1&&Number.isFinite(error);
    check(name,usable?error<=tolerance:null,usable?error:null,tolerance);
  }
  progress(1);
  return {kind:'orbitChecks',total:0,checks,sampledStates:samples,valid,vehicle:args.vehicle,epoch:record[2],maxEpochDistanceHours:age,
    start,end,stepSeconds:stepMs/1000,model:trajectoryProvider(spec),earthFixed:earthFixedProvider([record]),
    limits:'Sampled UTC instants only. Check finer sampling for missed extrema. Conservation applies only to unforced two-body coast. Model interval checks data and arc bounds. Epoch distance and consistency do not establish prediction accuracy.'};
}
