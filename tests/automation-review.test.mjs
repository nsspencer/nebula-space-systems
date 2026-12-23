import test from 'node:test';
import assert from 'node:assert/strict';
import {createScenario,validateScenario} from '../public/scenarios.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';
import {compareMissions,compareBranches,mergeBase,sameMission} from '../public/automation-review.mjs';
import {recoveryWriter,sessionBranch,recoveryInputs} from '../public/automation-recovery.mjs';

const target=(id,latitude)=>({id,label:id,latitude,longitude:4,heightKm:.1});
const scenario=()=>createScenario({name:'Shared',lab:{},workspace:{},targets:[target('Port',3),target('North',4)],targetIndex:1});
const edit=(p,values)=>validateScenario({...p,...values});
const context=()=>({branch:'Design',objective:'Measure access',assumptions:['Fixed stations']});

test('operator selects independent object edits and explicitly resolves a conflicting field',()=>{
  const base=scenario();
  const local=edit(base,{mask:3,targets:[target('Port',12),base.targets[1]]});
  const incoming=edit(base,{mask:5,name:'Incoming',targets:[target('Port',15),target('East',7),target('North',8)],targetIndex:2});
  const {changes,apply}=compareMissions(base,local,incoming);
  assert.deepEqual(changes.filter(c=>c.conflict).map(c=>c.path).sort(),['Target · Port · Port','mask']);
  const keep=apply(changes.filter(c=>!c.conflict).map(c=>c.index));
  assert.equal(keep.mask,3);
  assert.equal(keep.name,'Incoming');
  assert.deepEqual(keep.targets.map(t=>t.latitude),[12,7,8]);
  assert.equal(keep.targetIndex,2);
  assert.ok(sameMission(apply(changes.map(c=>c.index)),incoming));
  assert.deepEqual(local.targets.map(t=>t.latitude),[12,4]);
  assert.throws(()=>apply([]),/Select/);
  assert.throws(()=>apply([9000]),/Unknown/);
});

test('partial deletion cannot silently change target identity and reordered lists are atomic',()=>{
  const base=scenario(),drop=edit(base,{targets:[base.targets[0]],targetIndex:0});
  const {changes,apply}=compareMissions(base,base,drop);
  const removal=changes.find(c=>c.kind==='Remove');
  assert.throws(()=>apply([removal.index]),/missing/);
  assert.ok(sameMission(apply(changes.map(c=>c.index)),drop));
  const flip=edit(base,{targets:base.targets.slice().reverse(),targetIndex:0});
  assert.deepEqual(compareMissions(base,base,flip).changes.map(c=>c.path),['targets']);
});

test('fork comparison requires the exact same ancestor or direct parent',()=>{
  const project=scenario(),main=sessionBranch({project,context:context()});
  const a=sessionBranch({project,context:context(),restored:main});
  const b=sessionBranch({project,context:context(),restored:main});
  assert.equal(mergeBase(a,b),project);
  assert.equal(mergeBase(main,a),project);
  assert.equal(mergeBase(a,main),project);
  assert.throws(()=>mergeBase(a,a),/another/);
  assert.throws(()=>mergeBase(a,{...b,base:edit(project,{mask:10})}),/shared/);
  assert.throws(()=>mergeBase(a,sessionBranch({project,context:context()})),/shared/);
  const frozen={...a,version:true,project};
  const restore=compareBranches(main,edit(project,{name:'Edited'}),frozen);
  assert.equal(restore.apply([0]).name,'Shared');
  for(const row of [a,b,frozen]){
    assert.throws(()=>compareBranches(main,project,{...row,family:'other'}),/shared/);
    assert.throws(()=>compareBranches({...main,family:undefined},project,{...row,family:undefined}),/shared/);
  }
  assert.throws(()=>compareBranches(a,project,frozen),/another/);
});

test('fresh grants filter archived payloads even on disconnect before lazy workflow initialization',async()=>{
  const workflows={version:1,grants:['read','run','write'],runs:[{id:'sweep',data:'private'}]};
  const study={id:'design',data:'private'};
  const archived={workflows,study};
  assert.deepEqual(recoveryInputs(archived,['write','read','run']),{workflows,study,withheld:false});
  assert.deepEqual(recoveryInputs(archived,['read','run']),{workflows:undefined,study,withheld:true});
  const grants=['read'],resume=recoveryInputs(archived,grants);
  assert.deepEqual(resume,{workflows:undefined,study:undefined,withheld:true});
  const session=createAutomationSession({initial:scenario(),grants,workflows:resume.workflows});
  const branch=sessionBranch({project:session.snapshot(),context:context()});
  const rows=[];
  const writer=recoveryWriter({session,branch,save:row=>rows.push(structuredClone(row))});
  const finish=writer.end();
  session.close();
  await finish;
  assert.equal(rows.length,1);
  assert.equal(rows[0].study,undefined);
  assert.equal(rows[0].workflows,undefined);
  assert.equal(archived.workflows.runs[0].data,'private');
});

test('recovered branch retains receipts and objective, rejects stale merges, permits undo, rechecks permissions',async()=>{
  const ctx=context(),session=createAutomationSession({initial:scenario(),grants:['read','write'],context:ctx});
  const base=session.snapshot(),branch=sessionBranch({project:base,context:ctx});
  const rows=[];
  const writer=recoveryWriter({session,branch,save:row=>rows.push(structuredClone(row))});
  const {revision}=session.inspectLocal(false);
  const args={revision,objective:'Launch service',assumptions:['Ground mask 6 deg']};
  const update=await session.call('of_session',args,{requestKey:'objective.1'});
  assert.equal(update.ok,true);
  session.applyLocal(edit(base,{mask:6}),revision);
  assert.throws(()=>session.applyLocal(base,revision),/revision/);
  assert.equal(session.snapshot().mask,6);
  const undo=await session.call('of_history',{revision:session.inspectLocal(false).revision,direction:'undo'});
  assert.equal(undo.ok,true);assert.equal(session.snapshot().mask,0);
  const finish=writer.end();
  session.close();
  await finish;
  const [saved]=rows;
  assert.equal(saved.context.objective,'Launch service');
  for(const k of ['grants','token','code','port'])assert.ok(!(k in saved));
  const recovered=createAutomationSession({initial:saved.project,context:saved.context,restoredRevision:saved.revision,retries:saved.retries,grants:['read','write']});
  assert.equal((await recovered.call('of_session',args,{requestKey:'objective.1'})).error.code,'ALREADY_APPLIED');
  recovered.setPaused(true);
  assert.equal((await recovered.call('of_new',{})).ok,false);
  assert.equal((await recovered.call('of_status')).data.paused,true);
  recovered.close();
  const read=createAutomationSession({initial:saved.project,restoredRevision:saved.revision,retries:saved.retries});
  assert.throws(()=>read.applyLocal(base,saved.revision),/grant/);
  assert.equal((await read.call('of_session',args,{requestKey:'objective.1'})).error.code,'DENIED');
  assert.equal((await read.call('of_status',{},{requestKey:'objective.1'})).error.code,'DENIED');
  read.close();
});

test('storage pressure coalesces edits and preserves final snapshot before disconnect',async()=>{
  const session=createAutomationSession({initial:scenario(),grants:['read','write']});
  const branch=sessionBranch({project:session.snapshot(),context:context()});
  const rows=[];
  let unblock;
  const gate=new Promise(resolve=>{unblock=resolve});
  const writer=recoveryWriter({session,branch,save:async row=>{await gate;rows.push(row)}});
  writer.mark();const saved=writer.flush();
  for(let mask=1;mask<=12;mask++){
    session.applyLocal(edit(branch.base,{mask}),session.inspectLocal(false).revision);
    writer.mark();
  }
  const end=writer.end();
  session.close();unblock();
  await Promise.all([saved,end]);
  assert.deepEqual(rows.map(x=>[x.serial,x.project.mask]),[[1,0],[2,12]]);
});
