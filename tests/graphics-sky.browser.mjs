import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-export';
await mkdir(dir,{recursive:true});
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  const compact=process.env.ORBITAL_EARTH_MEMORY==='compact';
  if(compact)await page.setViewportSize({width:1200,height:760});
  page.setDefaultTimeout(18000);
  page.on('pageerror',e=>errors.push(e.message));
  const l=s=>page.locator(s),form=l('#st-window'),live=l('#live-graphics');
  const section=(box,label)=>box.locator('summary').filter({hasText:label}).click();
  const setting=(box,key)=>box.locator('[name=output-'+key+']');
  async function capture(host,name){
    const [file]=await Promise.all([page.waitForEvent('download',{timeout:55000}),host.getByText('Export viewer',{exact:true}).click()]);
    await file.saveAs(dir+'/'+name);
    const data=await readFile(dir+'/'+name);
    console.log(name,data.length);
    return data;
  }
  // A spread of synthetic ascending nodes guarantees above-horizon samples
  // independent of the sidereal angle when the test runs.
  const elements=Array.from({length:576},(_,i)=>[i===0?'25544':String(80000+i),i===0?'ISS (ZARYA)':'Survey '+i,Date.now()-3600000,15.2,.002,51.5,15*Math.floor(i/24),0,15*(i%24),0,0,0,'payload','','LEO',['Test']]);
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements,objects:{},owners:{},sources:[],offline:true,version:2}}));
  await page.goto(app.url+'/?sat=25544&graphicsApi=1'+(compact?'&earthMemory=compact':''),{waitUntil:'domcontentloaded'});await globeReady(page);

  await l('#view-sky').click();await l('#apply-location').click();
  await l('#sky-dismiss').waitFor();
  await l('#open-appearance').click();
  const graph=l('#sky-graphics');
  await section(graph,'Motion trails & markers');
  await graph.locator('[name=trailSeconds]').fill('47');
  await graph.locator('[name=trailFade]').fill('2.1');
  await graph.locator('[name=futureMinutes]').fill('1.3');
  await section(graph,'On-screen text');
  await graph.getByText('＋ Add text').click();
  await graph.locator('[name=blockText]').fill('Observer sky   /   {clock} UTC\n{count} visible satellites');
  await l('.map .of-readouts').getByText(/visible satellites/).waitFor();
  await section(graph,'Presentation & export');
  await setting(graph,'fit').selectOption('map');
  await setting(graph,'width').fill('960');await setting(graph,'height').fill('960');
  const pic=await capture(graph,'sky.png');
  assert.equal(pic.readUInt32BE(16),960);
  await l('#appearance-form [type=submit]').click();
  const api=await page.evaluate(async()=>{
    const g=window.orbitalGraphics;
    await g.styleSky({markerScale:1.2});
    const frames=[];
    const movie=await g.capture({format:'webm',duration:3,step:-1,fps:4,width:480,height:480},{progress:(i,n,t)=>{if(i<n)frames.push(t);}});
    return [g.status().display.trailSeconds,frames.length,frames.at(-1)-frames[0],movie.type];
  });
  assert.deepEqual(api,[47,4,-3000,'video/webm']);
  console.log('Tail seconds, frames, time change (ms), codec container',api);
  assert.deepEqual(errors,[]);
}catch(e){console.error(errors);if(page)await page.screenshot({path:dir+'/sky-error.png'});throw e;}
finally{await browser?.close();await app.close();}

