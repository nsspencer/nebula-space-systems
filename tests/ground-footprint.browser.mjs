// Exercise the same WGS84 field on the 2D and 3D GPU paths.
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
  browser = await chromium.launch({ executablePath, args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[] });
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
  await page.goto(app.url+'/');
  await page.evaluate(async()=>{
    const {createOrbitScene}=await import('/orbit-scene.mjs');
    const {orbitControl}=await import('/orbit-camera.mjs');
    const {createWorldMap,mapWindow}=await import('/world-map.mjs');
    const {prepareCatalog}=await import('/astro.mjs');
    const {orbitalSnapshot,bracketGlobe}=await import('/orbit-catalog.mjs');
    const {footprintSettings}=await import('/ground-footprint.mjs');
    const satellite=await import('/assets/satellite.mjs');
    const canvas=document.getElementById('orbit-canvas');
    const scene=await createOrbitScene(canvas);
    scene.begin(true);
    const epoch=Date.UTC(2026,11,15,7);
    // Circular prograde equatorial orbit. A westward station sees recession.
    const node=satellite.gstime(epoch/86400000+2440587.5)*180/Math.PI;
    scene.setRecord(['91001','Test platform',epoch,15.2,.0001,0,node,0,0,0,0,0]);
    const controls={yaw:0,pitch:0,zoom:0,targetZoom:0,sidereal:0,band:0,
      instruments:true,selected:true,layers:{track:false}};
    const observer={latitude:0,longitude:0};
    const map=createWorldMap({scene,satellite,host:document.getElementById('host'),select:()=>{},locate:()=>{}});
    const orbit=orbitControl();
    // Leave the worker interval several minutes behind the footprint. Check
    // actual GPU pixels and the tap target, independently of the DOM reticle.
    window.marker=({flat,inertial,offset})=>{
      const row=['46','SOLRAD 1 (GREB)',Date.parse('2026-12-01T10:20:48.006816Z'),14.55069864,0.0193009,66.6864,132.1942,169.8297,190.6811,0.00014108,0.00000663,0];
      const catalog=prepareCatalog([row],satellite);
      const sample=t=>orbitalSnapshot(catalog,t,null,{globe:true},false,satellite);
      scene.setRecord(row);
      scene.setObjects(bracketGlobe(sample(epoch),sample(epoch+60000)));
      map.show(flat);
      const t=epoch+offset,now=performance.now();
      const angle=satellite.gstime(t/86400000+2440587.5);
      const settings={...controls,inertial,sidereal:angle,orbit:orbit.current,
        footprint:footprintSettings({metric:'outline'}),followFootprint:f=>orbit.aimSubpoint(f,inertial?angle:0)};
      const paint=()=>flat?map.render(observer,t,settings,now,false,true):
        scene.render(observer,t,'orbit',1,settings,now,false,16,true);
      const result=paint();
      const {x,y}=flat?map.project(result.focus):result.mark;
      const w=canvas.clientWidth,h=canvas.clientHeight;
      const id=flat?scene.pickMap(mapWindow(w,h,{...map.pose,follow:true}),x,y,1):scene.pick(x,y,1);
      const gl=canvas.getContext('webgl2');
      function pixels(){
        const data=new Uint8Array(6*6*4);
        gl.readPixels(Math.floor(x*canvas.width/w)-3,Math.floor((h-y)*canvas.height/h)-3,6,6,gl.RGBA,gl.UNSIGNED_BYTE,data);
        return data;
      }
      const on=pixels();
      settings.band=2; // Hide LEO while retaining the exact footprint and camera.
      paint();
      const off=pixels();
      return {id,footprint:!!result.footprint,delta:Math.max(...on.map((v,i)=>Math.abs(v-off[i])))};
    };
    window.track=({flat,offset})=>{
      map.show(flat);
      const t=epoch+offset,now=performance.now();
      controls.orbit=orbit.current;
      controls.inertial=true;
      controls.sidereal=satellite.gstime(t/86400000+2440587.5);
      controls.followFootprint=focus=>orbit.aimSubpoint(focus,controls.sidereal);
      const result=flat?map.render(observer,t,controls,now,false,true):
        scene.render(observer,t,'orbit',1,controls,now,false,16,true);
      const point=flat?map.project(result.focus):scene.projectEarth(result.focus);
      return Math.hypot(point.x-canvas.clientWidth/2,point.y-canvas.clientHeight/2);
    };
    window.paint=({flat,metric,mask=0,halfCone=90,offset=0})=>{
      map.show(flat);
      controls.footprint=metric?footprintSettings({metric,mask,halfCone}):null;
      const t=epoch+offset,now=performance.now();
      const result=flat?map.render(observer,t,controls,now,false):
        scene.render(observer,t,'orbit',1,controls,now,false,16);
      const gl=canvas.getContext('webgl2');
      function sample(longitude) {
        const site={latitude:0,longitude};
        const screen=flat?map.project(site):scene.projectEarth(site);
        const pixel=new Uint8Array(4);
        gl.readPixels(Math.floor(screen.x*canvas.width/canvas.clientWidth),
          Math.floor((canvas.clientHeight-screen.y)*canvas.height/canvas.clientHeight),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        return Array.from(pixel);
      }
      return {west:sample(-11),east:sample(11),inner:sample(1),far:sample(35),
        min:result.footprint?.min,max:result.footprint?.max};
    };
  });
  for(const flat of [false,true]) {
    const paint=(metric,settings={})=>page.evaluate(options=>window.paint(options),{flat,metric,...settings});
    const off=await paint(null);
    const ramp=await paint('doppler');
    assert.deepEqual(errors,[]);
    assert(ramp.min<0&&ramp.max>0);
    assert.ok(ramp.west[0]>ramp.west[2]+50,'Receding station appears red');
    assert.ok(ramp.east[2]>ramp.east[0]+50,'Approaching station appears blue');
    const delta=(a,b)=>Math.max(...a.map((n,i)=>Math.abs(n-b[i])));
    assert(delta(ramp.far,off.far)<10,'Beyond the horizon there is no overlay');
    const factor=await paint('dopplerFactor');
    assert(factor.min<1&&factor.max>1);
    assert(delta(factor.east,ramp.east)<8,'Factor and shift share the same normalized field');
    const narrow=await paint('doppler',{halfCone:30});
    assert(delta(narrow.west,off.west)<10,'A small sensor clips the field');
    const high=await paint('doppler',{mask:55});
    assert(delta(high.east,off.east)<10,'A higher elevation mask clips the field');
    const delay=await paint('delay');
    assert(delay.min>1&&delay.max>delay.min);
    assert(delay.inner[2]>delay.inner[0]+55,'Shorter delays appear blue');
    const moved=await paint('doppler',{offset:600000});
    assert(delta(moved.inner,off.inner)<16,'Advancing the time moves the field off the station');
    await paint('doppler');
    if(process.env.FOOTPRINT_SHOTS)await page.screenshot({path:'.orbital-cache/signal-'+(flat?'2d':'3d')+'.jpg'});
  }
  for(const flat of [false,true]) for(const offset of [360000,372000,384000,4000000,60000]) {
    const error=await page.evaluate(options=>window.track(options),{flat,offset});
    assert.ok(error<1e-5,'Tracking on the rendered epoch: '+error+' px');
  }
  for(const [flat,inertial] of [[false,false],[false,true],[true,false]]) {
    for(const offset of [420000,780000,-120000]) {
      const check=await page.evaluate(options=>window.marker(options),{flat,inertial,offset});
      assert.equal(check.id,'46','GRAB-1 is pickable at the footprint epoch');
      assert.ok(check.footprint && check.delta>5,'Visible GRAB-1 dot at the footprint epoch '+JSON.stringify({flat,inertial,offset,check}));
    }
  }
  assert.deepEqual(errors,[]);
  console.log('Verified Doppler signs, delay scale, angular clipping, camera follow and GRAB-1 marker pixels and picking after seeks in both projections.');
} finally {
  await browser?.close();
  await app.close();
}
