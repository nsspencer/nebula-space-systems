import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import { computeCoverage,coverageReceiver } from '../public/coverage.mjs';
import { packCoverageTile } from '../public/coverage-stream.mjs';
import { createVehicle } from '../public/vehicles.mjs';
import { compareReports, createReport, exportReport, exportReportBlob, importReport } from '../public/reports.mjs';

const start = Date.UTC(2026, 2, 20, 12);
const end = start + 86400000;
const primary = ['1', 'Demo', start, 15.5, .0001, 51.6, 50, 0, 70, 0, 0, 0];
const targets = [{ label: 'A', latitude: 38, longitude: -77 }, { label: 'B', latitude: 0, longitude: 180 }];
const input = extras => ({ start, end, records: [primary], targets, ...extras });
const run = extras => {
  const inputs = input(extras);
  return createReport('A study', inputs, computeCoverage(inputs, satellite));
};
const exportFull = report => exportReport(report, { includePrivate: true });

test('a pinned run owns frozen inputs and results, and reproduces the study after a consented export', () => {
  const inputs = structuredClone(input({ grid: { spacing: 60 }, sensitivity: true }));
  const result = computeCoverage(inputs, satellite);
  const run = createReport('Coverage', inputs, result);
  result.cells[0].label = 'Changed';
  inputs.records[0][4] = .5;
  assert.notEqual(run.result.cells[0].label, 'Changed');
  assert.equal(run.inputs.records[0][4], .0001);
  assert.throws(() => { run.inputs.records[0][3] = 1; }, TypeError);
  assert.throws(() => { run.result.series[0].coveragePct = 1; }, TypeError);
  assert.throws(() => exportReport(run), /private/);
  assert.throws(() => exportReport(run, { includePrivate: 'false' }), /private/);
  const imported = importReport(exportFull(run));
  assert.notEqual(imported.id, run.id);
  assert.deepEqual({ ...imported, id: run.id }, run);
  assert.deepEqual(computeCoverage(imported.inputs, satellite), run.result);
});

test('Studio keeps compact cells immutable and exports standard JSON in batches', async () => {
  const inputs=input({end:start+600000,grid:{spacing:10}});
  const result=computeCoverage(inputs,satellite);
  const receiver=coverageReceiver(inputs);
  receiver.append({first:0,count:result.cells.length,data:packCoverageTile(result.cells,new Map([['1',0]]))});
  const report=createReport('Survey “grid”',inputs,{...result,cells:receiver.cells},null,{takeOwnership:true});
  assert.equal(report.result.cells,receiver.cells);
  const visible=report.result.cells.find(c=>c.contactMs>0);
  assert.equal(typeof Object.getOwnPropertyDescriptor(visible,'intervals').get,'function');
  assert.throws(()=>{visible.stages.lighting=0;},TypeError);
  const first=visible.intervals[0].start;
  visible.intervals[0].start=0;
  assert.equal(visible.intervals[0].start,first);
  await assert.rejects(exportReportBlob(report),/private/);
  const file=await exportReportBlob(report,{includePrivate:true});
  const json=await file.text();
  assert.deepEqual(JSON.parse(json),JSON.parse(exportFull(report)));
  assert.deepEqual(importReport(json).result,result);
});

test('the comparison matches by position and ID, retaining target and spacecraft gaps', () => {
  const a = run({});
  const b = run({ mask: 20, targets: [{ ...targets[1], longitude: -180 }, { ...targets[0], label: 'Changed' }] });
  const diff = compareReports(a, b);
  assert.equal(diff.comparable, true);
  assert.equal(diff.targets[1].b.label, 'B');
  assert.equal(diff.targets[0].b.label, 'Changed');
  assert.ok(diff.targets[0].deltaMs < 0);
  assert.equal(diff.targets[0].deltaGapMs, b.result.targets[1].longestGapMs - a.result.targets[0].longestGapMs);
  assert.equal(diff.satellites[0].deltaEclipseMs, 0);
  const c = run({ targets: [{ ...targets[0], heightKm: 1 }], records: [primary.with(0, '2')] });
  const missing = compareReports(a, c);
  assert.equal(missing.targets.length, 3);
  assert.ok(missing.targets.every(item => item.missing && item.deltaMs === null));
  assert.ok(missing.satellites.every(item => item.missing && item.deltaEclipseMs === null));
  assert.equal(missing.deltaPct, null);
});

test('grid deltas, differing windows and incomplete source data are distinct from zero coverage', () => {
  const grid = { spacing: 60 };
  const a = run({ grid });
  const b = run({ grid, mask: 25 });
  const comparison = compareReports(a, b);
  assert.ok(comparison.deltaPct < 0);
  const expanded = compareReports(run({}), b);
  assert.equal(expanded.cells.length, b.result.cells.length);
  assert.ok(expanded.cells.every(site=>site.missing && site.a===null && site.b && site.deltaPct===null));
  assert.equal(expanded.deltaPct,null);
  assert.ok(comparison.cells.every((cell, i) => cell.deltaMs === b.result.cells[i].contactMs - a.result.cells[i].contactMs));
  const late = createVehicle({ kind: 'ideal', name: 'Late', epoch: start + 3600000, perigeeKm: 500, inclination: 51.6 }, satellite);
  for (const c of [run({ end: end - 60000 }), run({ records: [late] })]) {
    const result = compareReports(a, c);
    assert.equal(result.comparable, false);
    assert.ok(result.reason);
    assert.equal(result.deltaPct, null);
    assert.equal(result.targets[0].deltaMs, null);
    assert.equal(result.satellites[0].deltaEclipseMs, null);
  }
});

test('invalid definitions, corrupted timings, cells and version mismatches are rejected on import', () => {
  const json = exportFull(run({ grid: { spacing: 60 }, sensitivity: true }));
  for (const change of [
    p => p.inputs.records[0][4] = 2, p => p.inputs.targets[0].latitude += .1,
    p => p.inputs.mask = 30, p => p.result.settings.halfCone = 60, p => p.result.satellites[0].eclipseMs++,
    p => p.result.satellites[0].lighting[0].end++, p => p.result.targets[0].longestGapMs++,
    p => p.result.targets[0].contributors[0].intervals[0].end++, p => p.result.cells[0].west++,
    p => p.result.series[0].coveragePct++, p => p.result.meanCoveragePct++, p => p.result.sensitivity.deltaPct++,
    p => p.provenance.sources[0].provider = 'other', p => p.result.provenance.frame = 'unknown',
  ]) {
    const data = JSON.parse(json);
    change(data.report);
    assert.throws(() => importReport(JSON.stringify(data)));
  }
  const file = JSON.parse(json);
  file.version++;
  assert.throws(() => importReport(JSON.stringify(file)));
});
