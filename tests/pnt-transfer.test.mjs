import assert from 'node:assert/strict';
import test from 'node:test';
import * as lib from 'satellite.js';
import {clockSeries, clockStats} from '../public/pnt-clock.mjs';
import {pntExample} from '../public/pnt-example.mjs';
import {runPnt} from '../public/pnt-model.mjs';
import {transferDefaults, normalizeTransfer, transferSeries} from '../public/pnt-transfer.mjs';

const C = 299792458, A = 6378137, B = A * (1 - 1 / 298.257223563);
const ideal = {phaseSigmaNs: 0, frequencySigmaPpb: 0, whitePpb: 0, walkPpb: 0};
const perfect = {timestampSigmaNs: 0, pathSigmaNs: 0, asymmetrySigmaNs: 0};
const site = (position, velocity = [0, 0, 0]) => t => ({
  position: position.map((x, i) => x + t * velocity[i]), velocity
});
function run(settings, times, local = ideal, ref = ideal, rx = null, tx = null) {
  return transferSeries({...perfect, ...settings}, times,
    clockSeries(local, times), clockSeries(ref, times), rx, tx, local, ref);
}
function near(actual, expected, tol = 1e-18) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tol,
    `${actual} differs from ${expected} by more than ${tol}`);
}

test('time transfer validates settings, aligned clocks, times and endpoint choices', () => {
  assert.deepEqual(normalizeTransfer(), transferDefaults);
  assert.equal(normalizeTransfer({intervalS: '0.1'}).intervalS, 0.1);
  for (const bad of [{mode: 'other'}, {intervalS: 0}, {turnaroundMs: -1}, {pathSigmaNs: -1},
    {asymmetryNs: null}, {seed: 0.1}, {seed: 2**32}, {minElevationDeg: 91},
    {outageDurationS: Infinity}, {timestampSigmaNs: ''}])
    assert.throws(() => normalizeTransfer(bad), RangeError);
  assert.throws(() => transferSeries({}, [0], [], []), /per epoch/);
  assert.throws(() => transferSeries({}, [0], [{}], [{}]), /phase/);
  assert.throws(() => run({}, [0,0]), /increasing/);
  assert.throws(() => run({}, [0], ideal, ideal, site([A, 0, 0])), /both/);
  assert.deepEqual(run({}, []), []);
});

test('one-way retains common delay, two-way cancels it and retains half the asymmetry', () => {
  const local = {...ideal, biasNs: 15}, ref = {...ideal, biasNs: -8};
  const settings = {pathBiasNs: 42, asymmetryNs: -8, turnaroundMs: 3};
  for (const mode of ['one-way', 'two-way']) {
    const [row] = run({...settings, mode}, [0], local, ref);
    const one = mode === 'one-way', error = (one ? 42 - 4 : -4) * 1e-9;
    const {t1S, t2S, t3S, t4S} = row.stamps;
    near(row.rawS, 23e-9);
    near(row.measuredS, row.rawS + error);
    near(row.correctedS, -error);
    near(row.rangeM, 0);
    near(t2S - t1S, 61e-9);
    if (one) {
      assert.equal(t3S, null);
      assert.equal(t4S, null);
      assert.equal(row.reverseS, null);
    } else {
      near(t3S, 15e-9);
      near(t4S - t3S, 23e-9);
      near(row.observableS, (t2S - t1S - t4S + t3S) / 2);
    }
  }
});

test('separate retarded path solutions match a closed-form moving polar link', () => {
  const u = 6200, v = 100, range = 1e6;
  const local = site([0, 0, B + 10 + range], [0, 0, u]);
  const ref = site([0, 0, B + 10], [0, 0, v]);
  const a = {...ideal, biasNs: -250, offsetPpb: 1300, agingPpbDay: 8000};
  const b = {...ideal, biasNs: 70, offsetPpb: -210, agingPpbDay: -5000};
  for (const mode of ['one-way', 'two-way']) {
    const [row] = run({mode, turnaroundMs: 50}, [0], a, b, local, ref);
    const two = mode === 'two-way', reverse = range / (C + u);
    const d2 = two ? -0.05 - reverse : 0;
    near(row.forwardS, (range + (u - v) * d2) / (C - v), 3e-17);
    if (two) near(row.reverseS, reverse, 3e-17);
    assert.equal(row.visible, true);
    assert.ok(Math.abs(row.observableS - row.rawS) > 1e-10);
    near(row.measuredS, -320e-9, 3e-17);
    near(row.correctedS, 0, 3e-17);
    near(row.correctedY, 0);
  }
});

test('first-order Earth rotation term has the correct sign and cancels after correction', () => {
  const y = 3e6;
  const [row] = run({}, [0], ideal, ideal, site([A + 1e6, y, 0]), site([A, 0, 0]));
  const sagnac = 7.2921151467e-5 * A * y / C**2;
  near((row.forwardS - row.reverseS) / 2, sagnac, 1e-16);
  near(row.rawS, 0);
  near(row.correctedS, 0, 5e-18);
});

test('surface elevation mask, orbital crosslinks, missing states and Earth blockage gate exchanges', () => {
  const surface = site([A, 0, 0]), low = site([A + 1e5, 1e6, 0]);
  const high = site([A + 5e5, 0, 0]), far = site([-A - 5e5, 0, 0]);
  for (const [rx, tx, mask, expected] of [
    [low, surface, 5, true], [surface, low, 7, false], [surface, surface, 80, true],
    [high, low, 60, true], [far, high, -90, false], [far, surface, -90, false],
    [() => null, surface, 0, false]
  ]) {
    const [row] = run({minElevationDeg: mask}, [0], ideal, ideal, rx, tx);
    assert.equal(row.visible, expected);
    assert.equal(row.updated, expected);
    assert.equal(row.status, expected ? 'sync' : 'blocked');
    assert.equal(row.stamps !== null, expected);
  }
});

test('outages are half-open, missed attempts never initialize a clock and cadence stays anchored', () => {
  const times = [0, 4, 10, 15, 21, 28, 33, 40];
  const rows = run({outageStartS: 0, outageDurationS: 10, intervalS: 10}, times, ideal, ideal,
    t => site([t === 21 ? -A - 1e6 : A + 1e6, 0, 0])(t), site([A, 0, 0]));
  assert.deepEqual(rows.map(r => r.status),
    ['outage', 'outage', 'sync', 'tracking', 'blocked', 'tracking', 'sync', 'sync']);
  assert.deepEqual(rows.map(r => r.ageS), [null, null, 0, 5, 11, 18, 0, 0]);
  assert.deepEqual(rows.filter(r => r.attempted).map(r => r.t), [0, 10, 21, 33, 40]);
  for (const key of ['ageS', 'estimateS', 'estimateY', 'correctedS', 'correctedY', 'sigmaS', 'sigmaY'])
    assert.equal(rows[0][key], null, key);
  assert.equal(rows[4].holding, true);
  assert.equal(rows[4].measuredS, null);
  const fractional = run({intervalS: 0.1}, [0, 0.1, 0.2, 0.3, 0.4]);
  assert.ok(fractional.every(r => r.updated));
  const fractionalGap = run({intervalS: 0.1, outageStartS: 0.1, outageDurationS: 0.2}, [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(fractionalGap.map(r => r.updated), [true, false, false, true]);
  const wait = run({intervalS: 10, outageDurationS: 3}, [0, 5, 10]);
  assert.deepEqual(wait.map(r => r.status), ['outage', 'waiting', 'sync']);
});

test('holdover uncertainty agrees with free-running noise propagation for both clocks', () => {
  const a = {...ideal, frequencySigmaPpb: 0.08, whitePpb: 0.5, walkPpb: 0.008, tauS: 4, gateS: 2};
  const b = {...ideal, frequencySigmaPpb: 0.05, whitePpb: 0.2, walkPpb: 0.003, seed: 98};
  const rows = run({mode: 'one-way', intervalS: 5, outageStartS: 5, outageDurationS: 115},
    [0, 5, 50, 75, 120], a, b);
  for (const r of rows.slice(0, -1)) {
    const l = clockStats(a, r.t), ref = clockStats(b, r.t);
    near(r.sigmaS, Math.hypot(l.sigmaS, ref.sigmaS));
    near(r.sigmaY, Math.hypot(l.sigmaY, ref.sigmaY));
  }
  assert.equal(rows.at(-1).status, 'sync');
  near(rows.at(-1).sigmaS, 0);
  near(rows.at(-1).correctedS, 0);
});

test('a measured frequency correction survives holdover independently of hidden clock truth', () => {
  const times = [0, 10, 20, 60, 3600], a = {...ideal, frequencySigmaPpb: 10};
  const local = clockSeries(a, times), ref = clockSeries(ideal, times);
  const simulate = () => transferSeries({...perfect, mode: 'one-way', intervalS: 10,
    outageStartS: 20, outageDurationS: 5000}, times, local, ref, null, null, a, ideal);
  const rows = simulate();
  near(rows[0].estimateY, 0);
  assert.ok(Math.abs(rows[0].rawY) > 1e-11);
  near(rows[1].estimateY, rows[1].rawY);
  near(rows.at(-1).correctedS, 0);
  for (const x of local.slice(2)) { x.biasS += 1; x.fractional -= 1e-3; }
  const changed = simulate();
  assert.deepEqual(changed.map(r => r.estimateS), rows.map(r => r.estimateS));
  assert.deepEqual(changed.map(r => r.estimateY), rows.map(r => r.estimateY));
  near(changed.at(-1).correctedS, 1, 1e-15);
});

test('only timestamp variance averages down, and persistent calibration errors repeat by seed', () => {
  const times = Array.from({length: 100}, (_, i) => 1e7 + i);
  for (const mode of ['one-way', 'two-way']) {
    const c = {mode, intervalS: 1, timestampSigmaNs: 3, pathSigmaNs: 4, asymmetrySigmaNs: 6};
    const rows = run(c, times), one = mode === 'one-way';
    assert.deepEqual(rows, run(c, times));
    assert.notEqual(rows[0].measuredS, run({...c, seed: 0}, times)[0].measuredS);
    const floor = one ? 5 : 3, variance = one ? 18 : 9;
    for (const [i, r] of rows.entries()) {
      near(r.calibratedSigmaS, floor * 1e-9);
      near(r.measurementSigmaS, Math.sqrt(floor**2 + variance) * 1e-9);
      near(r.sigmaS, Math.sqrt(floor**2 + variance / (i + 1)) * 1e-9);
      const s = r.stamps;
      const fwd = s.t2OffsetS - s.t1OffsetS;
      near(r.observableS, one ? fwd : (fwd - s.t4OffsetS + s.t3OffsetS) / 2);
    }
  }
});

test('seeded realizations reproduce predicted phase scatter after updates and holdover', () => {
  const times = [0, 10, 20, 30, 90, 300], count = 1500;
  const z2 = times.map(() => 0);
  for (let i = 0; i < count; i++) {
    const rows = run({intervalS: 10, outageStartS: 40, outageDurationS: 400, seed: i,
      timestampSigmaNs: 1, asymmetrySigmaNs: 2}, times, {seed: i + 7000}, {seed: i + 9000});
    for (const [j, r] of rows.entries()) z2[j] += (r.correctedS / r.sigmaS)**2;
  }
  for (const sum of z2) near(Math.sqrt(sum / count), 1, 0.08);
});

test('Studio orbiter exchanges with the station, coasts out of view and reacquires', () => {
  const project = pntExample(), bank = project.workspace.pnt;
  const study = bank.studies.find(s => s.peer && s.timing === 'transfer');
  bank.active = study.id;
  study.source = 'off';
  const {result, inspect} = runPnt(project, bank, lib);
  const first = result.rows.findIndex(r => r.updated);
  const blocked = result.rows.findIndex((r, i) => i > first && r.status === 'blocked');
  const next = result.rows.findIndex((r, i) => i > blocked && r.updated);
  assert.ok(first >= 0 && blocked > first && next > blocked);
  assert.ok(result.rows[first].rangeM > 1e5);
  assert.ok(result.rows[first].forwardS !== result.rows[first].reverseS);
  assert.ok(result.rows[next - 1].ageS > study.link.intervalS);
  assert.ok(result.rows[next - 1].transferSigmaNs > result.rows[next].transferSigmaNs);
  assert.equal(result.rows[next].ageS, 0);
  for (const i of [first, blocked, next]) {
    const {link} = inspect(i), row = result.rows[i];
    assert.equal(row.fix, false);
    assert.equal(row.timingNs, link.correctedS * 1e9);
    assert.equal(row.timingPpb, link.correctedY * 1e9);
    assert.equal(row.updated, !!link.stamps);
    assert.equal(row.transferSigmaNs, link.sigmaS * 1e9);
  }
});
