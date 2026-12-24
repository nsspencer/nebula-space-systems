import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import * as satellite from 'satellite.js';
import { prepareCatalog, rideState } from '../public/astro.mjs';
import {catalogCaption} from '../public/display.mjs';
import { globePose, globeDistance, globeFov, MIN_GLOBE_ZOOM, CAMERA_FOV, EARTH_RADIUS_KM, studioFramePacer } from '../public/orbit-camera.mjs';
import { orbitalSnapshot, searchGlobe, bracketGlobe, globeBuffer } from '../public/orbit-catalog.mjs';
import { createGlobeObjects, earthBlocks, pickGlobe, globeWeights, globeSpeed, sampleOrbitTrace, createOrbitTrace } from '../public/orbit-objects.mjs';

test('only repeated slow draws in an idle Studio globe defer frames',()=>{
  const defer=studioFramePacer();
  assert.equal(defer(0,true,true),false);
  assert.equal(defer(360,true,true),false);
  assert.equal(defer(720,true,true),true);
  assert.equal(defer(735,true,true),true);
  assert.equal(defer(1440,true,true),false);
  assert.equal(defer(1800,true,true),true);
  // Input, timeline changes and capture immediately clear the delay.
  assert.equal(defer(1810,false,true),false);
  assert.equal(defer(1820,true,true),false);
  // A frame cap, a single stall or an inactive tab cannot cause backoff.
  for(const t of [1836,2120,2450,5200,5400])assert.equal(defer(t,true,false),false);
  assert.equal(defer(5500,true,true),false);
  assert.equal(defer(5900,true,true),false);
  assert.equal(defer(5916,true,true),false);
  assert.equal(defer(6320,true,true),false);
  assert.equal(defer(9320,true,true),false);
});

const epoch = Date.UTC(2026, 11, 13, 12);
test('catalog age follows the simulated clock and individual elements on map and ride',()=>{
  const record=['123','Example',epoch];
  record[14]='LEO';
  assert.equal(catalogCaption(record,epoch+3.5*86400000,true),'NORAD 123 · LEO');
  assert.equal(catalogCaption(record,epoch+22*86400000,true),'NORAD 123 · LEO · 22 d from epoch');
  assert.equal(catalogCaption(record,epoch-5*86400000,false),'NORAD 123 · 5 d from epoch');
});
function catalog() {
  const records = [['1',15.5], ['2',2.01], ['3',1.0027], ['4',0.78]].map(([id, motion]) =>
    [id, 'Object ' + id, epoch, motion, 0.0001, 51.6, 50, 0, 70, 0, 0, 0]);
  return prepareCatalog(records, satellite);
}

test('Earth camera always targets the center, fits the globe and frames the GEO belt at wide zoom', () => {
  for (const aspect of [0.39, 1, 1.8, 2.2]) {
    const vertical = Math.tan(CAMERA_FOV * Math.PI / 360);
    const half = Math.atan(vertical * Math.min(aspect, 1));
    const near = globeDistance(aspect);
    assert.ok(Math.abs(Math.tan(Math.asin(1 / near)) / Math.tan(half) - 0.695) < 1e-6);
    assert.ok(globeDistance(aspect, 2.15) * Math.sin(half) > 6.7);
    for (const yaw of [-10, 0, 24]) for (const pitch of [-Math.PI/2, 0.42, Math.PI/2]) {
      for (const zoom of [-4.35, 0, 2.15, 3.62]) {
        const { position, rotation } = globePose(aspect, { yaw, pitch, zoom });
        assert.ok(position.length() > 1.03 && position.length() < 126);
        const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(rotation);
        assert.ok(direction.dot(position.normalize()) < -0.999999);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rotation);
        assert.ok(up.y > 0);
      }
    }
  }
});

test('close zoom narrows the lens while keeping the camera safely above the cloud deck', () => {
  for (const aspect of [0.5, 1, 2.68]) {
    const span = zoom => (globeDistance(aspect, zoom) - 1) * Math.tan(globeFov(zoom) * Math.PI / 360);
    assert.ok(span(MIN_GLOBE_ZOOM) * 50 < span(-4.35));
    assert.ok(globeDistance(aspect, MIN_GLOBE_ZOOM) >= 1.0028);
    assert.equal(globeFov(-4.35), CAMERA_FOV);
    for (let z = MIN_GLOBE_ZOOM; z < -4; z += 0.05) assert.ok(span(z) < span(z + 0.05));
  }
});

test('globe snapshots retain all four orbital regimes and the selected satellite with one propagation per object', () => {
  const objects = catalog();
  let calls = 0;
  const engine = { ...satellite, sgp4(...args) { calls++; return satellite.sgp4(...args); } };
  const snapshot = orbitalSnapshot(objects, epoch, '2', { globe: true }, true, engine);
  assert.equal(calls, 4);
  assert.deepEqual([...snapshot.ids], [1, 2, 3, 4]);
  assert.deepEqual(snapshot.counts, [4, 1, 1, 1, 1, 0]);
  assert.equal(snapshot.lines, undefined);
  for (const [i, id] of snapshot.ids.entries()) {
    const state = rideState(objects.get(String(id)).satrec, { latitude: 0, longitude: 0 }, epoch, satellite, null, () => ({}));
    const { x, y, z } = state.position;
    const head = new THREE.Vector3().fromArray(snapshot.heads, i * 7).multiplyScalar(EARTH_RADIUS_KM);
    assert.ok(head.distanceTo(new THREE.Vector3(x, z, -y)) < 0.01);
    assert.equal(snapshot.heads[i * 7 + 6], i + 1);
  }
});

test('taps select only visible heads in the active band at the displayed time', () => {
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.001, 300);
  camera.position.z = 3;
  camera.updateMatrixWorld();
  assert.ok(earthBlocks(camera.position, new THREE.Vector3(0,0,-1.05)));
  assert.ok(!earthBlocks(camera.position, new THREE.Vector3(1.12,0,0)));
  const snapshot = {
    time: epoch, ids: new Uint32Array([10,11,12,13]), counts: [4,2,1,1,0,0],
    heads: new Float32Array([0,0,-1.05,0,0,0,1, 0.01,0,1.08,-0.001,0,0,1,
      0,0,1.4,0.01,0,0,2, 0,0,6.6,0,0,0,3]),
  };
  const hit = (seconds, band) => pickGlobe(snapshot, seconds, band, camera, 800, 800, 400, 400, 10);
  assert.equal(hit(0,0), '12');
  assert.equal(hit(0,1), '11');
  assert.equal(hit(10,0), '11');
  assert.equal(hit(10,2), null);
  assert.equal(hit(0,3), null);
  const scene = new THREE.Scene();
  const objects = createGlobeObjects(scene);
  objects.set(snapshot);
  assert.equal(objects.update(epoch, 800, 800, 3, 1, true), 2);
  assert.equal(scene.children[0].material.uniforms.spin.value, 0);
  assert.equal(objects.update(epoch, 800, 800, 3, 1, true, true), 2);
  assert.equal(scene.children[0].material.uniforms.spin.value, 7.292115e-5);
  assert.equal(objects.pick(camera, 400, 400, 10), '11');
  assert.equal(objects.update(epoch + 19000, 800, 800, 3, 1, true), null);
  assert.equal(objects.pick(camera, 400, 400, 10), null);
  objects.clear();
  assert.equal(scene.children[0].visible, false);
});

test('full-catalog lookup prioritizes exact IDs, accepts names and historical aliases and bounds the list', () => {
  const objects = catalog();
  objects.set('46', {id:'46', name:'GRAB-1', orbit:'LEO'});
  assert.equal(searchGlobe(objects, '46')[0].id, '46');
  assert.equal(searchGlobe(objects, 'solrad')[0].id, '46');
  assert.equal(searchGlobe(objects, ' OBJECT ', 2).length, 2);
  assert.equal(searchGlobe(objects, 'unlisted').length, 0);
});

test('switching frames keeps the view stable, then locks the camera to Earth or the stars across a sidereal wrap', () => {
  const angle = 6.2, turn = Math.PI * 2 / 23.93447;
  const pose = (inertial, sidereal) => globePose(1.9, {
    yaw: -2.1 + (inertial ? angle : 0), pitch: 0.48, zoom: -0.3, sidereal, inertial,
  });
  const start = pose(false, angle);
  const after = angle + turn - 2 * Math.PI;
  assert.ok(start.position.distanceTo(pose(true, angle).position) < 1e-12);
  assert.ok(start.position.distanceTo(pose(false, after).position) < 1e-12);
  const axis = new THREE.Vector3(0, 1, 0);
  assert.ok(start.position.distanceTo(pose(true, after).position.applyAxisAngle(axis, turn)) < 1e-12);
  const star = new THREE.Vector3(-0.27, 0.33, 0.64);
  const sky = (cam, t) => star.clone().applyAxisAngle(axis, -t).applyQuaternion(cam.rotation.clone().invert());
  assert.ok(sky(start, angle).distanceTo(sky(pose(true, after), after)) < 1e-12);
  assert.ok(sky(start, angle).distanceTo(sky(pose(false, after), after)) > 0.15);
});

test('each ECEF orbit sample uses its own rotation, with both paths crossing the current satellite', () => {
  const satrec = catalog().get('1').satrec;
  const { eci, ecef, period } = sampleOrbitTrace(satrec, epoch, satellite);
  const center = (eci.length / 3 - 1) / 2;
  const at = (points, i) => new THREE.Vector3().fromArray(points, i * 3);
  const axis = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i <= center * 2; i += center / 8) {
    const time = epoch + (i / center - 1) * period * 1.125;
    const angle = satellite.gstime(time / 86400000 + 2440587.5);
    const fixed = at(ecef, i);
    assert.ok(fixed.distanceTo(at(eci, i).applyAxisAngle(axis, -angle)) < 2e-7);
    const { position } = rideState(satrec, { latitude: 0, longitude: 0 }, time, satellite, null, () => ({}));
    assert.ok(fixed.multiplyScalar(EARTH_RADIUS_KM).distanceTo(new THREE.Vector3(position.x, position.z, -position.y)) < .002);
  }
  const orbit = center * 8 / 9;
  assert.ok(at(ecef, center).distanceTo(at(ecef, center + orbit)) > .18);
  assert.ok(at(eci, center).distanceTo(at(eci, center + orbit)) < .02);
});

test('a near-geostationary satellite has a tiny Earth-fixed path and speed but a full inertial orbit', () => {
  const track = prepareCatalog([['1','GEO',epoch,1.00274,0.0001,0.03,50,0,70,0,0,0]],satellite).get('1').satrec;
  const samples = sampleOrbitTrace(track, epoch, satellite);
  const range = points => {
    const xs = points.filter((_,i)=>i%3===0);
    return Math.max(...xs) - Math.min(...xs);
  };
  assert.ok(range(samples.ecef) < 0.02);
  assert.ok(range(samples.eci) > 13);
  const state = rideState(track, { latitude: 0, longitude: 0 }, epoch, satellite, null, () => ({}));
  assert.ok(globeSpeed(state, false) < 0.01);
  assert.ok(Math.abs(globeSpeed(state, true) - 3.075) < 0.005);
});

test('changing the highlighted frame reuses cached SGP4 samples, fades and respects reduced motion', () => {
  const scene = new THREE.Scene();
  const track = catalog().get('2').satrec;
  let calls = 0;
  const trace = createOrbitTrace(scene, { ...satellite, sgp4(...args) { calls++; return satellite.sgp4(...args); } });
  const [eci, ecef] = scene.children;
  const render = (inertial, now, reduced = false) => trace.update(track, epoch + now, {inertial, sidereal: 2}, now, 1280, 720, reduced);
  render(false, 0);
  const first = calls;
  assert.ok(ecef.visible && !eci.visible && first > 0);
  render(true, 150);
  assert.ok(ecef.visible && eci.visible);
  assert.equal(eci.material.uniforms.opacity.value, 0.5);
  render(true, 320);
  assert.ok(eci.visible && !ecef.visible);
  assert.equal(eci.rotation.y, -2);
  render(false, 340, true);
  assert.ok(ecef.visible && !eci.visible);
  assert.equal(calls, first);
  trace.hide();
  assert.ok(!eci.visible && !ecef.visible);
});

test('fast playback interpolates SGP4 positions and velocities and picks the moving point', () => {
  const objects = catalog();
  const sample = seconds => orbitalSnapshot(objects, epoch + seconds * 1000, null, { globe: true }, true, satellite);
  const pair = bracketGlobe(sample(0), sample(240));
  const weights = new THREE.Vector4(), derivative = new THREE.Vector4();
  for (const seconds of [0, 60, 120, 190, 240]) {
    const actual = sample(seconds);
    globeWeights(seconds, pair.span, weights, derivative);
    for (let i = 0; i < pair.heads.length; i += 7) {
      for (let j = i; j < i + 3; j++) {
        const values = new THREE.Vector4(pair.heads[j], pair.heads[j + 3], pair.end[j], pair.end[j + 3]);
        assert.ok(Math.abs(values.dot(weights) - actual.heads[j]) * EARTH_RADIUS_KM < 0.16);
        assert.ok(Math.abs(values.dot(derivative) - actual.heads[j + 3]) * EARTH_RADIUS_KM < 0.002);
      }
    }
  }
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.001, 300);
  camera.position.fromArray(sample(120).heads).setLength(3);
  camera.lookAt(0,0,0);
  camera.updateMatrixWorld();
  const layer = createGlobeObjects(new THREE.Scene());
  for (const data of [sample(0), pair, sample(240)]) {
    layer.set(data);
    const count = layer.update(epoch + 120000, 800, 800, 3, 1, true, true);
    assert.equal(count, data === pair ? 1 : null);
    assert.equal(layer.pick(camera, 400, 400, 1), data === pair ? '1' : null);
  }
});

test('bracketing realigns IDs if the propagated catalog changes between endpoints', () => {
  const objects = catalog();
  const first = orbitalSnapshot(objects, epoch, null, { globe: true }, true, satellite);
  objects.delete('2');
  const last = orbitalSnapshot(new Map([...objects].reverse()), epoch + 240000, null, { globe: true }, true, satellite);
  const result = bracketGlobe(first, last);
  assert.deepEqual([...result.ids], [1, 3, 4]);
  assert.deepEqual(result.counts, [3, 1, 0, 1, 1, 0]);
  assert.equal(result.span, 240);
  for (let i = 0; i < result.ids.length; i++) {
    const j = last.ids.indexOf(result.ids[i]);
    assert.deepEqual(result.end.slice(i * 7, i * 7 + 7), last.heads.slice(j * 7, j * 7 + 7));
  }
});

test('accelerated playback prefetches a bounded queue and reuses each shared SGP4 endpoint', () => {
  const objects = catalog();
  for (const rate of [24, 360]) {
    const queue = globeBuffer(epoch, rate);
    const step = rate === 360 ? 240000 : 60000;
    const fill = () => queue.push(orbitalSnapshot(objects, queue.next, null, { globe: true }, true, satellite));
    assert.equal(queue.next, epoch);
    fill();
    assert.equal(queue.through, epoch);
    assert.equal(queue.advance(epoch), null);
    fill();
    const first = queue.advance(epoch);
    assert.equal(first.span * 1000, step);
    fill();
    if (rate === 360) fill();
    assert.equal(queue.next, null);
    assert.equal(queue.advance(epoch + step - 1), null);
    const next = queue.advance(epoch + step);
    assert.equal(next.heads, first.end);
    assert.equal(next.time, epoch + step);
    assert.equal(queue.next, queue.through + step);
    const pending = queue.next;
    // A missed animation frame must not change the epoch of the in-flight job.
    queue.advance(queue.through);
    assert.equal(queue.next, pending);
    fill();
    assert.equal(queue.through, pending);
    assert.equal(queue.advance(pending - step).time, pending - step);
  }
});

test('a selected object follows its footprint beyond a late batch in both projections without moving another object', () => {
  const objects = catalog();
  const scene = new THREE.Scene();
  const layer = createGlobeObjects(scene);
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.001, 300);
  const view = { w: 800, h: 400, width: 800, left: 0, top: 0 };
  const point = ({ longitude, latitude }) => [400 + longitude * 800 / 360, 200 - latitude * 800 / 360];
  const state = (id, time) => ({ id, ...rideState(objects.get(id).satrec,
    { latitude: 0, longitude: 0 }, time, satellite, null, () => null) });
  const batch = records => {
    const sample = time => orbitalSnapshot(records, time, null, { globe: true }, false, satellite);
    return bracketGlobe(sample(epoch), sample(epoch + 60000));
  };
  const { focusVelocity, focusIndex, spin } = scene.children[0].material.uniforms;
  const late = epoch + 420000;
  const old = point(state('1', epoch + 60000));
  const current = state('1', late);
  const { position: p, track: v } = current;
  camera.position.set(p.x, p.z, -p.y).setLength(3);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const update = (focus, band = 0, inertial = false) => layer.update(late, 800, 800, 3, band, true, inertial, focus);
  const pick = pos => layer.pickMap(view, ...pos, 0.1);
  layer.set(batch(objects));
  for (const inertial of [false,true]) {
    update(current, 0, inertial);
    assert.equal(layer.pick(camera, 400, 400, 0.1), '1');
    assert.equal(pick(point(current)), '1');
    assert.equal(pick(old), null);
    assert.equal(pick(point(state('2', epoch + 60000))), '2');
    const expected = new THREE.Vector3(v.x + 7.292115e-5 * p.y, v.z, -v.y + 7.292115e-5 * p.x);
    assert.ok(focusVelocity.value.distanceTo(expected.divideScalar(EARTH_RADIUS_KM)) < 1e-12);
    assert.equal(spin.value, inertial ? 7.292115e-5 : 0);
  }
  update(current, 2);
  assert.equal(pick(point(current)), null);
  layer.set(batch(new Map([...objects].reverse())));
  update(current);
  assert.equal(focusIndex.value, 3);
  assert.equal(pick(point(current)), '1');
  update(state('2', late));
  assert.equal(pick(old), '1');
  assert.equal(pick(point(state('2', late))), '2');
  update(null);
  assert.equal(focusIndex.value, -1);
  assert.equal(pick(point(state('2', late))), null);
  const previous = state('1', epoch - 90000);
  assert.equal(layer.update(epoch - 90000, 800, 800, 3, 0, true, false, previous), 1);
  assert.equal(pick(point(previous)), '1');
  assert.equal(pick(point(state('2', epoch))), null);
  assert.equal(update(current), 4);
  assert.equal(pick(point(state('2', epoch + 60000))), '2');
});

test('delayed globe frames stay visible and pickable at the final valid position, then resume continuously', () => {
  const objects = catalog();
  const frame = t => orbitalSnapshot(objects, epoch + t, null, { globe: true }, true, satellite);
  const scene = new THREE.Scene();
  const layer = createGlobeObjects(scene);
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.001, 300);
  const end = frame(240000);
  camera.position.fromArray(end.heads).setLength(3);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  layer.set(bracketGlobe(frame(0), end));
  const { coefficients, derivative } = scene.children[0].material.uniforms;
  for (const t of [240000, 258000, 328000, 2400000]) {
    assert.equal(layer.update(epoch + t, 800, 800, 3, 1, true, true), 1);
    assert.equal(scene.children[0].visible, true);
    assert.equal(coefficients.value.z, 1);
    assert.equal(derivative.value.w, 1);
    assert.equal(layer.pick(camera, 400, 400, 1), '1');
  }
  layer.set(bracketGlobe(end, frame(480000)));
  assert.equal(layer.update(end.time, 800, 800, 3, 1, true), 1);
  assert.equal(coefficients.value.x, 1);
  assert.equal(derivative.value.y, 1);
  assert.equal(layer.pick(camera, 400, 400, 1), '1');
  assert.equal(layer.update(end.time + 10000, 800, 800, 3, 1, true), 1);
  assert.ok(coefficients.value.x < 1);
  assert.equal(layer.pick(camera, 400, 400, 1), null);
});
