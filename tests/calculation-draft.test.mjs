import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import { createScenario, importScenario, exportScenario } from '../public/scenarios.mjs';
import { addStep, draftFor, finishDraft, materialize, parents, sources, upstreamPoints, wouldCycle } from '../public/calculation-draft.mjs';
import { buildGraph, newEngine, reportCSV } from '../public/lab-engine.mjs';
import { makeNode } from '../public/studio-script.mjs';

const start=Date.UTC(2026,2,20),end=start+60000;
const sample=()=>createScenario({start,end,lab:{nodes:[
  makeNode('clock','elapsed',{name:'Mission time'}),
  makeNode('speed','constant',{name:'Speed',params:{value:4,unit:'km/s'}}),
  makeNode('path','calculate',{name:'Travel',refs:{seconds:'clock',rate:'speed'},params:{formula:'rate * seconds',unit:'km'}}),
  makeNode('passed','threshold',{name:'Arrived',refs:{value:'path'},params:{threshold:60}}),
],reports:[{id:'table',name:'Distance',channels:['path','clock'],stepSeconds:5,view:'table'}]}});
const run=(project,id,request={})=>newEngine(satellite).run(project,{id,...request});

test('nested insertion wires typed slots and formula inputs into a derivative on a fresh scenario',()=>{
  const project=createScenario({start,end}), graph=buildGraph(project);
  const draft=draftFor(project,graph,{view:'values'});
  const rate=addStep(graph,draft,'derivative');
  const distance=addStep(graph,draft,'calculate',{into:{id:rate.id,field:'value'},preset:'multiply'});
  const speed=addStep(graph,draft,'constant',{into:{id:distance.id,index:0}});
  Object.assign(speed.params,{value:7,unit:'km/s'});
  const elapsed=addStep(graph,draft,'elapsed',{into:{id:distance.id,index:1}});
  distance.params.unit='km';
  assert.deepEqual(draft.steps.map(s=>s.id),[speed.id,elapsed.id,distance.id,rate.id]);
  assert.deepEqual(draft.channels,[rate.id]);
  assert.deepEqual(parents(distance),[speed.id,elapsed.id]);
  const items=sources(graph,draft);
  assert.equal(wouldCycle(items,rate.id,distance.id),true);
  assert.equal(wouldCycle(items,elapsed.id,distance.id),false);
  const staged=materialize(project,draft);
  assert.equal(staged.graph.unit(rate.id),'km/s');
  assert.equal(staged.graph.unit(distance.id),'km');
  assert.ok(staged.lab.nodes.every(n=>!('bindings' in n)));
  const {id,lab}=finishDraft(project,draft,staged);
  assert.equal(id,rate.id);
  assert.equal(run({...project,lab},id,{time:start+12500,mode:'at'}).value,7);
  assert.equal(project.lab,undefined);
});

test('starting from an existing value composes a new calculation and leaves the original intact',()=>{
  const project=sample(),before=structuredClone(project),graph=buildGraph(project);
  const draft=draftFor(project,graph,{subject:'path'});
  assert.deepEqual(draft.steps,[]);
  assert.deepEqual(draft.channels,['path']);
  const derivative=addStep(graph,draft,'derivative',{source:draft.source});
  assert.equal(derivative.refs.value,'path');
  assert.deepEqual(draft.channels,[derivative.id]);
  draft.channels.push('path');
  draft.name='Motion';draft.step=10;
  const out=finishDraft(project,draft);
  assert.equal(out.run,true);
  assert.equal(out.view,'plot');
  assert.equal(out.lab.reports.length,2);
  const report=run({...project,lab:out.lab},out.id);
  assert.deepEqual(report.series.map(n=>n.unit),['km/s','km']);
  assert.deepEqual(report.series.map(n=>n.values[3]),[4,120]);
  assert.deepEqual(project,before);
});

test('editing an existing table stages detached steps and inputs, then replaces exactly one saved output',()=>{
  const project=sample(),before=structuredClone(project),graph=buildGraph(project);
  const open=()=>draftFor(project,graph,{edit:'table'});
  const draft=open();
  assert.equal(draft.mode,'table');
  assert.deepEqual(draft.steps.map(s=>s.id),['clock','speed','path']);
  const distance=draft.steps.at(-1);
  distance.name='Revised travel';
  distance.bindings[1][0]='speed';
  distance.params.formula='speed * seconds + 1';
  draft.steps[1].params.value=5;
  draft.channels.reverse();draft.step=2;
  const preview=materialize(project,draft);
  assert.equal(run({...project,lab:preview.lab},'path',{time:start+10000,mode:'at'}).value,51);
  assert.deepEqual(project,before);
  assert.equal(open().steps.at(-1).bindings[1][0],'rate');
  assert.equal(open().steps[1].params.value,4);
  const {lab,id,view}=finishDraft(project,draft);
  assert.equal(view,'table');assert.equal(id,'table');
  assert.equal(lab.nodes.length,project.lab.nodes.length);
  assert.equal(lab.reports.length,1);
  const restored=importScenario(exportScenario({...project,lab},{includePrivate:true}));
  const report=run(restored,id);
  assert.deepEqual(report.series.map(s=>s.id),['clock','path']);
  assert.equal(report.times.length,31);
  assert.equal(report.series[1].values[5],51);
  assert.match(reportCSV(report),/Revised travel km/);
  assert.deepEqual(project,before);
});

test('selecting a spacecraft fills the right slot when a receiver comes first and choices are ambiguous',()=>{
  const project=createScenario({start,end,
    records:['1','2'].map((id,i)=>[id,'Object '+id,start,15.5,.001,41,10,15,i*120,0,0,0]),
    targets:[{id:'a',label:'Observer',latitude:0,longitude:0}]});
  const graph=buildGraph(project),draft=draftFor(project,graph,{subject:'sat:2'});
  const elevation=addStep(graph,draft,'elevation',{source:draft.source});
  assert.deepEqual(elevation.refs,{from:'point:a',to:'sat:2'});
  const derived=addStep(graph,draft,'calculate');
  derived.bindings[0][0]='angle';derived.params.formula='max(0, sin(angle))';
  assert.deepEqual(upstreamPoints(sources(graph,draft),derived.id).map(n=>n.id),['point:a']);
  assert.deepEqual(draft.channels,[derived.id]);
  draft.mode='map';
  Object.assign(draft.grid,{north:5,south:0,east:5,west:0,spacing:5,pointId:'point:a',heights:[0,5]});
  const {id,lab}=finishDraft(project,draft);
  const next={...project,lab};
  const result=run(next,id);
  assert.equal(result.sites.length,8);
  assert.equal(result.sites[0].value,run(next,derived.id,{mode:'at'}).value);
  assert.ok(result.sites.every(site=>site.value>=0&&site.value<=1));
  const again=draftFor(next,buildGraph(next),{edit:id});
  assert.equal(again.mode,'map');
  again.grid.heights.push(10);
  assert.deepEqual(next.lab.grids[0].heights,[0,5]);
  again.grid.stat='mean';
  const changed=finishDraft(next,again);
  assert.equal(changed.lab.grids.length,1);
  assert.equal(changed.lab.grids[0].stat,'mean');
  assert.equal(run({...next,lab:changed.lab},id).sites.length,12);
});

test('event outputs require a condition, preserve cadence and retain the event view on edit',()=>{
  const project=sample(),graph=buildGraph(project),draft=draftFor(project,graph,{subject:'path',view:'events'});
  assert.throws(()=>finishDraft(project,draft),/condition or interval/);
  draft.channels.push('passed');draft.step=3;
  const output=finishDraft(project,draft),after={...project,lab:output.lab};
  const report=run(after,output.id);
  assert.deepEqual(report.series[1].intervals,[{start:start+15000,end}]);
  const reopened=draftFor(after,buildGraph(after),{edit:output.id});
  assert.equal(reopened.mode,'events');assert.equal(reopened.step,3);
  assert.deepEqual(reopened.channels,draft.channels);
  assert.equal(reopened.steps.filter(n=>n.id==='path').length,1);
});

test('invalid drafts fail without edits and large valid reports can proceed to streaming',()=>{
  const project=sample(),before=structuredClone(project),graph=buildGraph(project);
  const empty=draftFor(project,graph);
  assert.throws(()=>finishDraft(project,empty),/Choose a calculation/);
  const missing=addStep(graph,empty,'altitude');
  assert.throws(()=>materialize(project,empty),/Spacecraft/);
  missing.name='';
  assert.throws(()=>materialize(project,empty),/Name/);
  const draft=draftFor(project,graph,{edit:'path'}),step=draft.steps.at(-1);
  step.bindings[0][0]='rate';
  assert.throws(()=>materialize(project,draft),/distinct/);
  step.bindings[0][0]='pi';
  assert.throws(()=>materialize(project,draft),/reserved/);
  step.bindings[0]=['seconds','path'];
  assert.throws(()=>materialize(project,draft),/Circular/);
  step.bindings[0]=['seconds','clock'];
  step.params.formula='unknown + 1';
  assert.throws(()=>materialize(project,draft),/unknown/);
  step.params.formula='rate * seconds';
  draft.mode='map';draft.channels.push('clock');
  assert.throws(()=>finishDraft(project,draft),/one scalar/);
  draft.channels.pop();draft.grid.pointId='point:missing';
  assert.throws(()=>finishDraft(project,draft),/missing/);
  draft.mode='table';draft.step=.1;
  assert.equal(finishDraft({...project,end:start+86400000},draft).run,true);
  assert.deepEqual(project,before);
});
