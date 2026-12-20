import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import * as THREE from 'three';
import * as satellite from 'satellite.js';
import { celestialBodies, solarDirection } from '../public/astro.mjs';
import { globePose, EARTH_RADIUS_KM, CAMERA_FOV } from '../public/orbit-camera.mjs';
import { lunarPose, lunarTimeline, moonOpening, MOON_RADIUS } from '../public/orbit-moon.mjs';

const astronomy = createRequire(import.meta.url)('astronomy-engine');
const rad = Math.PI / 180;
const epoch = Date.UTC(2026,11,14,22,51);

test('lunar scale, near side and pole track distance and libration over a month',()=>{
  for(let day=0;day<=30;day+=2) {
    const t=epoch + day*86400000;
    const {center,orientation}=lunarPose(t,satellite,astronomy);
    const lib=astronomy.Libration(new Date(t));
    assert.ok(Math.abs(center.length()*EARTH_RADIUS_KM-lib.dist_km)<0.001);
    assert.ok(Math.abs(2*Math.asin(MOON_RADIUS/center.length())/rad-lib.diam_deg)<0.001);
    const earth=center.negate().normalize().applyQuaternion(orientation.invert());
    assert.ok(Math.abs(Math.atan2(-earth.z,earth.x)/rad-lib.elon)<0.1);
    assert.ok(Math.abs(Math.asin(earth.y)/rad-lib.elat)<0.1);
  }
});

test('the 3D Moon agrees with observer parallax in the ground sky chart',()=>{
  for(const [latitude,longitude] of [[38,-77],[-23,145],[66,179.95]]) {
    const observer={latitude,longitude,heightKm:0.35};
    const moon=celestialBodies(observer,epoch,astronomy)[1];
    const p=lunarPose(epoch,satellite,astronomy).center.multiplyScalar(EARTH_RADIUS_KM);
    const look=satellite.ecfToLookAngles({latitude:latitude*rad,longitude:longitude*rad,height:observer.heightKm},
      {x:p.x,y:-p.z,z:p.y});
    assert.ok(Math.abs(look.elevation/rad-moon.elevation)<0.002);
    assert.ok(Math.abs(look.azimuth/rad-moon.azimuth)<0.002);
  }
});

test('lunar interpolation survives accelerated playback, skips and returning to live time',()=>{
  const sample=lunarTimeline(satellite,astronomy);
  for(const offset of [0,123,15000,30000,30100,3599999,86400000,-40123,0]){
    const t=epoch+offset;
    const a=sample(t), b=lunarPose(t,satellite,astronomy);
    assert.ok(a.center.distanceTo(b.center)*EARTH_RADIUS_KM<0.3);
    assert.ok(a.orientation.angleTo(b.orientation)<1e-6);
  }
});

test('optional camera opening clears the limb on portrait and landscape displays in both frames',()=>{
  for(const aspect of [390/844,1,1.25,16/9,2.6]) for(const inertial of [false,true]) for(const close of [false,true]){
    const {center}=lunarPose(epoch,satellite,astronomy);
    const s=solarDirection(epoch,satellite,astronomy);
    const initial=moonOpening(center,new THREE.Vector3(s.x,s.z,-s.y).normalize(),aspect,close);
    const sidereal=2.7;
    const pose=globePose(aspect,{...initial,inertial,sidereal,yaw:initial.yaw+(inertial?sidereal:0)});
    const camera=new THREE.PerspectiveCamera(CAMERA_FOV,aspect,0.00000028,360);
    camera.position.copy(pose.position);
    camera.quaternion.copy(pose.rotation);
    camera.updateMatrixWorld();
    const moon=center.clone().project(camera);
    assert.ok(Math.abs(moon.x)<0.95&&Math.abs(moon.y)<0.95&&moon.z<1);
    const frustum=new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    assert.ok(frustum.planes.every(plane=>plane.distanceToPoint(center)>MOON_RADIUS));
    if(close) {
      assert.ok(camera.position.length()>center.length());
      assert.ok(camera.position.distanceTo(center)<10);
    }
    const line=center.clone().sub(camera.position).normalize();
    assert.ok(line.cross(camera.position).length()>1.1);
  }
});
