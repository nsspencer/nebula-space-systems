import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {locationAt,normalizeGeometry,regionMargin,volumeAt,geoAnchor} from '../public/geography.mjs';
import {createScenario,exportScenario,importScenario,validateScenario} from '../public/scenarios.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {createEvaluator} from '../public/components.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {attachDevice} from '../public/studio-devices.mjs';
import {createReport,exportReport,importReport} from '../public/reports.mjs';

const start=Date.UTC(2026,2,20,12),end=start+1200000,mid=start+600000;
const w=Math.sqrt(398600.4418/(6378.137+600)**3);
const ra=(lib.gstime(mid/86400000+2440587.5)-w*600)*180/Math.PI;
const sat=createVehicle({id:'3000000031',name:'Mapper',kind:'ideal',epoch:start,perigeeKm:600,inclination:0,anomaly:0,raan:(ra+360)%360},lib);
const base=[[-1,-1],[1,-1],[1,1],[-1,1]];
const make=(id,kind,vertices,limits)=>{
  const geometry=normalizeGeometry({kind,vertices,limits});
  return {id,label:id,geometry,...geoAnchor(geometry)};
};
const route=make('ship','route',[[-4,0,0,start+100000],[4,0,0,end-100000]]);
const area=make('bay','area',base);
const env={source:'Weather sensor',start:mid-50000,end:mid+50000,cloudPct:70,terrainKm:0};
const from='point:ship',to='sat:'+sat[0],region='point:bay';
function design(){
  const nodes=[
    {id:'seen',op:'access',type:'condition',refs:{from,to},params:{mask:5}},
    {id:'inside',op:'inRegion',type:'condition',refs:{region,object:from}},
    {id:'weather',op:'cloudPct',type:'scalar',refs:{from}},
    {id:'ground',op:'terrainKm',type:'scalar',refs:{from}},
    {id:'longitude',op:'locationLongitude',type:'scalar',refs:{from}},
    {id:'rr',op:'rangeRate',type:'scalar',refs:{from,to}},
    {id:'distance',op:'range',type:'scalar',refs:{from,to}}
  ].map(n=>({...n,name:n.id}));
  const p=createScenario({start,end,records:[sat],targets:[{...route,environment:env},area],lab:{nodes},
    coverageDefinitions:[{id:'survey',targetIds:['ship'],settings:{mask:5,grid:{regionId:'bay',spacing:1,mode:'refined'}}}]});
  const device=attachDevice(p,{parent:to,target:from,name:'Tracker',kind:'sensor',law:'target',halfCone:1,shape:'circle'});
  p.lab=device.lab;p.coverageDefinitions[0].settings.sensorId=device.id;
  return validateScenario(p);
}
test('dateline, true zero height, time-varying volumes and unavailable samples',()=>{
  const trip=make('crossing','route',[[179,0,0,0],[-179,0,2,1000]]);
  const meridian=locationAt(trip,500);
  assert.equal(Math.abs(meridian.longitude),180);
  assert.equal(meridian.heightKm,1);
  assert.equal(locationAt(trip,-1),null);
  assert.throws(()=>make('bad','route',[[1,2,0,0],[3,4,0,0]]),/increasing/);
  const area=make('zone','volume',[[178,-1],[-178,-1],[-178,1],[178,1]],[[0,0,1],[1000,0,5]]);
  assert.equal(volumeAt(area.geometry,-1),null);
  assert.equal(regionMargin(area.geometry,meridian,500),1);
  assert.equal(regionMargin(area.geometry,{...meridian,heightKm:5},500),-2);
  assert.ok(regionMargin(area.geometry,{...meridian,longitude:0},500)<0);
  const line=make('edge','line',[[-1,0],[1,0]]);
  assert.ok(Math.abs(regionMargin(line.geometry,{latitude:1,longitude:0},0)+111.19493)<.0001);
});
test('same route drives access, camera, reports and named region grid and is not extrapolated beyond validity',()=>{
  const p=importScenario(exportScenario(design(),{includePrivate:true}));
  const graph=buildGraph(p),e=createEvaluator({project:p,objects:graph.objects,library:lib});
  assert.equal(e.at('longitude',start),null);
  assert.ok(Math.abs(e.at('longitude',mid))<1e-8);
  assert.equal(e.at('inside',mid),true);
  assert.equal(e.at('inside',mid-200000),false);
  assert.equal(e.at('weather',mid),70);
  assert.equal(e.at('weather',mid+50000),null);
  assert.equal(e.at('ground',mid),0);
  const t=mid-150000;
  assert.ok(Math.abs(e.at('rr',t)-(e.at('distance',t+500)-e.at('distance',t-500)))<1e-4);
  const input=coverageInputs(p),r=computeCoverage(input,lib);
  assert.equal(r.cells.length,4);
  const intervals=e.intervalSets('seen',10).yes;
  assert.equal(intervals.length,1);
  assert.equal(r.targets[0].intervals.length,1);
  for(const edge of ['start','end'])assert.ok(Math.abs(intervals[0][edge]-r.targets[0].intervals[0][edge])<=2);
  const report=importReport(exportReport(createReport('Pass',input,r,p.coverageDefinitions[0]),{includePrivate:true}));
  assert.equal(report.inputs.regionTarget.id,'bay');
  assert.equal(report.result.targets[0].geometry.kind,'route');
  assert.ok(r.warnings.some(v=>v.includes('missing route')));
  assert.ok(graph.inputs.get('coverage:survey').includes(region));
  p.targets[1].geometry.vertices[0][0]=-2;
  assert.equal(coverageInputs(p).grid.polygon[0][0],-2);
});
test('body-centered orbit closes in a period, translates into geocentric axes and resolves in a reusable moving basis',()=>{
  const p=design();
  p.end=start+14400000;p.epoch=start;
  const fields=[
    ['bodyCenter','centralPosition',{},{}],
    ['orbiter','centralOrbit',{},{}],
    ['absolute','centralOrbit',{},{origin:'earth'}],
    ['sunward','position',{object:'sun'},{}],
    ['frame','namedFrame',{primary:'orbiter',reference:'sunward'},{}],
    ['x','frameDirection',{basis:'frame'},{axis:'x'}],
    ['y','frameDirection',{basis:'frame'},{axis:'y'}],
    ['height','frameProjection',{basis:'frame',vector:'orbiter'},{axis:'z'}],
    ['side','frameProjection',{basis:'frame',vector:'orbiter'},{axis:'x'}],
    ['planet','centralPosition',{},{center:'Mars'}],
  ];
  for(const [id,op,refs,params] of fields)p.lab.nodes.push({id,op,name:id,refs,params,type:['height','side'].includes(id)?'scalar':'vector'});
  const graph=buildGraph(p);
  const e=createEvaluator({project:p,objects:graph.objects,library:lib,astronomy});
  const period=2*Math.PI*Math.sqrt(2000**3/4902.80058);
  for(const t of [start,mid,start+period*1e3]){
    const origin=e.at('bodyCenter',t),relative=e.at('orbiter',t),absolute=e.at('absolute',t);
    assert.ok(Math.hypot(...origin)>300000);
    assert.ok(Math.hypot(...e.at('planet',t))>1e7);
    assert.ok(Math.hypot(...absolute.map((x,i)=>x-origin[i]-relative[i]))<1e-8);
    assert.ok(Math.abs(e.at('height',t)-2000)<1e-7);
    assert.ok(Math.abs(e.at('side',t))<1e-7);
    assert.ok(Math.abs(e.at('x',t).reduce((s,x,i)=>s+x*e.at('y',t)[i],0))<1e-12);
  }
  // TEME-of-date rotates slightly over the inertial orbital period.
  const a=e.at('orbiter',start),b=e.at('orbiter',start+period*1e3);
  assert.ok(Math.hypot(...a.map((x,i)=>x-b[i]))<.01);
});
