import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {Vector3} from 'three';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {satelliteRecord,stateAt,geometricSun,rideState} from '../public/astro.mjs';
import {dateAxes,temeToEarthFixed} from '../public/forces.mjs';
import {attitudeController,localFrame} from '../public/orbit-attitude.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {fieldsFor} from '../public/studio-catalog.mjs';
import {attachDevice,deviceOptions} from '../public/studio-devices.mjs';
import {createEvaluator} from '../public/components.mjs';

const epoch=Date.UTC(2026,1,1,12),id='3000000123',owner='sat:'+id,observer={id:'site',label:'Site',latitude:10,longitude:30};
const segments=[
  {type:'coast',seconds:350,attitude:'lvlh'},
  {type:'coast',seconds:4000,attitude:'inertial'},
  {type:'finite',seconds:20,thrustN:4,direction:[0,1,0],attitude:'solar'},
];
const vehicle=(items=segments,opts={})=>createVehicle({name:'Platform',epoch,id,kind:'ideal',perigeeKm:600,
  inclination:50,sequence:{massKg:100,propellantKg:4,ispSeconds:300,segments:items},...opts},library);
const vector=({x,y,z})=>new Vector3(x,y,z);
const world=({x,y,z})=>new Vector3(x,z,-y);
const near=(a,b,tol=1e-11)=>assert.ok(a.distanceTo(b)<tol,a.toArray()+' vs '+b.toArray());
const inertial=(v,t)=>new Vector3(...dateAxes(t).map(axis=>new Vector3(...axis).dot(new Vector3(...v))));
test('LVLH, inertial entry hold, Sun command and fallback are deterministic in either playback order',()=>{
  const track=satelliteRecord(vehicle(),library);
  const attitude=t=>track.mission.at(epoch+t).attitude;
  assert.deepEqual([0,349999,350000,4349999,4350000,4369999,4370000].map(attitude),
    ['lvlh','lvlh','inertial','inertial','solar','solar','lvlh']);
  const t=epoch+3900000,entry=epoch+350000;
  const hold=track.mission.pointingAt(t),atStart=track.mission.pointingAt(entry);
  near(new Vector3(...atStart.primary),vector(stateAt(track,entry,library).position).normalize().negate());
  for(const k of ['primary','reference'])near(inertial(hold[k],t),inertial(atStart[k],entry));
  assert.deepEqual(track.mission.pointingAt(t),hold);
  const sunTime=epoch+4360000,solar=track.mission.pointingAt(sunTime);
  const direction=vector(geometricSun(sunTime)).sub(vector(stateAt(track,sunTime,library).position)).normalize();
  near(new Vector3(...solar.primary),direction,1e-9);
  assert.ok(Math.abs(direction.dot(new Vector3(...solar.reference)))<1e-9);
  assert.throws(()=>vehicle([{...segments[0],attitude:'sideways'}]),/valid mission attitude/);
  assert.throws(()=>vehicle([{type:'circularize',attitude:'solar'}]),/no duration/);
});
test('commands persist, agree with Workbench and mounted sensor axes, and leave drag and RIC thrust unchanged',()=>{
  const opts={propagator:'advanced',forces:{gravity:4,drag:true,dut1Seconds:.08,xpArcsec:.5,ypArcsec:-.4}};
  const record=vehicle(segments,opts),track=satelliteRecord(record,library);
  const nominal=satelliteRecord(vehicle(segments.map(({attitude,...row})=>row),opts),library);
  const project=createScenario({records:[record],targets:[observer],start:epoch,end:epoch+7200000});
  const copy=importScenario(exportScenario(project,{includePrivate:true}));
  assert.deepEqual(copy.records[0][16].sequence,record[16].sequence);
  const {id:sensor,lab}=attachDevice(copy,{parent:owner,target:'point:site',name:'Survey camera',kind:'sensor',command:'@mission'});
  const p={...copy,lab},graph=buildGraph(p);
  const command=deviceOptions(graph,sensor).command;
  const fields=fieldsFor(graph,owner);
  assert.equal(fields.find(f=>f.node.op==='missionPointing').node.id,command);
  assert.equal(fields.find(f=>f.node.op==='missionReference').node.type,'vector');
  const e=createEvaluator({project:p,objects:graph.objects,library});
  const fixed=(axis,t)=>temeToEarthFixed({position:new Vector3(...axis)},t,record[16].forces,library).position;
  for(const ms of [200000,350000,4000000,4360000,4370000,4400000]){
    const time=epoch+ms;
    assert.deepEqual(stateAt(track,time,library),stateAt(nominal,time,library));
    const pointing=e.at(command,time),reference=e.at(sensor+'-guide',time);
    near(new Vector3(...e.at(sensor+'-axis',time)),new Vector3(...pointing));
    near(new Vector3(...e.at(sensor+'-horizontal',time)),new Vector3(...reference));
    const ride=rideState(track,observer,time,library,null,()=>({x:1,y:0,z:0}));
    near(vector(ride.guidance.primary),vector(fixed(pointing,time)));
    near(vector(ride.guidance.reference),vector(fixed(reference,time)));
    const frame=localFrame(world(ride.position),world(ride.track));
    const guided=localFrame(world(ride.guidance.primary).negate(),world(ride.guidance.reference));
    const control=attitudeController();
    const orientation=control.update(frame,new Vector3(1,0,0),0,'starlink',100,time,guided);
    near(new Vector3(0,0,1).applyQuaternion(orientation),world(ride.guidance.primary));
    control.reset();control.setMode('lvlh');
    const override=control.update(frame,new Vector3(1,0,0),0,'starlink',200,time,guided);
    near(new Vector3(0,0,1).applyQuaternion(override),frame.radial.clone().negate());
  }
});
