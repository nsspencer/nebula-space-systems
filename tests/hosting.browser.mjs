import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';

guardGraphics(import.meta.url);
const browser=await chromium.launch(launchOptions);
try {
  for(const production of [false,true]) {
    const app=await start({production,host:'127.0.0.1',port:0,offline:true,preloadCatalog:false,cache:'.orbital-cache/hosting-test'});
    const page=await browser.newPage({viewport:{width:1080,height:680},reducedMotion:'reduce'});
    try {
      const errors=[], requests=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url());});
      page.on('request',r=>requests.push(new URL(r.url()).pathname));
      const feed={version:42,elements:[['25544','ISS',Date.now(),15.5,.001,51,40,0,0,0,0,0]],objects:{},owners:{},sources:[],offline:true};
      const full='/catalog/'+'c'.repeat(64)+'.json';
      await page.route('**/api/catalog/head',r=>r.fulfill({json:{full,count:1,version:42}}));
      await page.route('**/api/catalog',r=>r.fulfill({json:feed}));
      await page.route('**'+full,r=>r.fulfill({json:feed}));
      await page.route('**/api/updates',r=>r.fulfill({status:204}));
      await page.goto(app.url+'/?view=sky');
      const ready=()=>page.locator('canvas[data-propagator]').first().waitFor({state:'attached',timeout:15000});
      await ready();
      assert.ok(!requests.some(p=>p.endsWith('/mission.mjs')));
      if(production) {
        await page.waitForFunction(async()=>!!await caches.match('/catalog/last-usable'),null,{timeout:8000});
        await page.reload();
        await ready();
        assert.equal(requests.filter(p=>p===full).length,1);
        assert.ok(!requests.includes('/api/catalog'));
      }
      if (production) {
        await page.evaluate(()=>document.querySelector('#analysis-coverage').click());
        await page.locator('#mission[open]').waitFor({timeout:10000});
        await page.locator('#mission-close').click();
      }
      await page.locator('[data-projects]:visible').first().click({timeout:5000});
      await page.locator('#mission[open]').waitFor({timeout:10000});
      assert.ok(requests.some(p=>p.endsWith('/mission.mjs')));
      if(production) await page.evaluate(async()=>{
        const root=new URL(document.querySelector('script[src$="/app.mjs"]').src);
        for(const file of ['studio.mjs','orbit-scene.mjs']) await import(new URL(file,root).href);
      });
      assert.deepEqual(errors,[]);
      console.log(production?'Production bundle + cached restart':'Local source','sky and scenario editor OK');
    } finally { await page.close();await app.close(); }
  }
} finally {await browser.close();}
