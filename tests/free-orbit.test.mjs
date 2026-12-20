import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { orbitControl, globeRotation, globePose, flightPose } from '../public/orbit-camera.mjs';
import { surfacePoint, sitePose } from '../public/spaceports.mjs';
import { createScenario, exportScenario, importScenario } from '../public/scenarios.mjs';

const z = new Vector3(0,0,1);
const eye = rotation => z.clone().applyQuaternion(rotation);
const close = (a,b,eps=1e-10) => assert.ok(Math.abs(a-b)<eps, a+' vs '+b);
const same = (a,b) => close(Math.abs(a.dot(b)),1);

test('vertical drags complete repeated revolutions through both poles with no roll flip',()=>{
  const orbit=orbitControl();
  orbit.aim(globeRotation(.75,0),true);
  const first=orbit.current.clone();
  const step=Math.PI/64;
  for(let k=1;k<=256;k++){
    const before=orbit.current.clone();
    orbit.drag(0,step);orbit.follow(1);
    const pose=globePose(1.5,{orbit:orbit.current,zoom:0});
    close(pose.position.clone().normalize().y,Math.sin(k*step));
    close(before.angleTo(pose.rotation),step);
    close(eye(pose.rotation).distanceTo(pose.position.normalize()),0);
    if(k%128===0)same(pose.rotation,first);
  }
});

test('screen-axis drag moves the eye even at zenith, nadir and with an inverted up vector',()=>{
  for(const pitch of [Math.PI/2,-Math.PI/2,Math.PI])for(const [dx,dy] of [[.3,0],[0,-.3],[.12,.16]]){
    const orbit=orbitControl();
    orbit.aim(globeRotation(-.75,pitch),true);
    const orig=orbit.current.clone();
    orbit.drag(dx,dy);
    for(let i=0;i<100;i++)orbit.follow(.3);
    const after=eye(orbit.current).applyQuaternion(orig.invert());
    close(after.angleTo(z),Math.hypot(dx,dy),1e-7);
    close(after.x*dy+after.y*dx,0,1e-7);
  }
});

test('ride stays centered at a constant range and can see both sides of the spacecraft',()=>{
  const position=new Vector3(1.07,0,0), velocity=new Vector3(0,0,-1);
  const orbit=orbitControl();
  const pose=()=>flightPose(position,velocity,1.5,1,0,{orbit:orbit.current,yaw:0,pitch:0,zoom:0},.9);
  const start=pose(), distance=start.position.distanceTo(position);
  for(let k=1;k<=128;k++){
    orbit.drag(0,Math.PI/64);orbit.follow(1);
    const {position:camera,rotation}=pose();
    const offset=camera.sub(position);
    close(offset.length(),distance);
    close(offset.normalize().distanceTo(eye(rotation)),0,1e-9);
    if(k===64)close(offset.dot(eye(start.rotation)),-1);
    if(k===128)same(rotation,start.rotation);
  }
  orbit.reset(true);
  same(pose().rotation,start.rotation);
});

test('switching the globe frame preserves a rolled view and unfinished drag',()=>{
  const orbit=orbitControl();
  orbit.aim(globeRotation(1.4,-.3),true);
  orbit.drag(1,2);orbit.follow(1);orbit.drag(-.71,.4);orbit.follow(.4);
  const original=orbit.current.clone();
  const sidereal=5.2;
  orbit.rebase(sidereal);
  const inertial=()=>globePose(1,{orbit:orbit.current,zoom:0,inertial:true,sidereal}).rotation;
  same(inertial(),original);
  orbit.follow(1);
  const end=inertial();
  orbit.rebase(-sidereal);
  same(end,orbit.current);
  const camera={view:'globe',rotation:orbit.current.toArray()};
  const saved=importScenario(exportScenario(createScenario({camera}),{includePrivate:true}));
  same(new Quaternion().fromArray(saved.camera.rotation),end);
  assert.throws(()=>createScenario({camera:{...camera,rotation:[0,0,0,0]}}),/rotation/);
});

test('site camera crosses the overhead view with no jump and stays above ground',()=>{
  const site=surfacePoint([-70,42]);
  const center=sitePose(site,.4,Math.PI/2,350,0);
  for(const delta of [-.01,.01])close(center.rotation.angleTo(sitePose(site,.4,Math.PI/2+delta,350,0).rotation),.01);
  const orbit=orbitControl({floor:.015});
  orbit.aim(globeRotation(.3,.2),true);
  let over=false;
  for(let i=0;i<140;i++) {
    orbit.drag(0,.03);orbit.follow(.55);
    const dir=eye(orbit.current);
    if(dir.y>.999)over=true;
    assert.ok(dir.y>=.015-1e-12);
  }
  assert.ok(over);
  close(eye(orbit.current).y,.015,1e-7);
});
