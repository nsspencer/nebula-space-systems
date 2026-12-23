import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {request} from 'node:http';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {PassThrough} from 'node:stream';
import {setTimeout as sleep} from 'node:timers/promises';
import {startBridge} from '../bridge.mjs';
import {automationTools} from '../public/automation-tools.mjs';

const origin='http://127.0.0.1:4173',init={
  protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Test',version:'1.0'}
};
const tools=[{name:'studio_read',description:'Example read',inputSchema:{type:'object'}},
  {name:'studio_commit',description:'Example write',inputSchema:{type:'object'}}];
const pairing={name:'orbital_pairing'};
const meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{}};
const frame=(method,id,params)=>JSON.stringify({jsonrpc:'2.0',method,id,params})+'\n';
function pipe(input,output){
  const reader=createInterface({input:output,crlfDelay:Infinity})[Symbol.asyncIterator]();
  const next=async()=>{
    const timeout=new AbortController();
    try{
      const {value,done}=await Promise.race([reader.next(),sleep(5000,0,{signal:timeout.signal}).then(()=>{throw Error('Missing MCP reply');})]);
      assert.equal(done,false);
      const msg=JSON.parse(value);assert.equal(msg.jsonrpc,'2.0');
      return msg;
    }finally{timeout.abort();}
  };
  const send=(...args)=>input.write(frame(...args));
  const rpc=async(...args)=>{send(...args);return next();};
  async function initialize(){
    const response=await rpc('initialize',1,init);
    assert.equal(response.result.capabilities.tools.listChanged,true);
    assert.equal(response.result.protocolVersion,init.protocolVersion);
    send('notifications/initialized');
  }
  return {next,rpc,send,input,initialize};
}
async function harness(t,options={}){
  const input=new PassThrough(),output=new PassThrough(),client=pipe(input,output);
  const bridge=await startBridge({input,output,port:0,...options});
  t.after(()=>{bridge.close();input.end();output.end();});
  await client.initialize();
  const response=await client.rpc('tools/call',2,pairing);
  const {port,code}=response.result.structuredContent;
  assert.equal(port,bridge.port);assert.equal(code.length,24);
  const url='http://127.0.0.1:'+bridge.port;
  function post(path,token,body={},headers={}){
    return fetch(url+path,{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json',...headers},
      body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
  }
  const send=async(...args)=>{
    const response=await post(...args);
    assert.equal(response.status,200);
    return response.json();
  };
  async function connect(){
    const {token}=await send('/pair',code,{tools});
    assert.equal(token.length,43);assert.notEqual(token,code);
    assert.equal((await client.next()).method,'notifications/tools/list_changed');
    return (path,body)=>send(path,token,body);
  }
  return {...client,port,code,url,post,connect};
}

test('real stdio framing, handshake, public discovery without access or secret logs and prompt EOF shutdown',{timeout:10000},async t=>{
  const child=spawn(process.execPath,[fileURLToPath(new URL('../bridge.mjs',import.meta.url)),'--port','0'],{windowsHide:true});
  t.after(()=>{if(child.exitCode==null)child.kill();});
  const exited=once(child,'exit');
  let logs='';child.stderr.on('data',b=>{logs+=b;});
  const c=pipe(child.stdin,child.stdout);
  await c.initialize();
  c.send('ping',2);c.send('tools/list','3');
  assert.deepEqual((await c.next()).result,{});
  const list=await c.next();
  assert.equal(list.result.tools[0].name,'orbital_pairing');
  assert.deepEqual(list.result.tools.slice(1),automationTools().map(({name,description,inputSchema,outputSchema,annotations})=>({name,description,inputSchema,outputSchema,annotations})));
  assert.ok(list.result.tools.some(t=>t.name==='of_status'));
  const status=(await c.rpc('tools/call',4,pairing)).result;
  assert.ok(status.structuredContent.port>0);
  assert.deepEqual(JSON.parse(status.content[0].text),status.structuredContent);
  assert.equal(status.structuredContent.paired,false);
  assert.equal((await c.rpc('tools/call',5,{name:'studio_commit'})).error.code,-32602);
  const blocked=await c.rpc('tools/call',6,{name:'of_status'});
  assert.equal(blocked.result.isError,true);
  assert.equal(blocked.result.structuredContent.code,'PAIR_REQUIRED');
  child.stdin.end();
  assert.deepEqual(await exited,[0,null]);
  assert.equal(logs,'');
});

test('per-request MCP metadata and discovery work without a handshake',async t=>{
  const input=new PassThrough(),output=new PassThrough(),c=pipe(input,output);
  const app=await startBridge({port:0,input,output});
  t.after(()=>{app.close();input.end();output.end();});
  assert.equal((await c.rpc('server/discover',1,{})).error.code,-32602);
  const modern=await c.rpc('server/discover',2,{_meta:meta});
  assert.equal(modern.result.cacheScope,'private');
  assert.ok(Number.isSafeInteger(modern.result.ttlMs));
  assert.equal(modern.result.resultType,'complete');
  assert.ok(modern.result.supportedVersions.includes('2026-07-28'));
  assert.equal(modern.result._meta['io.modelcontextprotocol/serverInfo'].name,'orbital-field');
  const invalid=await c.rpc('tools/list',3,{_meta:{...meta,'io.modelcontextprotocol/protocolVersion':'2099-10-21'}});
  assert.equal(invalid.error.code,-32022);
  assert.equal(invalid.error.data.requested,'2099-10-21');
  const missing=await c.rpc('tools/list',4,{_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28'}});
  assert.equal(missing.error.code,-32602);
  const list=await c.rpc('tools/list',5,{_meta:meta});
  assert.equal(list.result.cacheScope,'private');
  assert.equal(list.result.ttlMs,0);
  assert.equal(list.result.tools[0].name,'orbital_pairing');
  assert.equal((await c.rpc('tools/list',6)).error.code,-32602);
  assert.equal((await c.rpc('tools/call',7,{...pairing,_meta:meta})).result.structuredContent.origin,origin);
});

test('hosted Studio requires an exact opt-in and a separate grant',async t=>{
  const site='https://www.nebulaspacesystems.com';
  for(const origin of [site+'/',site+':444',site+'.example.com',site.replace('https:','http:'),site.replace('www.','')])
    await assert.rejects(startBridge({origin}),/local Studio origin/);
  const local=await harness(t);
  assert.equal((await local.post('/pair',local.code,{tools},{origin:site})).status,403);
  const web=await harness(t,{origin:site});
  assert.equal((await web.post('/pair',web.code,{tools})).status,403);
  const response=await fetch(web.url+'/pair',{method:'OPTIONS',headers:{origin:site,
    'access-control-request-method':'POST','access-control-request-private-network':'true'}});
  assert.equal(response.headers.get('access-control-allow-origin'),site);
  assert.equal(response.headers.get('access-control-allow-private-network'),'true');
  assert.equal((await web.post('/pair','wrong',{tools},{origin:site})).status,401);
  assert.equal((await web.post('/pair',web.code,{tools},{origin:site})).status,200);
});

test('only exact loopback origin and host accepted, preflight is narrow, no HTTP tool calls',async t=>{
  for(const value of ['http://192.168.100.50:4173','https://example.org','http://127.0.0.1:4173/path','http://user@127.0.0.1:4173'])
    await assert.rejects(startBridge({origin:value}),/local Studio origin/);
  const {port,post,url,code}=await harness(t);
  const preflight=await fetch(url+'/pair',{method:'OPTIONS',headers:{origin,'access-control-request-method':'POST','access-control-request-headers':'authorization, content-type'}});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('access-control-allow-origin'),origin);
  assert.equal(preflight.headers.get('access-control-allow-methods'),'POST');
  assert.equal(preflight.headers.has('access-control-allow-credentials'),false);
  for(const bad of ['null','http://127.0.0.1:5138','http://example.org','http://127.0.0.1:4173.example.org']){
    const res=await post('/pair',code,{tools},{origin:bad});
    assert.equal(res.status,403);
    assert.equal(res.headers.has('access-control-allow-origin'),false);
  }
  const badHost=await new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,path:'/pair',method:'POST',headers:{host:'localhost:'+port,origin}},
      res=>{res.resume();resolve(res.statusCode);});
    req.on('error',reject);req.end();
  });
  assert.equal(badHost,403);
  assert.equal((await fetch(url+'/pair')).status,403);
  assert.equal((await fetch(url+'/pair',{headers:{origin}})).status,405);
  assert.equal((await post('/pair',code,{tools},{'content-type':'text/plain'})).status,415);
  for(const path of ['/tools/call','/rpc','/pair?code=missing','/api','/files'])
    assert.equal((await post(path,code)).status,404);
  assert.equal((await post('/pair','bad',{tools})).status,401);
  assert.equal((await post('/poll',code)).status,401);
});

test('one code authorizes exactly one tab, rejects invalid schemas and rotates on disconnect',async t=>{
  const {code,post,rpc,next}=await harness(t);
  for(const invalid of [[],[tools[0],tools[0]],[{...tools[0],name:pairing.name}],[{...tools[0],name:'bad name'}],[{...tools[0],inputSchema:{type:'array'}}]])
    assert.equal((await post('/pair',code,{tools:invalid})).status,400);
  const claims=await Promise.all([post('/pair',code,{tools}),post('/pair',code,{tools})]);
  assert.deepEqual(claims.map(r=>r.status).sort(),[200,401]);
  const {token,schemaDrift}=await claims.find(r=>r.status===200).json();
  assert.equal(schemaDrift,true,'Different tab definitions must trigger the bridge update warning');
  assert.equal((await next()).method,'notifications/tools/list_changed');
  const list=await rpc('tools/list',3);
  assert.deepEqual(list.result.tools.slice(1),tools);
  const status=await rpc('tools/call',4,pairing);
  assert.equal(status.result.structuredContent.paired,true);
  assert.equal(Object.hasOwn(status.result.structuredContent,'code'),false);
  assert.equal((await post('/close',code)).status,401);
  assert.equal((await post('/close',token)).status,200);
  assert.equal((await next()).method,'notifications/tools/list_changed');
  for(const path of ['/poll','/reply','/close'])assert.equal((await post(path,token)).status,401);
  assert.equal((await post('/pair',code,{tools})).status,401);
  assert.notEqual((await rpc('tools/call',5,pairing)).result.structuredContent.code,code);
});

test('calls preserve opaque arguments, correlate out-of-order browser results and report permission errors',async t=>{
  const c=await harness(t),tab=await c.connect();
  const args={epoch:1797292840123,units:'°',note:'one\ntwo'};
  c.send('tools/call',3,{name:'studio_read',arguments:args});
  c.send('tools/call','3',{name:'studio_commit'});
  const first=await tab('/poll'),second=await tab('/poll');
  assert.equal(first.name,'studio_read');
  assert.deepEqual(first.arguments,args);
  assert.equal(second.name,'studio_commit');
  assert.notEqual(first.id,second.id);
  const result={code:'DENIED',message:'Write scope not granted.'};
  assert.equal((await tab('/reply',{id:'unknown',result})).ok,false);
  assert.equal((await tab('/reply',{id:second.id,result,isError:true})).ok,true);
  assert.equal((await tab('/reply',{id:second.id,result})).ok,false);
  const denial=await c.next();
  assert.equal(denial.id,'3');
  assert.equal(denial.result.isError,true);
  assert.deepEqual(denial.result.structuredContent,result);
  const observed={rows:[1,2,3],missing:null};
  assert.equal((await tab('/reply',{id:first.id,result:observed})).ok,true);
  const response=await c.next();
  assert.equal(response.id,3);
  assert.equal(response.result.isError,false);
  assert.deepEqual(JSON.parse(response.result.content[0].text),observed);
});

test('public resource discovery, scoped metadata and monotone progress',async t=>{
  const c=await harness(t);
  const rows=(await c.rpc('resources/list',21,{})).result.resources;
  assert.ok(rows.some(r=>r.name==='commands/insert'));
  assert.ok(rows.some(r=>r.name==='kinds/vehicle'));
  const science=rows.find(r=>r.name==='science');
  assert.equal(science.uri,'nebula://reference/science');
  const guide=JSON.parse((await c.rpc('resources/read',20,{uri:science.uri})).result.contents[0].text);
  assert.equal(guide.workflow.version,2);
  assert.equal(guide.example.engine,'python');
  assert.equal(guide.dataset.rows.length,5);
  const {uri}=rows.find(r=>r.name==='tools/of_status');
  const result=(await c.rpc('resources/read',22,{uri})).result;
  assert.ok(JSON.parse(result.contents[0].text).outputSchema);
  assert.equal((await c.rpc('resources/read',23,{uri:'file:///arbitrary'})).error.code,-32002);
  const tab=await c.connect();
  c.send('tools/call',24,{name:'studio_read',_meta:{progressToken:'p','com.nebulaspacesystems/requestKey':'once'}});
  const ticket=await tab('/poll');
  assert.equal(ticket.requestKey,'once');assert.equal(ticket.progress,true);
  const p={id:ticket.id,progress:.5};
  assert.equal((await tab('/progress',p)).ok,true);
  const n=await c.next();
  assert.equal(n.method,'notifications/progress');
  assert.equal(n.params.progressToken,'p');
  assert.equal((await tab('/progress',p)).ok,false);
  await tab('/reply',{id:ticket.id,result:{ok:true}});
  assert.equal((await c.next()).id,24);
  assert.equal((await tab('/progress',{...p,progress:1})).ok,false);
});

test('cancel removes queued work, tells the tab about delivered calls and drops late replies',async t=>{
  const c=await harness(t,{pollMs:80}),tab=await c.connect();
  c.send('tools/call',3,{name:'studio_commit'});
  c.send('notifications/cancelled',undefined,{requestId:3});
  c.send('tools/call',4,{name:'studio_read'});
  const delivered=await tab('/poll');
  assert.equal(delivered.name,'studio_read');
  c.send('notifications/cancelled',undefined,{requestId:4});
  assert.deepEqual(await tab('/poll'),{cancel:delivered.id});
  assert.equal((await tab('/reply',{id:delivered.id,result:'late'})).ok,false);
  assert.deepEqual(await tab('/poll'),{idle:true});
  assert.deepEqual(await c.rpc('ping',5),{jsonrpc:'2.0',result:{},id:5});
});

test('disconnect releases all waiting calls and pending polls',async t=>{
  const c=await harness(t),tab=await c.connect();
  c.send('tools/call',3,{name:'studio_read'});
  await tab('/poll');
  const call=tab('/poll').catch(e=>e);
  await sleep(25);
  await tab('/close');
  assert.equal((await call).actual,401);
  assert.equal((await c.next()).result.structuredContent.code,'BROWSER_DISCONNECTED');
  assert.equal((await c.next()).method,'notifications/tools/list_changed');
  assert.equal((await c.rpc('tools/list',4)).result.tools.length,automationTools().length+1);
});

test('timeouts, expiring pair codes and tab lease release pending work',{timeout:10000},async t=>{
  const c=await harness(t,{codeMs:10,leaseMs:1500,pollMs:60,timeoutMs:100,maxPending:1});
  await sleep(25);
  assert.equal((await c.post('/pair',c.code,{tools})).status,401);
  assert.notEqual((await c.rpc('tools/call',3,pairing)).result.structuredContent.code,c.code);
  const d=await harness(t,{leaseMs:1000,pollMs:60,timeoutMs:500,maxPending:1});
  const send=await d.connect();
  d.send('tools/call',3,{name:'studio_read'});
  const overflow=await d.rpc('tools/call',4,{name:'studio_read'});
  assert.equal(overflow.result.structuredContent.code,'BRIDGE_BUSY');
  const first=await send('/poll');
  const timeout=await d.next();
  assert.equal(timeout.result.structuredContent.code,'BRIDGE_TIMEOUT');
  assert.deepEqual(await send('/poll'),{cancel:first.id});
  assert.equal((await d.next()).method,'notifications/tools/list_changed');
  assert.equal((await d.rpc('tools/call',5,pairing)).result.structuredContent.paired,false);
});

test('bad messages, method errors and exhausted byte budgets leave the stream usable',async t=>{
  const c=await harness(t,{maxMessageMiB:1/1024});
  c.input.write('{"broken":"data"\r\n');
  assert.equal((await c.next()).error.code,-32700);
  c.input.write(Buffer.from([255,10]));
  assert.equal((await c.next()).error.code,-32700);
  c.input.write('x'.repeat(1040));
  c.input.write('\n');
  assert.equal((await c.next()).error.code,-32700);
  c.input.write('[]\n');
  assert.equal((await c.next()).error.code,-32600);
  assert.equal((await c.rpc('bogus',5)).error.code,-32601);
  assert.equal((await c.rpc('tools/call',6,{name:'studio_read',arguments:[]})).error.code,-32602);
  assert.equal((await c.post('/pair',c.code,{tools:[{...tools[0],description:'z'.repeat(1500)}]})).status,413);
  const bytes=Buffer.from(frame('ping','π'));
  c.input.write(bytes.subarray(0,bytes.indexOf(0xcf)+1));c.input.write(bytes.subarray(bytes.indexOf(0xcf)+1));
  assert.equal((await c.next()).id,'π');
});
