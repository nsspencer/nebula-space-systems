import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-sweep';
await mkdir(dir,{recursive:true});
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],l=s=>page.locator(s),click=id=>l('#'+id).click();
const shot=name=>page.screenshot({path:dir+'/Quay-'+name+'.png'});
const status=()=>page.evaluate(()=>orbitalGraphics.status());
const button=(node,name)=>node.getByRole('button',{name,exact:true});
const fill=async(root,fields)=>{for(const [k,v] of Object.entries(fields))await l(root+' [name="'+k+'"]').fill(String(v));};
const seek=async time=>{
  await l('#st-time').evaluate((n,time)=>{n.value=time;n.dispatchEvent(new Event('input',{bubbles:true}));},time);
  await page.waitForFunction(time=>orbitalGraphics.status().time===time,time);
  await page.evaluate(()=>orbitalGraphics.pathEvents({waitForRender:true,signal:AbortSignal.timeout(4000)}));
};
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1020,height:654});page.setDefaultTimeout(9000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(app.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  const epoch=Date.UTC(2027,2,8,10);
  await fill('#st-create',{name:'Quay relay',epoch:'2027-03-08T10:00',start:'2027-03-08T10:00',end:'2027-03-09T10:00'});
  await l('#st-create [type=submit]').click();
  await click('st-insert');await click('st-vehicle');
  await l('#mission [name=sourceType]').selectOption('elliptical');
  await l('#mission [name=propagator]').selectOption('two-body');
  await fill('#mission',{vehicleName:'Quay 1',perigeeKm:35750,apogeeKm:35822,inclination:3,raan:15,argument:0,anomaly:50});
  await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
  await click('st-views');await click('st-add-map');
  await fill('#st-window',{name:'Longitude review'});
  await button(l('#st-window'),'Add window').click();
  await l('#world-map').waitFor();
  const cam=l('#sd-camera'),capture=button(cam,'Capture at clock');
  await click('st-camera');await capture.click();
  await seek(epoch+240000);await capture.click();
  const turns=cam.locator('[name="turns-'+epoch+'"]');
  await turns.fill('-1');await turns.blur();
  await cam.locator('[name="transition-'+epoch+'"]').selectOption('linear');
  await shot('keys');
  await button(cam,'Follow clock').click();
  await seek(epoch+60000);
  const move=(await status()).camera.map;
  console.log('Quarter turn',move);
  assert.ok(Math.abs(move.x-.25)<1e-8);
  await seek(epoch);await click('st-camera');await button(cam,'Free orbit').click();
  await click('st-views');
  const form=l('#st-window'),field=name=>form.locator('[name="'+name+'"]').first();
  const section=async title=>{
    const s=form.locator('summary').filter({hasText:title}).first();
    if(!await s.evaluate(n=>n.parentElement.open))await s.click();
  };
  await section('On-screen text');await button(form,'＋ Add text').click();
  await field('blockText').fill('QUAY   /   {clock} UTC');
  await section('Presentation & export');await field('output-format').selectOption('webm');
  for(const [k,v] of Object.entries({width:640,height:360,quality:94,fps:12,fit:'map'})){
    if(k==='fit')await field('output-fit').selectOption(v);
    else await field('output-'+k).fill(String(v));
  }
  await button(form,'+ Add shot').click();
  await field('shot-name').fill('East sweep');await field('shot-timing').selectOption('freeze');
  await field('shot-frameCount').fill('37');
  await field('shot-from').focus();await field('shot-from').selectOption({label:'Current camera'});
  await field('shot-to').focus();await field('shot-to').selectOption({label:'Current camera'});
  await field('shot-transition').selectOption('hold');
  assert.equal(await field('shot-turns').isDisabled(),true);
  await field('shot-to').selectOption('');
  await field('shot-transition').selectOption('linear');
  await field('shot-turns').fill('1');
  for(const value of ['hold','cut-in'])assert.ok(await field('shot-transition').locator('[value="'+value+'"]').isDisabled());
  await field('shot-transition').selectOption('linear');
  await field('shot-timing').evaluate(n=>n.scrollIntoView({block:'center'}));await shot('editor');
  await button(form,'+ Add shot').click();
  const next=form.locator('.of-shot').last();
  assert.equal(await next.locator('[name=shot-timing]').inputValue(),'freeze');
  assert.equal(await next.locator('[name=shot-frameCount]').inputValue(),'37');
  await next.locator('[name=shot-timing]').selectOption('frames');
  assert.ok(Number(await next.locator('[name=shot-duration]').inputValue())>0);
  await button(next,'Remove shot').click();
  await button(form,'Add return shot').click();
  assert.equal(await form.locator('[name=shot-turns]').last().inputValue(),'-1');
  assert.equal(await form.locator('[name=shot-timing]').last().inputValue(),'freeze');
  await field('export-name').fill('At one instant');await button(form,'Save as new').click();
  const previous=await form.elementHandle();await form.locator('[type=submit]').click();
  await page.waitForFunction(n=>!n.isConnected,previous);
  const before=await status();
  assert.equal(before.display.capture.shots.length,2);
  assert.equal(before.display.capture.shots[0].duration,0);
  const [movie,data]=await Promise.all([page.waitForEvent('download',{timeout:60000}),page.evaluate(async()=>{
    const frames=[],g=orbitalGraphics;
    const blob=await g.capture({preset:'At one instant'},{onFrame:({time,shotFrame,shotFrames,fraction,camera,readouts})=>
      frames.push({time,shotFrame,shotFrames,fraction,x:camera.map.x,clock:readouts.blocks[0]?.text})});
    const url=URL.createObjectURL(blob),video=document.createElement('video');video.muted=true;
    Object.assign(document.createElement('a'),{href:url,download:'Quay.webm'}).click();
    const ctx=new OffscreenCanvas(160,90).getContext('2d',{willReadFrequently:true});
    const samples=[];
    try{
      await new Promise((ok,bad)=>{video.onloadeddata=ok;video.onerror=()=>bad(Error(video.error.message));video.src=url;});
      for(let i=0;i<frames.length;i++){
        await new Promise((ok,bad)=>{video.onseeked=ok;video.onerror=bad;video.currentTime=(i+.25)/12;});
        ctx.drawImage(video,0,0,160,90);samples.push(ctx.getImageData(0,0,160,90).data);
      }
      const error=(i,j)=>samples[i].reduce((a,v,k)=>a+Math.abs(v-samples[j][k]),0)/samples[i].length;
      return {frames,duration:video.duration,loop:error(0,36),half:error(0,18),mirror:Math.max(...Array.from({length:37},(_,i)=>error(i,73-i)))};
    }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
  })]);
  await movie.saveAs(dir+'/Quay.webm');
  const {frames,...decoded}=data;
  await writeFile(dir+'/Quay-frames.json',JSON.stringify(data,null,2));
  console.log('Decoded',decoded,frames.length,frames[9]);
  assert.equal(frames.length,74);assert.ok(Math.abs(decoded.duration-74/12)<.002);
  for(const [i,f] of frames.entries()){
    assert.equal(f.time,epoch);assert.equal(f.shotFrame,i%37);assert.equal(f.shotFrames,37);
    assert.equal(f.fraction,i%37/36);assert.match(f.clock,/10:00:00/);
    const shift=f.x-before.camera.map.x-Math.min(i,73-i)/36;
    assert.ok(Math.abs(shift-Math.round(shift))<1e-9);
  }
  assert.ok(decoded.half>3&&decoded.mirror<decoded.half/4&&decoded.loop<decoded.half/4);
  const after=await status();assert.equal(after.time,before.time);assert.deepEqual(after.camera.map,before.camera.map);
  await click('st-files');await l('#st-inspect input[type=checkbox]').check();
  const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
  await file.saveAs(dir+'/Quay.json');
  const p=JSON.parse(await readFile(dir+'/Quay.json','utf8')).project;
  assert.equal(p.workspace.desk.cameras.keyframes[0].turns,-1);
  assert.ok(p.workspace.views.some(v=>v.display?.capturePresets?.[0]?.settings.shots[1].turns===-1));
  assert.deepEqual(errors,[]);
}catch(error){console.log(errors.slice(0,3));if(page)await shot('error').catch(()=>{});throw error;}
finally{await browser?.close();await app.close();}
