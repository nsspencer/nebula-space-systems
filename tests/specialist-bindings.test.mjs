import test from 'node:test';
import * as satellite from 'satellite.js';
import assert from 'node:assert/strict';
import {createScenario,applyActions} from '../analysis.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {commands,pnt,start,end,move} from './specialist-fixture.mjs';
import {specialistPlan} from '../public/specialist-state.mjs';
import {bindSpecialist,specialistStatus,refreshSpecialists} from '../public/specialist-bindings.mjs';
import {studyFields} from '../public/study-outputs.mjs';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {registry} from '../public/studio-registry.mjs';

const edit=(p,...commands)=>applyActions(p,{version:1,commands}).project;
const object={id:'time',request:pnt,quantity:'history/timingNs'};
const setup=()=>{
  const p=edit(createScenario({name:'Clock',start,end}),...commands);
  const run=specialistPlan(p,buildGraph(p),pnt).run;
  // Deliberately synthetic samples to isolate contract and stale behavior.
  // specialist-automation.browser.mjs runs the real browser propagators.
  const fields=studyFields(run,[{id:'history',title:'Clock',rows:[{time:start,v:7},{time:start+30000,v:8},{time:start+120000,v:12}],
    gapSeconds:30,columns:{timingNs:['Time','ns','linear',r=>r.v]}}]);
  return {p,result:{run,fields}};
};
const evalAt=(p,time=start,id='time')=>newEngine(satellite).run(p,{id,time,mode:'at'}).value;
test('live study channels retain physical interpolation, validity, evidence and source dependencies',async()=>{
  const {p,result}=setup();
  const {project:q}=await bindSpecialist(p,object,{result});
  const {project:r}=await bindSpecialist(q,{...object,id:'copy',behavior:'frozen'},{result});
  const round=importScenario(exportScenario(r,{includePrivate:true}));
  assert.equal(evalAt(round,start+15000),7.5);
  assert.equal(evalAt(round,start+60000),null);
  assert.equal(evalAt(round,start+150000),null);
  assert.equal(registry(round).provider('time').state,'current');
  const impact=registry(round).impact('@pnt:main');
  assert.ok(impact.affected.some(v=>v.id==='time'));
  assert.ok(impact.preserved.some(v=>v.id==='copy'));
  assert.ok(!impact.preserved.some(v=>v.id==='time'));
  const changed=edit(round,move);
  assert.equal(specialistStatus(changed)[0].state,'stale');
  assert.throws(()=>evalAt(changed),/stale/);
  assert.equal(evalAt(changed,start,'copy'),7);
  assert.deepEqual((await refreshSpecialists(round)).updated,[]);
  await assert.rejects(bindSpecialist(changed,{...object,id:'stale-copy'},{result}),/changed/);
});

test('source removal, clock edits and channel edits fail closed, unrelated clocks stay current',async()=>{
  const {p,result}=setup();
  const {project}=await bindSpecialist(p,object,{result});
  const clock=id=>project.workspace.pnt.clocks.find(c=>c.id===id);
  clock('quartz').whitePpb+=1;
  assert.equal(evalAt(project),7);
  clock('oven').whitePpb+=1;
  assert.throws(()=>evalAt(project),/stale/);
  project.workspace.pnt.studies.length=0;
  assert.equal(specialistStatus(project)[0].state,'unavailable');
  assert.throws(()=>evalAt(project),/unavailable/);
  await assert.rejects(refreshSpecialists(project),/Restore/);
  const other=await bindSpecialist(p,object,{result});
  other.project.lab.nodes.find(n=>n.id==='time').params.csv='2024-04-14T00:00:00Z,1\n2024-04-14T00:01:00Z,2';
  assert.throws(()=>evalAt(other.project),/modified/);
  const ctl=new AbortController();ctl.abort();
  await assert.rejects(bindSpecialist(p,object,{signal:ctl.signal}),{name:'AbortError'});
});
