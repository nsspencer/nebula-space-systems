// Capture deterministic GPU frames at a fixed epoch, with no changing feeds.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';

guardGraphics(import.meta.url);
const app=await start({port:0,offline:true,host:'127.0.0.1',preloadCatalog:false});
let browser;
try {
  browser=await chromium.launch(launchOptions);
  const page=await browser.newPage({viewport:{width:520,height:360}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.text().includes('Shader Error'))errors.push(e.text().slice(0,500))});
  await page.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!==app.url)return r.abort();
    if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:`
      <link rel="icon" href="data:,">
      <script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script>
      <style>body { margin:0 } canvas { width:100vw;height:100vh }</style><canvas id="orbit-canvas"></canvas>`});
    if(u.pathname.startsWith('/api/weather'))return r.fulfill({json:{status:'reference'}});
    if(u.pathname.startsWith('/api/lightning'))return r.fulfill({json:{events:[],serverTime:Date.now(),delay:0,east:[],west:[]}});
    if(u.pathname.startsWith('/api/'))return r.abort();
    return r.continue();
  });
  await page.goto(app.url+'/?earthMemory=compact');
  await page.evaluate(async()=>{
    const {createOrbitScene}=await import('/orbit-scene.mjs');
    const {orbitControl,globeRotation}=await import('/orbit-camera.mjs');
    const canvas=document.getElementById('orbit-canvas');
    const scene=await createOrbitScene(canvas);
    scene.begin(true);
    const orbit=orbitControl();
    window.draw=([yaw,pitch,zoom])=>{
      orbit.aim(globeRotation(yaw,pitch),true);
      const controls={yaw,pitch,zoom,targetZoom:zoom,inertial:false,orbit:orbit.current,
        sidereal:0,band:0,instruments:false,layers:{track:false}};
      scene.render({latitude:0,longitude:0},Date.UTC(2026,11,15,7),'orbit',1,controls,2000,false,16,false);
      return canvas.toDataURL();
    };
    window.draw([0,0,0]);
    if(canvas.dataset.earthQuality!=='preview')throw Error('Expected a preview before the first detail swap');
    await scene.fullQuality();
  });
  for(const [i,pose] of [[0,0,0],[1.4,.34,-1.6],[-1.9,-.25,-1.6]].entries()){
    const png=Buffer.from((await page.evaluate(pose=>window.draw(pose),pose)).split(',')[1],'base64');
    assert.equal(await page.locator('canvas').getAttribute('data-earth-quality'),'full');
    const file='.orbital-cache/earth-quality-'+i+'.png';
    console.log(i,png.length);
    assert.ok(png.length>15000,'Expected a shaded Earth');
    if(process.env.EARTH_SNAPSHOT==='save')await writeFile(file,png);
    if(process.env.EARTH_SNAPSHOT==='compare'){
      const result=await page.evaluate(async images=>{
        const pixels=await Promise.all(images.map(async encoded=>{
          const img=new Image();
          img.src='data:image/png;base64,'+encoded;
          await img.decode();
          const ctx=new OffscreenCanvas(img.width,img.height).getContext('2d');
          ctx.drawImage(img,0,0);
          return ctx.getImageData(0,0,img.width,img.height).data;
        }));
        let max=0,sum=0,changed=0,large=0;
        for(let i=0;i<pixels[0].length;i+=4){
          let diff=0;
          for(let c=i;c<i+3;c++){
            const d=Math.abs(pixels[0][c]-pixels[1][c]);
            diff=Math.max(diff,d);
            sum+=d;
          }
          max=Math.max(max,diff);
          if(diff)changed++;
          if(diff>2)large++;
        }
        return {max,mean:sum*4/(3*pixels[0].length),changed,large};
      },[png.toString('base64'),(await readFile(file)).toString('base64')]);
      console.log(result);
      if(result.mean>0.05||result.large>100)process.exitCode=1;
    }
  }
  assert.deepEqual(errors,[]);
} finally {await browser?.close();await app.close()}
