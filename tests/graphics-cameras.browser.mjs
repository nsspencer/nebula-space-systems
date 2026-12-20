// Run the globe and ride workflows in separate guarded jobs.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);
const mode=process.env.ORBITAL_EXPORT_GROUP??'globe',ride=mode==='ride';
assert.ok(['globe','ride'].includes(mode));
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-cameras';
await mkdir(dir,{recursive:true});
const app=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  page.setDefaultTimeout(16000);
  await page.setViewportSize({width:1080,height:700});
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource'))errors.push(m.text());});
  const ui=page.locator('#live-graphics'),preview=ui.locator('.of-preview');
  const button=(root,name)=>root.getByRole('button',{name,exact:true});
  const input=name=>ui.locator('[name="'+name+'"]').first();
  const state=()=>page.evaluate(()=>orbitalGraphics.status());
  const shot=name=>page.screenshot({path:dir+'/camera-'+mode+'-'+name+'.png'});
  const click=id=>page.locator('#'+id).click();
  await page.goto(app.url+'/?sat=25544&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  await globeReady(page);
  if(ride){await click('globe-fly');await page.locator('#ride-graphics').waitFor();}
  await click('orbit-custom-rate');await button(page,'Pause here').click();
  await page.locator('#orbit-mode').filter({hasText:'PAUSED'}).waitFor({state:'attached'});
  await click(ride?'ride-graphics':'map-options');
  const section=title=>ui.locator('summary').filter({hasText:title}).first().click();
  await section('On-screen text');
  await button(ui,'＋ Add text').click();
  await input('blockText').fill('REVIEW   /   {clock} UTC\n{name}   {altitude|1} km');
  await section('On-screen text');
  await section('Presentation & export');
  await input('output-format').selectOption('webm');
  for(const [key,value] of Object.entries({width:640,height:400,step:10,duration:40,fps:5,quality:95}))
    await input('output-'+key).fill(String(value));
  await button(ui,'+ Add shot').click();
  await input('shot-name').fill('Flyby');
  for(const key of ['from','to']){
    const field=input('shot-'+key);
    await field.focus();await field.selectOption({label:'Current camera'});
  }
  await section('Edit end pose');
  for(const [key,value] of Object.entries({q0:.1,q1:.55,q2:.1,q3:1,zoom:ride?.25:-.4}))
    await input('shot-to-'+key).fill(String(value));
  await button(ui,'Normalize rotation').click();
  const configured=await state();
  const dest=configured.display.capture.shots[0].to;
  assert.equal(dest.view,mode);
  assert.ok(Math.abs(Math.hypot(...dest.rotation)-1)<1e-10);
  await button(ui,'Add return shot').click();
  const before=await state();
  assert.equal(before.display.capture.shots.length,2);
  assert.equal(before.time,configured.time);
  await page.evaluate(()=>{
    const proto=CanvasRenderingContext2D.prototype,copy=proto.drawImage;
    window.audit=[];
    proto.drawImage=function(source,...args){
      if(source.id==='orbit-canvas'&&!this.canvas.isConnected){
        const {camera,time}=orbitalGraphics.status();
        window.audit.push({q:camera.rotation,z:camera.zoom,time});
      }
      return copy.call(this,source,...args);
    };
  });
  const ready=async number=>{
    await preview.locator('small').filter({hasText:'Preview ready'}).filter({hasText:' · '+number+' / 10'}).waitFor();
    await preview.locator('canvas').waitFor();
    await button(preview,'Preview frame').waitFor();
    const snapshot=await state();
    assert.equal(snapshot.time,before.time);
    assert.deepEqual(snapshot.camera.rotation,before.camera.rotation);
    assert.equal(snapshot.camera.zoom,before.camera.zoom);
    const png=await preview.locator('canvas').evaluate(n=>n.toDataURL().split(',')[1]);
    await writeFile(dir+'/camera-'+mode+'-'+number+'.png',Buffer.from(png,'base64'));
  };
  await button(ui,'Preview end').first().click();await ready(5);
  await preview.scrollIntoViewIfNeeded();await shot('preview');
  await button(preview,'Next frame').click();await ready(6);
  const jump=preview.getByRole('textbox',{name:'Frame number'});
  await jump.fill('8');await jump.press('Enter');await ready(8);
  const range=preview.getByRole('slider');
  await range.press('Home');await ready(1);
  const [movie,result]=await Promise.all([page.waitForEvent('download',{timeout:40000}),page.evaluate(async()=>{
    const previews=window.audit;
    window.audit=[];
    const blob=await orbitalGraphics.capture();
    const frames=window.audit;window.audit=[];
    const url=URL.createObjectURL(blob),v=document.createElement('video');
    Object.assign(document.createElement('a'),{download:'flyby.webm',href:url}).click();
    try{
      await new Promise((ok,fail)=>{v.onloadeddata=ok;v.onerror=()=>fail(Error(v.error.message));v.src=url;});
      const c=new OffscreenCanvas(128,80).getContext('2d',{willReadFrequently:true}),raster=[];
      for(let i=0;i<10;i++){
        await new Promise(ok=>{v.onseeked=ok;v.currentTime=(i+.25)/5;});
        c.drawImage(v,0,0,128,80);raster.push(c.getImageData(0,0,128,80).data);
      }
      const mae=(a,b)=>a.reduce((sum,x,k)=>sum+Math.abs(x-b[k]),0)/a.length;
      const clipChange=mae(raster[0],raster[4]),reverse=raster.slice(0,5).map((r,i)=>mae(r,raster[9-i]));
      const check=await orbitalGraphics.capture({},{previewFrame:8});
      const image=await createImageBitmap(check);c.drawImage(image,0,0,128,80);image.close();
      const previewError=mae(raster[7],c.getImageData(0,0,128,80).data);
      return {previews,frames,clipChange,reverse,previewError,duration:v.duration,previewType:check.type};
    }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}
  })]);
  await movie.saveAs(dir+'/camera-'+mode+'.webm');
  const {previews,frames,...metrics}=result;
  console.log(mode,'movie and preview',metrics);
  assert.equal(metrics.duration,2);
  assert.equal(metrics.previewType,'image/png');
  assert.equal(frames.length,10);assert.equal(previews.length,4);
  const sameRotation=(a,b)=>Math.abs(1-Math.abs(a.reduce((sum,x,i)=>sum+x*b[i],0)))<1e-8;
  assert.ok(sameRotation(frames[4].q,dest.rotation)&&sameRotation(frames[0].q,before.camera.rotation));
  for(const [index,frame] of frames.entries()){
    const j=Math.min(index,9-index),u=j/4;
    assert.equal(frame.time,before.time+j*10000);
    assert.ok(Math.abs(frame.z-(before.camera.zoom+(dest.zoom-before.camera.zoom)*u*u*(3-2*u)))<1e-8);
    assert.ok(sameRotation(frame.q,frames[9-index].q));
  }
  assert.deepEqual(previews,[frames[4],frames[5],frames[7],frames[0]]);
  assert.ok(metrics.clipChange>2);
  assert.ok(Math.max(...metrics.reverse,metrics.previewError)<metrics.clipChange*.55);
  assert.deepEqual(errors,[]);
  console.log('Verified pose edits, cut, direct seek, slider, restored camera and paused clock.');
}catch(error){
  console.error(errors,await page?.locator('.of-preview small').allTextContents().catch(()=>[]));
  await page?.screenshot({path:dir+'/camera-'+mode+'-error.png'}).catch(()=>{});
  throw error;
}finally{await browser?.close();await app.close();}
