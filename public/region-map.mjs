// A small, independent map for point studies, grids and A/B differences.
// UTC and propagation belong to the analysis worker. This view only paints
// the supplied samples and returns the original entry on selection.
import {chartDayRaster,drawDayRaster} from './orbit-raster.mjs';
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const wrap = x => x - Math.floor(x / 360) * 360;
const near = (x, center) => x + Math.round((center - x) / 360) * 360;
const extent = ({ west, east }) => Math.abs(east - west) >= 360 ? 360 : wrap(east - west);
const legendHeight = 42;
const titles = {
  coveragePct: 'Coverage', longestGapMs: 'Longest gap', meanRevisitMs: 'Mean revisit',
  deltaPct: 'Coverage Δ', deltaMs: 'Contact Δ', deltaGapMs: 'Gap Δ', contactMs: 'Contact time', maxSimultaneous: 'Peak count',
};
const teal = ['#263858', '#1e607f', '#188e9a', '#6dd5b9', '#ffe7a0'];
const warm = ['#224356', '#387e97', '#a4bda0', '#f3b270', '#ff7458'];
const diverging = ['#ff9064', '#ab6259', '#263653', '#239c9c', '#90f5d4'];

// A complete, regular, south-to-north grid supports direct addressing and a
// one-texel-per-cell overview. Require the actual bounds, not just a count:
// sparse regions, custom meshes and truncated edge cells use individual boxes.
export function globalGridIndex(cells) {
  if (!cells?.length) return null;
  const first = cells[0], dx = first.east - first.west, dy = first.north - first.south;
  const cols = Math.round(360 / dx), rows = Math.round(180 / dy);
  if (!(dx > 0 && dy > 0 && cols * rows === cells.length &&
        Math.abs(cols * dx - 360) < 1e-8 && Math.abs(rows * dy - 180) < 1e-8)) return null;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i], west = -180 + i % cols * dx, south = -90 + Math.floor(i / cols) * dy;
    if (!(Math.abs(cell.west - west) < 1e-8 && Math.abs(cell.east - west - dx) < 1e-8 &&
          Math.abs(cell.south - south) < 1e-8 && Math.abs(cell.north - south - dy) < 1e-8)) return null;
  }
  return { cols, rows, dx, dy, at(longitude, latitude) {
    if (latitude < -90 || latitude > 90) return;
    const col = clamp(Math.floor(wrap(longitude + 180) / dx), 0, cols - 1);
    const row = clamp(Math.floor((latitude + 90) / dy), 0, rows - 1);
    return cells[row * cols + col];
  } };
}

// Cache one image for all camera moves. Paint runs of equal values together,
// particularly common outside the constellation's latitude band.
function gridImage(grid, cells, scale, image = document.createElement('canvas')) {
  if (image.width !== grid.cols) image.width = grid.cols;
  if (image.height !== grid.rows) image.height = grid.rows;
  const context = image.getContext('2d');
  let i = 0, missing;
  for (let y = grid.rows - 1; y >= 0; y--) {
    let start = 0, previous;
    for (let x = 0; x < grid.cols; x++) {
      const color = scale.color(scale.valueOf(cells[i++])) ?? (missing ??= missingPattern(context));
      if (color === previous) continue;
      if (x) context.fillRect(start, y, x - start, 1);
      context.fillStyle = previous = color;
      start = x;
    }
    context.fillRect(start, y, grid.cols - start, 1);
  }
  return image;
}

// Merge directed cell arcs before finding the largest uncovered gap.
// This fits both a grid straddling ±180° and a single 360° polar band.
export function regionBounds({ cells = [], targets = [], polygon } = {}) {
  const spans = new Map();
  let south = 90, north = -90;
  function add(lon, lat, width = 0, high = lat) {
    const start = wrap(lon), end = start + width;
    spans.set(start,Math.max(spans.get(start)??0,Math.min(360,end)));
    if (end > 360) spans.set(0,Math.max(spans.get(0)??0,end-360));
    south = Math.min(south, lat);
    north = Math.max(north, high);
  }
  for (const cell of cells) add(cell.west, cell.south, extent(cell), cell.north);
  for (const point of targets) add(point.longitude, point.latitude);
  for (const [lon, lat] of polygon ?? []) add(lon, lat);
  const intervals = [...spans];
  if (!intervals.length) return { longitude: 0, latitude: 0, width: 360, height: 180 };
  intervals.sort((a, b) => a[0] - b[0]);
  let gap = 0, first = 0, right = intervals[0][1];
  for (let i = 1; i <= intervals.length; i++) {
    const left = i === intervals.length ? intervals[0][0] + 360 : intervals[i][0];
    if (left - right > gap) { gap = left - right; first = left; }
    if (i < intervals.length) right = Math.max(right, intervals[i][1]);
  }
  const width = Math.max(0, 360 - gap);
  const longitude = width === 360 ? 0 : wrap(first + width / 2 + 180) - 180;
  return { longitude, latitude: (north + south) / 2, width, height: north - south };
}

function roundedLimit(value) {
  if (!(value > 0)) return 1;
  const unit = 10 ** Math.floor(Math.log10(value));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 10].find(step => step * unit >= value) * unit;
}

export function regionScale(metric, entries, figure) {
  const valueOf=figure?.valueAt??(figure ? entry=>figure.values.get(entry) : entry=>entry[metric]);
  if(figure?.requirement) {
    const {relation,threshold}=figure.figure;
    const met=n=>relation==='lte'?n<=threshold:n>=threshold;
    return {low:0,high:1,title:'Requirement',available:entries.some(e=>Number.isFinite(valueOf(e))),
      valueOf,discrete:true,colors:['#bc6348','#bc6348','#658387','#37b69e','#37b69e'],
      color:n=>!Number.isFinite(n)?null:met(n)?'#37b69e':'#bc6348',
      label:(n,detail)=>detail?(Number.isFinite(n)?(met(n)?'Met':'Missed'):'No data'):n?'Met':'Missed',
      binary:true};
  }
  const difference = metric.startsWith('delta');
  const time = metric.endsWith('Ms');
  let max = 0, available = false, negative=false, minimum=Infinity, maximum=-Infinity;
  for (const entry of entries) {
    const value=valueOf(entry);
    if (!Number.isFinite(value)) continue;
    max = Math.max(max, Math.abs(value));
    minimum=Math.min(minimum,value);
    maximum=Math.max(maximum,value);
    negative ||= value < 0;
    available = true;
  }
  const [factor, unit] = figure ? [1,figure.unit?' '+figure.unit:''] : time ? max >= 3600000 ? [3600000, ' h'] : max >= 60000 ? [60000, ' min'] : [1000, ' s']
    : [1, metric === 'deltaPct' ? ' pp' : metric === 'coveragePct' ? '%' : ''];
  // An arbitrary derived field can vary by only a few parts per million
  // around a nonzero baseline. Fit those samples, retaining a neutral zero
  // when the field spans both signs or uses an explicit diverging scale.
  const fixed=figure?.colorRange;
  const fit=fixed||figure?.fit&&!difference&&minimum<maximum&&(minimum>=0||maximum<=0);
  const limit = fixed?fixed[1]:fit ? maximum : metric === 'maxSimultaneous' ? Math.max(1, max) : roundedLimit(max / factor) * factor;
  const low = fixed?fixed[0]:fit ? minimum : difference || negative ? -limit : 0;
  const digits=fit?clamp(Math.ceil(Math.log10(Math.max(Math.abs(low),Math.abs(limit))/(limit-low)))+2,3,14):3;
  const colors = metric === 'deltaGapMs' ? [...diverging].reverse() : !fit && (difference || negative) ? diverging
    : ['longestGapMs', 'meanRevisitMs'].includes(metric) ? warm : teal;
  // Build a small color lookup once per run. Thousands of cells can then
  // pan without rebuilding color strings or a gradient for each rectangle.
  const stops = colors.map(color => parseInt(color.slice(1), 16));
  const ramp = Array.from({ length: 257 }, (_, i) => {
    const k = Math.min(i >> 6, 3), t = i / 64 - k;
    const channels = [16, 8, 0].map(shift => Math.round(((stops[k] >> shift) & 255) * (1 - t)
      + ((stops[k + 1] >> shift) & 255) * t));
    return 'rgb(' + channels.join(',') + ')';
  });
  return {
    colors, low, high: limit, valueOf, title: figure ? (figure.title.length>14?figure.title.slice(0,12)+'…':figure.title) : titles[metric], available, discrete: metric === 'maxSimultaneous',
    color(value) {
      if (!Number.isFinite(value)) return null;
      return ramp[Math.round(256 * clamp((value - low) / (limit - low), 0, 1))];
    },
    label(value, detailed = false) {
      if (!Number.isFinite(value)) return 'No data';
      const scaled = value / factor;
      const text = Number(scaled.toPrecision(Math.max(digits,detailed?4:3))).toString().replace('-', '−');
      return (difference && value > 0 ? '+' : '') + text + unit;
    },
  };
}

let basemap;
function loadMap() {
  function path(lines) {
    const result = new Path2D();
    for (const line of lines) for (let i = 0; i < line.length; i += 2) {
      const x = line[i] / 10000, y = -line[i + 1] / 10000;
      if (i && Math.abs(line[i] - line[i - 2]) <= 1800000) result.lineTo(x, y);
      else result.moveTo(x, y);
    }
    return result;
  }
  const get = name => fetch('/orbit-assets/earth-' + name + '.json').then(r => r.json());
  // The chart remains interactive, with graticule and legend, even when
  // individual reference layers are unavailable offline.
  return Promise.allSettled([chartDayRaster(), get('coastlines').then(path),
    get('boundaries').then(data => path(data.countries))]).then(results => results.map(r => r.value));
}

function missingPattern(ctx) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 7;
  const brush = tile.getContext('2d');
  brush.fillStyle = '#283444';
  brush.fillRect(0, 0, 7, 7);
  brush.strokeStyle = '#83909e';
  brush.moveTo(0, 7);
  brush.lineTo(7, 0);
  brush.stroke();
  return ctx.createPattern(tile, 'repeat');
}

function legend(ctx, w, h, scale, missing) {
  const small = w < 430, font = small ? 10 : 11;
  ctx.fillStyle = '#071220';
  ctx.fillRect(0, h, w, legendHeight);
  ctx.fillStyle = '#afcee22c';
  ctx.fillRect(0, h, w, 1);
  ctx.font = font + 'px Plex, monospace';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#e4eef8';
  ctx.fillText(scale.title, 10, h + 25);
  const x = 22 + ctx.measureText(scale.title).width, end = w - (small ? 76 : 88);
  if (!scale.available) {
    ctx.fillStyle = missing;
    ctx.fillRect(x, h + 16, end - x, 10);
    ctx.fillStyle = '#afbfcc';
    ctx.fillText('No data', end + 12, h + 24);
    return;
  }
  const gradient = ctx.createLinearGradient(x, 0, end, 0);
  if(scale.binary){
    gradient.addColorStop(.5,scale.colors[0]);
    gradient.addColorStop(.5,scale.colors.at(-1));
  }else scale.colors.forEach((color, i) => gradient.addColorStop(i / 4, color));
  ctx.fillStyle = gradient;
  ctx.fillRect(x, h + 10, end - x, 6);
  ctx.fillStyle = '#bfcedb';
  ctx.fillText(scale.label(scale.low), x, h + 32);
  ctx.textAlign = 'right';
  ctx.fillText(scale.label(scale.high), end, h + 32);
  if (end - x > (small ? 160 : 185) || scale.low < 0 && end - x > 118) {
    ctx.textAlign = 'center';
    const middle = (scale.low + scale.high) / 2;
    if (!scale.discrete || Number.isInteger(middle)) ctx.fillText(middle ? scale.label(middle) : '0', (x + end) / 2, h + 32);
  }
  ctx.fillStyle = missing;
  ctx.fillRect(end + 12, h + 15, 10, 10);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#afbfcc';
  ctx.fillText('No data', end + 26, h + 24);
}

export function createRegionMap(canvas, onPick, savedCamera, onCamera) {
  if(onCamera)savedCamera??={};
  let externalCamera=false;
  const ctx = canvas.getContext('2d');
  const background = document.createElement('canvas');
  const base = background.getContext('2d');
  const missing = missingPattern(base);
  const pointers = new Map(), events = new AbortController();
  const options = { signal: events.signal };
  let w, h, ratio, camera, fit, limits, data, scale, raster = [], frame, dirty, stamp;
  let hits = [], hover, choice, press, selected, grid, overview, image, imageDirty;
  const oldTouch = canvas.style.touchAction, oldCursor = canvas.style.cursor;
  const previous = ['tabindex', 'aria-label', 'title'].map(key => [key, canvas.getAttribute(key)]);
  const instructions = 'Drag to pan, scroll or pinch to zoom. Arrows explore samples, Enter selects, Home resets.';
  canvas.style.touchAction = 'none';
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Study results. ' + instructions);
  const button = (point) => point && point.x >= w - 38 && point.x <= w - 8 && point.y >= 8 && point.y < 95
    ? Math.floor((point.y - 8) / 29) : -1;
  function schedule(changed = true) {
    if (events.signal.aborted || !data) return;
    dirty ||= changed;
    frame ??= requestAnimationFrame(paint);
  }
  function clampCamera() {
    const half = Math.max(0, 90 - h / (2 * camera.k));
    camera.lat = clamp(camera.lat, -half, half);
    camera.lon = wrap(camera.lon + 180) - 180;
  }
  function reset() {
    hover = null;
    camera = null;
    if(savedCamera)delete savedCamera.k;
    schedule();
  }
  function resize() {
    const width = canvas.clientWidth, height = canvas.clientHeight - legendHeight;
    if (!width || height < 1) return false;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (width !== w || height !== h || ratio !== dpr) {
      w = width; h = height; ratio = dpr;
      canvas.width = background.width = Math.round(w * ratio);
      canvas.height = background.height = Math.round((h + legendHeight) * ratio);
      const minimum = Math.min(w / 360, h / 180);
      limits = { minimum, maximum: Math.max(4096, minimum * 8192) };
      camera = null;
      dirty = true;
    }
    if (!camera) {
      const k = Math.min((w - 86) / (fit.width || (fit.height ? 1e-6 : 4)), (h - 36) / (fit.height || (fit.width ? 1e-6 : 4)));
      camera = savedCamera?.k>0&&[savedCamera.k,savedCamera.lat,savedCamera.lon].every(Number.isFinite)
        ?{lon:savedCamera.lon,lat:savedCamera.lat,k:clamp(savedCamera.k,limits.minimum,limits.maximum)}
        :{ lon: fit.longitude, lat: fit.latitude, k: clamp(k, limits.minimum, limits.maximum) };
      clampCamera();
    }
    return true;
  }
  function redraw() {
    hits = [];
    const { k, lat, lon } = camera;
    const X = value => w / 2 + (value - lon) * k;
    const Y = value => h / 2 + (lat - value) * k;
    const [photo, coast, countries] = raster;
    base.setTransform(ratio, 0, 0, ratio, 0, 0);
    base.fillStyle = '#060e1a';
    base.fillRect(0, 0, w, h);
    base.save();
    base.beginPath();
    base.rect((w - 360 * k) / 2, Y(90), 360 * k, 180 * k);
    base.clip();
    base.fillStyle = '#0a2239';
    base.fillRect(0, 0, w, h);
    const origins = [-360, 0, 360].filter(lon => X(lon + 180) > 0 && X(lon - 180) < w);
    if (photo) {
      base.globalAlpha = .43;
      for (const origin of origins) drawDayRaster(base,photo,X(origin - 180),Y(90),k*360,k*180);
      base.globalAlpha = 1;
    }
    const step = [90, 60, 30, 15, 10, 5, 2, 1, .5, .25, .1, .05, .02, .01].find(n => n * k < 90) ?? .01;
    base.beginPath();
    for (let x = X(Math.floor((lon - w / 2 / k) / step) * step); x < w; x += step * k) {
      base.moveTo(x, 0); base.lineTo(x, h);
    }
    for (let y = Y(Math.ceil((lat + h / 2 / k) / step) * step); y < h; y += step * k) {
      base.moveTo(0, y); base.lineTo(w, y);
    }
    base.strokeStyle = '#a3dcff26';
    base.lineWidth = .7;
    base.stroke();
    overview = grid && Math.max(grid.dx, grid.dy) * k <= 6;
    if (overview) {
      if (imageDirty) {
        image = gridImage(grid, data.cells, scale, image);
        imageDirty = false;
      }
      base.imageSmoothingEnabled = false;
      base.globalAlpha = .82;
      for (const origin of origins) base.drawImage(image, X(origin - 180), Y(90), k * 360, k * 180);
      base.imageSmoothingEnabled = true;
    }
    function paintCell(entry) {
      const span = extent(entry), width = span * k;
      const left = X(near(entry.west + span / 2, lon)) - width / 2;
      const y = Y(entry.north), height = Y(entry.south) - y;
      if (y > h || y + height < 0) return;
      for (const x of [left, left - 360 * k, left + 360 * k]) {
        if (x >= w || x + width < 0) continue;
        hits.push({ x, y, width, height, entry });
        const gap = data.cellEdges!==false&&Math.min(width, height)>12 ? .5 : 0;
        base.globalAlpha = .82;
        base.fillStyle = scale.color(scale.valueOf(entry)) ?? missing;
        if(!gap&&width*ratio>=1&&height*ratio>=1){
          // A fractional pixel shared by two translucent cells otherwise
          // exposes the basemap in a dark seam. Round shared edges once.
          const x0=Math.round(x*ratio),y0=Math.round(y*ratio);
          base.fillRect(x0/ratio,y0/ratio,(Math.round((x+width)*ratio)-x0)/ratio,(Math.round((y+height)*ratio)-y0)/ratio);
        }else base.fillRect(x + gap, y + gap, width - 2 * gap, height - 2 * gap);
      }
    }
    if (!overview && grid) {
      // At close range only visit the cells that intersect the viewport.
      const r0 = Math.max(0, Math.floor((90 + lat - h / (2*k)) / grid.dy));
      const r1 = Math.min(grid.rows, Math.ceil((90 + lat + h / (2*k)) / grid.dy));
      for (const origin of origins) {
        const c0 = Math.max(0, Math.floor((180 + lon - origin - w / (2*k)) / grid.dx));
        const c1 = Math.min(grid.cols, Math.ceil((180 + lon - origin + w / (2*k)) / grid.dx));
        for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) paintCell(data.cells[r * grid.cols + c]);
      }
    } else if (!overview) for (const entry of data.cells ?? []) paintCell(entry);
    base.globalAlpha = 1;
    for (const origin of origins) {
      base.save();
      base.translate(X(origin), Y(0)); base.scale(k, k);
      for (const [path, color] of [[coast, '#c9e9f595'], [countries, '#f2edd3a5']]) {
        if (!path) continue;
        base.lineWidth = .85 / k;
        base.strokeStyle = color;
        base.stroke(path);
      }
      base.restore();
    }
    if (data.polygon?.length) {
      base.beginPath();
      for (const shift of [-360, 0, 360]) {
        let last = lon + shift;
        for (let i = 0; i <= data.polygon.length; i++) {
          const [x, y] = data.polygon[i % data.polygon.length];
          last = near(x, last);
          if (i) base.lineTo(X(last), Y(y));
          else base.moveTo(X(last), Y(y));
        }
      }
      base.strokeStyle = '#061524bf'; base.lineWidth = 3; base.stroke();
      base.strokeStyle = '#ffe4af'; base.lineWidth = 1.25; base.stroke();
    }
    const labels = [];
    // Geographic context only. These markers never affect bounds, values,
    // the color scale or which grid center is selected under the cursor.
    for(const point of data.landmarks??[]){
      const x=X(near(point.longitude,lon)),y=Y(point.latitude);
      if(x<0||x>w||y<0||y>h)continue;
      base.beginPath();base.arc(x,y,4,0,Math.PI*2);
      base.lineWidth=3;base.strokeStyle='#051322';base.stroke();
      base.fillStyle='#fff4ce';base.fill();
      if(!point.label||labels.length>=80)continue;
      base.font='500 11px "IBM Plex Mono",monospace';
      const name=point.label.length>24?point.label.slice(0,23)+'…':point.label;
      const span=base.measureText(name).width+14;
      const start=x+span+8<w-40?x+8:x-span-8,end=start+span;
      if(start<1||end>w-4||y<11||y>h-11||labels.some(p=>p.end>start&&p.x<end&&Math.abs(p.y-y)<22))continue;
      labels.push({x:start,y,end});
      base.fillStyle='#031324ed';base.beginPath();base.roundRect(start,y-10,span,20,4);base.fill();
      base.fillStyle='#ffedc5';base.textAlign='left';base.fillText(name,start+7,y+4);
    }
    for (const entry of data.targets ?? []) {
      const x = X(near(entry.longitude, lon)), y = Y(entry.latitude);
      if (x < -8 || x > w + 8 || y < -8 || y > h + 8) continue;
      hits.push({ x, y, entry });
      base.beginPath(); base.arc(x, y, 5.25, 0, Math.PI * 2);
      base.lineWidth = 4; base.strokeStyle = '#020e1f'; base.stroke();
      base.fillStyle = scale.color(scale.valueOf(entry)) ?? missing; base.fill();
      base.lineWidth = 1; base.strokeStyle = '#e8f5ff'; base.stroke();
      base.font = '10px Plex, monospace';
      const text = entry.label ?? '';
      const end = x + 16 + base.measureText(text).width;
      if (!text || end > w - 38 || labels.some(p => p.end > x && p.x < end && Math.abs(p.y - y) < 19)) continue;
      labels.push({ x, y, end });
      base.fillStyle = '#041325da'; base.fillRect(x + 8, y - 9, end - x - 8, 17);
      base.textAlign = 'left'; base.fillStyle = '#eef4fe'; base.fillText(text, x + 12, y + 3);
    }
    base.restore();
    legend(base, w, h, scale, missing);
    dirty = false;
  }
  function indexedMarker(entry) {
    if (!overview || !entry || grid.at(entry.longitude, entry.latitude) !== entry) return;
    const { lon, lat, k } = camera;
    const width = grid.dx * k, height = grid.dy * k;
    const x = w / 2 + (near(entry.longitude, lon) - lon) * k - width / 2;
    const y = h / 2 + (lat - entry.north) * k;
    if (x < w && x + width >= 0 && y < h && y + height >= 0) return { x, y, width, height, entry };
  }
  function hit(point) {
    if (!point || point.y >= h || button(point) >= 0 || Math.abs(point.x - w / 2) > 180 * camera.k) return;
    let best, distance = point.touch ? 16 : 10;
    for (let i = hits.length - 1; i >= 0; i--) {
      const marker = hits[i], dx = point.x - marker.x, dy = point.y - marker.y;
      if (marker.width != null) {
        if (best) break;
        if (dx >= 0 && dx <= marker.width && dy >= 0 && dy <= marker.height) return marker;
      } else if (Math.hypot(dx, dy) < distance) {
        distance = Math.hypot(dx, dy);
        best = marker;
      }
    }
    if (best || !overview) return best;
    return indexedMarker(grid.at(camera.lon + (point.x - w / 2) / camera.k,
      camera.lat - (point.y - h / 2) / camera.k));
  }
  function highlight(marker, color) {
    const { x, y, width, height } = marker;
    ctx.beginPath();
    if (width != null) ctx.rect(x, y, width, height);
    else ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.strokeStyle = '#06101c'; ctx.lineWidth = 4; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = 1.8; ctx.stroke();
  }
  function paint() {
    frame = undefined;
    if (!resize()) return;
    if(savedCamera){
      const changed=camera.k!==savedCamera.k||camera.lon!==savedCamera.lon||camera.lat!==savedCamera.lat;
      Object.assign(savedCamera,camera);
      if(changed&&!externalCamera)onCamera?.({...camera});
      externalCamera=false;
    }
    if (dirty) redraw();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(background, 0, 0);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
    const candidate = choice ? indexedMarker(choice) ?? hits.find(item => item.entry === choice) : hit(hover);
    if (selected) {
      const direct = indexedMarker(selected);
      if (direct) highlight(direct, '#ffdb90');
      else for (const marker of hits) if (marker.entry === selected) highlight(marker, '#ffdb90');
    }
    if (candidate) {
      if (candidate.entry !== selected) highlight(candidate, '#f5ffff');
      const { entry } = candidate;
      const first = entry.label ?? 'Sample', second = scale.title + '  ' + scale.label(scale.valueOf(entry), true);
      ctx.font = '11px Plex, monospace'; ctx.textAlign = 'left';
      const width = Math.min(w - 58, 20 + Math.max(ctx.measureText(first).width, ctx.measureText(second).width));
      const x = clamp((hover?.x ?? candidate.x) + 12, 6, w - width - 44);
      const cy = hover?.y ?? candidate.y, y = cy < 60 ? cy + 12 : cy - 54;
      ctx.fillStyle = '#03101ef5'; ctx.fillRect(x, y, width, 43);
      ctx.fillStyle = '#f5f4ea'; ctx.fillText(first, x + 10, y + 16, width - 20);
      ctx.fillStyle = '#93e9ed'; ctx.fillText(second, x + 10, y + 33, width - 20);
    }
    canvas.style.cursor = pointers.size ? 'grabbing' : candidate || button(hover) >= 0 ? 'pointer' : 'grab';
    for (let i = 0; i < 3; i++) {
      const x = w - 38, y = 8 + i * 29;
      ctx.fillStyle = button(hover) === i ? '#244359' : '#071625e8';
      ctx.fillRect(x, y, 30, 29);
      ctx.strokeStyle = '#a5c5d844'; ctx.lineWidth = 1; ctx.strokeRect(x + .5, y + .5, 29, 29);
      ctx.strokeStyle = '#eff2e5'; ctx.lineWidth = 1.35;
      ctx.beginPath();
      if (i < 2) {
        ctx.moveTo(x + 9, y + 15); ctx.lineTo(x + 21, y + 15);
        if (!i) { ctx.moveTo(x + 15, y + 9); ctx.lineTo(x + 15, y + 21); }
      } else for (const u of [-1, 1]) for (const v of [-1, 1]) {
        ctx.moveTo(x + 15 + 6 * u, y + 15 + 2 * v);
        ctx.lineTo(x + 15 + 6 * u, y + 15 + 6 * v);
        ctx.lineTo(x + 15 + 2 * u, y + 15 + 6 * v);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function move(factor, x = w / 2, y = h / 2, dx = 0, dy = 0) {
    const k = clamp(camera.k * factor, limits.minimum, limits.maximum);
    camera.lon += (x - w / 2) / camera.k - (x + dx - w / 2) / k;
    camera.lat -= (y - h / 2) / camera.k - (y + dy - h / 2) / k;
    camera.k = k;
    clampCamera();
    hover = choice = null;
    schedule();
  }
  function local(event) {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top, touch: event.pointerType === 'touch' };
  }
  function pick(entry) {
    selected = entry;
    canvas.setAttribute('aria-label', (entry.label ?? 'Sample') + ', ' + scale.title + ' ' + scale.label(scale.valueOf(entry), true) + '. ' + instructions);
    schedule(false);
    onPick(entry);
  }
  canvas.addEventListener('pointerdown', event => {
    if (!camera || event.button || pointers.size >= 2) return;
    const point = local(event);
    if (point.y > h) return;
    press = pointers.size ? null : point;
    pointers.set(event.pointerId, point);
    canvas.setPointerCapture(event.pointerId);
  }, options);
  canvas.addEventListener('pointermove', event => {
    if (!camera) return;
    const point = local(event), prior = pointers.get(event.pointerId);
    if (!prior) {
      choice = null;
      hover = point;
      schedule(false);
      return;
    }
    if (press && Math.hypot(press.x - point.x, press.y - point.y) < 5) return;
    press = null;
    const dx = point.x - prior.x, dy = point.y - prior.y;
    if (pointers.size === 2) {
      const other = [...pointers.values()].find(value => value !== prior);
      const distance = p => Math.max(8, Math.hypot(p.x - other.x, p.y - other.y));
      move(distance(point) / distance(prior), (prior.x + other.x) / 2, (prior.y + other.y) / 2, dx / 2, dy / 2);
    } else move(1, prior.x, prior.y, dx, dy);
    pointers.set(event.pointerId, point);
  }, options);
  function release(event) { press = null; pointers.delete(event.pointerId); schedule(false); }
  canvas.addEventListener('pointerup', event => {
    const tap = press && pointers.has(event.pointerId);
    release(event);
    if (!tap || !camera) return;
    const point = local(event), action = button(point);
    if (action === 2) reset();
    else if (action >= 0) move(action ? 1 / 1.6 : 1.6);
    else {
      const marker = hit(point);
      if (marker) pick(marker.entry);
    }
  }, options);
  canvas.addEventListener('pointercancel', release, options);
  canvas.addEventListener('lostpointercapture', release, options);
  canvas.addEventListener('pointerleave', () => { hover = null; schedule(false); }, options);
  canvas.addEventListener('wheel', event => {
    if (!camera) return;
    event.preventDefault(); event.stopPropagation();
    const { x, y } = local(event);
    move(Math.exp(clamp(-event.deltaY * (event.deltaMode ? .05 : .002), -.6, .6)), x, y);
  }, { ...options, passive: false });
  canvas.addEventListener('keydown', event => {
    if (!camera || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Home') reset();
    else if (['+', '=', '-'].includes(event.key)) move(event.key === '-' ? 1 / 1.6 : 1.6);
    else if (event.key.startsWith('Arrow')) {
      const current = indexedMarker(choice ?? selected) ?? hits.find(item => item.entry === (choice ?? selected));
      const east = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      const south = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      let best = Infinity;
      if (overview) {
        const next = current ? grid.at(current.entry.longitude + east * grid.dx, current.entry.latitude - south * grid.dy)
          : grid.at(camera.lon, camera.lat);
        if (indexedMarker(next)) {
          best = current ? (east ? grid.dx : grid.dy) * camera.k : 0;
          choice = next;
        }
      }
      for (const marker of hits) {
        const dx = marker.x - (current?.x ?? w / 2), dy = marker.y - (current?.y ?? h / 2);
        if (current && dx * east + dy * south <= 0) continue;
        const distance = Math.hypot(dx, dy) + 3 * Math.abs(dx * south - dy * east);
        if (distance < best) { best = distance; choice = marker.entry; }
      }
      hover = null;
      schedule(false);
    } else if ((event.key === 'Enter' || event.key === ' ') && choice) pick(choice);
    else return;
    event.preventDefault(); event.stopPropagation();
  }, options);
  const observer = new ResizeObserver(() => schedule());
  observer.observe(canvas);
  (basemap ??= loadMap()).then(layers => { raster = layers; schedule(); });
  return {
    draw(input, initialScale) {
      data = input;
      const cells = input.cells ?? [], targets = input.targets ?? [];
      const entries = !targets.length ? cells : !cells.length ? targets : cells.concat(targets);
      grid = cells.length >= 8192 ? globalGridIndex(cells) : null;
      imageDirty = true;
      scale = initialScale??regionScale(input.metric, entries, input.figure);
      fit = grid ? {longitude:0,latitude:0,width:360,height:180} : regionBounds(input);
      const key = [fit.longitude, fit.latitude, fit.width, fit.height, entries.length].join('/');
      if (key !== stamp) { camera = null; stamp = key; }
      if (selected) selected = entries.find(p => p.latitude === selected.latitude && p.longitude === selected.longitude && p.label === selected.label);
      hover = choice = null;
      schedule();
    },
    // Existing cell objects with new values. Keep pointer focus, keyboard
    // choice, selected station and map projection through timeline movement.
    recolor(next) {
      scale=next;
      imageDirty=true;
      if(selected)canvas.setAttribute('aria-label',(selected.label??'Sample')+', '+scale.title+' '+scale.label(scale.valueOf(selected),true)+'. '+instructions);
      schedule();
    },
    context(landmarks,cellEdges){
      if(!data)return;
      data={...data,landmarks,cellEdges};
      schedule();
    },
    setCamera(pose){
      if(!pose||![pose.lon,pose.lat,pose.k].every(Number.isFinite)||pose.k<=0)return;
      savedCamera??={};
      Object.assign(savedCamera,{lon:pose.lon,lat:pose.lat,k:pose.k});
      camera=null;externalCamera=true;schedule();
    },
    select(entry) { selected = entry; schedule(false); },
    inspect(entry) {
      if (!entry || !resize()) return;
      camera.lon = entry.longitude;camera.lat = entry.latitude;
      const span = Math.min(extent(entry),entry.north-entry.south);
      if (span > 0) camera.k = Math.min(limits.maximum, Math.max(camera.k, 15 / span));
      clampCamera();hover = choice = null;
      pick(entry);schedule();
    },
    reset,
    destroy() {
      observer.disconnect();
      events.abort();
      cancelAnimationFrame(frame);
      if (image) image.width=image.height=1;
      background.width = background.height = 1;
      canvas.style.cursor = oldCursor;
      canvas.style.touchAction = oldTouch;
      for (const [key, value] of previous) value == null ? canvas.removeAttribute(key) : canvas.setAttribute(key, value);
    },
  };
}
