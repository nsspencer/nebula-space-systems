// Import the project created by graphics-sweep into a fresh profile.
// All timestamps coincide, so resumption must use frame number alone.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-sweep';
const file=dir+'/Quay.json';
const project=JSON.parse(await readFile(file,'utf8')).project;
const saved=project.workspace.views.find(v=>v.display?.capturePresets?.[0]?.name==='At one instant');
assert.ok(saved);
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);
  const page=await livePage(browser);
  await page.setViewportSize({width:1020,height:654});page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  await chooser.setFiles(file);await page.locator('#world-map').waitFor();
  const data=await page.evaluate(async({viewId,time})=>{
    const g=orbitalGraphics;
    const pane=await g.openComparison({source:'saved',viewId,mode:'fixed',time,fps:5});
    const state=async()=>{
      const main=g.status(),p=(await g.comparisons())[pane.index];
      return [main.camera,main.time,p.camera,p.time];
    };
    const before=await state();
    const preset=g.status().display.capturePresets.find(x=>x.name==='At one instant');
    const original=preset.settings.shots.map(s=>[s.frameCount,s.turns]);
    const settings={...preset.settings,width:384,height:240,shots:preset.settings.shots.map(s=>({...s,frameCount:13}))};
    const abort=new AbortController(),frames=[];
    let id,url,video,resuming=false;
    const onFrame=({index,time,shotFrame,shotFrames,fraction,camera,readouts})=>{
      frames.push({index,time,shotFrame,shotFrames,fraction,x:camera.map.x,resuming,clock:readouts.blocks[0]?.text});
    };
    try{
      await g.captureComparison(pane.index,settings,{recovery:true,signal:abort.signal,onFrame,
        onCheckpoint:r=>{id=r.id;if(r.count===5)abort.abort();}
      }).then(()=>{throw Error('Cancellation failed');},e=>{if(e.name!=='AbortError')throw e;});
      const partial=(await g.savedMovies()).find(r=>r.id===id).count;
      const interrupted=await state();
      resuming=true;
      const result=await g.captureComparison(pane.index,{},{recovery:id,onFrame});
      url=URL.createObjectURL(await g.saveMovie(id));
      video=document.createElement('video');video.muted=true;
      await new Promise((ok,bad)=>{video.onloadeddata=ok;video.onerror=()=>bad(Error(video.error.message));video.src=url;});
      const ctx=new OffscreenCanvas(160,100).getContext('2d',{willReadFrequently:true}),images=[];
      for(let i=0;i<26;i++){
        await new Promise((ok,bad)=>{video.onseeked=ok;video.onerror=bad;video.currentTime=(i+.25)/12;});
        ctx.drawImage(video,0,0,160,100);images.push(ctx.getImageData(0,0,160,100).data);
      }
      const mae=(i,j)=>images[i].reduce((a,v,k)=>a+Math.abs(v-images[j][k]),0)/images[i].length;
      return {original,before,interrupted,after:await state(),frames,partial,count:result.count,duration:video.duration,
        mirror:Math.max(...Array.from({length:13},(_,i)=>mae(i,25-i))),half:mae(0,6),restart:mae(4,5)};
    }finally{
      if(video){video.removeAttribute('src');video.load();}
      if(url)URL.revokeObjectURL(url);
      if(id)await g.removeMovie(id);
    }
  },{viewId:saved.id,time:project.start+60000});
  await writeFile(dir+'/Quay-recovery.json',JSON.stringify(data,null,2));
  const {before,after,interrupted,frames,...stats}=data;
  console.log(stats);
  assert.deepEqual(data.original,[[37,1],[37,-1]]);
  assert.deepEqual(before,interrupted);assert.deepEqual(after,before);
  assert.equal(data.partial,5);assert.equal(data.count,26);
  assert.equal(frames.length,26);
  for(const [i,f] of frames.entries()){
    assert.equal(f.index,i);assert.equal(f.time,project.start+60000);assert.equal(f.resuming,i>=5);
    assert.equal(f.shotFrame,i%13);assert.equal(f.shotFrames,13);
    assert.equal(f.fraction,(i%13)/12);assert.match(f.clock,/10:01:00/);
    const dx=f.x-frames[0].x-Math.min(i,25-i)/12;
    assert.ok(Math.abs(dx-Math.round(dx))<1e-9);
  }
  assert.ok(Math.abs(data.duration-26/12)<.002);
  assert.ok(data.half>4&&data.restart>2&&data.mirror<data.half/4);
  assert.deepEqual(errors,[]);
}finally{await browser?.close();await app.close();}
