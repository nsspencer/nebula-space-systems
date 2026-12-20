import test from 'node:test';
import assert from 'node:assert/strict';
import { regionBounds, regionScale } from '../public/region-map.mjs';

test('map fitting keeps Pacific regions together and honors full polar strips', () => {
  const cells = [{ west: 165, east: 180, south: -10, north: 10 }, { west: -180, east: -175, south: -5, north: 15 }];
  assert.deepEqual(regionBounds({ cells }), { longitude: 175, latitude: 2.5, width: 20, height: 25 });
  assert.deepEqual(regionBounds({ cells: [{ west: 165, east: -175, south: -10, north: 15 }] }), regionBounds({ cells }));
  assert.deepEqual(regionBounds({ cells: [{ west: -180, east: 180, south: 80, north: 90 }] }),
    { longitude: 0, latitude: 85, width: 360, height: 10 });
  const points = [{ latitude: 85, longitude: 179 }, { latitude: 90, longitude: -179 }];
  assert.deepEqual(regionBounds({ targets: points }), { longitude: -180, latitude: 87.5, width: 2, height: 5 });
  assert.equal(regionBounds({ polygon: [[170, 0], [-170, 0], [170, 25]] }).width, 20);
  assert.deepEqual(regionBounds(), { longitude: 0, latitude: 0, width: 360, height: 180 });
});

test('map legends display percent, signed percentage points and consistent duration units without treating gaps as zero', () => {
  const coverage = regionScale('coveragePct', [{ coveragePct: .35 }]);
  assert.equal(coverage.label(.35), '0.35%');
  assert.equal(coverage.color(null), null);
  assert.notEqual(coverage.color(0), coverage.color(.35));
  const delta = regionScale('deltaPct', [{ deltaPct: -4 }, { deltaPct: 3.6 }]);
  assert.equal(delta.low, -delta.high);
  assert.equal(delta.label(3.6), '+3.6 pp');
  assert.equal(delta.label(-4), '−4 pp');
  assert.notEqual(delta.color(-4), delta.color(4));
  assert.notEqual(delta.color(0), delta.color(null));
  const hours = regionScale('meanRevisitMs', [{ meanRevisitMs: 3600000 }, { meanRevisitMs: null }]);
  assert.equal(hours.label(900000), '0.25 h');
  assert.equal(hours.label(null), 'No data');
  const seconds = regionScale('longestGapMs', [{ longestGapMs: 35200 }]);
  assert.equal(seconds.label(35200), '35.2 s');
  assert.equal(regionScale('meanRevisitMs', [{ meanRevisitMs: null }]).available, false);
  assert.equal(regionScale('coveragePct', [{ coveragePct: 0 }]).available, true);
  assert.equal(regionScale('maxSimultaneous', [{ maxSimultaneous: 3 }]).high, 3);
});
