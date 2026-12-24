import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {applyActions,validateCommands,createScenario} from '../analysis.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {createEvaluator} from '../public/components.mjs';
import {deviceOptions} from '../public/studio-devices.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {geometrySettings} from '../public/workspace-view.mjs';
import {devicePrimitives} from '../public/studio-settings.mjs';

const doc=JSON.parse(readFileSync(new URL('../examples/conditional-pointing.commands.json',import.meta.url)));
const [{id:sat,spec:orbit},{id:site,spec:dc},{spec:camera}]=doc.commands;
const start=orbit.epoch,end=start+1200000,deg=Math.PI/180;
const apply=(p,...commands)=>applyActions(p,{version:1,commands},lib).project;
const mission=()=>apply(createScenario({start,end,epoch:start}),...doc.commands);
const evaluate=p=>createEvaluator({project:p,objects:buildGraph(p).objects,library:lib});
const change=settings=>({action:'editProperties',id:'camera',patch:{settings}});
const component=(id,op,params,refs={})=>({action:'insert',kind:'component',id,spec:{name:id,op,params,refs}});
const close=(x,y,tol=1e-6)=>assert.ok(Math.abs(x-y)<=tol,x+' vs '+y);
const unit=v=>v.map(x=>x/Math.hypot(...v));
const delta=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));

// Independent circular two-body position + satellite.js geodetic look angle.
// This calculation does not use Studio's propagator, event finder or mount.
function elevation(ms){
  const r=6378.137+orbit.perigeeKm,h=orbit.raan*deg,i=orbit.inclination*deg;
  const u=orbit.anomaly*deg+Math.sqrt(398600.4418/r**3)*ms/1000;
  const a=r*Math.cos(u),b=r*Math.cos(i)*Math.sin(u);
  const eci={x:a*Math.cos(h)-b*Math.sin(h),y:a*Math.sin(h)+b*Math.cos(h),z:r*Math.sin(u)*Math.sin(i)};
  const ecf=lib.eciToEcf(eci,lib.gstime((start+ms)/86400000+2440587.5));
  return lib.ecfToLookAngles({latitude:dc.latitude*deg,longitude:dc.longitude*deg,height:0},ecf).elevation/deg;
}
function crossing(lo,hi,rising){
  while(hi-lo>1){
    const m=Math.floor((lo+hi)/2);
    if((elevation(m)>=camera.mask)===rising)hi=m;else lo=m;
  }
  return start+hi;
}
test('DC pass matches independent geometry and a continuous, causal body-relative slew',()=>{
  const p=mission(),e=evaluate(p);
  const entry=crossing(0,600000,true),exit=crossing(600000,1200000,false);
  const service=e.intervals('camera',start,end,5);
  assert.deepEqual(e.intervals('camera-visible',start,end,5),[{start:entry,end:exit}]);
  assert.deepEqual(service,[{start:start+291692,end:exit}]);
  assert.equal(e.at('camera-rule',entry-1),0);
  assert.equal(e.at('camera-rule',entry),1);
  assert.equal(e.at('camera-rule',exit-1),1);
  assert.equal(e.at('camera-rule',exit),0);
  close(e.at('camera-mount-rate',entry),0);
  close(e.at('camera-mount-rate',entry+1),.001);
  for(const t of [entry,exit]){
    assert.ok(e.at('camera-command-error',t)>60);
    assert.ok(delta(e.at('camera-axis',t),e.at('camera-axis',t-1))<.00001);
    assert.equal(e.at('camera',t),false);
  }
  for(const dt of [0,269778,600000,915000]){
    const t=start+dt,pos=e.at(sat,t),target=e.at(site,t);
    const expected=unit(pos.map((x,i)=>(dt===600000?target[i]:0)-x));
    assert.ok(delta(expected,e.at('camera-axis',t))<.00001);
  }
  let prior=0,peak=0,accel=0;
  for(let dt=0;dt<1200000;dt+=500){
    const t=start+dt,rate=e.at('camera-mount-rate',t),a=e.at('camera-mount-acceleration',t);
    assert.equal(e.at('camera-rule',t),Number(elevation(dt)>=camera.mask));
    assert.ok(rate>=0&&a>=0&&Math.abs(rate-prior)<=.500001);
    peak=Math.max(peak,rate);accel=Math.max(accel,a);prior=rate;
  }
  close(peak,3);close(accel,1);
  const finer=evaluate(apply(p,change({stepSeconds:.125})));
  close(finer.intervals('camera',start,end,5)[0].start,service[0].start,30);
});
test('saved camera, beam, report, and area coverage use the same realized direction',()=>{
  const p=importScenario(readFileSync(new URL('../examples/conditional-pointing.scenario.json',import.meta.url),'utf8'));
  assert.deepEqual(p.workspace.desk.lanes,['camera-visible','camera']);
  assert.equal(p.workspace.views[0].display.geometry[0].origin,'camera');
  assert.deepEqual(p.lab.nodes,mission().lab.nodes);
  p.coverageDefinitions=[{id:'area',assetIds:[p.records[0][0]],settings:{sensorId:'camera',mask:5,stepSeconds:5}}];
  const copy=importScenario(exportScenario(p,{includePrivate:true}));
  const g=buildGraph(copy),e=evaluate(copy);
  assert.deepEqual(deviceOptions(g,'camera').pointingRules,camera.pointingRules);
  const report=newEngine(lib).run(copy,{id:'steering',block:{offset:288,count:6}});
  const yes=report.series.find(c=>c.id==='camera');
  assert.deepEqual(yes.values,[0,0,0,0,1,1]);
  assert.deepEqual(computeCoverage(coverageInputs(copy),lib).targets[0].intervals,yes.intervals);
  for(const dt of [0,275000,600000,900000])for(const map of [false,true]){
    const t=start+dt,info={};
    devicePrimitives(geometrySettings({kind:'device',origin:'camera'}),e,t,g,map,info);
    assert.equal(info.rule,e.at('camera-rule',t));
    assert.equal(info.law,info.rule?'target':'nadir');
    close(info.targetOffsetDeg,e.at('camera-angle',t));
    assert.equal(info.inside,e.at('camera-cone',t));
  }
});
test('a higher-priority, sub-step Workbench window switches to a vector without resetting speed',()=>{
  const rules=[{when:'cal',command:'down'},...camera.pointingRules];
  const p=apply(mission(),component('cal','window',{startSeconds:400.12,endSeconds:400.32}),
    component('down','axis',{frame:'LVLH',axis:'z'},{object:sat}),
    change({pointingRules:rules,stepSeconds:2,availability:'cal'}));
  const g=buildGraph(p),e=evaluate(p);
  assert.ok(g.walk('camera').has('down'));
  assert.deepEqual(deviceOptions(g,'camera').pointingRules,rules);
  for(const [dt,value] of [[0,0],[400119,2],[400120,1],[400319,1],[400320,2],[600000,2]]){
    assert.equal(e.at('camera-rule',start+dt),value);
  }
  const gate=start+400120;
  close(delta(e.at('camera-setpoint',gate),e.at('down',gate)),0);
  assert.ok(e.at('camera-mount-rate',gate+200)>e.at('camera-mount-rate',gate)+.18);
  close(e.at('camera-mount-rate',gate+201),e.at('camera-mount-rate',gate+199),.002);
  assert.equal(e.at('camera',start+600000),false);
  assert.ok(e.at('camera-command-error',start+600000)<.01);
  const edited=apply(p,change({rateDegS:2}));
  assert.deepEqual(deviceOptions(buildGraph(edited),'camera').pointingRules,rules);
});
test('the steering gate honors a local horizon and does not mistake missing telemetry for false',()=>{
  const p=apply(mission(),change({horizon:'0,30\n180,30'})),e=evaluate(p);
  assert.equal(e.at('camera-visible',start+300000),true);
  assert.equal(e.at('camera-rule',start+300000),0);
  assert.equal(e.at('camera-rule',start+600000),1);
  assert.deepEqual(deviceOptions(buildGraph(p),'camera').pointingRules,camera.pointingRules);
  const q=apply(p,component('samples','measurements',{unit:'1',csv:new Date(start+600000).toISOString()+',1'}),
    component('enabled','threshold',{relation:'gte',threshold:.5},{value:'samples'}),
    change({pointingRules:[{when:'enabled',law:'sun'}]}));
  const measured=evaluate(q);
  assert.equal(measured.at('camera-rule',start),null);
  assert.equal(measured.at('camera-setpoint',start),null);
  assert.equal(measured.at('camera-rule',start+600000),1);
});
test('an articulated mount slews toward the same conditional setpoint with bounded acceleration',()=>{
  const p=apply(mission(),change({mountModel:'joints'})),e=evaluate(p);
  for(const dt of [269000,272000,273000,280000]){
    const t=start+dt;
    assert.equal(e.at('camera-rule',t),Number(dt>269779));
    assert.ok(e.at('camera-mount-rate',t)<=3.000001);
    assert.ok(e.at('camera-mount-acceleration',t)<=1.000001);
    close(e.at('camera-mount-acceleration',t),e.at('camera-joint-Acceleration',t));
  }
  assert.ok(e.at('camera-command-error',start+272000)>60);
  assert.ok(e.at('camera-mount-rate',start+272000)>0);
});
test('invalid, ambiguous, duplicate and self-referential directions fail closed',()=>{
  const p=mission();
  for(const rule of [{when:'@visible'},{when:'@visible',command:'down',law:'nadir'}]){
    const copy=structuredClone(doc);copy.commands[2].spec.pointingRules=[rule];
    assert.match(validateCommands(copy)[0].path,/pointingRules/);
  }
  for(const pointingRules of [[{when:'camera',law:'sun'}],[{when:'camera-visible',law:'target'}],
    [{when:'@visible',command:'camera-axis'}],[{when:'@visible',law:'zenith'}],
    [{when:'missing',law:'target'}],[...camera.pointingRules,...camera.pointingRules]])
    assert.throws(()=>apply(p,change({pointingRules})),/pointing rule/i);
});
