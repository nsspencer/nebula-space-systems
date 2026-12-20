import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { earthshineProbe } from '../public/orbit-earth.mjs';
import { localFrame } from '../public/orbit-attitude.mjs';
import { chaseCamera, flightPose } from '../public/orbit-camera.mjs';

const radial = new Vector3(1, 0, 0), track = new Vector3(0, 0, 1);
const dark = radial.clone().negate();
function solid(red, green = red, blue = red) {
  return Uint8ClampedArray.of(red, green, blue, 255);
}

test('Earthshine responds to water, desert, cloud revisions, phase and apparent area', () => {
  const probe = earthshineProbe(1, 1, solid(0), solid(255), solid(0));
  const ocean = probe.update(radial, 1.06, radial, 0).clone();
  assert.ok(ocean.b > ocean.g && ocean.g > ocean.r);
  const sand = earthshineProbe(1, 1, solid(210, 155, 102), solid(0), solid(0));
  const desert = sand.update(radial, 1.06, radial, 0);
  assert.ok(desert.r > desert.g && desert.g > desert.b);
  probe.setClouds(solid(255));
  const blend = probe.update(radial, 1.06, radial, 16).clone();
  const clouds = probe.update(radial, 1.06, radial, 2100).clone();
  assert.ok(clouds.r > blend.r && blend.r > ocean.r);
  probe.reset();
  assert.ok(probe.update(radial, 6.6, radial, 2200).b < clouds.b * 0.04);
  probe.reset();
  assert.equal(probe.update(radial, 1.06, dark, 2201).getHex(), 0);
});

test('lighting lookup uses geographic east and north, including at the poles and date line', () => {
  const land = new Uint8ClampedArray([255,0,0,255, 0,255,0,255, 0,0,255,255, 255,255,255,255]);
  const empty = new Uint8ClampedArray(16);
  const probe = earthshineProbe(2, 2, land, empty, empty);
  for (const [location, channel] of [[[0, 1, 1], 'r'], [[0, 1,-1], 'g'], [[0,-1,1], 'b'], [[0,1,0]], [[-1,0,0]]]) {
    const n = new Vector3(...location).normalize();
    probe.reset();
    const color = probe.update(n, 1.055, n, 0);
    assert.ok(color.toArray().every(Number.isFinite));
    if (channel) assert.equal(color[channel], Math.max(...color.toArray()));
  }
});

test('automatic framing favors the lit wing face and freezes during manual or reduced-motion viewing', () => {
  const frame = localFrame(radial, track);
  const chase = chaseCamera();
  const sunlight = new Vector3(0.43, 0, -0.91).normalize();
  const first = { ...chase.update(frame, 1.06, frame.side, sunlight, sunlight, 1, 0) };
  const position = radial.clone().multiplyScalar(1.06);
  const pose = flightPose(position, track, 1.78, 1, first.seconds, { yaw: 0, pitch: 0, zoom: 0 }, 0.9, first.bearing);
  assert.ok(pose.position.sub(position).normalize().dot(sunlight) > 0.82);
  const opposite = sunlight.clone().negate();
  assert.deepEqual(chase.update(frame, 1.06, frame.side, opposite, opposite, 1, 0), first);
  let previous = first.bearing;
  for (let step = 0; step < 500; step++) {
    const shot = chase.update(frame, 1.06, frame.side, opposite, opposite, 1, 0.04);
    assert.ok(Math.abs(shot.bearing - previous) <= 0.062 * 0.04 + 1e-9);
    previous = shot.bearing;
  }
  assert.ok(Math.abs(previous - first.bearing) > 0.2);
  chase.reset();
  assert.deepEqual(chase.update(frame, 1.06, frame.side, sunlight, sunlight, 1, 0), first);
});
