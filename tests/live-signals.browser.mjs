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
  const shot = async name => {
    if (process.env.MISSION_SHOTS) await page.screenshot({path:'.orbital-cache/mission-'+name+'.jpg',quality:92});
  };
  try {
    page.setDefaultTimeout(9000);
    const field=(name,parent='#live-link')=>page.locator(parent+' [name="'+name+'"]');
    const panel=byId('live-link');
    const reading=(metric,parent='#live-link')=>page.locator(parent+' [data-signal="'+metric+'"] strong');
    const getReading=async metric=>parseFloat((await reading(metric).innerText()).replaceAll(',',''));
    await page.goto(app.url+'/?view=earth&sat=25544',{waitUntil:'domcontentloaded'});await ready();
    await click('globe-link');
    const csvButton=page.locator('#live-link [data-csv]:enabled');
    await csvButton.waitFor();
    await page.waitForFunction(()=>document.querySelector('#live-link [data-size]').textContent.includes('km'));
    await page.waitForTimeout(470);await shot('link-globe');
    const follow=panel.locator('[data-follow]');
    assert.equal(await follow.getAttribute('aria-pressed'),'true');
    await page.mouse.move(620,350);await page.mouse.down();
    await page.mouse.move(680,410,{steps:5});await page.mouse.up();
    await page.waitForSelector('#live-link [data-follow][aria-pressed=false]');
    await follow.click();
    assert.equal(await follow.getAttribute('aria-pressed'),'true');
    const canvas=panel.locator('canvas');
    await canvas.click({position:{x:112,y:66}});
    await page.waitForFunction(()=>document.querySelector('#orbit-mode').textContent.includes('PAUSED'));
    await field('metric').selectOption('doppler');
    await field('frequencyMHz').fill('437.5');
    await page.waitForTimeout(450);
    const first=await getReading('doppler');
    assert(Number.isFinite(first)&&Math.abs(first)>0);
    await field('frequencyMHz').fill('875');
    await page.waitForTimeout(120);
    assert(Math.abs(first*2-await getReading('doppler'))<.025);
    assert(Math.abs((await getReading('dopplerFactor')-1)*875e6-await getReading('doppler'))<.1);
    await shot('link-doppler');
    const [download]=await Promise.all([page.waitForEvent('download'),csvButton.click()]);
    const csv=await readFile(await download.path(),'utf8');
    assert(csv.includes('doppler_factor,doppler_hz')&&csv.split('\n').length>350);
    const previousDelay=await getReading('delay');
    await panel.locator('[data-receiver]').click();
    await field('label','#location-form').fill('Test station');
    await field('latitude','#location-form').fill('-11');
    await field('longitude','#location-form').fill('112');
    await click('apply-location');
    await panel.getByText('Test station',{exact:true}).waitFor();
    await csvButton.waitFor();
    assert.notEqual(previousDelay,await getReading('delay'));
    assert.equal(await field('frequencyMHz').inputValue(),'875');
    const initialSize=await panel.locator('[data-size]').innerText();
    await field('mask').fill('15');
    await field('halfCone').fill('30');
    await page.waitForTimeout(280);
    assert.notEqual(await panel.locator('[data-size]').innerText(),initialSize);
    await field('mask').fill('0');await field('halfCone').fill('90');
    await click('world-view');
    await click('globe-fast');
    await page.waitForTimeout(500);
    const at=await getReading('delay');
    await page.waitForTimeout(400);
    assert.notEqual(await getReading('delay'),at);
    await field('metric').selectOption('delay');
    await page.waitForTimeout(350);await shot('link-flat');
    await click('timeline-toggle');await byId('timeline').waitFor();
    await panel.locator('[data-signal=dopplerFactor]').click();
    assert.equal(await field('metric').inputValue(),'dopplerFactor');
    await shot('link-timeline');
    await click('timeline-close');
    await page.setViewportSize({width:390,height:844});
    await shot('link-phone');
    await panel.locator('[data-minimize]').click();
    await shot('link-fold');
    await panel.locator('[data-close]').click();
    await page.setViewportSize({width:1440,height:900});
    await click('globe-link');await csvButton.waitFor();
    await click('globe-dismiss');
    await panel.waitFor({state:'hidden'});
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});await ready();
    await page.waitForSelector('#st-plot canvas');
    await page.locator('#st-list [data-key^="sat:"]').first().click();
    await click('st-signals');
    await page.waitForSelector('#st-plot [data-csv]:enabled');
    const host='#st-link-panel';
    await field('metric',host).selectOption('doppler');
    await field('frequencyMHz',host).fill('1575.42');
    await field('pointId',host).selectOption({index:1});
    await page.waitForSelector('#st-plot [data-csv]:enabled');
    await page.waitForTimeout(540);await shot('link-studio');
    await click('st-play');await page.waitForTimeout(420);await click('st-play');
    await page.locator('#st-link-panel [data-report]').click();
    // The report shares a chart between the three series.
    const chart=page.locator('#st-plot .sd-chart');
    await chart.locator('.sd-field canvas').first().waitFor();
    assert.deepEqual(await chart.locator('.sd-legend span').allTextContents(),
      ['Time of arrival delay (ms)','Doppler factor (1)','Doppler shift (Hz)']);
    await shot('link-report');
    await click('st-save');
    await page.waitForFunction(()=>document.querySelector('#st-status').textContent.startsWith('Saved'));
    await click('st-close');await byId('studio-open').waitFor();
    await page.reload();await ready();
    await click('studio-open');
    await page.locator('.st-files button').first().click();
    await click('st-active-link');
    assert.equal(await field('frequencyMHz',host).inputValue(),'1575.42');
    assert.equal(await field('metric',host).inputValue(),'doppler');
    await page.locator('#orbit-canvas').click({position:{x:406,y:125}});
    await byId('st-link-panel').waitFor({state:'detached'});
    assert(await byId('st-active-link').isHidden());
    await click('st-close');
    await byId('studio-open').waitFor();
    assert.deepEqual(errors,[]);
    console.log('Live 3D and 2D, access masks, frequency scaling, ratio, CSV, 360× playback, seeking, mobile, scenario plot, report and reopen passed.');
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-950)));
    await shot('link-error');throw err;
  }
} finally {await browser?.close();await app.close();}
