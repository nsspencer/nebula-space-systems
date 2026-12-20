import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { geodeticToEcf } from 'satellite.js';
import { globePose, globeFov, orbitControl, MIN_GLOBE_ZOOM } from '../public/orbit-camera.mjs';
import { projectEarth } from '../public/earth-picking.mjs';
import { mapWindow, projectMap } from '../public/world-map.mjs';
import { projectGround } from '../public/ground-map.mjs';

const w = 1440, h = 900;
function centered(point) {
  assert.ok(point && Math.hypot(point.x-w/2,point.y-h/2)<1e-6, JSON.stringify(point));
}

test('following a subpoint in ECI or ECEF preserves roll through the pole and centers at any zoom', () => {
  for (const inertial of [true,false]) for (const zoom of [0, MIN_GLOBE_ZOOM]) {
    const orbit = orbitControl();
    const camera = new PerspectiveCamera(globeFov(zoom),w/h,1e-6,360);
    orbit.drag(1,1);
    orbit.follow(1);
    let previous;
    for (let i = -12; i <= 12; i++) {
      const point = {latitude:90-Math.abs(i)*.05,longitude:i<0?179.8:-.2};
      const sidereal = 1.34+i*.0005;
      orbit.aimSubpoint(point,inertial ? sidereal : 0);
      const pose = globePose(w/h,{orbit:orbit.current,zoom,inertial,sidereal,followFootprint:true});
      camera.position.copy(pose.position);
      camera.quaternion.copy(pose.rotation);
      camera.updateMatrixWorld();
      centered(projectEarth(camera,w,h,point));
      const up = new Vector3(0,1,0).applyQuaternion(pose.rotation);
      if (previous) assert.ok(previous.dot(up)>.99999);
      previous = up;
    }
  }
});

test('close follow centers both the elevated marker and its ground point at mid latitudes', () => {
  const orbit = orbitControl();
  for (const inertial of [true,false]) for (const zoom of [0,-2.5,-2.8]) {
    const camera = new PerspectiveCamera(globeFov(zoom),w/h,1e-6,360);
    const sidereal = 4.2;
    for (const latitude of [-60,-45,0,45,60]) {
      const point = {latitude,longitude:137};
      orbit.aimSubpoint(point,inertial ? sidereal : 0);
      const pose = globePose(w/h,{orbit:orbit.current,zoom,inertial,sidereal,followFootprint:true});
      camera.position.copy(pose.position);
      camera.quaternion.copy(pose.rotation);
      camera.updateMatrixWorld();
      centered(projectEarth(camera,w,h,point));
      const p = geodeticToEcf({latitude:latitude*Math.PI/180,longitude:point.longitude*Math.PI/180,height:720});
      const mark = new Vector3(p.x,p.z,-p.y).divideScalar(6378.137).project(camera);
      assert.ok(Math.hypot(mark.x*w/2,mark.y*h/2)<0.01);
    }
  }
});

test('an antipodal time jump has a stable up-vector, then releasing follow leaves no pending drag', () => {
  const orbit = orbitControl();
  orbit.aimSubpoint({longitude:0,latitude:0});
  const up = new Vector3(0,1,0).applyQuaternion(orbit.current);
  orbit.drag(-.1,.4);
  orbit.aimSubpoint({longitude:180,latitude:0});
  assert.ok(up.dot(new Vector3(0,1,0).applyQuaternion(orbit.current))>.999999);
  assert.ok(new Vector3(0,0,1).applyQuaternion(orbit.current).x<-.999999);
  const end = orbit.current.clone();
  orbit.follow(1);
  assert.ok(end.equals(orbit.current));
});

test('map follow keeps even polar and wrapped positions centered without changing normal map bounds', () => {
  for (const latitude of [-89.9,28,89.5]) for (const longitude of [-180,180,179.9,-179.9]) {
    const point = {latitude,longitude};
    const pose = projectGround(point);
    for (const zoom of [1,4,32]) {
      const view = mapWindow(w,h,{...pose,zoom,follow:true});
      centered(projectMap(view,point));
      assert.equal(view.width,mapWindow(w,h,{...pose,zoom}).width);
    }
    const unclipped = mapWindow(w,h,pose);
    assert.equal(unclipped.top,(h-unclipped.width/2)/2);
  }
});
