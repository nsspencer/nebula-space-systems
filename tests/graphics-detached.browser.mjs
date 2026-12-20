// One local browser and one same-origin child. The guarded job also owns
// the ephemeral server. No desktop placement permission is required.
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-detached';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page,child;
const errors=[];
const button=(parent,name)=>parent.getByRole('button',{name,exact:true});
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
  if(compact)await page.setViewportSize({width:960,height:620});
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1'+(compact?'&earthMemory=compact':''),{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  await chooser.setFiles(fileURLToPath(new URL('../output/Graphics-manager/Survey-timeline.json',import.meta.url)));
  await globeReady(page);
  await page.locator('#st-list [data-key="sat:3000000403"]').first().click();
  const pane=page.locator('.sd-scene'),state=()=>page.evaluate(async()=>(await window.orbitalGraphics.comparisons())[0]);
  await pane.locator(':scope > small').filter({hasText:'00:01:00 UTC'}).waitFor();
  const initial=await state(),master=Number(await page.locator('#st-time').inputValue());
  assert.equal(initial.detached,false);
  const group=process.env.ORBITAL_EXPORT_GROUP;
  let start;
  if(group!=='projections'){
    const detach=async()=>{
      [child]=await Promise.all([page.context().waitForEvent('page'),button(pane,'Detach').click()]);
      listen(child);
      await child.setViewportSize({width:780,height:580});
      await child.locator('.sd-scene>.of-readouts .bottom-right canvas').waitFor();
      assert.ok(await child.evaluate(()=>window.opener===null));
      assert.equal(await pane.count(),0);
      assert.equal((await state()).detached,true);
    };
    const sync=async time=>{
      await child.waitForFunction(iso=>document.querySelector('.sm-bar time')?.dateTime===iso,new Date(time).toISOString());
      const info=await state();
      assert.equal(info.renderedTime,time);
      assert.equal(info.time,time);
    };
    const settings=async()=>{
      await button(child,'Comparison settings').click();
      const form=child.locator('dialog .of-comparison-settings');await form.waitFor();
      return form;
    };
    await detach();
    await sync(master);
    let form=await settings();
    await form.locator('[name=name]').fill('East offset');
    await form.locator('[name=observer]').selectOption('point:east');
    await form.locator('[name=minElevation]').fill('45');
    await form.locator('[name=mode]').selectOption('offset');
    await form.locator('[name=offsetSeconds]').fill('15');
    await button(form,'Apply').click();
    await sync(master+15000);
    assert.match(await child.title(),/^East offset/);
    const screen=child.locator('.sd-scene');
    await screen.locator('small').filter({hasText:'East terminal · 45°+'}).waitFor();
    const boxes=await screen.evaluate(n=>{
      const rect=q=>n.querySelector(q).getBoundingClientRect().toJSON();
      return {canvas:rect(':scope > canvas'),header:rect('.sd-scene-head'),footer:rect(':scope > small'),
        chart:rect('.bottom-right canvas'),caption:rect('.bottom-left'),layout:getComputedStyle(n.querySelector('.of-readouts')).position};
    });
    assert.equal(boxes.layout,'absolute');
    assert.ok(boxes.canvas.height>300&&boxes.canvas.top>=boxes.header.bottom);
    for(const box of [boxes.caption,boxes.chart]){
      assert.ok(box.width>0&&box.top>=boxes.canvas.top&&box.bottom<=boxes.footer.top);
    }
    await button(screen,'Pause').click();
    await page.locator('#st-time').press('Home');
    start=Number(await page.locator('#st-time').inputValue());
    assert.ok(start<master);
    await sync(master+15000);
    assert.equal((await state()).mode,'fixed');
    await child.screenshot({path:dir+'/detached-sky.png'});
    // Simulate dragging the paused child to a second display. Keep the
    // viewport dimensions unchanged so a CSS resize cannot mask the bug.
    const metrics=await child.context().newCDPSession(child);
    try{
      for(const deviceScaleFactor of [1.25,1]){
        await metrics.send('Emulation.setDeviceMetricsOverride',{width:780,height:580,deviceScaleFactor,mobile:false});
        await child.waitForFunction(ratio=>{
          const c=document.querySelector('.sd-scene>canvas');
          return devicePixelRatio===ratio&&c.width===Math.floor(c.clientWidth*ratio);
        },deviceScaleFactor);
        await sync(master+15000);
      }
    }finally{
      await metrics.send('Emulation.clearDeviceMetricsOverride');
      await metrics.detach();
      await child.setViewportSize({width:779,height:580});
      await child.setViewportSize({width:780,height:580});
      await child.waitForFunction(()=>innerWidth===780&&innerHeight===580&&devicePixelRatio===1);
    }
    await button(screen,'Resume').click();
    await sync(start+15000);
    console.log('Clock check',new Date(master).toISOString(),new Date(start).toISOString(),(await state()).mode);
    const legend=screen.locator('.sd-bindings');
    for(let i=0;i<10&&await button(legend,'Next').isEnabled();i++)await button(legend,'Next').click();
    const selectedPage=await legend.innerText();
    console.log('Selected legend',selectedPage);
    assert.match(selectedPage,/High pass at West/i);
    assert.ok(await legend.evaluate(n=>n.scrollHeight<=n.clientHeight+1));
    form=await settings();
    await form.locator('summary').filter({hasText:'Presentation & export'}).click();
    await form.locator('[name=output-width]').fill('780');
    await form.locator('[name=output-height]').fill('480');
    const [download]=await Promise.all([child.waitForEvent('download'),button(form,'Export viewer').click()]);
    await download.saveAs(dir+'/detached-print.png');
    const png=await readFile(dir+'/detached-print.png');
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[780,480]);
    await button(form,'Cancel').click();
    assert.equal(await legend.innerText(),selectedPage);
    // Count the actual highlight swatch in the PNG, away from the sky tracks.
    const file=await child.evaluateHandle(()=>Object.assign(document.createElement('input'),{type:'file'}));
    await file.setInputFiles(dir+'/detached-print.png');
    const highlight=await file.evaluate(async n=>{
      const image=await createImageBitmap(n.files[0]),c=new OffscreenCanvas(460,200).getContext('2d');
      c.drawImage(image,0,0);image.close();
      const data=c.getImageData(0,0,460,200).data;
      let count=0;
      for(let i=0;i<data.length;i+=4)if(data[i]>251&&Math.abs(data[i+1]-100)<4&&Math.abs(data[i+2]-187)<4)count++;
      return count;
    });
    await file.dispose();
    assert.ok(highlight>350,'Missing event swatch in PNG ('+highlight+' pixels)');
    assert.equal(Number(await page.locator('#st-time').inputValue()),start);
    await child.setViewportSize({width:412,height:540});
    for(const [first,last] of [['Studio','Dock'],['Pause','Close comparison']]){
      const a=await button(child,first).boundingBox(),b=await button(child,last).boundingBox();
      assert.ok(Math.abs(a.y-b.y)<3,'Wrapped toolbar at '+last);
    }
    await button(screen,'Show legend').click();
    await screen.locator('.sd-bindings').waitFor();
    await child.screenshot({path:dir+'/detached-narrow.png'});
    await Promise.all([child.waitForEvent('close'),button(child,'Dock').click()]);
    await pane.locator(':scope > small').filter({hasText:'00:00:15 UTC'}).waitFor();
    assert.equal((await state()).detached,false);
    assert.equal((await state()).camera.observer,'point:east');
    await detach();
    form=await settings();
    await form.locator('[name=name]').fill('Return with draft');
    const markers=form.locator('.gm-comparison');
    await markers.locator('summary').first().click();
    await markers.locator('[name=graphicSearch]').fill('Arc');
    await button(markers,'Clear').click();
    await button(markers,'Select matches').click();
    await markers.locator('[name=sizeMode]').selectOption('set');
    await markers.locator('[name=size]').fill('22');
    assert.equal(await markers.locator('[name=graphicFilter] option[value="@locations"]').count(),0);
    await assert.rejects(page.evaluate(()=>window.orbitalGraphics.closeComparison(0)),/draft/);
    await page.evaluate(()=>window.orbitalGraphics.openSkyComparison('point:west',2));
    await button(pane,'Comparison settings').click();
    const other=page.locator('#sd-compare-view');
    await other.locator('[name=name]').fill('Second unsaved');
    await other.getByRole('button',{name:/^Minimize Comparison settings/}).click();
    await child.close();
    const draft=page.locator('#sd-compare-view-2 .of-comparison-settings');
    await draft.waitFor();
    assert.equal(await draft.locator('[name=name]').inputValue(),'Return with draft');
    await button(draft,'Apply').click();
    assert.equal((await state()).name,'Return with draft');
    assert.equal((await state()).graphics['sat:3000000403'].size,22);
    await button(pane.first(),'Comparison settings').click();
    await other.waitFor();
    assert.equal(await other.locator('[name=name]').inputValue(),'Second unsaved');
    await button(other,'Cancel').click();
    await page.evaluate(()=>window.orbitalGraphics.closeComparison(1));
    console.log('Two simultaneous drafts survived minimizing, re-docking and activating their own settings.');
    console.log('Detached sky, 125% display scaling, separate clock, annotation bounds, PNG and marker draft transfer passed.');
  }else{
    await page.locator('#st-time').press('Home');
    start=Number(await page.locator('#st-time').inputValue());
  }
  await button(pane,'Close comparison').click();
  assert.deepEqual(await page.evaluate(()=>window.orbitalGraphics.comparisons()),[]);
  if(group!=='popup'){
    const api=(method,...args)=>page.evaluate(([key,params])=>window.orbitalGraphics[key](...params),[method,args]);
    for(const bad of [{source:'saved',viewId:'unknown'},{source:'map',fps:0},{source:'sky',observer:'point:unknown'},
      {source:'globe',camera:{view:'map'}},{source:'satellite'},{source:'map',mode:'fixed',time:start-1}]){
      await assert.rejects(api('openComparison',bad));
      assert.deepEqual(await api('comparisons'),[]);
    }
    const camera={view:'map',map:{x:.7,y:.45,zoom:2}};
    for(const spec of [{source:'map',camera},{source:'globe'},{source:'saved',viewId:'surface'},{source:'sky',observer:'point:east'}]){
      const info=await api('openComparison',{...spec,mode:'fixed',time:start+1125,fps:3,layers:{labels:false}});
      assert.equal(info.time,start+1125);
      assert.equal(info.camera.view,spec.source==='saved'?'map':spec.source);
      assert.equal(info.layers.labels,false);
      await page.waitForFunction(async t=>(await window.orbitalGraphics.comparisons())[0]?.renderedTime===t,info.time);
      const arc='sat:3000000403';
      const effects=await api('styleComparison',0,{graphics:{[arc]:{size:21}},bindings:{[arc]:{id:'@speed',effect:'label'}}});
      const value=await api('inspectMarker',arc,{comparison:0});
      assert.equal(value.base.size,21);
      // The saved and sky sources also have a group elevation-driven size.
      if(!info.bindings.survey)assert.equal(value.style.size,21);
      else assert.ok(value.style.size>=6&&value.style.size<=19);
      assert.equal(value.labelEnabled,false);
      assert.equal(value.time,info.time);
      assert.match(value.style.suffix,/km\/s/);
      assert.equal(effects.graphics[arc].size,21);
      const reset=await api('styleComparison',0,{graphics:{[arc]:null},bindings:null});
      assert.equal(reset.graphics[arc],undefined);
      assert.deepEqual(reset.bindings,{});
      if(spec.source==='map'){
        assert.deepEqual(info.camera.map,camera.map);
        const next=await api('styleComparison',0,{camera:{...camera,map:{...camera.map,zoom:3}}});
        assert.equal(next.camera.map.zoom,3);
        await assert.rejects(api('styleComparison',0,{name:'Bad edit',camera:{view:'map',map:{zoom:-1}}}));
        assert.equal((await state()).name,info.name);
      }
      if(spec.source==='globe'){
        const next=await api('styleComparison',0,{camera:{...info.camera,inertial:true,rotation:[0,1,0,0]}});
        assert.equal(next.camera.inertial,true);
        assert.deepEqual(next.camera.rotation,[0,1,0,0]);
      }
      await api('closeComparison',info.index);
      assert.deepEqual(await api('comparisons'),[]);
    }
    await assert.rejects(api('closeComparison',0),/index/);
    console.log('Scripted map, globe, saved map and local sky passed, including marker edits, reset, camera edits, rollback and cleanup.');
  }
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors);
  const surface=child&&!child.isClosed()?child:page;
  await surface?.screenshot({path:dir+'/detached-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
