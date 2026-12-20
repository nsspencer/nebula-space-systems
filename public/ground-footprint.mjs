// Geometric footprint on a zero-height WGS84 ellipsoid. The same fragment
// calculation runs in both projections, so crossings of a pole or the
// antimeridian require no contour stitching or CPU-side gridding.
import { RAD, OMEGA, LIGHT_SPEED_KM_S as C } from './component-math.mjs';
const R = 6371, A = 6378.137, B = 6356.752314245;
const shifted = ['#ff795c','#e8efeb','#429bff'];
export const footprintColors = {
  outline: ['#73ecff','#73ecff','#73ecff'],
  delay: ['#4169ee','#31dcd2','#ffce69'],
  doppler: shifted,
  dopplerFactor: shifted,
};

export function footprintSettings({mask=0,halfCone=90,metric='outline',frequencyMHz=2200}={}) {
  if (!Number.isFinite(mask) || mask<0 || mask>=90) throw new Error('Choose a minimum elevation from 0° to less than 90°.');
  if (!Number.isFinite(halfCone) || halfCone<=0 || halfCone>90) throw new Error('Choose a nadir half-cone above 0° and up to 90°.');
  if (!Object.hasOwn(footprintColors,metric)) throw new Error('Choose a supported footprint metric.');
  if (!Number.isFinite(frequencyMHz) || frequencyMHz<.000001 || frequencyMHz>1e9) throw new Error('Check the carrier in MHz.');
  return {mask,halfCone,metric,frequencyMHz};
}

// Spherical-cap equivalents for radius and area. A nadir half-cone wider
// than the limb does not extend the footprint beyond the visible surface.
export function coverageFootprint(altitudeKm,elevationDegrees,halfCone=90) {
  const h=Math.max(0,altitudeKm);
  const elevation=Math.min(90,Math.max(0,elevationDegrees))*RAD;
  const cone=Math.min(90,Math.max(0,halfCone))*RAD;
  const ratio=R/(R+h);
  const limb=Math.acos(ratio*Math.cos(elevation))-elevation;
  const sensor=Math.asin(Math.min(1,Math.sin(cone)/ratio))-cone;
  const angle=h>0?Math.max(0,cone>=Math.asin(ratio)?limb:Math.min(limb,sensor)):0;
  const fraction=Math.sin(angle/2)**2;
  return {angle,radiusKm:R*angle,areaKm2:4*Math.PI*R*R*fraction,fraction};
}

// Display ranges bound the instantaneous values. The legend labels are
// scale endpoints, not a statistical min/max reduction over rendered pixels.
function rangeBounds(h,radius,mask,cone) {
  // At the subpoint an enclosing sphere with the largest principal radius
  // (A²/B) bounds the distance to the elevation-mask horizon.
  const curvature=A*A/B;
  const elevated=curvature*Math.sin(mask);
  const square=h*(2*curvature+h);
  const limb=square/(Math.sqrt(elevated*elevated+square)+elevated);
  // A cone that intersects the inscribed sphere reaches the ellipsoid
  // sooner. Use the inner principal radius tangent at the subpoint, with
  // a small allowance for geocentric/geodetic nadir misalignment.
  const inner=B*B/A;
  const tilt=Math.asin(Math.min(1,(A*A-B*B)/(2*B*radius)));
  const ray=cone+tilt;
  if (ray>=Math.asin(inner/(inner+h))) return limb;
  const along=(inner+h)*Math.cos(ray);
  const diff=h*(2*inner+h);
  return Math.min(limb,diff/(along+Math.sqrt(Math.max(0,along*along-diff))));
}

export function footprintFrame(focus,settings) {
  if (!focus || !settings || !(focus.altitude>0)) return null;
  const {position:p,track:v,altitude:h}=focus;
  const radius=Math.hypot(p.x,p.y,p.z);
  if (!(radius>0) || !Number.isFinite(radius+h+v.x+v.y+v.z)) return null;
  const {mask,halfCone,metric,frequencyMHz}=settings;
  const cone=halfCone*RAD,elevation=mask*RAD;
  // rideState.track is the inertial velocity expressed on ECEF axes.
  // Subtract the rotating frame's velocity before projecting along the ray.
  const vx=v.x+OMEGA*p.y,vy=v.y-OMEGA*p.x,vz=v.z;
  let min=null,max=null;
  let offset=0,scale=0;
  if(metric==='delay') {
    const far=Math.max(h+0.000001,rangeBounds(h,radius,elevation,cone));
    min=h*1000/C;
    max=far*1000/C;
    offset=h;
    scale=1/(far-h);
  } else if(metric==='doppler'||metric==='dopplerFactor') {
    const radial=Math.abs((p.x*vx+p.y*vy+p.z*vz)/radius);
    const tangent=Math.sqrt(Math.max(0,vx*vx+vy*vy+vz*vz-radial*radial));
    // At the receiver the ellipsoid normal may differ slightly from
    // the geocentric radius. Bound that angle across all latitudes.
    const tilt=Math.asin((A*A-B*B)/(2*B*B));
    const limb=Math.asin(Math.min(1,A/radius*Math.cos(Math.max(0,elevation-tilt))));
    const bound=Math.min(cone,limb,Math.atan2(tangent,radial));
    const rate=Math.max(1e-8,radial*Math.cos(bound)+tangent*Math.sin(bound));
    const factor=metric==='dopplerFactor';
    const delta=rate/C*(factor?1:frequencyMHz*1e6);
    min=(factor?1:0)-delta;
    max=(factor?1:0)+delta;
    // Normalize the signed rate directly. Subtracting 1 from a near-unity
    // Doppler factor in a float shader would erase slow motion.
    scale=-.5/rate;
  }
  return {...settings,...coverageFootprint(h,mask,halfCone),colors:footprintColors[metric],
    min,max,vx,vy,vz,offset,scale};
}

export function footprintUniforms() {
  const u={
    signalPosition:{value:new Float32Array(3)},
    signalVelocity:{value:new Float32Array(3)},
    signalLimits:{value:new Float32Array(4)},
    signalScale:{value:new Float32Array(2)},
    signalMode:{value:0},
  };
  return {uniforms:u,update(focus,settings) {
    const f=footprintFrame(focus,settings);
    if(!f){u.signalMode.value=0;return null;}
    const p=focus.position;
    // World axes used by Three.js are (ECEF x, ECEF z, -ECEF y).
    u.signalPosition.value.set([p.x,p.z,-p.y]);
    u.signalVelocity.value.set([f.vx,f.vz,-f.vy]);
    u.signalLimits.value.set([Math.sin(f.mask*RAD),Math.cos(f.mask*RAD),Math.sin(f.halfCone*RAD),Math.cos(f.halfCone*RAD)]);
    u.signalScale.value.set([f.offset,f.scale]);
    u.signalMode.value=f.metric==='outline'?1:f.metric==='delay'?2:3;
    return f;
  }};
}

// The compositor and the CSS legend share sRGB colors.
function color(value) {
  return 'vec3('+value.slice(1).match(/../g).map(hex=>(parseInt(hex,16)/255).toFixed(6)).join(',')+')';
}
export const footprintShader = /* glsl */ `
  uniform int signalMode;
  uniform vec3 signalPosition, signalVelocity;
  uniform vec4 signalLimits;
  uniform vec2 signalScale;
  vec4 signalOverlay(vec3 n) {
    const float polar2 = ${B*B/(A*A)};
    // n is the *geodetic* normal, in renderer coordinates.
    vec3 station = vec3(n.x, n.y*polar2, n.z) * (${A} * inversesqrt(1.0 - (1.0-polar2)*n.y*n.y));
    vec3 ray = signalPosition - station;
    vec3 radial = normalize(signalPosition);
    // Distances to the two angular boundaries, times slant range. Using
    // sine differences keeps narrow cones and near-zenith masks stable.
    float el = dot(n,ray)*signalLimits.y - length(cross(n,ray))*signalLimits.x;
    float cone = dot(radial,ray)*signalLimits.z - length(cross(radial,ray))*signalLimits.w;
    float edge = min(el,cone);
    float px = edge / max(fwidth(edge), 1.e-6);
    float inner = smoothstep(-.6,.6,px);
    float rim = 1. - smoothstep(.35,1.42,abs(px));
    float halo = 1. - smoothstep(.65,2.7,abs(px));
    vec3 ink = ${color(footprintColors.outline[0])};
    float alpha = .115;
    if (signalMode > 1) {
      float distanceKm = max(length(ray),.000001);
      float t = signalMode == 2 ? (distanceKm - signalScale.x) * signalScale.y
        : .5 + dot(ray,signalVelocity) * signalScale.y / distanceKm;
      vec3 low = signalMode == 2 ? ${color(footprintColors.delay[0])} : ${color(shifted[0])};
      vec3 mid = signalMode == 2 ? ${color(footprintColors.delay[1])} : ${color(shifted[1])};
      vec3 high = signalMode == 2 ? ${color(footprintColors.delay[2])} : ${color(shifted[2])};
      ink = mix(mix(low,mid,clamp(t*2.,0.,1.)),high,clamp(2.*t-1.,0.,1.));
      float width = max(.000001,fwidth(t));
      float line = 1. - smoothstep(.1,.95,abs(fract(8.*t+.5)-.5)/(8.*width));
      line *= smoothstep(.000001,.00001,width) * (1. - smoothstep(.013,.06,width));
      ink = mix(ink,vec3(.02,.12,.21),.24*line);
      alpha = .71;
    }
    ink = mix(ink,vec3(.015,.075,.13),.65*halo);
    ink = mix(ink,signalMode==1 ? ${color(footprintColors.outline[0])} : vec3(.94,1.,1.),rim);
    return vec4(ink,max(alpha*inner,max(.42*halo,.97*rim)));
  }
`;
