import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import { createVehicle } from '../public/vehicles.mjs';
import { satelliteRecord, stateAt } from '../public/astro.mjs';
import { convertOrbitDefinition, normalizeOrbitDefinition } from '../public/orbit-inputs.mjs';
import { createScenario, exportScenario, importScenario } from '../public/scenarios.mjs';
import { EARTH_MU } from '../public/trajectory.mjs';

const epoch = Date.UTC(2026, 2, 20, 12, 15, 0, 321);
const base = { name: 'Survey', kind: 'ideal', epoch };
const elements = { sourceType: 'keplerian', semiMajorAxisKm: 10800, eccentricity: .3,
  inclination: 51.6, raan: 23, argument: 218, anomaly: 125, anomalyType: 'true' };
const create = spec => createVehicle({ ...base, ...spec }, satellite);
const state = record => stateAt(satelliteRecord(record, satellite), epoch, satellite);
const near = (a,b,tolerance = 1e-8) => assert.ok(Math.abs(a - b) < tolerance, a + ' differs from ' + b);
const convert = (input, options) => convertOrbitDefinition(input, epoch, satellite, options);

test('true anomaly, mean anomaly and the altitude form describe the same elliptic orbit', () => {
  const record = create(elements);
  assert.equal(record[4], .3);
  assert.notEqual(record[8], elements.anomaly);
  const { position: p } = state(record);
  const nu = elements.anomaly * Math.PI / 180;
  near(Math.hypot(p.x,p.y,p.z), 10800 * (1-.3**2) / (1+.3*Math.cos(nu)));
  const mean = convert(elements, { sourceType: 'elliptical', anomalyType: 'mean' });
  near(mean.apogeeKm, 10800 * 1.3 - 6378.137);
  near(mean.perigeeKm, 10800 * .7 - 6378.137);
  near(mean.anomaly, record[8]);
  near(convert(mean, elements).anomaly, elements.anomaly);
});

test('Cartesian TEME and ECEF position and velocity round-trip including singular orientations', () => {
  for (const frame of ['TEME', 'ECEF']) for (const inclination of [0, 70, 90, 180]) for (const eccentricity of [0, .3]) {
    const definition = { ...elements, inclination, eccentricity };
    const expected = state(create(definition));
    const input = convert(definition, { sourceType: 'cartesian', frame });
    const actual = state(create(input));
    for (const component of ['x','y','z']) {
      near(actual.position[component], expected.position[component]);
      near(actual.velocity[component], expected.velocity[component], 1e-11);
    }
  }
});

test('a point stationary in ECEF at synchronous radius acquires Earth rotation in TEME', () => {
  const omega = 7.292115e-5;
  const radius = Math.cbrt(EARTH_MU / omega ** 2);
  const record = create({ sourceType: 'cartesian', frame: 'ECEF', positionKm: [radius,0,0], velocityKmS: [0,0,0] });
  const { position: p, velocity: v } = state(record);
  const theta = satellite.gstime(new Date(epoch));
  near(p.x, radius * Math.cos(theta), 1e-6);
  near(p.y, radius * Math.sin(theta), 1e-6);
  near(v.x, -omega * p.y);
  near(v.y, omega * p.x);
  assert.equal(record[4], 0);
  assert.equal(record[14], 'GEO');
});

test('editor fields survive export and re-edit without including inactive data', () => {
  for (const propagator of ['two-body','j2','j3']) for (const definition of [
    elements, convert(elements, { sourceType:'cartesian', frame:'ECEF' }),
    convert(elements, { sourceType:'elliptical', anomalyType:'true' }),
  ]) {
    const record = create({ propagator, definition: { ...definition, site: 'private', file:'ignore' } });
    const project = createScenario({ name: 'Science', start: epoch, records: [record] });
    const json = exportScenario(project);
    assert.ok(!json.includes('private'));
    const saved = importScenario(json).records[0];
    assert.deepEqual(saved[16].definition, definition);
    assert.equal(saved[16].propagator, propagator);
    const edited = create({ ...saved[16], id:saved[0] });
    assert.deepEqual(edited, saved);
  }
});

test('invalid, Earth-intersecting, radial and escaping states fail before propagation', () => {
  const cart = { sourceType:'cartesian', frame:'TEME', positionKm:[7000,0,0], velocityKmS:[0,7.6,0] };
  for (const spec of [{ ...elements, semiMajorAxisKm: 8000 }, { ...elements, eccentricity: 1 },
    { ...elements, anomalyType:'unknown' }, { ...elements, propagator:'invalid' },
    { ...cart, frame:'J2000' }, { ...cart, velocityKmS:[1,0,0] }, { ...cart, velocityKmS:[0,15,0] },
    { ...cart, velocityKmS:[0,2,0] }, { ...cart, positionKm:[6300,0,0] }, { ...cart, velocityKmS:[0,Infinity,0] }]) {
    assert.throws(() => create(spec));
  }
  assert.throws(() => normalizeOrbitDefinition({ ...elements, eccentricity: ' ' }));
});
