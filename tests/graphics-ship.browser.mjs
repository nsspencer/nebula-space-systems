// One designed spacecraft and a moving sky observer built in Studio.
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
import {epoch,raan,referenceLook,referencePass} from './sky-pass-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-ship';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
const errors=[];
const series=process.env.ORBITAL_EXPORT_GROUP==='series';
let browser,page,child;
const button=(host,name)=>host.getByRole('button',{name,exact:true});
const field=(host,key)=>host.locator('[name="'+key+'"]');
async function fill(host,entries){
  for(const [key,value] of Object.entries(entries))await field(host,key).fill(String(value));
}
function listen(tab){
  tab.setDefaultTimeout(12000);
  tab.on('pageerror',e=>errors.push(e.message));
  tab.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource'))errors.push(m.text());});
}
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);listen(page);
  await page.setViewportSize({width:1120,height:730});
  const l=q=>page.locator(q),click=id=>l('#'+id).click();
  await page.goto(server.url+'/?mode=analysis&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  await fill(l('#st-create'),{name:'Date line pass',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-15T00:08'});
  await l('#st-create [type=submit]').click();
  await click('st-insert');await click('st-vehicle');
  await l('#mission [name=sourceType]').selectOption('circular');
  await l('#mission [name=propagator]').selectOption('two-body');
  await fill(l('#mission'),{vehicleName:'Pelican',perigeeKm:550,inclination:30,raan,anomaly:350});
  await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
  await globeReady(page);
  if(series){
    await click('st-insert');await click('st-vehicle');
    await l('#mission [name=sourceType]').selectOption('circular');
    await l('#mission [name=propagator]').selectOption('two-body');
    await fill(l('#mission'),{vehicleName:'Gull',perigeeKm:550,inclination:36,raan:raan+4,anomaly:350});
    await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
  }
  await l('[data-menu="Insert"]').click();
  await l('.sd-popup').getByRole('menuitem',{name:/^Insert object/}).click();
  await l('#sd-insert [name=class]').selectOption('route');await button(l('#sd-insert'),'Continue…').click();
  const editor=l('#sd-geography');
  await fill(editor,{name:'Meridian ship',vertices:'2026-12-15T00:00:00Z,179.98,0,.01\n2026-12-15T00:08:00Z,-179.98,0,.01'});
  await editor.locator('summary').filter({hasText:'Platform attitude'}).click();
  await fill(editor,{gaps:'2026-12-15T00:02:46Z,2026-12-15T00:03:02Z'});
  await button(editor,'Insert object').click();
  const site=l('#st-list [data-key^="point:geo-"]').filter({hasText:'Meridian ship'}).first();
  await site.waitFor();
  const ship=await site.getAttribute('data-key');
  const vehicle=l('#st-list [data-key^="sat:"]').filter({hasText:'Pelican'}).first();
  const id=await vehicle.getAttribute('data-key');await vehicle.click();
  await click('st-compare');
  const compare=l('#sd-compare');
  await field(compare,'source').selectOption('new-sky');
  await field(compare,'observer').selectOption(ship);
  await button(compare,'Add comparison').click();
  const pane=l('.sd-scene');
  await button(pane,'Comparison settings').click();
  const form=l('.of-comparison-settings');
  await field(form,'mode').selectOption('offset');
  await fill(form,{minElevation:45,offsetSeconds:130,name:'Deck sky'});
  const section=title=>form.locator('summary').filter({hasText:title}).click();
  await section('Propagated paths');await button(form,'＋ Add path').click();
  await field(form,'path-target').selectOption(id);
  await field(form,'path-units').selectOption('minutes');
  await fill(form,{'path-past':3,'path-future':4,'path-stepSeconds':60,'path-width':2.8,'path-fade':0});
  await field(form,'path-dash').selectOption('solid');
  await field(form,'path-maneuvers').uncheck();
  await field(form,'path-maskCrossings').check();
  await field(form,'path-eventLabels').selectOption('utc');
  await field(form,'path-eventColor').fill('#eefa54');
  await section('On-screen text');
  await button(form,'＋ Add text').click();
  await field(form,'blockText').fill('{observer}   /   {clock} UTC\nAz {azimuth|2}°  El {elevation|2}°\n{range|2} km   {rangeRate|3} km/s');
  if(series){
    await section('Layout & content');
    await field(form,'panel-kind').selectOption('trend');await field(form,'panel-source').selectOption('rangeRate');
    await field(form,'panel-sampling').selectOption('scenario');await field(form,'panel-unit').selectOption('m/s');
    await fill(form,{'panel-sampleSeconds':4,'panel-width':264,'panel-plotHeight':100,blockBackground:86});
    await button(form,'＋ Add plot line').click();
    const other=await l('#st-list [data-key^="sat:"]').filter({hasText:'Gull'}).first().getAttribute('data-key');
    await field(form,'series-subject').selectOption(other);
    await field(form,'series-ink').fill('#63efdc');
  }
  await button(form,'Apply').click();await form.waitFor({state:'hidden'});
  const sync=async(t,count)=>{
    const until=Date.now()+8000;
    let frame;
    do{
      frame=await page.evaluate(async()=>{
        const [pane]=await orbitalGraphics.comparisons(),events=await orbitalGraphics.pathEvents({comparison:0});
        return {time:pane.renderedTime,symbolTime:events.time,count:events.groups.length,partial:events.partial};
      });
      if(frame.time===t&&!frame.partial&&(count==null||frame.count===count&&frame.symbolTime===t))return;
      await page.waitForTimeout(40);
    }while(Date.now()<until);
    assert.fail(JSON.stringify({t,count,frame}));
  };
  await sync(epoch+130000);
  if(series){
    const reports=[];
    let checked=0,gaps=0,worst=0;
    await pane.evaluate(n=>{
      const canvas=n.querySelector(':scope > canvas'),c=canvas.getContext('2d');
      const clear=c.clearRect,arc=c.arc;
      c.clearRect=function(...args){canvas.circle=null;return clear.apply(this,args);};
      c.arc=function(x,y,r,...args){
        if(!canvas.circle||canvas.circle.r<r)canvas.circle={x,y,r,w:canvas.width,h:canvas.height};
        return arc.call(this,x,y,r,...args);
      };
    });
    for(const at of [130,166,175,182,243.25,125.125]){
      const t=epoch+at*1000;
      await page.evaluate(time=>orbitalGraphics.styleComparison(0,{mode:'fixed',time}),t);
      await sync(t);
      const r=await page.evaluate(()=>orbitalGraphics.readouts({comparison:0,waitForRender:true,samples:true}));
      assert.equal(r.time,t);reports.push(r);
      const rows=r.blocks[0].series;assert.equal(rows.length,2);
      for(const [i,s] of rows.entries()){
        assert.equal(s.unit,'m/s');assert.equal(s.pending,false);assert.equal(s.samples,121);
        assert.equal(s.name,(i?'Gull':'Pelican')+' · Range rate');
        const range=dt=>referenceLook(dt,raan+i*4,30+6*i).range;
        for(const [time,value] of [[t,s.value],...s.data]){
          const dt=(time-epoch)/1000;
          if(dt>=166&&dt<182){assert.equal(value,null);gaps++;continue;}
          const expected=(range(dt+.01)-range(dt-.01))*50000;
          assert.ok(Number.isFinite(value),'Missing at '+dt);
          checked++;worst=Math.max(worst,Math.abs(value-expected));
          assert.ok(Math.abs(value-expected)<.02,'At '+dt+' s, delta m/s '+(value-expected));
        }
      }
      if(at===175||at===243.25)await pane.screenshot({path:dir+'/Deck-'+at+'.png'});
    }
    assert.equal(gaps,52);assert.equal(checked,1412);
    const box=await pane.evaluate(n=>{
      const canvas=n.querySelector(':scope > canvas'),frame=canvas.getBoundingClientRect();
      const panel=n.querySelector('.of-readouts>.top-left').getBoundingClientRect();
      return {...canvas.circle,limit:(panel.bottom-frame.top)*canvas.height/frame.height};
    });
    console.log('Sky plot clearance',box);
    assert.ok(box.r>40&&box.y-box.r>box.limit&&Math.abs(box.x-box.w/2)<1.5);
    const [download]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
      const b=await orbitalGraphics.captureComparison(0,{format:'png',annotations:true,width:560,height:860,
        fit:'contain',panelPlacement:'frame'});
      const url=URL.createObjectURL(b);
      Object.assign(document.createElement('a'),{href:url,download:'Deck.png'}).click();
      setTimeout(()=>URL.revokeObjectURL(url),2000);
    })]);
    await download.saveAs(dir+'/Deck.png');
    await writeFile(dir+'/Deck-rates.json',JSON.stringify(reports,null,2));
    await click('st-files');await l('#st-inspect input[type=checkbox]').check();
    const [saved]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
    await saved.saveAs(dir+'/Deck.json');
    assert.deepEqual(errors,[]);
    console.log({checked,gaps,worst});
  }else{
  await page.evaluate(()=>{
    const proto=CanvasRenderingContext2D.prototype,write=proto.fillText;
    window.skyEvents=[];
    proto.fillText=function(text,x,y,...args){
      if(/^(Rise|Set) /.test(text))window.skyEvents.push({text,x,y});
      return write.call(this,text,x,y,...args);
    };
  });
  [child]=await Promise.all([page.context().waitForEvent('page'),button(pane,'Detach').click()]);
  listen(child);
  await child.setViewportSize({width:820,height:650});
  const screen=child.locator('.sd-scene');
  const info=screen.locator('.of-readouts');
  await info.filter({hasText:/Az \d/}).waitFor();
  const text=await info.innerText(),ref=referenceLook(130);
  const rate=(referenceLook(130.01).range-referenceLook(129.99).range)/.02;
  console.log('Displayed',text,'Reference',ref,rate);
  const values=[...text.matchAll(/-?\d+\.\d+/g)].map(m=>Number(m[0]));
  for(const [i,value] of [ref.azimuth,ref.elevation,ref.range,rate].entries())
    assert.ok(Math.abs(values[i]-value)<(i===3?.001:.006));
  const [download,events]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
    window.skyEvents.length=0;
    const png=await orbitalGraphics.captureComparison(0,{width:820,height:540,format:'png'});
    const url=URL.createObjectURL(png);
    Object.assign(document.createElement('a'),{download:'ship.png',href:url}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    return window.skyEvents;
  })]);
  await download.saveAs(dir+'/ship-pass.png');
  console.log('Rendered events',events);
  const expected=referencePass(45).map(e=>e.name+' '+new Date(epoch+Math.round(e.time)*1000).toISOString().slice(11,19)+'Z');
  assert.deepEqual([...new Set(events.map(e=>e.text))].sort(),expected.sort());
  await child.screenshot({path:dir+'/ship-sky.png'});
  await sync(epoch+130000,2);
  const symbols=await page.evaluate(()=>orbitalGraphics.pathEvents({comparison:0}));
  assert.deepEqual(symbols.groups.map(g=>g.closest.label),['Rise','Set']);
  const rise=symbols.groups[0].closest;
  assert.equal(rise.name,'Pelican');
  assert.ok(Math.abs(rise.time-epoch-referencePass(45)[0].time*1000)<2);
  const skyCanvas=screen.locator('canvas[aria-label^="Comparison"]');
  await skyCanvas.click({position:{x:rise.x,y:rise.y}});
  const inspect=child.getByRole('dialog',{name:'Path event details'});
  await inspect.getByText('Rise',{exact:true}).waitFor();
  assert.match(await inspect.innerText(),/45\.000°/);
  await child.screenshot({path:dir+'/ship-inspect.png'});
  const [json]=await Promise.all([child.waitForEvent('download'),button(inspect,'Save JSON').click()]);
  await json.saveAs(dir+'/ship-rise.json');
  const details=JSON.parse(await readFile(dir+'/ship-rise.json','utf8'));
  assert.deepEqual(details.groups[0].closest,rise);
  await button(inspect,'Pause this window at event').click();
  await sync(Math.ceil(rise.time));
  assert.equal(Number(await l('#st-time').inputValue()),epoch);
  await page.evaluate(()=>orbitalGraphics.styleComparison(0,{mode:'offset',offsetSeconds:130}));
  await sync(epoch+130000,2);
  const canceled=await page.evaluate(async()=>{
    const before=await orbitalGraphics.pathRendering({comparison:0});
    const status=await orbitalGraphics.pathRendering({comparison:0,action:'cancel'});
    const error=await orbitalGraphics.captureComparison(0,{format:'png'}).then(()=>'unexpected success',e=>e.message);
    return {before,status,error};
  });
  console.log('Comparison status',canceled);
  assert.equal(canceled.status.canceled,true);
  assert.equal(canceled.status.retainedBytes,0);
  assert.match(canceled.error,/Resume paths/);
  await button(screen,'Resume paths').click();
  await sync(epoch+130000,2);
  assert.equal((await page.evaluate(()=>orbitalGraphics.pathRendering({comparison:0}))).canceled,false);
  console.log('Detached path cancellation, export protection and recovery passed.');
  const transfer=await page.evaluate(async()=>{
    const api=orbitalGraphics,prior=(await api.comparisons())[0];
    const preset=api.displayPresets.create('Deck',{display:{trailSeconds:9},layers:{moon:false}},['motion','layers']);
    const result=await api.applyDisplayPreset(preset,{comparison:0});
    const restored=await api.styleComparison(0,{display:prior.display,layers:prior.layers});
    return {offset:result.offsetSeconds,moon:result.layers.moon,seconds:result.display.trailSeconds,
      restored:restored.layers.moon===prior.layers.moon&&restored.display.trailSeconds===prior.display.trailSeconds};
  });
  assert.deepEqual(transfer,{offset:130,moon:false,seconds:9,restored:true});
  await sync(epoch+130000,2);
  await button(screen,'Comparison settings').click();
  const settings=child.locator('.of-comparison-settings');
  await settings.locator('summary').filter({hasText:'Presentation & export'}).click();
  await field(settings,'output-format').selectOption('webm');
  await fill(settings,{'output-step':10,'output-duration':60,'output-width':820,'output-height':540});
  await settings.locator('summary').filter({hasText:'Frame preview'}).click();
  const preview=settings.locator('.of-preview');
  const jump=preview.getByRole('textbox',{name:'Frame number'});
  await jump.fill('5');await jump.press('Enter');
  await preview.getByText(/No observer position/).waitFor();
  await jump.fill('7');await jump.press('Enter');await preview.locator('canvas').waitFor();
  await writeFile(dir+'/ship-resumed.png',Buffer.from(await preview.locator('canvas').evaluate(c=>c.toDataURL().split(',')[1]),'base64'));
  const [still]=await Promise.all([child.waitForEvent('download'),button(preview,'Save frame PNG').click()]);
  await still.saveAs(dir+'/ship-full-frame.png');
  const full=await readFile(dir+'/ship-full-frame.png');
  assert.deepEqual([full.readUInt32BE(16),full.readUInt32BE(20)],[820,540]);
  await button(settings,'Cancel').click();
  await sync(epoch+130000);
  await page.evaluate(()=>orbitalGraphics.styleComparison(0,{offsetSeconds:170}));
  await screen.locator('small').filter({hasText:'Position unavailable'}).waitFor();
  assert.doesNotMatch(await info.innerText(),/Az \d/);
  await page.evaluate(()=>orbitalGraphics.styleComparison(0,{offsetSeconds:130}));
  await sync(epoch+130000);
  await Promise.all([child.waitForEvent('close'),button(child,'Dock').click()]);
  await click('st-files');await l('#st-inspect input[type=checkbox]').check();
  const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
  await file.saveAs(dir+'/Date-line-pass.json');
  const saved=JSON.parse(await readFile(dir+'/Date-line-pass.json','utf8'));
  assert.match(JSON.stringify(saved.project.workspace),/"maskCrossings":true/);
  assert.equal(Number(await l('#st-time').inputValue()),epoch);
  assert.deepEqual(errors,[]);
  console.log('Moving sky, masked events, gap, frame preview recovery, docking and export passed.');
  }
}catch(e){
  console.error(errors);
  await (child&&!child.isClosed()?child:page)?.screenshot({path:dir+'/ship-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
