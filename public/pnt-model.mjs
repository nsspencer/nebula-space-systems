import {platforms,interval,pntWorkspace,ready} from './pnt-settings.mjs';
import {clockSeries,holdover,empiricalAllan,stability} from './pnt-clock.mjs';
import {solveGnssEpoch,nominalGnssSatellites,gnssLocalFrame,earthOccluded} from './pnt-gnss.mjs';
import {transferSeries} from './pnt-transfer.mjs';
import {makePoseReader} from './pnt-pose.mjs';
import {makeHardware} from './pnt-hardware.mjs';
import {deckAntenna} from './rf-antenna.mjs';
import {installedClock,installedTiming,installationNode} from './rf-installation.mjs';
import {satelliteRecord,stateAt} from './astro.mjs';
import {preciseEarthFixed} from './forces.mjs';
import {movingStation} from './geography.mjs';
import {trajectoryBounds} from './trajectory.mjs';

const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0), sub=(a,b)=>a.map((x,i)=>x-b[i]);
const norm=v=>Math.hypot(...v);
const unit=v=>{const n=norm(v);return v.map(x=>x/n);};
const xyz=v=>[v.x*1000,v.y*1000,v.z*1000];
const nano=x=>x==null?null:x*1e9;
const C=299792458;
export const measurementHeader=['Transmitter','UTC','Az · °','El · °','Pseudorange · m','Doppler · Hz','Code residual · m','Rate residual · m/s','Code σ · m','Rate σ · m/s','Truth range · m','Truth rate · m/s','Measured rate · m/s','Flight · s','Tx clock · s','Tx fractional rate','X · m','Y · m','Z · m','Vx · m/s','Vy · m/s','Vz · m/s','Receiver truth X · m','Receiver truth Y · m','Receiver truth Z · m','Receiver truth Vx · m/s','Receiver truth Vy · m/s','Receiver truth Vz · m/s','Receiver truth bias · s','Receiver truth fractional rate','Solution'];
export function measurementRows(e){
  const iso=new Date(e.time).toISOString();
  return e.nav.observations.map(o=>[o.id,iso,o.azDeg,o.elDeg,o.pseudorangeM,o.dopplerHz,o.codeResidualM??null,o.rateResidualMps??null,
    o.codeSigmaM,o.rateSigmaMps,o.rangeM,o.rangeRateMps,o.measuredRateMps,o.lightTimeS,o.txClockErrorS,o.txDriftError,
    ...o.position,...o.velocity,...e.truth.position,...e.truth.velocity,e.clock.biasS,e.clock.fractional,e.nav.available?'Fix':e.nav.reason,
    ...measurementFields.map(([k])=>o.hardware?.[k]??o[k]??null),...(o.hardware?.offsetM??missingVector),...(o.hardware?.offsetRateMps??missingVector)]);
}
const missingVector=[null,null,null];
const measurementFields=[['antenna','Receive antenna'],['status','Tracking state'],['cn0DbHz','C/N₀ · dB-Hz'],['offDeg','Off axis · °'],
  ['gainDbi','Receive gain · dBi'],['txOffDeg','Tx off nadir · °'],['txEirpDbw','Tx EIRP · dBW'],['receivedDbw','Rx power · dBW'],
  ['polarizationDb','Polarization loss · dB'],['leverRangeM','Lever range · m'],['leverRateMps','Lever rate · m/s'],
  ['codeBiasM','Code delay · m'],['pcvM','Phase variation · m'],['pcvRateMps','Phase rate · m/s'],
  ['appliedCodeM','Applied delay · m'],['appliedRateMps','Applied phase rate · m/s']];
measurementHeader.push(...measurementFields.map(f=>f[1]),'Offset x · m','Offset y · m','Offset z · m','Offset vx · m/s','Offset vy · m/s','Offset vz · m/s');
export const receptionHeader=['Signal','UTC','Antenna','Selected','State','Reason','C/N₀ · dB-Hz','Margin · dB','Off axis · °','Azimuth in antenna · °',
  'Gain · dBi','Polarization loss · dB','Tx off nadir · °','Tx EIRP · dBW','Received · dBW','Sky elevation · °','Sky azimuth · °'];
export function receptionRows(e){
  const iso=new Date(e.time).toISOString();
  return (e.nav.links??[]).flatMap(({id,azDeg,elDeg,hardware:h})=>h.channels.map((ch,j)=>{
    const selected=h.accepted&&h.antennaIndex===j;
    return [id,iso,ch.antenna,selected?'Yes':'No',selected?h.status:ch.status,ch.reason??'',ch.cn0DbHz,ch.marginDb,ch.offDeg,ch.azDeg,
      ch.gainDbi,ch.polarizationDb,ch.txOffDeg,ch.txEirpDbw,ch.receivedDbw,elDeg,azDeg].map(x=>x??null);
  }));
}
const angle=(a,b)=>2*Math.asin(Math.min(1,norm(sub(a,b))/2))*180/Math.PI*3600;
const rate=(v,u,r)=>v.map((x,i)=>(x-u[i]*dot(v,u))/r);

// Evaluate actual Studio trajectories at receive or transmit time. Use a split
// Julian offset here to retain sub-ms resolution across the signal flight.
export function readPlatform(obj,start,lib){
  if(!obj)throw Error('Select an available scenario endpoint.');
  if(obj.point){
    const p=obj.point;
    if(p.geometry?.kind==='route')return t=>{
      const x=movingStation(p,start+t*1000,lib);
      return x&&{position:xyz(x.fixed),velocity:x.rate.map(u=>1000*u)};
    };
    const position=xyz(lib.geodeticToEcf({latitude:p.latitude*Math.PI/180,longitude:p.longitude*Math.PI/180,height:p.heightKm??0}));
    return ()=>({position,velocity:[0,0,0]});
  }
  const r=obj.record,o=satelliteRecord(r,lib),b=trajectoryBounds(r);
  const minutes=(start/86400000+2440587.5-o.jdsatepoch)*1440;
  const read=t=>{
    const time=start+t*1000;
    if(time<b.analysisStart||time>b.end)return null;
    const state=o.custom?stateAt(o,time,lib):lib.sgp4(o,minutes+t/60);
    if(!state?.velocity||!state.position)return null;
    const fixed=preciseEarthFixed(state,time,o.custom?.forces);
    return {position:xyz(fixed.position),velocity:xyz(fixed.velocity)};
  };
  read.orbit=o;
  return read;
}
function requireState(read,t,name){
  const x=read(t);
  if(!x||![...x.position,...x.velocity].every(Number.isFinite))
    throw Error(name+' has no valid state at +'+t+' s. Check the analysis interval and trajectory bounds.');
  return x;
}

// A pointing command is defined in the rotating ECEF frame. Differentiate
// the unit sightline in that frame. No commanded torque or thrust is applied.
export function guidance(truth,fix,other){
  const out={};
  if(other){
    const d=sub(other.position,truth.position),r=norm(d);
    out.inView=r>0&&!earthOccluded(truth.position,other.position);
    if(out.inView)out.distanceM=r;
  }
  if(!fix?.available)return out;
  const e=sub(fix.position,truth.position),local=gnssLocalFrame(truth.position);
  out.eastM=dot(local.east,e);out.northM=dot(local.north,e);out.upM=dot(local.up,e);
  out.horizontalM=Math.hypot(out.eastM,out.northM);
  if(norm(truth.velocity)>.01&&norm(fix.velocity)>.01){
    const along=unit(truth.velocity);
    out.alongM=dot(along,e);
    out.crossM=norm(e.map((x,i)=>x-along[i]*out.alongM));
    out.trackArcsec=angle(along,unit(fix.velocity));
  }
  if(!out.inView)return out;
  const real=unit(sub(other.position,truth.position)),d=sub(other.position,fix.position),r=norm(d);
  if(r<1e-6)return out;
  const u=unit(d),v=sub(other.velocity,fix.velocity);
  const du=rate(v,u,r),truthRate=rate(sub(other.velocity,truth.velocity),real,out.distanceM);
  const tangent=gnssLocalFrame(fix.position);
  return {...out,azDeg:(Math.atan2(dot(tangent.east,u),dot(tangent.north,u))*180/Math.PI+360)%360,
    elDeg:Math.asin(Math.max(-1,Math.min(1,dot(tangent.up,u))))*180/Math.PI,command:u,commandRate:du,
    rangeErrorM:r-out.distanceM,closingMps:-dot(u,v),pointingArcsec:angle(real,u),
    slewErrorArcsecS:norm(sub(du,truthRate))*180/Math.PI*3600};
}
export function stabilityRows(c,times,samples){
  const phase=samples.map(q=>q.biasS),dt=times[1]-times[0];
  if(Math.abs(times.at(-1)-times.at(-2)-dt)>1e-6)phase.pop();
  const rows=[];
  for(let m=1;m*2<phase.length;m*=2){
    const tau=m*dt;
    rows.push({tau,predicted:stability(c,tau),observed:empiricalAllan(phase,dt,m),pairs:phase.length-2*m});
  }
  return rows;
}
function metrics(rows,key){
  const x=rows.map(a=>a[key]).filter(Number.isFinite).map(Math.abs).sort((a,b)=>a-b);
  const n=x.length;
  return {count:n,p95:n?x[Math.ceil(n*.95)-1]:null,max:n?x.at(-1):null,
    rms:n?Math.sqrt(x.reduce((s,y)=>s+y*y,0)/n):null};
}
export function summary(rows,c){
  const stats={},limits=c.limits;
  for(const key of ['positionM','velocityMps','timingNs','timingPpb','pointingArcsec','phaseNs','relativeNs','transferNs','gnssNs','pdop','trackArcsec','horizontalM','upM'])stats[key]=metrics(rows,key);
  // Keep diagnostics on rejected epochs in the history, but compare PDOP
  // on exactly the same accepted set as the position and velocity errors.
  if(c.gnss?.maxPdop)stats.pdop=metrics(rows.filter(r=>r.fix),'pdop');
  const fixes=rows.filter(x=>x.fix).length;
  const availability=100*fixes/rows.length;
  const bands={positionM:limits.positionM,velocityMps:limits.velocityMps,timingNs:limits.timeLimitNs,timingPpb:limits.frequencyLimitPpb,
    pointingArcsec:limits.pointingArcsec};
  const checks=Object.entries(bands).filter(([key,v])=>v>0&&
    (key!=='pointingArcsec'||c.guide)&&(c.source!=='off'||key.startsWith('timing'))).map(([key,limit])=>{
      const {p95,max,count,rms}=stats[key];
      return {key,limit,p95,max,count,rms,passed:count?p95<=limit:null,margin:count?limit-p95:null};
    });
  let longest=0,since=null;
  for(const r of rows){
    if(!r.fix)since??=r.t;
    if(since!=null)longest=Math.max(longest,r.t-since);
    if(r.fix)since=null;
  }
  const usable=rows.filter(r=>checks.every(({key,limit})=>key==='pointingArcsec'&&!r.inView||
    Number.isFinite(r[key])&&Math.abs(r[key])<=limit)&&(c.source==='off'||r.fix)).length;
  return {stats,availability,fixes,longest,checks,usable:100*usable/rows.length,
    timingAvailability:100*stats.timingNs.count/rows.length,exchanges:rows.filter(x=>x.updated).length,
    visibility:rows.filter(r=>r.inView).length};
}
function finish(steps){
  let step;
  do{step=steps.next();}while(!step.done);
  const {result,inspect}=step.value;
  return {result,inspect};
}
export function runPnt(p,input,lib,onProgress){
  return finish(pntEpochs(p,input,lib,onProgress));
}
function* pntEpochs(p,input,lib,onProgress=()=>{},saved){
  const bank=pntWorkspace(p,input),c=bank.studies.find(s=>s.id===bank.active);
  if(!c)throw Error('Choose a receiver.');ready(c);
  const period=interval(p,c),{start,end,step,count}=period;
  const times=Array.from({length:count},(_,i)=>Math.min(i*step,end-start)/1000);
  const objects=platforms(p),readers=new Map();
  function reader(id){
    if(!readers.has(id))readers.set(id,readPlatform(objects.get(id),start,lib));
    return readers.get(id);
  }
  const state=(id,t)=>requireState(reader(id),t,objects.get(id).name);
  const linked=c.installationId&&installationNode(p,c.installationId,c.receiver);
  const installation=linked?.antenna.installation;
  if(linked){
    c.hardware={...c.hardware,enabled:true,antennas:[deckAntenna(linked)]};
    c.pose={mode:installation.attitude};
    c.installed={id:linked.id,name:linked.name,...installation};
  }
  const local=linked?{...installedClock(installation,start),id:linked.id,name:linked.name+' · installed'}:
    bank.clocks.find(x=>x.id===c.local);
  const ref=bank.clocks.find(x=>x.id===c.reference);
  const reference=ref.seed===local.seed?{...ref,seed:(ref.seed^0x41c64e6d)>>>0}:ref;
  const a=clockSeries(local,times),b=clockSeries(reference,times);
  const link=transferSeries(c.link,times,a,b,c.peer?t=>state(c.receiver,t):null,c.peer?t=>state(c.peer,t):null,local,reference);
  const sats=c.source==='scenario'?c.transmitters.map(id=>({id,stateAt:reader(id)})):
    nominalGnssSatellites((start-Date.parse('2016-12-31T23:59:43Z'))/1000);
  const mounted=c.source!=='off'&&c.hardware.enabled;
  const poseAt=mounted?makePoseReader({object:objects.get(c.receiver),start,lib,read:reader(c.receiver),pose:c.pose}):null;
  const hardware=mounted?makeHardware(c.hardware):null;
  const checkpoints=saved?.checkpoints.slice()??[],stride=64;
  if(saved&&mounted)hardware.restore(saved.tracker);
  function solve(i,receiver,want=false){
    const t=times[i];
    if(i&&c.outageDurationS&&times[i-1]<c.outageStartS&&t>=c.outageStartS+c.outageDurationS)hardware?.reset();
    if(c.source==='off'||t>=c.outageStartS&&t<c.outageStartS+c.outageDurationS){
      hardware?.reset();
      return {available:false,reason:c.source==='off'?'GNSS off':'Planned outage',observations:[],used:0,visible:0,geometric:0};
    }
    const cal=installation&&installedTiming(installation,start+t*1000);
    const clock=cal?{...a[i],biasS:a[i].biasS+cal.residualNs*1e-9,fractional:a[i].fractional+cal.ratePpb*1e-9}:a[i];
    return solveGnssEpoch({elapsedSeconds:t,receiver,clock,satellites:sats,options:c.gnss,seed:c.seed,includeObservations:want,
      hardware,pose:poseAt?.(t),calibration:c.calibration});
  }
  const rows=saved?.rows.slice()??[],selected=saved?.selected.slice()??c.hardware.antennas.map(()=>0);
  let {last=null,first=0,mt=0,my=0,tt=0,ty=0}=saved??{};
  // The clocks and transfer series are deterministic inputs to the receiver
  // loop. Rebuild them on resume. Preserve the online fit and acquisition
  // state so preceding GNSS solutions never need to be replayed.
  function checkpoint(){
    return {rows,selected,last,first,mt,my,tt,ty,checkpoints,tracker:hardware?.snapshot()};
  }
  // Sliding least-squares fit of consecutive receiver time estimates. Remove
  // expired observations using centered moments so long runs retain precision.
  function addFix(i,t,y,rate){
    if(!c.fitS)return {t,biasS:y,fractional:rate};
    while(first<i&&t-rows[first].t>c.fitS+1e-9){
      const n=i-first,r=rows[first++];
      if(n===1){mt=my=tt=ty=0;break;}
      const dt=r.t-mt,dy=r.clockEstimateNs*1e-9-my;
      mt-=dt/(n-1);my-=dy/(n-1);
      tt-=dt*(r.t-mt);ty-=dt*(r.clockEstimateNs*1e-9-my);
    }
    const n=i-first+1,dt=t-mt;
    mt+=dt/n;my+=(y-my)/n;
    tt+=dt*(t-mt);ty+=dt*(y-my);
    return {t,biasS:y,fractional:n>=3&&tt>0?ty/tt:rate};
  }
  for(let i=rows.length;i<count;i++){
    if(i%128===0)onProgress(i,count);
    if(i%stride===0)yield {i,count,checkpoint};
    if(mounted&&i%stride===0)checkpoints.push(hardware.snapshot());
    const t=times[i],rx=state(c.receiver,t),nav=solve(i,rx),l=link[i],clock=a[i];
    const rec=nav.reception;
    if(rec)for(const j of rec.selected)selected[j]++;
    const g=guidance(rx,nav,c.guide?state(c.guide,t):null);
    if(nav.available)last=addFix(i,t,nav.biasS,nav.fractional);
    else {first=i+1;mt=my=tt=ty=0;}
    // Estimate the correction from measurements alone. Never substitute a
    // truth state for a missing solution. PVT is unavailable while coasting.
    const gnssAgeS=last?t-last.t:null;
    const gnssNs=last?nano(clock.biasS-last.biasS-last.fractional*gnssAgeS):null;
    const gnssPpb=last?nano(clock.fractional-last.fractional):null;
    const phaseNs=nano(clock.biasS),frequencyPpb=nano(clock.fractional);
    const transferNs=nano(l.correctedS),transferPpb=nano(l.correctedY);
    const [timingNs,timingPpb]=c.timing==='free'?[phaseNs,frequencyPpb]:
      c.timing==='transfer'?[transferNs,transferPpb]:[gnssNs,gnssPpb];
    const cal=installation&&installedTiming(installation,start+t*1000);
    rows.push({...g,...l.stamps,...(cal&&{installedDelayNs:cal.rawNs,delayResidualNs:cal.residualNs,
      timingCalibrated:Number(cal.status==='valid'),calibrationStatus:cal.status}),ux:g.command?.[0],uy:g.command?.[1],uz:g.command?.[2],
      dux:g.commandRate?.[0],duy:g.commandRate?.[1],duz:g.commandRate?.[2],
      t,time:start+Math.round(t*1000),phaseNs,frequencyPpb,phaseSigmaNs:nano(clock.sigmaS),
      frequencySigmaPpb:nano(clock.sigmaY),phaseMeanNs:nano(clock.meanS),referenceNs:nano(b[i].biasS),
      fix:!!nav.available,valid:nav.available?1:0,reason:nav.available?'Fix':nav.reason,visible:nav.visible,used:nav.used,gdop:nav.gdop,pdop:nav.pdop,
      geometric:nav.geometric,blocked:rec?.blocked,weak:rec?.weak,acquiring:rec?.acquiring,other:rec?.other,
      switches:rec?.switches,minCn0:rec?.minCn0,meanCn0:rec?.meanCn0,
      hdop:nav.hdop,vdop:nav.vdop,tdop:nav.tdop,positionM:nav.positionErrorM,velocityMps:nav.velocityErrorMps,
      positionSigmaM:nav.positionSigmaM,velocitySigmaMps:nav.velocitySigmaMps,clockSigmaNs:nano(nav.clockSigmaS),
      clockEstimateNs:nano(nav.biasS),frequencyEstimatePpb:nano(nav.fractional),driftSigmaPpb:nano(nav.driftSigma),
      x:nav.position?.[0],y:nav.position?.[1],z:nav.position?.[2],vx:nav.velocity?.[0],vy:nav.velocity?.[1],vz:nav.velocity?.[2],
      codeRmsM:nav.codeRmsM,rateRmsMps:nav.rateRmsMps,coastRatePpb:nano(last?.fractional),gnssAgeS,gnssNs,gnssPpb,transferNs,transferPpb,
      relativeNs:nano(l.rawS),relativePpb:nano(l.rawY),transferSigmaNs:nano(l.sigmaS),transferSigmaPpb:nano(l.sigmaY),
      updated:l.updated,status:l.status,ageS:l.ageS,rangeM:l.rangeM,forwardS:l.forwardS,reverseS:l.reverseS,
      measuredNs:nano(l.measuredS),estimateNs:nano(l.estimateS),estimatePpb:nano(l.estimateY),innovationNs:nano(l.innovationS),
      timingNs,timingPpb,equivalentM:timingNs==null?null:timingNs*1e-9*C,
      carrierHz:timingPpb==null?null:timingPpb*c.gnss.carrierMHz*.001});
  }
  const trades=bank.clocks.map(profile=>({id:profile.id,name:profile.name,tauS:profile.tauS,...holdover(profile,c.limits)}));
  if(linked)trades.unshift({id:local.id,name:local.name,tauS:local.tauS,...holdover(local,c.limits)});
  const result={period,rows,summary:summary(rows,c),trades,stability:stabilityRows(local,times,a),c,local,reference,selected,
    name:objects.get(c.receiver).name,peer:c.peer?objects.get(c.peer).name:'Bench',guide:c.guide?objects.get(c.guide).name:''};
  // Inspection reconstructs noisy measurements deterministically. Avoid
  // cloning or retaining every satellite at every epoch in long studies.
  let nextIndex=-1;
  function inspect(i){
    if(!Number.isInteger(i)||i<0||i>=count)throw Error('Sample outside analysis interval.');
    // Recreate the exact acquisition and diversity history for random seeks.
    // Sequential exports use the running tracker without redundant replays.
    if(mounted&&i!==nextIndex){
      const block=Math.floor(i/stride);
      hardware.restore(checkpoints[block]);
      for(let j=block*stride;j<i;j++)solve(j,state(c.receiver,times[j]));
    }
    nextIndex=i+1;
    const truth=state(c.receiver,times[i]);
    return {i,time:rows[i].time,truth,clock:a[i],reference:b[i],link:link[i],nav:solve(i,truth,true)};
  }
  return {result,inspect,checkpoint};
}

export function caseSummary(r){
  const {c,summary:s,rows}=r;
  const mean=k=>rows.reduce((sum,x)=>sum+x[k],0)/rows.length;
  const n=rows.reduce((sum,x)=>sum+(x.visible??0),0);
  return {id:c.id,name:c.name,epochs:rows.length,fixes:s.fixes,availability:s.availability,longest:s.longest,
    geometric:mean('geometric'),tracked:mean('visible'),position:s.stats.positionM.p95,velocity:s.stats.velocityMps.p95,
    pdop:s.stats.pdop.p95,clock:s.stats.gnssNs.p95,
    gaps:rows.reduce((g,r,i)=>{
      if(!r.fix){
        if(i===0||rows[i-1].fix)g.push([r.t,r.t]);
        g.at(-1)[1]=rows[i+1]?.t??r.t;
      }
      return g;
    },[]),duration:rows.at(-1).t,
    cn0:c.hardware.enabled&&n?rows.reduce((sum,x)=>sum+(x.meanCn0??0)*x.visible,0)/n:null};
}

// Trial 1 is always the inspected realization. Retain only scalar summaries
// of subsequent draws, including failed solutions, for bounded memory use.
export function runEnsemble(p,input,lib,progress=()=>{}){
  return finish(pntExecution(p,input,lib,{progress}));
}

// Checkpoints stay in the owning window. A structured clone at a yield
// boundary can be supplied to a fresh worker with the same exact request.
export function* pntExecution(p,input,lib,{progress=()=>{},compare=false,saved,comparison=()=>{}}={}){
  const signature=()=>JSON.stringify([p,input,compare]);
  if(saved&&(saved.version!==1||saved.inputs!==signature()))throw Error('PNT checkpoint inputs changed. Start a new study.');
  const draws=saved?.draws.slice()??[],comparisons=saved?.comparisons.slice()??[];
  let base=saved?.base;
  function* solve(project,workspace,part,report){
    const prior=saved?.part===part?saved.partial:part==='base'?base:null;
    const iterator=pntEpochs(project,workspace,lib,report,prior);
    for(;;){
      const step=iterator.next();
      if(step.done)return step.value;
      const {i,count,checkpoint}=step.value;
      yield {i,count,part,checkpoint:()=>({version:1,inputs:signature(),part,base,draws,comparisons,partial:checkpoint()})};
    }
  }
  const job=yield* solve(p,input,'base',progress),q=job.result;
  base=job.checkpoint();
  const trials=q.c.trials;
  const record=(r,i)=>{
    const {stats,fixes,availability,usable,timingAvailability,checks}=r.summary;
    const failures=checks.filter(x=>!x.passed).map(x=>x.key);
    if(r.c.source!=='off'&&availability<r.c.limits.availability)failures.push('availability');
    if(timingAvailability<r.c.limits.timingAvailability)failures.push('timingAvailability');
    return {trial:i+1,seed:r.c.seed,localSeed:r.local.seed,referenceSeed:r.reference.seed,linkSeed:r.c.link.seed,
      fixes,availability,usable,timingAvailability,position:stats.positionM.p95,velocity:stats.velocityMps.p95,
      timing:stats.timingNs.p95,peak:stats.timingNs.max,frequency:stats.timingPpb.p95,pointing:stats.pointingArcsec.p95,
      pass:!failures.length,failures};
  };
  if(!draws.length)draws.push(record(q,0));
  q.ensemble=draws;
  for(let i=draws.length;i<trials;i++){
    const copy=structuredClone(input),c=copy.studies.find(x=>x.id===copy.active);
    const next=seed=>(seed+Math.imul(i,0x9e3779b9))>>>0;
    for(const clock of copy.clocks)clock.seed=next(clock.seed);
    c.seed=next(c.seed);c.link.seed=next(c.link.seed);c.trials=1;
    progress(i,trials,true);
    let trial=p;
    if(c.installationId){
      const node=installationNode(p,c.installationId,c.receiver);
      const d=node.antenna.installation;
      const oscillator={...d.oscillator,seed:next(d.oscillator.seed)};
      trial={...p,lab:{nodes:[{...node,antenna:{...node.antenna,installation:{...d,oscillator}}}]}};
    }
    const r=(yield* solve(trial,copy,'trial '+(i+1))).result;
    q.ensemble.push(record(r,i));
  }
  if(compare){
    for(let i=comparisons.length;i<input.studies.length;i++){
      const c=input.studies[i];
      comparison(c.name);
      const r=c.id===input.active?q:(yield* solve(p,{...input,active:c.id},'comparison '+(i+1))).result;
      comparisons.push(caseSummary(r));
    }
    q.comparisons=comparisons;
  }
  return job;
}
