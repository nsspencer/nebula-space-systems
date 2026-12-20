// Active Z yaw relative to LVLH. Angles in degrees, time in UTC ms.
// Reference laws and conventions are recorded in validation/gnss-yaw.md.
import {RAD,dot,cross,norm,unit,scale,add,clamp} from './component-math.mjs';

export const navigationProfiles={
  gpsIIA:'GPS IIA · powered eclipse turn',gpsIIR:'GPS IIR · rate-limited yaw',
  gpsIIALinear:'GPS IIA · linear yaw',gpsIIFLinear:'GPS IIF · linear yaw',
  gpsIIF:'GPS IIF · shadow steering',galileoIOV:'Galileo IOV · auxiliary Sun',galileoFOC:'Galileo FOC · modified yaw'
};
export const yawFields={
  yawRate:['Yaw speed limit','°/s',0],yawAcceleration:['Eclipse acceleration','°/s²',0],
  yawBias:['Yaw bias','°'],yawBeta:['Turn beta limit','°',0,90],
  yawSpan:['Turn half-width','°',0,90],yawPeriod:['Cosine period','s',0]
};
export const yawDefaults={
  gpsIIA:{yawRate:.13,yawAcceleration:.00165,yawBias:.5},
  gpsIIALinear:{yawRate:.13,yawSpan:13.25,yawBias:.5},gpsIIFLinear:{yawRate:.11,yawSpan:13.25,yawBias:-.7},
  gpsIIR:{yawRate:.2},gpsIIF:{yawRate:.11,yawBeta:8,yawBias:-.5},
  galileoIOV:{yawSpan:15,yawBeta:2},galileoFOC:{yawSpan:10,yawBeta:4.1,yawPeriod:5656}
};
export function checkYaw(r,kind){
  for(const [k,[label,,min,max]] of Object.entries(yawFields)){
    if(r[k]==null)continue;
    if(!Object.hasOwn(yawDefaults[kind]??{},k)||!Number.isFinite(r[k])||r[k]<=min||r[k]>=max)
      throw Error('Check '+label+' for the selected navigation profile.');
  }
}
const vec=({x,y,z})=>[x,y,z];
const wrap=x=>x-360*Math.floor((x+180)/360);
const sign=x=>x<0?-1:1;
const cache=new WeakMap();
function geometry(state,sun){
  const p=vec(state.position),v=vec(state.inertialVelocity??state.velocity),h=cross(p,v);
  const speed=norm(h)/dot(p,p)/RAD,s=unit(vec(sun)),n=unit(h);
  if(!n||!s||!Number.isFinite(speed)||speed<1e-9)return null;
  const down=scale(unit(p),-1),along=cross(down,n),across=scale(n,-1);
  const x=dot(s,along),y=dot(s,across),z=dot(s,down);
  return {down,along,across,x,y,z,beta:-Math.asin(clamp(y,-1,1))/RAD,speed};
}
// Given a continuous sign change, resolve to a millisecond. Use the first
// endpoint on the new side so forward and reverse playback agree.
function root(f,lo,hi){
  lo=Math.floor(lo);hi=Math.ceil(hi);
  const positive=f(lo)>=0;
  if(positive===(f(hi)>=0))return null;
  while(hi-lo>1){
    const m=lo+Math.floor((hi-lo)/2);
    if((f(m)>=0)===positive)lo=m;else hi=m;
  }
  return hi;
}
const phase=g=>Math.atan2(g.x*sign(g.z),Math.abs(g.z))/RAD;
const nominal=(g,flip)=>Math.atan2(flip*g.y,flip*g.x)/RAD;
function navigationArc(kind,c,t,g,sunAt,stateAt,shadow){
  const side=sign(g.z),night=side>0,flip=kind.startsWith('gpsIIA')||kind.startsWith('gpsIIF')?1:-1;
  const approx=t-phase(g)*1000/g.speed;
  const key=kind+':'+side+':'+Object.values(c).join(',');
  let records=stateAt&&cache.get(stateAt);
  if(stateAt&&!records)cache.set(stateAt,records=[]);
  const found=records?.find(a=>a.key===key&&Math.abs(a.center-approx)<25000/g.speed&&a.solar===sunAt);
  if(found)return found;
  let extrapolated=false;
  const samples=new Map();
  function at(time){
    const ms=Math.round(time);
    let q=samples.get(ms);
    if(q)return q;
    const state=stateAt?.(ms),sun=state?.velocity&&sunAt(ms);
    if(sun)q=geometry(state,sun);
    if(!q){
      // A bounded OEM may begin inside a turn. Use the local circular
      // continuation only for missing event geometry and expose its use.
      extrapolated=true;
      const u=(ms-t)*g.speed*RAD/1000,cs=Math.cos(u),sn=Math.sin(u);
      q={...g,x:g.x*cs+g.z*sn,z:g.z*cs-g.x*sn};
    }
    if(night&&(kind==='gpsIIA'||kind==='gpsIIF')){
      q.clearance=sun?shadow(state.position,sun).clearance/RAD:
        Math.acos(clamp(q.z,-1,1))/RAD-Math.asin(Math.min(1,6378.137/g.radius))/RAD;
    }
    samples.set(ms,q);return q;
  }
  const d=1000/g.speed;
  const center=root(ms=>side*at(ms).x,approx-22*d,approx+22*d);
  if(center==null)return {reason:'No orbital alignment bracket · nominal yaw'};
  const mid=at(center),label=night?'Midnight':'Noon';
  const yaw=ms=>nominal(at(ms),flip);
  function window(margin){
    if(margin(mid)>=0)return;
    const width=Math.max(72,(c.yawSpan??0)+1);
    const boundary=ms=>{
      const q=at(ms);
      return side*q.z<=0?1:margin(q);
    };
    const start=root(boundary,center-width*d,center);
    const end=root(boundary,center,center+width*d);
    return start!=null&&end!=null?{start,end}:null;
  }
  function turning(){
    if(kind==='galileoIOV'){
      const sx=Math.sin(c.yawSpan*RAD),sy=Math.sin(c.yawBeta*RAD);
      const w=window(q=>Math.max(Math.abs(q.x)-sx,Math.abs(q.y)-sy));
      if(!w)return;
      const pole=sign(at(w.start).y)*sy;
      return {...w,mode:1,yaw:(_,q)=>{
        const h=q.y+(pole-q.y)*.5*(1+Math.cos(Math.PI*Math.abs(q.x)/sx));
        return Math.atan2(-h,-q.x)/RAD;
      }};
    }
    if(kind==='galileoFOC'){
      const w=window(q=>Math.abs(phase(q))-c.yawSpan);
      if(!w||Math.abs(at(w.start).beta)>=c.yawBeta)return;
      const start=yaw(w.start),target=90*sign(start);
      return {...w,mode:2,yaw:ms=>target+(start-target)*Math.cos(2*Math.PI*(ms-w.start)/1000/c.yawPeriod)};
    }
    // Follow the signed rate until it catches the moving nominal yaw.
    // Detect a crossing of zero, ignoring the other branch at ±180°.
    function catchUp(f,from,until,offset=0,direction=0){
      const delta=ms=>wrap(f(ms)-yaw(ms)-offset);
      const step=Math.max(1,Math.min(10000,20000/c.yawRate));
      let a=from,x=delta(a);
      while(a<until){
        const b=Math.min(a+step,until),y=delta(b);
        if((x>=0)!==(y>=0)&&Math.abs(x-y)<180&&(!direction||direction*(y-x)>0))return root(delta,a,b);
        a=b;x=y;
      }
    }
    const rate=ms=>wrap(yaw(ms+500)-yaw(ms-500));
    if(night&&kind.endsWith('Linear')){
      const w=window(q=>Math.cos(c.yawSpan*RAD)-q.z);
      if(!w)return;
      const initial=yaw(w.start);
      if(kind==='gpsIIFLinear'){
        const angle=wrap(yaw(w.end)-initial);
        return {...w,mode:3,yaw:ms=>initial+angle*(ms-w.start)/(w.end-w.start)};
      }
      const move=ms=>initial+c.yawRate*(ms-w.start)/1000;
      // The linear model selects the intercept nearest the predicted
      // shadow exit. At negative beta there can be two valid crossings.
      const before=catchUp(move,center,w.end,0,1);
      const horizon=center+89.9*d;
      const after=catchUp(move,w.end,before==null?horizon:Math.min(horizon,2*w.end-before),0,1);
      const end=after??before;
      return end?{start:w.start,end,mode:5,yaw:move}:{reason:'No linear yaw intercept before next quadrant'};
    }
    if(night&&kind!=='gpsIIR'){
      const w=window(q=>q.clearance);
      if(!w)return;
      const initial=yaw(w.start);
      if(kind==='gpsIIF'){
        if(Math.abs(at(w.start).beta)>=c.yawBeta)return;
        const angle=wrap(yaw(w.end)-initial);
        return {...w,mode:3,yaw:ms=>initial+angle*(ms-w.start)/(w.end-w.start)};
      }
      const r=-sign(c.yawBias)*c.yawRate,r0=rate(w.start);
      function ramp(angle,start,v0,v1){
        const dt=Math.abs(v1-v0)/c.yawAcceleration;
        return ms=>{
          const seconds=(ms-start)/1000,rise=Math.min(dt,seconds);
          return angle+v0*rise+.5*sign(v1-v0)*c.yawAcceleration*rise*rise+v1*(seconds-rise);
        };
      }
      const ingress=ramp(initial+c.yawBias,w.start,r0,r);
      const endAngle=ingress(w.end);
      const vEnd=r0+clamp(r-r0,-(w.end-w.start)*c.yawAcceleration/1000,(w.end-w.start)*c.yawAcceleration/1000);
      const paths=[r,-r].map(v=>{
        const f=ramp(endAngle,w.end,vEnd,v);
        return {f,end:catchUp(f,w.end,center+89.9*d,c.yawBias)};
      }).filter(p=>p.end!=null).sort((a,b)=>a.end-b.end);
      const best=paths[0];
      return {start:w.start,end:best?.end??w.end,exit:w.end,mode:4,
        reason:best?undefined:'No recovery before next quadrant',yaw:ms=>ms<w.end?ingress(ms):best.f(ms)};
    }
    const limit=c.yawRate;
    if(Math.abs(rate(center))<=limit)return;
    const start=root(ms=>Math.abs(rate(ms))-limit,center-35*d,center);
    if(start==null)return {reason:'Yaw speed already exceeded before turn'};
    const direction=kind==='gpsIIR'?sign(rate(center)):kind==='gpsIIA'? -sign(mid.beta):-sign(mid.beta-c.yawBias);
    const offset=kind==='gpsIIA'?c.yawBias:0;
    const initial=yaw(start)+offset;
    const move=ms=>initial+direction*limit*(ms-start)/1000;
    // Nominal yaw is undefined at exact collinearity. A zero crossing
    // there is not an interception. Wait until nominal motion slows.
    const release=root(ms=>Math.abs(rate(ms))-limit,center,center+35*d);
    const end=catchUp(move,release??center+1,center+89.9*d,offset,direction);
    if(!end)return {reason:'No yaw intercept before next quadrant'};
    return {start,end,mode:5,yaw:move};
  }
  const arc={center,key,label,solar:sunAt,...turning(),extrapolated};
  samples.clear();
  if(records&&!extrapolated){
    if(records.length>=32)records.shift();
    records.push(arc);
  }
  return arc;
}

export function navigationYaw(kind,t,state,sunAt,stateAt,options,shadow){
  const g=geometry(state,sunAt(t));
  if(!g)return null;
  const c={...yawDefaults[kind]};
  for(const k of Object.keys(c))c[k]=options?.[k]??c[k];
  g.radius=norm(vec(state.position));
  const flip=kind.startsWith('gpsIIA')||kind.startsWith('gpsIIF')?1:-1;
  const base=nominal(g,flip),bias=kind==='gpsIIA'?c.yawBias:0;
  const arc=Math.abs(g.beta)<Math.max(25,c.yawBeta??0,c.yawSpan??0)+1?
    navigationArc(kind,c,t,g,sunAt,stateAt,shadow):null;
  const turning=arc&&t>=arc.start&&t<arc.end;
  const yaw=wrap(turning?arc.yaw(t,g):base+bias);
  const mode=turning?(t>=arc.exit?6:arc.mode):0;
  const reference=add(scale(g.along,Math.cos(yaw*RAD)),scale(g.across,Math.sin(yaw*RAD)));
  const reason=arc?.reason??(arc?.extrapolated?'Incomplete turn history · local circular continuation':null);
  const navigation={yaw,beta:g.beta,correction:wrap(yaw-base),mode,approximate:!!reason,
    ...(turning&&{start:arc.start,end:arc.end,side:arc.label})};
  return {attitude:kind,primary:g.down,reference,navigation,...(reason&&{reason})};
}
