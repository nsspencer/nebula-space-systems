// A fixed spacecraft installation belongs to one RF antenna node. Clock and
// delay profiles are stored once, separate from a stochastic run realization.
import {normalizeClock} from './pnt-clock.mjs';

const requireValue=(condition,message)=>{if(!condition)throw Error(message);};
const coordinate=(a,limit)=>Array.isArray(a)&&a.length===3&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<=limit);
const epoch=t=>Number.isFinite(t)&&Math.abs(t)<=8.64e15;
export function normalizeInstallation(raw){
  const {mountM=[0,0,0],pcoM=[0,0,0],oscillator={},referenceMHz=10,epochMs,
    attitude='lvlh',source='',startMs=null,endMs=null,delay=[]}=raw;
  requireValue(coordinate(mountM,10000)&&coordinate(pcoM,100),'Use three body mount coordinates and three antenna offsets in metres.');
  requireValue(attitude==='lvlh','Shared spacecraft installations require a fixed LVLH mount.');
  requireValue(epoch(epochMs)&&Number.isFinite(referenceMHz)&&referenceMHz>0,'Choose a reference epoch and positive oscillator frequency.');
  requireValue(typeof source==='string'&&source.length<=240,'Enter a calibration source of up to 240 characters.');
  requireValue(startMs===null&&endMs===null||epoch(startMs)&&epoch(endMs)&&startMs<endMs&&source.trim(),
    'Enter an ordered validity interval with a calibration source, or clear both dates for assumed data.');
  requireValue(Array.isArray(delay),'Supply a timing calibration table.');
  let prior=-Infinity;
  const values=delay.map((r,i)=>{
    requireValue(Array.isArray(r)&&r.length===3&&r.every(Number.isFinite)&&r[0]>prior&&r[1]>=0,
      'Delay row '+(i+1)+' needs increasing seconds, nonnegative physical delay and applied correction in ns.');
    prior=r[0];return r.slice();
  });
  return {mountM:mountM.slice(),pcoM:pcoM.slice(),attitude,oscillator:normalizeClock(oscillator),
    referenceMHz,epochMs,source:source.trim(),startMs,endMs,delay:values};
}

// Signed calibration residual in ns, derivative in ns/s = ppb. Hold the
// measured delay outside the knot interval. Do not extrapolate corrections.
export function installedTiming(d,time){
  const t=(time-d.epochMs)/1000,rows=d.delay;
  const inRange=d.startMs===null||time>=d.startMs&&time<=d.endMs;
  let status=!rows.length?'uncharacterized':d.startMs===null?'assumed':inRange?'valid':time<d.startMs?'not yet valid':'expired';
  let rawNs=0,correctionNs=0,ratePpb=0;
  if(rows.length){
    let a=0,b=rows.length-1;
    while(b-a>1){
      const mid=Math.floor((a+b)/2);
      if(rows[mid][0]<=t)a=mid;else b=mid;
    }
    const [t0,x0,y0]=rows[a],[t1,x1,y1]=rows[b],dt=t1-t0;
    const q=dt?Math.max(0,Math.min(1,(t-t0)/dt)):0;
    const covered=!dt||t>=t0&&t<=t1;
    if(!covered&&inRange)status='outside samples';
    rawNs=x0+q*(x1-x0);
    if(covered&&inRange)correctionNs=y0+q*(y1-y0);
    if(covered&&dt)ratePpb=((x1-x0)-(inRange?y1-y0:0))/dt;
  }
  const c=d.oscillator,aging=c.agingPpbDay/86400;
  const biasNs=c.biasNs+(c.offsetPpb+.5*t*aging)*t,offsetPpb=c.offsetPpb+t*aging;
  return {status,rawNs,correctionNs,residualNs:rawNs-correctionNs,ratePpb,biasNs,offsetPpb,
    referenceOffsetHz:offsetPpb*d.referenceMHz*.001};
}
export function installationNode(project,id,owner){
  const node=project.lab?.nodes?.find(n=>n.id===id);
  requireValue(node?.op==='rfAntenna'&&node.refs.parent===owner&&owner?.startsWith('sat:')&&node.antenna.installation,
    'The installed antenna is unavailable on this spacecraft. Reassign the installation or use local equipment.');
  return node;
}
export function installationChoices(project,owner,id){
  const entries={'':'Local equipment'};
  for(const n of project.lab?.nodes??[])if(n.op==='rfAntenna'&&n.refs.parent===owner&&n.antenna.installation)
    entries[n.id]=n.name;
  if(id&&!Object.hasOwn(entries,id))entries[id]='Unavailable · reassign';
  return entries;
}
export function installedClock(d,time){
  const {biasNs,offsetPpb}=installedTiming(d,time);
  return {...d.oscillator,biasNs,offsetPpb};
}
export function installationLabel(node,time){
  const p={...node.antenna,...node.params},d=p.installation;
  const timing=installedTiming(d,time);
  return [node.name,'LVLH',p.polarization.toUpperCase(),p.frequencyMHz+' MHz design',
    d.referenceMHz+' MHz reference',d.source||'assumed',
    timing.status+' at start',timing.residualNs.toPrecision(4)+' ns residual'].join(' · ');
}
