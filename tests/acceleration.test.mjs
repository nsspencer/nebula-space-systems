import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as js from 'satellite.js';
import * as wasm from 'satellite-bulk';
import { prepareCatalog, skyFrame, skyInterval } from '../public/astro.mjs';
import { catalogPropagator } from '../public/sgp4-batch.mjs';
import { decodeSky, skyEncoder } from '../public/sky-packet.mjs';
import { catalogLayers, orbitalSnapshot } from '../public/orbit-catalog.mjs';

const epoch = Date.UTC(2026, 11, 13, 12);
const observer = { latitude: 0, longitude: 0 };
const records = Array.from({ length: 240 }, (_, i) => [
  String(90000 + i), 'TEST ' + i, epoch, i % 4 ? 15.43 : 1.0027, 0.0001, 0.01, 0, 0, i * 1.5, 0, 0, 0,
]);
const chart = (cat, time, lib, trails = true) => ({
  ...skyFrame(cat, observer, time, lib, { trails, margin: 1.5 }), bodies: [],
});

test('live near-Earth records share only zero deep-space terms and reproduce scalar states',()=>{
  const live=catalogLayers(js).refresh({elements:records}), original=prepareCatalog(records,js);
  assert.equal(Object.hasOwn(live.get('90001').satrec,'d2201'),false);
  assert.equal(Object.hasOwn(live.get('90000').satrec,'d2201'),true);
  for(const [id,{satrec:r}] of live){
    const ref=original.get(id).satrec;
    for(const field of Object.keys(ref))assert.equal(r[field],ref[field],field);
    for(const minutes of [-1440,0,123.1234,10080])assert.deepEqual(js.sgp4(r,minutes),js.sgp4(ref,minutes));
  }
});

test('WASM batches agree with JS for mixed orbits and reordered catalog updates', async t => {
  const engine = catalogPropagator(js, async () => ({ ...wasm, runtime: await wasm.createSingleThreadRuntime() }));
  await engine.initialize();
  t.after(() => engine.dispose());
  for (const data of [records, records.slice(22).reverse(), records]) {
    const cat = catalogLayers(js).refresh({elements:data});
    engine.setCatalog(cat);
    assert.equal(engine.mode, 'wasm');
    for (const time of [epoch, epoch + 754309, epoch - 92011]) {
      const lib = engine.at(time);
      assert.notEqual(lib, js);
      const first = chart(cat, time, js);
      const second = chart(cat, time, lib);
      assert.deepEqual(first.visible.map(p => p.id), second.visible.map(p => p.id));
      assert.equal(first.paths.length, second.paths.length);
      for (const [i, p] of first.points.entries()) {
        const q = second.points[i];
        assert.ok(Math.hypot(q.x - p.x, q.y - p.y) < 1e-6);
        assert.ok(Math.abs(q.rangeRate - p.rangeRate) < 1e-5);
      }
      const view = { position: [1.08,0,0], forward: [-1,0,0], right: [0,1,0], up: [0,0,1], tanX: 1, tanY: 0.7 };
      const original = orbitalSnapshot(cat, time, '90005', view, true, js);
      const batch = orbitalSnapshot(cat, time, '90005', view, true, lib);
      for (const key of ['heads', 'lines']) {
        assert.equal(batch[key].length, original[key].length);
        for (const [i, v] of original[key].entries()) assert.ok(Math.abs(v - batch[key][i]) < 1e-6);
      }
    }
  }
  engine.setCatalog(new Map());
  assert.equal(engine.at(epoch), js);
});

test('slow objects share four samples across intervening times and resample after a jump', async t => {
  let runs = 0;
  class Counted extends wasm.BulkPropagator {
    run(...args) { runs++; return super.run(...args); }
  }
  const engine = catalogPropagator(js, async () => ({
    ...wasm, runtime: await wasm.createSingleThreadRuntime(), BulkPropagator: Counted,
  }));
  t.after(() => engine.dispose());
  await engine.initialize();
  const cat = prepareCatalog(records.filter(r => r[3] < 2), js);
  engine.setCatalog(cat);
  const check = offset => {
    const time = epoch + offset;
    const lib = engine.at(time);
    assert.notEqual(lib, js);
    for (const { satrec } of cat.values()) {
      const minutes = (time / 86400000 + 2440587.5 - satrec.jdsatepoch) * 1440;
      const exact = js.sgp4(satrec, minutes);
      const cached = lib.sgp4(satrec, minutes);
      for (const k of ['x', 'y', 'z']) {
        assert.ok(Math.abs(cached.position[k] - exact.position[k]) < 0.00001);
        assert.ok(Math.abs(cached.velocity[k] - exact.velocity[k]) < 1e-8);
      }
    }
  };
  for (const offset of [0, 4500, 10000, 19999]) check(offset);
  assert.equal(runs, 4);
  check(20000);
  assert.equal(runs, 5);
  check(-95555);
  assert.equal(runs, 9);
});

test('missing WASM and a runtime failure both preserve propagation and release allocations', async () => {
  const log = [];
  const absent = catalogPropagator(js, async () => { throw Error('unavailable'); }, () => log.push('missing'));
  await absent.initialize();
  assert.equal(absent.at(epoch), js);
  const broken = catalogPropagator(js, async () => ({
    runtime: { dispose() { log.push('runtime'); } }, EciBaseCalculator: class {},
    BulkPropagator: class {
      setSatRecs() {} setDates() {} run() { throw Error('trap'); }
      dispose() { log.push('propagator'); }
    },
  }), () => log.push('failed'));
  await broken.initialize();
  broken.setCatalog(prepareCatalog(records, js));
  assert.equal(broken.at(epoch), js);
  assert.equal(broken.at(epoch + 1000), js);
  assert.deepEqual(log, ['missing', 'propagator', 'propagator', 'runtime', 'failed']);
});

test('transferred sky samples retain selection and fading paths across buffer reuse and trail toggles', () => {
  const cat = prepareCatalog(records, js);
  const encode = skyEncoder(), dict = [];
  const key = (t, spare, trails) => {
    const source = chart(cat, t, js, trails);
    const packet = encode(source, spare);
    const transfer = [packet.heads.buffer, packet.knots.buffer];
    const decoded = decodeSky(structuredClone(packet, { transfer }), dict);
    assert.equal(packet.heads.byteLength, 0);
    assert.equal(decoded.featured.id, source.featured.id);
    return { decoded, source };
  };
  const a = key(epoch), b = key(epoch + 1000);
  const interpolated = skyInterval(a.decoded, b.decoded)(epoch + 450);
  const original = skyInterval(a.source, b.source)(epoch + 450);
  assert.deepEqual(interpolated.visible.map(p => p.id), original.visible.map(p => p.id));
  assert.equal(interpolated.paths.length, original.paths.length);
  key(epoch + 2000, a.decoded.buffers, false);
  assert.equal(a.decoded.buffers[0].byteLength, 0);
  for (const [i, path] of original.paths.entries()) {
    const rendered = interpolated.paths[i];
    assert.equal(rendered.focus, path.focus);
    if (path.future) assert.deepEqual(rendered.points, path.points);
    else {
      assert.equal(rendered.coords.length, path.points.length * 3);
      path.points.flat().forEach((v, j) => assert.ok(Math.abs(rendered.coords[j] - v) < 2e-7));
    }
  }
  assert.equal(dict.length, new Set(dict.map(p => p.id)).size);
});
