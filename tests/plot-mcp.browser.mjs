// Synthetic chart acceptance. Exercise the native document tools,
// optionally through the installed Codex MCP client in an ephemeral profile.
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {preview} from '../hosting/preview.mjs';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';
import {plotCases} from './plot-mcp-cases.mjs';

guardGraphics(import.meta.url);
const pack=process.env.NSS_BUNDLE,codex=process.env.NEBULA_SITE_CODEX==='yes';
const live=process.env.NEBULA_LIVE_SITE==='yes';
if(live&&pack)throw Error('Select only one site to test.');
const out='output/agent-platform/'+(pack?'plots-offline':live?'plots-production':'plots-local');
await mkdir(out,{recursive:true});
const server=live?{url:'https://www.nebulaspacesystems.com',close:()=>{}}:
  pack?await preview(0,join(pack,'www'),JSON.parse(await readFile(join(pack,'headers.json'),'utf8'))):
  await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
let browser;
try{
  browser=await chromium.launch({...launchOptions,args:[...launchOptions.args,
    '--js-flags=--optimize-for-size','--enable-experimental-web-platform-features']});
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:930,height:690},reducedMotion:'reduce'});
  const errors=[],assets=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!live)errors.push(m.text().slice(0,240))});
  page.on('response',r=>{if(r.status()>=400&&r.url().startsWith(server.url))errors.push(r.status()+' '+r.url())});
  page.on('request',req=>{
    const url=new URL(req.url());
    if(/nebula-mcp\.mjs|nebula-mission-analysis\.zip/.test(url.pathname))errors.push('Unexpected bridge or skill request');
    if(url.pathname.includes('echarts.esm.min.js'))assets.push(url.origin);
  });
  if(!live)await page.context().route('**/*',r=>{
    const url=new URL(r.request().url());
    if(['blob:','data:'].includes(url.protocol))return r.continue();
    if(url.origin!==server.url){errors.push('Unexpected request '+url.origin);return r.abort()}
    if(!pack){
      if(url.pathname==='/api/catalog')return r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}});
      if(url.pathname==='/api/config')return r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}});
      if(url.pathname==='/api/updates')return r.fulfill({status:204});
    }
    return r.continue();
  });
  await page.goto(server.url+'/?mode=analysis&tool=agent&client=codex&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const panel=page.locator('#of-pair'),f=selector=>panel.locator(selector);
  await panel.waitFor({timeout:live?45000:16000});
  const source=page.locator('#st-launch .repo-link[href]');
  if(pack)assert.equal(await source.count(),0);
  else assert.equal(await source.first().getAttribute('href'),'https://github.com/nsspencer/nebula-space-systems');
  const tools=()=>page.evaluate(async()=>(await document.modelContext.getTools()).map(t=>({
    name:t.name,description:t.description,inputSchema:t.inputSchema,outputSchema:t.outputSchema,annotations:t.annotations
  })));
  assert.deepEqual(await tools(),[]);
  await f('[name=provider]').selectOption('webmcp');
  await f('[name=collaboration]').selectOption('live');
  await f('[name=export]').check();
  await f('[type=submit]').click();
  await page.waitForFunction(()=>!document.querySelector('#of-connected').hidden||!document.querySelector('#of-pair [type=submit]').disabled);
  assert.ok(await page.locator('#of-connected').isVisible(),await f('[role=status]').textContent());
  const registry=await tools(),names=registry.map(t=>t.name).sort();
  assert.ok(names.includes('of_windows'));
  for(const name of ['of_design','of_view','of_render','of_stream']){
    const entry=registry.find(t=>t.name===name);
    assert.ok(entry,name+' unavailable');
    assert.match(JSON.stringify(entry.inputSchema),/boxplot/,name+' omitted statistical plots');
  }
  assert.deepEqual(assets,[],'ECharts should load on first chart');
  await f('[data-hide]').click();
  await page.requestGC();
  const invoke=async(name,args={})=>{
    const reply=await page.evaluate(async({name,args})=>{
      const ctx=document.modelContext,tool=(await ctx.getTools()).find(t=>t.name===name);
      const result=await ctx.executeTool(tool,args);
      return typeof result==='string'?JSON.parse(result):result;
    },{name,args});
    assert.equal(reply.ok,true,name+' '+JSON.stringify(reply.error));
    return reply;
  };
  let evidence;
  if(codex){
    const {codexSite}=await import('./codex-site-client.mjs');
    await codexSite(registry,invoke,async(call,discovered)=>{
      assert.deepEqual([...discovered].sort(),names);
      evidence=await plotCases(call,page,out);
    });
  }else evidence=await plotCases(invoke,page,out);
  await page.locator('#of-connected').click();
  await f('[data-revoke]').click();
  await page.waitForFunction(async()=>!(await document.modelContext.getTools()).length);
  assert.equal(await page.locator('.ai-result').count(),0);
  assert.equal(await page.locator('.sd-tablist [data-doc^="ai-"]').count(),0);
  assert.ok(assets.length&&assets.every(origin=>origin===server.url),'Same-origin chart dependency missing');
  assert.deepEqual(errors,[]);
  await writeFile(out+'/plot-mcp.json',JSON.stringify({
    browser:browser.version(),origin:server.url,portableBundle:!!pack,codexTestAdapter:codex,discovered:names.length,revoked:true,...evidence
  },null,2)+'\n');
  console.log('Passed',evidence.charts.length,'live chart types, typed SVG and dashboard exports, disposal and revocation.',evidence.calls,'calls');
}finally{await browser?.close();await server.close()}
