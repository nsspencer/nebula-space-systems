// Distances in km, time tags UTC milliseconds, elapsed motion in TT seconds.
// A body-fixed point, an inertial displacement and a geocentric position
// remain separate until the explicit origin translation and axes rotation.
import * as astronomy from './assets/astronomy.mjs';
import {de440Position} from './force-data.mjs';
import {refineMoon} from './lunar-precision.mjs';
import {terrestrialDays,ttMillis} from './iau.mjs';
import {frameBasis} from './studio-frames.mjs';
import {RAD,add,sub,scale,dot,cross,norm,unit,resolve,compose,rotate,clamp,angle,discFraction,LIGHT_SPEED_KM_S} from './component-math.mjs';

export const bodies=Object.freeze({
  moon:Object.freeze({radiusKm:1737.4,muKm3s2:4902.800118457551}),
  earth:Object.freeze({radiusKm:6378.137,muKm3s2:398600.4418}),
  sun:Object.freeze({radiusKm:695700})
});
export const elapsedSeconds=(epoch,t)=>(ttMillis(t)-ttMillis(epoch))/1000;
export function ephemerisAt(t){
  const tt=terrestrialDays(t),v=de440Position(tt);
  if(!v)throw new RangeError('No DE440 extract for '+new Date(t).toISOString()+'. Choose an interval within 1990–2099.');
  return {tt,sun:v.slice(0,3),moon:refineMoon(tt,v.slice(3))};
}
export function lunarAxes(tt){
  const {north:{x,y,z},spin}=astronomy.RotationAxis(astronomy.Body.Moon,astronomy.AstroTime.FromTerrestrialTime(tt));
  const pole=unit([x,y,z]),node=unit([-y,x,0]),prime=rotate(node,pole,spin%360);
  return [prime,cross(pole,prime),pole];
}
export function lunarFrame(t){
  const b=ephemerisAt(t);
  return {...b,time:t,axes:lunarAxes(b.tt),toTeme:frameBasis('GCRF',t)};
}
export function checkOrbit(p,body=bodies.moon){
  const {axisKm:a,eccentricity:e,inclinationDeg:i,nodeDeg,periDeg,meanDeg,epochOffsetS=0}=p;
  if(![a,e,i,nodeDeg,periDeg,meanDeg,epochOffsetS].every(Number.isFinite)||e<0||e>=1||i<0||i>180)
    throw new RangeError('Enter finite elliptical elements with 0 ≤ eccentricity < 1 and inclination from 0° to 180°.');
  if(a*(1-e)<=body.radiusKm)throw new RangeError('Periapsis must clear the '+body.radiusKm+' km reference sphere.');
}
export function orbitAt(p,epoch,t,body=bodies.moon){
  checkOrbit(p,body);
  const {axisKm:a,eccentricity:e,inclinationDeg:i,nodeDeg,periDeg,meanDeg,epochOffsetS=0}=p;
  const n=Math.sqrt(body.muKm3s2/a**3),m=(meanDeg*RAD+n*(elapsedSeconds(epoch,t)-epochOffsetS))%(2*Math.PI);
  // Newton iteration with bracketing for near-parabolic periapsis.
  let lo=m-e,hi=m+e,E=m;
  for(let k=0;k<64;k++){
    const f=E-e*Math.sin(E)-m;
    if(Math.abs(f)<1e-15)break;
    if(f>0)hi=E;else lo=E;
    const trial=E-f/(1-e*Math.cos(E));
    E=trial>lo&&trial<hi?trial:(lo+hi)/2;
  }
  const c=Math.cos(E),s=Math.sin(E),q=Math.sqrt(1-e*e),rate=n/(1-e*c);
  const z=[0,0,1],orient=v=>rotate(rotate(rotate(v,z,periDeg),[1,0,0],i),z,nodeDeg);
  return {position:orient([a*(c-e),a*q*s,0]),velocity:orient([-a*rate*s,a*rate*q*c,0])};
}
export function surfacePoint({latitudeDeg,longitudeDeg,heightKm=0},axes,body=bodies.moon){
  if(![latitudeDeg,longitudeDeg,heightKm].every(Number.isFinite)||Math.abs(latitudeDeg)>90||Math.abs(longitudeDeg)>180||heightKm<=-body.radiusKm)
    throw new RangeError('Check surface latitude, longitude and height.');
  const a=latitudeDeg*RAD,b=longitudeDeg*RAD;
  return compose(axes,scale([Math.cos(a)*Math.cos(b),Math.cos(a)*Math.sin(b),Math.sin(a)],body.radiusKm+heightKm));
}
export function moonOrbiter(p,epoch,frame){
  return compose(frame.toTeme,add(frame.moon,orbitAt(p,epoch,frame.time).position));
}
export function moonStation(p,frame){
  return compose(frame.toTeme,add(frame.moon,surfacePoint(p,frame.axes)));
}
function clearance(a,b,body){
  const d=sub(b,a),l=dot(d,d);
  return norm(add(a,scale(d,l?clamp(-dot(a,d)/l,0,1):0)))-body.radiusKm;
}
function occultation(relative,sun,body){
  const separation=angle(scale(relative,-1),sun),
    radius=Math.asin(clamp(body.radiusKm/norm(relative),0,1))/RAD,
    solar=Math.asin(bodies.sun.radiusKm/norm(sun))/RAD;
  return {outer:separation-radius-solar,inner:separation-radius+solar,fraction:discFraction(solar,radius,separation)};
}
export function lunarGeometry(frame,orbiter,station,relay){
  const earthGcrf=resolve(frame.toTeme,orbiter),stationGcrf=station&&resolve(frame.toTeme,station),
    relayGcrf=relay&&resolve(frame.toTeme,relay),moonRelative=sub(earthGcrf,frame.moon),
    [x,y,z]=resolve(frame.axes,moonRelative),line=station&&sub(earthGcrf,stationGcrf),
    sun=sub(frame.sun,earthGcrf),moonDisc=occultation(moonRelative,sun,bodies.moon),
    earthDisc=occultation(earthGcrf,sun,bodies.earth),
    relayRangeKm=relay&&norm(sub(earthGcrf,relayGcrf)),
    clearanceKm=relay&&Math.min(clearance(earthGcrf,relayGcrf,bodies.earth),
      clearance(moonRelative,sub(relayGcrf,frame.moon),bodies.moon));
  return {moonRelative,earthGcrf,earthTeme:orbiter,stationGcrf,relayGcrf,
    latitudeDeg:Math.atan2(z,Math.hypot(x,y))/RAD,longitudeDeg:Math.atan2(y,x)/RAD,
    altitudeKm:norm(moonRelative)-bodies.moon.radiusKm,
    ...(station&&{stationElevationDeg:90-angle(line,sub(stationGcrf,frame.moon)),stationRangeKm:norm(line)}),
    ...(relay&&{clearanceKm,sight:clearanceKm>=0,relayRangeKm,delayMs:1000*relayRangeKm/LIGHT_SPEED_KM_S}),
    sunMarginDeg:moonDisc.outer,umbraMarginDeg:moonDisc.inner,
    earthShadowDeg:earthDisc.outer,earthUmbraDeg:earthDisc.inner,
    sunlight:Math.min(moonDisc.fraction,earthDisc.fraction)};
}
