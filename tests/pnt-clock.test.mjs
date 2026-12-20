import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clockDefaults, normalizeClock, clockStats, clockDiffusion, clockSeries, holdover, stability, empiricalAllan
} from '../public/pnt-clock.mjs';

const ideal = {phaseSigmaNs: 0, frequencySigmaPpb: 0, whitePpb: 0, walkPpb: 0};
function near(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected} (±${tolerance})`);
}

test('clock configuration retains signed corrections and rejects invalid physical inputs', () => {
  assert.deepEqual(normalizeClock(), clockDefaults);
  assert.deepEqual(normalizeClock({offsetPpb: '-0.25', seed: 0}), {...clockDefaults, offsetPpb: -0.25, seed: 0});
  for (const invalid of [
    {seed: -1}, {seed: 2 ** 32}, {seed: 1.5}, {whitePpb: -0.1}, {walkPpb: 'abc'},
    {frequencySigmaPpb: -1}, {phaseSigmaNs: null}, {tauS: 0}, {gateS: -1}, {biasNs: NaN}
  ]) assert.throws(() => normalizeClock(invalid), RangeError);
  for (const invalid of [[-1], [0, NaN], [1, 0.5], [0, Infinity]])
    assert.throws(() => clockSeries({}, invalid), RangeError);
  assert.throws(() => clockStats({}, -1), RangeError);
  assert.throws(() => stability({}, 0), RangeError);
  assert.throws(() => empiricalAllan([0, 1, 2], 0), RangeError);
  assert.throws(() => empiricalAllan([0, 1, 2], 1, 0.5), RangeError);
  assert.throws(() => empiricalAllan([0, NaN, 2], 1), RangeError);
  assert.throws(() => empiricalAllan([0, NaN, 2, 3, 4], 1, 2), RangeError);
  assert.equal(empiricalAllan([0, 1, 2, 3], 1, 2), null);
  assert.deepEqual(clockSeries({}, []), []);
});

test('deterministic phase integrates fractional frequency and linear aging in SI units', () => {
  const clock = {...ideal, biasNs: -10, offsetPpb: 2, agingPpbDay: -4};
  const rows = clockSeries(clock, [0, 21600, 43200, 86400]);
  const expected = [[-10, 2], [32390, 1], [43190, 0], [-10, -2]];
  rows.forEach(({biasS, fractional, meanS, meanY, sigmaS, sigmaY, covSY}, i) => {
    near(biasS * 1e9, expected[i][0], 1e-10);
    near(fractional * 1e9, expected[i][1]);
    assert.equal(meanS, biasS);
    assert.equal(meanY, fractional);
    assert.equal(sigmaS + sigmaY + covSY, 0);
  });
  assert.equal(stability(clock, 86400), 0);
  const phase = clockSeries(clock, [0, 21600, 43200, 64800, 86400]).map(s => s.biasS);
  near(empiricalAllan(phase, 21600, 2) * 1e9, Math.SQRT2);
});

test('clock covariance, diffusion and noise calibration account for gate overlap', () => {
  const clock = {phaseSigmaNs: 2, frequencySigmaPpb: 3, whitePpb: 4, walkPpb: 5, tauS: 3, gateS: 4};
  const {qPhase, qFreq} = clockDiffusion(clock);
  near(qPhase * 1e18, 48);
  near(qFreq * 1e18, 25);
  for (const t of [0, 0.25, 4, 8]) {
    const {sigmaS, sigmaY, covSY} = clockStats(clock, t);
    near(sigmaS * 1e9, Math.sqrt(4 + 9*t*t + 48*t + 25*t**3 / 3));
    near(sigmaY * 1e9, Math.sqrt(9 + 12 + 25*t));
    near(covSY * 1e18, 9*t + 12.5*t*t + 12*Math.min(t, 4));
  }
  near(stability(clock, 3) * 1e9, Math.sqrt(41));
  near(stability(clock, 12) * 1e9, Math.sqrt(104));
});

test('one seeded trajectory survives duplicate samples, changing readout gates and extending the end', () => {
  const clock = {gateS: 0.8, seed: 0};
  const times = [0, 0.1, 0.5, 1.9, 2.1, 2.6, 3.1, 4.05, 4.12];
  const a = clockSeries(clock, times);
  assert.deepEqual(a, clockSeries(clock, new Float64Array(times)));
  assert.deepEqual(a.slice(1), clockSeries(clock, times.slice(1)));
  assert.deepEqual(a.slice(0, 5), clockSeries(clock, times.slice(0, 5)));
  assert.deepEqual(clockSeries(clock, [0, 0.1, 0.1, ...times.slice(2)]), [a[0], a[1], ...a.slice(1)]);
  assert.notEqual(a[5].biasS, clockSeries({...clock, seed: 42}, times)[5].biasS);
  assert.deepEqual(a.map(row => row.biasS), clockSeries({...clock, gateS: 3}, times).map(row => row.biasS));
  const white = clockSeries({...ideal, whitePpb: 1, gateS: 2}, [0, 1, 2, 3, 5]);
  for (const [i, j] of [[2, 0], [3, 1], [4, 3]])
    near((white[i].biasS - white[j].biasS - 2 * white[i].fractional) * 1e9, 0);
});

test('NIST SP 1065 §12.4, Table 31 portable 1000-point overlapping Allan deviation benchmark', () => {
  const phase = [0];
  let n = 1234567890;
  for (let i = 0; i < 1000; i++) {
    phase.push(phase.at(-1) + n / 2147483647);
    n = n * 16807 % 2147483647;
  }
  for (const [m, reference] of [[1, 0.2922319], [10, 0.09159953], [100, 0.03241343]])
    near(empiricalAllan(phase, 1, m), reference, m === 1 ? 5e-8 : 5e-9);
});

test('32,768 independent seeds recover covariance at irregular times and overlapping white FM gates', () => {
  const clock = {tauS: 1.2, walkPpb: 0.3, gateS: 1.5, whitePpb: 0.8, phaseSigmaNs: 0.3,
    frequencySigmaPpb: 0.4, offsetPpb: -0.3, agingPpbDay: -0.2};
  const times = [0, 0.25, 0.37, 1.2, 1.75, 3.6, 3.75, 5.1], N = 32768;
  const sums = times.map(() => [0, 0, 0, 0, 0, 0]);
  for (let seed = 0; seed < N; seed++) {
    const rows = clockSeries({...clock, seed}, times);
    for (const [i, row] of rows.entries()) {
      const x = (row.biasS - row.meanS) / row.sigmaS, y = (row.fractional - row.meanY) / row.sigmaY;
      const s = sums[i], prior = rows[Math.max(0, i-1)];
      s[0] += x; s[1] += y; s[2] += x*x; s[3] += y*y; s[4] += x*y;
      s[5] += y * (prior.fractional - prior.meanY) / prior.sigmaY;
    }
  }
  sums.forEach((s, i) => {
    const t = times[i], t0 = times[Math.max(0, i-1)];
    const row = clockStats(clock, t), prior = clockStats(clock, t0);
    const overlapS = Math.max(0, clock.gateS - (t - t0));
    const cov = (0.4**2 + 3 * 0.3**2 * t0/1.2 + 0.8**2 * 1.2 * overlapS/1.5**2) * 1e-18;
    const expected = [0, 0, 1, 1, row.covSY / row.sigmaS / row.sigmaY, cov / row.sigmaY / prior.sigmaY];
    s.forEach((sum, j) => near(sum / N, expected[j], 0.04));
  });
});

test('phase realizations reproduce separate and combined Allan deviation curves', () => {
  const times = Float64Array.from({length: 32768}, (_, i) => i * 0.5);
  for (const overrides of [{walkPpb: 0}, {whitePpb: 0}, {}]) {
    const clock = {...ideal, whitePpb: 0.8, walkPpb: 0.3, tauS: 1.2, ...overrides};
    const phase = clockSeries(clock, times).map(s => s.biasS);
    for (const m of [1, 5, 10, 20])
      near(empiricalAllan(phase, 0.5, m) / stability(clock, 0.5 * m), 1, 0.06);
  }
});

test('sizing solves each one-variable requirement, including both time and frequency constraints', () => {
  const limits = {durationS: 100, timeLimitNs: 200, frequencyLimitPpb: 2, k: 2};
  const clock = {...ideal, tauS: 4, gateS: 1};
  const result = holdover(clock, limits);
  assert.equal(result.meets, true);
  assert.equal(result.maxHoldS, null);
  near(result.maxInitialPpb, 1);
  near(result.maxWhitePpb, 0.5);
  near(result.maxWalkPpb, 1 / Math.sqrt(75));
  const mixed = {biasNs: -5, offsetPpb: 0.05, agingPpbDay: -12, tauS: 4, gateS: 3};
  const sizes = holdover(mixed, limits);
  for (const [key, limit] of [['frequencySigmaPpb', sizes.maxInitialPpb],
    ['whitePpb', sizes.maxWhitePpb], ['walkPpb', sizes.maxWalkPpb]]) {
    assert.equal(holdover({...mixed, [key]: limit * 0.999999}, limits).meets, true);
    assert.equal(holdover({...mixed, [key]: limit * 1.000001}, limits).meets, false);
  }
  const impossible = holdover({...ideal, biasNs: 201}, limits);
  assert.equal(impossible.meets, false);
  assert.equal(impossible.maxHoldS, 0);
  assert.equal(impossible.maxWhitePpb, null);
  assert.equal(impossible.maxInitialPpb, null);
  assert.equal(impossible.maxWalkPpb, null);
  const boundary = holdover({...ideal, whitePpb: 0.1}, {durationS: 10, frequencyLimitPpb: 0.3, k: 3});
  assert.equal(boundary.meets, true);
  assert.equal(boundary.maxHoldS, null);
  assert.equal(boundary.maxInitialPpb, 0);
});

test('maximum holdover has no fixed time cap and takes no credit for signed cancellation', () => {
  const limits = {durationS: 100, timeLimitNs: 10, k: 2};
  near(holdover({...ideal, biasNs: -5, offsetPpb: 0.1}, limits).maxHoldS, 50);
  near(holdover({...ideal, whitePpb: 2}, limits).maxHoldS, 6.25);
  near(holdover({...ideal, walkPpb: 0.005}, limits).maxHoldS, 100);
  near(holdover({...ideal, offsetPpb: 1e-12}, limits).maxHoldS / 1e13, 1);
  assert.equal(holdover({...ideal, biasNs: 10, walkPpb: 1e-15}, limits).maxHoldS, 0);
  const frequency = {durationS: 10, frequencyLimitPpb: 4, k: 2};
  assert.equal(holdover({...ideal, whitePpb: 2}, frequency).maxHoldS, null);
  near(holdover({...ideal, walkPpb: 0.2}, frequency).maxHoldS, 100 / 3);
  assert.throws(() => holdover({}, {durationS: 1}), RangeError);
  assert.throws(() => holdover({}, {...limits, k: 0}), RangeError);
  assert.throws(() => holdover({}, {...limits, durationS: 0}), RangeError);
});
