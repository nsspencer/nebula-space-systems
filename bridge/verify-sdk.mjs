// Independent MCP client compatibility check. No SDK in production.
// Install the isolated reference client as described in BRIDGE.md.
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {launchOptions} from '../tests/live-navigation-fixture.mjs';
import {start} from '../server.mjs';

const reference=new URL('../.orbital-cache/mcp-check/',import.meta.url);
const require=createRequire(new URL('verify.cjs',reference));
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport}=require('@modelcontextprotocol/sdk/client/stdio.js');
const {ToolListChangedNotificationSchema}=require('@modelcontextprotocol/sdk/types.js');
const {name,version}=JSON.parse(await readFile(new URL('node_modules/@modelcontextprotocol/sdk/package.json',reference)));
const files=['bridge.mjs','bridge/reference.mjs','bridge/verify-sdk.mjs','public/automation-tools.mjs','public/automation-contracts.mjs','public/automation-client.mjs','public/automation-session.mjs','public/automation-worker.mjs'];
async function sources(){
  const result={};
  for(const file of files){
    result[file]=createHash('sha256').update(await readFile(new URL('../'+file,import.meta.url))).digest('hex');
  }
  return result;
}
const hashes=await sources();
const app=await start({host:'127.0.0.1',port:0,offline:true});
const client=new Client({name:'orbital-field-sdk-check',version:'1.0.0'},{capabilities:{}});
const transport=new StdioClientTransport({command:process.execPath,stderr:'pipe',
  args:[fileURLToPath(new URL('../bridge.mjs',import.meta.url)),'--origin',app.url,'--port','0']});
let stderrBytes=0,notifications=0,browser;
transport.stderr.on('data',chunk=>stderrBytes+=chunk.length);
client.setNotificationHandler(ToolListChangedNotificationSchema,()=>{notifications++;});
const calls=[];
async function call(name,args={},expectedError){
  const reply=await client.callTool({name,arguments:args},undefined,{timeout:30000});
  const result=reply.structuredContent;
  // Never write the pairing code into errors, reports, traces or screenshots.
  if(name!=='orbital_pairing')assert.deepEqual(JSON.parse(reply.content[0].text),result);
  const code=name==='orbital_pairing'?undefined:result?.error?.code??result?.code;
  if(Boolean(reply.isError)!==Boolean(expectedError)||code!==expectedError)
    throw Error(name+' returned '+(code??'no error')+' with '+(result?.error?.message??'unexpected status'));
  calls.push({name,ok:!reply.isError,...(code&&{code})});
  return result;
}
try{
  await client.connect(transport);
  const server=client.getServerVersion();
  assert.equal(server.name,'orbital-field');
  assert.ok(client.getServerCapabilities().tools.listChanged);
  const before=await client.listTools();
  assert.ok(before.tools.some(t=>t.name==='of_run'&&t.inputSchema.type==='object'));
  const resources=await client.listResources();
  assert.ok(resources.resources.some(r=>r.uri==='nebula://reference/tools/of_orbit_check'));
  const reference=await client.readResource({uri:'nebula://reference/examples'});
  assert.ok(JSON.parse(reference.contents[0].text).rows.length);
  await call('of_status',{},'PAIR_REQUIRED');
  const pairing=await call('orbital_pairing');
  assert.equal(pairing.origin,app.url);
  browser=await chromium.launch(launchOptions);
  const page=await browser.newPage({serviceWorkers:'block'});
  const errors=[],unexpected=[];
  page.on('pageerror',e=>errors.push(e.name));
  page.on('request',req=>{
    const {origin,pathname}=new URL(req.url());
    if(origin===app.url&&req.method()==='GET')return;
    if(origin==='http://127.0.0.1:'+pairing.port&&['/pair','/poll','/reply','/close'].includes(pathname)
        &&['OPTIONS','POST'].includes(req.method()))return;
    unexpected.push(req.method());
  });
  // A static local source file as a top-level document has no application
  // code running yet. Avoid request interception, including CORS preflight.
  const documentResponse=await page.goto(app.url+'/automation-tools.mjs');
  assert.equal(documentResponse.status(),200);
  // The test chooses scopes for a new synthetic session. All subsequent
  // inspection, edits, computation and result queries go through stdio.
  await page.evaluate(async ({code,port})=>{
    const {createAutomationSession}=await import('/automation-session.mjs');
    const {pairAutomation}=await import('/automation-client.mjs');
    const session=createAutomationSession({grants:['read','write','run']});
    window.link=await pairAutomation({port,code,session});
  },{code:pairing.code,port:pairing.port});
  const list=await client.listTools();
  assert.deepEqual(list.tools,before.tools);
  assert.equal(notifications,1);
  const {revision}=await call('of_status');
  const startTime=1797292800000;
  const scenario=await call('of_new',{revision,name:'MCP power check',start:startTime,end:startTime+3600000});
  const catalog=await call('of_catalog',{section:'examples',query:'power'});
  assert.ok(catalog.data.rows.length>0);
  const common={source:'Fixture',frame:'Scalar',revision:'1',unit:'W',from:startTime,until:startTime+3600000};
  const document={version:1,commands:[
    {action:'insert',kind:'provider',id:'watts',spec:{...common,kind:'series',name:'Input power',samples:[[startTime,80],[startTime+60000,120]],interpolation:'linear',gapSeconds:65}},
    {action:'insert',kind:'provider',id:'usable',spec:{...common,kind:'formula',name:'Usable power',refs:{input:'watts'},formula:'0.8 * input'}}
  ]};
  const preview=await call('of_commands',{mode:'preview',revision:scenario.revision,document});
  assert.equal(preview.revision,scenario.revision);
  const committed=await call('of_commands',{mode:'commit',revision:scenario.revision,document});
  assert.notEqual(committed.revision,scenario.revision);
  await call('of_commands',{mode:'commit',revision:scenario.revision,document},'STALE');
  const job=await call('of_run',{request:{id:'usable',mode:'at',time:startTime+30000}});
  const end=performance.now()+30000;
  for(;;){
    const {data}=await call('of_job',{job:job.data.id});
    if(data.state==='complete')break;
    assert.equal(data.state,'running',data.error?.message);
    if(performance.now()>end)throw Error('Browser job did not finish in 30 s');
    await sleep(75);
  }
  const result=await call('of_results',{job:job.data.id,count:1});
  const [row]=result.data.rows;
  assert.equal(row.value,80);
  assert.equal(row.unit,'W');
  assert.equal(row.time,startTime+30000);
  assert.equal(result.data.job.revision,committed.revision);
  await call('of_export',{kind:'project'},'DENIED');
  await page.evaluate(()=>window.link.close());
  for(let n=0;notifications<2&&n<100;n++)await sleep(50);
  assert.equal(notifications,2);
  await call('of_status',{},'PAIR_REQUIRED');
  assert.equal(stderrBytes,0);
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
  assert.deepEqual(await sources(),hashes);
  const evidence={utc:new Date().toISOString(),client:{name,version},server,chrome:browser.version(),tools:list.tools.map(t=>t.name),
    notifications,stderrBytes,errors,unexpected,calls,row,hashes};
  const out=new URL('../output/Automation-bridge/',import.meta.url);
  await mkdir(out,{recursive:true});
  await writeFile(new URL('sdk.json',out),JSON.stringify(evidence,null,2)+'\n');
  console.log(name,version,'passed with',list.tools.length,'tools,',notifications,'change notifications and',row.value,row.unit,'from Chrome.');
}finally{
  await client.close();
  await browser?.close();
  await app.close();
}
