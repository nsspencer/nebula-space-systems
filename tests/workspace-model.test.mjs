import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import {createScenario,validateScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {catalogLayers,searchGlobe} from '../public/orbit-catalog.mjs';
import {visibleRecords,activeWindow} from '../public/workspace-model.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {coverageInputs} from '../public/definitions.mjs';

const start=Date.UTC(2026,11,10);
const row=['123','Research',start,15,.001,65,45,0,25,0,0,0];
const base=()=>createScenario({
  name:'Test mission',start,epoch:start+90000,records:[row],
  targets:[{id:'A',label:'Point A',latitude:5,longitude:60,heightKm:0}],
  coverageDefinitions:[{id:'survey',name:'Test coverage',figures:[{id:'met',name:'Contact'}]}],
  workspace:{
    views:[{id:'earth',name:'Orbit',camera:{view:'globe',inertial:true,rotation:[0,0,0,1]}},
      {id:'world',name:'Map',camera:{view:'map',map:{x:.75,y:.3,zoom:4}},layers:{labels:false}}],
    activeView:'world',graphics:{'sat:123':{color:'#aabbcc',visible:false}},
    outputs:[{id:'map',coverageId:'survey',kind:'map',figureId:'met',name:'Contact time'}],
  },
});

test('blank analysis is isolated across catalog updates, including exact ID lookup',()=>{
  const layers=catalogLayers(satellite);
  layers.refresh({elements:[row],objects:{}});
  assert.equal(layers.scenario([],true).size,0);
  assert.equal(layers.record(row[0]),null);
  assert.equal(searchGlobe(layers.live,'123')[0].name,'Research');
  assert.equal(layers.refresh({elements:[row],objects:{}}).size,0);
  layers.scenario([row],true);
  const fresh=[...row];fresh[2]+=60000;
  const another=[...row];another[0]='789';
  const isolated=layers.refresh({elements:[fresh,another],objects:{}});
  assert.equal(isolated.size,1);
  assert.equal(layers.record('123')[2],start);
  assert.equal(layers.record('123',true)[2],start+60000);
  assert.equal(layers.scenario([]).size,2);
  assert.equal(layers.record('123')[2],start+60000);
});

test('analysis is opt-in and empty projects have no studies or observer',()=>{
  const legacy=createScenario();
  assert.equal(legacy.workspace,undefined);
  const project=createScenario({start,workspace:{}});
  assert.equal(project.epoch,start);
  assert.deepEqual([project.targets,project.records,project.workspace.outputs],[[],[],[]]);
  assert.equal(project.coverageDefinitions,undefined);
  assert.equal(activeWindow(project).camera.view,'globe');
});

test('hidden spacecraft remain in coverage calculations and linked outputs',()=>{
  const project=base();
  assert.deepEqual(visibleRecords(project),[]);
  assert.equal(coverageInputs(project).records[0][0],'123');
  const graph=buildGraph(project);
  assert.deepEqual(graph.users.get('coverage:survey'),['figure:survey:met','output:map']);
  assert.deepEqual(graph.users.get('figure:survey:met'),['output:map']);
  assert.equal(graph.walk('output:map').has('sat:123'),true);
  project.workspace.graphics['sat:123'].visible=true;
  assert.equal(visibleRecords(project).length,1);
  activeWindow(project).layers.satellites=false;
  assert.equal(visibleRecords(project).length,0);
});

test('full scenario exchange retains epoch, cameras, display settings and results. Private fields are opt-in',()=>{
  const project=base();
  const complete=importScenario(exportScenario(project,{includePrivate:true}));
  assert.equal(complete.epoch,start+90000);
  assert.deepEqual(complete.workspace,project.workspace);
  assert.equal(activeWindow(complete).camera.map.zoom,4);
  const redacted=importScenario(exportScenario(project));
  assert.equal(redacted.epoch,project.epoch);
  assert.equal(redacted.workspace,undefined);
  assert.equal(redacted.coverageDefinitions,undefined);
  assert.deepEqual(redacted.targets,[]);
});

test('invalid cameras, orphan maps and output ID collisions fail validation',()=>{
  for(const change of [
    p=>p.workspace.views[0].camera.rotation=[1,2,3,4],
    p=>p.workspace.activeView='unknown',
    p=>p.workspace.views[0].layers.satellites='off',
    p=>p.workspace.outputs[0].figureId='bad',
    p=>p.workspace.outputs[0].coverageId='unknown',
    p=>p.workspace.outputs[0].id='world',
    p=>p.lab={nodes:[{id:'output:map',op:'range',name:'Collision'}]},
  ]) {
    const p=base();change(p);
    assert.throws(()=>validateScenario(p));
  }
});
