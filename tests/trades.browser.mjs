// Run with node tests/trades.browser.mjs. A temporary offline server and
// fresh Chromium profile exercise the same worker and case activation as LAN.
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
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try {
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1440,height:1024},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{latitude:38,longitude:-77,label:'Sample'}}}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  const id=key=>page.locator('#'+key);
  const click=key=>id(key).click({timeout:8000});
  async function run(){
    await click('study-trade');
    await page.waitForFunction(()=>document.querySelector('#report-result')?.hidden===false||
      document.querySelector('#report-busy')?.hidden&&document.querySelector('#report-status')?.textContent,
    {},{timeout:30000});
    assert.equal(await id('report-result').isVisible(),true,await id('report-status').innerText());
    assert.deepEqual(errors,[]);
  }
  try {
    await page.goto(app.url+'/?view=earth',{waitUntil:'domcontentloaded'});
    await page.locator('#orbit-view[data-phase=orbit]').waitFor({timeout:40000});
    await click('projects');await click('mission-study');
    await page.locator('#study-trade-options summary').click();
    await click('study-example');
    await id('mission-start').fill('2026-03-20T12:00');
    await id('mission-end').fill('2026-03-20T13:00');
    await run();
    assert.equal(await page.locator('.trade-scatter circle').count(),6);
    assert.equal(await page.locator('.trade-effects svg').count(),2);
    assert.equal(await page.locator('.trade-grid tbody tr.excluded').count(),1);
    assert.match(await id('report-trades').innerText(),/5 of 6 feasible/);
    if(process.env.MISSION_SHOTS)await page.screenshot({path:'.orbital-cache/mission-grid.png'});
    await click('report-close');
    await id('study-method').selectOption('latin');
    await id('study-samples').fill('5');
    await id('study-seed').fill('101');
    await id('study-values').fill('1..2');
    await run();
    assert.equal(await page.locator('.trade-scatter circle').count(),5);
    assert.match(await id('report-trades').innerText(),/seed 101/);
    await page.locator('.trade-chart-axes select').last().selectOption('longestGapS');
    await page.locator('.trade-scatter circle[aria-label^="Case 2 "]').press('Enter');
    await page.waitForFunction(()=>document.getElementById('trade-activate').textContent.includes('case 2'));
    const count=await page.locator('.trade-grid tbody tr[data-case="1"] td').nth(5).innerText();
    await page.setViewportSize({width:390,height:844});
    assert.ok(await id('study').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    if(process.env.MISSION_SHOTS)await page.screenshot({path:'.orbital-cache/mission-sampled.png'});
    await click('trade-activate');
    await id('study').waitFor({state:'detached'});
    await id('mission').waitFor({state:'hidden'});
    await page.setViewportSize({width:1440,height:1024});
    await click('projects');await click('mission-objects');
    assert.equal(await page.locator('#mission-records .project-item').count(),Number(count));
    assert.match(await id('mission-records').innerText(),/Plane 1/);
    assert.deepEqual(errors,[]);
    console.log('Grid, constraints, sampled runs, plot interaction, mobile and constellation activation passed.');
  } catch(error) {
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1300)));
    throw error;
  }
} finally { await browser?.close(); await app.close(); }
