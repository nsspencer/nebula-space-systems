import {stateAt} from './astro.mjs';
import {temeToEarthFixed} from './forces.mjs';
import {RAD,OMEGA,clamp,signalMetrics} from './component-math.mjs';

export const signalNames={delay:'One-way delay',dopplerFactor:'Doppler factor',doppler:'Doppler shift'};
export const spans={'15':'15 min','90':'90 min','360':'6 h','1440':'24 h',scenario:'Full scenario'};
export const defaultLink={enabled:true,metric:'outline',chart:'delay',mask:0,halfCone:90,frequencyMHz:2200,span:'90'};

export function normalizeLink(value,project) {
  const {satelliteId,pointId=null,enabled,metric,chart,mask,halfCone,frequencyMHz,span}={...defaultLink,...value};
  if(!project.records.some(r=>r[0]===satelliteId))throw new Error('Choose a spacecraft for the signal plot.');
  if(pointId!==null&&!project.targets.some(t=>t.id===pointId))throw new Error('Choose an existing receiver.');
  if(typeof enabled!=='boolean'||!(metric==='outline'||Object.hasOwn(signalNames,metric))||
    !Object.hasOwn(signalNames,chart)||!Object.hasOwn(spans,span))throw new Error('Invalid footprint display.');
  if(!Number.isFinite(mask)||mask<0||mask>=90||!Number.isFinite(halfCone)||halfCone<=0||halfCone>90)
    throw new Error('Invalid footprint elevation or sensor angle.');
  if(!Number.isFinite(frequencyMHz)||frequencyMHz<.000001||frequencyMHz>1e9)throw new Error('Check the carrier in MHz.');
  return {satelliteId,pointId,enabled,metric,chart,mask,halfCone,frequencyMHz,span};
}

export function receivingSite(point,lib) {
  const latitude=point.latitude*RAD,longitude=point.longitude*RAD,height=point.heightKm??0;
  const position=lib.geodeticToEcf({latitude,longitude,height});
  return {...position,nx:Math.cos(latitude)*Math.cos(longitude),ny:Math.cos(latitude)*Math.sin(longitude),nz:Math.sin(latitude)};
}

// track is the inertial velocity rotated into the terrestrial axes (km/s).
// Subtract the receiver's inertial velocity before projecting onto the ray.
export function linkGeometry(state,site) {
  if(!state?.position||!state.track||!site)return null;
  const {position:p,track:v}=state;
  const x=p.x-site.x,y=p.y-site.y,z=p.z-site.z;
  const range=Math.hypot(x,y,z),r=Math.hypot(p.x,p.y,p.z);
  if(!(range>1e-9&&r>0))return null;
  const rate=(x*(v.x+OMEGA*site.y)+y*(v.y-OMEGA*site.x)+z*v.z)/range;
  const elevation=Math.asin(clamp((x*site.nx+y*site.ny+z*site.nz)/range,-1,1))/RAD;
  const angle=Math.acos(clamp((p.x*x+p.y*y+p.z*z)/(r*range),-1,1))/RAD;
  return {range,rate,elevation,angle};
}
export function inFootprint(geometry,{mask,halfCone}) {
  return !!geometry&&geometry.elevation>=mask-1e-9&&geometry.angle<=halfCone+1e-9;
}

// A fixed number of samples bounds the work per window. The value at the
// cursor comes from the frame itself, even during accelerated playback.
export function sampleLink(satrec,point,start,end,lib) {
  const site=receivingSite(point,lib);
  const count=Math.min(4096,Math.max(360,Math.ceil((end-start)/4000)));
  const array=()=>new Float64Array(count+1).fill(NaN);
  const times=array(),range=array(),rate=array(),elevation=array(),angle=array();
  for(let i=0;i<=count;i++) {
    const time=times[i]=Math.round(start+(end-start)*i/count);
    if(time<(satrec.custom?.insertion??-Infinity))continue;
    const jd=time/86400000+2440587.5;
    const pv=stateAt(satrec,time,lib,jd);
    if(!pv?.position||!pv.velocity)continue;
    const theta=lib.gstime(jd);
    const {position,velocity:v}=temeToEarthFixed(pv,time,satrec.custom?.forces,lib,theta);
    const g=linkGeometry({position,track:{x:v.x-OMEGA*position.y,y:v.y+OMEGA*position.x,z:v.z}},site);
    if(!g)continue;
    range[i]=g.range;rate[i]=g.rate;elevation[i]=g.elevation;angle[i]=g.angle;
  }
  return {times,range,rate,elevation,angle};
}
export function linkSeries(samples,options) {
  const {times,range,rate,elevation,angle}=samples;
  const array=()=>new Float64Array(times.length).fill(NaN);
  const delay=array(),doppler=array(),dopplerFactor=array(),visible=new Uint8Array(times.length);
  for(let i=0;i<times.length;i++) {
    if(!Number.isFinite(rate[i]))continue;
    const data=signalMetrics(range[i],rate[i],options.frequencyMHz);
    delay[i]=data.delay;doppler[i]=data.doppler;dopplerFactor[i]=data.dopplerFactor;
    visible[i]=+inFootprint({elevation:elevation[i],angle:angle[i]},options);
  }
  return {times,delay,dopplerFactor,doppler,visible};
}
export function plotWindow(time,span,project) {
  const lower=project?.start??-Infinity,upper=project?.end??Infinity;
  const width=span==='scenario'?upper-lower:Math.min(upper-lower,Number(span)*60000);
  const start=Math.round(clamp(time-width/2,lower,upper-width));
  return {start,end:start+width};
}
