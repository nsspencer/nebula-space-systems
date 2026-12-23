import * as THREE from 'three';
import {sizeSurface} from './display.mjs';
import {rotateGuide,pathCadence,pathCapacity,pathStroke,pathTimes} from './workspace-view.mjs';
import {surfacePath} from './surface-geodesy.mjs';
import {beamEndpoint} from './instrument-math.mjs';
import {conversionFactor} from './unit-catalog.mjs';
import {pathQuantities,rampFraction,rampColor,rampStops,markerOutput,visualDefaults,markerSettings,markerBindings,activeWindow,graphicsRoles,catalogStyleMap,catalogColors} from './workspace-view.mjs';
import { EARTH_RADIUS_KM } from './orbit-camera.mjs';
import {trackExtent} from './ground-map.mjs';
import { prepareCatalog, stateAt, eventStateAt, earthPosition, earthGeodetic, satelliteRecord } from './astro.mjs';
import {sampledState} from './trajectory.mjs';
import {project as skyXY} from './astro.mjs';
import {locationAt,geodeticWGS84,movingStation} from './geography.mjs';
import {meanSiderealRotation,solarIllumination,sunVector} from './forces.mjs';
import {discFraction} from './component-math.mjs';
import { orbitalSnapshot, mapHistorySampler } from './orbit-catalog.mjs';

// A north-up, equidistant sky chart. Keep cached vertices in unit radii
// so a pane resize or capture scales them without changing the look angles.
export function skyProjection(point,time,chart,minElevation=0){
  const rad=Math.PI/180,route=point?.geometry?.kind==='route'?point.geometry:null;
  function station(t){
    const location=point&&locationAt(point,t);
    if(!location)return;
    const lat=location.latitude*rad,lon=location.longitude*rad;
    return {location,fixed:geodeticWGS84({latitude:lat,longitude:lon,height:location.heightKm??0}),
      sl:Math.sin(lon),cl:Math.cos(lon),sb:Math.sin(lat),cb:Math.cos(lat)};
  }
  const current=station(time),at=t=>!route||t===time?current:station(t);
  const rate=route&&current?movingStation(point,time)?.rate:[0,0,0];
  function look(p,v,t=time){
    const s=at(t);
    if(!s||!p)return;
    const x=p.x-s.fixed.x,y=p.y-s.fixed.y,z=p.z-s.fixed.z,r=Math.hypot(x,y,z);
    if(!(r>1e-8))return;
    const plane=x*s.cl+y*s.sl,east=y*s.cl-x*s.sl,north=z*s.cb-plane*s.sb;
    const el=Math.atan2(plane*s.cb+z*s.sb,Math.hypot(east,north)),az=Math.atan2(east,north);
    const [a,b]=skyXY(az,el);
    const dr=v&&(t===time?rate:route?movingStation(point,t)?.rate:rate);
    return {x:a,y:b,visible:el>=minElevation*rad,azimuth:(az/rad+360)%360,elevation:el/rad,range:r,
      rangeRate:dr?(x*(v.x-dr[0])+y*(v.y-dr[1])+z*(v.z-dr[2]))/r:undefined};
  }
  function tangent(p,v){
    // Use both the local axis rotation and translation of the observer.
    const sample=d=>look({x:p.x+v.x*d,y:p.y+v.y*d,z:p.z+v.z*d},null,time+1000*d);
    const a=sample(-.125),b=sample(.125);
    if(a&&b)return [(b.x-a.x)*chart.r*4,(b.y-a.y)*chart.r*4];
  }
  function split(start,end,mark){
    if(!route)return;
    for(const [rows,col] of [[route.vertices,3],[route.gaps??[],0],[route.gaps??[],1]]){
      let lo=0,hi=rows.length;
      while(lo<hi){const i=(lo+hi)>>>1;if(rows[i][col]<start)lo=i+1;else hi=i;}
      for(let i=lo;i<rows.length&&rows[i][col]<=end;i++)mark(rows[i][col]);
    }
  }
  const pixel=q=>q?.visible?{x:chart.x+q.x*chart.r,y:chart.y+q.y*chart.r}:undefined;
  function direction(p){
    if(!current)return null;
    const {fixed,sl,cl,sb,cb}=current;
    const x=p[0]-fixed.x,y=p[1]-fixed.y,z=p[2]-fixed.z,r=Math.hypot(x,y,z);
    if(!(r>1e-8))return null;
    const plane=x*cl+y*sl;
    return [(y*cl-x*sl)/r,(z*cb-plane*sb)/r,(plane*cb+z*sb)/r];
  }
  function atRange(x,y,r){
    if(!current||!(r>0))return;
    const {fixed,sl,cl,sb,cb}=current;
    const dx=(x-chart.x)/chart.r,dy=(chart.y-y)/chart.r,d=Math.hypot(dx,dy);
    if(d>1-minElevation/90+1e-12)return;
    const u=r*Math.cos(d*Math.PI/2),k=d?r*Math.sin(d*Math.PI/2)/d:0;
    const e=dx*k,n=dy*k,a=u*cb-n*sb;
    return [fixed.x+cl*a-sl*e,fixed.y+sl*a+cl*e,fixed.z+sb*u+cb*n];
  }
  return {observer:current?.location,point,minElevation,chart,look,pixel,tangent,split,direction,atRange};
}

// An ECEF segment sweeps the short great-circle arc between its two
// directions. Clip that arc analytically to the elevation cone before
// sampling. Both ends can be outside the mask while the middle is visible.
export function skyGuide(sky,from,to){
  if(!sky.observer)return;
  const a=sky.direction(from),b=sky.direction(to),{chart}=sky;
  const threshold=Math.sin(sky.minElevation*Math.PI/180);
  function pixel(e,n,u){
    const [x,y]=skyXY(Math.atan2(e,n),Math.atan2(u,Math.hypot(e,n)));
    return {x:chart.x+chart.r*x,y:chart.y+chart.r*y};
  }
  function point(v){
    if(v&&v[2]>=threshold-1e-13)return {marker:pixel(...v)};
  }
  if(!a||!b)return point(a??b);
  if(a[2]<0&&b[2]<0)return;
  const dot=a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  let e=b[0]-a[0]*dot,n=b[1]-a[1]*dot,u=b[2]-a[2]*dot;
  const sine=Math.hypot(e,n,u);
  // A ray from the observer has one screen position. Never join two
  // antipodal directions through an artificial arc across the sky.
  if(sine<1e-10)return point(a)??point(b);
  e/=sine;n/=sine;u/=sine;
  const span=Math.atan2(sine,dot);
  let lo=0,hi=span;
  if(a[2]<threshold||b[2]<threshold){
    const peak=Math.hypot(a[2],u);
    if(peak<threshold||peak===0)return;
    const half=Math.acos(threshold/peak);
    let center=Math.atan2(u,a[2]);
    if(center+half<0)center+=2*Math.PI;
    lo=Math.max(0,center-half);hi=Math.min(span,center+half);
    if(hi<=lo)return;
  }
  const steps=Math.max(1,Math.ceil((hi-lo)*Math.sqrt(chart.r)));
  const path=[];
  for(let i=0;i<=steps;i++){
    const t=lo+(hi-lo)*i/steps,x=Math.cos(t),y=Math.sin(t);
    path.push(pixel(a[0]*x+e*y,a[1]*x+n*y,a[2]*x+u*y));
  }
  return {path,clipped:hi<span};
}

const ROTATION = 7.292115e-5;
const MAP_SEGMENTS = 64;
// Studio overlays and comparison panes use their own trajectory resolver.
// Cache geographic points by that resolver, object and absolute epoch. Do not
// depend on previous rendered frames: pausing, scrubbing and seeks must agree.
const overlayHistory = new WeakMap();
export function invalidateMapTrails(sample) {
  overlayHistory.delete(sample);
}
function mapOverlayTrail(c,map,k,settings,pose,pt,style,time,id,sample) {
  const {trailSeconds,trailPixels,trailOpacity,trailFade} = settings;
  if (!Number.isFinite(pose.longitude) || !Number.isFinite(pose.latitude)) return;
  let cache = overlayHistory.get(sample);
  if (!cache) overlayHistory.set(sample, cache = {points:new Map(),bytes:0});
  const slots = 1 + Math.min(MAP_SEGMENTS, Math.max(6,Math.ceil(trailSeconds/25)));
  const step = 1000 * trailSeconds / (slots-1);
  // A small circular array per object avoids creating a string per point, or
  // evicting the entire previous frame on every draw of a dense comparison.
  let points = cache.points.get(id);
  if ((!points || points.length < 3*slots) && cache.bytes + 24*slots <= 8*1024*1024) {
    cache.bytes -= points?.byteLength ?? 0;
    points = new Float64Array(3*slots).fill(NaN);
    cache.bytes += points.byteLength;
    cache.points.set(id,points);
  }
  const latest = Math.ceil(time/step)-1, scale = map.width/360;
  const left = (map.w-map.width)/2, right = left+map.width;
  let x = pt.x, y = pt.y, lastLon = pose.longitude, lastLat = pose.latitude, age = 0, length = 0;
  const sections = [];
  for (let i=0; i<slots && age<trailSeconds; i++) {
    const epoch = (latest-i)*step;
    const index = 3*(((latest-i)%slots+slots)%slots);
    let longitude,latitude;
    if (points?.[index]===epoch) {
      longitude=points[index+1];latitude=points[index+2];
    } else {
      const p = sample(id,epoch);
      longitude=p?.longitude;latitude=p?.latitude;
      if (points && index < points.length) {
        points[index]=epoch;points[index+1]=longitude;points[index+2]=latitude;
      }
    }
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) break;
    const lon = longitude-lastLon;
    const dx = scale*(lon-360*Math.round(lon/360)), dy = scale*(lastLat-latitude);
    const next = (time-epoch)/1000, distance = Math.hypot(dx,dy);
    if (Math.abs(dx) > .35*map.width || next<=age) break;
    const u = Math.min(1,(trailSeconds-age)/(next-age),(k*trailPixels-length)/Math.max(distance,1e-12));
    if (distance>.001) sections.push({x,y,dx:dx*u,dy:dy*u,age});
    length += distance*u;
    age += (next-age)*u;
    if (u<1) break;
    x += dx; y += dy;
    if (x<left) x+=map.width;
    if (x>right) x-=map.width;
    lastLon = longitude;lastLat = latitude;
  }
  if (length < .5*k || !sections.length) return;
  c.save();
  c.beginPath();c.rect(left,map.top,map.width,map.width/2);c.clip();
  c.lineWidth=k*1.25;c.strokeStyle=style.color;
  for (const s of sections) {
    c.globalAlpha=(style.opacity??1)*trailOpacity/100*(1-s.age/age)**trailFade;
    c.beginPath();
    c.moveTo(s.x,s.y);c.lineTo(s.x+s.dx,s.y+s.dy);
    const wrap=s.x+s.dx<left?map.width:s.x+s.dx>right?-map.width:0;
    if (wrap) {
      c.moveTo(s.x+wrap,s.y);c.lineTo(s.x+s.dx+wrap,s.y+s.dy);
    }
    c.stroke();
  }
  c.restore();
}

// Perspective and sky tangents use the same ECEF state as each driven head.
export function markerTrails(display,map,camera,w,h,inertial=false,k=1,sky){
  const settings={...visualDefaults,...display};
  const {trailSeconds,trailPixels,trailFade,trailOpacity}=settings;
  if(!(trailSeconds>0&&trailPixels>0&&trailOpacity>0&&k>0)||!map&&!camera&&!sky)return;
  const m=map||sky?null:new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).elements;
  const spin=inertial?ROTATION:0;
  const stops=Array.from({length:9},(_,i)=>[i/8,Math.round(255*(1-i/8)**trailFade).toString(16).padStart(2,'0')]);
  function offset(pose){
    const {velocity:v,fixed:p}=pose;
    if(!v||!p)return;
    let dx,dy;
    if(sky){
      const rate=sky.tangent(p,v);if(!rate)return;
      [dx,dy]=rate;
    }else if(map){
      // Differentiate geodetic longitude and latitude locally. The chart
      // is singular exactly at a pole. Longitude wrap is not motion.
      const r=Math.hypot(p.x,p.y);
      if(r<1e-6)return;
      const lat=pose.latitude*Math.PI/180,s=Math.sin(lat),scale=map.width/(2*Math.PI);
      const meridian=EARTH_RADIUS_KM*(1-.00669437999014)/(1-.00669437999014*s*s)**1.5;
      const north=Math.cos(lat)*v.z-s*(p.x*v.x+p.y*v.y)/r;
      dx=scale*(p.x*v.y-p.y*v.x)/(r*r);
      dy=-scale*north/(meridian+pose.altitude);
    }else{
      // Differentiate the perspective divide, including apparent motion
      // due to depth. Matrices use Earth radii, ECEF state uses km.
      const x=p.x,y=p.z,z=-p.y,vx=v.x+spin*z,vy=v.z,vz=-v.y-spin*x;
      const d=m[3]*x+m[7]*y+m[11]*z+m[15]*EARTH_RADIUS_KM;
      if(!(d>0))return;
      const dd=(m[3]*vx+m[7]*vy+m[11]*vz)/d;
      const rate=i=>(m[i]*vx+m[i+4]*vy+m[i+8]*vz-dd*(m[i]*x+m[i+4]*y+m[i+8]*z+m[i+12]*EARTH_RADIUS_KM))/d;
      dx=rate(0)*w/2;dy=-rate(1)*h/2;
    }
    const speed=Math.hypot(dx,dy);
    if(!Number.isFinite(speed)||speed*trailSeconds<.5*k)return;
    const t=-Math.min(trailSeconds,k*trailPixels/speed);
    return {x:dx*t,y:dy*t};
  }
  // Reuse one unit-length fade per common color in this frame. A bounded
  // palette avoids retaining an entry per spacecraft for continuous ramps.
  const fades=new Map();
  function draw(c,pose,pt,style,time,id,sample){
    if(style.opacity===0||style.visible===false)return;
    if(map&&sample)return mapOverlayTrail(c,map,k,settings,pose,pt,style,time,id,sample);
    const delta=offset(pose);
    if(!delta)return;
    const {x,y}=pt;
    c.save();
    c.lineWidth=k*1.25;c.globalAlpha=(style.opacity??1)*trailOpacity/100;
    let g=fades.get(style.color);
    if(!g){
      g=c.createLinearGradient(0,0,1,0);
      for(const [u,a] of stops)g.addColorStop(u,style.color+a);
      if(fades.size<64)fades.set(style.color,g);
    }
    const length=Math.hypot(delta.x,delta.y);
    if(!(length>0)){c.restore();return;}
    const stroke=x=>{
      c.save();
      // Only the along-track axis is scaled. Preserve line thickness.
      c.transform(delta.x,delta.y,-delta.y/length,delta.x/length,x,y);
      c.strokeStyle=g;c.beginPath();c.moveTo(0,0);c.lineTo(1,0);c.stroke();
      c.restore();
    };
    if(map){
      const left=(map.w-map.width)/2,right=left+map.width;
      c.beginPath();c.rect(left,map.top,map.width,map.width/2);c.clip();
      if(x+delta.x<left)stroke(x+map.width);
      if(x+delta.x>right)stroke(x-map.width);
    }
    stroke(x);
    c.restore();
  }
  return {offset,draw};
}

const STEPS = 384;
const HALF = STEPS + STEPS / 8;
const SAMPLES = 2 * HALF + 1;

// rideState expresses the inertial velocity in Earth-fixed axes. Subtract
// the velocity of the rotating frame to get the derivative of the ECEF path.
export function globeSpeed({ speed, position, track }, inertial) {
  return inertial ? speed : Math.hypot(track.x + ROTATION * position.y, track.y - ROTATION * position.x, track.z);
}

// Keep these as open paths at orbital altitude. In particular, a LEO does
// not come back to the same longitude after one revolution in ECEF.
export function sampleOrbitTrace(track, epoch, satellite) {
  const { start = -Infinity, end = Infinity } = track.bounds ?? {};
  if (epoch < start || epoch > end) return null;
  const period = Math.min(2 * Math.PI * 60000 / track.no, 2 * (end - start));
  const copy = { ...track };
  // Reserve vertices for the short ascent even when an orbital step would
  // span several minutes. Preserve the real time coordinate for ribbon color.
  const insertion=track.custom?.samples&&track.custom.insertion;
  let times;
  if(insertion>start&&epoch-period*HALF/STEPS<insertion){
    times=new Float64Array(SAMPLES);
    for(const sign of [-1,1]){
      const far=THREE.MathUtils.clamp(epoch+sign*period*HALF/STEPS,start,end);
      const crosses=(far-insertion)*(epoch-insertion)<0;
      const fraction=crosses?(insertion-epoch)/(far-epoch):1;
      const n=crosses?THREE.MathUtils.clamp(Math.round(HALF*fraction),96,HALF-96):HALF;
      const split=crosses?insertion:far;
      for(let k=0;k<=HALF;k++)times[HALF+sign*k]=k<=n?epoch+(split-epoch)*k/n:split+(far-split)*(k-n)/(HALF-n);
    }
  }
  const eci = new Float32Array(SAMPLES * 3), ecef = new Float32Array(SAMPLES * 3);
  for (let i = 0; i < SAMPLES; i++) {
    // Collapse the ribbon past either end of a finite ephemeris. The
    // valid portion remains visible without extrapolating missing data.
    const time = times?.[i]??THREE.MathUtils.clamp(epoch + period * (i - HALF) / STEPS, start, end);
    const jd = time / 86400000 + 2440587.5;
    const p = stateAt(copy, time, satellite, jd)?.position;
    if (!p || !Number.isFinite(p.x + p.y + p.z)) return null;
    const fixed = earthPosition(track,p,time,satellite,satellite.gstime(jd));
    eci[i * 3] = p.x / EARTH_RADIUS_KM;
    eci[i * 3 + 1] = p.z / EARTH_RADIUS_KM;
    ecef[i * 3 + 1] = fixed.z / EARTH_RADIUS_KM;
    eci[i * 3 + 2] = -p.y / EARTH_RADIUS_KM;
    ecef[i * 3] = fixed.x / EARTH_RADIUS_KM;
    ecef[i * 3 + 2] = -fixed.y / EARTH_RADIUS_KM;
  }
  return { eci, ecef, epoch, period, step:period/STEPS, center:HALF,times };
}

// A thin screen-space ribbon stays legible on high-density displays. The
// two sides share a centerline and expand perpendicular to its projection.
function traceRibbon(scene, extent) {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(SAMPLES * 6), 3);
  const course = new THREE.BufferAttribute(new Float32Array(SAMPLES * 6), 3);
  const path = new THREE.BufferAttribute(new Float32Array(SAMPLES * 4), 2);
  const indices = [];
  for (let i = 0; i < SAMPLES; i++) {
    const k = i * 2;
    path.setXY(k, (i - HALF) / STEPS, -1);
    path.setXY(k + 1, (i - HALF) / STEPS, 1);
    if (i > 0) indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
  }
  geometry.setAttribute('position', position);
  geometry.setAttribute('course', course);
  geometry.setAttribute('path', path);
  geometry.setIndex(indices);
  const uniforms = {
    viewport: { value: new THREE.Vector2() }, cursor: { value: 0 },
    past: {value:extent},future:{value:extent}, stroke:{value:1},pastTint:{value:new THREE.Color()}, opacity: { value: 1 }, futureTint: { value: new THREE.Color() },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 course;
      attribute vec2 path;
      varying vec2 along;
      uniform vec2 viewport;
      uniform float stroke;
      void main() {
        vec4 p = projectionMatrix * (modelViewMatrix * vec4(position, 1.));
        vec4 v = projectionMatrix * (modelViewMatrix * vec4(course, 0.));
        vec2 d = (v.xy * p.w - p.xy * v.w) * viewport;
        vec2 normalPx = vec2(-d.y, d.x) / max(length(d), 1.e-12);
        p.xy += normalPx * path.y * 8. * stroke * p.w / viewport;
        gl_Position = p;
        along = path;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec2 along;
      uniform float cursor, past, future, opacity;
      uniform vec3 pastTint;
      uniform vec3 futureTint;
      void main() {
        float extent=along.x<cursor?past:future;
        if(extent<=0.)discard;
        float t = (along.x - cursor) / extent;
        if (abs(t) >= 1.) discard;
        float r = abs(along.y);
        float core = 1. - smoothstep(.135, .35, r);
        float halo = .32 * exp(-3. * r * r);
        float fade = 1. - smoothstep(.91, 1., abs(t));
        vec3 color = t < 0. ? pastTint : futureTint;
        float a = mix(halo, 1., core) * fade * opacity;
        color = mix(vec3(.045,.08,.13), color, smoothstep(.05, .8, core));
        #include <logdepthbuf_fragment>
        gl_FragColor = vec4(color, a);
      }
    `,
  });
  const line = new THREE.Mesh(geometry, material);
  line.frustumCulled = false;
  line.renderOrder = 6;
  line.visible = false;
  scene.add(line);
  return {
    line,
    set(points, allow, samples) {
      if(allow){
        const visible=[];
        for(let i=0;i<SAMPLES-1;i++)if(allow(i+.5))for(let j=0;j<6;j++)visible.push(indices[i*6+j]);
        geometry.index.array.set(visible);geometry.index.needsUpdate=true;
        geometry.setDrawRange(0,visible.length);
      }else if(geometry.drawRange.count!==Infinity){
        geometry.index.array.set(indices);geometry.index.needsUpdate=true;geometry.setDrawRange(0,Infinity);
      }
      for (let i = 0; i < SAMPLES; i++) {
        const a = Math.max(0, i - 1) * 3, b = Math.min(i + 1, SAMPLES - 1) * 3;
        for (let k = 2 * i; k <= 2 * i + 1; k++) {
          path.setX(k,samples.times?(samples.times[i]-samples.epoch)/samples.period:(i-HALF)/STEPS);
          position.setXYZ(k, points[3 * i], points[3 * i + 1], points[3 * i + 2]);
          course.setXYZ(k, points[b] - points[a], points[b + 1] - points[a + 1], points[b + 2] - points[a + 2]);
        }
      }
      path.needsUpdate = position.needsUpdate = course.needsUpdate = true;
    },
    draw(width, height, cursor, opacity, rotation, period, display, color) {
      const windowSize=m=>m==null?extent:Math.min(extent,m*60000/period);
      uniforms.past.value=windowSize(display.pastMinutes);
      uniforms.future.value=windowSize(display.futureMinutes);
      uniforms.stroke.value=display.pathWidth;
      uniforms.pastTint.value.setStyle(display.pastColor??'#70dbff').convertLinearToSRGB();
      uniforms.futureTint.value.setStyle(display.futureColor??color??'#ffc463').convertLinearToSRGB();
      opacity*=display.pathOpacity/100;
      line.visible = opacity > 0;
      uniforms.opacity.value = opacity;
      uniforms.cursor.value = cursor;
      uniforms.viewport.value.set(width, height);
      line.rotation.y = rotation;
    },
  };
}

export function createOrbitTrace(scene, satellite) {
  const inertial = traceRibbon(scene, 0.5), fixed = traceRibbon(scene, 1);
  let current, samples, blend, last,style;
  function hide() {
    inertial.line.visible = fixed.line.visible = false;
    current = null;
  }
  return {
    hide,
    update(track, time, controls, now, width, height, reduced) {
      if (!track) return hide();
      const target = Number(controls.inertial);
      if (track !== current || reduced) blend = target;
      else blend = THREE.MathUtils.clamp(target, blend - (now - last) / 300, blend + (now - last) / 300);
      last = now;
      // Padding lets the clock slide through the cached samples between refreshes.
      if (track !== current || style!==controls.orbitStyle || Math.abs(time - samples.epoch) > samples.period / 9) {
        samples = sampleOrbitTrace(track, time, satellite);
        if (!samples) return hide();
        style=controls.orbitStyle;
        const valid=style?.include?i=>style.include(samples.times?
          (samples.times[Math.floor(i)]+samples.times[Math.ceil(i)])/2:samples.epoch+samples.period*(i-HALF)/STEPS):null;
        inertial.set(samples.eci,valid,samples);
        fixed.set(samples.ecef,valid,samples);
        current = track;
      }
      const cursor = (time - samples.epoch) / samples.period;
      const mix = THREE.MathUtils.smoothstep(blend, 0, 1);
      const display=controls.display??visualDefaults,color=style?.color??track.custom?.color;
      inertial.draw(width, height, cursor, mix, -controls.sidereal,samples.period,display,color);
      fixed.draw(width, height, cursor, 1 - mix, 0,samples.period,display,color);
    },
  };
}

// Intersect the line of sight with the same oblate Earth as the renderer.
// A point just beyond the limb can still be visible above the surface.
export function earthBlocks(eye, point) {
  const x = eye.x, y = eye.y * 1.003364, z = eye.z;
  const dx = point.x - x, dy = point.y * 1.003364 - y, dz = point.z - z;
  const t = -(x * dx + y * dy + z * dz) / (dx * dx + dy * dy + dz * dz);
  return t > 0 && t < 1 && (x + dx * t) ** 2 + (y + dy * t) ** 2 + (z + dz * t) ** 2 < 1;
}

// Cubic Hermite basis and its derivative. Compute once per frame, shared
// by every vertex, its trail and CPU picking. Live mode needs one endpoint.
export function globeWeights(seconds, span, position, velocity) {
  if (!span) {
    position.set(1, seconds, 0, 0);
    velocity?.set(0, 1, 0, 0);
    return;
  }
  const t = seconds / span, s = 1 - t;
  position.set(s * s * (1 + 2 * t), span * t * s * s, t * t * (1 + 2 * s), -span * t * t * s);
  velocity?.set(-6 * s * t / span, s * (1 - 3 * t), 6 * s * t / span, t * (3 * t - 2));
}

// Only scan on a tap, using the same epoch and velocity as the vertex shader.
export function pickGlobe(snapshot, seconds, band, camera, width, height, x, y, radius, map, selected) {
  if (!snapshot) return null;
  const matrix = map ? null : new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const head = new THREE.Vector3(), screen = new THREE.Vector4();
  const { heads, ids, end = heads } = snapshot;
  const w = new THREE.Vector4();
  globeWeights(seconds, snapshot.span, w);
  const component = i => w.x * heads[i] + w.y * heads[i + 3] + w.z * end[i] + w.w * end[i + 3];
  let best = Infinity, picked = null;
  const focusOffset = 7 * (selected?.index ?? -1);
  const limit = selected?.only ? focusOffset + 7 : heads.length;
  for (let i = selected?.only ? focusOffset : 0; i < limit; i += 7) {
    if (band && band !== heads[i + 6] || selected?.hidden?.has(ids[i/7])) continue;
    if (i === focusOffset) head.copy(selected.position);
    else head.set(component(i), component(i + 1), component(i + 2));
    if (map) {
      // Geodetic latitude above WGS84 in Earth radii. Match the two
      // fixed-point iterations in the map vertex program below.
      const r2 = head.x * head.x + head.z * head.z;
      let z = head.y;
      for (let j = 0; j < 2; j++) z = head.y + 0.00669438 * z / Math.sqrt(r2 + 0.99330562 * z * z);
      const scale = map.width / (Math.PI * 2);
      screen.x = map.left + map.width / 2 + scale * Math.atan2(-head.z, head.x);
      screen.x += map.width * Math.round((width / 2 - screen.x) / map.width);
      screen.y = map.top + map.width / 4 - scale * Math.atan2(z, Math.sqrt(r2));
      if (screen.x < 0 || screen.x > width || screen.y < 0 || screen.y > height) continue;
    } else {
      screen.set(head.x, head.y, head.z, 1).applyMatrix4(matrix);
      if (screen.w <= 0 || Math.abs(screen.x) > screen.w || Math.abs(screen.y) > screen.w) continue;
      screen.x = (screen.x / screen.w + 1) * width / 2;
      screen.y = (1 - screen.y / screen.w) * height / 2;
    }
    const dx = screen.x - x, dy = screen.y - y;
    const distance = dx * dx + dy * dy;
    if (distance >= best) continue;
    // Match the instanced diameter in CSS pixels. A large head may extend
    // well past the normal pointer tolerance, even without a label.
    const diameter = selected?.diameters?.[i / 7] ?? 0;
    const reach = Math.max(radius, diameter * (selected?.scale ?? 1) / 2);
    if (diameter < 0 || distance > reach * reach || (!map && earthBlocks(camera.position, head))) continue;
    best = distance;
    picked = String(ids[i / 7]);
  }
  return picked;
}

// The live catalog may interpolate across minutes in fast playback. A
// short imported arc could begin and end inside one such interval. Sample
// only the small project layer at the exact displayed time in both views.
export function createGlobeObjects(scene, satellite) {
  const live = globeLayer(scene);
  let project, records, markers, rect, customMarkers, styles, sampledAt, scratch;
  let sampleHistory, sampledDuration;
  function mount() {
    customMarkers = project.mapLayer(rect);
    customMarkers.visible = false;
    markers.add(customMarkers);
  }
  return {
    get hasCustom() { return Boolean(records?.size); },
    setCustomRecords(rows, markerStyles) {
      styles = markerStyles;
      records = prepareCatalog(rows.filter(row => row[16]), satellite);
      sampleHistory = mapHistorySampler();
      scratch = {heads:new Float32Array(records.size * 7), ids:new Uint32Array(records.size)};
      sampledAt = undefined;
      if (records.size && !project) {
        project = globeLayer(scene, true);
        if (markers) mount();
      }
      project?.clear();
      if (customMarkers) customMarkers.visible = false;
    },
    clear() { live.clear(); project?.clear(); sampledAt=undefined; },
    set(data) {live.set(data, styles);},
    visitHeads(visit,subset) {project?.visitHeads(visit,subset);live.visitHeads(visit,subset);},
    update(time,width,height,radius,band,trails,inertial,focus,display=visualDefaults,flat=false) {
      const count = live.update(time,width,height,radius,band,trails,inertial,focus,display,flat);
      if (!records?.size) return count;
      const duration = flat && trails && display.trailOpacity > 0 && display.trailPixels > 0 ? display.trailSeconds : 0;
      if (time !== sampledAt || sampledDuration !== duration) {
        const data = orbitalSnapshot(records, time, null, { globe: true }, false, satellite, scratch);
        data.mapHistory = sampleHistory(data, records, duration,
          t => orbitalSnapshot(records, t, null, {globe:true}, false, satellite));
        project.set(data, styles, records);
        sampledAt = time;
        sampledDuration = duration;
      }
      const extra = project.update(time,width,height,radius,band,trails,inertial,focus,display,flat);
      if (customMarkers) customMarkers.visible = extra > 0;
      return (count ?? 0) + extra;
    },
    pick(...args) { return project?.pick(...args) ?? live.pick(...args); },
    pickMap(...args) { return project?.pickMap(...args) ?? live.pickMap(...args); },
    mapLayer(mapRect) {
      rect = mapRect;
      markers = live.mapLayer(rect);
      if (project) mount();
      return markers;
    },
  };
}

// A flat marker shares the globe's instance buffers, plus a bounded strip of
// sampled ground-track segments. Signed indices allow splitting at the visible
// chart seam even in a panned view. The globe keeps its original single quad.
function mapStrip() {
  const geometry = new THREE.InstancedBufferGeometry();
  const vertices = [], indices = [];
  for (let i=0; i<=2*MAP_SEGMENTS; i++) {
    const z = i%2 ? (i+1)/2 : -i/2, k = i*4;
    vertices.push(0,-1,z, 1,-1,z, 1,1,z, 0,1,z);
    indices.push(k,k+1,k+2,k,k+2,k+3);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices,3));
  geometry.setIndex(indices);
  geometry.setDrawRange(0,6);
  return geometry;
}

function globeLayer(scene, custom = false) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.instanceCount = 0;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,-1,0, 1,-1,0, 1,1,0, 0,1,0], 3));
  geometry.setIndex([0,1,2, 0,2,3]);
  let lastCatalog,lastOverrides,lastFleets,lastRules,lastFilter,lastMask,overrides,recordStyles;
  const hiddenCounts=new Uint32Array(6);
  const uniforms = {
    studioHeads: { value: false },
    classes:{value:Array.from({length:4},()=>new THREE.Vector4(0,0,0,0))},
    coefficients: { value: new THREE.Vector4() }, derivative: { value: new THREE.Vector4() },
    focusIndex: { value: -1 }, focusOnly: { value: false },
    focusPosition: { value: new THREE.Vector3() }, focusVelocity: { value: new THREE.Vector3() },
    viewport: { value: new THREE.Vector2() },
    tailStyle:{value:new THREE.Vector4(50,.34,2,1)}, band: { value: 0 }, trail: { value: 0 }, density: { value: 1 }, spin: { value: 0 }, brightness: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, toneMapped: false,
    defines: custom ? { PROJECT_OBJECTS: 1 } : {},
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 anchor, velocity, endpoint, endVelocity;
      #ifdef PROJECT_OBJECTS
        attribute vec3 projectTint;
      #else
        attribute vec4 projectTint;
      #endif
      attribute float markerDiameter;
      attribute float groupId;
      uniform float band, trail, density, spin, brightness;
      uniform vec4 classes[4];
      uniform vec4 tailStyle;
      uniform vec4 coefficients, derivative;
      uniform int focusIndex;
      uniform bool focusOnly;
      uniform vec3 focusPosition, focusVelocity;
      uniform vec2 viewport;
      #ifdef WORLD_MAP
        uniform vec3 mapRect;
        uniform sampler2D priorStates;
        uniform vec4 historyTimes; // first age, cadence, elapsed, playback interval
        uniform int knotCount;
        uniform float segments;
        vec2 mapPixel(vec3 p) {
          float r2 = max(1.e-12, dot(p.xz,p.xz)), z = p.y;
          for (int i = 0; i < 2; ++i) z = p.y + 0.00669438 * z * inversesqrt(r2 + 0.99330562 * z * z);
          vec2 center = mapRect.xy + mapRect.z * vec2(0.5, 0.25);
          vec2 pt = center + (mapRect.z / (2. * PI)) * vec2(atan(-p.z,p.x), -atan(z,sqrt(r2)));
          pt.x += mapRect.z * floor(0.5 + (viewport.x * 0.5 - pt.x) / mapRect.z);
          return pt;
        }
        vec4 readKnot(int k, int channel) {
          if (k < 0) return vec4(channel == 0 ? anchor : velocity, 1.);
          int index = (gl_InstanceID * knotCount + k) * 2 + channel;
          return texelFetch(priorStates, ivec2(index % 1024, index / 1024), 0);
        }
        // Cubic Hermite in Earth-fixed XYZ, never interpolated longitude.
        // As the head advances, the newest part of the trail lies inside the
        // same live/playback interval and must use the same head polynomial.
        vec4 pastState(float age, vec3 head) {
          if (age <= 0.) return vec4(head, 1.);
          float at = historyTimes.z - age;
          float dt = historyTimes.w;
          vec3 p0 = anchor, v0 = velocity, p1 = endpoint, v1 = endVelocity;
          if (at < 0.) {
            float d = -at;
            int k = max(0, int(ceil((d - historyTimes.x) / historyTimes.y)));
            if (k >= knotCount) return vec4(0.);
            vec4 earlier = readKnot(k, 0);
            if (earlier.w < 0.5) return vec4(0.);
            p0 = earlier.xyz; v0 = readKnot(k,1).xyz;
            p1 = readKnot(k-1,0).xyz; v1 = readKnot(k-1,1).xyz;
            at = historyTimes.x + float(k)*historyTimes.y - d;
            dt = k == 0 ? historyTimes.x : historyTimes.y;
          } else if (dt <= 0.) return vec4(anchor + at * velocity, 1.);
          float t = clamp(at/dt,0.,1.), s = 1.-t;
          return vec4(s*s*((1.+2.*t)*p0 + dt*t*v0) + t*t*((1.+2.*s)*p1 - dt*s*v1), 1.);
        }
      #endif
      varying vec2 offset;
      varying vec3 tint;
      varying float span, size, intensity;
      void main() {
        if (markerDiameter < 0. || (band > 0.0 && groupId != band) || (focusOnly && gl_InstanceID != focusIndex)) {
          gl_Position = vec4(2.,2.,2.,1.);
          return;
        }
        vec3 head = anchor * coefficients.x + velocity * coefficients.y
          + endpoint * coefficients.z + endVelocity * coefficients.w;
        // The catalog interpolates Earth-fixed positions in both modes.
        // Add omega cross r only to the apparent velocity of an inertial trail.
        vec3 apparent = anchor * derivative.x + velocity * derivative.y
          + endpoint * derivative.z + endVelocity * derivative.w;
        if (gl_InstanceID == focusIndex) {
          head = focusPosition;
          apparent = focusVelocity;
        }
        apparent += spin * vec3(head.z, 0., -head.x);
        #ifdef WORLD_MAP
          float r2 = max(1.e-12, dot(head.xz,head.xz)), r = sqrt(r2);
          float scale = mapRect.z / (2. * PI);
          if (position.z == 0.) {
            vec2 pixel = mapPixel(head);
            gl_Position = vec4((2. * pixel / viewport - 1.) * vec2(1., -1.), 0., 1.);
          }
          // Use angular speed only to estimate the duration for the pixel cap.
          vec2 speed = scale * vec2((head.z * apparent.x - head.x * apparent.z) / r2,
            (r * apparent.y - head.y * dot(head.xz,apparent.xz) / r) / dot(head,head));
        #else
          vec4 p = modelViewMatrix * vec4(head, 1.);
          if (p.z >= -0.0001) { gl_Position = vec4(2.,2.,2.,1.); return; }
          gl_Position = projectionMatrix * p;
          vec4 v = projectionMatrix * (modelViewMatrix * vec4(apparent, 0.));
          vec2 speed = (v.xy - gl_Position.xy * v.w / gl_Position.w) * viewport * (0.5 / gl_Position.w);
        #endif
        float rate = length(speed);
        vec2 unit = rate > 0.000001 ? speed / rate : vec2(1.,0.);
        bool low = groupId == 1.;
        span = min(tailStyle.x, rate * trail);
        float compact = smoothstep(360., 830., min(viewport.x, viewport.y));
        size = low ? mix(0.86, 2.05, density) : mix(1.54, 2.25, compact);
        intensity = brightness * (low ? mix(0.15, 0.94, density) : mix(0.83, 0.95, compact));
        vec4 orbitClass = classes[clamp(int(groupId)-1,0,3)];
        if (markerDiameter == 0. && orbitClass.w > 0. && groupId >= 1. && groupId <= 4.) size *= orbitClass.w;
        if (markerDiameter > 0.) {
          size = markerDiameter * 0.5;
          intensity = 1.;
        }
        size *= tailStyle.w;
        #ifdef WORLD_MAP
        span = 0.;
        if (position.z != 0.) {
          gl_Position = vec4(2.,2.,2.,1.);
          float duration = min(trail, tailStyle.x / max(1.e-6,rate));
          vec2 phase = vec2(abs(position.z)-1.,abs(position.z)) / segments;
          vec4 a = pastState(phase.x*duration,head);
          vec4 b = pastState(phase.y*duration,head);
          if (a.w < .5 || b.w < .5) return;
          vec2 start = mapPixel(a.xyz), stop = mapPixel(b.xyz);
          float wrap = floor(0.5 + (start.x - stop.x) / mapRect.z);
          if (position.z < 0. && wrap == 0.) return;
          stop.x += wrap * mapRect.z;
          vec2 delta = stop-start;
          float dist = length(delta);
          if (dist < .001 || abs(delta.x) > .35 * mapRect.z) return;
          float u = position.x;
          if (wrap != 0.) {
            float cut = clamp((.5 * (viewport.x + wrap * mapRect.z) - start.x) / delta.x,0.,1.);
            if (position.z < 0.) {
              start.x -= wrap * mapRect.z;
              u = mix(cut,1.,u);
            } else u *= cut;
          }
          vec2 pt = start + u*delta + vec2(delta.y,-delta.x)*(position.y/dist);
          gl_Position = vec4((2. * pt / viewport - 1.) * vec2(1., -1.), 0., 1.);
          span = -1.;
          offset = vec2(mix(phase.x,phase.y,u),position.y);
        } else {
        #endif
        offset = vec2(mix(-span - size, size, position.x), position.y * size);
        gl_Position.xy += 2. * (unit * offset.x + vec2(-unit.y,unit.x) * offset.y) * gl_Position.w / viewport;
        #ifdef WORLD_MAP
        }
        #endif
        tint = low ? vec3(0.39,0.87,1.) : groupId == 2. ? vec3(1.,0.77,0.39)
          : groupId == 3. ? vec3(0.81,0.64,1.) : groupId == 4. ? vec3(1.,0.45,0.33) : vec3(0.79);
        if (orbitClass.w > 0. && groupId >= 1. && groupId <= 4.) tint = orbitClass.rgb;
        #ifdef PROJECT_OBJECTS
          if (markerDiameter > 0.) tint = projectTint;
        #else
          if (projectTint.a > 0.) tint = projectTint.rgb;
        #endif
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec2 offset;
      varying vec3 tint;
      varying float span, size, intensity;
      uniform vec4 tailStyle;
      uniform bool studioHeads;
      void main() {
        float r = length(offset) / size;
        float head = 1. - smoothstep(0.28, 0.94, r);
        vec3 ink = mix(tint, vec3(1.), 0.17 * head);
        if (studioHeads) {
          // The authored size is the full disk diameter, independent of
          // label placement. Keep a fine, antialiased inset keyline.
          float edge = size - length(offset);
          float rim = min(0.85, size * 0.28);
          head = smoothstep(0., min(0.85, size), edge);
          ink = mix(tint, vec3(1.), 0.8 * head * (1. - smoothstep(0., 2. * rim, edge)));
        }
        float decay = max(0., 1. + offset.x / max(0.001, span));
        float tail = offset.x < 0. && span > 0. ? (1. - smoothstep(0., 0.95, abs(offset.y))) * pow(decay,tailStyle.z) : 0.;
        float alpha = max(head, tailStyle.y * tail);
        #ifdef WORLD_MAP
        if (span < 0.) {
          alpha = tailStyle.y * (1. - smoothstep(0.,.95,abs(offset.y))) * pow(max(0.,1.-offset.x),tailStyle.z);
          ink = tint;
        }
        #endif
        if (alpha < 0.008) discard;
        #include <logdepthbuf_fragment>
        gl_FragColor = vec4(ink, alpha * intensity);
      }
    `,
  });
  const layer = new THREE.Mesh(geometry, material);
  layer.frustumCulled = false;
  layer.renderOrder = custom ? 7 : 5;
  layer.visible = false;
  scene.add(layer);
  let buffer, endpoint, snapshot, elapsed, tintedIds, lastStyles, lastRecords, headSlots;
  let strip;
  const mapUniforms = {
    priorStates:{value:null}, historyTimes:{value:new THREE.Vector4()},
    knotCount:{value:0}, segments:{value:0},
  };
  function syncStrip() {
    if (!strip) return;
    strip.instanceCount = geometry.instanceCount;
    if (strip.getAttribute('anchor') !== geometry.getAttribute('anchor')) {
      strip.dispose();
      for (const [name,attr] of Object.entries(geometry.attributes)) if (name !== 'position') strip.setAttribute(name,attr);
    }
  }
  function syncHistory(data) {
    let texture = mapUniforms.priorStates.value;
    if (texture && texture.image.data.length !== data?.states.length) {
      texture.dispose();
      texture = mapUniforms.priorStates.value = null;
    }
    if (!data) {
      strip?.setDrawRange(0,6);
      return;
    }
    if (texture?.image.data === data.states) return;
    if (!texture) {
      texture = new THREE.DataTexture(data.states, 1024, data.states.length/4096, THREE.RGBAFormat, THREE.FloatType);
      mapUniforms.priorStates.value = texture;
    } else texture.image.data = data.states;
    texture.needsUpdate = true;
  }
  const selected = { id: undefined, index: -1, position: uniforms.focusPosition.value, only: false };
  // A worker interval can be late, or belong to the time before a seek.
  // Replace just the selected instance in place, keeping the same filters,
  // trail and pick target. Resolve its index only on selection or batch changes.
  function applyStyles(data,styles,records){
      hiddenCounts.fill(0);
      if(selected.hidden)for(let i=0;i<data.ids.length;i++){
        if(!selected.hidden.has(data.ids[i]))continue;
        hiddenCounts[0]++;
        hiddenCounts[data.heads[7*i+6]]++;
      }
      // Keep styles resident through camera turns and clock ticks. Rebind
      // only when a window changes or a finite arc enters/leaves the frame.
      const styled=styles||records||selected.hidden;
      if (styles !== lastStyles || records !== lastRecords || selected.hidden!==lastMask ||
          (styled && (!tintedIds || tintedIds.length !== data.ids.length ||
           !data.ids.every((id,i)=>tintedIds[i]===id)))) {
        const colors = geometry.getAttribute('projectTint');
        const sizes = geometry.getAttribute('markerDiameter');
        selected.diameters=sizes.array;
        sizes.array.fill(0);
        colors.array.fill(0);
        if (styled) for (let i = 0; i < data.ids.length; i++) {
          if(selected.hidden?.has(data.ids[i])){sizes.array[i]=-1;continue;}
          const style = styles?.get(data.ids[i]);
          const spec = records?.get(String(data.ids[i]))?.satrec.custom;
          if(!style&&!spec)continue;
          const color=style?.color??spec?.color??(custom?'#89ffd6':null);
          if(color){
            const rgb=parseInt(color.slice(1),16),offset=colors.itemSize*i;
            colors.array[offset]=rgb>>16;
            colors.array[offset+1]=rgb>>8;
            colors.array[offset+2]=rgb;
            if(!custom)colors.array[offset+3]=255;
          }
          sizes.array[i]=style?.visible===false?-1:style?.size??(custom?7:0);
        }
        lastStyles=styles;lastRecords=records;
        lastMask=selected.hidden;
        tintedIds=styled?data.ids.slice():undefined;
        headSlots=undefined;
        colors.needsUpdate = true;
        sizes.needsUpdate = true;
      }

  }
  function syncFocus(focus) {
    if (focus?.id !== selected.id) {
      selected.id = focus?.id;
      selected.index = selected.id == null ? -1 : snapshot.ids.indexOf(Number(selected.id));
    }
    uniforms.focusIndex.value = selected.index;
    if (selected.index < 0) return;
    const { position: p, track: v } = focus;
    selected.position.set(p.x, p.z, -p.y).divideScalar(EARTH_RADIUS_KM);
    uniforms.focusVelocity.value.set(v.x + ROTATION * p.y, v.z, -v.y + ROTATION * p.x).divideScalar(EARTH_RADIUS_KM);
  }
  return {
    clear() {
      snapshot=null;layer.visible=false;geometry.instanceCount=0;
      syncStrip();
      syncHistory();
      // Style rows can own pooled DOM captions from a previous scenario.
      headSlots=tintedIds=lastStyles=lastRecords=recordStyles=undefined;
      lastMask=null;
    },
    set(data, styles, records) {
      snapshot = data;
      selected.id = undefined;
      selected.index = -1;
      selected.only = false;
      if (!buffer || buffer.array.length < data.heads.length || Boolean(endpoint) !== Boolean(data.end)) {
        geometry.dispose();
        const capacity = 2 ** Math.ceil(Math.log2(data.ids.length || 1));
        const channels=custom?3:4;
        geometry.setAttribute('projectTint', new THREE.InstancedBufferAttribute(new Uint8Array(capacity * channels), channels, true));
        geometry.setAttribute('markerDiameter', new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1));
        tintedIds = undefined;
        buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * 7), 7).setUsage(THREE.DynamicDrawUsage);
        for (const [name, length, start] of [['anchor',3,0], ['velocity',3,3], ['groupId',1,6]]) {
          geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, length, start));
        }
        endpoint = data.end ? new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * 7), 7).setUsage(THREE.DynamicDrawUsage) : null;
        geometry.setAttribute('endpoint', new THREE.InterleavedBufferAttribute(endpoint ?? buffer, 3, 0));
        geometry.setAttribute('endVelocity', new THREE.InterleavedBufferAttribute(endpoint ?? buffer, 3, 3));
      }
      recordStyles=styles;
      uniforms.studioHeads.value=!!styles;
      applyStyles(data,styles??overrides,records);
      if (endpoint) {
        endpoint.array.set(data.end);
        endpoint.clearUpdateRanges();
        endpoint.addUpdateRange(0, data.end.length);
        endpoint.needsUpdate = true;
      }
      buffer.array.set(data.heads);
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, data.heads.length);
      buffer.needsUpdate = true;
      geometry.instanceCount = data.ids.length;
      syncStrip();
      if (strip) syncHistory(data.mapHistory);
    },
    // Dense labels share the rendered states, interpolation and filters.
    // Avoid propagating a second catalog on the main thread.
    visitHeads(visit,subset) {
      if (!layer.visible || !snapshot) return;
      const {heads:a,ids,end:b=a}=snapshot;
      const w=uniforms.coefficients.value, band=uniforms.band.value;
      const at=i=>EARTH_RADIUS_KM*(w.x*a[i]+w.y*a[i+3]+w.z*b[i]+w.w*b[i+3]);
      const emit=i=>{
        if((band&&a[7*i+6]!==band)||(selected.only&&i!==selected.index)||selected.hidden?.has(ids[i]))return;
        if(i===selected.index){
          const p=selected.position;
          visit(ids[i],p.x*EARTH_RADIUS_KM,-p.z*EARTH_RADIUS_KM,p.y*EARTH_RADIUS_KM);
        }else visit(ids[i],at(7*i),-at(7*i+2),at(7*i+1));
      };
      // Between placement scans visit retained Studio captions by ID.
      // The ordering cache shares the lifetime of the instance tint buffer.
      if(subset&&tintedIds&&subset.size<ids.length){
        if(!subset.size)return;
        if(!headSlots){
          headSlots=new Map();
          for(let i=0;i<ids.length;i++)headSlots.set(ids[i],i);
        }
        for(const id of subset){
          const i=headSlots.get(id);
          if(i!==undefined)emit(i);
        }
      }else{
        for(let i=0;i<ids.length;i++)if(!subset||subset.has(ids[i]))emit(i);
      }
    },
    update(time, width, height, radius, band, trails, inertial, focus,display=visualDefaults,flat=false) {
      if (!snapshot) return null;
      if(!custom&&(lastOverrides!==display.objects||lastRules!==display.fleetStyles||lastFleets!==display.fleets||lastFilter!==display.fleetFilter)){
        lastOverrides=display.objects;
        lastRules=display.fleetStyles;lastFleets=display.fleets;
        overrides=catalogStyleMap(display);
        lastFilter=display.fleetFilter;
        const include=lastFilter?new Set(lastFleets.find(g=>'fleet:'+g.name===lastFilter).members.map(Number)):null;
        let hidden;
        if(overrides)for(const [id,v] of overrides)if(v.visible===false)(hidden??=new Set()).add(id);
        selected.hidden=include?{has:id=>!include.has(id)||hidden?.has(id)}:hidden;
        applyStyles(snapshot,recordStyles??overrides,undefined);
      }
      syncFocus(focus);
      const seconds = (time - snapshot.time) / 1000;
      // Hold a late interval at its endpoint. Never extrapolate a cubic
      // outside its samples. A jump back to live invalidates future data.
      elapsed = snapshot.span ? THREE.MathUtils.clamp(seconds, 0, snapshot.span) : seconds;
      const valid = seconds > -18 && (snapshot.span > 0 || seconds < 18);
      // A backward seek may invalidate the catalog, but we still have the
      // current selected state. Keep that instance alone until the next batch.
      selected.only = !valid && selected.index >= 0;
      uniforms.focusOnly.value = selected.only;
      layer.visible = valid || selected.only;
      geometry.instanceCount = layer.visible ? snapshot.ids.length : 0;
      if (strip) {
        strip.instanceCount = geometry.instanceCount;
        const history = flat && !selected.only && trails && display.trailSeconds > 0 &&
          display.trailPixels > 0 && display.trailOpacity > 0 && snapshot.mapHistory;
        let segments = 0;
        if (history) {
          mapUniforms.historyTimes.value.set(history.first, history.step, elapsed, snapshot.span || 0);
          mapUniforms.knotCount.value = history.count;
          // More vertices are useful only when the trail has room to bend.
          // Keep large catalogs from multiplying tiny tails into millions of
          // sub-pixel line segments just because a long duration was entered.
          segments = Math.min(MAP_SEGMENTS,Math.max(3,Math.ceil(display.trailPixels / 5)),
            Math.max(3,Math.ceil(display.trailSeconds / 25)),Math.max(4,Math.floor(600000/snapshot.ids.length)));
        }
        mapUniforms.segments.value = segments;
        strip.setDrawRange(0,6 + 12 * segments);
      }
      globeWeights(elapsed, snapshot.span, uniforms.coefficients.value, uniforms.derivative.value);
      uniforms.viewport.value.set(width, height);
      if(lastCatalog!==display.catalog){
        lastCatalog=display.catalog;
        ['LEO','MEO','GEO','HEO'].forEach((key,i)=>{
          const row=lastCatalog?.[key],rgb=parseInt(row?.color?.slice(1)??'0',16);
          uniforms.classes.value[i].set((rgb>>16)/255,((rgb>>8)&255)/255,(rgb&255)/255,row?.scale??0);
        });
      }
      uniforms.band.value = band;
      uniforms.trail.value = trails ? display.trailSeconds : 0;
      uniforms.tailStyle.value.set(display.trailPixels,display.trailOpacity/100,display.trailFade,display.markerScale);
      selected.scale=display.markerScale;
      uniforms.spin.value = inertial ? ROTATION : 0;
      uniforms.brightness.value = focus ? 0.51 : 1;
      uniforms.density.value = THREE.MathUtils.smoothstep(height / radius, 12, 500);
      if (selected.only) return !selected.hidden?.has(+selected.id)&&(!band||snapshot.heads[7*selected.index+6]===band)?1:0;
      return layer.visible ? snapshot.counts[band]-hiddenCounts[band] : null;
    },
    pick(camera, x, y, radius) {
      const { x: w, y: h } = uniforms.viewport.value;
      return layer.visible ? pickGlobe(snapshot, elapsed, uniforms.band.value, camera, w, h, x, y, radius, null, selected) : null;
    },
    // Both projections draw and pick from the exact same SGP4 interval.
    // Only the vertex program changes. No second upload of the catalog.
    mapLayer(rect) {
      const projection = material.clone();
      projection.defines.WORLD_MAP = 1;
      projection.uniforms = { ...uniforms, ...mapUniforms, mapRect: rect };
      strip ??= mapStrip();
      syncStrip();
      syncHistory(snapshot?.mapHistory);
      const markers = new THREE.Mesh(strip, projection);
      markers.frustumCulled = false;
      markers.renderOrder = layer.renderOrder;
      return markers;
    },
    pickMap(view, x, y, radius) {
      return layer.visible ? pickGlobe(snapshot, elapsed, uniforms.band.value, null, view.w, view.h, x, y, radius, view, selected) : null;
    },
  };
}

const vertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  uniform vec3 sunDirection;
  uniform float seconds;
  uniform float pixelRatio;
  uniform float tailExponent;
  attribute vec3 velocity;
  attribute float age;
  // A negative red channel keeps eclipse shading. A negative diameter
  // scales the apparent size with range, zero hides the marker and tail.
  attribute vec4 rideStyle;
  varying vec3 rideTint;
  varying float brightness;
  varying float fade;
  varying float sunlight;

  void main() {
    rideTint = rideStyle.rgb;
    if (rideStyle.w == 0.) {
      gl_Position = vec4(2., 2., 2., 1.);
      gl_PointSize = 1.;
      return;
    }
    vec3 point = position + seconds * velocity;
    float range = length(point - cameraPosition);
    float axisDistance = length(cross(point, sunDirection));
    sunlight = dot(point, sunDirection) >= 0.0 ? 1.0 : smoothstep(0.989, 1.013, axisDistance);
    brightness = mix(0.18, 0.96, exp(-range * 2.7));
    float decay = 1.0 - age;
    fade = pow(max(decay,0.),tailExponent) * smoothstep(0.00004, 0.006, range);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 1.0);
    gl_PointSize = (rideStyle.w > 0. ? rideStyle.w : -rideStyle.w * (1.6 + 2.6 * brightness)) * pixelRatio;
    #include <logdepthbuf_vertex>
  }
`;

const fragment = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  varying float brightness;
  varying float fade;
  varying float sunlight;
  varying vec3 rideTint;
  uniform float tailAlpha;

  void main() {
    #include <logdepthbuf_fragment>
    vec3 color = rideTint.r >= 0. ? rideTint : mix(vec3(0.45, 0.66, 0.89), vec3(1.0, 0.76, 0.48), sunlight);
    #ifdef OBJECT_HEAD
      float radius = length(gl_PointCoord - 0.5);
      float core = 1.0 - smoothstep(0.12, 0.49, radius);
      if (core < 0.01) discard;
      gl_FragColor = vec4(rideTint.r >= 0. ? color : mix(color, vec3(1.0, 0.94, 0.82), 0.21), core * fade * brightness);
    #else
      gl_FragColor = vec4(color, fade * brightness * tailAlpha);
    #endif
  }
`;

function allocate(geometry, source) {
  const length = Math.max(7, 2 ** Math.ceil(Math.log2(source.length / 7 || 1)) * 7);
  const buffer = new THREE.InterleavedBuffer(new Float32Array(length), 7).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
  geometry.setAttribute('velocity', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
  geometry.setAttribute('age', new THREE.InterleavedBufferAttribute(buffer, 1, 6));
  geometry.setAttribute('rideStyle',new THREE.BufferAttribute(new Float32Array(length/7*4).fill(-1),4).setUsage(THREE.DynamicDrawUsage));
  return buffer;
}

export function createOrbitObjects(scene, pixelRatio) {
  const uniforms = {
    sunDirection: { value: new THREE.Vector3() }, seconds: { value: 0 }, pixelRatio: { value: pixelRatio },
    tailExponent:{value:3},tailAlpha:{value:.24},
  };
  function add(Layer, defines, order) {
    const geometry = new THREE.BufferGeometry();
    const material = new THREE.ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment, uniforms, defines,
      transparent: true, depthWrite: false, toneMapped: false,
    });
    const layer = new Layer(geometry, material);
    layer.frustumCulled = false;
    layer.renderOrder = order;
    layer.visible = false;
    scene.add(layer);
    return layer;
  }
  const heads = add(THREE.Points, { OBJECT_HEAD: 1 }, 5);
  const tails = add(THREE.LineSegments, {}, 4);
  let epoch = NaN;
  let keys,dirty=false,styled=false,lastDisplay,styles,only,bands;
  let markerScale=1, trackedIndex=-1;
  const point = new THREE.Vector3();

  // Use the last drawn buffers and shader time, including during a seek.
  // A tap scans the visible layer. Tracking reuses an index until the next
  // catalog frame changes the ordering. Neither operation propagates orbits.
  function projectHead(i,camera,width,height) {
    const {position,rideStyle}=heads.geometry.attributes;
    const size=rideStyle.array[i*4+3];
    if (!size) return null;
    const a=position.data.array, j=i*7, t=uniforms.seconds.value;
    point.set(a[j]+a[j+3]*t,a[j+1]+a[j+4]*t,a[j+2]+a[j+5]*t);
    const range=point.distanceTo(camera.position);
    if (range<=.00004 || earthBlocks(camera.position,point)) return null;
    point.project(camera);
    if (!(Math.abs(point.x)<=1 && Math.abs(point.y)<=1 && Math.abs(point.z)<=1)) return null;
    const brightness=.18+.78*Math.exp(-range*2.7);
    const diameter=(size>0?size:-size*(1.6+2.6*brightness))*markerScale;
    return {x:(1+point.x)*width/2,y:(1-point.y)*height/2,radius:diameter/2};
  }

  function pick(camera,width,height,x,y,radius,occluded) {
    if (!heads.visible || !keys) return null;
    let best=Infinity, hit=null;
    for(let i=0;i<heads.geometry.drawRange.count;i++){
      const mark=projectHead(i,camera,width,height);
      if(!mark)continue;
      const d=(mark.x-x)**2+(mark.y-y)**2;
      if(d>=best||d>Math.max(radius,mark.radius)**2||occluded?.(mark.x,mark.y))continue;
      best=d;
      trackedIndex=i;
      hit=String(keys[i*3]);
    }
    return hit;
  }

  function project(camera,width,height,id) {
    if (!heads.visible || !keys) return null;
    const key=Number(id);
    if (keys[trackedIndex*3]!==key) {
      trackedIndex=0;
      while(trackedIndex<keys.length/3 && keys[trackedIndex*3]!==key)trackedIndex++;
      if (trackedIndex>=keys.length/3) return null;
    }
    return projectHead(trackedIndex,camera,width,height);
  }
  function updateStyles(display){
    if(lastDisplay!==display){
      lastDisplay=display;
      styles=catalogStyleMap(display);
      const group=display.fleetFilter&&display.fleets?.find(g=>'fleet:'+g.name===display.fleetFilter);
      only=group?new Set(group.members.map(Number)):null;
      bands=[null,...Object.entries(catalogColors).map(([name,color])=>({
        color:display.rideLighting===false?display.catalog?.[name]?.color??color:null,
        scale:display.catalog?.[name]?.scale??1
      }))];
      dirty=true;
    }
    if(!dirty)return;
    dirty=false;
    const active=!!(keys&&(only||styles||bands.some(b=>b&&(b.color||b.scale!==1))));
    if(!active&&!styled)return;
    const head=heads.geometry.attributes.rideStyle,tail=tails.geometry.attributes.rideStyle;
    if(!active){
      // Clear unused capacity too. A later frame can reuse a larger buffer.
      head.array.fill(-1);tail.array.fill(-1);
    }else{
      for(let i=0,j=0;i<keys.length;i+=3,j+=4){
        const id=keys[i],band=bands[keys[i+1]],style=styles?.get(id);
        const visible=(!only||only.has(id))&&style?.visible!==false;
        const color=style?.color??band?.color;
        const hex=color?parseInt(color.slice(1),16):-1;
        head.array[j]=hex<0?-1:(hex>>16)/255;
        head.array[j+1]=hex<0?-1:((hex>>8)&255)/255;
        head.array[j+2]=hex<0?-1:(hex&255)/255;
        head.array[j+3]=visible?style?.size??-(band?.scale??1):0;
        const end=keys[i+5]??tails.geometry.drawRange.count;
        for(let v=keys[i+2]*4;v<end*4;v+=4){
          for(let c=0;c<4;c++)tail.array[v+c]=head.array[j+c];
        }
      }
    }
    styled=active;
    for(const layer of [heads,tails]){
      const attr=layer.geometry.attributes.rideStyle;
      attr.clearUpdateRanges();
      if(active&&layer.geometry.drawRange.count)attr.addUpdateRange(0,4*layer.geometry.drawRange.count);
      attr.needsUpdate=true;
    }
  }

  function replace(layer, source) {
    let buffer = layer.geometry.getAttribute('position')?.data;
    if (!buffer || buffer.array.length < source.length) {
      layer.geometry.dispose();
      buffer = allocate(layer.geometry, source);
    }
    buffer.array.set(source);
    buffer.clearUpdateRanges();
    if (source.length) buffer.addUpdateRange(0, source.length);
    buffer.needsUpdate = true;
    layer.geometry.setDrawRange(0, source.length / 7);
  }

  return {
    enabled: true,
    pick,project,
    clear() {
      epoch = NaN;
      heads.visible = tails.visible = false;
    },
    set({ time, heads: points, lines, rideKeys }) {
      epoch = time;
      keys=rideKeys;
      dirty=true;
      replace(heads, points);
      replace(tails, lines);
    },
    update(time, sun, showTails, ratio, display) {
      if(Number.isFinite(epoch))updateStyles(display??visualDefaults);
      const seconds = (time - epoch) / 1000;
      heads.visible = this.enabled && Math.abs(seconds) <= 18 && heads.geometry.drawRange.count > 0;
      tails.visible = heads.visible && showTails && tails.geometry.drawRange.count > 0;
      uniforms.sunDirection.value.copy(sun);
      uniforms.seconds.value = heads.visible ? seconds : 0;
      markerScale=display?.markerScale??1;
      uniforms.pixelRatio.value = ratio*markerScale;
      uniforms.tailExponent.value=display?.trailFade??3;
      uniforms.tailAlpha.value=(display?.trailOpacity??24)/100;
    },
  };
}

// Time pages are independent of the current playback instant. Store both reference
// frames so changing camera orientation never requires another propagation.
const tau=2*Math.PI,dayMs=86400000;
const worldXYZ=p=>new THREE.Vector3(p.x,p.z,-p.y).divideScalar(EARTH_RADIUS_KM);
// All tracks share the same geocentric Sun. Only request these minute
// knots for lighting-aware paths. Do not interpolate the spacecraft state.
const sunKnots=new Map();
function solarKnot(t){
  let sun=sunKnots.get(t);
  if(!sun){
    sun=sunVector(t);
    if(sunKnots.size>=512)sunKnots.delete(sunKnots.keys().next().value);
    sunKnots.set(t,sun);
  }
  return sun;
}
function pathLight(p){
  if(p.solar)return p.solar;
  const t=Math.floor(p.t/60000)*60000,u=(p.t-t)/60000;
  const a=solarKnot(t),b=solarKnot(t+60000);
  const sun={x:a.x+u*(b.x-a.x),y:a.y+u*(b.y-a.y),z:a.z+u*(b.z-a.z)};
  const {x,y,z}=p.eci,r=EARTH_RADIUS_KM;
  const {clearance,solarRadius,earthRadius}=solarIllumination({x:x*r,y:-z*r,z:y*r},sun);
  const sunlight=100*discFraction(solarRadius,earthRadius,clearance+earthRadius);
  return p.solar={limb:clearance/solarRadius,solarClearance:clearance*360/tau,sunlight};
}
const lightSource=id=>id==='@sunlight'||id==='@solarClearance';
function needsLight(s){
  return !!(s.penumbra||s.umbra||s.lightFilter&&s.lightFilter!=='all'||lightSource(s.quantity)||s.effects?.some(e=>lightSource(e.id)));
}
function inLight(filter,limb){
  if(filter==='lit')return limb>-1;
  if(filter==='shadow')return limb<1;
  if(filter==='sunlight')return limb>=1;
  if(filter==='penumbra')return limb>-1&&limb<1;
  if(filter==='eclipse')return limb<=-1;
  return true;
}
function lightSplit(a,m,b){
  const x=pathLight(a),y=pathLight(m),z=pathLight(b);
  // Signed clearance in solar radii distinguishes both contacts even
  // when a coarse step crosses the entire penumbra. Near a grazing
  // minimum test the bend as well as the three sampled classifications.
  const lo=Math.min(x.limb,y.limb,z.limb),hi=Math.max(x.limb,y.limb,z.limb);
  const bend=Math.abs(x.limb-2*y.limb+z.limb);
  if(lo<1&&hi>=1||lo<=-1&&hi>-1)return true;
  if(bend>1e-8&&(lo>=1?lo-1:hi<=-1?-1-hi:Math.min(1-hi,lo+1))<bend)return true;
  return Math.abs(x.sunlight-2*y.sunlight+z.sunlight)>.4||Math.abs(x.sunlight-z.sunlight)>10;
}
function pathPoint(track,t,sat,sky,supplied){
  // Rounding a full Julian date loses tens of microseconds. At a shallow
  // crossing this can make successive samples alternate across the mask.
  const state=supplied??(sky?eventStateAt(track,t,sat):stateAt(track,t,sat));
  const p=state?.position,v=state?.inertialVelocity??state?.velocity;
  if(!p||!Number.isFinite(p.x+p.y+p.z))return null;
  const f=earthPosition(track,p,t,sat,sky?meanSiderealRotation(t):sat.gstime(t/dayMs+2440587.5));
  const g=earthGeodetic(f,sat);
  if(!Number.isFinite(g.longitude+g.latitude))return null;
  const ground=worldXYZ(sat.geodeticToEcf({...g,height:0}));
  return {t,...(sky&&{sky:sky.look(f,null,t)}),eci:worldXYZ(p),ecef:worldXYZ(f),ground,latitude:g.latitude,longitude:g.longitude,
    altitude:g.height,speed:v?Math.hypot(v.x,v.y,v.z):NaN,
    radial:v?(p.x*v.x+p.y*v.y+p.z*v.z)/Math.hypot(p.x,p.y,p.z):NaN};
}
export function pathWindow(track,time,spec,scenario){
  const period=tau*60000/track.no;
  const request=pathTimes(spec,period,time,scenario);
  const start=Math.max(track.bounds?.start??-Infinity,request.start);
  const end=Math.min(track.bounds?.end??Infinity,request.end);
  if(!Number.isFinite(period)||period<=0||![start,end].every(t=>Math.abs(t)<=8.64e15))throw Error('Path dates are outside the simulation clock.');
  // Keep an arbitrarily dense time grid cancellable one page at a time.
  const {step,page}=pathCadence(period,spec);
  return {period,start,end,step,page};
}
const wrapAngle=x=>x-tau*Math.round(x/tau);
// Longitude is undefined exactly on the rotation axis. An arbitrarily
// short arc can arrive at one meridian and leave on the opposite one.
function polarTurn(a,b){
  const angle=Math.abs(wrapAngle(b.longitude-a.longitude));
  return angle>Math.PI/2||angle>1e-9&&(Math.abs(a.latitude)===Math.PI/2||Math.abs(b.latitude)===Math.PI/2);
}
function midpointError(a,b,m,frame,mask){
  if(frame==='sky'){
    const x=a.sky,y=b.sky,z=m.sky;
    if(!x||!y||!z)return x||y||z?Infinity:0;
    if(x.visible!==y.visible||z.visible!==x.visible)return Infinity;
    if(!x.visible&&Math.max(x.elevation,y.elevation,z.elevation)<-5)return 0;
    // A nearly straight chord on the sky chart can skim a circular mask
    // twice. Test curvature in elevation independently of pixel tolerance.
    // Split only on the side bending toward the mask. As the interval halves,
    // this local curvature estimate decays quadratically for smooth paths.
    const bend=(2*z.elevation-x.elevation-y.elevation)*(x.visible?-1:1);
    if(bend>1e-10&&Math.min(Math.abs(x.elevation-mask),Math.abs(y.elevation-mask),
      Math.abs(z.elevation-mask))<=bend)return Infinity;
    return Math.hypot(z.x-(x.x+y.x)/2,z.y-(x.y+y.y)/2);
  }
  if(frame==='map'){
    if(polarTurn(a,b))return Infinity;
    const x=wrapAngle(m.longitude-a.longitude)-wrapAngle(b.longitude-a.longitude)/2;
    return Math.hypot(x,m.latitude-(a.latitude+b.latitude)/2);
  }
  const x=a[frame],y=b[frame],z=m[frame];
  return Math.hypot(z.x-(x.x+y.x)/2,z.y-(x.y+y.y)/2,z.z-(x.z+y.z)/2);
}
// Endpoints are transferred from the Workbench worker as UTC milliseconds.
// Binary search both the midpoint lookup and the page boundary iterator.
function packedEvent(bounds,valid){
  const known=valid&&packedEvent(valid);
  function first(t){
    let a=0,b=bounds.length/2;
    while(a<b){
      const i=Math.floor((a+b)/2);
      if(bounds[2*i+1]<=t)a=i+1;else b=i;
    }
    return a*2;
  }
  return {
    includes(t){return bounds[first(t)]<=t;},
    outside(t){return !!known?.includes(t)&&!this.includes(t);},
    split(start,end,mark){
      known?.split(start,end,mark);
      for(let i=first(start);i<bounds.length&&bounds[i]<=end;i+=2){
        mark(bounds[i]);mark(bounds[i+1]);
      }
    }
  };
}

// One shared in-flight batch. No background queue proportional to group
// size. Only active renderers ask for the next batch, including on resume.
export function pathEventCache(compute,stepSeconds,notice,{budget=4*1024*1024}={}){
  const ready=new Map(),batch=new Map(),busy={pending:true,retry:true};
  const consumers=new Set();
  let running=false,disposed=false,retained=0,warned=false,controller;
  async function flush(signal){
    if(disposed||signal.aborted)return;
    running=true;
    const entries=Array.from(batch.values());
    let reply;
    try{
      reply=await compute({mode:'pathEvents',stepSeconds,queries:entries.map(e=>e.query)},signal);
    }catch(error){reply=entries.map(()=>({error:error.message}));}
    if(disposed||signal.aborted)return;
    running=false;batch.clear();consumers.clear();controller=null;
    for(let i=0;i<entries.length;i++){
      const {key,band}=entries[i],r=reply?.[i];
      if(r?.bounds instanceof Float64Array&&r.bounds.length%2===0)Object.assign(band,packedEvent(r.bounds,r.known));
      else{
        band.error=true;
        if(!warned){warned=true;notice?.(r?.error||'The path event was unavailable.');}
      }
      band.pending=false;
      const bytes=768+2*key.length+(r?.bounds?.byteLength??0)+(r?.known?.byteLength??0);
      while(ready.size&&bytes+retained>budget){
        const oldest=ready.keys().next().value;
        retained-=ready.get(oldest).bytes;ready.delete(oldest);
      }
      // A single large event list can still be drawn and then replaced.
      ready.set(key,{band,bytes});retained+=bytes;
    }
  }
  function read(id,role,member,owner){
    if(disposed)return {error:true};
    if(!role){role='';member='';}
    else if(typeof role==='object'&&!Object.values(role).includes('@member'))member='';
    const key=JSON.stringify([id,role,member]);
    const hit=ready.get(key);
    if(hit){ready.delete(key);ready.set(key,hit);return hit.band;}
    if(batch.has(key)){consumers.add(owner);return batch.get(key).band;}
    if(running||batch.size>=read.batchSize)return busy;
    if(!batch.size){
      controller=new AbortController();
      const {signal}=controller;
      queueMicrotask(()=>flush(signal));
    }
    consumers.add(owner);
    const band={pending:true};
    batch.set(key,{key,band,query:{id,role,member}});
    return band;
  }
  read.batchSize=8;
  function abortBatch(){
    controller?.abort();controller=null;running=false;
    for(const {band} of batch.values())Object.assign(band,{pending:false,error:true});
    batch.clear();consumers.clear();
  }
  read.release=owner=>{
    if(consumers.delete(owner)&&!consumers.size)abortBatch();
  };
  read.dispose=()=>{
    disposed=true;
    abortBatch();compute.dispose?.();ready.clear();retained=0;
  };
  return read;
}

export function samplePathPage(...args){
  const job=pageSampling(...args);
  let next=job.next();
  while(!next.done)next=job.next();
  return next.value;
}
// A nominal page has sixteen steps. Recorded states and event boundaries
// can add thousands of interior vertices. Keep an interruptible cursor
// within a page so the next animation frame resumes where this one left off.
function* pageSampling(track,sat,start,end,step,frame,epsilon,spec,highlight,gate,consume,sky,effectBands=[]){
  if(!(step>=1&&end>=start&&epsilon>0))throw Error('Invalid path sampling interval.');
  const points=[],events=[],breaks=new Set([start,end]),burns=new Map();
  const lighting=needsLight(spec);
  const mark=(time,burn)=>{
    if(time>=start&&time<=end){breaks.add(time);if(burn)burns.set(time,burn);}
  };
  // Sorted event spans can be much longer than this page. Find the first
  // overlapping interval and split at precise boundaries, including short passes.
  sky?.split(start,end,mark);
  for(const band of new Set([highlight,gate,...effectBands])){
    if(!band)continue;
    band.split?.(start,end,mark);
    const spans=band.spans;
    if(!spans?.length)continue;
    let lo=0,hi=spans.length;
    while(lo<hi){const mid=Math.floor((lo+hi)/2);if(spans[mid].end<start)lo=mid+1;else hi=mid;}
    for(let i=lo;i<spans.length&&spans[i].start<=end;i++){mark(spans[i].start);mark(spans[i].end);}
  }
  mark(track.custom?.insertion);
  for(const s of track.mission?.segments??[]){
    mark(s.start,s.deltaVMps>0&&spec.maneuvers?'Δv '+s.index:null);
    mark(s.end);
  }
  const times=Array.from(breaks).sort((a,b)=>a-b);
  const get=t=>pathPoint(track,t,sat,sky);
  const samples=track.custom?.samples;
  const handoff=samples&&track.custom.kind!=='ephemeris'?track.custom.insertion:undefined;
  // Merge this page's ephemeris knots without copying the ephemeris or
  // scanning every state before the page. Each knot starts a new cubic.
  let knot=0,limit=samples?.length??0;
  while(knot<limit){
    const mid=Math.floor((knot+limit)/2);
    if(samples[mid][0]<=start)knot=mid+1;else limit=mid;
  }
  const nextKnot=()=>samples?.[knot]?.[0]??Infinity;
  let knotTime=handoff!=null&&start>=handoff?Infinity:nextKnot(),work=0;
  function event(a,b,field,up,down){
    if(!a||!b)return;
    const x=a[field],y=b[field];
    if(!(x<0&&y>=0||x>0&&y<=0))return;
    let lo=a,hi=b;
    while(hi.t-lo.t>1){
      const m=get((lo.t+hi.t)/2);
      if(!m)return;
      if((m[field]<0)===(x<0))lo=m;else hi=m;
    }
    events.push({point:hi,text:x<0?up:down});
  }
  function segment(a,b){
    if(a&&b&&b.t-a.t>1){
      const m=get((a.t+b.t)/2);
      let split=!m||midpointError(a,b,m,frame,sky?.minElevation)>epsilon||lighting&&lightSplit(a,m,b);
      // A cubic with an inflection at the midpoint can have zero midpoint
      // error and appreciable lobes on both sides. Also test each half.
      if(!split&&samples&&(handoff==null||b.t<=handoff)){
        const q=get((a.t+m.t)/2),r=get((b.t+m.t)/2);
        split=!q||!r||midpointError(a,m,q,frame,sky?.minElevation)>epsilon*.75||
          midpointError(m,b,r,frame,sky?.minElevation)>epsilon*.75;
      }
      if(split){
        segment(a,m);segment(m,b);return;
      }
    }
    // A visibility change forces refinement to a millisecond. Use the
    // visible endpoint so the marker is on the displayed side of the mask.
    // Route gaps and unavailable ephemerides have no look angle and must
    // never appear as geometric rise or set events.
    if(spec.maskCrossings&&sky&&a?.sky&&b?.sky&&a.sky.visible!==b.sky.visible)
      events.push({point:a.sky.visible?a:b,text:a.sky.visible?'Set':'Rise'});
    if(lighting&&a&&b){
      const x=pathLight(a).limb,y=pathLight(b).limb;
      // The final bracket is at most one millisecond wide. Keep the
      // post-contact vertex and both regimes for inclusive filter edges.
      if(spec.penumbra&&(x>=1)!==(y>=1))
        events.push({point:b,text:y<1?'Shadow in':'Shadow out',before:x});
      if(spec.umbra&&(x<=-1)!==(y<=-1))
        events.push({point:b,text:y<=-1?'Umbra in':'Umbra out',before:x});
    }
    if(spec.nodes)event(a,b,'latitude','AN','DN');
    if(spec.apsides&&a&&b&&Math.max(Math.abs(a.radial),Math.abs(b.radial))>1e-9)event(a,b,'radial','Pe','Ap');
    // Only break after refining to the clock's millisecond resolution.
    // Short date-line crossings have a small wrapped longitude change.
    if(frame==='map'&&a&&b&&polarTurn(a,b))points.push(null);
    points.push(b);
    // Stream highly curved spans instead of retaining a whole subdivided page.
    if(consume&&points.length>=512){
      consume({points,events,highlight});
      points.length=events.length=0;
      points.push(b);
    }
  }
  // Merge the time grid with the regular steps and solved boundaries. Each
  // mark is a propagated vertex, even between two coarse sampling times.
  const spacing=spec.ticks?Math.round(spec.tickSeconds*1000):0;
  const origin=spec.tickEpoch?Date.parse(spec.tickEpoch):0;
  let index=spacing?Math.ceil((start-origin)/spacing):0;
  let tick=spacing?origin+index*spacing:Infinity;
  function markTick(p){
    if(p)events.push({point:p,text:'Time mark',index,right:p.t===end});
    tick=origin+(++index)*spacing;
  }
  let prev=get(start);points.push(prev);
  if(tick===start)markTick(prev);
  for(let i=1;i<times.length;i++){
    const from=times[i-1],to=times[i];
    if(prev&&burns.has(from))events.push({point:prev,text:burns.get(from)});
    for(let j=1;;j++){
      const t=Math.min(to,from+j*step);
      while(Math.min(tick,knotTime)<t){
        const tm=Math.min(tick,knotTime),p=get(tm);
        segment(prev,p);prev=p;
        if(tm===tick)markTick(p);
        if(tm===knotTime){knot++;knotTime=nextKnot();}
        if(++work===64){work=0;yield;}
      }
      const p=get(t);
      if(t===handoff){
        // The final recorded ascent and the propagated insertion state
        // share an epoch but can disagree in both position and velocity.
        // Preserve both limits without classifying a jump as an event.
        const arrival=sampledState(samples,t);
        segment(prev,arrival&&pathPoint(track,t,sat,sky,arrival));
        points.push(null,p);
        knotTime=Infinity;
      }else segment(prev,p);
      prev=p;
      if(t===knotTime){knot++;knotTime=nextKnot();}
      if(tick===t)markTick(p);
      if(++work===64){work=0;yield;}
      if(t===to)break;
    }
  }
  // A page normally owns ignitions at its left edge. When a trace ends
  // exactly on the shared knot there is no following page to draw it.
  // Use the time-mark ownership rule so a longer trace draws it only once.
  if(prev&&burns.has(end))events.push({point:prev,text:burns.get(end),right:true});
  return {points,events,highlight};
}

// Start at the clock, alternating outward. Avoid allocating an array proportional
// to the requested duration before the first page becomes visible.
function* pagesNear(first,last,center){
  const anchor=Math.min(last,Math.max(first,center));
  for(let i=0;anchor-i>=first||anchor+i<=last;i++){
    if(anchor+i<=last)yield anchor+i;
    if(i&&anchor-i>=first)yield anchor-i;
  }
}
function* pagesInOrder(first,last){
  for(let i=first;i<=last;i++)yield i;
}
export function pathTargets(paths,project,selected,view){
  const targets=new Map();
  const groups=new Map((project?.lab?.groups??[]).map(g=>[g.id,g.members]));
  const records=new Map((project?.records??[]).map(row=>['sat:'+row[0],row]));
  const id=selected?'sat:'+selected[0]:null;
  if(id&&!records.has(id))records.set(id,selected);
  for(const spec of paths){
    if(!spec.visible)continue;
    const ids=spec.target==='@selected'?[id]:groups.get(spec.target)??[spec.target.startsWith('norad:')?'sat:'+spec.target.slice(6):spec.target];
    for(const key of ids){
      const row=records.get(key);
      if(!row||project?.workspace&&!markerSettings(project,key,view??activeWindow(project),'window',row).visible)continue;
      if(!targets.has(key))targets.set(key,{row,specs:[],marker:markerBindings(project,view,key).length&&markerSettings(project,key,view,'window',row)});
      targets.get(key).specs.push(spec);
    }
  }
  return targets;
}

// Only one named scalar is memoized per retained vertex. A field may depend
// on unrelated objects, so changing the evaluator also changes the cache key.
function pathValues(spec,field,stamp,readers){
  const key=spec.quantity??spec.id,native=pathQuantities[key];
  const sourceUnit=spec.unit&&(native?.unit??field?.(key,'unit'));
  // A project switch can briefly leave the last frame without a Workbench
  // evaluator. Respect the saved missing-data policy until it reconnects.
  // Never interpret untyped numbers as already in the requested unit.
  if(spec.unit&&!sourceUnit)return ()=>NaN;
  const factor=spec.unit?conversionFactor(sourceUnit,spec.unit):1;
  const role=graphicsRoles(spec);
  if(native)return p=>{
    if(lightSource(key))return factor*pathLight(p)[key.slice(1)];
    if(native?.sky){
      const look=p.sky;
      if(!look)return NaN;
      if(key==='@elevation')return factor*look.elevation;
      return factor*look.range*(key==='@lightTime'?1000/299792.458:1);
    }
    return factor*(key==='@latitude'?p.latitude*180/Math.PI:p[key.slice(1)]);
  };
  // A shared source can drive several channels in different units. Keep
  // one raw value on the point, and just two adjacent values per additional
  // source. Storage never grows as vertices times the number of effects.
  const identity=readers&&JSON.stringify([key,typeof role==='string'?[[role,'@member']]:
    Object.entries(role??{}).sort(([a],[b])=>a.localeCompare(b))]);
  let read=readers?.get(identity);
  if(!read&&readers?.size){
    let older,last;
    read=(p,member)=>{
      if(last?.t===p.t&&last.member===member)return last.value;
      if(older?.t===p.t&&older.member===member)return older.value;
      let v;
      try{v=field?.(key,'value',p.t,role,member);}catch{}
      older=last;last={t:p.t,member,value:Number.isFinite(v)?v:NaN};
      return last.value;
    };
  }
  read??=(p,member)=>{
    if(p.scalarKey!==key||p.reader!==stamp||p.scalarRole!==role||p.scalarMember!==member){
      let v;
      try{v=field?.(key,'value',p.t,role,member);}catch{}
      p.scalarRole=role;p.scalarMember=member;
      p.scalarKey=key;p.reader=stamp;p.scalarValue=Number.isFinite(v)?v:NaN;
    }
    return p.scalarValue;
  };
  readers?.set(identity,read);
  return (p,member)=>factor*read(p,member);
}
export function pathScale(spec,field,stamp=field,readers){
  const value=pathValues(spec,field,stamp,readers);
  const from=spec.pastColor??spec.from,to=spec.futureColor??spec.to;
  const stops=rampStops(spec,from,to);
  return function color(c,a,b,x,y,member){
    const u=value(a,member),v=value(b,member);
    if(!Number.isFinite(u)||!Number.isFinite(v))return spec.missing==='hide'?null:spec.missing==='muted'?'#6f7e95':undefined;
    const lo=rampFraction(spec,u),hi=rampFraction(spec,v);
    if(from===to||lo===hi)return rampColor(from,to,lo);
    if(Math.hypot(x.x-y.x,x.y-y.y)<2||Math.abs(lo-hi)<1/255)return rampColor(from,to,rampFraction(spec,(u+v)/2));
    const grad=c.createLinearGradient(x.x,x.y,y.x,y.y);
    grad.addColorStop(0,rampColor(from,to,lo));
    for(let i=0;i<stops.length;i++){
      const [level,ink]=stops[u<v?i:stops.length-1-i];
      const at=(spec.low+level*(spec.high-spec.low)-u)/(v-u);
      if(at>0&&at<1)grad.addColorStop(at,ink);
    }
    grad.addColorStop(1,rampColor(from,to,hi));
    return grad;
  };
}
// Unlike marker styling, evaluate along each orbit, at its own sample
// epochs. Event boundaries were already inserted into the trajectory.
function pathProgram(spec,field,stamp,bands,member){
  const readers=new Map();
  const base=spec.quantity?pathScale(spec,field,stamp,readers):null;
  const effects=spec.effects.map((s,i)=>{
    const event=bands[i];
    const enabled=event?t=>s.invert?event.outside(t):event.includes(t):null;
    if(s.effect==='visible')return {s,enabled};
    const read=pathValues(s,field,stamp,readers);
    const paint=s.effect==='color'?pathScale(s,field,stamp,readers):null;
    return {s,enabled,read,paint};
  });
  const sample={};
  return (a,b,t)=>{
    sample.width=spec.width;sample.opacity=1;sample.paint=base;sample.muted=false;
    for(const {s,enabled,read,paint} of effects){
      if(enabled&&!enabled(t)){
        if(s.effect==='visible')return null;
        continue;
      }
      if(!read)continue;
      const u=read(a,member),v=a===b?u:read(b,member);
      if(!Number.isFinite(u)||!Number.isFinite(v)){
        if(s.missing==='hide')return null;
        if(s.missing==='muted')sample.muted=true;
        continue;
      }
      if(paint){sample.paint=paint;sample.muted=false;}
      else{
        const out=markerOutput(s,rampFraction(s,(u+v)/2));
        if(s.effect==='width')sample.width=out;else sample.opacity=out/100;
      }
    }
    return sample;
  };
}
// Keep the raster independent of caption placement. A paused viewer may
// change legend pages or move a readout without recomputing its paths.
export function eventText(name,mode,t,time){
  if(mode==='off')return '';
  if(mode==='relative'){
    const seconds=Math.round((t-time)/1000);
    return name+' '+(seconds>0?'+':'')+seconds+' s';
  }
  if(mode!=='utc')return name;
  const iso=new Date(Math.round(t/1000)*1000).toISOString();
  return name+' '+(iso.slice(0,10)===new Date(time).toISOString().slice(0,10)?'':iso.slice(0,10)+' ')+iso.slice(11,19)+'Z';
}
export function tickText(spec,t,time,index){
  if(index%spec.tickEvery||spec.tickLabels==='off')return '';
  // Automatic relative labels should not shimmer at the display refresh
  // rate. Keep the precision of the grid for sub-second intervals.
  const automatic=!spec.tickPrecision||spec.tickPrecision==='auto';
  const step=Math.round(spec.tickSeconds*1000);
  const digits=automatic?(spec.tickLabels==='relative'?step%10?3:step%100?2:step%1000?1:0:3):Number(spec.tickPrecision);
  const resolution=10**(3-digits);
  const round=v=>Math.round(v/resolution)*resolution;
  const fraction=ms=>digits&&(!automatic||ms%1000)?'.'+String(ms%1000).padStart(3,'0').slice(0,digits):'';
  if(spec.tickLabels==='utc'){
    const date=new Date(round(t)),[day,clock]=date.toISOString().split('T');
    return (new Date(time).toISOString().startsWith(day)?'':day+' ')+clock.slice(0,8)+fraction(date.getUTCMilliseconds())+'Z';
  }
  const dt=round(spec.tickLabels==='relative'?t-time:t-Date.parse(spec.tickEpoch));
  if(spec.tickLabels==='clock'){
    const ms=Math.abs(dt),two=x=>String(Math.floor(x)%60).padStart(2,'0');
    return (dt<0?'T−':'T+')+Math.floor(ms/3600000)+':'+two(ms/60000)+':'+two(ms/1000)+
      fraction(ms);
  }
  return (spec.tickLabels==='elapsed'?'T':'')+(dt>=0?'+':'−')+Math.floor(Math.abs(dt)/1000)+fraction(Math.abs(dt))+' s';
}
function pathPainter(c,map,cam,k,time,sat,field,stamp,sky,events,eventScale=1){
  const scales=new WeakMap();
  const w=map?.w??c.canvas.width/k,h=map?.h??c.canvas.height/k;
  const rotation=new THREE.Matrix4().makeRotationY(-sat.gstime(time/dayMs+2440587.5));
  const temp=new THREE.Vector3();
  const scale=sky?sky.chart.r:map?map.width/tau:h/(2*Math.tan(cam.fov*Math.PI/360)*Math.max(.0001,cam.position.length()-1));
  // Stretch WGS84 into a unit sphere. The two tangent angles from eye
  // and spacecraft sum to the maximum visible geocentric separation.
  // Keep the signed clearance for detecting grazing segments.
  const polar=1/(1-1/298.257223563);
  const eye=!sky&&!map&&cam.position.clone();
  if(eye)eye.y*=polar;
  const tangent=eye&&Math.sqrt(Math.max(0,eye.lengthSq()-1));
  const eyeLength=eye&&eye.length();
  const nearScale=eye&&Math.max(.0001,cam.position.length()-1);
  function project3(p,frame){
    temp.copy(p[frame]);
    if(frame==='eci')temp.applyMatrix4(rotation);
    const y=temp.y*polar;
    const above=frame==='ground'?0:Math.max(0,temp.x**2+y*y+temp.z**2-1);
    const limb=(eye.x*temp.x+eye.y*y+eye.z*temp.z-1+tangent*Math.sqrt(above))/eyeLength;
    temp.applyMatrix4(cam.matrixWorldInverse);
    const depth=-temp.z;
    if(depth<cam.near||depth>cam.far||limb<0)return {visible:false,depth,limb};
    temp.applyMatrix4(cam.projectionMatrix);
    return {visible:true,depth,limb,x:(temp.x+1)*w/2,y:(1-temp.y)*h/2};
  }
  function project(p,frame){
    if(sky)return sky.pixel(p.sky);
    if(map)return {x:map.left+map.width*(.5+p.longitude/tau),y:map.top+map.width*(.25-p.latitude/tau)};
    return project3(p,frame);
  }
  function point(p,frame){
    const xy=project(p,frame);
    return xy?.visible===false?undefined:xy;
  }
  function line(a,b){
    if(!a||!b)return;
    if(!map){c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);return;}
    const dx=b.x-a.x-map.width*Math.round((b.x-a.x)/map.width);
    const first=Math.ceil(-Math.max(a.x,a.x+dx)/map.width);
    for(let x=a.x+first*map.width;Math.min(x,x+dx)<=w;x+=map.width){
      c.moveTo(x,a.y);c.lineTo(x+dx,b.y);
    }
  }
  function marker(p,label,frame,spec,member,name,index){
    if(!spec.opacity)return;
    const xy=point(p,frame);
    if(!xy)return;
    const {x,y}=xy;
    const tick=index!==undefined,major=tick&&index%spec.tickEvery===0;
    const radius=(tick?spec.tickRadius*(major?1:.58):spec.eventRadius??3)*eventScale;
    const color=tick?spec.tickColor:spec.eventColor??'#ffd69c';
    const begin=map?x+map.width*Math.ceil(-x/map.width):x;
    for(let px=begin;px<=w;px+=map?.width??Infinity){
      if(px<0||y<0||y>h)continue;
      if(map&&Math.abs(px-w/2)>map.width/2)continue;
      c.beginPath();c.arc(px,y,radius,0,tau);c.fillStyle=color;c.fill();c.strokeStyle='#172433';c.stroke();
      // Repeated revolutions and coincident paths can produce thousands of
      // identical glyphs. Retain the nearest occurrence of each type per
      // small screen cell. Never retain an orbit or trajectory sample.
      const cell=8*eventScale;
      const key=(Math.floor(y/cell)*(Math.floor(w/cell)+1)+Math.floor(px/cell))*15+
        (tick?major?7:8:label==='AN'?0:label==='DN'?1:label==='Pe'?2:label==='Ap'?3:label==='Rise'?4:label==='Set'?5:
          label==='Shadow in'?9:label==='Shadow out'?10:label==='Umbra in'?11:label==='Umbra out'?12:
          label==='Start'?13:label==='End'?14:6);
      const previous=events.get(key),distance=Math.abs(p.t-time);
      // Preserve the time extent of a stack without retaining every pass.
      // Keep only scalar copies so an inspection never pins a time page.
      const item={member,name,label,time:p.t,frame,x:px/eventScale,y:y/eventScale,
        ...(tick&&{tickIndex:index,major}),
        altitudeKm:p.altitude,latitude:p.latitude*360/tau,longitude:p.longitude*360/tau,
        ...(needsLight(spec)&&{sunlightPercent:pathLight(p).sunlight,solarClearanceDeg:pathLight(p).solarClearance}),
        ...(p.sky&&{azimuth:p.sky.azimuth,elevation:p.sky.elevation,rangeKm:p.sky.range})};
      if(previous){
        previous.count++;
        if(item.time<previous.first.time)previous.first=item;
        if(item.time>previous.last.time)previous.last=item;
        if(previous.distance<distance)continue;
      }
      events.set(key,{x:px,y,radius,text:tick?tickText(spec,p.t,time,index):eventText(label,spec.eventLabels,p.t,time),
        color,opacity:spec.opacity/100,distance,closest:item,count:previous?.count??1,
        first:previous?.first??item,last:previous?.last??item});
    }
  }
  // Straight guides can start in front of the limb and end well behind
  // it. Clip in physical space using the same WGS84 rays as vector guides.
  let clipGuide;
  function fixedKm(v,inertial=false){
    temp.copy(v);
    if(inertial)temp.applyMatrix4(rotation);
    return [temp.x*EARTH_RADIUS_KM,-temp.z*EARTH_RADIUS_KM,temp.y*EARTH_RADIUS_KM];
  }
  function groundKm([x,y,z]){
    const g=earthGeodetic({x,y,z},sat);
    const f=sat.geodeticToEcf({...g,height:0});
    return [f.x,f.y,f.z];
  }
  function guide(from,to){
    clipGuide??=rideProjector(cam,w,h);
    const piece=clipGuide(from,to);
    if(!piece)return;
    if(piece.before)line(piece.before.from,piece.before.to);
    line(piece.from,piece.to);
  }
  function plane(track){
    const state=stateAt(track,time,sat),v=state?.inertialVelocity??state?.velocity;
    if(!v||!state.position)return;
    const u=worldXYZ(state.position),normal=new THREE.Vector3().crossVectors(u,worldXYZ(v)).normalize();
    if(!normal.lengthSq())return;
    const radius=u.length(),axis=new THREE.Vector3().crossVectors(normal,u).normalize().multiplyScalar(radius);
    c.save();c.globalAlpha*=.36;c.lineWidth=.85*eventScale;c.beginPath();
    let last;
    for(let i=0;i<=180;i++){
      const a=tau*i/180;
      const p=fixedKm(u.clone().multiplyScalar(Math.cos(a)).addScaledVector(axis,Math.sin(a)),true);
      if(last)guide(last,p);
      last=p;
      if(i<180&&i%15===0)guide(p,groundKm(p));
    }
    c.stroke();c.restore();
  }
  function draw(page,spec,frame,win,style,track,member,highlight,name){
    const {start,end,brush}=win;
    const filter=spec.lightFilter!=='all'&&spec.lightFilter;
    const mode=spec.eventMode??'highlight';
    const permitted=t=>(!style?.include||style.include(t))&&
      (mode==='inside'?highlight?.includes(t):mode==='outside'?highlight?.outside(t):true);
    let baseColor;
    if(spec.quantity&&!win.program){
      if(!scales.has(spec))scales.set(spec,pathScale(spec,field,stamp));
      baseColor=scales.get(spec);
    }
    let prev,xy,pen,dash,alpha,ink,strokeWidth,open=false;
    const flush=()=>{if(open){c.stroke();open=false;pen=null;}};
    c.save();c.lineJoin='round';c.lineCap=brush.cap;c.lineWidth=spec.width*eventScale;
    let pad=c.lineWidth+2;
    for(const s of spec.effects??[])if(s.effect==='width')pad=Math.max(pad,Math.max(s.min,s.max)*eventScale+2);
    // Changing width or alpha forces a new Canvas stroke. A round cap at
    // every internal sample would paint a translucent track twice there.
    function endCap(a,b,r){
      const angle=Math.atan2(a.y-b.y,a.x-b.x);
      c.fillStyle=c.strokeStyle;
      if(brush.cap==='round'){
        c.beginPath();c.arc(a.x,a.y,r,angle-Math.PI/2,angle+Math.PI/2);c.fill();
      }else{
        c.save();c.translate(a.x,a.y);c.rotate(angle);c.fillRect(0,-r,r,2*r);c.restore();
      }
    }
    function stroke(first,next,x,y){
      const mid=(first.t+next.t)/2,future=mid>time;
      if(!x||!y||x.visible===false||y.visible===false){pen=null;return;}
      const wrap=map&&Math.round((x.x-y.x)/map.width);
      const endPixel=wrap?{x:y.x+wrap*map.width,y:y.y}:y;
      // Every moveTo starts a new Canvas dash. Carry the projected length
      // between batches, colors, event gates, repeated worlds and time pages.
      // Count a wrapped chord exactly once, regardless of the copies drawn.
      const dashed=brush.cycle>0&&(future||spec.dash!=='future');
      let offset=brush.offset;
      const length=dashed?Math.hypot(endPixel.x-x.x,y.y-x.y):0;
      if(dashed)brush.offset=(offset+length)%brush.cycle;
      // Near the vehicle a short physical chord can project hundreds of
      // thousands of pixels. Clip before Canvas expands its individual dashes.
      // Retain original gradient coordinates and skip the invisible phase.
      let startPixel=x,stopPixel=y;
      if(!sky&&!map&&(x.x<0||x.x>w||y.x<0||y.x>w||x.y<0||x.y>h||y.y<0||y.y>h)){
        const dx=y.x-x.x,dy=y.y-x.y;
        if(Math.max(x.x,y.x)<-pad||Math.min(x.x,y.x)>w+pad||
           Math.max(x.y,y.y)<-pad||Math.min(x.y,y.y)>h+pad){pen=null;return;}
        const lo=Math.max(0,dx?((dx>0?-pad:w+pad)-x.x)/dx:0,dy?((dy>0?-pad:h+pad)-x.y)/dy:0);
        const hi=Math.min(1,dx?((dx>0?w+pad:-pad)-x.x)/dx:1,dy?((dy>0?h+pad:-pad)-x.y)/dy:1);
        if(lo>=hi){pen=null;return;}
        if(lo>0){
          startPixel={x:x.x+lo*dx,y:x.y+lo*dy};
          if(dashed)offset=(offset+lo*length)%brush.cycle;
        }
        if(hi<1)stopPixel={x:x.x+hi*dx,y:x.y+hi*dy};
      }
      if(!permitted(mid)||filter&&!inLight(filter,(pathLight(first).limb+pathLight(next).limb)/2)){pen=null;return;}
      const effect=win.program?.(first,next,mid);
      if(win.program&&(!effect||effect.opacity===0)){pen=null;return;}
      const width=(effect?.width??spec.width)*eventScale;
      const color=effect?.paint??baseColor;
      const amount=Math.min(1,Math.abs(mid-time)/Math.max(1,future?end-time:time-start));
      const bucket=Math.round(amount*32)/32;
      const highlighted=mode==='highlight'?highlight?.includes(mid):mode==='highlightOutside'&&highlight?.outside(mid);
      let tint=highlighted?spec.highlightColor:effect?.muted?'#6f7e95':color?.(c,first,next,x,endPixel,member);
      const timeRamp=tint===undefined&&spec.gradient;
      if(tint===null){pen=null;return;}
      function blend(a,b){
        if(next.t-first.t<(end-start)/255||Math.hypot(a.x-b.x,a.y-b.y)<2)
          return rampColor(spec.pastColor,spec.futureColor,(mid-start)/(end-start));
        const gradient=c.createLinearGradient(a.x,a.y,b.x,b.y);
        gradient.addColorStop(0,rampColor(spec.pastColor,spec.futureColor,(first.t-start)/(end-start)));
        gradient.addColorStop(1,rampColor(spec.pastColor,spec.futureColor,(next.t-start)/(end-start)));
        return gradient;
      }
      if(tint===undefined)tint=timeRamp?blend(x,endPixel):future?spec.futureColor:spec.pastColor;
      const coverage=spec.dash==='future'&&!future?1:brush.coverage;
      const op=(1-bucket*spec.fade/100)*spec.opacity/100*coverage*(effect?.opacity??1);
      if(win.extent&&op>0)win.extent.add(.5+first.longitude/tau,.5-first.latitude/Math.PI,
        .5+next.longitude/tau,.5-next.latitude/Math.PI,width/2);
      const copies=map&&(wrap||x.x<0||x.x>w||y.x<0||y.x>w||map.width<w);
      const capped=effect&&!dashed&&brush.cap!=='butt';
      const firstCap=capped&&first.t===start,lastCap=capped&&next.t===end;
      if(!open||ink!==tint||alpha!==op||strokeWidth!==width||dash!==dashed||dashed&&(pen!==startPixel||copies)){
        flush();ink=tint;alpha=op;dash=dashed;strokeWidth=width;
        c.globalAlpha=op;c.strokeStyle=tint;c.lineWidth=width;
        c.lineCap=capped?'butt':brush.cap;
        c.setLineDash(dashed?brush.array:[]);
        c.lineDashOffset=dashed?offset:0;
        c.beginPath();open=true;
      }
      if(!map&&pen===startPixel)c.lineTo(stopPixel.x,stopPixel.y);
      else if(map){
        if(!copies){
          if(pen!==x)c.moveTo(x.x,x.y);
          c.lineTo(y.x,y.y);
          pen=y;
        }else if(typeof tint==='object'||firstCap||lastCap){
          // Each repeated map copy needs its own gradient coordinates.
          flush();
          const dx=endPixel.x-x.x;
          const offset=Math.ceil(-Math.max(x.x,endPixel.x)/map.width);
          for(let px=x.x+offset*map.width;Math.min(px,px+dx)<=w;px+=map.width){
            const a={x:px,y:x.y},b={x:px+dx,y:y.y};
            c.strokeStyle=typeof tint==='string'?tint:timeRamp?blend(a,b):color(c,first,next,a,b,member);
            c.beginPath();c.moveTo(px,x.y);c.lineTo(px+dx,y.y);c.stroke();
            if(firstCap)endCap(a,b,width/2);
            if(lastCap)endCap(b,a,width/2);
          }
          pen=null;
        }else{line(x,y);pen=null;}
      }else line(startPixel,stopPixel);
      if(!map)pen=stopPixel;
      if(!copies&&(firstCap||lastCap)){
        flush();
        if(firstCap&&startPixel===x)endCap(x,y,width/2);
        if(lastCap&&stopPixel===y)endCap(y,x,width/2);
      }
    }
    // Retain camera-independent pages. Refine only the chords that straddle
    // a visibility boundary, approach a tangent or pass close to the eye.
    function trace(a,b,x,y,regular){
      if(!sky&&!map&&b.t-a.t>1){
        const span2=a[frame].distanceToSquared(b[frame]);
        const crossing=x.visible!==y.visible;
        const grazing=Math.min(Math.abs(x.limb),Math.abs(y.limb))<=2*span2;
        const depthEdge=Math.min(x.depth,y.depth)<=cam.near+span2&&Math.max(x.depth,y.depth)>=cam.near-span2;
        const close=x.visible&&y.visible&&Math.min(x.depth,y.depth)<nearScale;
        if(crossing||grazing||depthEdge||close){
          const t=(a.t+b.t)/2;
          const m=regular&&page.cost?win.refine(page,t):pathPoint(track,t,sat);
          if(!m){pen=null;return;}
          const z=project3(m,frame);
          // Check for a brief visible or occulted arc with like endpoints.
          const bend=(2*z.limb-x.limb-y.limb)*(x.limb>=0?-1:1);
          const nearTurn=grazing&&bend>1e-12&&Math.min(Math.abs(x.limb),Math.abs(y.limb),Math.abs(z.limb))<=bend;
          const depthBend=Math.abs(2*z.depth-x.depth-y.depth);
          const nearClip=depthEdge&&depthBend>1e-12&&Math.min(...[x,y,z].map(p=>Math.abs(p.depth-cam.near)))<=depthBend;
          let refine=crossing||z.visible!==x.visible||nearTurn||nearClip;
          if(!refine&&x.visible){
            // Distance from projected midpoint to the straight screen
            // segment is independent of perspective speed along the line.
            const dx=y.x-x.x,dy=y.y-x.y;
            const f=Math.max(0,Math.min(1,((z.x-x.x)*dx+(z.y-x.y)*dy)/(dx*dx+dy*dy||1)));
            refine=Math.hypot(z.x-x.x-f*dx,z.y-x.y-f*dy)>spec.tolerance;
          }
          if(refine){trace(a,m,x,z,regular);trace(m,b,z,y,regular);return;}
        }
      }
      stroke(a,b,x,y);
    }
    for(const p of page.points){
      if(!p){prev=xy=pen=null;continue;}
      if(prev&&p.t>=start&&prev.t<=end){
        const lo=Math.max(start,prev.t),hi=Math.min(end,p.t);
        if(lo<hi){
          const first=lo===prev.t?prev:pathPoint(track,lo,sat,sky);
          const next=hi===p.t?p:pathPoint(track,hi,sat,sky);
          if(first&&next){
            const x=lo===prev.t&&xy?xy:project(first,frame),y=project(next,frame);
            // Split at the actual clock, never at the nearest cached sample.
            if(lo<time&&time<hi){
              const now=pathPoint(track,time,sat,sky);
              if(now){
                const center=project(now,frame);
                trace(first,now,x,center);trace(now,next,center,y);
              }else pen=null;
            }else trace(first,next,x,y,first===prev&&next===p);
            xy=y;
          }else xy=pen=null;
        }
      }
      prev=p;
    }
    flush();c.setLineDash([]);c.globalAlpha=spec.opacity/100;c.lineWidth=eventScale;
    // An interior boundary belongs to the next page. Include the right
    // endpoint on the last page, even when the time window is exactly aligned.
    const inWindow=e=>{
      const p=e.point;
      if(p.t<start||p.t>end||e.right&&p.t!==end||!permitted(p.t))return false;
      if(filter&&!inLight(filter,pathLight(p).limb)&&!(e.before!=null&&inLight(filter,e.before)))return false;
      const effect=win.program?.(p,p,p.t);
      if(win.program&&(!effect||effect.opacity===0))return false;
      const color=effect?.paint??baseColor;
      if(e.index===undefined&&!e.edge||!color||effect?.muted||spec.missing!=='hide')return true;
      if(mode==='highlight'?highlight?.includes(p.t):mode==='highlightOutside'&&highlight?.outside(p.t))return true;
      // Equal endpoints only sample a single value, without a gradient.
      return color(c,p,p,null,null,member)!==null;
    };
    if(!sky&&!map&&spec.projections&&frame!=='ground'){
      c.beginPath();c.strokeStyle=spec.pastColor;c.globalAlpha*=.45;
      const drop=p=>{
        const from=fixedKm(p[frame],frame==='eci');
        guide(from,frame==='eci'?groundKm(from):fixedKm(p.ground));
      };
      if(spec.ticks){
        for(const e of page.events)if(e.index!==undefined&&(!spec.tickMajorDrops||e.index%spec.tickEvery===0)&&inWindow(e))drop(e.point);
      }else{
        const p=page.points[0];
        if(p&&p.t>=start&&p.t<=end&&permitted(p.t)&&(!filter||inLight(filter,pathLight(p).limb))&&(!win.program||win.program(p,p,p.t)?.opacity))drop(p);
      }
      c.stroke();c.globalAlpha=spec.opacity/100;
    }
    if(spec.ticks){
      c.lineWidth=eventScale;
      for(const e of page.events)if(e.index!==undefined&&inWindow(e))
        marker(e.point,e.text,frame,spec,member,name,e.index);
    }
    c.lineWidth=2*eventScale;
    for(const e of page.events)if(e.index===undefined&&inWindow(e))marker(e.point,e.text,frame,spec,member,name);
    // Moving endpoints belong to the clipped window, never the cached page.
    // Only the final draw for their owning page emits them, including when
    // sampling had to stream intermediate chunks.
    if(spec.endpoints){
      const edge=(t,label)=>{
        const point=pathPoint(track,t,sat,sky);
        if(point&&inWindow({point,edge:true}))marker(point,label,frame,spec,member,name);
      };
      if(win.startPage)edge(start,'Start');
      if(win.endPage)edge(end,'End');
    }
    c.restore();
  }
  return {scale,draw,plane,point,line};
}

// The viewer owns its page cache. A seek expires out-of-range pages. Stopping
// work requires no pending promises, network connection or server propagation.
export function createPathRenderer(sat,{cacheBytes=pathCapacity.primary}={}){
  // Conservative accounting for the three vectors, sample and event metadata,
  // plus a per-track reservation. The budget governs retention, not path span.
  let retained=0;
  const orbitCost=pathCapacity.orbit;
  // Camera motion changes which chords need refinement. The propagated
  // midpoint of a regular chord is view independent. Use spare page space
  // for these points, with the original pages always taking precedence.
  // Never retain the continuously moving clock or window edges.
  const refinements=new Map(),pointCost=pathCapacity.vertex+128;
  let refinementBytes=0,refinementHits=0,refinementMisses=0;
  function discardRefinements(page){
    const points=refinements.get(page);
    if(!points)return;
    const cost=points.size*pointCost;
    retained-=cost;refinementBytes-=cost;refinements.delete(page);
  }
  function reserve(bytes){
    if(retained-refinementBytes+bytes>cacheBytes)return false;
    while(retained+bytes>cacheBytes)discardRefinements(refinements.keys().next().value);
    return true;
  }
  function refinedPoint(track,page,t){
    let points=refinements.get(page);
    const hit=points?.get(t);
    if(hit){refinementHits++;return hit;}
    refinementMisses++;
    const point=pathPoint(track,t,sat);
    if(!point||retained+pointCost>cacheBytes||refinementBytes+pointCost>cacheBytes/6)return point;
    if(!points){points=new Map();refinements.set(page,points);}
    points.set(t,point);refinementBytes+=pointCost;retained+=pointCost;
    return point;
  }
  function release(row){
    const entry=cache.get(row);
    if(!entry)return;
    retained-=orbitCost;
    for(const page of entry.pages.values()){discardRefinements(page);retained-=page.cost;}
    cache.delete(row);
  }
  function resetCache(){cache.clear();refinements.clear();refinementBytes=retained=0;}
  let cache=new Map(),projectKey,selectedKey,viewKey,styleKey,groupKey,workspaceKey,targets=new Map(),paused=false;
  let scenario;
  let sampled=0,reused=0,streamedPages=0;
  // Vertices keep a tiny revision token, never the evaluator or scenario.
  let image,revision=0,readerToken={},sourceKey,fieldKey;
  const events=new Map(),heads=new Map();
  const consumer={};
  function effectBand(s,band,member){
    if(s.effect==='visible')return band?.(s.id,s.inputMap,member,consumer)??{error:true};
    if(s.when)return band?.(s.when,s.whenMap,member,consumer)??{error:true};
    return null;
  }
  let eventFrame,progress,provider,extent,extentReady=false;
  function releaseEvents(){provider?.release?.(consumer);provider=null;}
  function invalidate(){
    events.clear();heads.clear();eventFrame=progress=null;
    revision++;readerToken={};sourceKey=fieldKey=undefined;
    if(image?.layer)image.layer.width=image.layer.height=1;
    image=null;
  }
  function clear(){
    releaseEvents();invalidate();resetCache();targets.clear();
    scenario=styleKey=projectKey=selectedKey=viewKey=groupKey=workspaceKey=undefined;paused=false;
  }
  function prepare(project,view,selected,display){
    const paths=display?.paths;
    if(!paths?.length){if(styleKey)clear();return false;}
    const groups=project?.lab?.groups,workspace=project?.workspace;
    if(paths!==styleKey||projectKey!==project?.records||viewKey!==view||selectedKey!==selected||
       groupKey!==groups||workspaceKey!==workspace||scenario?.start!==project?.start||scenario?.end!==project?.end){
      releaseEvents();
      invalidate();
      groupKey=groups;workspaceKey=workspace;
      scenario={start:project?.start,end:project?.end};
      projectKey=project?.records;viewKey=view;styleKey=paths;selectedKey=selected;paused=false;
      targets=pathTargets(paths,project,selected,view);
      // Normalized rows are immutable. Keep unchanged trajectories across
      // edits to a different spacecraft, group membership or window style.
      // The page tag independently keys the frame, resolution and gates.
      for(const [row] of cache)if(targets.get('sat:'+row[0])?.row!==row)release(row);
    }
    return targets.has('sat:'+selected?.[0]);
  }
  const versions=new WeakMap();
  let nextVersion=0;
  function version(key){
    if(!key)return 0;
    if(!versions.has(key))versions.set(key,++nextVersion);
    return versions.get(key);
  }
  // Live updates a shared observer object in place. Use its coordinates for
  // fixed sites, but key moving stations by route, not by the clock sample.
  function stationKey(sky){
    const p=sky.point;
    return p?.geometry?.kind==='route'?'route:'+version(p.geometry):
      [p?.latitude,p?.longitude,p?.heightKm??0].join(',');
  }
  // A stationary view is rasterized incrementally. Resume at the next page
  // instead of redrawing every finished path on each animation frame.
  function render(c,options){
    if(provider!==options.band){releaseEvents();provider=options.band;}
    const stats=progress=paint(c,options);
    // Draw above all path pages, including the cached paused raster. Keep
    // these separate from orbital events and their time/position hit tests.
    if(stats&&heads.size){
      c.save();c.setLineDash([]);c.strokeStyle='#051328';c.lineWidth=1.5*(options.eventScale??1);
      for(const item of heads.values()){
        c.globalAlpha=item.opacity;c.fillStyle=item.color;
        c.beginPath();c.arc(item.x,item.y,item.radius,0,tau);c.fill();c.stroke();
        if(item.text)options.captions?.push(item);
      }
      c.restore();
    }
    eventFrame=stats&&{time:options.time,scale:options.eventScale??1,
      partial:stats.done!==stats.total||!!stats.errors||!!stats.preview||!!stats.waiting};
    return stats;
  }
  function paint(c,options){
    if(paused||!targets.size)return null;
    const {time,map,cam,k=1,inertial,budget=5,still,source,sky}=options;
    if(sourceKey!==source||fieldKey!==options.field){
      if(image)invalidate();
      readerToken={};sourceKey=source;fieldKey=options.field;
    }
    if(!still||!c.canvas.ownerDocument){
      if(image)invalidate();
      events.clear();heads.clear();
      return renderPages(c,options,null).next().value;
    }
    const {width,height}=c.canvas;
    const tag=[revision,time,inertial,k,options.eventScale??1,width,height,...sky?[stationKey(sky),sky.minElevation,sky.chart.x,sky.chart.y,sky.chart.r]:map?[map.top,map.left,map.width]:[cam.fov,...cam.matrixWorld.elements]].join('/');
    if(!image||image.tag!==tag||image.source!==source){
      events.clear();heads.clear();
      const layer=image?.layer??c.canvas.ownerDocument.createElement('canvas');
      sizeSurface(layer,width,height);
      const ctx=layer.getContext('2d');ctx.setTransform(k,0,0,k,0,0);ctx.clearRect(0,0,width/k,height/k);
      image={tag,source,layer,deadline:0};
      image.generator=renderPages(ctx,options,image);
    }
    if(image.generator){
      image.deadline=performance.now()+budget;
      const next=image.generator.next();
      image.stats=next.value;
      if(next.done){
        image.generator=null;
        if(next.value.done<next.value.total)image.tag=null; // Waiting for computed intervals.
      }
    }
    c.drawImage(image.layer,0,0,width/k,height/k);
    return image.stats;
  }
  function* renderPages(c,{time,map,cam,sky,k=1,inertial,track,band,appearance,field,budget=5,eventScale=1},still){
    sampled=reused=streamedPages=0;
    refinementHits=refinementMisses=0;
    const painter=pathPainter(c,map,cam,k,time,sat,field,readerToken,sky,events,eventScale);
    const fitted=map&&selectedKey?'sat:'+selectedKey[0]:null;
    extentReady=false;
    if(fitted)(extent??=trackExtent()).reset();
    const site=sky&&stationKey(sky);
    const deadline=performance.now()+budget;
    let done=0,total=0,errors=0,processed=0,building=true,preview=false;
    const ahead=still&&band?.batchSize?targets.entries():null;
    for(const [key,{row,specs,marker}] of targets){
      const pendingBefore=total-done,errorsBefore=errors;
      if(ahead&&processed%band.batchSize===0){
        for(let i=0;i<band.batchSize;i++){
          const next=ahead.next();if(next.done)break;
          const [member,target]=next.value;
          for(const s of target.specs){
            if(s.highlight)band(s.highlight,graphicsRoles(s,true),member,consumer);
            for(const effect of s.effects??[])effectBand(effect,band,member);
          }
        }
      }
      let entry=cache.get(row);
      if(!entry){
        if(!building){total++;continue;}
        try{
          entry={orbit:satelliteRecord(row,sat),pages:new Map()};
          if(reserve(orbitCost)){cache.set(row,entry);retained+=orbitCost;}
          else if(!still){preview=true;building=false;total++;continue;}
        }
        catch{errors++;continue;}
      }
      const {orbit,pages}=entry,used=new Set(),style=track?.(row[0]);
      let styleAtClock,current;
      for(let spec of specs){
        if(spec.dataStyle&&marker&&appearance){
          styleAtClock??=appearance(key,marker,time,viewKey);
          const m=styleAtClock;
          if(!m.visible||m.opacity===0)continue;
          spec={...spec,...(!spec.quantity&&{pastColor:m.color,futureColor:m.color}),opacity:spec.opacity*(m.opacity??1),width:spec.width*m.size/marker.size};
        }
        let highlight=spec.highlight?band?.(spec.highlight,graphicsRoles(spec,true),key,consumer):null;
        const gate=style?.band;
        const effectBands=spec.effects?.map(s=>effectBand(s,band,key));
        // Hold the paused raster at its current cursor while the next event
        // resolves. Replaying the prefix here can starve late group members.
        while(still&&(highlight?.pending||gate?.pending||effectBands?.some(b=>b?.pending))){
          yield {done,total:total+1,errors,processed,targets:targets.size,waiting:true};
          if(highlight?.retry)highlight=band(spec.highlight,graphicsRoles(spec,true),key,consumer);
          effectBands?.forEach((b,i)=>{if(b?.retry)effectBands[i]=effectBand(spec.effects[i],band,key);});
        }
        if(highlight?.pending||gate?.pending||effectBands?.some(b=>b?.pending)){total++;continue;}
        if(spec.highlight&&!highlight||highlight?.error||gate?.error||effectBands?.some(b=>b?.error)){errors++;continue;}
        const frame=sky?'sky':map?'map':spec.frame==='viewer'?inertial?'eci':'ecef':spec.frame.toLowerCase();
        let win;
        try{win=pathWindow(orbit,time,spec,scenario);}catch{errors++;continue;}
        if(!(win.end>win.start))continue;
        win.brush=pathStroke(spec,eventScale,time);
        if(key===fitted)win.extent=extent;
        if(spec.effects?.length)win.program=pathProgram(spec,field,readerToken,effectBands,key);
        if(!map&&!sky)win.refine=(page,t)=>refinedPoint(orbit,page,t);
        if(spec.head&&spec.head!=='off'&&spec.opacity>0&&time>=win.start&&time<=win.end&&
           (!style?.include||style.include(time))&&
           (spec.eventMode==='inside'?highlight?.includes(time):spec.eventMode==='outside'?highlight?.outside(time):true)){
          try{
            if(current===undefined)current=pathPoint(orbit,time,sat,sky);
            const pos=current&&(!spec.lightFilter||spec.lightFilter==='all'||inLight(spec.lightFilter,pathLight(current).limb))&&painter.point(current,frame);
            if(pos){
              const w=map?.w??c.canvas.width/k,h=map?.h??c.canvas.height/k;
              const x=map?pos.x+map.width*Math.round((w/2-pos.x)/map.width):pos.x;
              const effect=win.program?.(current,current,time);
              const selected=spec.eventMode==='highlight'?highlight?.includes(time):spec.eventMode==='highlightOutside'&&highlight?.outside(time);
              if(x>=0&&x<=w&&pos.y>=0&&pos.y<=h&&(!win.program||effect?.opacity)&&
                !(spec.quantity&&!selected&&!effect?.muted&&spec.missing==='hide'&&
                  (effect?.paint??pathScale(spec,field,readerToken))(c,current,current,pos,pos,key)===null)){
                heads.set(key+(frame==='ground'?'|ground':''),{x,y:pos.y,radius:spec.headRadius*eventScale,
                  color:spec.headColor,opacity:spec.opacity/100*(effect?.opacity??1),
                  preferred:sky&&x<sky.chart.x?1:0,
                  nameOf:spec.head==='name'?row[0]:undefined,
                  text:spec.head==='name'?row[1]:spec.head==='id'?String(row[0]):''});
              }
            }
          }catch{errors++;}
        }
        const {page,step}=win,first=Math.floor(win.start/page),last=Math.ceil(win.end/page)-1;
        const epsilon=2**Math.floor(Math.log2(spec.tolerance/painter.scale));
        const tag=[frame,...sky?[site,sky.minElevation,+!!spec.maskCrossings]:[],step,epsilon,+spec.nodes,+spec.apsides,+spec.maneuvers,
          +needsLight(spec),+!!spec.umbra,+!!spec.penumbra,
          spec.ticks?spec.tickSeconds:0,spec.ticks?spec.tickEpoch:'',version(highlight),version(gate),
          ...(effectBands?.filter(Boolean).map(version)??[])].join('/')+'/';
        total+=last-first+1;
        const draw=(i,data)=>{
          const id=tag+i;if(pages.has(id))used.add(id);done++;
          if(data?.error){errors++;return;}
          win.startPage=i===first;win.endPage=i===last;
          painter.draw(data,spec,frame,win,style,orbit,key,highlight,row[1]);
          win.startPage=win.endPage=false;
        };
        if(spec.plane&&!map&&!sky){c.save();c.strokeStyle=spec.pastColor;c.globalAlpha=spec.opacity/100;painter.plane(orbit);c.restore();}
        const center=Math.floor(time/page);
        // Still rasters can stream past pages without retaining any. Visit
        // dashed strokes chronologically so the previous phase is available.
        // Future-only dashes already run in order with clock-first sampling.
        const ordered=win.brush.cycle&&spec.dash!=='future';
        if(building)for(const i of still&&ordered?pagesInOrder(first,last):pagesNear(first,last,center)){
          const id=tag+i;
          let data=pages.get(id);
          if(data)reused++;
          else{
            sampled++;
            let streamed=false;
            const consume=chunk=>{
              streamed=true;
              if(still)painter.draw(chunk,spec,frame,win,style,orbit,key,highlight,row[1]);
            };
            try{
              const left=Math.max(i*page,orbit.bounds?.start??-Infinity);
              const right=Math.min((i+1)*page,orbit.bounds?.end??Infinity);
              const job=pageSampling(orbit,sat,left,right,step,frame,epsilon,spec,highlight,gate,consume,sky,effectBands);
              let next=job.next();
              while(!next.done){
                if(!still&&streamed)break;
                if(still&&performance.now()>=still.deadline)
                  yield {done,total,errors,processed,targets:targets.size};
                next=job.next();
              }
              if(!next.done){preview=true;building=false;break;}
              data=next.value;
              data.highlight=null; // Cached vertices must not retain evicted event buffers.
            }catch{data={error:true};}
            const cost=pathCapacity.page+(sky?pathCapacity.skyVertex:pathCapacity.vertex)*((data.points?.length??0)+(data.events?.length??0));
            if(!streamed&&cache.has(row)&&reserve(cost)){
              data.cost=cost;retained+=cost;pages.set(id,data);
            }else if(!still){
              preview=true;building=false;break;
            }else streamedPages++;
            if(!still&&performance.now()>=deadline){building=false;break;}
          }
          if(still){
            draw(i,data);
            if(performance.now()>=still.deadline)yield {done,total:Math.max(done+1,total),errors,processed,targets:targets.size};
          }
        }
        if(still)continue;
        // While playing, sample near the clock first. Sort only resident
        // pages, never allocate or iterate over the entire requested span.
        const resident=win.brush.cycle?[]:null;
        for(const [id,data] of pages){
          if(!id.startsWith(tag))continue;
          const i=Number(id.slice(tag.length));
          if(i>=first&&i<=last){
            if(resident)resident.push(i);else draw(i,data);
          }
        }
        if(resident)for(const i of resident.sort((a,b)=>a-b))draw(i,pages.get(tag+i));
      }
      if(key===fitted)extentReady=errors===errorsBefore&&total-done===pendingBefore;
      processed++;
      for(const [id,page] of pages)if(!used.has(id)){discardRefinements(page);retained-=page.cost;pages.delete(id);}
      if(!pages.size)release(row);
    }
    return {done,total,errors,preview};
  }
  return {prepare,render,clear,invalidate,events,get eventFrame(){return eventFrame;},get retainedBytes(){return retained;},
    mapBounds(id){
      if(!extentReady||selectedKey?.[0]!==id||!eventFrame)return null;
      return extent?.bounds()??null;
    },
    status(){return {active:this.active,canceled:paused,targets:targets.size,retainedBytes:retained,
      pagesSampled:progress?sampled:0,pagesReused:progress?reused:0,pagesStreamed:progress?streamedPages:0,
      refinementBytes,refinementHits:progress?refinementHits:0,refinementMisses:progress?refinementMisses:0,
      time:eventFrame?.time??null,partial:eventFrame?.partial??this.active,pagesDrawn:progress?.done??0,
      pagesKnown:progress?.total??0,waiting:!!progress?.waiting,errors:progress?.errors??0};},
    get active(){return targets.size>0&&!paused;},get canceled(){return paused;},
    cancel(){paused=true;releaseEvents();resetCache();invalidate();},
    resume(){paused=false;invalidate();}};
}

// One screen-space quad per clipped segment. The scene camera uses Earth
// radii but the vehicle pass writes logarithmic depth in metres. Interpolate
// reciprocal eye depth in screen space, including on very long sight lines.
const guideVertex = /* glsl */ `
  attribute vec3 startPoint, endPoint;
  attribute vec4 brush;
  attribute vec3 pen;
  uniform vec4 viewport;
  varying vec2 local;
  flat out vec3 depths;
  flat out vec4 color;
  flat out vec3 stroke;
  void main(){
    vec2 delta=endPoint.xy-startPoint.xy;
    float len=length(delta);
    vec2 axis=len>0.00001?delta/len:vec2(1.,0.);
    float pad=pen.z>0.?10.:pen.x+pen.y+2.;
    vec2 center=pen.z>0.?endPoint.xy:startPoint.xy;
    local=vec2(position.x<0.?-pad:(pen.z>0.?pad:len+pad),position.y*pad);
    vec2 p=center+axis*local.x+vec2(-axis.y,axis.x)*local.y;
    gl_Position=vec4(((p-viewport.xy)/viewport.zw*2.-1.)*vec2(1.,-1.),0.,1.);
    depths=vec3(startPoint.z,endPoint.z,len);
    color=brush;
    stroke=pen;
  }
`;

const guideFragment = /* glsl */ `
  varying vec2 local;
  flat in vec3 depths;
  flat in vec4 color;
  flat in vec3 stroke;
  uniform float logFar;
  void main(){
    bool arrow=stroke.z>0.;
    float along=clamp(local.x,0.,depths.z);
    float t=arrow?1.:along/max(depths.z,0.00001);
    // Avoid subtractive cancellation at the end of an interplanetary ray.
    float metres=1./((1.-t)*depths.x+t*depths.y);
    gl_FragDepth=min(1.,log2(1.+metres)*logFar);
    float d=length(vec2(local.x-along,local.y))-stroke.x;
    if(arrow){
      float y=abs(local.y);
      d=max((local.x-1.+2.25*y)/2.462,(-6.-local.x-0.5*y)/1.118);
    }
    float aa=max(0.0001,fwidth(d));
    float inside=clamp(.5-d/aa,0.,1.);
    float border=stroke.y>0.?clamp(.5-(d-stroke.y)/aa,0.,1.):0.;
    float a=color.a*inside;
    float b=border*color.a*.612*(1.-a);
    if(a+b<=0.)discard;
    gl_FragColor=vec4((color.rgb*a+vec3(.008,.035,.098)*b)/(a+b),a+b);
  }
`;

const guideStride=13;
export function rideDepthLayer(renderer,vehicleScene,camera){
  const scene=new THREE.Scene(),viewport=new THREE.Vector4();
  const material=new THREE.ShaderMaterial({
    uniforms:{viewport:{value:viewport},logFar:{value:1/Math.log2(1+camera.far)}},
    vertexShader:guideVertex,fragmentShader:guideFragment,side:THREE.DoubleSide,
    transparent:true,depthWrite:false,toneMapped:false,forceSinglePass:true
  });
  let mesh,buffer,count=0,width,height,tiles;
  function grow(){
    const data=new Float32Array(buffer?buffer.array.length*2:guideStride*64);
    if(buffer)data.set(buffer.array);
    buffer=new THREE.InstancedInterleavedBuffer(data,guideStride).setUsage(THREE.DynamicDrawUsage);
    const geo=new THREE.InstancedBufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,1,-1,0,-1,1,0,1,1,0],3));
    geo.setIndex([0,1,2,2,1,3]);
    for(const [name,n,offset] of [['startPoint',3,0],['endPoint',3,3],['brush',4,6],['pen',3,10]])
      geo.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,n,offset));
    if(mesh){mesh.geometry.dispose();mesh.geometry=geo;}
    else{
      mesh=new THREE.Mesh(geo,material);
      mesh.frustumCulled=false;
      scene.add(mesh);
    }
  }
  function line(a,b,s,arrow=false){
    if(!s.opacity||!(a.metres>0&&b.metres>0))return;
    const i=count*guideStride;
    if(!buffer||buffer.array.length<=i)grow();
    const data=buffer.array,color=parseInt(s.color.slice(1),16);
    data[i]=a.x;data[i+1]=a.y;data[i+2]=1/a.metres;
    data[i+3]=b.x;data[i+4]=b.y;data[i+5]=1/b.metres;
    data[i+6]=(color>>16)/255;data[i+7]=((color>>8)&255)/255;data[i+8]=(color&255)/255;
    data[i+9]=s.opacity/100;data[i+10]=s.width/2;
    data[i+11]=!arrow&&s.points?.length===2?1:0;data[i+12]=arrow?1:0;
    count++;
  }
  function draw(){
    if(!count)return;
    buffer.clearUpdateRanges();buffer.addUpdateRange(0,count*guideStride);buffer.needsUpdate=true;
    mesh.geometry.instanceCount=count;
    const clear=renderer.autoClear;
    renderer.autoClear=false;
    viewport.set(0,0,width,height);
    try{renderer.render(scene,camera);}finally{renderer.autoClear=clear;}
  }
  // A transparent overlay cannot include the opaque Earth framebuffer.
  // Reproduce only the vehicle depth in bounded tiles at export resolution,
  // clear color, and reuse the exact same guide batch. No readback in playback.
  function transparent(ctx){
    if(!count)return;
    const w=ctx.canvas.width,h=ctx.canvas.height;
    if(!tiles){
      const side=1024,canvas=document.createElement('canvas');
      canvas.width=canvas.height=side;
      const target=new THREE.WebGLRenderTarget(side,side,{minFilter:THREE.NearestFilter});
      const pixels=new Uint8Array(side*side*4);
      tiles={canvas,target,pixels,paint:canvas.getContext('2d'),camera:camera.clone()};
    }
    const {canvas,target,pixels,paint,camera:aux}=tiles;
    const last=renderer.getRenderTarget(),clear=renderer.autoClear;
    const oldColor=renderer.getClearColor(new THREE.Color()),alpha=renderer.getClearAlpha();
    aux.copy(camera);
    ctx.save();
    try{
      ctx.setTransform(1,0,0,-1,0,h);ctx.globalCompositeOperation='destination-over';
      renderer.autoClear=false;
      renderer.setClearColor(0,0);
      for(let top=0;top<h;top+=target.height)for(let left=0;left<w;left+=target.width){
        const dx=Math.min(target.width,w-left),dy=Math.min(target.height,h-top);
        target.viewport.set(0,0,dx,dy);
        renderer.setRenderTarget(target);
        aux.setViewOffset(w,h,left,top,dx,dy);
        renderer.clear();
        renderer.render(vehicleScene,aux);
        renderer.clear(true,false,false);
        viewport.set(width*left/w,height*top/h,width*dx/w,height*dy/h);
        renderer.render(scene,aux);
        renderer.readRenderTargetPixels(target,0,0,dx,dy,pixels);
        const rgba=new Uint8ClampedArray(pixels.buffer,0,dx*dy*4);
        for(let i=3;i<rgba.length;i+=4){
          const a=rgba[i];
          if(a>0&&a<255)for(let j=i-3;j<i;j++)rgba[j]*=255/a;
        }
        paint.putImageData(new ImageData(rgba,dx,dy),0,0);
        ctx.drawImage(canvas,0,0,dx,dy,left,h-top-dy,dx,dy);
      }
    }finally{
      ctx.restore();renderer.setRenderTarget(last);
      renderer.autoClear=clear;renderer.setClearColor(oldColor,alpha);
    }
  }
  function release(){
    if(tiles){tiles.target.dispose();tiles.canvas.width=tiles.canvas.height=1;tiles=null;}
  }
  return {line,draw,transparent,release,begin(w,h){width=w;height=h;count=0;}};
}

// A central camera a few metres from a spacecraft can put the tip of
// even a short guide behind its near plane. Clip before perspective
// division. Filtering only the endpoints loses the entire outgoing ray.
export function rideProjector(camera,width,height,position){
  const R=EARTH_RADIUS_KM,polar=1/(1-1/298.257223563);
  const rot=new THREE.Matrix3().setFromMatrix4(camera.matrixWorldInverse);
  const a=new THREE.Vector4(),b=new THREE.Vector4(),v=new THREE.Vector3();
  const eye=camera.position.clone().multiplyScalar(R);
  const ex=eye.x,ey=-eye.z,ez=eye.y*polar;
  const radius2=(R-.00005)**2;
  function clipPoint(p,span,out){
    if(span){
      v.set(p[0]-position.x,p[2]-position.z,position.y-p[1]).applyMatrix3(rot);
      const scale=2*Math.min(width,height)/span;
      out.set(v.x*scale/width,v.y*scale/height,0,1);
    }else{
      v.set(p[0],p[2],-p[1]).sub(eye).applyMatrix3(rot).divideScalar(R);
      out.set(v.x,v.y,v.z,1).applyMatrix4(camera.projectionMatrix);
    }
  }
  // Visibility along the ray from the eye to the interpolated point.
  // A small tolerance keeps WGS84 surface intersections on the near limb.
  function visible(p,q,t,surface){
    if(surface){
      // A ground outline follows the ellipsoid. Its straight interpolation
      // chord would otherwise sink below the surface at every subdivision.
      const x=p[0]+(q[0]-p[0])*t,y=p[1]+(q[1]-p[1])*t,z=(p[2]+(q[2]-p[2])*t)*polar;
      return x*ex+y*ey+z*ez>=R*Math.sqrt(x*x+y*y+z*z)-1e-6;
    }
    const x=p[0]+(q[0]-p[0])*t-ex,y=p[1]+(q[1]-p[1])*t-ey,z=(p[2]+(q[2]-p[2])*t)*polar-ez;
    const u=Math.min(1,Math.max(0,-(x*ex+y*ey+z*ez)/(x*x+y*y+z*z||1)));
    return (ex+u*x)**2+(ey+u*y)**2+(ez+u*z)**2>=radius2;
  }
  function screen(t,span){
    const w=a.w+(b.w-a.w)*t;
    const point={x:width*.5*(1+(a.x+(b.x-a.x)*t)/w),y:height*.5*(1-(a.y+(b.y-a.y)*t)/w)};
    if(!span)point.metres=w*R*1000;
    return point;
  }
  // In scaled ECEF the visible ends of a chord can straddle the Earth's
  // shadow. Find a hidden point by minimizing distance to the origin over
  // the eye/segment triangle. The minimum is either on the segment or at
  // the stationary point of the squared distance to the viewing ray.
  function interior(p,q,lo,hi){
    const dx=q[0]-p[0],dy=q[1]-p[1],dz=(q[2]-p[2])*polar;
    const bb=dx*dx+dy*dy+dz*dz;
    if(!bb)return;
    const foot=-(p[0]*dx+p[1]*dy+p[2]*polar*dz)/bb;
    if(foot>lo&&foot<hi&&!visible(p,q,foot))return foot;
    const x=p[0]-ex,y=p[1]-ey,z=p[2]*polar-ez;
    const aa=x*x+y*y+z*z,ab=x*dx+y*dy+z*dz;
    const ea=x*ex+y*ey+z*ez,eb=dx*ex+dy*ey+dz*ez;
    const stationary=(ea*ab-eb*aa)/(eb*ab-ea*bb);
    if(stationary>lo&&stationary<hi&&!visible(p,q,stationary))return stationary;
  }
  function boundary(p,q,lit,dark,surface){
    // Bisect projected distance, so a guide that starts metres from the
    // camera and ends thousands of kilometres away retains pixel precision.
    for(let i=0;i<31;i++){
      const lw=a.w+(b.w-a.w)*lit,dw=a.w+(b.w-a.w)*dark;
      const mid=lit+(dark-lit)*(lw/(lw+dw));
      if(visible(p,q,mid,surface))lit=mid;else dark=mid;
    }
    return lit;
  }
  return (p,q,span,surface=false)=>{
    clipPoint(p,span,a);clipPoint(q,span,b);
    let lo=0,hi=1;
    for(let axis=0;axis<3;axis++)for(let sign=-1;sign<=1;sign+=2){
      const u=a.w+sign*a.getComponent(axis),v=b.w+sign*b.getComponent(axis);
      if(!Number.isFinite(u)||!Number.isFinite(v)||u<0&&v<0)return null;
      if(u<0)lo=Math.max(lo,u/(u-v));
      if(v<0)hi=Math.min(hi,u/(u-v));
      if(lo>=hi)return null;
    }
    let blocked=false,before;
    if(!span){
      const start=visible(p,q,lo,surface),end=visible(p,q,hi,surface);
      if(!start&&!end)return null;
      if(!start)lo=boundary(p,q,hi,lo,surface);
      else if(!end){hi=boundary(p,q,lo,hi,surface);blocked=true;}
      else if(!surface){
        const dark=interior(p,q,lo,hi);
        if(dark!==undefined){
          before={from:screen(lo),to:screen(boundary(p,q,lo,dark,false))};
          lo=boundary(p,q,hi,dark,false);
        }
      }
    }
    return {from:screen(lo,span),to:screen(hi,span),blocked,clipped:hi<1,before};
  };
}
// Invert a drag at the original map height, observer range or camera depth.
// A unit triad sampled by the geometry evaluator also handles named frames,
// realized attitude, moving observers and the articulated ride model.
export function vertexSurface(scene,shape){
  const {w,h,map,cam,center,sky,geometry,sat,time}=scene;
  if(shape.surface&&sky)throw Error('Edit Earth surface points on the map or globe. Use free-space segments to draw in the sky.');
  const probe={...shape,kind:'polyline',visible:true,surface:false,when:'',effects:[],label:false,closed:false,opacity:100,
    vertices:[[0,0,0],[1,0,0],[0,1,0],[0,0,1]]};
  delete probe.geodesic;delete probe.measure;delete probe.measureUnit;delete probe.measureDigits;
  const line=geometry([probe])?.[0];
  if(!line?.points?.length||line.points.length!==4)
    throw Error('No frame here. Check the origin, current time, ride mode and frame.');
  const [origin,...axes]=line.points.map(a=>new THREE.Vector3(...a));
  const [u,v,n]=axes.map(a=>a.sub(origin));
  const basis=new THREE.Matrix3().set(u.x,v.x,n.x,u.y,v.y,n.y,u.z,v.z,n.z);
  if(!(Math.abs(basis.determinant())>1e-9))throw Error('The local frame is singular at this time.');
  const inverse=basis.clone().invert(),span=line.spanKm;
  const fixed=p=>new THREE.Vector3(...p).applyMatrix3(basis).add(origin).toArray();
  const local=p=>new THREE.Vector3(...p).sub(origin).applyMatrix3(inverse).toArray();
  const project=!sky&&!map&&rideProjector(cam,w,h,center);
  const point=a=>({x:a[0],y:a[1],z:a[2]});
  function pixel(vertex){
    const p=fixed(vertex);
    if(sky)return sky.pixel(sky.look(point(p)));
    if(!map)return project(p,p,span)?.from;
    if(Math.hypot(...p)<1e-6)return;
    const g=earthGeodetic(point(p),sat);
    let x=map.left+map.width*(.5+g.longitude/tau);
    x+=map.width*Math.round((w/2-x)/map.width);
    const y=map.top+map.width*(.25-g.latitude/tau);
    if(x>=0&&x<=w&&y>=0&&y<=h)return {x,y};
  }
  function onEarth(x,y){
    const ray=new THREE.Raycaster();
    ray.setFromCamera({x:2*x/w-1,y:1-2*y/h},cam);
    const polar=1-1/298.257223563;
    ray.ray.origin.y/=polar;ray.ray.direction.y/=polar;ray.ray.direction.normalize();
    const q=ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(),6378.137/EARTH_RADIUS_KM),new THREE.Vector3());
    if(q)return local([q.x*EARTH_RADIUS_KM,-q.z*EARTH_RADIUS_KM,q.y*polar*EARTH_RADIUS_KM]);
  }
  function drag(vertex,x,y){
    if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>w||y<0||y>h)return;
    const p=fixed(vertex);
    if(sky){
      const q=sky.atRange(x,y,sky.look(point(p))?.range);
      return q&&local(q);
    }
    if(map){
      const latitude=tau*(.25-(y-map.top)/map.width),longitude=tau*((x-map.left)/map.width-.5);
      if(Math.abs(x-w/2)>map.width/2||Math.abs(latitude)>Math.PI/2||Math.hypot(...p)<1e-6)return;
      const height=shape.surface?0:earthGeodetic(point(p),sat).height;
      const q=geodeticWGS84({latitude,longitude,height});
      return local([q.x,q.y,q.z]);
    }
    if(shape.surface)return onEarth(x,y);
    const start=span?new THREE.Vector3(center.x,center.z,-center.y):cam.position.clone().multiplyScalar(EARTH_RADIUS_KM);
    const ray=new THREE.Vector3(p[0],p[2],-p[1]).sub(start).applyQuaternion(cam.quaternion.clone().invert());
    if(span){
      const s=span/Math.min(w,h);
      ray.set((x-w/2)*s,(h/2-y)*s,ray.z);
    }else{
      if(ray.z>=0)return;
      const depth=-ray.z;
      ray.set(2*x/w-1,1-2*y/h,0).applyMatrix4(cam.projectionMatrixInverse);
      ray.multiplyScalar(-depth/ray.z);
    }
    ray.applyQuaternion(cam.quaternion).add(start);
    const q=[ray.x,-ray.z,ray.y];
    if(project(q,q,span))return local(q);
  }
  function draw(c,vertices,closed,k){
    const path=shape.geodesic&&surfacePath(vertices,closed);
    const points=path?path.points:vertices.map(fixed);
    if(closed&&!path)points.push(points[0]);
    if(map){c.beginPath();c.rect((w-map.width)/2,map.top,map.width,map.width/2);c.clip();}
    paintGeometry(c,[{points,surface:shape.surface,geodesic:shape.geodesic,breaks:path?.breaks,spanKm:span,width:2*k,opacity:100,color:'#74ffe0'}],map,cam,1,time,sat,[],1,center,sky,null,project);
  }
  function seed(){
    const zero=[0,0,0],at=pixel(zero);
    const x=at?.x??w/2,y=at?.y??h/2;
    const d=Math.min(w,h)*.09;
    // Supply missing depth only for a brand new outline. Never relocate
    // existing points to bring them into the visible hemisphere.
    function place(dx,dy){
      const a=x+dx*d,b=y+dy*d;
      if(at)return drag(zero,a,b);
      if(sky){
        const p=sky.atRange(a,b,1000);
        return p&&local(p);
      }
      if(map)return drag(local([6378.137,0,0]),a,b);
      if(span)return;
      return onEarth(a,b);
    }
    const points=[place(-1,.55),place(0,-.6),place(1,.55)];
    if(points.every(Boolean))return points;
    if(shape.surface)throw Error('Center Earth in the view or enter surface coordinates before editing.');
    const size=span?span/10:(center ? .01 : 100);
    return [[-size,0,0],[0,size,0],[size,0,0]];
  }
  // Resolve the same primitives as the viewer. Handle positions are in the
  // authored frame, so dragging can rotate a live source without freezing it.
  function guides(draft){
    const {kind}=draft;
    const style={...draft,visible:true,label:false,when:'',effects:[],opacity:100,color:'#74ffe0'};
    const round=kind==='cone'||kind==='plane';
    const parts=geometry(round?[style,{...style,kind:'vector',color:'#ffcd82'}]:[style]);
    if(!parts?.length||round&&parts.length<2)throw Error('No direction here. Check the source and displayed time.');
    const handles=[];
    function handle(end,name,role='aim',part='primary'){
      const vector=local(end);
      let vertex=vector;
      // A cone pointing through Earth or a very long arrow often has its
      // mathematical tip out of view. Offer a proportional handle on the shaft.
      let fraction=1;
      while(!pixel(vertex)&&fraction>1e-9){
        fraction*=.5;vertex=vector.map(x=>x*fraction);
      }
      handles.push({name,role,part,vertex,vector,fraction});
    }
    if(round){
      const axis=parts.at(-1),ring=parts.at(-2).points;
      handle(axis.points[1],kind==='cone'?'Axis':'Normal');
      for(let i=0;i<4;i++){
        const radius=kind==='plane';
        handle(ring[i*(ring.length-1)/4],radius?'Radius':'Half-angle',radius?'radius':'aperture');
      }
    }else if(kind==='angle'){
      handle(parts[0].points[0],'First arm');
      handle(parts[0].points[2],'Second arm','aim','secondary');
    }else if(kind==='axes'){
      parts.forEach((p,i)=>handle(p.points[1],'XYZ'[i]+' axis'));
    }else handle(parts[0].points[1],'Direction');
    function paint(c,k){
      if(map){c.beginPath();c.rect((w-map.width)/2,map.top,map.width,map.width/2);c.clip();}
      const strokes=parts.map(p=>({...p,width:p.points.length>3||p.arrow?2:1,opacity:p.points.length>3||p.arrow?100:60}));
      paintGeometry(c,strokes,map,cam,1,time,sat,[],k,center,sky,null,project);
    }
    return {paint,handles};
  }
  function atLength(start,q,x,y){
    // The pointer defines an ECEF line. Use its intersection with the
    // requested sphere closest to the old point, or the tangent direction.
    const p=new THREE.Vector3(...q),base=new THREE.Vector3(...start);
    let line;
    if(map){
      const lat=tau*(.25-(y-map.top)/map.width),lon=tau*((x-map.left)/map.width-.5);
      line=new THREE.Vector3(Math.cos(lat)*Math.cos(lon),Math.cos(lat)*Math.sin(lon),Math.sin(lat)).applyMatrix3(inverse);
    }else if(sky){
      const a=sky.atRange(x,y,1),b=sky.atRange(x,y,2);
      if(!a||!b)return q;
      line=new THREE.Vector3(...b).sub(new THREE.Vector3(...a)).applyMatrix3(inverse);
    }else if(span){
      const a=cam.getWorldDirection(new THREE.Vector3());
      line=new THREE.Vector3(a.x,-a.z,a.y).applyMatrix3(inverse);
    }else{
      const a=cam.position;
      const eye=local([a.x*EARTH_RADIUS_KM,-a.z*EARTH_RADIUS_KM,a.y*EARTH_RADIUS_KM]);
      line=p.clone().sub(new THREE.Vector3(...eye));
    }
    line.normalize();
    const closest=p.addScaledVector(line,-line.dot(p));
    const remaining=base.lengthSq()-closest.lengthSq();
    if(remaining>0)closest.addScaledVector(line,(line.dot(base)<0?-1:1)*Math.sqrt(remaining));
    return closest.normalize().multiplyScalar(base.length()).toArray();
  }
  function move(draft,handles,index,x,y,lock){
    const {role,vertex,fraction}=handles[index];
    if(role==='aim'){
      const q=drag(vertex,x,y);
      if(!q)return;
      return moveGuide(draft,handles[index],lock?atLength(vertex,q,x,y):q,lock);
    }
    if(role==='radius'&&lock)return;
    // A rim handle has one degree of freedom. Fit its projected curve to
    // the pointer instead of treating perpendicular motion as a resize.
    const radius=role==='radius',base=new THREE.Vector3(...vertex);
    const axis=new THREE.Vector3(...handles[0].vector).normalize();
    const radial=base.clone().addScaledVector(axis,-base.dot(axis)).normalize();
    const start=radius?draft.km:draft.degrees;
    const limit=value=>Math.max(.001,radius?value:Math.min(179.999,value));
    function projectRim(value){
      if(radius)return pixel(base.clone().multiplyScalar(value/start).toArray());
      const angle=THREE.MathUtils.degToRad(value);
      const ray=axis.clone().multiplyScalar(Math.cos(angle)).addScaledVector(radial,Math.sin(angle));
      const end=beamEndpoint(origin.toArray(),ray.applyMatrix3(basis).normalize().toArray(),draft.km);
      return end&&pixel(local(end).map(n=>fraction*n));
    }
    let value=start,point=pixel(vertex);
    for(let i=0;i<8&&point;i++){
      const h=radius?value*.0001:.001;
      const a=projectRim(value+h);
      if(!a)break;
      const dx=a.x-point.x,dy=a.y-point.y,n=dx*dx+dy*dy;
      if(n<1e-16)break;
      const delta=h*((x-point.x)*dx+(y-point.y)*dy)/n;
      if(!Number.isFinite(delta)||Math.abs(delta)<h*.0001)break;
      const trial=limit(value+delta),next=projectRim(trial);
      if(!next||Math.hypot(next.x-x,next.y-y)>=Math.hypot(point.x-x,point.y-y))break;
      value=trial;point=next;
    }
    if(value===start)return;
    return {...draft,[radius?'km':'degrees']:Number(value.toPrecision(12))};
  }
  return {pixel,drag,draw,seed,guides,move,mode:shape.surface?'WGS84 surface':map?'Map · fixed height':sky?'Sky · fixed range':span?'Diagram · fixed depth':'3D · fixed depth'};
}
// Compute each pointer move from the drag start to avoid accumulated
// rotation and length drift. Rim edits leave the sampled axis unchanged.
function moveGuide(shape,{part,vertex:start},vertex,lock){
  const a=new THREE.Vector3(...start),b=new THREE.Vector3(...vertex);
  const size=a.length(),magnitude=b.length();
  if(!(size>1e-12&&magnitude>1e-12&&Number.isFinite(magnitude)))return shape;
  const scaled=multiplier=>{
    if(Math.abs(multiplier-1)<1e-10)return shape.km;
    const km=shape.km*multiplier;
    return Number.isFinite(km)?Math.max(.001,Number(km.toPrecision(12))):shape.km;
  };
  a.normalize();b.normalize();
  const axis=new THREE.Vector3().crossVectors(a,b),cos=a.dot(b);
  const angle=THREE.MathUtils.radToDeg(Math.atan2(axis.length(),cos));
  if(axis.length()<1e-12){
    if(cos>=0)return lock?shape:{...shape,km:scaled(magnitude/size)};
    axis.crossVectors(a,Math.abs(a.x)<.8?new THREE.Vector3(1,0,0):new THREE.Vector3(0,1,0));
  }
  const turned=rotateGuide(shape,axis.normalize().toArray(),angle,part);
  if(!lock)turned.km=scaled(magnitude/size);
  return turned;
}
function drawPerspectivePrimitive(c,s,segment,depth,ride,anchor){
  let last,current,blocked=false;
  function stroke({from,to}){
    if(depth)depth.line(from,to,s);
    else{c.moveTo(from.x,from.y);c.lineTo(to.x,to.y);}
    if(anchor){anchor(from);anchor(to);}
  }
  function draw(p,q,contour,surface=s.surface){
    const line=segment(p,q,s.spanKm,surface);
    if(!line){if(!contour)last=current=null;return;}
    if(line.before)stroke(line.before);
    stroke(line);
    const {from,to}=line;
    if(!contour||!current||to.y<current.y){
      last=from;current=to;blocked=line.blocked||!ride&&line.clipped;
    }
  }
  if(s.segments){
    const a=[0,0,0],b=[0,0,0];
    for(let i=0;i+5<s.segments.length;i+=6){
      for(let j=0;j<3;j++){a[j]=s.segments[i+j];b[j]=s.segments[i+3+j];}
      draw(a,b,true);
    }
  }else for(let i=1;i<s.points.length;i++){
    const a=s.points[i-1],b=s.points[i];
    if(s.spanKm){draw(a,b,false);continue;}
    // Only surface curves need additional vertices. All other segments
    // remain straight, including kilometre-scale vectors near the eye.
    const ground=s.surface||s.role==='edge'&&onSurface(a)&&onSurface(b);
    if(!ground){draw(a,b,false);continue;}
    const n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])/120));
    let prev=a;
    for(let j=1;j<=n;j++){
      const next=j===n?b:a.map((x,k)=>x+(b[k]-x)*j/n);
      if(next!==b){
        const radius=Math.hypot(next[0],next[1],next[2]/(1-1/298.257223563));
        if(radius)for(let k=0;k<3;k++)next[k]*=EARTH_RADIUS_KM/radius;
      }
      draw(prev,next,false,true);prev=next;
    }
  }
  return {last:blocked?null:last,current:blocked?null:current};
}
function onSurface(p){
  return Math.abs(Math.hypot(p[0],p[1],p[2]/(1-1/298.257223563))-EARTH_RADIUS_KM)<1e-5;
}
function drawSkyPrimitive(c,s,sky,k){
  let last,current;
  function draw(p,q){
    const guide=skyGuide(sky,p,q);
    if(!guide)return;
    const {path,marker}=guide;
    if(marker){
      if(s.role==='ray'||s.segments||s.points.length>2)return;
      const r=6*k+c.lineWidth/2;
      c.moveTo(marker.x+r,marker.y);c.arc(marker.x,marker.y,r,0,2*Math.PI);
      if(s.opacity>0)sky.reserveRing?.(marker.x,marker.y,r+c.lineWidth/2);
      marker.radius=r+c.lineWidth/2;
      current=marker;last=null;
      return;
    }
    c.moveTo(path[0].x,path[0].y);
    for(let j=1;j<path.length;j++)c.lineTo(path[j].x,path[j].y);
    if(s.opacity>0&&!s.segments&&!s.surface&&s.role!=='ray')sky.reserveGuide?.(path,c.lineWidth/2);
    if(!s.segments||!current||path.at(-1).y<current.y){
      current=path.at(-1);
      last=guide.clipped?null:path.at(-2);
    }
  }
  if(s.segments){
    const p=[0,0,0],q=[0,0,0];
    for(let i=0;i+5<s.segments.length;i+=6){
      for(let j=0;j<3;j++){p[j]=s.segments[i+j];q[j]=s.segments[i+3+j];}
      draw(p,q);
    }
  }else for(let i=1;i<s.points.length;i++)draw(s.points[i-1],s.points[i]);
  return {last,current};
}
// Split long surface arcs by angle before ordinary chord sampling. Uniform
// chord increments alone leave a large jump at near-antipodal midpoints.
function surfaceArcNodes(points){
  let result;
  const polar=1-1/298.257223563;
  function between(a,b){
    if(Math.hypot(a[0]-b[0],a[1]-b[1],(a[2]-b[2])/polar)<1200)return;
    const x=a[0]+b[0],y=a[1]+b[1],z=a[2]+b[2],r=Math.hypot(x,y,z/polar);
    if(r<1e-6)return;
    const s=EARTH_RADIUS_KM/r,m=[x*s,y*s,z*s];
    between(a,m);result.push(m);between(m,b);
  }
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    if(Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])>1190&&onSurface(a)&&onSurface(b)){
      result??=points.slice(0,i);between(a,b);
    }
    result?.push(b);
  }
  return result??points;
}
export function paintGeometry(c,primitives,map,cam,k,time,sat,captions,strokeScale=1,ridePosition=null,sky=null,depthBatch=null,projector=null){
  if(!primitives?.length)return;
  const perspective=projector||!map&&!sky&&rideProjector(cam,c.canvas.width/k,c.canvas.height/k,ridePosition);
  const ride=!!ridePosition;
  const painter=map&&pathPainter(c,map,cam,k,time,sat),temp=new THREE.Vector3();
  function project(v){
    const p={x:v[0],y:v[1],z:v[2]};
    if(Math.hypot(...v)<1e-6)return null;
    return painter.point(earthGeodetic(p,sat),'ecef');
  }
  c.save();c.lineCap='round';c.lineJoin='round';
  for(let s of primitives){
    if(s.surface&&s.points&&!s.geodesic){
      const points=surfaceArcNodes(s.points);
      if(points!==s.points)s={...s,points};
    }
    const depth=ride&&s.occlude&&!s.spanKm&&depthBatch;
    // Closed surface guides can have their one label endpoint behind a
    // panel, over the limb or across the date line. Retain spaced points
    // on visible pieces, never a chord joining two disconnected segments.
    const candidates=s.geodesic&&s.text&&captions&&!sky?[]:null;
    const anchor=candidates&&(({x,y})=>{
      if(map)x+=map.width*Math.round((map.w/2-x)/map.width);
      if(x<0||x>c.canvas.width/k||y<0||y>c.canvas.height/k)return;
      const prev=candidates.at(-1);
      if(!prev||(x-prev.x)**2+(y-prev.y)**2>=(12*strokeScale)**2)candidates.push({x,y});
    });
    c.globalAlpha=s.opacity/100;c.lineWidth=s.width*strokeScale;c.strokeStyle=c.fillStyle=s.color;
    c.beginPath();let last,current;
    if(sky)({last,current}=drawSkyPrimitive(c,s,sky,strokeScale));
    else if(perspective)({last,current}=drawPerspectivePrimitive(c,s,perspective,depth,ride,anchor));
    else if(s.segments){
      // Antenna contours are independent pairs, including disjoint sidelobes.
      // Reuse a packed buffer and issue one stroke per contour level.
      const a=[0,0,0],b=[0,0,0];
      for(let i=0;i+5<s.segments.length;i+=6){
        for(let j=0;j<3;j++){a[j]=s.segments[i+j];b[j]=s.segments[i+3+j];}
        const x=project(a),y=project(b);
        if(!x||!y)continue;
        painter.line(x,y);
        if(!current||y.y<current.y)current=y;
      }
    }else for(let i=0;i<s.points.length;i++){
      const split=s.breaks?.has(i);
      if(split)current=null;
      const p=s.points[i],q=split?null:s.points[i-1];
      // Subdivide chords before occlusion. Links cannot pass through Earth.
      const divisions=q?Math.max(1,Math.min(128,Math.ceil(Math.hypot(...p.map((v,j)=>v-q[j]))/120))):1;
      for(let n=1;n<=divisions;n++){
        last=current;
        const v=n===divisions?p:p.map((x,j)=>q[j]+(x-q[j])*n/divisions);
        temp.fromArray(v);
        const radius=Math.hypot(temp.x,temp.y,temp.z/(1-1/298.257223563));
        // Ground arcs follow the ellipsoid. Linear chord interiors drop
        // below the surface and leave holes in long horizon outlines.
        if(s.surface&&n!==divisions&&radius>0){
          const factor=EARTH_RADIUS_KM/radius;
          for(let j=0;j<3;j++)v[j]*=factor;
        }else if(radius<EARTH_RADIUS_KM-.02){current=null;continue;}
        // The general ECEF converter assigns longitude zero at either
        // pole. A survey stores the incoming and outgoing meridians there.
        current=s.geodesic?painter.point({latitude:Math.atan2(v[2],Math.hypot(v[0],v[1])*(1-1/298.257223563)**2),
          longitude:Math.atan2(v[1],v[0])},'ecef'):project(v);
        painter.line(last,current);
        if(anchor&&current)anchor(current);
      }
    }
    if(ride&&!depth&&s.points?.length===2){
      c.save();c.strokeStyle='#0209199c';c.lineWidth+=2;c.stroke();c.restore();
    }
    if(!depth)c.stroke();
    if(!current&&candidates?.length)current=candidates.at(-1);
    if(!current)continue;
    let {x,y}=current;
    if(map)x+=map.width*Math.round((map.w/2-x)/map.width);
    if(s.arrow&&last){
      let dx=current.x-last.x;
      if(map)dx-=map.width*Math.round(dx/map.width);
      const dy=current.y-last.y;
      if(depth&&Math.hypot(dx,dy)>.01)depth.line(last,current,s,true);
      else if(Math.hypot(dx,dy)>.01){
        c.save();c.translate(x,y);c.rotate(Math.atan2(dy,dx));
        c.scale(strokeScale,strokeScale);
        c.beginPath();c.moveTo(1,0);c.lineTo(-8,-4);c.lineTo(-6,0);c.lineTo(-8,4);c.closePath();c.fill();c.restore();
      }
    }
    if(s.text){
      if(captions){
        if(s.opacity>0)captions.push({x,y,text:s.text,color:s.color,opacity:s.opacity/100,
          ...(candidates?.length&&{candidates}),
          ...(sky&&current.radius&&{radius:current.radius}),
          ...(ride&&s.points?.length===2&&last&&{along:last})});
        continue;
      }
      c.font='11px monospace';c.strokeStyle='#061422';c.lineWidth=3;
      c.strokeText(s.text,x+6,y-6);c.fillText(s.text,x+6,y-6);
    }
  }
  c.restore();
}
