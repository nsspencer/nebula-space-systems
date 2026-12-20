import assert from 'node:assert/strict';
import test from 'node:test';
import * as lib from 'satellite.js';
import { computeCoverage, COVERAGE_PROVENANCE, coverageGrid, runCoverage, unionIntervals, validateCoverage } from '../public/coverage.mjs';
import { solveMaskIntervals } from '../public/orbit-analysis.mjs';

const start = Date.UTC(2026, 2, 20, 12);
const center = start + 12345;
const day = 86400000;
const rad = Math.PI / 180;
const omega = 15.5 * 2 * Math.PI / 86400;
const earthRotation = 7.292115e-5;
const radius = Math.cbrt(398600.4418 / omega ** 2);
const observer = { latitude:0, longitude:10, label:'Equator' };
const grid = { spacing:20, polygon:[[0,-10],[40,-10],[40,10],[0,10]], mode:'refined' };

// Place a circular, equatorial trajectory exactly over the western cell at
// 12:00:12.345. The mask crossing can be solved without numerical propagation.
const raan = (observer.longitude + (lib.gstime(center / day + 2440587.5) - omega * (center - start) / 1000) / rad + 360) % 360;
const orbit = ['3000000001','Demo',start,15.5,0,0,raan,0,0,0,0,0,'payload','','LEO',[],{kind:'ideal',start}];
const input = { start, end:start + 60000, grid, records:[orbit], targets:[observer] };
const study = options => computeCoverage({ ...input, ...options }, lib);
const chordTime = angle => 1000 * angle / (omega - earthRotation);
function checkCrossing(options, angle) {
  const { cells, targets } = study(options);
  const contact = cells[0].intervals[0];
  assert.ok(contact, 'short event between regular samples');
  assert.deepEqual(targets[0].intervals, cells[0].intervals);
  const halfSpan = chordTime(angle);
  assert.ok(Math.abs(contact.start - (center - halfSpan)) <= 1);
  assert.ok(Math.abs(contact.end - (center + halfSpan)) <= 1);
}

test('narrow sensor and grazing elevation contacts agree with circular-orbit geometry within a millisecond', () => {
  for (const halfCone of [.001, .003, .01, 5]) {
    const cone = halfCone * rad;
    checkCrossing({ halfCone }, Math.asin(radius / 6378.137 * Math.sin(cone)) - cone);
  }
  for (const mask of [89.998,89.9999]) {
    const el = mask * rad;
    checkCrossing({ mask }, Math.acos(6378.137 / radius * Math.cos(el)) - el);
  }
});

test('a millisecond-long contact or obstruction is retained, including near either window edge', () => {
  for (const t of [2,4999,12004,29997]) {
    const margin = now => .25 - (now - t) ** 2;
    assert.deepEqual(solveMaskIntervals(0,30000,margin), [{start:t,end:t+1}]);
    assert.deepEqual(solveMaskIntervals(0,30000,now => -margin(now)), [{start:0,end:t},{start:t+1,end:30000}]);
  }
});

test('refined grid matches constrained SGP4 point studies and uses the original independent light intervals', () => {
  const subgrid = { mode:'refined', spacing:10, polygon:[[-90,20],[-60,20],[-60,40],[-90,40]] };
  const leo = ['1','Demo',start,15.5,.0001,51.6,50,0,70,0,0,0];
  const targets = coverageGrid(subgrid);
  const options = { records:[leo], targets, grid:subgrid, end:start+day, halfCone:68, daylight:'night', lighting:'sunlight' };
  const r = study(options);
  assert.ok(r.cells.some(row => row.contactMs));
  for (const [i, cell] of r.cells.entries()) {
    assert.deepEqual(cell.intervals, r.targets[i].intervals);
    assert.deepEqual(cell.stages, r.targets[i].stages);
    for (const {start,end} of cell.intervals) assert.ok(r.satellites[0].lighting.some(row =>
      row.light === 'sunlight' && row.start <= start && row.end >= end));
  }
  const byStep = study({ ...options, stepSeconds:600 });
  assert.deepEqual(r.cells, byStep.cells);
  assert.deepEqual(r.series, byStep.series);
});

test('sampled cadence converges toward the analytic contact and refined sensitivity reruns sampled timing', () => {
  const reference = study({ halfCone:5, sensitivity:true, stepSeconds:60 });
  const duration = reference.cells[0].contactMs;
  let previous = Infinity;
  for (const stepSeconds of [60,20,10]) {
    const sampled = study({ halfCone:5, stepSeconds, grid:{ ...grid, mode:'sampled' } });
    const error = Math.abs(sampled.cells[0].contactMs - duration);
    assert.ok(error < previous && error <= stepSeconds * 1000);
    previous = error;
    if (stepSeconds === 60) {
      assert.equal(reference.sensitivity.meanCoveragePct, sampled.meanCoveragePct);
      assert.equal(reference.sensitivity.deltaPct, sampled.meanCoveragePct - reference.meanCoveragePct);
      assert.equal(sampled.cells[0].contactMs,0);
    }
  }
  assert.match(reference.provenance.sampling, /refinement at every center/);
});

test('simultaneous access keeps full contributors and counts only intersecting time in metrics and area history', () => {
  const delayed = [...orbit];
  delayed[0] = '3000000002';
  delayed[6] -= .05;
  for (const mode of ['sampled','refined']) {
    const result = study({ records:[orbit,delayed], requiredCount:2, halfCone:5, stepSeconds:5, grid:{ ...grid, mode } });
    for (const row of [result.cells[0],result.targets[0]]) {
      const [a,b] = row.contributors.map(c => c.intervals[0]);
      assert.equal(row.maxSimultaneous,2);
      assert.deepEqual(row.intervals,[{ start:b.start, end:a.end }]);
      assert.equal(row.stages.attitude, a.end - b.start);
      assert.equal(row.contactMs, row.stages.attitude);
      assert.equal(row.stages.lighting,row.contactMs);
    }
    const { intervals,coveragePct } = result.cells[0];
    assert.deepEqual(result.series.map(r => r.time),[start,intervals[0].start,intervals[0].end,input.end]);
    assert.equal(result.meanCoveragePct, coveragePct / 2);
    assert.equal(result.series[1].coveragePct,50);
    assert.equal(result.missingMs,0);
  }
  assert.deepEqual(unionIntervals([{start:0,end:30},{start:1,end:7},{start:7,end:10}],2),[{start:1,end:10}]);
  assert.deepEqual(unionIntervals([{start:0,end:7},{start:7,end:10}],2),[]);
});

test('a simultaneous requirement excludes unavailable trajectory times from the study availability span', () => {
  const limited = [...orbit];
  limited[0] = '3000000002';
  limited[16] = { kind:'ideal', insertion:start + 20000, end:start + 40000 };
  const result = study({ records:[orbit,limited], requiredCount:2 });
  assert.equal(result.missingMs,40000);
  assert.equal(result.targets[0].contactMs,20000);
  assert.equal(result.cells[0].firstAccess,start + 20000);
  assert.match(result.provenance.constraints,/at least 2/);
});

test('earlier inputs retain provenance and fine refined grids validate without switching timing', () => {
  const defaults = study({ grid:{ spacing:20, polygon:grid.polygon } });
  assert.deepEqual(defaults.provenance, COVERAGE_PROVENANCE);
  assert.ok(!('requiredCount' in defaults.settings));
  assert.ok(!('mode' in defaults.settings.grid));
  assert.equal(study({ requiredCount:1 }).settings.requiredCount,1);
  for (const requiredCount of [0,1.5,2]) assert.throws(() => validateCoverage({ ...input, requiredCount }), /simultaneous/);
  assert.throws(() => validateCoverage({ ...input, grid:{ spacing:10, mode:'bad' } }), /grid timing/);
  for(const grid of [{spacing:5,mode:'refined'},{spacing:.25,mode:'refined',streamed:true}])
    assert.deepEqual(validateCoverage({...input,grid,end:start+day}).grid,grid);
});

test('canceling a refined run from the first progress callback terminates its worker', async () => {
  const original = globalThis.Worker;
  let stopped = false;
  globalThis.Worker = class {
    postMessage() { this.onmessage({ data:{ progress:0 } }); }
    terminate() { stopped = true; }
  };
  try {
    const controller = new AbortController();
    const pending = runCoverage(input,{ signal:controller.signal, onProgress:() => controller.abort() });
    await assert.rejects(pending,{ name:'AbortError' });
    assert.equal(stopped,true);
  } finally {
    if (original) globalThis.Worker = original;
    else delete globalThis.Worker;
  }
});
