import * as THREE from 'three';
import { cloudRegion } from './orbit-imagery.mjs';
import { releaseAssets } from './site-mode.mjs';
import { visibleTiles } from './map-surface.mjs';
import { directTiles, loadTile, tileBudget, tileImage, tilePresent } from './earth-tiles.mjs';

const TILE_PIXELS = 512;
const TILE_MIPS = 5;
// Up to 160 full-size slots plus 80 groups of four native land tiles.
const MAX_SLOTS = 480;
const MIN_ZOOM = 3;
const layers = [
  { name: 'day', minZoom: 4, maxZoom: 7, threshold: 290, weight: 0.84 },
  { name: 'night', minZoom: 4, maxZoom: 7, threshold: 220, weight: 1.0 },
  { name: 'surface', minZoom: 8, maxZoom: 13, threshold: 230, weight: 1.12 },
  { name: 'cloud', minZoom: 4, maxZoom: 6, threshold: 200, weight: 1.06 },
];
const widthAtZoom = (zoom, land = false) => land ? 2 ** (zoom + 1) : 10 * 2 ** (zoom - MIN_ZOOM);
const tilePixels = key => key.startsWith('surface/') ? 256 : TILE_PIXELS;
// Each z8 land address points to a 32x32 block of z13 cells. Only
// allocate blocks for regions with imagery in the atlas. A dense surface
// page table would cost 512 MiB and exceed many GPUs' texture limits.
const surface = layers[2];
const blockSide = 2 ** (surface.maxZoom - surface.minZoom);
const pageWidth = widthAtZoom(surface.minZoom, true);
const blocksAcross = pageWidth / blockSide;
let pageHeight = 0;
for (const layer of layers) {
  layer.width = widthAtZoom(layer.maxZoom, layer === surface);
  layer.top = pageHeight;
  pageHeight += (layer === surface ? pageWidth : layer.width) / 2;
}
const blockStart = pageHeight;
pageHeight += Math.ceil(MAX_SLOTS / blocksAcross) * blockSide;
const POLAR_RATIO = 6356.752 / 6378.137;

export const terrainSampling = /* glsl */ `
  uniform sampler2D detailAtlas;
  uniform sampler2D detailPages;
  uniform vec2 atlasGrid;
  uniform float landStart;
  uniform bool rideTerrain;
  uniform vec3 pageRegions[4];
  uniform vec4 tileFade[${MAX_SLOTS / 4}];

  // Resolve the page and the sub-tile coordinates from the same texel grid.
  // Normalized page reads can round across a boundary before fract() does.
  vec4 pageEntry(ivec2 cell, ivec3 region) {
    if (cell.y < 0 || cell.y >= region.y) return vec4(0.0);
    if (cell.x < 0) cell.x += region.x;
    if (cell.x >= region.x) cell.x -= region.x;
    if (region.x == ${surface.width}) {
      ivec2 root = cell / ${blockSide} + ivec2(0, region.z);
      ivec2 address = ivec2(texelFetch(detailPages, root, 0).rg * 255.0 + 0.5);
      int blockId = address.x + 256 * address.y - 1;
      if (blockId < 0) return vec4(0.0);
      ivec2 blockXY = ivec2(blockId % ${blocksAcross}, blockId / ${blocksAcross});
      cell = blockXY * ${blockSide} + cell % ${blockSide} + ivec2(0, ${blockStart});
    } else cell.y += region.z;
    // Zoom fits in four bits. The upper nibble carries the high page bit.
    vec4 entry = floor(texelFetch(detailPages, cell, 0) * 255.0 + 0.5);
    vec2 high = floor(entry.ga / 16.0);
    entry.rb += high * 256.0;
    entry.ga -= high * 16.0;
    return entry;
  }

  vec2 detailPage(ivec2 cell, ivec3 region) {
    return pageEntry(cell, region).rg;
  }

  vec2 atlasOffset(float page) {
    float slot = page - 1.0;
    vec2 quadrant = vec2(0.0);
    if (slot >= landStart) {
      float local = slot - landStart;
      quadrant = vec2(mod(local, 2.0), mod(floor(local * 0.5), 2.0)) * 0.5;
      slot = landStart + floor(local * 0.25);
    }
    return vec2(mod(slot, atlasGrid.x), floor(slot / atlasGrid.x)) + quadrant;
  }

  float pageOpacity(float page) {
    int index = max(int(page) - 1, 0);
    return page > 0.0 ? tileFade[index / 4][index % 4] : 0.0;
  }

  // Only the outer half texel of each mip needs filtering across slots.
  // Mirror the clamped sample onto the matching edge of the geographic
  // neighbor, including the diagonal at a four-way intersection.
  vec4 sampleDetail(vec2 offset, vec2 within, vec2 distancePx, vec3 neighbors, float scale, float mip) {
    float width = exp2(ceil(mip));
    float halfTexel = width * 0.5 / (512.0 * scale);
    vec2 at = clamp(within, vec2(halfTexel), vec2(1.0 - halfTexel));
    vec4 value = textureLod(detailAtlas, (offset + scale * at) / atlasGrid, mip);
    vec2 weight = max(vec2(0.0), 0.5 - distancePx / width);
    if (weight.x > 0.0 && neighbors.x > 0.0) {
      vec2 other = vec2(1.0 - at.x, at.y);
      value = mix(value, textureLod(detailAtlas, (atlasOffset(neighbors.x) + scale * other) / atlasGrid, mip), weight.x);
    }
    if (weight.y > 0.0 && neighbors.y > 0.0) {
      vec2 other = vec2(at.x, 1.0 - at.y);
      vec4 row = textureLod(detailAtlas, (atlasOffset(neighbors.y) + scale * other) / atlasGrid, mip);
      if (weight.x > 0.0 && neighbors.z > 0.0) {
        row = mix(row, textureLod(detailAtlas, (atlasOffset(neighbors.z) + scale * (1.0 - at)) / atlasGrid, mip), weight.x);
      }
      value = mix(value, row, weight.y);
    }
    return value;
  }

  vec4 tileDetail(vec2 uv, int layer, out vec3 lowpass) {
    vec2 northDown = vec2(fract(uv.x), clamp(1.0 - uv.y, 0.0, 0.999999));
    vec2 geographicDx = dFdx(northDown);
    vec2 geographicDy = dFdy(northDown);
    geographicDx.x -= round(geographicDx.x);
    geographicDy.x -= round(geographicDy.x);
    ivec3 region = ivec3(pageRegions[layer]);
    vec2 virtualXY = northDown * vec2(region.xy);
    ivec2 cell = ivec2(floor(virtualXY));
    vec4 entry = pageEntry(cell, region);
    vec2 page = entry.rg;
    lowpass = vec3(0.0);
    if (page.x == 0.0) return vec4(0.0);
    // Native land tiles occupy a 256px quadrant of a slot at each mip.
    float scale = layer == 2 ? 0.5 : 1.0;
    float pixels = 512.0 * scale;
    float span = float(region.x) / float(layer == 2 ? (2 << int(page.y)) : (10 << (int(page.y) - 3)));
    vec2 grid = vec2(region.xy) / span;
    vec2 within = fract(virtualXY / span);
    vec2 tileDx = geographicDx * grid;
    vec2 tileDy = geographicDy * grid;
    float lengthX = length(tileDx), lengthY = length(tileDy);
    vec2 majorAxis = lengthX > lengthY ? tileDx : tileDy;
    float major = max(lengthX, lengthY);
    float minor = min(lengthX, lengthY);
    // The two screen derivatives become nearly parallel on a banked horizon.
    // Use the footprint area to recover the narrow direction, keeping texture
    // detail across the slope while filtering along the long direction.
    bool oblique = layer < 3 && major > 2.0 / pixels;
    if (oblique) minor = abs(tileDx.x * tileDy.y - tileDx.y * tileDy.x) / major;
    float footprint = pixels * max(minor, major * (oblique ? 0.143 : 0.39));
    float mip = clamp(log2(max(1.0, footprint)) - 0.38, 0.0, ${TILE_MIPS - 1}.0);
    vec2 offset = atlasOffset(page.x);
    vec2 distancePx = min(within, 1.0 - within) * pixels;
    #ifdef ORBIT_STARTUP
      // The first interactive frames use the same atlas, locations, zoom
      // and mip chain, with just a center tap and a local average.
      vec4 quick = sampleDetail(offset, within, distancePx, vec3(0.), scale, mip);
      if (layer > 0) {
        vec4 mean = sampleDetail(offset, within, distancePx, vec3(0.), scale, min(4., mip + 3.));
        lowpass = mean.rgb;
        if (layer == 1) quick = vec4(sqrt(quick.r * quick.a), sqrt(mean.r * mean.a), 0., 1.);
      }
      quick.a *= pageOpacity(page.x) * (1.0 - smoothstep(17.0, 40.0, footprint));
      return quick;
    #else
    float spread = layer == 0 ? mip : min(mip + (layer == 1 ? 2.6 : 3.2), ${TILE_MIPS - 1}.0);
    float margin = layer >= 2 ? 12.0 : 0.5 * exp2(ceil(spread));
    if (rideTerrain && layer < 2) margin = 16.0;
    vec3 neighbors = vec3(0.0);
    float coverage = pageOpacity(page.x);
    if (min(distancePx.x, distancePx.y) < margin) {
      // Adjacent geographic tiles need not be adjacent in the atlas.
      // Feather only where a neighbor is missing or still fading in.
      ivec2 stepXY = ivec2(sign(within - 0.5));
      float join = 1.0;
      if (distancePx.x < margin) {
        vec2 next = detailPage(cell + ivec2(stepXY.x, 0), region);
        if (next.y == page.y) neighbors.x = next.x;
        float opacity = layer < 2 && next.y < page.y ? 0.0 : pageOpacity(next.x);
        join = mix(opacity, 1.0, smoothstep(0.0, margin, distancePx.x));
      }
      if (distancePx.y < margin) {
        vec2 next = detailPage(cell + ivec2(0, stepXY.y), region);
        if (next.y == page.y) neighbors.y = next.x;
        float opacity = layer < 2 && next.y < page.y ? 0.0 : pageOpacity(next.x);
        join = min(join, mix(opacity, 1.0, smoothstep(0.0, margin, distancePx.y)));
        if (distancePx.x < margin) {
          vec2 corner = detailPage(cell + stepXY, region);
          if (corner.y == page.y) neighbors.z = corner.x;
          join = min(join, mix(pageOpacity(corner.x), 1.0, smoothstep(0.0, margin, max(distancePx.x, distancePx.y))));
        }
      }
      if (layer >= 2 || (rideTerrain && page.y > 5.0)) coverage *= join;
    }
    vec4 value = sampleDetail(offset, within, distancePx, neighbors, scale, mip);
    if (major > max(minor * 1.8, 2.0 / pixels)) {
      float edge = exp2(ceil(mip)) * 0.5 / pixels;
      bool wide = oblique && major > max(minor * 3.0, 3.0 / pixels);
      bool grazing = wide && major > max(minor * 5.0, 5.0 / pixels);
      vec2 stepUV = majorAxis * (grazing ? 1.0 / 7.0 : wide ? 0.20 : 0.33);
      vec2 low = clamp(within - stepUV, vec2(edge), vec2(1.0 - edge));
      vec2 high = clamp(within + stepUV, vec2(edge), vec2(1.0 - edge));
      vec4 pair = textureLod(detailAtlas, (offset + scale * low) / atlasGrid, mip)
        + textureLod(detailAtlas, (offset + scale * high) / atlasGrid, mip);
      if (wide) {
        low = clamp(within - 2.0 * stepUV, vec2(edge), vec2(1.0 - edge));
        high = clamp(within + 2.0 * stepUV, vec2(edge), vec2(1.0 - edge));
        value += pair + textureLod(detailAtlas, (offset + scale * low) / atlasGrid, mip)
          + textureLod(detailAtlas, (offset + scale * high) / atlasGrid, mip);
        if (grazing) {
          low = clamp(within - 3.0 * stepUV, vec2(edge), vec2(1.0 - edge));
          high = clamp(within + 3.0 * stepUV, vec2(edge), vec2(1.0 - edge));
          value += textureLod(detailAtlas, (offset + scale * low) / atlasGrid, mip)
            + textureLod(detailAtlas, (offset + scale * high) / atlasGrid, mip);
        }
        value *= grazing ? 1.0 / 7.0 : 0.20;
      } else value = value * 0.50 + pair * 0.25;
    }
    if (layer >= 1) {
      vec4 mean = sampleDetail(offset, within, distancePx, neighbors, scale, spread);
      lowpass = mean.rgb;
      if (layer == 1) {
        // VIIRS alpha encodes emitted light. A transparent pixel is dark,
        // so only the page fade should reveal the coarse globe underneath.
        value = vec4(sqrt(max(0.0, value.r * value.a)), sqrt(max(0.0, mean.r * mean.a)), 0.0, 1.0);
      }
    }
    // Crossfade refinements against the resident overview instead of briefly
    // exposing the coarse world texture as every new tile arrives.
    if (coverage < 1.0) {
      vec2 parent = entry.ba;
      if (parent.x > 0.0) {
        float factor = exp2(parent.y - page.y);
        vec2 local = fract(virtualXY * factor / span);
        vec2 border = min(local, 1.0 - local) * pixels;
        float lod = max(0.0, mip + parent.y - page.y);
        vec2 slot = atlasOffset(parent.x);
        vec4 coarse = sampleDetail(slot, local, border, vec3(0.0), scale, lod);
        float combined = coverage + (1.0 - coverage) * pageOpacity(parent.x);
        float fraction = coverage / max(0.0001, combined);
        if (layer == 1) {
          vec4 halo = sampleDetail(slot, local, border, vec3(0.0), scale, min(4.0, lod + 2.6));
          coarse = vec4(sqrt(coarse.r * coarse.a), sqrt(halo.r * halo.a), 0.0, 1.0);
        } else if (layer >= 2) {
          vec3 mean = sampleDetail(slot, local, border, vec3(0.0), scale, min(4.0, lod + 3.2)).rgb;
          lowpass = mix(mean, lowpass, fraction);
        }
        value = mix(coarse, value, fraction);
        coverage = combined;
      }
    }
    value.a *= (1.0 - smoothstep(17.0, 40.0, footprint)) * coverage;
    return value;
    #endif
  }

  vec4 tileDetail(vec2 uv, int layer) {
    vec3 unused;
    return tileDetail(uv, layer, unused);
  }
`;

function makeTile(zoom, x, y, land = false) {
  const columns = widthAtZoom(zoom, land);
  const angle = Math.PI * 2 / columns;
  const longitude = -Math.PI + (x + 0.5) * angle;
  const latitude = Math.PI * 0.5 - (y + 0.5) * angle;
  const normal = new THREE.Vector3(Math.cos(latitude) * Math.cos(longitude), Math.sin(latitude), -Math.cos(latitude) * Math.sin(longitude));
  // Invert globeNormal() exactly. At z13 the difference between geodetic
  // and parametric latitude can put the tile center several pages away.
  const center = normal.clone();
  center.y *= POLAR_RATIO ** 2;
  center.divideScalar(Math.sqrt(center.dot(normal)));
  const radius = angle * Math.hypot(1, Math.cos(latitude)) * 0.54;
  return { key: `${zoom}/${y}/${x}`, zoom, x, y, columns, latitude, longitude, normal, bounds: new THREE.Sphere(center, radius) };
}

export function peakLight(lights, x, y, columns) {
  const span = lights.width / columns;
  const left = Math.floor(x * span), right = Math.ceil((x + 1) * span);
  const top = Math.floor(y * span), bottom = Math.ceil((y + 1) * span);
  let peak = 0;
  for (let row = top; row < bottom; row++) {
    const offset = (lights.height - 1 - row) * lights.width;
    for (let col = left; col < right; col++) peak = Math.max(peak, lights.data[offset + col]);
  }
  return peak;
}

// A chunk may end anywhere, even in the middle of a header. Deliver each
// image independently so a distant cache miss never delays a ready neighbor.
export async function readTileStream(body, count, receive) {
  const header = new Uint8Array(5);
  const view = new DataView(header.buffer);
  const seen = new Set();
  let cursor = 0, length = 0, parts = [];
  const reader = body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      let at = 0;
      while (at < value.length) {
        if (cursor < 5) {
          const bytes = Math.min(5 - cursor, value.length - at);
          header.set(value.subarray(at, at + bytes), cursor);
          cursor += bytes;
          at += bytes;
          if (cursor < 5) continue;
          length = view.getUint32(1);
          if (header[0] >= count || seen.has(header[0]) || length > 2 * 1024 * 1024) throw Error('Invalid tile frame');
        }
        const bytes = Math.min(length, value.length - at);
        if (bytes) parts.push(value.subarray(at, at + bytes));
        length -= bytes;
        at += bytes;
        if (!length) {
          seen.add(header[0]);
          receive(header[0], parts.length ? new Blob(parts) : null);
          cursor = 0;
          parts = [];
        }
      }
    }
    if (cursor || seen.size !== count) throw Error('Incomplete tile stream');
  } finally { reader.releaseLock(); }
}

export function createTerrain(renderer, smallScreen, waterMap, lights, reduced=false) {
  const capacity = Math.floor(renderer.capabilities.maxTextureSize / TILE_PIXELS);
  const memory = globalThis.navigator?.deviceMemory ?? 8;
  const large = !smallScreen && capacity >= 16 && memory >= 8;
  // Each atlas slot costs ~1.33 MiB with mipmaps. Reserve the full atlas
  // for high pixel counts, without changing source tile resolution.
  const pixels = globalThis.innerWidth * globalThis.innerHeight * Math.min(2,globalThis.devicePixelRatio || 1)**2;
  const desktop = pixels < 1e6 ? 9 : pixels < 2.5e6 ? 12 : large ? 16 : 12;
  const side = reduced ? 6 : smallScreen ? (memory < 4 ? 6 : 8) : memory < 4 ? 8 : desktop;
  const columns = Math.min(capacity, side);
  const rows = Math.min(capacity, side, 15);
  const expanded = columns * rows > 100;
  const atlas = new THREE.FramebufferTexture(columns * TILE_PIXELS, rows * TILE_PIXELS);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  atlas.flipY = false;
  const pages = new THREE.DataTexture(new Uint8Array(pageWidth * pageHeight * 4), pageWidth, pageHeight);
  pages.needsUpdate = true;
  // An empty page table always returns before sampling the atlas. Keep
  // the shared sampler unbound until the first tile actually needs GPU
  // storage (48 MiB compact, up to 320 MiB on a large display).
  const detailAtlas = { value: null };
  const tileFade = new Float32Array(MAX_SLOTS);
  const rideTerrain = { value: false };
  const changed = new Set();
  const futureCamera = new THREE.PerspectiveCamera();
  const turn = new THREE.Quaternion();
  const spin = new THREE.Quaternion();
  const north = new THREE.Vector3(0, 1, 0);

  const matrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const projected = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const ray = new THREE.Vector3();
  const origin = new THREE.Vector3();
  const hit = new THREE.Vector3();
  // Separate grids share each ray hit. A ride only needs z8-z10 land.
  const footprints = Array.from({ length: 8 }, () => new Map());
  const landFootprints = Array.from({ length: 11 }, () => new Map());
  const landRoots = Array.from({ length: 128 }, (_, i) => makeTile(MIN_ZOOM, i % 16, Math.floor(i / 16), true));
  const roots = Array.from({ length: 50 }, (_, i) => makeTile(MIN_ZOOM, i % 10, Math.floor(i / 10)));
  const resident = new Map();
  const pending = new Set();
  const failedUntil = new Map();
  const decoded = [];
  const compressed = [];
  const streams = new Set();
  const downloads = new Map();
  let streaming = typeof createImageBitmap === 'function' && typeof ReadableStream === 'function';
  let decoding = 0;
  // Generate isolated mipmaps on the GPU in one reusable tile-sized texture.
  // Generating them on the entire atlas would filter across unrelated slots.
  const sources = [new THREE.Texture(), new THREE.Texture()];
  for (const source of sources) {
    source.colorSpace = atlas.colorSpace;
    source.flipY = false;
  }
  let loading = 0;
  let lastZoom, lastFov, lastHeight, lastLow;
  const plannedWorld = new THREE.Matrix4(), plannedProjection = new THREE.Matrix4();
  const plannedSun = new THREE.Vector3(), lastRadial = new THREE.Vector3();
  const panAxis = new THREE.Vector3(), radial = new THREE.Vector3();
  const panCamera = new THREE.PerspectiveCamera();
  let zoomingUntil = -Infinity;
  const destination = new THREE.Vector2();
  const capacity512 = columns * rows;
  const groups = Math.max(1, Math.floor(capacity512 / (expanded ? 3 : 4)));
  const landStart = capacity512 - groups;
  const slots = Array.from({ length: landStart }, (_, i) => i);
  const landSlots = Array.from({ length: groups * 4 }, (_, i) => landStart + i);
  const mask = document.createElement('canvas');
  mask.width = 512;
  mask.height = 256;
  const maskContext = mask.getContext('2d', { willReadFrequently: true });
  maskContext.drawImage(waterMap, 0, 0, mask.width, mask.height);
  const waterPixels = maskContext.getImageData(0, 0, mask.width, mask.height).data;
  let wanted = new Map();
  let viewTime = -Infinity;
  let forecastAt = -Infinity;
  let forecast = [];
  let regionalWeather = null;
  let scanSun;

  function setWeather(regions, directions) {
    scanSun = directions;
    if (JSON.stringify(regionalWeather) === JSON.stringify(regions)) return;
    regionalWeather = regions;
    // Independent scans can arrive seconds apart. Invalidate only pages
    // whose own observation has changed, including in-flight requests.
    const obsolete = entry => entry.layer === 3 &&
      (regionalWeather ? !entry.observed || regionalWeather[entry.product] !== entry.observed : !!entry.observed);
    for (const [key, entry] of resident) if (obsolete(entry)) {
      changed.add(entry);
      resident.delete(key);
    }
    for (const [key, entry] of wanted) if (obsolete(entry)) wanted.delete(key);
    viewTime = forecastAt = -Infinity;
  }

  function touchesLand(tile) {
    const pixelWidth = mask.width / tile.columns;
    const x0 = Math.max(0, Math.floor(tile.x * pixelWidth) - 1);
    const x1 = Math.min(mask.width, Math.ceil((tile.x + 1) * pixelWidth) + 1);
    const y0 = Math.max(0, Math.floor(tile.y * pixelWidth) - 1);
    const y1 = Math.min(mask.height, Math.ceil((tile.y + 1) * pixelWidth) + 1);
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        if (waterPixels[(y * mask.width + x) * 4] < 247) return true;
      }
    }
    return false;
  }

  // Measure visible ground, not just the size of a tile's bounding sphere.
  // In a grazing view the spheres include large areas behind the horizon.
  // Sample only at planning time. All layers share the same ellipsoid hits.
  function traceSurface(camera) {
    for (const grid of footprints) grid.clear();
    for (const grid of landFootprints) grid.clear();
    const tan = Math.tan(camera.fov * Math.PI / 360);
    const ny = expanded ? 96 : smallScreen ? 40 : 48;
    const nx = Math.min(expanded ? 224 : 112, Math.max(32, Math.round(ny * camera.aspect)));
    origin.copy(camera.position);
    origin.y /= POLAR_RATIO;
    const c = origin.lengthSq() - 1;
    for (let j = 0; j <= ny; j++) {
      const row = (1 - 2 * j / ny) * tan;
      for (let i = 0; i <= nx; i++) {
        ray.set((2 * i / nx - 1) * tan * camera.aspect, row, -1).applyQuaternion(camera.quaternion);
        ray.y /= POLAR_RATIO;
        const b = -origin.dot(ray), a = ray.lengthSq();
        const disc = b * b - a * c;
        if (b <= 0 || disc < 0) continue;
        const depth = c / (b + Math.sqrt(disc));
        hit.copy(origin).addScaledVector(ray, depth);
        const u = 0.5 + Math.atan2(-hit.z, hit.x) / (2 * Math.PI);
        const v = 0.5 - Math.atan2(hit.y / POLAR_RATIO, Math.sqrt(hit.x * hit.x + hit.z * hit.z)) / Math.PI;
        for (let z = 4, n = 20; z < landFootprints.length; z++, n *= 2) {
          if (z === surface.minZoom) n = pageWidth;
          const cell = Math.min(n / 2 - 1, Math.floor(v * n / 2)) * n + Math.floor(u * n) % n;
          const grid = z < surface.minZoom ? footprints[z] : landFootprints[z];
          grid.set(cell, (grid.get(cell) ?? 0) + 1);
        }
      }
    }
    return nx * ny;
  }

  function choicesFor(camera, height, sun, lowDetail, globe = false) {
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix);
    eye.copy(camera.position);
    const radius = eye.length();
    const horizon = 1 / Math.max(1, radius);
    eye.normalize();
    const focalPixels = height / (2 * Math.tan(camera.fov * Math.PI / 360));
    const choices = [];
    const riding = !globe && radius > 1 && radius < 1.45;
    const samples = riding ? traceSurface(camera) : 0;
    // Keep one continuous base even while the camera turns or the highest
    // resolution pages are downloading. Near the poles or in wide shots,
    // back off a level to limit the number of longitude slices.
    const overview = riding && footprints[5].size <= slots.length * 0.30 ? 5 : 4;
    const area = (tile, land) => {
      const grid = (land ? landFootprints : footprints)[tile.zoom];
      return (grid.get(tile.y * tile.columns + tile.x) ?? 0) / samples;
    };
    // Pick one native scale across a close globe view. Limit total visible
    // pages at high latitudes and on wide displays, where longitude tiles
    // narrow. Fill the field at 1/4 resolution before refining the edges.
    const close = globe && radius < 1.2;
    const altitude = Math.max(0.0015, radius - 1 / Math.hypot(eye.x, eye.y / POLAR_RATIO, eye.z));
    const latitudeScale = Math.max(0.05, Math.hypot(eye.x, eye.z));
    const budgetAcross = Math.sqrt(Math.min(74, landSlots.length * 0.47) * latitudeScale / camera.aspect);
    const vertical = Math.min(height / 232, budgetAcross);
    const target = THREE.MathUtils.clamp(Math.round(Math.log2(Math.PI * focalPixels * vertical / (height * altitude))),
      surface.minZoom, surface.maxZoom);

    function visit(tile, layer, index) {
      if (lowDetail && index === 3 && globe) return;
      const { normal, bounds, zoom } = tile;
      const land = layer === surface;
      const visible = riding && zoom >= layer.minZoom ? area(tile, land) : 1;
      if (!visible) return;
      if (normal.dot(eye) + bounds.radius < horizon - 0.015) return;
      if (!frustum.intersectsSphere(bounds)) return;
      const sunlight = normal.dot(sun);
      const urban = layer.name === 'surface' && sunlight + bounds.radius < -0.065;
      if (urban) {
        if (lowDetail || !lights) return;
      } else if (layer.name === 'night' ? sunlight - bounds.radius > -0.028 : sunlight + bounds.radius < -0.065) return;
      if (layer.name === 'surface' && Math.abs(normal.y) > 0.998 && bounds.radius < 0.055) return;
      const distance = Math.max(0.0015, camera.position.distanceTo(bounds.center) - bounds.radius * 0.4);
      const projectedSize = bounds.radius * 1.5 * focalPixels / distance;
      const facing = Math.max(0.10, (normal.dot(eye) * radius - 1) / distance);
      const screenSize = projectedSize * Math.sqrt(facing);
      // For city contrast, cover more districts at one texel per screen
      // pixel before subdividing into smaller Sentinel-2 pages.
      const threshold = urban && zoom >= 8 ? TILE_PIXELS : layer.threshold * (smallScreen ? 0.90 : 1);
      const base = riding && index < 2;
      // One z4 cloud page spans up to sixteen z6 pages. It also covers
      // nearby sightlines when the viewer starts turning the camera.
      const cloudOverview = riding && index === 3 && zoom === layer.minZoom;
      const native = close && land;
      const foundation = native && target >= surface.minZoom + 2 && zoom === target - 2;
      const refine = screenSize > threshold && (!riding || visible > (expanded ? 0.018 : 0.034));
      const split = native ? zoom < target : refine || base || (riding && zoom < layer.minZoom);
      const maxZoom = riding && land ? landFootprints.length - 1 : layer.maxZoom;
      if (zoom < maxZoom && split) {
        const children = tile.children ?? Array.from({ length: 4 }, (_, i) =>
          makeTile(zoom + 1, tile.x * 2 + i % 2, tile.y * 2 + (i >> 1), land));
        // Bound retained geometry while panning across the fine pyramid.
        if (!land || zoom < 8) tile.children = children;
        for (const child of children) visit(child, layer, index);
        // Large atlases can resolve nearly the entire view at z7. Keep a
        // continuous overview, skipping redundant intermediate levels.
        if (!foundation && !cloudOverview && (!base || zoom < overview || (expanded && zoom === 6 && visible > 0.006))) return;
      }
      if (zoom >= layer.minZoom) {
        let suffix = '', product, observed;
        if (layer.name === 'surface' || layer.name === 'night') {
          tile.land ??= touchesLand(tile);
          if (!tile.land) {
            if (layer.name === 'surface' || !lights) return;
            tile.peak ??= peakLight(lights, tile.x, tile.y, tile.columns);
            if (tile.peak < 24) return;
          }
        }
        if (urban) {
          // Only use fine land contrast in nearby, intensely lit districts.
          if (zoom < 8 || screenSize < 90) return;
          tile.peak ??= peakLight(lights, tile.x, tile.y, tile.columns);
          if (tile.peak < 150) return;
        }
        if (layer.name === 'cloud') {
          const longitude = THREE.MathUtils.radToDeg(tile.longitude);
          const latitude = Math.abs(THREE.MathUtils.radToDeg(tile.latitude));
          const region = cloudRegion(longitude);
          if (!region || latitude > 62 || (!regionalWeather && !releaseAssets.referenceClouds)) return;
          product = region.product;
          if (regionalWeather) {
            observed = regionalWeather[product];
            if (!observed) return;
            const direction = scanSun?.get(product);
            if (direction && normal.dot(direction) + bounds.radius < 0.05) return;
            suffix = `?observed=${encodeURIComponent(observed)}`;
          }
        }
        projected.copy(bounds.center).project(camera);
        const center = Math.hypot(projected.x, projected.y);
        let priority = Math.min(screenSize, 300) * layer.weight / (1 + 0.4 * center);
        if (riding) {
          // Spend the remaining slots in proportion to visible screen area.
          // A large intermediate page is redundant where most of its
          // children are large enough to be streamed at native resolution.
          const stable = resident.has(layer.name + '/' + tile.key + suffix) ? 1.13 : 1;
          if (base && zoom === overview) priority = 1000 + visible * 1000;
          else {
            const weight = base ? (zoom === layer.maxZoom ? 1.4 : 1.05 / (1 + (visible / 0.017) ** 3))
              : cloudOverview ? 1.6 : index === 3 ? 1.05 : 0.82;
            // Foreshortening makes each distant page cover few pixels,
            // yet it can span a long, very visible strip of the horizon.
            const range = expanded ? Math.min(2.7, Math.max(1, distance * 9)) : 1;
            priority = Math.min(900, 1000 * visible * weight * stable * range);
          }
        } else if (globe && radius < 1.4) {
          // A large overview tile can cover the focus even when its center
          // lies outside the screen. Rank by the nearest part of its footprint.
          const halfY = 2 * Math.PI * focalPixels / (height * tile.columns * (radius - bounds.center.dot(eye)));
          const halfX = halfY * Math.cos(tile.latitude) / camera.aspect;
          const dx = Math.max(0, Math.abs(projected.x) - halfX);
          const dy = Math.max(0, Math.abs(projected.y) - halfY);
          // The bounding spheres overestimate coverage on wide displays.
          // Keep a guard band for curvature, ellipsoid latitude and panning.
          if (radius < 1.2 && index !== 3 && Math.abs(tile.latitude) < 1.25
            && (dx > 1.12 + halfX * 0.45 || dy > 1.12 + halfY * 0.45)) return;
          if (native && (dx > 1.035 + halfX * 0.08 || dy > 1.035 + halfY * 0.08)) return;
          const weight = foundation ? 1.55 : native && target >= 10 ? 1.44 : index < 2 ? 1.42 : land ? 1.1 : 0.94;
          priority = Math.min(screenSize, 300) * weight / (1 + Math.hypot(dx, dy) + 0.08 * center);
          if (dx > 1 || dy > 1) priority *= 0.28;
        }
        const key = `${layer.name}/${tile.key}${suffix}`;
        if (!tilePresent(key)) return;
        choices.push({ tile, layer: index, key, urban, product, observed,
          priority: urban ? priority * tile.peak / 360 : priority });
      }
    }

    layers.forEach((layer, index) => {
      for (const root of layer === surface ? landRoots : roots) visit(root, layer, index);
    });
    choices.sort((a, b) => b.priority - a.priority);
    if (riding) {
      // Day overview and cloud tiles share the same origin and connection
      // budget. Interleave the largest cloud footprints with the overview
      // so even a two-connection device can start both layers at once.
      let next = 1;
      for (let i = 0; i < choices.length && next < 11; i++) {
        if (choices[i].layer !== 3) continue;
        if (i > next) choices.splice(next, 0, choices.splice(i, 1)[0]);
        next += 3;
      }
    }
    let budget = expanded ? 26 : smallScreen ? 6 : 10;
    return choices.filter(choice => !choice.urban || budget-- > 0);
  }

  // Predict a short continuation of a pan on the globe. Use a 3D arc,
  // not a longitude difference, so date-line crossings stay continuous.
  // Stop at half a screen and ignore jumps, zooms and site-level cameras.
  function panForecast(view, height, sun, now) {
    const dt = now - viewTime, radius = view.position.length();
    if (dt <= 0 || dt > 270 || radius < 1.002 || radius > 1.2 || now < zoomingUntil) return [];
    radial.copy(view.position).normalize();
    if (view.getWorldDirection(panAxis).dot(radial) > -0.9999) return [];
    panAxis.crossVectors(lastRadial, radial);
    const angle = Math.atan2(panAxis.length(), lastRadial.dot(radial));
    const altitude = radius - 1 / Math.hypot(radial.x, radial.y / POLAR_RATIO, radial.z);
    const halfHeight = altitude * Math.tan(view.fov * Math.PI / 360);
    if (angle < halfHeight * 0.035 || angle > halfHeight * 2.5) return [];
    const leadAngle = Math.min(halfHeight, angle * 235 / dt);
    turn.setFromAxisAngle(panAxis.normalize(), leadAngle);
    panCamera.copy(view, false);
    panCamera.position.applyQuaternion(turn);
    panCamera.quaternion.premultiply(turn);
    panCamera.updateMatrixWorld(true);
    return choicesFor(panCamera, height, sun, false, true);
  }

  function pick(camera, height, sun, now, velocity, lead, lowDetail, zoomDistance, zoomFov) {
    let view = camera;
    if (zoomDistance != null && (Math.abs(camera.position.length() - zoomDistance) > 0.00001 || camera.fov !== zoomFov)) {
      // Request the final level of detail while the camera is easing in.
      view = futureCamera.copy(camera, false);
      view.position.setLength(zoomDistance);
      if (camera.fov !== zoomFov) {
        view.fov = zoomFov;
        view.updateProjectionMatrix();
      }
      view.updateMatrixWorld(true);
    }
    const choices = choicesFor(view, height, sun, lowDetail, zoomDistance != null);
    const riding = zoomDistance == null;
    const anticipate = !lowDetail && (!directTiles || tileBudget() > 2);
    const reserve = !anticipate ? 0 : expanded && velocity && lead > 0 ? 14 : 4;
    let baseLeft = slots.length, landLeft = landSlots.length;
    const reservePerPool = Math.ceil(reserve / 2);
    // A turn often passes through empty sky. Protect recent cloud pages
    // and let a few started downloads finish. Never start offscreen work
    // for this grace period or grow the atlas to hold it.
    const warm = [];
    if (riding) {
      const visible = new Set(choices.filter(entry => entry.layer === 3).map(entry => entry.key));
      const limit = Math.ceil(slots.length / 10);
      let inflight = smallScreen || tileBudget() <= 2 ? 1 : 3;
      for (const entry of wanted.values()) {
        if (entry.layer !== 3 || entry.seen == null || now - entry.seen > 6000 || visible.has(entry.key)) continue;
        if (!resident.has(entry.key)) {
          if (!pending.has(entry.key) || !inflight) continue;
          inflight--;
        }
        warm.push(entry);
        if (warm.length === limit) break;
      }
    }
    const held = Math.max(reservePerPool, warm.length);
    wanted = new Map();
    for (const entry of choices) {
      if (entry.layer === 2) {
        if (landLeft <= reservePerPool) continue;
        landLeft--;
      } else {
        if (baseLeft <= held) continue;
        baseLeft--;
      }
      if (riding && entry.layer === 3) entry.seen = now;
      wanted.set(entry.key, entry);
    }
    for (const entry of warm) {
      wanted.set(entry.key, { ...entry, retained: true });
      baseLeft--;
    }
    // Extrapolate the orbital frame a short distance along the ground track.
    // Predicted pages can occupy spare slots only, behind all visible pages.
    if (zoomDistance != null) {
      forecastAt = -Infinity;
      forecast = anticipate && zoomDistance === lastZoom && zoomFov === lastFov
        ? panForecast(view, height, sun, now) : [];
    } else if (now >= forecastAt) {
      forecast = [];
      if (velocity && lead > 0 && anticipate) {
        futureCamera.copy(camera, false);
        const axis = new THREE.Vector3().crossVectors(camera.position, velocity);
        const angle = axis.length() * lead / (6378.137 * camera.position.lengthSq());
        turn.setFromAxisAngle(axis.normalize(), angle);
        // The inertial velocity is expressed in the current Earth axes. The
        // ground will also rotate during the prediction interval.
        turn.premultiply(spin.setFromAxisAngle(north, -7.292115e-5 * lead));
        futureCamera.position.applyQuaternion(turn);
        futureCamera.quaternion.premultiply(turn);
        futureCamera.updateMatrixWorld(true);
        forecast = choicesFor(futureCamera, height, sun, false).slice(0, slots.length + landSlots.length);
      }
      forecastAt = now + (expanded ? 380 : 600);
    }
    let spare = smallScreen ? 3 : zoomDistance != null ? 6 : reserve;
    if ((zoomDistance != null || lead > 0) && anticipate) for (const entry of forecast) {
      if (zoomDistance != null && entry.layer !== 2) continue;
      if (wanted.has(entry.key)) continue;
      if (entry.layer === 2 ? !landLeft : !baseLeft) continue;
      if (entry.layer === 2) landLeft--;
      else baseLeft--;
      wanted.set(entry.key, { ...entry, predicted: true });
      if (--spare === 0) break;
    }
    for (const [key, choice] of wanted) {
      const entry = resident.get(key);
      if (entry && !choice.retained) entry.used = now;
    }
  }

  function fail(key) {
    pending.delete(key);
    if (!wanted.has(key)) return;
    const time = performance.now();
    const delay = Math.min(30000, (failedUntil.get(key)?.delay ?? (key.startsWith('surface/') ? 90 : 500)) * 3);
    for (const [k, retry] of failedUntil) if (retry.until + 60000 < time) failedUntil.delete(k);
    failedUntil.set(key, { until: time + delay, delay });
  }

  function decodeReady() {
    const limit = smallScreen ? 3 : expanded ? 8 : 5;
    while (compressed.length && decoding < limit && decoded.length < limit * 2) {
      const {key, blob} = compressed.shift();
      if (!wanted.has(key)) { pending.delete(key); continue; }
      decoding++;
      const bitmap = typeof createImageBitmap === 'function'
        ? createImageBitmap(blob, {premultiplyAlpha: 'none'}) : tileImage(blob);
      bitmap.then(image => {
        if (image.width !== tilePixels(key) || image.height !== tilePixels(key) || !wanted.has(key)) {
          image.close?.();
          fail(key);
          return;
        }
        failedUntil.delete(key);
        decoded.push({key, image});
      }, () => fail(key)).finally(() => {
        decoding--;
        decodeReady();
      });
    }
  }

  async function receiveBatch(keys) {
    const batch = { waiting: new Set(keys), controller: new AbortController(), center: rideTerrain.value && keys.length <= 6 };
    streams.add(batch);
    const query = new URLSearchParams();
    for (const key of keys) query.append('tile', key);
    try {
      const response = await fetch('/orbit-tiles/stream?' + query, { signal: batch.controller.signal });
      if (response.status === 404 || !response.body) streaming = false;
      if (!response.ok || !response.body) throw Error('Tile stream unavailable');
      await readTileStream(response.body, keys.length, (i, blob) => {
        const key = keys[i];
        batch.waiting.delete(key);
        if (!blob || !wanted.has(key)) { fail(key); return; }
        compressed.push({key, blob});
        decodeReady();
      });
    } catch {
      // A camera turn can invalidate a large part of a batch. Retry only
      // missing pages on a network error. Older servers use regular images.
      if (streaming && !batch.controller.signal.aborted) for (const key of batch.waiting) fail(key);
    } finally {
      for (const key of batch.waiting) pending.delete(key);
      streams.delete(batch);
    }
  }

  function retireStale() {
    for (const [key, controller] of downloads) {
      if (!wanted.has(key)) controller.abort();
    }
    for (const batch of streams) {
      let useful = 0;
      for (const key of batch.waiting) if (wanted.has(key)) useful++;
      // Let the small initial ride batch finish through a brief turn.
      if (!useful || (!batch.center && useful * 2 < batch.waiting.size)) batch.controller.abort();
    }
    for (const queue of [compressed, decoded]) {
      for (let i = queue.length - 1; i >= 0; i--) {
        if (!wanted.has(queue[i].key)) {
          const [stale] = queue.splice(i, 1);
          stale.image?.close?.();
          pending.delete(stale.key);
        }
      }
    }
  }

  async function receiveDirect(key, predicted) {
    const controller = new AbortController();
    downloads.set(key, controller);
    pending.add(key);
    try {
      const blob = await loadTile(key, controller.signal, predicted);
      if (!wanted.has(key) || controller.signal.aborted) pending.delete(key);
      else {
        compressed.push({key, blob});
        decodeReady();
      }
    } catch {
      if (controller.signal.aborted) pending.delete(key);
      else fail(key);
    } finally {
      downloads.delete(key);
      // Keep the network busy even if the next animation frame is delayed.
      requestDirect(performance.now());
    }
  }

  function requestDirect(now) {
    const moving = now < zoomingUntil;
    const budget = tileBudget();
    const windowSize = Math.min(budget * 2, moving ? 4 : smallScreen ? 8 : 18);
    if (downloads.size >= windowSize || pending.size >= windowSize + 8) return;
    for (const [key, choice] of wanted) {
      if (choice.retained || resident.has(key) || pending.has(key) || failedUntil.get(key)?.until > now) continue;
      if (choice.predicted && (moving || budget <= 2 || downloads.size >= 2)) break;
      void receiveDirect(key, choice.predicted);
      if (downloads.size >= windowSize || pending.size >= windowSize + 8) break;
    }
  }

  function request(now) {
    decodeReady();
    if (directTiles) return requestDirect(now);
    if (streaming) {
      const moving = now < zoomingUntil;
      const limit = moving ? 1 : smallScreen ? 2 : 4;
      if (streams.size >= limit) return;
      // Limit speculative traffic while the destination keeps changing.
      // Keep the first center pages independent of the screen edges so
      // canceling an obsolete batch cannot stall the area in focus.
      let size = moving ? 4 : rideTerrain.value && !streams.size ? 6 :
        lastZoom != null && lastZoom < 1.2 && !streams.size ? 8 : smallScreen ? 32 : 64;
      let keys = [];
      for (const [key, choice] of wanted) {
        if (choice.retained || resident.has(key) || pending.has(key) || failedUntil.get(key)?.until > now) continue;
        if (moving && choice.predicted) break;
        pending.add(key);
        keys.push(key);
        if (keys.length === size) {
          void receiveBatch(keys);
          keys = [];
          size = smallScreen ? 32 : 64;
          if (streams.size >= limit) break;
        }
      }
      if (keys.length) void receiveBatch(keys);
      return;
    }
    // During a wheel/pinch burst avoid filling every connection with levels
    // we are passing through. A single jump can use all slots immediately.
    const limit = now < zoomingUntil ? 2 : smallScreen ? 3 : 5;
    if (loading >= limit || pending.size >= limit * 2) return;
    for (const [key, choice] of wanted) {
      if (loading >= limit || pending.size >= limit * 2 || (choice.predicted && pending.size)) break;
      if (choice.retained || resident.has(key) || pending.has(key) || failedUntil.get(key)?.until > now) continue;
      pending.add(key);
      loading++;
      const image = new Image();
      image.decoding = 'async';
      const failed = () => {
        loading--;
        fail(key);
        request(performance.now());
      };
      image.onload = async () => {
        if (image.naturalWidth !== tilePixels(key) || image.naturalHeight !== tilePixels(key)) return failed();
        if (image.decode && wanted.has(key)) {
          try { await image.decode(); } catch { return failed(); }
        }
        loading--;
        failedUntil.delete(key);
        if (wanted.has(key)) decoded.push({ key, image });
        else pending.delete(key);
        // Fill a free network slot without waiting for the next render.
        request(performance.now());
      };
      image.onerror = failed;
      image.src = `/orbit-tiles/${key}`;
    }
  }

  function upload(now) {
    const next = decoded.shift();
    if (!next) return;
    const { key, image } = next;
    pending.delete(key);
    const choice = wanted.get(key);
    if (!choice) { image.close?.(); return; }
    const occupied = new Set([...resident.values()].map(entry => entry.slot));
    const land = choice.layer === 2;
    let slot = (land ? landSlots : slots).find(index => !occupied.has(index));
    if (slot === undefined) {
      const eviction = [...resident.values()].filter(entry => !wanted.has(entry.key) && (entry.layer === 2) === land).sort((a, b) => a.used - b.used)[0];
      if (!eviction) { image.close?.(); return; }
      changed.add(eviction);
      resident.delete(eviction.key);
      slot = eviction.slot;
    }
    const local = land ? slot - landStart : 0;
    const cell = land ? landStart + (local >> 2) : slot;
    const source = sources[land ? 1 : 0];
    if (!detailAtlas.value) {
      renderer.initTexture(atlas);
      detailAtlas.value = atlas;
    }
    source.image = image;
    source.needsUpdate = true;
    renderer.initTexture(source);
    for (let level = 0; level < TILE_MIPS; level += 1) {
      const size = TILE_PIXELS >> level;
      destination.set((cell % columns + (local & 1) * 0.5) * size,
        (Math.floor(cell / columns) + ((local >> 1) & 1) * 0.5) * size);
      renderer.copyTextureToTexture(source, atlas, null, destination, level, level);
    }
    image.close?.();
    const entry = { ...choice, slot, used: now, inserted: now };
    resident.set(key, entry);
    // The atlas can keep displaying parent tiles through changes of zoom.
    if(land && renderer.domElement?.dataset && !renderer.domElement.dataset.eox)
      renderer.domElement.dataset.eox='2016';
    if(layers[choice.layer].name==='cloud' && renderer.domElement?.dataset){
      const region=cloudRegion(THREE.MathUtils.radToDeg(choice.tile.longitude));
      const credit=region?.product.includes('GeoColor')?'geoColor':'himawari';
      if(region && !renderer.domElement.dataset[credit])renderer.domElement.dataset[credit]='1';
    }
    changed.add(entry);
  }

  function writePages() {
    // Rebuild only the affected rectangles, from coarse to fine. Evicting a
    // child must uncover the still-resident parent rather than leave a hole.
    const ordered = [...resident.values()].sort((a, b) => a.tile.zoom - b.tile.zoom);
    const data = pages.image.data;
    function rebuild(layer, left, top, span, originX, originY, entries) {
      const region = layers[layer];
      for (let y = top; y < top + span; y++) {
        const offset = ((originY + y) * pageWidth + originX + left) * 4;
        data.fill(0, offset, offset + span * 4);
        pages.addUpdateRange(offset, span * 4);
      }
      for (const entry of entries) {
        if (entry.layer !== layer) continue;
        const sub = entry.tile, size = region.width / sub.columns;
        const x0 = Math.max(left, sub.x * size), y0 = Math.max(top, sub.y * size);
        const x1 = Math.min(left + span, (sub.x + 1) * size);
        const y1 = Math.min(top + span, (sub.y + 1) * size);
        for (let y = y0; y < y1; y++) {
          let i = ((originY + y) * pageWidth + originX + x0) * 4;
          for (let x = x0; x < x1; x++, i += 4) {
            // The last two bytes retain the best enclosing page for fades.
            data[i + 2] = data[i];
            data[i + 3] = data[i + 1];
            data[i] = entry.slot + 1;
            data[i + 1] = sub.zoom | (((entry.slot + 1) >> 8) << 4);
          }
        }
      }
    }
    const dirty = new Map();
    function rootOf(tile) {
      const scale = tile.columns / pageWidth;
      return Math.floor(tile.y / scale) * pageWidth + Math.floor(tile.x / scale);
    }
    for (const { tile, layer } of changed) {
      if (layer === 2) dirty.set(rootOf(tile), []);
      else {
        const region = layers[layer];
        const span = region.width / tile.columns;
        rebuild(layer, tile.x * span, tile.y * span, span, 0, region.top, ordered);
      }
    }
    // Borrow the first resident's slot number as a unique block ID. Rebuild
    // both affected roots on eviction, even if a slot is immediately reused.
    if (dirty.size) for (const entry of ordered) {
      if (entry.layer === 2) dirty.get(rootOf(entry.tile))?.push(entry);
    }
    for (const [root, entries] of dirty) {
      const directory = (surface.top * pageWidth + root) * 4;
      const block = entries[0]?.slot ?? -1;
      data[directory] = block + 1;
      data[directory + 1] = (block + 1) >> 8;
      pages.addUpdateRange(directory, 4);
      if (block < 0) continue;
      const left = (root % pageWidth) * blockSide, top = Math.floor(root / pageWidth) * blockSide;
      const x = (block % blocksAcross) * blockSide, y = blockStart + Math.floor(block / blocksAcross) * blockSide;
      rebuild(2, left, top, blockSide, x - left, y - top, entries);
    }
    changed.clear();
    pages.needsUpdate = true;
  }

  function flush(now, lowDetail, fadeMs) {
    if (decoded.length) {
      const deadline = performance.now() + (expanded ? 7 : smallScreen || lowDetail ? 3 : 4);
      let budget = expanded ? 10 : smallScreen || lowDetail ? 3 : 4;
      do { upload(now); } while (--budget && decoded.length && performance.now() < deadline);
    }
    request(now);
    if (changed.size) writePages();
    for (const entry of resident.values()) tileFade[entry.slot] = Math.min(1, (now - entry.inserted) / fadeMs);
  }

  // A rectangular map has a constant geographic pixel footprint. Resolve
  // visible pages directly instead of traversing the 3D camera frustum.
  let mapPlan;
  function updateMap(view, ratio, sun, now, night, dayWidth) {
    const pixels = view.width * ratio;
    const detail = view.width > view.w * 1.25 && pixels > Math.min(dayWidth, night ? lights.width : Infinity);
    const level = detail ? THREE.MathUtils.clamp(4 + Math.ceil(Math.log2(pixels / 10240)), 4, 7) : 0;
    const signature = detail ? [level, view.left, view.top, view.width, view.w, view.h, night, ratio].join('/') : '';
    if (!mapPlan || (now - mapPlan.at >= 60 &&
      (signature !== mapPlan.signature || (detail && night && plannedSun.distanceToSquared(sun) > 0.0001)))) {
      const choices = [];
      function planPage(page, predicted = false) {
        const tile = makeTile(level, page.x, page.y);
        const cosine = tile.normal.dot(sun), margin = tile.bounds.radius;
        const distance = Math.hypot(page.left + (page.size - view.w) / 2, page.top + (page.size - view.h) / 2);
        if (pixels > dayWidth && (!night || cosine + margin >= -0.167)) {
          choices.push({ tile, layer: 0, key: 'day/' + tile.key, distance, predicted });
        }
        if (night && pixels > lights.width && cosine - margin <= 0.112 && touchesLand(tile)) {
          choices.push({ tile, layer: 1, key: 'night/' + tile.key, distance, predicted });
        }
      }
      if (detail) for (const page of visibleTiles(view, widthAtZoom(level))) planPage(page);
      // Lead a steady 2D pan by at most half a screen. Ignore teleports,
      // map wrapping jumps and zoom changes. No extra pages on metered links.
      if (detail && directTiles && tileBudget() > 2 && mapPlan?.width === view.width &&
          mapPlan.level === level && now - mapPlan.at < 400) {
        const dx = view.left - mapPlan.left, dy = view.top - mapPlan.top;
        const travel = Math.hypot(dx / view.w, dy / view.h);
        if (travel > 0.005 && travel < 0.75) {
          const lead = Math.min(0.5 / travel, 240 / (now - mapPlan.at));
          const next = {...view, left: view.left + dx * lead, top: view.top + dy * lead};
          for (const page of visibleTiles(next, widthAtZoom(level))) planPage(page, true);
        }
      }
      choices.sort((a, b) => a.predicted - b.predicted || a.distance - b.distance);
      wanted = new Map();
      let spare = smallScreen ? 2 : 4;
      for (const choice of choices) {
        if (wanted.has(choice.key)) continue;
        if (wanted.size >= slots.length || (choice.predicted && spare === 0)) break;
        if (choice.predicted) spare--;
        wanted.set(choice.key, choice);
        const existing = resident.get(choice.key);
        if (existing) existing.used = now;
      }
      zoomingUntil = mapPlan && mapPlan.level !== level ? now + 90 : -Infinity;
      rideTerrain.value = false;
      mapPlan = { signature, at: now, level, width: view.width, left: view.left, top: view.top };
      plannedSun.copy(sun);
      viewTime = forecastAt = -Infinity;
      lastZoom = undefined;
      retireStale();
    }
    if (detail) flush(now, false, 150);
    return detail;
  }

  return {
    uniforms: {
      tileFade: { value: tileFade }, rideTerrain, landStart: { value: landStart },
      detailAtlas, detailPages: { value: pages }, atlasGrid: { value: new THREE.Vector2(columns, rows) },
      pageRegions: { value: layers.map(layer => new THREE.Vector3(layer.width, layer.width / 2, layer.top)) },
    },
    setWeather, updateMap,
    update(camera, height, sun, now, active, velocity, lead, lowDetail, zoomDistance, zoomFov = camera.fov) {
      mapPlan = null;
      rideTerrain.value = zoomDistance == null;
      if (!active) {
        wanted.clear();
        retireStale();
        lastZoom = undefined;
        forecastAt = viewTime = zoomingUntil = -Infinity;
        return;
      }
      const newZoom = zoomDistance !== lastZoom || zoomFov !== lastFov;
      // A stationary ECEF camera can keep the same geographic pages.
      // Always drain the queues below. Only the visibility walk is cached.
      // Reconsider the terminator after ~0.1 degrees of solar motion.
      const moved = !plannedWorld.equals(camera.matrixWorld);
      const due = now - viewTime > (newZoom ? 55 : moved && zoomDistance != null ? 75 : expanded ? 110 : 140);
      if (due && (viewTime === -Infinity || newZoom || moved || height !== lastHeight ||
          lowDetail !== lastLow || !plannedProjection.equals(camera.projectionMatrix) ||
          zoomDistance == null || plannedSun.distanceToSquared(sun) > 0.000003)) {
        if (zoomDistance != null && newZoom &&
          (lastZoom != null || (streaming && zoomDistance > 1.15 && Math.abs(camera.position.length() - zoomDistance) > 0.05))) {
          zoomingUntil = now + 100;
        }
        pick(camera, height, sun, now, velocity, lead, lowDetail, zoomDistance, zoomFov);
        plannedWorld.copy(camera.matrixWorld);
        plannedProjection.copy(camera.projectionMatrix);
        plannedSun.copy(sun);
        lastRadial.copy(camera.position).normalize();
        lastHeight = height;
        lastLow = lowDetail;
        lastFov = zoomFov;
        lastZoom = zoomDistance;
        viewTime = now;
        retireStale();
      }
      flush(now, lowDetail, zoomDistance == null ? 148 : 115);
    },
  };
}
