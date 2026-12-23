// Actual browser WebMCP, no fake document registry, bridge download or app hooks.
// Chromium 159 still gates the API behind its experimental platform switch.
import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {chromium} from 'playwright-core';
import {launchOptions} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
import {automationTools} from '../public/automation-tools.mjs';
import {analyzeSite} from './site-analysis.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {preview} from '../hosting/preview.mjs';
guardGraphics(import.meta.url);
const remote=process.env.NEBULA_LIVE_SITE==='yes';
const pack=!remote&&process.env.NSS_BUNDLE;
const blocked=!remote&&process.env.NEBULA_CHART_OUTAGE==='yes';
const server=remote?null:pack?await preview(0,join(pack,'www'),JSON.parse(await readFile(join(pack,'headers.json'),'utf8'))):
  await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
const origin=server?.url??'https://www.nebulaspacesystems.com';
let browser;
try{
  // Keep the live 33k-object catalog, Codex and raster workers in the same
  // guarded job. The viewport does not change export resolution.
  browser=await chromium.launch({...launchOptions,args:[...launchOptions.args,
    '--js-flags=--optimize-for-size','--enable-experimental-web-platform-features']});
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:930,height:690},reducedMotion:'reduce'});
  const errors=[],bridge=[],charts=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error('page error',e.message)});
  page.on('response',r=>{if(r.status()>=400)console.error(r.status(),r.url().slice(0,120))});
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,210))});
  page.on('request',req=>{if(/nebula-mcp\.mjs|nebula-mission-analysis\.zip/.test(req.url()))bridge.push(req.url())});
  page.on('request',req=>{if(/\/echarts\.esm\.min\.js/.test(req.url()))charts.push(req.url())});
  if(pack){
    await page.context().route('**/*',r=>{
      const url=new URL(r.request().url());
      if(url.origin===origin||['blob:','data:'].includes(url.protocol))return r.continue();
      errors.push('Unexpected external request '+url.origin);return r.abort();
    });
  }else if(!remote){
    await page.route('**/api/updates',r=>r.fulfill({status:204}));
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  }
  if(blocked)await page.context().route('**/vendor/echarts/**',r=>r.abort());
  await page.goto(origin+'/?mode=analysis&tool=agent&client=codex&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const panel=page.locator('#of-pair'),f=s=>panel.locator(s);
  await panel.waitFor({timeout:remote?45000:14000}).catch(async e=>{console.error((await page.locator('body').innerText()).slice(0,460));throw e});
  const tools=()=>page.evaluate(async()=>(await document.modelContext.getTools()).map(t=>({
    name:t.name,description:t.description,inputSchema:t.inputSchema,outputSchema:t.outputSchema,annotations:t.annotations
  })));
  assert.deepEqual(await tools(),[]);
  assert.deepEqual(charts,[],'Chart library loaded before plotting');
  if(pack)await f('[name=provider]').selectOption('webmcp');
  assert.equal(await f('[name=provider]').inputValue(),'webmcp');
  await f('[name=collaboration]').selectOption('live');
  await f('[name=export]').check();
  await f('[type=submit]').click();
  await page.waitForFunction(()=>!document.querySelector('#of-connected').hidden||!document.querySelector('#of-pair [type=submit]').disabled);
  assert.ok(await page.locator('#of-connected').isVisible(),await f('[role=status]').textContent());
  const registry=await tools(),names=registry.map(t=>t.name).sort();
  assert.deepEqual(names,automationTools().map(t=>t.name).sort());
  console.log(browser.version(),origin,names.length,'native WebMCP registrations',Object.keys(registry[0]));
  await f('[data-hide]').click();
  await page.requestGC();
  async function invoke(name,args={}){
    const res=await page.evaluate(async({name,args})=>{
      const ctx=document.modelContext,tool=(await ctx.getTools()).find(t=>t.name===name);
      const out=await ctx.executeTool(tool,args);
      return typeof out==='string'?JSON.parse(out):out;
    },{name,args});
    assert.equal(res.ok,true,name+' '+JSON.stringify(res.error));
    return res;
  }
  let evidence;
  const checkMaps=()=>assert.deepEqual(charts,[],'Geographic views must not load the chart library');
  const codex=process.env.NEBULA_SITE_CODEX==='yes';
  if(codex){
    const {codexSite}=await import('./codex-site-client.mjs');
    await codexSite(registry,invoke,async(call,names)=>{evidence=await analyzeSite(call,names,page,checkMaps,blocked)});
  }else evidence=await analyzeSite(invoke,names,page,checkMaps,blocked);
  await page.locator('#of-connected').click();
  await f('[data-revoke]').click();
  await page.waitForFunction(async()=>!(await document.modelContext.getTools()).length);
  assert.deepEqual(bridge,[]);assert.deepEqual(errors,[]);
  assert.ok(charts.length&&charts.every(url=>new URL(url).origin===origin));
  await writeFile('output/agent-platform/site-'+(remote?'live':blocked?'outage':pack?'offline':'local')+'.json',JSON.stringify({
    origin,browser:browser.version(),experimentalPlatform:true,codexTestAdapter:codex,revoked:true,bridgeRequests:bridge,
    mapWithoutCharts:true,chartRenderer:blocked?'canvas':'echarts',...evidence
  },null,2));
  console.log('Revoked. No bridge requests.');
}finally{await browser?.close();await server?.close()}
