import test from 'node:test';
import assert from 'node:assert/strict';
import * as modules from 'node:module';
import * as lib from 'satellite.js';
import { createScenario } from '../public/scenarios.mjs';
import { createVehicle } from '../public/vehicles.mjs';
import { attachDevice, deviceOptions } from '../public/studio-devices.mjs';
import { buildGraph, newEngine } from '../public/lab-engine.mjs';
import { defineChain } from '../public/studio-chains.mjs';
import { routeId } from '../public/chain-model.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage} from '../public/coverage.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {createReport,exportReport,importReport} from '../public/reports.mjs';
import {solveLabTrade,labTradeProject} from '../public/lab-trade.mjs';
import {tradeCases,tradeProject} from '../public/trades.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {beamEndpoint} from '../public/instrument-math.mjs';

const start=Date.UTC(2026,2,20,12),end=start+1200000,mid=start+600000;
const earth=6378.137,altitude=600,r=earth+altitude,deg=Math.PI/180;
const w=Math.sqrt(398600.4418/r**3),spin=7.2921158553e-5;
const ra=(lib.gstime(mid/86400000+2440587.5)-w*600)/deg;
const observer='point:site',asset='sat:3000000001',relay='sat:3000000002';

function scenario(){
  const records=[asset,relay].map((name,i)=>createVehicle({id:name.slice(4),name:'Survey '+(i+1),kind:'ideal',epoch:start,perigeeKm:altitude,
    inclination:0,anomaly:i*12,raan:(ra+360)%360},lib));
  const targets=[{id:'site',label:'Equator',latitude:0,longitude:0},{id:'east',label:'East',latitude:0,longitude:2}];
  const p=createScenario({start,end,targets,records,coverageDefinitions:[{id:'area',assetIds:[records[0][0]],settings:{mask:10}}]});
  const sensor=attachDevice(p,{parent:asset,target:observer,kind:'sensor',name:'Survey camera',law:'nadir',shape:'ellipse',halfCone:16,halfHeight:8});
  p.lab=sensor.lab;
  const opts={component:sensor.id,coverageId:'area',pointId:observer,assetId:asset,assets:'single',space:'mean',constraints:'inherit',stepSeconds:5};
  p.lab.grids.push({...opts,id:'duration',name:'Dwell',stat:'duration'},{...opts,id:'instant',name:'Visible',stat:'instant'});
  p.lab.reports.push({id:'trace',name:'Visibility history',channels:[sensor.id,sensor.id+'-angle'],stepSeconds:5});
  return {p,id:sensor.id};
}
function tilt(p,id,tiltDeg){
  p.lab=attachDevice(p,{...deviceOptions(buildGraph(p),id),tiltDeg}).lab;
}
// Independent equatorial solution. The sine rule gives the geocentric
// angle at each beam edge. The ground track moves east at w minus spin.
// This is valid on the near branch, inside the geometric horizon.
function crossing(beta,longitude=0){
  const offset=Math.asin(r/earth*Math.sin(beta*deg))-beta*deg;
  return mid+1000*(longitude*deg-offset)/(w-spin);
}
const close=(a,b,eps)=>assert.ok(Math.abs(a-b)<eps,a+' differs from '+b);

test('native sensor coverage follows the exact Workbench beam, saved report and shifted camera',()=>{
  const {p,id}=scenario();
  p.coverageDefinitions[0].settings.sensorId=id;
  for(const shift of [0,24]){
    if(shift)tilt(p,id,shift);
    const reopened=importScenario(exportScenario(p,{includePrivate:true}));
    const input=coverageInputs(reopened),result=computeCoverage(input,lib);
    const frozen=importReport(exportReport(createReport('Sensor',input,result,p.coverageDefinitions[0]),{includePrivate:true}));
    assert.equal(frozen.result.meanCoveragePct,result.meanCoveragePct);
    assert.ok(buildGraph(reopened).walk('coverage:area').has(id+'-cone'));
    const windows=newEngine(lib).run(reopened,{id,mode:'intervals',stepSeconds:5}).yes;
    assert.deepEqual(result.targets[0].intervals,windows);
    for(const site of result.targets){
      close(site.intervals[0].start,crossing(shift+16,site.longitude),2);
      close(site.intervals[0].end,crossing(shift-16,site.longitude),2);
    }
  }
});

test('nadir rectangular imager uses along-track X and cross-track Y in both grid modes',()=>{
  const {p,id}=scenario();
  const settings=p.coverageDefinitions[0].settings;
  settings.sensorId=id;
  p.lab=attachDevice(p,{...deviceOptions(buildGraph(p),id),shape:'rectangle',halfCone:3,halfHeight:16}).lab;
  const precise=computeCoverage(coverageInputs(p),lib);
  close(precise.targets[0].contactMs,crossing(-3)-crossing(3),2);
  settings.grid={mode:'refined',spacing:1,polygon:[[-1,0],[1,0],[1,3],[-1,3]]};
  const result=computeCoverage(coverageInputs(p),lib);
  assert.equal(result.cells.length,6);
  assert.ok(result.cells.slice(0,4).every(c=>c.contactMs>0));
  assert.ok(result.cells.slice(4).every(c=>c.contactMs===0));
  settings.grid.mode='sampled';settings.stepSeconds=5;
  const sampled=computeCoverage(coverageInputs(p),lib);
  for(const [i,c] of sampled.cells.entries())close(c.contactMs,result.cells[i].contactMs,5000);
});

test('a scanner with no named ground point can image a polygon',()=>{
  const {p}=scenario();
  p.targets=[];p.targetIndex=-1;delete p.lab;
  const {lab,id}=attachDevice(p,{kind:'sensor',parent:asset,target:'earth',name:'Strip camera',law:'nadir',
    shape:'rectangle',halfCone:3,halfHeight:16});
  p.lab=lab;
  Object.assign(p.coverageDefinitions[0].settings,{sensorId:id,grid:{mode:'refined',spacing:1,polygon:[[-1,0],[1,0],[1,3],[-1,3]]}});
  const q=importScenario(exportScenario(p,{includePrivate:true}));
  const result=computeCoverage(coverageInputs(q),lib);
  assert.equal(result.targets.length,0);
  assert.deepEqual(result.cells.map(c=>c.contactMs>0),[true,true,true,true,false,false]);
});

test('a study changes the saved camera angle and recomputes native coverage',()=>{
  const {p,id}=scenario();
  p.coverageDefinitions[0].settings.sensorId=id;
  const source={dimensions:[{node:id+'-cone',key:'halfCone',values:[3,12,20]}],
    metrics:[{node:'coverage:area',stat:'meanCoveragePct',direction:'max'}]};
  const result=solveLabTrade(p,source,lib);
  assert.deepEqual(result.rows.map(r=>r.index),[2,1,0]);
  for(const r of result.rows){
    const updated=labTradeProject(p,source,r.index,lib);
    close(r.m0,computeCoverage(coverageInputs(updated),lib).meanCoveragePct,1e-6);
  }
});

test('mounted camera honors availability and range through legacy case promotion and replay',()=>{
  const {p,id}=scenario(),d=p.coverageDefinitions[0];
  d.settings.sensorId=id;d.sweep={parameter:'mask',values:[10,15]};
  d.window={start:start+300000,end:end-300000};
  p.lab.nodes.push(makeNode('exposure','window',{params:{startSeconds:598.5,endSeconds:601.5}}));
  p.lab=attachDevice(p,{...deviceOptions(buildGraph(p),id),availability:'exposure',maxRangeKm:605}).lab;
  const chosen=tradeCases(p,d,lib)[0],q=tradeProject(p,chosen);
  const original=computeCoverage(chosen.inputs,lib);
  assert.equal(q.start,start);
  assert.equal(q.coverageDefinitions[0].window.start,start+300000);
  assert.deepEqual(original.targets.map(t=>t.contactMs),[3000,0]);
  assert.deepEqual(computeCoverage(coverageInputs(q),lib).targets,original.targets);
  q.coverageDefinitions[0].sweep={parameter:'halfCone',values:[15,25]};
  assert.throws(()=>coverageInputs(q),/replace the selected sensor/);
});

test('one pointing edit changes visibility, report, dwell and instantaneous map consistently',()=>{
  const {p,id}=scenario(),engine=newEngine(lib);
  const results=[];
  for(const shift of [0,24]){
    if(shift)tilt(p,id,shift);
    const windows=engine.run(p,{id,mode:'intervals',stepSeconds:5}).yes;
    const series=engine.run(p,{id:'trace'}).series;
    const dwell=engine.run(p,{id:'duration'});
    const map=engine.run(p,{id:'instant',time:mid});
    assert.equal(windows.length,1);
    assert.deepEqual(series[0].intervals,windows);
    assert.equal(series[0].values[120],map.sites[0].value);
    close(series[1].values[120],shift,1e-7);
    assert.deepEqual(map.sites.map(s=>s.value),shift?[0,1]:[1,0]);
    close(windows[0].start,crossing(shift+16),2);
    close(windows[0].end,crossing(shift-16),2);
    assert.equal(dwell.unit,'s');
    assert.equal(dwell.sites[0].value,(windows[0].end-windows[0].start)/1000);
    for(const s of dwell.sites)
      close(s.value,(crossing(shift-16,s.longitude)-crossing(shift+16,s.longitude))/1000,.002);
    results.push(dwell.sites[0].value);
  }
  close(results[1]-results[0],14.290,.002);
});

test('camera rays stop on the near WGS84 surface or range limit, without a visual offset',()=>{
  const b=earth*(1-1/298.257223563);
  close(beamEndpoint([0,0,b+500],[0,0,-1])[2],b,1e-9);
  close(beamEndpoint([r,0,0],[-1,0,0])[0],earth,1e-9);
  close(beamEndpoint([r,0,0],[-1,0,0],400)[0],r-400,1e-9);
  assert.equal(beamEndpoint([r,0,0],[0,1,0]),null);
  assert.equal(beamEndpoint([r,0,0],[1,0,0]),null);
});

async function loadLayer(){
  const assets=new Map([['/assets/satellite.mjs','satellite.js'],['/assets/astronomy.mjs','astronomy-engine']]);
  const hooks=modules.registerHooks({resolve(specifier,context,next){
    return next(assets.get(specifier)??specifier,context);
  }});
  return import('../public/studio-instrument-layer.mjs').finally(()=>hooks.deregister());
}
test('the 3D survey contour includes all four rectangular corners on WGS84',{
  skip:!modules.registerHooks&&'Node 22.15 or later is needed to remap browser module URLs'
},async()=>{
  const {instrumentLayer}=await loadLayer();
  const {p,id}=scenario();
  p.lab.grids=[];
  p.lab=attachDevice(p,{...deviceOptions(buildGraph(p),id),target:'earth',shape:'rectangle',halfCone:3,halfHeight:20}).lab;
  const graph=buildGraph(p);
  const layer=instrumentLayer({project:p,graph,say:message=>assert.fail(message)},graph.items.get(id));
  try{
    layer.update(mid);
    const {geometry}=layer.group.children[0];
    const attr=geometry.getAttribute('position'),corners=new Set();
    const b=earth*(1-1/298.257223563);
    // At this equatorial pass the along-track, cross-track and down axes
    // are ECEF +Y, -Z and -X respectively. Read the actual GPU buffer.
    for(let i=0;i<geometry.drawRange.count-2;i+=2){
      const x=attr.getX(i)*earth,y=-attr.getZ(i)*earth,z=attr.getY(i)*earth;
      close(Math.hypot(x,y,z*earth/b),earth,.0005);
      const u=y/((r-x)*Math.tan(3*deg)),v=-z/((r-x)*Math.tan(20*deg));
      close(Math.max(Math.abs(u),Math.abs(v)),1,2e-6);
      if(Math.min(Math.abs(u),Math.abs(v))>.99999)corners.add([Math.sign(u),Math.sign(v)].join(','));
    }
    assert.equal(corners.size,4);
  }finally{layer.dispose();}
});

test('Three.js beam buffer follows the reported boresight and field edges',{
  skip:!modules.registerHooks&&'Node 22.15 or later is needed to remap browser module URLs'
},async()=>{
  // Alias only the app's two browser asset imports, using the same local
  // libraries. Read the actual Three.js geometry without a display or GPU.
  const {instrumentLayer}=await loadLayer();
  const {p,id}=scenario(),engine=newEngine(lib);
  for(const shift of [0,24]){
    if(shift)tilt(p,id,shift);
    const graph=buildGraph(p);
    const layer=instrumentLayer({project:p,graph,say:message=>assert.fail(message)},graph.items.get(id));
    try{
      layer.update(mid);
      const [edge,rays]=layer.group.children;
      const endpoint=(geometry,i)=>{
        const attr=geometry.getAttribute('position');
        return [attr.getX(i),attr.getY(i),attr.getZ(i)];
      };
      const ray=(geometry,segment)=>{
        const from=endpoint(geometry,2*segment),to=endpoint(geometry,2*segment+1);
        const d=to.map((v,i)=>v-from[i]),length=Math.hypot(...d);
        return d.map(v=>v/length);
      };
      const axis=ray(edge.geometry,edge.geometry.drawRange.count/2-1);
      const [x,y,z]=engine.run(p,{id:id+'-axis',mode:'at',time:mid}).value;
      const fixed=lib.eciToEcf({x,y,z},lib.gstime(mid/86400000+2440587.5));
      [fixed.x,fixed.z,-fixed.y].forEach((v,i)=>close(axis[i],v,2e-6));
      const separation=direction=>Math.acos(direction.reduce((s,v,i)=>s+v*axis[i],0))/deg;
      close(separation(ray(rays.geometry,0)),16,.0002);
      close(separation(ray(rays.geometry,rays.geometry.drawRange.count/8)),8,.0002);
      const visible=engine.run(p,{id:'instant',time:mid}).sites[0].value;
      assert.equal(edge.material.color.getHex(),visible?0x63eade:0xf5b266);
    }finally{layer.dispose();}
  }
});

test('removing the direct alternative removes its service and stale route fields',()=>{
  const {p}=scenario(),engine=newEngine(lib);
  const paths=[{nodes:[asset,relay,observer],legs:[{},{}]},{nodes:[asset,observer],legs:[{}]}];
  const original=defineChain(p,{name:'Survey network',paths});
  const {id}=original;
  p.lab=original.lab;
  const run=()=>engine.run(p,{id,mode:'routes',stepSeconds:10});
  const both=run();
  assert.equal(both.routes.length,2);
  assert.ok(both.routes[0][0].end<both.yes[0].end);
  assert.equal(both.routes[1][0].end,both.yes[0].end);
  p.lab=defineChain(p,{id,name:'Survey network',paths:paths.slice(0,1)}).lab;
  const only=run();
  assert.equal(only.routes.length,1);
  assert.deepEqual(only.yes,both.routes[0]);
  assert.deepEqual(engine.run(p,{id,mode:'intervals',stepSeconds:10}).yes,only.yes);
  assert.ok(!p.lab.nodes.some(n=>n.id.startsWith(routeId(id,1))||n.id===id+'-union1'));
});

test('a body obstruction splits the equatorial pass in Workbench and in both grid modes',()=>{
  const {p,id}=scenario(),s=p.coverageDefinitions[0].settings;
  s.sensorId=id;
  const mount={...deviceOptions(buildGraph(p),id),mountModel:'joints',rateDegS:4,acceleration:2,jerk:1,
    tiltMaxDeg:40,azMinDeg:-150,azMaxDeg:150,tiltRate:2,stepSeconds:1,obstructions:'0,0,1,'+Math.sin(5*deg)};
  p.lab=attachDevice(p,mount).lab;
  const restored=importScenario(exportScenario(p,{includePrivate:true}));
  const fields=deviceOptions(buildGraph(restored),id);
  for(const key of ['obstructions','mountModel','azMinDeg','tiltMaxDeg','tiltRate','jerk'])assert.equal(fields[key],mount[key]);
  const points=computeCoverage(coverageInputs(restored),lib).targets;
  const windows=newEngine(lib).run(restored,{id,mode:'intervals',stepSeconds:1}).yes;
  assert.equal(points[0].intervals.length,2);
  assert.deepEqual(points[0].intervals,windows);
  close(windows[0].end,crossing(5),2);close(windows[1].start,crossing(-5),2);
  s.grid={mode:'refined',spacing:.5,polygon:[[-.5,0],[.5,0],[.5,1],[-.5,1]]};
  const precise=computeCoverage(coverageInputs(p),lib);
  s.grid.mode='sampled';s.stepSeconds=1;
  const sampled=computeCoverage(coverageInputs(p),lib);
  for(const [i,c] of sampled.cells.entries())close(c.contactMs,precise.cells[i].contactMs,2001);
  p.lab=attachDevice(p,{...mount,obstructions:''}).lab;
  const unblocked=computeCoverage(coverageInputs(p),lib);
  assert.ok(unblocked.cells[0].contactMs>sampled.cells[0].contactMs,JSON.stringify(unblocked.cells.map((v,i)=>[v.latitude,v.contactMs,sampled.cells[i].contactMs])));
  assert.equal(unblocked.cells.at(-1).contactMs,sampled.cells.at(-1).contactMs);
});

test('settled mechanical service, including a 125 ms priority interruption, gates Workbench and coverage together',()=>{
  const {p,id}=scenario(),s=p.coverageDefinitions[0].settings;
  s.sensorId=id;
  const driveWindows='590,610,1,track\n599.875,600,2,park';
  p.lab=attachDevice(p,{...deviceOptions(buildGraph(p),id),mountModel:'joints',driveWindows,stepSeconds:1,driveSettle:1.25}).lab;
  const restored=importScenario(exportScenario(p,{includePrivate:true}));
  assert.equal(deviceOptions(buildGraph(restored),id).driveWindows,driveWindows);
  const expect=[{start:mid-10000,end:mid-125},{start:mid+1250,end:mid+10000}];
  for(const key of [id+'-drive-service',id]){
    const rows=newEngine(lib).run(restored,{id:key,mode:'intervals',stepSeconds:30}).yes;
    assert.deepEqual(rows,expect);
  }
  const points=computeCoverage(coverageInputs(restored),lib).targets;
  assert.deepEqual(points[0].intervals,expect);
  const series=k=>newEngine(lib).run(restored,{id:id+'-drive-'+k,mode:'intervals',stepSeconds:30}).yes;
  assert.deepEqual(series('park'),[{start:mid-125,end:mid}]);
  assert.deepEqual(series('assigned'),[expect[0],{start:mid,end:mid+10000}]);
  assert.deepEqual(series('missed'),[{start:mid,end:mid+1250}]);
  assert.deepEqual(series('settle'),series('missed'));
  assert.deepEqual(series('prepare'),[{start:mid-11250,end:mid-10000}]);
});

test('a sensor follows the selected bus rule identity, tracking delays and changes in eligibility',()=>{
  const {p,id}=scenario(),s=p.coverageDefinitions[0].settings;
  s.sensorId=id;
  const attitude=p.records[0][16].attitudeProgram={version:1,epoch:start,
    schedule:{start,end,mode:'priority',assess:{step:.5,tolerance:.1,settle:1.375}},
    rules:[{kind:'lvlh',start:570,stop:590,uid:19},{kind:'lvlh',start:595,stop:605,uid:41}]};
  p.lab=attachDevice(p,{...deviceOptions(buildGraph(p),id),mountModel:'joints',driveSource:'tracked',driveRule:41,driveSettle:2,stepSeconds:.25}).lab;
  const inspect=(project,delta)=>{
    const restored=importScenario(exportScenario(project,{includePrivate:true}));
    const fields=deviceOptions(buildGraph(restored),id);
    assert.equal(fields.driveRule,41);assert.equal(fields.driveSource,'tracked');
    const expect=[{start:mid-5000+1375+delta,end:mid+5000}];
    const windows=newEngine(lib).run(restored,{id,mode:'intervals',stepSeconds:5}).yes;
    assert.deepEqual(windows,expect);
    assert.deepEqual(computeCoverage(coverageInputs(restored),lib).targets[0].intervals,expect);
  };
  inspect(p,0);
  attitude.rules.reverse();attitude.rules[0].start+=3;
  inspect(p,3000);
  attitude.rules.shift();
  assert.throws(()=>buildGraph(p),/pointing rule/i);
});
