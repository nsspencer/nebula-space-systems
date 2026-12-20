// Smoke test both designs and accessible controls in the generated report.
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
const out='.orbital-cache/sable';
await mkdir(out,{recursive:true});
const server=process.env.RF_HOST?{url:process.env.RF_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const req=r.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);return r.abort();
    }
    return r.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  const l=selector=>page.locator(selector);
  const url=server.url+'/sable-validation/';
  await page.goto(url+'index.html',{waitUntil:'load'});
  await l('#stats b').first().waitFor();
  const visible=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
  assert.equal(await visible(),true);
  console.log(await l('#status').innerText(),await l('#stats').innerText());
  await page.screenshot({path:join(out,'validation.jpg'),quality:93});
  await l('#design [data-value=selected]').click();
  await l('#beacons [data-value=Salt]').click();
  await l('#quantity [data-value="3"]').click();
  await l('#diff').check();
  await l('#plot').press('ArrowLeft');
  assert.match(await l('#traceValues').innerText(),/Hz/);
  assert.match(await l('#times').innerText(),/45\.003/);
  await l('#maps [data-value=margin]').click();
  await l('#mapDiff').check();
  await l('#surface').press('ArrowUp');
  assert.match(await l('#gridCsv').getAttribute('href'),/selected-margin/);
  assert.ok((await l('#residuals tr').count())>=35);
  assert.equal(await l('#residuals tr.bad').count(),0);
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>window.scrollTo(0,0));
  await l('#plot').waitFor();
  await page.screenshot({path:join(out,'validation-phone.jpg'),quality:90});
  assert.equal(await visible(),true);
  for(const file of ['results.json','trade.csv',...['study','selected'].flatMap(mode=>
    ['links','margin','duration'].map(kind=>mode+'-'+kind+'.csv'))]){
    const response=await page.request.get(url+file);
    assert.ok(response.ok(),file);
    assert.ok((await response.body()).equals(await readFile(join('output/Sable-validation',file))),file);
  }
  assert.deepEqual(errors,[]);
  console.log('Desktop, mobile, both designs, trace and map controls, all downloads verified.');
}finally{await browser?.close();await server.close();}
