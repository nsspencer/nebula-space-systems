import test from 'node:test';
import assert from 'node:assert/strict';
import * as hooks from 'node:module';
import * as lib from 'satellite.js';
import {parseAttitude,createAttitudePath,attitudePhase,attitudeTable,axesQuaternion,quaternionAxes} from '../public/attitude-history.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {attachDevice,deviceOptions} from '../public/studio-devices.mjs';
import {newEngine,buildGraph} from '../public/lab-engine.mjs';
import {createEvaluator} from '../public/components.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage,coverageDiagnostics} from '../public/coverage.mjs';
import {angle} from '../public/component-math.mjs';
import {createReport,importReport,exportReport} from '../public/reports.mjs';

const start=Date.UTC(2026,2,20,12),end=start+240000,point='point:site';
const ra=lib.gstime(start/86400000+2440587.5)*180/Math.PI;
const record=createVehicle({id:'3000000001',name:'Sentinel',epoch:start,perigeeKm:600,kind:'ideal',inclination:0,anomaly:0,raan:ra},lib);
const bus='sat:'+record[0];
const close=(a,b,eps=1e-8)=>assert.ok(Math.abs(a-b)<eps,a+' ≠ '+b);
function scenario(attitude,law='nadir'){
  const p=createScenario({start,end,records:[record],targets:[{id:'site',label:'Equator',longitude:0,latitude:0}],
    coverageDefinitions:[{id:'survey'}]});
  const {id,lab}=attachDevice(p,{parent:bus,target:point,name:'Slew camera',kind:'sensor',law,halfCone:50,attitude});
  p.lab=lab;
  p.coverageDefinitions[0].settings.sensorId=id;
  const g=buildGraph(p);
  const e=createEvaluator({project:p,library:lib,objects:g.objects});
  return {p,id,g,e};
}

test('analytic 90° rest-to-rest slew obeys both kinematic limits and waits continuously after lock',()=>{
  const q=[0,Math.SQRT1_2,0,Math.SQRT1_2],params={mode:'law',initial:'nadir',rateDegS:4,acceleration:1,
    toleranceDeg:.1,stepSeconds:.5,settleSeconds:5};
  const path=createAttitudePath({start:0,end:60000,params,initial:()=>[0,0,0,1],command:()=>({q,hinge:0})});
  // 4 s acceleration, 18.5 s coast, 4 s braking. Error reaches 0.1°
  // sqrt(0.2) seconds before the final rest point.
  const last=path.at(60000);
  close(last.error,0);
  assert.equal(last.settledSince,Math.ceil(26500-1000*Math.sqrt(.2)));
  close(path.at(26500).rate,0);
  close(path.at(12000).error,50);
  let previous=0;
  for(let t=0;t<=30000;t+=125){
    const v=path.at(t);
    assert.ok(v.rate<=4+1e-8&&Math.abs(v.rate-previous)<=.125+1e-8);
    previous=v.rate;
  }
  const lock=last.settledSince+5000;
  for(const [t,status] of [[12000,'slew'],[lock-1,'settle'],[lock,'ready']]){
    const sample=path.at(t);
    assert.equal(attitudePhase(sample,sample.axes[2],[1,0,0],null,t,params),status);
  }
});

test('playback uses shortest arcs, strictly increasing timestamps, scalar-last quaternions and bounded availability',()=>{
  const table=attitudeTable('seconds,qx,qy,qz,qw,hinge_deg\n0,0,0,0,1,0\n10,0,-0.70710678,0,-0.70710678,20',start);
  assert.equal(table.at(start-1),null);assert.equal(table.at(start+10001),null);
  const sample=table.at(start+5000);
  close(sample.rate,9);close(sample.hinge,10);
  close(angle(quaternionAxes(sample.q)[2],[1,0,1]),0);
  assert.throws(()=>parseAttitude('0,0,0,0,1\n0,0,0,0,1'),/increasing/);
  assert.throws(()=>parseAttitude('0,0,0,0,0\n1,0,0,0,1'),/unit quaternion/);
  assert.throws(()=>parseAttitude('0,0,0,0,1\n2026-12-10T00:00:00Z,0,0,0,1'),/increasing/);
  for(const q of [[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]])assert.deepEqual(axesQuaternion(quaternionAxes(q)),q);
});

test('settling can remove an entire observation and reports the cause in the timeline and all grids',()=>{
  const {p,id,e}=scenario({mode:'law',initial:'command',settleSeconds:300,stepSeconds:1});
  const result=computeCoverage(coverageInputs(p),lib),site=result.targets[0];
  assert.ok(site.stages.geometric>0);
  assert.equal(site.contactMs,0);
  assert.equal(coverageDiagnostics(site,result.settings,start+10000).rows[0].status,'Settling');
  assert.deepEqual(e.intervalSets(id+'-settle').yes,[{start,end}]);
  assert.deepEqual(e.intervalSets(id).yes,[]);
  const copy=importReport(exportReport(createReport('Timed camera',coverageInputs(p),result,p.coverageDefinitions[0]),{includePrivate:true}));
  assert.deepEqual(copy.result.targets[0],site);
  const settings=p.coverageDefinitions[0].settings;
  for(const mode of ['refined','sampled']){
    settings.grid={mode,spacing:1,polygon:[[-1,-1],[1,-1],[1,1],[-1,1]]};
    const {cells}=computeCoverage(coverageInputs(p),lib);
    assert.ok(cells.every(c=>c.contactMs===0&&c.stages.geometric>0));
  }
  const alternate=structuredClone(p);
  alternate.lab.nodes.find(n=>n.id===id+'-history').params.settleSeconds=30;
  const engine=newEngine(lib);
  assert.equal(engine.run(alternate,{id,mode:'intervals'}).yes[0].start,start+30000);
  assert.equal(computeCoverage(coverageInputs(alternate),lib).targets[0].firstAccess,start+30000);
});

test('Sun and nadir exclusions apply to actual mount axes and share the bus without duplicating the history',()=>{
  for(const [law,params,state] of [['sun',{sunKeepoutDeg:10},'sun'],['nadir',{earthKeepoutDeg:10},'earth']]){
    const {p,id,g,e}=scenario({mode:'law',initial:'command',settleSeconds:0,stepSeconds:1,...params},law);
    assert.equal(e.pointingStatus(id+'-ready',start),state);
    assert.equal(e.at(id+'-'+state,start+12000),true);
    assert.deepEqual(e.intervalSets(id).yes,[]);
    const copy=attachDevice(p,{...deviceOptions(g,id),id:undefined,name:'Side camera',tiltDeg:30,
      attitude:{mode:'shared',source:id+'-history'}});
    p.lab=copy.lab;
    p.coverageDefinitions[0].settings={assets:[{id},{id:copy.id}],countBy:'sensor'};
    const restored=importScenario(exportScenario(p,{includePrivate:true}));
    const c=createEvaluator({project:restored,library:lib,objects:buildGraph(restored).objects});
    assert.equal(c.pointingStatus(copy.id+'-ready',start+12000),'ready');
    close(angle(c.at(copy.id+'-axis',start+12000),c.at(id+'-axis',start+12000)),30);
    const input=coverageInputs(restored);
    assert.equal(input.sensor.nodes.filter(n=>n.op==='attitudePath').length,1);
    computeCoverage(input,lib);
  }
});

test('recorded motion, local hinge and missing data agree across Workbench, rendered beam and coverage',{
  skip:!hooks.registerHooks&&'Requires Node 22.15 browser import aliases'
},async()=>{
  const {e:reference}=scenario();
  const quat=axesQuaternion(reference.axes(bus,'LVLH',start));
  const csv='20,'+quat.join(',')+',0\n120,'+quat.join(',')+',30';
  const {p,id,g,e}=scenario({mode:'playback',csv,settleSeconds:10,stepSeconds:2});
  const sample=start+70000;
  assert.equal(e.at(id+'-axis',start),null);
  close(e.at(id+'-hinge',sample),15);
  close(angle(e.at(id+'-axis',sample),e.at(id+'-history',sample)),15);
  assert.deepEqual(e.intervalSets(id+'-missing').yes,[{start,end:start+20000},{start:start+120001,end}]);
  const result=computeCoverage(coverageInputs(p),lib);
  assert.equal(result.targets[0].firstAccess,start+30000);
  assert.equal(coverageDiagnostics(result.targets[0],result.settings,start).rows[0].status,'No attitude data');
  const aliases=new Map([['/assets/satellite.mjs','satellite.js'],['/assets/astronomy.mjs','astronomy-engine']]);
  const hook=hooks.registerHooks({resolve(key,context,next){return next(aliases.get(key)??key,context);}});
  const {instrumentLayer}=await import('../public/studio-instrument-layer.mjs').finally(()=>hook.deregister());
  const layer=instrumentLayer({project:p,graph:g,say:msg=>assert.fail(msg)},g.items.get(id));
  try{
    layer.update(start);assert.equal(layer.group.children[0].geometry.drawRange.count,0);
    layer.update(start+25000);assert.equal(layer.group.children[0].material.color.getHex(),0xff8068);
    layer.update(sample);
    const pose=layer.bodyCommand(record[0],sample);
    assert.ok(pose.realized);
    const geometry=layer.group.children[0].geometry,attr=geometry.getAttribute('position');
    const d=geometry.drawRange.count-1,ray=[attr.getX(d)-attr.getX(d-1),attr.getZ(d-1)-attr.getZ(d),attr.getY(d)-attr.getY(d-1)];
    close(angle(ray,[pose.primary.x,pose.primary.y,pose.primary.z]),15,1e-4);
  }finally{layer.dispose();}
});
