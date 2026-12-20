import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {importScenario} from '../public/scenarios.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-condition-inputs';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],arc='sat:3000000403',west='point:west',east='point:east';
const api=(method,...args)=>page.evaluate(([method,...args])=>orbitalGraphics[method](...args),[method,...args]);
const path=fileURLToPath(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url));
const original=importScenario(await readFile(path,'utf8'));
const l=s=>page.locator(s);
const shot=name=>page.screenshot({path:dir+'/Estuary-'+name+'.png'});
const named=(root,name)=>root.locator('[name="'+name+'"]').last();
const expand=async(root,title)=>{
  const summary=root.locator('summary').filter({hasText:title}).last();
  if(!await summary.evaluate(n=>n.parentElement.open))await summary.click();
};
const button=(host,title)=>host.getByRole('button',{name:title,exact:true}).last().click();
const view=async()=>{
  await l('#st-views').click();const form=l('#st-window');
  await expand(form,'Vectors & geometry');
  await button(form,'＋ Add geometry');
  const geo=name=>named(form,'geo-'+name),effect=name=>geo('effect-'+name);
  await geo('kind').selectOption('distance');
  await geo('origin').selectOption(arc);await geo('source').selectOption(west);
  await expand(form,'Data effects');await button(form,'＋ Add effect');
  await effect('id').selectOption('survey-light-time');await effect('unit').selectOption('ms');
  await effect('low').fill('1');await effect('high').fill('6');
  await effect('from').fill('#01fcd4');await effect('to').fill('#ed8b30');
  await effect('when').selectOption('high-pass');
  await expand(form,'Calculation inputs');
  await geo('input-'+arc).selectOption('@member');
  await geo('gate-separate').check();
  assert.equal(await geo('gate-'+arc).inputValue(),'@member');
  await geo('gate-'+west).selectOption(east);
  await geo('gate-'+west).evaluate(n=>n.scrollIntoView({block:'center'}));
  await shot('geometry');
  await button(form,'Duplicate effect');await effect('effect').selectOption('width');
  await effect('min').fill('10');await effect('max').fill('3');
  await expand(form,'On-screen text');
  const get=k=>named(form,k);
  // With no calculation in the text the only role belongs to the gate.
  await get('blockText').fill('High pass');
  await get('blockWhen').selectOption('high-pass');
  await expand(form,'Readout inputs');await get('block-input-'+west).selectOption(east);
  await get('block-visibility-separate').check();
  assert.equal(await get('block-visibility-'+west).inputValue(),east);
  await get('block-visibility-'+west).selectOption('');
  assert.ok(await get('block-input-'+west).isHidden());
  await get('block-visibility-separate').uncheck();
  assert.equal(await get('block-input-'+west).inputValue(),east);
  await get('block-input-'+west).selectOption('');
  await get('blockText').fill('East elevation {value:elevation|2}°\nVisible above 45° at West\nGold above 45° at East');
  await get('blockWhen').selectOption('high-pass');
  await expand(form,'Layout & content');
  await get('panel-condition').selectOption('high-pass');await get('panel-accent').fill('#ffd040');
  await get('block-visibility-separate').check();
  await get('block-accent-separate').check();
  await get('block-accent-'+west).selectOption(east);
  await expand(form,'Readout inputs');await get('block-input-'+west).selectOption(east);
  await get('block-accent-'+west).evaluate(n=>n.scrollIntoView({block:'center'}));
  await shot('readout');
  await button(form,'Apply view');
  await page.waitForFunction(()=>orbitalGraphics.status().display.blocks[0]?.conditionMap?.['point:west']==='point:east');
  const d=(await api('status')).display;
  assert.deepEqual(d.blocks[0].whenMap,{});
  assert.deepEqual(d.blocks[0].inputMap,{[west]:east});
  for(const s of d.geometry.at(-1).effects)assert.deepEqual(s.whenMap,{[arc]:'@member',[west]:east});
  return d.geometry.length-1;
};
async function marker(){
  const pane=l('#sd-graphics'),get=k=>named(pane,k);
  await l('[data-menu="View"]').click();await l('.sd-popup').getByRole('menuitem',{name:/Graphics manager/}).click();
  await button(pane,'Data effects');await get('graphicDataTarget').selectOption('survey');
  await get('effectGate').selectOption('high-pass');
  await get('effect-gate-0-separate').check();
  assert.equal(await get('effect-gate-0-'+arc).inputValue(),'@member');
  await get('effect-gate-0-'+west).selectOption(east);
  await get('effect-gate-0-'+west).evaluate(n=>n.scrollIntoView({block:'center'}));
  await shot('marker');
  await button(pane,'Apply graphics');await pane.waitFor({state:'hidden'});
}
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:966,height:658});page.setDefaultTimeout(6500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
  await chooser.setFiles(path);await l('button[data-view="surface"]').click();await l('#world-map').waitFor();
  const idx=await view();
  await marker();
  const seek=async(dt)=>{
    const time=original.start+dt;
    await l('#st-time').evaluate((n,t)=>{n.value=t;n.dispatchEvent(new Event('input',{bubbles:true}));},time);
    await page.waitForFunction(t=>orbitalGraphics.status().time===t,time);
    const mark=await api('inspectMarker',arc,{time}),shape=await api('inspectGeometry',idx,{time});
    const step=mark.steps.find(s=>s.target==='survey'&&s.effect==='color');
    assert.equal(step.whenInputs[west],east);assert.equal(step.whenInputs[arc],arc);
    assert.deepEqual(shape.steps[0].whenInputs,step.whenInputs);
    assert.equal(step.gate,dt>=34211);assert.equal(shape.steps[0].gate,step.gate);
    if(step.gate)assert.ok(Math.abs(step.value-shape.steps[0].value)<1e-7);
    const card=l('#studio>.of-readouts').getByText(/East elevation.*°/).first();
    if(dt<75000){
      await card.waitFor();
      await page.waitForFunction(({color})=>[...document.querySelectorAll('#studio>.of-readouts>div>div')].some(
        n=>n.textContent.startsWith('East elevation')&&getComputedStyle(n).color===color),
        {color:step.gate?'rgb(255, 208, 64)':'rgb(227, 246, 255)'});
    }else await card.waitFor({state:'hidden'});
    console.log(JSON.stringify({dt,gate:step.gate,ms:step.value,visible:await card.isVisible()}));
  };
  for(const t of [0,34210,34211,60000,179000,0]){
    await seek(t);
    if([0,60000,179000].includes(t))await shot('map-'+t);
  }
  await l('#st-files').click();await l('#st-inspect input[type=checkbox]').check();
  const [download]=await Promise.all([page.waitForEvent('download'),l('#st-export').click()]);
  await download.saveAs(dir+'/Estuary.json');
  const p=JSON.parse(await readFile(dir+'/Estuary.json','utf8')).project;
  const v=p.workspace.views.find(x=>x.id==='surface');
  assert.deepEqual(v.bindings.survey.whenMap,{[arc]:'@member',[west]:east});
  assert.deepEqual(v.display.blocks[0].whenMap,{});
  assert.deepEqual(p.lab.nodes,original.lab.nodes);
  const preset=await page.evaluate(()=>orbitalGraphics.displayPresets.create('Estuary',orbitalGraphics.status(),['geometry','annotations']));
  await writeFile(dir+'/Estuary.display.json',JSON.stringify(preset,null,2));
  assert.deepEqual(errors,[]);
}catch(e){
  console.log(errors.slice(0,2));await shot('error').catch(()=>{});throw e;
}finally{await browser?.close();await server.close();}
