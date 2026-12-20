// Run with node tests/force-editor.browser.mjs using a local Chromium.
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
  browser = await chromium.launch({ executablePath });
  const page = await browser.newPage({ viewport: { width: 1250, height: 980 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(app.url + '/', route => route.fulfill({ contentType: 'text/html', body:
    '<!doctype html><meta charset="UTF-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/mission.css">' +
    '<dialog id="mission" open><div class="mission-page" id="editor"></div></dialog>' }));
  await page.route('**/api/space-weather?type=space', route => route.fulfill({ contentType: 'text/csv', body:
    'DATE,F10.7_OBS,F10.7_OBS_CENTER81,AP_AVG,F10.7_DATA_TYPE\n' +
    '2026-02-09,105,124,9,OBS\n2026-02-10,122,130,13,OBS\n2026-02-11,133,131,11,PRD' }));
  await page.goto(app.url + '/');
  await page.evaluate(async () => {
    const { vehicleEditor } = await import('/design.mjs');
    const start = Date.UTC(2026, 1, 10, 17);
    window.edit = record => vehicleEditor(document.getElementById('editor'), {
      record, project:{ records:[], start, end:start + 86400000 }, onSave: vehicle => { window.saved = vehicle; },
      say: error => { throw Error(error); }, cancel() {},
    });
    window.edit();
  });
  const field = name => page.locator('[name="' + name + '"]');
  await field('propagator').selectOption('advanced');
  assert.equal(await field('force-gravity').inputValue(),'48');
  assert.equal(await field('force-inertialAxes').isChecked(),true);
  await page.getByText('Empirical solar pressure').click();
  await field('force-ecom-Y0').fill('1.2');
  await page.getByText('Empirical solar pressure').click();
  await field('force-gravity').selectOption('12');
  await field('force-massKg').fill('150');
  await field('force-drag').check();
  assert.equal(await field('force-extrapolateDrag').isChecked(),false);
  await field('force-extrapolateDrag').check();
  await page.locator('[data-env="weather"] [data-fetch]').click();
  await page.waitForFunction(() => document.querySelector('[data-env="weather"] span').textContent.startsWith('Pinned'));
  await page.getByText('Earth orientation & accuracy').click();
  await page.locator('[data-env="eop"] input').setInputFiles({ name:'local.csv', mimeType:'text/csv',
    buffer:Buffer.from('DATE,X,Y,UT1-UTC,DPSI,DEPS,DATA_TYPE\n2026-02-10,0.1,0.3,-0.15,-0.11,-0.009,O\n2026-02-11,0.1,0.31,-0.16,-0.10,-0.008,P') });
  await page.waitForFunction(() => document.querySelector('[data-env="eop"] span').textContent.startsWith('Pinned'));
  await page.getByText('Orbit uncertainty').click();
  await page.locator('[data-run]').click();
  await page.waitForFunction(() => !document.querySelector('[data-run]').disabled);
  assert.match(await page.locator('.force-summary').textContent(), /^3D RMS/);
  await page.locator('#vehicle-add').click();
  const saved = await page.evaluate(() => window.saved);
  assert.equal(saved[16].provider, 'Advanced · Numerical v3');
  assert.deepEqual(saved[16].forces.ecom,[0,1.2,0,0,0,0,0]);
  assert.equal(saved[16].forces.extrapolateDrag,true);
  assert.deepEqual(saved[16].forces.eop[0].slice(5),[-0.11,-0.009]);
  assert.equal(saved[16].forces.gravity, 12);
  assert.equal(saved[16].forces.massKg, 150);
  assert.equal(saved[16].forces.drag, true);
  assert.equal(saved[16].forces.weather[0][1], 105);
  assert.equal(saved[16].forces.eop[0][2], 0.1);
  await page.evaluate(() => { window.edit(window.saved); delete window.saved; });
  await page.locator('#vehicle-add').click();
  assert.deepEqual(await page.evaluate(() => window.saved), saved);
  await field('sourceType').selectOption('cartesian');
  await field('frame').selectOption('ECEF');
  await page.locator('#vehicle-add').click();
  const ecef = await page.evaluate(() => window.saved);
  assert.equal(ecef[16].definition.frame,'ECEF');
  const offset = await page.evaluate(async ([a,b])=>{
    const {satelliteRecord,stateAt}=await import('/astro.mjs');
    const pos = record=>Object.values(stateAt(satelliteRecord(record),record[2]).position);
    const r=pos(a),s=pos(b);
    return Math.hypot(...r.map((v,i)=>v-s[i]));
  },[saved,ecef]);
  assert.ok(offset<1e-7,'Frame switch changed the epoch state by '+offset+' km');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const summary of await page.locator('#vehicle-forces summary').all()) await summary.click();
  assert.ok(await page.locator('#mission').evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await field('propagator').selectOption('two-body');
  await page.locator('#vehicle-add').click();
  assert.equal(await page.evaluate(() => window.saved[16].forces), undefined);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await app.close();
}
