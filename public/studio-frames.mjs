// Columns of each rotation are the source basis vectors expressed in TEME.
// Physical terrestrial transforms use the same IERS rotations as the force
// model. Explicit ITRF keeps that model when only nominal EOP are available.
import {temeToEarthFixed,temeToItrf} from './forces.mjs';
import {inertialRotation,ttMillis,transpose} from './iau.mjs';
import {compose,resolve,add,scale} from './component-math.mjs';
const identity=[[1,0,0],[0,1,0],[0,0,1]];
const vec=([x,y,z])=>({x,y,z});
export function terrestrialBasis(time,forces,library,itrf=false){
  const convert=itrf?temeToItrf:temeToEarthFixed;
  const cols=identity.map(e=>convert({position:vec(e),velocity:vec([0,0,0])},time,forces,library));
  const transpose=key=>['x','y','z'].map(k=>cols.map(c=>c[key][k]));
  return {basis:transpose('position'),rate:transpose('velocity')};
}
export function frameBasis(name,ms,forces,library){
  if(name==='TEME')return identity.map(e=>e.slice());
  if(name==='ECEF'||name==='ITRF')return terrestrialBasis(ms,forces,library,name==='ITRF').basis;
  if(!['EME2000','J2000','GCRF'].includes(name))throw new Error('Unsupported frame '+name);
  return transpose(inertialRotation(ttMillis(ms),name));
}
// Differentiate the basis in uniform TT, independent of UTC leap steps.
// Applying dB/dt to the position is essential for Cartesian velocities.
export function inertialPV(frame,time,p,v,toTeme=true){
  const tt=ttMillis(time);
  const basis=frameBasis(frame,time);
  if(!v?.length)return [(toTeme?compose:resolve)(basis,p)];
  const a=transpose(inertialRotation(tt-10000,frame)),b=transpose(inertialRotation(tt+10000,frame));
  const rate=b.map((e,i)=>e.map((x,j)=>(x-a[i][j])/20));
  const rotate=toTeme?compose:resolve;
  return [rotate(basis,p),add(rotate(basis,v),rotate(rate,p))];
}
