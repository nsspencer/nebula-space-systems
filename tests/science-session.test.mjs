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
