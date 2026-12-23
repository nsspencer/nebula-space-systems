import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agentPolicy} from '../public/agent-policy.mjs';
import {agentSettings} from '../public/agent-settings.mjs';
import {offlinePolicy} from '../hosting/disconnected.mjs';
import {connectSite} from '../public/agent-site.mjs';
import {bindLive} from '../public/agent-live.mjs';
import {automationTools} from '../public/automation-tools.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';

test('disconnected admin profile preselects an internal service with no cross-origin token use',()=>{
  const url='https://ai.internal/v1',site=offlinePolicy({role:'operator',providers:['openai'],
    allowedOrigins:['https://ai.internal','https://two.internal'],serviceUrls:{openai:url},requireToken:true});
  const policy=agentPolicy(site),options={provider:'openai',url,token:'example'};
  assert.equal(policy.preset('openai'),url);
  assert.equal(policy.allows('webmcp'),false);
  assert.throws(()=>policy.authorize({...options,requested:['read','export']}),/role/);
  assert.throws(()=>policy.authorize({...options,token:''}),/token/);
  assert.throws(()=>policy.authorize(options)('https://two.internal/v1'),/outside/);
  assert.throws(()=>policy.authorize({...options,url:'https://public.example'}),/origin/);
  assert.throws(()=>offlinePolicy({...site,serviceUrls:{openai:'https://other.internal'}}),/approved/);
  assert.throws(()=>offlinePolicy({...site,serviceUrls:{openai:url+'?token=123'}}),/credentials/);
  assert.throws(()=>policy.authorize({...options,url:'https://user:pass@ai.internal'}),/credentials/);
  assert.equal(agentPolicy({...agentSettings,allowSharing:false}).allows('ollama'),false);
  assert.equal(agentPolicy({...agentSettings,role:'invalid'}).allows('webmcp'),false);
});

test('WebMCP registry exposes permitted schemas only, delegates validation and revokes captured handles',async()=>{
  const registered=new Map(),abort=new AbortController();
  const session=createAutomationSession();
  const doc={modelContext:{registerTool(tool,{signal}){
    registered.set(tool.name,tool);signal.addEventListener('abort',()=>registered.delete(tool.name));
  }}};
  const handle=await connectSite({session,signal:abort.signal,doc});
  assert.equal(handle.count,automationTools().filter(t=>t.scope==='read').length);
  assert.equal(registered.has('of_export'),false);
  const read=registered.get('of_status');
  assert.equal(read.annotations.readOnlyHint,true);
  assert.equal(read.inputSchema.additionalProperties,false);
  assert.equal((await read.execute({unexpected:2})).error.code,'INVALID_ARGUMENT');
  assert.equal((await read.execute({})).ok,true);
  const cancelled=new AbortController();cancelled.abort();
  assert.equal((await read.execute({},cancelled)).error.code,'CANCELLED');
  abort.abort();assert.equal(registered.size,0);
  await assert.rejects(read.execute({}),{name:'AbortError'});
});

test('a partial site registration failure removes all tools registered earlier',async()=>{
  const names=new Set(),doc={modelContext:{registerTool(tool,{signal}){
    if(names.size===2)throw Error('Host tool limit');
    names.add(tool.name);signal.addEventListener('abort',()=>names.delete(tool.name));
  }}};
  const session=createAutomationSession();
  await assert.rejects(connectSite({session,doc,signal:new AbortController().signal}),/Host tool limit/);
  assert.equal(names.size,0);
  assert.equal((await session.call('of_status')).error.code,'REVOKED');
});

test('live window contracts distinguish panel, editor and result placement and reject unintended changes',async t=>{
  const abort=new AbortController(),calls=[];
  const id='panel:objects',editor='tool:messages',tab='tab:first',rect=[.2,.1,.4,.65];
  const windows=[id,editor,tab,'tab:other','view:globe','panel:compact'].map(id=>{
    const [group,title]=id.split(':');
    return {id,group,title,kind:group,visible:true,...(title==='other'&&{session:true}),
      ...(title==='compact'&&{actions:['show','hide']})};
  });
  let follow=true,busy=false;
  const host={
    subscribe(){},read:()=>({windows}),checkView(){if(busy)throw Object.assign(Error('Editing'),{code:'BUSY'})},
    panels:a=>calls.push(['panel',a]),tabs:a=>calls.push(['tab',a]),
    tools:()=>[{id:'messages',arrange:a=>calls.push(['tool',a])}]
  };
  const live=bindLive({host,mode:'live',follow:()=>follow,signal:abort.signal});
  const session=createAutomationSession({live,grants:['read','write','run']});
  const run=args=>session.call('of_windows',args);
  t.after(()=>{abort.abort();session.close()});
  const state=(await session.call('of_live')).data;
  assert.deepEqual(state.windows.find(w=>w.group==='view').actions,['activate']);
  assert.ok(state.windows.find(w=>w.id===id).actions.includes('minimize'));
  assert.deepEqual(state.windows.find(w=>w.id==='tab:other').actions,[]);
  assert.equal((await run({action:'list',id})).data.windows.length,1);
  assert.equal((await run({action:'list',id:'tool:closed'})).data.windows.length,0);
  for(const args of [
    {action:'move',id,rect},{action:'dock',id,side:'bottom-left'},
    {action:'reset'},{action:'float',id:editor,rect},
    {action:'move',id:tab,rect},{action:'move',id:tab,index:0}
  ])assert.ok((await run(args)).ok,JSON.stringify(args));
  assert.deepEqual(calls.map(([group])=>group),['panel','panel','panel','tool','tab','tab']);
  assert.deepEqual(calls[0][1],{id,action:'move',rect});
  assert.equal(calls[4][1].id,'first');
  assert.equal(calls[5][1].index,0);
  calls.length=0;
  for(const args of [
    {action:'list',index:1},{action:'reset',rect},{action:'hide',id,title:'Oops'},{action:'hide'},
    {action:'hide',id,otherId:tab},{action:'restore',id,side:'left'},
    {action:'move',id,index:1},{action:'move',id},{action:'move',id:tab,index:1,rect},
    {action:'float',id,rect:[.2,.2,.9,.1]},{action:'move',id,rect:[0,0,.7,0]},
    {action:'move',id,rect:[0,0,.7]},{action:'float',id,rect:[.1,-.1,.4,.1]},
    {action:'close',id:editor},{action:'dock',id:editor,side:'center'},{action:'move',id:'view:globe',rect},
    {action:'activate',id:'panel:compact'},{action:'expand',id:'tab:other'},
    {action:'compare',id:tab,otherId:'tab:other'},{action:'compare',id:tab,otherId:tab}
  ])assert.equal((await run(args)).error?.code,'INVALID_ARGUMENT',JSON.stringify(args));
  assert.equal((await run({action:'hide',id,revision:'expired'})).error.code,'STALE');
  busy=true;assert.equal((await run({action:'reset'})).error.code,'BUSY');busy=false;
  follow=false;assert.equal((await run({action:'hide',id})).error.code,'VIEW_CONTROL');follow=true;
  session.setPaused(true);assert.equal((await run({action:'reset'})).error.code,'PAUSED');
  const limited=createAutomationSession({live,grants:['read','write']});
  assert.equal((await limited.call('of_windows',{action:'hide',id:tab})).error.code,'DENIED');
  limited.close();
  assert.deepEqual(calls,[]);
});

function retained(mode='live',grants=['read','write'],limit=3){
  let push,changes=0;
  const session=createAutomationSession({grants,auditLimit:limit,live:{mode,read:()=>({selected:'point:here'}),follow:()=>true,
    subscribe:fn=>{push=fn;return ()=>{push=null}},apply:async p=>{changes++;return p},
    view:async()=>{throw Error('Unauthorized view reached Studio')}}});
  return {session,event:(...args)=>push?.(...args),changes:()=>changes};
}

test('live status cursor remains stable, audit respects retention and human edits stop stale actions',async()=>{
  const {session,event,changes}=retained();
  const start=await session.call('of_live');
  event('selection');
  const next=await session.call('of_live',{since:start.data.sequence});
  assert.equal(next.data.events.length,1);
  assert.deepEqual((await session.call('of_live',{since:next.data.sequence})).data.events,[]);
  event('edit',{...session.snapshot(),name:'Operator'});
  const attempt=await session.call('of_new',{revision:start.revision,name:'Old',start:10,end:70000});
  assert.equal(attempt.error.code,'STALE');
  for(const window of ['coverage','report','table','dashboard','plot']){
    const r=await session.call('of_view',{window,resultId:'test'});
    assert.equal(r.error.code,'DENIED');
  }
  assert.equal(changes(),0);assert.equal(session.snapshot().name,'Operator');
  assert.equal(session.audit().length,3);
  assert.equal(session.inspectLocal().revision,attempt.revision);
  session.close();
});

test('a human edit during asynchronous command evaluation wins',async()=>{
  let resolve,edit;
  const pending=new Promise(done=>{resolve=done});
  const session=createAutomationSession({worker:()=>pending,grants:['read','write'],live:{mode:'live',subscribe:fn=>{edit=fn},apply:()=>assert.fail('unexpected publish')}});
  const prior=session.snapshot(),revision=session.inspectLocal().revision;
  const reply=session.call('of_commands',{revision,mode:'commit',document:{version:1,commands:[{action:'rename',id:'@scenario',name:'Agent'}]}});
  edit('edit',{...prior,name:'Human'});
  resolve({project:{...prior,name:'Agent'}});
  assert.equal((await reply).error.code,'STALE');
  assert.equal(session.snapshot().name,'Human');
  session.close();
});

test('observe never inherits elevated grants and zero retention keeps no audit entries',async()=>{
  const {session}=retained('observe',['read','write','export','run'],0);
  const status=await session.call('of_status');
  assert.deepEqual(status.data.grants,['read']);
  assert.equal((await session.call('of_commands',{mode:'commit',revision:status.revision,document:{version:1,commands:[]}})).error.code,'DENIED');
  assert.deepEqual(session.audit(),[]);session.close();
});
