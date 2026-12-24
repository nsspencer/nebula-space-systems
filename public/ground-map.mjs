import { createMapSurface } from './map-surface.mjs';
import { stateAt, earthPosition, earthGeodetic } from './astro.mjs';

const TAU = 2 * Math.PI;
const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

// Longitudes are turns, y runs north to south from 0 to 1. Mark the
// swept arcs rather than just the vertices. A full revolution can have
// the same endpoints as a very short pass. Keep exact edges within bins.
export function trackExtent(){
  const n=360,lo=new Float64Array(n),hi=new Float64Array(n);
  let top,bottom,radius;
  function reset(){
    lo.fill(Infinity);hi.fill(-Infinity);top=Infinity;bottom=-Infinity;radius=0;
  }
  reset();
  function add(x,y,u=x,v=y,r=0){
    if(!Number.isFinite(x+y+u+v))return;
    top=Math.min(top,y,v);bottom=Math.max(bottom,y,v);radius=Math.max(radius,r);
    const delta=u-x;
    const end=x+delta-(Math.abs(delta)>.5?Math.round(delta):0);
    const a=Math.min(x,end)*n,b=Math.max(x,end)*n;
    for(let i=Math.floor(a);i<=Math.floor(b);i++){
      const k=(i%n+n)%n;
      lo[k]=Math.min(lo[k],k+Math.max(0,a-i));
      hi[k]=Math.max(hi[k],k+Math.min(1,b-i));
    }
  }
  function bounds(){
    if(top>bottom)return null;
    let first,last,gap=-1,left=0;
    for(let i=0;i<n;i++){
      if(lo[i]>hi[i])continue;
      if(first===undefined)first=lo[i];
      else if(lo[i]-last>gap){gap=lo[i]-last;left=lo[i];}
      last=hi[i];
    }
    if(first+n-last>gap){gap=first+n-last;left=first;}
    const width=Math.max(0,1-gap/n);
    return {x:width===1?.5:(left/n+width/2)%1,y:(top+bottom)/2,width,height:bottom-top,radius};
  }
  return {reset,add,bounds};
}

// Search the empty rectangles between dock edges. Tall side panels and
// short, wide toolbars can overlap, so subtracting all insets fails.
export function fitTrackPose(box,panels,extent,padding=14){
  const {width:w,height:h}=box;
  if(!extent||!(w>0&&h>0))return null;
  const base=Math.min(w,2*h),max=Math.max(8*w,81920);
  const inset=padding+extent.radius;
  const blocks=panels.map(p=>({
    l:Math.max(0,p.left-box.left),r:Math.min(w,p.right-box.left),
    t:Math.max(0,p.top-box.top),b:Math.min(h,p.bottom-box.top)
  })).filter(p=>p.r>p.l&&p.b>p.t).sort((a,b)=>a.t-b.t);
  const edges=[...new Set([0,w,...blocks.flatMap(p=>[p.l,p.r])])].sort((a,b)=>a-b);
  let best=null,score=-1;
  function consider(l,r,t,b){
    const dx=r-l-2*inset,dy=b-t-2*inset;
    if(dx<=0||dy<=0)return;
    const side=Math.min(w/2-l,r-w/2)-inset;
    const width=Math.min(max,dx/(extent.width||1e-15),2*dy/(extent.height||1e-15),
      extent.width>.5?side/(extent.width-.5):Infinity);
    if(width<Math.min(64,base))return;
    // The renderer shows one continuous world centred horizontally. A
    // local arc may shift inside that strip. Keep global arcs unsplit.
    const slack=width*(1-extent.width)/2;
    const cx=Math.max(w/2-slack,Math.min(w/2+slack,(l+r)/2));
    const half=extent.width*width/2;
    if(cx-half<l+inset-1e-7||cx+half>r-inset+1e-7){
      return;
    }
    const rank=width+Math.min(dx,dy)*1e-6;
    if(rank<=score)return;
    score=rank;
    best={x:extent.x+(w/2-cx)/width,y:extent.y+(h-t-b)/width,zoom:width/base,framed:true};
  }
  for(let i=0;i<edges.length-1;i++)for(let j=i+1;j<edges.length;j++){
    const l=edges[i],r=edges[j];
    let t=0;
    for(const p of blocks)if(p.r>l&&p.l<r){
      consider(l,r,t,p.t);
      t=Math.max(t,p.b);
    }
    consider(l,r,t,h);
  }
  return best;
}

// North-up equirectangular coordinates, in fractions of one world. Unwrap each
// point relative to its neighbour so that a dateline crossing stays local.
export function projectGround({ longitude, latitude }, near) {
  const x = longitude / 360 + 0.5;
  return { x: near === undefined ? x : x + Math.round(near - x), y: 0.5 - latitude / 180 };
}

export function groundTrack(record, satellite) {
  // sgp4 updates working fields on the record. Keep prediction independent
  // of the real-time spacecraft, including when sampling before epoch.
  const orbit = { ...record };
  const available = orbit.bounds ? (orbit.bounds.end - orbit.bounds.start) / 60000 : Infinity;
  const minutes = Math.min(clamp(Math.round(Math.PI / orbit.no), 1, 720), available);
  const count = 180;
  const step = minutes * 60000 / count;
  const points = new Map();
  const insertion=orbit.custom?.samples&&orbit.custom.insertion;
  const ascent=insertion>orbit.bounds?.start?Array.from({length:97},(_,i)=>
    (orbit.bounds.start+(insertion-orbit.bounds.start)*i/96)/step):[];

  function sample(slot) {
    if (points.has(slot)) return points.get(slot);
    const jd = slot * step / 86400000 + 2440587.5;
    const state = stateAt(orbit, slot * step, satellite, jd);
    const fix = state?.position && earthGeodetic(earthPosition(orbit,state.position,slot*step,satellite,satellite.gstime(jd)),satellite);
    const point = fix && Number.isFinite(fix.height) && fix.height >= 0
      ? { latitude: fix.latitude * 360 / TAU, longitude: fix.longitude * 360 / TAU } : null;
    points.set(slot, point);
    return point;
  }

  // Samples are anchored to absolute time. Sliding by one step only needs
  // one new propagation. A jump back to live time evicts the old window.
  return { minutes, at(time, state) {
    const slot = Math.floor(time / step);
    const first = slot - count + 1;
    const last = slot + count;
    for (const key of points.keys()) if (key < first || key > last) points.delete(key);
    const here = projectGround(state);
    const pastTimes=[time],futureTimes=[time];
    function arc(direction,times) {
      const path = [here];
      let prev=time/step;
      for (let i = direction > 0 ? slot + 1 : slot; i >= first && i <= last; i += direction) {
        if(ascent.length&&Math.min(prev,i)<ascent[96]&&Math.max(prev,i)>ascent[0]){
          for(let k=direction>0?0:96;k>=0&&k<=96;k+=direction){
            const s=ascent[k];
            if((s-prev)*direction<=0||(i-s)*direction<=0)continue;
            const p=sample(s);
            if(p){path.push(projectGround(p,path.at(-1).x));times.push(s*step);}
          }
        }
        prev=i;
        const fix = sample(i);
        if (!fix) break;
        path.push(projectGround(fix, path[path.length - 1].x));times.push(i*step);
      }
      return path;
    }
    return { here, past: arc(-1,pastTimes), future: arc(1,futureTimes),pastTimes,futureTimes };
  } };
}


// Keep the grid and borders as vectors even when following a spacecraft
// on the expanded map. Their screen widths stay constant at either scale.
export function graticule() {
  const grid = new Path2D();
  for (let i = 1; i < 12; i++) {
    grid.moveTo(i / 12, 0);
    grid.lineTo(i / 12, 0.5);
    if (i < 6) {
      grid.moveTo(0, i / 12);
      grid.lineTo(1, i / 12);
    }
  }
  return grid;
}

export function borders(lines) {
  const path = new Path2D();
  for (const line of lines) {
    for (let i = 0; i < line.length; i += 2) {
      const x = (line[i] + 1800000) / 3600000;
      const y = (900000 - line[i + 1]) / 3600000;
      if (!i || Math.abs(line[i] - line[i - 2]) > 1800000) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
  }
  return path;
}

// Flash times belong to the server's delayed observation clock, including
// during time lapse. The map uses compact symbols so daytime detections
// remain legible without changing the glare model used by the 3D camera.
export function flashPoint(row, observed, view) {
  const [time, latitude, longitude, duration, area, energy] = row;
  const age = observed - time;
  if (age < 0 || age >= 1450) return null;
  const { width, left, top, w, h } = view;
  const near = (w / 2 - left) / width;
  const p = projectGround({ latitude, longitude }, near);
  const x = left + p.x * width, y = top + p.y * width / 2;
  const radius = Math.min(13, (w < 600 ? 2.8 : 3.8) + Math.sqrt(area) * width / 42000 + Math.log10(energy + 1));
  if (x < -radius || x > w + radius || y < -radius || y > h + radius) return null;
  const intensity = Math.min(1, 0.58 + 0.15 * Math.log10(energy + 1));
  const alpha = intensity * Math.exp(-Math.max(0, age - Math.min(duration, 210)) / 350);
  return { x, y, radius, alpha };
}

function lightningOverlay(canvas, active) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let last = -Infinity, blank = true, sprite;
  const ctx = canvas.getContext('2d');

  function clear() {
    if (!blank) ctx.clearRect(0, 0, canvas.width, canvas.height);
    blank = true;
  }
  function draw(now, view, force) {
    if (!view || (!force && now - last < (reduce.matches ? 150 : 65))) return;
    last = now;
    clear();
    const { start, end, rows, status } = active;
    if (start === end) return;
    if (!sprite) {
      sprite = document.createElement('canvas');
      sprite.width = sprite.height = 48;
      const brush = sprite.getContext('2d');
      const glow = brush.createRadialGradient(24, 24, 0, 24, 24, 24);
      glow.addColorStop(0, '#ffffff');
      glow.addColorStop(0.2, '#e5ffff');
      glow.addColorStop(0.32, '#82faff');
      glow.addColorStop(0.48, '#2aaeffaa');
      glow.addColorStop(1, '#2278ff00');
      brush.fillStyle = glow;
      brush.fillRect(0, 0, 48, 48);
    }
    const scale = Math.min(devicePixelRatio, 1.5);
    const size = Math.round(view.w * scale);
    if (canvas.width !== size) {
      canvas.width = size;
      canvas.height = Math.round(size / 2);
    }
    ctx.save();
    ctx.scale(size / view.w, size / view.w);
    for (let i = start; i < end; i++) {
      const p = flashPoint(rows[i], status.observed, view);
      if (!p) continue;
      const { x, y, radius, alpha } = p;
      ctx.globalAlpha = alpha * (reduce.matches ? 0.5 : 1);
      ctx.drawImage(sprite, x - radius, y - radius, 2 * radius, 2 * radius);
      if (view.width === view.w && (x < radius || x + radius > view.w)) {
        const wrap = x < radius ? view.w : -view.w;
        ctx.drawImage(sprite, x + wrap - radius, y - radius, 2 * radius, 2 * radius);
      }
      blank = false;
    }
    ctx.restore();
  }
  return { clear, draw };
}

export function drawArc(ctx, points, width, color, dashed, scale=1) {
  ctx.beginPath();
  for (const p of points) ctx.lineTo(p.x * width, p.y * width / 2);
  if (dashed) ctx.setLineDash([5, 4]);
  ctx.lineWidth = 3.5*scale;
  ctx.strokeStyle = '#020c1f88';
  ctx.stroke();
  ctx.lineWidth = 1.65*scale;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.setLineDash([]);
}

function marker(ctx, point, width, observer) {
  const x = point.x * width;
  const y = point.y * width / 2;
  ctx.beginPath();
  if (observer) {
    ctx.moveTo(x, y - 4.5);
    ctx.lineTo(x + 4.5, y);
    ctx.lineTo(x, y + 4.5);
    ctx.lineTo(x - 4.5, y);
    ctx.closePath();
  } else {
    ctx.arc(x, y, 7.5, 0, TAU);
  }
  ctx.fillStyle = '#041324c9';
  ctx.fill();
  ctx.strokeStyle = observer ? '#91efcd' : '#ffe2aa';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  if (!observer) {
    ctx.beginPath();
    ctx.arc(x, y, 3.8, 0, TAU);
    ctx.fillStyle = '#fff8ea';
    ctx.fill();
  }
}

export function createGroundMap(scene, satellite, bind) {
  const get = id => document.getElementById(id);
  const panel = get('orbit-map');
  const toggle = get('orbit-map-toggle');
  const follow = get('orbit-map-follow');
  const expand = get('orbit-map-expand');
  const canvas = get('orbit-map-canvas');
  let surface;
  const flashes = lightningOverlay(get('orbit-map-flashes'), scene.mapFlashes);
  const layers = { clouds: true, lightning: true, night: true };
  const lightningButton = get('map-lightning');
  let grid, countries, states, coasts, loadingCoasts, record, path;
  let lastFrame, lastDraw;

  try {
    const saved = JSON.parse(localStorage.getItem('orbital-map') || '{}');
    for (const key of Object.keys(layers)) if (typeof saved[key] === 'boolean') layers[key] = saved[key];
  } catch { /* Session controls still work without local storage. */ }
  for (const key of Object.keys(layers)) {
    const button = get('map-' + key);
    button.setAttribute('aria-pressed', String(layers[key]));
    bind(button, () => {
      layers[key] = !layers[key];
      button.setAttribute('aria-pressed', String(layers[key]));
      try { localStorage.setItem('orbital-map', JSON.stringify(layers)); } catch { /* Session only. */ }
      if (key === 'lightning') {
        scene.setMapLightning(layers.lightning);
        if (!layers.lightning) flashes.clear();
      } else if (lastFrame) paint(...lastFrame, true);
    });
  }

  function updateWeather() {
    const feed = scene.mapFlashes.status;
    const info = feed.state === 'unavailable' ? 'No current observations' : feed.observed
      ? (feed.east && feed.west ? 'GOES East + West' : feed.east ? 'GOES East' : 'GOES West') + ' · ' + feed.delay + ' s delay'
      : 'Checking observations';
    lightningButton.title = 'Lightning over the Americas and nearby oceans · ' + info;
    lightningButton.dataset.status = feed.state;
  }

  function drawFlashes(now) {
    if (layers.lightning) flashes.draw(now, lastDraw);
  }

  function paint(state, time, observer, force = false) {
    lastFrame = [state, time, observer];
    if (panel.classList.contains('expanded')) get('orbit-map-location').textContent = get('orbit-ground-track').textContent;
    const assets = scene.mapAssets;
    if (!assets) return;
    surface ??= createMapSurface(assets);
    const w = canvas.clientWidth;
    if (!w) return;
    const close = follow.getAttribute('aria-pressed') === 'true';
    const width = close ? 4 * w : w;
    const resolution = Math.min(2400, 2 * Math.round(w * clamp(devicePixelRatio, 1.5, 2) / 2));
    // A spacecraft at orbital speed barely moves between HUD updates in
    // live mode. Time lapse and closer views naturally redraw more often.
    if (!force && !surface.dirty && lastDraw?.width === width && canvas.width === resolution && record === scene.track
      && Math.abs(time - lastDraw.time) < Math.min(1000, 900000 / width)) return;
    updateWeather();
    grid ??= graticule();
    if (!countries && assets.boundaries) {
      countries = borders(assets.boundaries.countries);
      states = borders(assets.boundaries.states);
    }
    if (record !== scene.track) {
      record = scene.track;
      path = groundTrack(record, satellite);
      const duration = path.minutes < 1 ? Math.round(path.minutes * 60) + ' s' : Math.round(path.minutes) + ' min';
      get('orbit-map-past').textContent = 'Past ' + duration;
      get('orbit-map-future').textContent = 'Next ' + duration;
    }

    const h = w / 2;
    if (canvas.width !== resolution) {
      canvas.width = resolution;
      canvas.height = Math.round(resolution / 2);
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    const { here, past, future } = path.at(time, state);
    const site = projectGround(observer, here.x);
    const left = close ? w / 2 - here.x * width : 0;
    const top = close ? clamp(h / 2 - here.y * width / 2, h - width / 2, 0) : 0;
    lastDraw = { time, width, left, top, w, h };
    surface.draw(ctx, lastDraw, state, time, layers);
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, left * canvas.width / w, top * canvas.height / h);
    ctx.lineJoin = ctx.lineCap = 'round';
    // Repeat the Earth under the camera and wrap both track and markers
    // across its edges. Draw the layers separately so neither hides a seam.
    for (let i = -1; i <= 1; i++) {
      if (left + i * width >= w || left + (i + 1) * width <= 0) continue;
      ctx.save();
      ctx.translate(i * width, 0);
      ctx.scale(width, width);
      ctx.lineWidth = 0.55 / width;
      ctx.strokeStyle = '#caeaff34';
      ctx.stroke(grid);
      if (coasts) {
        ctx.lineWidth = (width > 800 ? 0.64 : 0.45) / width;
        ctx.strokeStyle = '#b8edff87';
        ctx.stroke(coasts);
      }
      if (countries) {
        ctx.lineWidth = (width > 800 ? 1.75 : 1.15) / width;
        ctx.strokeStyle = '#02102083';
        ctx.stroke(countries);
        ctx.lineWidth = (width > 800 ? 0.85 : 0.59) / width;
        ctx.strokeStyle = '#f8f6e3cc';
        ctx.stroke(countries);
        ctx.strokeStyle = '#e1f2ff80';
        ctx.lineWidth = 0.55 / width;
        ctx.stroke(states);
      }
      ctx.restore();
    }
    for (let i = -1; i <= 1; i++) {
      ctx.save();
      ctx.translate(i * width, 0);
      drawArc(ctx, past, width, '#9bdbff', false);
      drawArc(ctx, future, width, record.custom?.color ?? '#ffca7d', true);
      marker(ctx, site, width, true);
      marker(ctx, here, width, false);
      ctx.restore();
    }
    if (layers.lightning) flashes.draw(performance.now(), lastDraw, true);
  }

  function show(visible) {
    if (!visible && panel.contains(document.activeElement)) toggle.focus({ preventScroll: true });
    panel.hidden = !visible;
    toggle.setAttribute('aria-expanded', String(visible));
    scene.setMapLightning(visible && layers.lightning);
    if (visible && !coasts && !loadingCoasts) {
      loadingCoasts = fetch('/orbit-assets/earth-coastlines.json')
        .then(response => response.json()).then(data => { coasts = borders(data); })
        .catch(error => console.warn('Map coastlines unavailable', error))
        .finally(() => { loadingCoasts = null; });
    }
    if (!visible) {
      flashes.clear();
      surface?.release();
      lastFrame = null;
      lastDraw = null;
      expand.setAttribute('aria-pressed', 'false');
      panel.classList.remove('expanded');
    }
  }
  for (const button of [follow, expand]) bind(button, () => {
    const enabled = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(enabled));
    if (button === expand) panel.classList.toggle('expanded', enabled);
    else follow.title = enabled ? 'Return to world map' : 'Zoom in and follow the satellite';
    if (lastFrame) paint(...lastFrame, true);
  });
  bind(get('orbit-map-close'), () => show(false));
  return { get visible() { return !panel.hidden; }, show, paint, drawFlashes };
}
