import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(p=>p&&existsSync(p));
const server=await start({port:0,offline:true,host:'127.0.0.1'});
// Exercise plain HTTP without localhost-only APIs while all traffic still
// uses the isolated loopback server. Set STUDIO_HTTP_TEST=1 to opt in.
const plain=process.env.STUDIO_HTTP_TEST==='1';
const origin=plain?server.url.replace('127.0.0.1','studio.test'):server.url;
let browser;
try {
  const args=process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[];
  if(plain)args.push('--host-resolver-rules=MAP studio.test 127.0.0.1');
  browser=await chromium.launch({executablePath,args});
  const page=await browser.newPage({viewport:{width:1536,height:932},reducedMotion:'reduce'});
  const errors=[],uploads=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))uploads.push(r.method()+' '+r.url());});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{latitude:38,longitude:-77,label:'Sample'}}}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  const loc=key=>page.locator(key);
  const click=key=>loc('#'+key).click();
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  const menu=async name=>{
    await loc('[data-menu=Analysis]').click();
    await loc('.sd-popup').getByRole('menuitem',{name}).click();
  };
  try {
    page.setDefaultTimeout(18000);
    await page.goto(origin+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    if(plain)assert.equal(await page.evaluate(()=>isSecureContext),false);
    await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
    await click('st-save');
    await loc('#st-status').filter({hasText:/Saved/}).waitFor();
    const rows=loc('.lt-table tbody tr');
    await menu(/Parameter study/);
    await click('lt-sizing');
    assert.equal(await loc('#lt-execution').inputValue(),'checkpoint');
    assert.equal(await loc('#lt-execution option[value=host]').count(),0);
    await click('lt-run');
    await rows.first().waitFor();
    assert.equal(await rows.count(),12);
    const downloading=page.waitForEvent('download');
    await button('#lab-trade','Save package · includes private data');
    const filename=await (await downloading).path();
    const raw=JSON.parse((await import('node:fs')).readFileSync(filename,'utf8'));
    assert.equal(raw.study.result.rows.length,12);
    assert.ok(raw.project.records.length>0);
    await loc('#lt-file').setInputFiles(filename);
    await loc('#lt-status').filter({hasText:/Archived values/}).waitFor();
    assert.equal(await rows.count(),12);
    assert.equal(await loc('#lt-open').count(),0);
    await loc('#lt-method').selectOption('latin');
    await loc('#lt-samples').fill('32');
    await loc('#lt-step').fill('20');
    await click('lt-run');
    await loc('#lt-status').filter({hasText:/Evaluated [1-9]/}).waitFor();
    await button('#lab-trade','Pause');
    await loc('#lt-recover').filter({hasText:/Resume · [1-9]/}).waitFor();
    await click('lt-recover');
    await button('#lab-trade','Hide study');
    await loc('#st-job').filter({hasText:/Study ready/}).waitFor({timeout:45000});
    await click('st-job');
    await rows.first().waitFor({timeout:45000});
    assert.equal(await rows.count(),32);
    const expected=await rows.allTextContents();
    await click('lt-close');
    await page.goto(origin+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    await loc('#st-launch .st-files button').filter({hasText:/Aurora/}).first().click();
    await loc('#st-scenario').filter({hasText:/Aurora/}).waitFor();
    await menu(/Parameter study/);
    await loc('#lt-recover').filter({hasText:/32 cases/}).click();
    await rows.first().waitFor();
    assert.equal(await rows.count(),32);
    assert.deepEqual(await rows.allTextContents(),expected);
    await page.screenshot({path:'.orbital-cache/jobs-done.jpg',quality:90});
    await button('#lab-trade','Clear saved job');
    await loc('#lt-recover').waitFor({state:'detached'});
    const target={method:'optimize',samples:60,stepSeconds:120,
      dimensions:[{node:'sat:3000000010',key:'perigeeKm',min:250,max:750}],
      metrics:[{node:'elevation',stat:'initial',direction:'target',goal:0,tolerance:.01}]};
    await loc('#lt-file').setInputFiles({name:'target.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(target))});
    await loc('#lt-goal-0').waitFor();
    await loc('#lt-execution').selectOption('browser');
    await loc('#lt-goal-0').fill('-15');
    await loc('#lt-tolerance-0').fill('0.01');
    await click('lt-run');
    await loc('#lt-convergence').waitFor();
    assert.equal(await loc('#lt-convergence').innerText(),'Within tolerance');
    assert.match(await loc('.lt-detail').innerText(),/Residual/);
    assert.equal(await loc('#lt-recover').count(),0);
    await page.screenshot({path:'.orbital-cache/target-results.jpg',quality:92});
    assert.deepEqual(uploads,[]);
    assert.deepEqual(errors,[]);
    console.log('Client workers, hidden study, IndexedDB restore after navigation, package and no scenario upload passed.');
  }catch(e){
    console.error(errors,await loc('body').innerText().then(t=>t.slice(-940)));
    await page.screenshot({path:'.orbital-cache/jobs-failed.jpg'});
    throw e;
  }
}finally{await browser?.close();await server.close();}
