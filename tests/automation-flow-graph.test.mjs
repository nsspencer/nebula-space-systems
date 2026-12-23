import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {workflowRunner,validateWorkflow,createWorkflowService} from '../public/automation-workflow.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';
import {computeSettings} from '../public/compute-settings.mjs';

const ref=$ref=>({$ref}),op=($op,...args)=>({$op,args}),plan=(...steps)=>({version:2,steps});
const status={id:'read',tool:'of_status'};
const report={id:'report',tool:'of_run',wait:true,args:{request:{id:'altitude'}}};
test('the documented spacing example is executable',async()=>{
  const docs=await readFile(new URL('../BROWSER-WORKFLOWS.md',import.meta.url),'utf8');
  const block=docs.split('### Example with a convergence check')[1].split('```json')[1].split('```')[0];
  const runner=workflowRunner(JSON.parse(block),{});
  await runner.run();
  assert.deepEqual(runner.result('grid').data.rows.map(row=>row.response.data),[64,128,512]);
  assert.equal(runner.result('count').data,3);
});
async function until(check){
  const end=Date.now()+4000;
  while(Date.now()<end){if(await check())return;await sleep(10)}
  throw Error('Timed out waiting for workflow.');
}
test('graph includes reference and explicit edges and rejects invalid plans before execution',()=>{
  const doc=plan({id:'last',value:ref('read.data.scenario.epoch')},status);
  assert.deepEqual(validateWorkflow(doc).plan.map(n=>n.id),['read','last']);
  for(const bad of [
    plan(status,{id:'t',after:['t'],value:0}),
    plan({...status,after:['t']},{id:'t',value:ref('read.data')}),
    plan({id:'a',tool:'of_workflow',args:{mode:'list'}}),
    plan({id:'a',body:[{id:'read',tool:'of_results',args:{job:ref('local.read')}}]}),
    plan({id:'a',value:1,when:ref('response')}),
    plan({id:'a',value:ref('parameters.__proto__.x')}),
    plan({id:'a',value:op('eval','alert()')}),
    plan({id:'a',value:1,repeat:{max:0}}),
    plan({id:'a',value:1,sweep:{rate:[]}}),
    plan({id:'a',value:ref('iteration'),assert:op('if',true,true,ref('unbound'))})
  ])assert.throws(()=>validateWorkflow(bad));
});

test('sweep, conditional dispatch, selected fields and convergence resume at iteration boundaries',async()=>{
  const doc=plan({
    id:'rate',sweep:{rate:[2,4],limit:[2,8]},repeat:{max:12,initial:{data:0},until:op('ge',ref('response.data'),ref('point.limit'))},
    value:op('add',ref('previous.data'),ref('point.rate')),assert:op('gt',ref('response.data'),0),
  },{id:'skip',when:false,value:op('div',0,0)},{id:'read',value:op('mean',[2,3,4]),select:op('mul',ref('response.data'),2)});
  const continuous=workflowRunner(doc,{});
  await continuous.run();
  const single=workflowRunner(doc,{});
  await single.step();await single.step();
  const resumed=workflowRunner(doc,{},()=>{},{checkpoint:single.snapshot()});
  await resumed.run();
  assert.equal(resumed.result('read').data,6);
  assert.equal(resumed.result('skip').skipped,true);
  assert.deepEqual(resumed.result('rate'),continuous.result('rate'));
  assert.deepEqual(resumed.result('rate').data.rows.map(r=>r.response.iterations),[1,4,1,2]);
  assert.deepEqual(resumed.result('rate',{offset:2,count:1}).data.next,3);
  const converge=workflowRunner(plan({id:'n',value:1,repeat:{max:2,until:false}}),{});
  await assert.rejects(converge.run(),/NO_CONVERGENCE/);
  let calls=0;
  const assertion=workflowRunner(plan({id:'n',value:1,assert:false,message:'Metric failed.'},{...status,after:['n']}),{call(){calls++}});
  await assert.rejects(assertion.run(),/ASSERTION_FAILED.*Metric failed/);
  assert.equal(calls,0);
});
test('execution limits simultaneous independent operations and serializes possible workspace changes',async()=>{
  const doc={...plan(...[1,2,3].map(i=>({...status,id:'s'+i})),
    {id:'write',tool:'of_new',args:{revision:'r',name:'A',start:1,end:75000}},
    {id:'read',tool:'of_status',after:['write']}),concurrency:100};
  for(const parallel of ['auto','never']){
    let active=0,peak=0;
    const session={async call(tool){
      if(tool==='of_new')assert.equal(active,0);
      peak=Math.max(peak,++active);
      await sleep(5);active--;
      return {ok:true,data:{}};
    }};
    const runner=workflowRunner(doc,session,()=>{},{compute:()=>computeSettings({workers:4,totalWorkers:2,memoryMiB:512,parallel})});
    await runner.run();
    assert.equal(peak,parallel==='never'?1:2);
  }
});

test('real workspace calls maintain scope checks, closed session behavior and revision guards',async t=>{
  const s=createAutomationSession({grants:['read']});t.after(()=>s.close());
  const call=async a=>s.call('of_workflow',a);
  const denied=await call({mode:'start',document:plan(status,{id:'edit',tool:'of_new',args:{
    revision:ref('read.revision'),name:'No',start:0,end:70000}})});
  const id=denied.data.id;
  await until(async()=>(await call({mode:'status',id})).data.state==='failed');
  assert.equal((await call({mode:'status',id})).data.error.code,'DENIED');
  assert.notEqual(s.snapshot().name,'No');
  const after=await call({mode:'start',document:plan({id:'v',value:5,sweep:{x:[1,2,3]}})});
  const good=after.data.id;
  await until(async()=>(await call({mode:'status',id:good})).data.state==='complete');
  const out=await call({mode:'result',id:good,step:'v',offset:1,count:1});
  assert.equal(out.data.data.next,2);
  assert.equal(out.data.data.rows[0].point.x,2);
  await call({mode:'forget',id:good});
  assert.equal((await call({mode:'status',id:good})).error.code,'NO_WORKFLOW');
  s.close();
  assert.equal((await call({mode:'list'})).error.code,'REVOKED');
});

test('workspace recovery requires identical grants and revision and never silently repeats a possible edit',async()=>{
  let rev='r',release;
  const call=async()=>new Promise(ok=>{release=()=>ok({version:1,ok:true,data:{},revision:rev})});
  const opts={call,revision:()=>rev,grants:['read','write']};
  const service=createWorkflowService(opts);
  const {id}=service.execute({mode:'start',document:plan({id:'edit',tool:'of_new',args:{revision:'r',name:'Mission',start:0,end:80000}},status)});
  const checkpoint=service.snapshot();
  service.execute({mode:'checkpoint',id});
  const interrupted=createWorkflowService({...opts,restore:checkpoint});
  assert.equal(interrupted.list()[0].error.code,'INTERRUPTED');
  assert.throws(()=>interrupted.execute({mode:'resume',id}),/paused/);
  release();
  await until(()=>service.list()[0].state==='paused');
  const saved=service.snapshot();service.close();
  const reduced=createWorkflowService({...opts,grants:['read'],restore:saved});
  assert.deepEqual(reduced.list(),[]);
  const recovered=createWorkflowService({...opts,restore:saved});
  assert.equal(recovered.list()[0].state,'paused');
  rev='changed';
  assert.throws(()=>recovered.execute({mode:'resume',id}),/workspace changed/i);
});

test('on recovery, dependent reads replay only needed completed jobs at their exact revision',async()=>{
  const seen=[];
  const call=async(tool,args)=>{
    seen.push([tool,args]);
    const data=tool==='of_run'?{id:'j'+seen.length,state:'complete'}:{rows:[args.job]};
    return {ok:true,data,revision:'r'};
  };
  const flow=plan(report,{id:'samples',tool:'of_results',args:{job:ref('report.data.id')}},
    {id:'more',tool:'of_results',args:{job:ref('report.data.id'),count:2}});
  const opts={call,grants:['read','run'],revision:()=>'r'};
  const session=createWorkflowService(opts);
  const {id}=session.execute({mode:'start',document:flow});
  session.execute({mode:'pause',id});
  await until(()=>session.list()[0].state==='paused');
  const saved=session.snapshot();
  session.close();
  const restored=createWorkflowService({...opts,restore:saved});
  restored.execute({mode:'resume',id});
  await until(()=>restored.list()[0].state==='complete');
  assert.equal(restored.list()[0].replayingJobs,1);
  assert.deepEqual(restored.snapshot().runs[0].checkpoint.recipes,[]);
  assert.deepEqual(restored.execute({mode:'result',id,step:'samples'}).data.rows,['j2']);
  assert.deepEqual(seen.map(([name])=>name),['of_run','of_run','of_results','of_results']);
  restored.close();
});

test('a resumed sweep refuses changed engine settings even if the scenario revision matches',async()=>{
  let settings=computeSettings({engine:'js'}),calls=0;
  const opts={grants:['read','run'],revision:()=>'r',compute:()=>settings,
    call:async()=>({ok:true,revision:'r',data:{value:++calls}})};
  const s=createWorkflowService(opts);
  const {id}=s.execute({mode:'start',document:plan({...status,sweep:{dt:[1,2,3]}})});
  s.pause();
  await until(()=>s.list()[0].state==='paused');
  const snapshot=s.snapshot();
  s.close();
  settings=computeSettings({engine:'wasm'});
  const restored=createWorkflowService({...opts,restore:snapshot});
  assert.equal(restored.list()[0].current,false);
  assert.throws(()=>restored.execute({mode:'resume',id}),e=>e.code==='STALE');
  assert.equal(calls,1);
  settings=computeSettings({engine:'js'});
  restored.execute({mode:'resume',id});
  await until(()=>restored.list()[0].state==='complete');
  assert.equal(calls,3);
  assert.deepEqual(restored.snapshot().runs[0].checkpoint.cursors,[]);
  restored.close();
});

test('an explicit workflow policy change is adopted and available to later steps',async t=>{
  const s=createAutomationSession({grants:['read','write','run']});
  t.after(()=>s.close());
  const document=plan(status,{id:'settings',tool:'of_compute',
    args:{mode:'configure',revision:ref('read.revision'),settings:{engine:'js'}}},
    {id:'after',tool:'of_compute',args:{mode:'inspect'},after:['settings']});
  const start=await s.call('of_workflow',{mode:'start',document});
  const {id}=start.data;
  await until(async()=>(await s.call('of_workflow',{mode:'status',id})).data.state==='complete');
  const out=await s.call('of_workflow',{mode:'result',step:'after',id});
  assert.equal(out.data.data.policy.engine,'js');
});

test('canceling a shared run cancels its active job without closing the host or another job',async()=>{
  const cancelled=[];
  const s=createWorkflowService({revision:()=>'r',grants:['read','run'],call:async(tool,args)=>{
    if(tool==='of_job'&&args.action==='cancel')cancelled.push(args.job);
    return {ok:true,revision:'r',data:{id:args.job??'ours',state:'running'}};
  }});
  for(const [tool,args] of [['of_run',{request:{id:'sat:1'}}],['of_job',{job:'another'}]]){
    const {id}=s.execute({mode:'start',document:plan({id:'job',tool,args,wait:true})});
    await until(()=>s.execute({mode:'status',id}).active.some(row=>row.job));
    s.execute({mode:'cancel',id});
    assert.equal(s.execute({mode:'status',id}).state,'cancelled');
  }
  assert.deepEqual(cancelled,['ours']);
  s.close();
});

test('a paused body never repeats its first edit and waits for worker completion before the next point',async()=>{
  let release,edits=0,compute=0,active=0,peak=0;
  const options={grants:['read','write','run'],revision:()=>'r',call:async(tool)=>{
    if(tool==='of_new'){
      edits++;
      await new Promise(resolve=>release=resolve);
      return {ok:true,revision:'r',data:{id:'design'}};
    }
    if(tool==='of_run'){
      peak=Math.max(peak,++active);
      return {ok:true,revision:'r',data:{id:'x'+(++compute),state:'running'}};
    }
    active--;
    return {ok:true,revision:'r',data:{state:'complete',id:'x'+compute}};
  }};
  const doc=plan({id:'setup',body:[
    {id:'create',tool:'of_new',args:{revision:'r',start:0,end:80000,name:'Mission'}},
    {id:'measure',tool:'of_run',args:{request:{id:ref('local.create.data.id')}},wait:true},
  ]},{id:'sweep',after:['setup'],sweep:{dt:[1,2,3]},tool:'of_run',args:{request:{id:'report',stepSeconds:ref('point.dt')}}});
  const service=createWorkflowService(options);
  const {id}=service.execute({mode:'start',document:doc});
  service.pause();release();
  await until(()=>service.list()[0].state==='paused');
  const snapshot=service.snapshot();
  service.close();
  const next=createWorkflowService({...options,restore:snapshot});
  next.execute({mode:'resume',id});
  await until(()=>next.list()[0].state==='complete');
  assert.equal(edits,1);assert.equal(compute,4);assert.equal(peak,1);
  next.close();
});
