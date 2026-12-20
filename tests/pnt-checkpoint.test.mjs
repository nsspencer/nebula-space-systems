import assert from 'node:assert/strict';
import test from 'node:test';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {pntExecution,runEnsemble,runPnt,caseSummary} from '../public/pnt-model.mjs';

function collect(steps){
  const visits=[];
  for(;;){
    const {done,value}=steps.next();
    if(done)return {...value,visits};
    visits.push([value.part,value.i]);
  }
}
function pause(steps,part,i){
  for(;;){
    const step=steps.next();
    assert.equal(step.done,false,'missed '+part+' at '+i);
    if(step.value.part===part&&step.value.i===i)return structuredClone(step.value.checkpoint());
  }
}
test('PNT resumes the rolling fit across an outage without replaying solved receiver epochs',()=>{
  const p=pntExample(),bank=p.workspace.pnt;
  bank.studies[0].fitS=600;
  const expected=runEnsemble(p,bank,lib);
  const saved=pause(pntExecution(p,bank,lib),'base',128);
  assert.equal(saved.partial.rows.length,128);
  for(const i of [128,192]){
    const checkpoint=i===128?saved:pause(pntExecution(p,bank,lib,{saved}),'base',192);
    const resumed=collect(pntExecution(p,bank,lib,{saved:checkpoint}));
    assert.deepEqual(resumed.visits[0],['base',i]);
    assert.deepEqual(resumed.result,expected.result);
    for(const j of [0,119,179,180,480])assert.deepEqual(resumed.inspect(j),expected.inspect(j));
  }
  assert.equal(saved.partial.rows.length,128);
  bank.studies[0].seed++;
  assert.throws(()=>collect(pntExecution(p,bank,lib,{saved})),/inputs changed/);
  bank.studies[0].seed--;
  assert.throws(()=>collect(pntExecution(p,bank,lib,{saved,compare:true})),/inputs changed/);
  p.targets[0].latitude++;
  assert.throws(()=>collect(pntExecution(p,bank,lib,{saved})),/inputs changed/);
});

test('PNT reuses completed Monte Carlo trials and comparison summaries, including antenna history',()=>{
  const p=pntExample(true),bank=p.workspace.pnt;
  bank.studies=bank.studies.slice(0,3);
  for(const c of bank.studies){c.durationS=1800;c.stepS=10;}
  bank.studies[0].trials=4;
  const expected=runEnsemble(p,bank,lib);
  expected.result.comparisons=bank.studies.map(c=>caseSummary(runPnt(p,{...bank,active:c.id},lib).result));
  const step=saved=>pntExecution(p,bank,lib,{compare:true,saved});
  const trial=pause(step(),'trial 3',64);
  assert.equal(trial.draws.length,2);
  assert.equal(trial.base.rows.length,181);
  const once=collect(step(trial));
  assert.deepEqual(once.visits[0],['trial 3',64]);
  assert.deepEqual(once.result,expected.result);
  const saved=pause(step(trial),'comparison 3',128);
  assert.equal(saved.draws.length,4);
  assert.equal(saved.comparisons.length,2);
  const resumed=collect(step(saved));
  assert.deepEqual(resumed.visits,[['comparison 3',128]]);
  assert.deepEqual(resumed.result,expected.result);
  for(const i of [148,19,119,180])assert.deepEqual(resumed.inspect(i),expected.inspect(i));
});
