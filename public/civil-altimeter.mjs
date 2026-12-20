// Geometric, single-beam water altimetry. See CIVIL-ALTIMETER.md for the
// accepted instrument scope, range convention and independent fixtures.
export const altimeterChannels={
  retrievedM:['Retrieved height above WGS84','m'],errorM:['Height minus reference','m'],
  heightSigmaM:['Height uncertainty · 1σ','m'],rangeSigmaM:['Range uncertainty · 1σ','m'],
  slantM:['Geometric slant','m'],rawM:['Measured range','m'],correctedM:['Corrected range','m'],
  correctionM:['Signed correction sum','m'],delayM:['Instrument delay residual','m'],
  roundTripNs:['Measured round trip','ns'],calibrated:['Calibration valid','1'],
  incidenceDeg:['Incidence from local vertical','°'],latitudeDeg:['Return latitude','°'],longitudeDeg:['Return longitude','°']
};
export const altimeterFields=[
  ['heightM','Reference surface above WGS84','m',0,-12000,12000],
  ['observedM','Measured range for replay','m',0,0],
  ['excessM','Simulated extra path, one way','m',0],
  ['dryM','Signed dry correction','m',0],['wetM','Signed wet correction','m',0],
  ['ionoM','Signed ionosphere correction','m',0],['seaStateM','Signed sea-state correction','m',0],
  ['frequencyCorrectionPpb','Applied oscillator correction','ppb',0,-999999999],
  ['orbitSigmaM','Vertical orbit σ','m',0,0],['rangeSigmaM','Range readout σ','m',0,0],
  ['pathSigmaM','Residual path σ','m',0,0],['delaySigmaNs','Round-trip timing σ','ns',0,0],
  ['frequencySigmaPpb','Frequency σ','ppb',0,0],['pointingSigmaDeg','In-plane pointing σ','°',0,0]
];
export const altimeterDefaults=Object.fromEntries(altimeterFields.map(([k,,,d])=>[k,d]));
const A=6378137,F=1/298.257223563,E=F*(2-F),B=A*(1-F),C=.299792458/2,DEG=180/Math.PI;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function geodetic([x,y,z]){
  const r=Math.hypot(x,y),lon=Math.atan2(y,x);
  let lat=Math.atan2(z,r*(1-E));
  for(let i=0;i<8;i++){
    const s=Math.sin(lat),n=A/Math.sqrt(1-E*s*s);
    const next=Math.atan2(z+E*n*s,r);
    if(Math.abs(next-lat)<1e-15)break;
    lat=next;
  }
  const c=Math.cos(lat),s=Math.sin(lat);
  return {height:r*c+z*s-A*Math.sqrt(1-E*s*s),lat,lon,up:[c*Math.cos(lon),c*Math.sin(lon),s]};
}
function intersect(origin,direction,h){
  // A shifted ellipsoid is a starting approximation. The actual surface
  // follows the geodetic normal, so finish by solving height along the ray.
  const scaled=v=>[v[0]/(A+h),v[1]/(A+h),v[2]/(B+h)];
  const u=scaled(direction),v=scaled(origin),a=dot(u,u),b=dot(u,v),c=dot(v,v)-1;
  const disc=b*b-a*c;
  if(disc<=0||b>=0||c<=0)return null;
  let slant=c/(-b+Math.sqrt(disc));
  for(let i=0;i<8;i++){
    const geo=geodetic(origin.map((x,j)=>x+direction[j]*slant));
    const cos=-dot(direction,geo.up),delta=geo.height-h;
    if(!(slant>0&&cos>0))return null;
    if(Math.abs(delta)<1e-7)return slant;
    slant+=delta/cos;
  }
  return null;
}
export function waterAltimeter(origin,direction,clock,p){
  if(!clock||p.calibration==='require'&&clock.status!=='valid')return null;
  const slantM=intersect(origin,direction,p.heightM);
  if(slantM==null)return null;
  // A common epoch bias cancels in a round trip. Frequency error scales
  // the elapsed time. Assume a constant local oscillator over the pulse.
  const rawM=p.mode==='observed'?p.observedM:(slantM+p.excessM+C*clock.rawNs)*(1+clock.offsetPpb*1e-9);
  const f=1+p.frequencyCorrectionPpb*1e-9;
  const correctionM=p.dryM+p.wetM+p.ionoM+p.seaStateM;
  const correctedM=rawM/f-C*clock.correctionNs+correctionM;
  if(!(rawM>0&&correctedM>0&&Number.isFinite(correctedM)))return null;
  const {height,lat,lon,up}=geodetic(origin.map((x,i)=>x+direction[i]*correctedM));
  const cos=Math.min(1,-dot(up,direction));
  if(cos<=0)return null;
  const angle=Math.acos(cos),sin=Math.sin(angle);
  const rangeSigmaM=Math.hypot(p.rangeSigmaM/f,p.pathSigmaM,C*p.delaySigmaNs,
    1e-9*p.frequencySigmaPpb*rawM/(f*f));
  const heightSigmaM=Math.hypot(p.orbitSigmaM,cos*rangeSigmaM,sin*correctedM*p.pointingSigmaDeg/DEG);
  return {retrievedM:height,errorM:height-p.heightM,slantM,rawM,correctedM,correctionM,
    roundTripNs:rawM/C,delayM:C*(clock.rawNs-clock.correctionNs),rangeSigmaM,heightSigmaM,
    incidenceDeg:angle*DEG,latitudeDeg:lat*DEG,longitudeDeg:lon*DEG,calibrated:Number(clock.status==='valid')};
}
