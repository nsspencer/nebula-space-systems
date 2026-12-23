import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {preview} from '../hosting/preview.mjs';
import {offlinePolicy,policies} from '../hosting/disconnected.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';

guardGraphics(import.meta.url);
const base=process.env.NSS_BUNDLE||'.orbital-cache/disconnected';
const headers=JSON.parse(await readFile(join(base,'headers.json'),'utf8'));
const app=await preview(0,join(base,'www'),headers);
let attempts=0,browser,allowedApp;
const sink=createServer((req,res)=>{attempts++;res.end('No access allowed')});
sink.listen(0,'127.0.0.1');
await once(sink,'listening');
const denied='http://127.0.0.1:'+sink.address().port;
const aiCalls=[];
const ai=createServer((req,res)=>{
  req.resume();
  if(!allowedApp||req.headers.origin!==allowedApp.url){res.writeHead(403);res.end();return}
  res.setHeader('Access-Control-Allow-Origin',allowedApp.url);
  res.setHeader('Access-Control-Allow-Headers','Authorization,Content-Type');
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
  if(req.headers.authorization!=='Bearer offline-fixture'){res.writeHead(401);res.end();return}
  aiCalls.push(req.url);
  if(req.url==='/api/tags')res.end(JSON.stringify({models:[{name:'station'}]}));
  else if(req.url==='/api/chat'){
    res.setHeader('Content-Type','application/x-ndjson');
    res.write(JSON.stringify({message:{content:'local'},done:false})+'\n');
    res.end(JSON.stringify({message:{content:' model'},done:true})+'\n');
  }else{res.writeHead(404);res.end()}
});
ai.listen(0,'127.0.0.1');
await once(ai,'listening');
const approved='http://127.0.0.1:'+ai.address().port;
try{
  browser=await chromium.launch(launchOptions);
  const context=await browser.newContext({viewport:{width:960,height:660},reducedMotion:'reduce',serviceWorkers:'block'});
  const requests=[],errors=[];
  await context.route('**/*',r=>{
    const url=new URL(r.request().url());
    if(url.origin===app.url||['blob:','data:'].includes(url.protocol))return r.continue();
    if([denied,approved,allowedApp?.url].includes(url.origin))return r.continue();
    requests.push(url.origin);
    return r.abort();
  });
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',res=>{if(res.status()>=400)errors.push(res.status()+' '+res.url())});
  let probing=false;
  page.on('console',message=>{
    if(!probing&&/content.security.policy|violates.*directive/i.test(message.text()))errors.push(message.text().slice(0,230));
  });
  await page.goto(app.url+'/?view=sky&earthMemory=compact');
  assert.equal(await page.locator('#startup[data-offline-error]').count(),0,errors.join('\n'));
  await page.locator('canvas[data-propagator]').first().waitFor({state:'attached',timeout:30000});
  assert.match(await page.locator('#offline-summary').innerText(),/offline/i);
  assert.match(await page.locator('#offline-sources').textContent(),/Space weather/);
  await page.locator('[data-projects]:visible').first().click({timeout:6000});
  await page.locator('#mission[open]').waitFor({timeout:10000});
  const observed=await page.evaluate(async()=>{
    const {staticSite,DISCONNECTED,feedOrigin,reliefGrid}=await import('/site-mode.mjs');
    const {environmentTable}=await import('/static-catalog.mjs');
    const {parseEnvironment}=await import('/force-editor.mjs');
    const {tilePresent}=await import('/earth-tiles.mjs');
    const pack=await (await fetch('/feeds/pack.json')).json();
    const rows=[];
    for(const key of ['eop','space']){
      const csv=await (await environmentTable(key)).text();
      const ms=Date.parse(pack[key].start);
      const series=parseEnvironment(csv,key==='space'?'weather':key,ms,1);
      if(series[0][0]!==ms)throw Error('Pinned epoch mismatch');
      rows.push(series[0]);
    }
    await import('/orbit-scene.mjs');
    if(!staticSite||!DISCONNECTED||feedOrigin||tilePresent('cloud/4/0/0')||(await reliefGrid('overview')).length<100000)
      throw Error('LAN data transport not active');
    await WebAssembly.compile(Uint8Array.from([0,97,115,109,1,0,0,0]));
    return rows;
  });
  const worker=page.workers().find(w=>w.url().endsWith('/worker.mjs'));
  assert.ok(worker,'Catalog worker must be running');
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  // Negative probes use a loopback listener. A blocked fetch alone is
  // insufficient, since CORS can reject a response after sending a request.
  probing=true;
  for(const owner of [page,worker]){
    assert.equal(await owner.evaluate(async url=>{
      try{await fetch(url,{mode:'no-cors'});return 'sent'}catch{return 'blocked'}
    },denied),'blocked');
  }
  assert.equal(attempts,0);
  await page.route('**/extension-worker.mjs',route=>route.fulfill({contentType:'text/javascript',body:''}));
  await page.goto(app.url+'/?view=sky');
  await page.locator('#startup[data-offline-error]').waitFor({state:'attached',timeout:5000});
  assert.match(await page.locator('#startup').textContent(),/Content-Security-Policy for \/extension-worker/);
  assert.equal(await page.locator('canvas[data-propagator]').count(),0,'Missing worker headers must stop startup');
  probing=false;
  // Test the real adapters and permissions on an isolated static document.
  // Only this listener's ephemeral origin is enabled. Leave the bundle intact.
  const settings=offlinePolicy({allowedOrigins:[approved],providers:['ollama'],requireToken:true});
  const acl=policies(await readFile(join(base,'www/index.html'),'utf8'),settings);
  allowedApp=await preview(0,join(base,'www'),acl);
  await page.goto(allowedApp.url+'/404.html');
  const result=await page.evaluate(async({settings,approved,denied})=>{
    const {agentPolicy}=await import('/agent-policy.mjs');
    const {verifyProvider,providerClient}=await import('/ai-providers.mjs');
    const policy=agentPolicy(settings);
    const options={provider:'ollama',token:'offline-fixture',url:approved};
    let rejected=false;
    try{policy.authorize({...options,url:denied})}catch{rejected=true}
    const config={...options,fetch:policy.authorize(options)};
    const verified=await verifyProvider(config);
    const client=providerClient({...config,verified});
    const chunks=[];
    const reply=await client.complete({messages:[{role:'user',content:'Status'}],tools:[],onText:s=>chunks.push(s)});
    return {rejected,chunks,model:verified.model,text:reply.content};
  },{settings,approved,denied});
  assert.deepEqual(result,{rejected:true,chunks:['local',' model'],model:'station',text:'local model'});
  assert.deepEqual(aiCalls,['/api/tags','/api/chat']);
  assert.equal(attempts,0);
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  console.log('Disconnected sky, Studio, local EOP, weather, relief, WASM, CSP, fail-closed startup and allowlisted Ollama fixture passed',observed);
}finally{
  await browser?.close();
  sink.close();
  ai.close();
  await allowedApp?.close();
  await app.close();
}
