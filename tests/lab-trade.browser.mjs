// node tests/lab-trade.browser.mjs · dedicated offline server, fresh profile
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
let browser;
try {
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{latitude:38,longitude:-77,label:'Sample'}}}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  const id=key=>page.locator('#'+key);
  const click=key=>id(key).click({timeout:8000});
  const shot=async name=>{
    if(process.env.MISSION_SHOTS)await page.screenshot({path:'.orbital-cache/mission-component-'+name+'.png'});
  };
  const run=async()=>{
    await click('lt-run');
    await page.waitForFunction(()=>document.querySelector('#lt-results tbody')||document.querySelector('#lt-status.lt-alert'),null,{timeout:20000});
    assert.ok(await id('lt-open').isVisible(),await id('lt-status').innerText());
  };
  try {
    await page.goto(server.url+'/?view=earth',{waitUntil:'domcontentloaded'});
    await id('orbit-view[data-phase=orbit]').waitFor({timeout:40000});
    await click('studio-open');await click('st-demo');
    await page.waitForFunction(()=>document.querySelectorAll('.st-traces canvas').length===4,null,{timeout:20000});
    await click('st-trade');
    await id('lt-run').waitFor({timeout:8000});
    assert.match(await id('lt-status').innerText(),/6 cases/);
    await shot('setup');
    await run();await shot('ranked');
    assert.equal(await page.locator('.lt-chart circle').count(),6);
    assert.equal(await page.locator('.lt-table tbody tr').count(),6);
    const download=page.waitForEvent('download');
    await click('lt-csv');
    assert.equal((await download).suggestedFilename(),'component-cases.csv');
    const save=page.waitForEvent('download');
    await click('lt-recipe');
    const path=await(await save).path();
    await click('lt-sizing');await run();
    assert.equal(await page.locator('.lt-table tbody tr').count(),12);
    assert.match(await id('lt-results').innerText(),/5 of 12 feasible/);
    await shot('sizing');
    await id('lt-method').selectOption('monte-carlo');
    await id('lt-samples').fill('8');await id('lt-seed').fill('99');
    await id('lt-levels-0').fill('0.3..1.5');
    await run();
    assert.equal(await page.locator('.lt-table tbody tr').count(),8);
    assert.match(await id('lt-status').innerText(),/Seed 99/);
    await id('lt-file').setInputFiles(path);
    await page.waitForFunction(()=>document.getElementById('lt-method').value==='grid');
    await id('lt-levels-0').fill('-1,2');
    assert.ok(await id('lt-run').isDisabled());
    await id('lt-levels-0').fill('0.25,0.5,1');
    await page.setViewportSize({width:390,height:844});
    await run();await shot('phone');
    assert.ok(await id('lab-trade').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await page.locator('.lt-chart circle[aria-label^="Case 3 "]').press('Enter');
    assert.match(await page.locator('.lt-detail').innerText(),/Case 3/);
    await click('lt-open');
    await id('lab-trade').waitFor({state:'detached',timeout:10000});
    assert.match(await id('st-scenario').textContent(),/Case 3/);
    assert.deepEqual(errors,[]);
    console.log('Studio component study passed. Grid, Monte Carlo, exports, recipe reload, validation, mobile and scenario activation.');
  } catch(error) {
    console.error(errors,await id('lt-status').textContent({timeout:300}).catch(()=>''),await id('st-status').textContent({timeout:300}).catch(()=>''));
    throw error;
  }
} finally {
  await browser?.close();
  await server.close();
}
