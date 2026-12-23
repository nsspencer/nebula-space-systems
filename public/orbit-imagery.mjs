import {releaseAssets} from './site-mode.mjs';

// Source credit stays in the bitmap even when annotations are turned off.
export function creditLandImage(output,source,height=output.height){
  const {eox,geoColor,himawari,meteosat,airs}=source?.dataset??{};
  if(!eox&&!geoColor&&!himawari&&!meteosat&&!airs)return;
  const c=output.getContext('2d'), w=output.width;
  const size=Math.max(9,Math.min(24,w/94)),pad=size*.45;
  const lines=eox?['EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH',
    '(Contains modified Copernicus Sentinel data 2016) · CC BY 4.0']:[];
  if(eox&&w>=800)lines.splice(0,2,lines.join(' '));
  const clouds=[geoColor&&'CIRA/NOAA GeoColor',himawari&&'JMA Himawari'].filter(Boolean);
  if(clouds.length)lines.push('Modified imagery via NASA GIBS · '+clouds.join(' · '));
  if(meteosat)lines.push('Contains modified EUMETSAT Meteosat products '+meteosat+' · CC BY 4.0');
  if(airs)lines.push('Polar cloud fraction · NASA Aqua AIRS via GIBS · '+airs+' UTC');
  c.save();
  c.setTransform(1,0,0,1,0,0);
  c.globalAlpha=1;c.globalCompositeOperation='source-over';
  c.font=size+'px sans-serif';c.textAlign='center';c.textBaseline='middle';
  const width=Math.min(w,Math.max(...lines.map(s=>c.measureText(s).width))+pad*2);
  const top=height-lines.length*size*1.3-pad;
  c.fillStyle='#010714cf';c.fillRect((w-width)/2,top,width,height-top);
  c.fillStyle='#f0f6ff';
  lines.forEach((s,i)=>c.fillText(s,w/2,top+pad/2+size*1.3*(i+.5),Math.max(1,width-pad*2)));
  c.restore();
}

// These daytime reference images are used when a current weather map is unavailable.
export const CLOUD_REGIONS = [
  { west: -180, east: -108, longitude: -137.2, product: 'GOES-West_ABI_GeoColor', time: '2026-12-12T21:00:00Z' },
  { west: -108, east: -36, longitude: -75.2, product: 'GOES-East_ABI_GeoColor', time: '2026-12-12T16:40:00Z' },
  { west: 72, east: 180, longitude: 140.7, product: 'Himawari_AHI_Band3_Red_Visible_1km', time: '2026-12-13T03:00:00Z' },
];

export function cloudRegion(longitude) {
  return CLOUD_REGIONS.find(region => longitude >= region.west && longitude < region.east);
}

// Keep the browser and offline cache on exactly the same grids and vintages.
export function tileArgs(key) {
  const match = key.match(/^(day|night|surface|cloud)\/([4-9]|1[0-3])\/(\d{1,4})\/(\d{1,5})(?:\?observed=([^&]+))?$/);
  if (!match) return null;
  const layer = match[1];
  const [z, y, x] = match.slice(2, 5).map(Number);
  const columns = layer === 'surface' ? 2 ** (z + 1) : 10 * 2 ** (z - 3);
  const supported = layer === 'surface' ? z >= 8 && z <= 13 : layer === 'cloud' ? z <= 6 : z <= 7;
  if (!supported || x >= columns || y >= columns / 2) return null;
  const time = match[5] ? new URLSearchParams('observed=' + match[5]).get('observed') : null;
  if (time !== null && (layer !== 'cloud' || !/^\d{4}-\d\d-\d\dT\d\d:\d0:00Z$/.test(time))) return null;
  return [layer, z, y, x, time];
}

export function tileSource(layer, z, y, x, weatherTime) {
  const base = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
  const path = `${z}/${y}/${x}`;
  if (layer === 'surface') {
    return {url: `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless/default/WGS84/${path}.jpg`};
  }
  if (layer === 'cloud') {
    const region = cloudRegion((x + 0.5) * 360 / (10 * 2 ** (z - 3)) - 180);
    if (!region || (!weatherTime && !releaseAssets.referenceClouds)) return null;
    const observed = weatherTime || region.time;
    return {observed, url: `${base}/${region.product}/default/${observed}/1km/${path}.png`};
  }
  return {url: layer === 'night'
    ? `${base}/VIIRS_Night_Lights/default/2016-01-01/500m/${path}.png`
    : `${base}/BlueMarble_NextGeneration/default/500m/${path}.jpg`};
}

// Integrate density (km) along an unobstructed ray to the top of the air.
// The two squared coordinates concentrate samples at low altitudes and near
// the geometric horizon. Both the ground and the sky use these columns.
// Density profiles follow Bruneton's Earth example, with distances in km.
// https://ebruneton.github.io/precomputed_atmospheric_scattering/atmosphere/demo/demo.cc.html
export function atmosphereColumns(width = 128, height = 64) {
  const radius = 6378.137, top = radius + 100;
  const data = new Float32Array(4 * width * height);
  for (let y = 0; y < height; y++) {
    const r = radius + 100 * (y / (height - 1)) ** 2;
    const horizon = -Math.sqrt(1 - (radius / r) ** 2);
    for (let x = 0; x < width; x++) {
      const mu = horizon + (1 - horizon) * (x / (width - 1)) ** 2;
      const b = r * mu;
      const length = Math.sqrt(b*b + (top - r) * (top + r)) - b;
      let air = 0, aerosol = 0, ozone = 0;
      // Concentrate steps around the closest point, including rays that
      // first descend through the atmosphere and exit on the opposite side.
      const closest = Math.max(0, -b);
      const start = -Math.sqrt(closest);
      const step = (Math.sqrt(Math.max(0, length - closest)) - start) / 64;
      for (let i = 0; i < 64; i++) {
        const t = start + (i + 0.5) * step;
        const d = closest + t * Math.abs(t);
        const ds = 2 * Math.abs(t) * step;
        const h = Math.sqrt(r*r + d*(d + 2*b)) - radius;
        air += Math.exp(-h / 8) * ds;
        aerosol += Math.exp(-h / 1.2) * ds;
        ozone += Math.max(0, 1 - Math.abs(h - 25) / 15) * ds;
      }
      const k = (x + y * width) * 4;
      data[k] = air;
      data[k + 1] = aerosol;
      data[k + 2] = ozone;
    }
  }
  return { data, width, height };
}

// Quiet-night emission profiles. Heights and Gaussian sigma in km, ordered
// OH, sodium D, O I green, O I red. Each vertical integral is normalized to 1.
// Each entry integrates from the tangent point out along a spherical chord.
export const glowProfiles = [[87,3.8],[91,4.1],[96,4.3],[250,38]];
export const glowGrid = {top:416, step:12, steps:200, levels:6};
export function emissionColumns() {
  const {top,step,steps,levels}=glowGrid;
  const width=top+1,height=steps+1+levels;
  const data=new Float32Array(width*height*4);
  const radius=6378.137;
  for(let x=0;x<width;x++){
    const tangent=radius+x;
    for(let y=1;y<=steps;y++){
      const d=(y-.5)*step;
      const h=Math.sqrt(tangent*tangent+d*d)-radius;
      const i=(y*width+x)*4;
      for(let k=0;k<4;k++){
        const [peak,sigma]=glowProfiles[k],z=(h-peak)/sigma;
        data[i+k]=data[i+k-4*width]+(Math.abs(z)<4.35?Math.exp(-.5*z*z)*step/(sigma*Math.sqrt(2*Math.PI)):0);
      }
    }
  }
  // Average full half-chords across 2..64 km pixel footprints for distant views.
  const full=steps*width*4;
  for(let level=1;level<=levels;level++){
    const n=2**level;
    for(let x=0;x<width;x++)for(let k=0;k<4;k++){
      let sum=0;
      for(let j=-n/2;j<=n/2;j++){
        const offset=4*Math.max(0,x+j)+k;
        if(offset<width*4)sum+=data[full+offset]*(Math.abs(j)===n/2?.5:1);
      }
      data[full+4*(level*width+x)+k]=sum/n;
    }
  }
  return {width,height,data};
}

// Wrap phases before GPU float conversion so pause, reverse and seek agree.
export function airglowPhase(time,out){
  const cycle=seconds=>(time%(seconds*1000))*(2*Math.PI/(seconds*1000));
  return out.set(cycle(43200),cycle(11880),cycle(2820),cycle(1440));
}

// Midplane of the approximate cloud volume and height of the single-layer
// fallback. Use the same reference surface for navigation and projection.
export const CLOUD_RADIUS = 1.0011;

// Find a daylight break in the current cloud map where an oblique beam is
// blocked but the overhead view is clear. Run only on explicit navigation.
export function cloudShadowView(clouds, ocean, sun) {
  if (!clouds?.data) return null;
  const rad = Math.PI/180, {width,height,data} = clouds;
  let best=0, view=null;
  for (let lat=-62;lat<=62;lat+=2) {
    const pitch=lat*rad, c=Math.cos(pitch), s=Math.sin(pitch);
    const row=Math.floor((lat+90)*height/180);
    for (let lon=-180;lon<180;lon+=2) {
      const yaw=lon*rad, along=sun.x*Math.cos(yaw)+sun.y*Math.sin(yaw);
      const mu=c*along+s*sun.z;
      if (mu<.16 || mu>.78) continue;
      const east=sun.y*Math.cos(yaw)-sun.x*Math.sin(yaw), north=c*sun.z-s*along;
      const range=(CLOUD_RADIUS-1)/mu;
      const dx=Math.round(east*range*width/(2*Math.PI*c));
      const dy=Math.round(north*range*height/Math.PI);
      const x=Math.floor((lon+180)*width/360);
      let contrast=0, dense=0;
      for(let j=-6;j<=6;j++) {
        const y=row+Math.round(j*height/900);
        if (y<0 || y>=height || y+dy<0 || y+dy>=height) continue;
        for(let i=-6;i<=6;i++) {
          const k=(width+x+Math.round(i*width/(1800*c)))%width;
          const direct=data[y*width+k], upSun=data[(y+dy)*width+(width+k+dx)%width];
          if (direct>160) dense++;
          if (upSun>166 && direct<157) contrast+=(upSun-direct)*(upSun-166);
        }
      }
      const water=ocean?.data[Math.floor(row*ocean.height/height)*ocean.width+Math.floor(x*ocean.width/width)] ?? 0;
      // Leave enough open ground to see a shadow separate from its cloud.
      const opening=1/(1+32*(dense/169-.32)**2);
      const score=contrast*(1-.72*water/255)*Math.sqrt(mu)*opening;
      if (score>best) { best=score; view={yaw,pitch}; }
    }
  }
  return view;
}

// Run only on request. Look for a sunlit patch with coherent motion and
// visible cloud edges, so the camera doesn't zoom into clear sky or fog.
export function movingCloudView(flow, clouds, sun) {
  if (!flow || !clouds?.data) return null;
  const rad = Math.PI / 180;
  let best = 0, view = null;
  for (let y = 25; y < 155; y += 4) {
    const pitch = (y - 89.5) * rad;
    const cos = Math.cos(pitch);
    for (let x = 0; x < 360; x += 4) {
      const yaw = (x - 179.5) * rad;
      const light = cos * (sun.x * Math.cos(yaw) + sun.y * Math.sin(yaw)) + sun.z * Math.sin(pitch);
      if (light < 0.18) continue;
      let east = 0, north = 0, sum = 0, squares = 0;
      for (let j = y - 3; j <= y + 3; j++) {
        const row = Math.floor((j + 0.5) * clouds.height / 180) * clouds.width;
        for (let i = x - 3; i <= x + 3; i++) {
          const col = (i + 360) % 360;
          const k = (j * 360 + col) * 4;
          east += (flow[k] - 128) * cos;
          north += flow[k + 1] - 128;
          const value = clouds.data[row + Math.floor((col + 0.5) * clouds.width / 360)];
          sum += value;
          squares += value * value;
        }
      }
      const score = Math.hypot(east, north) * Math.sqrt(Math.max(0, squares - sum * sum / 49)) * Math.sqrt(light);
      if (score > best) {
        best = score;
        view = { yaw, pitch };
      }
    }
  }
  return view;
}

// The live estimate extrapolates each scan by at most an hour. During
// time-lapse, follow the measured field over a longer path so weather
// systems can cross a visible distance even at whole-Earth scale.
export const CLOUD_CYCLE_HOURS = 3;
const CLOUD_BLEND_HOURS = 1 / 3;
export function setCloudClock(clock, weather, now, replayStart, simulatedLead = 0) {
  if (!weather.motion) {
    clock.set(0, 0, 0, 0);
    return;
  }
  const utc = weather.serverTime + Math.max(0, now - weather.receivedAt);
  const mode = weather.cloudMode ?? 'estimate';
  const fraction = mode === 'replay' ? Math.min(1, (Math.max(0, now - replayStart) % 20000) / 18000)
    : mode === 'observed' ? 0 : 1;
  const hours = mode === 'estimate' ? Math.max(0, simulatedLead) / 3600000 : 0;
  const phase = hours % CLOUD_CYCLE_HOURS;
  const t = Math.max(0, 1 - (CLOUD_CYCLE_HOURS - phase) / CLOUD_BLEND_HOURS);
  clock.set((utc - weather.motion.epoch) / 60000, fraction, phase, t * t * (3 - 2 * t));
}

function polarReadout({polar,footprint}){
  if(!footprint)return '';
  const percent=n=>n>99.999 && n<100?'>99.999%':n.toFixed(n>99.99?3:2)+'%';
  const lines=['','Observed area · '+percent(footprint.combined)+' of Earth (including clear skies)',
    'Geostationary alone · '+percent(footprint.geo)];
  if(polar){
    for(const key of ['north','south']){
      const dates=polar[key];
      lines.push((key==='north'?'Arctic':'Antarctic')+' · '+(dates.length?
        dates.join(' / ')+' UTC · '+percent(footprint[key]):polar.refreshing?'checking':'unavailable'));
    }
    lines.push('Aqua AIRS daily composites · area poleward of 60°. Individual passes can be older than the scans above. Polar data stay fixed during time-lapse.');
  }
  return '\n'+lines.join('\n');
}

// Geostationary ages and polar composite dates are independent of playback.
export function cloudReadout(weather, now, rate = 1) {
  const { observations, status, serverTime, receivedAt } = weather;
  if(weather.offline&&observations?.Snapshot){
    const utc=new Date(observations.Snapshot).toISOString().slice(0,16).replace('T',' ');
    return {status:'cached',label:'Cloud snapshot',short:utc.slice(0,10),note:'Static cloud coverage · '+utc+' UTC. No updates or estimated motion.'};
  }
  const entries = Object.entries(observations ?? {});
  if (!entries.length) {
    const checking = status === 'checking';
    if (!checking && !releaseAssets.referenceClouds) return {
      status, label:'Clouds unavailable', short:'No feed',
      note:'No current observations. Missing clouds do not imply clear skies.',
    };
    return { status, label: checking ? 'Checking cloud imagery' : 'Reference clouds',
      short: checking ? 'Checking' : 'Reference', note: checking ? 'Loading satellite observations…' : 'Showing bundled reference clouds.' };
  }
  const utc = serverTime + Math.max(0, now - receivedAt);
  const age = entries.map(([, time]) => Math.max(0, Math.floor((utc - time) / 60000)));
  const min = Math.min(...age), max = Math.max(...age);
  const cached = max >= 60 || status === 'cached';
  const partial = entries.length < 5;
  const range = min === max ? String(max) : min + '–' + max;
  const polar=weather.polar?.north?.length || weather.polar?.south?.length;
  const ages=polar?'GEO '+range+'m · Polar daily':range+' min old';
  const prefix = cached ? 'Cached clouds' : partial ? 'Partial clouds' : 'Clouds';
  const missing = ['GOES West','GOES East','Meteosat','Indian Ocean','Himawari'].filter(key=>!observations[key]);
  const note = entries.map(([region, time]) => region + ' · ' + new Date(time).toISOString().slice(0, 16).replace('T', ' ') + ' UTC').join('\n')
    + (weather.previews?.length ? '\nReduced resolution for '+weather.previews.join(', ')+'.' : '')
    + (partial && missing.length ? '\nNo observations for '+missing.join(', ')+'. Missing coverage does not mean clear skies.' : '')
    + polarReadout(weather);
  if (weather.motion && weather.cloudMode !== 'observed') {
    const tracked = Object.keys(weather.motion.from);
    const loop = weather.cloudMode === 'replay';
    if (!loop && rate > 1) {
      const source = cached ? 'Cached scans' : partial ? 'Partial scans' : 'Scans';
      return { status: cached ? 'cached' : status, label: 'Simulated drift · ' + rate + '×',
        short: 'Drift · ' + rate + '×',
        note: source + ' · ' + range + ' min old.\nMotion tracked over ' + tracked.join(', ')
          + '.\nDrift repeats every three simulated hours, with a 20-minute blend. This animation cannot predict future cloud cover.\n' + note };
    }
    const name = loop ? 'Cloud loop' : cached ? 'Cached estimate' : partial ? 'Partial estimate' : 'Cloud estimate';
    return { status: cached ? 'cached' : status, label: name + ' · ' + (polar?ages:'scans '+range+'m old'),
      short: (loop ? 'Loop' : cached ? 'Cached' : 'Est.') + ' · ' + range + 'm',
      note: 'Tracking ' + tracked.join(', ') + '.\n'
        + (max >= 60 ? 'Older scans stop moving at 60 minutes.\n' : '') + note };
  }
  return { status: cached ? 'cached' : status,
    label: prefix + ' · ' + ages, short: cached ? 'Cached' : partial ? 'Partial' : polar?'GEO '+range+'m':range + 'm old',
    note };
}
// IGRF-14 centered dipole for 2025, 80.8 N 72.8 W, in viewer axes.
export const auroraPole = [Math.cos(80.8*Math.PI/180)*Math.cos(72.8*Math.PI/180),
  Math.sin(80.8*Math.PI/180),Math.cos(80.8*Math.PI/180)*Math.sin(72.8*Math.PI/180)];
// A small, fixed lattice for smoothly evolving regions of precipitation.
// Clock offsets wrap at the texture period, even when scrubbing across UTC days.
export const auroraSize=128;
export function auroraLattice() {
  const bytes=new Uint8Array(auroraSize*auroraSize*4);
  let seed=0x813922ae;
  for(let i=0;i<bytes.length;i++){
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
    bytes[i]=seed>>>24;
  }
  return bytes;
}
export function auroraPhase(t,out) {
  const shift=seconds=>(t%(seconds*1000*auroraSize))/(seconds*1000);
  return out.set(shift(1171),shift(413),shift(139),shift(37));
}
export const auroraShader = /* glsl */ `
  uniform float auroraActivity;
  uniform vec4 auroraClock;
  uniform sampler2D auroraNoise;
  const vec3 magneticPole=vec3(${auroraPole.join(',')});
  vec4 polarField(vec2 p) {
    vec2 u=fract(p);
    vec2 cell=floor(p)+u*u*(3.-2.*u);
    return textureLod(auroraNoise,(cell+.5)/${auroraSize.toFixed(1)},0.)*2.-1.;
  }
  // One half chord, d measured outwards from closest approach. Clip to
  // camera and Earth, and reject rays outside both dark polar caps.
  vec3 curtains(vec3 closest, vec3 dir, float radius, float d0, float d1) {
    float activity=auroraActivity;
    if(activity<=0. || radius>=6748.137) return vec3(0.);
    float r2=radius*radius;
    float a=max(d0,sqrt(max(0.,6466.137*6466.137-r2)));
    float b=min(d1,sqrt(max(0.,6748.137*6748.137-r2)));
    if(a>=b)return vec3(0.);
    vec3 first=closest+a*dir, last=closest+b*dir;
    float pole=max(abs(dot(first,magneticPole)),abs(dot(last,magneticPole)));
    if(pole<6466.*(.90-.133*activity) ||
       min(dot(first,sunDirection),dot(last,sunDirection)) > 0.)return vec3(0.);
    vec3 east=normalize(cross(magneticPole,sunDirection));
    vec3 noon=cross(east,magneticPole);
    vec4 t=auroraClock;
    vec3 sum=vec3(0.);
    // Spend most samples in the thin lower sheets. The much smoother
    // upper emission can use wider steps and skip the fine structure.
    float boundary=clamp(sqrt(max(0.,6563.137*6563.137-r2)),a,b);
    float span=boundary-a;
    float samples=lowDetail?mix(7.,16.,smoothstep(100.,760.,span)):mix(10.,29.,smoothstep(100.,760.,span));
    int lower=span>0.?int(ceil(samples)):0;
    int upper=b>boundary?(lowDetail?3:5):0;
    float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    for(int i=0;i<lower+upper;i++){
      bool high=i>=lower;
      float ds=high?(b-boundary)/float(max(1,upper)):span/samples;
      float width=high?1.:min(1.,samples-float(i));
      float u=float(high?i-lower:i)+width*(.5+.78*(fract(jitter+float(i)*.618034)-.5));
      float d=(high?boundary:a)+ds*u;
      ds*=width;
      float r=sqrt(r2+d*d),h=r-6378.137;
      vec3 n=(closest+dir*d)/r;
      float night=1.-smoothstep(-.23,-.015,dot(n,sunDirection));
      float lat=dot(n,magneticPole);
      // L-shell relation r = L cos^2(latitude). Map to 110 km.
      float rho=sqrt(max(0.,(1.-lat*lat)*6488.137/r));
      vec2 p=normalize(vec2(dot(n,noon),dot(n,east))+vec2(1.e-7));
      float x=rho-(.311+.153*activity-.054*p.x);
      if(abs(x)>.092 || night<=0.)continue;

      // Magnetic local time on a circle, so neither the pole nor the
      // midnight meridian leaves a seam. Conjugate ovals share broad
      // structure but have different smaller folds and patches.
      vec4 sector=polarField(p*2.35+vec2(t.x,18.));
      vec4 region=polarField(p*9.4+vec2(-t.y,lat*.26)+.44*sector.xy);
      float midnight=1.-smoothstep(-.85,.42,p.x);
      float dawn=smoothstep(.04,.9,-p.y);
      float activeZone=smoothstep(-.41,.57,sector.y+.56*region.x+.45*activity-.26+.17*midnight);
      // A drifting large-scale bend carries the smaller folds with it.
      float center=x+.021*sector.x+.008*region.y;
      if(abs(center)>.068)continue;
      float strength=(.015+.98*activeZone*activeZone)*(.26+.74*midnight);
      float red=(h-238.)/58.;
      float sheet=center/.021;
      float oxygen=exp2(-red*red-sheet*sheet)*(.0012+.0055*activity*activity);
      sum+=ds*night*strength*oxygen*vec3(.94,.105,.16);
      if(high || abs(center)>.044)continue;
      vec2 flow=p*28.+vec2(lat*1.8,t.z)+.69*region.zw;
      vec4 fold=polarField(flow+center*vec2(16.,-23.));
      vec2 rays=polarField(p*198.+vec2(t.w,lat*4.)+fold.xy*1.28).xy;
      float arc=center+(.0028+.0017*region.w)*fold.x+.00036*rays.y;
      // Only local pieces of the main sheet brighten. A second strand
      // can separate, converge or disappear independently along its length.
      float branch=center+.021*region.z+.010*sector.z+.004*fold.w;
      float split=smoothstep(.02,.83,region.w+.36*fold.z+.28*activity);
      // Widen an unresolved crossing, retaining a narrow edge when
      // looking along the arc. Preserve its integrated brightness.
      float across=abs(dot(dir,magneticPole)-lat*dot(dir,n))/max(.19,rho);
      float w=.00097+ds*(.000016+.000057*across);
      float core=arc/w,edge=branch/(w+.0009);
      float resolve=1.-smoothstep(10.,48.,ds);
      float streak=max(.05,.76+.40*fold.y+(.19+.38*resolve)*rays.x);
      float curtain=(exp2(-core*core)*streak+.66*split*exp2(-edge*edge))*.0017/w;
      // A soft apron has its own width and moves off the arc as it fades.
      float veil=(center+.006*region.z)/(.014+.006*region.y);
      float diffuse=exp2(-veil*veil)*(.5+.27*region.w+.21*fold.z);
      // Dawn favors diffuse patches over narrow, discrete dusk arcs.
      float peak=113.+5.*region.x+3.*fold.z;
      float g=(h-peak)/(h<peak?5.:21.+8.*region.z);
      float violet=(h-101.)/6.;
      vec3 emission=vec3(.21,1.,.44+.16*smoothstep(113.,156.,h))*exp2(-g*g)*(curtain*(1.-.64*dawn)+(.048+.072*dawn)*diffuse)
                   +vec3(.60,.14,.78)*exp2(-violet*violet)*curtain*activity*activity*.22;
      sum+=ds*night*strength*emission;
    }
    return sum*(.00205*activity);
  }
`;

