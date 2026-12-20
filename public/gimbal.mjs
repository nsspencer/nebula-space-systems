// Mechanical azimuth (+Z), tilt (rotated +Y), roll (optical +Z).
// Angles in degrees, durations in seconds, epochs in UTC milliseconds.
import {RAD,unit,norm,scale,cross,angle,dot,add,sub,clamp,compose} from './component-math.mjs';
const zero=[0,0,0],Z=[0,0,1];
export const joints=['az','tilt','roll'],jointNames=['Azimuth','Tilt','Roll'];
export const gimbalFields=[
  ['jerk','Maximum angular jerk · °/s³',0,0],
  ...joints.flatMap((k,i)=>[
    [k+'MinDeg',jointNames[i]+' minimum · °',i===1?0:-180],
    [k+'MaxDeg',jointNames[i]+' maximum · °',180],
    [k+'Rate',jointNames[i]+' speed · °/s',0,0],
    [k+'Accel',jointNames[i]+' acceleration · °/s²',0,0],
    [k+'Jerk',jointNames[i]+' jerk · °/s³',0,0]
  ]),
  ['driveTolerance','Pointing tolerance · °',.25,0,180],
  ['driveSettle','Time in tolerance · s',0,0],
  ['driveLead','Preparation limit · s',-1,-1]
];
export const gimbalKeys=gimbalFields.map(f=>f[0]);
export function obstructions(text=''){
  if(typeof text!=='string')throw Error('Enter body obstructions as text.');
  return text.split(/[;\n]/).filter(s=>s.trim()).map((s,i)=>{
    const a=s.trim().split(/[ ,\t]+/).map(Number),v=a.slice(0,3),r=a[3];
    if(a.length!==4||!a.every(Number.isFinite)||!(r>0&&r<norm(v)))
      throw Error('Obstruction '+(i+1)+' needs X, Y, Z and a positive radius smaller than the center distance.');
    return {direction:unit(v),angle:Math.asin(r/norm(v))/RAD};
  });
}
export function rayMargin(blockers,ray){
  let m=180;
  for(const b of blockers)m=Math.min(m,angle(ray,b.direction)-b.angle);
  return m;
}
// Each task is a half-open interval. Absolute times end in Z. Relative
// seconds use the same epoch as the mechanical history, including replay.
const clockMs=x=>{
  if(typeof x!=='string'||!x.trim())return NaN;
  if(/Z$/i.test(x))return Date.parse(x);
  return Math.round(Number(x)*1000);
};
export function driveRequests(text='',epoch=0){
  if(typeof text!=='string')throw Error('Enter the drive schedule as CSV.');
  const tasks=[];
  for(const [i,line] of text.split(/\r?\n/).entries()){
    if(!line.trim()||!tasks.length&&/^start(?:_utc)?,/i.test(line.trim()))continue;
    const cells=line.split(',').map(x=>x.trim()),[from='',until='',rank='',kind='track',az,tilt,roll,name]=cells;
    const time=x=>clockMs(x)+(/Z$/i.test(x)?0:epoch);
    const start=time(from),end=time(until),priority=Number(rank),id=tasks.length+1;
    const fail=msg=>{throw Error('Drive schedule row '+(i+1)+' · '+msg);};
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||/Z$/i.test(from)!==/Z$/i.test(until)||end<=start)
      fail('Enter increasing seconds or UTC times ending in Z.');
    if(!Number.isFinite(priority)||cells.length>8||!['track','fixed','park'].includes(kind))
      fail('Check priority, command and the eight CSV columns.');
    const angles=[az,tilt,roll];
    if(kind==='fixed'?angles.some(x=>!x||!Number.isFinite(Number(x))):angles.some(Boolean))
      fail('Only fixed commands need three joint angles.');
    tasks.push({start,end,priority,id,kind,name:name||'Task '+id,...(kind==='fixed'&&{q:angles.map(Number)})});
  }
  if(text.trim()&&!tasks.length)throw Error('Add at least one drive task or clear the schedule.');
  return tasks;
}
export function driveQueue(tasks,start=-Infinity,end=Infinity){
  const boundaries=[];
  for(const w of tasks){
    const a=Math.max(start,w.start),b=Math.min(end,w.end);
    if(a<b)boundaries.push({t:a,w,enter:true},{t:b,w,enter:false});
  }
  boundaries.sort((a,b)=>a.t-b.t);
  const active=new Set(),rows=[];
  let best;
  for(let i=0;i<boundaries.length;){
    const t=boundaries[i].t;
    while(boundaries[i]?.t===t){
      const {w,enter}=boundaries[i++];
      if(enter)active.add(w);else active.delete(w);
    }
    let next;
    for(const w of active)if(!next||w.priority>next.priority||w.priority===next.priority&&w.id<next.id)next=w;
    if(best===next)continue;
    if(best)rows.at(-1).end=t;
    if(next)rows.push({...next,start:t});
    best=next;
  }
  return rows;
}
export const driveSources={calendar:'Manual tasks or continuous',assigned:'Bus assignments',executed:'Bus commands after protection',tracked:'Settled bus tracking'};
export const linkedDrive=p=>!!p?.driveSource&&p.driveSource!=='calendar';
export const scheduledDrive=p=>!!p?.driveWindows||linkedDrive(p);
export const driveSeries={ready:'Ready',assigned:'Assigned',prepare:'Preparing',settle:'Settling',missed:'Assigned but unavailable',error:'Outside tolerance',park:'Parked',missing:'Missing command',travel:'Outside travel'};
export function inDriveWindow(series,task,phase,time,index=0){
  if(index&&index!==task?.id)return false;
  if(series==='assigned'||series==='missed'){
    if(!task||time<task.start||task.kind==='park')return false;
    return series==='assigned'||phase!==3;
  }
  return phase===({ready:3,prepare:1,settle:2,error:4,park:5,missing:6,travel:7})[series];
}
export function validateDriveParent(p,program){
  if(!linkedDrive(p))return;
  if(!program?.schedule)throw Error('A linked drive requires a timed pointing program on its parent spacecraft.');
  if(p.driveSource==='tracked'&&!program.schedule.assess)throw Error('Enable Tracking check in the parent pointing program.');
  if(p.driveSource==='executed'&&!program.dynamics)throw Error('Enable closed-loop dynamics in the parent pointing program.');
  if(p.driveRule&&!program.rules?.some((r,i)=>(r.uid??i+1)===p.driveRule))throw Error('The pointing rule selected for this drive no longer exists.');
}
export const drivePhases=['Idle','Preparing','Settling','Ready','Outside tolerance','Parked','Missing reference','Outside travel'];
export function gimbalOptions(raw){
  if(raw.mountModel==null||raw.mountModel==='free')return {};
  if(raw.mountModel!=='joints')throw Error('Select a free or articulated mount.');
  if(raw.limitFrame==='inertial')throw Error('Use the parent frame for a mechanical mount.');
  const out={mountModel:'joints',obstructions:raw.obstructions??''};
  obstructions(out.obstructions);
  if(!Object.hasOwn(driveSources,raw.driveSource??'calendar'))throw Error('Choose a drive schedule source.');
  if(linkedDrive(raw)){
    if(raw.driveWindows?.trim())throw Error('Use a bus source or manual tasks, not both.');
    if(!Number.isSafeInteger(raw.driveRule??0)||(raw.driveRule??0)<0)throw Error('Choose a valid pointing rule ID.');
    out.driveSource=raw.driveSource;out.driveRule=raw.driveRule??0;
  }
  if(raw.driveWindows!=null&&raw.driveWindows!==''){
    driveRequests(raw.driveWindows);
    out.driveWindows=raw.driveWindows;
  }
  for(const [k,label,d,min,max] of gimbalFields){
    const v=raw[k]??d;
    if(!Number.isFinite(v)||v<min||v>max||k==='driveLead'&&v<0&&v!==-1)throw Error('Check '+label+'.');
    out[k]=v;
  }
  for(const [i,k] of joints.entries())if(out[k+'MinDeg']>out[k+'MaxDeg'])
    throw Error(jointNames[i]+' minimum exceeds maximum travel.');
  return out;
}
export function jointAxes([a,b,c]){
  const x=Math.cos(a*RAD),y=Math.sin(a*RAD),s=Math.sin(b*RAD),d=Math.cos(b*RAD),u=Math.cos(c*RAD),v=Math.sin(c*RAD);
  return [[x*d*u-y*v,y*d*u+x*v,-s*u],[-x*d*v-y*u,-y*d*v+x*u,s*v],[x*s,y*s,d]];
}
const bearing=(y,x)=>Math.atan2(y,x)/RAD;
function equivalent(x,ref,lo,hi){
  const l=Math.ceil((lo-x)/360),h=Math.floor((hi-x)/360);
  if(h>=l)return x+360*clamp(Math.round((ref-x)/360),l,h);
  return x+360*l-hi<lo-(x+360*h)?hi:lo;
}
function inverse(axes,ref,lo,hi){
  // Resolve both tilt branches and cable wraps. If the requested direction
  // is unreachable, minimize boresight error before roll and travel.
  const [x,,z]=axes,az=bearing(z[1],z[0]);
  const exact=(i,v)=>equivalent(v,ref[i],lo[i],hi[i]);
  const transverse=Math.hypot(z[0],z[1]);
  // Unique tilt branch on the usual [0,180] mounting. Avoid a numerical
  // search over stops and roll candidates for an exactly reachable pose.
  if(transverse>1e-10&&lo[1]>=0&&hi[1]<=180){
    const b=bearing(transverse,z[2]),c=bearing(axes[1][2],-x[2]);
    const a=exact(0,az),roll=exact(2,c);
    if(b>=lo[1]&&b<=hi[1]&&Math.abs((a-az)/360-Math.round((a-az)/360))<1e-12&&
      Math.abs((roll-c)/360-Math.round((roll-c)/360))<1e-12)
      return {q:[a,b,roll],bore:0,roll:0};
  }
  const candidates=[exact(0,az),exact(0,az+180),lo[0],hi[0],ref[0]];
  if(transverse<1e-10){
    const north=z[2]>0,phi=bearing(x[1],x[0])-(north?0:180);
    for(const roll of [lo[2],hi[2],ref[2]])candidates.push(exact(0,phi+(north?-roll:roll)));
  }
  let best;
  for(const a of new Set(candidates)){
    const b=exact(1,bearing(z[0]*Math.cos(a*RAD)+z[1]*Math.sin(a*RAD),z[2]));
    const initial=jointAxes([a,b,0]);
    const c=exact(2,bearing(dot(x,initial[1]),dot(x,initial[0])));
    const q=[a,b,c],bore=angle(initial[2],z),roll=angle(jointAxes(q)[0],x),travel=norm(sub(q,ref));
    if(!best||bore<best.bore-1e-8||Math.abs(bore-best.bore)<1e-8&&
      (roll<best.roll-1e-8||Math.abs(roll-best.roll)<1e-8&&travel<best.travel))
      best={q,bore,roll,travel};
  }
  return best;
}
// Rate, acceleration and jerk of the optical frame include the transport
// terms of the rotating tilt and roll axes.
export function jointKinematics(q,v,a,j){
  const axes=jointAxes(q);
  const directions=[Z,[-Math.sin(q[0]*RAD),Math.cos(q[0]*RAD),0],axes[2]];
  let w=zero,alpha=zero,jerk=zero;
  for(let i=0;i<3;i++){
    const n=directions[i],dn=scale(cross(w,n),RAD);
    const ddn=scale(add(cross(alpha,n),cross(w,dn)),RAD);
    jerk=add(jerk,add(scale(n,j[i]),add(scale(dn,2*a[i]),scale(ddn,v[i]))));
    alpha=add(alpha,add(scale(n,a[i]),scale(dn,v[i])));
    w=add(w,scale(n,v[i]));
  }
  return {axes,rate:norm(w),acceleration:norm(alpha),jerk:norm(jerk),omega:w,angularAcceleration:alpha};
}
function rotationError(a,b){
  const sin=norm(add(add(cross(a[0],b[0]),cross(a[1],b[1])),cross(a[2],b[2])))/2;
  return bearing(sin,(dot(a[0],b[0])+dot(a[1],b[1])+dot(a[2],b[2])-1)/2);
}
function derivative(arr,T){
  const d=(arr.length-1)/T;
  return arr.slice(1).map((x,i)=>d*(x-arr[i]));
}
function value(row,u){
  const p=row.slice();
  for(let k=p.length-1;k>0;k--)for(let i=0;i<k;i++)p[i]+=u*(p[i+1]-p[i]);
  return p[0];
}
const within=(x,b)=>!b||x<=b*(1+1e-10);
// Subdivide once to tighten Bernstein convex-hull bounds without relying
// on samples of a possibly short turn.
function bound(row){
  const p=row.slice();
  let peak=Math.max(Math.abs(p[0]),Math.abs(p.at(-1)));
  for(let k=p.length-1;k>0;k--){
    for(let i=0;i<k;i++)p[i]=(p[i]+p[i+1])/2;
    peak=Math.max(peak,Math.abs(p[0]),Math.abs(p[k-1]));
  }
  return peak;
}
function segment(t,T,state,target,velocity,limits,cruise=false){
  const {p,lo,hi}=limits,curves=[];
  let W=0,A=0,J=0;
  for(let i=0;i<3;i++){
    const k=joints[i],x=state.q[i],v=state.v[i]*T/5;
    // The 3/5 feed-forward places the initial jerk at zero for a
    // constant-velocity track, yet permits a bounded stop if updates cease.
    const goal=cruise?target[i]+velocity[i]*T:clamp(target[i]+velocity[i]*T*.6,lo[i],hi[i]);
    const end=cruise?velocity[i]*T/5:0;
    const position=[x,x+v,x+2*v+state.a[i]*T*T/20,goal-2*end,goal-end,goal];
    if(position.some(q=>q<lo[i]-1e-9||q>hi[i]+1e-9))return null;
    const speed=derivative(position,T),accel=derivative(speed,T),jerk=derivative(accel,T);
    const s=bound(speed),a=bound(accel),j=bound(jerk);
    if(!within(s,p[k+'Rate'])||!within(a,p[k+'Accel'])||!within(j,p[k+'Jerk']))return null;
    J+=j+2*a*W*RAD+s*(A*RAD+(W*RAD)**2);
    A+=a+s*W*RAD;
    W+=s;
    if(!within(W,p.rateDegS)||!within(A,p.acceleration)||!within(J,p.jerk))return null;
    curves.push([position,speed,accel,jerk]);
  }
  return {t,T,curves};
}
function evaluate(curve,t){
  if(!curve.curves)return {q:curve.q,v:zero,a:zero,j:zero};
  const u=clamp((t-curve.t)/(1000*curve.T),0,1);
  const get=i=>curve.curves.map(c=>value(c[i],u));
  return {q:get(0),v:get(1),a:get(2),j:u===1?zero:get(3)};
}
function plan(t,h,last,target,velocity,limits){
  const state=evaluate(last,t);
  if(norm(sub(state.q,target))<1e-10&&norm(state.v)<1e-10&&norm(state.a)<1e-10&&norm(velocity)<1e-10)
    return {q:target};
  // Every accepted curve has a legal rest state. A command reversal can
  // leave no new feasible curve at this knot. Keep the existing braking arc.
  const distance=norm(sub(state.q,target));
  // A short intercept can track constant velocity without servo ripple.
  // Accept it only with a verified braking continuation at the next knot.
  if(norm(velocity)>1e-9){
    for(const multiple of [1,2,3,5,8,13,21]){
      const step=segment(t,h*multiple,state,target,velocity,limits,true);
      if(!step)continue;
      const next=t+Math.round(step.T*1000),atEnd=evaluate(step,next);
      for(let T=h;T<=h*1e6;T*=1.5){
        const brake=segment(next,T,atEnd,atEnd.q,velocity,limits);
        if(brake)return {...step,brake};
      }
    }
  }
  let duration=h;
  for(let i=0;i<3;i++){
    const dx=Math.abs(state.q[i]-target[i]),k=joints[i],p=limits.p;
    if(p[k+'Rate'])duration=Math.max(duration,dx/p[k+'Rate']);
    if(p[k+'Accel']&&state.v[i]===0)duration=Math.max(duration,Math.sqrt(2*dx/p[k+'Accel']));
  }
  let prev=h,curve;
  const horizon=Math.max(duration*2,2*(last.T??h),distance+1,1);
  for(let attempt=0;attempt<110;attempt++){
    curve=segment(t,duration,state,target,velocity,limits);
    if(curve)break;
    if(last.curves&&t<last.t+last.T*1000&&duration>horizon)break;
    prev=duration;duration*=1.25;
  }
  if(!curve){
    if(last.curves&&t<last.t+last.T*1000)return last;
    throw Error('Cannot resolve a gimbal braking curve. Check joint bounds, step and command.');
  }
  if(duration>h)for(let k=0;k<6;k++){
    const mid=(prev+duration)*.5,test=segment(t,mid,state,target,velocity,limits);
    if(test){curve=test;duration=mid;}else prev=mid;
  }
  return curve;
}

// Build a sparse clock. Breaks are real command epochs, even if an
// entire preemption fits between two integration steps. Skip long idle
// gaps analytically by retaining the last legal braking continuation.
function driveClock(start,end,step,p,limits,home,axesAt,tasks){
  if(linkedDrive(p)&&!tasks)throw Error('Missing parent spacecraft drive schedule.');
  const windows=driveQueue(tasks??driveRequests(p.driveWindows,start),start,end);
  const settle=Math.round(p.driveSettle*1000),h=step/1000;
  const pieces=[];
  let count=0,free=start,previous=home;
  function piece(a,b,task){
    if(b<=a)return;
    pieces.push({a,b,task,first:count});
    count+=task?Math.ceil((b-a)/step):1;
  }
  function point(w,t,ref){
    if(w.kind==='track'){
      const frame=axesAt(t);
      return frame?{frame,aim:inverse(frame,ref,limits.lo,limits.hi)}:null;
    }
    const q=w.kind==='park'?home:w.q,frame=jointAxes(q);
    const target=q.map((x,i)=>clamp(x,limits.lo[i],limits.hi[i])),reachable=jointAxes(target);
    return {frame,aim:{q:target,bore:angle(frame[2],reachable[2]),roll:angle(frame[0],reachable[0]),clipped:q.some((x,i)=>x!==target[i])}};
  }
  for(const w of windows){
    const lead=p.driveLead<0?Infinity:Math.round(p.driveLead*1000);
    const earliest=Math.max(free,w.start-lead);
    w.follow=Math.max(earliest,w.start-settle);
    const target=point(w,w.follow,previous);
    const duration=target?Math.ceil(1000*(plan(0,h,{q:previous},target.aim.q,zero,limits).T??0)):0;
    w.prepare=Math.max(earliest,w.follow-duration);
    w.shortfall=Math.max(0,settle+duration-(w.start-w.prepare));
    piece(free,w.prepare,null);
    piece(w.prepare,w.follow,w);
    piece(w.follow,w.start,w);
    piece(w.start,w.end,w);
    free=w.end;
    previous=point(w,w.end-1,target?.aim.q??previous)?.aim.q??previous;
  }
  piece(free,end,null);
  pieces.push({a:end,b:end,first:count,task:null});
  const find=(x,field)=>{
    let a=0,b=pieces.length;
    while(a+1<b){
      const mid=Math.floor((a+b)/2);
      if(pieces[mid][field]<=x)a=mid;else b=mid;
    }
    return pieces[a];
  };
  function index(t){
    const p=find(t,'a');
    return p.first+(p.task?Math.floor((t-p.a)/step):0);
  }
  function instant(i){
    const p=find(i,'first');
    return {time:p.a+(i-p.first)*step,task:p.task};
  }
  return {windows,index,instant,point,settle,count};
}
export function gimbalPath(start,end,settings,axesAt,tasks){
  const p={...settings,...gimbalOptions(settings)},step=Math.round((p.stepSeconds??1)*1000);
  if(!Number.isSafeInteger(step)||step<1||![p.rateDegS??0,p.acceleration??0].every(x=>x>=0&&Number.isFinite(x)))
    throw Error('Check gimbal motion limits and step.');
  const lo=joints.map(k=>p[k+'MinDeg']),hi=joints.map(k=>p[k+'MaxDeg']);
  const limits={lo,hi,p},home=lo.map((a,i)=>clamp(0,a,hi[i]));
  const blockers=obstructions(p.obstructions);
  const h=step/1000;
  const clock=scheduledDrive(p)?driveClock(start,end,step,p,limits,home,axesAt,tasks):null;
  const instant=i=>clock?clock.instant(i):{time:start+i*step};
  function advance(i,last){
    const {time:t,task}=instant(i);
    const active=last?.curve?.brake?.t<=t?last.curve.brake:last?.curve??(clock?{q:home}:null);
    if(clock&&!task)return {curve:active,time:t,phase:0};
    const carry=last&&last.task===task;
    const ref=carry&&last.aim?last.aim.q:(active?evaluate(active,t).q:home);
    const requested=task?clock.point(task,Math.max(task.follow,t),ref):null;
    const frame=task?requested?.frame:axesAt(t);
    if(!frame)return {curve:active,time:t,task,phase:6};
    if(!clock&&last?.frame&&!last.braking&&norm(last.speed??zero)===0&&norm(last.feed??zero)===0&&
       frame.every((axis,k)=>axis.every((value,j)=>value===last.frame[k][j])))return last;
    const aim=requested?.aim??inverse(frame,ref,lo,hi);
    if(!active)return {curve:{q:aim.q},aim,frame,time:t};
    const speed=carry&&last.aim?scale(sub(aim.q,last.aim.q),clock?1000/(t-last.time):1/h):zero;
    // Ignore a single discontinuous command as a velocity estimate.
    const feed=speed.map((v,k)=>Math.sign(v)*Math.min(Math.abs(v),Math.max(0,(carry?last.speed?.[k]??0:0)*Math.sign(v))));
    const same=carry&&norm(speed)<1e-10&&last.aim&&!last.braking&&norm(last.feed??zero)<1e-10;
    const curve=same?active:plan(t,h,active,aim.q,feed,limits);
    const row={curve,aim,speed,feed,frame,braking:!same&&curve===active,time:t,task};
    if(clock){
      const state=evaluate(curve,t);
      const error=rotationError(jointAxes(state.q),frame);
      // A full turn of cable wrap has zero optical error at departure,
      // but a fixed joint request still has to reach its commanded branch.
      const branch=task.kind!=='fixed'||state.q.every((x,i)=>Math.abs(x-aim.q[i])<=p.driveTolerance+1e-9);
      const within=branch&&!aim.clipped&&error<=p.driveTolerance+1e-9;
      if(within)row.since=(carry?last.since:null)??t;
      if(within)row.readyAt=row.since+clock.settle;
      row.phase=t<task.start?1:task.kind==='park'?5:aim.clipped||aim.bore>p.driveTolerance||aim.roll>p.driveTolerance?7:
        !within?4:t-row.since<clock.settle?2:3;
    }
    return row;
  }
  const seeds=[],pages=new Map(),size=256;
  function knot(i){
    const key=Math.floor(i/size);
    function fill(page,offset){
      let rows=pages.get(page);
      if(!rows){
        rows=[seeds[page]];
        if(pages.size>=5)pages.delete(pages.keys().next().value);
        pages.set(page,rows);
      }
      while(rows.length<=offset)rows.push(advance(page*size+rows.length,rows.at(-1)));
      return rows[offset];
    }
    if(!seeds.length)seeds.push(advance(0,null));
    while(seeds.length<=key)seeds.push(fill(seeds.length-1,size));
    return fill(key,i%size);
  }
  function at(t){
    if(t<start||t>end||!Number.isFinite(t))return null;
    const i=clock?clock.index(t):Math.floor((t-start)/step),row=knot(i);
    if(!row.aim&&!clock)return null;
    const curve=row.curve.brake?.t<=t?row.curve.brake:row.curve;
    const state=evaluate(curve,t),pose=jointKinematics(state.q,state.v,state.a,state.j);
    const task=row.task;
    const request=task&&t!==row.time?clock.point(task,Math.max(t,task.follow),row.aim?.q??state.q):null;
    const desired=clock?(task?(t===row.time?row.frame:request?.frame):pose.axes):t===start+i*step?row.frame:axesAt(t);
    if(!desired&&!clock)return null;
    const target=request?.aim??(desired===row.frame&&row.aim?row.aim:desired?inverse(desired,state.q,lo,hi):null);
    const phase=row.phase===2&&t>=row.readyAt?3:row.phase??3;
    const margin=Math.min(...state.q.map((v,k)=>Math.min(v-lo[k],hi[k]-v)));
    return {...pose,joints:state,travelMargin:Math.max(0,margin),target:target?.q,
      task,phase,ready:phase===3,scheduled:!!clock,
      unreachable:!target||!!target.clipped||target.bore>1e-7||target.roll>1e-7,stopError:target?.bore??null,
      error:desired?rotationError(pose.axes,desired):null,boresightError:desired?angle(pose.axes[2],desired[2]):null,
      clearance:rayMargin(blockers,pose.axes[2])};
  }
  // Keep one compact set of phase boundaries for all Workbench channels.
  // RF requests can have an open-ended trajectory and a shorter report.
  const phases=[];
  let next=0;
  function append(row,begin,stop,phase){
    if(!(begin<stop))return;
    const last=phases.at(-1);
    if(last&&last.phase===phase&&last.task===row.task&&last.end===begin&&row.task?.start!==begin)last.end=stop;
    else phases.push({start:begin,end:stop,task:row.task,phase});
  }
  function service(until=end,series='ready',taskId=0){
    if(!clock)return series==='ready'&&!taskId&&start<until?[{start,end:Math.min(end,until)}]:[];
    while(next<clock.count){
      const {time}=instant(next);
      if(time>=until)break;
      const row=knot(next++),stop=instant(next).time;
      if(row.phase===2&&row.readyAt<stop){
        append(row,time,row.readyAt,2);append(row,row.readyAt,stop,3);
      }else append(row,time,stop,row.phase);
    }
    const out=[];
    for(const r of phases){
      if(r.start>=until)break;
      if(!inDriveWindow(series,r.task,r.phase,r.start,taskId))continue;
      const stop=Math.min(until,r.end);
      if(out.at(-1)?.end===r.start)out.at(-1).end=stop;
      else out.push({start:r.start,end:stop});
    }
    return out;
  }
  return {at,start,end,step,blockers,windows:clock?.windows,service};
}

export const mountSignals={
  mountTask:['Task number','1',s=>s.task?.id??0],
  mountPhase:['Drive state','1',s=>s.phase],
  mountReady:['Drive ready','1',s=>Number(s.ready)],
  mountShortfall:['Preparation shortfall','s',s=>(s.task?.shortfall??0)/1000],
  mountAcceleration:['Angular acceleration','°/s²',s=>s.acceleration],
  mountJerk:['Angular jerk','°/s³',s=>s.jerk],
  mountTravel:['Nearest stop','°',s=>s.travelMargin],
  mountStopError:['Unreachable boresight angle','°',s=>s.stopError],
  mountUnreachable:['Unreachable orientation','1',s=>Number(s.unreachable)],
  ...Object.fromEntries(joints.flatMap((key,i)=>[
    ['', 'angle','°','q'],['Speed','speed','°/s','v'],['Accel','acceleration','°/s²','a'],['Jerk','jerk','°/s³','j']
  ].map(([suffix,label,unit,field])=>['mount'+jointNames[i]+suffix,[jointNames[i]+' '+label,unit,s=>s.joints[field][i]]])))
};
