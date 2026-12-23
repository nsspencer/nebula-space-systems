// Local protocol fixtures only. No model process, account or hosted service.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
await import('../relay/build-catalog.mjs');
const {secret,digest}=await import('../relay/config.mjs');
const {lan}=await import('../relay/lan.mjs');
const sdk=createRequire(new URL('../.orbital-cache/mcp-check/verify.cjs',import.meta.url));
const {Client}=sdk('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=sdk('@modelcontextprotocol/sdk/client/streamableHttp.js');
const {page,errors,close}=await automationFixture({agentOnly:true});
const studio=new URL(page.url()).origin;
const l=s=>page.locator(s),panel=l('#of-pair'),p=s=>panel.locator(s);
const click=async()=>{
  await p('[type=submit]').click();
  await page.waitForFunction(()=>!document.querySelector('#of-connected').hidden||!document.querySelector('#of-pair [type=submit]').disabled);
  assert.ok(await l('#of-connected').isVisible(),await p('[role=status]').textContent());
};
const machine='127.0.0.1',tab=secret(),agent=secret();
const client=new Client({name:'nebula-integration',version:'1.0.0'},{capabilities:{}});
let relay,round=0;
const service=createServer(async(req,res)=>{
  const pieces=[];for await(const part of req)pieces.push(part);
  res.setHeader('Access-Control-Allow-Origin',studio);
  res.setHeader('Access-Control-Allow-Headers','content-type, authorization');
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
  if(req.headers.authorization!=='Bearer protocol-fixture'){res.writeHead(401);res.end();return}
  if(req.url==='/api/tags'){res.end(JSON.stringify({models:[{name:'local-test'}]}));return}
  const body=JSON.parse(Buffer.concat(pieces)),prompt=body.messages[0].content;
  const revision=prompt.match(/Last observed revision ([^.]+)/)?.[1];
  const calls=[
    ['of_new',{name:'Coastal test',start:1797292800000,end:1797296400000,revision}],
    ['of_commands',{mode:'commit',revision,document:{version:1,commands:[{action:'insert',kind:'point',id:'point:lab',spec:{label:'Coastal lab',latitude:30,longitude:52,heightKm:0}}]}}],
    ['of_view',{window:'properties',objectId:'point:lab'}]
  ];
  const item=calls[round++];
  const message=item?{content:'',tool_calls:[{function:{name:item[0],arguments:item[1]}}]}:{content:'Coastal lab ready.'};
  res.setHeader('Content-Type','application/x-ndjson');
  res.end(JSON.stringify({message,done:true})+'\n');
});
try{
  const native=await page.evaluate(()=>typeof document.modelContext?.registerTool==='function');
  if(native){
    await p('[name=provider]').selectOption('webmcp');
    await click();await p('[data-revoke]').click();
  }
  await page.evaluate(()=>{
    const tools=new Map();window.registry=tools;
    Object.defineProperty(document,'modelContext',{configurable:true,value:{
      registerTool(tool,{signal}){tools.set(tool.name,tool);signal.addEventListener('abort',()=>tools.delete(tool.name),{once:true})}
    }});
  });
  await p('[name=provider]').selectOption('webmcp');
  await p('[name=collaboration]').selectOption('observe');
  await click();
  const result=await page.evaluate(async()=>({count:registry.size,write:registry.has('of_new'),status:await registry.get('of_status').execute({})}));
  assert.ok(result.count>1);assert.equal(result.write,false);assert.equal(result.status.data.mode,'observe');
  await p('[data-revoke]').click();
  assert.equal(await page.evaluate(()=>registry.size),0);
  service.listen(0,machine);await once(service,'listening');
  const base='http://'+machine+':'+service.address().port;
  await page.route(base+'/**',r=>r.continue());
  await p('[name=provider]').selectOption('ollama');
  await p('[name=collaboration]').selectOption('live');
  await p('[name=endpoint]').fill(base);
  await p('[name=token]').fill('protocol-fixture');
  await p('[data-verify]').click();
  await p('[data-diagnostics]').filter({hasText:'model'}).waitFor();
  assert.equal(await p('[name=model]').inputValue(),'local-test');
  await p('[name=token]').fill('');
  await panel.screenshot({path:'.orbital-cache/connect-ai.png'});
  await p('[name=token]').fill('protocol-fixture');
  await click();
  await l('.nebula-chat textarea').fill('Create a scenario and show the ground site properties.');
  await l('.nebula-chat .nc-primary').click();
  await l('.nebula-chat .nc-log').filter({hasText:'Coastal lab ready.'}).waitFor();
  assert.equal(round,4);
  await l('#st-scenario').filter({hasText:'Coastal test'}).waitFor();
  await l('#st-inspect').filter({hasText:'Coastal lab'}).waitFor();
  await page.screenshot({path:'.orbital-cache/online-chat.png'});
  await l('.nebula-chat').getByRole('button',{name:'Disconnect'}).click();
  await l('#of-connected').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('protocol-fixture')),false);
  await l('#st-script').click();await l('#st-automation').click();
  const free=createServer().listen(0,machine);await once(free,'listening');
  const port=free.address().port,origin='http://'+machine+':'+port,url=origin+'/mcp/field';
  await new Promise(resolve=>free.close(resolve));
  relay=lan({dbFile:':memory:',raw:{origin,rooms:{field:{studio,tabHash:await digest(tab),agentHash:await digest(agent),
    expiresAt:new Date(Date.now()+300000).toISOString()}}}});
  relay.server.listen(port,machine);await once(relay.server,'listening');
  await page.route(origin+'/**',r=>r.continue());
  await p('[name=provider]').selectOption('relay');
  await p('[name=follow]').check();
  await p('[name=review]').check();
  await p('[name=endpoint]').fill(url);await p('[name=token]').fill(tab);
  await click();
  await client.connect(new StreamableHTTPClientTransport(new URL(url),{requestInit:{headers:{Authorization:'Bearer '+agent}}}));
  const invoke=async(name,args={})=>{
    const result=(await client.callTool({name,arguments:args})).structuredContent;
    assert.ok(result?.ok,JSON.stringify(result?.error));
    return result;
  };
  const status=await invoke('of_status');
  assert.equal(status.data.scenario.name,'Coastal test');
  const edit=invoke('of_commands',{revision:status.revision,mode:'commit',document:{version:1,commands:[{action:'rename',id:'point:lab',name:'Updated station'}]}});
  await l('.ai-consent pre').filter({hasText:'Updated station'}).waitFor();
  await l('.ai-consent [value=allow]').click();
  await edit;
  await invoke('of_view',{window:'properties',objectId:'point:lab'});
  await l('#st-inspect').filter({hasText:'Updated station'}).waitFor();
  if(process.env.NEBULA_RELAY_CODEX==='yes'){
    const run=(await import('./codex-relay.mjs')).exerciseRelay(url,agent);
    await l('.ai-consent pre').filter({hasText:'Codex relay review'}).waitFor();
    await l('.ai-consent [value=allow]').click();
    await run;
    await l('#st-scenario').filter({hasText:'Codex relay review'}).waitFor();
  }
  await p('[data-revoke]').click();
  await client.close();
  assert.deepEqual(errors,[]);
  console.log('Site registration native='+native+', simulated WebMCP scope and revoke, Ollama HTTP fixture with live edits and real HTTP MCP SDK → LAN WebSocket → Studio verified.');
}catch(e){
  console.error('Browser errors',errors,'panel',await p('[role=status]').textContent(),'chat',await l('.nc-state').allTextContents(),round);
  throw e;
}finally{await client.close();await close();service.close();await relay?.close()}
