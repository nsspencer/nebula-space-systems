import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';

guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-dash-motion';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:970,height:630});page.setDefaultTimeout(11000);
  page.on('pageerror',e=>errors.push(e.message));
  const l=s=>page.locator(s),click=id=>l('#'+id).click(),form=l('#st-window');
  const field=key=>form.locator('[name=path-'+key+']').last();
  await page.goto(server.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const open=async name=>{
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
    await chooser.setFiles(dir+'/'+name+'.json');await l('#world-map').waitFor();
    await ready();
  };
  async function ready(){
    await page.waitForFunction(async()=>{
      const r=await orbitalGraphics.pathEvents({includeStatus:true});
      return r.status.pagesDrawn>0&&!r.partial;
    });
  }
  const p=JSON.parse(await readFile(dir+'/Harrier.json','utf8')).project;
  await open('Harrier');await click('st-views');
  await form.locator('summary').filter({hasText:'Propagated paths'}).click();
  for(const [key,v] of Object.entries({dashPattern:'18 18',dashOffset:0,dashRate:9,futureColor:'#ff22cc',pastColor:'#ff22cc'}))
    await field(key).fill(String(v));
  await field('dashEpoch').fill('2026-12-15T00:00:00.000');
  const preview=form.locator('.of-dash-preview input');
  await preview.evaluate(n=>{n.value='.5';n.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal(Number(await form.locator('.of-path-stroke line').getAttribute('stroke-dashoffset')),-4.5);
  await preview.evaluate(n=>n.scrollIntoView({block:'center'}));
  await page.screenshot({path:dir+'/Petrel-motion-editor.png'});
  const effects=form.locator('.of-path-effects');
  await effects.locator('summary').first().click();
  for(const [key,min,max] of [['width',5,10],['opacity',80,100]]){
    await effects.getByText('＋ Add path effect').click();
    await field('effect-effect').selectOption(key);
    await field('effect-id').selectOption('@latitude');
    await field('effect-min').fill(String(min));await field('effect-max').fill(String(max));
  }
  await form.locator('[type=submit]').click();await ready();
  const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Pass motion',orbitalGraphics.status(),['paths']));
  const spec=preset.display.paths[0];
  assert.equal(spec.dashRate,9);assert.equal(spec.dashEpoch,new Date(p.start).toISOString());assert.equal(spec.effects.length,2);
  await writeFile(dir+'/Petrel-motion.display.json',JSON.stringify(preset,null,2));
  await page.evaluate(async viewId=>{
    const g=orbitalGraphics;
    await g.openComparison({source:'saved',viewId,mode:'offset',offsetSeconds:4,fps:6,name:'Reverse pass',
      display:{legendVisible:false}});
    const frame=await g.pathEvents({comparison:0,waitForRender:true,includeStatus:true,signal:AbortSignal.timeout(8000)});
    if(frame.time!==g.status().time+4000||frame.partial)throw Error('Expected offset frame.');
  },p.workspace.views[1].id);
  await page.screenshot({path:dir+'/Petrel-motion-compare.png'});
  const [download,decoded]=await Promise.all([page.waitForEvent('download',{timeout:60000}),page.evaluate(async()=>{
    const width=352,height=512,times=[];
    const g=orbitalGraphics;
    const movie=await g.captureComparison(0,{format:'webm',width,height,fit:'contain',fps:6,duration:4,step:-.5,annotations:false},
      {progress:(i,n,t)=>{if(i<n)times.push(t);}});
    const url=URL.createObjectURL(movie),v=document.createElement('video');v.muted=true;
    Object.assign(document.createElement('a'),{download:'Pass.webm',href:url}).click();
    try{
      const canvas=Object.assign(document.createElement('canvas'),{width,height});
      const c=canvas.getContext('2d',{willReadFrequently:true}),counts=[],deltas=[];
      let first,frame;
      await new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=()=>reject(Error(v.error.message));v.src=url;});
      for(let i=0;i<9;i++){
        await new Promise((resolve,reject)=>{v.onseeked=resolve;v.onerror=()=>reject(Error(v.error.message));v.currentTime=(i+.25)/6;});
        c.drawImage(v,0,0);
        if(i===4)frame=canvas.toDataURL().split(',')[1];
        const pixels=c.getImageData(0,0,width,height).data;
        const mask=new Uint8Array(width*height);
        let count=0,delta=0;
        for(let a=0,j=0;a<pixels.length;a+=4,j++){
          if(pixels[a]>140&&pixels[a]-pixels[a+1]>60&&pixels[a+2]-pixels[a+1]>45){mask[j]=1;count++;}
          if(first&&first[j]!==mask[j])delta++;
        }
        first??=mask;counts.push(count);deltas.push(delta);
      }
      return {times,counts,deltas,duration:v.duration,frame,restored:g.status().time};
    }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}
  })]);
  await download.saveAs(dir+'/Petrel-motion.webm');
  const {frame,...info}=decoded;
  await writeFile(dir+'/Petrel-motion-frame.png',Buffer.from(frame,'base64'));
  console.log(JSON.stringify(info));
  assert.ok(Math.abs(info.duration-1.5)<.001);
  assert.equal(info.restored,p.start);
  assert.deepEqual(info.times,Array.from({length:9},(_,i)=>p.start+4000-i*500));
  assert.ok(info.counts.every(c=>c>90)&&info.deltas[4]>info.deltas[8]);
  await page.evaluate(()=>orbitalGraphics.closeComparison(0));
  assert.deepEqual(errors,[]);
}catch(e){
  console.log(errors.slice(0,3));await page?.screenshot({path:dir+'/Petrel-motion-error.png'}).catch(()=>{});throw e;
}finally{await browser?.close();await server.close();}
