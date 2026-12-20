import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera } from 'three';
import { pickEarth, projectEarth } from '../public/earth-picking.mjs';
import { globePose, globeFov, MIN_GLOBE_ZOOM } from '../public/orbit-camera.mjs';
import { surfacePoint } from '../public/spaceports.mjs';

function view(width, height, zoom = 0, controls = { yaw: 0, pitch: 0 }) {
  const camera = new PerspectiveCamera(globeFov(zoom), width / height, 0.00000028, 360);
  const { position, rotation } = globePose(camera.aspect, { ...controls, zoom });
  camera.position.copy(position);
  camera.quaternion.copy(rotation);
  camera.updateMatrixWorld();
  return camera;
}

test('Earth picks round trip in CSS pixels through portrait, wide, ECI and close lens views', () => {
  for (const [w, h] of [[390, 844], [3840, 1430]]) {
    for (const zoom of [4.5, 0, -3.5, -6.75, MIN_GLOBE_ZOOM]) {
      const camera = view(w, h, zoom, { yaw: 0.2, pitch: 0.84, inertial: true, sidereal: 3.34 });
      const offset = Math.min(w, h) * (zoom > 0 ? 0.002 : 0.17);
      const pixels = [[w / 2, h / 2], [w / 2 - offset, h / 2 + offset], [w / 2 + offset, h / 2 - offset]];
      if (zoom === MIN_GLOBE_ZOOM) pixels.push([0, 0], [w, h]);
      for (const [x, y] of pixels) {
        const site = pickEarth(camera, w, h, x, y);
        assert.ok(site);
        const screen = projectEarth(camera, w, h, site);
        assert.ok(screen && Math.hypot(screen.x - x, screen.y - y) < 1e-5);
      }
    }
  }
});

test('center picks match the geodetic site grid at the date line and both poles', () => {
  const camera = view(800, 800);
  for (const [lon, lat] of [[179.99, 68], [-179.999, -45], [20, 89.999], [0, -90], [0, 90]]) {
    camera.position.copy(surfacePoint([lon, lat]).point).multiplyScalar(3);
    camera.up.set(0, 0, 1);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const site = pickEarth(camera, 800, 800, 400, 400);
    assert.ok(Math.abs(site.latitude - lat) < 1e-8);
    assert.ok(Math.abs(site.longitude - lon) < 1e-8);
  }
});

test('space, offscreen positions and points behind the limb have no visible marker', () => {
  const camera = view(800, 800);
  assert.equal(pickEarth(camera, 800, 800, 20, 20), null);
  assert.equal(pickEarth(camera, 0, 0, 0, 0), null);
  const horizon = Math.acos(1 / camera.position.length()) * 180 / Math.PI;
  const mark = longitude => projectEarth(camera, 800, 800, { latitude: 0, longitude });
  assert.ok(mark(horizon - 0.1));
  assert.equal(mark(horizon + 0.1), null);
  assert.equal(mark(180), null);
  const close = view(800, 800, MIN_GLOBE_ZOOM);
  assert.equal(projectEarth(close, 800, 800, { latitude: 1, longitude: 0 }), null);
});
