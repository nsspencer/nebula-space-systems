import {hasEarthOrientation,temeToItrf,temeToEarthFixed} from './forces.mjs';
import {frameBasis,inertialPV,terrestrialBasis} from './studio-frames.mjs';
import {add,compose,scale,cross} from './component-math.mjs';
import {axesQuaternion,quaternionAxes,parseAttitude} from './attitude-history.mjs';
import {revisionKey} from './run-manifest.mjs';
import {frameOf,selectedArc,writeOrbitFile} from './orbit-file.mjs';
export {scaleFromUtc,utcFromScale,readOrbitFile,writeOrbitFile,orbitFileLines,selectedArc} from './orbit-file.mjs';

const check=(condition,message)=>{if(!condition) throw new Error(message)};
const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
export function aemAttitudeCsv(text,library,forces,arcIndex){
  const arc=selectedArc(text,arcIndex);
  check(arc.type==='AEM','Choose a CCSDS quaternion attitude file.');
  const lines=['utc,qx,qy,qz,qw'];
  for(const [t,...q] of arc.rows){
    const axes=frameBasis(arc.basis,t,forces,library);
    const body=axesQuaternion(quaternionAxes(q).map(axis=>compose(axes,axis)));
    lines.push([new Date(t).toISOString(),...body].join(','));
  }
  const csv=lines.join('\n');
  parseAttitude(csv);
  return csv;
}
export function attitudeAem(csv,{name,objectId,epoch,created,source='Sampled attitude',comments=[]}){
  const {absolute,rows}=parseAttitude(csv);
  check(absolute||Number.isSafeInteger(epoch),'Supply the UTC epoch for elapsed attitude samples.');
  check(!rows.some(row=>row.hinge),'AEM quaternion export cannot retain separate hinge angles. Export a body-only CSV.');
  const samples=rows.map(({t,q})=>[absolute?t:t+epoch,...q]);
  const revision=revisionKey(JSON.stringify([name,objectId,source,samples,comments]));
  return writeOrbitFile([{name,objectId,type:'AEM',frame:'TEME',rows:samples}],{created,comments:[
    'Nebula Space Systems revision '+revision,'Source '+source,'TEME to SC_BODY_1 passive rotation, scalar last',
    absolute?'Source times UTC':'Elapsed time origin UTC '+new Date(epoch).toISOString(),...comments]});
}

export function asTeme(row,frame,forces,library){
  if(frame==='TEME')return row.slice();
  const [t,x,y,z,...v]=row,r=[x,y,z];
  if(!['ITRF','ECEF'].includes(frame))return [t,...inertialPV(frame,t,r,v).flat()];
  const {basis,rate}=terrestrialBasis(t,forces,library,frame==='ITRF');
  return [t,...compose(basis,r),...(v.length?add(compose(basis,v),compose(rate,r)):[])];
}

// Local polynomial differentiation of inertial positions is used only for
// the reported RTN axes and Hermite display interpolation. Fit positions at
// their native epochs and never pass estimated velocities to the solver.
function derivative(rows,i){
  const n=Math.min(9,rows.length),left=Math.max(0,Math.min(rows.length-n,i-Math.floor(n/2)));
  const offsets=rows.slice(left,left+n).map(r=>(r[0]-rows[i][0])/1000);
  const v=[0,0,0];
  for(let j=0;j<n;j++){
    if(offsets[j]===0)continue;
    let w=1/offsets[j];
    for(let k=0;k<n;k++)if(j!==k&&offsets[k])w*=offsets[k]/(offsets[k]-offsets[j]);
    for(let m=0;m<3;m++)v[m]+=w*(rows[left+j][m+1]-rows[i][m+1]);
  }
  return v;
}
export function samplesInTeme(arc,forces,library,start=arc.start,end=arc.end){
  check(arc.type!=='AEM','Choose an orbit for this comparison.');
  const rows=arc.rows.filter(r=>r[0]>=start&&r[0]<=end).map(row=>asTeme(row,arc.basis,forces,library));
  check(rows.length>=2,'The selected interval needs at least two native ephemeris epochs.');
  return rows.map((row,i)=>row.length===7?row:[...row,...derivative(rows,i)]);
}
export function fromTeme(row,frame,forces,library){
  const basis=frameOf(frame);
  if(basis==='TEME')return row.slice();
  const [t,x,y,z,vx,vy,vz]=row;
  if(!['ITRF','ECEF'].includes(basis))return [t,...inertialPV(basis,t,[x,y,z],[vx,vy,vz],false).flat()];
  const transform=basis==='ITRF'?temeToItrf:temeToEarthFixed;
  const {position:p,velocity:v}=transform({position:{x,y,z},velocity:{x:vx,y:vy,z:vz}},t,forces,library);
  return [t,p.x,p.y,p.z,v.x,v.y,v.z];
}
export function orientationLabel(arc,forces){
  if(arc.basis==='ITRF'||arc.basis==='ECEF'&&forces?.iau)
    return 'IAU 2006/2000A · '+(forces?.eop?.length?'pinned EOP':'constant UT1−UTC and pole');
  return arc.basis==='ECEF'?(hasEarthOrientation(forces)?'Prediction Earth orientation':'Nominal GMST without pole corrections'):'TEME of date';
}

// AEM passive A-to-B rotation q* v q. Invert it to express a selected
// spacecraft body axis in the external frame. Interpolate along the short
// quaternion arc and never extrapolate beyond either sample endpoint.
export function attitudeAt(arc,t,axis,forces,library){
  check(arc.type==='AEM'&&[0,1,2].includes(axis),'Choose an attitude and a body axis.');
  if(t<arc.start||t>arc.end)return null;
  let lo=0,hi=arc.rows.length-1;
  while(hi-lo>1){const m=(hi+lo)>>>1;if(arc.rows[m][0]<=t)lo=m;else hi=m}
  const [a,...q]=arc.rows[lo],[b,...p]=arc.rows[hi],u=(t-a)/(b-a);
  if(dot(q,p)<0)for(let i=0;i<4;i++)p[i]*=-1;
  const angle=Math.acos(Math.min(1,dot(q,p)));
  const weight=k=>angle<1e-6?k:Math.sin(k*angle)/Math.sin(angle);
  const mix=add(scale(q,weight(1-u)),scale(p,weight(u)));
  const rotation=scale(mix,1/Math.hypot(...mix)),v=rotation.slice(0,3),e=[0,0,0];e[axis]=1;
  const pointing=add(e,scale(cross(v,add(cross(v,e),scale(e,rotation[3]))),2));
  return [t,...rotation,...compose(frameBasis(arc.basis,t,forces,library),pointing)];
}
