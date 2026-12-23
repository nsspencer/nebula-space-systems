import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Box3, PerspectiveCamera, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { modelFiles, modelTransfer, spacecraftFor } from '../public/spacecraft.mjs';
import { matchesQuery } from '../public/display.mjs';
import { CAMERA_FOV, flightPose, MODEL_RADIUS, RADIUS_METERS } from '../public/orbit-camera.mjs';

function record(id, name, type = 'payload', orbit = 'LEO', purposes = []) {
  return [String(id), name, ...Array(10), type, 'US', orbit, purposes];
}

test('flight hints share exactly one local GLB with the ride and never decode speculatively', async t => {
  const downloads = [], decoded = [];
  const bytes = new ArrayBuffer(8);
  const transfer = modelTransfer((key, data) => decoded.push([key,data]), async (url,options) => {
    downloads.push({url,...options});
    return {ok:true,arrayBuffer:async () => bytes};
  });
  t.after(transfer.cancel);
  transfer.prefetch('iss',{saveData:true});
  transfer.prefetch('iss',{effectiveType:'slow-2g'});
  assert.throws(() => transfer.prefetch('../bad',{}), /Unknown/);
  assert.equal(downloads.length,0);
  transfer.prefetch('iss',{});
  transfer.prefetch('iss',{});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(decoded.length,0);
  assert.equal(downloads[0].url,'/orbit-assets/iss.glb');
  assert.equal(downloads[0].mode,'same-origin');
  assert.equal(downloads[0].priority,'low');
  const flight = transfer.prepare('iss');
  transfer.prefetch(null);
  assert.equal(transfer.prepare('iss'),flight);
  await flight;
  assert.equal(downloads.length,1);
  assert.equal(downloads[0].signal.aborted,false);
  assert.deepEqual(decoded,[['iss',bytes]]);
});

test('superseding a flight releases the old hint and waits for a cancelled decode to leave', async t => {
  const requests = [], decoded = [], visible = [];
  let finish, start;
  const started = new Promise(resolve=>{start=resolve});
  const transfer = modelTransfer(async (key,data,signal) => {
    decoded.push(key);
    if (key==='iss') await new Promise(resolve=>{finish=resolve;start()});
    signal.throwIfAborted();
    visible.push(key);
  },async (_,options) => {
    requests.push(options);
    return {ok:true,arrayBuffer:async () => new ArrayBuffer(1)};
  });
  t.after(transfer.cancel);
  transfer.prefetch('hubble',{});
  transfer.prefetch('iss',{});
  assert.ok(requests[0].signal.aborted);
  const old = assert.rejects(transfer.prepare('iss'),{name:'AbortError'});
  await started;
  const replacement = transfer.prepare('hubble');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,3);
  assert.deepEqual(decoded,['iss']);
  finish();
  await Promise.all([old,replacement]);
  assert.deepEqual(visible,['hubble']);
  const stopped = transfer.prepare('iss');
  transfer.cancel();
  assert.ok(requests[3].signal.aborted);
  await assert.rejects(stopped,{name:'AbortError'});
  assert.deepEqual(decoded,['iss','hubble']);
});

test('a failed speculative model download can be retried by flying', async () => {
  let tries=0,shown;
  const transfer = modelTransfer(key=>{shown=key},async () =>
    ++tries===1 ? {ok:false,status:503} : {ok:true,arrayBuffer:async()=>new ArrayBuffer(1)});
  transfer.prefetch('iss',{});
  await new Promise(resolve=>setImmediate(resolve));
  await transfer.prepare('iss');
  assert.equal(tries,2);
  assert.equal(shown,'iss');
});

test('the model catalog points to complete, self-contained local GLBs', () => {
  for (const file of modelFiles) {
    const bytes = readFileSync(new URL('../public/orbit-assets/' + file, import.meta.url));
    assert.equal(bytes.toString('ascii', 0, 4), 'glTF', file);
    assert.equal(bytes.readUInt32LE(4), 2, file);
    assert.equal(bytes.readUInt32LE(8), bytes.length, file);
    const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    assert.ok(gltf.meshes.length > 0, file);
    for (const asset of [...gltf.buffers, ...gltf.images ?? []]) assert.ok(!asset.uri, file);
  }
});

test('match known missions by catalog number and distinguish common spacecraft families', () => {
  for (const [id, name, key] of [
    [46, 'SOLRAD 1 (GREB)', 'grab-1'], [46, 'GRAB-1', 'grab-1'],
    [25544, 'Station', 'iss'], [25575, 'ISS (UNITY)', 'iss'], [20580, 'HST', 'hubble'],
    [48274, 'CSS (TIANHE)', 'tiangong'], [60133, 'GOES 19', 'satellite'],
    [44057, 'ONEWEB-0012', 'oneweb'], [43873, 'NAVSTAR 77 (USA 289)', 'gps-iii'],
    [36585, 'NAVSTAR 65 (USA 213)', 'gps-iif'], [44714, 'STARLINK-1008', 'starlink-v1'],
    [69999, 'STARLINK-35112', 'starlink-v2mini'], [90001, 'SENTINEL-2C', 'sentinel-2'],
    [90002, 'IRIDIUM 171', 'iridium-next'], [90003, 'COSMOS 2501 [GLONASS-K]', 'glonass-k'],
  ]) {
    assert.equal(spacecraftFor(record(id, name)).key, key);
    assert.ok(modelFiles.includes(key + '.glb'));
  }
});

test('the packed GRAB-1 decodes with its original span and reflective material', async () => {
  const bytes = readFileSync(new URL('../public/orbit-assets/grab-1.glb', import.meta.url));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  const size = new Box3().setFromObject(scene, true).getSize(new Vector3());
  assert.ok(size.distanceTo(new Vector3(1.455553, 0.516751, 1.455553)) < 0.0001);
  const materials = new Set();
  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    assert.ok(mesh.geometry.attributes.normal);
    materials.add(mesh.material.name);
  });
  assert.equal(materials.size, 19);
  assert.ok(materials.has('chrome'));
});

test('GRAB-1 retains SOLRAD search aliases and its own reconstruction credit', () => {
  const grab = { id: '46', name: 'GRAB-1' };
  for (const query of ['grab', 'grab 1', 'grab-1', 'solrad 1 (greb)', 'solrad-1', 'greb', '46']) {
    assert.ok(matchesQuery(grab, query));
  }
  const { label } = spacecraftFor(record(46, 'GRAB-1'));
  assert.match(label, /V4 flight reconstruction/);
  assert.notEqual(spacecraftFor(record(731, 'GREB')).key, 'grab-1');
  assert.notEqual(spacecraftFor(record(117, 'SOLRAD 3/INJUN 1')).key, 'grab-1');
});

test('fragments, rocket bodies and ambiguous names do not masquerade as their parent spacecraft', () => {
  for (const name of ['ISS DEB', 'IRIDIUM 33 DEB', 'NOAA 21 DEB', 'STARLINK-1012 DEB']) {
    assert.match(spacecraftFor(record(78910, name)).key, /^debris-/);
  }
  assert.match(spacecraftFor(record(78910, 'ONEWEB-01', 'debris')).key, /^debris-/);
  assert.equal(spacecraftFor(record(78910, 'FALCON 9 R/B', 'rocket-body')).key, 'falcon9-upper');
  for (const name of ['ISS OBJECT YP', 'HUBBLE 7', 'PACE', 'UNKNOWN']) {
    const selection = spacecraftFor(record(78910, name));
    assert.ok(selection.representative);
    assert.equal(selection.key, spacecraftFor(record(78910, name)).key);
    assert.match(selection.label, /Representative/);
  }
});

test('the flight camera orbits the model center through full turns, poles, zoom and aspect changes', () => {
  const target = new Vector3(0.32, -0.83, -0.46).normalize();
  const velocity = new Vector3(-0.3, 0.3, -0.81);
  for (const aspect of [0.45, 1, 16 / 9, 2.4]) {
    const camera = new PerspectiveCamera(CAMERA_FOV, aspect, 0.45, 2600);
    for (const radius of [1.064, 6.61]) {
      const position = target.clone().multiplyScalar(radius);
      for (const pitch of [-Math.PI, -0.54, 0, 0.8, Math.PI]) {
        for (const zoom of [-0.82, 0, 1]) {
          let first, distance;
          for (let i = 0; i <= 32; i++) {
            const controls = { yaw: i * Math.PI / 8, pitch, zoom };
            const pose = flightPose(position, velocity, aspect, 1, 12, controls, 0.9);
            camera.position.copy(pose.position).sub(position).multiplyScalar(RADIUS_METERS);
            camera.quaternion.copy(pose.rotation);
            camera.updateMatrixWorld();
            const screen = new Vector3().project(camera);
            assert.ok(Math.hypot(screen.x, screen.y) < 1e-8);
            assert.ok(Math.abs(screen.z) < 1);
            distance ??= camera.position.length();
            first ??= camera.position.clone();
            assert.ok(Math.abs(camera.position.length() - distance) < 1e-7);
            assert.ok(distance > MODEL_RADIUS + camera.near);
            if (zoom === 0) assert.ok(Math.asin(MODEL_RADIUS / distance) < Math.atan(Math.min(1, aspect) * Math.tan(CAMERA_FOV * Math.PI / 360)));
            if (i === 4 && pitch === -0.54) assert.ok(first.distanceTo(camera.position) > 5);
            if (i === 16 || i === 32) assert.ok(first.distanceTo(camera.position) < 1e-7);
          }
        }
      }
    }
  }
});
