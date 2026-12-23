// Exercise the visible controls and the real renderer. Only the feed is a fixture.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';

guardGraphics(import.meta.url);
const remote=process.env.NEBULA_LIVE_SITE==='yes';
const server=remote?null:await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
const origin=server?.url??'https://www.nebulaspacesystems.com';
let browser,page;
const errors=[];
try{
  browser=await chromium.launch({...launchOptions,args:[...launchOptions.args,'--js-flags=--optimize-for-size']});
  page=await livePage(browser);
  await page.setViewportSize({width:930,height:630});
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  let stationRequests=0;
  page.on('request',r=>{if(new URL(r.url()).pathname==='/orbit-assets/iss.glb')stationRequests++});
  // Avoid the full network catalog, weather and remote tile services in this
  // compact camera test. The model, shaders and base textures are unmodified.
  await page.context().route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const now=Date.now(),publishedAt=new Date(now).toISOString();
  const row=['25544','ISS (ZARYA)',now-3600000,15.2,.002,51.5,40,0,0,0,0,0];
  const active={publishedAt,fetchedAt:publishedAt,elements:[]};
  await page.route('**/feeds/catalog.json',r=>r.fulfill({json:{
    active,full:{...active,elements:[row]},labels:{objects:{},owners:{}},version:now
  }}));
  await page.route('**/feeds/config.json',r=>r.fulfill({json:{observer:{label:'Observation site',latitude:33,longitude:-71}}}));
  await page.goto(origin+'/?view=globe&earthMemory=compact',{waitUntil:'domcontentloaded',timeout:45000});
  await globeReady(page);
  const l=selector=>page.locator(selector);
  const click=selector=>l(selector).click();
  const targets={
    globe:'#orbit-view.globe-mode:not(.world-map-mode)[data-phase=orbit]:not([hidden])',
    map:'#orbit-view.globe-mode.world-map-mode[data-phase=orbit]:not([hidden])',
    ride:'#orbit-view:not(.globe-mode)[data-phase=orbit]:not([hidden])',
    sky:'#orbit-view[hidden]'
  };
  async function move(button,destination,reduced=false){
    // Record phase changes in the page, excluding automation and button waits.
    // The input-to-first-frame delay is distinct from the animated duration.
    await page.evaluate(()=>{
      const shell=document.querySelector('#orbit-view');
      const trace={phases:[],frames:[]};
      const observer=new MutationObserver(()=>{
        trace.phases.push({phase:shell.dataset.phase??'sky',at:performance.now()});
      });
      let frame;
      function sample(){
        trace.frames.push(performance.now());
        frame=requestAnimationFrame(sample);
      }
      window.addEventListener('click',()=>{
        trace.click=performance.now();
        observer.observe(shell,{attributes:true,attributeFilter:['data-phase']});
        sample();
      },{capture:true,once:true});
      window.finishFlightTrace=()=>{
        observer.disconnect();cancelAnimationFrame(frame);
        delete window.finishFlightTrace;
        return trace;
      };
    });
    await click(button);
    if(process.env.NEBULA_FLIGHT_FRAMES==='yes'&&button==='#globe-fly'&&page.viewportSize().width>500){
      for(let i=0;i<6;i++){
        await page.waitForTimeout(197);
        await page.screenshot({path:'.orbital-cache/transfer-'+i+'.jpg',quality:76});
      }
    }
    await l(targets[destination]).waitFor({state:'attached'});
    const trace=await page.evaluate(()=>window.finishFlightTrace());
    const start=trace.phases.find(p=>!['sky','orbit'].includes(p.phase))?.at;
    const end=trace.phases.at(-1)?.at;
    const duration=start==null?0:Math.round(end-start);
    const frames=trace.frames.filter(f=>f>start&&f<end);
    const worstGap=Math.max(0,...frames.slice(1).map((t,i)=>Math.round(t-frames[i])));
    console.log(button,destination,{reduced,duration,frames:frames.length,worstGap,
      preparation:start==null?0:Math.round(start-trace.click)});
    assert.equal(trace.phases.at(-1)?.phase,destination==='sky'?'sky':'orbit');
    if(reduced)assert.ok(frames.length<=2,'Reduced motion still animated the camera');
    else{
      assert.ok(frames.length>=2,'Transition cut straight to its destination');
      // A cold WebGL frame may spend time in the driver or shader compiler.
      assert.ok(duration<=2200+worstGap,'Camera transition exceeded two seconds plus a frame allowance');
    }
    if(destination!=='sky'){
      assert.equal(await l('#orbit-window').evaluate(n=>Number(getComputedStyle(n).opacity)),1);
    }
  }
  await page.emulateMedia({reducedMotion:'no-preference'});
  await click('#globe-find');
  await l('#globe-query').fill('25544');
  await l('#globe-results button').filter({hasText:'25544'}).first().click();
  await l('#orbit-norad').filter({hasText:'25544'}).waitFor();
  await move('#globe-fly','ride');
  await l('#orbit-name').filter({hasText:'ISS'}).waitFor();
  await move('#orbit-back','globe');
  await click('#world-view');await l('#world-map').waitFor();
  await click('#orbit-earth');await l(targets.globe).waitFor();
  await l('#world-map').waitFor({state:'hidden'});
  await click('#view-sky');
  await move('#apply-location','sky');
  await l('#selected-name').filter({hasText:'ISS'}).waitFor();
  await move('#fly-alongside','ride');
  await move('#orbit-back','sky');
  await move('#open-earth','globe');
  await page.setViewportSize({width:390,height:630});
  await click('#world-view');await l('#world-map').waitFor();
  await move('#globe-fly','ride');
  await move('#orbit-back','map');
  await page.emulateMedia({reducedMotion:'reduce'});
  await move('#globe-fly','ride',true);
  await move('#orbit-back','map',true);
  await l('#world-map').waitFor();
  assert.equal(stationRequests,1,'The selected model should warm once and be reused for all three views');
  assert.deepEqual(errors,[]);
  console.log('Flight journey passed',origin);
}catch(error){
  console.error(errors,await page?.locator('#orbit-view').evaluate(el=>[el.className,el.dataset.phase,el.hidden]).catch(()=>null));
  await page?.screenshot({path:'.orbital-cache/flight-failure.jpg',timeout:3000}).catch(()=>{});
  throw error;
}finally{await browser?.close();await server?.close()}
