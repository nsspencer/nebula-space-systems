import {shapeFor,transmittedFraction} from './rf-electronics.mjs';
import {signalWidth} from './studio-link-budget.mjs';
// The analyzer integrates expected power over non-overlapping, rectangular
// frequency bins. It never needs sample-rate baseband data.
const finite=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
const validId=id=>typeof id==='string'&&/^[\w:.-]{1,180}$/.test(id);
const check=(ok,message)=>{if(!ok)throw Error(message);};
export const powerUnits={dBm:'dBm',dBW:'dBW',density:'dBm/Hz'};
export function normalizeSpectrum(input={}){
  const {id,centerMHz,spanMHz,rbwKHz,seconds=900,rows=160,scale='auto',top=-50,range=65,
    units='dBm',filter='input',sources=[]}=input;
  check(validId(id),'Choose a saved RF path.');
  check(finite(centerMHz,.001,1e6)&&finite(spanMHz,.000001,1e6)&&centerMHz>=spanMHz/2,
    'Use a positive frequency span at or above zero MHz.');
  check(finite(rbwKHz,1e-6,1e9),'Enter a positive resolution bandwidth.');
  const bins=Math.ceil(spanMHz*1000/rbwKHz-1e-9);
  check(bins>=2&&bins<=2048,'Use 2 to 2,048 frequency bins. Increase RBW for a wider span.');
  check(finite(seconds,.1,Number.MAX_SAFE_INTEGER/1000)&&Number.isInteger(rows)&&rows>=16&&rows<=480,
    'Use at least 0.1 s with 16 to 480 time samples.');
  check(['auto','manual'].includes(scale)&&finite(top,-500,300)&&finite(range,5,250),
    'Choose a reference level from −500 to 300 and a display range from 5 to 250 dB.');
  check(Object.hasOwn(powerUnits,units)&&['input','band'].includes(filter),'Choose display units and a filter.');
  check(Array.isArray(sources)&&sources.length<=15&&sources.every(validId)&&new Set([id,...sources]).size===1+sources.length,
    'Choose at most 15 other RF paths, each only once.');
  return {id,centerMHz,spanMHz,rbwKHz,seconds,rows,scale,top,range,units,filter,sources:[...sources]};
}

export function receiverDefaults(id,p){
  const response=shapeFor(p.electronics?.filter,p.bandwidthMHz);
  const spanMHz=Math.min(2*p.rxMHz,1e6,2.5*Math.max(-response.lo,response.hi,.0000005));
  return normalizeSpectrum({id,centerMHz:p.rxMHz,spanMHz,rbwKHz:spanMHz*1000/512});
}

// Use the nominal center of each selected path and a display allowance
// for orbital Doppler. The data themselves still use propagated velocities.
export function fitSpectra(profiles){
  check(profiles.length>0,'Choose a receiver.');
  let a=Infinity,b=-Infinity;
  function include(f,h){a=Math.min(a,f-h);b=Math.max(b,f+h);}
  for(const p of profiles){
    const source=p.electronics?.source;
    const curve=shapeFor(source,signalWidth(p));
    include(p.frequencyMHz+(source?.offsetHz??0)/1e6,Math.max(Math.abs(curve.lo),curve.hi)+p.frequencyMHz*5e-5);
  }
  for(const s of profiles[0].signals??[])include(s.frequencyMHz,s.widthMHz/2);
  const left=Math.max(0,a-(b-a)*.05),right=b+(b-a)*.05;
  const centerMHz=Math.min(1e6,Math.max(.001,(left+right)/2));
  const spanMHz=Math.max(.000001,2*Math.max(centerMHz-left,right-centerMHz));
  check(spanMHz<=1e6&&spanMHz<=2*centerMHz,'Selected signals span too wide a range. Choose fewer sources.');
  return {centerMHz,spanMHz,rbwKHz:spanMHz*1000/768};
}

export function spectrumAxis(raw){
  const config=normalizeSpectrum(raw);
  const {spanMHz,centerMHz,rbwKHz}=config;
  // Treat RBW as an upper bound. Shrink it slightly to tile the exact span.
  const bins=Math.ceil(spanMHz*1000/rbwKHz-1e-9),width=spanMHz/bins;
  const min=centerMHz-spanMHz/2,max=centerMHz+spanMHz/2;
  return {bins,width,min,max,centerMHz};
}

// The primary channel owns the physical interference calculation. An overlay
// must never re-introduce an inactive member through a different receive path.
// Skip redundant propagation and avoid compiling each overlay's own group.
export function spectrumReaders(paths,profiles,compile){
  const sources=paths[0].interferers??[];
  const ids=new Set(sources.map(p=>p.id)),signals=new Set(sources.map(p=>p.signalId).filter(Boolean));
  const absent={active:false};
  return paths.map((path,i)=>{
    const signal=profiles[i].rfSignalId;
    if(i&&(ids.has(path.id)||signals.has(signal)))return ()=>absent;
    if(signal)signals.add(signal);
    return compile(profiles[i],i?{...path,interferers:undefined}:path);
  });
}

// Compute overlap in offsets from the displayed center, preserving precision
// for narrow measurement bandwidths at high center frequencies.
const watts=dbw=>10**(dbw/10),db=w=>w>0?10*Math.log10(w):NaN;
const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
export function spectrumRow(config,axis,profiles,samples,time,detail=true){
  const {bins,width,centerMHz}=axis,{units,filter}=config;
  const p=profiles[0],sample=samples[0],gainLoss=watts(-(p.rxLossDb??0));
  const total=new Float64Array(bins),baseline=new Float64Array(bins);
  const unknown=()=>({values:total.fill(NaN),base:baseline.fill(NaN),time,missing:true});
  if(!sample||!Number.isFinite(sample.noiseDbw)||!Number.isFinite(sample.backgroundDbw))return unknown();
  const response=shapeFor(p.electronics?.filter,p.bandwidthMHz);
  const receiver=filter==='band'?response:null;
  const rx=p.rxMHz-centerMHz,origin=-bins*width/2;
  const thermal=watts(sample.noiseDbw)/response.area;
  // Background and ADC noise are input-referred powers in the full filter.
  // A transparent relay's excess noise follows the received composite carrier.
  const background=(watts(sample.backgroundDbw)+(sample.adcNoiseDbw==null?0:watts(sample.adcNoiseDbw))+
    (sample.relayedNoiseDbw==null?0:watts(sample.relayedNoiseDbw)))/response.area;
  let integrated=0,peak=-Infinity,peakBin=-1,count=0;
  const extent=new Float64Array(bins),responseBins=detail&&!response.box?new Float32Array(bins):null;
  for(let j=0;j<bins;j++){
    const a=origin+j*width-rx,b=a+width;
    const inBand=response.area*transmittedFraction(response,null,0,a,b);
    if(responseBins)responseBins[j]=inBand/width;
    extent[j]=receiver?Math.max(0,Math.min(response.hi,b)-Math.max(response.lo,a)):width;
    total[j]=baseline[j]=thermal*(receiver?inBand:width)+background*inBand;
  }
  const contributions=[];
  function add(frequency,widthMHz,power,label,source){
    const spectrum=shapeFor(source,widthMHz),offset=frequency-rx;
    const start=Math.max(receiver?rx+receiver.lo:-Infinity,frequency+spectrum.lo);
    const end=Math.min(receiver?rx+receiver.hi:Infinity,frequency+spectrum.hi);
    const from=clamp(Math.floor((start-origin)/width),0,bins),until=clamp(Math.ceil((end-origin)/width),0,bins);
    if(start>=end||from>=until)return false;
    const received=watts(power)*gainLoss;
    let contribution=0;
    for(let j=from;j<until;j++){
      const a=origin+j*width-frequency;
      const level=received*transmittedFraction(spectrum,receiver,offset,a,a+width);
      total[j]+=level;
      contribution+=level;
    }
    if(detail&&contribution>0)contributions.push({label,centerMHz:frequency+centerMHz,
      widthMHz:spectrum.hi-spectrum.lo,low:frequency+centerMHz+spectrum.lo,high:frequency+centerMHz+spectrum.hi,
      level:db(contribution)+30});
    return contribution>0;
  }
  const included=new Set();
  for(const carrier of sample.carriers??[]){
    if(carrier.local)continue; // The primary's local table follows its own clock.
    if(carrier.id)included.add(carrier.id);
    if(carrier.signalId)included.add(carrier.signalId);
    if(add(carrier.frequencyMHz-centerMHz,carrier.widthMHz,carrier.powerDbw,carrier.name??carrier.id,carrier.source))count++;
  }
  for(let i=0;i<profiles.length;i++){
    const r=samples[i],q=profiles[i];
    // Overrides in a shared receiver use its own mount, feeder and filter.
    // Overlaying the same source again must not add a second incident carrier.
    if(i&&(included.has(config.sources?.[i-1])||included.has(q.rfSignalId)))continue;
    if(q.rfSignalId)included.add(q.rfSignalId);
    if(!r)return unknown();
    if(!r.active)continue;
    if(!Number.isFinite(r.dopplerHz)||!Number.isFinite(r.powerDbw))return unknown();
    const occupied=signalWidth(q);
    if(add(q.frequencyMHz-centerMHz+(r.dopplerHz+(r.frequencyErrorHz??0))/1e6,occupied,r.powerDbw,i,q.electronics?.source))count++;
  }
  const localTime=p.clock==='transmit'?sample.transmitTime??time:time;
  for(const s of p.signals??[]){
    if(localTime>=(s.start??-Infinity)&&localTime<(s.end??Infinity)&&add(s.frequencyMHz-centerMHz,s.widthMHz,s.powerDbw,s.name))count++;
  }
  for(let j=0;j<bins;j++){
    integrated+=total[j];
    const conversion=units==='dBW'?0:units==='dBm'?30:30-db(extent[j]*1e6);
    total[j]=db(total[j])+conversion;baseline[j]=db(baseline[j])+conversion;
    if(total[j]>peak){peak=total[j];peakBin=j;}
  }
  return {values:total,base:baseline,responseBins,time,count,contributions,integratedDbm:db(integrated)+30,peak,peakBin,
    active:sample.active,dopplerHz:sample.dopplerHz,reason:sample.reason??''};
}

export function spectrumTimes(config,start,end,at){
  check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start<end&&finite(at,start,end),'Check scenario times.');
  const length=Math.min(end-start,Math.round(config.seconds*1000));
  const first=clamp(Math.round(at-length/2),start,end-length),n=Math.min(config.rows,length+1);
  return Float64Array.from({length:n},(_,i)=>first+Math.round(i*length/(n-1)));
}

export function waterfall(config,axis,profiles,readers,times,onFrame){
  const data=new Float32Array(axis.bins*times.length);
  let peak=-Infinity,bottom=Infinity,missing=0;
  for(const [i,t] of times.entries()){
    const row=spectrumRow(config,axis,profiles,readers.map(r=>r(t)),t,false);
    onFrame?.(row,i);
    if(row.missing)missing++;
    data.set(row.values,i*axis.bins);
    for(const n of row.values)if(Number.isFinite(n)){
      peak=Math.max(peak,n);bottom=Math.min(bottom,n);
    }
  }
  return {data,times,peak,bottom,missing};
}

export function spectrumCsv(config,axis,grid,revision){
  const start=['utc / MHz · '+powerUnits[config.units]+(revision?' · frozen '+revision:''),...Array.from({length:axis.bins},(_,j)=>axis.min+(j+.5)*axis.width)];
  const rows=[start.join(',')];
  for(const [i,t] of grid.times.entries()){
    const row=[new Date(t).toISOString()];
    for(let j=0;j<axis.bins;j++){
      const value=grid.data[i*axis.bins+j];row.push(Number.isFinite(value)?value.toFixed(6):'');
    }
    rows.push(row.join(','));
  }
  return rows.join('\r\n')+'\r\n';
}
