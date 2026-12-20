// Prior-only force calibration. Neither a subsequent orbit nor its scores
// enter the solver. Measured weather is restricted to completed UTC days.
import {advancedTrajectory,normalizeForces,ECOM_TERMS} from './forces.mjs';
import {asTeme} from './orbit-exchange.mjs';
import {leastSquares} from './orbit-estimation.mjs';
import {satelliteRecord,stateAt} from './astro.mjs';
import {revisionKey} from './run-manifest.mjs';
const HOUR=3600000,DAY=24*HOUR;
const check=(ok,message)=>{if(!ok)throw Error(message)};
const vector=([x,y,z])=>({x,y,z});
const rms=a=>Math.sqrt(a.reduce((s,x)=>s+x*x,0)/(a.length/3));
const iso=t=>new Date(t).toISOString();
export function parseCalibrationWeather(text){
  if(text.trimStart().startsWith('[')){
    const list=JSON.parse(text);
    check(Array.isArray(list)&&list.every(v=>v&&Number.isSafeInteger(v.ms)&&Object.hasOwn(v,'flux')&&Object.hasOwn(v,'ap')),
      'Choose raw daily weather rows with ms, flux and ap.');
    return list;
  }
  const lines=text.trim().split(/\r?\n/),head=lines.shift().split(',').map(k=>k.trim().toUpperCase());
  const [d,f,a,s,t]=['DATE','F10.7_OBS','AP_AVG','F10.7_DATA_TYPE','AVAILABLE_UTC'].map(k=>head.indexOf(k));
  check(Math.min(d,f,a,s)>=0,'Choose daily CelesTrak space weather with observed flux and Ap.');
  return lines.filter(l=>l.trim()).flatMap(l=>{
    const row=l.split(',').map(v=>v.trim());
    if(!['O','OBS'].includes(row[s]?.toUpperCase()))return [];
    const ms=Date.parse(row[d]+'T00:00:00Z');
    check(Number.isFinite(ms)&&iso(ms).slice(0,10)===row[d],'Invalid UTC day in weather history.');
    if(t>=0)check(/Z$/i.test(row[t])&&Number.isSafeInteger(Date.parse(row[t])),'Supply AVAILABLE_UTC timestamps ending in Z.');
    return [{ms,flux:row[f]?Number(row[f]):null,ap:row[a]?Number(row[a]):null,
      ...(t>=0&&{availableMs:Date.parse(row[t])})}];
  });
}
function weatherHistory(daily,cutoff,lagHours){
  const days=new Map();
  for(const row of daily){
    check(Number.isSafeInteger(row.ms)&&row.ms%DAY===0,'Use UTC midnight weather timestamps.');
    if(row.ms+DAY>cutoff||row.status!=null&&!['O','OBS'].includes(row.status))continue;
    const assumed=row.availableMs==null;
    const received=assumed?row.ms+DAY+Math.round(lagHours*HOUR):row.availableMs;
    check(Number.isSafeInteger(received)&&received>=row.ms+DAY,'Daily data cannot be available before that day ends.');
    if(received>cutoff)continue;
    check(!days.has(row.ms),'Duplicate weather observation on '+iso(row.ms));
    days.set(row.ms,{ms:row.ms,flux:row.flux,ap:row.ap,received,assumed});
  }
  check(days.size,'No completed daily weather was available at cutoff.');
  let end=-Infinity;
  for(const day of days.keys())end=Math.max(day,end);
  const used=new Map();
  function get(day,k){
    const observation=days.get(day);
    check(Number.isFinite(observation?.[k]),'Missing prior '+k+' on '+iso(day).slice(0,10)+'. Supply 81 preceding days and the fit interval.');
    used.set(day,observation);return observation[k];
  }
  return {until:end+DAY-1,used,table(start,stop){
    const rows=[];
    for(let day=Math.floor(start/DAY)*DAY;day<=stop;day+=DAY){
      let total=0;
      for(let j=1;j<=81;j++)total+=get(day-j*DAY,'flux');
      rows.push([day,get(day-DAY,'flux'),total/81,get(day,'ap'),'OBS']);
    }
    return rows;
  }};
}
export function fitPriorForces({record,arc,kind='density',hours=24,daily,lagHours=6,sigmaM=.2,priorPct=50,
  fraction=kind==='density' ? .5 : 1},library,progress=()=>{}){
  const spec=record?.[16],cutoff=record?.[2];
  check(spec?.propagator==='advanced'&&spec.kind==='ideal'&&!spec.samples&&!spec.sequence&&spec.insertion==null,
    'Use a designed Advanced orbit without insertion or a maneuver sequence.');
  check(arc&&arc.type!=='AEM'&&Array.isArray(arc.rows)&&typeof arc.basis==='string','Select SP3, OEM or a precise orbit product.');
  check(['density','srp','ecom'].includes(kind),'Choose density, solar area or empirical pressure.');
  check(Number.isFinite(fraction)&&fraction>0&&fraction<=1,'Use a positive correction fraction up to 1.');
  check(Number.isFinite(hours)&&hours>0&&Number.isFinite(lagHours)&&lagHours>=0&&Number.isFinite(sigmaM)&&sigmaM>0&&
    Number.isFinite(priorPct)&&priorPct>0,'Enter positive hours, position noise and prior scale. Availability delay must be nonnegative.');
  const forces=normalizeForces(spec.forces);
  check(kind==='density'?forces.drag&&forces.cd*forces.dragAreaM2>0:forces.srp&&forces.cr*forces.srpAreaM2>0,
    'Enable the selected force and enter a positive area and coefficient.');
  check(!forces.drag||!forces.weather?.length,'Use constants for forecast weather. Centered flux tables can contain future observations. Supply raw prior weather separately.');
  check(!forces.eop?.some(([t,,,,q])=>q==='OBS'&&t+DAY>cutoff),'Observed Earth orientation extends beyond cutoff. Use a forecast or constants.');
  check(!daily||forces.drag,'Prior weather normalization requires drag.');
  const met=daily?weatherHistory(daily,cutoff,lagHours):null;
  const last=met?met.until:cutoff;
  const available=arc.rows.filter(r=>r[0]<=last);
  const anchor=met?available.at(-1)?.[0]:cutoff;
  check(Number.isSafeInteger(anchor)&&(!met||anchor>last-DAY),'Provide a state on the latest completed weather day.');
  const rows=available.filter(r=>r[0]>=anchor-hours*HOUR);
  check(rows.length>=(kind==='ecom'?8:4),'Insufficient prior positions. Choose a longer overlapping fit interval.');
  const start=rows[0][0],end=rows.at(-1)[0];
  check(rows.every((r,i)=>Number.isSafeInteger(r[0])&&[4,7].includes(r.length)&&r.every(Number.isFinite)&&(!i||r[0]>rows[i-1][0])),
    'Supply finite observations with strictly increasing timestamps.');
  check(!(arc.windows??[]).some(([a,b])=>a<=cutoff&&b>=start),'A flagged maneuver affects the prior arc or follows it before cutoff. Use another arc.');
  if(met)forces.weather=met.table(start,anchor);
  const eop=forces.eop;
  check(!eop?.length||eop[0][0]<=start&&eop.at(-1)[0]+DAY>anchor,'Earth orientation must cover all prior epochs.');
  const obs=rows.map(row=>asTeme(row,arc.basis,forces,library));
  const lastPv=obs.at(-1);
  check(!met||lastPv.length===7,'Weather normalization requires measured velocity at the prior anchor. Choose a position and velocity product.');
  const seed=met?{position:vector(lastPv.slice(1)),velocity:vector(lastPv.slice(4))}:stateAt(satelliteRecord(record,library),cutoff,library);
  check(seed?.velocity,'Missing forecast state at cutoff.');
  const key=kind==='density'?'densityScale':'srpAreaM2';
  const values=kind==='ecom'?forces.ecom??Array(7).fill(0):[forces[key]];
  const delta=kind==='ecom'?values.map(()=>1):[values[0]*.01];
  const priors=kind==='ecom'?[20,3,5,5,5,5,5].map(x=>x*priorPct/50):[values[0]*priorPct/100];
  const trial=x=>kind==='ecom'?{ecom:x}:{[key]:x[0]};
  const measure=x=>{
    const at=advancedTrajectory(seed,anchor,{...forces,...trial(x)});
    return obs.flatMap(([t,x,y,z])=>{
      const p=at(t)?.position;
      check(p,'Incomplete prior integration at '+iso(t));
      return [(p.x-x)*1000,(p.y-y)*1000,(p.z-z)*1000];
    });
  };
  progress(0);
  const baseline=measure(values);
  const columns=values.map((x,i)=>{
    progress((1+i)/(2+values.length));
    const step=delta[i],shifted=values.slice();shifted[i]=x+step;
    const v=measure(shifted).map((r,j)=>(r-baseline[j])/step);
    check(Math.sqrt(v.reduce((s,x)=>s+x*x,0))*priors[i]>1e-9,'No measurable response. Check illumination, altitude and prior duration.');
    return v.concat(priors.map((p,j)=>i===j?sigmaM/p:0));
  });
  const {step}=leastSquares(columns,baseline.concat(values.map(()=>0)),sigmaM);
  const corrected=values.map((v,i)=>v+fraction*step[i]);
  check(corrected.every((v,i)=>Number.isFinite(v)&&Math.abs(step[i])<=5*priors[i]),
    'Correction exceeds five prior standard deviations. Check the spacecraft, weather and fit interval.');
  const changes=trial(corrected);
  normalizeForces({...forces,...changes});
  progress((1+values.length)/(2+values.length));
  const initialRmsM=rms(baseline),fittedRmsM=rms(measure(corrected));
  check(fittedRmsM<=initialRmsM+1e-6,'The estimated change increases earlier errors. Check the prior segment.');
  const used=met?[...met.used.values()].sort((a,b)=>a.ms-b.ms):[];
  const weather=met?{dailyRows:used.length,lagHours,assumed:used.filter(r=>r.assumed).length,
    availableBy:used.reduce((a,r)=>Math.max(a,r.received),-Infinity),first:used[0].ms,last:used.at(-1).ms,
    historyRevision:revisionKey(JSON.stringify(used)),forcing:forces.weather}:null;
  return {version:1,kind,id:record[0],name:record[1],reference:arc.name,basis:arc.basis,cutoff,anchor,start,end,
    hours,count:rows.length,sigmaM,priorPct,fraction,weather,initialRmsM,fittedRmsM,changes,
    method:'One regularized QR update plus independent residual evaluation',
    forceModel:spec.forces,seed,observationRevision:revisionKey(JSON.stringify(rows)),
    parameters:values.map((initial,i)=>({key:kind==='ecom'?ECOM_TERMS[i]:key,initial,value:corrected[i],prior:priors[i]}))};
}
