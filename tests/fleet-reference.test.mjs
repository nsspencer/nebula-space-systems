import test from 'node:test';
import assert from 'node:assert/strict';
import {compareFleet} from '../validation/fleet-compare.mjs';

// The independent offline references come from the Python/Orekit tools in
// validation/. Tests need only the shipped JS engine and stored numbers.
test('three advanced vehicles match Orekit states, burns, grazing passes, grouped camera visibility, data return and covariance',()=>{
  const {checks,nullPasses,unlit,network}=compareFleet();
  assert.equal(checks.gcrfM,147);
  assert.equal(checks.stationMs,144);
  assert.equal(checks.cameraMs,228);
  assert.equal(checks.groupMs,160);
  assert.equal(checks.covariance,36);
  assert.equal(unlit,34);
  assert.equal(nullPasses,6);
  assert.equal(network.delivered,10);
  assert.equal(network.images,13);
});
