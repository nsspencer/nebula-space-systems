// Optional WebGL regression test. Run with node tests/cloud-shadows.browser.mjs.
// Exercises the production shader with a narrow synthetic bank of cloud.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(path=>path && existsSync(path));
const app = await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try {
  // A timed cloud key is encoded inside the URL of the batch itself.
  // The offline server should parse it and return a missing-page frame.
  const scan=new Date(Math.floor(Date.now()/600000)*600000).toISOString().replace('.000','');
  const key='cloud/6/20/19?observed='+encodeURIComponent(scan);
  const response=await fetch(app.url+'/orbit-tiles/stream?'+new URLSearchParams({tile:key}));
  assert.equal(response.status,200);
  assert.equal((await response.arrayBuffer()).byteLength,5);
  const invalid=await fetch(app.url+'/orbit-tiles/stream?tile=surface/4/0/0');
  assert.equal(invalid.status,400);
  for (const [tile,status] of [['surface/13/8191/16383',200],['surface/13/8192/0',400],
    ['surface/13/0/16384',400],['surface/14/0/0',400],['day/13/0/0',400]]) {
    const response=await fetch(app.url+'/orbit-tiles/stream?tile='+tile);
    assert.equal(response.status,status,tile);
    await response.arrayBuffer();
  }
  browser = await chromium.launch({executablePath});
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.type()==='error') errors.push(e.text().slice(0,500));});
  await page.route(app.url+'/', route=>route.fulfill({contentType:'text/html',
    body:'<link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"/vendor/three/three.module.js"}}</script>'}));
  await page.goto(app.url+'/');
  // A north-up map and its south-first GPU inputs must agree with and
  // without worker support. Exercise a final strip shorter than 96 rows.
  const orientations = await page.evaluate(async () => {
    const {loadRaster}=await import('/orbit-raster.mjs');
    const {createMapSurface}=await import('/map-surface.mjs');
    const canvas=document.createElement('canvas');
    canvas.width=400;
    canvas.height=200;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='red';
    ctx.fillRect(0,0,400,100);
    ctx.fillStyle='blue';
    ctx.fillRect(0,100,400,100);
    const url=canvas.toDataURL();
    const WorkerImpl=window.Worker;
    const checks=[];
    try {
      for(const workers of [true,false]) {
        if(!workers) window.Worker=undefined;
        const clouds=await loadRaster(url,1024);
        const day=await loadRaster(url,1024,true);
        const map=createMapSurface({terrain:day.image,southFirst:day.southFirst});
        ctx.clearRect(0,0,400,200);
        map.draw(ctx,{left:0,top:5,width:400,w:400,h:200},{sun:{x:1,y:0,z:0}},0,{});
        checks.push([day.southFirst,clouds.coverage[0],clouds.coverage.at(-1),
          clouds.thumbnail[0],day.thumbnail[0],ctx.getImageData(20,20,1,1).data[0],
          ctx.getImageData(20,180,1,1).data[2]]);
        day.image.close?.();
        map.release();
      }
    } finally { window.Worker=WorkerImpl; }
    return checks;
  });
  // Both paths receive the same translucent blue wash on the final map.
  assert.deepEqual(orientations.map(row=>row.slice(0,5)),[[true,0,255,255,255],[false,0,255,255,255]]);
  assert.deepEqual(orientations[0].slice(5),orientations[1].slice(5));
  assert.ok(orientations[0].slice(5).every(value=>value>155));
  const values = await page.evaluate(async () => {
    const T = await import('three');
    const {loadEarth} = await import('/orbit-earth.mjs');
    const {surfacePoint} = await import('/spaceports.mjs');
    const renderer = new T.WebGLRenderer({logarithmicDepthBuffer:true});
    const scene = new T.Scene();
    const earth = await loadEarth(scene,renderer,true,()=>new T.Vector3(1,0,0));
    const u = scene.children.find(node=>node.material?.uniforms?.weatherClouds).material.uniforms;
    earth.setLowDetail(true);
    u.useWeather.value = true;
    const width=6144, height=8;
    const data = new Uint8Array(width*height);
    const texture = new T.DataTexture(data,width,height,T.RedFormat);
    texture.minFilter=texture.magFilter=T.LinearFilter;
    texture.wrapS=T.RepeatWrapping;
    u.weatherClouds.value=texture;
    const wind = new T.DataTexture(new Uint8Array([144,128,0,255]),1,1);
    wind.needsUpdate = true;
    u.cloudFlow.value=wind;
    let now=0;
    function measure(east,amount,longitude,minutes=0,dateline=false) {
      const site=surfacePoint([dateline?180:0,0]);
      // The incident ray rises at about 14.5 degrees. Its intersection
      // with the cloud shell is about 0.24 degrees from the surface point.
      const right = new T.Vector3(0,0,dateline?1:-1);
      u.sunDirection.value.copy(site.normal).multiplyScalar(.25).addScaledVector(right,east*Math.sqrt(1-.25**2));
      u.cloudClock.value.set(minutes,1,0,0);
      for(let x=0;x<width;x++){
        const lon=((x+.5)/width-.5)*360-(dateline?180:0)-longitude;
        const value=Math.abs(lon-360*Math.round(lon/360))<.125?amount:0;
        for(let y=0;y<height;y++) data[x+y*width]=value;
      }
      texture.needsUpdate=true;
      const mask=earth.siteSunlight(site,now+=200);
      if(!mask) return null;
      const pixel=new Uint8Array(4);
      renderer.readRenderTargetPixels(mask.renderTarget,32,32,1,1,pixel);
      return pixel[0];
    }
    const result={
      clear:measure(1,0,.24), thick:measure(1,255,.24), thin:measure(1,135,.24),
      wrongSide:measure(-1,255,.24), overhead:measure(1,255,0),
      advected:measure(1,255,0,14.4), wrapped:measure(1,255,.24,0,true),
    };
    // At the same low Sun angle, a bank centered at 0.42 degrees only
    // intercepts the upper part of a tall column. Test both quality paths.
    result.single=measure(1,255,.42);
    earth.setLowDetail(false);
    u.cloudDepth.value=1;
    result.deep=measure(1,255,.42);
    result.thinHigh=measure(1,120,.42);
    result.deepWrapped=measure(1,255,.42,0,true);
    result.deepReverse=measure(-1,255,.42);
    result.deepAdvected=measure(1,255,0,24);
    u.sunDirection.value.set(-1,0,0);
    result.night=earth.siteSunlight(surfacePoint([0,0]),now+=200);
    earth.setCloudShadows(false);
    result.disabled=measure(1,255,.24);

    // Isolate the actual transparent deck over an empty render target.
    // Its alpha determines how much of the sharp ground image survives.
    const deck=scene.children.find(node=>node.material?.transparent && node.material.uniforms===u);
    for(const node of scene.children) node.visible=node===deck;
    const target=new T.WebGLRenderTarget(33,33);
    const eye=new T.PerspectiveCamera(30,1,0.00001,360);
    const city=new T.DataTexture(new Uint8Array(4),2,2,T.RedFormat);
    city.minFilter=city.magFilter=T.LinearFilter;
    u.cityLights.value=city;
    u.sunDirection.value.set(-1,0,0);
    renderer.setRenderTarget(target);
    renderer.setClearColor(0,0);
    function nightPixel(cover,lamps=180,mu=1,gap=false){
      data.fill(cover);
      // Leave a short clear interval between two opaque banks. The eye
      // looks straight through its center, then the wind carries it away.
      if (gap) {
        for(let row=0;row<height;row++) {
          const center=row*width+width/2;
          data.fill(0,center-3,center+3);
        }
      }
      texture.needsUpdate=true;
      city.image.data.fill(lamps);
      city.needsUpdate=true;
      eye.position.set(deck.scale.x+mu*0.1,0,Math.sqrt(1-mu*mu)*0.1);
      eye.lookAt(deck.scale.x,0,0);
      renderer.render(scene,eye);
      const pixel=new Uint8Array(4);
      renderer.readRenderTargetPixels(target,16,16,1,1,pixel);
      return [...pixel];
    }
    result.lights={};
    for(const low of [true,false]) {
      earth.setLowDetail(low);
      u.cloudDepth.value=low?0:1;
      u.cloudClock.value.set(0,1,0,0);
      result.lights[low?'compact':'full']={
        clear:nightPixel(0),thin:nightPixel(95),moderate:nightPixel(162),slant:nightPixel(162,180,0.4),
        thick:nightPixel(235),unlit:nightPixel(235,0),deep:nightPixel(255),gap:nightPixel(255,180,1,true)
      };
      u.cloudClock.value.set(30,1,0,0);
      result.lights[low?'compact':'full'].covered=nightPixel(255,180,1,true);
    }
    // Isolate the deck's alpha. At one degree east per simulated hour
    // the clear strip moves off the center pixel even with shadows off.
    const {setCloudClock}=await import('/orbit-imagery.mjs');
    const weather={motion:{epoch:0},serverTime:0,receivedAt:0};
    u.sunDirection.value.set(1,0,0);
    result.overcast=nightPixel(255,0)[3];
    result.travel=[];
    for(const [rate,elapsed] of [[1,0],[24,45000],[360,3000],[360,18000]]) {
      setCloudClock(u.cloudClock.value,weather,elapsed,0,(rate-1)*elapsed);
      result.travel.push(nightPixel(255,0,1,true)[3]);
    }
    target.dispose();
    city.dispose();
    renderer.dispose();
    return result;
  });
  assert.deepEqual(errors,[]);
  console.log('Cloud shadow transmission (0–255) and night cloud RGBA',JSON.stringify(values));
  assert.equal(values.travel[0],0);
  assert.ok(values.overcast>220);
  assert.ok(values.travel.slice(1).every(x=>Math.abs(x-values.overcast)<3), JSON.stringify(values.travel));
  assert.equal(values.clear,255);
  assert.ok(values.thick<10 && values.thick<values.thin && values.thin<values.clear);
  assert.equal(values.wrongSide,255);
  assert.equal(values.overhead,255);
  assert.ok(values.advected<10 && values.wrapped<10);
  assert.ok(values.single>245 && values.deep<values.single-100 && values.thinHigh>240);
  assert.equal(values.deepReverse,255);
  assert.ok(Math.abs(values.deepWrapped-values.deep)<5 && values.deepAdvected<values.single-100);
  assert.equal(values.night,null);
  assert.equal(values.disabled,null);
  for(const {clear,thin,moderate,slant,thick,unlit,deep,gap,covered} of Object.values(values.lights)){
    assert.equal(clear[3],0);
    assert.deepEqual(gap,clear);
    assert.equal(covered[3],deep[3]);
    assert.ok(thin[3]>0 && thin[3]<moderate[3] && moderate[3]<slant[3]);
    assert.ok(thick[3]>=254 && deep[3]>=254);
    assert.equal(thick[3],unlit[3]);
    assert.ok(thick[0]>unlit[0] && thick[0]<moderate[0]);
    assert.ok(deep[0]<=thick[0]);
  }
} finally {
  await browser?.close();
  await app.close();
}
