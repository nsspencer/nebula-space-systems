// Active rotations into TEME. Angular laws use degrees, seconds and one
// fixed body axis on each rest-to-rest leg. Plans contain no live functions.
import {RAD,add,sub,unit,dot,cross,norm,angle,scale,compose,resolve,rotate,clamp} from './component-math.mjs';
import {arc,axesQuaternion,quaternionAxes,slerp} from './attitude-history.mjs';
import {marginWindows,selectedAt} from './attitude-schedule.mjs';

export const slewModes={minimum:'Minimum time · bounded',sCurve:'S-curve · bounded jerk',spline:'Quintic spline',
  trapezoid:'Trapezoidal rate',time:'Fixed duration · spline',rate:'Constant rate',torque:'Torque-limited spline'};
export const zoneSources={sun:'Sun',apparentSun:'Apparent Sun',earth:'Earth limb',nadir:'Nadir',moon:'Moon',velocity:'Velocity',inertial:'Fixed TEME direction'};
const X=[1,0,0],Z=[0,0,1];
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const check=(ok,msg)=>{if(!ok)throw Error('Slew planner · '+msg);};
const axesFields=['rateAxes','accelerationAxes','jerkAxes'];
export function validateSlew(p){
  const s=p.schedule?.slew;
  if(s==null)return;
  check(Object.hasOwn(slewModes,s.mode),'Choose a motion law.');
  check(Number.isFinite(s.rate)&&s.rate>0,'Use a positive maximum body rate.');
  for(const k of ['acceleration','jerk','settle','reserve'])
    check(s[k]==null||Number.isFinite(s[k])&&s[k]>=0,'Use nonnegative '+k+'.');
  for(const k of axesFields)check(s[k]==null||vector(s[k])&&s[k].every(v=>v>=0),'Check body-axis limits for '+k+'.');
  check(Number.isFinite(s.step??1)&&(s.step??1)>=.001,'Check spacing must be at least 1 ms.');
  check(s.optimize==null||typeof s.optimize==='boolean','Choose a contact optimization policy.');
  if(s.optimize)check(['duration','value'].includes(p.schedule.mode)&&s.handoff==='match','Choose a weighted schedule and rate matching for motion optimization.');
  check(s.handoff==null||['rest','match'].includes(s.handoff),'Choose a tracking handoff.');
  for(const k of ['minRamp','handoffStep'])check(s[k]==null||Number.isFinite(s[k])&&s[k]>=.001,'Tracking times must be at least 1 ms.');
  if(s.handoff==='match')check(s.mode!=='rate'&&(s.mode!=='minimum'||s.acceleration>0||s.jerk>0),'Rate matching requires a ramped motion law.');
  check(s.search==null||['direct','avoid'].includes(s.search),'Choose a path search.');
  check(s.allowLate==null||typeof s.allowLate==='boolean','Check the late start policy.');
  if(s.mode==='time')check(Number.isFinite(s.seconds)&&s.seconds>=.001,'Specify a duration of at least 1 ms.');
  if(s.mode==='torque')for(const k of ['inertia','torque'])check(vector(s[k])&&s[k].every(v=>v>0),'Supply positive '+k+' for each principal axis.');
  if(s.mode==='torque')check(2*Math.max(...s.inertia)<=s.inertia.reduce((a,b)=>a+b),'Check inertia triangle inequalities.');
  if(s.mode==='sCurve')check(s.jerk>0,'S-curve requires a positive jerk bound.');
  if(s.mode==='trapezoid')check(s.acceleration>0,'Trapezoidal motion needs positive acceleration.');
  const has=(name)=>s[name]>0||s[name+'Axes']?.some(v=>v>0);
  check(s.mode!=='rate'||!has('acceleration'),'Constant rate has instantaneous starts and stops. Select a ramped law for acceleration limits.');
  check(!['rate','trapezoid'].includes(s.mode)||!has('jerk'),'Select a smooth law to impose jerk bounds.');
  check(Array.isArray(s.zones??[]),'Supply a list of pointing constraints.');
  const ids=new Set();
  check(s.nextZone==null||Number.isSafeInteger(s.nextZone)&&s.nextZone>0,'Check next cone identifier.');
  for(const [i,z] of (s.zones??[]).entries()){
    const id=z?.uid??i+1;
    check(Number.isSafeInteger(id)&&id>0&&!ids.has(id),'Use unique positive cone identifiers.');
    ids.add(id);
    check(z&&vector(z.body)&&unit(z.body),'Supply a nonzero protected body direction.');
    check(Object.hasOwn(zoneSources,z.source)||typeof z.source==='string'&&/^workbench:.+/.test(z.source),'Choose a reference direction.');
    if(z.source==='inertial')check(vector(z.direction)&&unit(z.direction),'Supply a nonzero TEME direction.');
    check(Number.isFinite(z.angle)&&z.angle>=0&&z.angle<=180,'Cone angles must be within 0–180°.');
    check(['exclude','contain'].includes(z.mode??'exclude'),'Choose exclusion or containment.');
    check(z.name==null||typeof z.name==='string','Give the constraint a name.');
  }
  check(!p.commandCsv,'Remove the external command history before planning scheduled slews.');
  check(!p.rules?.some(r=>r.prepare>0),'Clear fixed preparation times. The slew planner calculates the required lead.');
}

function limit(s,name,u){
  let value=s[name]||Infinity;
  for(const [i,v] of (s[name+'Axes']??[]).entries())if(v&&Math.abs(u[i])>1e-12)value=Math.min(value,v/Math.abs(u[i]));
  return value;
}
// Speed envelope for a rotation about a constant body axis. The two
// symmetric accelerations use either abrupt or finite jerk ramps.
export function motionLaw(distance,axis,s){
  const v=limit(s,'rate',axis),a=limit(s,'acceleration',axis),j=limit(s,'jerk',axis);
  const mode=s.mode;
  if(['spline','torque','time'].includes(mode)){
    let duration=Math.max(distance*1.875/v,Math.sqrt((10/Math.sqrt(3))*distance/a),Math.cbrt(60*distance/j));
    if(mode==='torque'){
      const h=axis.map((x,i)=>x*s.inertia[i]),gyro=cross(axis,h);
      // Conservative sum of |Jα| and |ω × Jω|. Wheel authority here is
      // the available net torque after the user's disturbance reserve.
      for(let i=0;i<3;i++){
        const bound=Math.abs(h[i])*distance*RAD*10/Math.sqrt(3)+Math.abs(gyro[i])*(distance*RAD*1.875)**2;
        duration=Math.max(duration,Math.sqrt(bound/s.torque[i]));
      }
    }
    return {type:'spline',duration,rate:1.875*distance/duration,acceleration:10*distance/Math.sqrt(3)/duration**2,jerk:60*distance/duration**3};
  }
  if(j===Infinity&&a===Infinity)return {type:'rate',duration:distance/v,rate:v,acceleration:null,jerk:null};
  const phases=[];
  let duration=0,x=0,speed=0,accel=0;
  function piece(dt,jerk){
    if(dt<=0)return;
    phases.push({t:duration,x,speed,accel,jerk});
    duration+=dt;
    x+=speed*dt+accel*dt*dt/2+jerk*dt**3/6;
    speed+=accel*dt+jerk*dt*dt/2;
    accel+=jerk*dt;
  }
  if(j===Infinity){
    const rate=Math.min(v,Math.sqrt(a*distance)),ramp=rate/a;
    accel=a;piece(ramp,0);accel=0;piece(distance/rate-ramp,0);accel=-a;piece(ramp,0);
    return {type:'trapezoid',phases,duration,rate,acceleration:a,jerk:null};
  }
  let ramp=Math.min(a/j,Math.sqrt(v/j)),hold=Math.max(0,v/(j*ramp)-ramp);
  let coast=distance/v-2*ramp-hold;
  if(coast<0){
    ramp=Math.min(a/j,Math.cbrt(distance/(2*j)));
    hold=Math.max(0,(Math.sqrt(ramp*ramp+4*distance/(j*ramp))-3*ramp)/2);
    coast=0;
  }
  piece(ramp,j);piece(hold,0);piece(ramp,-j);
  const rate=speed;
  piece(coast,0);piece(ramp,-j);piece(hold,0);piece(ramp,j);
  return {type:'sCurve',duration,phases,rate,acceleration:j*ramp,jerk:j};
}
export function motionAt(law,distance,f){
  const u=clamp(f,0,1);
  if(law.type==='rate')return {value:distance*u,rate:law.rate,acceleration:0,jerk:0};
  if(law.type==='spline'){
    const k=distance/law.duration;
    return {value:distance*u**3*(10+u*(-15+6*u)),rate:k*30*u*u*(1-u)**2,
      acceleration:k/law.duration*60*u*(1-u)*(1-2*u),jerk:k/law.duration**2*60*(1-6*u+6*u*u)};
  }
  const t=law.duration*u;
  let p=law.phases[0];
  for(const row of law.phases){if(row.t>t)break;p=row;}
  const dt=t-p.t;
  return {value:p.x+p.speed*dt+p.accel*dt*dt/2+p.jerk*dt**3/6,
    rate:p.speed+p.accel*dt+p.jerk*dt*dt/2,acceleration:p.accel+p.jerk*dt,jerk:p.jerk};
}

function leg(from,to,s){
  const a=axesQuaternion(from),b=axesQuaternion(to),rotation=arc(a,b),distance=norm(rotation);
  if(distance<1e-9)return null;
  const axis=unit(rotation),body=resolve(from,axis);
  return {a,b,axis,body,distance,law:motionLaw(distance,body,s)};
}
export function legPose(l,t){
  if(l.ramp){
    const u=clamp((t-l.start)/(l.end-l.start),0,1);
    return rampPose(l.ramp,l.ramp.sign===1?u:1-u);
  }
  const motion=motionAt(l.law,l.distance,(t-l.start)/(l.end-l.start)),ratio=l.law.duration*1000/(l.end-l.start);
  return {axes:quaternionAxes(slerp(l.a,l.b,motion.value/l.distance)),rate:motion.rate*ratio,
    acceleration:motion.acceleration*ratio**2,jerk:motion.jerk*ratio**3};
}
export function zoneMargin(z,axes,ref){
  if(!ref||!axes)return null;
  const sep=angle(compose(axes,z.body),ref.direction);
  if(sep==null)return null;
  return z.mode==='contain'?z.angle-sep-(ref.radius??0):sep-z.angle-(ref.radius??0);
}
// For an inertial cone, projected alignment is exactly A+B cos θ+C sin θ.
// Check both endpoints and every interior stationary point. This also
// catches tangent contact and narrow cones between all time samples.
export function staticClearance(z,l,reserve=0){
  if(l.ramp?.accel){
    // Each midpoint bounds its whole interval by peak speed times the
    // half-width. Never certify a close pass by sampling alone.
    let min=Infinity,lower=Infinity;
    const visit=(a,b)=>{
      const mid=(a+b)/2,m=zoneMargin(z,rampPose(l.ramp,mid).axes,z);
      if(m==null||m<=reserve+1e-9)return false;
      min=Math.min(m,min);
      const bound=m-l.law.rate*l.ramp.T*(b-a)/2;
      if(bound>reserve+1e-9&&bound>=min-.005){lower=Math.min(lower,bound);return true;}
      if(b-a<1e-10)return false;
      return visit(a,mid)&&visit(mid,b);
    };
    return visit(0,1)?lower:Math.min(min,reserve);
  }
  const v=compose(quaternionAxes(l.a),z.body),n=l.axis,w=z.direction;
  const b=dot(v,w)-dot(v,n)*dot(w,n),c=dot(cross(n,v),w);
  const u=Math.atan2(c,b);
  let min=Infinity;
  for(const theta of [0,l.distance,(u/RAD+360)%360,(u/RAD+540)%360]){
    if(theta<0||theta>l.distance)continue;
    const sep=angle(rotate(v,n,theta),w);
    min=Math.min(min,z.mode==='contain'?z.angle-sep:sep-z.angle);
  }
  return min;
}

const ms=seconds=>Math.round(1000*(seconds??0));
export function constraintReader(s,getRef){
  const zones=s.zones??[],cache=new Map();
  function read(z,t){
    if(z.source==='inertial')return z;
    let refs=cache.get(t);
    if(!refs){
      if(cache.size>=8192)cache.delete(cache.keys().next().value);
      cache.set(t,refs=new Map());
    }
    if(!refs.has(z.source))refs.set(z.source,getRef(z.source,t));
    return refs.get(z.source);
  }
  function inspect(axes,t){
    let clearance=Infinity,zone=null;
    for(const [i,z] of zones.entries()){
      const value=zoneMargin(z,axes,read(z,t));
      if(!Number.isFinite(value))return {clearance:null,zone:i};
      if(value<clearance){clearance=value;zone=i;}
    }
    return {clearance:zone==null?null:clearance,zone};
  }
  return {zones,read,inspect,step:ms(s.step??1),reserve:s.reserve??0};
}
const blocked=(margin,field)=>margin==null||margin<=field.reserve+1e-9;
function routeClearance(field,legs,left,right,from,to){
  const {zones,read,step}=field;
  let min=Infinity,zone;
  function check(i,value){
    if(blocked(value,field))return {ok:false,clearance:value,zone:i};
    if(value<min){min=value;zone=i;}
    return null;
  }
  for(const [i,z] of zones.entries()){
    if(z.source==='inertial'){
      if(!legs.length){
        const failure=check(i,zoneMargin(z,from,z));
        if(failure)return failure;
      }
      for(const l of legs){
        const failure=check(i,staticClearance(z,l,field.reserve));
        if(failure)return failure;
      }
      continue;
    }
    // Search for grazing events in the signed margin, including extrema
    // between samples. Leg boundaries can fall between UTC milliseconds.
    const sections=[{start:left,end:legs[0]?.start??right,axes:from},...legs,
      {start:legs.at(-1)?.end??right,end:right,axes:to}];
    for(const part of sections){
      const dt=part.end-part.start;
      const spacing=part.law?Math.max(1,Math.floor(Math.min(step,dt/(part.law.duration*part.law.rate)))):step;
      let failure;
      function margin(t){
        if(failure)return Infinity;
        const value=zoneMargin(z,part.axes??legPose(part,t).axes,read(z,t));
        failure=check(i,value);
        return failure?Infinity:field.reserve+1e-9-value;
      }
      margin(part.start);margin(part.end);
      if(!failure&&dt>0)marginWindows(Math.ceil(part.start),Math.floor(part.end)+1,spacing,margin);
      if(failure)return failure;
    }
  }
  return {ok:true,zone,clearance:min===Infinity?null:min};
}
function* waypoints(a,b,z){
  const mid=quaternionAxes(slerp(axesQuaternion(a),axesQuaternion(b),.5));
  const body=unit(compose(mid,z.body));
  const u=unit(cross(body,Math.abs(body[2])<.8?Z:X)),v=cross(body,u);
  // Probe both sides of the obstruction and the alternative long rotation.
  // A stopped waypoint makes the turn between different slew axes feasible.
  for(const offset of [5,10,20,30,45,60,85,110,145,178]){
    for(let i=0;i<12;i++){
      const axis=rotate(u,body,30*i);
      yield mid.map(e=>rotate(e,axis,offset));
    }
  }
  for(const axis of [body,u,v])yield mid.map(e=>rotate(e,axis,180));
}
function bestRoute(from,to,s,field,left,right){
  const first=leg(from,to,s),settle=ms(s.settle);
  let best,earliest=Infinity,reason,problem;
  const moving=field.zones.some(z=>z.source!=='inertial');
  // A different path cannot repair an unsafe initial state, or either
  // endpoint of a fixed cone. Avoid expensive waypoint searches in that case.
  for(const z of field.zones){
    for(const axes of z.source==='inertial'?[from,to]:[from]){
      const m=zoneMargin(z,axes,field.read(z,left));
      if(blocked(m,field))return {reason:(m==null?'Missing reference · ':'No clear route · ')+(z.name||z.source)};
    }
  }
  function assess(parts){
    const seconds=parts.reduce((n,l)=>n+l.law.duration,0);
    const required=parts.length&&s.mode==='time'?ms(s.seconds):(seconds?Math.max(1,Math.ceil(seconds*1000-1e-9)):0);
    if(required+1e-6<seconds*1000){reason??='Fixed duration below motion limits';return;}
    const finish=right-(parts.length?settle:0),slack=finish-left-required;
    if(best&&required>=best.duration)return;
    const start=left+Math.max(slack,0);
    // Reject unsafe static paths before suggesting a later arrival.
    const shifts=moving&&slack>0&&s.search!=='direct'?[0,.5,1]:[0];
    for(const shift of shifts){
      const begin=start-Math.round(Math.max(0,slack)*shift);
      let cursor=begin;
      const legs=parts.map((l,i)=>{
        const start=cursor;
        cursor=i===parts.length-1?begin+required:cursor+required*l.law.duration/seconds;
        return {...l,start,end:cursor};
      });
      const arrival=Math.max(right,begin+required+(parts.length?settle:0));
      const margin=routeClearance(field,legs,left,arrival,from,to);
      if(!margin.ok){
        if(!problem)problem=margin;
        continue;
      }
      if(slack<0){earliest=Math.min(earliest,arrival);return;}
      best={legs,start:begin,end:begin+required,duration:required,clearance:margin.clearance,
        distance:parts.reduce((v,l)=>v+l.distance,0),peakRate:Math.max(0,...legs.map(l=>l.law.rate*l.law.duration*1000/(l.end-l.start)))};
      return;
    }
  }
  assess(first?[first]:[]);
  if(!best&&problem&&s.search!=='direct'&&problem.clearance!=null){
    for(const via of waypoints(from,to,field.zones[problem.zone])){
      const a=leg(from,via,s),b=leg(via,to,s);
      if(a&&b)assess([a,b]);
    }
  }
  if(best)return best;
  if(Number.isFinite(earliest))return {earliest,reason:'Insufficient slew and settling time'};
  const z=field.zones[problem?.zone];
  return {reason:problem?(problem.clearance==null?'Missing reference · ':'No clear route · ')+(z.name||z.source):reason??'No feasible transition'};
}
// Match inertial angular velocity and acceleration at a moving observation.
// All samples are on the assigned side of the boundary. At release, use
// one millisecond of extrapolation so an adjacent command cannot leak in.
function endpoint(w,t,sign,s,nominal){
  const inside=-sign,anchor=sign===1?t-1:t;
  const h=Math.min(ms(s.handoffStep??.125),Math.floor((sign===1?anchor-w.start:w.end-1-anchor)/4),
    Math.floor(35000/s.rate));
  if(h<1)return {reason:'Insufficient time resolution for tracking derivatives'};
  const pose=time=>{
    const cmd=nominal(time);
    return cmd?.axes&&(cmd.assignment==null||cmd.assignment.rule===w.rule)?cmd.axes:null;
  };
  const base=pose(anchor);
  if(!base)return {reason:'Missing tracking attitude'};
  const q=axesQuaternion(base);
  let values=[[0,0,0]];
  for(let i=1;i<=4;i++){
    const axes=pose(anchor+i*h*inside);
    if(!axes)return {reason:'Missing tracking reference'};
    const d=arc(q,axesQuaternion(axes));
    if(norm(d)>160)return {reason:'Tracking changes too quickly for derivative spacing'};
    values.push(d);
  }
  // Newton forward polynomial in the local rotation vector, differentiated
  // three times. At the origin its derivatives are inertial omega and alpha.
  const x=(t-anchor)/(inside*h),dt=inside*h/1000;
  let y=[0,0,0],v=[0,0,0],a=[0,0,0],j=[0,0,0],b=1,b1=0,b2=0,b3=0;
  for(let i=1;i<=4;i++){
    values=values.slice(1).map((d,k)=>sub(d,values[k]));
    const r=(x-i+1)/i;
    b3=b3*r+3*b2/i;b2=b2*r+2*b1/i;b1=b1*r+b/i;b*=r;
    y=add(y,scale(values[0],b));
    v=add(v,scale(values[0],b1/dt));
    a=add(a,scale(values[0],b2/(dt*dt)));
    j=add(j,scale(values[0],b3/(dt**3)));
  }
  const axes=norm(y)>1e-14?base.map(e=>rotate(e,y,norm(y))):base;
  if(norm(v)<1e-9)v=[0,0,0];
  if(norm(a)<1e-8)a=[0,0,0];
  // Third derivative of log(R R0^T), corrected for the rotating
  // body basis. At release the reference is one millisecond earlier.
  j=sub(j,scale(cross(v,a),.5*RAD));
  return {axes,v,a,j,sign};
}
// Two ordered rotations. The first unwinds rate, the second unwinds
// acceleration. Local time runs OUT from tracking to rest. With n,m the
// inertial directions at the join, R=Rn(f)Rm(g)R0. The body rate is
// f' R0^T Rm(-g)n + g' R0^T m. Differentiate in the rotating body basis.
function rampPose(r,u){
  const {axes,n,m,speed,accel,sign,T}=r;
  const f=sign*T*speed*u*(1-u*u+.5*u**3),g=T*T*accel*u*u*(.5-u*2/3+.25*u*u);
  const F=speed*(1-u)**2*(1+2*u),G=sign*T*accel*u*(1-u)**2;
  const F2=sign*speed*6*u*(u-1)/T,G2=accel*(1-u)*(1-3*u);
  const F3=speed*6*(2*u-1)/(T*T),G3=sign*accel*(6*u-4)/T;
  const k=rotate(n,m,-g),c=cross(m,k);
  const omega=add(scale(k,F),scale(m,G));
  const alpha=add(add(scale(k,F2),scale(m,G2)),scale(c,-F*G*RAD));
  const j=add(add(scale(k,F3),scale(m,G3)),add(scale(c,-(2*F2*G+F*G2)*RAD),scale(cross(m,c),F*(G*RAD)**2)));
  return {axes:axes.map(e=>rotate(rotate(e,m,g),n,f)),rate:norm(omega),acceleration:norm(alpha),jerk:norm(j),
    bodyRate:resolve(axes,omega),bodyAcceleration:resolve(axes,alpha),bodyJerk:resolve(axes,j)};
}
function within(s,name,x,bound){
  const ok=(value,limit)=>!limit||value<=limit*(1+1e-9)+1e-10;
  return ok(bound,s[name])&&x.every((v,i)=>ok(Math.abs(v),s[name+'Axes']?.[i]));
}
function torqueFits(s,v,a){
  if(s.mode!=='torque')return true;
  return a.every((u,i)=>{
    const b=(i+1)%3,c=(i+2)%3;
    return u*s.inertia[i]*RAD+v[b]*v[c]*Math.abs(s.inertia[b]-s.inertia[c])*RAD**2<=s.torque[i]+1e-13;
  });
}
// Continuous upper envelopes. The rotating n component can move by at
// most the integrated g angle. Include both transport terms in jerk.
function rampFits(s,r){
  const {speed:v,accel:a,T,n,m,axes}=r;
  const width=norm(cross(m,n)),delta=width*Math.min(2,a*T*T*RAD/12);
  const x=resolve(axes,n).map(z=>Math.min(1,Math.abs(z)+delta)),y=resolve(axes,m).map(Math.abs);
  const G=4*a*T/27,F2=1.5*v/T,F3=6*v/(T*T),G3=4*a/T;
  const transport=width*v*G*RAD,turn=width*((2*F2*G+v*a)*RAD+v*(G*RAD)**2);
  const components=(p,q,extra)=>x.map((z,i)=>p*z+q*y[i]+extra);
  const V=components(v,G,0),A=components(F2,a,transport),J=components(F3,G3,turn);
  return within(s,'rate',V,v+G)&&within(s,'acceleration',A,F2+a+transport)&&
    within(s,'jerk',J,F3+G3+turn)&&torqueFits(s,V,A);
}
// Body speed equals (1-u)^2 |v + u(2v + sign*T*a)|. Find stationary
// points analytically and integrate speed for reported swept angle.
function rampStats({speed,accel,n,m,T,sign}){
  if(!accel)return {distance:speed*T/2,peakRate:speed};
  const v=scale(n,speed),b=add(scale(v,2),scale(m,sign*T*accel));
  const A=dot(v,v),B=dot(v,b),C=dot(b,b);
  const value=u=>(1-u)**2*norm(add(v,scale(b,u)));
  const x=C-5*B,disc=x*x+12*C*(B-2*A);
  let peakRate=speed;
  if(C>0&&disc>=0)for(const root of [x+Math.sqrt(disc),x-Math.sqrt(disc)]){
    const u=root/(6*C);
    if(u>0&&u<1)peakRate=Math.max(peakRate,value(u));
  }
  let sum=speed;
  for(let k=1;k<128;k++)sum+=(k%2?4:2)*value(k/128);
  return {distance:sum*T/384,peakRate};
}
function trackingRamp(w,t,sign,s,field,nominal,available){
  const state=endpoint(w,t,sign,s,nominal);
  if(state.reason)return state;
  const {axes,v,a}=state,speed=norm(v),accel=norm(a);
  if(!speed&&!accel)return {axes};
  const V=resolve(axes,v).map(Math.abs),A=resolve(axes,a).map(Math.abs);
  if(!within(s,'rate',V,speed))return {reason:'Tracking rate exceeds bus limits'};
  if(!within(s,'acceleration',A,accel))return {reason:'Tracking acceleration exceeds bus limits'};
  if(!torqueFits(s,V,A))return {reason:'Tracking exceeds available torque'};
  const r={axes,n:unit(v)??X,m:unit(a)??Z,speed,accel,sign};
  const fits=d=>{r.T=d/1000;return rampFits(s,r);};
  let d=ms(s.minRamp??.25),lo=d-1;
  while(!fits(d)){
    if(d>=available)return {reason:'No bounded tracking ramp fits in the planning horizon'};
    lo=d;d=Math.min(available,Math.ceil(d*1.15));
  }
  while(d>lo+1){
    const mid=Math.floor((lo+d)/2);
    if(fits(mid))d=mid;else lo=mid;
  }
  r.T=d/1000;
  const stop=rampPose(r,1).axes,start=sign===1?t:t-d,end=start+d;
  const from=sign===1?axes:stop,to=sign===1?stop:axes;
  const {distance,peakRate}=rampStats(r);
  const law={type:'match',duration:r.T,rate:speed+4*accel*r.T/27};
  const l={ramp:r,start,end,distance,law,a:axesQuaternion(from),b:axesQuaternion(to),axis:r.n};
  const margin=routeClearance(field,[l],start,end,from,to);
  if(!margin.ok){
    const z=field.zones[margin.zone];
    return {reason:(margin.clearance==null?'Missing reference · ':'Tracking ramp blocked · ')+(z.name||z.source)};
  }
  return {axes:stop,turn:{start,end,arrival:end,rule:w.rule,legs:[l],distance,duration:d,peakRate,
    clearance:margin.clearance,reason:sign===1?'Brake after tracking':'Match tracking rate'}};
}
// Check tracking itself on the user grid. Use a fresh one-sided stencil
// inside each contact so no derivative ever straddles a mode switch.
function trackingCheck(w,start,s,field,nominal){
  const step=Math.max(1,field.step);
  for(let time=start;;time=Math.min(w.end,time+step)){
    const sign=time-start<(w.end-start)/2?-1:1;
    const state=endpoint({...w,start},time,sign,s,nominal);
    if(state.reason)return state;
    const {axes,v,a,j}=state;
    if(!within(s,'jerk',resolve(axes,j),norm(j)))return {reason:'Tracking jerk exceeds bus limits'};
    const V=resolve(axes,v).map(Math.abs),A=resolve(axes,a).map(Math.abs);
    if(!within(s,'rate',V,norm(v)))return {reason:'Tracking rate exceeds bus limits'};
    if(!within(s,'acceleration',A,norm(a)))return {reason:'Tracking acceleration exceeds bus limits'};
    if(!torqueFits(s,V,A))return {reason:'Tracking exceeds available torque'};
    if(field.zones.length){
      const {clearance,zone}=field.inspect(axes,time);
      const z=field.zones[zone];
      if(blocked(clearance,field))return {reason:(clearance==null?'Missing reference · ':'Tracking blocked · ')+(z.name||z.source)};
    }
    if(time===w.end)break;
  }
}
// A node is the stopped state after a contact. All paths to that node
// leave at the same attitude and UTC, even when their acquisition times
// differ. Keep the best prefix only. Value and duration refer to credited
// observation windows, excluding the acquisition and settling overhead.
function motionSelection(plan,p,s,field,root,attempt,progress){
  const rows=plan.contacts.slice().sort((a,b)=>a.end-b.end||a.start-b.start||a.rule-b.rule);
  const states=[root],failed=[],gap=ms(p.schedule.gap),weighted=plan.mode==='duration';
  let best=root,checked=0;
  for(const [index,w] of rows.entries()){
    progress(index/rows.length);
    const value=t=>w.weight*(weighted?(w.end-t)/1000:1);
    let winner,issue;
    // Higher scores first. Stop as soon as the remaining upper bound
    // cannot improve the best incoming edge.
    for(const prev of states){
      if(winner&&prev.score+value(w.start)<=winner.score)break;
      if(prev!==root&&prev.contact.end+gap>w.start)continue;
      checked++;
      const candidate=attempt(w,prev);
      if(candidate.error){issue??=candidate.error;continue;}
      const score=prev.score+value(candidate.entry.start);
      if(!winner||score>winner.score)winner={...candidate,prev,score,contact:w};
    }
    if(!winner){failed.push(issue);continue;}
    let lo=0,hi=states.length;
    while(lo<hi){
      const mid=Math.floor((lo+hi)/2);
      if(states[mid].score>=winner.score)lo=mid+1;else hi=mid;
    }
    states.splice(lo,0,winner);
  }
  // Require a safe final hold if cones are present. An unsafe empty
  // schedule is still reported through realized violation windows.
  for(const node of states){
    if(node.left<plan.end&&!routeClearance(field,[],node.left,plan.end,node.prior,node.prior).ok)continue;
    best=node;break;
  }
  const path=[],used=new Set();
  for(let n=best;n!==root;n=n.prev){path.push(n);used.add(n.contact);}
  const unused=states.filter(n=>n!==root&&!used.has(n.contact)).map(n=>({...n.contact,reason:'Lower feasible score or unsafe final hold'}));
  return {path:path.reverse(),failed,unused,checked};
}
export function planTransitions(plan,p,s,field,read,progress=()=>{}){
  if(plan.end<=plan.start)return {...plan,transitions:[],holds:[],blocked:[]};
  const initial=read(plan.start)?.axes;
  check(initial,'No initial attitude at the planning start.');
  const root={prior:initial,left:plan.start,score:0};
  function attempt(w,{prior,left}){
    const nominal=time=>read(time,undefined,w);
    const preparations=[],transitions=[],holds=[];
    function hold(start,end,axes,rule){
      if(end>start)holds.push({start,end,axes,rule});
    }
    const latest=Math.min(w.end-1,w.end-ms(p.rules[w.rule].dwell));
    const match=s.handoff==='match',initialized=match&&w.start===plan.start&&w.rule===plan.selected[0]?.rule;
    let arrival=w.start,route,to,last,entryRamp,exitRamp,settle=0;
    for(;;){
      if(match&&!initialized){
        const r=trackingRamp(w,arrival,-1,s,field,nominal,plan.end-plan.start);
        if(r.reason){route=r;break;}
        entryRamp=r.turn;to=r.axes;
      }else to=nominal(arrival)?.axes;
      if(!to){route={reason:'Missing assignment reference'};break;}
      const extra=entryRamp?.duration??0;
      settle=entryRamp?ms(s.settle):0;
      if(settle&&s.allowLate===false){route={reason:'Tracking settlement would delay a hard start'};break;}
      if(arrival+settle>latest){route={reason:'Insufficient dwell after tracking settles'};break;}
      route=bestRoute(prior,to,entryRamp?{...s,settle:0}:s,field,left,arrival-extra);
      if(!route.earliest)break;
      route.earliest+=extra;
      if(s.allowLate===false||route.earliest+settle>latest||route.earliest<=arrival)break;
      last=arrival;arrival=route.earliest;
    }
    let exit;
    if(route.legs&&match){
      const issue=trackingCheck(w,arrival,s,field,nominal);
      if(issue)route=issue;
      else if(w.end<plan.end){
        const r=trackingRamp(w,w.end,1,s,field,nominal,plan.end-plan.start);
        exitRamp=r.turn;exit=r.axes;
        if(r.reason)route=r;
        else if(exitRamp?.end>plan.end)route={reason:'Insufficient time to brake before plan end'};
      }else exit=nominal(w.end-1)?.axes;
    }else if(route.legs)exit=nominal(w.end-.001)?.axes;
    if(!route.legs||!exit){
      const event={...w,reason:route.reason??'Missing exit attitude',
        ...(route.earliest&&{shortfallMs:route.earliest+settle-w.start})};
      return {error:event};
    }
    hold(left,route.start,prior,w.rule);
    hold(route.end,entryRamp?.start??arrival,to,w.rule);
    if(route.legs.length)transitions.push({...route,rule:w.rule,arrival:arrival+settle,
      reason:route.legs.length>1?'Detour via stopped waypoint':'Direct rotation'});
    if(entryRamp)transitions.push({...entryRamp,arrival:arrival+settle});
    if(settle)preparations.push({start:arrival,end:arrival+settle,rule:w.rule,reason:'Settle while tracking'});
    const entry={...w,start:arrival+settle,delayMs:arrival+settle-w.start};
    if(last!=null||settle)entry.reason='Delayed for slew and settling';
    if(exitRamp)transitions.push(exitRamp);
    return {entry,transitions,preparations,holds,prior:exit,left:exitRamp?.end??w.end};
  }
  const preparations=[...(plan.preparations??[])],transitions=[],holds=[],selected=[],rejections=[...plan.rejections];
  let path=[],failed=[],checked;
  if(s.optimize){
    const search=motionSelection(plan,p,s,field,root,attempt,progress);
    path=search.path;failed=search.failed;checked=search.checked;
    for(const row of search.unused)rejections.push(row);
  }else{
    for(const [index,w] of plan.selected.entries()){
      progress(index/plan.selected.length);
      const r=attempt(w,path.at(-1)??root);
      if(r.error)failed.push(r.error);else path.push(r);
    }
  }
  for(const r of path){
    selected.push(r.entry);
    preparations.push(...r.preparations);transitions.push(...r.transitions);holds.push(...r.holds);
  }
  for(const row of failed)rejections.push(row);
  const tail=path.at(-1)??root;
  if(tail.left<plan.end)holds.push({start:tail.left,end:plan.end,axes:tail.prior,rule:null});
  progress(1);
  return {...plan,selected,preparations,transitions,holds,blocked:failed,rejections,requestedAssignments:plan.selected,
    ...(s.optimize&&{routesChecked:checked}),
    ...(plan.score!=null&&{selectionScore:plan.score,score:selected.reduce((n,w)=>n+w.weight*(plan.mode==='duration'?(w.end-w.start)/1000:1),0)})};
}
export function transitionCommand(plan,t,nominal){
  if(t<plan.start||t>=plan.end)return nominal();
  const turn=selectedAt(plan.transitions,t);
  if(turn){
    const l=turn.legs.find(l=>t<l.end)??turn.legs.at(-1);
    const pose=legPose(l,t);
    return {...pose,transition:turn,attitude:'program',name:turn.reason,selection:turn};
  }
  const idle=selectedAt(plan.holds,t);
  if(idle)return {axes:idle.axes,rate:0,attitude:'program',name:'Hold between assignments',selection:idle};
  const assignment=selectedAt(plan.selected,t),prep=selectedAt(plan.preparations??[],t);
  const cmd=nominal(assignment??prep);
  return cmd&&{...cmd,assignment,...(prep&&{preparing:prep,name:prep.reason})};
}

// Verify the realized motion independently of nominal candidate acceptance.
// Split at command edges to avoid interpolating over short observations.
export function verifyConstraints(plan,field,sample,progress=()=>{}){
  if(!field.zones.length||plan.end<=plan.start)return [];
  const edges=new Set([plan.start,plan.end]);
  for(const rows of [plan.transitions,plan.holds,plan.selected,plan.safety])for(const w of rows??[]){
    edges.add(w.start);edges.add(w.end);
    for(const l of w.legs??[])edges.add(Math.round(l.end));
  }
  const knots=[...edges].sort((a,b)=>a-b),out=[];
  for(let i=1;i<knots.length;i++){
    const a=knots[i-1],b=knots[i];
    progress((a-plan.start)/(plan.end-plan.start));
    const bad=marginWindows(a,b,field.step,t=>{
      const {clearance}=sample(t);
      return clearance==null?Infinity:field.reserve+1e-9-clearance;
    });
    for(const row of bad){
      const {zone,clearance}=sample(row.start);
      const z=field.zones[zone],reason=clearance==null?'Missing attitude or direction':'Constraint violated';
      const last=out.at(-1);
      if(last&&last.end===row.start&&last.zone===zone&&last.reason===reason)last.end=row.end;
      else out.push({...row,rule:-1,zone,reason,label:z.name||z.source});
    }
  }
  progress(1);
  return out;
}
