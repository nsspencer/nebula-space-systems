import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {createScenario,applyActions} from '../analysis.mjs';
import {buildGraph} from '../public/lab-engine.mjs';
import {createEvaluator} from '../public/components.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {scienceDigest} from '../public/science-digest.mjs';
import {controllerPlan,simulateController,attachTrace} from '../public/behavior-python.mjs';
import {pythonHistory,traceIndex,checkSamples} from '../public/behavior-trace.mjs';
import {compileBehavior} from '../public/behavior.mjs';
import {pythonGuide} from '../public/behavior-library.mjs';

const start=Date.UTC(2026,0,1),end=start+60000;
const evaluate=project=>createEvaluator({project,library:lib,objects:buildGraph(project).objects});
const component=(id,op,params,refs={controller:'ctrl'})=>({action:'insert',kind:'component',id,spec:{op,params,refs,name:id}});
const program={version:1,states:['Charge','Survey'],memory:{seen:0},python:{
  source:'raise RuntimeError("Opening saved data should not execute")',channels:['gain'],directions:['aim']}};
const params={stepSeconds:1,engine:'python',program:JSON.stringify(program)};
const build=()=>applyActions(createScenario({start,end,epoch:start}),{version:1,commands:[
  component('gate','window',{startSeconds:1,endSeconds:3},{}),
  component('ctrl','behavior',params,{active:'gate'}),
  component('enabled','behaviorMode',{key:'Survey'}),
  component('axis','behaviorDirection',{key:'aim'}),
  component('value','behaviorValue',{key:'gain'})
]},lib).project;
const traceFor=p=>{
  const data=[[[1,0,1,0,0,3,0,0,1],[2,0,1,2,1,4,3,4,0]],[0,[1,0,1,1,1,7,0,0,1]]];
  const plan=controllerPlan(p,'ctrl');
  for(let i=4;i<plan.ticks;i++)(data[Math.floor(i/2)]??=[]).push([1,i-3,0,0,1,7,0,0,1]);
  const pages=data.map(d=>JSON.stringify(d));
  const trace={version:1,count:plan.ticks,pageSize:2,key:plan.key,environment:plan.environment.digest,pages,hashes:pages.map(scienceDigest)};
  return {...trace,digest:traceIndex(trace)};
};

test('no approval on open, a single command trace drives intervals, scalars and normalized TEME vectors across project reloads',()=>{
  const project=build(),trace=traceFor(project);
  assert.equal(evaluate(project).at('ctrl',start),null);
  const loaded=importScenario(exportScenario(attachTrace(project,'ctrl',trace),{includePrivate:true}));
  assert.equal(controllerPlan(loaded,'ctrl').trace,'current');
  const e=evaluate(loaded);
  assert.equal(e.at('ctrl',start+3000),1);
  assert.equal(e.at('value',start+1999),4);
  assert.equal(e.at('enabled',start+2000),null);
  assert.equal(e.at('axis',start+1000)[1],.8);
  assert.deepEqual(e.intervals('enabled',start,end,20),[{start:start+1000,end:start+2000}]);
  assert.equal(e.at('ctrl',start),1);
});
test('changing an input, code, clock or interval invalidates the trace, presentation edits do not',()=>{
  const p=build(),trace=traceFor(p);
  const q=attachTrace(p,'ctrl',trace);
  q.name='Renamed';q.time=start+1000;
  q.lab.nodes[1].params.program=JSON.stringify({...program,initial:'Charge',constants:{},python:{...program.python,seed:0,packages:[]}});
  assert.equal(controllerPlan(q,'ctrl').trace,'current');
  for(const edit of [
    x=>x.lab.nodes[0].params.endSeconds=2,
    x=>x.lab.nodes[1].params.program=JSON.stringify({...program,python:{...program.python,source:'pass'}}),
    x=>x.lab.nodes[1].params.stepSeconds=.5,
    x=>x.end+=1000
  ]){
    const x=structuredClone(q);edit(x);
    assert.equal(controllerPlan(x,'ctrl').trace,'stale');
    assert.equal(evaluate(x).at('ctrl',start+1500),null);
    assert.throws(()=>attachTrace(x,'ctrl',trace),/changed/);
  }
});
test('command replay is lazy, input inspection is explicit and corrupt pages fail closed',()=>{
  const p=build(),trace=traceFor(p);
  const m=compileBehavior(params,{active:'interval'});
  let evaluations=0;
  const h=pythonHistory(m,start,end,{pythonTrace:trace,controllerKey:trace.key},()=>{evaluations++;return true});
  assert.equal(h(start).values.mode,1);
  assert.equal(h(start+1000).directions.aim[1],.8);
  assert.equal(evaluations,0);
  assert.equal(h(start+1000).values.active,1);
  assert.equal(evaluations,1);
  trace.pages[1]='[]';
  assert.throws(()=>h(start+2000),/integrity/);
  for(const row of [[3,0,1,0,0,3,0,0,1],[1,0,1,0,0,NaN,0,0,1],1,{},[]])assert.throws(()=>checkSamples([row],1,m));
});
test('incompatible programs, packages and resource budgets cannot invoke Python',async()=>{
  const p=build();
  const simulate=limits=>simulateController(p,'ctrl',{limits,signal:new AbortController().signal});
  await assert.rejects(simulate({memoryMiB:1}),{code:'PYTHON_MEMORY'});
  await assert.rejects(simulate({}),{code:'DENIED'});
  await assert.rejects(simulateController(p,'ctrl',{signal:AbortSignal.abort()}),{name:'AbortError'});
  p.lab.nodes[1].params.program=JSON.stringify({...program,python:{...program.python,packages:['unbundled']}});
  assert.throws(()=>controllerPlan(p,'ctrl'),{code:'UNSUPPORTED_DEPENDENCY'});
  assert.throws(()=>compileBehavior({...params,engine:'auto'}),/Python runtime/);
  assert.throws(()=>compileBehavior({...params,program:JSON.stringify({...program,rules:[]})}),/Unexpected/);
  assert.throws(()=>compileBehavior({...params,program:JSON.stringify({...program,python:{source:'pass',channels:['seen']}})}),/already in use/);
});
test('the MCP recipe exposes a sub-report cadence, declared inputs and the exact preflight budget',()=>{
  const p=applyActions(createScenario({start,end:start+600000}),pythonGuide().example,lib).project;
  const plan=controllerPlan(p,'control');
  assert.equal(plan.ticks,12001);
  assert.ok(plan.pages>1&&plan.estimate.memoryMiB>100);
  assert.equal(plan.trace,'missing');
  assert.equal(evaluate(p).at('axisZ',start),null);
});
