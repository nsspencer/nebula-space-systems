import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {createScenario, exportScenario, importScenario} from '../public/scenarios.mjs';
import {clockLibrary, newStudy, pntWorkspace} from '../public/pnt-settings.mjs';
import {runPnt} from '../public/pnt-model.mjs';

function fixture() {
  const p = createScenario({name: 'Time lab', start: Date.UTC(2026, 2, 3), targets: [
    {id: 'clock1', label: 'Clock lab', longitude: 0, latitude: 0},
    {id: 'clock2', label: 'Remote lab', longitude: 1, latitude: 0}
  ]});
  const study = {...newStudy(p, 'point:clock1'), source: 'off', timing: 'free', durationS: 1805, stepS: 30};
  study.limits = {...study.limits, durationS: 1800, timeLimitNs: 100, frequencyLimitPpb: 0.3, k: 3};
  const bank = {version: 1, active: study.id, clocks: clockLibrary(), studies: [study]};
  return {p, study, bank};
}
function near(actual, expected, tolerance = 1e-9) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${actual} vs ${expected} (±${tolerance})`);
}

test('30 min timing trade finds the limiting initial frequency uncertainty and verifies the proposed change', () => {
  const {p, study, bank} = fixture();
  const oven = bank.clocks.find(c => c.id === 'oven');
  const improved = {...oven, id: 'trimmed', name: 'Calibrated oven', frequencySigmaPpb: 0.015};
  bank.clocks.push(improved);
  const original = runPnt(p, bank, lib).result;
  const before = original.trades.find(x => x.id === oven.id);
  const after = original.trades.find(x => x.id === improved.id);
  near(before.timeBoundNs, 117.71630498);
  near(before.frequencyBoundPpb, 0.167671762);
  near(before.maxHoldS, 1545.557697548);
  assert.equal(before.meets, false);
  assert.equal(before.maxWhitePpb, null);
  assert.equal(before.maxWalkPpb, null);
  near(before.maxInitialPpb, 0.01636927594);
  near(after.timeBoundNs, 93.514987912);
  assert.equal(after.meets, true);
  near(after.maxHoldS, 1910.85224795);
  assert.equal(original.trades.find(x => x.id === 'ideal').maxHoldS, null);
  study.local = improved.id;
  const calibrated = runPnt(p, bank, lib).result;
  assert.deepEqual(calibrated.trades, original.trades);
  assert.equal(calibrated.local.frequencySigmaPpb, 0.015);
  const row = calibrated.rows.find(r => r.t === study.limits.durationS);
  near(row.phaseMeanNs + study.limits.k * row.phaseSigmaNs, after.timeBoundNs);
  assert.equal(row.phaseNs, row.timingNs);
  assert.equal(row.frequencyPpb, row.timingPpb);
  near(row.equivalentM, row.timingNs * 0.299792458);
  near(row.carrierHz, row.timingPpb * study.gnss.carrierMHz / 1000);
  // Changing initial calibration affects predictions and phase, but the
  // second difference cancels the time-linear portion of every realization.
  assert.notEqual(row.phaseNs, original.rows.at(-2).phaseNs);
  calibrated.stability.forEach((s, i) => {
    near(s.observed / original.stability[i].observed, 1);
    assert.equal(s.predicted, original.stability[i].predicted);
  });
});

test('a partial final interval remains inspectable and is excluded from uniformly sampled stability', () => {
  const {p, study, bank} = fixture();
  study.reference = study.local;
  study.offsetS = 4.25;
  const {result, inspect} = runPnt(p, bank, lib);
  assert.equal(result.rows.at(-1).t, 1805);
  assert.equal(result.rows.at(-1).time, p.start + 1809250);
  assert.equal(result.stability[0].pairs, 59);
  const last = inspect(result.rows.length - 1);
  near(last.clock.biasS * 1e9, result.rows.at(-1).phaseNs);
  assert.notEqual(last.clock.biasS, last.reference.biasS);
  near((last.clock.biasS - last.reference.biasS) * 1e9, result.rows.at(-1).relativeNs);
  study.durationS = 1800;
  const shorter = runPnt(p, bank, lib).result;
  assert.deepEqual(shorter.stability, result.stability);
  assert.deepEqual(shorter.rows, result.rows.slice(0, -1));
  assert.deepEqual(shorter.trades, result.trades);
});

test('GNSS holdover extrapolates the last measured rate during an outage and reacquires timing', () => {
  const {p, study, bank} = fixture();
  Object.assign(study, {source: 'nominal', timing: 'gnss', durationS: 210, outageStartS: 60,
    outageDurationS: 120, local: 'aging'});
  study.gnss.noise = false;
  bank.clocks.push({...bank.clocks.find(x => x.id === 'ideal'), id: 'aging', name: 'Known drift',
    offsetPpb: 0.5, agingPpbDay: 86.4, biasNs: -20});
  const {result} = runPnt(p, bank, lib);
  assert.deepEqual(result.rows.map(r => r.gnssAgeS), [0, 0, 30, 60, 90, 120, 0, 0]);
  for (const row of result.rows) {
    assert.equal(row.fix, row.gnssAgeS === 0);
    near(row.timingNs, 0.0005 * row.gnssAgeS ** 2, 1e-6);
    near(row.timingPpb, 0.001 * row.gnssAgeS, 1e-9);
  }
  study.outageStartS = 0;
  const cold = runPnt(p, bank, lib).result;
  for (const row of cold.rows.filter(r => r.t < 120)) {
    assert.equal(row.gnssAgeS, null);
    assert.equal(row.timingNs, null);
    assert.equal(row.timingPpb, null);
  }
  assert.equal(cold.rows[4].fix, true);
});

test('scenario draft round trip preserves clock profiles and study selection without serializing solutions', () => {
  const {p, study, bank} = fixture();
  bank.clocks.push({...bank.clocks[0], id: 'transfer', name: '  Calibration B  ', seed: 0,
    offsetPpb: -0.23, agingPpbDay: -0.01, tauS: 10, gateS: 2.5, whitePpb: 0.012, samples: [8]});
  const other = {...study, id: 'other', name: '  Calibrated run ', local: 'transfer', stepS: 0.75,
    durationS: 4.25, rows: [1], gnss: {...study.gnss, carrierMHz: 1200}, link: {...study.link, pathBiasNs: -2}};
  bank.studies.push(other);
  bank.active = other.id;
  bank.results = [{positionM: 123}];
  const clean = pntWorkspace(p, JSON.parse(JSON.stringify(bank)));
  assert.equal(clean.active, other.id);
  assert.equal(clean.clocks.at(-1).name, 'Calibration B');
  assert.equal(clean.studies.at(-1).name, 'Calibrated run');
  assert.equal(clean.clocks.at(-1).seed, 0);
  assert.equal(clean.clocks.at(-1).agingPpbDay, -0.01);
  assert.equal(clean.studies.at(-1).link.pathBiasNs, -2);
  assert.equal('results' in clean, false);
  assert.equal('rows' in clean.studies.at(-1), false);
  assert.equal('samples' in clean.clocks.at(-1), false);
  p.workspace = {pnt: bank};
  const saved = importScenario(exportScenario(p, {includePrivate: true}));
  assert.deepEqual(saved.workspace.pnt, clean);
  assert.deepEqual(runPnt(saved, saved.workspace.pnt, lib).result, runPnt(p, clean, lib).result);
  assert.equal(importScenario(exportScenario(p)).workspace?.pnt, undefined);
});

test('deleted endpoints, invalid profiles and invalid intervals cannot silently redefine a saved study', () => {
  const {p, bank, study} = fixture();
  study.peer = 'point:clock2';
  study.timing = 'transfer';
  p.targets.pop();
  const edited = pntWorkspace(p, bank);
  assert.equal(edited.studies[0].missingPeer, true);
  assert.throws(() => runPnt(p, edited, lib), /reference/i);
  study.peer = '';
  assert.throws(() => pntWorkspace(p, {...bank, clocks: [...bank.clocks, bank.clocks[0]]}), /identifier/i);
  for (const value of [{local: 'deleted'}, {limits: {...study.limits, timeLimitNs: 0, frequencyLimitPpb: 0}},
    {stepS: 0.0011}, {durationS: 86401}, {source: 'off', timing: 'gnss'}]) {
    assert.throws(() => runPnt(p, {...bank, studies: [{...study, ...value}]}, lib));
  }
  p.targets = [];
  const dropped = pntWorkspace(p, bank);
  assert.deepEqual(dropped.studies, []);
  assert.equal(dropped.active, '');
});
