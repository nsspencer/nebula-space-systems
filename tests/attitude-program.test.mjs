import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import {satelliteRecord,busSolution,busPointing,busHistory,stateAt,geometricSun,solarIllumination} from '../public/astro.mjs';
import {angle,compose,dot,norm,cross} from '../public/component-math.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {createEvaluator} from '../public/components.mjs';
const start=Date.UTC(2026,2,21),id='3000000134';
const make=(p,opts={})=>createVehicle({kind:'ideal',name:'Survey',epoch:start,id,perigeeKm:500,inclination:50,
  attitudeProgram:{version:1,...p},...opts},library);
const orbit=(p,opts)=>satelliteRecord(make(p,opts),library);
const check=(x,y,tol=1e-9)=>assert.ok(Math.abs(x-y)<=tol,x+' vs '+y);
const near=(a,b)=>check(angle(a,b),0,1e-7);
test('arbitrary body axes and RA/Dec are mapped without changing handedness',()=>{
  const body=[2,-1,1],secondary=[1,1,-1];
  const o=orbit({rules:[{kind:'radec',frame:'TEME',ra:90,dec:-30,body,secondary}]});
  const s=busSolution(o,start,library);
  near(compose(s.realized.axes,body),[0,Math.sqrt(3),-1]);
  near(compose(s.realized.axes,secondary),[-1,0,0]);
  for(const r of [s.commanded,s.realized,s.estimated]){
    check(Math.hypot(...r.q),1,1e-10);
    const [x,y,z]=r.axes;
    for(const v of r.axes)check(norm(v),1,1e-10);
    near(cross(x,y),z);check(dot(x,y),0,1e-10);
  }
  assert.throws(()=>make({rules:[{kind:'fixed',body,secondary:body}]}),/parallel/);
  assert.throws(()=>make({rules:[{kind:'spin',start:5,stop:2}]}),/End must/);
});
test('unsorted overlapping rules, fractional cut, spin and deterministic limited replay',()=>{
  const rules=[{kind:'spin',frame:'TEME',spin:45,start:1.7,priority:2},{kind:'fixed',frame:'TEME',roll:90,start:1.25},{kind:'fixed',frame:'TEME',stop:1.25}];
  const o=orbit({rules},{busRateDegS:5,busStepSeconds:1});
  const at=ms=>busSolution(o,start+ms,library);
  const last=at(4000);
  near(at(1250).commanded.axes[0],[0,1,0]);near(at(1250).realized.axes[0],[1,0,0]);
  check(at(1700).error,2.25);near(at(3700).commanded.axes[0],[0,1,0]);
  assert.deepEqual(at(4000),last);
});
test('eclipse override follows spacecraft illumination through a full orbit',()=>{
  const o=orbit({rules:[{name:'Night',kind:'fixed',light:'eclipse',priority:1},{name:'Day',kind:'align',align:'sun',constrain:'velocity'}]});
  const modes=new Set();
  for(let t=start;t<start+6000000;t+=10000){
    const s=busSolution(o,t,library),light=solarIllumination(stateAt(o,t,library).position,geometricSun(t)).light;
    assert.equal(s.mode,light==='eclipse'?'Night':'Day');modes.add(s.mode);
  }
  assert.equal(modes.size,2);
});
test('independent command, realized and estimated arcs survive private export and drive Workbench',()=>{
  const actualCsv='0,0,0,0,1\n10,0,1,0,0',record=make({rules:[{kind:'fixed',frame:'TEME'}],actualCsv,bias:[3,0,0]});
  const nodes=['missionPointing','commandedPointing','estimatedPointing','estimateError','busError'].map(op=>
    makeNode('probe-'+op,op,{name:op,refs:{satellite:'sat:'+id}}));
  const project=createScenario({records:[record],start,end:start+60000,lab:{nodes}});
  const copy=importScenario(exportScenario(project,{includePrivate:true}));
  assert.equal(copy.records[0][16].attitudeProgram.actualCsv,actualCsv);
  assert.ok(!exportScenario(project).includes('actualCsv'));
  const graph=buildGraph(copy),e=createEvaluator({project:copy,objects:graph.objects,library});
  const read=(op,s=5)=>e.at('probe-'+op,start+s*1000);
  near(read('missionPointing'),[1,0,0]);near(read('commandedPointing'),[0,0,1]);
  check(angle(read('missionPointing'),read('estimatedPointing')),3);
  check(read('estimateError'),3);check(read('busError'),90);
  assert.equal(read('missionPointing',11),null);near(read('commandedPointing',11),[0,0,1]);
  assert.equal(busPointing(satelliteRecord(record,library),start+11000,library),null);
});

test('reciprocal inter-satellite tracking uses isolated ephemerides, with no recursive program snapshot',()=>{
  const b='3000000135';
  const rule=peer=>({rules:[{kind:'target',target:'sat:'+peer,constrain:'normal',access:'always'}]});
  const aRec=make(rule(b)),bRec=make(rule(id),{id:b,name:'Relay',inclination:60,raan:45});
  const project=createScenario({start,end:start+360000,records:[aRec,bRec]});
  const [a,c]=project.records.map(rec=>satelliteRecord(rec,library));
  assert.ok(!a.custom.attitudeBindings['sat:'+b][16].attitudeProgram);
  for(const t of [start+120000,start,start+300000]){
    const p=stateAt(a,t,library).position,q=stateAt(c,t,library).position;
    const v=[q.x-p.x,q.y-p.y,q.z-p.z];
    near(busSolution(a,t,library).realized.axes[2],v);
    near(busSolution(c,t,library).realized.axes[2],v.map(x=>-x));
  }
  assert.throws(()=>createScenario({start,records:[aRec]}),/Missing or self/);
});
test('visible targets preempt lower priority and route edits rebind in exported and reimported scenarios',()=>{
  const record=make({rules:[{kind:'target',target:'point:route',priority:9},{kind:'fixed',name:'Fallback'}]});
  const o=satelliteRecord(record,library);
  const {latitude,longitude}=library.eciToGeodetic(stateAt(o,start,library).position,library.gstime(new Date(start)));
  const lat=latitude*180/Math.PI,lon=longitude*180/Math.PI;
  const point={id:'route',label:'Ship',latitude:lat,longitude:lon,geometry:{kind:'route',vertices:[[lon,lat,0,start],[lon+.01,lat,0,start+60000]]}};
  const project=createScenario({records:[record],targets:[point],start,end:start+120000});
  const initial=satelliteRecord(project.records[0],library);
  assert.equal(busSolution(initial,start,library).mode,'point:route');
  assert.equal(busSolution(initial,start+70000,library).mode,'Fallback');
  const moved=structuredClone(project);
  for(const row of moved.targets[0].geometry.vertices)row[0]+=lon<0?180:-180;
  const copy=importScenario(exportScenario(moved,{includePrivate:true}));
  assert.equal(busSolution(satelliteRecord(copy.records[0],library),start,library).mode,'Fallback');
  assert.equal(busSolution(initial,start,library).mode,'point:route');
  assert.ok(!exportScenario(project).includes('attitudeBindings'));
});

test('eclipse entry cannot trigger a slew before shadow even with a coarse integration step',()=>{
  const rules=[{kind:'fixed',frame:'TEME',roll:90,light:'eclipse',priority:2},{kind:'fixed',frame:'TEME'}];
  const o=orbit({rules},{busRateDegS:1,busStepSeconds:13});
  const night=t=>solarIllumination(stateAt(o,t,library).position,geometricSun(t)).light==='eclipse';
  let hi=start+1000;
  while(hi<start+6000000&&(!night(hi)||night(hi-1000)))hi+=1000;
  assert.ok(hi<start+6000000);
  let lo=hi-1000;
  while(hi-lo>1){const mid=Math.floor((lo+hi)/2);if(night(mid))hi=mid;else lo=mid;}
  const before=busSolution(o,lo,library),after=busSolution(o,hi+1000,library);
  check(before.error,0,1e-8);check(after.error,89,.002);
});

test('history streaming preserves quaternion sign, exact final time and missing data',()=>{
  const r=make({rules:[{kind:'spin',frame:'TEME',spin:120}]});
  for(const history of ['commanded','realized','estimated']){
    const list=[...busHistory(r,library,{start,end:start+5400,stepMs:1000,history})];
    assert.equal(list.length,7);assert.equal(list.at(-1)[0],start+5400);
    for(let i=1;i<list.length;i++)assert.ok(list[i].slice(1).reduce((s,v,j)=>s+v*list[i-1][j+1],0)>0);
  }
  const partial=make({estimateCsv:'0,0,0,0,1\n1,0,0,0,1'});
  assert.throws(()=>[...busHistory(partial,library,{start,end:start+1100,stepMs:1000,history:'estimated'})],/continuous valid arc/);
});
