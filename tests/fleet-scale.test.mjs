import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {largeFleet,fleetSize} from './fleet-fixture.mjs';
import {coverageDefinition,coverageInputs,coverageCapacity} from '../public/definitions.mjs';
import {computeCoverage,validateCoverage,coverageEstimate} from '../public/coverage.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {tradeCases} from '../public/trades.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';

test('4,480 spacecraft survive group editing, export and the full sampled coverage pipeline',()=>{
  const p=largeFleet(),members=p.records.map(r=>'sat:'+r[0]),start=p.start;
  p.lab={version:1,nodes:[],grids:[],reports:[],groups:[{id:'shells',name:'All shells',members}]};
  const grid={mode:'sampled',spacing:90},settings={mask:0,grid,stepSeconds:60,requiredCount:233,assets:[{id:'shells'}]};
  const def=coverageDefinition({id:'all',settings,window:{start,end:start+60000}});
  p.coverageDefinitions=[def];p.activeCoverageId='all';
  const copy=importScenario(exportScenario(p,{includePrivate:true})),input=coverageInputs(copy);
  assert.equal(input.records.length,fleetSize);
  assert.equal(input.sensor.members.length,fleetSize);
  const walk=buildGraph(copy).walk('coverage:all');
  assert.ok(members.every(id=>walk.has(id)));
  assert.equal(coverageCapacity(copy,def),fleetSize);
  assert.equal(coverageCapacity(copy,{...def,settings:{...settings,assets:[{id:'shells',grouped:true}]}}),1);
  validateCoverage(input);
  const result=computeCoverage(input,lib);
  assert.equal(result.cells.length,8);
  // Circular motion at the midpoint, independently evaluated with direct
  // rotations and satellite.js look angles. The mask passes only half the cells.
  const t=30000,theta=lib.gstime(new Date(start+t)),rad=Math.PI/180;
  const positions=copy.records.map(([, , ,motion, ,inc,node,arg,m])=>{
    const rate=motion*2*Math.PI/86400, u=(arg+m)*rad+rate*t/1000;
    const r=Math.cbrt(398600.4418/(rate*rate)),om=node*rad-theta;
    const c=Math.cos(u)*r,s=Math.sin(u)*r*Math.cos(inc*rad);
    return {x:c*Math.cos(om)-s*Math.sin(om),y:c*Math.sin(om)+s*Math.cos(om),z:r*Math.sin(u)*Math.sin(inc*rad)};
  });
  for(const cell of result.cells){
    const observer={longitude:cell.longitude*rad,latitude:cell.latitude*rad,height:cell.heightKm};
    const visible=positions.filter(q=>lib.ecfToLookAngles(observer,q).elevation>=0).length;
    assert.equal(cell.maxSimultaneous,visible);
    assert.equal(cell.assetContacts.length,visible);
    assert.equal(cell.contactMs,visible>=settings.requiredCount?60000:0);
  }
  assert.equal(result.cells.filter(c=>c.contactMs).length,4);
});

test('large shell trades estimate before creating fleet records, regenerate the same case on demand',()=>{
  const p=largeFleet();
  const def=coverageDefinition({id:'shells',settings:{grid:{mode:'sampled',spacing:90}},
    sweep:{method:'grid',constellation:{phase:3},
      dimensions:[{parameter:'planes',values:[32,64]},{parameter:'perPlane',values:[70,140]}]}});
  const cases=tradeCases(p,def,lib,{lazy:true});
  assert.deepEqual(cases.map(c=>coverageEstimate(c.estimate).assets),[2240,fleetSize,fleetSize,8960]);
  const first=cases[1].inputs;
  assert.equal(first.records.length,fleetSize);
  assert.equal(new Set(first.records.map(r=>r[0])).size,fleetSize);
  assert.equal(cases[1].inputs,first);
  assert.equal(cases[2].inputs.records.length,fleetSize);
  const again=cases[1].inputs;
  assert.notEqual(again,first);
  assert.deepEqual(again.records,first.records);
});
