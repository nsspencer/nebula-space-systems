import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import * as wasm from 'satellite-bulk';
import * as THREE from 'three';
import { catalogLayers, globeBuffer, orbitalSnapshot, searchGlobe } from '../public/orbit-catalog.mjs';
import { catalogFacets, prepareCatalog, rideState, satelliteRecord, skyFrame, stateAt } from '../public/astro.mjs';
import { EARTH_MU, trajectoryBounds, validateTrajectory } from '../public/trajectory.mjs';
import { createGlobeObjects, sampleOrbitTrace } from '../public/orbit-objects.mjs';
import { groundTrack } from '../public/ground-map.mjs';
import { catalogPropagator } from '../public/sgp4-batch.mjs';
import { computeOrbitAnalysis } from '../public/orbit-analysis.mjs';

const epoch = Date.UTC(2026, 1, 1);
const feed = (version, name = 'Live') => ({
  version, sources: [{ key: 'full' }], objects: { '100': ['US', 'payload', ['Weather'], 'LEO'] },
  elements: [['100', name, epoch + version * 10000, 15.2, .002, 40, 31, 56, 90, 0, 0, 0]],
});
const pin = ['100', 'Original', epoch, 15.7, .001, 51.2, 30, 10, 155, 0, 0, 0, 'payload', 'ESA', 'LEO', ['Science']];
const globe = catalog => orbitalSnapshot(catalog, epoch, null, { globe: true }, true, satellite);
const id = '3000000001';
const custom = (options, e = 0) => [id, 'Demo', epoch, 12, e, 0, 0, 0, 0, 0, 0, 0,
  'payload', '', 'LEO', ['Project'], { frame: 'TEME', timeScale: 'UTC', ...options }];
const arc = () => custom({ kind: 'ephemeris', color: '#1289ff', samples: [
  [epoch, 7000, 0, 0, 0, 6, 1],
  [epoch + 10000, 6999, 70, 10, -.2, 8, 1],
  [epoch + 20000, 6996, 160, 20, -.4, 10, 1],
] });
const look = (track, time) => rideState(track, { latitude: 0, longitude: 0 }, time, satellite, null, () => null);

test('project markers use the footprint Earth orientation for position and velocity', () => {
  const row = custom({ kind: 'ideal', propagator: 'advanced',
    forces: { dut1Seconds: 0.38, xpArcsec: 0.14, ypArcsec: 0.42 } });
  const catalog = prepareCatalog([row], satellite);
  const { position: p, track: v } = look(catalog.get(id).satrec, epoch);
  const expected = [p.x, p.z, -p.y, v.x + 7.292115e-5 * p.y, v.z, -v.y + 7.292115e-5 * p.x];
  const { heads } = globe(catalog);
  expected.forEach((value,i) => assert.ok(Math.abs(heads[i] * 6378.137 - value) < (i < 3 ? 0.001 : 1e-6)));
});

test('isolated GP view changes reuse the initialized batch only for identical ordered elements',()=>{
  const layers=catalogLayers(satellite);
  const rows=[structuredClone(pin),['101',...structuredClone(pin.slice(1))]];
  const first=layers.scenario(rows,true);
  assert.equal(layers.scenario(structuredClone(rows),true),first);
  assert.equal(layers.refresh(feed(1)),first);
  rows[0][15][0]='Weather';
  const metadata=layers.scenario(rows,true);
  assert.notEqual(metadata,first);
  rows[0][8]+=2;
  const changed=layers.scenario(rows,true);
  assert.notEqual(changed,metadata);
  assert.notDeepEqual(globe(changed).heads,globe(metadata).heads);
  assert.notEqual(layers.scenario(rows.reverse(),true),changed);
  assert.notEqual(layers.scenario(rows,false),changed);
  const customRows=[arc()];
  assert.notEqual(layers.scenario(customRows,true),layers.scenario(customRows,true));
});

test('pinned elements are authoritative before a feed, across updates and until the scenario closes', () => {
  const layers = catalogLayers(satellite);
  const initial = layers.scenario([pin]);
  const previous = globe(initial);
  assert.equal(layers.record('100', true), null);
  assert.deepEqual(searchGlobe(initial, '', 10, layers.pinnedIds), [{ id: '100', name: 'Original', orbit: 'LEO' }]);
  for (const version of [1, 2]) {
    const data = feed(version);
    const before = structuredClone(data);
    const merged = layers.refresh(data);
    assert.equal(merged.size, 1);
    assert.equal(layers.metadata.version, version);
    assert.deepEqual(layers.record('100'), pin);
    assert.equal(layers.record('100', true)[2], epoch + version * 10000);
    assert.deepEqual(globe(merged).heads, previous.heads);
    assert.deepEqual(catalogFacets(merged).owner, ['ESA']);
    assert.deepEqual(data, before);
  }
  assert.throws(() => layers.scenario([pin, pin]));
  assert.deepEqual(layers.record('100'), pin);
  const restored = layers.scenario([]);
  assert.equal(layers.record('100')[1], 'Live');
  assert.deepEqual(layers.record('100'), layers.record('100', true));
  assert.deepEqual(catalogFacets(restored).purpose, ['Weather']);
  assert.notDeepEqual(globe(restored).heads, previous.heads);
});

test('circular and eccentric ideal orbits use two-body dynamics at their stated TEME epoch', () => {
  const radius = Math.cbrt(EARTH_MU * (7200 / (2 * Math.PI)) ** 2);
  for (const e of [0, 0.1]) {
    const track = satelliteRecord(custom({ kind: 'ideal' }, e), satellite);
    const now = stateAt(track, epoch, satellite);
    assert.ok(Math.abs(now.position.x - radius * (1 - e)) < 1e-8);
    assert.ok(Math.abs(now.velocity.y - Math.sqrt(EARTH_MU * (1 + e) / (radius * (1 - e)))) < 1e-9);
    const opposite = stateAt(track, epoch + 3600000, satellite);
    assert.ok(Math.abs(opposite.position.x + radius * (1 + e)) < 1e-8);
    assert.ok(Math.abs(opposite.position.y) < 1e-8);
    const repeat = stateAt(track, epoch + 7200000, satellite);
    assert.ok(Math.abs(repeat.position.x - now.position.x) < 1e-8);
    assert.ok(Math.abs(repeat.position.y) < 1e-8);
  }
  assert.throws(() => validateTrajectory(custom({ kind: 'ideal' }, 0.5)), /perigee/);
  assert.throws(() => validateTrajectory(custom({ kind: 'ideal', frame: 'ECEF' })), /TEME/);
  assert.throws(() => validateTrajectory(custom({ kind: 'ephemeris' })), /samples/);
  const repeated = arc();
  repeated[16].samples[1][0] = epoch;
  assert.throws(() => validateTrajectory(repeated), /increasing/);
});

test('bounded Hermite ephemerides preserve sample velocities and support reverse seeks without extrapolation', () => {
  const track = satelliteRecord(arc(), satellite);
  for (const s of [0, 10, 20, 19, 4.5, 13.75]) {
    const { position: p, velocity: v } = stateAt(track, epoch + s * 1000, satellite);
    assert.ok(Math.abs(p.x - (7000 - .01 * s ** 2)) < 1e-8);
    assert.ok(Math.abs(p.y - (6 * s + .1 * s ** 2)) < 1e-8);
    assert.ok(Math.abs(v.x + .02 * s) < 1e-9);
    assert.ok(Math.abs(v.y - (6 + .2 * s)) < 1e-9);
  }
  for (const time of [epoch - 1, epoch + 20001]) {
    assert.equal(stateAt(track, time, satellite), null);
    assert.equal(look(track, time), null);
    assert.equal(sampleOrbitTrace(track, time, satellite), null);
  }
  const state = look(track, epoch + 10000);
  const path = groundTrack(track, satellite).at(epoch + 10000, state);
  assert.ok(path.past.length > 20 && path.future.length > 20);
  const trace = sampleOrbitTrace(track, epoch + 10000, satellite);
  assert.ok(trace.eci.every(Number.isFinite) && trace.ecef.every(Number.isFinite));
  assert.ok(Math.abs(trace.eci[0] * 6378.137 - 7000) < 0.001);
  assert.ok(Math.abs(trace.eci.at(-3) * 6378.137 - 6996) < 0.001);
});

test('insertion switches from the illustrative display segment to orbital states and quantitative access', () => {
  const insertion = epoch + 20000;
  const record = custom({ kind: 'ideal', samples: arc()[16].samples, insertion, illustrative: true });
  const track = satelliteRecord(record, satellite);
  assert.deepEqual(trajectoryBounds(record), { start: epoch, end: Infinity, analysisStart: insertion });
  assert.equal(stateAt(track, epoch, satellite).position.x, 7000);
  assert.deepEqual(stateAt(track, insertion, satellite), stateAt(satelliteRecord(custom({ kind: 'ideal' }), satellite), insertion, satellite));
  const observer = { latitude: 0, longitude: 0 };
  assert.throws(() => computeOrbitAnalysis(record, observer, epoch, 0, satellite, insertion), /after insertion/);
  const report = computeOrbitAnalysis(record, observer, epoch, 0, satellite, insertion + 120000);
  assert.equal(report.start, insertion);
});

test('live WASM and project ephemeris states coexist on the sky, map and globe with stable synthetic IDs', async t => {
  const engine = catalogPropagator(satellite, async () => ({ ...wasm, runtime: await wasm.createSingleThreadRuntime() }));
  await engine.initialize();
  t.after(() => engine.dispose());
  const record = arc();
  const catalog = prepareCatalog([pin, record], satellite);
  engine.setCatalog(catalog);
  assert.equal(engine.mode, 'wasm');
  const time = epoch + 5000;
  const here = look(catalog.get(id).satrec, time);
  const sky = skyFrame(catalog, here, time, engine.at(time), { chosen: id, trails: true });
  assert.equal(sky.featured.id, id);
  assert.ok(sky.featured.elevation > 89.99);
  const ids = orbitalSnapshot(catalog, time, null, { globe: true }, false, engine.at(time)).ids;
  assert.deepEqual([...ids], [100, Number(id)]);
  const local = orbitalSnapshot(catalog, time, null, { globe: true, localCustom: true }, false, engine.at(time));
  assert.deepEqual([...local.ids], [100]);
  const objects = createGlobeObjects(new THREE.Scene(), satellite);
  objects.set(local);
  const map = objects.mapLayer({ value: new THREE.Vector3() });
  objects.setCustomRecords([record]);
  assert.equal(objects.update(time, 1000, 500, 2, 0, true, false), 2);
  assert.deepEqual([...map.children[0].geometry.attributes.projectTint.array], [18, 137, 255]);
  const x = 500 + here.longitude * 1000 / 360, y = 250 - here.latitude * 1000 / 360;
  assert.equal(objects.pickMap({ w: 1000, h: 500, width: 1000, left: 0, top: 0 }, x, y, 0.02), id);
  assert.equal(objects.update(epoch + 20001, 1000, 500, 2, 0, true, false), 1);
  objects.setCustomRecords([]);
  assert.equal(objects.update(time, 1000, 500, 2, 0, true, false), 1);
  const queue = globeBuffer(epoch, 360);
  for (let i = 0; i < 2; i++) queue.push(orbitalSnapshot(new Map(), queue.next, null, { globe: true }, false, satellite));
  assert.equal(queue.advance(epoch).ids.length, 0);
});
