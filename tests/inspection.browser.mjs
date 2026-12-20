import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile,mkdtemp,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {packProject} from '../public/portable-project.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {startTrace} from './release-support.mjs';

const executablePath=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
await mkdir('output/Import-audit',{recursive:true});
const folder=await mkdtemp('output/Import-audit/inspector-');
console.log(folder);
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,trace;
try{
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1280,height:920},serviceWorkers:'block'});
  trace=await startTrace(page,folder);
  const responses=[],errors=[];
  page.on('response',r=>{responses.push({path:new URL(r.url()).pathname,bytes:+r.headers()['content-length'],status:r.status()})});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(app.url+'/inspect',{waitUntil:'domcontentloaded'});
  const file='output/Sable-system.json';
  await page.locator('#file').setInputFiles(file);
  await page.locator('#result').waitFor();
  assert.equal(await page.locator('#rows tr').count(),80);
  await page.locator('#next').click();
  assert.match(await page.locator('#range').innerText(),/81–/);
  await page.locator('#query').fill('sat:');
  assert.ok(await page.locator('#rows tr').count()>0);
  await page.screenshot({path:join(folder,'scenario.jpg')});
  const [d]=await Promise.all([page.waitForEvent('download'),page.locator('#export').click()]);
  await d.saveAs(join(folder,'inventory.json'));
  const {blob}=await packProject(importScenario(await readFile(file,'utf8')),{includePrivate:true});
  await page.locator('#file').setInputFiles({name:'example.ofp',mimeType:'application/octet-stream',buffer:Buffer.from(await blob.arrayBuffer())});
  await page.getByText(/Index SHA-256/).waitFor();
  await page.screenshot({path:join(folder,'portable.jpg')});
  await writeFile(join(folder,'requests.json'),JSON.stringify(responses,null,2));
  assert.deepEqual(errors,[]);
  for(const {path,status} of responses){
    assert.equal(status,200);
    assert.doesNotMatch(path,/\/(?:app|astro|trajectory|lab-engine|force.*|scenarios|three.*|studio|orbit-scene)\.mjs|\/assets\/|\/api\//);
  }
  console.log(responses);
  await trace();
}catch(error){await trace?.(error);throw error}
finally{await browser?.close();await app.close()}
