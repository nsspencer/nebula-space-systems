import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import { computeOrbitAnalysis } from '../public/orbit-analysis.mjs';
import { createScenario, validateScenario, exportScenario, importScenario, SCENARIO_VERSION } from '../public/scenarios.mjs';

const start = Date.UTC(2026, 2, 20, 12);
const record = ['1', 'Demo', start, 15.5, .0001, 51.6, 50, 0, 70, 0, 0, 0, 'payload', 'US', 'LEO', ['Science']];
const target = { label: 'Private site', latitude: 38.1423, longitude: -77.7234, heightKm: .2, timeZone: 'America/New_York' };
const camera = { view: 'map', yaw: 1.1735, pitch: -.2731, zoom: -3, inertial: true, map: { x: .63219, y: .756842, zoom: 5 } };
const build = (options = {}) => createScenario({
  name: 'Demonstration', start, time: start + 5000, records: [record], selectedId: '1', targets: [target],
  camera, mask: 10, study: { polygon: [target] }, reports: [{ location: target.label }], ...options,
});

test('full scenario round trip reproduces access and lighting from the pinned elements offline', () => {
  const project = build();
  const imported = importScenario(exportScenario(project, { includePrivate: true }));
  assert.notEqual(imported.id, project.id);
  assert.deepEqual({ ...imported, id: project.id }, project);
  assert.equal(project.provenance.frame, 'TEME');
  assert.equal(project.provenance.timeScale, 'UTC');
  const analyze = p => computeOrbitAnalysis(p.records[0], p.targets[p.targetIndex], p.start, p.mask, satellite, p.end);
  const before = analyze(project);
  assert.ok(before.access.length);
  assert.deepEqual(analyze(imported), before);
});

test('public exports exclude private fields, target-derived results and unrecognized metadata', () => {
  const project = build({ runs: [{ observer: target, map: camera }] });
  project.fallback = target;
  for (const options of [undefined, { includePrivate: false }, { includePrivate: 'yes' }]) {
    const json = exportScenario(project, options);
    for (const secret of ['Private site', 'America/New_York', '38.1423', '-77.7234', '.63219', '1.1735', '.756842']) {
      assert.ok(!json.includes(secret));
    }
    const result = importScenario(json);
    assert.deepEqual(result.targets, []);
    assert.equal(result.targetIndex, -1);
    assert.equal(result.camera, null);
    assert.equal(result.study, undefined);
    assert.equal(result.runs, undefined);
    assert.equal(result.reports, undefined);
    assert.deepEqual(result.records, project.records);
  }
  assert.deepEqual(project.targets, [target]);
});

test('the scenario snapshot owns all nested fields and the selected record', () => {
  const project = build();
  const copy = validateScenario(project);
  project.records[0][3] = 1;
  project.records[0][15].push('New purpose');
  project.study.polygon[0].latitude = 0;
  project.camera.map.zoom = 3;
  assert.deepEqual(copy.records[0], record);
  assert.equal(copy.study.polygon[0].latitude, 38.1423);
  assert.equal(copy.camera.map.zoom, 5);
  assert.equal(copy.targets[0].heightKm, .2);
});

test('sparse TLE worker records retain exact source lines and fixed metadata positions', () => {
  const checked = line => line + Array.from(line, char => char === '-' ? 1 : Number(char) || 0).reduce((a, b) => a + b, 0) % 10;
  const tle = ['1', 'Demo', start, checked('1 00001U 26001A   26079.50000000  .00000000  00000-0  00000-0 0  000'),
    checked('2 00001   0.1000  50.0000 0001000   0.0000  70.0000 15.5000000000000')];
  tle.length = 12;
  tle.push('payload', 'US', 'LEO', ['Science']);
  const saved = importScenario(exportScenario(build({ records: [tle] }))).records[0];
  assert.deepEqual(saved.slice(0, 5), tle.slice(0, 5));
  assert.deepEqual(saved.slice(12), tle.slice(12));
  tle[3] = tle[3].replace('26079', '26078');
  assert.throws(() => build({ records: [tle] }), /checksum/);
});

test('long scenarios retain the full UTC window and displayed time on public and private round trips',()=>{
  for(const days of [8,31,365,3653]){
    const end=start+days*86400000+123;
    const project=build({end,time:end-5,epoch:start,workspace:{}});
    for(const includePrivate of [true,false]){
      const opened=importScenario(exportScenario(project,{includePrivate}));
      assert.equal(opened.end,end);
      assert.equal(opened.start,start);
      assert.equal(opened.time,end-5);
      assert.equal(opened.epoch,start);
    }
  }
});

test('invalid versions, inconsistent times, IDs and unsafe nested data are rejected', () => {
  assert.equal(build({ end: start + 60000 }).end, start + 60000);
  assert.equal(build({ end: start + 7 * 86400000 }).end, start + 7 * 86400000);
  for (const input of [{ start: NaN }, { time: start - 1 }, { end: start + 59999 }, { end: 8640000000000001 },
    { name: '   ' }, { mask: 90 }, { targetIndex: -1 }, { selectedId: '9' }, { records: [record, record] },
    { records: [record.with(4, 1)] }, { targets: [{ ...target, latitude: 92 }] }, { camera: { ...camera, band: 8 } },
    { study: { target: Infinity } }, { study: JSON.parse('{"__proto__":{"polluted":true}}') }]) {
    assert.throws(() => build(input));
  }
  assert.throws(() => importScenario('{'), /JSON/);
  const envelope = JSON.parse(exportScenario(build()));
  envelope.version = SCENARIO_VERSION + 1;
  assert.throws(() => importScenario(JSON.stringify(envelope)), /version/);
  envelope.version = SCENARIO_VERSION;
  envelope.project.provenance.frame = 'unknown';
  assert.throws(() => importScenario(JSON.stringify(envelope)), /version/);
});
