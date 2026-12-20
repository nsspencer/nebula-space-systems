import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {createScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {attachDevice} from '../public/studio-devices.mjs';
import {defineChain} from '../public/studio-chains.mjs';
import {coverageDefinition,coverageInputs,coverageCapacity,coverageWorkspace,coverageWithOverrides} from '../public/definitions.mjs';
import {computeCoverage,coverageDiagnostics,coverageAvailability,validateCoverage} from '../public/coverage.mjs';
import {createReport,exportReport,importReport} from '../public/reports.mjs';

const start=Date.UTC(2026,2,20,12),end=start+1200000,mid=start+600000;
const earth=6378.137,r=earth+600,rad=Math.PI/180;
const w=Math.sqrt(398600.4418/r**3),spin=7.2921158553e-5;
const ra=(lib.gstime(mid/86400000+2440587.5)-w*600)/rad;
const point='point:equator';
const shapes=[
  {tiltDeg:0,halfCone:17,anomaly:0},
  {tiltDeg:14,halfCone:14,anomaly:0},
  {tiltDeg:5,halfCone:18,anomaly:1},
];

function scenario(){
  const records=[0,1,12].map((anomaly,i)=>createVehicle({id:String(3000000030+i),name:'Mapper '+(i+1),
    kind:'ideal',epoch:start,perigeeKm:600,inclination:0,anomaly,raan:(ra+360)%360},lib));
  const p=createScenario({start,end,records,targets:[{id:'equator',label:'Equator',longitude:0,latitude:0}],
    coverageDefinitions:[{id:'survey',settings:{mask:5}}]});
  const ids=shapes.map(({tiltDeg,halfCone,anomaly},i)=>{
    const root=attachDevice(p,{parent:'sat:'+records[anomaly][0],target:point,name:'Imager '+i,kind:'sensor',
      law:'nadir',tiltDeg,halfCone,shape:i===1?'rectangle':'ellipse',halfHeight:13});
    p.lab=root.lab;
    return root.id;
  });
  p.lab.groups.push({id:'cameras',name:'Camera group',members:ids.slice(0,2)});
  const configure=(assets=ids.map(id=>({id})),countBy='sensor',requiredCount=1,settings={})=>{
    p.coverageDefinitions[0]=coverageDefinition({id:'survey',settings:{assets,countBy,requiredCount,mask:5,...settings}});
    return coverageInputs(p);
  };
  return {p,ids,configure};
}

// Analytic WGS84 equator, circular orbits. The near-side sine rule locates
// each instrument edge. Enumerate the seven elementary overlap intervals
// independently of the coverage solver and the Workbench interval operators.
const analytic=shapes.map(({tiltDeg,halfCone,anomaly})=>{
  function time(beta){
    const theta=Math.asin(r/earth*Math.sin(beta*rad))-beta*rad;
    return mid-1000*(theta+anomaly*rad)/(w-spin);
  }
  return {start:time(tiltDeg+halfCone),end:time(tiltDeg-halfCone)};
});
function expected(test){
  const times=[start,end,...analytic.flatMap(r=>[r.start,r.end])].sort((a,b)=>a-b);
  const out=[];
  for(let i=1;i<times.length;i++){
    const start=times[i-1],end=times[i],t=(start+end)/2;
    if(!test(analytic.map(w=>w.start<=t&&t<w.end)))continue;
    if(out.at(-1)?.end===start)out.at(-1).end=end;
    else out.push({start,end});
  }
  return out;
}
function matches(observed,reference){
  assert.equal(observed.length,reference.length);
  for(const [i,row] of observed.entries())for(const k of ['start','end']){
    assert.ok(Math.abs(row[k]-reference[i][k])<=2,JSON.stringify({row,expected:reference[i]}));
  }
}

test('independent camera edges, any, two-of-three, simultaneous and required member',()=>{
  const {configure,ids}=scenario();
  for(const [k,required] of [[1,false],[2,false],[3,false],[2,true],[1,true]]){
    const input=configure(ids.map((id,i)=>({id,required:required&&i===1})),'sensor',k);
    const result=computeCoverage(input,lib),site=result.targets[0];
    assert.equal(result.satellites.length,2);
    assert.equal(site.contributors.length,2);
    assert.equal(site.maxSimultaneous,3);
    site.assetContacts.forEach((row,i)=>matches(row.intervals,[analytic[i]]));
    matches(site.intervals,expected(pass=>pass.filter(Boolean).length>=k&&(!required||pass[1])));
    const diagnostic=coverageDiagnostics(site,result.settings,mid+5000,result.satellites);
    assert.deepEqual(diagnostic.missing,required?['Imager 1']:[]);
    assert.equal(diagnostic.met,site.intervals.some(w=>w.start<=mid+5000&&w.end>mid+5000));
    assert.equal(diagnostic.rows[1].status,'Outside mounted field, range or mask');
    assert.equal(site.stages.lighting,site.contactMs);
  }
});

test('counts by spacecraft, one vote for a group, expanded required group and overlapping selections',()=>{
  const {p,ids,configure}=scenario();
  const individual=ids.map(id=>({id}));
  const byBus=computeCoverage(configure(individual,'spacecraft',2),lib).targets[0];
  matches(byBus.intervals,expected(([a,b,c])=>(a||b)&&c));
  assert.equal(byBus.maxSimultaneous,2);
  assert.throws(()=>configure(individual,'spacecraft',3),/at most 2/);
  const grouped=[{id:'cameras',grouped:true},{id:ids[2]}];
  const result=computeCoverage(configure(grouped,'sensor',2),lib);
  assert.equal(coverageCapacity(p,p.coverageDefinitions[0]),2);
  assert.deepEqual(result.targets[0].intervals,byBus.intervals);
  const expanded=computeCoverage(configure([{id:'cameras',required:true},...individual]),lib);
  assert.equal(expanded.targets[0].assetContacts.length,3);
  matches(expanded.targets[0].intervals,expected(([a,b])=>a||b));
  const walk=buildGraph(p).walk('coverage:survey');
  for(const id of ids)assert.ok(walk.has(id+'-cone'));
  assert.ok(walk.has('cameras')&&!walk.has('sat:'+p.records[2][0]));
  const missing=coverageAvailability([{id:p.records[0][0],start:mid,end},{id:p.records[1][0],start,end}],expanded.settings);
  assert.deepEqual(missing,[{start:mid,end}]);
});

test('mixed pointing, grid modes, calibrated overrides, locked settings, and frozen report validation',()=>{
  const {p,configure,ids}=scenario();
  const grid={mode:'refined',spacing:1,polygon:[[-1,-1],[1,-1],[1,1],[-1,1]]};
  const mixed=[{id:'cameras',grouped:true},{id:'sat:'+p.records[1][0]}];
  const baseline=configure(mixed,'sensor',2,{attitude:'solar',halfCone:30,grid});
  assert.equal(computeCoverage(baseline,lib).targets[0].contactMs,0);
  configure(mixed,'sensor',2,{attitude:'nadir',halfCone:30,grid});
  const serialized=importScenario(exportScenario(p,{includePrivate:true}));
  const input=coverageInputs(serialized),result=computeCoverage(input,lib);
  assert.ok(result.targets[0].contactMs>0);
  assert.equal(result.cells.length,4);
  const sampled=computeCoverage({...input,grid:{...grid,mode:'sampled'},stepSeconds:5},lib);
  for(const [i,c] of result.cells.entries())assert.ok(Math.abs(c.contactMs-sampled.cells[i].contactMs)<=5000);
  const copy=exportReport(createReport('Four cells',input,result,p.coverageDefinitions[0]),{includePrivate:true});
  const frozen=importReport(copy);
  const replay={...serialized,...coverageWorkspace(input.targets,input.sensor,input.records)};
  assert.deepEqual(computeCoverage(coverageInputs(replay),lib).cells,frozen.result.cells);
  const edited=structuredClone(input);
  edited.sensor.members[1].key='duplicate';
  assert.throws(()=>validateCoverage(edited),/differ/);
  const forged=structuredClone(result);
  forged.targets[0].assetContacts[0].intervals=[];
  assert.throws(()=>createReport('Bad',input,forged,p.coverageDefinitions[0]),/differ/);
  const objects=new Map(buildGraph(p).objects);
  const key=ids[0]+'-cone',field=objects.get(key);
  objects.set(key,{...field,params:{...field.params,halfCone:3}});
  const trial=computeCoverage(coverageInputs(coverageWithOverrides(p,objects)),lib);
  assert.ok(trial.targets[0].contactMs<result.targets[0].contactMs);
  assert.equal(buildGraph(p).objects.get(key).params.halfCone,17);
});

test('chain endpoint and camera-gated service obey simultaneous Workbench route windows',()=>{
  const {p,ids,configure}=scenario();
  const [bus,,relay]=p.records.map(r=>'sat:'+r[0]);
  const service=defineChain(p,{name:'Network',mask:57,paths:[{nodes:[bus,relay,point],legs:[{},{}]}]});
  p.lab=service.lab;
  const gate=newEngine(lib).run(p,{id:service.id,mode:'intervals',stepSeconds:10}).yes;
  assert.ok(gate.length);
  for(const a of [{id:service.id},{id:ids[0],chainId:service.id}]){
    const input=configure([a]);
    const result=computeCoverage(input,lib);
    const site=result.targets[0];
    assert.ok(site.stages.geometric>site.contactMs);
    assert.deepEqual(site.intervals,a.id===service.id?gate:[]);
    assert.equal(coverageDiagnostics(site,result.settings,mid).rows[0].status,'Relay chain unavailable');
    assert.ok(buildGraph(p).walk('coverage:survey').has(service.id));
    assert.ok(input.sensor.records.some(record=>'sat:'+record[0]===relay));
    const restored=createScenario({...p,...coverageWorkspace(input.targets,input.sensor,input.records)});
    assert.deepEqual(computeCoverage(coverageInputs(restored),lib).targets[0],site);
  }
  assert.throws(()=>configure([{id:ids[2],chainId:service.id}]),/endpoint/);
});

test('a spatial figure inheriting two sensors on one bus respects both count and required camera',()=>{
  const {p,ids,configure}=scenario();
  const input=configure(ids.slice(0,2).map(id=>({id,required:id===ids[1]})),'sensor',2);
  const site=computeCoverage(input,lib).targets[0];
  const bus='sat:'+p.records[0][0];
  p.lab.grids.push({id:'joint',name:'Joint coverage',coverageId:'survey',component:ids[0]+'-visible',pointId:point,
    assetId:bus,constraints:'inherit',assets:'any',stat:'duration',space:'mean',stepSeconds:10});
  const spatial=newEngine(lib).run(p,{id:'joint',time:mid}).sites[0];
  assert.equal(spatial.value,site.contactMs/1000);
});
