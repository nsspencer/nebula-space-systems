import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createTerrain } from '../public/orbit-terrain.mjs';

const east = 'GOES-East_ABI_GeoColor';
const west = 'GOES-West_ABI_GeoColor';
const scan = '2026-12-12T16:40:00Z';
const nextScan = '2026-12-12T16:50:00Z';

// Run the real frustum walk, slot allocation and page-table updates. The
// synthetic ocean mask keeps this independent of land assets and WebGL.
function ride(t, smallScreen = false) {
  const queue = [], requests = [];
  const stubs = {
    document: { createElement: () => ({ getContext: () => ({
      drawImage() {},
      getImageData: () => ({ data: new Uint8Array(512 * 256 * 4).fill(255) }),
    }) }) },
    createImageBitmap: undefined, // Exercise the Image transport without network access.
    Image: class {
      naturalWidth = 512;
      naturalHeight = 512;
      set src(url) {
        requests.push(url);
        queue.push(this);
      }
    },
  };
  for (const [key, value] of Object.entries(stubs)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
    globalThis[key] = value;
  }
  const terrain = createTerrain({
    capabilities: { maxTextureSize: 4096 }, initTexture() {}, copyTextureToTexture() {},
  }, smallScreen, {});
  terrain.setWeather({ [east]: scan, [west]: scan });
  const camera = new THREE.PerspectiveCamera(48, 1.6, 0.0001, 100);
  const sun = new THREE.Vector3(0.04, 0.04, 1).normalize();
  camera.position.copy(sun).multiplyScalar(1.067);
  let now = 0;
  function frame(elapsed, low) {
    now += elapsed;
    terrain.update(camera, 900, sun, now, true, null, 0, low);
  }
  function turn(yaw, low = false) {
    camera.lookAt(0, 0, 0);
    camera.rotateY(yaw);
    camera.updateMatrixWorld();
    frame(200, low);
  }
  function settle(low = false) {
    for (let i = 0; i < 32; i++) {
      for (const image of queue.splice(0)) image.onload();
      frame(20, low);
    }
    assert.equal(queue.length, 0);
  }
  function centerPage() {
    // Intersect the center ray with the ellipsoid, independently of the planner.
    const ray = new THREE.Ray(camera.position.clone(), camera.getWorldDirection(new THREE.Vector3()));
    const ratio = 6378.137 / 6356.752;
    ray.origin.y *= ratio;
    ray.direction.y *= ratio;
    ray.direction.normalize();
    const hit = ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), new THREE.Vector3());
    assert.ok(hit, 'camera center should hit Earth');
    const { pageRegions, detailPages, tileFade } = terrain.uniforms;
    const region = pageRegions.value[3];
    const { width, data } = detailPages.value.image;
    const x = Math.floor((0.5 + Math.atan2(-hit.z, hit.x) / (2 * Math.PI)) * region.x);
    const y = Math.floor((0.5 - Math.atan2(hit.y * ratio, Math.hypot(hit.x, hit.z)) / Math.PI) * region.y);
    const i = 4 * (x + (region.z + y) * width);
    const page = data[i] + ((data[i + 1] >> 4) << 8);
    if (page) assert.equal(tileFade.value[page - 1], 1, 'resident cloud must stay fully visible');
    return page;
  }
  turn(0);
  return { turn, frame, settle, centerPage, requests, terrain };
}

test('small-screen rides include visible clouds in the first two tile requests', t => {
  const { requests, settle, centerPage } = ride(t, true);
  assert.ok(requests.slice(0, 2).some(url => url.includes('/cloud/')), requests.join(', '));
  settle();
  assert.ok(centerPage());
});

test('a late cloud download survives a quick look into space', t => {
  const { requests, turn, settle, centerPage } = ride(t);
  const pending = requests.find(url => url.includes('/cloud/'));
  assert.ok(pending, 'need an in-flight cloud page');
  turn(Math.PI);
  settle(); // The nadir image finishes while it is outside the frustum.
  turn(0);
  settle();
  assert.equal(requests.filter(url => url === pending).length, 1, 'reuse the completed page');
  assert.ok(centerPage());
});

test('an offscreen download loses its reservation after the turn grace period', t => {
  const { requests, turn, frame, settle } = ride(t);
  const pending = requests.find(url => url.includes('/cloud/'));
  assert.ok(pending);
  turn(Math.PI);
  frame(6200, false);
  settle();
  assert.equal(requests.filter(url => url === pending).length, 1, 'no background retry');
  turn(0);
  settle();
  assert.equal(requests.filter(url => url === pending).length, 2, 'expired work did not occupy an atlas slot');
});

test('ride turns keep cloud detail available under reduced quality and on immediate return', t => {
  const { turn, settle, centerPage } = ride(t);
  settle();
  const nadir = centerPage();
  assert.ok(nadir);
  turn(1.03, true);
  settle(true);
  const oblique = centerPage();
  assert.ok(oblique, 'reduced quality must cover the new center ray');
  assert.notEqual(oblique, nadir, 'turn should reach a different cloud tile');
  turn(0);
  assert.equal(centerPage(), nadir, 'return should reuse the warm tile before another image arrives');
});

test('ride weather updates invalidate only the region whose scan changed', t => {
  const { turn, settle, centerPage, requests, terrain } = ride(t);
  settle();
  const original = centerPage();
  assert.ok(original);
  requests.length = 0;
  terrain.setWeather({ [east]: scan, [west]: nextScan });
  turn(0);
  assert.equal(centerPage(), original, 'remote refresh keeps the existing cloud page');
  assert.ok(!requests.some(url => url.includes('/cloud/')), 'no duplicate download');
  terrain.setWeather({ [east]: nextScan, [west]: nextScan });
  turn(0);
  assert.equal(centerPage(), 0, 'do not apply an expired page to a new observation');
  settle();
  assert.ok(requests.some(url => url.includes('/cloud/') && url.endsWith(encodeURIComponent(nextScan))));
  assert.ok(centerPage(), 'use the new observation once available');
});
