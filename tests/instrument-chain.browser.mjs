// Scenario and timeline checks, with a synthetic orbit and no network feeds.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));
const app = await start({ port: 0, offline: true, host: '127.0.0.1' });
let browser;
try {
  const compact=process.env.ORBITAL_TEST_RENDERER==='compact';
  browser = await chromium.launch({ executablePath, args: process.platform === 'win32' ? ['--enable-gpu','--use-angle=d3d11',...(compact?['--disable-gpu-compositing']:[])] : [] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  // Capture failures even if a GPU reset leaves page evaluation unresponsive.
  const watchdog=setTimeout(()=>browser.close().catch(()=>{}),150000);
  watchdog.unref();
  page.once('crash',()=>{console.error('Chrome renderer crashed');browser.close().catch(()=>{});});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => {
    if (entry.type() === 'error' && !entry.text().startsWith('Failed to load resource')) errors.push(entry.text().slice(0, 500));
  });
  // The synthetic catalog has its own version. Never mix in a server revision.
  await page.route('**/api/updates', route => route.fulfill({ status: 204 }));
  let online = true;
  await page.route('**/api/catalog', route => route.fulfill({ json: {
    elements: online ? [['25544', 'ISS (TEST)', Date.now(), 15.5, 0.0001, 51.6, 50, 0, 70, 0, 0, 0]] : [],
    objects: {}, owners: {}, sources: [], offline: true, version: 1,
  } }));
  await page.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  page.setDefaultTimeout(11000);
  const loc=s=>page.locator(s);
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  const shot=async name=>page.screenshot({path:'.orbital-cache/chain-'+name+'.jpg',quality:91});
  try {
    const desktop=page.viewportSize();
    if(compact)await page.setViewportSize({width:740,height:660});
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    if(compact){
      await page.waitForSelector('#st-list [data-key="sat:3000000010"]',{state:'attached',timeout:60000});
      await page.setViewportSize(desktop);
      if(!await page.locator('#st-tree').isVisible())await page.locator('#st-tree-toggle').click();
    }
    await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
    const menu=async (group,name)=>{await loc('[data-menu="'+group+'"]').click();await loc('.sd-popup').getByRole('menuitem',{name}).click();};
    const sat='sat:3000000010',ground='point:atlantic';
    await loc('[data-key="'+sat+'"]').first().click();
    await menu('Insert',/Insert child/);
    await loc('#sd-insert [name=class]').selectOption('transmitter');
    await button('#sd-insert','Continue…');
    const device=(name)=>loc('#sd-device [name="'+name+'"]');
    await device('target').selectOption(ground);
    await device('name').fill('Orbital hardware');
    await device('shape').selectOption('ellipse');
    await device('pattern').selectOption('gaussian');
    await device('gainDb').fill('35');
    await loc('#sd-device summary').filter({hasText:'Mount and tracking'}).click();
    await device('tiltDeg').fill('8');
    await device('gimbalDeg').fill('6');
    await shot('transmitter');
    await button('#sd-device','Insert device');
    await loc('[data-key^="instrument-"]').filter({hasText:'Orbital hardware'}).first().waitFor();
    await button('#st-inspect','Device properties…');
    assert.equal(await device('shape').inputValue(),'ellipse');
    assert.equal(await device('gimbalDeg').inputValue(),'6');
    await loc('#sd-device [aria-label="Close Device properties"]').click();
    await loc('[data-key="'+ground+'"]').first().click();
    await menu('Insert',/Insert child/);
    await loc('#sd-insert [name=class]').selectOption('receiver');
    await button('#sd-insert','Continue…');
    await device('target').selectOption(sat);
    await device('name').fill('Tracking station');
    await device('gainDb').fill('35');
    await loc('#sd-device summary').filter({hasText:'Station horizon'}).click();
    await button('#sd-device','Build from local terrain');
    await loc('#sd-device p').filter({hasText:'Saved terrain profile'}).waitFor({timeout:25000});
    await button('#sd-device','Insert device');
    await loc('[data-key^="instrument-"]').filter({hasText:'Tracking station'}).first().waitFor();
    await menu('Insert',/Relay chain/);
    const chain=(name)=>loc('#sd-chain [name="'+name+'"]');
    await chain('from').selectOption(sat);
    await chain('to').selectOption(ground);
    await chain('name').fill('Downlink network');
    await chain('mode').selectOption('radio');
    await chain('zenithLossDb').fill('1.5');
    assert.match(await chain('tx-0-0').inputValue(),/^instrument-/);
    assert.match(await chain('rx-0-0').inputValue(),/^instrument-/);
    await button('#sd-chain','Save & inspect');
    await loc('#sd-chain .sd-summary table tr').first().waitFor({timeout:60000});
    await shot('summary');
    await button('#sd-chain','Weakest margin');
    await loc('#st-plot .st-traces canvas').first().waitFor();
    await loc('#sd-chain [aria-label="Close Chain properties"]').click();
    await loc('#st-list [data-key^="chain-"]').filter({hasText:'Downlink network'}).first().dblclick();
    assert.equal(await chain('mode').inputValue(),'radio');
    await button('#sd-chain','Add alternative route');
    await loc('#sd-chain button').filter({hasText:'Add relay'}).last().click();
    assert.equal(await chain('relay-1-1').count(),1);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await loc('#sd-chain').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
    console.log('Saved and replayed an elliptical gimbaled radio pair, terrain horizon, RF service, chain timeline, diagram and alternate route editor.');
    assert.deepEqual(errors,[]);
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1100)));await shot('failure');throw err;
  }
}finally{await browser?.close();await app.close();}
