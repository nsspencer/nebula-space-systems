import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import * as lib from 'satellite.js';
import {createAutomationSession} from '../public/automation-session.mjs';
import {screenOrbit} from '../public/automation-physics.mjs';
import {createConversation,verifyProvider,listProviders} from '../public/ai-chat.mjs';
import {extension} from '../public/ai-providers.mjs';

const tagged=[{id:'nova'}];
const native={models:[{name:'nova:latest'}]};
const metadata={data:tagged};
const url='https://model.example.test/v1';
const chat=(content,tool_calls)=>({choices:[{delta:{content,tool_calls},finish_reason:tool_calls?'tool_calls':'stop'}]});
const call=(name,args,id='call1')=>({index:0,id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const data=value=>'data: '+JSON.stringify(value)+'\r\n\r\n';
function sse(...values){
  const bytes=new TextEncoder().encode(': comment\r\n'+values.map(data).join('')+'data: [DONE]\r\n\r\n');
  let offset=0;
  return new Response(new ReadableStream({pull(controller){
    if(offset===bytes.length)return controller.close();
    controller.enqueue(bytes.slice(offset,offset+1));offset++;
  }}),{headers:{'Content-Type':'text/event-stream'}});
}
async function fixture(t,fetch,options={}){
  const session=options.session??createAutomationSession({grants:['read','run','write']});
  const log=[];
  const config={provider:'openai',url,model:'nova',fetch,session,onEvent:e=>log.push(e),...options};
  const verified=await verifyProvider(config);
  const engine=createConversation({...config,verified});
  t.after(()=>{engine.close();session.close?.()});
  return {session,log,engine,verified};
}

test('Ollama over loopback streams and continues a five-state J2 check through the real Studio session',async t=>{
  const start=1760000000000,end=start+60000;
  const record=['3000000701','Orion',start,15,.001,53,0,0,0,0,0,0];
  record[16]={kind:'ideal',propagator:'j2',start,end};
  const seed=createAutomationSession();
  const initial={...seed.snapshot(),start,end,time:start,epoch:start,records:[record]};
  seed.close();
  const session=createAutomationSession({initial,worker:async input=>screenOrbit(input,lib),grants:['read','run']});
  const vehicle='sat:'+record[0],args={vehicle,stepSeconds:15};
  const expected=screenOrbit({record,start,end,stepMs:15000,args},lib);
  const wire=[];
  let job;
  const server=createServer(async(req,res)=>{
    if(req.url==='/api/tags')return res.end(JSON.stringify(native));
    const buffers=[];for await(const buffer of req)buffers.push(buffer);
    const request=JSON.parse(Buffer.concat(buffers));
    wire.push({url:req.url,...request});
    const last=request.messages.at(-1);
    const tool=(name,args)=>({message:{role:'assistant',tool_calls:[{function:{name,arguments:args}}]}});
    const round=wire.length;
    if(round===3)job=JSON.parse(last.content).data.id;
    const chunk=round===1?tool('nebula_tools',{select:['of_orbit_check']}):
      round===2?tool('of_orbit_check',args):
      round===3?tool('of_wait',{job}):
      round===4?tool('of_results',{job}):{message:{content:'Five states checked.'}};
    res.setHeader('Content-Type','application/x-ndjson');
    res.write(JSON.stringify({message:{thinking:'test-internal'},done:false})+'\n');
    res.write(JSON.stringify({...chunk,done:false})+'\n');
    res.end('{"done":true}\n');
  });
  await new Promise((resolve,reject)=>{server.on('error',reject);server.listen(0,'127.0.0.1',resolve)});
  t.after(()=>{server.closeAllConnections();server.close()});
  const {engine,log,verified}=await fixture(t,fetch,{session,provider:'ollama',url:'http://127.0.0.1:'+server.address().port});
  assert.equal(verified.model,'nova:latest');
  assert.deepEqual(await engine.send('Check this J2 arc',{rounds:2}),{complete:false});
  assert.equal(engine.pending,true);
  assert.equal((await engine.send()).text,'Five states checked.');
  assert.equal(wire.length,5);
  assert.ok(wire.every(x=>x.url==='/api/chat'&&x.stream));
  assert.equal(wire[1].messages.at(-1).tool_name,'nebula_tools');
  assert.deepEqual(wire[1].messages.at(-2).tool_calls[0].function.arguments,{select:['of_orbit_check']});
  assert.ok(wire[1].tools.some(t=>t.function.name==='of_orbit_check'));
  assert.equal(wire[1].messages.at(-2).thinking,'test-internal');
  assert.ok(!JSON.stringify(log).includes('test-internal'));
  const summary=JSON.parse(wire.at(-1).messages.at(-1).content).data.summary;
  assert.equal(summary.valid,5);
  assert.deepEqual(summary.checks,expected.checks);
});

for(const provider of ['openai','lmstudio','vllm'])test(provider+' reassembles split UTF-8 and parallel SSE calls, validates tools and respects grants',async t=>{
  const seen=[];
  const {engine,log}=await fixture(t,async(target,init)=>{
    assert.equal(init.redirect,'error');
    assert.equal(init.credentials,'omit');
    assert.equal(init.headers.Authorization,'Bearer transient-token');
    if(target===url+'/models')return Response.json(metadata);
    assert.equal(target,url+'/chat/completions');
    seen.push(JSON.parse(init.body));
    if(seen.length===1)return sse(
      {choices:[{delta:{content:'Trajectoire °',tool_calls:[
        {id:'1',index:0,type:'function',function:{name:'of_cat',arguments:'{"sect'}},
        {id:'2',index:1,type:'function',function:{name:'of_status',arguments:'{'}}]}}]},
      chat('',[{index:1,function:{arguments:'}'}},{index:0,function:{name:'alog',arguments:'ion":"objects"}'}}]));
    if(seen.length===2)return sse(chat('',[call('of_view',{window:'3d'})]));
    if(seen.length===3)return sse(chat('',[call('of_catalog',{section:'not-a-section'})]));
    return sse(chat('Done.'));
  },{provider,token:'transient-token',session:createAutomationSession()});
  assert.equal((await engine.send('List objects')).text,'Done.');
  assert.equal(seen[1].messages.at(-3).content,'Trajectoire °');
  assert.equal(seen[1].messages.at(-2).tool_call_id,'1');
  assert.equal(seen[1].messages.at(-1).tool_call_id,'2');
  assert.equal(JSON.parse(seen[1].messages.at(-2).content).ok,true);
  assert.equal(JSON.parse(seen[2].messages.at(-1).content).ok,false);
  assert.equal(JSON.parse(seen[3].messages.at(-1).content).ok,false);
  assert.ok(!seen[0].tools.some(t=>['of_view','of_run','of_export'].includes(t.function.name)));
  assert.ok(!JSON.stringify([log,seen]).includes('transient-token'));
  engine.clear();
  await engine.send('Again');
  assert.equal(seen.at(-1).messages.length,2);
});

test('human edits win revision conflicts and continuation does not silently replay an edit',async t=>{
  const session=createAutomationSession({grants:['read','write']});
  const revision=session.inspectLocal(false).revision;
  const input={revision,name:'Analyst',start:1760000000000,end:1760000060000};
  let count=0;
  const {engine}=await fixture(t,async(target,init)=>{
    if(!init.body)return Response.json(metadata);
    if(++count===1)return sse(chat('',[call('nebula_tools',{select:['of_new']})]));
    if(count===2){
      assert.equal((await session.call('of_new',input)).ok,true);
      return sse(chat('',[call('of_new',{...input,name:'Agent'})]));
    }
    assert.equal(JSON.parse(JSON.parse(init.body).messages.at(-1).content).error.code,'STALE');
    return sse(chat('Review human changes.'));
  },{session});
  await assert.rejects(engine.send('New scenario'),/mission changed/i);
  assert.equal(count,2);
  assert.equal(session.snapshot().name,'Analyst');
  assert.equal((await engine.send()).text,'Review human changes.');
  assert.equal(session.snapshot().name,'Analyst');
});

test('truncated streams, malformed arguments and duplicate IDs fail closed before any pending calls',async t=>{
  let count=0;
  const {engine,log}=await fixture(t,async(target,init)=>{
    if(!init.body)return Response.json(metadata);
    if(++count===1)return sse({choices:[{delta:{tool_calls:[call('of_status',{})]}}]});
    if(count===2)return sse(chat('',[call('of_status',{}),{...call('of_status',{},'bad'),index:1,function:{name:'of_status',arguments:'{'}}]));
    return sse(chat('',[call('of_status',{}),{...call('of_status',{}),index:1}]));
  });
  await assert.rejects(engine.send('Read status'),/interrupted/);
  await assert.rejects(engine.send(),/Invalid function/);
  await assert.rejects(engine.send(),/duplicate/);
  assert.equal(log.filter(event=>event.type==='call').length,0);
});

test('cancellation releases an unread stream and allows an explicit retry without replaying prior calls',async t=>{
  let started;
  const streamReady=new Promise(resolve=>{started=resolve});
  let count=0,canceled=false;
  const {engine}=await fixture(t,async(target,init)=>{
    if(!init.body)return Response.json(metadata);
    if(++count===1)return sse(chat('',[call('of_status',{})]));
    if(count===2)return new Response(new ReadableStream({pull(){started()},cancel(){canceled=true}}));
    assert.equal(JSON.parse(init.body).messages.at(-1).tool_call_id,'call1');
    return sse(chat('Recovered'));
  });
  const pending=engine.send('Read status');
  await streamReady;engine.cancel();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(canceled,true);
  assert.equal((await engine.send()).text,'Recovered');
});

test('provider discovery rejects unknown models, URL credentials, unsafe delegation and unsupported agents',async()=>{
  assert.equal(listProviders().length,5);
  const config={provider:'openai',url,model:'missing',fetch:async()=>Response.json(metadata)};
  await assert.rejects(verifyProvider(config),/unavailable/);
  await assert.rejects(verifyProvider({...config,url:'https://key@model.example.test/v1'}),/credentials/);
  await assert.rejects(verifyProvider({...config,url:'http://lan.example.test',token:'secret'}),/HTTPS/);
  await assert.rejects(verifyProvider({...config,fetch:async()=>new Response('secret',{status:401})}),/Check the access token/);
  await assert.rejects(verifyProvider({...config,provider:'a2a',fetch:async()=>Response.json({
    name:'Unsafe',protocolVersion:'0.3.0',url:'https://other.example.test/'})}),/same-origin/);
});

test('A2A 1.0 extension negotiates structured tool calls and returns results in the correct task and context',async t=>{
  const rpc='https://model.example.test/a2a',messages=[];
  const card={name:'Planner',supportedInterfaces:[{url:rpc,protocolBinding:'JSONRPC',protocolVersion:'1.0'}],
    capabilities:{streaming:true,extensions:[{uri:extension}]}};
  const {engine}=await fixture(t,async(target,init)=>{
    if(!init.body)return Response.json(card);
    assert.equal(target,rpc);
    assert.equal(init.headers['A2A-Version'],'1.0');
    assert.equal(init.headers['A2A-Extensions'],extension);
    const {id,params,method}=JSON.parse(init.body);
    assert.equal(method,'SendStreamingMessage');
    messages.push(params.message);
    const result=messages.length===1?{task:{id:'task',contextId:'conversation',status:{state:'TASK_STATE_INPUT_REQUIRED',
      message:{role:'ROLE_AGENT',extensions:[extension],parts:[{data:{nebula:{call:{name:'of_status',id:'req',arguments:{}}}}}]}}}}:
      {statusUpdate:{taskId:'task',contextId:'conversation',status:{state:'TASK_STATE_COMPLETED',
        message:{role:'ROLE_AGENT',parts:[{text:'Read the mission.'}]}}}};
    return sse({id,jsonrpc:'2.0',result});
  },{provider:'a2a'});
  assert.equal((await engine.send('Describe')).text,'Read the mission.');
  assert.equal(messages[0].role,'ROLE_USER');
  assert.equal(messages[1].taskId,'task');
  assert.equal(messages[1].contextId,'conversation');
  const answer=messages[1].parts[0].data.nebula.results[0];
  assert.equal(answer.id,'req');
  assert.equal(answer.result.ok,true);
});

test('A2A 0.3 plain agent receives only the user message and cannot execute text or data',async t=>{
  const rpc='https://model.example.test/rpc';
  const {engine,session}=await fixture(t,async(target,init)=>{
    if(!init.body)return Response.json({name:'Legacy',protocolVersion:'0.3.0',url:rpc});
    const {method,id,params}=JSON.parse(init.body);
    assert.equal(method,'message/send');
    assert.deepEqual(params.message.parts,[{kind:'text',text:'Hello'}]);
    return Response.json({id,jsonrpc:'2.0',result:{role:'agent',kind:'message',extensions:[extension],parts:[
      {kind:'data',data:{nebula:{call:{name:'of_status',id:'1',arguments:{}}}}},{kind:'text',text:'Hello from agent.'}]}});
  },{provider:'a2a'});
  assert.equal(engine.usesTools,false);
  assert.equal((await engine.send('Hello')).text,'Hello from agent.');
  assert.equal(session.audit().length,0);
});

test('declining a change stops later calls in the same reply and waits for the human',async t=>{
  const calls=[];
  const session={call:async(name,args)=>{
    calls.push(name);
    if(name==='of_status')return {ok:true,data:{grants:['read','write']},revision:'r1'};
    return {ok:false,error:{code:'DECLINED',message:'Edit declined.'}};
  }};
  const {engine,log}=await fixture(t,async(target,init)=>{
    if(!init.body)return Response.json(metadata);
    return sse(chat('',[call('of_commands',{mode:'commit',revision:'r1',document:{version:1,commands:[]}}),
      {...call('of_view',{window:'3d'},'view'),index:1}]));
  },{session});
  await assert.rejects(engine.send('Edit and show'),/declined/);
  assert.deepEqual(calls,['of_status','of_commands']);
  assert.ok(log.some(e=>e.type==='result'&&e.detail.includes('Skipped')));
});

test('huge tool results stay in Studio and send only a clearly marked preview',async t=>{
  const session={call:async name=>name==='of_status'?{ok:true,data:{grants:['read']}}:
    {ok:true,revision:'r1',data:{rows:Array(400).fill('x'.repeat(10000)),tail:'never copy'}}};
  let count=0;
  const {engine}=await fixture(t,async(target,init)=>{
    if(!init.body)return Response.json(metadata);
    if(++count===1)return sse(chat('',[call('of_catalog',{section:'objects'})]));
    const content=JSON.parse(init.body).messages.at(-1).content;
    assert.equal(JSON.parse(content).truncated,true);
    assert.ok(content.length<5000&&!content.includes('never copy'));
    return sse(chat('Request a smaller page.'));
  },{session});
  await engine.send('Inspect',{contextChars:10000});
});

test('service metadata and active chat are bound to the chosen endpoint and provider',async()=>{
  const config={provider:'openai',url,model:'nova',fetch:async()=>Response.json(metadata)};
  const verified=await verifyProvider(config);
  assert.throws(()=>createConversation({...config,verified,url:'https://other.example.test/v1'}),/Verify/);
  assert.throws(()=>createConversation({...config,verified,provider:'lmstudio'}),/Verify/);
});

test('A2A polling cancellation requests CancelTask only for the pending agent task',async t=>{
  const rpc='https://model.example.test/a2a',methods=[];
  let ready;
  const pending=new Promise(resolve=>{ready=resolve});
  const {engine}=await fixture(t,async(target,init)=>{
    if(!init.body)return Response.json({name:'Planner',supportedInterfaces:[{url:rpc,protocolBinding:'JSONRPC',protocolVersion:'1.0'}]});
    const {id,method,params}=JSON.parse(init.body);
    methods.push(method);
    if(method==='CancelTask')assert.equal(params.id,'job');
    return Response.json({id,jsonrpc:'2.0',result:{task:{id:'job',contextId:'here',status:{state:'TASK_STATE_WORKING'}}}});
  },{provider:'a2a',onEvent:e=>{if(e.type==='status')ready()}});
  const response=engine.send('Check orbit');
  await pending;engine.cancel();
  await assert.rejects(response,{name:'AbortError'});
  assert.deepEqual(methods,['SendMessage','CancelTask']);
});

test('Ollama length limit cannot authorize a tool call from incomplete generation',async t=>{
  const {engine,log}=await fixture(t,async(target,init)=>{
    if(!init.body)return Response.json(native);
    return Response.json({done:true,done_reason:'length',message:{tool_calls:[{function:{name:'of_status',arguments:{}}}]}});
  },{provider:'ollama'});
  await assert.rejects(engine.send('Check status'),/stopped early/);
  assert.ok(!log.some(e=>e.type==='call'));
});

test('paused sessions and reduced grants prevent transmission of earlier results',async t=>{
  let paused=true,grants=['read','run'],sent=0;
  const session={inspectLocal:()=>({paused}),call:async()=>({ok:true,data:{grants,mode:'independent'}})};
  const {engine}=await fixture(t,async(target,init)=>{
    if(!init.body)return Response.json(metadata);
    sent++;
    return sse(chat('Ready'));
  },{session});
  await assert.rejects(engine.send('Start'),/paused/);
  assert.equal(sent,0);
  paused=false;
  await engine.send();
  grants=['read'];
  await assert.rejects(engine.send('Continue'),/Grants changed/);
  assert.equal(sent,1);
  engine.clear();
  await engine.send('Read only');
  assert.equal(sent,2);
});
