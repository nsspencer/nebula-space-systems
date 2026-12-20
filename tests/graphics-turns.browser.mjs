import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {Quaternion,Vector3} from 'three';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);
const mode=process.env.ORBITAL_EXPORT_GROUP??'globe',ride=mode==='ride';
assert.ok(['globe','ride'].includes(mode));
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-turns';
await mkdir(dir,{recursive:true});
const app=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
const errors=[],base=dir+'/Revolve-'+mode;
let browser,page;
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  page.setDefaultTimeout(13500);await page.setViewportSize({width:908,height:604});
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  const ui=page.locator('#live-graphics');
  const button=(root,name)=>root.getByRole('button',{name,exact:true});
  const field=name=>ui.locator('[name="'+name+'"]').first();
  const click=id=>page.locator('#'+id).click();
  await page.goto(app.url+'/?sat=25544&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  await globeReady(page);
  if(ride){await click('globe-fly');await page.locator('#ride-graphics').waitFor();}
  await click('orbit-custom-rate');await button(page,'Pause here').click();
  await page.locator('#orbit-mode').filter({hasText:'PAUSED'}).waitFor({state:'attached'});
  await click(ride?'ride-graphics':'map-options');
  const section=title=>ui.locator('summary').filter({hasText:title}).first().click();
  await section('On-screen text');await button(ui,'＋ Add text').click();
  await field('blockText').fill('ORBIT REVIEW   /   {clock} UTC\n{name}   {altitude|1} km');
  await section('On-screen text');await section('Presentation & export');
  await field('output-format').selectOption('webm');
  for(const [key,value] of Object.entries({width:704,height:448,fps:16,quality:95}))
    await field('output-'+key).fill(String(value));
  await button(ui,'+ Add shot').click();
  await field('shot-name').fill('Revolve');await field('shot-timing').selectOption('freeze');
  await field('shot-frameCount').fill('65');await field('shot-from').focus();
  await field('shot-from').selectOption({label:'Current camera'});
  await field('shot-turns').fill(ride?'-1':'1');
  assert.equal(await field('shot-turnAxis').inputValue(),ride?'up':'north');
  await field('shot-transition').selectOption('smooth');
  await field('shot-turnAxis').evaluate(n=>n.scrollIntoView({block:'center'}));
  await page.screenshot({path:base+'-editor.png'});
  const state=()=>page.evaluate(()=>orbitalGraphics.status()),before=await state();
  const shot=before.display.capture.shots[0];
  assert.equal(shot.from.view,mode);assert.equal(shot.turns,ride?-1:1);
  await writeFile(base+'.json',JSON.stringify(before.display.capture,null,2));
  const [movie,report]=await Promise.all([page.waitForEvent('download',{timeout:80000}),page.evaluate(async()=>{
    const g=orbitalGraphics,frames=[];
    const blob=await g.capture({},{onFrame:({time,camera,fraction,readouts})=>frames.push({time,q:camera.rotation,fraction,clock:readouts.blocks[0].text})});
    const url=URL.createObjectURL(blob),video=document.createElement('video');video.muted=true;
    Object.assign(document.createElement('a'),{href:url,download:'Revolve.webm'}).click();
    const ctx=new OffscreenCanvas(176,112).getContext('2d',{willReadFrequently:true});
    let first,loop,half;
    const mae=data=>data.reduce((s,v,i)=>s+Math.abs(v-first[i]),0)/data.length;
    try{
      await new Promise((ok,bad)=>{video.onloadeddata=ok;video.onerror=()=>bad(Error(video.error.message));video.src=url;});
      for(const i of [0,32,64]){
        await new Promise((ok,bad)=>{video.onseeked=ok;video.onerror=bad;video.currentTime=(i+.25)/16;});
        ctx.drawImage(video,0,0,176,112);
        const data=ctx.getImageData(0,0,176,112).data;
        if(!i)first=data;else if(i===32)half=mae(data);else loop=mae(data);
      }
      return {frames,loop,half,duration:video.duration};
    }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
  })]);
  await movie.saveAs(base+'.webm');
  const {frames,...checks}=report;
  console.log(mode,checks,frames[0],frames[32]);assert.equal(frames.length,65);
  assert.ok(Math.abs(checks.duration-65/16)<.002);
  const initial=new Quaternion().fromArray(shot.from.rotation);
  let peak=0;
  for(const [j,f] of frames.entries()){
    assert.equal(f.time,Math.round(before.time));assert.equal(f.fraction,j/64);assert.equal(f.clock,frames[0].clock);
    const t=f.fraction,angle=shot.turns*2*Math.PI*t*t*(3-2*t);
    const spin=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),angle);
    const expected=ride?initial.clone().multiply(spin):initial.clone().premultiply(spin);
    peak=Math.max(peak,Math.abs(1-Math.abs(expected.dot(new Quaternion().fromArray(f.q)))));
  }
  console.log('Rotation residual',peak);
  assert.ok(peak<1e-10&&checks.half>1&&checks.loop<checks.half*.5);
  const after=await state();
  assert.equal(after.time,before.time);assert.deepEqual(after.camera.rotation,before.camera.rotation);
  const [download,pose]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    const frames=[];
    const img=await orbitalGraphics.capture({},{previewFrame:33,onFrame:f=>frames.push(f)});
    const url=URL.createObjectURL(img);
    Object.assign(document.createElement('a'),{href:url,download:'Half.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1200);return frames[0].camera;
  })]);
  await download.saveAs(base+'-half.png');
  assert.deepEqual(pose.rotation,frames[32].q);assert.deepEqual(errors,[]);
}catch(error){console.error(errors.slice(0,4));await page?.screenshot({path:base+'-error.png'}).catch(()=>{});throw error;}
finally{await browser?.close();await app.close();}
