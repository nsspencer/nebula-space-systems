import test from 'node:test';
import assert from 'node:assert/strict';
import {Quaternion,Vector3} from 'three';
import {advanceFlight,globePose,globeFov,flightPose,transferPose,descentPose,CAMERA_FOV} from '../public/orbit-camera.mjs';

const vec=(...args)=>new Vector3(...args);
const aligned=(a,b)=>assert.ok(Math.abs(a.dot(b))>1-1e-10);
const same=(a,b)=>{
  assert.ok(a.position.distanceTo(b.position)<1e-10);
  aligned(a.rotation,b.rotation);
};
test('the ramp starts on first presentation, limits a shader stall and respects reduced motion',()=>{
  const move={duration:1500};
  assert.equal(advanceFlight(move,4000),0);
  assert.equal(advanceFlight(move,4016),16/1500);
  assert.equal(advanceFlight(move,4216),96/1500);
  assert.equal(advanceFlight(move,5770),1);
  assert.equal(advanceFlight({duration:1200},4000,true),1);
  assert.equal(advanceFlight({duration:1200,headStart:.15},7000),.15);
  for(const hz of [24,30,60,144]){
    const m={duration:1620};
    for(let i=0;i<hz;i++)advanceFlight(m,i*1000/hz);
    assert.ok(Math.abs(advanceFlight(m,1000)-1/1.62)<1e-9);
  }
});

test('approach, handoff and pullback meet the exact globe and roll-adjusted ride cameras without entering Earth',()=>{
  for(const zoom of [-8.35,-2,0,2.3]){
    for(const height of [1.055,6.67]){
      for(const lon of [0,Math.PI/2,Math.PI,Math.PI-1e-7]){
        const position=vec(0,0,height).applyAxisAngle(vec(0,1,0),lon);
        const roll=new Quaternion().setFromAxisAngle(vec(0,0,1),1.1);
        const wide={...globePose(.62,{orbit:roll,zoom}),fov:globeFov(zoom)};
        const ride=flightPose(position,vec(0,1,0),.62,1,0,{yaw:0,pitch:0,zoom:0,orbit:roll},.8);
        const state={};
        const depart=transferPose(wide,position,null,0,state);
        same(depart,wide);
        assert.equal(depart.fov,wide.fov);
        same(transferPose(wide,position,null,.24,state),transferPose(wide,position,ride,.24,state));
        let last=wide;
        for(let i=0;i<=240;i++){
          const pose=transferPose(wide,position,ride,i/240,state);
          assert.ok(pose.position.length()>=1.0028-1e-8);
          assert.ok(pose.rotation.angleTo(last.rotation)<.085);
          if(i>=160)aligned(vec(0,0,1).applyQuaternion(pose.rotation),pose.position.clone().sub(position).normalize());
          last=pose;
        }
        same(last,ride);assert.equal(last.fov,CAMERA_FOV);
        same(transferPose(wide,position,ride,0,state),wide);
      }
    }
  }
});

test('a rapidly moving satellite can cross the far-side seam with continuous framing and roll',()=>{
  const wide=globePose(1.55,{zoom:0,orbit:new Quaternion()}),memory={};
  let last=wide;
  for(let i=0;i<=300;i++){
    const t=i/300,position=vec(0,0,1.07).applyAxisAngle(vec(0,1,0),Math.PI+(t-.5)*.64);
    const ride=flightPose(position,vec(0,1,0),1.55,1,0,{yaw:0,pitch:0,zoom:0},.9);
    const pose=transferPose(wide,position,ride,t,memory);
    assert.ok(pose.rotation.angleTo(last.rotation)<.06);
    if(i===300)same(pose,ride);
    last=pose;
  }
});

test('station descent transports the horizon smoothly at a northbound course, coincident endpoints and poles',()=>{
  const start={position:vec(0,0,1.07),rotation:new Quaternion()};
  for(const lat of [0,14.1,-14.1,89.98,90,-90,180]){
    const station=vec(0,0,1).applyAxisAngle(vec(1,0,0),-lat*Math.PI/180);
    let last=start;
    for(let i=0;i<=360;i++){
      const pose=descentPose(station,start,vec(1,0,0),i/360);
      if(i===0)same(pose,start);
      assert.ok(pose.rotation.angleTo(last.rotation)<.04);
      assert.ok(pose.position.clone().multiply(vec(1,6378.137/6356.752,1)).length()>1.0029);
      last=pose;
    }
    aligned(vec(0,0,-1).applyQuaternion(last.rotation),station);
  }
});
