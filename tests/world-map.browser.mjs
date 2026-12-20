// Optional offline WebGL and gesture test. Run with node tests/world-map.browser.mjs.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 768 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text().slice(0, 1000)); });
  await page.route(app.url + '/', route => route.fulfill({ contentType: 'text/html', body: `
    <link rel="icon" href="data:,">
    <script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script>
    <style>body { margin:0 } #host { position:absolute; inset:0 } #orbit-canvas { width:100%; height:100% }</style>
    <div id="host"><canvas id="orbit-canvas"></canvas></div>` }));
  await page.route('**/api/weather*', route => route.fulfill({ json: { status: 'reference' } }));
  await page.route('**/api/lightning*', route => route.fulfill({ json: { events: [], serverTime: Date.now(), delay: 0, east: [], west: [] } }));
  await page.route('**/api/catalog', route => route.fulfill({ json: { sources: [], version: 12, elements: [
    ['90001', 'Live sample', Date.UTC(2026, 1, 28, 19), 15.2, .002, 50, 40, 0, 0, 0, 0, 0],
  ] } }));
  const requested = [];
  const tile = await sharp({ create: { width: 512, height: 512, channels: 3, background: '#00ff00' } }).png().toBuffer();
  await page.route('**/orbit-tiles/stream?*', route => {
    const keys = new URL(route.request().url()).searchParams.getAll('tile');
    requested.push(...keys);
    const body = Buffer.concat(keys.flatMap((_, i) => {
      const header = Buffer.alloc(5);
      header[0] = i;
      header.writeUInt32BE(tile.length, 1);
      return [header, tile];
    }));
    return route.fulfill({ contentType: 'application/octet-stream', body });
  });
  await page.goto(app.url + '/');
  const state = await page.evaluate(async () => {
    const { createOrbitScene } = await import('/orbit-scene.mjs');
    const { createWorldMap } = await import('/world-map.mjs');
    const { prepareCatalog } = await import('/astro.mjs');
    const { orbitalSnapshot } = await import('/orbit-catalog.mjs');
    const satellite = await import('/assets/satellite.mjs');
    const scene = window.testScene = await createOrbitScene(document.getElementById('orbit-canvas'));
    scene.begin(true);
    const time = Date.UTC(2026, 1, 28, 19);
    const row = ['90001', 'Sample', time, 15.5, 0.0001, 51.6, 40, 0, 0, 0, 0, 0];
    scene.setRecord(row);
    scene.setObjects(orbitalSnapshot(prepareCatalog([row], satellite), time, null, { globe: true }, true, satellite));
    const map = window.map = createWorldMap({ scene, satellite, host: document.getElementById('host'),
      select: id => window.selected = id, locate: point => window.locationPicked = point });
    map.show(true);
    const controls = { band: 0, instruments: true, selected: true, coverageElevation: null };
    const paint = window.paint = () => map.render({ latitude: 0, longitude: 0 }, time, controls, performance.now(), true);
    const { mark, count } = paint();
    const overlay = document.getElementById('world-map').getContext('2d');
    function coveragePixels() {
      const values = overlay.getImageData(0, 0, 1280, 768).data;
      let cyan = 0;
      for (let i = 0; i < values.length; i += 4) {
        if (values[i + 1] - values[i] > 80 && values[i + 3] > 100) cyan++;
      }
      return cyan;
    }
    const baseline = coveragePixels();
    controls.coverageElevation = 0;
    paint();
    const footprint = coveragePixels() - baseline;
    controls.coverageElevation = 10;
    const gl = document.getElementById('orbit-canvas').getContext('webgl2');
    function markerPixel() {
      const pixels = new Uint8Array(6 * 6 * 4);
      gl.readPixels(Math.floor(mark.x) - 3, Math.floor(768 - mark.y) - 3, 6, 6, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    }
    const withObject = markerPixel();
    map.setLayer('satellites', false);
    paint();
    const markerDrawn = markerPixel().some((value, i) => value !== withObject[i]);
    map.setLayer('satellites', true);
    paint();
    function sample() {
      const data = new Uint8Array(1280 * 768 * 4);
      gl.readPixels(0, 0, 1280, 768, gl.RGBA, gl.UNSIGNED_BYTE, data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 100) sum += data[i];
      return sum;
    }
    const lit = sample();
    map.setLayer('night', false);
    paint();
    const bright = sample();
    map.setLayer('clouds', false);
    paint();
    const clear = sample();
    map.setLayer('clouds', true);
    map.setLayer('night', true);
    paint();
    return { lit, bright, clear, count, mark, markerDrawn, footprint };
  });
  assert.deepEqual(errors, []);
  assert.equal(state.count, 1);
  assert.ok(state.footprint > 100, 'A 0° elevation mask draws the cyan horizon footprint.');
  assert.ok(state.markerDrawn, 'The shader and map picker agree on the subpoint.');
  assert.ok(state.lit > 0 && state.bright > state.lit && state.bright > state.clear);
  await page.mouse.click(state.mark.x, state.mark.y);
  assert.equal(await page.evaluate(() => window.selected), '90001');
  await page.evaluate(() => window.map.pickLocation(true));
  await page.mouse.click(640, 384);
  assert.deepEqual(await page.evaluate(() => window.locationPicked), { latitude: 0, longitude: 0 });
  await page.mouse.wheel(0, -450);
  await page.waitForFunction(() => window.map.project({ latitude: 0, longitude: 45 }).x > 810);
  const after = await page.evaluate(() => {
    window.map.show(false);
    window.map.show(true);
    window.map.reset();
    return window.paint().mark;
  });
  assert.deepEqual(after, state.mark);
  assert.deepEqual(errors, []);
  assert.equal(requested.length, 0, 'The global view needs only the resident overview textures.');
  if (process.env.WORLD_MAP_PREVIEW) await page.screenshot({ path: process.env.WORLD_MAP_PREVIEW });
  await page.evaluate(() => {
    window.map.setLayer('clouds', false);
    window.map.setLayer('night', false);
    window.map.center({ latitude: 31, longitude: 179.9 }, 50);
  });
  await page.waitForFunction(() => {
    window.paint();
    const gl = document.getElementById('orbit-canvas').getContext('webgl2');
    const data = new Uint8Array(4);
    gl.readPixels(640, 384, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return data[1] - data[0] > 140;
  }, undefined, { timeout: 5000 });
  assert.ok(requested.length < 30 && requested.every(key => key.startsWith('day/7/')));
  assert.ok(requested.some(k => k.endsWith('/0')) && requested.some(k => k.endsWith('/159')));
  assert.deepEqual(errors, []);
  const overlay = await page.evaluate(async () => {
    const worker = new Worker('/worker.mjs', { type: 'module' });
    function talk(type, args = {}) {
      return new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data.result);
        worker.onerror = reject;
        worker.postMessage({ id: 1, type, ...args });
      });
    }
    const time = Date.UTC(2026, 1, 28, 19);
    const saved = ['90001', 'Pinned', time, 15.5, .001, 52, 10, 2, 4, 0, 0, 0, 'payload', '', 'LEO', []];
    const demo = ['3000000007', 'Demo', time, 12, 0, 10, 40, 0, 0, 0, 0, 0, 'payload', '', 'LEO', ['Project'],
      { kind: 'ideal', color: '#eae433' }];
    const scenario = await talk('scenario', { records: [demo, saved] });
    const find = await talk('globe-find', { query: 'demo' });
    await talk('catalog');
    const args = { satelliteId: '90001' };
    const pinned = await talk('ride-elements', args);
    const source = await talk('live-elements', args);
    const scene = window.testScene;
    scene.setCustomRecords([demo, saved]);
    scene.setRecord(demo);
    const snapshot = await talk('orbit-frame', { time, view: scene.view(), trails: true });
    scene.setObjects(snapshot);
    window.map.reset();
    const { mark, count } = window.paint();
    const picked = scene.pickMap({ width: 1280, w: 1280, h: 768, left: 0, top: 64 }, mark.x, mark.y, 1);
    const gl = document.getElementById('orbit-canvas').getContext('webgl2');
    const pixels = new Uint8Array(6 * 6 * 4);
    gl.readPixels(Math.floor(mark.x) - 3, Math.floor(768 - mark.y) - 3, 6, 6, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const colored = pixels.some((value, i) => i % 4 === 0 && value > 170 && pixels[i + 1] > 170 && pixels[i + 2] < 125);
    const reset = await talk('scenario', { records: [] });
    worker.terminate();
    return [scenario.total, find[0].id, pinned[1], source[1], snapshot.ids.length, count, picked, colored, reset.total];
  });
  assert.deepEqual(overlay, [2, '3000000007', 'Pinned', 'Live sample', 1, 2, '3000000007', true, 1]);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await app.close();
}
