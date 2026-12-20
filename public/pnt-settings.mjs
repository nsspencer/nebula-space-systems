// Serializable scenario layer. No ephemerides, random states or solutions live here.
import {clockDefaults, normalizeClock} from './pnt-clock.mjs';
import {GNSS_DEFAULTS} from './pnt-gnss.mjs';
import {normalizeTransfer} from './pnt-transfer.mjs';
import {normalizeHardware} from './pnt-hardware.mjs';
import {normalizePose} from './pnt-pose.mjs';

export function platforms(p){
  return new Map([
    ...(p.targets??[]).map((point,i)=>['point:'+(point.id??'target-'+i),{name:point.label,point}]),
    ...(p.records??[]).map(record=>['sat:'+record[0],{name:record[1],record}])
  ]);
}
export function clockLibrary(){
  return [
    {id:'quartz',name:'Quartz · compensated',...clockDefaults,phaseSigmaNs:12,frequencySigmaPpb:2,whitePpb:1,walkPpb:.003,agingPpbDay:.4,seed:31},
    {id:'oven',name:'Quartz · oven controlled',...clockDefaults,agingPpbDay:.01},
    {id:'atomic',name:'Atomic · stable reference',...clockDefaults,phaseSigmaNs:.4,frequencySigmaPpb:.001,whitePpb:.02,walkPpb:.000005,agingPpbDay:.0001,seed:81},
    {id:'ideal',name:'Ideal reference',...clockDefaults,phaseSigmaNs:0,frequencySigmaPpb:0,whitePpb:0,walkPpb:0,seed:92}
  ];
}
export const limits={durationS:1800,timeLimitNs:100,frequencyLimitPpb:.3,k:3,positionM:15,velocityMps:.3,availability:99,timingAvailability:99,pointingArcsec:10};
const settings={offsetS:0,durationS:0,stepS:30,seed:59,outageStartS:0,outageDurationS:0,fitS:0,trials:1};
const check=(condition,message)=>{if(!condition)throw Error(message);};
function number(n,field,min=0){
  check(Number.isFinite(n)&&n>=min,'Check '+field+' in PNT settings.');return n;
}
function nameFor(value){
  check(typeof value==='string'&&value.trim()&&value.trim().length<=90,'Enter a name of 1–90 characters.');return value.trim();
}
function numbers(raw,base){
  return Object.fromEntries(Object.entries(base).map(([k,v])=>{
    const x=raw?.[k]===undefined?v:raw[k];
    return [k,typeof v==='boolean'?x===true:number(x,k,k==='maskDeg'?-90:0)];
  }));
}
export function newStudy(p,receiver,id='main'){
  const durationS=Math.min(14400,(p.end-p.start)/1000);
  const orbit=receiver.startsWith('sat:');
  return {id,name:'Receiver study',receiver,local:'oven',reference:'atomic',peer:'',guide:'',source:'nominal',transmitters:[],
    ...settings,durationS,stepS:Math.min(durationS,30),timing:'gnss',limits:{...limits},
    hardware:normalizeHardware({enabled:orbit,antennas:[{mountM:[0,0,orbit ? .16 : 0]}]}),pose:normalizePose({}),calibration:'full',
    gnss:{...GNSS_DEFAULTS,...(orbit?{maskDeg:-10,atmosphereSigmaM:0,multipathSigmaM:0}:{})},
    link:normalizeTransfer({})};
}
export function pntWorkspace(p,data){
  const objects=platforms(p),dict=new Set(),ids=new Set();
  check(data.version===1&&Array.isArray(data.clocks)&&Array.isArray(data.studies),'Unknown PNT study format.');
  const key=(id,set)=>{
    check(typeof id==='string'&&/^[a-z0-9_-]{1,90}$/i.test(id)&&!set.has(id),'Invalid or repeated PNT identifier.');
    set.add(id);return id;
  };
  const clocks=data.clocks.map(c=>({id:key(c.id,dict),name:nameFor(c.name),...normalizeClock(c)}));
  check(clocks.length>0,'Keep at least one clock profile.');
  const studies=[];
  for(const s of data.studies){
    if(!objects.has(s.receiver))continue;
    check(dict.has(s.local)&&dict.has(s.reference),'Choose clocks for the receiver and reference.');
    check(['nominal','scenario','off'].includes(s.source)&&['gnss','transfer','free'].includes(s.timing),'Check PNT sources.');
    const c={id:key(s.id,ids),name:nameFor(s.name),receiver:s.receiver,local:s.local,reference:s.reference,
      // Pre-antenna studies keep their original geometry-only assumptions.
      hardware:normalizeHardware(s.hardware??{enabled:false}),pose:normalizePose(s.pose??{}),calibration:s.calibration??'full',
      peer:objects.has(s.peer)?s.peer:'',guide:objects.has(s.guide)?s.guide:'',source:s.source,timing:s.timing,
      transmitters:[...new Set((s.transmitters??[]).filter(id=>objects.get(id)?.record&&id!==s.receiver))],
      ...numbers(s,settings),limits:numbers(s.limits,limits),gnss:numbers(s.gnss,GNSS_DEFAULTS),link:normalizeTransfer(s.link)};
    if(s.installationId){
      check(typeof s.installationId==='string','Choose a valid installed antenna.');
      c.installationId=s.installationId;
    }
    check(c.stepS>=.001&&Number.isInteger(c.seed)&&c.seed<=0xffffffff,'Use a step of at least 1 ms and a 32-bit navigation seed.');
    check(['full','mount','none'].includes(c.calibration),'Select the receiver antenna calibration model.');
    check(Number.isSafeInteger(c.trials)&&c.trials>=1,'Enter a whole number of trials, starting at 1.');
    check(c.gnss.carrierMHz>0&&c.gnss.maskDeg<=90,'Use a positive carrier and an elevation mask between −90° and 90°.');
    check(!c.hardware.enabled||c.gnss.carrierMHz>=.001&&c.gnss.carrierMHz<=1e6,'Choose an antenna carrier from 0.001 to 1,000,000 MHz.');
    check(Number.isInteger(c.gnss.minSignals)&&c.gnss.minSignals>=4,'A GNSS fix requires at least four signals. Use a whole number.');
    check(c.limits.durationS>0&&c.limits.k>0&&c.limits.availability<=100&&c.limits.timingAvailability<=100&&(c.limits.timeLimitNs||c.limits.frequencyLimitPpb),
      'Check the holdover period, multiplier and availability. Set a time or frequency limit.');
    // Never silently replace a deleted physical reference with a perfect local link.
    if(s.peer&&!c.peer)c.missingPeer=true;
    if(s.missingPeer&&!c.peer)c.missingPeer=true;
    studies.push(c);
  }
  return {version:1,clocks,studies,active:ids.has(data.active)?data.active:studies[0]?.id??''};
}
export function interval(p,c){
  const start=p.start+Math.round(c.offsetS*1000),end=c.durationS?start+Math.round(c.durationS*1000):p.end;
  const step=Math.round(c.stepS*1000);
  check(step>0&&Math.abs(step-c.stepS*1000)<1e-6&&start>=p.start&&end>start&&end<=p.end,
    'Keep the run inside the scenario. Choose a whole number of milliseconds per sample.');
  return {start,end,step,count:Math.ceil((end-start)/step)+1};
}
// Exact half-open outage membership on the same integer-ms grid as runPnt.
// The last sample may fall before the next regular cadence.
export function pntAvailabilityCeiling(p,c){
  const {start,end,step,count}=interval(p,c);
  const lower=seconds=>{
    let a=0,b=count;
    while(a<b){
      const i=a+Math.floor((b-a)/2);
      if(Math.min(i*step,end-start)/1000<seconds)a=i+1;else b=i;
    }
    return a;
  };
  const missing=c.source==='off'?count:c.outageDurationS>0?
    lower(c.outageStartS+c.outageDurationS)-lower(c.outageStartS):0;
  return {missing,count,percent:100*(count-missing)/count};
}
export function ready(c){
  check(!c.missingPeer,'The reference was removed. Choose a reference endpoint again.');
  check(!c.peer||c.peer!==c.receiver,'Use the bench link or choose a distinct time reference endpoint.');
  check(!c.guide||c.guide!==c.receiver,'Choose another object for pointing guidance.');
  check(c.source!=='scenario'||c.transmitters.length,'Select navigation transmitters or choose the nominal constellation.');
  check(c.source!=='off'||c.timing!=='gnss','Choose free-running or time transfer when GNSS is disabled.');
}
