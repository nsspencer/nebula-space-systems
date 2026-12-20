// Regional coverage and report checks, with a synthetic orbit and no network feeds.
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
  let page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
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
  const result = async () => {
    await page.waitForFunction(()=>document.querySelector('#report-result')?.hidden===false ||
      document.querySelector('#report-busy')?.hidden && document.querySelector('#report-status')?.textContent,{},{timeout:20000});
    assert.ok(await byId('report-result').isVisible(),await byId('report-status').innerText());
    await page.waitForTimeout(280);
  };
  const assertFit = async () => {
    const overflow = await byId('study').evaluate(el => el.scrollWidth - el.clientWidth);
    assert.ok(overflow<=1, 'Modal overflows by '+overflow);
  };
  const download = async () => {
    assert.ok(await byId('report-export').isDisabled());
    await click('report-consent');
    const [file] = await Promise.all([page.waitForEvent('download',{timeout:6000}),click('report-export')]);
    return readFile(await file.path());
  };
  try {
    await open();
    await click('projects');
    await byId('mission-name').fill('Daylight survey');
    await byId('mission-search').fill('25544');
    await page.click('#mission-matches button',{timeout:5000});
    await page.getByRole('button',{name:'Pin to draft'}).click();
    await click('mission-study');
    await byId('study-area').selectOption('global');
    assert.equal(await byId('study-spacing').inputValue(),'1');
    await byId('study-spacing').fill('10');
    await byId('study-sense').check();
    await shot('coverage-setup');
    await click('study-run');
    await result();
    await assertFit();
    await shot('coverage');
    await click('report-pin');
    await page.waitForFunction(()=>document.querySelector('#report-pin').textContent.includes('Pinned'));
    await page.locator('#report-point .inspect-interval').first().click();
    await click('report-preview');
    await byId('study').waitFor({state:'hidden',timeout:9000});
    await page.waitForFunction(()=>document.querySelector('#timeline-contact').textContent==='In view');
    await click('projects');
    await click('mission-return');
    await result();
    await byId('report-map').click({position:{x:180,y:162}});
    assert.match(await byId('report-point').innerText(),/km²/);
    await byId('report-metric').selectOption('meanRevisitMs');
    await byId('report-series').click();
    assert.match(await byId('report-active').innerText(),/Active cells/);
    const file = await download();
    const exported = JSON.parse(file.toString()).report;
    assert.equal(exported.result.cells.length,648);
    assert.ok(exported.result.sensitivity);
    assert.equal(exported.inputs.targets[0].label,'Home');
    await click('report-close');
    await byId('mission-name').fill('Narrow sensor');
    await byId('study-cone').fill('50');
    await click('study-run');
    await result();
    await byId('report-compare').selectOption({index:1});
    await page.waitForFunction(()=>document.querySelector('#report-metric').value==='deltaPct');
    assert.match(await byId('report-numbers').innerText(),/−[\d.]+ pp/);
    await page.waitForTimeout(200);
    await shot('comparison');
    await byId('report-metric').selectOption('deltaGapMs');
    await page.setViewportSize({width:390,height:850});
    await assertFit();
    await shot('coverage-mobile');
    await click('report-close');
    await click('mission-save');
    await byId('mission').waitFor({state:'hidden'});
    await click('projects');
    await click('mission-study');
    assert.equal(await byId('study-cone').inputValue(),'50');
    await byId('study-area').selectOption('polygon');
    await byId('study-polygon').fill('170,-20\n-170,-20\n-170,20\n170,20');
    await click('study-run');
    await result();
    assert.match(await byId('report-numbers').innerText(),/8$/);
    await shot('polygon');
    assert.deepEqual(errors,[]);
    await page.context().close();
    // A new, independent profile with neither an orbit feed nor the original home.
    page = await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/api/updates',route=>route.fulfill({status:204}));
    await page.route('**/api/catalog',route=>route.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.route('**/api/config',route=>route.fulfill({json:{observer:{label:'Other',latitude:0,longitude:0}}}));
    await open();
    await click('projects');
    await click('mission-reports');
    await byId('report-file').setInputFiles({name:'report.json',mimeType:'application/json',buffer:file});
    await result();
    await click('report-rerun');
    await page.waitForFunction(()=>/Reproduced|differ/.test(document.querySelector('#report-status').textContent),{},{timeout:15000});
    assert.match(await byId('report-status').innerText(),/All intervals and metrics match/);
    const second = JSON.parse((await download()).toString()).report;
    assert.deepEqual(second.inputs,exported.inputs);
    assert.deepEqual(second.result,exported.result);
    await click('report-edit');
    assert.equal(await byId('mission-name').inputValue(), 'Daylight survey');
    await click('mission-points');
    assert.match(await byId('mission-targets').innerText(),/Home/);
    await click('mission-example');
    await click('study-run');
    await result();
    assert.match(await byId('report-numbers').innerText(),/9.38%/);
    assert.match(await byId('report-point').innerText(),/North Atlantic/);
    assert.deepEqual(errors,[]);
    console.log('Verified global and dateline coverage, pinning, difference maps, phone layout, scenario settings and full reproduction in a clean browser context without a catalog.');
  } catch(error) {
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-950)));
    await shot('study-error');
    throw error;
  }
} finally {
  await browser?.close();
  await app.close();
}
