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
  browser = await chromium.launch({ executablePath, args: process.platform === 'win32' ? ['--enable-gpu','--use-angle=d3d11'] : [] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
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
  const shot=async name=>page.screenshot({path:'.orbital-cache/units-'+name+'.jpg',quality:91});
  try {
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
    const control=key=>loc('#calc-builder [name="'+key+'"]');
    const hint=()=>loc('#cb-dimensions').textContent();
    await loc('#st-list [data-key=elevation]').click();
    await button('#st-inspect','Use in calculation →');
    await loc('#cb-formula').click();
    assert.equal(await control('ref-0').inputValue(),'elevation');
    assert.equal(await control('unitPolicy').inputValue(),'manual');
    await control('unitPolicy').selectOption('checked');
    await control('name').fill('Elevation in radians');
    await control('formula').fill('a + t');
    await control('formula').blur();
    assert.match(await hint(),/matching dimensions/);
    assert.ok(await loc('#cb-apply').isDisabled());
    await control('formula').fill('sin(a)');
    await control('formula').blur();
    assert.match(await hint(),/Checked result · 1/);
    await control('formula').fill('a');
    await control('unit').fill('rad');
    await control('unit').blur();
    assert.match(await hint(),/rad from °/);
    await loc('#cb-apply').click();
    await loc('#st-list').getByRole('button',{name:'Elevation in radians',exact:true}).click();
    await button('#st-inspect','Use in calculation →');
    await loc('#cb-search').fill('Convert units');
    await loc('#calc-builder button').filter({hasText:'Convert units'}).first().click();
    await control('unit').fill('km');
    await control('unit').blur();
    assert.match(await hint(),/dimensions differ/);
    assert.ok(await loc('#cb-apply').isDisabled());
    await control('unit').fill('°');
    await control('unit').blur();
    assert.match(await hint(),/1 rad = 57\.29/);
    await loc('#cb-apply').click();
    console.log('Checked formula feedback, report creation, conversion and dimensional guard passed.');
    assert.deepEqual(errors,[]);
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1100)));await shot('failure');throw err;
  }
}finally{await browser?.close();await app.close();}
