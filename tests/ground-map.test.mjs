import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import { rideState, satelliteRecord } from '../public/astro.mjs';
import { flashPoint, groundTrack, projectGround } from '../public/ground-map.mjs';
import { createMapSurface, sampleChannel, visibleTiles } from '../public/map-surface.mjs';

const epoch = Date.UTC(2026, 11, 13, 12);
const orbit = (motion = 15.5, inclination = 51.6) =>
  satelliteRecord(['90001', 'TEST', epoch, motion, 0.0001, inclination, 0, 0, 0, 0, 0, 0], satellite);
const position = (record, time) => rideState(record, { latitude: 0, longitude: 0 }, time, satellite, null, () => ({ x: 1, y: 0, z: 0 }));

test('north-up map wraps eastbound and westbound tracks at the antimeridian', () => {
  assert.deepEqual(projectGround({ latitude: 90, longitude: -180 }), { x: 0, y: 0 });
  assert.deepEqual(projectGround({ latitude: -90, longitude: 180 }), { x: 1, y: 1 });
  const west = projectGround({ latitude: 0, longitude: -179 });
  const east = projectGround({ latitude: 0, longitude: 179 });
  assert.ok(projectGround({ latitude: 0, longitude: 179 }, west.x).x < 0);
  assert.ok(projectGround({ latitude: 0, longitude: -179 }, east.x).x > 1);
});

test('the live and predicted positions agree with the ride-along at each sample time', () => {
  for (const record of [orbit(), orbit(2.01, 63.4), orbit(1.0027, 0.05)]) {
    const initial = { ...record };
    const copy = { ...record };
    const path = groundTrack(record, satellite);
    const step = path.minutes * 60000 / 180;
    const time = epoch + 12345;
    const state = position({ ...record }, time);
    const { here, past, future } = path.at(time, state);
    assert.deepEqual(here, projectGround(state));
    assert.equal(past[0], here);
    assert.equal(future[0], here);
    for (const arc of [past, future]) {
      assert.equal(arc.length, 181);
      for (let i = 1; i < arc.length; i++) {
        assert.ok(Math.abs(arc[i].x - arc[i - 1].x) <= 0.5);
        const slot = Math.floor(time / step) + (arc === future ? i : 1 - i);
        const expected = projectGround(position(copy, slot * step), arc[i - 1].x);
        assert.ok(Math.hypot(arc[i].x - expected.x, arc[i].y - expected.y) < 1e-10);
      }
    }
    assert.deepEqual(record, initial);
  }
});

test('sliding window reuses SGP4 samples and handles a jump back to live', () => {
  let calls = 0;
  const record = orbit();
  const path = groundTrack(record, { ...satellite, sgp4(...args) { calls++; return satellite.sgp4(...args); } });
  const snapshot = time => path.at(time, position(record, time));
  const original = snapshot(epoch);
  assert.equal(calls, 360);
  snapshot(epoch + path.minutes * 60000 / 180);
  assert.equal(calls, 361);
  snapshot(epoch + 86400000);
  assert.equal(calls, 721);
  assert.deepEqual(snapshot(epoch), original);
});

test('an invalid prediction ends the line without drawing through the gap', () => {
  const record = orbit();
  const path = groundTrack(record, { ...satellite, sgp4: (r, t) => t > 5 ? null : satellite.sgp4(r, t) });
  const { past, future } = path.at(epoch, position(record, epoch));
  assert.ok(future.length > 1 && future.length < 30);
  assert.equal(past.length, 181);
});

test('weather channels face north and align across neighbouring tiles', () => {
  const texture = { width: 8, height: 4, data: Uint8Array.from({ length: 32 }, (_, i) => i) };
  assert.deepEqual([...sampleChannel(texture, { x: 1, y: 0 }, 4, 2)], [26, 27, 18, 19]);
  assert.deepEqual([...sampleChannel(texture, { x: 2, y: 0 }, 4, 2)], [28, 29, 20, 21]);
  assert.deepEqual([...sampleChannel(texture, { x: 2, y: 1 }, 4, 2)], [12, 13, 4, 5]);
  assert.deepEqual([...sampleChannel(texture, { x: 0, y: 0 }, 2, 2)], [20, 22, 4, 6]);
});

test('magnified lights interpolate through the date line and clamp at the poles', () => {
  const texture = { width: 4, height: 2, data: Uint8Array.of(0, 0, 0, 0, 40, 80, 120, 160) };
  const west = sampleChannel(texture, { x: 0, y: 0 }, 2, 4);
  const east = sampleChannel(texture, { x: 1, y: 0 }, 2, 4);
  assert.deepEqual([...west.slice(0, 4)], [70, 50, 70, 90]);
  assert.deepEqual([...east.slice(0, 4)], [110, 130, 150, 130]);
  assert.deepEqual([...east.slice(-4)], [0, 0, 0, 0]);
});

test('Follow limits requests, promotes loaded lights over the fallback and discards work on toggle or close', t => {
  const original = { Image: globalThis.Image, document: globalThis.document };
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  const requests = [], colors = [];
  globalThis.Image = class {
    naturalWidth = 512;
    naturalHeight = 512;
    set src(url) { requests.push({ url, image: this }); }
  };
  globalThis.document = { createElement: () => ({
    getContext() {
      return {
        canvas: this, drawImage() {}, clearRect() {},
        getImageData: () => ({ data: new Uint8Array(this.width ** 2 * 4).fill(255) }),
        createImageData: () => ({ data: new Uint8ClampedArray(this.width ** 2 * 4) }),
        putImageData: image => colors.push(image.data[0]),
      };
    },
  }) };
  const surface = createMapSurface({ terrain: { width: 4096 }, cities: { width: 40, height: 20, data: new Uint8Array(800) } });
  const ctx = { canvas: { width: 200, height: 100 }, setTransform() {}, drawImage() {}, fillRect() {} };
  const view = { width: 800, w: 200, h: 100, left: -300, top: -150 };
  const draw = (night, x = -1) => surface.draw(ctx, view, { sun: { x, y: 0, z: 0 } }, epoch, { night });
  draw(true, 1);
  assert.equal(requests.length, 0);
  draw(true);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(r => r.url.startsWith('/orbit-tiles/night/4/')));
  assert.ok(colors.every(red => red === 3));
  requests[0].image.onload();
  assert.equal(requests.length, 3);
  assert.ok(surface.dirty);
  colors.length = 0;
  draw(true);
  assert.deepEqual(colors, [255]);
  assert.ok(!surface.dirty);
  draw(false);
  requests[1].image.onload();
  requests[2].image.onload();
  assert.equal(requests.length, 3);
  assert.ok(!surface.dirty);
  draw(true);
  surface.release();
  requests[3].image.onload();
  requests[4].image.onload();
  assert.equal(requests.length, 5);
  assert.ok(!surface.dirty);
});

test('overcast hides road detail on the map, with light restored when clouds are hidden', t => {
  const original = globalThis.document;
  t.after(() => {
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  });
  globalThis.document = { createElement: () => ({
    getContext() {
      return {
        createImageData: () => ({ data: new Uint8ClampedArray(this.width ** 2 * 4) }),
        putImageData: image => { this.pixels = image.data; },
      };
    },
  }) };
  const width = 256, height = 128;
  const cities = { width, height, data: Uint8Array.from({ length: width * height }, (_, i) => (i % 2) * 255) };
  const assets = { terrain: { width }, cities };
  const surface = createMapSurface(assets);
  let pair;
  const ctx = { canvas: { width, height }, setTransform() {}, fillRect() {},
    drawImage(image, x, y) {
      if (x === width / 2 && y === height / 2) pair = [image.pixels[0], image.pixels[4]];
    } };
  function draw(amount) {
    if (amount !== null) assets.clouds = { width, height, data: new Uint8Array(width * height).fill(amount) };
    surface.draw(ctx, { width, w: width, h: height, left: 0, top: 0 },
      { sun: { x: -1, y: 0, z: 0 } }, epoch, { clouds: amount !== null, night: true });
    return pair;
  }
  const clear = draw(0), thin = draw(95), thick = draw(235);
  assert.deepEqual(clear, [3, 255]);
  assert.ok(thin[1] - thin[0] > 100 && thin[1] < clear[1]);
  assert.ok(Math.abs(thick[1] - thick[0]) <= 1);
  assert.deepEqual(draw(null), clear);
  surface.release();
});

test('the detail and weather grids wrap with the view without loading the far side', () => {
  for (const left of [100, -700]) {
    const view = { left, top: -150, width: 800, w: 200, h: 100 };
    for (const columns of [20, 32]) {
      const tiles = visibleTiles(view, columns);
      assert.equal(tiles.length, new Set(tiles.map(t => t.key)).size);
      assert.ok(tiles.length < columns * columns / 12);
      assert.ok(tiles.some(t => t.x === columns - 1) && tiles.some(t => t.x === 0));
      for (const t of tiles) {
        assert.ok(t.left < 200 && t.left + t.size > 0 && t.top < 100 && t.top + t.size > 0);
        assert.ok(t.y >= 0 && t.y < columns / 2);
      }
    }
  }
});

test('lightning uses the observed time, fades and clips at the viewport, and wraps in Follow', () => {
  const row = [epoch, 9, -179, 130, 800, 57];
  const world = { left: 0, top: 0, width: 360, w: 360, h: 180 };
  const initial = flashPoint(row, epoch, world);
  assert.ok(Math.abs(initial.x - 1) < 1e-10 && initial.y === 81);
  assert.ok(flashPoint(row, epoch + 700, world).alpha < initial.alpha);
  assert.equal(flashPoint(row, epoch - 1, world), null);
  assert.equal(flashPoint(row, epoch + 1450, world), null);
  const zoom = { ...world, width: 1440, left: -1260, top: -270 };
  assert.equal(flashPoint(row, epoch, zoom).x, 184);
  assert.equal(flashPoint(row, epoch, { ...zoom, left: -540 }), null);
});
