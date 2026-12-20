import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {checkEngineering,newEngineering,engineeringFixture,engineeringOrigin,assignMissionPoint,runMission} from '../public/engineering-mission.mjs';
import {makeSites} from '../public/engineering-orbit.mjs';
import {fillDefinition} from '../public/engineering-design.mjs';
import {reviewPackage,inspectReviewPackage} from '../public/engineering-program.mjs';

function relay(){
  const p=pntExample();
  p.end=p.start+86400000;
  p.targets.push({id:'h1',label:'Honolulu',latitude:21.31,longitude:-157.86,heightKm:.01});
  p.workspace.constraints={...p.workspace.constraints,'point:h1':{mask:10,maxRangeKm:0}};
  return p;
}

test('Fresh mission uses active craft and whole arc, without example data or a premature verdict',()=>{
  const p=relay(),c=newEngineering(p);
  assert.equal(c.spacecraft,p.selectedId??p.records[0][0]);
  assert.equal(c.operations.timing.durationS,86400);
  for(const key of ['stations','beacons','burns','commands','faults'])assert.deepEqual(c.operations[key],[]);
  for(const key of ['requirements','budgets','risks','work','encounters','reviews','failureModes'])assert.deepEqual(c.program[key],[]);
  for(const key of ['alternatives','uncertainties','criteria','variables'])assert.deepEqual(c.study[key],[]);
  assert.deepEqual(c.avionics.checkpoints,[]);
  assert.throws(()=>runMission(p,c,lib),/Missing hardware/);
  checkEngineering(p,c,{draft:true});
  assert.throws(()=>newEngineering(p,undefined,'mystery'),/source/);
});

test('Assigned site retains its stable ID, updates geometry, rejects duplicates and dangling references',()=>{
  const p=relay(),c=newEngineering(p);
  const s=assignMissionPoint(p,c,'stations','h1');
  assert.equal(s.maskDeg,10);
  assert.throws(()=>assignMissionPoint(p,c,'stations','h1'),/already/);
  assignMissionPoint(p,c,'beacons','h1');
  const link=()=>makeSites(c.operations.stations,p.targets)[0];
  const first=link();
  p.targets.at(-1).latitude=22;
  p.targets.at(-1).label='Renamed';
  assert.equal(link().latDeg,22);
  assert.notDeepEqual(link().pos,first.pos);
  p.targets.at(-1).geometry={kind:'route'};
  assert.throws(()=>link(),/fixed point/);
  assert.throws(()=>assignMissionPoint(p,c,'stations','h1'),/fixed scenario point/);
  p.targets.pop();c.setup.hardware='reference';
  assert.throws(()=>checkEngineering(p,c),/Honolulu/);
});

test('Draft and assigned hardware persist, clean review records effective site coordinates and no synthetic lab',()=>{
  const p=relay(),c=newEngineering(p);
  assignMissionPoint(p,c,'stations','h1');
  c.operations.timing.durationS=300;
  p.workspace.engineering=c;
  assert.equal(importScenario(exportScenario(p)).workspace?.engineering,undefined);
  const project=importScenario(exportScenario(p,{includePrivate:true}));
  const restored=fillDefinition(project.workspace.engineering,newEngineering(project));
  assert.equal(restored.setup.hardware,'unassigned');
  assert.deepEqual(restored.program.requirements,[]);
  assert.equal(restored.operations.stations[0].sourceId,'h1');
  restored.setup.hardware='reference';
  const result=runMission(project,restored,lib);
  const report=inspectReviewPackage(reviewPackage(result.inputs,result.review));
  assert.equal(report.inputs.context.points[0].latitude,21.31);
  assert.equal(report.inputs.setup.origin,'scenario');
  assert.equal(report.inputs.setup.hardware,'reference');
  assert.equal(report.review.requirements.length,0);
  assert.equal(result.metrics.compliantPct,null);
  assert.equal(result.lab,null);
  assert.equal(result.products.length,0);
});

test('Empty analysis requires a spacecraft and separate example choice keeps historical fixture reproducible',()=>{
  const p=relay(),c=newEngineering(p,undefined,'empty');
  assert.equal(c.spacecraft,'');
  assert.deepEqual(c.operations.modes,[]);
  checkEngineering(p,c,{draft:true});
  c.setup.hardware='custom';
  assert.throws(()=>checkEngineering(p,c),/Choose a spacecraft/);
  const example=newEngineering(p,undefined,'example'),old=engineeringFixture(p);
  assert.equal(example.operations.stations.length,5);
  assert.equal(example.operations.timing.durationS,14400);
  assert.equal(example.operations.burns[0].enabled,false);
  assert.equal(old.operations.burns[0].enabled,true);
  assert.ok(!old.setup);
  assert.match(engineeringOrigin(example),/Example/);
  assert.match(engineeringOrigin(old),/Example/);
});
