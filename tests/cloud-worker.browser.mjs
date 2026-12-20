// Optional offline browser test, including the previous native grid when a
// pre-migration cache is available. No upstream weather requests are made.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { start } from '../server.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(p => p && existsSync(p));
const cache = process.env.CATALOG_CACHE || '.orbital-cache';
const previous = JSON.parse(await readFile(join(cache,'weather','current.json'),'utf8').catch(()=>'{}')).large;
const app=await start({port:0,offline:true,host:'127.0.0.1',cache});
let browser;
try {
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage();
  await page.goto(app.url+'/weather-tracker.mjs');
  const output=await page.evaluate(async()=>{
    let meta;
    for (let i=0;i<80;i++) {
      meta=await (await fetch('/api/weather?quality=large')).json();
      if (!meta.refreshing) break;
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    if ('motion' in meta) throw Error('Motion inference still supplied by host');
    if (!meta.tracking) return null;
    const worker=new Worker('/weather-tracker.mjs',{type:'module'});
    let rasterSize=0;
    const run=requestImage=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Timed out loading the motion field')),45000);
      worker.onmessage=e=>{
        const r=e.data.raster;
        if(r){
          if(!requestImage || r.width!==7200 || r.height!==3600 || r.thumbnail.length!==360*180*4 ||
              r.coverage.length!==r.width*r.height || !r.coverage.some(v=>v>25)){
            return reject(Error('Invalid or redundant client raster'));
          }
          rasterSize=r.coverage.length;
          return;
        }
        clearTimeout(timer);resolve(e.data);
      };
      worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
      worker.postMessage({...meta.tracking,requestImage});
    });
    try {
      const start=performance.now(),first=await run(true),cold=performance.now()-start;
      if (first.missing || (meta.native&&!rasterSize)) throw Error('Incomplete cloud estimate');
      if (!meta.tracking.pairs.some(p=>p.prior)) {
        if (first.grid||first.motion) throw Error('Motion inferred without a prior observation');
        return {rasterSize,cold,observations:meta.observations,size:0};
      }
      if (!first.grid) throw Error('Missing motion field');
      const warm=performance.now(),second=await run(false);
      const repeated=performance.now()-warm;
      if(!second.grid.every((v,i)=>v===first.grid[i])) throw Error('Field changed on a repeated observation');
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',first.grid));
      return {cold,repeated,rasterSize,observations:meta.observations,tracked:first.motion.from,
        hash:Array.from(hash,v=>v.toString(16).padStart(2,'0')).join('').slice(0,24),size:first.grid.length};
    } finally {worker.terminate();}
  });
  if(!output)console.log('No saved cloud pair. Run after the live feed has collected two scans.');
  else{
    assert.ok(output.size===360*180*4||output.size===0&&output.rasterSize===7200*3600);
    if(previous?.motion && JSON.stringify(previous.observations)===JSON.stringify(output.observations)) {
      assert.deepEqual(output.tracked,previous.motion.from);
      assert.equal(output.hash,previous.motion.revision);
      console.log('Browser grid is byte-identical to the archived server field.');
    }
    console.log(output);
    // Exercise the mobile texture path, including imagery before
    // tracking, the shared 2D/3D texture, and observation-only mode.
    await page.route(app.url+'/', route=>route.fulfill({contentType:'text/html',
      body:'<script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script><canvas></canvas>'}));
    await page.goto(app.url+'/');
    const renderer=await page.evaluate(async hasMotion=>{
      const THREE=await import('three');
      const {loadEarth}=await import('/orbit-earth.mjs');
      const gl=new THREE.WebGLRenderer({canvas:document.querySelector('canvas')});
      const sun=new THREE.Vector3(1,0,0);
      const earth=await loadEarth(new THREE.Scene(),gl,true,()=>sun);
      const update=()=>earth.updateWeather(sun,performance.now(),0);
      let sawImage=false;
      const deadline=performance.now()+45000;
      while(!(hasMotion?earth.weather.motion:earth.weather.revision)&&performance.now()<deadline){
        update();
        sawImage||=Boolean(earth.weather.revision&&!earth.weather.motion);
        await new Promise(resolve=>setTimeout(resolve,25));
      }
      update();
      sawImage||=Boolean(earth.weather.revision&&!earth.weather.motion);
      const shared=earth.mapAssets.flow;
      const same=shared===earth.mapAssets.uniforms.cloudFlow.value.image.data;
      earth.setCloudMode('observed');update();
      const observed=earth.mapAssets.flow===null;
      earth.setCloudMode('estimate');update();
      const resumed=earth.mapAssets.flow===shared;
      gl.dispose();
      if(!hasMotion)return {sawImage,observed,flow:!!shared};
      return {sawImage,same,observed,resumed,bytes:shared?.length};
    },!!output.size);
    if(!output.size){
      assert.deepEqual(renderer,{sawImage:true,observed:true,flow:false});
      console.log('Mobile view shows new measurements without inventing unobserved motion.');
    }else{
      assert.deepEqual(renderer,{sawImage:true,same:true,observed:true,resumed:true,bytes:output.size});
      console.log('Mobile raster loaded before inference. Shared map/globe texture and mode switches passed.');
    }
  }
} finally { await browser?.close(); await app.close(); }
