import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import { prepareCatalog, skyFrame } from '../public/astro.mjs';
import { analyzeOrbit, computeOrbitAnalysis, solveMaskIntervals } from '../public/orbit-analysis.mjs';

const day = 86400000;
const epoch = Date.UTC(2026, 2, 20, 12);
const site = { latitude: 38, longitude: -77, heightKm: .2 };
const leo = ['1', 'Demo', epoch, 15.5, .0001, 51.6, 50, 0, 70, 0, 0, 0];
const catalog = prepareCatalog([leo], satellite);
const at = time => skyFrame(catalog, site, time, satellite, { margin: 90 }).points[0];
const run = (time = epoch, mask = 0) => computeOrbitAnalysis(leo, site, time, mask, satellite);

test('geometric passes agree with the live sky at rise, peak and set', () => {
  const result = run(epoch, 10);
  assert.equal(result.epoch, epoch);
  assert.equal(result.minElevation, 10);
  assert.equal(result.access.length, 5);
  let last = epoch;
  for (const pass of result.access) {
    assert.ok(last < pass.start && pass.start < pass.peakTime && pass.peakTime < pass.end);
    assert.ok(at(pass.start - 1).elevation < 10 && at(pass.start).elevation >= 10);
    assert.ok(at(pass.end - 1).elevation >= 10 && at(pass.end).elevation < 10);
    const point = at(pass.peakTime);
    assert.ok(Math.abs(pass.peakElevation - point.elevation) < 1e-6);
    assert.ok(Math.abs(pass.azimuth - point.azimuth) < 1e-6);
    assert.ok(Math.abs(pass.rangeKm - point.range) < 1e-6);
    assert.equal(pass.light !== 'eclipse', point.sunlit);
    for (const dt of [-100, 100]) assert.ok(point.elevation > at(pass.peakTime + dt).elevation);
    last = pass.end;
  }
  assert.ok(result.access.some(p => p.sunElevation < -6 && p.light === 'sunlight'));
  assert.ok(result.access.some(p => p.sunElevation > 0));
});

test('an ongoing pass in shadow is clipped to the requested window', () => {
  const pass = run().access.find(p => p.light === 'eclipse');
  const start = pass.peakTime + 1000;
  const result = run(start);
  assert.equal(result.access[0].start, start);
  assert.equal(result.access[0].peakTime, start);
  assert.equal(result.access[0].end, pass.end);
  assert.equal(result.lighting[0].light, 'eclipse');
  assert.equal(result.lighting[0].start, start);
  const end = pass.peakTime - 1000;
  const partial = run(end - day).access.at(-1);
  assert.equal(partial.start, pass.start);
  assert.equal(partial.end, end);
  assert.equal(partial.peakTime, end - 1);
});

test('a grazing pass entirely between coarse samples is retained', () => {
  const peak = run().access[5];
  const pass = run(epoch, peak.peakElevation - .001).access.at(-1);
  assert.ok(pass.start < peak.peakTime && peak.peakTime < pass.end);
  assert.ok(pass.end - pass.start < 1000);
  assert.equal(Math.floor(pass.start / 10000), Math.floor(pass.end / 10000));
});

test('two-line records resolve both edges of a short penumbra and account for the whole day', () => {
  const tle = ['1', 'Demo', epoch,
    '1 00001U 26001A   26079.50000000  .00000000  00000-0  00000-0 0  0000',
    '2 00001   0.1000  50.0000 0001000   0.0000  70.0000 15.50000000000000'];
  const result = computeOrbitAnalysis(tle, site, epoch, 0, satellite);
  assert.equal(result.sunlightMs + result.penumbraMs + result.eclipseMs, day);
  const { lighting } = result;
  assert.ok(lighting.some(i => i.light === 'penumbra' && Math.floor(i.start / 10000) === Math.floor(i.end / 10000)));
  assert.equal(lighting[0].start, epoch);
  assert.equal(lighting.at(-1).end, epoch + day);
  for (const [i, current] of lighting.entries()) {
    assert.ok(current.end > current.start);
    if (i) {
      const prev = lighting[i - 1];
      assert.equal(prev.end, current.start);
      assert.notEqual(prev.light === 'penumbra', current.light === 'penumbra');
    }
  }
});

test('a geostationary object can have continuous access or none, with the same illumination', () => {
  const geo = ['2', 'Demo GEO', epoch, 1.0027, .0001, .01, 50, 0, 70, 0, 0, 0];
  const near = computeOrbitAnalysis(geo, { latitude: 1, longitude: 120 }, epoch, 0, satellite);
  const far = computeOrbitAnalysis(geo, { latitude: 1, longitude: -60 }, epoch, 0, satellite);
  assert.equal(near.access.length, 1);
  assert.equal(near.access[0].start, epoch);
  assert.equal(near.access[0].end, epoch + day);
  assert.equal(far.access.length, 0);
  assert.deepEqual(far.lighting, near.lighting);
});

test('invalid inputs and propagation failures do not silently create empty results', () => {
  assert.throws(() => run(NaN), /time/);
  assert.throws(() => run(epoch, 90), /elevation/);
  assert.throws(() => computeOrbitAnalysis(leo, { ...site, latitude: 91 }, epoch, 0, satellite), /coordinates/);
  assert.throws(() => computeOrbitAnalysis(leo, site, epoch, 0, { ...satellite, sgp4: () => null }), /propagate/);
});

test('canceling an analysis terminates the dedicated worker and prevents stale results', async () => {
  const original = globalThis.Worker;
  let terminated = 0;
  globalThis.Worker = class {
    postMessage() {}
    terminate() { terminated++; }
  };
  try {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const pending = analyzeOrbit(leo, site, epoch, options);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    await assert.rejects(analyzeOrbit(leo, site, epoch, options), { name: 'AbortError' });
    assert.equal(terminated, 1);
  } finally {
    if (original) globalThis.Worker = original;
    else delete globalThis.Worker;
  }
});

test('a multi-day scenario rejoins a pass and its shadow at a daily chunk boundary', () => {
  const pass = run().access.find(row => row.light === 'eclipse');
  const start = pass.peakTime - day, end = pass.peakTime + 456789;
  const result = computeOrbitAnalysis(leo, site, start, 0, satellite, end);
  assert.equal(result.start, start);
  assert.equal(result.end, end);
  assert.equal(result.sunlightMs + result.penumbraMs + result.eclipseMs, end - start);
  const match = result.access.find(row => row.start === pass.start);
  assert.equal(match.end, pass.end);
  assert.ok(Math.abs(match.peakTime - pass.peakTime) < 50);
  assert.ok(result.lighting.some(row => row.light === 'eclipse' && row.start < pass.peakTime && row.end > pass.peakTime));
  for (const stop of [start, start - 1, 8640000000000001]) {
    assert.throws(() => computeOrbitAnalysis(leo, site, start, 0, satellite, stop), /window/);
  }
});

test('dense and anchor-based event scans preserve brief contacts at time block boundaries',()=>{
  const step=100,block=32768*step,end=epoch+3*block+32;
  const peaks=[epoch+block-35,epoch+block*2+28,epoch+block*3];
  const margin=t=>9-Math.min(...peaks.map(peak=>Math.abs(t-peak)));
  const expected=peaks.map(peak=>({start:peak-9,end:peak+10}));
  const dense=Uint32Array.from({length:3*32768},(_,i)=>i);
  for(const anchors of [undefined,dense,Uint32Array.from([32768,65536,98304])]){
    assert.deepEqual(solveMaskIntervals(epoch,end,margin,step,anchors),expected);
    assert.deepEqual(solveMaskIntervals(epoch,end,()=>1,step,anchors),[{start:epoch,end}]);
  }
});

test('quantitative studies exclude illustrative departure and times outside a supplied trajectory', () => {
  const record = [...leo];
  record[0] = '3000000001';
  record[16] = { kind: 'omm', start: epoch, insertion: epoch + 60000, end: epoch + 65000 };
  const result = computeOrbitAnalysis(record, site, epoch - 10000, 0, satellite, epoch + 366*day);
  assert.equal(result.requestedStart, epoch - 10000);
  assert.equal(result.requestedEnd, epoch + 366*day);
  assert.equal(result.start, record[16].insertion);
  assert.equal(result.end, record[16].end);
  assert.equal(result.sunlightMs + result.penumbraMs + result.eclipseMs, 5000);
  assert.throws(() => computeOrbitAnalysis(record, site, epoch, 0, satellite, epoch + 60000), /insertion/);
});
