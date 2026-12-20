import * as astronomy from './assets/astronomy.mjs';
import {earthCorrection,inertialRotation,transpose,ttMillis,terrestrialDays} from './iau.mjs';
import { discFraction,compose,unit,scale,sub,add,norm,dot,angle,LIGHT_SPEED_KM_S } from './component-math.mjs';
import { HARMONICS, de440Position } from './force-data.mjs';
import { solveTrajectory, ADVANCED_LIMIT_MS } from './force-solver.mjs';
import loadAtmosphere from './nrlmsise.mjs';
import { EARTH_MU, EARTH_RADIUS_KM } from './zonal.mjs';

export { ADVANCED_LIMIT_MS };
const DAY = 86400000, DEG = Math.PI / 180, SECOND = DEG / 3600;
const AU = 149597870.7, SOLAR_MU = 132712440041.27942, LUNAR_MU = 4902.800118457551;
const SPIN = 7.2921151467e-5;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const FORCE_DEFAULTS = Object.freeze({
  gravity: 8, sun: true, moon: true, drag: false, extrapolateDrag: false, srp: true, massKg: 100,
  inertialAxes: false, iau:false, solidTides: false, relativity: false, antennaPowerW: 0,
  dragAreaM2: 1, srpAreaM2: 1, cd: 2.2, cr: 1.3, densityScale: 1,
  f107: 150, f107a: 150, ap: 4, dut1Seconds: 0, xpArcsec: 0, ypArcsec: 0,
  rtol: 1e-10, maxStepSeconds: 90, sigmaPositionM: 10, sigmaVelocityMps: 0.01,
});
// Keep unversioned numerical records and explicit v2 forces reproducible.
// New designs in the editor use the precision settings below.
export const PRECISE_FORCES = Object.freeze({gravity:48, inertialAxes:true, iau:true, solidTides:true, relativity:true});
export const ECOM_TERMS = ['D0','Y0','B0','Bc','Bs','D2c','D2s'];
export const FORCE_LIMITS = Object.freeze({
  antennaPowerW: [0,1e6],
  massKg: [0.1, 1e7], dragAreaM2: [0, 1e5], srpAreaM2: [0, 1e5],
  cd: [0, 5], cr: [0, 2], densityScale: [0.1, 10], f107: [40, 500], f107a: [40, 500], ap: [0, 400],
  dut1Seconds: [-1, 1], xpArcsec: [-2, 2], ypArcsec: [-2, 2],
  rtol: [1e-12, 1e-7], maxStepSeconds: [30, 240], sigmaPositionM: [0, 1e4], sigmaVelocityMps: [0, 10],
});

function numeric(key, value) {
  const [min, max] = FORCE_LIMITS[key];
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(key + ' must be between ' + min + ' and ' + max + '.');
  return value;
}

// EOP rows can carry IAU 1980 dPsi/dEps, then modern CIP dX/dY (arcseconds).
// A single table must use a consistent set of corrections throughout.
function dailyRows(name, rows) {
  const keys = name === 'weather' ? ['f107', 'f107a', 'ap'] : ['dut1Seconds', 'xpArcsec', 'ypArcsec'];
  if (!Array.isArray(rows)) throw new Error('Expected daily ' + name + ' rows.');
  const width=name==='eop'&&[7,9].includes(rows[0]?.length)?rows[0].length:5;
  return Array.from(rows, (row, i) => {
    if (!Array.isArray(row) || row.length !== width || !Number.isSafeInteger(row[0]) || row[0] % DAY ||
      Math.abs(row[0]) > 8640000000000000 || (i && row[0] - rows[i - 1][0] !== DAY) ||
      !['OBS', 'PRD', 'EST'].includes(row[4])) throw new Error('Invalid daily ' + name + ' row or missing day.');
    const result = [row[0], ...keys.map((k, j) => numeric(k, row[j + 1])), row[4]];
    if (width>5) {
      for (const v of row.slice(5)) {
        if (!Number.isFinite(v) || Math.abs(v) > 2) throw new Error('Invalid nutation correction in arcseconds.');
        result.push(v);
      }
    }
    return result;
  });
}

export function normalizeForces(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected force model settings.');
  const result = { ...FORCE_DEFAULTS };
  for (const [key, value] of Object.entries(input)) {
    if (key === 'weather' || key === 'eop') result[key] = dailyRows(key, value);
    else if (key === 'arcDays') {
      if (!Number.isSafeInteger(value) || value < 1) throw new Error('Choose a positive whole number of days for the numerical arc.');
      result.arcDays=value;
    }
    else if (key === 'ecom') {
      if (!Array.isArray(value) || value.length !== ECOM_TERMS.length ||
          Array.from(value).some(x=>!Number.isFinite(x) || Math.abs(x)>500)) {
        throw new Error('Expected seven empirical pressure coefficients within ±500 nm/s².');
      }
      if (value.some(x=>x!==0)) result.ecom = value.slice();
    }
    else if (key === 'gravity') {
      if (![0, 2, 4, 8, 12, 24, 36, 48].includes(value)) throw new Error('Choose a supported EGM96 degree and order.');
      result[key] = value;
    } else if (typeof FORCE_DEFAULTS[key] === 'boolean') {
      if (typeof value !== 'boolean') throw new Error('Choose on or off for ' + key + '.');
      result[key] = value;
    } else if (Object.hasOwn(FORCE_LIMITS, key)) result[key] = numeric(key, value);
    else throw new Error('Unrecognized force model parameter.');
  }
  for (const key of ['drag', 'srp']) {
    const area = result[key + 'AreaM2'];
    if (result[key] && !(area > 0 && area <= result.massKg)) {
      throw new Error('Use a positive ' + key.toUpperCase() + ' area up to 1 m² per kg.');
    }
  }
  if(result.eop?.[0]?.length===9&&input.iau===undefined)result.iau=true;
  return result;
}

// Convert fully normalized EGM coefficients to the Legendre convention
// without a Condon–Shortley phase. Precompute the normalization only once.
const STRIDE = 49;
const COS = new Float64Array(STRIDE ** 2), SIN = new Float64Array(STRIDE ** 2);
const legA = new Float64Array(STRIDE ** 2), legB = new Float64Array(STRIDE ** 2);
for (let m=0; m<STRIDE; ++m) for (let n=m+1; n<STRIDE; ++n) {
  legA[m*STRIDE+n] = (2*n-1)/(n-m);
  legB[m*STRIDE+n] = (n+m-1)/(n-m);
}
for (const [n, m, c, s] of HARMONICS) {
  let norm = (m ? 2 : 1) * (2 * n + 1);
  for (let j = n - m + 1; j <= n + m; j++) norm /= j;
  COS[m * STRIDE + n] = c * Math.sqrt(norm);
  SIN[m * STRIDE + n] = s * Math.sqrt(norm);
}

// Earth-fixed Cartesian gradient of the truncated geopotential. Use the
// real and imaginary parts of (x/r+i y/r)^m and factor cos(latitude)^m
// out of the Legendre polynomials. This remains regular at both poles.
function harmonics(degree) {
  const power = new Float64Array(STRIDE);
  power[0] = 1;
  return (x, y, z, out) => {
    const r = Math.sqrt(x * x + y * y + z * z), u = x / r, v = y / r, w = z / r;
    const ratio = 6378.1363 / r;
    for (let n = 1; n <= degree; n++) power[n] = power[n - 1] * ratio;
    let dx = 0, dy = 0, dz = 0, radial = 1;
    let re = 1, im = 0, prevRe = 0, prevIm = 0, diagonal = 1;
    for (let m = 0; m <= degree; m++) {
      let p = diagonal, dp = 0, prev = 0, dprev = 0;
      for (let n = m; n <= degree; n++) {
        if (n > m) {
          const a = legA[m*STRIDE+n], b = legB[m*STRIDE+n];
          const nextP = a * w * p - b * prev, nextDp = a * (p + w * dp) - b * dprev;
          prev = p; p = nextP; dprev = dp; dp = nextDp;
        }
        if (n < 2) continue;
        const i = m * STRIDE + n, c = COS[i], s = SIN[i], term = power[n] * (c * re + s * im);
        radial += (n + 1) * p * term;
        dx += m * p * power[n] * (c * prevRe + s * prevIm);
        dy += m * p * power[n] * (s * prevRe - c * prevIm);
        dz += dp * term;
      }
      prevRe = re;
      prevIm = im;
      re = u * prevRe - v * prevIm;
      im = v * prevRe + u * prevIm;
      diagonal *= 2 * m + 1;
    }
    radial += u * dx + v * dy + w * dz;
    const factor = EARTH_MU / (r * r);
    out[0] = factor * (dx - radial * u);
    out[1] = factor * (dy - radial * v);
    out[2] = factor * (dz - radial * w);
  };
}

// DE440 vectors use the GCRS orientation. Use the same dated TEME basis
// as the frame editor and fixed-axis integrator for all body ephemerides.
function ephemerisAt(ms, advanced, modern=true) {
  const date = new astronomy.AstroTime(new Date(ms));
  const [a,b,d]=modern?dateAxes(ms):replayAxes(ms);
  function teme({x,y,z}, scale) {
    return {x:(a[0]*x+b[0]*y+d[0]*z)*scale,y:(a[1]*x+b[1]*y+d[1]*z)*scale,z:(a[2]*x+b[2]*y+d[2]*z)*scale};
  }
  const pv = advanced && de440Position(terrestrialDays(ms));
  if (pv) {
    const body = i => teme({x:pv[i],y:pv[i+1],z:pv[i+2],t:date},1);
    const sun = body(0), moon = body(3);
    return [sun.x,sun.y,sun.z,moon.x,moon.y,moon.z];
  }
  const sun = teme(astronomy.HelioVector(astronomy.Body.Earth, date), -AU);
  if (!advanced) return sun;
  const moon = teme(astronomy.GeoMoon(date), AU);
  return [sun.x,sun.y,sun.z,moon.x,moon.y,moon.z];
}

export function sunVector(ms) {
  return ephemerisAt(ms,false);
}

// The optical pointing model has its own cache. Neither eclipse events nor
// radiation pressure should see the aberration of the spacecraft observer.
export const solarReferences={geometric:'Geometric · standard',precision:'Geometric · precision',apparent:'Apparent · received sunlight'};
const sightKnots=new Map(),sightStep=300000;
function sightKnot(ms){
  if(sightKnots.has(ms))return sightKnots.get(ms);
  const time=new astronomy.AstroTime(new Date(ms)),tt=terrestrialDays(ms);
  const s=de440Position(tt),a=s&&de440Position(tt-120/86400),b=s&&de440Position(tt+120/86400);
  const de=!!(a&&b);
  const body=de?null:astronomy.HelioState(astronomy.Body.Earth,time);
  const position=de?s.slice(0,3):scale([body.x,body.y,body.z],-AU);
  const velocity=de?scale(sub(b.slice(0,3),a.slice(0,3)),1/240):scale([body.vx,body.vy,body.vz],-AU/86400);
  const sun=astronomy.BaryState(astronomy.Body.Sun,time);
  const drift=scale([sun.vx,sun.vy,sun.vz],AU/86400);
  const value={position,velocity,drift,de};
  if(sightKnots.size>=2048)sightKnots.delete(sightKnots.keys().next().value);
  sightKnots.set(ms,value);
  return value;
}
function sightState(ms){
  const t=Math.floor(ms/sightStep)*sightStep,u=(ms-t)/sightStep,h=sightStep/1000;
  const a=sightKnot(t),b=sightKnot(t+sightStep);
  // Do not differentiate across a change in the underlying ephemeris.
  if(a.de!==b.de)return sightKnot(ms);
  const position=[],velocity=[],drift=[];
  for(let j=0;j<3;j++){
    const x=a.position[j],v=a.velocity[j],w=b.velocity[j];
    const dx=b.position[j]-x,c=3*dx-h*(2*v+w),d=h*(v+w)-2*dx;
    position[j]=x+u*(h*v+u*(c+u*d));
    velocity[j]=v+u*(2*c+3*u*d)/h;
    drift[j]=a.drift[j]+u*(b.drift[j]-a.drift[j]);
  }
  return {position,velocity,drift,de:a.de};
}
// Reception correction in one inertial orientation at the observation time.
// Source drift is barycentric. Applying light time to an Earth-relative
// ephemeris directly would include Earth's motion a second time.
export function observedSun(ms,p,v){
  const state=sightState(ms),axes=dateAxes(ms);
  const geometric=sub(compose(axes,state.position),p),drift=compose(axes,state.drift);
  const earth=compose(axes,sub(state.drift,state.velocity));
  const beta=scale(add(earth,v),1/LIGHT_SPEED_KM_S);
  const b2=dot(beta,beta);
  if(!(b2<1)||!(norm(geometric)>0))return null;
  let ray=geometric,delay;
  for(let i=0;i<3;i++){
    delay=norm(ray)/LIGHT_SPEED_KM_S;
    ray=sub(geometric,scale(drift,delay));
  }
  const n=unit(ray),inverseGamma=Math.sqrt(1-b2);
  const proper=unit(add(scale(n,inverseGamma),scale(beta,1+dot(n,beta)/(1+inverseGamma))));
  return {geometric:unit(geometric),apparent:proper,lightTime:delay,
    correction:angle(geometric,proper)*3600,precise:state.de};
}
export function solarSight(ms,state,mode,sunAt=sunVector){
  const xyz=q=>[q.x,q.y,q.z],p=xyz(state.position);
  if(!mode||mode==='geometric'||mode==='inherit')return unit(sub(xyz(sunAt(ms)),p));
  const obs=observedSun(ms,p,xyz(state.inertialVelocity??state.velocity));
  return mode==='apparent'?obs?.apparent:obs?.geometric;
}

const knots = new Map(),oldKnots = new Map();
export function bodyVectors(ms) {
  return ephemerisAt(ms,true);
}

function bodyKnot(ms,modern) {
  const table=modern?knots:oldKnots;
  if (!table.has(ms)) {
    if (table.size >= 512) table.delete(table.keys().next().value);
    table.set(ms,ephemerisAt(ms,true,modern));
  }
  return table.get(ms);
}

// Hourly cubic interpolation of the slowly varying body vectors.
function bodies(modern) {
  let hour, p, q, r, s;
  const out = new Float64Array(6);
  return time => {
    const t = time / 3600000, k = Math.floor(t), u = t - k;
    if (k !== hour) {
      p = bodyKnot((k - 1) * 3600000,modern);
      q = bodyKnot(k * 3600000,modern);
      r = bodyKnot((k + 1) * 3600000,modern);
      s = bodyKnot((k + 2) * 3600000,modern);
      hour = k;
    }
    const a = -u * (u - 1) * (u - 2) / 6, b = (u + 1) * (u - 1) * (u - 2) / 2;
    const c = -(u + 1) * u * (u - 2) / 2, d = (u + 1) * u * (u - 1) / 6;
    for (let i = 0; i < 6; i++) out[i] = a * p[i] + b * q[i] + c * r[i] + d * s[i];
    return out;
  };
}

// Plane of the Sun, spacecraft and Earth center. Scaling the polar axis
// turns the WGS84 ellipse into a circle. In scaled coordinates the tangent
// ray points along -cos(theta) U + sin(theta) V, where U is radial and V
// points towards the Sun perpendicular to U. Undo the scaling before
// computing the angular limb radius, as in Orekit's pointOnLimb geometry.
const axisRatio = 1 - 1/298.257223563;
const eccentricity2 = 1 - axisRatio*axisRatio;
export function solarIllumination(point, sun) {
  const {x,y,z} = point;
  const sx = sun.x-x, sy = sun.y-y, sz = sun.z-z;
  return limbAngles(x,y,z,sx,sy,sz);
}

function limbAngles(x,y,z,sx,sy,sz) {
  const distance = Math.hypot(sx,sy,sz);
  const separation = Math.acos(Math.max(-1,Math.min(1,
    -(sx*x+sy*y+sz*z)/(distance*Math.hypot(x,y,z)))));
  const pz = z/axisRatio, dz = sz/axisRatio;
  const radius = Math.hypot(x,y,pz), uz = pz/radius;
  const along = (x*sx+y*sy+pz*dz)/radius;
  const across = Math.hypot(sx-along*x/radius,sy-along*y/radius,dz-along*uz);
  const vz = across > distance*1e-12 ? (dz-along*uz)/across : 0;
  const sin = Math.min(1,EARTH_RADIUS_KM/radius), cos = Math.sqrt(1-sin*sin);
  const earthRadius = Math.atan2(sin*Math.sqrt(1-eccentricity2*(uz*uz+vz*vz)),
    cos*(1-eccentricity2*uz*uz) + sin*eccentricity2*uz*vz);
  const clearance = separation - earthRadius;
  const solarRadius = Math.asin(695700 / distance);
  const light = clearance >= solarRadius ? 'sunlight' : clearance <= -solarRadius ? 'eclipse' : 'penumbra';
  return {light,clearance,solarRadius,earthRadius};
}

// sx,sy,sz are the spacecraft-to-Sun vector, already relative.
export function sunlightFraction(x, y, z, sx, sy, sz) {
  const {solarRadius,earthRadius,clearance} = limbAngles(x,y,z,sx,sy,sz);
  return discFraction(solarRadius, earthRadius, clearance + earthRadius);
}

let atmosphere;
export function massDensity(doy, sec, alt, lat, lon, lst, f107a, f107, ap) {
  atmosphere ??= new (loadAtmosphere().NrlmsiseModel)();
  atmosphere.run_model(doy, sec, alt, lat, lon, lst, f107a, f107, ap);
  // The binding returns GTD7 in SI units. Include anomalous atomic oxygen
  // for orbital drag as in GTD7D.
  return atmosphere.TotalMassDensity + atmosphere.AnomalousOxygen * 16 * 1.66e-27;
}

function bodyTide(x, y, z, coords, i, mu, out) {
  const px = coords[i], py = coords[i+1], pz = coords[i+2];
  const dx = px - x, dy = py - y, dz = pz - z;
  const scale = mu / Math.sqrt(dx*dx + dy*dy + dz*dz) ** 3;
  const origin = mu / Math.sqrt(px*px + py*py + pz*pz) ** 3;
  out[3] += scale * dx - origin * px;
  out[4] += scale * dy - origin * py;
  out[5] += scale * dz - origin * pz;
}

// Leading elastic response of the solid Earth (common degree-two Love
// number 0.30). Differentiate k2 μ R^5 P2(cos ψ) / (d³ r³).
function elasticTide(x,y,z,coords,i,mu,out) {
  const a=coords[i],b=coords[i+1],c=coords[i+2],d=Math.hypot(a,b,c);
  const r2=x*x+y*y+z*z, projection=(x*a+y*b+z*c)/d;
  const factor=1.5*0.30*mu*6378.1363**5/(d**3*r2*r2*Math.sqrt(r2));
  const radial=1-5*projection*projection/r2, axis=2*projection/d;
  out[3]+=factor*(radial*x+axis*a);
  out[4]+=factor*(radial*y+axis*b);
  out[5]+=factor*(radial*z+axis*c);
}

// Empirical residual solar pressure in the Sun-pointing D, Y and B axes.
// The harmonic phase is the angle from the in-plane Sun projection to
// the spacecraft. Coefficients are additional acceleration in nm/s² at 1 au.
function solarResidual(coeff, state, a,b,d, distance, light, out) {
  const [x,y,z,vx,vy,vz]=state;
  const dx=a/distance,dy=b/distance,dz=d/distance;
  let ux=dy*z-dz*y,uy=dz*x-dx*z,uz=dx*y-dy*x;
  const un=Math.hypot(ux,uy,uz);
  if (un<1e-9) return;
  ux/=un; uy/=un; uz/=un;
  const hx=y*vz-z*vy,hy=z*vx-x*vz,hz=x*vy-y*vx;
  const sin=(hx*ux+hy*uy+hz*uz)*un/Math.hypot(hx,hy,hz);
  const cos=dx*x+dy*y+dz*z, scale=Math.hypot(sin,cos);
  const c=scale>1e-9?cos/scale:0,s=scale>1e-9?sin/scale:0;
  const D=coeff[0]+coeff[5]*(c*c-s*s)+coeff[6]*2*s*c;
  const Y=coeff[1], B=coeff[2]+coeff[3]*c+coeff[4]*s;
  const k=light*1e-12*(AU/distance)**2;
  out[3]+=k*(D*dx+Y*ux+B*(dy*uz-dz*uy));
  out[4]+=k*(D*dy+Y*uy+B*(dz*ux-dx*uz));
  out[5]+=k*(D*dz+Y*uz+B*(dx*uy-dy*ux));
}

export function hasEarthOrientation(forces) {
  return !!(forces?.iau || forces?.eop?.length || forces?.dut1Seconds || forces?.xpArcsec || forces?.ypArcsec);
}

// Archived v2/v3 inputs have no IAU switch. Preserve their numerical
// convention when replaying those files. Explicit ITRF never uses this.
function replayPole(frame,row,next,fraction,ms) {
  const t=(ms-946728000000)/(DAY*36525);
  const z=4612.4362*SECOND*t,theta=2004.3109*SECOND*t;
  const sinEps=Math.sin((84381.448-46.815*t)*SECOND);
  const psi=next[5]-row[5],eps=next[6]-row[6];
  const bx=.0068192,by=-.016617,bz=-.0146;
  frame.a=(bx-z*by-theta*bz+row[6]+fraction*eps)*SECOND;
  frame.b=(by+z*bx-(row[5]+fraction*psi)*sinEps)*SECOND;
  frame.d=(bz+theta*bx)*SECOND;
  frame.da=eps*SECOND/86400;
  frame.db=-psi*sinEps*SECOND/86400;
}

// The small TEME–CIO correction changes slowly. Cache six adjacent
// quarter-hour samples and differentiate the interpolating polynomial
// analytically. Earth rotation and polar motion are always evaluated at
// the requested time. Keep each UTC day's EOP segment separate, so the
// right derivative at a midnight never sees a jump from the prior day.
const corrections=new Map(),spacing=900000;
// Four consecutive midnights give a local cubic and its rate. Unwrap
// UT1-UTC around the current row before differencing across a leap.
function cubic(day,i){
  const b=day.first[i],d=day.last[i]-b;
  const delta=y=>i===1?y-Math.round(y):y;
  if(!day.before||!day.after)return [b,delta(d),0,0];
  const a=delta(day.before[i]-b),c=delta(d),e=delta(day.after[i]-b);
  return [b,c-a/3-e/6,(a+c)/2,(e-3*c-a)/6];
}
const atDay=([a,b,c,d],x)=>a+x*(b+x*(c+x*d));
const dayRate=([,b,c,d],x)=>b+x*(2*c+x*3*d);
function sameEop(saved,row){
  if(!saved||!row)return saved===row;
  if(saved.length!==row.length)return false;
  for(let i=1;i<row.length;i++)if(saved[i]!==row[i])return false;
  return true;
}
function correctedAxes(frame,ms,dut1,row,next,strict,before,after){
  const midnight=Math.floor(ms/DAY)*DAY;
  const key=row??midnight;
  let day=corrections.get(key);
  const u0=row?.[1]??dut1;
  if(!day||day.utc!==midnight||day.u0!==u0||row&&(!sameEop(day.first,row)||!sameEop(day.last,next)||
    !sameEop(day.before,before)||!sameEop(day.after,after))){
    day={utc:midnight,u0,tt:ttMillis(midnight),first:row?.slice(),last:next?.slice(),
      before:before?.slice(),after:after?.slice(),knots:[],poly:[]};
    if(row)for(let i=1;i<row.length;i++)if(i!==4)day.poly[i]=cubic(day,i);
    if(corrections.size>=128)corrections.delete(corrections.keys().next().value);
    corrections.set(key,day);
  }
  const exact=seconds=>{
    const value=i=>day.poly[i]?atDay(day.poly[i],seconds/86400):undefined;
    return earthCorrection(day.tt+1000*seconds,midnight-946728000000+1000*(seconds+(value(1)??u0)),
      value(5),value(6),value(7),value(8));
  };
  // UTC had a variable rate before 1972. The equation-of-equinoxes
  // convention also has a discrete transition on 1997-02-27.
  if(ms<Date.UTC(1972,0,1)||Math.abs(ms-Date.UTC(1997,1,27))<DAY){
    const tt=ttMillis(ms);
    const sec=(tt-day.tt)/1000;
    frame.corrected=exact(sec);
    if(strict){
      const a=exact(sec-10),b=exact(sec+10);
      frame.rate=b.map((e,i)=>e.map((v,j)=>(v-a[i][j])/20));
    }
    return day.poly;
  }
  const t=(ms-midnight)/spacing,k=Math.floor(t),u=t-k;
  const m=frame.corrected=[[1,0,0],[0,1,0],[0,0,1]];
  const d=strict&&(frame.rate=[[0,0,0],[0,0,0],[0,0,0]]);
  for(let j=-2;j<=3;j++){
    const index=k+j+2;
    const sample=day.knots[index]??=exact((k+j)*spacing/1000);
    let w=1,dw=0;
    for(let l=-2;l<=3;l++)if(l!==j){
      dw=(dw*(u-l)+w)/(j-l);
      w*= (u-l)/(j-l);
    }
    dw*=1000/spacing;
    for(let r=0;r<3;r++)for(let c=0;c<3;c++){
      const a=sample[r][c]-(r===c?1:0);
      m[r][c]+=w*a;
      if(strict)d[r][c]+=dw*a;
    }
  }
  return day.poly;
}
function rotate(matrix,x,y,z,out,reverse=false){
  for(let i=0;i<3;i++)out[i]=reverse?matrix[0][i]*x+matrix[1][i]*y+matrix[2][i]*z:
    matrix[i][0]*x+matrix[i][1]*y+matrix[i][2]*z;
  return out;
}

// Second-order rotation for the sub-arcsecond offset. Reversing the
// cross product applies its transpose when returning the gravity vector.
function tilt({a,b,d}, x,y,z, out, sign=1) {
  const i = b*z-d*y, j = d*x-a*z, k = a*y-b*x;
  out[0] = x + sign*i + (b*k-d*j)*0.5;
  out[1] = y + sign*j + (d*i-a*k)*0.5;
  out[2] = z + sign*k + (a*j-b*i)*0.5;
  return out;
}

// Vallado et al., AIAA 2006-6753 Appendix C. Separate whole turns
// before adding the sub-second UT1 correction to preserve precision.
function splitAngle(utcMs,t,dut1){
  const fraction = (utcMs % DAY + 1000 * dut1) / DAY;
  return DEG * (360 * fraction +
    (67310.54841 + t * (8640184.812866 + t * (0.093104 - 0.0000062 * t))) / 240);
}
// Unwrapped modulo whole solar days. Use only for sin/cos or ECF rotation.
export function meanSiderealRotation(ms){
  const utcMs=ms-946728000000;
  return splitAngle(utcMs,utcMs/(DAY*36525),0);
}

// Shared rotation for the force model and advanced analysis states. Daily
// rows are consecutive from 00:00 UTC. Exclude any whole leap-second jump
// from the interpolation slope and hold the final row for its entire day.
function earthFrame(ms, f, frame, strict, itrf=false) {
  itrf||=f.iau;
  let dut1 = f.dut1Seconds ?? 0, xp = f.xpArcsec ?? 0, yp = f.ypArcsec ?? 0;
  let dd = 0, dx = 0, dy = 0;
  frame.corrected = false;
  frame.replay = false;
  if (f.eop?.length) {
    const midnight = Math.floor(ms / DAY) * DAY;
    const i = (midnight - f.eop[0][0]) / DAY;
    const row = f.eop[i], next = f.eop[i + 1] ?? row;
    if (row) {
      const fraction = (ms - midnight) / DAY;
      dd = next[1] - row[1];
      dd -= Math.round(dd);
      dx = next[2] - row[2];
      dy = next[3] - row[3];
      dut1 = row[1] + fraction * dd;
      xp = row[2] + fraction * dx;
      yp = row[3] + fraction * dy;
      if (itrf||row.length===9&&f.iau!==false){
        const [,u,a,b]=correctedAxes(frame,ms,dut1,row,next,strict,f.eop[i-1],f.eop[i+2]);
        dut1=atDay(u,fraction);xp=atDay(a,fraction);yp=atDay(b,fraction);
        dd=dayRate(u,fraction);dx=dayRate(a,fraction);dy=dayRate(b,fraction);
      }
      else if(row.length>=7){
        frame.replay=true;
        replayPole(frame,row,next,fraction,ms);
      }
    } else if (strict) throw new RangeError('Outside the pinned Earth orientation table.');
  }
  if(itrf&&!frame.corrected)correctedAxes(frame,ms,dut1,null,null,strict);
  const utcMs = ms - 946728000000, t = (utcMs + dut1 * 1000) / (DAY * 36525);
  const gmst = splitAngle(utcMs,t,dut1);
  frame.c = Math.cos(gmst); frame.s = Math.sin(gmst);
  frame.cx = Math.cos(xp * SECOND); frame.sx = Math.sin(xp * SECOND);
  frame.cy = Math.cos(yp * SECOND); frame.sy = Math.sin(yp * SECOND);
  if (strict) {
    frame.spin = DEG / 86400 * (360 + (8640184.812866 + t * (0.186208 - 0.0000186 * t)) / (36525 * 240)) *
      (1 + dd / 86400);
    frame.xRate = dx * SECOND / 86400;
    frame.yRate = dy * SECOND / 86400;
  }
  return frame;
}

// Inputs are TEME km, optional km/s, Unix milliseconds and a validated
// spacecraft forces object. The default branch preserves satellite.js GMST
// and the legacy spin exactly, including for advanced designs without EOP.
export function temeToItrf(teme,timeMs,forces){
  return temeToEarthFixed(teme,timeMs,forces??{},null,undefined,true);
}
export function temeToEarthFixed(teme, timeMs, forces, library, gmst, itrf=false) {
  let { position: p, velocity: v } = teme;
  if (!itrf&&!hasEarthOrientation(forces)) {
    const rotation = gmst ?? library.gstime(timeMs / DAY + 2440587.5);
    const position = library.eciToEcf(p, rotation);
    if (!v) return { position };
    const velocity = library.eciToEcf(v, rotation);
    velocity.x += 7.292115e-5 * position.y;
    velocity.y -= 7.292115e-5 * position.x;
    return { position, velocity };
  }
  return preciseEarthFixed(teme,timeMs,forces,itrf);
}

// Receiver clocks have sub-millisecond light-time offsets. Keep the split
// day and differentiate the same sidereal rotation even without EOP data.
// The ordinary viewer retains its cached satellite.js rotation above.
export function preciseEarthFixed(teme,timeMs,forces,itrf=false) {
  let {position:p,velocity:v}=teme;
  const frame = earthFrame(timeMs, forces??{}, {}, true, itrf);
  const { c, s, cx, sx, cy, sy, spin, xRate, yRate } = frame;
  if (frame.replay) {
    if (v) {
      const [x,y,z] = tilt(frame,v.x,v.y,v.z,[]);
      v = {x:x+frame.db*p.z,y:y-frame.da*p.z,z:z+frame.da*p.y-frame.db*p.x};
    }
    const [x,y,z] = tilt(frame,p.x,p.y,p.z,[]);
    p = {x,y,z};
  }
  if (frame.corrected) {
    if (v) {
      const [x,y,z]=rotate(frame.corrected,v.x,v.y,v.z,[]);
      const [i,j,k]=rotate(frame.rate,p.x,p.y,p.z,[]);
      v={x:x+i,y:y+j,z:z+k};
    }
    const [x,y,z] = rotate(frame.corrected,p.x,p.y,p.z,[]);
    p = {x,y,z};
  }
  const u = c * p.x + s * p.y, b = -s * p.x + c * p.y, w = sy * b + cy * p.z;
  if(frame.corrected){
    // IERS polar motion R1(-yp) R2(-xp). The TIO locator s′ is
    // included before the daily spin in the correction matrix.
    const a=-sx*u+cx*p.z;
    const position={x:cx*u+sx*p.z,y:cy*b-sy*a,z:sy*b+cy*a};
    if(!v)return {position};
    const du=c*v.x+s*v.y+spin*b,db=-s*v.x+c*v.y-spin*u;
    const da=-sx*du+cx*v.z-xRate*position.x;
    return {position,velocity:{x:cx*du+sx*v.z+xRate*a,
      y:cy*db-sy*da-yRate*position.z,z:sy*db+cy*da+yRate*position.y}};
  }
  const position = { x: cx * u + sx * w, y: cy * b - sy * p.z, z: -sx * u + cx * w };
  if (!v) return { position };
  // Differentiate the same three rotations, including the interpolated
  // daily pole rates and UT1 slope. The atmosphere uses rigid rotation.
  const du = c * v.x + s * v.y + spin * b, db = -s * v.x + c * v.y - spin * u;
  const dw = sy * db + cy * v.z + yRate * position.y;
  const velocity = {
    x: cx * du + sx * dw + xRate * position.z,
    y: cy * db - sy * v.z - yRate * w,
    z: -sx * du + cx * dw - xRate * position.x,
  };
  return { position, velocity };
}

export function forceDerivative(input, burn) {
  const f = normalizeForces(input), gravity = harmonics(f.gravity), ephemeris = bodies(f.iau);
  const g = new Float64Array(3), tilted = new Float64Array(3), frame = {};
  const needBodies = f.srp || f.sun || f.moon || f.solidTides;
  let day, doy, f107, f107a, ap;
  function selectDate(midnight) {
    day = midnight;
    doy = (day - Date.UTC(new Date(day).getUTCFullYear(), 0, 1)) / DAY + 1;
    const w = f.weather?.length ? f.weather[(day - f.weather[0][0]) / DAY] : undefined;
    f107 = w?.[1] ?? f.f107;
    f107a = w?.[2] ?? f.f107a;
    ap = w?.[3] ?? f.ap;
  }
  return (ms, state, out) => {
    let sunlight = 1;
    const massKg = burn ? burn.mass(ms) : f.massKg;
    const x = state[0], y = state[1], z = state[2];
    out[0] = state[3]; out[1] = state[4]; out[2] = state[5];
    if (ms < day || ms >= day + DAY || day === undefined) selectDate(Math.floor(ms / DAY) * DAY);
    const fraction = (ms - day) / DAY;
    const { c, s, cx, sx, cy, sy } = earthFrame(ms, f, frame, false);
    // Rotate the TEME-like state to PEF, then apply polar motion. The
    // transpose returns the Cartesian gravity vector to inertial axes.
    const p = frame.corrected ? rotate(frame.corrected,x,y,z,tilted) : frame.replay?tilt(frame,x,y,z,tilted):state;
    const u = c * p[0] + s * p[1], v = -s * p[0] + c * p[1], w = sy * v + cy * p[2];
    let X,Y,Z,gu,gv;
    if(frame.corrected){
      const a=-sx*u+cx*p[2];
      X=cx*u+sx*p[2];Y=cy*v-sy*a;Z=sy*v+cy*a;
      gravity(X,Y,Z,g);
      const ga=-sy*g[1]+cy*g[2];
      gu=cx*g[0]-sx*ga;gv=cy*g[1]+sy*g[2];
      out[5]=sx*g[0]+cx*ga;
    }else{
      X=cx*u+sx*w;Y=cy*v-sy*p[2];Z=-sx*u+cx*w;
      gravity(X,Y,Z,g);
      const gw=sx*g[0]+cx*g[2];
      gu=cx*g[0]-sx*g[2];gv=cy*g[1]+sy*gw;
      out[5]=-sy*g[1]+cy*gw;
    }
    out[3] = c * gu - s * gv;
    out[4] = s * gu + c * gv;
    if (frame.corrected||frame.replay) {
      if(frame.corrected)rotate(frame.corrected,out[3],out[4],out[5],g,true);
      else tilt(frame,out[3],out[4],out[5],g,-1);
      out[3] = g[0]; out[4] = g[1]; out[5] = g[2];
    }
    if (needBodies) {
      const coords = ephemeris(ms);
      if (f.sun) bodyTide(x, y, z, coords, 0, SOLAR_MU, out);
      if (f.moon) bodyTide(x, y, z, coords, 3, LUNAR_MU, out);
      if (f.solidTides) {
        elasticTide(x,y,z,coords,0,SOLAR_MU,out);
        elasticTide(x,y,z,coords,3,LUNAR_MU,out);
      }
      if (f.srp) {
        const a = coords[0] - x, b = coords[1] - y, d = coords[2] - z;
        const pressure = 4.56e-6 * f.cr * f.srpAreaM2 / (1000 * massKg);
        sunlight = sunlightFraction(x,y,z,a,b,d);
        const factor = pressure * AU ** 2 / Math.sqrt(a*a + b*b + d*d) ** 3 * sunlight;
        out[3] -= factor * a; out[4] -= factor * b; out[5] -= factor * d;
        if (f.ecom && sunlight>0) solarResidual(f.ecom,state,a,b,d,Math.hypot(a,b,d),sunlight,out);
      }
    }
    if (f.relativity || f.antennaPowerW) {
      const r=Math.hypot(x,y,z), lightSpeed=299792.458;
      // Recoil from an ideal nadir-pointing transmitter, using net beam
      // power in watts. The other terms are Schwarzschild corrections.
      let radial = f.antennaPowerW / (1e6*lightSpeed*massKg*r), along=0;
      if (f.relativity) {
        const k=EARTH_MU/(lightSpeed**2*r**3);
        radial+=k*(4*EARTH_MU/r-state[3]**2-state[4]**2-state[5]**2);
        along=4*k*(x*state[3]+y*state[4]+z*state[5]);
      }
      out[3]+=radial*x+along*state[3];
      out[4]+=radial*y+along*state[4];
      out[5]+=radial*z+along*state[5];
    }
    if (f.drag && (f.extrapolateDrag || X*X + Y*Y + Z*Z < 7440**2)) {
      // WGS84 Bowring conversion. Density is in kg/m³ and speed in km/s.
      const e2 = 0.0066943799901413165, rho = Math.hypot(X, Y);
      const theta = Math.atan2(Z, rho * Math.sqrt(1 - e2));
      const latitude = Math.atan2(Z + 42.8413115133 * Math.sin(theta) ** 3, rho - 42.6976727072 * Math.cos(theta) ** 3);
      const alt = Z * Math.sin(latitude) + rho * Math.cos(latitude) -
        EARTH_RADIUS_KM * Math.sqrt(1 - e2 * Math.sin(latitude) ** 2);
      if (f.extrapolateDrag || alt < 1050) {
        const lon = Math.atan2(Y, X) / DEG, lst = (24 + 24 * fraction + lon / 15) % 24;
        // Preserve the full GTD7D density through 1000 km. Above the
        // model ceiling taper its boundary value without extrapolation.
        const blend = f.extrapolateDrag ? 1 : clamp((1050 - alt) / 50, 0, 1);
        const height = f.extrapolateDrag ? Math.max(120,alt) : clamp(alt,120,1000);
        const density = f.densityScale * blend * blend * (3 - 2 * blend) *
          massDensity(doy, fraction * 86400, height, latitude / DEG, lon, lst, f107a, f107, ap);
        const a = state[3] + SPIN * y, b = state[4] - SPIN * x, d = state[5];
        const k = 500 * density * f.cd * f.dragAreaM2 / massKg * Math.hypot(a,b,d);
        out[3] -= k * a; out[4] -= k * b; out[5] -= k * d;
      }
    }
    if (burn) burn.apply(state, out, massKg);
    return sunlight;
  };
}

// A seven-day TEME-of-date arc changes orientation by microradians.
// Keep the integrator in the axes frozen at epoch. Rotate the state into
// the instantaneous axes for each force evaluation and rotate forces back.
// The position derivative also needs the frame rate at input and output.
const axesCache = new Map(),replayCache=new Map();
function replayAxes(ms){
  if(replayCache.has(ms))return replayCache.get(ms);
  const date=new astronomy.AstroTime(new Date(ms));
  const frame=earthFrame(ms,FORCE_DEFAULTS,{},false);
  const angle=astronomy.SiderealTime(date)*Math.PI/12-Math.atan2(frame.s,frame.c);
  const c=Math.cos(angle),s=Math.sin(angle);
  const basis=astronomy.Rotation_EQJ_EQD(date).rot.map(([x,y,z])=>[c*x+s*y,c*y-s*x,z]);
  if(replayCache.size>=512)replayCache.delete(replayCache.keys().next().value);
  replayCache.set(ms,basis);
  return basis;
}
export function dateAxes(ms) {
  if (axesCache.has(ms)) return axesCache.get(ms);
  const basis=transpose(inertialRotation(ttMillis(ms)));
  if (axesCache.size>=512) axesCache.delete(axesCache.keys().next().value);
  axesCache.set(ms,basis);
  return basis;
}

function frameHistory(epoch,modern) {
  const getAxes=modern?dateAxes:replayAxes;
  const basis=getAxes(epoch), cache=new Map(), frame={};
  function sample(t) {
    if (cache.has(t)) return cache.get(t);
    const now=getAxes(t);
    let a=0,b=0,d=0;
    // Sum the cross products of corresponding basis vectors to get
    // the antisymmetric part of R(date) R(epoch)^T.
    for (let i=0;i<3;i++) {
      const [x,y,z]=basis[i], [u,v,w]=now[i];
      a+=y*w-z*v; b+=z*u-x*w; d+=x*v-y*u;
    }
    const value=[a/2,b/2,d/2];
    if(cache.size>=512)cache.delete(cache.keys().next().value);
    cache.set(t,value);
    return value;
  }
  let hour,p,q,r,s;
  const rotation=new Float64Array(3), rate=new Float64Array(3);
  return ms=>{
    const t=ms/3600000, k=Math.floor(t), u=t-k;
    if (k!==hour) {
      p=sample((k-1)*3600000);q=sample(k*3600000);
      r=sample((k+1)*3600000);s=sample((k+2)*3600000);
      hour=k;
    }
    // Catmull-Rom on small rotation vectors gives a continuous rate.
    for (let i=0;i<3;i++) {
      const l=(r[i]-p[i])/2, m=3*(r[i]-q[i])-2*l-(s[i]-q[i])/2;
      const n=r[i]-q[i]-l-m;
      rotation[i]=q[i]+u*(l+u*(m+u*n));
      rate[i]=(l+u*(2*m+u*3*n))/3600;
    }
    frame.a=rotation[0];frame.b=rotation[1];frame.d=rotation[2];
    frame.da=rate[0];frame.db=rate[1];frame.dd=rate[2];
    return frame;
  };
}

// A TEME state carries the derivative in the moving axes. Maneuvers need
// physical velocity expressed on those axes. Use the integrator's frame
// rate at the event, so the correction is reversible at an arc restart.
export function temeRateVelocity(ms,position) {
  const {da,db,dd}=frameHistory(ms,true)(ms);
  const {x,y,z}=position;
  return [db*z-dd*y, dd*x-da*z, da*y-db*x];
}

function numericalOrbit(state, epoch, options, burn) {
  const evaluate=forceDerivative(options,burn);
  if (burn) options={...options,stopSeconds:burn.seconds,maxStepSeconds:10};
  if (!options.inertialAxes) return solveTrajectory(state,epoch,evaluate,options);
  const axes=frameHistory(epoch,options.iau), ref=axes(epoch);
  const [x,y,z]=state, initial=state.slice(),seed=state;
  initial[3]-=ref.db*z-ref.dd*y;
  initial[4]-=ref.dd*x-ref.da*z;
  initial[5]-=ref.da*y-ref.db*x;
  const local=new Float64Array(6), scratch=new Float64Array(3);
  const at=solveTrajectory(initial,epoch,(ms,y,out)=>{
    const f=axes(ms);
    tilt(f,y[0],y[1],y[2],local);
    tilt(f,y[3],y[4],y[5],scratch);
    // Evaluate thrust, drag and relativistic terms using physical velocity
    // on the date axes. Retain the old rate convention for archived models.
    local[3]=scratch[0]+(options.iau?0:f.db*local[2]-f.dd*local[1]);
    local[4]=scratch[1]+(options.iau?0:f.dd*local[0]-f.da*local[2]);
    local[5]=scratch[2]+(options.iau?0:f.da*local[1]-f.db*local[0]);
    const light=evaluate(ms,local,out);
    tilt(f,out[3],out[4],out[5],scratch,-1);
    out[0]=y[3];out[1]=y[4];out[2]=y[5];
    out[3]=scratch[0];out[4]=scratch[1];out[5]=scratch[2];
    return light;
  },options);
  return (ms,request)=>{
    const result=at(ms,request);
    if (!result) return null;
    // The hourly angle interpolant can be nonzero at its own origin
    // when ignition falls between knots. The supplied coordinate state
    // already uses the epoch axes. Never re-rotate that initial sample.
    if(ms===epoch&&options.iau)return {
      position:{x:seed[0],y:seed[1],z:seed[2]},
      velocity:{x:seed[3],y:seed[4],z:seed[5]},
      inertialVelocity:{x:initial[3],y:initial[4],z:initial[5]}
    };
    const f=axes(ms),p=result.position,v=result.velocity;
    const [x,y,z]=tilt(f,p.x,p.y,p.z,scratch);
    tilt(f,v.x,v.y,v.z,scratch);
    const state={position:{x,y,z},velocity:{x:scratch[0]+f.db*z-f.dd*y,
      y:scratch[1]+f.dd*x-f.da*z,z:scratch[2]+f.da*y-f.db*x}};
    if(options.iau)state.inertialVelocity={x:scratch[0],y:scratch[1],z:scratch[2]};
    return state;
  };
}

export function advancedTrajectory({ position: p, velocity: v }, epoch, settings, burn) {
  const options = normalizeForces(settings);
  const state = [p.x, p.y, p.z, v.x, v.y, v.z];
  if (!state.every(Number.isFinite) || !Number.isFinite(epoch)) throw new Error('Check the orbital state and epoch.');
  const at = numericalOrbit(state,epoch,options,burn);
  const tables = [options.eop, options.drag && options.weather].filter(t => t?.length);
  if (!tables.length) return at;
  return (time,request) => tables.every(rows => rows[0][0] <= Math.min(epoch, time) && rows.at(-1)[0] + DAY > Math.max(epoch, time))
    ? at(time,request) : null;
}

// First-order covariance propagation from independent equal component
// uncertainties in each Cartesian triplet. Paired central differences avoid
// a six-state variational system specific to a particular enabled force set.
export function orbitUncertainty(initial, epoch, time, settings) {
  const f = normalizeForces(settings), p = initial.position, v = initial.velocity;
  const y = [p.x, p.y, p.z, v.x, v.y, v.z];
  if (![...y, epoch, time].every(Number.isFinite) || Math.abs(epoch - time) > (f.arcDays??Infinity)*DAY) {
    throw new Error('Choose a valid uncertainty horizon within the selected numerical arc.');
  }
  for (const rows of [f.eop, f.drag && f.weather]) {
    if (rows?.length && (rows[0][0] > Math.min(epoch, time) || rows.at(-1)[0] + DAY <= Math.max(epoch, time))) {
      throw new Error('The selected uncertainty horizon extends beyond the pinned environment data.');
    }
  }
  const covariance = Array.from({ length: 6 }, () => Array(6).fill(0));
  function endpoint(k, step) {
    const input = y.slice();
    input[k] += step;
    const result = numericalOrbit(input,epoch,f)(time);
    if (!result) throw new Error('Uncertainty preview extends beyond the available orbit.');
    const a = result.position, b = result.velocity;
    return [a.x, a.y, a.z, b.x, b.y, b.z];
  }
  for (let k = 0; k < 6; k++) {
    const sigma = k < 3 ? f.sigmaPositionM : f.sigmaVelocityMps;
    if (!sigma) continue;
    const h = k < 3 ? 0.001 : 0.000001;
    const plus = endpoint(k, h), minus = endpoint(k, -h);
    const col = plus.map((value, i) => sigma * (value - minus[i]) / (2 * h));
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) covariance[i][j] += col[i] * col[j];
  }
  const rms = k => Math.sqrt(covariance[k][k] + covariance[k+1][k+1] + covariance[k+2][k+2]);
  return { covariance, positionRmsM: rms(0), velocityRmsMps: rms(3) };
}
