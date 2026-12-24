import * as THREE from 'three';
import {sizeSurface} from './display.mjs';
import {layerEnabled,mapStrokes,mapStyleDefaults} from './workspace-view.mjs';
import { rideState, satelliteRecord } from './astro.mjs';
import { borders, drawArc, flashPoint, groundTrack, projectGround, trackExtent, fitTrackPose } from './ground-map.mjs';
import { cloudMotion } from './orbit-earth.mjs';
import { terrainSampling } from './orbit-terrain.mjs';
import { coverageFootprint, footprintShader } from './ground-footprint.mjs';
export { coverageFootprint };

const clamp = THREE.MathUtils.clamp;
const wrap = x => x - Math.floor(x);
const fitWidth = (w, h) => Math.min(w, h * 2);
const TAU = 2 * Math.PI;

// Rotate a local tangent basis around the subpoint. Measuring longitude
// in this basis remains well defined when the subpoint itself is a pole.
export function coverageRing({ latitude, longitude }, angle, count = 256) {
  const lat = latitude * Math.PI / 180;
  const sin = Math.sin(lat), cos = Math.cos(lat);
  const radial = Math.cos(angle), tangent = Math.sin(angle);
  const center = 0.5 + longitude / 360;
  const path = [];
  let near = center;
  for (let i = 0; i <= count; i++) {
    // Offset bearings by half a step to avoid sampling an exact pole.
    const bearing = TAU * (i + 0.5) / count;
    const north = tangent * Math.cos(bearing), east = tangent * Math.sin(bearing);
    const base = cos * radial - sin * north;
    const up = sin * radial + cos * north;
    const lon = center + Math.atan2(east, base) / TAU;
    const x = lon + Math.round(near - lon);
    const y = 0.5 - Math.atan2(up, Math.hypot(base, east)) / Math.PI;
    path.push({ x, y });
    near = x;
  }
  return path;
}

// The camera is a north-up window over a continuous longitude strip.
// World dimensions are CSS pixels, so picking is independent of DPR.
export function mapWindow(w, h, { x = 0.5, y = 0.5, zoom = 1, follow = false, framed = false } = {}) {
  const base=fitWidth(w,h);
  const width = clamp(base * zoom, framed?Math.min(base,64):base, Math.max(8 * w, 81920));
  const left = w / 2 - width * wrap(x);
  // A tracked subpoint stays centered even if that leaves space beyond a pole.
  const centered = (h - width * y) / 2;
  const margin=Math.min(h/2,width/4,32);
  const top = follow ? centered : framed ? clamp(centered,margin-width/2,h-margin)
    : width < 2 * h ? (h - width / 2) / 2 : clamp(centered, h - width / 2, 0);
  return { width, left, top, w, h,...(framed&&{framed:true}) };
}

export function projectMap(view, point) {
  const { w, h, width, left, top } = view;
  const p = projectGround(point, (w / 2 - left) / width);
  const x = left + p.x * width, y = top + p.y * width / 2;
  return x < 0 || x > w || y < 0 || y > h ? null : { x, y };
}

export function mapLocation({ width, left, top, w, h }, x, y) {
  const latitude = 90 - (y - top) * 360 / width;
  if (Math.abs(x - w / 2) > Math.min(w, width) / 2 || y < 0 || y > h || latitude < -90 || latitude > 90) return null;
  return { latitude, longitude: wrap((x - left) / width) * 360 - 180 };
}

// Preserve the geographic point beneath the cursor or the pinch midpoint.
export function moveMap(view, factor, x, y, dx = 0, dy = 0) {
  const { width, w, h, left, top } = view;
  const base = fitWidth(w, h);
  const next = mapWindow(w, h, { zoom: width * factor / base,framed:view.framed }).width;
  return {
    zoom: next / base,
    ...(view.framed&&{framed:true}),
    x: (x - left) / width + (w / 2 - x - dx) / next,
    y: 2 * ((y - top) / width + (h / 2 - y - dy) / next),
  };
}

const mapLayers = () => ({ clouds: true, night: true, lightning: true, satellites: true });
export function flatEarth(scene,includeCatalog=true,layers=mapLayers()) {
  const projection = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  const rect = { value: new THREE.Vector3() };
  const viewport = { value: new THREE.Vector2() };
  const clouds = { value: true }, night = { value: true }, detail = { value: false };
  // Independent comparison clocks must not overwrite the main weather shader.
  const sunDirection=includeCatalog?scene.mapAssets.uniforms.sunDirection:{value:new THREE.Vector3()};
  const material = new THREE.ShaderMaterial({
    uniforms: { ...scene.mapAssets.uniforms, sunDirection, rect, viewport, clouds, night, detail },
    depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: /* glsl */ `
      uniform vec3 rect;
      uniform vec2 viewport;
      varying vec2 coords;
      void main() {
        vec2 pixel = viewport * vec2(uv.x, 1. - uv.y);
        coords = vec2(0., 1.) + (pixel - rect.xy) * vec2(1., -2.) / rect.z;
        gl_Position = vec4(position.xy, 0., 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      ${cloudMotion}
      ${terrainSampling}
      ${footprintShader}
      uniform sampler2D terrain, cityLights, weatherClouds, previousWeatherClouds, oldFlow;
      uniform vec3 sunDirection;
      uniform vec3 rect;
      uniform vec2 viewport;
      uniform vec4 oldClock;
      uniform float weatherBlend;
      uniform bool clouds, night, detail;
      varying vec2 coords;

      float coverage(sampler2D scan, sampler2D field, vec4 clock) {
        vec4 drift = cloudDrift(field, clock, coords).shift;
        float a = texture2D(scan, coords - drift.xy).r;
        if (clock.w > 0.) a = mix(a, texture2D(scan, coords - drift.zw).r, clock.w);
        return a;
      }

      void main() {
        float pixelX = rect.x + coords.x * rect.z;
        if (coords.y < 0. || coords.y > 1. || abs(pixelX - 0.5 * viewport.x) > 0.5 * rect.z) {
          gl_FragColor = vec4(0.011, 0.029, 0.060, 1.);
          return;
        }
        vec2 angle = (coords - 0.5) * vec2(6.2831853, 3.14159265);
        vec3 normal = vec3(cos(angle.x) * cos(angle.y), sin(angle.y), -sin(angle.x) * cos(angle.y));
        float sun = dot(sunDirection, normal);
        float dark = night ? 1. - smoothstep(-0.167, 0.112, sun) : 0.;
        float cloud = clouds ? coverage(weatherClouds, cloudFlow, cloudClock) : 0.;
        if (clouds && weatherBlend < 1.) {
          cloud = mix(coverage(previousWeatherClouds, oldFlow, oldClock), cloud, weatherBlend);
        }
        // Match the ground-track inset. Opaque weather attenuates the
        // direct city signal and scatters a coarser, warm component.
        float cube = cloud * cloud * cloud;
        float depth = 3.4 * cube + 2.8 * (2.25 * smoothstep(0.18, 1., cube) + 0.12 * cloud);
        float veil = mix(cloud * (0.32 + 0.36 * cloud),
          (1. - exp(-depth)) * smoothstep(0.04, 0.30, cloud), dark);
        // Remove the JPEG black level before amplifying faint towns.
        float light = sqrt(max(0., texture2D(cityLights, coords).r - 0.024));
        float halo = max(0., texture2D(cityLights, coords, 1.8).r - 0.024);
        vec3 albedo = texture2D(terrain, coords).rgb;
        if (detail) {
          vec4 image = tileDetail(coords, 0);
          albedo = mix(albedo, image.rgb, image.a);
          if (night) {
            vec4 lamps = tileDetail(coords, 1);
            light = mix(light, lamps.r, lamps.a);
            halo = mix(halo, lamps.g, lamps.a);
          }
        }
        float glow = light * (1.67 - 0.67 * light);
        halo *= 0.52 * dark * inversesqrt(1. + 0.086 * depth * depth);
        vec3 warm = vec3(1., 0.48, 0.18);
        vec3 day = pow(albedo, vec3(0.4545));
        day = mix(day, vec3(0.046, 0.139, 0.242), 0.37);
        vec3 lights = vec3(0.012, 0.035, 0.098) + glow * vec3(0.99, 0.52 + 0.33 * light, 0.19 + 0.42 * light);
        vec3 land = mix(day, lights, dark * (0.69 + 0.23 * glow));
        vec3 mist = vec3(0.91, 0.95, 0.98) - dark * vec3(0.62, 0.58, 0.48)
          + (cloud * cloud - 0.75) * dark * vec3(0.204, 0.224, 0.247) + warm * halo;
        gl_FragColor = vec4(mix(land, mist, veil), 1.);
        if (signalMode != 0) {
          vec4 signal = signalOverlay(normal);
          gl_FragColor.rgb = mix(gl_FragColor.rgb,signal.rgb,signal.a);
        }
      }
    `,
  });
  const earth = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  earth.frustumCulled = false;
  const markers = includeCatalog ? scene.mapLayer(rect) : new THREE.Group();
  projection.add(earth, markers);
  return { scene: projection, camera, markers, layers, detail, update(view,sun) {
    if(!includeCatalog)sunDirection.value.copy(sun??scene.mapAssets.uniforms.sunDirection.value);
    rect.value.set(view.left, view.top, view.width);
    viewport.value.set(view.w, view.h);
    clouds.value = layers.clouds;
    night.value = layers.night;
  } };
}

function clearCanvas(canvas, view, scale=Math.min(window.devicePixelRatio || 1, 2)) {
  const w = Math.round(view.w * scale), h = Math.round(view.h * scale);
  sizeSurface(canvas,w,h);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, view.w, view.h);
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.save();
  ctx.beginPath();
  ctx.rect((view.w - view.width) / 2, view.top, view.width, view.width / 2);
  ctx.clip();
  return ctx;
}

// All 2D windows share immutable boundary paths. No duplicate network reads
// or large per-window coordinate arrays, even for detached comparisons.
const vectorMaps=new WeakMap(),lineKeys=Object.keys(mapStrokes);
const inkKeys=Object.keys(mapStyleDefaults).filter(k=>!k.startsWith('gridLabel'));
function enabled(layers,d,key){
  return layerEnabled(layers,key)&&d[key+'Opacity']>0&&d[key+'Width']>0;
}
export function coordinatesEnabled(layers,d,job){
  return !!d?.gridLabels&&d.gridLabelOpacity>0&&layerEnabled(layers,'grid')&&job?.settings.annotations!==false;
}
export function mapVectors(assets){
  if(vectorMaps.has(assets))return vectorMaps.get(assets);
  const paths={};
  let loading,coastError,boundariesDone=!assets.boundariesReady;
  const ready=assets.boundariesReady?.then(()=>{boundariesDone=true;});
  function state(layers,settings){
    const d=settings&&inkKeys.every(k=>settings[k]!==undefined)?settings:{...mapStyleDefaults,...settings};
    const bordersNeeded=enabled(layers,d,'borders')||enabled(layers,d,'states');
    const coastNeeded=enabled(layers,d,'coasts');
    if(bordersNeeded&&assets.boundaries&&!paths.borders){
      paths.borders=borders(assets.boundaries.countries);
      paths.states=borders(assets.boundaries.states);
    }
    if(coastNeeded&&!paths.coasts&&!loading&&!coastError){
      loading=fetch('/orbit-assets/earth-coastlines.json').then(r=>{
        if(!r.ok)throw Error('HTTP '+r.status);
        return r.json();
      }).then(data=>{paths.coasts=borders(data);}).catch(e=>{
        coastError=e;console.warn('Coastline data unavailable',e);
      }).finally(()=>{loading=null;});
    }
    const pending=bordersNeeded&&!boundariesDone&&!paths.borders?ready:coastNeeded?loading:null;
    const error=bordersNeeded&&boundariesDone&&!paths.borders?'Country and state outlines unavailable':
      coastNeeded&&coastError?'Coastlines unavailable':'';
    return {paths,d,pending,error};
  }
  async function ensure(layers,settings,signal){
    signal?.throwIfAborted();
    const {d}=state(layers,settings);
    const complete=Promise.all([(enabled(layers,d,'borders')||enabled(layers,d,'states'))&&ready,
      enabled(layers,d,'coasts')&&loading]);
    // One canceled export must not abort another window's shared asset load.
    if(!signal)await complete;
    else{
      let abort;
      const stopped=new Promise((_,reject)=>{
        abort=()=>reject(signal.reason??new DOMException('Canceled','AbortError'));
        signal.addEventListener('abort',abort,{once:true});
      });
      try{await Promise.race([complete,stopped]);}finally{signal.removeEventListener('abort',abort);}
    }
    const {error}=state(layers,settings);
    if(error)throw Error(error+'. Turn off the missing map layer or reload the viewer.');
  }
  const vectors={state,ensure};
  vectorMaps.set(assets,vectors);
  return vectors;
}

// Return only ticks in the visible strip. Subsample very fine intervals in
// integer multiples so zooming cannot shift the prime meridian or equator.
export function coordinateTicks({w,h,left,top,width},spacing,weight=0.6){
  if(![w,h,left,top,width,spacing,weight].every(Number.isFinite)||!(width>0)||spacing<0||weight<0)
    throw Error('Choose a finite map size, grid spacing and stroke width.');
  const unit=width/360,minStep=Math.max(2,weight+1)/unit;
  const choices=[.001,.002,.005,.01,.02,.05,.1,.2,.25,.5,1,2,5,10,15,30,45,60,90,180];
  const auto=choices.find(step=>step*unit>=72)??180;
  const stride=spacing?Math.ceil(minStep/spacing):1;
  const step=spacing?(Number.isFinite(stride)?stride*spacing:minStep):Math.max(auto,minStep);
  const x0=Math.max(0,(w-width)/2),x1=Math.min(w,(w+width)/2),y0=Math.max(0,top),y1=Math.min(h,top+width/2);
  const lon=[],lat=[];
  function ticks(out,zero,pixels,start,stop,extent){
    const a=(start-zero)/pixels,b=(stop-zero)/pixels;
    const first=Math.ceil(Math.max(-extent,Math.min(a,b))/step-1e-8);
    const last=Math.floor(Math.min(extent,Math.max(a,b))/step+1e-8);
    for(let i=first;i<=last;i++){
      const value=i*step;
      const pixel=zero+value*pixels;
      // Include an interior date line once, on the +180° side only.
      if(Math.abs(value)>=extent-1e-9&&!(extent===180&&value>0&&pixel>start+1&&pixel<stop-1))continue;
      out.push({value,pixel});
    }
  }
  if(x0<x1&&y0<y1){
    for(let k=-1;k<=1;k++)ticks(lon,left+(k+.5)*width,unit,x0,x1,180);
    ticks(lat,top+width/4,-unit,y0,y1,90);
  }
  return {lon,lat,step,x0,x1,y0,y1};
}
// Give coordinate captions the actual printable rectangle. In a wide crop
// of a narrow pane the top and bottom of the source canvas are off the page.
function cropLabels(view,job,scale){
  if(!job?.settings.annotations)return false;
  if(job.settings.fit!=='crop')return true;
  const dx=Math.max(0,(view.w-job.settings.width/scale)/2),dy=Math.max(0,(view.h-job.settings.height/scale)/2);
  return {left:dx,top:dy,right:view.w-dx,bottom:view.h-dy};
}
function drawGrid(ctx,view,d){
  const ticks=coordinateTicks(view,d.gridSpacing,d.gridWidth);
  if(d.gridWidth&&d.gridOpacity){
    const {lon,lat,x0,x1,y0,y1}=ticks;
    ctx.beginPath();
    for(const {pixel} of lon){ctx.moveTo(pixel,y0);ctx.lineTo(pixel,y1);}
    for(const {pixel} of lat){ctx.moveTo(x0,pixel);ctx.lineTo(x1,pixel);}
    ctx.lineWidth=d.gridWidth;ctx.strokeStyle=d.gridColor;ctx.globalAlpha=d.gridOpacity/100;ctx.stroke();
  }
}
// Place captions after readouts and marker names without rebuilding the
// geographic raster when a panel moves or changes size.
export function paintCoordinates(ctx,view,d,layout,labels=true){
  if(!labels)return;
  const {lon,lat,x0,x1,y0,y1}=coordinateTicks(view,d.gridSpacing,d.gridWidth);
  const left=Math.max(x0,labels.left??0),right=Math.min(x1,labels.right??x1);
  const top=Math.max(y0,labels.top??0),bottom=Math.min(y1,labels.bottom??y1);
  const size=d.gridLabelSize;
  if(right<=left||bottom-top<size*1.8)return;
  ctx.save();ctx.lineJoin='round';
  ctx.font=size+'px monospace';ctx.textAlign='left';ctx.textBaseline='middle';
  ctx.fillStyle=d.gridLabelColor;ctx.strokeStyle='#051426';ctx.lineWidth=size*.25;ctx.globalAlpha=d.gridLabelOpacity/100;
  function write(n,x,y,axis){
    const value=Number(Math.abs(n).toFixed(4));
    const text=value+'°'+(value===0||value===180?'':axis[n<0?0:1]);
    const width=ctx.measureText(text).width;
    if(y<top+size*.6||y>bottom-size*.6||x+width>right-2)return;
    const free=()=>layout.claim(x-2,y-size*.65,width+4,size*1.3);
    if(!free()){
      if(axis==='WE')y=bottom-size;
      else x=right-width-4;
      if(x<left+2||!free())return;
    }
    ctx.strokeText(text,x,y);ctx.fillText(text,x,y);return x+width;
  }
  let after=left,above=bottom;
  for(const {pixel,value} of lon)if(pixel>=after)after=(write(value,pixel+3,top+size,'WE')??after)+8;
  for(const {pixel,value} of lat)if(pixel<above-size*1.6&&pixel>top+size*2.5&&write(value,left+4,pixel,'SN'))above=pixel;
  ctx.restore();
}
export function paintMapLines(ctx,view,layers,{paths,d}){
  const {left,top,width,w}=view;
  ctx.save();
  ctx.lineJoin=ctx.lineCap='round';
  ctx.beginPath();ctx.rect((w-width)/2,top,width,width/2);ctx.clip();
  if(enabled(layers,d,'grid'))drawGrid(ctx,view,d);
  for(let i=-1;i<=1;i++){
    const start=left+i*width;
    if(start>=w||start+width<=0)continue;
    ctx.save();ctx.translate(start,top);ctx.scale(width,width);
    for(const key of ['coasts','borders','states']){
      if(!paths[key]||!enabled(layers,d,key))continue;
      const weight=d[key+'Width'],alpha=d[key+'Opacity']/100;
      if(key==='borders'){
        ctx.strokeStyle='#041323';ctx.globalAlpha=alpha*.74;
        ctx.lineWidth=(weight+.9)/width;ctx.stroke(paths[key]);
      }
      ctx.strokeStyle=d[key+'Color'];ctx.globalAlpha=alpha;
      ctx.lineWidth=weight/width;ctx.stroke(paths[key]);
    }
    ctx.restore();
  }
  ctx.restore();
}
function inkKey({left,top,width,w,h},layers,{paths,d},scale){
  return [left,top,width,w,h,scale,!!paths.borders,!!paths.coasts,
    ...lineKeys.map(key=>layerEnabled(layers,key)),...inkKeys.map(key=>d[key])].join('/');
}
// Keep the interactive raster until the camera, style or local assets change.
// Export directly to the comparison buffer to avoid another full-size canvas.
export function comparisonLines(assets){
  const vectors=mapVectors(assets);
  let cache,last;
  function release(){
    if(cache)cache.width=cache.height=1;
    cache=last=null;
  }
  function draw(ctx,map,layers,display,scale,job){
    const info=vectors.state(layers,display);
    if(job&&info.error)throw Error(info.error+'. Turn off the missing map layer or reload the viewer.');
    if(!lineKeys.some(key=>enabled(layers,info.d,key))){release();return info;}
    const view={width:map.width/scale,left:map.left/scale,top:map.top/scale,w:map.w/scale,h:map.h/scale};
    if(job||map.w*map.h>900*560){
      if(!job)release();
      ctx.save();ctx.scale(scale,scale);paintMapLines(ctx,view,layers,info);ctx.restore();
    }else{
      const key=inkKey(view,layers,info,scale);
      if(last!==key){
        cache??=document.createElement('canvas');
        const c=clearCanvas(cache,view,scale);
        paintMapLines(c,view,layers,info);c.restore();last=key;
      }
      ctx.drawImage(cache,0,0);
    }
    return info;
  }
  function captions(ctx,map,display,scale,job,layout){
    const view={width:map.width/scale,left:map.left/scale,top:map.top/scale,w:map.w/scale,h:map.h/scale};
    ctx.save();ctx.scale(scale,scale);
    paintCoordinates(ctx,view,display,layout,job?cropLabels(view,job,scale):true);
    ctx.restore();
  }
  return {draw,release,captions};
}
function geography(canvas,assets){
  const vectors=mapVectors(assets);
  let last;
  function paint(view,visible,layers,display,ratio){
    const scale=ratio??Math.min(window.devicePixelRatio||1,2);
    const info=visible?vectors.state(layers,display):null;
    const key=visible?inkKey(view,layers,info,scale):'hidden';
    if(last===key)return false;
    const ctx=clearCanvas(canvas,view,scale);
    if(info)paintMapLines(ctx,view,layers,info);
    ctx.restore();last=key;return true;
  }
  return {paint,ensure:vectors.ensure,reset(){last=null;}};
}

function paintFootprint(ctx, view, focus, elevation) {
  const { angle } = coverageFootprint(focus.altitude, elevation);
  if (angle < 1e-8) return;
  const count = 2 * clamp(Math.ceil(1.4 * Math.sqrt(view.width * angle)), 96, 384);
  const outline = coverageRing(focus, angle, count);
  ctx.beginPath();
  // A cap that contains a pole ends a whole longitude turn from its
  // start. Let the neighboring copy meet it, never draw a closing chord.
  for (let copy = -2; copy <= 2; copy++) {
    const left = view.left + copy * view.width;
    let previous;
    for (const p of outline) {
      const x = left + p.x * view.width, y = view.top + p.y * view.width / 2;
      if (!previous || Math.abs(p.x - previous.x) > 0.25) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      previous = p;
    }
  }
  ctx.lineWidth = 2.75;
  ctx.strokeStyle = '#0314238c';
  ctx.stroke();
  ctx.lineWidth = 1.15;
  ctx.strokeStyle = '#77e7f3d6';
  ctx.stroke();
}

// The cadence changes during ascent. Use sample timestamps, and clip the
// final segment in unwrapped map coordinates even across the dateline.
export function trackSegments(points,times,minutes,include){
  if(minutes===0)return [];
  if(!include&&minutes==null)return [points];
  const limit=minutes==null?Infinity:minutes*60000;
  const arcs=[];let segment=null;
  for(let i=1;i<points.length;i++){
    const a=times[i-1],b=times[i],dt=Math.abs(b-a);
    if(!dt)continue;
    const u=Math.min(1,(limit-Math.abs(a-times[0]))/dt);
    if(u<=0)break;
    const start=points[i-1],end=points[i];
    if(!include||include(a+(b-a)*u/2)){
      if(!segment){segment=[start];arcs.push(segment);}
      segment.push(u===1?end:{x:start.x+(end.x-start.x)*u,y:start.y+(end.y-start.y)*u});
    }else segment=null;
    if(u<1)break;
  }
  return arcs;
}
export function paintTrack(ctx, view, path, focus, time, color,style,display={},scale=1) {
  const { past, future,pastTimes,futureTimes } = path.at(time, focus);
  const earlier=trackSegments(past,pastTimes,display.pastMinutes,style?.include);
  const later=trackSegments(future,futureTimes,display.futureMinutes,style?.include);
  ctx.save();
  ctx.translate(view.left - 2 * view.width, view.top);
  ctx.scale(scale,scale);
  ctx.globalAlpha*=(display.pathOpacity??100)/100;
  for (let i = -2; i <= 2; i++) {
    for(const part of earlier)drawArc(ctx,part,view.width/scale,display.pastColor??style?.color??'#9bdbff',false,display.pathWidth);
    for(const part of later)drawArc(ctx,part,view.width/scale,display.futureColor??style?.color??color??'#ffca7d',true,display.pathWidth);
    ctx.translate(view.width/scale, 0);
  }
  ctx.restore();
  const mark = projectMap(view, focus);
  if (mark) {
    ctx.beginPath();
    ctx.arc(mark.x, mark.y, 3.25*scale, 0, 2 * Math.PI);
    ctx.strokeStyle = '#001022';
    ctx.lineWidth = 3*scale;
    ctx.stroke();
    ctx.fillStyle = color ?? '#ffdc94';
    ctx.fill();
  }
  return mark;
}

function paintFlashes(ctx, view, { start, end, rows, status }, reduced) {
  ctx.save();
  for (let i = start; i < end; i++) {
    const p = flashPoint(rows[i], status.observed, view);
    if (!p) continue;
    const { x, y, radius, alpha } = p;
    ctx.globalAlpha = alpha * (reduced ? 0.5 : 1);
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, '#fff');
    glow.addColorStop(0.38, '#84faff');
    glow.addColorStop(1, '#2278ff00');
    ctx.fillStyle = glow;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  ctx.restore();
}

export function createWorldMap({ scene, satellite, host, select, pickMarker, pickEvent, locate, onPan, studio }) {
  // Camera and layer edits can precede the shared globe textures.
  const layers = mapLayers();
  let flat,geographyLayer;
  const base = host.querySelector('#orbit-canvas');
  function overlay(id) {
    const canvas = document.createElement('canvas');
    canvas.id = id;
    canvas.hidden = true;
    Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', touchAction: 'none' });
    return canvas;
  }
  const lines = overlay('world-map-lines');
  lines.setAttribute('aria-hidden', 'true');
  lines.style.pointerEvents = 'none';
  const canvas = overlay('world-map');
  canvas.setAttribute('aria-label', 'World map. Drag or use arrow keys to pan. Pinch or scroll to zoom. Press R to reset.');
  canvas.tabIndex = 0;
  base.after(lines, canvas);
  function initialize(){
    flat ??= flatEarth(scene,true,layers);
    geographyLayer ??= geography(lines,scene.mapAssets);
  }
  let labelArea,lastMeasure=-Infinity,coordinates;
  function labelBounds(now,capture,scale,style){
    if(!style?.gridLabels)return false;
    if(capture)return cropLabels(view,capture,scale);
    if(!studio?.())return true;
    // Measure the visible work area only when coordinates are enabled.
    // Dock resizing should not force a layout read on every animation frame.
    if(now-lastMeasure<200)return labelArea;
    lastMeasure=now;
    const frame=host.getBoundingClientRect(),rect=id=>document.getElementById(id)?.getBoundingClientRect();
    const tree=rect('st-tree'),tabs=rect('st-tabs'),inspector=rect('st-inspect'),plot=rect('st-plot');
    const pane=document.querySelector('#studio .sd-scenes:not([hidden])')?.getBoundingClientRect();
    const left=tree?.width?tree.right-frame.left+4:0;
    const right=Math.min(view.w,inspector?.width?inspector.left-frame.left:view.w,pane?.width?pane.left-frame.left:view.w);
    const top=tabs?.height?tabs.bottom-frame.top+4:0;
    const bottom=plot?.height?plot.top-frame.top:view.h;
    return labelArea={left,right,top,bottom};
  }
  // Studio markers belong above grid and country strokes. Reuse the
  // geographic raster until the viewport, boundaries or layer flags change.
  // Keep the original canvas for transparent captures and the Live map.
  let underlay, texture, rasterWidth, rasterHeight;
  function placeGeography(enabled,changed){
    if(!enabled){
      if(underlay)underlay.visible=false;
      if(texture){
        texture.dispose();texture=null;
        underlay.material.uniforms.lines.value=null;
        lines.style.visibility='';
      }
      return;
    }
    if(!underlay){
      const material=new THREE.ShaderMaterial({
        transparent:true,depthTest:false,depthWrite:false,toneMapped:false,premultipliedAlpha:true,
        uniforms:{lines:{value:null}},
        vertexShader:'varying vec2 p; void main(){p=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader:'uniform sampler2D lines; varying vec2 p; void main(){gl_FragColor=texture2D(lines,p);}'
      });
      underlay=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
      underlay.frustumCulled=false;underlay.renderOrder=1;
      flat.scene.add(underlay);
    }
    if(!texture||rasterWidth!==lines.width||rasterHeight!==lines.height){
      texture?.dispose();
      texture=new THREE.CanvasTexture(lines);
      texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter;texture.premultiplyAlpha=true;
      rasterWidth=lines.width;rasterHeight=lines.height;
      underlay.material.uniforms.lines.value=texture;
      lines.style.visibility='hidden';
    }else if(changed)texture.needsUpdate=true;
    underlay.visible=true;
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let pose, view, record, path, tap, picking = false, instruments = true, ink = false;
  const pointers = new Map();
  const refresh = () => view = mapWindow(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight), pose);
  const project = point => projectMap(view ?? refresh(), point);

  function show(visible) {
    if (visible === !canvas.hidden) return;
    lines.hidden = canvas.hidden = !visible;
    scene.setMapLightning(visible && layers.lightning);
    if (visible) {
      refresh();
      canvas.focus({ preventScroll: true });
    } else {
      pointers.clear();
      tap = null;
      // Release the large compositing surfaces in 3D.
      placeGeography(false);
      lastMeasure=-Infinity;
      lines.width = canvas.width = 1;
      ink = false;
      geographyLayer?.reset();
      if (document.activeElement === canvas) base.focus({ preventScroll: true });
    }
    cursor();
  }
  function setLayer(name, value) {
    if (!Object.hasOwn(layers, name)) return;
    layers[name] = Boolean(value);
    if (!canvas.hidden && name === 'lightning') scene.setMapLightning(Boolean(value));
  }

  function center(point, zoom = 2) {
    pose = { ...projectGround(point), zoom };
    refresh();
  }
  function centerSatellite(row, time, fit = false, elevation = null, framing) {
    const elements = satelliteRecord(row, satellite);
    const point = rideState(elements, { latitude: 0, longitude: 0 }, time, satellite, null, () => null);
    if (!point) return false;
    if(fit&&framing){
      const {box,panels,display,style,bounds}=framing;
      let extent=bounds;
      if(!extent&&!framing.custom){
        const strip=groundTrack(elements,satellite).at(time,point);
        const scan=trackExtent();
        for(const dir of ['past','future']){
          const parts=trackSegments(strip[dir],strip[dir+'Times'],display?.[dir+'Minutes'],style?.include);
          for(const arc of parts)for(let i=1;i<arc.length;i++){
            const a=arc[i-1],b=arc[i];
            scan.add(a.x,a.y,b.x,b.y,(display?.pathWidth??2)/2);
          }
        }
        extent=scan.bounds();
      }
      const target=fitTrackPose(box,panels,extent);
      if(target){pose=target;refresh();return true;}
    }
    let zoom = fit ? 1 : Math.max(2, 1.25 * host.clientHeight / Math.max(1, host.clientWidth));
    if (Number.isFinite(elevation)) {
      const { angle } = coverageFootprint(point.altitude, elevation);
      // Size the footprint against the shorter edge. At high latitude the
      // projected ring is wider than it is tall on the rectangular map.
      const lat = point.latitude * Math.PI / 180;
      const wide = Math.abs(lat) + angle >= Math.PI / 2 ? Math.PI : Math.asin(Math.sin(angle) / Math.cos(lat));
      const w = host.clientWidth, h = host.clientHeight;
      zoom = clamp(Math.PI * Math.min(.52 * w / wide, .40 * h / angle) / fitWidth(w, h), 1, 18);
    }
    center(point, zoom);
    return true;
  }
  function move(factor, dx, dy, at) {
    const v = refresh();
    pose = moveMap(v, factor, at?.x ?? v.w / 2, at?.y ?? v.h / 2, dx, dy);
    refresh();
  }
  const pan = (dx, dy) => {
    if (dx || dy) onPan?.();
    move(1, dx, dy);
  };
  const zoom = factor => move(factor, 0, 0);
  function cursor() { canvas.style.cursor = pointers.size ? 'grabbing' : picking ? 'crosshair' : 'grab'; }
  function local(event) {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }
  canvas.addEventListener('pointerdown', event => {
    if (pointers.size >= 2 || event.button !== 0) return;
    const point = local(event);
    tap = pointers.size ? null : point;
    pointers.set(event.pointerId, point);
    canvas.setPointerCapture(event.pointerId);
    cursor();
  });
  canvas.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const point = local(event);
    if (tap && Math.hypot(point.x - tap.x, point.y - tap.y) > 5) tap = null;
    const dx = point.x - previous.x, dy = point.y - previous.y;
    if (pointers.size === 2) {
      const other = [...pointers.values()].find(p => p !== previous);
      const distance = p => Math.max(8, Math.hypot(p.x - other.x, p.y - other.y));
      move(distance(point) / distance(previous), dx / 2, dy / 2,
        { x: (previous.x + other.x) / 2, y: (previous.y + other.y) / 2 });
    } else if (!tap) pan(dx, dy);
    else return;
    pointers.set(event.pointerId, point);
  });
  function end(event) {
    pointers.delete(event.pointerId);
    tap = null;
    cursor();
  }
  canvas.addEventListener('pointerup', event => {
    const click = tap && pointers.has(event.pointerId);
    end(event);
    if (!click || !instruments) return;
    const { x, y } = local(event);
    if (picking) {
      const point = mapLocation(view, x, y);
      if (point) locate(point);
    } else {
      const distance=event.pointerType==='touch'?18:9;
      if(event.shiftKey&&pickEvent?.(canvas,x,y,distance))return;
      if(!pickMarker?.(x,y,distance)){
        const id=layers.satellites?scene.pickMap(view,x,y,distance):null;
        if(id||!pickEvent?.(canvas,x,y,distance))select(id);
      }
    }
  });
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('lostpointercapture', end);
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    event.stopPropagation();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.h : 1);
    move(Math.exp(clamp(-pixels * 0.0018, -0.42, 0.42)), 0, 0, local(event));
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    const step = { ArrowLeft: [65, 0], ArrowRight: [-65, 0], ArrowUp: [0, 65], ArrowDown: [0, -65] }[event.key];
    if (step) {
      event.preventDefault();
      event.stopPropagation();
      pan(...step);
    }
  });
  function render(observer, time, controls, now, trails, accelerated = false, capture) {
    initialize();
    if (!pose) {
      // Preserve useful geographic scale in portrait. Zooming out still
      // fits all longitudes in a single view.
      const zoom = Math.max(1, 1.25 * host.clientHeight / Math.max(1, host.clientWidth));
      pose = { x: zoom > 1 ? projectGround(observer).x : 0.5, zoom };
    }
    // Compute the selected state once, before the shared map projection is
    // resolved. This keeps the camera and the field on the very same epoch.
    const focus = controls.followFootprint ? scene.focusAt(observer, time, controls) : undefined;
    if (focus) pose = { ...projectGround(focus), zoom: pose.zoom, follow: true };
    else if (pose.follow) pose.follow = false;
    refresh();
    instruments = controls.instruments;
    flat.update(view);
    const scale=capture?Math.max(1,capture.factor,window.devicePixelRatio||1):undefined;
    coordinates=instruments&&coordinatesEnabled(controls.layers,controls.display,capture)&&labelBounds(now,capture,scale,controls.display);
    const changed=geographyLayer.paint(view,instruments,controls.layers,controls.display,scale);
    placeGeography(instruments&&studio?.()&&flat.layers.satellites,changed);
    const state = scene.renderMap(flat, view, observer, time, controls, now, trails, accelerated, focus);
    controls.sites?.renderMap(picking ? () => null : project, view.w, view.width > view.w * 2);
    state.mark = null;
    const flashes = flat.layers.lightning && scene.mapFlashes.start !== scene.mapFlashes.end;
    const track = instruments && controls.layers?.track!==false && state.focus;
    if (!ink && !flashes && !track && !coordinates) return state;
    const ctx = clearCanvas(canvas, view, scale);
    ink = Boolean(flashes || track || coordinates);
    if (flashes) paintFlashes(ctx, view, scene.mapFlashes, reduced.matches);
    if (track) {
      if (!state.footprint && Number.isFinite(controls.coverageElevation)) paintFootprint(ctx, view, state.focus, controls.coverageElevation);
      if (record !== scene.track) {
        record = scene.track;
        path = groundTrack(record, satellite);
      }
      state.mark = controls.customTrace ? projectMap(view,state.focus) : paintTrack(ctx, view, path, state.focus, time, record.custom?.color,controls.orbitStyle,controls.display);
    }
    ctx.restore();
    return state;
  }
  return { show, project, render, center, centerSatellite, pan, zoom, setLayer,
    async readyLines(...args){await scene.ready;initialize();return geographyLayer.ensure(...args);},
    get hasCoordinates(){return !!coordinates;},
    captions(display,layout){paintCoordinates(canvas.getContext('2d'),view,display,layout,coordinates);},
    get pathMap(){return view;},
    get pose() { return pose ? {x:pose.x ?? 0.5, y:pose.y ?? 0.5, zoom:pose.zoom,...(pose.framed&&{framed:true})} : undefined; },
    restore(position) { pose = { ...position }; refresh(); },
    reset() { pose = { zoom: 1 }; refresh(); },
    pickLocation(enabled) { picking = enabled; cursor(); },
    get visible() { return !canvas.hidden; },
  };
}
