import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Box3, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { attitudeController, batchRigidParts, localFrame, mountFor, solarArrays } from '../public/orbit-attitude.mjs';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const x = new Vector3(1, 0, 0), y = new Vector3(0, 1, 0), z = new Vector3(0, 0, 1);
const sun = new Vector3(0.77, 0.56, 0.3).normalize();

async function load(key) {
  const bytes = readFileSync(new URL('../public/orbit-assets/' + key + '.glb', import.meta.url));
  // Node has no image decoder. Preserve the hierarchy, geometry and material names.
  const size = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + size));
  if (gltf.images) {
    gltf.materials = gltf.materials.map(({ name }) => ({ name }));
    delete gltf.textures;
    delete gltf.images;
    const json = JSON.stringify(gltf);
    assert.ok(Buffer.byteLength(json) <= size);
    bytes.fill(32, 20, 20 + size);
    bytes.write(json, 20);
  }
  const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  const center = new Box3().setFromObject(scene, true).getCenter(new Vector3());
  const arrays = solarArrays(scene, key, center);
  const drives = [];
  scene.traverse(node => {
    if (node.userData.arrayAxis) drives.push(node);
  });
  return { scene, arrays, drives };
}

test('GOES-R batches preserve triangle count, extent and solar wing motion', async () => {
  const original = await load('satellite'), batched = await load('satellite');
  batchRigidParts(batched.scene, mergeGeometries);
  const measure = scene => {
    let draws = 0, vertices = 0;
    scene.updateMatrixWorld(true);
    scene.traverse(mesh => {
      if (!mesh.isMesh) return;
      draws++;
      vertices += mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count;
    });
    return { draws, vertices, bounds: new Box3().setFromObject(scene, true) };
  };
  for (const i of [0, 1, 2, 3]) {
    const q = new Quaternion().setFromAxisAngle(x, i);
    original.arrays.update(q, sun, i * 2000);
    batched.arrays.update(q, sun, i * 2000);
    const a = measure(original.scene), b = measure(batched.scene);
    assert.ok(b.draws < a.draws * 0.6);
    assert.equal(b.vertices, a.vertices);
    for (const edge of ['min', 'max']) assert.ok(b.bounds[edge].distanceTo(a.bounds[edge]) < 0.00001);
    assert.ok(batched.arrays.normal.distanceTo(original.arrays.normal) < 1e-8);
  }
});

function frameAt(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return localFrame(new Vector3(c, 0.8 * s, -0.6 * s), new Vector3(-s, 0.8 * c, -0.6 * c));
}

const single = [
  'satellite', 'hubble', 'starlink-v1', 'starlink-v2mini', 'oneweb', 'iridium-next', 'globalstar-2',
  'gps-iii', 'gps-iif', 'gps-iir', 'galileo-foc', 'galileo-iov', 'glonass-m', 'glonass-k',
  'beidou-3-meo', 'beidou-3-igso', 'bus-a2100ax', 'bus-boeing-702', 'bus-dfh-4', 'bus-eurostar-e3000',
  'sentinel-1', 'sentinel-2', 'sentinel-3', 'noaa21', 'metop', 'himawari', 'envisat', 'earthcare',
  'meteor-m2', 'fengyun-3', 'pace', 'nisar',
];

test('packed arrays maximize projected sunlight through a complete inclined orbit', async () => {
  for (const key of ['iss', 'tiangong', ...single]) {
    const { scene, arrays, drives } = await load(key);
    assert.equal(drives.length, key === 'iss' ? 11 : key === 'tiangong' ? 4 : 1, key);
    const mount = mountFor(key);
    const control = attitudeController();
    const mainWing = drives.find(node => node.parent.userData.primary) ?? drives[0];
    const origins = drives.map(node => node.position.clone());
    for (let i = 0; i <= 360; i++) {
      const frame = frameAt(i * Math.PI / 180);
      const q = control.update(frame, sun, i * 0.001, mount, i * 100);
      arrays.update(q, sun, i * 100);
      scene.updateMatrixWorld(true);
      if (mount === 'starlink' || mount === 'yaw' || mount === 'nadirZ' || mount === 'tiangong') {
        assert.ok(z.clone().applyQuaternion(q).dot(frame.radial) < -0.999999, key);
      }
      if (mount === 'station') assert.ok(y.clone().applyQuaternion(q).dot(frame.radial) > 0.999999);
      if (mount === 'goes') assert.ok(y.clone().applyQuaternion(q).dot(frame.radial) < -0.999999);
      for (const [j, node] of drives.entries()) {
        assert.ok(node.position.equals(origins[j]), node.name);
        const axis = new Vector3(...node.userData.arrayAxis).transformDirection(node.matrixWorld).applyQuaternion(q);
        const face = new Vector3(...node.userData.arrayFace).transformDirection(node.matrixWorld).applyQuaternion(q);
        if (node === mainWing) assert.ok(face.distanceTo(arrays.normal) < 1e-6, key + ' camera wing normal');
        const projected = sun.clone().projectOnPlane(axis);
        assert.ok(Math.abs(face.dot(sun) - projected.length()) < 1e-6, key + ' ' + node.name + ' step ' + i);
        if (node.parent.userData.primary || mount === 'yaw' || mount === 'starlink') {
          assert.ok(face.dot(sun) > 0.999999, key + ' ' + node.name);
        }
      }
    }
  }
});

test('ISS cell normals follow the light during a manual slew while the pressurized body stays rigid', async () => {
  const { scene, arrays } = await load('iss');
  const frame = frameAt(0.7), control = attitudeController();
  const cells = [];
  scene.traverse(o => {
    if (o.material?.name === 'shiny_panel') {
      let p = o;
      while (p && !p.name.startsWith('Beta_')) p = p.parent;
      if (p) cells.push(o);
    }
  });
  assert.equal(cells.length, 8);
  const body = scene.getObjectByName('BodyFrame');
  for (let i = 0; i < 100; i++) {
    if (i === 1) control.setMode('solar');
    if (i === 50) control.setMode('lvlh');
    const q = control.update(frame, sun, 0, 'station', i * 100);
    arrays.update(q, sun, i * 100);
    scene.updateMatrixWorld(true);
    assert.equal(body.quaternion.w, 1);
    if (i !== 49 && i !== 99) continue;
    for (const mesh of cells) {
      const normal = new Vector3().fromBufferAttribute(mesh.geometry.attributes.normal, 0);
      assert.ok(normal.transformDirection(mesh.matrixWorld).applyQuaternion(q).dot(sun) > 0.999);
    }
  }
});

test('axial sunlight holds the shaft, the ±π seam takes the short path and returning to orbit resets it', async () => {
  const { drives: [wing], arrays } = await load('gps-iii');
  const q = new Quaternion();
  arrays.update(q, y.clone().applyAxisAngle(x, Math.PI - 0.01), 0);
  const last = wing.quaternion.clone();
  arrays.update(q, x, 16);
  assert.ok(wing.quaternion.angleTo(last) < 1e-6);
  arrays.update(q, y.clone().applyAxisAngle(x, -Math.PI + 0.01), 32);
  assert.ok(Math.abs(wing.quaternion.angleTo(last) - 0.02) < 1e-6);
  arrays.reset();
  arrays.update(q, y, 33);
  assert.ok(y.clone().applyQuaternion(wing.quaternion).dot(y) > 0.999999);
});

test('noon yaw maneuvers keep the payload at nadir with a bounded turn rate', () => {
  const control = attitudeController();
  let previous;
  for (let i = -50; i <= 50; i++) {
    const frame = frameAt(i / 500);
    const pose = control.update(frame, x, 0, 'starlink', i * 100);
    assert.ok(z.clone().applyQuaternion(pose).dot(frame.radial) < -0.999999);
    if (previous) assert.ok(previous.angleTo(pose) < 0.086);
    previous = pose.clone();
  }
});

test('telescope pointing holds an inertial target and GRAB-1 spins with fixed cells', async () => {
  for (const key of ['hubble', 'xmm-newton', 'grab-1']) {
    const { arrays } = await load(key);
    assert.equal(arrays.count, key === 'hubble' ? 1 : 0);
    const control = attitudeController();
    const mount = mountFor(key);
    const sight = key === 'xmm-newton' ? z : y;
    const initial = control.update(frameAt(0), sun, 0, mount, 0).clone();
    if (key !== 'grab-1') assert.ok(Math.abs(sight.clone().applyQuaternion(initial).dot(sun)) < 1e-6);
    let pose;
    for (let i = 1; i <= 100; i++) {
      pose = control.update(frameAt(i / 20), sun, i / 1000, mount, i * 100);
    }
    const held = sight.clone().applyQuaternion(pose).applyAxisAngle(y, 0.1);
    assert.ok(held.distanceTo(sight.clone().applyQuaternion(initial)) < 1e-6);
    if (key === 'grab-1') assert.ok(pose.angleTo(initial) > 0.1);
  }
});
