// Reopen the GUI's actual study package. A fresh profile starts with no job data.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const app=process.env.TIDEWATCH_HOST?{url:process.env.TIDEWATCH_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1536,height:928},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const l=s=>page.locator(s);
  await page.route('**/*',route=>{
    const request=route.request();
    if(!['GET','HEAD'].includes(request.method())||request.url().includes('/api/studio-study')){
      errors.push(request.method()+' '+new URL(request.url()).pathname);
      return route.abort();
    }
    return route.continue();
  });
  if(!process.env.TIDEWATCH_HOST){
    await page.route('**/api/updates',r=>r.fulfill({status:204}));
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:37.93,longitude:-75.47}}}));
  }
  async function study(){
    await l('[data-menu="Analysis"]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/Parameter study/}).click();
    await l('#lt-status').filter({hasText:'Archived values'}).waitFor({timeout:12000});
    const rows=await l('.lt-table tbody tr').allTextContents();
    assert.equal(rows.length,15);
    assert.equal(await l('#lt-open').count(),0);
    return rows;
  }
  try{
    await page.goto(app.url+'/?studio=tidewatch-selected',{waitUntil:'domcontentloaded'});
    await l('#st-plot .st-map').waitFor({timeout:50000});
    assert.match(await l('#st-plot').innerText(),/105 of 120 locations reached/);
    assert.match(await l('#st-plot').innerText(),/87\.335%/);
    await page.goto(app.url+'/?studio=tidewatch',{waitUntil:'domcontentloaded'});
    await l('#st-plot .st-map').waitFor({timeout:50000});
    await page.screenshot({path:'.orbital-cache/tidewatch-open.jpg',quality:94});
    const expected=await study();
    await l('#lt-run').click();
    await l('#lt-open').waitFor({timeout:140000});
    assert.deepEqual(await l('.lt-table tbody tr').allTextContents(),expected);
    await l('#lt-close').click();
    await l('[data-menu="File"]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/New \/ Open/}).click();
    const [choose]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
    await choose.setFiles('output/Tidewatch-study.json');
    await l('#st-new').waitFor();
    assert.deepEqual(await study(),expected);
    assert.deepEqual(errors,[]);
    console.log('Tidewatch map, 15 on-device results, ranked archive and single file import passed with no uploads.');
  }catch(error){
    console.error(errors,(await l('body').innerText()).slice(-700));
    await page.screenshot({path:'.orbital-cache/tidewatch-error.jpg'});throw error;
  }
}finally{await browser?.close();await app.close();}
