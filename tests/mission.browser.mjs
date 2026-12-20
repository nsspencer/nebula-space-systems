// Scenario and timeline checks, with a synthetic orbit and no network feeds.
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
  let online = true;
  await page.route('**/api/catalog', route => route.fulfill({ json: {
    elements: online ? [['25544', 'ISS (TEST)', Date.now(), 15.5, 0.0001, 51.6, 50, 0, 70, 0, 0, 0]] : [],
    objects: {}, owners: {}, sources: [], offline: true, version: 1,
  } }));
  await page.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  const byId = id => page.locator('#' + id);
  const click = id => byId(id).click({timeout:8000});
  const ready = async () => {
    await byId('orbit-view[data-phase="orbit"]').waitFor({timeout:40000});
    assert.deepEqual(errors, []);
  };
  const open = async () => {
    await page.goto(app.url + '/?view=earth', { waitUntil:'domcontentloaded' });
    await ready();
  };
  const shot = async name => {
    if (process.env.MISSION_SHOTS) await page.screenshot({path:'.orbital-cache/mission-'+name+'.jpg',quality:92});
  };
  const bars = async () => {
    await page.waitForSelector('#timeline-access span', {timeout:12000});
    return byId('timeline-access').locator('span').evaluateAll(nodes => nodes.map(n => n.style.cssText));
  };
  const download = async () => {
    const [file] = await Promise.all([page.waitForEvent('download',{timeout:6000}), click('mission-export')]);
    return JSON.parse(await readFile(await file.path(),'utf8'));
  };
  try {
    await open();
    await click('projects');
    await byId('mission-name').fill('Visitor study');
    await byId('mission-search').fill('25544');
    await page.click('#mission-matches button',{timeout:5000});
    await page.getByRole('button',{name:'Pin to draft'}).click();
    await click('mission-points');
    await click('mission-target');
    await page.fill('#mission-point-form [name=label]', 'Test area');
    await page.fill('#mission-point-form [name=latitude]', '37.8');
    await page.fill('#mission-point-form [name=longitude]', '-122.4');
    await page.click('#mission-point-form [type=submit]');
    await click('mission-objects');
    await shot('draft');
    await click('mission-save');
    const expected = await bars();
    await shot('timeline');
    const time = () => byId('orbit-time').getAttribute('datetime');
    const initial = Date.parse(await time());
    await click('timeline-next');
    await page.waitForFunction(t => +new Date(document.querySelector('#orbit-time').dateTime) === t, initial+60000);
    await click('world-view');
    await click('timeline-back');
    await page.waitForFunction(t => +new Date(document.querySelector('#orbit-time').dateTime) === t, initial);
    await click('timeline-play');
    await page.waitForTimeout(660);
    await click('timeline-play');
    assert.ok(Date.parse(await time()) > initial);
    await click('globe-fly');
    await byId('orbit-back').waitFor();
    await click('timeline-jump');
    const at = initial + 3600000;
    await byId('timeline-utc').fill(new Date(at).toISOString().slice(0,19));
    await page.click('#timeline-form [type=submit]');
    await page.waitForFunction(t => +new Date(document.querySelector('#orbit-time').dateTime) === t, at);
    await click('orbit-back');
    await click('view-sky');
    await click('apply-location');
    await byId('orbit-view').waitFor({state:'hidden'});
    await click('timeline-next');
    await page.waitForFunction(t => Math.abs(+new Date(document.querySelector('#clock').dateTime)-t) < 1000, at+60000);
    await click('open-earth');
    await ready();
    await click('projects');
    const redacted = await download();
    assert.ok(!JSON.stringify(redacted).includes('Test area'));
    await byId('mission-private').check();
    const full = await download();
    assert.ok(JSON.stringify(full).includes('Test area'));
    await click('mission-copy');
    await byId('mission').waitFor({state:'hidden'});
    await click('projects');
    await page.waitForFunction(()=>document.querySelectorAll('#mission-saved button').length === 2);
    await click('mission-leave');
    await byId('mission').waitFor({state:'hidden'});
    assert.match(await byId('workspace-location').innerText(), /Home/);
    assert.equal(await page.evaluate(()=>localStorage.getItem('orbital-field-observer')), null);
    online = false;
    await page.evaluate(async()=>{await new Promise((resolve,reject)=>{ const r=indexedDB.deleteDatabase('orbital-field-scenarios');r.onsuccess=resolve;r.onerror=reject; });});
    await open();
    await page.setViewportSize({width:390,height:844});
    await click('projects');
    await byId('mission-file').setInputFiles({name:'study.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(full))});
    await page.waitForFunction(()=>document.querySelector('#mission-name').value === 'Visitor study');
    await shot('phone');
    await click('mission-save');
    assert.deepEqual(await bars(),expected);
    await shot('phone-open');
    assert.match(await byId('timeline-object').innerText(),/Test area/);
    assert.deepEqual(errors,[]);
    console.log('Scenario save/copy, sky/ride/globe/map transport, privacy controls and empty-feed re-import passed.');
  } catch(error) {
    console.error(errors, await page.evaluate(()=>document.body.innerText.slice(-900)));
    await shot('failure');
    throw error;
  }
} finally {
  await browser?.close();
  await app.close();
}
