// Real HTTP cache and cross-origin decoding. Playwright routing disables
// Chromium's cache, so use a separate local origin as the imagery provider.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { start } from '../server.mjs';
import { guardGraphics } from './guard-graphics.mjs';
import { launchOptions } from './live-navigation-fixture.mjs';

guardGraphics(import.meta.url);
const image = (size, color) => sharp({create:{width:size,height:size,channels:3,background:color}});
const day = await image(512,'#3f8193').jpeg().toBuffer();
const land = await image(256,'#bd7851').jpeg().toBuffer();
const lights = await image(512,'#eeeedd').png().toBuffer();
const counts = new Map();
const provider = createServer((req, res) => {
  counts.set(req.url, 1 + (counts.get(req.url) || 0));
  const png = req.url.endsWith('.png');
  res.writeHead(200, {
    'Access-Control-Allow-Origin':'*', 'Content-Type':png ? 'image/png' : 'image/jpeg',
    'Cache-Control':png ? 'no-store' : 'public, max-age=86400',
  });
  res.end(png ? lights : req.url.includes('s2cloudless') ? land : day);
});
const cache = '.orbital-cache/test-earth-tiles';
await mkdir(cache+'/earth-tiles',{recursive:true});
await writeFile(cache+'/earth-tiles/day-4-0-1.jpg',day);
await writeFile(cache+'/earth-tiles/night-4-0-1.png',lights);
await writeFile(cache+'/earth-tiles/s2-wgs84-8-72-144.jpg',land);
const app = await start({port:0,offline:true,preloadCatalog:false,host:'127.0.0.1',imagery:'direct',cache});
let browser;
try {
  assert.equal((await (await fetch(app.url+'/api/config')).json()).imagery,'proxy');
  provider.listen(0,'127.0.0.1');
  await once(provider,'listening');
  const origin = 'http://127.0.0.1:'+provider.address().port;
  browser = await chromium.launch(launchOptions);
  const page = await browser.newPage({viewport:{width:640,height:360}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (process.env.ORBIT_TEST_LIVE_TILES === '1') {
    await page.goto(app.url+'/orbit-imagery.mjs');
    const session = await page.context().newCDPSession(page);
    await session.send('Network.enable');
    const cached = new Set();
    session.on('Network.requestServedFromCache', event => cached.add(event.requestId));
    session.on('Network.responseReceived', event => {
      if (event.response.fromDiskCache) cached.add(event.requestId);
    });
    const timings = await page.evaluate(async () => {
      const {loadTile} = await import('/earth-tiles.mjs');
      const rows = [];
      for (const key of ['surface/8/72/144','day/4/5/5','night/4/5/5','cloud/6/12/22']) {
        const sample = {key};
        for (const pass of ['cold','repeat']) {
          const start = performance.now();
          const blob = await loadTile(key,new AbortController().signal);
          sample[pass] = Math.round(performance.now()-start);
          const bitmap = await createImageBitmap(blob,{premultiplyAlpha:'none'});
          const expected = key.startsWith('surface') ? 256 : 512;
          if (bitmap.width !== expected || bitmap.height !== expected) throw Error('Unexpected grid for '+key);
          bitmap.close();
          sample.bytes = blob.size;
          if (key.startsWith('night') || key.startsWith('cloud')) break;
        }
        rows.push(sample);
      }
      return rows;
    });
    console.log('Live direct requests (ms)',timings,'cache hits',cached.size);
    await session.detach();
  }
  await page.addInitScript(base => {
    const native = window.fetch.bind(window);
    window.requests = [];
    window.fetch = (input, settings) => {
      const url = new URL(input, location.href);
      window.requests.push(url.href);
      if (['gibs.earthdata.nasa.gov','tiles.maps.eox.at'].includes(url.hostname)) {
        return native(base + url.pathname, settings);
      }
      return native(input, settings);
    };
  }, origin);
  // Two separate documents retain only the normal HTTP cache.
  for (let i = 0; i < 2; i++) {
    await page.goto(app.url+'/orbit-imagery.mjs?visit='+i);
    const color = await page.evaluate(async () => {
      const {loadTile, tileImage} = await import('/earth-tiles.mjs');
      const signal = new AbortController().signal;
      const blob = await loadTile('day/4/0/1',signal);
      const img = await tileImage(blob);
      const bitmap = await createImageBitmap(blob, {premultiplyAlpha:'none'});
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img,0,0);
      const before = canvas.toDataURL();
      ctx.drawImage(bitmap,0,0);
      bitmap.close();
      if (before !== canvas.toDataURL()) throw Error('Canvas and bitmap pixels differ');
      await loadTile('night/4/0/1',signal);
      return Array.from(ctx.getImageData(0,0,1,1).data);
    });
    assert.ok(Math.abs(color[1]-129)<3 && color[3]===255);
  }
  assert.deepEqual([...counts.values()],[1,2], 'reuse cacheable imagery and honor no-store');
  const result = await page.evaluate(async () => {
    const imports = document.createElement('script');
    imports.type = 'importmap';
    imports.textContent = JSON.stringify({imports:{three:'/vendor/three/three.module.js'}});
    document.head.append(imports);
    const THREE = await import('three');
    const {configureTiles} = await import('/earth-tiles.mjs');
    configureTiles('direct');
    const {createTerrain,readTileStream} = await import('/orbit-terrain.mjs');
    const {loadTile} = await import('/earth-tiles.mjs');
    const keys = ['day/4/0/1','night/4/0/1','surface/8/72/144'];
    const saved = [];
    const offline = await fetch('/orbit-tiles/stream?'+new URLSearchParams(keys.map(key=>['tile',key])));
    await readTileStream(offline.body,keys.length,(i,blob)=>{ saved[i]=blob; });
    async function pixels(blob) {
      const bitmap = await createImageBitmap(blob,{premultiplyAlpha:'none'});
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap,0,0);
      bitmap.close();
      return canvas.toDataURL();
    }
    for (const [i,key] of keys.entries()) {
      const live = await loadTile(key,new AbortController().signal);
      if (await pixels(live) !== await pixels(saved[i])) throw Error('Proxy parity failed for '+key);
    }
    window.requests.length = 0;
    const {createMapSurface} = await import('/map-surface.mjs');
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 128;
    const mask = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({antialias:false});
    const earth = createTerrain(renderer,true,mask,null,true);
    earth.setWeather({});
    const sizes = new Set();
    const copy = renderer.copyTextureToTexture.bind(renderer);
    renderer.copyTextureToTexture = (...args) => {
      sizes.add(args[0].image.width);
      copy(...args);
    };
    const wait = () => new Promise(resolve => setTimeout(resolve,25));
    const sun = new THREE.Vector3(1,0,0);
    const camera = new THREE.PerspectiveCamera(50,1.6,0.0001,100);
    camera.position.set(1.035,0,0);
    camera.lookAt(0,0,0);
    camera.updateMatrixWorld();
    for (let i=0; i<80 && sizes.size<2; i++) {
      earth.update(camera,720,sun,performance.now(),true,null,0,false,1.035);
      await wait();
    }
    earth.update(camera,720,sun,performance.now(),false);
    const globe = [...sizes];
    sizes.clear();
    const view = {width:8192,w:256,h:128,left:-4100,top:-2070};
    const at = performance.now();
    for (let i=0; i<60 && !sizes.size; i++) {
      earth.updateMap(view,1,sun,at,false,4096);
      await wait();
    }
    const map = [...sizes];
    // The pan ends inside column 10. Only a forecast reaches column 11.
    view.left -= 110;
    earth.updateMap(view,1,sun,at+100,false,4096);
    await wait();
    const predicted = window.requests.some(url=>url.endsWith('/500m/4/5/11.jpg'));
    const follow = createMapSurface({terrain:mask});
    const draw = () => follow.draw(canvas.getContext('2d'),view,{sun},Date.now(),{night:false});
    draw();
    for (let i=0; i<60 && !follow.dirty; i++) await wait();
    const loaded = follow.dirty;
    draw();
    const exported = canvas.toDataURL().length;
    follow.release();
    const glError = renderer.getContext().getError();
    renderer.dispose();
    return {globe,map,predicted,loaded,exported,glError,proxy:window.requests.some(url=>url.includes('/orbit-tiles/'))};
  });
  console.log('Browser cache, native uploads and canvas export',result);
  assert.deepEqual(result.globe.sort(),[256,512]);
  assert.deepEqual(result.map,[512]);
  assert.equal(result.predicted,true);
  assert.ok(result.loaded && result.exported>100);
  assert.equal(result.proxy,false);
  assert.equal(result.glError,0);
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();
  provider.close();
  await app.close();
}
