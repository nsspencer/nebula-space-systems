import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import * as THREE from 'three';
import { createTerrain, peakLight, readTileStream } from '../public/orbit-terrain.mjs';
import { prepareCatalog, skyFrame, skyHistory, skyInterval, solarDirection, solarTimeline } from '../public/astro.mjs';
import { DEFAULT_FILTERS } from '../public/display.mjs';

const epoch = Date.UTC(2026, 11, 13, 12);
const observer = { latitude: 0, longitude: 0 };
const records = Array.from({ length: 180 }, (_, i) => [
  String(90000 + i), 'TEST ' + i, epoch, 15.43, 0.0001, 0.01, 0, 0, i * 2, 0, 0, 0,
]);
const cat = prepareCatalog(records, satellite);
const options = { trails: true, margin: 1.5 };
const frameAt = (time, opts = options) => ({ ...skyFrame(cat, observer, time, satellite, opts), bodies: [] });

test('solar interpolation reuses endpoints and follows the ephemeris across jumps and clock reversals', () => {
  let evaluations = 0;
  const sunAt = solarTimeline(satellite, {
    ...astronomy,
    GeoVector(...args) { evaluations++; return astronomy.GeoVector(...args); },
  });
  const direction = p => new THREE.Vector3(p.x, p.y, p.z).normalize();
  for (let i = 0; i < 600; i++) sunAt(epoch + Math.round(1000 * i / 30));
  assert.equal(evaluations, 3);
  for (const dt of [0, 3333, 5000, 9999, 10000, 15555, 86399999, -15000, 2116375000]) {
    const time = epoch + dt;
    const expected = direction(solarDirection(time, satellite, astronomy));
    assert.ok(direction(sunAt(time)).distanceTo(expected) < 1e-7);
  }
});

test('sky interpolation follows SGP4 through the zenith, with 90-second trails tied to moving heads', () => {
  for (const span of [1000, 4000]) {
    const a = frameAt(epoch), b = frameAt(epoch + span);
    const saved = structuredClone(a);
    const tween = skyInterval(a, b);
    for (const part of [0, 0.25, 0.5, 0.75, 1]) {
      const time = epoch + span * part;
      const exact = frameAt(time, { trails: false });
      const rendered = tween(time);
      assert.ok(exact.visible.length > 10);
      assert.deepEqual(rendered.visible.map(p => p.id), exact.visible.map(p => p.id));
      for (const [i, p] of rendered.visible.entries()) {
        const ref = exact.visible[i];
        assert.ok(Math.hypot(p.x - ref.x, p.y - ref.y) * 1080 < (span === 1000 ? 0.05 : 0.8));
      }
      for (const path of rendered.paths) {
        assert.deepEqual(path.points[0].slice(0, 2), [path.target.x, path.target.y]);
        if (!path.future) assert.ok(path.points.at(-1)[2] <= 1);
      }
    }
    assert.deepEqual(a, saved);
  }
});

test('objects cross the horizon and the active filter between keys, regardless of catalog ordering', () => {
  const point = (id, elevation) => ({ id, elevation, x: 0, y: elevation / 90 - 1,
    name: id, range: 1000, rangeRate: 0, speed: 7, sunlit: true, purposes: [] });
  const frame = (time, points) => ({ time, points, total: 3, paths: [], bodies: [] });
  const tween = skyInterval(frame(0, [point('rise', -0.2), point('set', 0.3), point('high', 4.9)]),
    frame(1000, [point('set', -0.1), point('high', 5.3), point('rise', 0.2)]),
    { ...DEFAULT_FILTERS, elevation: 5 }, 'high');
  assert.equal(tween(0).visible.length, 0);
  assert.equal(tween(350).featured.id, 'high');
  assert.deepEqual(tween(600).points.map(p => p.id), ['rise', 'set', 'high']);
  assert.deepEqual(tween(900).points.map(p => p.id), ['rise', 'high']);
});

test('history reuses exact past SGP4 samples, expires old samples and respects relocations and clock reversals', () => {
  const history = skyHistory();
  let calls = 0;
  const counted = { ...satellite, sgp4(...args) { calls++; return satellite.sgp4(...args); } };
  const compute = (site, time) => skyFrame(cat, site, time, counted, { ...options, history });
  for (let i = 0; i < 90; i++) compute(observer, epoch + i * 1000);
  calls = 0;
  const warm = compute(observer, epoch + 90000);
  const used = calls;
  calls = 0;
  const cold = skyFrame(cat, observer, epoch + 90000, counted, options);
  assert.deepEqual(warm.paths, cold.paths);
  assert.ok(used < calls);
  const next = { latitude: 2, longitude: 40 };
  assert.deepEqual(compute(next, epoch + 91000).paths, skyFrame(cat, next, epoch + 91000, satellite, options).paths);
  assert.deepEqual(compute(next, epoch).paths, skyFrame(cat, next, epoch, satellite, options).paths);
  const buckets = history(next, epoch);
  buckets[0].set('sentinel', [1, 0]);
  assert.deepEqual(history(next, epoch + 90000)[18].get('sentinel'), [1, 0]);
  assert.ok(!history(next, epoch + 95000).some(bucket => bucket.has('sentinel')));
});

test('interleaved trail frames keep recent samples and all paused samples under eviction pressure', () => {
  const history = skyHistory();
  // Eight independent sampling phases exceed the four-frame cache budget.
  const frame = second => history(observer, epoch + second * 1000, 144);
  const recent = frame(0)[1];
  for (let second = 1; second < 8; second++) frame(second);
  const current = frame(8);
  assert.equal(current[2], recent, 'reuse the exact sample at epoch minus eight seconds');
  const paused = frame(8);
  for (const [i, bucket] of current.entries()) assert.equal(paused[i], bucket);
  assert.notEqual(history(observer, epoch + 8000, 90)[0], current[0], 'changing duration resets history');
});

test('urban detail uses the brightest local light in the correct hemisphere, including fractional tile edges', () => {
  const lights = { width: 10, height: 5, data: new Uint8Array(50) };
  lights.data[42] = 187;
  lights.data[9] = 244;
  assert.equal(peakLight(lights, 0, 0, 4), 187);
  assert.equal(peakLight(lights, 1, 0, 4), 187);
  assert.equal(peakLight(lights, 0, 1, 4), 0);
  assert.equal(peakLight(lights, 3, 0, 4), 0);
  assert.equal(peakLight(lights, 3, 1, 4), 244);
});

test('tile batches deliver ready pages out of order across arbitrary chunk boundaries', async () => {
  const stream = new ReadableStream({
    start(controller) {
      // A page split across reads, a missing tile, and a new header
      // sharing a chunk with the previous image.
      for (const bytes of [[2,0],[0,0,3,1],[2,3,0,0,0,0,0,1],[0],[0,0,1,42]]) {
        controller.enqueue(Uint8Array.from(bytes));
      }
      controller.close();
    }
  });
  const received = [];
  await readTileStream(stream,3,(i,blob)=>received.push([i,blob]));
  assert.deepEqual(received.map(([i,blob])=>[i,blob?.size]),[[2,3],[0,undefined],[1,1]]);
  assert.deepEqual([...new Uint8Array(await received[0][1].arrayBuffer())],[1,2,3]);
  for (const invalid of [[0,0,0,0,1], [2,0,0,0,0], [0,0,0,0,0,0,0,0,0,0], [0,1,0,0,0]]) {
    await assert.rejects(readTileStream(new Blob([Uint8Array.from(invalid)]).stream(),1,()=>{}));
  }
});

function terrainFixture(t, maxTextureSize = 4096) {
  const requests = [], copies = [];
  const original = { document: globalThis.document, Image: globalThis.Image };
  t.after(() => {
    for (const [k, v] of Object.entries(original)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  });
  globalThis.Image = class {
    naturalWidth = 512;
    naturalHeight = 512;
    set src(url) {
      if (url.includes('surface/')) this.naturalWidth = this.naturalHeight = 256;
      requests.push({ url, image: this });
    }
  };
  globalThis.document = { createElement: () => ({
    getContext() {
      return {
        drawImage() {},
        getImageData: () => ({ data: new Uint8Array(512 * 256 * 4) }),
      };
    },
  }) };
  const atlases=[];
  const renderer = {
    capabilities: { maxTextureSize },
    initTexture(texture) { if(texture.isFramebufferTexture)atlases.push(texture); },
    copyTextureToTexture(source, atlas, region, destination, srcLevel, dstLevel) {
      assert.equal(source.flipY, false);
      assert.equal(source.colorSpace, atlas.colorSpace);
      assert.equal(srcLevel, dstLevel);
      assert.equal(srcLevel, copies.length % 5);
      copies.push(source.image.opaque);
    },
  };
  const camera = new THREE.PerspectiveCamera(50, 1.78, 0.0001, 100);
  camera.position.set(1.07, 0, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return { requests, copies, camera, atlases, tiles: createTerrain(renderer, false, {}) };
}

test('a transparent night tile replaces the previous mip pixels and fading does not re-upload the page table', t => {
  const { requests, copies, camera, tiles, atlases } = terrainFixture(t);
  const { detailPages, tileFade } = tiles.uniforms;
  const pages = detailPages.value;
  const tick = now => tiles.update(camera, 1080, new THREE.Vector3(-1, 0, 0), now, true);
  tick(0);
  assert.equal(atlases.length,0,'no atlas while imagery is in flight');
  assert.equal(tiles.uniforms.detailAtlas.value,null);
  for (const [i, opaque] of [true, false].entries()) {
    const { url, image } = requests.shift();
    assert.match(url, /^\/orbit-tiles\/night\//);
    image.opaque = opaque;
    image.onload();
    pages.clearUpdateRanges();
    tick(10 + i * 10);
    assert.equal(atlases.length,1,'reuse the same atlas on every upload');
    assert.equal(tiles.uniforms.detailAtlas.value,atlases[0]);
    assert.deepEqual(copies.splice(0), Array(5).fill(opaque));
    const bytes = pages.updateRanges.reduce((sum, range) => sum + range.count, 0);
    assert.ok(bytes > 0 && bytes < pages.image.data.byteLength / 100);
  }
  const version = pages.version;
  tick(100);
  assert.ok(tileFade.value[0] > 0 && tileFade.value[0] < 1);
  tick(300);
  assert.equal(tileFade.value[0], 1);
  assert.equal(pages.version, version);
});

test('zoom plans for the destination, pipelines tiles and discards obsolete uploads', t => {
  // A direct zoom should request both base and detailed imagery at the
  // destination before the animated camera reaches that distance.
  const { requests, copies, camera, tiles: globe } = terrainFixture(t);
  camera.position.set(3, 0, 0);
  camera.updateMatrixWorld();
  const daylight = new THREE.Vector3(1, 0, 0);
  const zoom = now => globe.update(camera, 1430, daylight, now, true, null, 0, false, 1.035);
  zoom(0);
  assert.equal(requests.length, 5);
  assert.match(requests[0].url, /day\/7\//);
  assert.ok(requests.some(request => request.url.includes('surface/9/')));
  for (const request of requests.slice()) request.image.onload();
  assert.equal(requests.length, 10, 'new requests start before the next frame');
  assert.equal(new Set(requests.map(request => request.url)).size, requests.length);
  zoom(30);
  assert.ok(copies.length >= 5 && copies.length <= 20);
  const done = copies.length;
  globe.update(camera, 1430, daylight, 40, false);
  for (const request of requests.slice(5)) request.image.onload();
  assert.equal(copies.length, done, 'discard stale work on leaving the close view');
});

test('a banked flight keeps a base under refinements and across distant terrain on a 4096px atlas', t => {
  const { requests, camera, tiles } = terrainFixture(t);
  tiles.setWeather({});
  camera.aspect = 3840 / 1430;
  camera.fov = 48;
  camera.updateProjectionMatrix();
  camera.lookAt(1.07 - Math.sin(0.5), 0, -Math.cos(0.5));
  camera.rotateZ(-0.115);
  camera.updateMatrixWorld();
  const daylight = new THREE.Vector3(1, 0, 0);
  const tick = now => tiles.update(camera, 1430, daylight, now, true, null, 0, false);
  tick(0);
  assert.ok(requests.every(({ url }) => /day\/[45]\//.test(url)), 'load the overview first');
  for (let frame = 1; frame <= 80; frame++) {
    for (const request of requests.splice(0)) request.image.onload();
    tick(frame * 30);
  }
  const { detailPages, pageRegions } = tiles.uniforms;
  const { data, width } = detailPages.value.image;
  const region = pageRegions.value[0];
  let covered = 0, distant = 0, refined = 0;
  // Independently sample the drawn Earth on a denser grid than the planner.
  const ray = new THREE.Raycaster();
  const sphere = new THREE.Sphere(new THREE.Vector3(), 1);
  const point = new THREE.Vector3();
  for (let y = -59; y < 60; y++) for (let x = -120; x <= 120; x++) {
    ray.setFromCamera({ x: x / 120, y: y / 60 }, camera);
    ray.ray.direction.y *= 6378.137 / 6356.752;
    ray.ray.direction.normalize();
    if (!ray.ray.intersectSphere(sphere, point)) continue;
    const distance = point.distanceTo(camera.position) * 6378.137;
    const u = 0.5 + Math.atan2(-point.z, point.x) / (2 * Math.PI);
    const v = 0.5 - Math.atan2(point.y * 6378.137 / 6356.752, Math.hypot(point.x, point.z)) / Math.PI;
    const i = 4 * (Math.floor(u * region.x) + width * Math.floor(v * region.y));
    if (distance > 1350 && distance < 1900) {
      distant++;
      if (data[i]) covered++;
    }
    if (data[i + 1] === 7) {
      refined++;
      assert.ok(data[i + 2] > 0 && data[i + 3] < 7, 'native page has a resident fallback');
    }
  }
  assert.ok(distant > 400 && covered / distant > 0.97, 'cover the far side of the visible ground');
  assert.ok(refined > 6000, 'preserve high resolution near the camera');
});

function landPage(tiles, u, v) {
  const {detailPages, pageRegions} = tiles.uniforms;
  const {data, width} = detailPages.value.image;
  const [, , land, cloud] = pageRegions.value;
  const x = Math.floor(u * land.x), y = Math.floor(v * land.y);
  const side = land.x / width, across = width / side;
  const dir = 4 * ((land.z + Math.floor(y / side)) * width + Math.floor(x / side));
  const block = data[dir] + data[dir + 1] * 256 - 1;
  if (block < 0) return -2;
  const row = cloud.z + cloud.y + Math.floor(block / across) * side + y % side;
  return 4 * (row * width + block % across * side + x % side);
}

test('a fast approach requests the final lens footprint and keeps the regional fallback behind z13', t => {
  const {requests, camera, tiles} = terrainFixture(t, 8192);
  camera.position.set(3, 0, 0);
  camera.updateMatrixWorld();
  const tick = now => tiles.update(camera, 1080, new THREE.Vector3(1,0,0), now, true, null, 0, false, 1.0028, 10.25);
  tiles.setWeather({});
  tick(0);
  const urls = [];
  for (let frame=1; frame<18; frame++) {
    for (const request of requests.splice(0)) {
      urls.push(request.url);
      request.image.onload();
    }
    tick(frame*30);
  }
  const fine = urls.filter(url => url.includes('/surface/13/'));
  assert.ok(fine.length >= 4 && fine.length <= 12, fine.join(', '));
  assert.ok(urls.slice(0, 8).some(url => url.includes('/surface/13/')));
  const {data, width, height} = tiles.uniforms.detailPages.value.image;
  assert.ok(width <= 1024 && height <= 2048);
  for (const url of fine) {
    const [y,x] = url.split('/').slice(-2).map(Number);
    const i = landPage(tiles, (x + 0.5) / 16384, (y + 0.5) / 8192);
    assert.ok(i >= 0);
    assert.equal(data[i+1] & 15, 13);
    assert.equal(data[i+3] & 15, 11);
  }
});

test('a resting Earth view reuses the visible set while uploads, weather and lighting still advance', t => {
  const {requests, copies, camera, tiles} = terrainFixture(t);
  const sun = new THREE.Vector3(1,0,0);
  const matrix = camera.matrixWorldInverse;
  let visits = 0;
  Object.defineProperty(camera, 'matrixWorldInverse', {get() { visits++; return matrix; }});
  const tick = now => tiles.update(camera, 1080, sun, now, true, null, 0, false, 1.07);
  tick(0);
  const initial = visits;
  assert.ok(initial > 0);
  requests.shift().image.onload();
  tick(300);
  tick(600);
  assert.ok(copies.length > 0);
  assert.equal(visits, initial);
  tiles.setWeather({});
  tick(601);
  assert.ok(visits > initial);
  const refreshed = visits;
  sun.set(-1,0,0);
  tick(901);
  assert.ok(visits > refreshed);
});

test('a globe pan prefetches across the date line without treating a jump as motion', t => {
  const {requests, camera, tiles} = terrainFixture(t,8192);
  tiles.setWeather({});
  camera.fov = 10.25;
  camera.updateProjectionMatrix();
  const sun = new THREE.Vector3(-1,0,0);
  let now = 0;
  function at(column) {
    const angle = column * (2*Math.PI/16384) - Math.PI;
    camera.position.set(Math.cos(angle),0,-Math.sin(angle)).multiplyScalar(1.0028);
    camera.lookAt(0,0,0);
    camera.updateMatrixWorld();
    const urls = [];
    for (let frame=0;frame<15;frame++) {
      tiles.update(camera,1080,sun,now+frame*5,true,null,0,false,1.0028);
      for (const {url,image} of requests.splice(0)) {
        if (url.includes('/surface/13/')) urls.push(Number(url.split('/').at(-1)));
        image.onload();
      }
    }
    now += 100;
    return urls;
  }
  const start = at(16383.8);
  assert.ok(start.includes(16383) && start.includes(0) && !start.includes(2));
  const ahead = at(0.4);
  assert.ok(ahead.includes(2), JSON.stringify(ahead));
  const jump = at(100.4);
  assert.ok(jump.length && !jump.includes(102), JSON.stringify(jump));
});

test('a desktop flight loads native imagery and fine land detail across the far visible strip', t => {
  const {requests, camera, tiles} = terrainFixture(t, 8192);
  camera.aspect = 3840 / 1430;
  camera.fov = 48;
  camera.updateProjectionMatrix();
  camera.lookAt(1.07 - Math.sin(0.5), 0, -Math.cos(0.5));
  camera.rotateZ(-0.115);
  camera.updateMatrixWorld();
  tiles.setWeather({});
  const sun = new THREE.Vector3(1,0,0);
  for(let frame=0;frame<110;frame++){
    for(const request of requests.splice(0)) request.image.onload();
    tiles.update(camera,1430,sun,frame*30,true,null,0,false);
  }
  const {detailPages, pageRegions, atlasGrid} = tiles.uniforms;
  const {data, width} = detailPages.value.image;
  const slots = atlasGrid.value.x * atlasGrid.value.y;
  assert.ok(slots <= 255 && slots > 100);
  const ray = new THREE.Raycaster(), planet = new THREE.Sphere(new THREE.Vector3(),1);
  const point = new THREE.Vector3();
  let far=0, native=0, fine=0;
  for(let y=-60;y<=60;y++) for(let x=-120;x<=120;x++){
    ray.setFromCamera({x:x/120, y:y/60},camera);
    ray.ray.direction.y *= 6378.137/6356.752;
    ray.ray.direction.normalize();
    if(!ray.ray.intersectSphere(planet,point)) continue;
    const km = point.distanceTo(camera.position)*6378.137;
    if(km < 1350 || km > 1900) continue;
    far++;
    const u=0.5+Math.atan2(-point.z,point.x)/(2*Math.PI);
    const v=0.5-Math.atan2(point.y*6378.137/6356.752,Math.hypot(point.x,point.z))/Math.PI;
    for(const layer of [0,2]){
      const region=pageRegions.value[layer];
      const offset=layer === 2 ? landPage(tiles, u, v)
        : 4*(Math.floor(u*region.x)+width*(region.z+Math.floor(v*region.y)));
      if (offset < 0) continue;
      const id = data[offset] + (data[offset+1] >> 4) * 256;
      const base = tiles.uniforms.landStart.value;
      assert.ok(layer === 2 ? id <= base + 4*(slots-base) : id <= base);
      if(layer===0 && data[offset+1]===7) native++;
      if(layer===2 && (data[offset+1]&15)>=8) fine++;
    }
  }
  assert.ok(far>400 && native/far>0.95 && fine/far>0.85, JSON.stringify({far,native,fine}));
});
