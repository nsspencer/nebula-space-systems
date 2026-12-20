import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {mkdir} from 'node:fs/promises';

const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-ticks';
await mkdir(dir,{recursive:true});
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
const shot=name=>page.screenshot({path:dir+'/Clock-live-'+name+'.png'});
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1160,height:740});
  page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
  const elements=[['83111','Arc',Date.now(),14.7,.001,50,40,0,20,0,0,0,'payload','','LEO',['Test']]];
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements,objects:{},owners:{},sources:[],offline:true,version:1}}));
  const click=id=>page.locator('#'+id).click();
  const url=app.url+'/?earthMemory=compact&graphicsApi=1&sat=83111';
  const form=page.locator('#live-graphics'),field=k=>form.locator('[name=path-'+k+']').last();
  const get=()=>page.evaluate(()=>orbitalGraphics.status().display.paths);
  async function verify(){
    await page.waitForFunction(async()=>{
      const s=await orbitalGraphics.pathEvents();
      return s.groups.length>3&&!s.partial;
    });
    const snap=await page.evaluate(()=>orbitalGraphics.pathEvents());
    let labels=0;
    for(const g of snap.groups){
      const m=g.closest;
      assert.equal(m.label,'Time mark');assert.equal(m.time%120000,0);
      if(m.major){
        const dt=Math.round((m.time-snap.time)/1000);
        assert.equal(g.caption,(dt>=0?'+':'−')+Math.abs(dt)+' s');labels++;
      }else assert.equal(g.caption,'');
    }
    console.log('Live marks and labels',snap.groups.length,labels);
    assert.ok(labels>=2);return snap.time;
  }
  await page.goto(url,{waitUntil:'domcontentloaded'});await globeReady(page);
  await click('map-options');
  await form.locator('summary').filter({hasText:'Propagated paths'}).click();
  await form.getByText('＋ Add path').click();
  await field('ticks').check();await field('tickSeconds').fill('120');
  await field('tickEvery').fill('3');await field('tickLabels').selectOption('relative');
  await field('tickColor').fill('#67f489');await click('layer-close');
  const t=await verify();
  await page.waitForFunction(async t=>(await orbitalGraphics.pathEvents()).time>t+200,t);
  assert.ok(await verify()>t);await shot('globe');
  const paths=await get();
  assert.equal(paths.at(-1).tickEvery,3);
  await click('world-view');await page.locator('#world-map').waitFor();
  assert.ok(!(await get())?.some(p=>p.ticks));
  await page.goto(url,{waitUntil:'domcontentloaded'});await globeReady(page);
  assert.deepEqual(await get(),paths);await verify();
  console.log('Independent map and persisted globe confirmed');
  assert.deepEqual(errors,[]);
}catch(e){console.log(errors.slice(0,2));if(page)await shot('error');throw e;}
finally{await browser?.close();await app.close();}
