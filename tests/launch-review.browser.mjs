// Opt-in production smoke check. Use an isolated profile and one small view.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,globeReady} from './live-navigation-fixture.mjs';
import {preview} from '../hosting/preview.mjs';
guardGraphics(import.meta.url);
const host='https://www.nebulaspacesystems.com';
const view=process.env.NEBULA_REVIEW??'globe';
assert.ok(['sky','globe','ride','studio','inspect'].includes(view));
const dir='output/launch-review';
await mkdir(dir,{recursive:true});
const browser=await chromium.launch(launchOptions);
const page=await browser.newPage({viewport:{width:880,height:600},reducedMotion:'reduce'});
let server;
const errors=[],issues=new Set(),local=new Set();
page.setDefaultTimeout(20000);
page.on('pageerror',e=>errors.push(e.message.slice(0,160)));
page.on('response',r=>{
  const u=new URL(r.url());
  if(r.status()>=400)issues.add(r.status()+' '+u.hostname+u.pathname.slice(0,90));
  if(u.origin===host)local.add(u.pathname);
});
const l=s=>page.locator(s);
const snap=name=>page.screenshot({path:dir+'/'+name+'.jpg',quality:80});
async function visit(route){
  await page.goto(host+'/?earthMemory=compact&'+route,{waitUntil:'domcontentloaded',timeout:40000});
}
try{
  if(process.env.NEBULA_CANDIDATE==='yes'){
    server=await preview(0,'.orbital-cache/pages-public');
    await page.route(host+'/**',async route=>{
      const u=new URL(route.request().url());
      const response=await route.fetch({url:server.url+u.pathname+u.search});
      try{await route.fulfill({response});}finally{await response.dispose();}
    });
  }
  if(view==='globe'){
    await visit('view=globe');
    await globeReady(page);
    await l('#globe-find').click();
    await l('#globe-query').fill('25544');
    await l('#globe-results button').filter({hasText:'25544'}).first().click();
    await l('#orbit-norad').filter({hasText:'25544'}).waitFor();
    await page.waitForTimeout(1800);
    await snap('globe');
    console.log('Globe and ISS search OK');
    await l('#world-view').click();
    await l('#world-map').waitFor();
    await page.waitForTimeout(1200);
    await snap('map');
    console.log('2D map OK');
  }else if(view==='ride'){
    await visit('fly=25544');
    await l('#orbit-map-toggle').waitFor({timeout:45000});
    await l('#orbit-view[data-phase="orbit"]').waitFor();
    await page.waitForTimeout(1600);
    await l('#orbit-map-toggle').click();
    await l('#orbit-map-canvas').waitFor();
    await l('#orbit-map-close').click();
    await page.waitForTimeout(1200);
    await snap('ride');
    console.log('ISS ride and ground track controls OK');
  }else if(view==='sky'){
    await visit('view=sky');
    await page.locator('body:not(.starting)').waitFor();
    await l('#browse-objects').click();
    const id=(await l('#object-list button small').first().innerText()).match(/#(\d+)/)[1];
    await l('#find-object').fill(id);
    await l('#object-list button').filter({hasText:'#'+id+' '}).first().click();
    await l('#selected-id').filter({hasText:id}).waitFor();
    await snap('sky');
    console.log('Sky and catalog lookup OK');
  }else if(view==='inspect'){
    const {createScenario,exportScenario}=await import('../public/scenarios.mjs');
    const sample=exportScenario(createScenario({name:'Public smoke test'}));
    await page.goto(host+'/inspect');
    await l('#file').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(sample)});
    await l('#result').waitFor();
    assert.equal(await l('#name').innerText(),'Public smoke test');
    const [download]=await Promise.all([page.waitForEvent('download'),l('#export').click()]);
    assert.equal(await download.failure(),null);
    console.log('Project inspector and inventory export OK');
  }else{
    await visit('mode=analysis');
    await l('#st-start-automation').waitFor();
    await page.getByRole('button',{name:'Create scenario',exact:true}).click();
    await l('#st-new').waitFor();
    await snap('studio');
    console.log('Studio new scenario OK');
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual([...issues].filter(i=>i.includes('www.nebulaspacesystems.com/')),[]);
}catch(e){await snap('failure').catch(()=>{});throw e;}
finally{
  console.log(local.size,'distinct site paths',errors.slice(0,4),[...issues].slice(0,10));
  await browser.close();
  await server?.close();
}
