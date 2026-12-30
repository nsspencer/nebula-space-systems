import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);
const live=process.env.NEBULA_LIVE_SITE==='yes';
const app=live?{url:'https://www.nebulaspacesystems.com',close:async()=>{}}:
  await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
const rows=[['51','ECHO 1 DEB (METAL OBJ)','debris','','Debris'],['12','VANGUARD R/B','rocket-body','','Rocket body'],
  ['29','TIROS 1','payload','-','Nonoperational payload'],['27386','ENVISAT','payload','-','Nonoperational payload'],
  ['25544','ISS (ZARYA)','payload','+','Auto']];
const feed={
  elements:rows.map(([id,name],i)=>[id,name,Date.now()-3600000,14.2,.002,51.5,40,0,10*i,0,0,0]),
  objects:Object.fromEntries(rows.map(([id,,type,status])=>[id,['',type,[],'LEO','||'+status+'|']])),
  owners:{},sources:[],offline:true,version:1
};
try{
  for(const [id,name,,,label] of rows){
    const browser=await chromium.launch(launchOptions);
    try{
      const errors=[],page=await browser.newPage({viewport:{width:980,height:680},reducedMotion:'reduce',serviceWorkers:'block'});
      page.setDefaultTimeout(22000);
      const q=s=>page.locator(s);
      page.on('pageerror',e=>errors.push(e.message));
      page.on('console',m=>{if(/WebGLProgram: Shader Error|VALIDATE_STATUS|GL_INVALID_OPERATION/i.test(m.text()))errors.push(m.text().slice(0,150))});
      await page.context().route('**/*',r=>[app.url,'https://orbital-field-data.pages.dev'].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
      if(!live){
        await page.route('**/api/catalog',r=>r.fulfill({json:feed}));
        await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test',latitude:0,longitude:0}}}));
        await page.route('**/api/updates',r=>r.fulfill({status:204}));
      }
      await page.goto(app.url+'/?fly='+id+'&earthMemory=compact',{waitUntil:'domcontentloaded'});
      await q('#orbit-view[data-phase=orbit]:not(.globe-mode)').waitFor();
      await q('#orbit-attitude-button').click();
      if(label!=='Auto'){
        await q('#attitude-note').filter({hasText:label}).waitFor();
        assert.match(await q('#orbit-attitude-mode').textContent(),/Tumble · est/);
      }else assert.match(await q('#orbit-attitude-mode').textContent(),/Auto/);
      console.log(id,await q('#orbit-name').innerText(),await q('#attitude-note').innerText());
      if(id==='51'){
        await q('#ride-motion summary').click();
        await q('[data-motion=mode]').selectOption('mission');
        await q('[data-motion=apply]').click();
        assert.equal(await q('#orbit-attitude-mode').textContent(),'Auto');
        await q('[data-motion=reset]').click();
        assert.match(await q('#orbit-attitude-mode').textContent(),/Tumble/);
      }
      assert.deepEqual(errors,[]);
    }finally{await browser.close()}
  }
}finally{await app.close()}
