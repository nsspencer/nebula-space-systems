import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {readFile, readdir} from 'node:fs/promises';
import {packRelief} from '../build-relief.mjs';
import * as THREE from 'three';
import {createRelief, reliefResolution} from '../public/orbit-relief.mjs';

const directory = new URL('../public/orbit-assets/relief/',import.meta.url);
const read = async name => gunzipSync(await readFile(new URL(name+'.bin.gz', directory)));

test('stationary terrain keeps its instance buffers and responds to new imagery and lens changes', async t => {
  const bytes = await read('overview');
  t.mock.method(globalThis, 'fetch', async () => ({ok:true, arrayBuffer:async () => bytes}));
  const camera = new THREE.PerspectiveCamera(48,1.7,0.00001,100);
  camera.position.z=3;
  camera.updateMatrixWorld();
  const uniforms={};
  const {mesh,update}=createRelief(new THREE.Scene(),uniforms,'',true);
  const tick = now => update(camera,now,false,Infinity);
  tick(0);
  const cell = mesh.geometry.attributes.cell;
  assert.ok(mesh.geometry.instanceCount>0);
  const first=cell.version;
  await new Promise(resolve => setImmediate(resolve));
  tick(16);
  assert.ok(cell.version>first);
  const installed=cell.version;
  tick(500);
  tick(900);
  assert.equal(cell.version,installed);
  assert.equal(uniforms.reliefGain.value,1);
  camera.fov=22;
  camera.updateProjectionMatrix();
  tick(1000);
  assert.ok(cell.version>installed);
  const zoomed=cell.version;
  camera.position.x=0.03;
  camera.updateMatrixWorld();
  tick(1150);
  assert.ok(cell.version>zoomed);
});

test('slopes are signed east and north with exact mid-grey on flat ground',()=>{
  const z=new Uint16Array(21600*5);
  const origin=21600*2+10;
  z[origin]=1024;
  z[origin+1]=1300;
  z[origin-1]=1000;
  z[origin-21600]=1800;
  z[origin+21600]=2000;
  for(const offset of [-2,2,-43200,43200]) z[origin+offset]=1600;
  const {data}=packRelief(z,21600,5,10,2,1,1);
  assert.ok(data[0]>128 && data[1]<128);
  assert.equal(data[2],32);
  assert.ok(data[3]>0);
  const flat=packRelief(z,21600,5,50,2,1,1);
  assert.deepEqual([...flat.data],[128,128,0,0]);
  assert.equal(flat.peak,0);
});

test('the local overview indexes every detailed tile and omits empty ocean',async()=>{
  const overview=await read('overview');
  assert.equal(overview.length,648+2160*1080*4);
  const files=new Set(await readdir(directory));
  for(let id=0;id<648;id++){
    assert.equal(Boolean(overview[id]),files.has(Math.floor(id/36)+'-'+(id%36)+'.bin.gz'));
  }
  assert.equal(overview[8*36+3],0);
  const himalaya=await read('6-26');
  assert.equal(himalaya.length,624*624*4);
  const x=12+Math.floor((86.925-80)*60),y=12+Math.floor((30-27.99)*60);
  const height=himalaya[(y*624+x)*4+2]*32;
  assert.ok(height>7000 && height<8900);
});

test('neighboring height, slope and shade samples agree across seams including the date line',async()=>{
  for(const [left,right] of [['6-26','6-27'],['16-35','16-0']]){
    const a=await read(left), b=await read(right);
    for(let y=0;y<624;y++){
      const i=y*624*4;
      assert.ok(a.subarray(i+600*4,i+624*4).equals(b.subarray(i,i+24*4)));
    }
  }
  const a=await read('5-26'), b=await read('6-26');
  assert.ok(a.subarray(600*624*4).equals(b.subarray(0,24*624*4)));
});

test('geometry workload falls with distance, at the poles and on compact devices',()=>{
  const full=reliefResolution(430,100,false);
  assert.ok(reliefResolution(220,8,false)>full);
  assert.ok(reliefResolution(430,100,true)<full);
  assert.ok(reliefResolution(430,500,false)<full);
  assert.ok(reliefResolution(30000,300,false)<full);
  for(const h of [0,225,400,1400,36000])for(const n of [5,100,250,500,1200,2048]){
    const steps=reliefResolution(h,n,false);
    assert.ok(Number.isInteger(steps)&&steps>0&&n*(steps+1)**2<=320000);
  }
});
