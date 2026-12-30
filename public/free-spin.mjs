// Body axes are principal axes. Quaternions map model XYZ into TEME, scalar last.
// Random access is important here: a timeline seek may span years.
const tau=2*Math.PI;
const length=v=>Math.hypot(...v);
const unit=v=>{const n=length(v);return v.map(x=>x/n)};
const product=([x,y,z,w],[a,b,c,d])=>[w*a+x*d+y*c-z*b,w*b+y*d+z*a-x*c,w*c+z*d+x*b-y*a,w*d-x*a-y*b-z*c];
const inverse=([x,y,z,w])=>[-x,-y,-z,w];
function turn([x,y,z],angle){
  const a=(angle% (2*tau))/2,s=Math.sin(a);
  return [x*s,y*s,z*s,Math.cos(a)];
}
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];

// Euler's torque-free top. The body momentum direction n travels on the
// intersection of a unit sphere and a constant energy ellipsoid. Around the
// stable principal axis p, its other components are A cos(u), B sin(u).
// Integrate time and geometric phase over ONE loop, then reuse for any UTC.
// Separating the uniform dynamic phase avoids resolving each fast spin.
export function freeSpin(J,q,w){
  const L=w.map((v,i)=>v*J[i]),H=length(L);
  if(!H)return ()=>q;
  const n=L.map(x=>x/H),r=J.map(x=>1/x);
  const [low,mid,high]=[0,1,2].sort((a,b)=>r[a]-r[b]);
  const energy=n.reduce((s,x,i)=>s+x*x*r[i],0);
  const steady=t=>product(q,turn(n,H*energy*t));
  if(length(cross(n,w))<=length(w)*1e-14)return steady;
  // For an axially symmetric body the precession and axial spin are
  // uniform. This covers long thin stages even near pure end-over-end motion.
  if(r[low]===r[mid]||r[mid]===r[high]){
    const p=r[low]===r[mid]?high:low,axis=[0,0,0];
    axis[p]=1;
    const spin=w[p]*(1-J[p]*r[mid]);
    return t=>product(product(q,turn(n,H*r[mid]*t)),turn(axis,spin*t));
  }
  const delta=(r[high]-r[mid])*n[high]**2-(r[mid]-r[low])*n[low]**2;
  if(Math.abs(delta)<=(r[high]-r[low])*1e-12){
    // On the separatrix n traces a great-circle arc and its intermediate
    // component is a hyperbolic tangent. There is no finite repeat period.
    const axis=unit(w.map((v,i)=>v-H*energy*n[i]));
    const speed=H*Math.sqrt((r[high]-r[mid])*(r[mid]-r[low]));
    const sign=Math.sign(cross(n,axis)[mid]),a=Math.asin(n[mid]);
    const at=Math.asinh(n[mid]/Math.hypot(n[low],n[high]));
    return t=>product(steady(t),turn(axis,sign*(Math.asin(Math.tanh(at+sign*speed*t))-a)));
  }
  const p=delta<0?low:high,j=(p+1)%3,k=(p+2)%3;
  const b=Math.abs(r[j]-r[p]),c=Math.abs(r[k]-r[p]);
  const e=b*n[j]**2+c*n[k]**2;
  const A=Math.sqrt(e/b),B=Math.sqrt(e/c);
  const sign=Math.sign(n[p]),direction=sign*Math.sign(r[j]-r[p]);
  const u0=Math.atan2(n[k]/B,n[j]/A),speed=H*Math.sqrt(b*c);
  // This form avoids subtracting nearly equal squares near the separatrix.
  const zmin=Math.abs(delta)/Math.min(b,c),zdiff=Math.abs(A*A-B*B);
  const height=u=>Math.sqrt(zmin+zdiff*(A>B?Math.sin(u)**2:Math.cos(u)**2));
  function align(u){
    const v=[0,0,0,1+height(u)];
    v[j]=sign*B*Math.sin(u);v[k]=-sign*A*Math.cos(u);
    return unit(v);
  }
  const start=product(q,inverse(align(u0)));
  // Near the unstable axis most of the time is spent in a tiny angular
  // range. Refine only those intervals. |d(height)/du| <= sqrt(zdiff).
  const uniform=tau/768;
  let grid=null;
  if(zmin<zdiff*.125){
    grid=[0];
    const factor=.024/Math.sqrt(zdiff);
    for(let u=0;u<tau;){
      u=Math.min(tau,u+Math.min(uniform,factor*height(u0+direction*u)));
      grid.push(direction*u);
    }
  }
  const count=grid?grid.length-1:768;
  const seconds=new Float64Array(count+1),phase=new Float64Array(count+1);
  let z=height(u0);
  for(let i=0;i<count;i++){
    const step=grid?grid[i+1]-grid[i]:direction*uniform,u=u0+(grid?grid[i]:step*i);
    const scale=Math.abs(step)/speed,twist=-sign*step*A*B;
    const m=height(u+step*.5),end=height(u+step);
    seconds[i+1]=seconds[i]+scale*(1/z+4/m+1/end)/6;
    phase[i+1]=phase[i]+twist*(1/(1+z)+4/(1+m)+1/(1+end))/6;
    z=end;
  }
  const period=seconds[count];
  return t=>{
    const cycles=Math.floor(t/period),rem=t-cycles*period;
    let i=0,hi=count;
    while(hi-i>1){const m=(hi+i)>>1;if(seconds[m]<=rem)i=m;else hi=m;}
    const step=grid?grid[i+1]-grid[i]:direction*uniform,u=u0+(grid?grid[i]:step*i);
    const scale=Math.abs(step)/speed,twist=-sign*step*A*B;
    const dt=seconds[i+1]-seconds[i],f=(rem-seconds[i])/dt;
    const a=height(u),b=height(u+step);
    const h=f*f*(3-2*f),left=f*(1-f)**2*dt/scale,right=f*f*(f-1)*dt/scale;
    const fraction=h+left*a+right*b;
    const extra=phase[i]+h*(phase[i+1]-phase[i])+twist*(left*a/(1+a)+right*b/(1+b));
    const angle=H*energy*t+cycles*phase[count]+extra;
    const spin=[0,0,0,Math.cos(angle/2)];spin[p]=sign*Math.sin(angle/2);
    return product(product(start,spin),align(u+step*fraction));
  };
}

// A finite, constant body-frame torque. Precompute only its active interval,
// then coast analytically before and after. State = qxyzw, body rates (rad/s).
export function torqueSteps(J,w,m,duration){
  if(!length(m))return 0;
  // |L(t)| <= |L(0)| + |torque| t bounds all angular steps.
  const max=(length(w.map((v,i)=>v*J[i]))+length(m)*duration)/Math.min(...J);
  const steps=Math.max(1,Math.ceil(duration*max/.025));
  if(!(duration>0&&steps<=8192))throw Error('Use a positive torque duration and a shorter or weaker pulse (8,192 integration steps available).');
  return steps;
}
export function rotationSampler(J,q,w,m,duration){
  const steps=torqueSteps(J,w,m,duration);
  const before=freeSpin(J,q,w);
  if(!steps)return before;
  const derivative=y=>{
    const [x,b,z]=y.slice(4),spin=product(y,[x,b,z,0]).map(v=>v*.5);
    return [...spin,(m[0]+(J[1]-J[2])*b*z)/J[0],(m[1]+(J[2]-J[0])*z*x)/J[1],(m[2]+(J[0]-J[1])*x*b)/J[2]];
  };
  const dt=duration/steps,arcs=new Float64Array(4*(steps+1)),slopes=new Float64Array(arcs.length);
  let y=[...q,...w];
  arcs.set(q);
  for(let i=1;i<=steps;i++){
    const stage=(d,h)=>derivative(y.map((v,j)=>v+h*d[j]));
    const a=derivative(y),b=stage(a,dt/2),c=stage(b,dt/2),d=stage(c,dt);
    slopes.set(a.slice(0,4),4*(i-1));
    y=y.map((v,j)=>v+dt*(a[j]+2*b[j]+2*c[j]+d[j])/6);
    const pose=unit(y.slice(0,4));
    arcs.set(pose,4*i);y.splice(0,4,...pose);
  }
  slopes.set(derivative(y).slice(0,4),4*steps);
  const after=freeSpin(J,y.slice(0,4),y.slice(4));
  return t=>{
    if(t<=0)return before(t);
    if(t>=duration)return after(t-duration);
    const u=t/dt,i=Math.min(steps-1,Math.floor(u)),f=u-i;
    const h=f*f*(3-2*f),a=dt*f*(1-f)**2,b=dt*f*f*(f-1);
    return unit([0,1,2,3].map(k=>{
      const j=4*i+k;
      return arcs[j]*(1-h)+arcs[j+4]*h+slopes[j]*a+slopes[j+4]*b;
    }));
  };
}
