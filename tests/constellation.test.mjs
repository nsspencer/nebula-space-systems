import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {applyActions} from '../public/analysis-api.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {coverageFleet} from '../public/definitions.mjs';
import {validateCoverage} from '../public/coverage.mjs';
const start=Date.UTC(2026,10,1),base=createScenario({start,epoch:start+60000});
const spec={name:'North',planes:3,perPlane:4,raan:350,span:180,anomaly:290,phase:-10,inclination:86.4,altitudeKm:780,propagator:'j2'};
function insert(project,id,settings={},progress){
  return applyActions(project,{version:1,commands:[{action:'insert',id,kind:'constellation',spec:{...spec,...settings}}]},lib,progress);
}
test('circular shells rotate and wrap as authored, reuse groups without double counting',()=>{
  const first=insert(base,'north').project;
  assert.equal(base.records.length,0);
  assert.equal(first.records.length,12);
  for(const [i,r] of first.records.entries()){
    assert.equal(r[2],base.epoch);
    assert.equal(r[6],[350,50,110][Math.floor(i/4)]);
    assert.equal(r[8],(290+90*(i%4)-10*Math.floor(i/4))%360);
    assert.equal(r[16].propagator,'j2');
  }
  const pair=insert(first,'south',{name:'South',raan:170}).project;
  const saved=importScenario(exportScenario(pair,{includePrivate:true}));
  assert.equal(new Set(saved.records.map(r=>r[0])).size,24);
  const g=buildGraph(saved);
  assert.equal(g.items.get('south').members.length,12);
  const votes=grouped=>coverageFleet(saved,{assets:[{id:'north',grouped},{id:'south'}]}).capacity;
  assert.equal(votes(false),24);
  assert.equal(votes(true),13);
  assert.throws(()=>insert(first,'north'),/Duplicate/);
  assert.throws(()=>insert(base,'bad',{span:0}),/span/);
  assert.throws(()=>insert(base,'bad',{perPlane:1e9}),/IDs/);
});
test('progress on a multi-plane project and coverage beyond the old 512 ground sites',()=>{
  const log=[];
  const {project}=insert(base,'large',{planes:32,perPlane:48},p=>log.push(p));
  assert.equal(project.records.length,1536);
  assert.equal(log.length,6);
  assert.equal(log.at(-1),1);
  const targets=Array.from({length:640},(_,i)=>({id:'t'+i,label:'Site '+i,latitude:i/10,longitude:i%90,heightKm:0}));
  const result=validateCoverage({targets,start,end:start+3600000,records:project.records.slice(0,1)});
  assert.equal(result.targets.length,targets.length);
});
