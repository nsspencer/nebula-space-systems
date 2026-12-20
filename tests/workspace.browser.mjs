// Full app navigation and analysis, with a synthetic orbit and no network feeds.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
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
  await page.route('**/api/catalog', route => route.fulfill({ json: {
    elements: [['25544', 'ISS (TEST)', Date.now(), 15.5, 0.0001, 51.6, 50, 0, 70, 0, 0, 0]],
    objects: {}, owners: {}, sources: [], offline: true, version: 1,
  } }));
  await page.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  const byId = id => page.locator('#' + id);
  const click = id => byId(id).click({timeout:8000});
  const ready = async () => {
    await byId('orbit-view[data-phase="orbit"]').waitFor({timeout:40000});
    assert.deepEqual(errors, []);
  };
  await page.goto(app.url, { waitUntil:'domcontentloaded' });
  await ready();
  assert.ok(await byId('orbit-earth').isVisible());
  for(const hemisphere of ['north','south']){
    await click('orbit-info');
    await byId('aurora-activity').selectOption(hemisphere==='north'?'0.45':'1');
    await click('globe-'+hemisphere+'-lights');
    await page.waitForTimeout(2100);
    if(process.env.ORBITAL_TEST_OUTPUT)await page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT,hemisphere+'.png')});
  }
  assert.deepEqual(errors,[]);
  assert.equal(await byId('orbit-earth').getAttribute('aria-pressed'), 'true');
  await click('analysis-toggle');
  await click('analysis-iss');
  await byId('analysis-table .preview-event').first().waitFor({timeout:24000}).catch(async error => {
    console.error(errors, await byId('analysis-panel').innerText(), await byId('globe-hint').innerText());
    throw error;
  });
  const [download] = await Promise.all([page.waitForEvent('download'), click('analysis-save')]);
  const csv = await readFile(await download.path(), 'utf8');
  assert.match(csv, /peak_utc/);
  assert.match(csv, /\r\n25544,/);
  const peak = csv.split('\r\n')[1].split(',')[11];
  async function interval(name){
    await click('analysis-export');
    await page.locator('#studio-export [name=format]').selectOption('json');
    const [file]=await Promise.all([page.waitForEvent('download'),click('se-download')]);
    if(process.env.ORBITAL_TEST_OUTPUT)await file.saveAs(join(process.env.ORBITAL_TEST_OUTPUT,name+'.json'));
    const data=JSON.parse(await readFile(await file.path(),'utf8'));
    await click('se-close');
    assert.equal(data.metadata.run.state,'frozen');
    assert.equal(data.metadata.run.source,'@'+name);
    return data;
  }
  const access=await interval('access');
  assert.ok(download.suggestedFilename().includes(access.metadata.run.revision));
  assert.equal(JSON.parse(access.metadata.run.inputs).point.latitude,38);
  assert.equal(access.rows[0].peak_utc,peak);
  await byId('analysis-table .preview-event').first().click();
  await page.waitForFunction(time => document.querySelector('#orbit-time').dateTime === time, peak);
  assert.match(await byId('orbit-mode').innerText(), /PAUSED/);
  await click('light-tab');
  assert.match(await byId('analysis-table').innerText(), /Sunlit/);
  const lighting=await interval('lighting');
  assert.notEqual(lighting.metadata.run.revision,access.metadata.run.revision);
  assert.equal(JSON.parse(lighting.metadata.run.inputs).point,undefined);
  await click('view-coverage');
  await byId('coverage-dismiss').waitFor();
  await byId('world-map').waitFor();
  await click('globe-live');
  await click('orbit-custom-rate');
  await page.locator('.playback-editor input').fill('18.75');
  await page.locator('.playback-editor [data-scale="2"]').click();
  await page.locator('.playback-editor [type=submit]').click();
  await page.waitForFunction(()=>document.getElementById('orbit-mode').textContent.includes('37.5×'));
  await click('globe-fast');
  await click('orbit-earth');
  assert.equal(await byId('globe-fast').getAttribute('aria-pressed'), 'true');
  assert.match(await byId('orbit-norad').innerText(), /25544/);
  await click('globe-live');
  await click('view-sky');
  await click('pick-location');
  await page.mouse.click(683, 384);
  await byId('location-dialog').waitFor({timeout:5000});
  await page.fill('[name=label]', 'Test observer');
  await click('apply-location');
  await byId('orbit-view').waitFor({state:'hidden'});
  assert.equal(await byId('place').innerText(), 'Test observer');
  await click('open-world');
  await ready();
  await byId('world-map').waitFor();
  await click('globe-fly');
  await byId('orbit-back').waitFor();
  await click('orbit-back');
  await byId('world-map').waitFor();
  await click('globe-sites');
  await byId('site-results [data-site=kennedy]').click();
  await byId('site-sky').waitFor();
  assert.equal(await byId('orbit-earth').getAttribute('aria-pressed'), 'true');
  await click('site-sky');
  assert.match(await page.inputValue('[name=label]'), /Kennedy/);
  await click('cancel-location');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app.url + '/?view=map&sat=25544&analysis=1', { waitUntil: 'domcontentloaded' });
  await ready();
  await byId('world-map').waitFor();
  await byId('analysis-results').waitFor();
  assert.match(await byId('analysis-location').innerText(), /Test observer/);
  await click('analysis-location');
  await click('pick-location');
  await page.mouse.click(195, 422);
  await click('use-home');
  await click('apply-location');
  await byId('analysis-results').waitFor();
  assert.match(await byId('analysis-location').innerText(), /Home/);
  await click('analysis-close');
  await click('orbit-earth');
  assert.equal(await byId('world-view').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.goto(app.url + '/?view=sky', { waitUntil: 'domcontentloaded' });
  await byId('open-earth:enabled').waitFor();
  assert.ok(await byId('orbit-view').isHidden());
  assert.deepEqual(errors, []);
  console.log('Verified globe, event time, CSV, 2D footprint, rate, observer, sky, ride and site selection.');
} finally {
  await browser?.close();
  await app.close();
}
