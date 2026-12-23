import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {createOrbitObjects} from '../public/orbit-objects.mjs';
import {displaySettings} from '../public/workspace-view.mjs';

function fixture() {
  const scene=new THREE.Scene(), layer=createOrbitObjects(scene,2);
  const camera=new THREE.PerspectiveCamera(90,2,2.8e-7,360);
  camera.position.z=2;
  camera.updateMatrixWorld();
  const sun=new THREE.Vector3(0,0,1);
  function load(rows){
    layer.set({time:1000,
      heads:Float32Array.from(rows.flatMap(([,x,z,dx=0])=>[x,0,z,dx,0,0,0])),
      lines:new Float32Array(),rideKeys:Uint32Array.from(rows.flatMap(([id])=>[id,1,0]))});
  }
  return {load,layer,
    draw:(t=0,display)=>layer.update(1000+t*1000,sun,false,2,display),
    tap:(x,r=10,block)=>layer.pick(camera,800,400,x,200,r,block),
    mark:id=>layer.project(camera,800,400,id)};
}

test('Pick the nearest rendered head in CSS pixels at the displayed epoch, with no trail requirement',()=>{
  const {load,draw,tap,mark}=fixture();
  load([[10,.12,1.5],[11,.02,1.5,.01],[3000000001,-.1,1.5]]);
  draw(8);
  assert.equal(tap(440),'11');
  assert.equal(tap(447),'10');
  assert.equal(tap(440,10,x=>x<445),'10','A foreground mesh hides only the closer candidate');
  assert.equal(tap(440,10,()=>true),null);
  assert.equal(tap(360),'3000000001');
  assert.equal(tap(375),null);
  assert.equal(tap(375,18),'3000000001','Touch uses a wider target');
  assert.ok(Math.abs(mark('11').x-440)<.01);
  draw(10);
  assert.ok(Math.abs(mark('11').x-448)<.01,'Reticle follows motion');
  load([[11,.05,1.5],[12,.14,1.5]]);
  draw();
  assert.ok(Math.abs(mark('11').x-420)<.01,'Track by ID when a worker reorders its arrays');
  assert.equal(tap(360),null,'Do not hit unused capacity in a recycled buffer');
  assert.equal(mark('3000000001'),null);
});

test('Pick respects Earth and camera clipping, visual exclusions and expired snapshots',()=>{
  const {load,draw,tap,mark,layer}=fixture();
  load([[10,0,-1.5],[11,0,2.4],[12,0,1.99999],[13,1.03,1.5],[14,.1,1.5],[15,-.2,1.5]]);
  draw(0,displaySettings({markerScale:2,objects:{14:{visible:false},15:{size:18}}},true,'ride'));
  assert.equal(tap(400),null);
  for(const id of [10,11,12,13,14])assert.equal(mark(id),null);
  assert.equal(tap(440),null);
  assert.equal(tap(336),'15','Configured marker size and scale affect picking');
  assert.equal(tap(344),null,'Device pixel ratio must not enlarge the click radius');
  draw(19);
  assert.equal(tap(320),null);
  assert.equal(mark('15'),null);
  layer.enabled=false;
  draw();
  assert.equal(tap(440),null);
  layer.enabled=true;
  draw();
  assert.equal(tap(440),'14');
  layer.clear();
  assert.equal(tap(440),null);
});
