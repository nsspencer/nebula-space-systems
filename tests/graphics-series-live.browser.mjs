import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import * as lib from 'satellite.js';
import {stateAt,satelliteRecord} from '../public/astro.mjs';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-series';
await mkdir(dir,{recursive:true});
const mode=process.env.ORBITAL_EXPORT_GROUP??'earth',sky=mode==='sky',ride=mode==='ride';
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
const epoch=Date.now();
const elements=['Aster','Piper','Gannet'].map((name,i)=>[String(81001+i),name,epoch,
  14.7,.005,50+i*5,40+i*4,0,20+i*22,0,0,0,'payload','','LEO',['Test']]);
const orbits=elements.map(r=>satelliteRecord(r,lib));
let browser,page,checks=0,worst=0;
const errors=[],l=s=>page.locator(s),click=id=>l('#'+id).click();
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const api=(name,...args)=>page.evaluate(([name,args])=>orbitalGraphics[name](...args),[name,args]);
const shot=s=>page.screenshot({path:dir+'/Duet-'+mode+s+'.png'});
const verify=async(missing)=>{
  const r=await api('readouts',{waitForRender:true,samples:true});
  const lines=r.blocks.at(-1).series;
  assert.equal(lines.length,missing?3:2);
  for(const [i,row] of lines.entries()){
    assert.equal(row.unit,'m');assert.equal(row.pending,false);
    assert.ok(row.samples>=119);assert.equal(row.samples,row.data.length);
    if(i===2){
      assert.equal(row.subject,'norad:99999');assert.equal(row.recordId,null);
      assert.match(row.name,/99999/);assert.equal(row.value,null);assert.ok(row.data.every(x=>x[1]===null));
      continue;
    }
    assert.equal(row.recordId,elements[i][0]);assert.ok(row.name.includes(elements[i][1]));
    for(const [t,val] of [[r.time,row.value],...row.data]){
      const q=stateAt(orbits[i],t,lib).position;
      const expected=lib.eciToGeodetic(q,lib.gstime(t/864e5+2440587.5)).height*1000;
      assert.ok(Number.isFinite(val));checks++;
      worst=Math.max(worst,Math.abs(val-expected));assert.ok(Math.abs(val-expected)<.01,'Delta m '+(val-expected));
    }
  }
  return r;
};
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1030,height:670});page.setDefaultTimeout(10500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements,offline:true,objects:{},owners:{},sources:[],version:4}}));
  await page.goto(app.url+'/?sat=81001&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  await globeReady(page);
  await click('orbit-custom-rate');await button(page,'Pause here').click();
  if(sky){
    await click('view-sky');await click('apply-location');await l('#sky-dismiss').waitFor();await click('open-appearance');
  }else if(ride){
    await click('globe-fly');await click('ride-graphics');
    assert.equal((await api('inspectMarker','81001')).rideSubject,true);
  }else await click('map-options');
  const form=l(sky?'#sky-graphics':'#live-graphics');
  const field=k=>form.locator('[name="'+k+'"]').last();
  const open=async text=>{
    const s=form.locator('summary').filter({hasText:text}).last();
    if(!await s.evaluate(n=>n.parentNode.open))await s.click();
  };
  await open('Pinned spacecraft');await field('pin-ids').fill('81001');await button(form,'Pin readout').click();
  await open('On-screen text');await field('blockText').fill('ALTITUDE    /    {clock} UTC');
  await field('blockAnchor').selectOption('bottom-left');await field('blockInk').fill('#ffac4c');
  await field('blockPrecision').fill('1');await open('Layout & content');
  await field('panel-kind').selectOption('trend');await field('panel-source').selectOption('altitude');
  await field('panel-unit').selectOption('m');await field('panel-seconds').fill('1200');
  await field('panel-ahead').fill('50');await field('panel-sampleSeconds').fill('10');
  await field('panel-width').fill('270');await field('panel-plotHeight').fill('90');
  await button(form,'＋ Add plot line').click();
  await field('series-subject').selectOption('manual');await field('series-norad').fill('81002');
  await field('series-pattern').selectOption('dashed');
  if(sky)await l('#appearance-form [type=submit]').click();else await click('layer-close');
  const status=await api('livePins','ready');console.log(status);
  assert.equal(status.loaded,2);
  await verify(false);await shot('');
  const blocks=(await api('status')).display.blocks,b=blocks.at(-1);
  const style=sky?'styleSky':'styleLive';
  await api(style,{blocks:[{...b,panel:{...b.panel,series:[...b.panel.series,{source:'altitude',subject:'norad:99999'}]}}]});
  await assert.rejects(api('livePins','ready'),/99999/);
  const report=await verify(true);
  if(!sky){
    const collisions=await page.evaluate(()=>{
      const card=document.querySelector('#orbit-window .of-readouts>.bottom-left').getBoundingClientRect();
      return [...document.querySelectorAll('.workspace-nav,.orbit-identity,#globe-tools')].filter(n=>{
        const r=n.getBoundingClientRect();
        return r.width&&r.height&&card.right>r.left&&card.left<r.right&&card.top<r.bottom&&card.bottom>r.top;
      }).map(n=>n.id||n.className);
    });
    assert.deepEqual(collisions,[]);
  }
  await writeFile(dir+'/Duet-'+mode+'-gap.json',JSON.stringify(report,null,2));await shot('-gap');
  await api(style,{blocks});await api('livePins','ready');await verify(false);
  assert.deepEqual(errors,[]);console.log(mode,checks,'altitude checks, worst delta (m)',worst);
}catch(e){
  console.log(errors.slice(0,3),await page?.locator('.sd-notice').allTextContents());
  await shot('-error').catch(()=>{});throw e;
}finally{await browser?.close();await app.close();}
