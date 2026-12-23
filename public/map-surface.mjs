import { CLOUD_CYCLE_HOURS } from './orbit-imagery.mjs';
import { directTiles, loadTile, tileImage, tilePresent } from './earth-tiles.mjs';

// The map and the flight use the same equirectangular grid. The only
// additional imagery requested is visible terrain and lights in Follow.
const TAU = Math.PI * 2;
const DETAIL_COLUMNS = 20; // GIBS zoom 4, 512 pixels per tile
const clamp = value => Math.max(0, Math.min(1, value));

export function visibleTiles(view, columns) {
  const { left, top, width, w, h } = view;
  const size = width / columns;
  const tiles = [];
  for (let y = Math.max(0, Math.floor(-top / size)); y < Math.min(columns / 2, Math.ceil((h - top) / size)); y++) {
    for (let x = Math.floor(-left / size); x < Math.ceil((w - left) / size); x++) {
      const col = (x + columns) % columns;
      tiles.push({ x: col, y, key: y * columns + col, left: left + x * size, top: top + y * size, size });
    }
  }
  return tiles;
}

function drawTile(ctx, image, tile, scale) {
  // Snap shared edges to the same physical pixel, including at the date line.
  const x = Math.round(tile.left * scale), y = Math.round(tile.top * scale);
  const w = Math.round((tile.left + tile.size) * scale) - x;
  const h = Math.round((tile.top + tile.size) * scale) - y;
  ctx.drawImage(image, x, y, w, h);
}

// The 2D map uses the globe's south-first motion vectors. Trace the same
// midpoint paths on the small velocity grid, then interpolate per map tile.
export function cloudOffsets(flow, minutes, fraction, phase = 0, shifts = new Float32Array(360 * 180 * 2)) {
  for (let i = 0; i < flow.length; i += 4) {
    const hours = clamp((minutes + flow[i + 2]) / 60) * fraction + phase;
    const x = (i >> 2) % 360, y = Math.floor(i / 1440);
    let dx = 0, dy = 0;
    for (let step = 0; step < 4; step++) {
      const dt = Math.min(1, hours - step);
      if (step && dt <= 0) break;
      const vx = step ? rate(x - dx, y - dy, 0) : (flow[i] - 128) / 16;
      const vy = step ? rate(x - dx, y - dy, 1) : (flow[i + 1] - 128) / 16;
      const mx = x - dx - vx * dt / 2, my = y - dy - vy * dt / 2;
      dx += rate(mx, my, 0) * dt;
      dy += rate(mx, my, 1) * dt;
    }
    shifts[i >> 1] = dx;
    shifts[(i >> 1) + 1] = dy;
  }
  return shifts;

  function rate(x, y, c) {
    y = Math.max(0, Math.min(179, y));
    const x0 = (Math.floor(x) + 360) % 360, x1 = (x0 + 1) % 360;
    const a = Math.floor(y) * 1440, b = Math.min(a + 1440, 179 * 1440);
    const fx = x - Math.floor(x), fy = y - Math.floor(y);
    const v0 = (1 - fx) * flow[a + x0 * 4 + c] + fx * flow[a + x1 * 4 + c];
    const v1 = (1 - fx) * flow[b + x0 * 4 + c] + fx * flow[b + x1 * 4 + c];
    return (v0 * (1 - fy) + v1 * fy - 128) / 16;
  }
}

// DataTextures in the 3D scene store the south pole first. Read only the
// visible portion, averaging four samples when reducing a dense cloud field.
export function sampleChannel(texture, tile, columns, size, shifts) {
  const pixels = new Uint8Array(size * size);
  const step = texture.width / (columns * size);
  const offset = step >= 2 ? step / 4 : 0;
  const x0 = tile.x * size * step;
  const y0 = tile.y * size * step;
  const { width, height, data } = texture;
  if (shifts) {
    const degrees = 360 / (columns * size);
    const scale = width / 360;
    for (let row = 0, i = 0; row < size; row++) {
      const y = Math.max(0, 179.5 - (tile.y * size + row + 0.5) * degrees);
      const a = Math.floor(y) * 720, b = Math.min(a + 720, 179 * 720);
      const fy = y - Math.floor(y);
      for (let col = 0; col < size; col++, i++) {
        const x = (tile.x * size + col + 0.5) * degrees - 0.5;
        const l = (Math.floor(x) + 360) % 360 * 2, r = (l + 2) % 720;
        const fx = x - Math.floor(x);
        const dx = (shifts[a+l]*(1-fx) + shifts[a+r]*fx)*(1-fy) + (shifts[b+l]*(1-fx) + shifts[b+r]*fx)*fy;
        const dy = (shifts[a+l+1]*(1-fx) + shifts[a+r+1]*fx)*(1-fy) + (shifts[b+l+1]*(1-fx) + shifts[b+r+1]*fx)*fy;
        const u = x0 + (col + 0.5) * step - 0.5 - dx * scale;
        const v = Math.max(0, Math.min(height - 1, height - y0 - (row + 0.5) * step - 0.5 - dy * scale));
        const left = (Math.floor(u) + width) % width, right = (left + 1) % width;
        const low = Math.floor(v) * width, high = Math.min(low + width, (height - 1) * width);
        const tx = u - Math.floor(u), ty = v - Math.floor(v);
        pixels[i] = Math.round((data[low+left]*(1-tx) + data[low+right]*tx)*(1-ty)
          + (data[high+left]*(1-tx) + data[high+right]*tx)*ty);
      }
    }
    return pixels;
  }
  if (step < 2 && step !== 1) {
    // Filter the overview and magnified fallback between pixel centers.
    // Interpolate across the date line, clamping at each pole.
    for (let row = 0, i = 0; row < size; row++) {
      const y = Math.max(0, Math.min(height - 1, y0 + (row + 0.5) * step - 0.5));
      const a = (height - 1 - Math.floor(y)) * width;
      const b = Math.max(0, a - width);
      const fy = y - Math.floor(y);
      for (let col = 0; col < size; col++, i++) {
        const x = x0 + (col + 0.5) * step - 0.5;
        const l = (Math.floor(x) + width) % width, r = (l + 1) % width;
        const fx = x - Math.floor(x);
        pixels[i] = Math.round((data[a + l] * (1 - fx) + data[a + r] * fx) * (1 - fy)
          + (data[b + l] * (1 - fx) + data[b + r] * fx) * fy);
      }
    }
    return pixels;
  }
  for (let row = 0, i = 0; row < size; row++) {
    const y = y0 + (row + 0.5) * step;
    const a = (height - 1 - Math.floor(y - offset)) * width;
    const b = (height - 1 - Math.floor(y + offset)) * width;
    for (let col = 0; col < size; col++, i++) {
      const x = x0 + (col + 0.5) * step;
      const l = Math.floor(x - offset), r = Math.floor(x + offset);
      pixels[i] = (data[a + l] + data[a + r] + data[b + l] + data[b + r]) >> 2;
    }
  }
  return pixels;
}

function tilePhase(tile, columns, sun, minute) {
  const unit = TAU / columns;
  const center = Math.PI / 2 - (tile.y + 0.5) * unit;
  const mid = (tile.x + 0.5) * unit - Math.PI;
  const daylight = Math.sin(center) * sun.z + Math.cos(center) * (sun.x * Math.cos(mid) + sun.y * Math.sin(mid));
  const margin = unit / Math.SQRT2;
  return daylight > margin + 0.112 ? 'day' : daylight < -margin - 0.167 ? 'night' : minute;
}

// The map sees the column from above. Tabulate the globe's single-layer
// attenuation once for the 256 possible infrared proxy values.
const nightOpacity = new Float32Array(256);
const scattered = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const cloud = i / 255;
  const t = clamp((cloud ** 3 - 0.18) / 0.82);
  const thickness = 2.25 * t * t * (3 - 2 * t) + 0.12 * cloud;
  const depth = 3.4 * cloud ** 3 + 2.8 * thickness;
  const mask = clamp((cloud - 0.04) / 0.26);
  nightOpacity[i] = (1 - Math.exp(-depth)) * mask * mask * (3 - 2 * mask);
  scattered[i] = 0.52 / Math.sqrt(1 + 0.086 * depth * depth);
}

// Filter the global image before dividing it into tiles. This keeps the
// warm glow continuous at tile boundaries, even in Follow mode.
function cityOverview(cities) {
  const width = cities.width >> 1, height = cities.height >> 1;
  const data = new Uint8Array(width * height);
  for (let row = 0, i = 0; row < height; row++) {
    for (let x = 0, j = 2 * row * cities.width; x < width; x++, j += 2) {
      const k = j + cities.width;
      data[i++] = (cities.data[j] + cities.data[j + 1] + cities.data[k] + cities.data[k + 1]) >> 2;
    }
  }
  return { data, width, height };
}

// Only twilight tiles need repainting between imagery updates.
function shadeTile(entry, tile, columns, size, sun, phase, clouds, cities, lightTile, shifts, overview) {
  if (entry.phase === phase && entry.lightTile === lightTile) return entry.canvas;
  entry.phase = phase;
  if (entry.lightTile !== lightTile) {
    entry.lightTile = lightTile;
    entry.lights = lightTile;
  }
  if (phase === 'day' && !clouds) {
    entry.canvas = entry.ctx = entry.image = null;
    return null;
  }
  if (!entry.canvas) {
    const canvas = entry.canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    entry.ctx = canvas.getContext('2d');
    entry.image = entry.ctx.createImageData(size, size);
  }
  if (clouds && !entry.coverage) {
    entry.coverage = sampleChannel(clouds, tile, columns, size, shifts?.first);
    if (shifts?.blend > 0) {
      const other = sampleChannel(clouds, tile, columns, size, shifts.second);
      const { coverage } = entry;
      for (let i = 0; i < coverage.length; i++) {
        coverage[i] = Math.round(coverage[i] + shifts.blend * (other[i] - coverage[i]));
      }
    }
  }
  if (phase !== 'day') entry.lights ??= sampleChannel(cities, tile, columns, size);
  if (phase !== 'day' && overview) entry.halo ??= sampleChannel(overview, tile, columns, size);
  const unit = TAU / columns;
  const lon = tile.x * unit - Math.PI;
  const lat = Math.PI / 2 - tile.y * unit;
  const xDot = new Float32Array(size);
  for (let col = 0; col < size; col++) {
    const x = lon + unit * (col + 0.5) / size;
    xDot[col] = sun.x * Math.cos(x) + sun.y * Math.sin(x);
  }
  const { coverage, lights, image } = entry;
  const pixels = image.data;
  for (let row = 0, i = 0; row < size; row++) {
    const y = lat - unit * (row + 0.5) / size;
    const a = Math.cos(y), b = Math.sin(y) * sun.z;
    for (let col = 0; col < size; col++, i++) {
      const dusk = cities ? clamp(0.4 - 3.6 * (a * xDot[col] + b)) : 0;
      const dark = dusk * dusk * (3 - 2 * dusk);
      const index = coverage ? coverage[i] : 0;
      const cloud = index / 255;
      const daylightVeil = cloud * (0.32 + 0.36 * cloud);
      const veil = daylightVeil + dark * (nightOpacity[index] - daylightVeil);
      // Keep smaller towns visible after downsampling without clipping
      // the white centers of larger cities.
      const light = lights ? Math.sqrt(lights[i] / 255) : 0;
      const glow = light * (1.67 - 0.67 * light);
      const shade = dark * (0.69 + 0.23 * glow) * (1 - veil);
      const alpha = shade + veil;
      const k = i * 4;
      if (alpha === 0) {
        pixels[k + 3] = 0;
        continue;
      }
      const warm = index && entry.halo ? dark * scattered[index] * entry.halo[i] : 0;
      // Keep the observed weather structure visible even when the cloud
      // completely masks the ground.
      const tint = dark * (cloud * cloud - 0.75);
      pixels[k] = ((3 + glow * 252) * shade + (233 - 157 * dark + 52 * tint + warm) * veil) / alpha;
      pixels[k + 1] = ((9 + glow * (133 + 84 * light)) * shade + (243 - 145 * dark + 57 * tint + 0.48 * warm) * veil) / alpha;
      pixels[k + 2] = ((25 + glow * (48 + 106 * light)) * shade + (251 - 121 * dark + 63 * tint + 0.18 * warm) * veil) / alpha;
      pixels[k + 3] = alpha * 255;
    }
  }
  entry.ctx.putImageData(image, 0, 0);
  return entry.canvas;
}

export function createMapSurface(assets) {
  const overlays = new Map();
  const detail = new Map();
  let previousClouds, previousSize, previousColumns, previousNight, overview;
  let previousFlow, previousStep;
  const shifts = {};
  let pending = 0, dirty = false, scratch;
  const queue = [];

  // Share two download slots between both layers, leaving priority to 3D.
  function pump() {
    while (pending < 2 && queue.length) {
      const key = queue.shift();
      const request = { retryAt: Infinity };
      detail.set(key, request);
      pending++;
      function finish(image) {
        pending--;
        if (detail.get(key) === request) {
          if (image?.naturalWidth === 512 && image.naturalHeight === 512) {
            request.image = image;
            dirty = true;
          } else request.retryAt = performance.now() + 30000;
        }
        pump();
      }
      if (directTiles) {
        request.controller = new AbortController();
        loadTile(key, request.controller.signal).then(tileImage).then(finish, () => finish(null));
      } else {
        const image = new Image();
        image.decoding = 'async';
        image.onload = image.onerror = () => finish(image);
        image.src = '/orbit-tiles/' + key;
      }
    }
  }

  function lightPixels(request, size) {
    if (!request?.image) return;
    if (request.pixels?.length === size * size) return request.pixels;
    if (!scratch || scratch.canvas.width !== size) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      scratch = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
      scratch.imageSmoothingQuality = 'high';
    }
    // VIIRS uses transparency for dark areas. Downsample against black so
    // dim pixels retain their intensity, then cache a single channel.
    scratch.clearRect(0, 0, size, size);
    scratch.drawImage(request.image, 0, 0, size, size);
    const data = scratch.getImageData(0, 0, size, size).data;
    const pixels = new Uint8Array(size * size);
    for (let i = 0; i < pixels.length; i++) pixels[i] = data[4 * i];
    request.pixels = pixels;
    return pixels;
  }

  function draw(ctx, view, state, time, layers) {
    const { left, top, width, w } = view;
    const scale = ctx.canvas.width / w;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    // The GPU-ready bitmap starts at the south pole. Reflect its exact
    // destination rectangle for the north-up map, including pan offsets.
    const y = Math.round(top * scale), h = Math.round(width / 2 * scale);
    if (assets.southFirst) ctx.setTransform(1, 0, 0, -1, 0, 2 * y + h);
    for (let i = -1; i <= 1; i++) {
      if (left + i * width >= w || left + (i + 1) * width <= 0) continue;
      ctx.drawImage(assets.terrain, Math.round((left + i * width) * scale), y, Math.round(width * scale), h);
    }
    if (assets.southFirst) ctx.setTransform(1, 0, 0, 1, 0, 0);
    dirty = false;
    const clouds = layers.clouds ? assets.clouds : null;
    const cities = layers.night ? assets.cities : null;
    const close = width !== w;
    const columns = close ? DETAIL_COLUMNS : 8;
    const size = Math.min(close ? 512 : 320, 32 * Math.ceil(width * scale / (32 * columns)));
    const norm = Math.hypot(state.sun.x, state.sun.y, state.sun.z);
    const sun = { x: state.sun.x / norm, y: state.sun.y / norm, z: state.sun.z / norm };
    const minute = Math.floor(time / 60000);
    const tiles = visibleTiles(view, columns);
    const wanted = new Set();
    for (const tile of tiles) {
      tile.phase = cities ? tilePhase(tile, columns, sun, minute) : 'day';
      if (close && tile.phase !== 'day') {
        tile.nightKey = 'night/4/' + tile.y + '/' + tile.x;
        wanted.add(tile.nightKey);
      }
    }
    if (close && width * scale > assets.terrain.width) {
      for (const tile of tiles) {
        const key = 'day/4/' + tile.y + '/' + tile.x;
        wanted.add(key);
        const image = detail.get(key)?.image;
        if (image) drawTile(ctx, image, tile, scale);
      }
    }
    for (const [key, request] of detail) if (!wanted.has(key)) {
      request.controller?.abort();
      detail.delete(key);
    }
    queue.length = 0;
    for (const key of wanted) {
        if (tilePresent(key) && (!detail.has(key) || detail.get(key).retryAt <= performance.now())) queue.push(key);
    }
    pump();
    ctx.fillStyle = 'rgba(15,48,76,0.36)';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    if (previousSize !== size || previousColumns !== columns) overlays.clear();
    const flow = clouds && assets.flow;
    // Avoid rebuilding all visible overlays for subpixel motion on each tick.
    const clock = assets.cloudClock;
    const step = flow && [Math.round(clock.x * 2), Math.round(clock.y * 20), Math.round(clock.z * 120)].join('/');
    const moved = previousFlow !== flow || previousStep !== step;
    if (moved) {
      if (flow) {
        shifts.first = cloudOffsets(flow, clock.x, clock.y, clock.z, shifts.first);
        shifts.blend = clock.w;
        if (clock.w > 0) shifts.second = cloudOffsets(flow, clock.x, clock.y, clock.z - CLOUD_CYCLE_HOURS, shifts.second);
      }
      previousFlow = flow;
      previousStep = step;
    }
    if (moved || previousClouds !== clouds || previousNight !== layers.night) {
      for (const entry of overlays.values()) {
        entry.phase = null;
        if (moved || previousClouds !== clouds) entry.coverage = null;
      }
      previousClouds = clouds;
      previousNight = layers.night;
    }
    previousSize = size;
    previousColumns = columns;
    if (!clouds && !cities) {
      overlays.clear();
      return;
    }
    const active = new Set();
    for (const tile of tiles) {
      const entry = overlays.get(tile.key) ?? {};
      const pixels = lightPixels(detail.get(tile.nightKey), size);
      if (clouds && cities && tile.phase !== 'day') overview ??= cityOverview(cities);
      const image = shadeTile(entry, tile, columns, size, sun, tile.phase, clouds, cities, pixels, flow ? shifts : null,
        clouds && cities ? overview : null);
      if (image) drawTile(ctx, image, tile, scale);
      overlays.set(tile.key, entry);
      active.add(tile.key);
    }
    for (const key of overlays.keys()) if (!active.has(key)) overlays.delete(key);
  }
  return {
    draw,
    get dirty() { return dirty; },
    release() {
      queue.length = 0;
      for (const request of detail.values()) request.controller?.abort();
      detail.clear();
      overlays.clear();
      shifts.first = shifts.second = undefined;
      previousClouds = scratch = overview = null;
      previousFlow = undefined;
      dirty = false;
    },
  };
}
