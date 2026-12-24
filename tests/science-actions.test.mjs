import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';
import {fitData,fitExample} from '../public/science-contract.mjs';

const capture={mode:'capture',id:'sample',dataset:fitData()};
const define={mode:'define',definition:{version:1,id:'clone',engine:'transform',name:'Copy',spec:{version:1},
  parameters:[{id:'gain',value:1,min:0}],inputs:[{id:'x',dataset:'sample'}],outputs:[{id:'data'}]}};
const change=(path,value)=>({mode:'patch',id:'clone',changes:[{path,op:'set',value}]});
const edits=[capture,define,change('parameters.gain.value',2)];
const batch={mode:'batch',edits};

function bench(t,grants=['read','write','run','export']){
  let count=0;
  const s=createAutomationSession({grants,worker:(input,signal,emit)=>{count++;return analyzeTables(input,emit)}});
  t.after(()=>s.close());
  const rev=()=>s.inspectLocal(false).revision;
  const invoke=a=>s.call('of_custom',a);
  const call=async(args,name='of_custom')=>{
    const r=await s.call(name,args);
    assert.ok(r.ok,JSON.stringify(r.error));
    return r.data;
  };
  const commit=args=>call({...args,revision:rev(),commit:true});
  return {rev,invoke,commit,call,executions:()=>count};
}
test('stage an ordered plan, preview immutable state, commit once and undo once',async t=>{
  const {rev,invoke,commit,call,executions}=bench(t);
  const before=rev(),{plan}=await call({mode:'plan',edits,id:'clone'});
  assert.equal(plan.valid,true,JSON.stringify(plan.issues));
  assert.equal(plan.revision,before);
  assert.ok(plan.dependencies.includes('dataset:sample'));
  assert.ok(plan.estimate.peakBytes>0);
  assert.equal(plan.steps[0].requiresApproval,false);
  assert.equal(executions(),0);
  const dry=await call(batch);
  assert.ok(dry.preview.affected.includes('analysis:clone'));
  assert.equal((await call({mode:'list'})).definitions.length,0);
  assert.equal(rev(),before);
  const c=await commit(batch);
  assert.deepEqual(c.preview,dry.preview);
  assert.notEqual(rev(),before);
  assert.equal((await call({mode:'inspect',id:'clone'})).definition.parameters[0].value,2);
  assert.equal((await invoke({...batch,commit:true,revision:before})).error.code,'STALE');
  await call({direction:'undo',revision:rev()},'of_history');
  const list=await call({mode:'list'});
  assert.deepEqual(list.definitions,[]);
  assert.deepEqual(list.datasets,[]);
});
test('reject escape paths, invalid settings, hidden executions and per-item writes without leaking staged changes',async t=>{
  const {rev,invoke,call}=bench(t),before=rev();
  for(const bad of [change('__proto__.bad',1),change('parameters.0.constructor',2),change('id','x'),change('parameters.gain.value',-2),
    change('parameters.0.unrecognized',false),{...define,commit:false},{...capture,job:'fake'},batch,{mode:'run',id:'clone'},
    {mode:'purge',all:true},{mode:'patch',id:'clone',changes:[{path:'spec',op:'remove',value:true}]}]){
    const edits=[capture,define,bad],r=await invoke({mode:'batch',edits,revision:before,commit:true});
    assert.equal(r.ok,false,JSON.stringify(bad));
    assert.match(r.error.path,/^edits\[2\]/);
    const {plan}=await call({mode:'plan',id:'clone',edits});
    assert.equal(plan.valid,false);
    assert.ok(plan.issues[0].hint);
    assert.equal(rev(),before);
  }
  assert.equal((await call({mode:'list'})).datasets.length,0);
});
test('patch by ID and index and reject missing write authority',async t=>{
  const {rev,invoke}=bench(t,['read','run']);
  assert.equal((await invoke({...batch,commit:true,revision:rev()})).error.code,'DENIED');
  const {commit,call}=bench(t);
  await commit(batch);
  const args=change('parameters.0.value',5);
  args.changes.push({op:'remove',path:'parameters.gain.min'});
  const response=await commit(args);
  assert.equal(response.preview.edits[0].changed.length,2);
  assert.deepEqual((await call({mode:'inspect',id:'clone'})).definition.parameters,[{id:'gain',value:5}]);
});
test('Python plan lists approval without execution and rejects consent fields',async t=>{
  const {call,invoke,executions}=bench(t);
  const d=fitExample();
  const edits=[{...capture,id:d.inputs[0].dataset},{mode:'define',definition:d}];
  const {plan}=await call({mode:'plan',id:d.id,edits});
  assert.ok(plan.steps.at(-1)?.requiresApproval,JSON.stringify(plan.issues));
  assert.ok(!JSON.stringify(plan).includes('def analyze'));
  assert.equal((await invoke({mode:'plan',id:d.id,edits,approve:true})).ok,false);
  assert.equal(executions(),0);
});
test('summaries and signed differences bridge retained runs and frozen inputs without returning table rows',async t=>{
  const {call,commit}=bench(t);
  await commit(batch);
  const {id:job}=await call({mode:'run',id:'clone'});
  assert.equal((await call({job},'of_wait')).state,'complete');
  const runId=(await commit({mode:'retain',job})).preview.runs[0].id;
  const {summary}=await call({mode:'summary',runId,columns:['angle']});
  assert.equal(summary.columns[0].mean,14);
  assert.equal(summary.source.current,true);
  assert.equal(summary.rows,undefined);
  const other=fitData();
  other.rows[4][1]+=5;
  await commit({...capture,id:'ref',dataset:other});
  const {comparison}=await call({mode:'compare',runId,otherId:'ref',columns:['angle']});
  assert.equal(comparison.columns[0].bias,1);
  assert.equal(comparison.columns[0].worst.row,4);
  assert.equal(comparison.rows,undefined);
  assert.equal((await call({mode:'plan',id:'clone',parameters:{gain:3}})).plan.estimate.reusable,false);
});
