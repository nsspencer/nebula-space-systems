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
  const shot=async name=>page.screenshot({path:'.orbital-cache/station-'+name+'.jpg',quality:91});
  try {
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
    const props=loc('#sd-properties');
    await loc('#st-list [data-key="point:atlantic"]').dblclick();
    await button('#sd-properties','Constraints');
    await props.locator('[name=mask]').fill('17');
    await props.locator('[name=maxRangeKm]').fill('1130');
    await button('#sd-properties','Apply');
    await page.waitForFunction(()=>document.querySelector('#st-status').textContent.includes('Undo with'));
    await button('#sd-properties','Cancel');
    await loc('#st-list [data-key="sat:3000000010"]').first().click();
    await loc('[data-menu="Insert"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name:/Insert child/}).click();
    await loc('#sd-insert [name=class]').selectOption('sensor');
    await button('#sd-insert','Continue…');
    const camera=key=>loc('#sd-device [name="'+key+'"]');
    await camera('name').fill('Coastal mapper');
    await camera('target').selectOption('point:atlantic');
    await camera('law').selectOption('nadir');
    await camera('shape').selectOption('rectangle');
    await camera('halfCone').fill('3');
    await camera('halfHeight').fill('16');
    await button('#sd-device','Insert device');
    await loc('[data-key^="instrument-"]').filter({hasText:'Coastal mapper'}).first().waitFor();
    await loc('#st-module').click();await loc('#st-insert-coverage').click();
    await loc('#study-name').fill('Ground pass');
    await loc('#study-sensor').selectOption({index:1});
    const sensor=await loc('#study-sensor').inputValue();
    assert.match(await loc('#study-sensor-help').textContent(),/±3° on X, ±16° on Y/);
    assert.equal(await loc('#study-assets input:checked').count(),1);
    assert.equal(await loc('#study-assets input:checked').inputValue(),'3000000010');
    assert.equal(await loc('#study-parameter').inputValue(),'mask');
    await loc('#study-sensor').selectOption('');
    assert.equal(await loc('#study-assets input:checked').count(),3);
    await loc('#study-sensor').selectOption(sensor);
    await loc('#study-mask').fill('10');
    assert.equal(await loc('#study-stations').inputValue(),'independent');
    assert.match(await loc('#study-station-help').textContent(),/ignores saved/);
    await loc('#study-stations').selectOption('inherit');
    assert.match(await loc('#study-station-help').textContent(),/17° · 1130 km/);
    await loc('#study-scope').click();
    for(const box of await loc('#study-targets input:not([value=atlantic])').all())await box.uncheck();
    await loc('#mission-apply').click();
    await loc('#st-edit-coverage').click();
    assert.equal(await loc('#study-sensor').inputValue(),sensor);
    assert.equal(await loc('#study-stations').inputValue(),'inherit');
    await loc('#study-run').click();
    await loc('#report-rerun').waitFor({timeout:30000});
    assert.match(await loc('#report-setup').textContent(),/Coastal mapper/);
    assert.match(await loc('#report-setup').textContent(),/station limits/);
    assert.match(await loc('#study').innerText(),/1130 km/);
    await loc('#report-rerun').click();
    await loc('#report-status').filter({hasText:'Reproduced from saved inputs'}).waitFor({timeout:30000});
    await loc('#report-edit').click();
    assert.equal(await loc('#study-sensor').inputValue(),sensor);
    assert.equal(await loc('#study-stations').inputValue(),'inherit');
    assert.match(await loc('#study-station-help').textContent(),/17° · 1130 km/);
    console.log('Mounted sensor, station mask and range survived editing, solving, replay and copying the frozen study.');
    assert.deepEqual(errors,[]);
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1100)));await shot('failure');throw err;
  }
}finally{await browser?.close();await app.close();}
