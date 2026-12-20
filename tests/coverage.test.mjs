import assert from 'node:assert/strict';
import test from 'node:test';
import * as lib from 'satellite.js';
import { computeOrbitAnalysis } from '../public/orbit-analysis.mjs';
import { compareCoverage, computeCoverage, coverageGrid, runCoverage, unionIntervals, validateCoverage } from '../public/coverage.mjs';

const day = 86400000, start = Date.UTC(2026, 2, 20, 12), end = start + day;
const first = ['1','Demo',start,15.5,.0001,51.6,50,0,70,0,0,0];
const second = ['2','Copy', ...first.slice(2)];
const target = { label:'Test', latitude:38, longitude:-77 };
const input = { start, end, records:[first], targets:[target] };
const run = (values = {}, progress) => computeCoverage({ ...input, ...values }, lib, progress);
const point = values => run(values).targets[0];
const sum = rows => rows.reduce((n, row) => n + row.end - row.start, 0);
const close = (a,b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b);

test('a co-located pair doubles simultaneous availability without doubling union contact', () => {
  const one = point(), two = point({ records:[first, second] });
  assert.deepEqual(one.intervals, two.intervals);
  assert.equal(one.maxSimultaneous, 1);
  assert.equal(two.maxSimultaneous, 2);
  assert.equal(two.contributors.length, 2);
  assert.equal(two.contactMs, sum(two.intervals));
  assert.equal(two.contactMs, one.contactMs);
  assert.equal(two.firstAccess, two.intervals[0].start);
  assert.equal(two.revisitsMs.length, two.intervals.length - 1);
  assert.equal(two.longestGapMs, Math.max(two.firstAccess - start, end - two.intervals.at(-1).end, ...two.revisitsMs));
  assert.equal(two.contactMs + two.revisitsMs.reduce((n, t) => n + t, 0), two.intervals.at(-1).end - two.firstAccess);
  assert.deepEqual(unionIntervals([{ start:10, end:15 }, { start:2, end:6 }, { start:3, end:10 }]), [{ start:2, end:15 }]);
});

test('single-cell and named studies use the same geometric event boundaries as point analysis', () => {
  const grid = { spacing:10, polygon:[[-80,30],[-70,30],[-70,40],[-80,40]] };
  const site = { latitude:35, longitude:-75, label:'Cell' };
  const r = run({ grid, targets:[site], mask:10 });
  const exact = computeOrbitAnalysis(first, site, start, 10, lib, end);
  assert.equal(r.cells.length,1);
  assert.deepEqual(r.cells[0].intervals, r.targets[0].intervals);
  assert.deepEqual(r.targets[0].intervals, exact.access.map(({ start, end }) => ({ start, end })));
  assert.deepEqual(r.satellites[0].lighting, exact.lighting);
  assert.equal(r.satellites[0].sunlightMs + r.satellites[0].penumbraMs + r.satellites[0].eclipseMs, day);
  assert.equal(r.satellites[0].longestEclipseMs, Math.max(...exact.lighting.filter(w => w.light === 'eclipse').map(w => w.end - w.start)));
});

test('sensor, local night and spacecraft light each remove part of a geometric pass', () => {
  const { stages, intervals } = point({ halfCone:68, daylight:'night', lighting:'sunlight' });
  assert.ok(stages.geometric > stages.attitude && stages.attitude > stages.daylight && stages.daylight > stages.lighting);
  assert.equal(stages.lighting, sum(intervals));
  assert.equal(stages.geometric, point({ attitude:'track', halfCone:1 }).contactMs);
  assert.equal(stages.geometric, point({ daylight:'day' }).contactMs + point({ daylight:'night' }).contactMs);
  assert.equal(stages.geometric, ['sunlight','eclipse','penumbra'].reduce((n, lighting) => n + point({ lighting }).contactMs, 0));
  assert.ok(point({ attitude:'inertial', halfCone:10 }).contactMs < stages.geometric);
  assert.ok(point({ attitude:'solar', halfCone:20 }).contactMs < stages.geometric);
});

test('grid area sums to a sphere including polar caps, uneven spacing and the antimeridian', () => {
  const cells = coverageGrid({ spacing:13 });
  close(cells.reduce((s, c) => s + c.areaKm2, 0) / (4 * Math.PI * 6371 ** 2), 1);
  const grid = { spacing:10, polygon:[[170,-10],[-170,-10],[-170,10],[170,10]] };
  const wrapped = coverageGrid(grid);
  assert.equal(wrapped.length,4);
  assert.deepEqual(new Set(wrapped.map(row => row.longitude)), new Set([-175,175]));
  const polar = run({ targets:[{ latitude:90, longitude:-180 }, { latitude:90, longitude:170 }] });
  assert.deepEqual(polar.targets[0].intervals, polar.targets[1].intervals);
});

test('area-weighted history integrates to the mean and both sensitivity estimates are reproducible', () => {
  const values = { grid:{ spacing:30 }, targets:[], stepSeconds:90, sensitivity:true };
  const progress = [];
  const result = run(values, value => progress.push(value));
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 1);
  assert.deepEqual([...progress].sort((a, b) => a - b), progress);
  close(result.meanCoveragePct, result.cells.reduce((n, c) => n + c.contactMs * c.areaKm2, 0) * 100 / (day * result.areaKm2));
  const { series, sensitivity } = result;
  close(result.meanCoveragePct, series.slice(1).reduce((n, item, i) => n + series[i].coveragePct * (item.time - series[i].time), 0) / day);
  const timed = run({ ...values, sensitivity:false, stepSeconds:180 });
  const spaced = run({ ...values, sensitivity:false, grid:{ spacing:60 } });
  close(result.meanCoveragePct + sensitivity.deltaPct, timed.meanCoveragePct);
  close(result.meanCoveragePct + sensitivity.spatialDeltaPct, spaced.meanCoveragePct);
  assert.deepEqual(result, JSON.parse(JSON.stringify(result)));
});

test('post-insertion limits and missing source times stay explicit, including wholly absent records', () => {
  const partial = [...first], outside = [...second];
  partial[0] = '3000000001';
  outside[0] = '3000000002';
  partial[16] = { kind:'omm', insertion:start + day / 2 };
  outside[16] = { kind:'omm', insertion:end };
  const r = run({ records:[partial, outside] });
  assert.equal(r.missingMs, day / 2);
  assert.equal(r.satellites[1].missingMs, day);
  assert.equal(r.satellites[1].start, null);
  assert.ok(r.targets[0].intervals.every(row => row.start >= start + day / 2));
  assert.equal(r.warnings.length,2);
  assert.throws(() => run({ records:[outside] }), /insertion/);
});

test('comparison matches coordinates across names and longitude wrap, and exposes unpaired rows', () => {
  const a = run({ targets:[target,{ longitude:180, latitude:0 },{ longitude:12, latitude:12 }] });
  const b = run({ targets:[{ longitude:-180, latitude:0 },{ ...target, label:'Renamed' },{ longitude:15, latitude:14 }], mask:10 });
  const comparison = compareCoverage(a,b);
  assert.equal(comparison.targets[0].indexB,1);
  assert.equal(comparison.targets[1].indexB,0);
  assert.equal(comparison.targets[2].deltaPct,null);
  assert.ok(comparison.targets[0].deltaPct < 0);
  assert.deepEqual(comparison.onlyTargetsB,[2]);
});

test('validation preserves authored resolution and rejects invalid input before propagation', async () => {
  const baseline = structuredClone(input);
  assert.equal(validateCoverage(input).targets[0].heightKm,0);
  assert.deepEqual(input,baseline);
  assert.deepEqual(validateCoverage({ ...input, grid:{ spacing:1 } }).grid,{ spacing:1 });
  const fine=validateCoverage({ ...input, grid:{ spacing:.05 }, stepSeconds:5 });
  assert.equal(fine.grid.spacing,.05);
  assert.equal(fine.stepSeconds,5);
  assert.throws(() => validateCoverage({ ...input, grid:{ spacing:0 } }), /spacing/);
  assert.throws(() => validateCoverage({ ...input, halfCone:0 }), /cone/);
  assert.throws(() => validateCoverage({ ...input, grid:{ spacing:10, polygon:[[0,0],[1,0],[0,1]] } }), /centers/);
  await assert.rejects(runCoverage(input, { signal:AbortSignal.abort() }), { name:'AbortError' });
});
