import * as THREE from 'three';
import {staticSite,DISCONNECTED} from './site-mode.mjs';
import { createFlashFeed, directFlashes } from './lightning-feed.mjs';
export { flashPosition } from './lightning-feed.mjs';

const SPAN = 20000;
const LIFETIME = 1.45;

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  uniform float clockSeconds;
  uniform float focalPixels;
  uniform float ratio;
  uniform vec3 sunDirection;
  attribute vec4 flash;
  varying vec4 light;
  varying vec2 footprint;
  varying vec2 seed;
  void main() {
    vec3 up = normalize(position * vec3(1.0, 1.00674, 1.0));
    vec3 eye = cameraPosition - position;
    float facing = dot(up, normalize(eye));
    float age = clockSeconds - flash.x;
    vec3 east = normalize(vec3(up.z, 0.0, -up.x));
    vec3 north = cross(up, east);
    float pixelSize = length(eye) / focalPixels;
    float diameter = clamp(flash.w, 17.0 * ratio * pixelSize, 160.0 * ratio * pixelSize);
    // Lay each glow over the tangent plane at cloud altitude. Drawing a flat
    // camera-facing sprite here would intersect the ground at oblique angles.
    vec3 point = position + (east * uv.x + north * uv.y) * diameter * 0.5;
    footprint = uv;
    seed = position.xz * 190.0;
    // Approximate visual contrast against sunlit cloud tops. At 11 km the
    // direct Sun clears the horizon near -3.4 degrees. Diffuse light arrives
    // earlier. Evaluate at the flash, independently of the orbiting observer.
    float sun = dot(sunDirection, up);
    float skylight = smoothstep(-0.195, 0.018, sun);
    float direct = max(0.0, sun + 0.059) * smoothstep(-0.059, 0.0, sun);
    // GLM isolates a narrow emission band. In a broad visible-light view
    // reflected sunlight masks all but the strongest pulses on bright clouds.
    // This is a display contrast model, not a conversion of energy to lux.
    float contrast = 1.0 / (1.0 + 12.0 * skylight + 410.0 * direct);
    float daylight = smoothstep(-0.10, 0.15, sun);
    float energy = smoothstep(0.54, 1.18, flash.z);
    contrast *= mix(1.0, 0.24 + 0.76 * energy, daylight);
    light = vec4(age, flash.y, flash.z, contrast);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 1.0);
    // Below half a display step even a saturated pulse cannot change a pixel.
    if (contrast < 0.5 / 255.0 || facing < 0.0 || age < 0.0 || age > 1.45) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const fragmentShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  varying vec4 light;
  varying vec2 footprint;
  varying vec2 seed;
  uniform bool gentle;
  float hash(vec2 p) {
    vec3 a = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
    a += dot(a, a.yzx + 33.33);
    return fract((a.x + a.y) * a.z);
  }
  float cloud(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1)), f.x), f.y);
  }
  void main() {
    #include <logdepthbuf_fragment>
    vec2 p = footprint;
    float q = dot(p, p);
    if (q > 1.0) discard;
    float vapor = cloud(seed + 6.0 * p) * 0.55 + cloud(seed + 16.0 * p) * 0.30 + cloud(seed + 39.0 * p) * 0.15;
    float scattered = q * (1.8 - vapor * 1.56);
    float age = light.x;
    // One optical pulse per observation, with a quick attack and a softer tail.
    float rise = smoothstep(0.0, gentle ? 0.23 : 0.037, age);
    float decay = exp(-max(0.0, age - light.y * 0.48) * (gentle ? 3.0 : 6.5));
    float brightness = rise * decay * (1.0 - smoothstep(1.12, 1.45, age)) * light.z;
    float core = exp(-scattered * 98.0);
    float glow = exp(-scattered * 10.5);
    float edge = exp(-scattered * 3.2) * (1.0 - smoothstep(0.6, 1.0, q));
    float detail = 0.39 + 1.18 * vapor;
    vec3 tint = mix(vec3(0.94, 0.97, 1.0), vec3(0.46, 0.56, 1.0), light.w);
    vec3 color = mix(tint, vec3(0.96, 0.98, 1.0), clamp((glow * 0.34 + core) * detail, 0.0, 1.0));
    float alpha = ((0.44 * edge + 0.57 * glow) * light.w + 0.91 * core) * brightness * detail;
    // Attenuate after clamping so even a saturated core fades in daylight.
    gl_FragColor = vec4(color, min(1.0, alpha) * light.w * (gentle ? 0.47 : 1.0));
  }
`;

export function createLightningLayer(scene) {
  const uniforms = {
    clockSeconds: { value: 0 }, focalPixels: { value: 1 }, sunDirection: { value: new THREE.Vector3() },
    ratio: { value: 1 }, gentle: { value: false },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, toneMapped: false,
  });
  const sprite = new THREE.Mesh(new THREE.BufferGeometry(), material);
  sprite.renderOrder = 3.5;
  sprite.frustumCulled = false;
  sprite.visible = false;
  scene.add(sprite);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let enabled = true, mapEnabled = false, pending, nextCheck = -Infinity;
  let interval, origin = 0, cursor = 0, events = [], revision = '';
  const status = { state: 'checking', delay: null, east: false, west: false, observed: null };
  const off = { state: 'off' };
  const active = { status, rows: events, start: 0, end: 0 };

  function replace(rows, { positions, properties, corners, indices, origin: start }) {
    active.rows = events = rows;
    active.start = active.end = cursor = 0;
    origin = start;
    sprite.geometry.dispose();
    sprite.geometry = new THREE.BufferGeometry();
    sprite.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    sprite.geometry.setAttribute('flash', new THREE.BufferAttribute(properties, 4));
    sprite.geometry.setAttribute('uv', new THREE.BufferAttribute(corners, 2));
    sprite.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  }

  // refresh() has at most one request outstanding. Keep HDF column
  // calibration, sensor pairing and buffer assembly off the render thread.
  // If workers are disabled the same browser code handles the next snapshot.
  let worker, localFeed;
  async function process(bytes) {
    if (!worker && !localFeed) {
      try { worker = new Worker(new URL('./lightning-feed.mjs', import.meta.url), { type: 'module' }); }
      catch { localFeed = createFlashFeed(); }
    }
    if (localFeed) return localFeed(staticSite ? await directFlashes(revision) : JSON.parse(new TextDecoder().decode(bytes)));
    return new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data);
      worker.onerror = () => {
        worker.terminate();
        worker = null;
        localFeed = createFlashFeed();
        reject(Error('Lightning worker unavailable'));
      };
      if (staticSite) worker.postMessage({direct:true,revision});
      else worker.postMessage(bytes,[bytes]);
    });
  }

  async function refresh() {
    const response = staticSite ? null : await fetch('/api/lightning?revision=' + encodeURIComponent(revision), {
      cache: 'no-store', signal: AbortSignal.timeout(18000),
    });
    if (response && !response.ok) throw Error('Lightning unavailable');
    let data;
    try {
      data = await process(await response?.arrayBuffer());
      if (data.rows) replace(data.rows, data.geometry);
      revision = data.revision;
    } catch (error) {
      // A lost or malformed delta must not permanently desynchronize the feed.
      revision = '';
      throw error;
    }
    // Anchor playback to the server's UTC, independent of orbit time-lapse and
    // local clock skew. Keep the offset stable during ordinary LAN jitter.
    const offset = data.serverTime + (Number(response?.headers?.get('age')) || 0)*1000 - performance.now() - data.delay;
    const previous = interval?.offset;
    const reset = previous == null || Math.abs(offset - previous) > 1000;
    if (reset) cursor = 0;
    interval = { offset: reset ? offset : previous, east: data.east, west: data.west };
    status.delay = data.delay / 1000;
  }

  function update(sun, camera, height, ratio, now) {
    sprite.visible = false;
    active.start = active.end = 0;
    if (!enabled && !mapEnabled) return;
    if (DISCONNECTED) { status.state='unavailable'; return; }
    if (!pending && now >= nextCheck) {
      nextCheck = now + 8000;
      pending = refresh().catch(() => {
        if (!interval) status.state = 'unavailable';
      }).finally(() => { pending = null; });
    }
    if (!interval) return;
    const time = now + interval.offset;
    const covered = start => time >= start && time < start + SPAN;
    status.east = interval.east.some(covered);
    status.west = interval.west.some(covered);
    status.observed = time;
    status.state = status.east && status.west ? 'live' : status.east || status.west ? 'partial' : 'unavailable';
    if (status.state === 'unavailable') return;
    // Keep just the active time slice in the draw call. No per-frame projection
    // of the rest of the hemisphere's observations on the CPU.
    while (cursor < events.length && events[cursor][0] < time - LIFETIME * 1000) cursor++;
    let end = cursor;
    while (end < events.length && events[end][0] <= time) end++;
    active.start = cursor;
    active.end = end;
    if (!enabled || cursor === end) return;
    uniforms.clockSeconds.value = (time - origin) / 1000;
    uniforms.focalPixels.value = height * ratio / (2 * Math.tan(camera.fov * Math.PI / 360));
    uniforms.ratio.value = ratio;
    uniforms.sunDirection.value.copy(sun);
    uniforms.gentle.value = reduced.matches;
    sprite.geometry.setDrawRange(cursor * 6, (end - cursor) * 6);
    sprite.visible = true;
  }

  return {
    update, active,
    get status() { return enabled ? status : off; },
    setMapEnabled(value) {
      if (value && !mapEnabled && !enabled) nextCheck = -Infinity;
      mapEnabled = value;
    },
    setEnabled(value) {
      if (value === enabled) return;
      enabled = value;
      sprite.visible = false;
      if (!mapEnabled && value) {
        status.state = 'checking';
        nextCheck = -Infinity;
      }
    },
  };
}
