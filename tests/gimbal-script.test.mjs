import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import * as library from 'satellite.js';
import {applyActions,createScenario,commandCatalog,validateCommands} from '../analysis.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {createEvaluator} from '../public/components.mjs';
import {labTradeOptions} from '../public/lab-trade.mjs';

test('versioned action fixture builds a mechanical imager, RF drive and report without hidden GUI defaults',()=>{
  const doc=JSON.parse(readFileSync(new URL('../validation/inputs/articulated-mount.commands.json',import.meta.url),'utf8'));
  const p=createScenario(commandCatalog().exampleScenario);
  assert.deepEqual(validateCommands(doc),[]);
  const {project}=applyActions(p,doc,library);
  const reopened=importScenario(exportScenario(project,{includePrivate:true})),g=buildGraph(reopened);
  assert.equal(g.objects.get('dish').antenna.tiltMaxDeg,48);
  assert.ok(labTradeOptions(g).inputs.some(d=>d.node==='dish'&&d.key==='tiltMaxDeg'&&d.unit==='°'));
  const ev=createEvaluator({project:reopened,objects:g.objects,library});
  for(const id of g.items.get('mechanisms').channels)assert.ok(Number.isFinite(ev.at(id,p.start+12500)),id);
  assert.ok(ev.at('camera-joint-Tilt',p.start+12500)<=48.000001);
  assert.throws(()=>applyActions(p,{version:1,commands:doc.commands.slice(0,3).map(c=>c.id==='camera'?
    {...c,spec:{...c.spec,tiltMaxDeg:-1}}:c)},library),/minimum exceeds/);
  assert.equal(p.records.length,0);
});

test('a scripted bus-linked downlink and interrupted fixed camera task round-trip through reusable device commands',()=>{
  const doc=JSON.parse(readFileSync(new URL('../validation/inputs/drive-schedule.commands.json',import.meta.url),'utf8'));
  const p=createScenario(commandCatalog().exampleScenario);
  assert.deepEqual(validateCommands(doc),[]);
  const {project}=applyActions(p,doc,library);
  const reopened=importScenario(exportScenario(project,{includePrivate:true})),g=buildGraph(reopened);
  assert.equal(g.objects.get('dish').antenna.driveRule,81);
  assert.equal(g.objects.get('dish').antenna.driveSource,'tracked');
  const ev=createEvaluator({project:reopened,objects:g.objects,library});
  const epoch=doc.commands[0].spec.epoch;
  assert.equal(p.start,epoch);
  for(const [t,ready,task] of [[0,0,0],[30000,1,1],[90000,0,2],[120000,0,1],[170000,1,1],[180000,0,0]]){
    assert.equal(ev.at('camera-joint-Ready',epoch+t),ready);
    assert.equal(ev.at('camera-joint-Task',epoch+t),task);
  }
  assert.ok(labTradeOptions(g).inputs.some(d=>d.node==='dish'&&d.key==='driveSettle'&&d.unit==='s'));
});
