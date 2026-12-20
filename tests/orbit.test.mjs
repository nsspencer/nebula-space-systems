import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import h5 from 'h5wasm';
import { createLightning, decodeFlashes, lightningDelta } from '../lightning.mjs';
import { createFlashFeed, flashRows, mergeFlashes } from '../public/lightning-feed.mjs';
import { flashPosition } from '../public/orbit-lightning.mjs';
import { attitudeController, localFrame } from '../public/orbit-attitude.mjs';

const start = Date.UTC(2026, 11, 13, 19, 20, 20);

async function sample() {
  const { FS } = await h5.ready;
  const file = new h5.File('/glm-test.h5', 'w');
  file.create_attribute('time_coverage_start', new Date(start).toISOString());
  file.create_attribute('time_coverage_end', new Date(start + 20000).toISOString());
  file.create_attribute('platform_ID', 'G19');
  file.create_dataset({ name: 'flash_lat', data: [28.5, 17, -31, 123] });
  file.create_dataset({ name: 'flash_lon', data: [-92, 114, -50, 35] });
  file.create_dataset({ name: 'flash_quality_flag', data: [0, 3, 0, 0] });
  function packed(name, values, scale, offset) {
    const data = file.create_dataset({ name, data: new Int16Array(values) });
    data.create_attribute('_Unsigned', 'true');
    data.create_attribute('scale_factor', scale);
    data.create_attribute('add_offset', offset);
  }
  packed('flash_time_offset_of_first_event', [12000, 0, 56250, 17000], 0.0004, -5);
  packed('flash_time_offset_of_last_event', [12600, 1, 57000, 18000], 0.0004, -5);
  packed('flash_area', [4000, 500, 1800, 2000], 150000, 0);
  packed('flash_energy', [30, 18, 45, 60], 1e-15, 0);
  file.close();
  const bytes = Buffer.from(FS.readFile('/glm-test.h5'));
  FS.unlink('/glm-test.h5');
  return bytes;
}

test('GLM preserves subsecond UTC across file boundaries and rejects flagged or invalid locations', async () => {
  const bytes = await sample();
  const scan = JSON.parse(JSON.stringify(await decodeFlashes(bytes, 19, start)));
  // The LAN feed transmits all observations, including packed signed
  // storage, low-quality samples and a deliberately invalid latitude.
  assert.equal(scan.first.values[2], 56250 - 65536);
  assert.deepEqual(scan.quality, [0, 3, 0, 0]);
  assert.equal(scan.lat[3], 123);
  assert.deepEqual(flashRows(scan), [
    [start - 200, 28.5, -92, 240, 600, 30], [start + 17500, -31, -50, 300, 270, 45],
  ]);
  await assert.rejects(decodeFlashes(bytes, 18, start), /Unexpected GLM/);
  await assert.rejects(decodeFlashes(bytes, 19, start + 20000), /Unexpected GLM/);
  scan.first.fill = 56250;
  scan.lat[0] = null;
  assert.deepEqual(flashRows(scan), []);
});

test('duplicate sensors are matched once without losing separate flashes', () => {
  const east = [[100, 28, -92], [140, 28, -92], [340, 30, -120], [570, 40, -76]];
  const west = [[118, 28.1, -92], [333, 30, -120.1], [560, -10, -175]];
  assert.deepEqual(mergeFlashes(east, west), [east[0], east[1], west[1], west[2], east[3]]);
  assert.deepEqual(mergeFlashes([], west), west);
});

test('offline operation produces no synthetic lightning', async () => {
  const result = await createLightning(true)();
  assert.equal('events' in result, false);
  assert.deepEqual([createFlashFeed()(result).rows, result.east, result.west], [[], [], []]);
});

test('browser reconciles new GLM scans across boundaries and retains independent flashes during outages', async () => {
  const scan = JSON.parse(JSON.stringify(await decodeFlashes(await sample(), 19, start)));
  const next = structuredClone(scan);
  next.start += 20000;
  next.lat[0] = -31.01;
  next.lon[0] = -50;
  next.first.values[0] = 6250; // 2.5 s before file start
  next.last.values[0] = 7000;
  next.quality[2] = 1;
  // Confirm both instruments observed the same flash in the overlap.
  scan.lon[2] = next.lon[0] = -89;
  const east = new Map([[start, scan]]), west = new Map();
  const consume = createFlashFeed();
  const snapshot = revision => ({ serverTime: start + 90000, delay: 75000, ...lightningDelta(east, west, revision) });
  const first = consume(snapshot());
  assert.equal(first.rows.length, 2);
  assert.equal(first.geometry.positions.length, 24);
  assert.equal(first.geometry.indices.length, 12);
  assert.equal(first.geometry.origin, start - 200);
  assert.equal(snapshot(first.revision).scans, undefined);
  assert.equal(consume(snapshot(first.revision)).rows, undefined);
  west.set(next.start, next);
  const incremental = snapshot(first.revision);
  assert.deepEqual(incremental.scans.east, []);
  assert.equal(incremental.scans.west.length, 1);
  assert.throws(() => createFlashFeed()(incremental), /Missing GLM/);
  const both = consume(incremental);
  assert.equal(both.rows.length, 2);
  assert.equal(both.rows[1][1], -31);
  east.clear();
  const westOnly = consume(snapshot(both.revision));
  assert.equal(westOnly.rows.length, 1);
  assert.equal(westOnly.rows[0][1], -31.01);
  west.clear();
  const none = consume(snapshot(westOnly.revision));
  assert.deepEqual(none.rows, []);
  assert.equal(none.geometry.positions.length, 0);
  assert.throws(() => consume({ ...incremental, revision: 'stale' }), /revision/);
  assert.throws(() => flashRows({ ...scan, lat: [] }), /Incomplete/);
});

test('flash positions use the globe longitude convention and oblate polar radius', () => {
  assert.ok(flashPosition(0, -90)[2] > 1);
  assert.ok(flashPosition(0, 90)[2] < -1);
  assert.ok(Math.abs(flashPosition(90, 0)[1] * 6378.137 - 6367.752) < 0.001);
});

const sun = new Vector3(1, 0.3, -0.5).normalize();
test('LVLH keeps both bus faces at nadir through a full inclined orbit with radial velocity', () => {
  for (const starlink of [true, false]) {
    const control = attitudeController();
    control.setMode('lvlh');
    for (let i = 0; i <= 360; i++) {
      const a = i * Math.PI / 180;
      const r = new Vector3(Math.cos(a), 0.8 * Math.sin(a), -0.6 * Math.sin(a));
      const v = new Vector3(-Math.sin(a), 0.8 * Math.cos(a), -0.6 * Math.cos(a)).addScaledVector(r, 0.28);
      const frame = localFrame(r, v);
      assert.ok(Math.abs(frame.forward.dot(r)) < 1e-10);
      const q = control.update(frame, sun, i / 500, starlink ? 'starlink' : 'goes', i * 100);
      const face = starlink ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
      assert.ok(face.applyQuaternion(q).dot(r) < -0.999999);
    }
  }
});

test('Sun pointing slews smoothly and inertial hold cancels Earth rotation', () => {
  const control = attitudeController();
  const frame = localFrame(new Vector3(1, 0, 0), new Vector3(0, 0, -1));
  const initial = control.update(frame, sun, 0, 'starlink', 0).clone();
  control.setMode('solar');
  const turn = control.update(frame, sun, 0, 'starlink', 100);
  assert.ok(initial.angleTo(turn) > 0 && initial.angleTo(turn) <= 0.086);
  for (let i = 2; i < 50; i++) control.update(frame, sun, 0, 'starlink', i * 100);
  const reference = new Vector3(0, 1, 0).applyQuaternion(turn);
  assert.ok(reference.dot(sun) > 0.999999);
  control.setMode('inertial');
  control.update(frame, sun, 0.3, 'starlink', 5000);
  const held = control.update(frame, sun, 0.34, 'starlink', 5100);
  const vector = new Vector3(0, 1, 0).applyQuaternion(held).applyAxisAngle(new Vector3(0, 1, 0), 0.04);
  assert.ok(vector.distanceTo(reference) < 1e-6);
});
