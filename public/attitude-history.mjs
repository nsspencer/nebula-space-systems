// Actual spacecraft body frame, expressed as active rotations into TEME.
// Input and internal quaternions use vector first, scalar last.
import {RAD,add,sub,scale,norm,dot,clamp,angle,rotate} from './component-math.mjs';

// One dependency-light registry for the script schema, menus and solver.
import {navigationProfiles} from './gnss-yaw.mjs';
export const bodyProfiles={
  lvlh:'Nadir · inertial velocity',ecf:'Nadir · Earth-fixed velocity',geodetic:'Geodetic nadir · ground track',
  nadirNormal:'Nadir · orbit normal',yaw:'Nadir · Sun constraint',
  velocity:'Velocity · nadir constraint',groundRadial:'Earth-fixed velocity · radial outward',
  groundNadir:'Earth-fixed velocity · nadir',velocitySun:'Inertial velocity · Sun',
  vnc:'VNC · velocity, normal, co-normal',ric:'RIC · radial, in-track, cross-track',
  zenith:'Zenith · along track',normal:'Orbit normal · along track',
  solar:'Point toward Sun',antisolar:'Point away from Sun',
  minDrag:'Minimum drag · projected area',maxPower:'Maximum power · panel normal',thermalSafe:'Thermal safe · radiator to space',
  sunNadir:'Sun X · nadir',sunEcliptic:'Sun X · ecliptic north',sunPole:'Sun X · GCRF north',
  sunLimb:'Sun X · occultation normal',sunPlane:'Sun X · Z in orbit plane',
  xpop:'XPOP · follow orbit plane',gpsNominal:'GPS IIA / IIF · nominal',reverseYaw:'GPS IIR / Galileo · nominal',qzss:'QZSS · beta switch',
  ...navigationProfiles,
  inertial:'Inertial hold at entry',j2000:'J2000 axes'
};
export const profileKinds={target:'Track object',...bodyProfiles,fixed:'Fixed in axes',radec:'Right ascension / declination',
  xpopHold:'XPOP · hold at window start',inertialNadir:'Inertial Z · nadir yaw',align:'Align and constrain',spin:'Spin and precession',
  spinNadir:'Spin about nadir',spinSun:'Spin about Sun'};
delete profileKinds.inertial; // Requires a mission entry state.
// [axis in unmodified profile, right-handed sign, field caption]
const leftZ=[2,-1,'Constraint · left about Z'],leftX=[0,-1,'Constraint · left about X'],
  alignment=[2,-1,'Alignment · left about Z'];
export const profileOffsets={
  lvlh:leftZ,ecf:leftZ,nadirNormal:leftZ,yaw:leftZ,groundRadial:[0,1,'Constraint · right about X'],
  groundNadir:leftX,velocity:leftX,velocitySun:alignment,sunNadir:alignment,sunEcliptic:alignment,
  sunPole:alignment,sunLimb:alignment,sunPlane:alignment,xpop:alignment,xpopHold:alignment
};

export const phases={ready:'Ready',slew:'Slewing',settle:'Settling',sun:'Sun keep-out',earth:'Nadir keep-out',missing:'No attitude data'};
const check=(ok,message)=>{if(!ok)throw Error(message);};
const normalize=q=>scale(q,1/Math.hypot(...q));
const dot4=(q,r)=>q[0]*r[0]+q[1]*r[1]+q[2]*r[2]+q[3]*r[3];
function product([a,b,c,d],[x,y,z,w]){
  return [d*x+w*a+b*z-c*y,d*y+w*b+c*x-a*z,d*z+w*c+a*y-b*x,d*w-a*x-b*y-c*z];
}
export function arc(q,r){
  const [x,y,z,w]=q;
  const d=product(r,[-x,-y,-z,w]),s=norm(d);
  return s<1e-14?[0,0,0]:scale(d.slice(0,3),Math.sign(d[3]||1)*2*Math.atan2(s,Math.abs(d[3]))/RAD/s);
}
function advance(q,delta){
  const magnitude=norm(delta);
  if(magnitude<1e-13)return q;
  const half=magnitude*RAD/2;
  return normalize(product([...scale(delta,Math.sin(half)/magnitude),Math.cos(half)],q));
}
export function slerp(q,r,f){
  const d=dot4(q,r),b=d<0?scale(r,-1):r;
  const theta=Math.acos(clamp(Math.abs(d),0,1));
  if(theta<1e-6)return normalize(q.map((x,i)=>x+(b[i]-x)*f));
  const u=Math.sin((1-f)*theta)/Math.sin(theta),v=Math.sin(f*theta)/Math.sin(theta);
  return q.map((x,i)=>x*u+b[i]*v);
}
export function axesQuaternion([[a,d,g],[b,e,h],[c,f,i]]){
  const trace=a+e+i;
  if(trace>0)return normalize([h-f,c-g,d-b,1+trace]);
  if(a>e&&a>i)return normalize([1+a-e-i,d+b,g+c,h-f]);
  if(e>i)return normalize([d+b,1+e-a-i,h+f,c-g]);
  return normalize([g+c,h+f,1+i-a-e,d-b]);
}
export function quaternionAxes([x,y,z,w]){
  return [[1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w)],
    [2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w)],
    [2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y)]];
}
export function articulated(axes,hinge){
  if(!axes||!hinge)return axes;
  const [x,y,z]=axes;
  return [rotate(x,y,hinge),y,rotate(z,y,hinge)];
}

// Accept either elapsed seconds or an explicit, timezone-qualified UTC
// timestamp. Never infer local time and never extrapolate a measured arc.
export function parseAttitude(csv){
  check(typeof csv==='string','Choose a UTF-8 attitude CSV.');
  const rows=[];
  let absolute;
  for(const [index,line] of csv.trim().split(/\r?\n/).entries()){
    if(!line.trim()||line.trim().startsWith('#'))continue;
    const columns=line.split(',').map(v=>v.trim());
    if(!rows.length&&/^(utc|time|seconds|elapsed_s)$/i.test(columns[0])){
      check(/^(qx,qy,qz,qw)(,hinge_deg)?$/i.test(columns.slice(1).join(',')),
        'Use time, qx, qy, qz, qw and optional hinge_deg columns in that order.');
      continue;
    }
    const message='Check attitude CSV row '+(index+1)+'. ';
    check([5,6].includes(columns.length)&&columns.every(v=>v),message+'Expected five or six values.');
    const iso=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/i.test(columns[0]);
    absolute??=iso;
    const t=iso?Date.parse(columns[0]):Math.round(Number(columns[0])*1000);
    check(absolute===iso&&Number.isSafeInteger(t)&&Math.abs(t)<=8640000000000000&&(!rows.length||t>rows.at(-1).t),
      message+'Use increasing elapsed seconds or UTC timestamps ending in Z.');
    const q=columns.slice(1,5).map(Number),hinge=Number(columns[5]??0);
    check(Math.abs(Math.hypot(...q)-1)<=.005,message+'Use a unit quaternion with scalar last.');
    check(Number.isFinite(hinge)&&Math.abs(hinge)<=180,message+'Hinge must be between −180 and 180°.');
    rows.push({t,q:normalize(q),hinge});
  }
  check(rows.length>=2,'Provide at least two attitude samples.');
  return {absolute,rows};
}
export function attitudeTable(csv,epoch){
  const {absolute,rows}=parseAttitude(csv);
  if(!absolute)for(const r of rows)r.t+=epoch;
  function at(t){
    if(t<rows[0].t||t>rows.at(-1).t)return null;
    let lo=0,hi=rows.length-1;
    while(hi-lo>1){const mid=(hi+lo)>>>1;if(t<rows[mid].t)hi=mid;else lo=mid;}
    const a=rows[lo],b=rows[hi],f=(t-a.t)/(b.t-a.t);
    return {q:slerp(a.q,b.q,f),hinge:a.hinge+(b.hinge-a.hinge)*f,
      rate:norm(arc(a.q,b.q))*1000/(b.t-a.t)};
  }
  return {rows,at};
}

const bounded=(v,limit)=>norm(v)<=limit?v:scale(v,limit/norm(v));
export function axisStep(last,desired,seconds,p){
  if(!p.acceleration){
    const speed=bounded(scale(arc(last.q,desired.q),1/seconds),p.rateDegS);
    const q=advance(last.q,scale(speed,seconds));
    return {q,speed,constant:true,rate:norm(speed),error:norm(arc(q,desired.q))};
  }
  // Feed forward the commanded angular velocity. Brake the tracking
  // residual so a rest-to-rest slew approaches zero residual velocity.
  const previous=last.goal.q,rate=scale(arc(previous,desired.q),1/seconds);
  const error=arc(last.q,previous),distance=norm(error),a=p.acceleration;
  const closure=distance?dot(error,sub(last.speed,rate))/distance:0;
  const brake=Math.max(0,Math.sqrt(Math.max(0,(a*seconds/2)**2+2*a*distance-a*seconds*closure))-a*seconds/2);
  // Near lock, use the two-step solution for both angle and angular
  // velocity to avoid limit cycling around a stationary set point.
  const correction=distance<=2*a*seconds*seconds?
    sub(scale(error,1/seconds),scale(sub(last.speed,rate),.5)):scale(error,brake/distance);
  const wanted=bounded(add(rate,correction),p.rateDegS);
  const speed=add(last.speed,bounded(sub(wanted,last.speed),a*seconds));
  const q=advance(last.q,scale(add(last.speed,speed),seconds/2));
  return {q,speed,rate:norm(speed),acceleration:norm(sub(speed,last.speed))/seconds,error:norm(arc(q,desired.q))};
}
function between(a,b,t){
  const dt=(b.t-a.t)/1000,f=(t-a.t)/(b.t-a.t);
  const speed=b.constant?b.speed:add(a.speed,scale(sub(b.speed,a.speed),f));
  const q=advance(a.q,scale(add(b.constant?speed:a.speed,speed),dt*f/2));
  return {q,error:norm(arc(q,slerp(a.goal.q,b.goal.q,f))),rate:norm(speed),acceleration:b.acceleration,
    hinge:a.goal.hinge+(b.goal.hinge-a.goal.hinge)*f};
}

// Zero disables the corresponding bound. Start stationary on the first command.
export function slewPath(start,end,settings,axesAt,events=[]){
  const {rateDegS=0,acceleration=0,stepSeconds=1}=settings;
  check([rateDegS,acceleration,stepSeconds].every(Number.isFinite)&&rateDegS>=0&&acceleration>=0&&stepSeconds>=.001,
    'Use nonnegative slew limits and a step of at least 0.001 seconds.');
  return createAttitudePath({start,end,events,params:{mode:'law',initial:'command',rateDegS:rateDegS||Infinity,
    acceleration,stepSeconds,toleranceDeg:.001},command:t=>{
    const value=axesAt(t),frame=Array.isArray(value)?value:value?.axes;
    return frame&&{q:axesQuaternion(frame),hinge:0,selection:value.selection};
  }});
}

// Integrate only on the fixed grid, independently of the order in which
// render frames, report samples or event refinements request times.
export function createAttitudePath({start,end,epoch=start,params:p,command,initial,events=[]}){
  const step=Math.min(Math.round(1000*p.stepSeconds),events.maxStepMs??Infinity),recorded=p.mode==='playback';
  const table=p.mode==='law'?null:attitudeTable(p.csv,epoch);
  if(table){start=Math.max(start,table.rows[0].t);end=Math.min(end,table.rows.at(-1).t);}
  check(step>0&&Number.isSafeInteger(step),'Use an attitude step of at least 0.001 seconds.');
  const goal=t=>table?table.at(t):command(t);
  // Keep one checkpoint per 512 steps and only a few expanded pages.
  const size=512,pages=new Map(),seeds=[];
  // Include segment boundaries without moving the integration grid. The old
  // law remains active until the event. The new command cannot start a slew early.
  const cuts=new Map();
  for(const t of [...new Set(events)].sort((a,b)=>a-b)){
    if(!(t>start&&t<=end))continue;
    const i=Math.ceil((t-start)/step);
    if(!cuts.has(i))cuts.set(i,[]);
    cuts.get(i).push(t);
  }
  function next(i,last){
    const t=Math.min(end,start+i*step);
    let bounds=cuts.get(i);
    if(events.between){
      const merged=events.between(last.t,t);
      for(const fixed of bounds??[])merged.add(fixed);
      bounds=[...merged].sort((a,b)=>a-b);
    }
    const pieces=[];
    function switchAt(cut,left,right){
      const before=evaluate(cut,last,left);
      if(before.q&&right){
        const error=norm(arc(before.q,right.q));
        last={...before,goal:right,error,settledSince:error>p.toleranceDeg?null:before.settledSince??cut};
      }else last={t:cut};
      pieces.push({before,after:last});
    }
    // A runtime eligibility change (horizon, eclipse, telemetry) must not
    // leak a future command into the interval preceding the change.
    function refine(end,desired){
      while(desired&&last.goal&&last.goal.selection!==desired.selection&&end>last.t){
        let lo=last.t,hi=end,left=last.goal,right=desired;
        while(hi-lo>.001){
          const mid=(lo+hi)/2;
          if(mid===lo||mid===hi)break;
          const value=goal(mid);
          if(value?.selection===left.selection){lo=mid;left=value;}
          else{hi=mid;right=value;}
        }
        switchAt(hi,left,right);
      }
    }
    for(const cut of bounds??[]){
      const leftTime=Math.max(last.t,cut-.001),left=goal(leftTime);
      refine(leftTime,left);
      switchAt(cut,left,goal(cut));
    }
    const desired=t===last.t?last.goal:goal(t);
    refine(t,desired);
    const result=t===last.t?last:evaluate(t,last,desired);
    return pieces.length?{...result,pieces}:result;
  }
  function knot(i){
    const page=Math.floor(i/size);
    if(!seeds.length)seeds.push(evaluate(start,null));
    function fill(key,offset){
      let rows=pages.get(key);
      if(!rows){
        rows=[seeds[key]];
        if(pages.size>=6)pages.delete(pages.keys().next().value);
        pages.set(key,rows);
      }
      while(rows.length<=offset)rows.push(next(key*size+rows.length,rows.at(-1)));
      return rows[offset];
    }
    while(seeds.length<=page)seeds.push(fill(seeds.length-1,size));
    return fill(page,i%size);
  }
  function evaluate(t,last,desired=goal(t)){
    if(!desired)return {t};
    let row;
    if(recorded)row={...desired,error:0};
    else if(!last?.q){
      const q=p.initial==='command'?desired.q:initial(t);
      if(!q)return {t};
      row={q,speed:[0,0,0],rate:0,acceleration:0,error:norm(arc(q,desired.q))};
    }else row=axisStep(last,desired,(t-last.t)/1000,p);
    let settledSince=row.error>p.toleranceDeg?null:last?.settledSince??t;
    if(settledSince===t&&last?.q&&last.error>p.toleranceDeg){
      let lo=last.t,hi=t;
      while(hi-lo>1){
        const mid=(lo+hi)/2,m=Math.floor(mid)>lo?Math.floor(mid):mid;
        if(between(last,{...row,goal:desired,t},m).error>p.toleranceDeg)lo=m;else hi=m;
      }
      settledSince=hi;
    }
    return {...row,goal:desired,settledSince,t};
  }
  function at(t){
    if(t<start||t>end)return null;
    if(recorded){
      const v=goal(t);
      return v&&{...v,error:0,axes:quaternionAxes(v.q),settledSince:start};
    }
    const index=Math.floor((t-start)/step);
    let a=knot(index);
    if(!a.q)return null;
    if(a.t===t)return {...a,axes:quaternionAxes(a.q),hinge:a.goal.hinge};
    let b=knot(index+1);
    if(b.pieces)for(const part of b.pieces){
      if(t<part.after.t){b=part.before;break;}
      a=part.after;
    }
    if(!a.q||!b.q)return null;
    if(a.t===t)return {...a,axes:quaternionAxes(a.q),hinge:a.goal.hinge};
    const row=between(a,b,t);
    return {...row,axes:quaternionAxes(row.q),settledSince:row.error>p.toleranceDeg?null:a.settledSince??b.settledSince};
  }
  return {at,start,end,step,rows:table?.rows??[]};
}

export function attitudePhase(sample,boresight,origin,sun,t,p){
  if(!sample||!boresight||!origin)return 'missing';
  if(p.sunKeepoutDeg>0&&angle(boresight,sub(sun,origin))<p.sunKeepoutDeg)return 'sun';
  if(p.earthKeepoutDeg>0&&angle(boresight,scale(origin,-1))<p.earthKeepoutDeg)return 'earth';
  if(sample.settledSince==null)return 'slew';
  return t-sample.settledSince<Math.round(p.settleSeconds*1000)?'settle':'ready';
}

// One traversal populates every timeline lane. Sample at the attitude step
// and file boundaries, and refine changes to the first new millisecond.
export function phaseWindows(path,phase,start,end){
  const sets=Object.fromEntries(Object.keys(phases).map(key=>[key,[]]));
  const lo=Math.max(start,path.start),hi=Math.min(end,path.end+1);
  if(hi<=lo){sets.missing.push({start,end});return sets;}
  if(start<lo)sets.missing.push({start,end:lo});
  const times=path.rows.map(r=>r.t).filter(t=>t>lo&&t<hi);
  times.push(hi-1);
  let left=lo,current=phase(left),previous=lo,i=0;
  while(previous<hi-1){
    const next=Math.min(previous+path.step,times[i]);
    if(next===times[i])i++;
    const value=phase(next);
    while(current!==value&&previous<next){
      let a=previous,b=next;
      while(b-a>1){
        const mid=Math.floor((a+b)/2);
        if(phase(mid)===current)a=mid;else b=mid;
      }
      sets[current].push({start:left,end:b});
      current=phase(b);previous=left=b;
    }
    previous=next;
  }
  sets[current].push({start:left,end:hi});
  if(hi<end)sets.missing.push({start:hi,end});
  return sets;
}
