// Run with node tests/flight-trajectory.browser.mjs (local Chromium required).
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
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 800, height: 600 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text().slice(0, 1000)); });
  await page.route('**/app.mjs', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/api/weather*', route => route.fulfill({ json: { status: 'reference' } }));
  await page.route('**/api/lightning*', route => route.fulfill({ json: { events: [], serverTime: Date.now(), delay: 0, east: [], west: [] } }));
  await page.goto(app.url + '/');
  await page.evaluate(async () => {
    // app.mjs is stubbed here. Complete its startup overlay teardown so
    // real mouse events reach the canvas as they do on the live page.
    document.body.classList.remove('starting');
    const { createFlight } = await import('/flight.mjs');
    const epoch = Date.UTC(2026, 1, 28, 19);
    const record = ['3000000001', 'Test vehicle', epoch, 12, 0, 0, 0, 0, 0, 0, 0, 0, 'payload', '', 'LEO', [], {
      kind: 'ideal', frame: 'TEME', timeScale: 'UTC', model: 'auto',
      start: epoch - 60000, insertion: epoch, end: epoch + 60000, illustrative: true,
      samples: [[epoch - 60000, 6900, 0, 0, 0, 7, 0], [epoch, 7000, 0, 0, 0, 7, 0]],
    }];
    const project = window.project = { start: epoch - 120000, end: epoch + 120000, records: [record] };
    let clock = epoch - 90000;
    const viewer = window.viewer = await createFlight({
      timeNow: () => clock, isLive: () => false, scenarioWindow: () => project,
      selectionChanged() {}, onReport() {}, openLocation() {}, enterSky() {}, playbackRate: () => 0,
      setPlaybackRate(rate, at) { if (at != null) clock = at; viewer.clockChanged(); },
      limitPlayback() {}, loadRecord: async () => record, findObjects: async () => [],
      loadObjects: async ({ time, view }) => view.globe
        ? { time, heads: new Float32Array(), ids: new Uint32Array(), counts: [0,0,0,0,0,0] }
        : { time, heads: new Float32Array(), lines: new Float32Array() },
      showTrails: () => true, zoomChart() {}, wakeSky() {}, onError: message => console.error(message),
    });
    window.jump = offset => { clock = epoch + offset; viewer.clockChanged(); };
    window.el = id => document.getElementById(id);
    // A pending sky selection may have expired before model loading completes.
    await viewer.launch(record, { latitude: 0, longitude: 0 }, () => null, null, () => true);
  });
  const click = id => page.evaluate(key => el(key).click(), id);
  const wait = text => page.waitForFunction(value => viewer.inOrbit && el('globe-telemetry').textContent.includes(value), text);
  await wait('Outside trajectory');
  assert.deepEqual(await page.evaluate(() => [viewer.camera.view, el('globe-fly').hidden, el('trajectory-epoch').textContent]),
    ['globe', true, 'Go to start']);
  await click('trajectory-epoch');
  await wait('Illustrative departure');
  assert.equal(await page.evaluate(() => el('globe-fly').hidden), true);
  await click('insertion');
  await page.waitForFunction(() => !el('globe-fly').hidden);
  // Use the canvas input path, including pointer capture. A single vertical
  // stroke at this viewport is long enough to carry both views over the top.
  const dragOver = async () => {
    const before = await page.evaluate(() => viewer.camera.rotation);
    assert.equal(await page.evaluate(()=>document.elementFromPoint(400,220).id),'orbit-canvas');
    await page.mouse.move(400, 220);
    await page.mouse.down();
    await page.mouse.move(400, 575, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(q => {
      const rotation = viewer.camera.rotation;
      return Math.abs(rotation.reduce((sum,x,i) => sum+x*q[i],0)) < Math.SQRT1_2;
    }, before, { timeout: 5000 });
    return page.evaluate(() => viewer.camera.rotation);
  };
  await page.evaluate(() => viewer.restore(viewer.record, {
    view:'globe', yaw:0, pitch:0, zoom:0, band:0, inertial:false,
  }, 0));
  const inverted = await dragOver();
  assert.ok(Math.abs(await page.evaluate(() => viewer.camera.yaw)) > 3);
  await click('globe-fly');
  await page.waitForFunction(() => viewer.camera.view === 'ride');
  await dragOver();
  await click('orbit-reset');
  await page.waitForFunction(() => Math.abs(viewer.camera.rotation[3]) > .999999);
  await page.evaluate(() => jump(70000));
  await wait('Outside trajectory');
  const returned = await page.evaluate(() => viewer.camera.rotation);
  assert.ok(Math.abs(returned.reduce((sum,x,i) => sum+x*inverted[i],0)) > .999999);
  assert.deepEqual(await page.evaluate(() => [viewer.camera.view, viewer.record?.[0], el('trajectory-epoch').textContent]),
    ['globe', '3000000001', 'Go to end']);
  await page.evaluate(async () => {
    jump(0);
    await viewer.restore(viewer.record, { view: 'map', yaw: 0, pitch: 0, zoom: 0, band: 0 }, 0);
  });
  await page.waitForFunction(() => viewer.flat && !el('globe-fly').hidden);
  await click('globe-fly');
  await page.waitForFunction(() => viewer.camera.view === 'ride');
  await page.evaluate(() => jump(-25000));
  await wait('Illustrative departure');
  assert.equal(await page.evaluate(() => viewer.flat), true);
  await page.evaluate(() => { project.end = project.start + 40000; jump(-90000); });
  await wait('No trajectory');
  assert.equal(await page.evaluate(() => ['departure','insertion','trajectory-epoch','globe-fly','globe-fit','globe-center']
    .every(id => el(id).hidden)), true);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await app.close();
}
