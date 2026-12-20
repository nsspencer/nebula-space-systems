import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-image';
await mkdir(dir,{recursive:true});
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(14000);
  await page.setViewportSize({width:1040,height:680});
  await page.goto(app.url+'/?sat=25544&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  await globeReady(page);
  const box=page.locator('#live-graphics');
  await page.locator('#map-options').click();
  await box.locator('summary').filter({hasText:'On-screen text'}).click();
  await box.getByText('＋ Add text').click();
  await box.locator('[name=blockText]').fill('Relay   /   {clock} UTC');
  await box.locator('summary').filter({hasText:'Layout & content'}).last().click();
  await box.locator('[name=panel-kind]').selectOption('image');
  const file=box.locator('[name=panelFile]');
  // Two unique color swatches allow independent pixel checks after scaling.
  const png=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=160;canvas.height=40;
    const c=canvas.getContext('2d');
    c.fillStyle='#eb167b';c.fillRect(0,0,80,40);
    c.fillStyle='#20ee91';c.fillRect(80,0,80,40);
    return canvas.toDataURL().split(',')[1];
  });
  await file.setInputFiles({name:'relay.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await box.getByText('160 × 40 px',{exact:true}).waitFor();
  await page.locator('.of-readouts img:visible').first().waitFor();
  await file.setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('invalid')});
  await box.getByText(/Previous image retained/).waitFor();
  await page.locator('#layer-close').click();
  await page.reload({waitUntil:'domcontentloaded'});await globeReady(page);
  const img=page.locator('.of-readouts img:visible').first();
  await img.waitFor();
  assert.equal(await img.evaluate(n=>n.naturalWidth),160);
  const rail=await page.locator('.workspace-nav').boundingBox();
  const caption=await page.locator('#orbit-norad').boundingBox();
  const gap=caption.y-rail.y-rail.height;
  console.log('Navigation clearance',gap,'CSS px');
  assert.ok(gap>=6);
  await page.screenshot({path:dir+'/Relay-card.png'});
  const result=await img.evaluate(async n=>{
    const g=window.orbitalGraphics;
    const opts={width:832,height:544,background:'transparent',format:'png',annotations:true};
    // Model a just-restored image which needs another render turn to load.
    let checks=0;
    Object.defineProperty(n,'complete',{configurable:true,get(){return ++checks>1;}});
    const snap=await g.capture(opts);
    delete n.complete;
    async function inspect(blob){
      const bitmap=await createImageBitmap(blob);
      const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
      const c=canvas.getContext('2d');c.drawImage(bitmap,0,0);bitmap.close();
      const data=c.getImageData(0,0,canvas.width,canvas.height).data;
      let pink=0,green=0;
      for(let i=0;i<data.length;i+=4){
        if(data[i]===235&&data[i+1]===22&&data[i+2]===123)pink++;
        if(data[i]===32&&data[i+1]===238&&data[i+2]===145)green++;
      }
      return [pink,green];
    }
    const ink=await inspect(snap);
    const clean=await inspect(await g.capture({...opts,annotations:false}));
    const encoded=await new Promise(resolve=>{
      const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(snap);
    });
    return {ink,clean,checks,encoded};
  });
  const {encoded,...summary}=result;
  console.log('Relay image',summary);
  await writeFile(dir+'/Relay-transparent.png',Buffer.from(encoded,'base64'));
  assert.ok(result.checks>=3&&result.ink.every(n=>n>500));
  assert.deepEqual(result.clean,[0,0]);
  assert.deepEqual(errors,[]);
}finally{
  await browser?.close();await app.close();
}
