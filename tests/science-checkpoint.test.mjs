import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeTables} from '../public/automation-reports.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';
import {studyJournal} from '../public/science-checkpoint.mjs';
import {openScienceStore} from '../public/science-store.mjs';

const observations=values=>({mode:'capture',id:'samples',dataset:{version:1,name:'Signal',columns:[{id:'x',unit:'m'}],rows:values.map(x=>[x])}});
const data=observations([0,1,2,3,4]);
const study={mode:'monteCarlo',count:9,seed:123,variables:[{id:'lower',min:0,max:4}],
  objective:{output:'output',column:'retained',direction:'max'},constraints:[{output:'output',column:'retained',max:3}]};
const d={id:'screen',name:'Screen observations',version:1,engine:'transform',inputs:[{id:'input',dataset:data.id}],
  parameters:[{id:'lower',value:0,unit:'m'}],defaults:{study,checkpointEvery:2},
  spec:{version:1,filters:[{column:'x',op:'ge',value:{$parameter:'lower'}}],aggregates:[{op:'count',id:'retained'}]},
  outputs:[{id:'output',kind:'scalar',columns:[{id:'retained',unit:'1'}]}]};

function setup(t,initial,stop){
  let cases=0;
  const session=createAutomationSession({initial,restoredRevision:initial?'test-reopen':undefined,grants:['read','write','run'],worker:async(data,signal,emit)=>{
    assert.equal(data.type,'transform');
    if(++cases===stop)throw Object.assign(Error('Test interruption'),{code:'INTERRUPTED'});
    return analyzeTables(data,emit);
  }});
  t.after(()=>session.close());
  const call=async(args,tool='of_custom')=>{
    const reply=await session.call(tool,args);
    assert.equal(reply.ok,true,JSON.stringify(reply.error));
    return reply.data;
  };
  const edit=args=>call({...args,revision:session.inspectLocal(false).revision,commit:true});
  const run=async(args,code)=>{
    const {id:job}=await call(args);
    const done=await call({job},'of_wait');
    if(code){assert.equal(done.error?.code,code,JSON.stringify(done.error));return}
    assert.equal(done.state,'complete',JSON.stringify(done.error));
    const out=await call({job},'of_results');
    const run=(await edit({mode:'retain',job})).preview.runs.at(-1);
    return {rows:out.rows,best:run.best,feasible:run.feasible,outputs:run.outputs};
  };
  return {call,edit,session,run,count:()=>cases};
}
async function interrupted(t){
  const b=setup(t,undefined,6);
  await b.edit(data);await b.edit({mode:'define',definition:d});
  const {estimate}=await b.call({mode:'estimate',id:d.id,useDefaultStudy:true});
  assert.equal(estimate.cases,9);
  assert.ok(estimate.peakBytes>estimate.expandedBytes&&estimate.expandedBytes>estimate.inputBytes);
  assert.equal(b.count(),0);
  await b.run({mode:'run',id:d.id,useDefaultStudy:true},'INTERRUPTED');
  const {checkpoints}=await b.call({mode:'storage'});
  assert.equal(checkpoints.length,1);
  const [saved]=checkpoints;
  assert.equal(saved.completed,4);assert.equal(saved.total,9);assert.ok(saved.compatible);
  assert.equal(b.session.snapshot().science.runs.length,0);
  const snapshot=JSON.parse(JSON.stringify(b.session.snapshot()));
  b.session.close();
  return {snapshot,id:saved.id};
}
test('a fresh session resumes only remaining cases with exact seeded measurements and signature',async t=>{
  const {snapshot,id}=await interrupted(t);
  const fork=createAutomationSession({initial:snapshot,grants:['read','run']});
  t.after(()=>fork.close());
  assert.deepEqual((await fork.call('of_custom',{mode:'storage'})).data.checkpoints,[]);
  const b=setup(t,snapshot);
  await b.edit({mode:'style',id:'output/screen/study',settings:{color:'#fab700'}});
  const resumed=await b.run({mode:'resume',id});
  assert.equal(b.count(),5);
  assert.equal((await b.call({mode:'storage'})).checkpoints.length,0);
  const uninterrupted=await b.run({mode:'run',id:d.id,study});
  assert.equal(b.count(),14);
  assert.deepEqual(resumed,uninterrupted);
  assert.equal((await b.call({mode:'storage'})).checkpoints.length,0);
  const reused=await b.run({mode:'run',id:d.id,refresh:true});
  assert.equal(reused.rows.length,1);
  await b.run({mode:'run',id:d.id,refresh:true});
  assert.equal(b.count(),15);
});
test('edited inputs refuse resume before dispatch and purge requires the correct revision and scope',async t=>{
  const {snapshot,id}=await interrupted(t);
  const b=setup(t,snapshot);
  await b.edit(observations([0,7]));
  assert.equal((await b.call({mode:'storage'})).checkpoints[0].compatible,false);
  const failure=await b.session.call('of_custom',{mode:'resume',id});
  assert.equal(failure.error?.code,'STALE');
  assert.equal(b.count(),0);
  const preview=await b.call({mode:'purge',id});
  assert.equal(preview.committed,false);assert.equal(preview.preview.completed,4);
  const bad=await b.session.call('of_custom',{mode:'purge',id,commit:true,revision:'wrong'});
  assert.equal(bad.error?.code,'STALE');
  const limited=createAutomationSession({initial:snapshot,grants:['read','run']});
  t.after(()=>limited.close());
  const denied=await limited.call('of_custom',{mode:'purge',all:true,commit:true,revision:limited.inspectLocal(false).revision});
  assert.equal(denied.error?.code,'DENIED');
  await b.edit({mode:'purge',id});
  assert.equal((await b.call({mode:'storage'})).checkpoints.length,0);
  assert.equal((await b.call({mode:'list'})).datasets.length,1);
});
test('tampered checkpoint values refuse resume and failed writes do not advance a journal',async t=>{
  const {snapshot,id}=await interrupted(t);
  const b=setup(t,snapshot);
  const store=await openScienceStore(snapshot.id);
  try{
    const key='case:'+id+':0';
    const part=await store.get(key);
    part.values[0].values[0].value=123456;
    await store.put(key,part);
    await b.run({mode:'resume',id},'CHECKPOINT_INTEGRITY');
    assert.equal(b.count(),0);
    await b.edit({mode:'purge',all:true});
  }finally{store.close()}
  const writes=[];
  const journal=studyJournal({count:3,summary:{digest:'test'}},{name:'Example',id:'example'},{},{digest:'env'},study,{
    store:{async put(k){writes.push(k);throw Error('Disk full')}},guard(){},signal:new AbortController().signal,
    checkpointIdentity:'inputs',checkpointEvery:1
  });
  await assert.rejects(journal.record(1,'case1',[]),/Disk full/);
  assert.equal(writes.length,1);assert.match(writes[0],/^case:/);
});
