// Fixed GNSS receive antennas and per-transmitter lock history. See PNT-HARDWARE.md.
import {mountBasis,normalizeAntenna,prepareAntenna,polarizationReader} from './rf-antenna.mjs';

const C=299792458,OMEGA=7.2921151467e-5,RAD=Math.PI/180,K=1.380649e-23;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const transform=(basis,v)=>[0,1,2].map(i=>basis[0][i]*v[0]+basis[1][i]*v[1]+basis[2][i]*v[2]);
const db=x=>10*Math.log10(x);
const check=(ok,msg)=>{if(!ok)throw new RangeError(msg);};
const valid=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const finite3=v=>v?.length===3&&Number.isFinite(v[0])&&Number.isFinite(v[1])&&Number.isFinite(v[2]);
const basis3=v=>v?.length===3&&finite3(v[0])&&finite3(v[1])&&finite3(v[2]);

// Label, default and inclusive bounds. Power, pattern and sensitivity defaults
// are illustrative design values, separate from any particular spacecraft.
export const hardwareFields={
  noiseTempK:['System noise · K',290,1,1e6],lossDb:['Link loss · dB',2,0,100],
  xpdDb:['Cross-pol rejection · dB',25,0,200],acquireDbHz:['Acquire · dB-Hz',32,-50,120],
  trackDbHz:['Track · dB-Hz',26,-50,120],acquireS:['Acquisition time · s',0,0,86400],
  switchDb:['Switch margin · dB',2,0,100],referenceDbHz:['Noise reference · dB-Hz',45,-50,120],
  txEirpDbw:['Reference EIRP · dBW',27,-150,150],txLimitDeg:['TX limit · °',40,0,180]
};
const defaultTx=[[0,0],[10,1],[14,2],[17,0],[20,-4],[23.5,-16],[25,-25],[30,-12],[35,-16],[40,-24],[180,-60]];
const patch=[[0,4],[30,3],[60,0],[75,-3],[90,-8],[105,-15],[120,-21],[180,-27]].map(([off,gain])=>[1575.42,0,off,gain]);

function rows(raw,name,width,limit,validate){
  check(Array.isArray(raw)&&raw.length<=limit,'Supply up to '+limit+' rows of '+name+'.');
  return Array.from(raw,(row,i)=>{
    check(Array.isArray(row)&&row.length===width&&Array.from(row).every(Number.isFinite)&&validate(row,i),
      'Check '+name+' row '+(i+1)+'.');
    return row.slice();
  });
}
function cut(raw,name,min,max,periodic=false){
  const table=rows(raw,name,2,4096,([x,y],i)=>x>=0&&(periodic?x<360:x<=180)&&
    (!i||x>raw[i-1][0])&&valid(y,min,max));
  if(table.length&&!periodic)check(table[0][0]===0&&table.at(-1)[0]===180,'Include 0° and 180° in '+name+'.');
  return table;
}
function vector(v,max,name){
  check(Array.isArray(v)&&v.length===3&&Array.from(v).every(x=>valid(x,-max,max)),'Check '+name+' XYZ in metres (±'+max+').');
  return [...v];
}
function hardwareSpec(raw,prepared){
  check(object(raw),'Check GNSS receiver hardware.');
  const out={enabled:raw.enabled===undefined?true:raw.enabled};
  check(typeof out.enabled==='boolean','Check GNSS hardware enable setting.');
  for(const [key,[label,def,min,max]] of Object.entries(hardwareFields)){
    const x=raw[key]===undefined?def:raw[key];
    check(valid(x,min,max),label+' requires a value from '+min+' to '+max+'.');
    out[key]=x;
  }
  check(out.trackDbHz<=out.acquireDbHz,'Set tracking at or below the acquisition threshold.');
  out.txPattern=cut(raw.txPattern??defaultTx,'TX pattern',-300,100);
  check(out.txPattern.length,'Supply a TX pattern from 0° to 180°.');
  out.outages=rows(raw.outages??[],'receiver outages',2,4096,([a,b])=>b>a).sort((a,b)=>a[0]-b[0]);
  out.boxes=rows(raw.boxes??[],'body boxes',6,256,r=>r.every(x=>Math.abs(x)<=1e4)&&r[3]>r[0]&&r[4]>r[1]&&r[5]>r[2]);
  const antennas=raw.antennas??[{}],names=new Set();
  check(Array.isArray(antennas)&&antennas.length>=1,'Install at least one GNSS antenna.');
  out.antennas=Array.from(antennas,(a,i)=>{
    check(object(a),'Check GNSS antenna '+(i+1)+'.');
    const {name=i?'Antenna '+(i+1):'Zenith',enabled=true,lossDb=0,maskDeg=-90}=a;
    check(typeof name==='string'&&name.trim()&&name.trim().length<=64&&!names.has(name.trim()),
      'Use unique GNSS antenna names with 1–64 characters.');
    names.add(name.trim());
    check(typeof enabled==='boolean'&&valid(lossDb,0,100)&&valid(maskDeg,-90,90),
      'Check enable, feed loss and local elevation mask for '+name+'.');
    const p=a.pattern??{};
    check(object(p)&&(!p.law||p.law==='local')&&!p.mountHistory?.length,'Use a fixed GNSS antenna mount.');
    const spec={polarization:'rhcp',frequencyMHz:1575.42,model:'measured',...p};
    if(p.model===undefined&&p.samples===undefined){
      spec.samples=patch;
      spec.provenance??='Illustrative RHCP patch';
    }
    const reader=prepared&&prepareAntenna(spec);
    if(reader)prepared.push(reader);
    return {name:name.trim(),enabled,lossDb,maskDeg,pattern:reader?reader.config:normalizeAntenna(spec),
      mountM:vector(a.mountM??[0,0,0],1e4,'mount'),pcoM:vector(a.pcoM??[0,0,0],100,'phase centre offset'),
      mask:cut(a.mask??[],'antenna horizon',-90,90,true),
      pcvMm:cut(a.pcvMm??[],'carrier phase variation',-1e6,1e6),
      codeBiasMm:cut(a.codeBiasMm??[],'code delay',-1e6,1e6)};
  });
  return out;
}
export function normalizeHardware(raw={}){return hardwareSpec(raw);}

// The mechanical reference is in body coordinates. The PCO is specified in
// antenna coordinates, so it moves with both the mount tilt and the roll.
export function antennaPlacement({pattern:p={},mountM=[0,0,0],pcoM=[0,0,0]}){
  const axes=mountBasis(p.mountAzDeg??0,p.mountOffDeg??0,p.rollDeg??0);
  return {axes,offsetM:transform(axes,pcoM).map((x,i)=>mountM[i]+x)};
}

// X knots in increasing order. The horizon wraps through antenna azimuth 0°.
function interpolate(table,x,periodic=false){
  if(!table.length)return [0,0];
  let lo=0,hi=table.length-1;
  if(periodic&&(x<table[lo][0]||x>=table[hi][0])){
    if(x<table[lo][0])x+=360;
    const [a,b]=table[hi],slope=(table[0][1]-b)/(table[0][0]+360-a);
    return [b+(x-a)*slope,slope];
  }
  while(hi>lo+1){
    const mid=(hi+lo)>>1;
    if(table[mid][0]<=x)lo=mid;else hi=mid;
  }
  const [a,b]=table[lo],[c,d]=table[hi],slope=(d-b)/(c-a);
  return [b+(x-a)*slope,slope];
}
// Intersect open box interiors with the forward segment, excluding a ray
// merely tangent to a panel or leaving its surface.
function blocked(box,origin,path){
  let from=0,to=1;
  const tolerance=1e-14*Math.hypot(...path);
  for(let i=0;i<3;i++){
    const low=box[i]-origin[i],high=box[i+3]-origin[i],d=path[i];
    if(Math.abs(d)<=tolerance){
      if(low>=0||high<=0)return false;
    }else{
      const a=low/d,b=high/d;
      from=Math.max(from,Math.min(a,b));to=Math.min(to,Math.max(a,b));
      if(to<=from)return false;
    }
  }
  return true;
}

function channelReader(ant,antennaIndex,reader,p){
  const {axes,offsetM:bodyOffset}=antennaPlacement(ant);
  const {polarization}=ant.pattern,leak=10**(-p.xpdDb/10);
  const scalarLoss=polarization==='rhcp'?0:polarization==='lhcp'?p.xpdDb:-db((1+leak)/2);
  const pol=polarizationReader({txPol:'rhcp',txTilt:0,rxAntenna:ant.pattern,xpdDb:p.xpdDb},{},reader);
  const noiseDbwHz=db(K*p.noiseTempK);
  return (input,oldStart,oldTime,outage)=>{
    const {t,pose,signal,receiver,rangeM,rangeRateMps,los,carrierMHz}=input;
    const mountM=transform(pose.axes,ant.mountM),mountRateMps=transform(pose.rates,ant.mountM);
    const offsetM=transform(pose.axes,bodyOffset),offsetRateMps=transform(pose.rates,bodyOffset);
    // Use the signal's emission coordinates in the reception ECEF basis.
    const d=offsetM.map((x,i)=>rangeM*los[i]-x),distance=Math.hypot(...d);
    check(distance>0,'A GNSS transmitter coincides with its receiving antenna.');
    const n=d.map(x=>x/distance),body=pose.axes.map(a=>dot(a,n));
    const x=dot(axes[0],body),y=dot(axes[1],body),z=dot(axes[2],body),radial=Math.hypot(x,y);
    const azDeg=radial<1e-14?0:(Math.atan2(y,x)/RAD+360)%360,offDeg=Math.atan2(radial,z)/RAD;
    const s=signal.position;
    const cross=Math.hypot(n[1]*s[2]-n[2]*s[1],n[2]*s[0]-n[0]*s[2],n[0]*s[1]-n[1]*s[0]);
    const txOffDeg=Math.atan2(cross,dot(n,s))/RAD;
    const txEirpDbw=p.txEirpDbw+interpolate(p.txPattern,txOffDeg)[0];
    const freeSpaceDb=2*db(4*Math.PI*distance*carrierMHz*1e6/C);
    const rxFrequency=carrierMHz*(1-rangeRateMps/C);
    const gainDbi=reader.read(rxFrequency,azDeg,offDeg);
    const polarizationDb=pol?pol({rxAz:azDeg,rxOff:offDeg,rxFrequency}).polarizationDb:scalarLoss;
    const maskDeg=Math.max(ant.maskDeg,ant.mask.length?interpolate(ant.mask,azDeg,true)[0]:-90);
    const path=p.boxes.length?body.map((v,i)=>v*distance+bodyOffset[i]-ant.mountM[i]):null;
    const reason=!ant.enabled?'disabled':outage?'outage':txOffDeg>p.txLimitDeg+1e-9?'tx-limit':
      90-offDeg<maskDeg-1e-9?'mask':p.boxes.some(box=>blocked(box,ant.mountM,path))?'blocked':null;
    const locked=oldStart!=null&&oldTime-oldStart>=p.acquireS-1e-9;
    const thresholdDbHz=locked?p.trackDbHz:p.acquireDbHz;
    const receivedDbw=reason?null:txEirpDbw-freeSpaceDb+gainDbi-polarizationDb-p.lossDb-ant.lossDb;
    const cn0DbHz=reason?null:receivedDbw-noiseDbwHz,marginDb=reason?null:cn0DbHz-thresholdDbHz;
    const since=reason||marginDb<0?null:oldStart??t;
    const accepted=since!=null&&t-since>=p.acquireS-1e-9;
    const status=accepted?(locked?'tracking':'acquired'):since!=null?'acquiring':'rejected';

    const [pcv,slope]=interpolate(ant.pcvMm,offDeg);
    let pcvRateMps=0;
    if(slope&&radial>1e-12){
      // d/dt of Ra(-omega*tau) s(t-tau) includes the changing transit
      // time and Earth rotation. Differentiate the body axes as well.
      const v=signal.velocity,inertial=[v[0]-OMEGA*s[1],v[1]+OMEGA*s[0],v[2]];
      const relative=offsetRateMps.map((w,i)=>v[i]-receiver.velocity[i]-w-inertial[i]*rangeRateMps/C);
      const projection=dot(n,relative);
      const dn=relative.map((u,i)=>(u-n[i]*projection)/distance);
      const bodyRate=pose.axes.map((a,i)=>dot(a,dn)+dot(pose.rates[i],n));
      const radialRate=(x*dot(axes[0],bodyRate)+y*dot(axes[1],bodyRate))/radial;
      pcvRateMps=.001*slope*(z*radialRate-radial*dot(axes[2],bodyRate))/RAD;
    }
    return {antenna:ant.name,antennaIndex,accepted,status,reason:reason??(accepted?null:since==null?'weak':'acquiring'),
      since,thresholdDbHz,marginDb,cn0DbHz,receivedDbw,noiseDbwHz,txOffDeg,txEirpDbw,freeSpaceDb,
      azDeg,offDeg,maskDeg,gainDbi,polarizationDb,lossDb:p.lossDb+ant.lossDb,
      noiseScale:cn0DbHz==null?null:10**((p.referenceDbHz-cn0DbHz)/20),
      mountM,mountRateMps,offsetM,offsetRateMps,pcvM:.001*pcv,pcvRateMps,
      codeBiasM:.001*interpolate(ant.codeBiasMm,offDeg)[0]};
  };
}

// Concurrent independent tracking channels. A transmitter contributes at
// most one observation even when several receive antennas have lock.
function select(channels){
  let best=channels[0];
  const rank=c=>c.accepted?4:c.since!=null?3:c.reason==='weak'?2:c.reason==='disabled'?0:1;
  for(const c of channels){
    if(rank(c)>rank(best)||(rank(c)===rank(best)&&c.cn0DbHz>best.cn0DbHz))best=c;
  }
  return best;
}
export function makeHardware(raw={}){
  const prepared=[],config=hardwareSpec(raw,prepared);
  const read=config.antennas.map((a,i)=>channelReader(a,i,prepared[i],config));
  let previous=new Map(),pending=new Map(),time=null,epoch=null,outage=false;
  function reset(){
    previous.clear();pending.clear();time=null;epoch=null;outage=false;
  }
  function begin(t){
    check(Number.isFinite(t),'Supply the GNSS hardware epoch in elapsed seconds.');
    if(t===epoch)return;
    if(epoch!=null)finish(epoch);
    if(time!=null&&t<=time)reset();
    // A commanded outage can interrupt acquisition even if sampled epochs
    // straddle the entire interruption.
    outage=config.outages.some(([a,b])=>a<=t&&t<b);
    if(time!=null&&config.outages.some(([a,b])=>a<=t&&b>time))previous.clear();
    epoch=t;
  }
  function finish(t){
    begin(t);
    previous=pending;pending=new Map();time=t;epoch=null;
  }
  function evaluate(input){
    const {t,pose,signal,receiver,los,rangeM,rangeRateMps,carrierMHz}=input;
    const id=String(input.id);
    begin(t);
    if(!config.enabled)return {id,accepted:true,reason:null,status:'bypass',antenna:null,antennaIndex:null,
      switched:false,channels:[],cn0DbHz:null,marginDb:null,noiseScale:1,mountM:[0,0,0],mountRateMps:[0,0,0],
      offsetM:[0,0,0],offsetRateMps:[0,0,0],pcvM:0,pcvRateMps:0,codeBiasM:0};
    check(input.id!=null&&finite3(los)&&Math.abs(dot(los,los)-1)<1e-8&&finite3(signal?.position)&&
      Math.hypot(...signal.position)>0&&finite3(signal.velocity)&&finite3(receiver?.velocity)&&
      basis3(pose?.axes)&&basis3(pose.rates)&&Number.isFinite(rangeM)&&rangeM>0&&
      valid(rangeRateMps,-C,C-1)&&valid(carrierMHz,.001,1e6),'Check the GNSS link geometry, pose and frequency.');
    const old=previous.get(id),prior=old?.index;
    const channels=read.map((fn,i)=>fn(input,old?.starts[i],time,outage));
    const keep=channels[prior];
    let choice=select(channels);
    if(keep?.accepted&&choice.cn0DbHz<=keep.cn0DbHz+config.switchDb)choice=keep;
    const switched=choice.accepted&&prior!=null&&prior!==choice.antennaIndex;
    if(choice.since!=null)pending.set(id,{index:choice.accepted?choice.antennaIndex:null,starts:channels.map(c=>c.since)});
    else pending.delete(id);
    return {id,...choice,switched,channels};
  }
  // Store only selection and uninterrupted dwell start per antenna. A
  // checkpoint can be read repeatedly or serialized without sharing state.
  function snapshot(){
    const tracks=epoch==null?previous:pending;
    return {time:epoch??time,tracks:Array.from(tracks,([id,{index,starts}])=>[id,index,starts.slice()])};
  }
  function restore(state){
    reset();
    if(!state)return;
    time=state.time;
    for(const [id,index,starts] of state.tracks)previous.set(id,{index,starts:starts.slice()});
  }
  return {config,evaluate,finish,reset,snapshot,restore};
}
