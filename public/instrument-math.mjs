// Shared by the evaluator, device editor and the live 3D field of view.
// Angles in degrees. The primary axis is +Z. The projection of the reference
// direction defines +X. Azimuth in this frame runs from +X toward +Y.
import {RAD,dot,unit,cross,norm,add,sub,scale,rotate,angle,attitudeAxes,compose} from './component-math.mjs';

export function pairedProfile(text,kind){
  const gain=kind==='gain',fov=kind==='field';
  const example=gain?'0,0; 10,-3; 90,-35; 180,-50':'0,5; 90,10; 180,8; 270,15';
  const fail=()=>{throw new Error('Enter increasing angle,value pairs, for example '+example+'.');};
  if(typeof text!=='string'||text.length>8192)fail();
  const rows=text.trim().split(/[;\r\n]+/).filter(v=>v.trim()).map(s=>s.split(',').map(x=>x.trim()?Number(x):NaN));
  if(rows.length<2||rows.length>720)fail();
  for(const [i,row] of rows.entries()){
    const [a,b]=row;
    if(row.length!==2||!row.every(Number.isFinite)||a<0||a>(gain?180:360)||i>0&&a<=rows[i-1][0])fail();
    if(gain?(b>0||b< -300):b<0||b>(fov?180:90))throw new Error(gain?'Relative gain must be −300 to 0 dB.':'Check the angular limits.');
  }
  if(gain&&rows[0][0]!==0)throw new Error('Start the relative antenna pattern at 0° off axis.');
  if(!gain&&rows.at(-1)[0]===360){
    if(rows[0][0]===0){
      if(rows[0][1]!==rows.at(-1)[1])throw new Error('Values at 0° and 360° must match.');
      rows.pop();
    }else rows.unshift([0,rows.pop()[1]]);
  }
  return rows;
}
export function interpolateProfile(rows,x,wrap=true){
  const first=rows[0],last=rows.at(-1);
  if(wrap)x=(x%360+360)%360;
  if(x<=first[0]&&!wrap)return first[1];
  if(x>=last[0]&&!wrap)return last[1];
  if(x<first[0])x+=360;
  let lo=0,hi=rows.length;
  while(lo+1<hi){
    const mid=(lo+hi)>>>1;
    if(rows[mid][0]<=x)lo=mid;else hi=mid;
  }
  const [a,b]=rows[lo],[c,d]=rows[hi]??[first[0]+360,first[1]];
  return b+(d-b)*(x-a)/(c-a);
}
export function mountedAxes(primary,reference,direction,{tiltDeg=0,clockDeg=0,rollDeg=0,gimbalDeg=0}={}){
  const z=unit(primary);
  if(!z)return null;
  // At a reference singularity choose a deterministic perpendicular. The
  // command direction itself is still defined, e.g. along-track tracking.
  const axes=attitudeAxes(z,reference)??attitudeAxes(z,Math.abs(z[2])<.9?[0,0,1]:[1,0,0]);
  let x=axes[0],bore=z;
  if(tiltDeg){
    const hinge=rotate(axes[1],z,clockDeg);
    bore=rotate(z,hinge,tiltDeg);
    x=rotate(x,hinge,tiltDeg);
  }
  if(gimbalDeg){
    const off=angle(bore,direction);
    if(off==null)return null;
    const turn=unit(cross(bore,direction))??x;
    bore=rotate(bore,turn,Math.min(gimbalDeg,off));
    x=rotate(x,turn,Math.min(gimbalDeg,off));
  }
  return attitudeAxes(bore,x,rollDeg);
}
export function fieldRadius(azimuth,p,profile){
  if(p.shape==='custom')return interpolateProfile(profile,azimuth);
  if(p.shape==='circle'||!p.shape)return p.halfCone;
  // A tangent-plane rectangle or ellipse, projected onto the unit sphere.
  const a=Math.abs(Math.cos(azimuth*RAD))/Math.tan(p.halfCone*RAD);
  const b=Math.abs(Math.sin(azimuth*RAD))/Math.tan(p.halfHeight*RAD);
  return Math.atan2(1,p.shape==='rectangle'?Math.max(a,b):Math.hypot(a,b))/RAD;
}
export function fieldMargin(boresight,reference,ray,p,profile){
  const axes=attitudeAxes(boresight,reference);
  if(!axes||!norm(ray))return null;
  const [x,y,z]=axes;
  return fieldRadius(Math.atan2(dot(ray,y),dot(ray,x))/RAD,p,profile)-angle(z,ray);
}
export function boundaryRay([x,y,z],azimuth,p,profile){
  const theta=fieldRadius(azimuth,p,profile)*RAD;
  return add(scale(z,Math.cos(theta)),scale(add(scale(x,Math.cos(azimuth*RAD)),scale(y,Math.sin(azimuth*RAD))),Math.sin(theta)));
}

// Use the actual tangent-plane coordinates for a rectangular field. A fixed
// azimuth increment skips the corners, especially on narrow swath imagers.
export function rectangularRay([x,y,z],u,v,p){
  return unit(add(z,add(scale(x,u*Math.tan(p.halfCone*RAD)),scale(y,v*Math.tan(p.halfHeight*RAD)))));
}

export function beamFrame(evaluator,id,field,t,hasHorizontal=true){
  const axis=evaluator.at(id+'-axis',t);
  if(!axis)return null;
  const reference=hasHorizontal?evaluator.at(id+'-horizontal',t):null;
  const axes=(reference&&attitudeAxes(axis,reference))??attitudeAxes(axis,Math.abs(axis[2])<.9?[0,0,1]:[1,0,0]);
  if(!axes)return null;
  const config={...field.params};
  for(const key of ['halfCone','halfHeight']){
    const variable=field.refs['parameter-'+key];
    if(variable)config[key]=evaluator.at(variable,t);
  }
  return {axes,config};
}

// ECEF in km and unit direction. Keep the physical intersection independent
// of the GPU's depth offset and cap rays ending before the ground.
const earthA=6378.137, polarFactor=1/(1-1/298.257223563)**2-1;
export function beamEndpoint(origin,d,maxKm=Infinity){
  const a=dot(d,d)+polarFactor*d[2]**2;
  const b=dot(origin,d)+polarFactor*origin[2]*d[2];
  const c=dot(origin,origin)+polarFactor*origin[2]**2-earthA**2;
  const det=b*b-a*c;
  const hit=det>=0&&b<0?c/(-b+Math.sqrt(det)):-1;
  const distance=hit>0?Math.min(hit,maxKm):maxKm;
  return Number.isFinite(distance)?add(origin,scale(d,distance)):null;
}

// The target defines the tracking command. It does not impose a far plane
// on other rays in the field of view. A range of zero means unrestricted.
export function beamDisplayEndpoint(origin,ray,range,guide){
  const hit=beamEndpoint(origin,ray);
  if(hit&&(!range||norm(sub(hit,origin))<=range))return hit;
  return add(origin,scale(ray,range||guide));
}

// Return disjoint open curves. Refine an enter/exit in the angle parameter,
// never join the ends of a clipped arc across a gap.
function arcs(samples,point,emit){
  let run=[],previous;
  for(let i=0;i<samples.length;i++){
    const t=samples[i],v=point(t);
    if(i&&!!previous!==!!v){
      let l=samples[i-1],r=t,edge=previous||v;
      for(let j=0;j<18;j++){
        const m=(l+r)/2,q=point(m);
        if(q)edge=q;
        if(!!q===!!previous)l=m;else r=m;
      }
      run.push(edge);
      if(!v){emit(run);run=[];}
    }
    if(v)run.push(v);
    previous=v;
  }
  if(run.length>1)emit(run);
}
const flatten=Math.sqrt(1+polarFactor);
const surfaceNormal=q=>unit([q[0],q[1],q[2]*(1+polarFactor)]);
// Scale the ellipsoid into a sphere. Parameterize the visible rim about
// the nearest geodetic foot, then solve for range or minimum elevation
// along each great circle. This also covers a cone wider than the Earth.
function surfaceRim(p,range,sine){
  const [x,y,z]=p,scaled=[x,y,z*flatten],horizontal=Math.hypot(x,y);
  if(norm(scaled)<=earthA)return null;
  let lat=Math.atan2(z*flatten*flatten,horizontal);
  const e2=polarFactor/(1+polarFactor);
  for(let i=0;i<5;i++){
    const sin=Math.sin(lat);
    lat=Math.atan2(z+earthA*e2*sin/Math.sqrt(1-e2*sin*sin),horizontal);
  }
  const lon=Math.atan2(y,x),beta=Math.atan2(Math.sin(lat),flatten*Math.cos(lat));
  const up=[Math.cos(beta)*Math.cos(lon),Math.cos(beta)*Math.sin(lon),Math.sin(beta)];
  const east=[-Math.sin(lon),Math.cos(lon),0],north=cross(up,east);
  const height=dot(scaled,up);
  function surface(dir,r){
    const a=earthA*Math.cos(r),b=earthA*Math.sin(r);
    return [a*up[0]+b*dir[0],a*up[1]+b*dir[1],(a*up[2]+b*dir[2])/flatten];
  }
  if(range&&norm(sub(p,surface(east,0)))>range)return null;
  return az=>{
    const dir=add(scale(east,Math.cos(az)),scale(north,Math.sin(az)));
    const along=dot(scaled,dir);
    // Tangent plane at q contains p exactly when scaledP dot unitQ = a.
    let lo=0,hi=Math.atan2(along,height)+Math.acos(Math.min(1,earthA/Math.hypot(height,along)));
    if(!range&&!sine)return surface(dir,hi);
    for(let i=0;i<24;i++){
      const m=(lo+hi)/2,q=surface(dir,m),v=sub(p,q),d=norm(v);
      if(range&&d>range||sine&&dot(surfaceNormal(q),v)<sine*d)hi=m;else lo=m;
    }
    return surface(dir,lo);
  };
}
const angles=(n,max)=>Array.from({length:n+1},(_,i)=>i*max/n);
const roundSamples=angles(144,360),rectSamples=angles(128,4),rimSamples=angles(180,Math.PI*2);
export function beamCurves({origin,axes,config,profile,range=0,mask=0,body,blockers=[],ground=true,volume=true,guide=1200,obstacles=true}){
  const curves=[],sine=Math.sin(mask*RAD);
  const addCurve=(role,points,surface=false)=>curves.push({role,points,surface});
  const blocked=body?blockers.map(b=>({center:unit(compose(body,b.direction)),angle:b.angle,cos:Math.cos(b.angle*RAD)})):[];
  const clear=(ray,ignore)=>!blocked.some(b=>b!==ignore&&dot(b.center,ray)>b.cos+1e-12);
  const inside=ray=>fieldMargin(axes[2],axes[0],ray,config,profile)>=-1e-9;
  function contact(ray){
    const q=beamEndpoint(origin,ray);
    if(!q||range&&norm(sub(q,origin))>range||sine&&-dot(surfaceNormal(q),ray)<sine)return null;
    return q;
  }
  const rectangular=config.shape==='rectangle';
  const samples=rectangular?rectSamples:profile?[...new Set([...roundSamples,...profile.map(row=>row[0])])].sort((a,b)=>a-b):roundSamples;
  function boundary(t){
    if(!rectangular)return boundaryRay(axes,t,config,profile);
    const side=Math.floor(t)%4,f=2*(t%1)-1;
    return rectangularRay(axes,[f,1,-f,-1][side],[-1,f,1,-f][side],config);
  }
  let clipped=false;
  if(ground){
    arcs(samples,t=>{
      const ray=boundary(t),q=contact(ray);
      if(!q)clipped=true;
      return q&&clear(ray)?q:null;
    },points=>addCurve('footprint',points,true));
    if(clipped){
      const rim=surfaceRim(origin,range,sine);
      if(rim)arcs(rimSamples,t=>{
        const q=rim(t),ray=unit(sub(q,origin));
        return ray&&inside(ray)&&clear(ray)?q:null;
      },points=>addCurve('limit',points,true));
    }
  }
  const end=ray=>beamDisplayEndpoint(origin,ray,range,guide);
  if(volume){
    const steps=rectangular?16:12;
    for(let i=0;i<steps;i++){
      const ray=boundary(i*(rectangular?4:360)/steps);
      if(clear(ray))addCurve('ray',[origin,end(ray)]);
    }
    if(clear(axes[2]))addCurve('axis',[origin,end(axes[2])]);
    if(!ground||clipped)arcs(samples,t=>{
      const ray=boundary(t);
      return clear(ray)&&(!ground||!contact(ray))?end(ray):null;
    },points=>addCurve('edge',points));
  }
  if(obstacles)for(const b of blocked){
    const hinge=unit(cross(b.center,Math.abs(b.center[2])<.95?[0,0,1]:[1,0,0]));
    const first=rotate(b.center,hinge,b.angle);
    arcs(roundSamples,t=>{
      const ray=rotate(first,b.center,t);
      if(!inside(ray)||!clear(ray,b))return null;
      return ground?contact(ray):end(ray);
    },points=>addCurve('obstruction',points,ground));
  }
  return curves;
}

export function gainAt(offAxis,p,profile){
  if(offAxis<0||offAxis>180)return null;
  if(p.pattern==='table')return p.peakDbi+interpolateProfile(profile,offAxis,false);
  if(p.pattern==='gaussian')return p.peakDbi-Math.min(p.maxLossDb,12*(offAxis/p.beamwidthDeg)**2);
  return p.peakDbi;
}
