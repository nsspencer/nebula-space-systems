import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';
import {fitExample,fitData} from '../public/science-contract.mjs';
import {validateScience} from '../public/science-model.mjs';
import {connectSite} from '../public/agent-site.mjs';
const grants=['read','write','run','export'];
const source={id:'primary',dataset:'sample'};
const native=(id='copy',port=source)=>({version:1,id,name:id,inputs:[port],engine:'transform',spec:{version:1},outputs:[{id:'data'}]});
function bench(t,initial,grantsList=grants){
  let count=0;
  const session=createAutomationSession({initial,grants:grantsList,worker:(data,signal,receive)=>{
    assert.equal(data.type,'transform');count++;
    return analyzeTables(data,receive);
  }});
  t.after(()=>session.close());
  const call=async(args,name='of_custom')=>{
    const response=await session.call(name,args);
    assert.equal(response.ok,true,JSON.stringify(response.error));
    return response.data;
  };
  const edit=args=>call({...args,revision:session.inspectLocal(false).revision,commit:true});
  const run=async args=>{
    const {id:job}=await call({mode:'run',...args});
    const status=await call({job},'of_wait');
    assert.equal(status.state,'complete',JSON.stringify(status));
    return job;
  };
  const reject=async(args,code)=>{
    const response=await session.call('of_custom',args);
    assert.equal(response.error?.code,code,JSON.stringify(response.error));
  };
  return {call,session,edit,run,reject,count:()=>count};
}
const sample={mode:'capture',id:'sample',dataset:fitData()};
test('durable science objects, stale graph, retained typed results, privacy of failed edits and style independence',async t=>{
  const b=bench(t),{call,session,edit,run,reject}=b;
  await call(sample);
  assert.equal((await call({mode:'list'})).datasets.length,0);
  await edit(sample);
  await edit({mode:'define',definition:native()});
  const downstream=native('down',{id:'main',analysis:'copy',output:'data'});
  await edit({mode:'define',definition:downstream});
  await reject({mode:'define',definition:native('copy',{id:'x',analysis:'down',output:'data'})},'CYCLE');
  const job=await run({id:'down'});
  assert.equal(b.count(),2);
  const retained=await edit({mode:'retain',job});
  const runId=retained.preview.runs[1].id;
  assert.equal(retained.preview.runs.length,2);
  assert.equal((await call({mode:'list'})).definitions[1].current,runId);
  await edit({mode:'style',id:'output/down/data',settings:{color:'#ffaa11'}});
  await reject({mode:'style',id:'output/down/data',settings:{color:'invalid'}},'INVALID_ARGUMENT');
  await run({mode:'open',runId});
  assert.equal(b.count(),2);
  const next=await run({id:'down'});
  assert.equal(b.count(),3);
  await edit({...sample,dataset:{...fitData(),rows:[[0,0],[1,null]]}});
  assert.equal((await call({mode:'list'})).definitions.some(d=>d.current),false);
  await reject({mode:'retain',job:next},'STALE');
  await reject({mode:'open',runId},'STALE');
  const saved=session.snapshot();
  session.close();
  const fresh=bench(t,JSON.parse(JSON.stringify(saved)));
  const reopened=await fresh.run({mode:'open',runId,allowHistorical:true});
  const result=await fresh.call({job:reopened},'of_results');
  assert.deepEqual(result.rows,fitData().rows);
  assert.equal(fresh.count(),0);
  await fresh.edit({mode:'remove',id:'down'});
  await fresh.run({runId});
  assert.equal(fresh.count(),1);
  saved.science.runs[0].parameters={gain:5};
  assert.throws(()=>validateScience(saved.science),/evidence/);
});
test('headless consent fails closed, source cannot inject approval, grants and revisions checked',async t=>{
  const b=bench(t),{call,session,edit,reject}=b;
  const read=bench(t,undefined,['read','run']);
  await read.reject({...sample,commit:true,revision:read.session.inspectLocal(false).revision},'DENIED');
  await reject({...sample,commit:true,revision:'gone'},'STALE');
  await edit(sample);
  await edit({mode:'define',definition:fitExample()});
  await reject({mode:'validate',definition:{...fitExample(),packages:['invalidPackage']}},'UNSUPPORTED_DEPENDENCY');
  await reject({mode:'run',id:'trend',parameters:{order:8}},'INVALID_SCIENCE');
  const untrusted=await session.call('of_custom',{mode:'run',id:'trend',approved:true});
  assert.equal(untrusted.ok,false);
  const {id:job}=await call({mode:'run',id:'trend'});
  const status=await call({job},'of_wait');
  assert.equal(status.error?.code,'DENIED',JSON.stringify(status));
  assert.equal((await call({mode:'list'})).runs.length,0);
});

test('site tools obey grants, validate source projections, and compute and replay a constrained science study',async t=>{
  const tools=new Map(),controller=new AbortController();
  const doc={modelContext:{registerTool:v=>tools.set(v.name,v),unregisterTool:k=>tools.delete(k)}};
  const observe=await connectSite({session:bench(t,undefined,['read']).session,signal:controller.signal,doc});
  assert.equal(tools.has('of_custom'),false);
  observe.close();
  const b=bench(t);
  await connectSite({session:b.session,doc,signal:controller.signal});
  const call=async(args,name='of_custom')=>{
    const reply=await tools.get(name).execute(args);
    assert.equal(reply.ok,true,JSON.stringify(reply.error));
    return reply.data;
  };
  const edit=(args)=>call({...args,revision:b.session.inspectLocal(false).revision,commit:true});
  await edit(sample);
  await b.reject({mode:'define',definition:native('bad',{...source,columns:['missing']})},'INVALID_SCIENCE');
  await b.reject({mode:'define',definition:native('bad',{id:'x',request:{id:'y',stepSeconds:-1}})},'INVALID_ARGUMENT');
  await b.reject({mode:'run',id:'screen',definition:native()},'INVALID_ARGUMENT');
  const definition={...native('screen'),parameters:[{id:'threshold',unit:'s',value:2,min:0,max:4}],
    spec:{version:1,filters:[{column:'seconds',op:'ge',value:{$parameter:'threshold'}}],aggregates:[{id:'accepted',op:'count'}]},
    outputs:[{id:'counts',kind:'scalar',columns:[{id:'accepted',unit:'1'}]}]};
  await edit({mode:'define',definition});
  const study={mode:'grid',variables:[{id:'threshold',values:[0,2,4]}],objective:{output:'counts',column:'accepted',direction:'max'},
    constraints:[{output:'counts',column:'accepted',max:3}]};
  const estimate=await call({mode:'validate',id:'screen',study});
  assert.equal(estimate.study.count,3);
  assert.equal(b.count(),0);
  const {id:job}=await call({mode:'run',id:'screen',study});
  const status=await call({job},'of_wait');
  assert.equal(status.state,'complete',JSON.stringify(status.error));
  const {preview:{runs:[run]}}=await edit({mode:'retain',job});
  assert.equal(run.feasible,2);
  assert.equal(run.best.value,3);
  assert.equal(run.best.parameters.threshold,2);
  assert.equal((await call({mode:'list'})).definitions[0].current,null);
  const replay=await b.run({runId:run.id});
  const result=await call({job:replay},'of_results');
  assert.equal(result.total,3);
  assert.deepEqual(result.rows,(await call({job},'of_results')).rows);
  controller.abort();
  assert.equal(tools.size,0);
});

test('unrelated branches retain freshness after code edits and historical parameter overrides remain distinct',async t=>{
  const {edit,call,reject,run}=bench(t);
  await edit(sample);
  for(const d of [native('base'),native('branch',{id:'data',analysis:'base',output:'data'}),native('other')])
    await edit({mode:'define',definition:d});
  const capture=async id=>edit({mode:'retain',job:await run({id})});
  await capture('branch');
  await capture('other');
  const history=(await call({mode:'list'})).definitions.map(d=>d.current);
  assert.ok(history.every(Boolean));
  await edit({mode:'define',definition:{...native('base'),name:'New title'}});
  assert.deepEqual((await call({mode:'list'})).definitions.map(d=>d.current),history);
  const d={...native('base'),parameters:[{id:'stop',value:2,min:0,max:4}],
    spec:{version:1,filters:[{column:'seconds',op:'le',value:{$parameter:'stop'}}]}};
  await edit({mode:'define',definition:d});
  assert.deepEqual((await call({mode:'list'})).definitions.map(d=>d.current),[null,null,history[2]]);
  await reject({mode:'open',runId:history[1]},'STALE');
  const job=await run({id:'base',parameters:{stop:0}});
  await edit({mode:'retain',job});
  assert.equal((await call({job},'of_results')).total,1);
  assert.equal((await call({mode:'list'})).definitions[0].current,null);
  const {preview}=await capture('branch');
  assert.equal(preview.runs.length,2);
});

test('storage rejection and concurrent operator edits leave a pending capture uncommitted',async t=>{
  let changed,mode='full';
  const session=createAutomationSession({grants,live:{
    mode:'live',read:()=>({}),follow:()=>false,
    subscribe(listener){changed=listener;return ()=>{}},
    async apply(next,{guard,previous}){
      if(mode==='full')throw new DOMException('Storage quota exhausted','QuotaExceededError');
      if(mode==='edit')changed('change',{...previous,name:'Operator edit'});
      guard();
      return next;
    }
  }});
  t.after(()=>session.close());
  const revision=()=>session.inspectLocal(false).revision;
  const commit=()=>session.call('of_custom',{...sample,revision:revision(),commit:true});
  const initial=revision(),failed=await commit();
  assert.equal(failed.ok,false);
  assert.match(failed.error.message,/quota/);
  assert.equal(revision(),initial);
  assert.equal(session.snapshot().science?.datasets.length??0,0);
  mode='edit';
  assert.equal((await commit()).error.code,'STALE');
  assert.equal(session.snapshot().name,'Operator edit');
  assert.equal(session.snapshot().science?.datasets.length??0,0);
  mode='retry';
  assert.equal((await commit()).ok,true);
  assert.equal(session.snapshot().science.datasets.length,1);
  assert.equal(session.snapshot().name,'Operator edit');
});

const meter=expected=>({...native('meter'),checks:[{output:'data',column:'power',expected,atol:0}]});
const dependent=(id,analysis,failurePolicy)=>({...native(id,{id:'source',analysis,output:'data'}),failurePolicy});
async function powerBench(t,...definitions){
  const b=bench(t);
  await b.edit({mode:'capture',id:'sample',dataset:{version:1,name:'Power',columns:[{id:'power',unit:'W'}],rows:[[10]]}});
  for(const definition of definitions)await b.edit({mode:'define',definition});
  return b;
}
async function blockedRun(b,id){
  const {id:job}=await b.call({mode:'run',id});
  const status=await b.call({job},'of_wait');
  assert.equal(status.state,'failed',JSON.stringify(status.error));
  assert.equal(status.error.code,'UPSTREAM_VALIDATION');
  assert.match(status.error.message,/meter/);
}

test('changing a 10 W check to 20 W reassesses retained bytes on preview, save and reopen without rerunning',async t=>{
  const b=await powerBench(t,meter(10));
  const job=await b.run({id:'meter'});
  const {preview:{runs:[{id:runId}]}}=await b.edit({mode:'retain',job});
  const {run:archived}=await b.call({mode:'inspect',runId});
  assert.equal(archived.checks[0].actual,10);
  assert.equal(archived.checks[0].passed,true);
  const changed=meter(20);
  const check=assessment=>{
    assert.equal(assessment.current,true);
    assert.equal(assessment.rechecked,true);
    assert.equal(assessment.archived,'checks-passed');
    assert.equal(assessment.validation,'checks-failed');
    assert.deepEqual(assessment.checks,[{...changed.checks[0],actual:10,passed:false}]);
  };
  check((await b.call({mode:'validate',definition:changed})).assessment);
  assert.equal((await b.call({mode:'list'})).runs[0].validation,'checks-passed','Preview mutated the saved rules');
  check((await b.edit({mode:'define',definition:changed})).preview.assessment);
  const list=await b.call({mode:'list'});
  assert.equal(list.definitions[0].current,runId);
  assert.equal(list.runs[0].rechecked,true);
  assert.equal(list.runs[0].validation,'checks-failed');
  assert.equal(list.runs[0].archivedValidation,'checks-passed');
  assert.equal(list.runs[0].digest,archived.digest);
  assert.equal(b.count(),1);
  const restored=bench(t,JSON.parse(JSON.stringify(b.session.snapshot())));
  const inspected=await restored.call({mode:'inspect',runId});
  assert.deepEqual(inspected.run,archived);
  check(inspected.assessment);
  const opened=await restored.run({mode:'open',runId});
  const {rows,summary}=await restored.call({job:opened},'of_results');
  assert.deepEqual(rows,[[10]]);
  assert.equal(summary.table.columns[0].unit,'W');
  assert.equal(summary.table.run.validation,'checks-failed');
  assert.equal(summary.table.run.digest,archived.digest);
  const [cell]=summary.checks;
  assert.deepEqual([cell.state,cell.observed,cell.required],['fail',10,20]);
  await restored.edit({mode:'define',definition:meter(10)});
  const corrected=await restored.call({mode:'inspect',runId});
  assert.equal(corrected.assessment.validation,'checks-passed');
  assert.deepEqual(corrected.run,archived);
  const now=await restored.run({mode:'open',runId});
  assert.equal((await restored.call({job:now},'of_results')).summary.checks[0].state,'pass');
  assert.equal(restored.count(),0);
});

test('a cached ancestor failure reaches block, warn and allow consumers, and corrected checks clear live warnings',async t=>{
  const sink=policy=>dependent('report','relay',policy);
  const b=await powerBench(t,meter(10),dependent('relay','meter','allow'),sink('block'));
  const retained=await b.edit({mode:'retain',job:await b.run({id:'report'})});
  const [meterRun,relay,report]=retained.preview.runs;
  assert.equal(b.count(),3);
  await b.edit({mode:'define',definition:meter(20)});
  const list=await b.call({mode:'list'});
  assert.deepEqual(list.definitions.map(d=>d.current),[meterRun.id,relay.id,report.id]);
  for(const r of list.runs.slice(1))assert.deepEqual(r.failedDependencies,['meter']);
  assert.equal(list.runs[1].blocked,false);
  assert.equal(list.runs[2].blocked,true);
  await blockedRun(b,'report');
  assert.equal(b.count(),3,'Blocked run should stop before dispatch');
  const state=async runId=>(await b.call({mode:'inspect',runId})).assessment;
  const reportNow=await state(report.id);
  assert.equal(reportNow.blocked,true);
  assert.equal(reportNow.policy,'block');
  const warn=await b.edit({mode:'define',definition:sink('warn')});
  assert.equal(warn.preview.assessment.blocked,false);
  const warningJob=await b.run({id:'report'});
  assert.equal(b.count(),4,'Only the final native transform should run');
  const warning=await b.call({job:warningJob},'of_results');
  assert.deepEqual(warning.summary.table.run.failedDependencies,['meter']);
  assert.match(warning.summary.warnings.join(' '),/meter/);
  const {preview:{runs:[{id:runId}]}}=await b.edit({mode:'retain',job:warningJob});
  const evidence=(await b.call({mode:'inspect',runId})).run;
  assert.match(evidence.warnings.join(' '),/meter/);
  await b.edit({mode:'define',definition:sink('allow')});
  const allowed=await state(runId);
  assert.equal(allowed.policy,'allow');
  assert.equal(allowed.blocked,false);
  assert.deepEqual(allowed.failedDependencies,['meter']);
  const silent=await b.call({job:await b.run({id:'report'})},'of_results');
  assert.equal(b.count(),5);
  assert.deepEqual(silent.summary.table.run.failedDependencies,['meter']);
  assert.deepEqual(silent.summary.warnings,[]);
  const opened=()=>b.run({mode:'open',runId}).then(job=>b.call({job},'of_results'));
  const allowedView=await opened();
  assert.deepEqual(allowedView.summary.warnings,[],'An archived warning should not override an explicit allow policy');
  assert.deepEqual(allowedView.summary.table.run.failedDependencies,['meter']);
  await b.edit({mode:'define',definition:sink('block')});
  await blockedRun(b,'report');
  await b.edit({mode:'define',definition:meter(10)});
  const after=await state(runId);
  assert.equal(after.blocked,false);
  assert.deepEqual(after.failedDependencies,[]);
  const corrected=await opened();
  assert.deepEqual(corrected.summary.warnings,[],'Corrected upstream checks should clear live warnings');
  assert.deepEqual(corrected.summary.table.run.failedDependencies,[]);
  assert.deepEqual((await b.call({mode:'inspect',runId})).run,evidence);
  assert.equal(b.count(),5,'Reviewing evidence should reuse existing values');
  await b.run({id:'report'});
  assert.equal(b.count(),6);
});

test('editing an intermediate policy to block stops a cached chain just like a cold chain',async t=>{
  const relay=policy=>dependent('relay','meter',policy),tail=dependent('report','relay','allow');
  const cold=await powerBench(t,meter(20),relay('block'),tail);
  await blockedRun(cold,'report');
  assert.equal(cold.count(),1);
  assert.deepEqual((await cold.call({mode:'list'})).runs,[]);
  const warm=await powerBench(t,meter(20),relay('allow'),tail);
  const {preview:{runs}}=await warm.edit({mode:'retain',job:await warm.run({id:'report'})});
  assert.equal(warm.count(),3);
  const updated=await warm.edit({mode:'define',definition:relay('block')});
  assert.equal(updated.preview.assessment.blocked,true);
  const list=await warm.call({mode:'list'});
  assert.deepEqual(list.definitions.map(d=>d.current),runs.map(r=>r.id));
  assert.equal(list.runs[1].blocked,true);
  assert.equal(list.runs[2].blocked,true,'A cached intermediate cannot bypass its updated block policy');
  await blockedRun(warm,'report');
  assert.equal(warm.count(),3);
  await warm.edit({mode:'define',definition:meter(10)});
  assert.equal((await warm.call({mode:'inspect',runId:runs[2].id})).assessment.blocked,false);
  await warm.run({id:'report'});
  assert.equal(warm.count(),4);
});
