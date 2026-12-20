// Circular two-body reference for the Equator crossing browser journey.
// Compute the position explicitly and use satellite.js for topocentric
// angles. The equatorial ship moves linearly in unwrapped longitude.
import * as sat from 'satellite.js';
export const epoch=Date.UTC(2026,11,15);
export const raan=263.66614396219;
// Satellite.js at two exactly representable Julian dates, six hours apart.
// Interpolate across the angle wrap instead of rounding each sample to JD.
export function referenceRotation(t){
  const step=21600000,base=Math.floor(t/step),jd=2440587.5+base/4;
  const start=sat.gstime(jd),delta=sat.gstime(jd+.25)-start;
  return start+(delta<0?delta+2*Math.PI:delta)*(t-base*step)/step;
}
export const ship={geometry:{kind:'route',vertices:[[179.98,0,.01,epoch],[-179.98,0,.01,epoch+480000]],
  gaps:[[epoch+166000,epoch+182000]]}};
export function referenceLook(s,nodeDegrees=raan,inclination=30){
  const deg=Math.PI/180,a=6378.137+550,n=Math.sqrt(398600.4418/a**3);
  const u=350*deg+s*n,inc=inclination*deg,node=nodeDegrees*deg;
  const along=a*Math.cos(u),across=a*Math.sin(u)*Math.cos(inc);
  const position={x:along*Math.cos(node)-across*Math.sin(node),y:along*Math.sin(node)+across*Math.cos(node),
    z:a*Math.sin(u)*Math.sin(inc)};
  const gmst=referenceRotation(epoch+s*1000);
  const angles=sat.ecfToLookAngles({longitude:(179.98+.04*s/480)*deg,latitude:0,height:.01},sat.eciToEcf(position,gmst));
  return {elevation:angles.elevation/deg,azimuth:angles.azimuth/deg,range:angles.rangeSat};
}
export function referencePass(limit){
  const roots=[];
  for(let i=0;i<480;i++){
    const above=referenceLook(i).elevation>=limit;
    if(above===(referenceLook(i+1).elevation>=limit))continue;
    let a=i,b=i+1;
    for(let j=0;j<24;j++){
      const m=(a+b)/2;
      if((referenceLook(m).elevation>=limit)===above)a=m;else b=m;
    }
    roots.push({name:above?'Set':'Rise',time:(a+b)/2});
  }
  return roots;
}
