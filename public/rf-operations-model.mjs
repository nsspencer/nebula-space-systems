import {radioEdges} from './rf-timing.mjs';
import {clockSeries,normalizeClock} from './pnt-clock.mjs';
// Receiver occupancy, synthetic calibration and paired operating studies.
// All times are integer UTC milliseconds. Windows are [start, end).
const check=(ok,message)=>{if(!ok)throw Error(message)};
const ms=seconds=>Math.round(seconds*1000);
const total=(values)=>values.reduce((sum,v)=>sum+v,0);
const mean=values=>values.length?total(values)/values.length:null;
const min=values=>values.reduce((a,b)=>Math.min(a,b),Infinity);
const squared=x=>x*x;
const wrap=x=>((x+180)%360+360)%360-180;
const finite=Number.isFinite;
export const operationFields={
  step:['RF search step · s',1,.01,3600], channels:['Simultaneous channels',1,1,Number.MAX_SAFE_INTEGER,true],
  spanMHz:['Instantaneous span · MHz',0,0,1e6], tuneLow:['Minimum tuning · MHz',0,0,1e6],tuneHigh:['Maximum tuning · MHz',1e6,0,1e6],
  retune:['Retune and settle · s',0,0,86400],acquire:['Acquire lock · s',0,0,86400],recover:['Overload recovery · s',0,0,86400],
  energyWh:['Usable energy · Wh',0,0,1e12],loadW:['Per-channel load · W',0,0,1e9],
  storageMB:['Free storage · MB',0,0,1e15],recordMbps:['Passive logging · Mb/s',0,0,1e9],
  sampleS:['Observation cadence · s',1,.001,86400],periodS:['Burst period · s',10,.001,86400],dutyPct:['Duty cycle · %',100,0,100],
  detectPct:['Detection · % per on sample',100,0,100],falsePct:['False alarm · % per off sample',0,0,100],
  missingPct:['Missing observations · %',0,0,100],clockUs:['Clock bias · µs',0,-1e9,1e9],driftPpm:['Clock drift · ppm',0,-1e5,1e5],
  offsetHz:['Frequency bias · Hz',0,-1e12,1e12],driftHzS:['Frequency drift · Hz/s',0,-1e9,1e9],
  delaySigma:['Timing σ · µs',.15,0,1e9],frequencySigma:['Frequency σ · Hz',2,0,1e12],angleSigma:['Bearing σ · °',.2,0,180],
  commonPct:['Shared clock variance · %',0,0,100],fitCount:['Local fit · samples',5,3,Number.MAX_SAFE_INTEGER,true],
  iqCount:['Complex samples',256,16,Number.MAX_SAFE_INTEGER,true],iqRate:['Sample rate · kHz',100,.001,1e7],iqTone:['Test tone · kHz',8,-5e6,5e6],
  seed:['Random seed',127,0,4294967295,true],draws:['Paired draws',32,1,Number.MAX_SAFE_INTEGER,true],requirement:['Minimum per path · s',40,.001,1e9],
  lossDb:['Added signal loss · dB',0,0,300],sharedSigma:['Shared loss σ · dB',.3,0,30],
  pathSigma:['Path loss σ · dB',.5,0,30],noiseSigma:['Receiver noise σ · dB',.3,0,30],
  fadeSigma:['Time-varying loss σ · dB',0,0,30],fadeSeconds:['Correlation time · s',15,.01,1e7],
  pointingSigma:['Additional pointing loss scale · dB',0,0,30],
  attitudeSigma:['Axis rotation σ · °',0,0,30],
  weatherSigma:['Rain and cloud variability · %',0,0,300],
  oscillatorSigma:['Tuning offset σ · Hz',0,0,1e8],driftSigma:['Tuning drift σ · Hz/s',0,0,1e6]
};
export const operationFactors={
  shared:['Shared loss','dB'],path:['Mean path loss','dB'],noise:['Mean thermal offset','dB'],
  pointing:['Mean pointing loss','dB'],fade:['Mean fade','dB'],rotation:['Mean rotation','deg'],
  weather:['Mean weather deviation','pct'],offset:['Mean tuning offset','Hz'],drift:['Mean tuning drift','Hz_per_s']
};
export const tradeAxes=['channels','spanMHz','retune','acquire','recover','lossDb','storageMB','loadW','energyWh'];
function field(k,v){
  const [title,,lo,hi,integer]=operationFields[k];
  check(finite(v)&&v>=lo&&v<=hi&&(!integer||Number.isInteger(v)),title+' must be '+(integer?'a whole number ':'')+'between '+lo+' and '+hi+'.');
  return v;
}

function stream(seed){
  let state=seed;
  const uniform=()=>{
    state=(state+0x6d2b79f5)|0;
    let v=Math.imul(state^(state>>>15),1|state);
    v^=v+Math.imul(v^(v>>>7),v|61);
    return (((v^(v>>>14))>>>0)+.5)/4294967296;
  };
  return {uniform,normal:()=>Math.sqrt(-2*Math.log(uniform()))*Math.cos(2*Math.PI*uniform())};
}
function percentile(a,fraction){
  const sorted=[...a].sort((x,y)=>x-y),p=(a.length-1)*fraction,i=Math.floor(p);
  return sorted[i]+(sorted[Math.ceil(p)]-sorted[i])*(p-i);
}
function wilson(success,n){
  const z=1.95996398454,p=success/n,d=1+z*z/n,m=p+z*z/(2*n);
  const h=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n);
  return [Math.max(0,(m-h)/d),Math.min(1,(m+h)/d)];
}
function correlation(x,y){
  const a=mean(x),b=mean(y);
  let covariance=0,u=0,v=0;
  for(let i=0;i<x.length;i++){
    covariance+=(x[i]-a)*(y[i]-b);
    u+=squared(x[i]-a);v+=squared(y[i]-b);
  }
  return u&&v?covariance/Math.sqrt(u*v):null;
}
function segmentStatus(row){
  if(!row)return {visible:false,code:'missing',reason:'No ephemeris',rate:0};
  // A wideband blocker can saturate the front end even while the desired
  // source is quiet, below the horizon or outside this channel's passband.
  const overload=row.overloadDb<0,ok=!!row.qualified&&!overload;
  return {visible:!!row.visible,code:ok?'ready':overload?'overload':'unavailable',
    reason:ok?row.mode||'Ready':overload?'Receiver saturation':row.reason||'Unavailable',
    rate:ok?(row.goodputMbps??row.rateMbps??0):0};
}

// Keep each path's propagation and receiver inputs across all paired draws.
// The nominal search and every affected interval use 1 ms transition brackets.
function history(path,read,c,cacheLimit,trades){
  const p=path.profile,inc=Math.ceil(ms(c.step)/2),{start,end}=c;
  const cuts=radioEdges(path,read,p.clock==='simultaneous'?'simultaneous':'receive',start,end);
  // Merge the regular grid with authored transitions on demand. Only correlated
  // fades require random access to the whole time axis for a paired draw.
  function* lattice(){
    let i=0;
    for(let t=start;t<end;t+=inc){
      while(cuts[i]<t)yield cuts[i++];
      if(cuts[i]===t)i++;
      yield t;
    }
    while(i<cuts.length)yield cuts[i++];
    yield end;
  }
  const times=trades&&c.fadeSigma?Float64Array.from(lattice()):null;
  const cache=new Map();
  const get=t=>{
    if(cache.has(t))return cache.get(t);
    const row=read(t);
    if(cache.size<cacheLimit)cache.set(t,row);
    return row;
  };
  return {times,calculate(loss,noise=0,fade,effects,onProgress){
    const rows=[];
    function status(t,k){
      const raw=get(t);
      if(!raw)return segmentStatus(null);
      if(!loss&&!noise&&!fade&&!effects||!raw.visible&&!effects&&(!noise||raw.overloadDb>Math.max(0,noise)))return segmentStatus(raw);
      const drifting=fade?fade[k]+(fade[k+1]-fade[k])*(t-times[k])/(times[k+1]-times[k]):0;
      if(!effects)return segmentStatus(raw.replay(-loss-drifting,noise));
      const {axes,offset,drift,weather}=effects;
      const geometry=axes?angularReplay(raw,axes):{};
      geometry.receiverOffsetHz=offset+drift*(t-start)/1000;
      const atmosphere=weather*((raw.rainDb??0)+(raw.cloudDb??0));
      return segmentStatus(raw.replay(-loss-drifting-atmosphere,noise,geometry));
    }
    function visit(a,b,left,right,k){
      if(b-a>1&&(left.reason!==right.reason||left.code!==right.code||left.visible!==right.visible)){
        const m=Math.floor((a+b)/2),center=status(m,k);
        visit(a,m,left,center,k);visit(m,b,center,right,k);return;
      }
      const prev=rows.at(-1);
      if(prev&&prev.code===left.code&&prev.reason===left.reason&&prev.visible===left.visible&&prev.rate===left.rate)prev.end=b;
      else rows.push({start:a,end:b,...left});
    }
    let left=status(start,0),prev=start,i=0;
    for(const next of times??lattice()){
      if(next===start)continue;
      const right=status(next,i);
      visit(prev,next,left,right,i++);
      left=right;prev=next;
      if(onProgress&&i%512===0)onProgress((next-start)/(end-start));
    }
    return rows;
  }};
}

// Rotate the line of sight into a receiver body whose local x/y axes have
// independent angular errors. Preserve the norm, including at boresight.
function angularReplay(raw,{cx,sx,cy,sy}){
  const rad=Math.PI/180,a=raw.rxAz*rad,t=raw.rxOff*rad;
  const x=Math.sin(t)*Math.cos(a),y=Math.sin(t)*Math.sin(a),z=Math.cos(t);
  const x1=cy*x-sy*z,z1=sy*x+cy*z,y2=cx*y+sx*z1,z2=-sx*y+cx*z1;
  return {rxAz:Math.atan2(y2,x1)/rad,rxOff:Math.atan2(Math.hypot(x1,y2),z2)/rad};
}
function perturbations(histories,paths,c,seed){
  const {normal}=stream(seed),shared=normal()*c.sharedSigma;
  const extra=stream(seed^0x9381ad7).normal;
  const receivers=new Map(),sites=new Map(),totals={shared,path:0,noise:0,pointing:0,fade:0,rotation:0,weather:0,offset:0,drift:0};
  const logSigma=Math.sqrt(Math.log1p(squared(c.weatherSigma/100)));
  const values=histories.map(({times},i)=>{
    const id=receiverPool(paths[i],c);
    if(!receivers.has(id)){
      const x=extra()*c.attitudeSigma*Math.PI/180,y=extra()*c.attitudeSigma*Math.PI/180;
      receivers.set(id,{noise:c.noiseSigma*normal(),pointing:Math.abs(normal())*c.pointingSigma,
        axes:c.attitudeSigma?{cx:Math.cos(x),sx:Math.sin(x),cy:Math.cos(y),sy:Math.sin(y)}:null,
        rotation:Math.hypot(x,y)*180/Math.PI,offset:c.oscillatorSigma*extra(),drift:c.driftSigma*extra()});
    }
    const {noise,pointing,axes,rotation,offset,drift}=receivers.get(id);
    const site=paths[i].uplink?paths[i].from:paths[i].to;
    if(!sites.has(site))sites.set(site,Math.expm1(logSigma*extra()-squared(logSigma)/2));
    const weather=sites.get(site);
    const path=normal()*c.pathSigma;
    let fade;
    if(c.fadeSigma){
      fade=new Float64Array(times.length);
      fade[0]=normal()*c.fadeSigma;
      for(let j=1;j<times.length;j++){
        const a=Math.exp(-(times[j]-times[j-1])/(c.fadeSeconds*1000));
        fade[j]=a*fade[j-1]+Math.sqrt(1-a*a)*c.fadeSigma*normal();
      }
      totals.fade+=mean(fade)/paths.length;
    }
    for(const [key,v] of Object.entries({path,noise,pointing,rotation,weather:weather*100,offset,drift}))totals[key]+=v/paths.length;
    return {loss:shared+path+pointing,noise,fade,effects:axes||offset||drift||weather?{axes,offset,drift,weather}:null};
  });
  return {values,totals};
}
function study(paths,c,histories,gate,progress,legWindows,nominal){
  const axis=c.axis,levels=[c[axis],...c.levels.filter(x=>x!==c[axis])];
  const runs=levels.map(value=>({value,nominal:null,shortest:[],seconds:paths.map(()=>[]),wins:0,success:0}));
  const factors=[];
  for(let j=-1;j<c.draws;j++){
    const sample=j===-1?null:perturbations(histories,paths,c,(c.seed+Math.imul(1299709,j+1))|0);
    if(sample)factors.push(sample.totals);
    let current=null;
    const scores=runs.map((run,k)=>{
      const settings={...c,[axis]:run.value};
      if(j===-1&&k===0)current=nominal;
      else if(!current||axis==='lossDb')current=histories.map((h,i)=>{
        const delta=sample?.values[i];
        return h.calculate(settings.lossDb+(delta?.loss??0),delta?.noise,delta?.fade,delta?.effects,
          f=>progress((j+1+(k+(i+f)/paths.length)/runs.length)/(c.draws+1)));
      });
      const {stats,shortestS}=allocate(paths,current,settings,gate,false,legWindows);
      const seconds=stats.map(r=>r.allocatedS);
      if(j===-1)run.nominal=seconds;
      else{
        run.shortest.push(shortestS);
        run.success+=Number(shortestS+1e-9>=c.requirement);
        seconds.forEach((v,i)=>run.seconds[i].push(v));
      }
      progress((j+1+(k+1)/runs.length)/(c.draws+1));
      return shortestS;
    });
    if(sample){
      const top=scores.reduce((a,b)=>Math.max(a,b),-Infinity),ties=scores.filter(v=>v>=top-1e-9).length;
      scores.forEach((v,i)=>{if(v>=top-1e-9)runs[i].wins+=1/ties;});
    }
  }
  return {axis,factors,rows:runs.map(r=>{
    const drivers=Object.keys(factors[0]).map(name=>({name,r:correlation(factors.map(x=>x[name]),r.shortest)}))
      .filter(x=>x.r!=null).sort((a,b)=>Math.abs(b.r)-Math.abs(a.r));
    return {...r,ci:wilson(r.success,c.draws),probability:r.success/c.draws,winShare:r.wins/c.draws,
      drivers,p05:percentile(r.shortest,.05),median:percentile(r.shortest,.5),p95:percentile(r.shortest,.95),
      perPath:r.seconds.map(a=>({median:percentile(a,.5),probability:a.filter(v=>v+1e-9>=c.requirement).length/c.draws}))};
  })};
}
export function normalizeRFOperations(raw){
  check(raw&&typeof raw==='object'&&!Array.isArray(raw),'Choose a receiver operations study.');
  const {ids,start,end,axis='channels',levels=[],gate='',pool='receiver',overloadScope='path'}=raw;
  const key=id=>typeof id==='string'&&/^[\w:.-]{1,220}$/.test(id);
  check(Array.isArray(ids)&&ids.length>0&&ids.every(key)&&new Set(ids).size===ids.length,'Choose at least one distinct RF path.');
  check([start,end].every(t=>Number.isSafeInteger(t)&&Math.abs(t)<=8.64e15)&&end>start,'Choose a valid UTC analysis window.');
  check(gate===''||key(gate),'Choose an availability interval.');
  check(['path','pool'].includes(overloadScope),'Choose a valid overload scope.');
  check(['receiver','platform','path'].includes(pool),'Choose a resource pool.');
  check(tradeAxes.includes(axis)&&Array.isArray(levels)&&new Set(levels).size===levels.length,'Choose distinct alternatives.');
  const config={ids:[...ids],start,end,pool,gate,overloadScope,axis,levels:levels.map(n=>field(axis,n))};
  if(raw.oscillator){
    check(typeof raw.oscillator.name==='string'&&raw.oscillator.name.length<=90,'Check the oscillator profile name.');
    config.oscillator={name:raw.oscillator.name,...normalizeClock(raw.oscillator)};
  }
  if(raw.legConstraints===true)config.legConstraints=true;
  check(['all','single','none'].includes(raw.observationMode??'all'),'Choose which receiver observations to retain.');
  if(raw.observationMode&&raw.observationMode!=='all')config.observationMode=raw.observationMode;
  for(const [key,[,def]] of Object.entries(operationFields))config[key]=field(key,raw[key]??def);
  check(config.tuneHigh>config.tuneLow,'The upper tuning frequency must exceed the lower frequency.');
  check(Math.abs(config.iqTone)<config.iqRate/2,'Choose a tone below half the complex sample rate.');
  return config;
}
export function receiverPool(path,config){
  return config.pool==='path'?path.id:config.pool==='receiver'&&path.receiverId?path.receiverId:path.to;
}
// Keep a saved multi-receiver comparison unless a different link or device
// is targeted. An unassigned path shares only with other unassigned paths.
export function selectReceiverPaths(paths,selected,saved,lookup){
  const byId=new Map(paths.map(path=>[path.id,path]));
  const stale=saved?.ids.some(id=>!byId.has(id));
  const previous=saved&&!stale?saved.ids.map(id=>byId.get(id)):[];
  const device=lookup(selected),hardware=!!device?.hardware;
  const match=p=>[p.id,p.route,p.owner,p.receiverId,p.profile.rfSignalId,p.profile.rfEnvironmentId,p.profile.rfChannelId,
    lookup(p.receiverId)?.refs?.device,lookup(p.profile.rfSignalId)?.refs?.device].includes(selected);
  const direct=selected&&paths.find(match);
  const target=direct??previous[0]??paths[0];
  const same=p=>(p.receiverId??p.to)===(target.receiverId??target.to);
  const defaults=paths.filter(same);
  const reset=direct&&(hardware?previous.some(p=>!same(p))||!previous.some(match):!previous.includes(direct));
  return {defaults,chosen:previous.length&&!reset?previous:[...defaults],stale,target,reset:!!reset,overflow:false};
}
const keyOf=row=>row.path+'|'+row.code+'|'+row.channel+'|'+row.reason;
function append(rows,item){
  if(item.end<=item.start)return;
  const last=rows.at(-1);
  if(last&&last.end===item.start&&keyOf(last)===keyOf(item)){
    last.end=item.end;last.dataMB+=item.dataMB;last.energyWh+=item.energyWh;
  }else rows.push(item);
}
function merged(intervals){
  const out=[];
  for(const row of [...intervals].sort((a,b)=>a.start-b.start)){
    const previous=out.at(-1);
    if(previous&&previous.end>=row.start)previous.end=Math.max(previous.end,row.end);
    else out.push({start:row.start,end:row.end});
  }
  return out;
}
const seconds=rows=>total(rows.map(r=>r.end-r.start))/1000;

// Non-preemptive priority dispatch at each event. Occupied channels stay
// reserved across adjacent modulation changes. A blocked request can retry.
export function allocate(paths,segments,c,gate=null,detail=true,legWindows=null){
  const bookings=paths.map(()=>[]),pools=new Map();
  const stats=paths.map((path,i)=>({name:path.name,id:path.id,pool:receiverPool(path,c),visibleS:0,qualifiedS:0,
    allocatedS:0,recordedMB:0,deliveredMB:0,energyWh:0,occupiedS:0,reason:{}}));
  for(let i=0;i<paths.length;i++){
    const id=stats[i].pool;
    if(!pools.has(id))pools.set(id,[]);
    pools.get(id).push(i);
    for(const s of segments[i]){
      if(s.visible)stats[i].visibleS+=(s.end-s.start)/1000;
      if(s.code==='ready')stats[i].qualifiedS+=(s.end-s.start)/1000;
    }
  }
  for(const indices of pools.values()){
    const cutSet=new Set([c.start,c.end]),index=new Map(indices.map(i=>[i,0]));
    for(const i of indices)for(const s of segments[i]){cutSet.add(s.start);cutSet.add(s.end);}
    if(gate)for(const g of gate)for(const t of [g.start,g.end])if(t>c.start&&t<c.end)cutSet.add(t);
    const cursor=legWindows?new Uint32Array(paths.length):null;
    if(legWindows)for(const i of indices)for(const w of legWindows[i]){
      for(const t of [w.start,w.end])if(t>c.start&&t<c.end)cutSet.add(t);
    }
    const cuts=[...cutSet].sort((a,b)=>a-b);
    let time=c.start,k=1,g=0,remainingWh=c.energyWh||Infinity,remainingMB=c.storageMB||Infinity;
    const slots=Array.from({length:Math.min(c.channels,indices.length)},(_,i)=>({id:i+1,last:null,busy:null}));
    const recovery=new Map();
    while(time<c.end){
      while(cuts[k]<=time)k++;
      let next=cuts[k];
      if(gate)while(gate[g]?.end<=time)g++;
      const enabled=!gate||(gate[g]?.start<=time);
      const available=new Map(),reasons=new Map();
      for(const i of indices){
        const rows=segments[i];
        let j=index.get(i);
        while(rows[j]?.end<=time)j++;
        index.set(i,j);
        const s=rows[j];
        if(!s||s.start>time)continue;
        if(s.code==='overload')for(const j of c.overloadScope==='pool'?indices:[i]){
          recovery.set(j,Math.max(recovery.get(j)??-Infinity,s.end+ms(c.recover)));
        }
      }
      for(const i of indices){
        const s=segments[i][index.get(i)],p=paths[i].profile;
        if(!s||s.start>time||s.code!=='ready')continue;
        const ready=recovery.get(i);
        const windows=legWindows?.[i];
        if(windows)while(windows[cursor[i]]?.end<=time)cursor[i]++;
        if(!enabled)reasons.set(i,'Unavailable');
        else if(windows&&!(windows[cursor[i]]?.start<=time))reasons.set(i,'Hop constraint');
        else if(ready>time){next=Math.min(next,ready);reasons.set(i,'Overload recovery');}
        else if(p.rxMHz-p.bandwidthMHz/2<c.tuneLow-1e-9||p.rxMHz+p.bandwidthMHz/2>c.tuneHigh+1e-9)reasons.set(i,'Tuning range');
        else if(remainingWh<=0&&c.loadW>0)reasons.set(i,'Energy exhausted');
        else if(remainingMB<=0&&(p.service==='passive'?c.recordMbps:s.rate)>0)reasons.set(i,'Storage full');
        else available.set(i,s);
      }
      for(const slot of slots)if(slot.busy!=null){
        if(time>=slot.settled)slot.last=paths[slot.busy].profile.rxMHz;
        if(!available.has(slot.busy))slot.busy=null;
      }
      let lo=Infinity,hi=-Infinity;
      function bounds(i){
        const {rxMHz:f,bandwidthMHz:b}=paths[i].profile;
        return [Math.min(lo,f-b/2),Math.max(hi,f+b/2)];
      }
      for(const slot of slots)if(slot.busy!=null)[lo,hi]=bounds(slot.busy);
      for(const i of available.keys()){
        if(slots.some(s=>s.busy===i))continue;
        const f=paths[i].profile.rxMHz;
        const slot=slots.find(s=>s.busy==null&&s.last===f)??slots.find(s=>s.busy==null&&s.last==null)??slots.find(s=>s.busy==null);
        const [a,b]=bounds(i);
        if(!slot)reasons.set(i,'Channel busy');
        else if(c.spanMHz>0&&b-a>c.spanMHz+1e-9)reasons.set(i,'Shared bandwidth');
        else{
          lo=a;hi=b;slot.busy=i;
          slot.settled=time+(slot.last!=null&&slot.last!==f?ms(c.retune):0);
          slot.lock=slot.settled+ms(c.acquire);
        }
      }
      let watts=0,writeRate=0;
      for(const slot of slots)if(slot.busy!=null){
        watts+=c.loadW;
        if(slot.settled>time)next=Math.min(next,slot.settled);
        else if(slot.lock>time)next=Math.min(next,slot.lock);
        else writeRate+=(paths[slot.busy].profile.service==='passive'?c.recordMbps:available.get(slot.busy).rate)/8;
      }
      // Quantize capacity endpoints down to a complete UTC millisecond.
      const whMs=watts?Math.floor(remainingWh*3600000/watts+1e-7):Infinity;
      const mbMs=writeRate?Math.floor(remainingMB*1000/writeRate+1e-7):Infinity;
      if(!whMs||!mbMs){
        if(!whMs)remainingWh=0;
        if(!mbMs)remainingMB=0;
        continue;
      }
      next=Math.min(next,time+whMs,time+mbMs);
      const dt=(next-time)/1000;
      check(dt>0,'Invalid receiver transition.');
      remainingWh=Math.max(0,remainingWh-watts*dt/3600);
      remainingMB=Math.max(0,remainingMB-writeRate*dt);
      for(const i of indices){
        const s=stats[i],slot=slots.find(q=>q.busy===i),raw=segments[i][index.get(i)];
        const locked=slot&&slot.lock<=time;
        const code=locked?'locked':slot?'setup':reasons.has(i)?'rejected':raw?.code??'unknown';
        const reason=locked?'Locked':slot?(slot.settled>time?'Retuning':'Acquiring'):reasons.get(i)??raw?.reason??'No ephemeris';
        const mb=locked?(paths[i].profile.service==='passive'?c.recordMbps:available.get(i).rate)*dt/8:0;
        const wh=slot?c.loadW*dt/3600:0;
        if(slot)s.occupiedS+=dt;
        if(locked){
          s.allocatedS+=dt;s.recordedMB+=mb;
          if(paths[i].profile.service!=='passive')s.deliveredMB+=mb;
        }
        s.energyWh+=wh;
        if(detail){
          s.reason[reason]=(s.reason[reason]??0)+dt;
          append(bookings[i],{start:time,end:next,path:i,channel:slot?.id??null,code,reason,dataMB:mb,energyWh:wh});
        }
      }
      time=next;
    }
  }
  const byPath=bookings.map(b=>b.filter(q=>q.code==='locked'));
  return {stats,bookings,byPath,unionS:seconds(merged(byPath.flat())),shortestS:min(stats.map(s=>s.allocatedS))};

}

// The local estimator reads only valid observations, never simulated truth.
// Center each least-squares fit on the requested time and reject angle wraps
// too close to the ambiguous ±180° branch.
export function estimateSamples(records,index,settings){
  const item=records[index],left=Math.floor((settings.fitCount-1)/2);
  if(!item?.observed)return null;
  const valid=records.slice(Math.max(0,index-left),index+settings.fitCount-left).filter(x=>x.observed&&x.window===item.window);
  if(valid.length<3)return null;
  const xs=valid.map(x=>(x.time-item.time)/1000),center=mean(xs);
  const ss=total(xs.map(x=>squared(x-center)));
  if(!ss)return null;
  const leverage=1/valid.length+center*center/ss;
  const sigma=[settings.delaySigma,settings.frequencySigma,settings.angleSigma];
  const result=item.observed.map((a,k)=>{
    if(!finite(a)||valid.some(x=>!finite(x.observed[k])))return null;
    const y=valid.map(x=>k===2?wrap(x.observed[k]-a):x.observed[k]-a);
    if(k===2&&y.some(d=>Math.abs(d)>150))return null;
    const slope=total(xs.map((x,i)=>(x-center)*y[i]))/ss;
    const intercept=mean(y)-center*slope;
    const scatter=total(y.map((v,i)=>squared(v-intercept-slope*xs[i])))/(valid.length-2);
    const value=a+intercept;
    return {value:k===2?wrap(value):value,slope,half95:1.959964*Math.sqrt(leverage*Math.max(scatter,squared(sigma[k])))};
  });
  return result;
}
const residual=(a,b,k)=>finite(a)&&finite(b)?(k===2?wrap(a-b):a-b):null;
function sampleStats(records){
  const counts={detected:0,missed:0,quiet:0,falseAlarm:0,missing:0};
  for(const r of records)counts[r.status]++;
  const metrics=[0,1,2].map(k=>{
    const errors=[],fitted=[];
    let within=0;
    for(const r of records){
      const e=residual(r.observed?.[k],r.truth?.[k],k);
      if(finite(e))errors.push(e);
      const d=residual(r.fit?.[k]?.value,r.truth?.[k],k);
      if(finite(d)){
        fitted.push(d);
        within+=Number(Math.abs(d)<=r.fit[k].half95);
      }
    }
    return {bias:mean(errors),rms:errors.length?Math.sqrt(mean(errors.map(squared))):null,
      fitRms:fitted.length?Math.sqrt(mean(fitted.map(squared))):null,
      within:fitted.length?within/fitted.length:null,fitted:fitted.length};
  });
  return {counts,metrics};
}
// A receiver pool shares one oscillator across all its simultaneous channels.
// Build one ordered sample grid per pool, including time through gaps. The
// snapshot keeps saved RF studies reproducible after future profile edits.
function pooledClocks(paths,result,c,cadence){
  const groups=new Map();
  for(const [i,windows] of result.byPath.entries()){
    const id=receiverPool(paths[i],c);
    if(!groups.has(id))groups.set(id,new Set([c.start]));
    const grid=groups.get(id);
    for(const w of windows){
      const first=c.start+cadence*Math.ceil((w.start-c.start)/cadence);
      for(let t=first;t<w.end;t+=cadence){
        grid.add(t);
      }
    }
  }
  for(const [id,grid] of groups){
    const times=Array.from(grid).sort((a,b)=>a-b);
    let seed=c.oscillator.seed;
    for(const k of String(id))seed=Math.imul(seed^k.charCodeAt(0),16777619)>>>0;
    const states=clockSeries({...c.oscillator,seed},times.map(t=>(t-c.start)/1000));
    groups.set(id,new Map(times.map((t,i)=>[t,states[i]])));
  }
  return paths.map(p=>groups.get(receiverPool(p,c)));
}
function observe(paths,readers,result,c,report){
  const {normal,uniform}=stream(c.seed^0xb1692b1),cadence=ms(c.sampleS);
  const common=new Map(),a=Math.sqrt(c.commonPct/100),b=Math.sqrt(1-c.commonPct/100);
  const clocks=c.oscillator?pooledClocks(paths,result,c,cadence):null;
  const series=result.byPath.map((list,i)=>{
    const records=[];
    for(const [window,interval] of list.entries()){
      const first=c.start+cadence*Math.ceil((interval.start-c.start)/cadence);
      for(let time=first;time<interval.end;time+=cadence){
        const elapsed=(time-c.start)/1000;
        const on=(time-c.start)%ms(c.periodS)<ms(c.periodS)*c.dutyPct/100;
        const raw=readers[i](time);
        const status=!raw||uniform()*100<c.missingPct?'missing':on?
          (uniform()*100<c.detectPct?'detected':'missed'):(uniform()*100<c.falsePct?'falseAlarm':'quiet');
        const truth=on&&raw?[1e6*(raw.delayS||raw.rangeKm/299792.458)+(raw.groupDelayNs??0)/1000,
          raw.dopplerHz+(raw.frequencyErrorHz??0),Math.abs(Math.sin(raw.rxOff*Math.PI/180))>1e-7?wrap(raw.rxAz):null]:null;
        const oscillator=clocks?.[i].get(time);
        let observed;
        if(status==='detected'){
          if(!common.has(time))common.set(time,[normal(),normal()]);
          const jitter=common.get(time);
          observed=[truth[0]+c.clockUs+c.driftPpm*elapsed+c.delaySigma*(a*jitter[0]+b*normal()),
            truth[1]+c.offsetHz+c.driftHzS*elapsed+c.frequencySigma*(a*jitter[1]+b*normal()),
            truth[2]==null?null:wrap(truth[2]+c.angleSigma*normal())];
          if(oscillator){
            observed[0]+=1e6*oscillator.biasS;
            // A fast receiver reference makes the apparent input frequency lower.
            observed[1]-=1e6*paths[i].profile.rxMHz*oscillator.fractional;
          }
        }
        const budget=raw&&c.lossDb?raw.replay(-c.lossDb,0):raw;
        records.push({window,time,status,truth,observed,snrDb:budget?.sinrDb??null,
          ...(oscillator?{receiverTimeNs:oscillator.biasS*1e9,receiverRatePpb:oscillator.fractional*1e9}:{})});
        if(records.length%256===0)report((i+.5*(time-c.start)/(c.end-c.start))/paths.length);
      }
    }
    for(let j=0;j<records.length;j++){
      const r=records[j];
      r.fit=estimateSamples(records,j,c);
      if(j%256===0)report((i+.5+.5*j/records.length)/paths.length);
    }
    return {records,...sampleStats(records)};
  });
  const pairs=[];
  if(c.observationMode==='single')return {series,pairs};
  for(let i=0;i<paths.length;i++)for(let j=i+1;j<paths.length;j++){
    if(paths[i].from!==paths[j].from||paths[i].to===paths[j].to)continue;
    const matches=[],other=series[j].records;
    let k=0;
    for(const x of series[i].records){
      while(k<other.length&&other[k].time<x.time)k++;
      const y=other[k];
      if(!x.observed||!y?.observed||x.time!==y.time)continue;
      const transform=field=>[0,1,2].map(k=>residual(x[field][k],y[field][k],k));
      const obs=transform('observed'),truth=transform('truth');
      matches.push({time:x.time,observed:obs,truth,err:obs.map((v,k)=>residual(v,truth[k],k))});
    }
    pairs.push({i,j,matches,sigma:[c.delaySigma*Math.SQRT2*b,c.frequencySigma*Math.SQRT2*b,c.angleSigma*Math.SQRT2]});
  }
  return {series,pairs};
}

// A narrow baseband calibration tone. Only simulated values enter this function.
export function complexSample(c,sinrDb,i){
  check(finite(sinrDb),'Select a detected sample with known in-band power.');
  // Two Box-Muller draws consume four uniform advances per I/Q sample.
  const random=stream((c.seed^0xa3b6e22d)+Math.imul(i,4*0x6d2b79f5));
  const scale=Math.sqrt(.5*10**(-sinrDb/10));
  const phase=2*Math.PI*c.iqTone*i/c.iqRate;
  return {us:1000*i/c.iqRate,i:Math.cos(phase)+random.normal()*scale,q:Math.sin(phase)+random.normal()*scale};
}
export function complexPreview(c,sinrDb){
  return Array.from({length:c.iqCount},(_,i)=>complexSample(c,sinrDb,i));
}
// Limit the replay cache, never the search. Long studies recompute uncached
// samples when revisiting the same path under another uncertainty draw.
const replayEntries=8192;
export function rfOperationsCost(paths,raw,trades=false){
  const c=normalizeRFOperations(raw),duration=c.end-c.start;
  const slots=Math.ceil(duration/ms(c.sampleS));
  const samples=(1+Math.ceil(duration/Math.ceil(ms(c.step)/2)))*paths.length;
  const cases=trades?1+c.levels.filter(v=>v!==c[c.axis]).length:1;
  const observations=c.observationMode==='none'?0:slots*paths.length;
  const groups=new Map();
  let pairs=0;
  if(!c.observationMode)for(const {from,to} of paths){
    if(!groups.has(from))groups.set(from,{total:0,targets:new Map()});
    const group=groups.get(from),same=group.targets.get(to)??0;
    pairs+=group.total++-same;
    group.targets.set(to,same+1);
  }
  const differences=pairs*slots;
  const evaluations=samples*(trades?(1+c.draws)*(c.axis==='lossDb'?cases:1):1);
  const allocations=trades?(1+c.draws)*cases:1;
  const memoryMiB=48+Math.ceil((samples*(384+(trades&&c.fadeSigma?16:0))+
    observations*(c.oscillator?3072:2560)+differences*896+
    (trades?Math.min(samples,replayEntries)*8192+c.draws*(512+cases*(1+paths.length)*40):0))/1048576);
  const toneMiB=Math.ceil(c.iqCount*512/1048576);
  const fitWork=observations*Math.min(slots,c.fitCount);
  const large=memoryMiB>=256||samples>=70000||evaluations>=4500000||observations>=120000||
    differences>=120000||allocations>=100000||fitWork>=10000000;
  return {samples,evaluations,allocations,observations,differences,cases,memoryMiB,toneMiB,large};
}
export function runOperations(paths,raw,readers,{gate=null,legWindows=null,trades=false,progress=()=>{}}={}){
  const c=normalizeRFOperations(raw);
  check(paths.length===c.ids.length&&paths.every((path,i)=>path.id===c.ids[i]&&typeof readers[i]==='function'),'Choose the active RF paths again.');
  check(!c.gate||gate!=null,'Apply the selected availability constraint.');
  if(!c.legConstraints)legWindows=null;
  else check(Array.isArray(legWindows)&&legWindows.length===paths.length&&legWindows.every(Array.isArray),'Apply the selected hop constraints.');
  const cache=trades?Math.floor(replayEntries/paths.length):0;
  const histories=paths.map((p,i)=>history(p,readers[i],c,cache,trades));
  let last=0;
  const report=f=>{if(performance.now()-last>140){progress(f);last=performance.now();}};
  const scale=trades ? .16 : 1;
  const nominal=histories.map((h,i)=>h.calculate(c.lossDb,0,null,null,f=>report(scale*.45*(i+f)/paths.length)));
  check(nominal.some(list=>list.some(x=>x.code!=='missing')),'No valid trajectory samples in this period.');
  const allocation=allocate(paths,nominal,c,gate,true,legWindows);
  progress(scale*.45);
  const observations=c.observationMode==='none'?null:observe(paths,readers,allocation,c,n=>report(scale*(.45+.55*n)));
  const trade=trades?study(paths,c,histories,gate,n=>report(scale+(1-scale)*n),legWindows,nominal):null;
  progress(1);
  return {modelVersion:2,settings:c,allocation,observations,trade};
}
