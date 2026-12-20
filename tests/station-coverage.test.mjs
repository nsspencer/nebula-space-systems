import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import { computeCoverage } from '../public/coverage.mjs';
import { coverageInputs } from '../public/definitions.mjs';
import { createScenario, importScenario, exportScenario } from '../public/scenarios.mjs';
import { computeOrbitAnalysis } from '../public/orbit-analysis.mjs';
import { createReport, exportReport, importReport } from '../public/reports.mjs';
import { tradeCases, tradeProject } from '../public/trades.mjs';
import { createVehicle } from '../public/vehicles.mjs';
import { studioExample } from '../public/studio-script.mjs';
import { linkField } from '../public/studio-links.mjs';
import { newEngine } from '../public/lab-engine.mjs';

const day=86400000,start=Date.UTC(2026,2,20,12),end=start+day;
const primary=['1','Demo',start,15.5,.0001,51.6,50,0,70,0,0,0];
const place={label:'Station',latitude:35,longitude:-75,heightKm:0};
const station=(mask,maxRangeKm=0)=>({mask,maxRangeKm});
function project(record=primary){
  return createScenario({name:'Station example',start,end,records:[record],targets:['a','b','c'].map(id=>({...place,id,label:id})),
    workspace:{constraints:{'point:a':station(20),'point:b':station(5,1000),'point:c':station(30,100)}},
    coverageDefinitions:[{id:'shared',settings:{inheritStationConstraints:true,mask:10},
      sweep:{parameter:'mask',values:[0,15,45]}},{id:'independent',settings:{mask:10}}]});
}

test('each named site applies only its own mask and slant range, grid cells keep study threshold',()=>{
  const p=project();
  const ordinary=coverageInputs(p,'independent');
  assert.equal(Object.hasOwn(ordinary,'inheritStationConstraints'),false);
  assert.equal(Object.hasOwn(ordinary.targets[0],'stationLimits'),false);
  const baseline=computeCoverage(ordinary,lib);
  const inputs=coverageInputs(p);
  const grid={spacing:10,polygon:[[-80,30],[-70,30],[-70,40],[-80,40]]};
  const result=computeCoverage({...inputs,grid},lib);
  const [a,b,c]=result.targets;
  const exact=computeOrbitAnalysis(primary,place,start,20,lib,end);
  assert.deepEqual(a.intervals,exact.access.map(({start,end})=>({start,end})));
  assert.ok(b.contactMs>0&&b.contactMs<baseline.targets[1].contactMs);
  assert.equal(c.contactMs,0);
  assert.deepEqual(result.cells[0].intervals,baseline.targets[0].intervals);
  assert.ok(b.intervals.length>0);
  // A 1000 km slant limit at this altitude binds before 10° elevation.
  for(const row of b.intervals)for(const t of [row.start,row.end]){
    const sample=computeOrbitAnalysis(primary,place,t,0,lib,t+1).access[0];
    assert.ok(Math.abs(sample.rangeKm-1000)<.02,sample.rangeKm+' km');
  }
  assert.throws(()=>computeCoverage({...inputs,targets:[place]},lib),/Resolve the station/);
  assert.throws(()=>computeCoverage({...inputs,targets:[{...place,stationLimits:station(20,-1)}]},lib),/Resolve the station/);
});

test('scenario, mask sweep and promoted case reuse station floors without mutating the source',()=>{
  const p=project();
  const copy=importScenario(exportScenario(p,{includePrivate:true}));
  assert.deepEqual(coverageInputs(copy),coverageInputs(p));
  const cases=tradeCases(copy,copy.coverageDefinitions[0],lib);
  const results=cases.map(row=>computeCoverage(row.inputs,lib));
  assert.deepEqual(results[0].targets[0].intervals,results[1].targets[0].intervals);
  assert.ok(results[2].targets[0].contactMs<results[1].targets[0].contactMs);
  const promoted=tradeProject(copy,cases[1]);
  assert.deepEqual(promoted.workspace.constraints,copy.workspace.constraints);
  assert.deepEqual(computeCoverage(coverageInputs(promoted),lib),results[1]);
  copy.workspace.constraints['point:b'].maxRangeKm=5;
  assert.equal(cases[1].inputs.targets[1].stationLimits.maxRangeKm,1000);
  assert.equal(coverageInputs(copy).targets[1].stationLimits.maxRangeKm,5);
});

test('frozen station snapshots retain EOP and reject inconsistent station metadata',()=>{
  const midnight=start-day/2;
  const record=createVehicle({kind:'ideal',id:'3000000001',name:'EOP',epoch:start,perigeeKm:420,inclination:51.6,
    raan:50,anomaly:70,propagator:'advanced',forces:{gravity:0,sun:false,moon:false,srp:false,
      eop:[[midnight,.6,.2,-.3,'OBS'],[midnight+day,.61,.21,-.28,'PRD']]}},lib);
  const p=project(record),inputs=coverageInputs(p);
  const result=computeCoverage(inputs,lib);
  assert.ok(result.targets[1].contactMs>0);
  const report=createReport('Shared stations',inputs,result,p.coverageDefinitions[0]);
  const raw=exportReport(report,{includePrivate:true}),copy=importReport(raw);
  assert.match(copy.provenance.earthFixed,/pinned Earth orientation/);
  assert.match(copy.result.provenance.constraints,/station elevation/);
  assert.equal(copy.provenance.stationLimits[1].maxRangeKm,1000);
  assert.deepEqual(computeCoverage(copy.inputs,lib),result);
  const changed=JSON.parse(raw);
  changed.report.inputs.targets[1].stationLimits.maxRangeKm=1200;
  assert.throws(()=>importReport(JSON.stringify(changed)),/Station limits/);
  const direct=coverageInputs(p,'independent');
  const regular=createReport('Independent',direct,computeCoverage(direct,lib));
  assert.match(regular.provenance.earthFixed,/pinned Earth orientation/);
  const old=JSON.parse(exportReport(regular,{includePrivate:true}));
  old.report.provenance.earthFixed='GMST rotation, WGS84';
  const archive=importReport(JSON.stringify(old));
  assert.equal(archive.provenance.earthFixed,'GMST rotation, WGS84');
  assert.match(archive.result.provenance.earthFixed,/pinned Earth orientation/);
  old.report.result.provenance.earthFixed='GMST rotation, WGS84';
  assert.equal(importReport(JSON.stringify(old)).result.provenance.earthFixed,'GMST rotation, WGS84');
  assert.throws(()=>createReport('Invalid solve',direct,old.report.result),/calculation version/);
  old.report.result.provenance.earthFixed='unsupported';
  assert.throws(()=>importReport(JSON.stringify(old)),/calculation version/);
});

test('station edits invalidate linked coverage, figure and spatial caches',async()=>{
  const p=await studioExample(),d=p.coverageDefinitions[1],engine=newEngine(lib);
  Object.assign(d.settings,{grid:null,sensitivity:false,inheritStationConstraints:true});
  d.targetIds=['atlantic'];
  const grid={id:'sstudy',name:'Station service',coverageId:d.id,component:'contact',pointId:'point:atlantic',assetId:'sat:'+p.records[0][0],
    constraints:'inherit',assets:'any',stat:'coverage',space:'mean',stepSeconds:10};
  p.lab.grids.push(grid);
  p.lab.nodes.push(linkField('allpoints','Network',{source:'coverage:'+d.id}),
    linkField('sharedmetric','Metric',{source:'figure:'+d.id+':'+d.figures[0].id}),
    linkField('sharedmean','Custom',{source:grid.id}));
  const t=computeCoverage(coverageInputs(p,d),lib).targets[0].intervals[0].start+1000;
  const read=id=>engine.run(p,{id,mode:'at',time:t}).value;
  const spatial=()=>engine.run(p,{id:grid.id,time:t}).sites[0].value;
  assert.equal(read('allpoints'),100);
  const before=read('sharedmetric');
  assert.ok(read('sharedmean')>0&&spatial()>0);
  p.workspace={...p.workspace,constraints:{'point:atlantic':station(0,1)}};
  assert.equal(read('allpoints'),0);
  assert.notEqual(read('sharedmetric'),before);
  assert.equal(read('sharedmean'),0);
  assert.equal(spatial(),0);
});
