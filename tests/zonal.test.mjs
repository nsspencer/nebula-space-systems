import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import { rideState, satelliteRecord, stateAt } from '../public/astro.mjs';
import { computeOrbitAnalysis } from '../public/orbit-analysis.mjs';
import { EARTH_MU, trajectoryBounds, trajectoryProvider, validateTrajectory } from '../public/trajectory.mjs';

const epoch = Date.UTC(2026, 1, 1);
const DAY = 86400000;
const cases = [
  // semimajor axis (km), e, inclination, RAAN, argument of periapsis, M (degrees)
  [6800, .0015, 51.6, 17, 115, 147],
  [26600, .737, 63.4, 99, 270, 25],
  [42164, .0001, 0, 55, 0, 357],
  [6890, .001, 97.4, 180, 75, 27],
];
function record(index, propagator) {
  const [a, ...other] = cases[index];
  return ['3000000001', 'Reference', epoch, 86400 / (2 * Math.PI) * Math.sqrt(EARTH_MU / a**3), ...other,
    0, 0, 0, 'payload', '', 'unknown', [], { kind: 'ideal', propagator }];
}

// Independent fixtures from SciPy solve_ivp DOP853 (rtol 2.4e-14,
// atol 1e-15, max_step 120 s). Initial state from brentq solving Kepler
// and Rz(RAAN) Rx(inclination) Rz(argument). Force for each degree n:
//   d = r/|r|, s = d.z, g0 = 398600.4418/|r|²
//   g_n/g0 = Jn (6378.137/|r|)^n [(n+1) Pn(s) d - Pn'(s) (ẑ - s d)].
// Sample times for cases 0–1 are 86400.125 and 604800 seconds, and
// −86400.875 and −604800 for cases 2–3. States in km and km/s.
const examples = [
  [0, 'j2',
    [1118.2299378165787, 4366.619309166579, 5092.795088924468, -7.447758211024894, -0.16381208123974467, 1.7636388892102774],
    [6562.052817269636, -656.5121718905027, 1705.514537002797, -0.9806407926357346, 5.026193597628939, 5.681614081586158]],
  [0, 'j3',
    [1117.5379965432965, 4366.524452959768, 5092.864719744197, -7.447954201671001, -0.16404713382485797, 1.763380880147776],
    [6559.4969825026055, -656.0167563364115, 1705.1504678249614, -0.9811491531846626, 5.0281287747793995, 5.683744976320178]],
  [1, 'j2',
    [-5851.4309141253525, 15339.017993864525, 6830.194743080463, -2.559207651789993, 1.3831250026276938, 4.624481271426475],
    [-6597.1431286376255, 15909.666346825923, 8630.431849533983, -2.3857613148621346, 1.0298692248711754, 4.43207508152581]],
  [1, 'j3',
    [-5851.313678499596, 15338.999368063196, 6830.132550813726, -2.559209117813148, 1.3831484113129373, 4.624494884172345],
    [-6596.329134256811, 15909.582195911868, 8630.033124681093, -2.3857762106732334, 1.030001803140054, 4.432164024497867]],
  [2, 'j2',
    [26542.905463606923, 32755.49374904695, 0, -2.3890718643875988, 1.935922203627652, 0],
    [29865.617536345344, 29757.296017298795, 0, -2.1704062197411753, 2.1782508973057397, 0]],
  [2, 'j3',
    [26542.90546360769, 32755.493749046535, -1.1200533721799532e-7, -2.389071864387562, 1.9359222036276853, 7.440530757615066e-10],
    [29865.61753635868, 29757.296017284716, -0.000004683776551910767, -2.1704062197402125, 2.1782508973067274, 5.175401658168543e-9]],
  [3, 'j2',
    [-4008.734578269363, 788.9934604592955, 5547.975035411085, 6.197412766425673, 0.4639622334001814, 4.390406191487751],
    [4453.114126294174, 154.16117391844685, 5248.9348013226645, 5.742775369830084, -1.3169001363178932, -4.824712415928548]],
  [3, 'j3',
    [-4010.656232895276, 788.8006986426744, 5546.266278383566, 6.195773018874827, 0.4643602937903462, 4.393198324294935],
    [4440.804089927803, 157.22717684452266, 5261.115820037094, 5.755994834374003, -1.3161176796866012, -4.806613359777102]],
];

test('J2 and J2 + J3 match independent DOP853 Cartesian trajectories', () => {
  for (const [index, mode, day, week] of examples) {
    const orbit = satelliteRecord(record(index, mode));
    for (const [time, reference] of [[index < 2 ? DAY + 125 : -DAY - 875, day], [index < 2 ? 7 * DAY : -7 * DAY, week]]) {
      const { position: p, velocity: v } = stateAt(orbit, epoch + time);
      const err = [p.x, p.y, p.z, v.x, v.y, v.z].map((val, i) => val - reference[i]);
      // Allow 1 cm and 0.01 mm/s for rounding across JS engines.
      assert.ok(Math.hypot(...err.slice(0, 3)) < 1e-5, [index, mode, time, ...err].join(', '));
      assert.ok(Math.hypot(...err.slice(3)) < 1e-8);
    }
  }
});

test('osculating epoch is shared with Kepler and the J3 axial force stays finite at the equator', () => {
  const legacy = satelliteRecord(record(2));
  const twoBody = satelliteRecord(record(2, 'two-body'));
  const j2 = satelliteRecord(record(2, 'j2'));
  const j3 = satelliteRecord(record(2, 'j3'));
  for (const num of [twoBody, j2, j3]) assert.deepEqual(stateAt(num, epoch), stateAt(legacy, epoch));
  assert.deepEqual(stateAt(legacy, epoch + DAY), stateAt(twoBody, epoch + DAY));
  assert.equal(stateAt(j2, epoch + 60000).position.z, 0);
  assert.ok(stateAt(j3, epoch + 60000).position.z < 0);
  assert.notDeepEqual(stateAt(twoBody, epoch + DAY), stateAt(j2, epoch + DAY));
});

test('a seek and replay agree bit-for-bit after cache eviction and in reverse', () => {
  const a = satelliteRecord(record(1, 'j3'));
  const b = satelliteRecord(record(1, 'j3'));
  const offsets = [0, 15.625, 60000, 7199999, 7200000, 7200001.25, DAY + 65, 2 * DAY, 5.5 * DAY, 30*DAY-1, 30*DAY, 30*DAY+1, 91*DAY+123];
  const times = offsets.flatMap(dt => [epoch + dt, epoch - dt]);
  const outputs = times.map(t => stateAt(a, t));
  stateAt(a, epoch + 60000).position.x = 0;
  for (let i = times.length - 1; i >= 0; i--) {
    assert.deepEqual(stateAt(b, times[i]), outputs[i]);
    assert.deepEqual(stateAt(a, times[i]), outputs[i]);
  }
  assert.ok(outputs.every(s=>Number.isFinite(s?.position.x)));
  assert.deepEqual(trajectoryBounds(record(0, 'j3')), { start: -Infinity, end: Infinity, analysisStart: -Infinity });
  for (const dt of [Infinity, NaN, 8640000000000000]) assert.equal(stateAt(a, epoch + dt), null);
});

test('zonal motion preserves axial angular momentum and energy through eccentric perigee passes', () => {
  const orbit = satelliteRecord(record(1, 'j3'));
  const invariant = t => {
    const { position: p, velocity: v } = stateAt(orbit, epoch + t);
    const r = Math.hypot(p.x, p.y, p.z), s = p.z / r, u = 6378.137 / r;
    const j2 = 1.08262999e-3 * u**2 * (3 * s**2 - 1) / 2;
    const j3 = -2.53215307e-6 * u**3 * (5 * s**3 - 3 * s) / 2;
    return [Math.hypot(v.x, v.y, v.z)**2 / 2 - EARTH_MU / r * (1 - j2 - j3), p.x * v.y - p.y * v.x];
  };
  const baseline = invariant(0);
  for (let t = 0; t < 7 * DAY; t += 191725) {
    invariant(t).forEach((value, index) => assert.ok(Math.abs(value / baseline[index] - 1) < 5e-12));
  }
});

test('sampled ascent hands off to numerical orbit and analysis respects numerical bounds', () => {
  const vehicle = record(0, 'j2');
  const after = satelliteRecord(vehicle);
  const insertion = epoch + 60000;
  Object.assign(vehicle[16], { insertion, illustrative: true, samples: [
    [epoch, 6400, 0, 0, 0, 1, 0], [insertion, 6800, 200, 0, 0, 8, 0],
  ] });
  const track = satelliteRecord(vehicle);
  assert.equal(stateAt(track, epoch).position.x, 6400);
  assert.deepEqual(stateAt(track, insertion), stateAt(after, insertion));
  const observer = { latitude: 45, longitude: -50 };
  const look = rideState(track, observer, insertion, satellite, null, () => null);
  const velocity = stateAt(after, insertion).velocity;
  assert.equal(look.speed, Math.hypot(velocity.x, velocity.y, velocity.z));
  assert.equal(computeOrbitAnalysis(vehicle, observer, epoch, 0, satellite, epoch + 150000).start, insertion);
  const cap = epoch + 30 * DAY;
  assert.equal(computeOrbitAnalysis(vehicle, observer, cap - 60000, 0, satellite, cap + 60000).end, cap + 60000);
  vehicle[16].end=cap;
  assert.equal(computeOrbitAnalysis(vehicle, observer, cap - 60000, 0, satellite, cap + 60000).end, cap);
});

test('reject incompatible propagators and pathological inputs without a Kepler fallback', () => {
  assert.equal(trajectoryProvider(), 'SGP4 · satellite.js 6.0.1');
  assert.equal(trajectoryProvider({ kind: 'ephemeris' }), 'Cubic Hermite · TEME samples');
  assert.equal(trajectoryProvider(record(1)[16]), 'Two-body · Kepler');
  assert.equal(trajectoryProvider(record(1, 'j2')[16]), 'J2 · Numerical v1');
  assert.equal(trajectoryProvider(record(1, 'j3')[16]), 'J2 + J3 · Numerical v1');
  for (const mode of ['J2', 'j4', 'sgp4', '', null, 1]) assert.throws(() => satelliteRecord(record(0, mode)), /propagator/i);
  for (const kind of ['ephemeris', 'omm', 'tle']) assert.throws(() => trajectoryProvider({ kind, propagator: 'j2' }));
  const vehicle = record(0, 'j2');
  vehicle[3] = 0.001;
  assert.throws(() => validateTrajectory(vehicle), /apogee/);
  const far = record(1, 'j3');
  far[16].insertion = epoch + 31 * DAY;
  assert.equal(validateTrajectory(far),far);
  far[16].end=epoch+DAY;
  assert.throws(() => validateTrajectory(far), /time bounds/);
  const impact = record(0, 'j2');
  impact.splice(3, 6, 86400 / (2 * Math.PI) * Math.sqrt(EARTH_MU / 6379**3), 0, 0, 0, 0, 0);
  const orbit = satelliteRecord(impact);
  assert.ok(stateAt(orbit, epoch));
  assert.equal(stateAt(orbit, epoch + DAY), null);
  assert.ok(stateAt(orbit, epoch + 5000));
  assert.equal(stateAt(orbit, epoch + 5000000), null);
});
