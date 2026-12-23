// One guarded browser, no remote traffic. The worker and both spacecraft
// are real. Place one nearby marker inside the camera for deterministic taps.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';

guardGraphics(import.meta.url);
const remote=process.env.NEBULA_LIVE_SITE==='yes';
const server=remote?{url:'https://www.nebulaspacesystems.com',close:async()=>{}}:
  await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try {
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  page.setDefaultTimeout(18000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',m=>{if(/WebGLProgram|Shader Error|VALIDATE_STATUS|GL_INVALID_OPERATION/i.test(m.text()))errors.push(m.text().slice(0,750));});
  await page.setViewportSize({width:920,height:560});
  await page.context().route('**/*',r=>new URL(r.request().url()).origin===server.url?r.continue():r.abort());
  if(remote){
    const now=Date.now(),publishedAt=new Date(now).toISOString();
    const active={publishedAt,fetchedAt:publishedAt,elements:[]};
    const elements=[['25544','ISS (ZARYA)'],['20580','HST']].map(([id,name],i)=>[id,name,now-3600000,15.2,.002,51.5,40,0,10*i,0,0,0,'payload','','LEO',['Test']]);
    await page.route('**/feeds/catalog.json',r=>r.fulfill({json:{active,full:{...active,elements},labels:{objects:{},owners:{}},version:now}}));
  }
  await page.addInitScript(()=>{
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message,...args){
      if(message?.type==='orbit-frame'&&message.view.globe){
        const inspect=event=>{
          if(event.data?.id!==message.id)return;
          this.removeEventListener('message',inspect,true);
          const h=event.data.result?.mapHistory;
          if(h?.count>0)window.historyReceived=h.count;
        };
        this.addEventListener('message',inspect,true);
      }
      if(message?.type==='orbit-frame'&&!message.view.globe&&message.satelliteId==='25544'){
        const {position,forward,right,tanX}=message.view;
        const place=event=>{
          if(event.data?.id!==message.id)return;
          this.removeEventListener('message',place,true);
          const frame=event.data.result;
          if(!frame?.rideKeys)return;
          const i=frame.rideKeys.findIndex((value,k)=>k%3===0&&value===20580);
          if(i<0)return;
          const offset=i/3*7;
          frame.heads.set(position.map((p,k)=>p+.01*(forward[k]-.6*tanX*right[k])),offset);
          frame.heads.fill(0,offset+3,offset+6);
          window.markerPlaced=true;
        };
        this.addEventListener('message',place,true);
      }
      return send.call(this,message,...args);
    };
  });
  const l=id=>page.locator('#'+id), click=id=>l(id).click();
  const ride=page.locator('#orbit-view:not(.globe-mode)[data-phase="orbit"]:not([hidden])');
  await page.goto(server.url+'/?sat=25544&earthMemory=compact',{waitUntil:'domcontentloaded'});
  await globeReady(page);
  await click('orbit-custom-rate');
  await page.getByRole('button',{name:'Pause here',exact:true}).click();
  await click('world-view');
  await l('world-map').waitFor();
  await page.waitForFunction(()=>window.historyReceived>0);
  await click('globe-fly');
  await ride.waitFor();
  await page.waitForFunction(()=>window.markerPlaced);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const box=await l('orbit-canvas').boundingBox();
  const x=box.x+box.width*.2,y=box.y+box.height*.5;
  const select=async()=>{
    await page.mouse.click(x,y);
    await l('ride-target-name').filter({hasText:'HST'}).waitFor();
    await l('globe-reticle').waitFor();
    assert.match(await l('orbit-name').textContent(),/ISS/);
  };
  await select();
  await click('ride-target-details');
  await l('sat-detail-name').filter({hasText:'HST'}).waitFor();
  await l('sat-height').filter({hasText:/km/}).waitFor();
  assert.match(await l('orbit-name').textContent(),/ISS/);
  await page.keyboard.press('Escape');
  assert.ok(await l('satellite-panel').isHidden());
  assert.ok(await l('ride-target').isVisible());
  await page.keyboard.press('Escape');
  assert.ok(await l('ride-target').isHidden());
  await ride.waitFor();
  // A drag which ends right where it began is still a drag.
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+18,y);
  await page.mouse.move(x,y);
  await page.mouse.up();
  assert.ok(await l('ride-target').isHidden());
  await click('orbit-map-toggle');
  await select();
  await page.evaluate(()=>{
    window.phases=[];
    const root=document.getElementById('orbit-view');
    new MutationObserver(()=>phases.push(root.classList.contains('globe-mode')?'globe':root.dataset.phase))
      .observe(root,{attributes:true,attributeFilter:['data-phase','class']});
  });
  await page.emulateMedia({reducedMotion:'no-preference'});
  await click('ride-target-fly');
  await l('orbit-name').filter({hasText:'HST'}).waitFor();
  await ride.waitFor();
  await l('orbit-map').waitFor();
  assert.ok(await l('ride-target').isHidden());
  await click('ride-altitude-details');
  await l('sat-detail-name').filter({hasText:'HST'}).waitFor();
  await l('sat-height').filter({hasText:/km/}).waitFor();
  await click('sat-detail-close');
  const phases=await page.evaluate(()=>window.phases);
  assert.ok(phases.includes('boarding'));
  assert.ok(!phases.includes('globe'));
  await click('orbit-back');
  await page.locator('#orbit-view.world-map-mode[data-phase="orbit"]').waitFor();
  assert.match(await l('orbit-norad').textContent(),/20580/);
  assert.deepEqual(errors,[]);
  console.log('Ride selection, drag cancellation, direct transfer, map and return passed.');
} catch(error) {
  console.error(errors,await page?.locator('#orbit-view').evaluate(el=>[el.className,el.dataset.phase,el.hidden]).catch(()=>null));
  await page?.screenshot({path:'.orbital-cache/ride-selection-failure.jpg',timeout:3000}).catch(()=>{});
  throw error;
} finally {
  await browser?.close();await server.close();
}
