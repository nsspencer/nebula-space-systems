// Open both supplied entry points in clean profiles. Never submit study data.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const app=process.env.TIDEWATCH_HOST?{url:process.env.TIDEWATCH_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
let browser,archive;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  for(const route of ['1','tidewatch-fleet-study']){
    const page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce',serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>{
      const req=r.request();
      if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
        errors.push(req.method()+' '+new URL(req.url()).pathname);
        return r.abort();
      }
      return r.continue();
    });
    await page.route('**/api/updates',r=>r.fulfill({status:204}));
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:38,longitude:-77}}}));
    const l=s=>page.locator(s);
    await page.goto(app.url+'/?studio='+route,{waitUntil:'domcontentloaded'});
    if(route==='1')await l('#st-launch').getByRole('button',{name:/Tidewatch fleet study/}).click();
    await l('#st-plot .st-map').waitFor({timeout:120000});
    assert.deepEqual(await l('#st-plot .st-delivery strong').allTextContents(),['100.00%','100.00%','86.71%','54.07%']);
    await l('[data-menu="Analysis"]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/Parameter study/}).click();
    await l('#lt-status').filter({hasText:/Archived values/}).waitFor();
    const rows=await l('.lt-table tbody tr').allTextContents();
    assert.equal(rows.length,6);
    if(archive)assert.deepEqual(rows,archive);
    archive=rows;
    assert.deepEqual(errors,[]);
    await page.context().close();
  }
  console.log('Both entry points opened the baseline map and the same six archived cases in clean profiles.');
}finally{await browser?.close();await app.close();}
