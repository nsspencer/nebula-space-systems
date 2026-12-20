import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { celestialBodies, normalizeObserver, skyHistory } from '../public/astro.mjs';

const astronomy = createRequire(import.meta.url)('astronomy-engine');
const site = { label: 'Equator', latitude: 0, longitude: 0 };

test('observer points are copied, preserve zeroes and omit unrelated browser data', () => {
  const source = { ...site, label: '  Equator ', accuracy: 1, timestamp: Date.now() };
  const observer = normalizeObserver(source);
  assert.deepEqual(observer, { ...site, heightKm: 0 });
  assert.equal(source.label, '  Equator ');
  for (const sign of [-1, 1]) {
    const point = { ...site, latitude: sign * 90, longitude: sign * 180, heightKm: -0.2 };
    assert.deepEqual(normalizeObserver(point), point);
  }
});

test('invalid location data is rejected before it can reach the renderer', () => {
  for (const invalid of [{ label: '   ' }, { label: 42 }, { latitude: null }, { latitude: 90.001 },
    { longitude: -180.001 }, { longitude: '0' }, { heightKm: Infinity }, { timeZone: 'Missing/Zone' }]) {
    assert.throws(() => normalizeObserver({ ...site, ...invalid }), RangeError);
  }
});

test('site changes invalidate sky tracks, while civil time never shifts the simulation instant', () => {
  const time = Date.UTC(2026, 2, 20, 12);
  const history = skyHistory();
  const point = normalizeObserver(site);
  const previous = history(point, time)[0];
  const same = normalizeObserver({ ...point, timeZone: 'Europe/London', label: 'Renamed' });
  assert.equal(history(same, time)[0], previous);
  const original = celestialBodies(point, time, astronomy);
  assert.deepEqual(celestialBodies(same, time, astronomy), original);
  assert.ok(original[0].elevation > 80);
  // Flight and chart share one changing observer, even at a paused instant.
  Object.assign(point, normalizeObserver({ ...site, longitude: 180 }));
  const opposite = history(point, time)[0];
  assert.notEqual(opposite, previous);
  assert.ok(celestialBodies(point, time, astronomy)[0].elevation < -80);
  point.heightKm = 1;
  assert.notEqual(history(point, time)[0], opposite);
});
