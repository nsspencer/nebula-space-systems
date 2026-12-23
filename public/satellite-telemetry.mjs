// Build the descriptive rows once per selected record. Only the age and
// propagated position depend on the viewer clock.
import {earthGeodetic,earthPosition,satelliteRecord,stateAt} from './astro.mjs';
import {ORBITS,TYPES,ownerName} from './display.mjs';
import {trajectoryProvider} from './scenario-contract.mjs';
import {EARTH_MU,EARTH_RADIUS_KM} from './zonal.mjs';

const RAD=Math.PI/180;
const validTime=t=>Number.isFinite(t)&&Math.abs(t)<=8640000000000000;
const sourceLabels={tle:'TLE',omm:'OMM',ideal:'Designed orbit',ephemeris:'Ephemeris'};
const statusNames={'+':'Operational','-':'Nonoperational',P:'Partially operational',B:'Backup / standby',
  S:'Spare',X:'Extended mission',D:'Decayed','?':'Unknown'};
const label=(dict,key,fallback='Unknown')=>Object.hasOwn(dict,key)?dict[key]:fallback;
const text=x=>typeof x==='string'?x.trim():'';
const field=s=>s.trim()?Number(s):NaN;

export function elementAge(epoch,time){
  if(!validTime(epoch)||!validTime(time))return '—';
  const seconds=Math.floor(Math.abs(time-epoch)/1000),m=Math.floor(seconds/60),h=Math.floor(m/60);
  const duration=h>=24?Math.floor(h/24)+' d '+h%24+' h':h?h+' h '+m%60+' min':m?m+' min':seconds+' s';
  return (epoch>time?'in ':'')+duration;
}

function tleFacts(a,b){
  // Fixed-width fields preserve the published mean motion and angles.
  // SGP4's initialized mean motion includes its own oblateness correction.
  const match=/^(\d{2})(\d{3})([A-Z]{0,3})$/.exec(a.slice(9,17).trim());
  const designator=match?(Number(match[1])<57?'20':'19')+match[1]+'-'+match[2]+match[3]:'';
  const code=a.slice(2,7),lead='ABCDEFGHJKLMNPQRSTUVWXYZ'.indexOf(code[0]);
  const norad=lead<0?Number(code):(lead+10)*10000+Number(code.slice(1));
  const bst=/^([ +\-])(\d{5})([+\-]\d)$/.exec(a.slice(53,61));
  return {designator,norad,elementSet:field(a.slice(64,68)),rev:field(b.slice(63,68)),
    values:[field(b.slice(52,63)),field(b.slice(26,33))/1e7,field(b.slice(8,16)),field(b.slice(17,25)),
      field(b.slice(34,42)),field(b.slice(43,51)),bst?Number(bst[1].trim()+'0.'+bst[2]+'e'+bst[3]):NaN]};
}

function launchDate(value){
  const day=text(value);
  if(!/^\d{4}-\d\d-\d\d$/.test(day))return '';
  const utc=Date.parse(day);
  return validTime(utc)&&new Date(utc).toISOString().slice(0,10)===day?day:'';
}

export function satelliteTelemetry(record,{owners={},metadata}={}){
  const [id,name,epoch]=record,spec=record[16];
  const kind=spec?.kind??(typeof record[3]==='string'?'tle':'omm');
  const source=(spec?'Project · ':'')+sourceLabels[kind];
  const lines=kind==='tle'?[record[3],record[4]]:null,tle=lines&&tleFacts(...lines);
  // Uploaded TLEs can reuse a catalog number for a different spacecraft.
  const mismatch=tle?.designator&&metadata?.designator&&tle.designator!==metadata.designator;
  const meta=mismatch?{}:metadata??{};
  const identity=[],orbit=[];
  const labels=mismatch?[]:record;
  const type=meta.type||labels[12],owner=meta.owner||labels[13],band=meta.orbit||labels[14];
  const purposes=meta.purposes??labels[15];
  const purpose=Array.isArray(purposes)?purposes.filter(v=>text(v)&&v!=='Project').join(' · '):'';
  const designator=tle?.designator||text(meta.designator),date=launchDate(meta.launchDate);
  if(spec&&tle?.norad)identity.push(['Source NORAD',String(tle.norad)]);
  if(designator)identity.push(['Designator',designator]);
  identity.push(['Object type',label(TYPES,type)]);
  if(owner||!spec)identity.push(['Country / owner',ownerName(owner,owners??{})]);
  // An international designator contains a launch year, never a month/day.
  if(date||!spec)identity.push(['Launch date',date||'Unknown']);
  if(text(meta.site))identity.push(['Launch site',text(meta.site)]);
  if(text(meta.status))identity.push(['Status',label(statusNames,meta.status,text(meta.status))]);
  if(purpose||!spec)identity.push(['Purpose',purpose||'Unknown']);
  if(band&&band!=='unknown')identity.push(['Orbit class',label(ORBITS,band)]);
  const provider=trajectoryProvider(spec);
  orbit.push(['Propagator',kind==='tle'||kind==='omm'?'SGP4':provider]);
  if(kind==='ephemeris'){
    // The circular elements in a sampled record are camera framing hints.
    orbit.push(['Samples',String(spec.samples.length)]);
    if(validTime(spec.end))orbit.push(['End UTC',new Date(spec.end).toISOString()]);
  }else{
    const [motion,e,inc,raan,perigee,anomaly,bstar]=tle?.values??record.slice(3,10);
    if(Number.isFinite(motion)&&motion>0){
      orbit.push(['Period',(1440/motion).toFixed(2)+' min'],['Mean motion',motion.toFixed(8)+' rev/day']);
      if(Number.isFinite(e)&&e>=0&&e<1){
        // Mean-motion equivalents, referenced to the WGS84 equatorial radius.
        // These are not observed extrema of the propagated geodetic altitude.
        const axis=Math.cbrt(EARTH_MU*(86400/(2*Math.PI*motion))**2);
        const altitude=sign=>(kind==='ideal'?'':'≈ ')+(axis*(1+sign*e)-EARTH_RADIUS_KM).toFixed(1)+' km';
        orbit.push(['Perigee',altitude(-1)],['Apogee',altitude(1)]);
      }
    }
    if(Number.isFinite(inc))orbit.push(['Inclination',inc.toFixed(4)+'°']);
    if(Number.isFinite(e))orbit.push(['Eccentricity',e.toFixed(7)]);
    for(const [title,n] of [['RAAN',raan],['Arg. of perigee',perigee],['Mean anomaly',anomaly]])
      if(Number.isFinite(n))orbit.push([title,n.toFixed(4)+'°']);
    if(kind!=='ideal'&&Number.isFinite(bstar))orbit.push(['B*',bstar.toExponential(4)+' R⊕⁻¹']);
    if(Number.isFinite(tle?.elementSet))orbit.push(['Element set',String(tle.elementSet)]);
    if(Number.isFinite(tle?.rev))orbit.push(['Rev. at epoch',String(tle.rev)]);
  }
  if(validTime(spec?.insertion))orbit.push(['Insertion UTC',new Date(spec.insertion).toISOString()]);
  return {id,name,epoch,kind,source,identity,orbit,lines};
}

// Used only when the renderer has no current spacecraft state to reuse.
// Keep one initialized trajectory for the selected object, never a catalog.
export function createTelemetrySampler(record,library){
  let sat;
  try{sat=satelliteRecord(record,library)}catch{return ()=>null}
  return time=>{
    if(!validTime(time))return null;
    try{
      const state=stateAt(sat,time,library);
      if(!state?.position||!state.velocity)return null;
      const fixed=earthPosition(sat,state.position,time,library);
      const {height,latitude,longitude}=earthGeodetic(fixed,library);
      const v=state.inertialVelocity??state.velocity,speed=Math.hypot(v.x,v.y,v.z);
      if(![speed,height,latitude,longitude].every(Number.isFinite)||height<(sat.custom?.samples?-.001:0))return null;
      return {altitude:Math.max(0,height),speed,latitude:latitude/RAD,longitude:longitude/RAD};
    }catch{return null}
  };
}
