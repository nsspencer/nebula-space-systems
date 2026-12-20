// Browser worker and replay API. Keep model error draws constant over a pass
// and use the same draws in every case for paired comparisons.
import {normalizeLink,linkCalculator,radioFields} from './studio-link-budget.mjs';
import {radioEdges} from './rf-timing.mjs';

const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const valid=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
export const sweepKeys=['txPowerW','noiseK','bandwidthMHz','rxMHz','frequencyMHz','lossesDb','txLossDb','rxLossDb',
  'sensitivityDbw','overloadDbw','minSnrDb','signalWidthMHz','noiseFigureDb','feederK','rainRate','zenithDb',
  'txGainDbi','rxGainDbi','interferenceDbw','symbolsMbaud','implementationDb','xpdDb','minElevation','txGainDb','txSatDbw'];
export function sweepAxes(path){
  const p=path.profile;
  const passive=p.service==='passive',fixedWidth=(p.emissionMode??p.service)==='passive';
  const measured=p.electronics?.source?.model==='table';
  const calibrated=p.electronics?.receiver?.calibration?.length||p.electronics?.receiver?.stages?.length;
  return sweepKeys.filter(k=>{
    if(k===(passive?'implementationDb':'minSnrDb'))return false;
    if(k==='signalWidthMHz'&&(!fixedWidth||measured)||k==='symbolsMbaud'&&passive&&(fixedWidth||measured))return false;
    if(path.peer&&['rainRate','zenithDb','minElevation'].includes(k))return false;
    if(p.rfEnvironment?.rain&&k==='rainRate')return false;
    if(p.transmitter!=='amplifier'&&['txGainDb','txSatDbw'].includes(k))return false;
    if(calibrated?k==='noiseFigureDb':p.noiseModel==='system'&&['noiseFigureDb','feederK'].includes(k))return false;
    if(p.txAntenna&&k==='txGainDbi'||p.rxAntenna&&k==='rxGainDbi')return false;
    return true;
  });
}
export function normalizeRFStudy(raw){
  check(raw&&typeof raw==='object','Choose an RF study.');
  const {id,start,end,step=20,draws=24,seed=404,signalSigma=1,noiseSigma=.5,axis='txPowerW',levels=[]}=raw;
  check(typeof id==='string'&&/^[\w:.-]{1,160}$/.test(id),'Choose a saved RF path.');
  check([start,end].every(t=>Number.isSafeInteger(t)&&Math.abs(t)<=8.64e15)&&end>start,'Check the UTC study window.');
  check(valid(step,.1,86400)&&Number.isSafeInteger(draws)&&draws>0&&valid(seed,0,4294967295)&&Number.isInteger(seed),
    'Use steps from 0.1 to 86,400 s, a positive whole number of draws and a 32-bit nonnegative integer seed.');
  check(valid(signalSigma,0,20)&&valid(noiseSigma,0,20),'Choose uncertainty from 0 to 20 dB.');
  check(sweepKeys.includes(axis),'Choose a supported RF input.');
  const [label,unit,,min,max]=radioFields[axis];
  check(Array.isArray(levels)&&new Set(levels).size===levels.length&&levels.every(v=>valid(v,min,max)),
    'Enter distinct values for '+label+' between '+min+' and '+max+' '+unit+'.');
  return {id,start,end,step,draws,seed,signalSigma,noiseSigma,axis,levels};
}
function errors(seed){
  const next=()=>{
    let n=seed=seed+0x6d2b79f5|0;
    n=Math.imul(n^n>>>15,n|1);
    n^=n+Math.imul(n^n>>>7,n|61);
    return (((n^n>>>14)>>>0)+.5)/4294967296;
  };
  return ()=>{
    const r=Math.sqrt(-2*Math.log(next())),a=2*Math.PI*next();
    return [r*Math.cos(a),r*Math.sin(a)];
  };
}
function quantile(ordered,p){
  if(!ordered.length)return null;
  const k=(ordered.length-1)*p,l=Math.floor(k);
  return ordered[l]+(ordered[Math.ceil(k)]-ordered[l])*(k-l);
}
const batchSize=1024;
export function rfStudyCost(path,raw){
  const {axis,levels,draws,start,end,step}=normalizeRFStudy(raw);
  const cases=levels.length+Number(!levels.includes(path.profile[axis]));
  const samples=Math.ceil((end-start)/Math.round(step*1000));
  const evaluations=samples*cases*(draws+1);
  const memoryMiB=48+Math.ceil((Math.min(samples,batchSize)*2048+cases*(4096+draws*400)+draws*96)/1048576);
  return {samples,cases,evaluations,memoryMiB,large:memoryMiB>=256||evaluations>=2000000||samples>=80000};
}
export function runRFStudy(path,raw,read,progress=()=>{}){
  const settings=normalizeRFStudy(raw);
  const {id,start,end,step,draws,seed,signalSigma,noiseSigma,axis,levels}=settings;
  check(id===path.id&&sweepAxes(path).includes(axis),'Choose an active RF parameter on this path.');
  const p=normalizeLink(path.profile),inc=Math.round(step*1000);
  const tested=[p[axis],...levels.filter(v=>v!==p[axis])];
  const cuts=radioEdges({...path,profile:p},read,p.clock,start,end);
  const seconds=(end-start)/1000,rand=errors(seed),samples=[];
  const trials=Array.from({length:draws},()=>rand());
  // Retain draw sums, not full-pass geometry. Every (case, draw) still adds
  // bins in chronological order and uses the same seeded offsets.
  const cases=tested.map(v=>({v,run:linkCalculator(normalizeLink({...p,[axis]:v})),
    durations:new Float64Array(draws+1),volumes:new Float64Array(draws+1),margins:new Float64Array(draws+1).fill(Infinity)}));
  let available=0,visible=0,t=start,previous=start,last=0,bins=0;
  function flush(){
    if(samples.length)for(const [i,{run,durations,volumes,margins}] of cases.entries()){
      for(let j=0;j<=draws;j++){
        const signalDb=j?trials[j-1][0]*signalSigma:0,thermalDb=j?trials[j-1][1]*noiseSigma:0;
        for(const {g,dt} of samples){
          const r=run(g,signalDb,thermalDb);
          if(r.marginDb!=null)margins[j]=Math.min(margins[j],r.marginDb);
          if(r.qualified){durations[j]+=dt;volumes[j]+=dt*(r.goodputMbps??r.rateMbps)/8;}
        }
        if(performance.now()-last>150){
          progress((previous-start+(t-previous)*(i+(j+1)/(draws+1))/cases.length)/(end-start));
          last=performance.now();
        }
      }
    }
    samples.length=0;previous=t;bins=0;
  }
  for(const stop of [...cuts,end])while(t<stop){
    const b=Math.min(stop,t+inc),time=Math.floor((t+b)/2),dt=(b-t)/1000;
    const state=read(time);
    if(state){
      available+=dt;
      if(state.visible){
        visible+=dt;
        samples.push({dt,g:{time,rangeKm:state.rangeKm,radialKmS:state.radialKmS,sourceProjectionKmS:state.sourceProjectionKmS,elevation:state.elevation,
          heightKm:state.heightKm??path.station?.heightKm??0,crosslink:!!path.peer,visible:true,
          carriers:state.carriers,upstream:state.upstream,groundAz:state.groundAz,receiveTime:state.receiveTime,
          latitudeDeg:state.latitudeDeg,longitudeDeg:state.longitudeDeg,
          transmitTime:state.transmitTime,txMount:state.txMount,rxMount:state.rxMount,txMountReady:state.txMountReady,rxMountReady:state.rxMountReady,
          txAz:state.txAz,txOff:state.txOff,rxAz:state.rxAz,rxOff:state.rxOff}});
      }
    }
    t=b;
    if(++bins===batchSize)flush();
    if(performance.now()-last>150){progress((previous-start)/(end-start));last=performance.now();}
  }
  check(available>0,'No valid trajectory samples. Check the time window.');
  flush();
  const result=[],runs=[];
  for(const {v,durations,volumes:amount,margins:lowest} of cases){
    const totals=[],volumes=[],margins=[];
    let nominal;
    for(let d=-1;d<draws;d++){
      const [x,y]=d<0?[0,0]:trials[d];
      const signalDb=x*signalSigma,thermalDb=y*noiseSigma;
      const service=durations[d+1],mb=amount[d+1],worst=lowest[d+1];
      if(d<0)nominal={seconds:service,mb,minMargin:worst===Infinity?null:worst};
      else{
        runs.push([v,d+1,signalDb,thermalDb,service,worst===Infinity?null:worst,p.service==='passive'?null:mb]);
        totals.push(service);volumes.push(mb);
        if(worst!==Infinity)margins.push(worst);
      }
    }
    for(const list of [totals,volumes,margins])list.sort((a,b)=>a-b);
    result.push({value:v,nominal,p05:quantile(totals,.05),p50:quantile(totals,.5),p95:quantile(totals,.95),
      medianMB:quantile(volumes,.5),lowMargin:quantile(margins,.05),successPct:100*totals.filter(n=>n>0).length/draws});
  }
  progress(1);
  return {settings,seconds,available,visible,passive:p.service==='passive',rows:result,runs};
}
