// Run with node tests/design.browser.mjs. All requests stay in this test page.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));
const browser = await chromium.launch({ executablePath });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><meta charset="UTF-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/mission.css">' +
      '<dialog id="mission" open><div class="mission-page" id="editor"></div></dialog>' });
    if (pathname.endsWith('sites.geojson')) return route.fulfill({ json: { features: [] } });
    if (pathname === '/assets/satellite.mjs') return route.fulfill({ contentType:'text/javascript',
      path:fileURLToPath(new URL('../node_modules/satellite.js/dist/satellite.es.js', import.meta.url)) });
    if (!/^\/[\w-]+\.(mjs|css)$/.test(pathname)) return route.abort();
    return route.fulfill({ contentType:pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
      path:fileURLToPath(new URL('../public' + pathname, import.meta.url)) });
  });
  await page.goto('http://orbital.test/');
  await page.evaluate(async () => {
    const { vehicleEditor } = await import('/design.mjs');
    const start = Date.UTC(2026, 2, 20, 12, 15, 0, 321);
    window.edit = record => vehicleEditor(document.getElementById('editor'), {
      record, project:{ records:[], start, end:start+86400000 }, onSave: vehicle => { window.saved = vehicle; },
      say: error => { throw Error(error); }, cancel() {},
    });
    window.edit();
  });
  const field = key => page.locator('[name="' + key + '"]');
  const choose = (key, value) => field(key).selectOption(value);
  const submit = async () => {
    await page.locator('#vehicle-add').click();
    const record = await page.evaluate(() => window.saved);
    assert.ok(record, await page.locator('#vehicle-check').innerText());
    return record;
  };
  await choose('sourceType','keplerian');
  await field('semiMajorAxisKm').fill('12000');
  await field('eccentricity').fill('0.3');
  await choose('anomalyType','true');
  await field('anomaly').fill('135');
  await choose('propagator','j3');
  const kepler = await submit();
  assert.equal(kepler[16].definition.anomaly, 135);
  assert.equal(kepler[16].definition.anomalyType, 'true');
  assert.equal(kepler[16].propagator, 'j3');
  await page.evaluate(() => { window.edit(window.saved); delete window.saved; });
  assert.equal(await field('sourceType').inputValue(), 'keplerian');
  assert.equal(await field('semiMajorAxisKm').inputValue(), '12000');
  assert.equal(await field('anomaly').inputValue(), '135');
  await choose('sourceType','cartesian');
  await choose('frame','ECEF');
  const cart = await submit();
  assert.equal(cart[16].definition.frame, 'ECEF');
  for (let i = 3; i <= 8; i++) assert.ok(Math.abs(kepler[i] - cart[i]) < 1e-7);
  await page.evaluate(() => { window.edit(window.saved); delete window.saved; });
  assert.equal(await field('frame').inputValue(), 'ECEF');
  assert.deepEqual(await submit(), cart);
  await field('x').fill('0');
  await field('y').fill('0');
  await field('z').fill('0');
  assert.equal(await page.locator('#vehicle-check').getAttribute('data-state'), 'review');
  await choose('sourceType','circular');
  await page.getByRole('button', { name:'High ellipse' }).click();
  assert.equal(await field('sourceType').inputValue(), 'elliptical');
  assert.equal(await field('inclination').inputValue(), '63.4');
  assert.equal(await page.locator('#vehicle-check').getAttribute('data-state'), 'ready');
  await page.setViewportSize({ width:390, height:844 });
  for (const mode of ['circular','keplerian','cartesian','tle','ephemeris']) {
    await choose('sourceType',mode);
    assert.ok(await page.locator('#mission').evaluate(node => node.scrollWidth <= node.clientWidth + 1), mode);
  }
  assert.deepEqual(errors, []);
  console.log('Vehicle editor conversion, validation, edit, presets and phone layout passed.');
} finally {
  await browser.close();
}
