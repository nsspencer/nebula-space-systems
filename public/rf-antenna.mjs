import {gimbalPath,gimbalFields,gimbalOptions} from './gimbal.mjs';
import {slewPath} from './attitude-history.mjs';
import {compose} from './component-math.mjs';
import {normalizeInstallation} from './rf-installation.mjs';
// Gain in absolute dBi. Azimuth runs from the first local axis toward the
// second. Off-axis angle is measured away from +Z. This module is worker-safe.
export const antennaModels={isotropic:'Isotropic',dipole:'Half-wave dipole',horn:'Rectangular horn',helical:'Axial-mode helix',
  parabolic:'Parabolic reflector',array:'Phased array',measured:'Measured gain · CSV'};
export const antennaFields={
  ...Object.fromEntries(gimbalFields.map(([key,...spec])=>[key,spec])),
  frequencyMHz:['Design frequency · MHz',2200,.001,1e6],
  tiltDeg:['Polarization tilt · °',0,-360,360],
  mountAzDeg:['Mount azimuth · °',0,-360,360],mountOffDeg:['Mount tilt · °',0,0,180],rollDeg:['Roll · °',0,-360,360],
  efficiency:['Efficiency · fraction',.65,.001,1],diameterM:['Diameter · m',.42,.0001,1000],
  widthM:['Aperture X · m',.38,.0001,1000],heightM:['Aperture Y · m',.24,.0001,1000],
  turns:['Turns',8,3,100,true],circumference:['Circumference · λ',1,.75,4/3],pitch:['Turn spacing · λ',.23,.05,.5],
  columns:['Elements X',8,1,128,true],rows:['Elements Y',8,1,128,true],spacingX:['Pitch X · λ',.5,.01,5],
  spacingY:['Pitch Y · λ',.5,.01,5],steerAzDeg:['Steer azimuth · °',0,-360,360],steerOffDeg:['Steer tilt · °',0,0,89],
  elementDbi:['Element peak · dBi',5,-60,60],exponent:['Element cosⁿ power',1,0,16],
  rearDb:['Rear rejection · dB',45,0,200],
  spanDb:['Display span · dB',28,3,100],scaleKm:['Pattern radius · km',450,.01,20000]
};
export const modelFields={
  isotropic:[],dipole:[],parabolic:['diameterM','efficiency','rearDb'],
  horn:['widthM','heightM','efficiency','rearDb'],helical:['turns','circumference','pitch','efficiency','rearDb'],
  array:['columns','rows','spacingX','spacingY','steerAzDeg','steerOffDeg','elementDbi','exponent','efficiency','rearDb'],measured:[]
};
const rad=Math.PI/180,db=n=>10*Math.log10(n),check=(ok,msg)=>{if(!ok)throw Error(msg);};
const valid=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const clamp=x=>Math.max(-1,Math.min(1,x));
const sin=Math.sin,cos=Math.cos;
function compileTable(data){
  check(Array.isArray(data)&&data.length>=2&&data.length<=32768,'Supply 2–32,768 measured rows.');
  const complex=data[0]?.length===7;
  const sets=[new Set(),new Set(),new Set()];
  const rows=data.map((r,i)=>{
    check(Array.isArray(r)&&r.length===(complex?7:4)&&valid(r[0],.001,1e6)&&valid(r[1],0,360)&&r[1]!==360&&valid(r[2],0,180)&&
      (complex?r.slice(3).every(v=>valid(v,-1e10,1e10)):valid(r[3],-300,200)),
      'Check MHz, azimuth [0,360), off-axis [0,180] and either absolute dBi or four complex field components in row '+(i+1)+'.');
    sets.forEach((s,j)=>s.add(r[j]));return [...r];
  }).sort((a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2]);
  const [f,a,t]=sets.map(s=>[...s].sort((x,y)=>x-y));
  check(t[0]===0&&t.at(-1)===180&&f.length*a.length*t.length===rows.length&&rows.every(([hz,az,off],i)=>
    off===t[i%t.length]&&az===a[Math.floor(i/t.length)%a.length]&&hz===f[Math.floor(i/t.length/a.length)]),
    'Each frequency and azimuth needs the same unique off-axis samples, including 0° and 180°. Use one cut for rotational symmetry.');
  return {rows,f,a,t,complex};
}
export function parseAntennaCsv(text){
  const lines=String(text).trim().split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if(/^(?:frequency|mhz)/i.test(lines[0]))lines.shift();
  return compileTable(lines.map(line=>line.split(',').map(v=>v.trim()?Number(v):NaN))).rows;
}
function installation(out,raw){
  if(raw.provenance){
    check(typeof raw.provenance==='string'&&raw.provenance.length<=240,'Antenna source must fit 240 characters.');
    out.provenance=raw.provenance.trim();
  }
  function rows(key,columns,max,validate,message){
    const a=raw[key]??[];
    check(Array.isArray(a)&&a.length<=max,'Use up to '+max+' rows of '+key+'.');
    if(a.length)out[key]=a.map((r,i)=>{
      check(Array.isArray(r)&&r.length===columns&&r.every(Number.isFinite)&&validate(r,i,a),message+' Check row '+(i+1)+'.');
      return [...r];
    });
  }
  rows('shadows',5,128,([a,b,c,d,e])=>valid(a,0,360)&&valid(b,0,360)&&a!==b&&valid(c,0,180)&&valid(d,c,180)&&valid(e,0,300),
    'Use azimuth start/end 0–360°, tilt start/end 0–180° and loss 0–300 dB.');
  rows('mountHistory',4,8192,([t,a,b,c],i,h)=>Number.isSafeInteger(t)&&Math.abs(t)<8.64e15&&(!i||t>h[i-1][0])&&valid(a,-360,360)&&valid(b,0,180)&&valid(c,-360,360),
    'Use increasing UTC, azimuth ±360°, tilt 0–180°, roll ±360°.');
  if(out.law==='track'&&raw.trackLimitDeg!=null){
    check(valid(raw.trackLimitDeg,0,180),'Tracking limit must be 0–180°.');
    out.trackLimitDeg=raw.trackLimitDeg;
  }
  if(raw.mountFrame!=null){
    check(['bus','local'].includes(raw.mountFrame),'Choose a spacecraft bus or local antenna frame.');
    out.mountFrame=raw.mountFrame;
  }
  for(const key of ['rateDegS','acceleration','stepSeconds']){
    if(raw[key]==null)continue;
    check(Number.isFinite(raw[key])&&raw[key]>=(key==='stepSeconds'?.001:0),'Check antenna motion limits and integration step.');
    out[key]=raw[key];
  }
  if(raw.slewEpoch!=null){
    check(Number.isSafeInteger(raw.slewEpoch),'Choose a valid antenna initialization time.');
    out.slewEpoch=raw.slewEpoch;
  }
  if(out.model!=='array')return;
  const keys=new Set();
  rows('weights',4,1024,([x,y,a,p])=>{
    const i=y*out.columns+x;
    if(keys.has(i))return false;
    keys.add(i);
    return [x,y].every(Number.isInteger)&&valid(x,0,out.columns-1)&&valid(y,0,out.rows-1)&&valid(a,0,100)&&valid(p,-360,360);
  },'Use one row per edited element, starting at (0, 0), amplitude 0–100 and phase ±360°.');
  if(raw.coupling!=null){
    check(Array.isArray(raw.coupling)&&raw.coupling.length===2&&valid(raw.coupling[0],0,1)&&valid(raw.coupling[1],-360,360),
      'Adjacent coupling requires amplitude 0–1 and phase ±360°.');
    if(raw.coupling[0])out.coupling=[...raw.coupling];
  }
  if(out.weights||out.coupling){
    check(out.rows*out.columns<=1024,'Use up to 1,024 elements with custom weights or coupling.');
    check(keys.size<out.rows*out.columns||out.weights.some(row=>row[2]>0),'Enable at least one element.');
  }
}
function antennaSpec(raw={},cache){
  check(raw&&typeof raw==='object'&&!Array.isArray(raw),'Check the antenna configuration.');
  const model=raw.model??'parabolic',law=raw.law??'local',polarization=raw.polarization??(model==='helical'?'rhcp':'linear');
  check(Object.hasOwn(antennaModels,model)&&typeof model==='string','Choose an antenna model.');
  check(['linear','rhcp','lhcp'].includes(polarization)&&['local','track'].includes(law),'Choose a valid polarization and pointing law.');
  const out={model,law,polarization};
  for(const k of ['frequencyMHz','tiltDeg','mountAzDeg','mountOffDeg','rollDeg','scaleKm','spanDb',...modelFields[model]]){
    const [label,def,min,max,integer]=antennaFields[k],v=raw[k]??def;
    check(valid(v,min,max)&&(!integer||Number.isInteger(v)),label+' requires '+(integer?'an integer':'a value')+' between '+min+' and '+max+'.');
    out[k]=v;
  }
  if(model==='measured'){
    const table=compileTable(raw.samples);
    out.samples=table.rows;
    if(cache)cache.table=table;
  }
  installation(out,raw);
  Object.assign(out,gimbalOptions(raw));
  if(raw.installation){
    check(law==='local'&&!out.mountHistory?.length&&out.mountFrame!=='bus'&&!hasDrive(out),'Use Local axis without a pointing history for a shared rigid installation.');
    out.installation=normalizeInstallation(raw.installation);
  }
  for(const k of ['showPattern','showContours']){
    out[k]=raw[k]??true;
    check(typeof out[k]==='boolean','Check antenna display settings.');
  }
  const levels=raw.contoursDb??[3,10,20];
  check(Array.isArray(levels)&&levels.length>0&&levels.length<=6&&levels.every(x=>valid(x,.01,100))&&new Set(levels).size===levels.length,
    'Choose one to six distinct contour losses between 0.01 and 100 dB.');
  out.contoursDb=[...levels].sort((a,b)=>a-b);
  return out;
}
export function normalizeAntenna(raw){return antennaSpec(raw);}
// RF uses forward, negative orbit normal, nadir. The navigation receiver
// uses forward, positive orbit normal, zenith. Rotate the entire triad,
// including roll and phase-centre offset, through the same half-turn.
export function deckAntenna(node){
  const pattern=normalizeAntenna({...node.antenna,...node.params});
  const {mountM,pcoM}=pattern.installation;
  const axes=mountBasis(pattern.mountAzDeg,pattern.mountOffDeg,pattern.rollDeg);
  const x=[axes[0][0],-axes[0][1],-axes[0][2]];
  const az=-pattern.mountAzDeg,off=180-pattern.mountOffDeg;
  const [u,v]=mountBasis(az,off);
  const dot=a=>a.reduce((s,n,j)=>s+x[j]*n,0);
  const roll=Math.atan2(dot(v),dot(u))*180/Math.PI;
  delete pattern.installation;
  Object.assign(pattern,{mountAzDeg:az,mountOffDeg:off,rollDeg:roll});
  return {name:node.name.slice(0,64),mountM:[mountM[0],-mountM[1],-mountM[2]],pcoM:pcoM.slice(),pattern};
}
export function phaseCenterM(p){
  const {mountM,pcoM}=p.installation;
  const axes=mountBasis(p.mountAzDeg,p.mountOffDeg,p.rollDeg);
  return mountM.map((m,i)=>m+axes.reduce((s,axis,j)=>s+axis[i]*pcoM[j],0));
}
function bracket(seq,x){
  let lo=0,hi=seq.length;
  while(lo<hi){
    const mid=(lo+hi)>>1;
    if(seq[mid]<=x)lo=mid+1;else hi=mid;
  }
  return lo-1;
}
const lerp=(x,y,a)=>x+(y-x)*a;
function tableReader({rows,f,a,t},col=3){
  return (freq,az,theta)=>{
    freq=Math.min(f.at(-1),Math.max(f[0],freq));az=((az%360)+360)%360;
    const i=bracket(f,freq),j=(bracket(a,az)+a.length)%a.length,next=(j+1)%a.length;
    const k=Math.min(t.length-2,bracket(t,theta)),u=(theta-t[k])/(t[k+1]-t[k]);
    const cut=(h,b)=>{const idx=(h*a.length+b)*t.length+k;return lerp(rows[idx][col],rows[idx+1][col],u);};
    const v=((az-a[j]+360)%360)/((a[next]-a[j]+360)%360||360);
    const slice=h=>lerp(cut(h,j),cut(h,next),v);
    return i===f.length-1?slice(i):lerp(slice(i),slice(i+1),(freq-f[i])/(f[i+1]-f[i]));
  };
}
// 2 J1(x) / x, via the origin series and the large-argument Hankel expansion.
function airy(x){
  if(x<14){
    let sum=1,k=1,z=-.25*x*x;
    for(let j=1;j<48;j++){
      k*=z/(j*(j+1));sum+=k;
      if(Math.abs(k)<1e-17)break;
    }
    return sum;
  }
  let p=1,q=0,term=1;
  for(let i=1;i<=14;i++){
    term*=(4-(2*i-1)**2)/(8*i*x);
    const coeff=i%4>=2?-term:term;
    if(i%2)q+=coeff;else p+=coeff;
  }
  const w=x-.75*Math.PI;
  return 2*Math.sqrt(2/(Math.PI*x))*(cos(w)*p-sin(w)*q)/x;
}
function sinc(x){return Math.abs(x)<1e-9?1:sin(x)/x;}
function arrayFactor(n,phase){
  const p=phase-Math.round(phase/Math.PI)*Math.PI;
  return sinc(n*p)/sinc(p);
}
// Uniform excitation retains the analytic fast path. For a custom aperture,
// apply steering and a one-step complex adjacency matrix at compile time.
function weightedArray(p,sx,sy){
  const {columns:n,rows:m}=p,N=m*n;
  const real=new Float64Array(N),imag=new Float64Array(N);
  function put(x,y,a=1,phase=0){
    const t=phase*rad-2*Math.PI*(p.spacingX*sx*x+p.spacingY*sy*y);
    real[y*n+x]=a*cos(t);imag[y*n+x]=a*sin(t);
  }
  for(let y=0;y<m;y++)for(let x=0;x<n;x++)put(x,y);
  for(const row of p.weights??[])put(...row);
  if(p.coupling){
    const [a,b]=p.coupling,cr=a*cos(b*rad),ci=a*sin(b*rad),re=real.slice(),im=imag.slice();
    for(let i=0;i<N;i++){
      const add=j=>{real[i]+=cr*re[j]-ci*im[j];imag[i]+=ci*re[j]+cr*im[j];};
      if(i%n)add(i-1);
      if(i%n<n-1)add(i+1);
      if(i>=n)add(i-n);
      if(i<N-n)add(i+n);
    }
  }
  let power=0;
  for(let i=0;i<N;i++)power+=real[i]**2+imag[i]**2;
  check(power>1e-24,'The specified weights and coupling cancel the entire aperture.');
  const scale=1/Math.sqrt(power*N);
  return (u,v)=>{
    const dx=2*Math.PI*p.spacingX*u,dy=2*Math.PI*p.spacingY*v;
    const cx=cos(dx),sx=sin(dx),cy=cos(dy),sy=sin(dy);
    let re=0,im=0;
    // Complex Horner evaluation avoids a trigonometric call per element.
    for(let y=m-1;y>=0;y--){
      let r=0,s=0;
      for(let i=(y+1)*n-1;i>=y*n;i--){
        const next=r*cx-s*sx+real[i];s=s*cx+r*sx+imag[i];r=next;
      }
      const next=re*cy-im*sy+r;im=im*cy+re*sy+s;re=next;
    }
    return Math.hypot(re,im)*scale;
  };
}
// Prepare the sorted measured table once per reader, independent of any
// subsequent edits to the source object. Expose its normalization to the UI.
export function prepareAntenna(raw){
  const cache={};
  const config=antennaSpec(raw,cache);
  const field=cache.table?.complex?[3,4,5,6].map(k=>tableReader(cache.table,k)):null;
  const evalField=field?(...args)=>field.map(fn=>fn(...args)):null;
  const gain=evalField?(f,a,t)=>db(Math.max(1e-30,evalField(f,a,t).reduce((s,x)=>s+x*x,0))):gainFunction(config,cache.table);
  const read=config.shadows?(f,a,t)=>{
    const az=(a%360+360)%360;
    let loss=0;
    for(const [lo,hi,v,w,d] of config.shadows){
      if(t>=v&&t<=w&&(lo<hi?az>=lo&&az<hi:az>=lo||az<hi))loss+=d;
    }
    return gain(f,a,t)-loss;
  }:gain;
  return {config,read,field:evalField};
}
export function antennaReader(raw){return prepareAntenna(raw).read;}
function gainFunction(p,table){
  if(p.model==='measured')return tableReader(table);
  if(p.model==='isotropic')return ()=>0;
  const steer=sin(p.steerOffDeg*rad),sx=steer*cos(p.steerAzDeg*rad),sy=steer*sin(p.steerAzDeg*rad);
  const weighted=p.weights||p.coupling?weightedArray(p,sx,sy):null;
  return (frequencyMHz,azDeg,offDeg)=>{
    const t=offDeg*rad,az=azDeg*rad,u=sin(t)*cos(az),v=sin(t)*sin(az);
    const lambda=299.792458/frequencyMHz,r=frequencyMHz/p.frequencyMHz;
    let peak,field;
    if(p.model==='dipole'){
      const broad=Math.sqrt(Math.max(0,1-v*v));
      return broad<1e-9?-200:2.15+db(Math.max(1e-20,(cos(.5*Math.PI*v)/broad)**2));
    }
    if(p.model==='array'){
      peak=p.elementDbi+db(p.columns*p.rows*p.efficiency);
      // Form the elevation angle before converting units. cos(π/2) leaves
      // residual power above the floor of the exact 90° element null.
      field=(weighted?weighted(r*u,r*v):arrayFactor(p.columns,Math.PI*p.spacingX*(r*u-sx))*arrayFactor(p.rows,Math.PI*p.spacingY*(r*v-sy)))*
        Math.abs(sin((90-offDeg)*rad))**(.5*p.exponent);
    }else if(p.model==='horn'){
      peak=db(p.efficiency*4*Math.PI*p.widthM*p.heightM/lambda**2);
      field=sinc(Math.PI*p.widthM*u/lambda)*sinc(Math.PI*p.heightM*v/lambda);
    }else if(p.model==='helical'){
      const size=p.turns*p.pitch*p.circumference**2*r**3;
      peak=db(15*p.efficiency*size);
      const width=52/Math.sqrt(size);
      field=2**(-2*(Math.min(offDeg,180-offDeg)/width)**2);
    }else{
      const size=Math.PI*p.diameterM/lambda;
      peak=db(p.efficiency*size**2);
      field=airy(size*sin(t));
    }
    return peak+db(Math.max(1e-20,field*field))-(offDeg>90?p.rearDb:0);
  };
}
// A minimum rotation points local +Z to (az,off). Roll is intrinsic about
// the new boresight. Columns are the three antenna axes in local coordinates.
export function mountBasis(az,off,roll=0){
  const c=cos(az*rad),s=sin(az*rad),a=cos(off*rad),b=sin(off*rad),u=cos(roll*rad),v=sin(roll*rad);
  const x=[s*s+c*c*a,c*s*(a-1),-c*b],y=[c*s*(a-1),c*c+s*s*a,-s*b];
  return [x.map((h,i)=>h*u+y[i]*v),y.map((h,i)=>h*u-x[i]*v),[c*b,s*b,a]];
}
export function mountAt(p,time){
  const rows=p.mountHistory;
  if(!rows?.length||!Number.isFinite(time))return [p.mountAzDeg,p.mountOffDeg,p.rollDeg];
  if(time<=rows[0][0])return rows[0].slice(1);
  if(time>=rows.at(-1)[0])return rows.at(-1).slice(1);
  let l=0,h=rows.length-1;
  while(l+1<h){const m=(l+h)>>1;if(rows[m][0]<=time)l=m;else h=m;}
  const a=rows[l],b=rows[h],u=(time-a[0])/(b[0]-a[0]);
  const angle=i=>a[i]+u*((b[i]-a[i]+900)%360-180);
  return [angle(1),lerp(a[2],b[2],u),angle(3)];
}
// The solver tracks the complete orientation, including time-tagged roll.
// Commands are in antenna parent coordinates, prior to model gain lookup.
export const hasDrive=p=>!!(p&&(p.mountModel==='joints'||p.rateDegS||p.acceleration));
export function antennaDrive(p,start,end,rayAt,tasks){
  if(!hasDrive(p))return null;
  const drive=p.mountModel==='joints'?gimbalPath:slewPath;
  return drive(Math.max(start,p.slewEpoch??start),end,p,time=>{
    const mount=mountBasis(...mountAt(p,time));
    if(p.law!=='track')return mount;
    const ray=rayAt(time);
    if(!ray)return null;
    const steering=mountBasis(ray[0],Math.min(ray[1],p.trackLimitDeg??180));
    return mount.map(axis=>compose(steering,axis));
  },tasks);
}
function driveRoll(frame){
  const [x,,z]=frame;
  const base=mountBasis(Math.atan2(z[1],z[0])/rad,Math.acos(clamp(z[2]))/rad);
  const projection=v=>v[0]*x[0]+v[1]*x[1]+v[2]*x[2];
  return Math.atan2(projection(base[1]),projection(base[0]))/rad;
}
export function mountedReader(raw){
  const {config:p,read:g,field}=prepareAntenna(raw),base=mountBasis(p.mountAzDeg,p.mountOffDeg,p.rollDeg);
  function local(a,t,time,frame){
    if(!frame&&p.law==='track')t=Math.max(0,t-(p.trackLimitDeg??180));
    const axes=frame??(p.mountHistory?mountBasis(...mountAt(p,time)):base);
    const az=a*rad,off=t*rad;
    const x=sin(off)*cos(az),y=sin(off)*sin(az),z=cos(off);
    const dot=v=>v[0]*x+v[1]*y+v[2]*z;
    const u=dot(axes[0]),v=dot(axes[1]);
    return [u*u+v*v<1e-28?0:Math.atan2(v,u)/rad,Math.acos(clamp(dot(axes[2])))/rad];
  }
  // At the pole, atan2 of signed zeros can choose an arbitrary cut. Resolve
  // both total gain and transverse components using the same projection.
  const direct=!hasDrive(p)&&!p.mountOffDeg&&!p.mountHistory&&(p.trackLimitDeg??180)===180;
  const orient=fn=>direct?(p.law==='track'?f=>fn(f,0,0):(f,a,t)=>fn(f,a-p.rollDeg,t)):
    (f,a,t,time,frame)=>fn(f,...local(a,t,time,frame));
  const read=orient(g);
  if(field)read.field=orient(field);
  // Stokes Q/I in the declared horizontal / vertical propagation basis.
  // For a linear feed at angle τ this reduces to the P.838 cos(2τ) term.
  if(field||p.mountHistory||hasDrive(p))read.rainProjection=(f,a,t,time,frame)=>{
    const tilt=p.tiltDeg+(frame?driveRoll(frame):mountAt(p,time)[2]);
    const [x,u,y,v]=polarizationVector(p.polarization,tilt,read.field?.(f,a,t,time,frame));
    return clamp(x*x+u*u-y*y-v*v);
  };
  return read;
}

// Each complex pattern uses a common transverse link frame. Apply the
// declared reference angle, mount roll and optional ionospheric rotation.
function polarizationVector(type,angle,raw){
  if(!raw&&type!=='linear')return [Math.SQRT1_2,0,0,type==='rhcp'?-Math.SQRT1_2:Math.SQRT1_2];
  const [a,b,c,d]=raw??[1,0,0,0],s=sin(angle*rad),k=cos(angle*rad),length=Math.hypot(a,b,c,d)||1;
  return [(k*a-s*c)/length,(k*b-s*d)/length,(s*a+k*c)/length,(s*b+k*d)/length];
}
export function polarizationReader(p,tx,rx){
  const a=p.txAntenna,b=p.rxAntenna;
  if(!tx.field&&!rx.field&&!p.rfEnvironment?.ionosphere&&!a?.mountHistory&&!b?.mountHistory&&!hasDrive(a)&&!hasDrive(b))return null;
  function tilt(ant,otherwise,clock,field,frame){
    if(frame)return ant.tiltDeg+driveRoll(frame);
    if(!ant)return otherwise;
    return ant.tiltDeg+(field||ant.mountHistory?mountAt(ant,clock)[2]:0);
  }
  return ({time,transmitTime=time,receiveTime=time,txAz,txOff,rxAz,rxOff,txMount,rxMount,rxFrequency,faradayDeg=0})=>{
    const [u,v,w,z]=polarizationVector(a?.polarization??p.txPol,tilt(a,p.txTilt,transmitTime,tx.field,txMount)+faradayDeg,
      tx.field?.(p.frequencyMHz,txAz,txOff,transmitTime,txMount));
    const [i,j,k,l]=polarizationVector(b?.polarization??p.rxPol,tilt(b,p.rxTilt,receiveTime,rx.field,rxMount),
      rx.field?.(rxFrequency,rxAz,rxOff,receiveTime,rxMount));
    const ideal=Math.min(1,(i*u+j*v+k*w+l*z)**2+(i*v-j*u+k*z-l*w)**2);
    const factor=ideal+(1-ideal)*10**(-p.xpdDb/10);
    return {ideal,polarizationDb:-db(Math.max(1e-30,factor))};
  };
}
