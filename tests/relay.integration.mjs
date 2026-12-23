// Explicit integration suite. Loopback only. The optional SDK, workerd
// emulator and relay dependencies are deliberately outside the app package.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import net from 'node:net';
import {createServer} from 'node:http';
import {setTimeout as sleep} from 'node:timers/promises';
import '../relay/build-catalog.mjs';
import {configuration,secret,digest} from '../relay/config.mjs';
import {connectRelay} from '../public/agent-relay.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';

const {lan}=await import('../relay/lan.mjs');
const {fingerprint}=await import('../relay/mcp.mjs');
const service=createRequire(new URL('../relay/lan.mjs',import.meta.url));
const sdk=createRequire(new URL('../.orbital-cache/mcp-check/verify.cjs',import.meta.url));
const hosting=createRequire(new URL('../hosting/tools/package.json',import.meta.url));
const {Client}=sdk('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=sdk('@modelcontextprotocol/sdk/client/streamableHttp.js');
const ws=service('ws');
const {generateKeyPair,exportJWK,SignJWT}=service('jose');
const studio='https://studio.test',loopback='127.0.0.1';
const http=globalThis.fetch;
const sockets=[];
class StudioWebSocket extends ws{
  constructor(url,protocols){super(url,protocols,{origin:studio});sockets.push(this)}
}
const latest='2026-07-28';
const ns='io.modelcontextprotocol/';
async function room(overrides={}){
  const tab=secret(),agent=secret();
  const settings={studio,tabHash:await digest(tab),agentHash:await digest(agent),
    expiresAt:new Date(Date.now()+300000).toISOString(),...overrides};
  return {settings,tab,agent};
}
async function setup(t,worker=false,overrides={}){
  const free=net.createServer().listen(0,loopback);
  await once(free,'listening');
  const {port}=free.address();
  await new Promise(resolve=>free.close(resolve));
  const origin='http://'+loopback+':'+port;
  const a=await room(overrides),b=await room();
  const raw={origin,rooms:{alpha:a.settings,beta:b.settings}};
  const url=origin+'/mcp/alpha',other=origin+'/mcp/beta';
  if(!worker){
    const app=lan({raw,dbFile:':memory:'});
    app.server.listen(port,loopback);
    await once(app.server,'listening');
    t.after(()=>app.close());
  }else{
    const {Miniflare,convertV4MiniflareOptions,Log,LogLevel}=hosting('miniflare');
    const {build}=hosting('esbuild');
    const script=(await build({entryPoints:['relay/worker.mjs'],bundle:true,format:'esm',write:false,external:['cloudflare:workers']})).outputFiles[0].text;
    const mf=new Miniflare(convertV4MiniflareOptions({host:loopback,port,log:new Log(LogLevel.WARN),
      resourcePersistencePath:'.orbital-cache/relay-durable/'+secret(),workers:[{name:'studio',modules:true,script,
      compatibilityDate:'2026-06-01',bindings:{NEBULA_RELAY:JSON.stringify(raw)},
      durableObjects:{STUDIO_ROOMS:{className:'StudioRoom',useSQLite:true}}}]}));
    t.after(()=>mf.dispose());
    await mf.ready;
  }
  const before=globalThis.WebSocket;
  globalThis.WebSocket=StudioWebSocket;
  globalThis.fetch=(target,options)=>{
    if(typeof target==='string'&&target.endsWith('/tab')){
      assert.equal(new URL(target).origin,origin);
      const headers=new Headers(options.headers);headers.set('Origin',studio);
      return http(target,{...options,headers});
    }
    return http(target,options);
  };
  t.after(()=>{globalThis.fetch=http;globalThis.WebSocket=before;sockets.length=0});
  const call=(method='tools/list',params={},opts={})=>{
    const headers={accept:'application/json, text/event-stream','content-type':'application/json',
      authorization:'Bearer '+(opts.agent??a.agent),'Mcp-Method':method,'MCP-Protocol-Version':latest,
      ...params.name&&{'Mcp-Name':params.name},...params.uri&&{'Mcp-Name':params.uri},...opts.headers};
    return http(opts.url??url,{method:'POST',headers,signal:opts.signal,
      body:JSON.stringify({jsonrpc:'2.0',id:opts.id??7,method,params:{...params,
        _meta:{[ns+'protocolVersion']:latest,[ns+'clientCapabilities']:{},...params._meta}}})});
  };
  return {url,other,a,b,call,raw};
}

for(const worker of [false,true]){
  if(worker&&process.argv.includes('--lan-only'))continue;
  test((worker?'workerd':'LAN')+' with the reference SDK and a real mission session',async t=>{
    const {url,other,a,b,call}=await setup(t,worker);
    const session=createAutomationSession({grants:['read','run','write']});
    const initial=await call();
    assert.equal(initial.status,503,(await initial.text()).slice(0,800));
    assert.equal((await call('tools/list',{}, {headers:{Origin:'https://invalid.test'}})).status,403);
    assert.equal((await call('tools/list',{}, {agent:a.tab})).status,401);
    assert.equal((await call('tools/list',{}, {url:other})).status,401);
    assert.equal((await call('tools/list',{}, {url:other,agent:b.agent})).status,503);
    const socket=await connectRelay({url,token:a.tab,session});
    try{
      await assert.rejects(connectRelay({url,token:a.tab,session:createAutomationSession()}),/another Studio tab/);
      assert.equal((await call('tools/list',{}, {headers:{'Mcp-Method':'ping'}})).status,400);
      assert.equal((await call('server/discover').then(res=>res.json())).result.supportedVersions[0],latest);
      const list=(await call().then(res=>res.json())).result.tools;
      assert.ok(list.some(t=>t.name==='of_new'));
      assert.ok(!list.some(t=>t.name==='of_export'));
      assert.equal((await call('tools/call',{name:'of_export'})).status,400);
      const modern=await call('tools/call',{name:'of_status'},{headers:{'Mcp-Name':'=?base64?'+btoa('of_status')+'?='}});
      assert.equal(modern.status,200);
      const payload=JSON.parse((await modern.text()).split('data: ')[1]);
      assert.equal(payload.result.structuredContent.ok,true);
      const transport=new StreamableHTTPClientTransport(new URL(url),{requestInit:{headers:{Authorization:'Bearer '+a.agent}}});
      const agent=new Client({name:'local-test',version:'1.0.0'},{capabilities:{}});
      try{
        await agent.connect(transport);
        assert.equal((await agent.listTools()).tools.length,list.length);
        assert.ok((await agent.listResources()).resources.some(r=>r.uri==='nebula://reference/tools/of_orbit_check'));
        const reference=await agent.readResource({uri:'nebula://reference/examples'});
        assert.ok(JSON.parse(reference.contents[0].text).rows.length);
        const status=(await agent.callTool({name:'of_status'})).structuredContent;
        assert.equal(status.revision,payload.result.structuredContent.revision);
        const edit={name:'of_new',arguments:{revision:status.revision,name:'Orbital test',start:1000,end:101000},
          _meta:{'com.nebulaspacesystems/requestKey':'mission-write-1'}};
        const applied=(await agent.callTool(edit)).structuredContent;
        assert.equal(applied.ok,true);
        assert.equal(session.snapshot().name,'Orbital test');
        assert.equal((await agent.callTool(edit)).structuredContent.error.code,'ALREADY_APPLIED');
        assert.equal((await agent.callTool({...edit,_meta:{}})).structuredContent.error.code,'STALE');
        await transport.terminateSession();
      }finally{await agent.close()}
    }finally{socket.close()}
    await sleep(100);
    assert.equal((await call()).status,410);
  });
}

test('OAuth resource metadata and pinned JWT enforce audience, scope, expiry, client and subject',async t=>{
  const {publicKey,privateKey}=await generateKeyPair('ES256');
  const issuer='https://auth.test',clientId='approved-client',subject='approved-subject';
  const {url,a,call,raw}=await setup(t,false,{oauth:{issuer,subject,clientId,jwks:{keys:[await exportJWK(publicKey)]}}});
  const auth=await http(url);
  assert.equal(auth.status,401);
  const metadata=auth.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1];
  const info=await http(metadata).then(r=>r.json());
  assert.deepEqual(info.authorization_servers,[issuer]);
  assert.equal(info.resource,url);
  const issue=async extra=>new SignJWT({client_id:clientId,scope:'nebula.mcp',iss:issuer,aud:url,sub:subject,
    exp:Math.floor(Date.now()/1000)+120,...extra}).setProtectedHeader({alg:'ES256',typ:'at+jwt'}).setIssuedAt().sign(privateKey);
  const socket=await connectRelay({url,token:a.tab,session:createAutomationSession()});
  try{
    const verified=await call('tools/list',{}, {agent:await issue({})});
    assert.equal(verified.status,200);
    assert.equal((await verified.json()).result.tools.some(t=>t.name==='of_new'),false);
    for(const wrong of [{aud:url+'-other'},{sub:'other'},{scope:'wrong'},{client_id:'other'},{exp:1}]){
      assert.equal((await call('tools/list',{}, {agent:await issue(wrong)})).status,401);
    }
    assert.throws(()=>configuration({...raw,origin:'http://public.example'}));
    raw.rooms.beta.agentHash=raw.rooms.alpha.tabHash;
    assert.throws(()=>configuration(raw),/own SHA/);
  }finally{socket.close();await sleep(100)}
});

test('legacy sessions stay isolated, progress and cancellation are request-scoped',async t=>{
  const {url,a}=await setup(t);
  const session=createAutomationSession(),started=[],aborted=[];
  const wrapped={...session,async call(name,args,{signal,onProgress}){
    started.push(signal);
    onProgress?.({progress:1,total:2,message:'Sampling'});
    onProgress?.({progress:0,total:2,message:'Dropped'});
    if(args.wait){
      await once(signal,'abort');
      aborted.push(signal);
    }
    return session.call(name,{});
  }};
  const socket=await connectRelay({url,token:a.tab,session:wrapped});
  async function send(method,params,id,sid){
    return http(url,{method:'POST',headers:{Authorization:'Bearer '+a.agent,'Content-Type':'application/json',
      Accept:'application/json, text/event-stream',...sid&&{'Mcp-Session-Id':sid,'Mcp-Protocol-Version':'2025-11-25'}},
      body:JSON.stringify({jsonrpc:'2.0',method,params,id})});
  }
  async function init(){
    const r=await send('initialize',{capabilities:{},protocolVersion:'2025-11-25',clientInfo:{name:'test',version:'1'}},1);
    assert.equal(r.status,200);
    const sid=r.headers.get('mcp-session-id');
    assert.equal((await send('notifications/initialized',{},undefined,sid)).status,202);
    return sid;
  }
  try{
    const first=await init(),second=await init();
    assert.notEqual(first,second);
    const opts={name:'of_status',_meta:{progressToken:'client-token'},arguments:{wait:true}};
    const pending=await send('tools/call',opts,3,first);
    const parallel=await send('tools/call',opts,3,second);
    await sleep(40);
    assert.equal(started.length,2);
    assert.equal((await send('notifications/cancelled',{requestId:3},undefined,first)).status,202);
    assert.match(await pending.text(),/Interrupted/);
    await sleep(40);
    assert.deepEqual(aborted,[started[0]]);
    await parallel.body.cancel();
    await sleep(60);
    assert.equal(aborted.length,2);
    const progress=await send('tools/call',{...opts,arguments:{}},4,first).then(r=>r.text());
    assert.match(progress,/notifications\/progress/);
    assert.match(progress,/client-token/);
    assert.doesNotMatch(progress,/Dropped/);
  }finally{socket.close();await sleep(100)}
});

test('lost socket aborts pending calls. Same tab reconnects without replay and retains its revision',async t=>{
  const {url,a,call}=await setup(t);
  const session=createAutomationSession(),revision=session.inspectLocal(false).revision;
  let calls=0,aborted=false;
  const socket=await connectRelay({url,token:a.tab,session:{...session,
    async call(name,args,options){
      if(++calls===1){await once(options.signal,'abort');aborted=true}
      return session.call(name,args,options);
    }}});
  try{
    const request=await call('tools/call',{name:'of_status'});
    await sleep(40);
    sockets.at(-1).terminate();
    assert.match(await request.text(),/Interrupted/);
    await sleep(1500);
    assert.equal(aborted,true);
    assert.equal(calls,1);
    assert.equal(sockets.length,2);
    const response=await call('tools/call',{name:'of_status'});
    assert.equal(response.status,200);
    assert.equal(JSON.parse((await response.text()).split('data: ')[1]).result.structuredContent.revision,revision);
  }finally{socket.close();await sleep(100)}
});

test('per-room limits, server timeout, message budgets and revocation while throttled',async t=>{
  const {url,a,call}=await setup(t,false,{requestsPerMinute:3,timeoutSeconds:1});
  const session=createAutomationSession();
  let cancelled=false;
  const socket=await connectRelay({url,token:a.tab,session:{...session,async call(name,args,{signal}){
    if(args.large)return {ok:true,data:'a'.repeat(2097152)};
    await once(signal,'abort');
    cancelled=true;
    return {};
  }}});
  try{
    const large=await call('tools/call',{name:'of_status',arguments:{large:true}});
    assert.match(await large.text(),/TRANSFER_SIZE/);
    const timed=await call('tools/call',{name:'of_status'});
    assert.match(await timed.text(),/Call expired/);
    await sleep(40);
    assert.ok(cancelled);
    assert.equal((await call('tools/list',{padding:'a'.repeat(2097152)})).status,413);
    assert.equal((await call()).status,429);
  }finally{socket.close();await sleep(100)}
  assert.equal((await call()).status,410);
});

test('redirects are never followed, endpoint and fetch settings cannot leak credentials',async t=>{
  const {url,a}=await setup(t);
  let visits=0;
  const trap=createServer((_req,res)=>{visits++;res.writeHead(401).end()});
  trap.listen(0,loopback);
  await once(trap,'listening');
  const bait=createServer((_req,res)=>res.writeHead(307,{Location:'http://'+loopback+':'+trap.address().port+'/trap'}).end());
  bait.listen(0,loopback);
  await once(bait,'listening');
  t.after(()=>{trap.close();bait.close()});
  const target='http://'+loopback+':'+bait.address().port+'/mcp/test';
  await assert.rejects(connectRelay({url:target,token:a.tab,session:createAutomationSession(),fetch:http}),/Cannot reach/);
  assert.equal(visits,0);
  for(const endpoint of [url+'?token=secret',url+'#test','http://external.test/mcp/x','https://user:pwd@host/mcp/x']){
    const session=createAutomationSession();
    await assert.rejects(connectRelay({url:endpoint,token:a.tab,session}),/Use an HTTPS/);
    session.close();
  }
  const methods=[];
  const client=await connectRelay({url,token:a.tab,session:createAutomationSession(),fetch:(target,opt)=>{
    assert.equal(target,url+'/tab');
    assert.equal(opt.redirect,'error');
    assert.equal(opt.credentials,'omit');
    assert.equal(opt.referrerPolicy,'no-referrer');
    methods.push(opt.method);
    return fetch(target,opt);
  }});
  client.close();
  await sleep(80);
  assert.deepEqual(methods,['POST','DELETE']);
});

test('single-use upgrade, exact Origin, CORS preflight, catalog and role enforcement',async t=>{
  const {url,a}=await setup(t,false,{maxGrants:['read']});
  const target=url+'/tab',resume=secret();
  const issue=(headers={})=>http(target,{method:'POST',headers:{Authorization:'Bearer '+a.tab,Origin:studio,
    'Nebula-Grants':'read','Nebula-Catalog':fingerprint,'Nebula-Resume':resume,...headers}});
  const preflight=await http(target,{method:'OPTIONS',headers:{Origin:studio}});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('access-control-allow-origin'),studio);
  assert.match(preflight.headers.get('access-control-allow-headers'),/nebula-catalog/);
  assert.equal((await issue({Origin:'https://invalid.test'})).status,403);
  assert.equal((await issue({Authorization:'Bearer '+a.agent})).status,401);
  assert.equal((await issue({'Nebula-Catalog':'wrong'})).status,412);
  assert.equal((await issue({'Nebula-Grants':'read,write'})).status,403);
  const {ticket}=await issue().then(r=>r.json());
  const open=origin=>new ws(target.replace(/^http/,'ws'),['nebula.v1','ticket.'+ticket],{origin});
  await assert.rejects(once(open('https://invalid.test'),'open'),/403/);
  const live=open(studio);
  await once(live,'open');
  try{await assert.rejects(once(open(studio),'open'),/403/)}
  finally{
    live.send('revoke');
    assert.equal((await once(live,'close'))[0],4403);
  }
});

test('expiry closes a bound tab and refuses later requests',async t=>{
  const {url,a,call}=await setup(t,false,{expiresAt:new Date(Date.now()+850).toISOString()});
  let disconnected=0;
  const client=await connectRelay({url,token:a.tab,session:createAutomationSession(),onDisconnect:()=>disconnected++});
  try{
    const closed=once(sockets.at(-1),'close',{signal:AbortSignal.timeout(3000)});
    assert.equal((await closed)[0],4403);
    assert.equal(disconnected,1);
    assert.equal((await call()).status,410);
  }finally{client.close()}
});
