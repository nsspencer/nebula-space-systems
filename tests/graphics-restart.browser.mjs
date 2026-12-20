// Restart an isolated browser profile at the same local origin. Never
// navigate, resize or close a personal browser window.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,realpath,rm} from 'node:fs/promises';
import {dirname,join,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-restart';
await mkdir(dir,{recursive:true});
const root=await realpath(dir),profile=await mkdtemp(join(root,'restart-profile-'));
let context,server,page;
const errors=[];
async function open(){
  context=await chromium.launchPersistentContext(profile,{...launchOptions,
    viewport:{width:1080,height:680},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  const initial=context.pages();
  page=await livePage(context);
  for(const p of initial)await p.close();
  page.setDefaultTimeout(13000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const input=page.locator('#st-import');
  await page.locator('#st-import:visible,[data-menu="File"]:visible').first().waitFor();
  if(!await input.isVisible()){
    await page.locator('[data-menu="File"]').click();
    await page.locator('.sd-popup').getByRole('menuitem',{name:/New \/ Open/}).click();
  }
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),input.click()]);
  await chooser.setFiles(fileURLToPath(new URL('../output/Graphics-manager/Survey-timeline.json',import.meta.url)));
  await globeReady(page);
  await page.locator('#st-list [data-key="sat:3000000403"]').first().click();
  await page.locator('.sd-scene .bottom-left').filter({hasText:/Az\s+\d/}).waitFor();
  await page.waitForFunction(async()=>!!(await orbitalGraphics.comparisons())[0]?.renderedTime);
}
async function prefix(id){
  const handle=await page.evaluateHandle(async id=>orbitalGraphics.saveMovie(id,{first:1,last:2}),id);
  try{
    const encoded=await handle.evaluate(async b=>new Promise((ok,fail)=>{
      const reader=new FileReader();reader.onload=()=>ok(reader.result.split(',')[1]);reader.onerror=fail;reader.readAsDataURL(b);
    }));
    return Buffer.from(encoded,'base64');
  }finally{await handle.dispose();}
}
try{
  server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
  await open();
  const id=await page.evaluate(async()=>{
    const stop=new AbortController();let id;
    try{
      await orbitalGraphics.captureComparison(0,{format:'webm',fps:5,width:320,height:180,duration:5,step:-1},
        {recovery:true,signal:stop.signal,onCheckpoint:job=>{id=job.id;if(job.count===2)stop.abort();}});
      throw Error('Did not stop after the second frame');
    }catch(e){if(e.name!=='AbortError')throw e;}
    return id;
  });
  const original=await prefix(id);
  assert.ok(original.length>512);
  await context.close();context=null;
  console.log('Closed first browser after 2 frames. Saved prefix bytes',original.length);
  await open();
  const jobs=()=>page.evaluate(()=>orbitalGraphics.savedMovies());
  const [job]=await jobs();
  assert.deepEqual([job.id,job.count,job.total],[id,2,6]);
  assert.ok((await prefix(id)).equals(original));
  const info=await page.evaluate(()=>orbitalGraphics.comparisons());
  const station=info[0].camera.observer;
  await page.evaluate(()=>orbitalGraphics.styleComparison(0,{observer:'point:east'}));
  await assert.rejects(page.evaluate(id=>orbitalGraphics.captureComparison(0,{}, {recovery:id}),id),/changed/);
  assert.equal((await jobs())[0].count,2);
  await page.evaluate(observer=>orbitalGraphics.styleComparison(0,{observer}),station);
  const button=(host,name)=>host.getByRole('button',{name,exact:true});
  await button(page,'Comparison settings').click();
  const form=page.locator('.of-comparison-settings');
  await form.locator('summary').filter({hasText:'Presentation & export'}).click();
  const summary=form.locator('summary').filter({hasText:'Movie recovery'});
  await summary.click();
  const recovery=summary.locator('..');
  await recovery.locator('[name=recovery-id]').selectOption(id);
  await recovery.scrollIntoViewIfNeeded();
  await recovery.getByText(/2 of 6 frames/).waitFor();
  await page.screenshot({path:join(dir,'restart-partial.png')});
  await button(recovery,'Resume').click();
  await form.getByText(/All 6 frames are in Movie recovery/).waitFor();
  await page.waitForFunction(()=>document.querySelector('.of-comparison-settings [name=lastFrame]')?.value==='6');
  await recovery.getByText(/6 of 6 frames/).waitFor();
  await recovery.scrollIntoViewIfNeeded();
  assert.equal((await jobs())[0].count,6);
  assert.ok((await prefix(id)).equals(original));
  await page.screenshot({path:join(dir,'restart-complete.png')});
  const [download]=await Promise.all([page.waitForEvent('download'),button(recovery,'Save frames').click()]);
  const file=join(dir,'restart-sky.webm');
  await download.saveAs(file);
  const input=await page.evaluateHandle(()=>Object.assign(document.createElement('input'),{type:'file'}));
  await input.setInputFiles(file);
  const result=await input.evaluate(async input=>{
    const video=document.createElement('video'),url=URL.createObjectURL(input.files[0]);
    try{
      await new Promise((ok,fail)=>{video.onloadeddata=ok;video.onerror=()=>fail(Error(video.error.message));video.src=url;});
      const c=new OffscreenCanvas(320,180).getContext('2d',{willReadFrequently:true});
      let last,changed=0;
      for(let i=0;i<6;i++){
        await new Promise(ok=>{video.onseeked=ok;video.currentTime=(i+.25)/5;});
        c.drawImage(video,0,0);const bytes=c.getImageData(0,0,320,180).data;
        if(last&&last.some((x,j)=>x!==bytes[j]))changed++;
        last=bytes;
      }
      return [video.videoWidth,video.videoHeight,video.duration,changed];
    }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
  });
  assert.deepEqual(result,[320,180,1.2,5]);
  await page.evaluate(id=>orbitalGraphics.removeMovie(id),id);
  assert.deepEqual(await jobs(),[]);
  assert.deepEqual(errors,[]);
  console.log('Second browser rejected changed observer, restored original 2 frames byte for byte and completed 6 reverse frames through GUI. Decoded',result);
}catch(error){
  console.error(errors,await page?.locator('.of-comparison-settings [role=status]').allTextContents().catch(()=>[]));
  await page?.screenshot({path:join(dir,'restart-error.png')}).catch(()=>{});
  throw error;
}finally{
  await context?.close();await server?.close();
  const owned=await realpath(profile);
  if(owned===profile&&dirname(owned)===root&&/^restart-profile-[a-z0-9]{6}$/i.test(basename(owned)))
    await rm(owned,{recursive:true,maxRetries:3,retryDelay:200});
}
