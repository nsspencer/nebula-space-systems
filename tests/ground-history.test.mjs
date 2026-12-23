import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import * as THREE from 'three';
import {prepareCatalog, rideState} from '../public/astro.mjs';
import {bracketGlobe, orbitalSnapshot, mapHistorySampler} from '../public/orbit-catalog.mjs';
import {createGlobeObjects, invalidateMapTrails, markerTrails} from '../public/orbit-objects.mjs';
import {EARTH_RADIUS_KM} from '../public/orbit-camera.mjs';
import {visualDefaults} from '../public/workspace-view.mjs';

const epoch = Date.UTC(2026,11,13,12);
const catalog = prepareCatalog([15.5,2.01,1.0027].map((motion,i) =>
  [String(i+1),'Orbit '+i,epoch,motion,.001,70,25,15,35,0,0,0]),satellite);
const sample = t=>orbitalSnapshot(catalog,t,null,{globe:true},false,satellite);
const display = {...visualDefaults,trailSeconds:600,trailPixels:900};

test('map history contains actual Earth-fixed SGP4 positions at earlier epochs, even after a seek',()=>{
  const get = mapHistorySampler();
  let calls = 0;
  const at = t=>{calls++;return sample(t);};
  for(const t of [epoch,epoch-3600e3,epoch+3600e3]){
    const frame = sample(t), history = get(frame,catalog,600,at);
    const {states,first,step,count} = history;
    assert.ok(first>0 && first+step*(count-1)>=600);
    let curvature = 0;
    for(let i=0;i<frame.ids.length;i++){
      const record = catalog.get(String(frame.ids[i])).satrec;
      for(let j=0;j<count;j++){
        const age = first+j*step, start = (i*count+j)*8;
        const {position:p}=rideState(record,{latitude:0,longitude:0},t-age*1000,satellite,null,()=>null);
        const point = [...states.subarray(start,start+3)].map(x=>x*EARTH_RADIUS_KM);
        assert.ok(Math.hypot(point[0]-p.x,point[1]-p.z,point[2]+p.y)<.005);
        assert.equal(states[start+3],1);
        if(i===0 && j===count-1)curvature=Math.abs(states[start]-frame.heads[0]+age*frame.heads[3]);
      }
    }
    assert.ok(curvature>.01,'a tangent extrapolation would miss the propagated state');
    const before = calls;
    const reused = get(frame,catalog,600,at);
    assert.equal(reused.states,states);
    structuredClone(states,{transfer:[states.buffer]}); // worker ownership transfer
    const fresh = get(frame,catalog,600,at);
    assert.ok(fresh.states.byteLength>0);
    assert.equal(calls,before,'transfer must not force repeat propagation');
    assert.equal(get(frame,catalog,0,at),undefined);
  }
});

test('map-only segments share exact marker instances and bracket accelerated playback',()=>{
  const scene = new THREE.Scene(), objects = createGlobeObjects(scene,satellite);
  const map = objects.mapLayer({value:new THREE.Vector3(0,0,1200)});
  const first = sample(epoch);
  first.mapHistory = mapHistorySampler()(first,catalog,600,sample);
  objects.set(bracketGlobe(first,sample(epoch+240e3)));
  const update = trails => objects.update(epoch+100e3,1200,600,2,0,trails,false,null,display,true);
  update(true);
  assert.equal(map.geometry.getAttribute('anchor'),scene.children[0].geometry.getAttribute('anchor'));
  assert.equal(scene.children[0].geometry.index.count,6);
  const uniforms = map.material.uniforms;
  assert.equal(uniforms.priorStates.value.image.data,first.mapHistory.states);
  assert.deepEqual(uniforms.historyTimes.value.toArray(),[first.mapHistory.first,first.mapHistory.step,100,240]);
  assert.ok(uniforms.segments.value>4);
  assert.equal(map.geometry.drawRange.count,6+12*uniforms.segments.value);
  update(false);
  assert.equal(map.geometry.drawRange.count,6);
  objects.clear();
  assert.equal(map.geometry.instanceCount,0);
  assert.equal(uniforms.priorStates.value,null);
});

test('history follows object IDs across dropouts, never joins across missing samples',()=>{
  const first=sample(epoch),last=sample(epoch+60000);
  const history=mapHistorySampler()(first,catalog,90,t=>{
    const data=sample(t);
    if(t===epoch-30000) data.ids[1]=42;
    return data;
  });
  first.mapHistory=history;
  const stride=8*history.count;
  assert.equal(history.states[stride+3],0);
  assert.equal(history.states[stride+11],0);
  const survivor=history.states.slice(2*stride,3*stride);
  last.ids[0]=42;
  const compact=bracketGlobe(first,last);
  assert.deepEqual([...compact.ids],[2,3]);
  assert.deepEqual(compact.mapHistory.states.slice(stride,2*stride),survivor);
});

test('Studio ephemeris history stops at the data boundary and refreshes after an orbit edit',()=>{
  const row = ['3000000001','Ephemeris',epoch,12,0,0,0,0,0,0,0,0,'payload','','LEO',['Project'],
    {kind:'ephemeris',frame:'TEME',timeScale:'UTC',samples:[
      [epoch,7000,0,0,0,7,1],[epoch+60000,6987,420,60,-.4,7,1],
    ]}];
  const objects = createGlobeObjects(new THREE.Scene(),satellite);
  const map = objects.mapLayer({value:new THREE.Vector3(0,0,1200)});
  const draw = () => objects.update(epoch+45000,1200,600,2,0,true,false,null,display,true);
  objects.setCustomRecords([row]);
  assert.equal(draw(),1);
  const uniforms=map.children[0].material.uniforms;
  const before=uniforms.priorStates.value.image.data;
  assert.deepEqual([before[3],before[11],before[19]],[1,1,0]);
  row[16].samples[0][1]+=40;
  objects.setCustomRecords([row]);
  assert.equal(draw(),1);
  const after=uniforms.priorStates.value.image.data;
  assert.notEqual(before[8],after[8]);
});

test('Studio overlay trails curve through historical samples and split at a panned chart seam',()=>{
  const map={w:720,width:720,top:0};
  const lines=[],alphas=[];
  const c={save(){},restore(){},beginPath(){},clip(){},rect(){},stroke(){alphas.push(this.globalAlpha);},
    moveTo(x,y){this.x=x;this.y=y;},lineTo(x,y){lines.push([this.x,this.y,x,y]);}};
  const pose={longitude:-149,latitude:0};
  let changed = false;
  const historical=(id,t)=>{
    if (changed) return null;
    assert.equal(id,'sat:1');
    const angle=(epoch-t)/600000*Math.PI;
    return {longitude:pose.longitude-angle*12, latitude:25*Math.sin(angle)};
  };
  const draw=markerTrails(display,map).draw;
  draw(c,pose,{x:2,y:180},{color:'#abcdef'},epoch,'sat:1',historical);
  assert.ok(lines.some(([x])=>x>720));
  assert.ok(lines.some(([,y])=>y<132));
  assert.ok(lines.every(([x,,end])=>Math.abs(x-end)<5));
  assert.ok(alphas.at(-1)<alphas[0]*.01);
  lines.length=0;
  changed = true;
  invalidateMapTrails(historical);
  draw(c,pose,{x:2,y:180},{color:'#abcdef'},epoch,'sat:1',historical);
  assert.equal(lines.length,0,'no synthetic line before the trajectory starts');
});

test('long durations coarsen sampling for dense catalogs without increasing memory linearly',()=>{
  const n=32000, ids=Uint32Array.from({length:n},(_,i)=>i+1),heads=new Float32Array(n*7);
  const frame={time:epoch,ids,heads};
  const h=mapHistorySampler()(frame,{size:n},86400,()=>frame);
  assert.ok(h.states.byteLength<=8*1024*1024);
  assert.ok(h.first+h.step*(h.count-1)>=86400);
});
