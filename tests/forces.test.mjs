import test from 'node:test';
import assert from 'node:assert/strict';
import * as astronomy from 'astronomy-engine';
import * as satellite from 'satellite.js';
import { createStateEvaluator, hasEarthOrientation, temeToEarthFixed } from '../analysis.mjs';
import { satelliteRecord, stateAt } from '../public/astro.mjs';
import { createVehicle } from '../public/vehicles.mjs';
import { createScenario, importScenario, exportScenario } from '../public/scenarios.mjs';
import { trajectoryBounds } from '../public/trajectory.mjs';
import { parseEnvironment } from '../public/force-editor.mjs';
import { solveTrajectory } from '../public/force-solver.mjs';
import { EARTH_MU, zonalDerivative } from '../public/zonal.mjs';
import { advancedTrajectory, bodyVectors, forceDerivative, massDensity, normalizeForces,
  orbitUncertainty, sunlightFraction } from '../public/forces.mjs';

const epoch = Date.UTC(2026, 1, 10, 17), day = 86400000;
const initial = { position: { x: 6900, y: 125, z: 600 }, velocity: { x: -0.5, y: 5.5, z: 5.2 } };
const baseline = { gravity: 0, sun: false, moon: false, srp: false };
const vector = state => [...Object.values(state.position), ...Object.values(state.velocity)];
const diff = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
const vehicle = (forces, propagator = 'advanced') => createVehicle({ kind: 'ideal', id: '3000000151', name: 'Research',
  propagator, forces, epoch, perigeeKm: 450, inclination: 51.5, raan: 15 }, satellite);

test('EGM96 12 × 12 rotating gravity agrees with independent spherical-coordinate references', () => {
  // SciPy assoc_legendre_p_all(12,12,sin(latitude),diff_n=1) including
  // Condon–Shortley sign correction, radial & angular potential derivatives,
  // Rotation.from_euler('xy', ...) after GMST in seconds, solve_ivp DOP853
  // with rtol 2.3e-14 and atol 1e-15. See FORCES.md for full conventions.
  const settings = { ...baseline, gravity: 12, dut1Seconds: -0.147, xpArcsec: 0.13, ypArcsec: 0.29 };
  const acceleration = forceDerivative(settings), derivative = new Float64Array(6);
  acceleration(epoch, vector(initial), derivative);
  assert.ok(diff(derivative.slice(3), [-0.00828505265453787, -0.00014997869207827733, -0.0007224098486959584]) < 1e-14);
  for (const z of [7000, -7000]) {
    acceleration(epoch, [0, 0, z, 7, 0, 0], derivative);
    assert.ok(derivative.every(Number.isFinite));
  }
  const at = advancedTrajectory(initial, epoch, settings);
  for (const [seconds, expected] of [
    [86400, [5684.727475907673,2419.5075290449113,3178.679014163266,-4.225697189213311,4.888313437873054,3.925794538268492]],
    [86400/11, [-5030.02992003502,3667.3291677966117,3091.541835609011,-5.169983236029282,-3.787862481068438,-4.005931758256866]],
    [-10800, [4907.161745898753,3425.7724138931644,3545.5664469064236,-5.3197255045414575,4.0327710926875895,3.5296931044652333]],
  ]) {
    const actual = vector(at(epoch + seconds * 1000));
    assert.ok(diff(actual.slice(0, 3), expected.slice(0, 3)) < 1e-5);
    assert.ok(diff(actual.slice(3), expected.slice(3)) < 1e-8);
  }
});

test('pinned UT1 and pole interpolation transform both position and differential velocity', () => {
  const midnight = Date.UTC(2026, 1, 10);
  // Synthetic one-second offset change tests exclusion of a leap step.
  const forces = { eop: [[midnight,.3471,.1,.1,'OBS'], [midnight + day,-.6519,.3,.2,'PRD']] };
  assert.ok(hasEarthOrientation(forces));
  const fixed = temeToEarthFixed(initial, epoch, forces, satellite);
  // Independent SciPy Rotation.from_euler('zxy', [-gmst,yp,xp]) with
  // GMST82 in decimal seconds and a five-point derivative at ±5, ±10 s.
  assert.ok(diff(Object.values(fixed.position), [5670.396414028093,-3933.477010150738,599.9900985791078]) < 1e-8);
  assert.ok(diff(Object.values(fixed.velocity), [2.52377718058242,4.3405022768624,5.20000055226194]) < 1e-10);
  const atLast = temeToEarthFixed(initial, epoch + day, forces, satellite);
  assert.deepEqual(atLast, temeToEarthFixed(initial, epoch + day, {
    dut1Seconds: -.6519, xpArcsec:.3, ypArcsec:.2,
  }, satellite));
  assert.throws(() => temeToEarthFixed(initial, epoch + 2 * day, forces, satellite), /outside/i);
});

test('advanced scripting ECEF, subpoint and observer angles use one Earth orientation while zero offsets preserve GMST', () => {
  const station = { latitude: 47, longitude: -100, heightKm: 0.2 };
  const ground = { latitude: station.latitude * Math.PI / 180, longitude: station.longitude * Math.PI / 180, height: station.heightKm };
  const f = { ...baseline, dut1Seconds: -.37, xpArcsec: .15, ypArcsec: .32 };
  const corrected = createStateEvaluator(vehicle(f), station);
  const uncorrected = createStateEvaluator(vehicle(baseline), station);
  const previous = uncorrected(epoch), actual = corrected(epoch);
  assert.equal(hasEarthOrientation(normalizeForces()), false);
  const gmst = satellite.gstime(epoch / day + 2440587.5);
  const position = satellite.eciToEcf(previous.teme.position, gmst);
  const velocity = satellite.eciToEcf(previous.teme.velocity, gmst);
  velocity.x += 7.292115e-5 * position.y;
  velocity.y -= 7.292115e-5 * position.x;
  assert.deepEqual(previous.ecef, { position, velocity });
  assert.deepEqual(previous.teme, actual.teme);
  assert.notDeepEqual(previous.ecef, actual.ecef);
  assert.notEqual(previous.look.sunElevation, actual.look.sunElevation);
  const fixed = temeToEarthFixed(actual.teme, epoch, f, satellite);
  assert.deepEqual(actual.ecef, fixed);
  const geo = satellite.eciToGeodetic(fixed.position, 0);
  assert.ok(Math.abs(actual.subpoint.latitude - geo.latitude * 180 / Math.PI) < 1e-10);
  assert.ok(Math.abs(actual.subpoint.longitude - geo.longitude * 180 / Math.PI) < 1e-10);
  const look = satellite.ecfToLookAngles(ground, fixed.position);
  assert.ok(Math.abs(actual.look.elevation - look.elevation * 180 / Math.PI) < 1e-10);
  const t = epoch + 60000;
  const measuredRate = (corrected(t + 250).look.rangeKm - corrected(t - 250).look.rangeKm) / .5;
  assert.ok(Math.abs(corrected(t).look.rangeRateKmS - measuredRate) < 1e-6);
});

test('adaptive propagation agrees with Kepler when all perturbations are disabled, independent of seeks', () => {
  const exact = satelliteRecord(vehicle(undefined, 'two-body'), satellite);
  const a = satelliteRecord(vehicle(baseline), satellite), b = satelliteRecord(vehicle(baseline), satellite);
  for (const offset of [7 * day, day, 60000.375, 3600000, 5 * day, 0]) {
    const state = stateAt(a, epoch + offset);
    assert.deepEqual(state, stateAt(b, epoch + offset));
    assert.ok(diff(vector(state).slice(0, 3), vector(stateAt(exact, epoch + offset)).slice(0, 3)) < 1e-5);
  }
  assert.ok(stateAt(a, epoch + 7 * day + 1));
  assert.equal(stateAt(a, epoch - 1), null);
});

test('long DOP853 arcs restore sparse checkpoints exactly after dense eviction', () => {
  const radius=7000,speed=Math.sqrt(EARTH_MU/radius);
  let calls=0;
  const at=solveTrajectory([radius,0,0,0,speed,0],epoch,(ms,y,out)=>{
    calls++;
    zonalDerivative(y,'two-body',out);
    return 1;
  },{rtol:1e-10,maxStepSeconds:30});
  // Over 250,000 accepted steps. Check the analytic circular solution
  // independently, then seek within the old arc and resume at its frontier.
  for (const direction of [1,-1]) {
    const probe=epoch+direction*(13.4*day+56), earlier=at(probe);
    const dt=direction*(90*day+1234), far=at(epoch+dt);
    const phase=dt/1000*speed/radius;
    assert.ok(Math.hypot(far.position.x-radius*Math.cos(phase),far.position.y-radius*Math.sin(phase))<.0002);
    calls=0;
    assert.deepEqual(at(probe),earlier);
    assert.ok(calls>0 && calls<=512*13,'seek regenerated at most one page');
    calls=0;
    assert.deepEqual(at(epoch+dt),far);
    assert.equal(calls,0,'end page is still resident');
    assert.ok(at(epoch+dt+direction*60000));
    assert.ok(calls<100,'extends without replaying the whole arc');
  }
});

test('Sun and Moon vectors track an independent astronomy engine at monthly epochs', () => {
  for (let i = 0; i < 240; i++) {
    const time = Date.UTC(2015, i, 15);
    const date = new Date(time), coords = bodyVectors(time);
    for (const [j, body] of [astronomy.Body.Sun, astronomy.Body.Moon].entries()) {
      const v = astronomy.RotateVector(astronomy.Rotation_EQJ_EQD(date), astronomy.GeoVector(body, date, false));
      const p = [v.x, v.y, v.z].map(x => x * 149597870.7);
      const q = coords.slice(3 * j, 3 * j + 3);
      const cosine = p.reduce((sum, x, k) => sum + x * q[k], 0) / Math.hypot(...p) / Math.hypot(...q);
      assert.ok(cosine > Math.cos((j ? 0.06 : 0.025) * Math.PI / 180));
      assert.ok(Math.abs(Math.hypot(...q) / Math.hypot(...p) - 1) < 0.0004);
    }
  }
});

test('effective atmospheric density reproduces the NRLMSISE-00 GTD7 benchmark with anomalous oxygen', () => {
  const density = massDensity(172, 29000, 400, 60, -70, 16, 150, 150, 4);
  const expected = 4.074714e-12 + 2.667273e10 * 16 * 1.66e-27;
  assert.ok(Math.abs(density / expected - 1) < 2e-6);
  assert.ok(massDensity(172, 29000, 400, 60, -70, 16, 200, 200, 40) > density);
  const y = vector(initial);
  const base = [], air = [], denser = [];
  forceDerivative(baseline)(epoch, y, base);
  forceDerivative({ ...baseline, drag: true })(epoch, y, air);
  forceDerivative({ ...baseline, drag: true, densityScale: 2 })(epoch, y, denser);
  assert.ok(diff(base, air) > 0 && Math.abs(diff(base, denser) / diff(base, air) - 2) < 1e-6);
  assert.ok([3,4,5].reduce((sum, k) => sum + y[k] * (air[k] - base[k]), 0) < 0);
});

test('finite solar disc spans full shadow, penumbra and sunlight and the adaptive solver resolves crossings', () => {
  const d = 149597870.7, r = 7000;
  assert.equal(sunlightFraction(-r, 0, 0, d, 0, 0), 0);
  assert.equal(sunlightFraction(r, 0, 0, d, 0, 0), 1);
  const angle = Math.asin(6378.137 / r);
  const half = sunlightFraction(-r, 0, 0, d * Math.cos(angle), d * Math.sin(angle), 0);
  assert.ok(Math.abs(half - 0.5) < 0.01);
  const settings = { gravity: 12, drag: true, srp: true };
  const a = satelliteRecord(vehicle(settings), satellite);
  const b = satelliteRecord(vehicle({ ...settings, maxStepSeconds: 30, rtol: 1e-12 }), satellite);
  const result = vector(stateAt(a, epoch + day));
  assert.ok(diff(result.slice(0, 3), vector(stateAt(b, epoch + day)).slice(0, 3)) < 0.0002);
});

test('space weather and EOP tables pin the prior flux, coverage interval, predictions and replay state', () => {
  const weather = parseEnvironment('DATE,F10.7_OBS,F10.7_OBS_CENTER81,AP_AVG,F10.7_DATA_TYPE\n' +
    '2026-02-09,105,124,9,OBS\n2026-02-10,122,130,13,OBS\n2026-02-11,133,131,11,PRD', 'weather', epoch);
  const eop = parseEnvironment('DATE,X,Y,UT1-UTC,DATA_TYPE\n2026-02-10,0.1,0.3,-0.15,O\n2026-02-11,0.1,0.31,-0.16,P', 'eop', epoch);
  assert.deepEqual(weather[0], [Date.UTC(2026,1,10),105,130,13,'OBS']);
  assert.deepEqual(eop[1], [Date.UTC(2026,1,11),-.16,.1,.31,'PRD']);
  const row = vehicle({ drag: true, eop, weather });
  assert.equal(trajectoryBounds(row).end, Date.UTC(2026,1,12) - 1);
  const project = createScenario({ start: epoch, records: [row] });
  const copy = importScenario(exportScenario(project)).records[0];
  assert.deepEqual(copy[16].forces, row[16].forces);
  const at = record => stateAt(satelliteRecord(record, satellite), epoch + 36000000);
  assert.deepEqual(at(row), at(copy));
  assert.notDeepEqual(at(row), at(vehicle({ drag: true })));
});

test('first-order uncertainty preserves the initial SI covariance and responds to velocity uncertainty', () => {
  const input = { ...baseline, sigmaPositionM: 2, sigmaVelocityMps: 0.05 };
  const zero = orbitUncertainty(initial, epoch, epoch, input);
  assert.ok(Math.abs(zero.positionRmsM - 2 * Math.sqrt(3)) < 1e-7);
  const future = orbitUncertainty(initial, epoch, epoch + 60000, input);
  const quiet = orbitUncertainty(initial, epoch, epoch + 60000, { ...input, sigmaVelocityMps: 0 });
  assert.ok(future.positionRmsM > quiet.positionRmsM);
  for (const [i, row] of future.covariance.entries()) {
    for (let j = 0; j < 6; j++) assert.equal(row[j], future.covariance[j][i]);
  }
});

test('invalid force settings are rejected, including side-loaded unrecognized model data', () => {
  for (const invalid of [{ rtol: 1e-16 }, { massKg: 0 }, { srp: 'yes' }, { gravity: 7 },
    { sourceFile: 'private' }, { weather: [[0, 101, 150, 8, 'bad']] }, { xpArcsec: Infinity }]) {
    assert.throws(() => normalizeForces(invalid));
  }
  assert.throws(() => vehicle({}, 'j3'), /advanced/);
  assert.throws(() => parseEnvironment('DATE,X,Y\n2026-02-10,0,0', 'eop', epoch));
});
