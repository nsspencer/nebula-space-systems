// Exercise two distinct draft graphs with shared origin-scoped storage.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try {
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:840,height:800}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(6000);
  await page.route('**/fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/calculation-library.css"><main style="background:#071525;padding:18px;overflow:auto;max-height:100svh"></main>'}));
  async function load(source) {
    await page.goto(app.url+'/fixture');
    await page.evaluate(async source=>{
      const {buildGraph}=await import('/lab-engine.mjs');
      const {showLibrary}=await import('/calculation-library.mjs');
      const graph=buildGraph({records:source?[[101,'Original']]:[[102,'Second orbit']],targets:[],
        lab:{nodes:source?[
          {id:'h',name:'Height',op:'altitude',refs:{satellite:'sat:101'}},
          {id:'m',name:'Clearance',op:'constant',params:{unit:'km',value:300}},
          {id:'gap',name:'Difference',op:'calculate',refs:{height:'h',limit:'m'},params:{formula:'height - limit',unit:'km'}},
          {id:'valid',name:'Above threshold',op:'threshold',refs:{value:'gap'},params:{threshold:5}}
        ]:[{id:'new-limit',name:'New clearance',op:'constant',params:{unit:'km',value:250}}]}});
      showLibrary(document.querySelector('main'),{graph,source:source?['gap','valid']:null,
        onUse:result=>window.result=result});
    },source);
  }
  const action=key=>page.locator('[data-tool="'+key+'"]').click();
  const shot=async name=>{if(process.env.MISSION_SHOTS)await page.screenshot({path:'.orbital-cache/tool-'+name+'.png'});};
  await load(true);
  await page.fill('[name=toolName]','Altitude clearance');
  await page.locator('summary').first().click();
  await page.locator('input[value=m]').check();
  await page.fill('[name=input1]','Orbiter');
  await page.fill('[name=input2]','Minimum height');
  await shot('save');
  await action('save');
  await page.locator('[data-tool=choose]').waitFor();
  await load(false);
  const [download]=await Promise.all([page.waitForEvent('download'),action('export')]);
  const file=await readFile(await download.path());
  assert.doesNotMatch(file.toString(),/Original|sat:101/);
  await action('remove');await action('confirm');
  assert.equal(await page.locator('[data-tool=choose]').count(),0);
  await page.setInputFiles('[type=file]',{name:'example.tool.json',mimeType:'application/json',buffer:file});
  await page.locator('[data-tool=add]').waitFor();
  assert.equal(await page.inputValue('[name=input1]'),'sat:102');
  assert.equal(await page.inputValue('[name=input2]'),'new-limit');
  await page.locator('summary').first().click();
  await page.locator('input[type=number]').fill('8');
  await shot('use');
  await page.setViewportSize({width:380,height:770});
  assert(await page.locator('.ct-tools').evaluate(n=>n.scrollWidth===n.clientWidth));
  await shot('mobile');
  await action('add');
  const result=await page.evaluate(()=>window.result);
  assert.equal(result.nodes.length,3);
  assert.equal(result.nodes[0].refs.satellite,'sat:102');
  assert.equal(result.nodes[1].refs.limit,'new-limit');
  assert.equal(result.nodes[2].params.threshold,8);
  assert.deepEqual(result.channels,[result.nodes[1].id,result.nodes[2].id]);
  assert.deepEqual(errors,[]);
  console.log('Saved, reloaded, exported and imported tools, rebound a formula across scenarios, edited parameters and checked mobile layout.');
} finally {await browser?.close();await app.close();}
