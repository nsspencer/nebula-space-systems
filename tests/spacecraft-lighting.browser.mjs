// Check the actual vehicle render pass, including a powered-off Sun in Earth's shadow.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { start } from '../server.mjs';
import { guardGraphics } from './guard-graphics.mjs';
import { launchOptions } from './live-navigation-fixture.mjs';

guardGraphics(import.meta.url);
const dir = process.env.ORBITAL_TEST_OUTPUT || '.orbital-cache/spacecraft-lighting';
await mkdir(dir, {recursive:true});
const app = await start({port:0, host:'127.0.0.1', offline:true, preloadCatalog:false});
let browser;
try {
  browser = await chromium.launch(launchOptions);
  const page = await browser.newPage({viewport:{width:900,height:540}, reducedMotion:'reduce'});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (/shader error|webglprogram/i.test(m.text())) errors.push(m.text()); });
  await page.route('**/lighting-check*', r => r.fulfill({contentType:'text/html',body:`
    <script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script>
    <style>body{margin:0}canvas{width:100vw;height:100vh;display:block}</style><canvas></canvas>`}));
  await page.route('**/api/weather*', r => r.fulfill({json:{status:'reference'}}));
  await page.route('**/api/lightning*', r => r.fulfill({json:{events:[],serverTime:Date.now(),delay:0,east:[],west:[]}}));
  await page.route('**/orbit-tiles/**', r => r.fulfill({status:404}));
  await page.goto(app.url + '/lighting-check?earthMemory=compact');
  await page.evaluate(async () => {
    const THREE = await import('three');
    const {createOrbitScene} = await import('/orbit-scene.mjs');
    const scene = await createOrbitScene(document.querySelector('canvas'));
    const epoch = Date.parse('2026-12-01T10:20:48.006Z');
    const row = ['46','GRAB-1',epoch,14.55069864,.0193009,66.6864,132.1942,169.8297,190.6811,.00014108,.00000663,0];
    scene.setRecord(row);
    await scene.prepareModel(row);
    window.swapModel = async () => scene.prepareModel(['20580','HST',...row.slice(2)]);
    let pass;
    const original = THREE.Scene.prototype.onBeforeRender;
    THREE.Scene.prototype.onBeforeRender = function (...args) {
      const lights = this.children.filter(o => o.isLight && !o.isHemisphereLight && !o.isAmbientLight);
      if (this.children.some(o => o.userData.arrays)) {
        pass = {direct:lights.map(o => o.intensity), environment:!!this.environment};
      }
      return original.apply(this,args);
    };
    window.paint = async (minutes,yaw) => {
      scene.begin(false);
      const time = epoch + 8*86400000 + minutes*60000;
      const controls = {yaw,pitch:0,zoom:-.32,manual:true,instruments:false,capturing:true};
      pass = null;
      for (let i=0;i<3;i++) {
        scene.render({latitude:0,longitude:0},time,'orbit',1,controls,performance.now(),false);
        await new Promise(requestAnimationFrame);
      }
      return pass;
    };
  });
  const results = {};
  // Sample the same catalog orbit from two angles in sunlight and eclipse,
  // then switch the mesh without changing the trajectory.
  for (const [name,m,yaw] of [
    ['day',14,0], ['side',14,1.5], ['night',64,0], ['dark',64,-1.4],
    ['penumbra',4757/60,0], ['dawn',83,0], ['hubble',14,0], ['hubble-night',64,0],
  ]) {
    if (name === 'hubble') await page.evaluate(() => window.swapModel());
    results[name] = await page.evaluate(([m,yaw]) => window.paint(m,yaw),[m,yaw]);
    const frame = await page.screenshot({path:dir+'/'+name+'.png'});
    if (name === 'night' || name === 'dark') {
      // Centered inside the polished sphere at this zoom. Check for white-hot
      // pixels even if a future shader introduces them without a scene light.
      const rgb = await sharp(frame).extract({left:405,top:225,width:90,height:90})
        .removeAlpha().raw().toBuffer();
      let brightest = 0;
      for (let i=0;i<rgb.length;i+=3) {
        brightest = Math.max(brightest, Math.min(rgb[i],rgb[i+1],rgb[i+2]));
      }
      assert.ok(brightest < 175, 'Unexpected eclipse glint at yaw '+yaw);
    }
  }
  assert.deepEqual(errors, []);
  for (const result of Object.values(results)) {
    assert.ok(result, 'Expected the spacecraft pass to render');
    assert.equal(result.direct.length,1);
    assert.equal(result.environment,false);
  }
  assert.ok(results.day.direct[0] > 0);
  assert.deepEqual(results.side,results.day);
  assert.equal(results.night.direct[0],0);
  assert.deepEqual(results.dark,results.night);
  const fraction = results.penumbra.direct[0] / results.day.direct[0];
  assert.ok(fraction > .45 && fraction < .50, 'Partial solar disk at egress');
  assert.ok(results.dawn.direct[0] > 0);
  assert.deepEqual(results.hubble, results.day);
  assert.deepEqual(results['hubble-night'], results.night);
  console.log('GRAB-1 and Hubble on the same test orbit', results);
} finally {
  await browser?.close();
  await app.close();
}
