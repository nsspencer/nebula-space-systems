import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
guardGraphics(import.meta.url);
const mode=process.env.ORBITAL_EXPORT_GROUP??'studio';
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-presets';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  page.setDefaultTimeout(8500);
  await page.setViewportSize({width:1200,height:800});
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  const l=selector=>page.locator(selector),click=id=>l('#'+id).click();
  const field=(host,key)=>host.locator('[name="'+key+'"]').first();
  const button=(host,name)=>host.getByRole('button',{name,exact:true});
  const shot=name=>page.screenshot({path:dir+'/presets-'+mode+'-'+name+'.png'});
  const status=()=>page.evaluate(()=>orbitalGraphics.status());
  const fill=async(host,data)=>{for(const [key,value] of Object.entries(data))await field(host,key).fill(String(value));};
  const ui=l(mode==='studio'?'#st-window':'#live-graphics'),panel=ui.locator('.of-presets');
  const section=name=>ui.locator('summary').filter({hasText:name}).first().click();
  const msg=panel.locator('[role=status]');
  const presetButton=name=>button(panel,name).click();
  const waitForMsg=async text=>{
    await msg.filter({hasText:text}).waitFor({timeout:3500}).catch(async e=>{throw Error(await msg.innerText()||e.message);});
  };
  const url=server.url+'/?earthMemory=compact&graphicsApi=1&'+(mode==='studio'?'mode=analysis':'sat=25544');
  await page.goto(url,{waitUntil:'domcontentloaded'});
  if(mode==='studio'){
    const form=l('#st-create');
    await fill(form,{name:'Equinox pair',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-18T00:00'});
    await form.locator('[type=submit]').click();
    for(const [vehicleName,anomaly] of [['Equinox West',54],['Equinox East',93]]){
      await click('st-insert');await click('st-vehicle');
      const mission=l('#mission');
      await field(mission,'sourceType').selectOption('circular');
      await field(mission,'propagator').selectOption('two-body');
      await fill(mission,{vehicleName,perigeeKm:35786,inclination:4.2,raan:22,anomaly});
      await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
    }
    await globeReady(page);await click('st-views');
  }else{
    await globeReady(page);await click('orbit-custom-rate');await button(page,'Pause here').click();await click('map-options');
  }
  const name=mode==='studio'?'Equinox review':'Orbit watch';
  const finder=ui.getByRole('searchbox',{name:'Find a graphics setting'});
  await finder.fill('tail length');await finder.press('Enter');
  assert.equal(await page.evaluate(()=>document.activeElement.name),'trailSeconds');
  await fill(ui,{trailSeconds:80,markerScale:1.6});await section('Motion trails & markers');
  await section('On-screen text');await button(ui,'＋ Add text').click();
  if(mode==='studio')await field(ui,'blockSubject').selectOption({label:'Equinox West'});
  await field(ui,'blockText').fill('ORBIT  /  {clock} UTC\n{name}   {altitude|0} km');
  await section('On-screen text');
  await section('Propagated paths');await button(ui,'＋ Add path').click();
  let west,east;
  if(mode==='studio'){
    const target=field(ui,'path-target');
    const id=title=>target.locator('option').filter({hasText:title}).first().getAttribute('value');
    west=await id('Equinox West');east=await id('Equinox East');
    await target.selectOption(west);await field(ui,'path-frame').selectOption('ECI');
    await field(ui,'path-nodes').check();
  }
  await fill(ui,{'path-width':2.5,'path-fade':0,'path-pastColor':'#69f4d1','path-futureColor':'#ffac70'});
  await section('Propagated paths');
  await finder.fill(mode==='studio'?'equinox west path-width':'path-width');
  await ui.locator('.of-finder button').first().click();
  assert.equal(await page.evaluate(()=>document.activeElement.name),'path-width');
  await section('Propagated paths');
  if(mode==='studio'){
    await section('Vectors & geometry');await button(ui,'＋ Add geometry').click();
    await field(ui,'geo-origin').selectOption(west);await fill(ui,{'geo-km':6500});
    await section('Vectors & geometry');
  }else await l('#world-layers > label > [name="clouds"]').uncheck();
  await section('Display presets');
  await field(panel,'displayPresetName').fill(name);
  await presetButton('Save preset');await waitForMsg(/Saved .* in this browser/);
  await shot('library');
  const [download]=await Promise.all([page.waitForEvent('download'),presetButton('Export JSON')]);
  const path=dir+'/'+name.replace(' ','-')+'.display.json';
  await download.saveAs(path);
  const preset=JSON.parse(await readFile(path,'utf8'));
  assert.equal(preset.display.paths[0].width,2.5);
  assert.equal(preset.display.trailSeconds,80);assert.equal(preset.display.blocks.length,1);
  assert.equal(preset.display.capture,undefined);
  assert.equal(preset.layers.clouds,mode==='studio');
  const stored=await page.evaluate(async name=>{
    const api=orbitalGraphics.displayPresets;
    const p=await api.get(name);
    const duplicate=await api.save(p).then(()=>'overwritten',e=>e.message);
    return {names:await api.list(),p,duplicate};
  },name);
  assert.match(stored.duplicate,/in use/);assert.deepEqual(stored.p,preset);assert.deepEqual(stored.names,[name]);
  if(mode==='studio'){
    assert.equal(preset.display.geometry[0].origin,west);
    assert.equal(preset.layers.night,undefined);
    assert.equal(typeof preset.layers.stars,'boolean');
    // The active window has no staged items until Apply.
    assert.ok(!(await status()).display.paths?.length);
    await field(panel,'preset-source-'+west).selectOption(east);
    await presetButton('Load into draft');await waitForMsg(/Draft updated/);
    assert.equal(await field(ui,'path-target').inputValue(),east);
    assert.equal(await field(ui,'geo-origin').inputValue(),east);
    assert.equal(await field(ui,'blockSubject').inputValue(),east);
    await presetButton('Undo load');
    assert.equal(await field(ui,'geo-origin').inputValue(),west);
    await field(panel,'displayPresetAppend').check();
    await presetButton('Load into draft');await waitForMsg(/Draft updated/);
    assert.equal(await ui.locator('[name=path-target]').count(),2);
    await presetButton('Undo load');
    await field(panel,'displayPresetAppend').uncheck();
    await field(panel,'preset-source-'+west).selectOption(east);
    await presetButton('Load into draft');await waitForMsg(/Draft updated/);
    await button(ui,'Apply view').click();
    await page.waitForFunction(id=>orbitalGraphics.status().display.paths?.[0].target===id,east);
    assert.equal((await status()).display.geometry[0].origin,east);
    await click('st-fit-selected');await page.waitForTimeout(800);
    const verifyReadout=async(id,name)=>{
      await page.evaluate(async id=>{
        const start=performance.now();
        while((await orbitalGraphics.readouts()).blocks[0]?.subject!==id){
          if(performance.now()-start>4000)throw Error('No readout for '+id);
          await new Promise(requestAnimationFrame);
        }
      },id);
      const b=await page.evaluate(async()=>(await orbitalGraphics.readouts()).blocks[0]);
      assert.equal('sat:'+b.recordId,id);
      assert.ok(b.text.includes(name)&&/\d{5} km/.test(b.text),b.text);
    };
    await verifyReadout(east,'Equinox East');
    await shot('applied');
    await click('st-add-map');await section('Display presets');
    await field(panel,'displayPreset').selectOption({label:name});
    await panel.locator('[name="preset-source-'+west+'"]').waitFor();
    await field(panel,'preset-geometry').uncheck();
    await presetButton('Load into draft');await waitForMsg(/Draft updated/);
    assert.equal(await field(ui,'path-target').inputValue(),west);
    assert.equal(await field(ui,'geo-origin').inputValue(),east);
    await button(ui,'Add window').click();await l('#world-map').waitFor();
    const map=await status();assert.equal(map.display.paths[0].target,west);
    assert.equal(map.display.geometry[0].origin,east);
    await verifyReadout(west,'Equinox West');
    await click('st-files');await l('#st-inspect input[type=checkbox]').check();
    const [saved]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
    await saved.saveAs(dir+'/Equinox-pair.json');
    console.log('Two GEO satellites, object remap, selective load, undo, append and project export verified.');
  }else{
    await page.reload({waitUntil:'domcontentloaded'});await globeReady(page);
    assert.equal((await status()).display.trailSeconds,80);
    await click('world-view');await l('#world-map').waitFor();await click('map-options');
    await section('Display presets');await field(panel,'displayPreset').selectOption({label:name});
    await panel.locator('[name=preset-layers]').waitFor();
    const before=await status();
    await presetButton('Apply to view');await waitForMsg(/Applied to this view/);
    const after=await status();
    assert.equal(after.display.trailSeconds,80);assert.equal(after.layers.clouds,false);
    await presetButton('Undo load');await waitForMsg(/Restored/);
    assert.equal((await status()).display.trailSeconds,before.display.trailSeconds);
    assert.equal((await status()).layers.clouds,before.layers.clouds);
    await page.evaluate(name=>orbitalGraphics.displayPresets.remove(name),name);
    const [file]=await Promise.all([page.waitForEvent('filechooser'),presetButton('Open JSON')]);
    await file.setFiles(path);await waitForMsg(/Opened Orbit watch/);
    await field(panel,'preset-layers').uncheck();
    await presetButton('Apply to view');await waitForMsg(/Applied to this view/);
    const imported=await status();
    assert.equal(imported.layers.clouds,before.layers.clouds);
    assert.equal(imported.display.paths[0].width,2.5);
    await page.evaluate(p=>orbitalGraphics.applyDisplayPreset(p,{sections:['layers']}),preset);
    assert.equal((await status()).layers.clouds,false);
    await page.keyboard.press('Escape');await shot('applied');
    console.log('Live globe → map, persistence after reload, file import, section filters and API verified.');
  }
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors,await page?.locator('.of-presets [role=status]').allTextContents());
  await page?.screenshot({path:dir+'/presets-'+mode+'-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
