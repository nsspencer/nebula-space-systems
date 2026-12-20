import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PerspectiveCamera, Vector3 } from 'three';
import { surfacePoint, siteFrame, sitePose } from '../public/spaceports.mjs';
import { globePose, CAMERA_FOV } from '../public/orbit-camera.mjs';

const root = new URL('../public/orbit-assets/spaceports/',import.meta.url);
const {features} = JSON.parse(await readFile(new URL('sites.geojson',root),'utf8'));
const sites = features.map(f=>f.properties);

test('Launch locations have unique codes, consistent activity, and separate neighboring sites', () => {
  const codes = sites.flatMap(s=>s.codes);
  assert.equal(new Set(codes).size,codes.length);
  assert.equal(new Set(sites.map(s=>s.id)).size,sites.length);
  assert.ok(sites.filter(s=>s.attempts).length>=48);
  assert.ok(sites.reduce((n,s)=>n+s.attempts,0)>=7455);
  for (const {geometry,properties:s} of features) {
    assert.equal(geometry.type,'Point');
    assert.equal(geometry.coordinates.length,2);
    assert.ok(geometry.coordinates.every((n,i)=>Number.isFinite(n) && Math.abs(n)<=(i?90:180)));
    assert.ok(s.source.startsWith('https://'));
    assert.equal(s.era,!s.attempts?'New':s.last>=2020?'Recent':'Earlier');
    if (s.attempts) assert.ok(s.first>=1957 && s.last>=s.first);
    else assert.ok(s.first===null && s.last===null && !s.source.includes('planet4589'));
    assert.ok(s.modes.includes(s.type));
    assert.equal(s.modes.includes('Air'),s.airDepartures>0);
    assert.ok(s.airDepartures<=s.attempts);
  }
  const byId = id => sites.find(s=>s.id===id);
  assert.deepEqual(byId('kennedy').modes,['Land','Air']);
  assert.ok(byId('canaveral').codes.includes('CC'));
  assert.ok(byId('wallops').codes.includes('MARS'));
  assert.equal(byId('san-marco').type,'Sea');
  assert.equal(byId('mojave').type,'Air');
});

test('Launch pins match the globe shader, face the viewer, and center in either frame', () => {
  const eye = new PerspectiveCamera(CAMERA_FOV,1.6,1e-6,360);
  for(const {geometry:{coordinates:[lon,lat]}} of features) {
    const {point,normal} = surfacePoint([lon,lat]);
    const mapNormal = new Vector3(point.x,point.y/.99331,point.z).normalize();
    assert.ok(Math.abs(Math.asin(mapNormal.y)*180/Math.PI-lat)<.001);
    assert.ok(Math.abs(Math.atan2(-mapNormal.z,mapNormal.x)*180/Math.PI-lon)<1e-6);
    for(const inertial of [false,true]) {
      const sidereal=2.88;
      const pose=globePose(eye.aspect,{pitch:Math.atan2(point.y,Math.hypot(point.x,point.z)),yaw:lon*Math.PI/180+(inertial?sidereal:0),zoom:-1.52,inertial,sidereal});
      eye.position.copy(pose.position);
      eye.quaternion.copy(pose.rotation);
      eye.updateMatrixWorld();
      const {x,y}=point.clone().project(eye);
      assert.ok(Math.hypot(x,y)<1e-8);
      assert.ok(normal.dot(eye.position)>normal.dot(point));
      assert.ok(normal.dot(eye.position.clone().negate())<normal.dot(point));
    }
  }
});

test('Ground models stay upright, centered and perspective-scaled as the camera circles', () => {
  const camera = new PerspectiveCamera(CAMERA_FOV,1.6,2.8e-7,360);
  for (const {geometry} of features) {
    const s=surfacePoint(geometry.coordinates);
    const east=new Vector3(1,0,0).applyQuaternion(siteFrame(s));
    const up=new Vector3(0,1,0).applyQuaternion(siteFrame(s));
    assert.ok(up.distanceTo(s.normal)<1e-10 && Math.abs(east.dot(up))<1e-10);
    for (const az of [0,1.23,3.14,-2.4]) {
      const pose=sitePose(s,az,.022,310,0);
      const offset=pose.position.clone().sub(s.point).multiplyScalar(6378137);
      assert.ok(Math.abs(offset.length()-310)<1e-7 && offset.dot(up)>6);
      camera.position.copy(pose.position);
      camera.quaternion.copy(pose.rotation);
      camera.updateMatrixWorld();
      const center=s.point.clone().project(camera);
      assert.ok(Math.hypot(center.x,center.y)<1e-8);
    }
    const size = range=>{
      const pose=sitePose(s,0,.53,range,0);
      camera.position.copy(pose.position);
      camera.quaternion.copy(pose.rotation);
      camera.updateMatrixWorld();
      return s.point.clone().addScaledVector(east,100/6378137).project(camera).x;
    };
    assert.ok(Math.abs(size(500)/size(500000)-1000)<.001);
  }
});

test('Every spaceport has a distinct, self-contained, single-mesh GLB', async () => {
  const files=(await readdir(root)).filter(f=>f.endsWith('.glb'));
  assert.deepEqual(files.sort(),sites.map(s=>s.model).sort());
  const hashes=new Set(), loader=new GLTFLoader();
  for(const s of sites) {
    assert.match(s.model,/^[a-z0-9-]+\.glb$/);
    const buffer=await readFile(new URL(s.model,root));
    assert.ok(buffer.length<200*1024);
    const {scene}=await loader.parseAsync(buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.length),'');
    assert.equal(scene.children.length,1);
    const [model]=scene.children;
    assert.ok(model.isMesh && model.material.vertexColors);
    assert.equal(model.name,s.id);
    const geo=model.geometry;
    assert.ok(geo.index && geo.attributes.position.count>200);
    geo.computeBoundingBox();
    const extent=geo.boundingBox.getSize(new Vector3());
    assert.ok(Math.abs(geo.boundingBox.min.y)<1e-5);
    assert.ok(extent.x>120 && extent.x<600 && extent.y>30 && extent.y<250,s.id);
    assert.ok(geo.attributes.position.array.every(Number.isFinite));
    hashes.add(createHash('sha256').update(geo.attributes.position.array).digest('hex'));
    geo.dispose();
    model.material.dispose();
  }
  assert.equal(hashes.size,sites.length);
});
