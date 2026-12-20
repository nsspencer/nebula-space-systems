import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import * as sat from 'satellite.js';
import {applyActions} from '../analysis.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-inputs';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];

function listen(surface){
  surface.setDefaultTimeout(11000);
  surface.on('pageerror',e=>errors.push(e.stack??e.message));
  surface.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource'))errors.push(m.text());});
}
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  listen(page);
  const compact=process.env.ORBITAL_EARTH_MEMORY==='compact';
  if(compact)await page.setViewportSize({width:950,height:610});
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1'+(compact?'&earthMemory=compact':''),{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  const read=path=>readFile(new URL('../output/Graphics-manager/'+path+'.json',import.meta.url),'utf8');
  const p=importScenario(await readFile(dir+'/Survey-east.json','utf8'));
  const expected=applyActions(importScenario(await read('Survey-passes')),JSON.parse(await read('Survey-east.commands')),sat).project;
  const mapped=project=>project.workspace.views.find(v=>v.id==='surface');
  assert.deepEqual(mapped(p).bindings.survey,mapped(expected).bindings.survey);
  for(const key of ['paths','blocks','capture'])assert.deepEqual(mapped(p).display[key],mapped(expected).display[key]);
  await chooser.setFiles(dir+'/Survey-east.json');
  await page.locator('#world-map').waitFor();
  const timeline=page.locator('#st-time');
  const panels=page.locator('#studio > .of-readouts');
  const west=panels.locator('.top-left small'),east=panels.locator('.top-right small');
  const start=async()=>{
    await west.filter({hasText:'1.89 ms'}).waitFor();
    await east.filter({hasText:'3.08 ms'}).waitFor();
  };
  await start();
  await timeline.press('End');
  await page.waitForFunction(t=>orbitalGraphics.status().time===t,p.end);
  await west.filter({hasText:'4.13 ms'}).waitFor();
  await east.filter({hasText:'2.47 ms'}).waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('#studio > .of-readouts canvas')].every(c=>c.title.includes('samples'))&&
    !document.querySelector('#studio > .of-readouts').innerText.includes('Sampling'));
  const final=[await west.innerText(),await east.innerText()];
  assert.ok(parseFloat(final[0])>4&&parseFloat(final[1])>2);
  await timeline.press('Home');
  await start();
  const [file,stats]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const before=orbitalGraphics.status().time;
    const blob=await orbitalGraphics.capture({format:'png',width:1425,height:915,annotations:true,fit:'contain'});
    const bitmap=await createImageBitmap(blob);
    const {width,height}=bitmap,c=new OffscreenCanvas(width,height).getContext('2d');
    c.drawImage(bitmap,0,0);bitmap.close();
    let orange=0,teal=0;
    for(let y=0;y<320;y+=16){
      const d=c.getImageData(0,y,width,16).data;
      for(let i=0;i<d.length;i+=4){
        const x=i/4%width;
        if(x<320&&d[i]>212&&Math.abs(d[i+1]-191)<32&&Math.abs(d[i+2]-132)<32)orange++;
        if(x>width-320&&d[i]<141&&d[i+1]>190&&d[i+2]>186)teal++;
      }
    }
    const href=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href,download:'survey.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(href),1000);
    return {before,after:orbitalGraphics.status().time,width,height,orange,teal};
  })]);
  await file.saveAs(dir+'/inputs-export.png');
  console.log('Reopened GUI project matches command styles, paths and panels. End',final,'PNG',stats);
  assert.equal(stats.before,p.start);assert.equal(stats.after,p.start);
  assert.ok(stats.orange>50&&stats.teal>50);
  assert.equal(stats.width,1425);assert.equal(stats.height,915);
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors);
  await page?.screenshot({path:dir+'/inputs-reload-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
