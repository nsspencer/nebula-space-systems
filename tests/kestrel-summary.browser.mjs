// Check the live and offline summaries and byte-compare the ZIP from the server.
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';


const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out='.orbital-cache/kestrel';
await mkdir(out,{recursive:true});
const server=process.env.RF_HOST?{url:process.env.RF_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(16000);
  page.on('pageerror',e=>errors.push(e.message));

  const summary='output/Kestrel/index.html';
  const zip=await readFile('output/Kestrel.zip');
  for(const url of [server.url+'/kestrel/index.html',pathToFileURL(summary).href]){
    await page.goto(url);
    const bars=page.locator('.bar b');
    assert.deepEqual(await bars.allTextContents(),['0/96 · 0.0%','92/96 · 95.8%','92/96 · 95.8%']);
    assert.equal(await page.locator('polyline').count(),3);
    assert.equal(await page.locator('#arrays tr').count(),4);
    assert.equal(await page.locator('#widths tr').count(),6);
    await page.locator('#limit').fill('40');
    assert.notEqual(await bars.nth(1).textContent(),'92/96 · 95.8%');
    await page.locator('#reset').click();
    assert.equal(await bars.nth(1).textContent(),'92/96 · 95.8%');
    if(url.startsWith('http')){
      const [download]=await Promise.all([page.waitForEvent('download'),page.locator('a[download]').click()]);
      assert.ok((await readFile(await download.path())).equals(zip));
      console.log('LAN download matches the archive ·',zip.length,'bytes');
    }
    for(const width of [390,1152]){
      await page.setViewportSize({width,height:880});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.screenshot({path:join(out,'summary-'+width+'.jpg'),fullPage:true,quality:88});
    }
    console.log('Interactive summary passed',url);
  }
  assert.deepEqual(errors,[]);
}finally{await browser?.close();await server.close();}
