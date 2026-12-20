import assert from 'node:assert/strict';
import test from 'node:test';
import {validateWorkflow,workflowRunner} from '../public/automation-workflow.mjs';

const ref=$ref=>({$ref});
const plan={version:1,parameters:{step:45},steps:[
  {id:'run',tool:'of_run',args:{request:{mode:'run',id:'channel',stepSeconds:ref('parameters.step')}},wait:true},
  {id:'samples',tool:'of_results',args:{job:ref('run.data.id')}}
]};
test('workflow prevents malformed references and invalid tool calls',()=>{
  for(const path of ['unknown','run.__proto__','run.constructor','run.prototype','run..value','parameters.missing']){
    const copy=structuredClone(plan);copy.steps[1].args.job=ref(path);
    assert.throws(()=>validateWorkflow(copy),/Step 2/);
  }
  for(const step of [{id:'run',tool:'of_status'},{id:'x',tool:'of_invented'},{id:'abc',tool:'of_status',code:'x'},
    {id:'bad',tool:'of_results',args:{}},{id:'test',tool:'of_run',args:JSON.parse('{"__proto__":42}')}])
    assert.throws(()=>validateWorkflow({...plan,steps:[...plan.steps,step]}),/Step 3/);
});
test('a workflow uses the same calls as an agent and waits for a job',async()=>{
  const calls=[],seen=[];
  const runner=workflowRunner(plan,{async call(name,args){
    calls.push([name,args]);
    return {ok:true,data:name==='of_results'?{rows:[1,2]}:{id:'job',state:name==='of_job'?'complete':'running'}};
  }},e=>seen.push(e.state));
  await runner.step();assert.equal(runner.index,1);assert.equal(runner.done,false);
  await runner.run();
  assert.equal(calls[0][1].request.stepSeconds,45);
  assert.deepEqual(calls.slice(1),[['of_job',{job:'job'}],['of_results',{job:'job'}]]);
  assert.equal(runner.done,true);
  assert.deepEqual(runner.result('samples').data.rows,[1,2]);
  assert.equal(seen.at(-1),'complete');
});
test('stop closes the workspace and skips later steps',async()=>{
  let closed=false,n=0;
  const runner=workflowRunner(plan,{async call(){n++;return {ok:true,data:{id:'inflight',state:'running'}}},close(){closed=true}});
  const p=runner.run();runner.cancel();
  await assert.rejects(p,/Step 1/);assert.equal(closed,true);assert.equal(n,1);
});
test('failed jobs retain actionable details and never start dependent tools',async()=>{
  let attempts=0;
  const runner=workflowRunner(plan,{async call(){attempts++;return {ok:true,data:{id:'x',state:'failed',error:{code:'BAD_INPUT',hint:'set a time'}}}}});
  await assert.rejects(runner.run(),/BAD_INPUT.*set a time/);assert.equal(attempts,1);
});

test('a concurrent read returns the revision of its actual input scenario',async()=>{
  const {createAutomationSession}=await import('../public/automation-session.mjs');
  const s=createAutomationSession({grants:['read','write']});
  try{
    const first=await s.call('of_status');
    const [read,write]=await Promise.all([
      s.call('of_catalog',{section:'objects',id:'@scenario'}),
      s.call('of_new',{name:'Mission B',start:100000,end:500000,revision:first.revision})
    ]);
    assert.ok(read.ok&&write.ok);
    assert.equal(read.data.rows[0].name,first.data.scenario.name);
    assert.equal(read.revision,first.revision);
    assert.notEqual(read.revision,write.revision);
    assert.equal((await s.call('of_history',{direction:'undo',revision:read.revision})).error.code,'STALE');
  }finally{s.close()}
});
