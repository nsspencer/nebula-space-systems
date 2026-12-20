// Exercise the actual GLM ingestion path without contacting any providers.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { lightningDelta } from '../lightning.mjs';
import { start } from '../server.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));
const t = Date.UTC(2026, 11, 13, 19, 20, 20);
const packed = (v, scale) => ({ values: [v,v], unsigned: true, scale, offset: 0, fill: -1 });
function scans(latitude) {
  const sample = {
    start:t, lat:[latitude,0], lon:[-88,0], quality:[0,3],
    first:packed(0,.001), last:packed(120,.001), area:packed(420,1e6), energy:packed(230,1e-15),
  };
  return new Map([[t,sample]]);
}
const server = await start({ port:0, host:'127.0.0.1', offline:true });
let browser;
try {
  browser = await chromium.launch({executablePath});
  for (const local of [false,true]) {
    const page = await browser.newPage();
    const errors = [], workers = [], calls = [];
    page.on('pageerror', e=>errors.push(e.message));
    page.on('worker', w=>workers.push(new URL(w.url()).pathname));
    await page.route(server.url+'/', r=>r.fulfill({contentType:'text/html',
      body:'<!doctype html><script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script>'}));
    await page.route('**/api/lightning*', async r=>{
      const revision = new URL(r.request().url()).searchParams.get('revision');
      calls.push(revision);
      await r.fulfill({ json:{ serverTime:t+75100, delay:75000, ...lightningDelta(scans(20), scans(20.01), revision) } });
    });
    await page.goto(server.url+'/');
    const result = await page.evaluate(async local=>{
      if(local) window.Worker=undefined;
      const [{createLightningLayer},THREE]=await Promise.all([import('/orbit-lightning.mjs'),import('three')]);
      const scene=new THREE.Scene(), layer=createLightningLayer(scene), sun=new THREE.Vector3(1,0,0);
      const update=()=>layer.update(sun,{fov:60},800,1,performance.now());
      update();
      const limit=performance.now()+8000;
      while(layer.active.rows.length===0 && performance.now()<limit) await new Promise(r=>setTimeout(r,20));
      update();
      const sprite=scene.children[0];
      return {status:layer.status.state,rows:layer.active.rows,visible:sprite.visible,
        vertices:sprite.geometry.getAttribute('position')?.count,draws:sprite.geometry.drawRange.count};
    },local);
    assert.deepEqual(errors,[]);
    assert.deepEqual(workers,local?[]:['/lightning-feed.mjs']);
    assert.deepEqual(calls,['']);
    assert.deepEqual(result,{status:'live',rows:[[t,20,-88,120,420,230]],visible:true,vertices:4,draws:6});
    await page.close();
  }
  console.log('Browser GLM worker and in-page fallback both processed two raw scans into one visible flash.');
} finally {await browser?.close(); await server.close();}
