// Guarded three-spacecraft workflow. Compact mode limits base textures
// and window size. Keep this separate from the fleet throughput benchmark.
import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import {chromium} from 'playwright-core';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-effects';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser;
try{
  browser=await chromium.launch(launchOptions);
  const page=await livePage(browser),errors=[];
  page.setDefaultTimeout(20000);
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack??e.message);});
  let startupFailure;
  page.on('console',async msg=>{
    if(msg.type()!=='error'||msg.text().startsWith('Failed to load resource'))return;
    const detail=await Promise.all(msg.args().map(a=>a.evaluate(v=>v?.stack||String(v)).catch(()=>'')));
    const message=detail.join(' ')||msg.text();
    errors.push(message);
    console.error(message);
    if(message.includes('Orbital view could not render'))startupFailure?.(Error(message));
  });
  const l=s=>page.locator(s),pane=l('#sd-graphics');
  const field=name=>pane.locator('[name="'+name+'"]');
  const click=label=>pane.getByRole('button',{name:label,exact:true}).click();
  const shot=name=>page.screenshot({path:dir+'/effects-'+name+'.png'});
  const captions=async name=>{
    const result=await page.evaluate(()=>{
      const boxes=q=>[...document.querySelectorAll(q)].map(n=>n.getBoundingClientRect()).filter(b=>b.width&&b.height);
      const labels=boxes('.workspace-markers button>span');
      const panels=boxes('#studio>.of-readouts>div,#studio>.sd-equipment-status,#studio>.sd-scenes,#studio>footer');
      const hits=labels.filter((a,i)=>[...panels,...labels.slice(0,i)].some(b=>
        a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top));
      return {labels:labels.length,overlaps:hits.length};
    });
    console.log(name,'captions',result);
    assert.equal(result.overlaps,0);
    assert.ok(result.labels>0);
  };
  async function loadScenario(name){
    if(!await l('#st-import').isVisible()){
      await l('[data-menu="File"]').click();
      await l('.sd-popup').getByRole('menuitem',{name:/New \/ Open/}).click();
    }
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
    await chooser.setFiles(fileURLToPath(new URL('../output/Graphics-manager/'+name+'.json',import.meta.url)));
  }
  async function open(){
    await l('[data-menu="View"]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/Graphics manager/}).click();
    await click('Data effects');
    await field('graphicDataTarget').selectOption('survey');
  }
  const markers=async unit=>page.waitForFunction(unit=>{
    const rows=['Arc','Marlin','Cinder'].map(name=>document.querySelector('.workspace-markers button[aria-label="'+name+'"]'));
    if(!rows.every(r=>r&&!r.hidden&&r.textContent.endsWith(unit)))return false;
    const values=key=>rows.map(r=>r.style.getPropertyValue(key));
    const [arc,low,high]=values('--marker-size').map(parseFloat);
    return low>arc&&arc>high&&new Set(values('--ink')).size===3;
  },unit);
  const compact=process.env.ORBITAL_EARTH_MEMORY==='compact';
  const group=process.env.ORBITAL_EFFECTS_GROUP||'all';
  assert.ok(['all','paths','sky'].includes(group));
  console.log('Graphics workflow',group,compact?'compact':'default');
  if(compact)await page.setViewportSize({width:1200,height:760});
  const ready=new Promise((_,reject)=>{startupFailure=reject;});
  ready.catch(()=>{});
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1'+(compact?'&earthMemory=compact':''),{waitUntil:'domcontentloaded'});
  await l('#st-import').waitFor();
  await loadScenario(group==='sky'?'Survey-timeline':'Survey-effects');
  await l('#st-list [data-key^="sat:"]').first().waitFor({timeout:45000});
  await Promise.race([globeReady(page),ready]).catch(async error=>{
    await shot('startup-error');
    console.error(await page.evaluate(()=>({view:document.querySelector('.globe-mode')?.dataset.phase,
      class:document.querySelector('#orbit-canvas')?.closest('[data-phase]')?.className,
      notice:document.querySelector('#st-status')?.textContent,errors:document.querySelector('[role=alert]')?.textContent})));
    throw error;
  });
  if(compact)assert.equal(await l('#orbit-canvas').getAttribute('data-earth-memory'),'compact');
  const complete=async()=>{
    await l('.of-paths').waitFor();
    await l('.of-path-progress').waitFor({state:'hidden'});
  };
  if(group!=='sky')await exercisePaths();
  if(group!=='paths')await exerciseSky();
  assert.deepEqual(errors,[]);
  async function exercisePaths(){
  await markers('km');await shot('globe');
  await open();
  assert.equal(await field('driver').inputValue(),'@altitude');
  await field('driverUnit').selectOption('m');
  assert.equal(Number(await field('high').inputValue()),900000);
  await field('driver-1').selectOption('@latitude');
  await shot('draft');
  await click('Cancel');await markers('km');
  await open();await field('driver-1').selectOption('@latitude');
  await click('Apply graphics');await pane.waitFor({state:'hidden'});await markers('deg');
  await page.keyboard.press('Control+z');await markers('km');
  await l('button[data-view="surface"]').click();
  await l('#world-map').waitFor();await markers('deg');await shot('map');
  await loadScenario('Survey-light-time');
  const distinct=async count=>page.waitForFunction(count=>{
    const rows=['Arc','Marlin','Cinder'].map(name=>document.querySelector('.workspace-markers button[aria-label="'+name+'"]'));
    if(!rows.every(r=>r&&!r.hidden&&r.textContent.endsWith(' ms')))return false;
    return new Set(rows.map(r=>r.textContent.split(' · ').at(-1))).size===count;
  },count);
  await distinct(3);await shot('light-time');
  await open();
  assert.equal(await field('memberInput').inputValue(),'sat:3000000403');
  assert.equal(await field('memberInput-1').inputValue(),'sat:3000000403');
  await field('memberInput-1').selectOption('');
  await click('Apply graphics');await pane.waitFor({state:'hidden'});await distinct(1);
  await page.keyboard.press('Control+z');await distinct(3);
  await l('button[data-view="surface"]').click();await l('#world-map').waitFor();
  await distinct(3);await shot('light-time-map');
  // Click Cancel on the first actual native dispatch, before the worker can
  // reply. Do not enlarge the scenario or simulate memory pressure to race it.
  await page.evaluate(async()=>{
    const {currentJobs}=await import('/compute-queue.mjs');
    const send=Worker.prototype.postMessage,stop=Worker.prototype.terminate;
    const audit=window.orbitJob={sent:0,stopped:0,replies:0};
    const jobs=()=>currentJobs().filter(j=>j.label==='Orbit events').length;
    let worker;
    Worker.prototype.terminate=function(){
      if(worker===this)audit.stopped++;
      return stop.call(this);
    };
    Worker.prototype.postMessage=function(value,...rest){
      const response=send.call(this,value,...rest);
      if(value?.request?.mode==='pathEvents'&&++audit.sent===1){
        worker=this;
        this.addEventListener('message',()=>audit.replies++);
        queueMicrotask(()=>{
          const b=document.querySelector('.of-path-progress');
          audit.active=jobs();audit.before=b.innerText;
          if(!b.hidden&&b.innerText.includes('Cancel'))b.click();
          audit.after=jobs();
        });
      }
      return response;
    };
    window.releaseAudit=()=>{
      Worker.prototype.postMessage=send;Worker.prototype.terminate=stop;
      return jobs();
    };
  });
  await loadScenario('Survey-passes');
  await l('#st-scenario span').filter({hasText:'Survey passes'}).first().waitFor({state:'attached'});
  await page.waitForFunction(()=>window.orbitJob.after!=null);
  const stopped=await page.evaluate(()=>window.orbitJob);
  console.log('Orbit event stop',stopped);
  assert.equal(stopped.active,1);assert.equal(stopped.after,0);
  assert.equal(stopped.stopped,1);assert.equal(stopped.replies,0);
  assert.equal((await page.evaluate(()=>orbitalGraphics.pathRendering())).canceled,true);
  const refused=await page.evaluate(()=>orbitalGraphics.capture({format:'png'}).then(()=>'unexpected success',e=>e.message));
  assert.match(refused,/Resume paths/);
  await shot('paths-stopped');
  await l('.of-path-progress').filter({hasText:'Resume paths'}).click();
  async function verifyHighlight(name,expected=true){
    await complete();
    // Read back the paths layer in strips. Other artwork and legends can
    // contain the same colors and must not be mistaken for an event arc.
    const pixels=await l('.of-paths').evaluate(canvas=>{
      const c=canvas.getContext('2d');
      let count=0;
      for(let y=0;y<canvas.height;y+=32){
        const rgba=c.getImageData(0,y,canvas.width,Math.min(32,canvas.height-y)).data;
        for(let i=0;i<rgba.length;i+=4)if(rgba[i+3]>80&&rgba[i]>245&&Math.abs(rgba[i+1]-100)<8&&Math.abs(rgba[i+2]-187)<8)count++;
      }
      return count;
    });
    console.log(name,'highlight pixels',pixels);
    await shot(name);
    await captions(name);
    assert.equal(pixels>0,expected);
  }
  await verifyHighlight('passes');
  const recovered=await page.evaluate(()=>({...window.orbitJob,active:window.releaseAudit()}));
  assert.ok(recovered.sent>1);assert.equal(recovered.active,0);assert.equal(recovered.replies,0);
  console.log('Orbit event restart',recovered);
  const status=await page.evaluate(()=>orbitalGraphics.pathRendering());
  assert.equal(status.active,true);assert.equal(status.partial,false);assert.equal(status.targets,3);
  assert.ok(status.pagesDrawn===status.pagesKnown&&status.pagesDrawn>0);
  await l('button[data-view="surface"]').click();await l('#world-map').waitFor();
  await verifyHighlight('passes-map');
  const legend=l('#studio>.of-readouts .sd-bindings');
  if(compact){
    const pages=[];
    for(;;){
      const data=await legend.evaluate(n=>({
        rows:Array.from(n.children).filter(r=>r.tagName!=='NAV').map(r=>r.textContent),
        overflow:n.scrollHeight-n.clientHeight,
        next:!!n.querySelector('nav button:last-child:enabled')
      }));
      assert.ok(data.rows.length>0&&data.overflow<=1,JSON.stringify(data));
      assert.ok(!pages.includes(data.rows[0]),'Legend failed to advance');
      pages.push(...data.rows);
      if(!data.next)break;
      await legend.getByRole('button',{name:'Next',exact:true}).click();
    }
    assert.ok(pages.at(-1).includes('Highlight during High pass at West'));
    assert.equal(pages.length,10);
    console.log('Legend entries',pages.length);
    await shot('legend-end');
    while(await legend.locator('nav button:first-child:enabled').count()){
      await legend.getByRole('button',{name:'Previous',exact:true}).click();
    }
    assert.equal(await legend.locator(':scope > :not(nav)').first().textContent(),pages[0]);
  }
  const form=l('#st-window');
  await l('#st-views').click();
  await form.locator('summary').filter({hasText:'Motion trails & markers'}).click();
  assert.equal(await form.locator('[name=avoidLabels]').isChecked(),true);
  await form.locator('[name=labelGap]').fill('8');
  if(compact){
    await form.locator('summary').filter({hasText:'Earth textures'}).click();
    await form.locator('[name=earthMemory]').selectOption('compact');
    await form.getByRole('button',{name:'Save browser setting'}).click();
    assert.deepEqual(await page.evaluate(()=>window.orbitalGraphics.earthMemory()),{saved:'compact',mode:'compact',active:'compact'});
  }
  await form.locator('summary').filter({hasText:'Propagated paths'}).click();
  assert.equal(await form.locator('[name=path-highlightInput]').inputValue(),'sat:3000000403');
  await form.locator('[name=path-eventMode]').selectOption('inside');
  assert.equal(await form.locator('[name=path-highlightColor]').isVisible(),false);
  const priorForm=await form.elementHandle();
  await form.getByRole('button',{name:'Apply view',exact:true}).click();
  await page.waitForFunction(old=>!old.isConnected,priorForm);
  assert.equal(await form.locator('[name=path-eventMode]').inputValue(),'inside');
  assert.equal(await form.locator('[name=labelGap]').inputValue(),'8');
  await verifyHighlight('passes-only',false);
  }
  async function exerciseSky(){
  if(group==='all')await loadScenario('Survey-timeline');
  const local=l('.sd-scene').filter({hasText:'West sky'});
  await local.locator('small').filter({hasText:'30°+'}).first().waitFor();
  await l('#st-list [data-key="sat:3000000403"]').first().click();
  await local.locator('.bottom-left').filter({hasText:/Az\s+\d/}).waitFor();
  await local.locator('.of-readouts canvas[title^="UTC"]').first().waitFor();
  await local.locator('.of-readouts small').filter({hasText:'deg · '}).first().waitFor();
  const settle=async()=>{
    await complete();
    await page.waitForFunction(()=>/fps/.test(document.querySelector('.sd-scene>small')?.textContent)&&
      !/Computing|Sampling|Partial/.test(document.querySelector('.sd-scene>small').textContent));
  };
  await settle();await shot('sky-west');
  if(compact){
    const toggle=local.locator('.of-legend-toggle'),legend=local.locator('.sd-bindings');
    assert.equal(await legend.isVisible(),false);
    await toggle.click();await legend.waitFor();
    const boxes=await legend.evaluate(n=>Array.from(n.children,item=>item.getBoundingClientRect().toJSON()).sort((a,b)=>a.top-b.top));
    assert.ok(boxes.length>1&&boxes.every((r,i)=>!i||r.top>=boxes[i-1].bottom));
    const caption=await l('.sd-equipment-status').boundingBox(),side=await local.boundingBox();
    assert.ok(caption.x+caption.width<=side.x);
    const clock=await local.locator(':scope > small').boundingBox();
    const panel=await local.locator('.bottom-right').boundingBox();
    assert.ok(panel.y+panel.height<=clock.y);
    await toggle.click();await legend.waitFor({state:'hidden'});
  }
  await local.getByRole('button',{name:'Comparison settings'}).click();
  const settings=l('.of-comparison-settings');
  await settings.locator('[name=observer]').selectOption('point:east');
  await settings.locator('[name=minElevation]').fill('45');
  await settings.locator('[name=mode]').selectOption('offset');
  await settings.locator('[name=offsetSeconds]').fill('15');
  await settings.getByRole('button',{name:'Apply',exact:true}).click();
  await local.locator('small').filter({hasText:'East terminal · 45°+'}).first().waitFor();
  await settle();await shot('sky-east');
  // Exercise real IndexedDB and video decoding.
  const recovery=await page.evaluate(async()=>{
    const {activeComparisons}=await import('/studio-scene.mjs');
    const {savedMovies,saveMovie,removeMovie}=await import('/display.mjs');
    const api=activeComparisons(),sky=api.describe().find(p=>p.camera.view==='sky');
    const abort=new AbortController();
    let id,url,video;
    try{
      await api.capture(sky.index,{format:'webm',width:256,height:144,step:1,duration:2,fps:5},
        {recovery:true,signal:abort.signal,onCheckpoint:r=>{
          id=r.id;
          if(r.count===1)abort.abort();
        }}).then(()=>{throw Error('Expected cancellation');},e=>{if(e.name!=='AbortError')throw e;});
      const partial=(await savedMovies()).find(r=>r.id===id);
      const resumed=[];
      const complete=await api.capture(sky.index,{},{
        recovery:id,progress:(n,total,time,shot,phase)=>{if(phase==='Rendering')resumed.push(n);}
      });
      const file=await saveMovie(id);
      url=URL.createObjectURL(file);
      video=document.createElement('video');
      await new Promise((resolve,reject)=>{
        video.onloadeddata=resolve;video.onerror=()=>reject(Error('Recovered video cannot decode.'));
        video.muted=true;video.preload='auto';video.src=url;
      });
      return {partial:partial.count,total:complete.count,resumed,width:video.videoWidth,height:video.videoHeight,duration:video.duration};
    }finally{
      if(video){video.removeAttribute('src');video.load();}
      if(url)URL.revokeObjectURL(url);
      if(id)await removeMovie(id);
    }
  });
  assert.deepEqual(recovery.resumed,[1,2]);assert.equal(recovery.partial,1);assert.equal(recovery.total,3);
  assert.equal(recovery.width,256);assert.equal(recovery.height,144);assert.ok(Math.abs(recovery.duration-.6)<.002);
  console.log('Movie recovery',JSON.stringify(recovery));
  }
}finally{await browser?.close();await server.close();}
