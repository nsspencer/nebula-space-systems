// Optional interaction test. Run with node tests/region-map.browser.mjs.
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
  const page = await browser.newPage({ viewport: { width: 680, height: 350 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(app.url + '/', route => route.fulfill({ contentType: 'text/html', body: `
    <link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css">
    <style>body { margin:0 } canvas { position:absolute; inset:0; width:100%; height:100% }</style>
    <canvas hidden></canvas>` }));
  await page.goto(app.url + '/');
  await page.evaluate(async () => {
    const { createRegionMap } = await import('/region-map.mjs');
    const canvas = document.querySelector('canvas');
    window.chart = createRegionMap(canvas, entry => window.current = entry.label);
    window.cells = Array.from({ length: 60 }, (_, i) => {
      const west = i % 10 * 5 - 125, south = Math.floor(i / 10) * 5 + 25;
      return { west, south, north: south + 5, east: west + 5, longitude: west + 2.5, latitude: south + 2.5,
        label: (south + 2.5) + '°, ' + (west + 2.5) + '°', coveragePct: i === 0 ? null : Math.hypot(i % 10 - 5, i / 10 - 3),
        deltaPct: i % 10 - 5 };
    });
    window.chart.draw({ cells: window.cells, targets: [{ label: 'Center', latitude: 40, longitude: -100, coveragePct: 0 }],
      polygon: [[-125, 25], [-75, 25], [-75, 55], [-125, 55]], metric: 'coveragePct' });
    canvas.hidden = false;
  });
  await page.waitForFunction(() => document.querySelector('canvas').width === innerWidth);
  await page.mouse.click(340, 154);
  assert.equal(await page.evaluate(() => window.current), 'Center');
  await page.mouse.move(392, 190);
  if (process.env.REGION_PREVIEW) await page.screenshot({ path: process.env.REGION_PREVIEW + '-desktop.png' });
  await page.mouse.click(392, 190);
  const sample = await page.evaluate(() => window.current);
  assert.ok(sample && sample !== 'Center');
  await page.mouse.wheel(0, -170);
  await page.mouse.click(392, 190);
  assert.equal(await page.evaluate(() => window.current), sample);
  await page.setViewportSize({ width: 330, height: 250 });
  await page.waitForFunction(() => document.querySelector('canvas').width === innerWidth);
  await page.evaluate(() => window.chart.draw({ cells: window.cells, metric: 'deltaPct' }));
  await page.touchscreen.tap(222, 95);
  assert.notEqual(await page.evaluate(() => window.current), sample);
  if (process.env.REGION_PREVIEW) await page.screenshot({ path: process.env.REGION_PREVIEW + '-mobile.png' });
  await page.evaluate(() => window.chart.draw({
    targets: [{ latitude: 0, longitude: 179, label: 'West', longestGapMs: 300000 },
      { latitude: 0, longitude: -179, label: 'East', longestGapMs: 900000 }], metric: 'longestGapMs' }));
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await page.touchscreen.tap(43, 104);
  assert.equal(await page.evaluate(() => window.current), 'West');
  await page.touchscreen.tap(287, 104);
  assert.equal(await page.evaluate(() => window.current), 'East');
  await page.evaluate(() => window.chart.destroy());
  await page.touchscreen.tap(43, 104);
  assert.equal(await page.evaluate(() => window.current), 'East');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await app.close();
}
