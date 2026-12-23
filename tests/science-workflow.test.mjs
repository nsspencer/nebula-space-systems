import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';
import {workflowRunner,validateWorkflow} from '../public/automation-workflow.mjs';
import {compareMissions,sameMission} from '../public/automation-review.mjs';
import {scienceGuide,scienceWorkflow,fitData} from '../public/science-contract.mjs';
import {publicReferences} from '../bridge/reference.mjs';
import {recoveryInputs} from '../public/automation-recovery.mjs';

function bench(t,options={}){
  let count=0;
  const session=createAutomationSession({grants:['read','write','run'],worker:(data,signal,receive)=>{
    assert.equal(data.type,'transform');
    count++;
    return analyzeTables(data,receive);
  },...options});
  t.after(()=>session.close());
  const revision=()=>session.inspectLocal(false).revision;
  const runner=(checkpoint,document=scienceWorkflow())=>workflowRunner(document,session,()=>{},{shared:true,revision,checkpoint});
  const call=async(tool,args)=>{
    const r=await session.call(tool,args);
    assert.equal(r.ok,true,tool+' '+JSON.stringify(r.error));
    return r.data;
  };
  const edit=args=>call('of_custom',{...args,commit:true,revision:revision()});
  return {session,revision,runner,call,edit,count:()=>count};
}

test('bridge resource and Studio catalog use identical scientific definitions and executable workflow v2',async t=>{
  const {call,count,session}=bench(t);
  const {rows:[guide]}=await call('of_catalog',{section:'science'});
  assert.deepEqual(guide,scienceGuide());
  assert.deepEqual(publicReferences().science.workflow,guide.workflow);
  const validated=await call('of_workflow',{mode:'validate',document:guide.workflow});
  assert.deepEqual(validated,validateWorkflow(guide.workflow));
  assert.ok(validated.plan.filter(s=>s.id==='define'||s.id==='retain').every(s=>!s.parallel));
  const {id}=await call('of_workflow',{mode:'start',document:guide.workflow});
  let status;
  for(let i=0;i<125;i++){
    status=await call('of_workflow',{mode:'status',id});
    if(status.state!=='running')break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(status.state,'complete',JSON.stringify(status.error));
  assert.equal(count(),1);
  const result=await call('of_workflow',{mode:'result',id,step:'output'});
  assert.deepEqual(result.data.rows.map(r=>r[2]),[22,22,28,30,38]);
  assert.equal(session.snapshot().science.runs.length,1);
});

test('a checkpoint reopens only retained immutable outputs and executes no old scripts',async t=>{
  const b=bench(t),runner=b.runner();
  const retain=scienceWorkflow().steps.findIndex(s=>s.id==='retain');
  for(let i=0;i<retain;i++)await runner.step();
  assert.equal(runner.index,retain);
  const unsaved=runner.snapshot();
  const privateState=b.session.snapshot();
  const fresh=bench(t,{initial:privateState,restoredRevision:b.revision()});
  await assert.rejects(fresh.runner(unsaved).run(),/STALE/);
  assert.equal(fresh.count(),0);
  await runner.step();
  const saved=runner.snapshot();
  const project=b.session.snapshot();
  assert.equal(saved.unsafe,false);
  const restored=bench(t,{initial:project,restoredRevision:b.revision()});
  const resume=restored.runner(saved);
  assert.equal(restored.count(),0);
  assert.equal(restored.session.inspectLocal().jobs.length,0);
  await resume.run();
  assert.equal(resume.replayCount,1);
  assert.equal(restored.count(),0);
  assert.deepEqual(resume.result('output').data.rows.map(r=>r[2]),[22,22,28,30,38]);
  const malicious=structuredClone(saved);
  malicious.recipes[0][1].args.mode='run';
  await assert.rejects(restored.runner(malicious).run(),/STALE/);
  const recovery=recoveryInputs({workflows:{version:1,grants:['read','run','write'],runs:[saved]}},['read']);
  assert.equal(recovery.workflows,undefined);
  assert.equal(recovery.withheld,true);
});

test('branch review imports only accepted files and explicitly selected evidence',async t=>{
  const b=bench(t),base=b.session.snapshot();
  await b.runner().run();
  await b.edit({mode:'capture',id:'privateDraft',dataset:{...fitData(),rows:[[0,7302]]}});
  const incoming=b.session.snapshot(),{changes,apply}=compareMissions(base,base,incoming);
  assert.ok(changes.some(c=>c.path.startsWith('Custom analysis')));
  assert.ok(changes.some(c=>c.path.startsWith('Retained run')));
  assert.ok(changes.some(c=>c.path.startsWith('Dataset')));
  const privateDigest=incoming.science.datasets.find(d=>d.id==='privateDraft').digest;
  const data=incoming.science.files[privateDigest].pages[0].data;
  assert.ok(data&&!JSON.stringify(changes).includes(data));
  const take=changes.filter(c=>!c.path.includes('privateDraft')).map(c=>c.index);
  const accepted=apply(take);
  assert.equal(accepted.science.datasets.length,1);
  assert.equal(accepted.science.runs.length,1);
  assert.ok(!Object.hasOwn(accepted.science.files,privateDigest));
  assert.ok(sameMission(apply(changes.map(c=>c.index)),incoming));
  const onlyDefinition=changes.find(c=>c.path.startsWith('Custom analysis')).index;
  assert.throws(()=>apply([onlyDefinition]),/Missing dataset/);
  assert.equal(base.science?.runs.length??0,0);
});

test('live edits remain local to their session through decline, preview, undo and operator changes',async t=>{
  let edits=0,allow=false,operator;
  const live={mode:'live',read:()=>({}),follow:()=>false,subscribe:fn=>{operator=fn},
    apply:async(next,{guard})=>{
      edits++;
      if(!allow)throw Object.assign(Error('Declined'),{code:'DECLINED'});
      guard();return next;
    }};
  const b=bench(t,{live}),peer=bench(t,{initial:b.session.snapshot()});
  const capture={mode:'capture',id:'observations',dataset:fitData()};
  await b.call('of_custom',capture);
  assert.equal(edits,0);
  const denied=await b.session.call('of_custom',{...capture,commit:true,revision:b.revision()});
  assert.equal(denied.error.code,'DECLINED');
  assert.equal((await b.call('of_custom',{mode:'list'})).datasets.length,0);
  allow=true;
  await b.edit(capture);
  assert.equal((await b.call('of_custom',{mode:'list'})).datasets.length,1);
  assert.equal((await peer.call('of_custom',{mode:'list'})).datasets.length,0);
  const opened=await b.call('of_custom',{mode:'open',id:'observations'});
  await b.call('of_wait',{job:opened.id});
  const foreign=await peer.session.call('of_custom',{mode:'capture',job:opened.id,id:'copy'});
  assert.equal(foreign.error.code,'NO_JOB');
  await b.call('of_history',{revision:b.revision(),direction:'undo'});
  assert.equal((await b.call('of_custom',{mode:'list'})).datasets.length,0);
  await b.call('of_history',{revision:b.revision(),direction:'redo'});
  assert.equal((await b.call('of_custom',{mode:'list'})).datasets.length,1);
  operator('edit',{...b.session.snapshot(),name:'Operator edit'});
  const undo=await b.session.call('of_history',{revision:b.revision(),direction:'undo'});
  assert.equal(undo.error.code,'NO_HISTORY');
});
