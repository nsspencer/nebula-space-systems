import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-inputs';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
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
  if(compact)await page.setViewportSize({width:1070,height:690});
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1'+(compact?'&earthMemory=compact':''),{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  await chooser.setFiles(fileURLToPath(new URL('../output/Graphics-manager/Survey-passes.json',import.meta.url)));
  await globeReady(page);
  const l=selector=>page.locator(selector),pane=l('#sd-graphics');
  const shot=name=>page.screenshot({path:dir+'/inputs-'+name+'.png'});
  await l('button[data-view="surface"]').click();
  await l('#world-map').waitFor();
  await page.getByRole('button',{name:'Timeline',exact:true}).first().click();
  async function pixels(){
    await l('.of-paths').waitFor();
    await l('.of-path-progress').waitFor({state:'hidden'});
    return l('.of-paths').evaluate(canvas=>{
      const c=canvas.getContext('2d');let pink=0,color=0;
      for(let y=0;y<canvas.height;y+=24){
        const a=c.getImageData(0,y,canvas.width,Math.min(24,canvas.height-y)).data;
        for(let i=0;i<a.length;i+=4)if(a[i+3]>80){
          if(a[i]>245&&Math.abs(a[i+1]-100)<8&&Math.abs(a[i+2]-187)<8)pink++;
          else color+=a[i];
        }
      }
      return {pink,color};
    });
  }
  const before=await pixels();
  await l('[data-menu=View]').click();
  await l('.sd-popup').getByRole('menuitem',{name:/Graphics manager/}).click();
  await button(pane,'Data effects').click();
  await pane.locator('[name=graphicDataTarget]').selectOption('survey');
  const east=async host=>{
    const control=host.locator('.of-graphic-inputs');
    await control.locator('summary').click();
    const pick=control.locator('select[name$="point:west"]');
    await pick.selectOption('point:east');
    assert.equal(await pick.inputValue(),'point:east');
  };
  const cards=pane.locator('.gm-effects fieldset');
  assert.equal(await cards.count(),4);
  await east(cards.first());
  await button(cards.first(),'Use for matching effects').click();
  await button(cards.first(),'Updated 3 other effects').waitFor();
  await cards.first().locator('.of-graphic-inputs').evaluate(n=>n.scrollIntoView({block:'center'}));
  await shot('markers');
  await button(pane,'Apply graphics').click();
  await pane.waitFor({state:'hidden'});
  const samples=await page.evaluate(async()=>Promise.all([403,491,492].map(n=>orbitalGraphics.inspectMarker('sat:'+(3000000000+n)))));
  const expected=[3.0812433314358603,3.77879956396021,3.2303057730129763];
  for(const [i,m] of samples.entries()){
    assert.equal(m.view,'surface');
    assert.ok(Math.abs(m.steps[1].value-expected[i])<1e-9);
    for(const s of m.steps)assert.equal(s.inputs['point:west'],'point:east');
  }
  const form=l('#st-window');
  await l('#st-views').click();
  await form.locator('summary').filter({hasText:'Propagated paths'}).click();
  for(const name of ['Path color inputs','Path event inputs']){
    const details=form.locator('.of-graphic-inputs').filter({hasText:name});
    await details.locator('summary').click();
    await details.locator('select[name$="point:west"]').selectOption('point:east');
    await details.evaluate(n=>n.scrollIntoView({block:'center'}));
    await shot(name.startsWith('Path color')?'colors':'passes');
  }
  await form.locator('summary').filter({hasText:'On-screen text'}).click();
  await form.locator('[name=legendVisible]').uncheck();
  for(const [index,name] of ['West','East'].entries()){
    if(index)await form.getByText('＋ Add text').click();
    const control=key=>form.locator('[name="'+key+'"]').nth(index);
    await control('blockText').fill(name+' · Arc    {value:elevation|1}°');
    await control('blockAnchor').selectOption(index?'top-right':'top-left');
    await form.locator('summary').filter({hasText:'Layout & content'}).nth(index).click();
    await control('panel-kind').selectOption('trend');
    await control('panel-source').selectOption('value:survey-light-time');
    await control('panel-unit').selectOption('ms');
    await control('panel-sampling').selectOption('scenario');
    await control('panel-autoRange').uncheck();
    await control('panel-low').fill('1');
    await control('panel-high').fill('5');
    await control('panel-width').fill('206');
    await control('blockInk').fill(index?'#72e8df':'#ffbf84');
    if(index){
      const editor=form.locator('.of-graphic-inputs').filter({hasText:'Readout inputs'}).nth(1);
      await editor.locator('summary').click();
      await editor.locator('[name="block-input-point:west"]').selectOption('point:east');
      await editor.evaluate(n=>n.scrollIntoView({block:'center'}));await shot('readout');
    }
  }
  await form.locator('summary').filter({hasText:'Presentation & export'}).click();
  await form.locator('[name=output-panelPlacement]').selectOption('frame');
  await form.locator('[name=output-panelMargin]').fill('4');
  const previous=await form.elementHandle();
  await button(form,'Apply view').click();
  await page.waitForFunction(old=>!old.isConnected,previous);
  await page.waitForFunction(()=>orbitalGraphics.status().display.paths[0].highlightMap?.['point:west']==='point:east');
  const after=await pixels();
  console.log('Path pixels',before,after,'marker delays',samples.map(m=>m.steps[1].value));
  assert.ok(before.pink>0&&after.pink>0);
  assert.notEqual(before.pink,after.pink);
  assert.notEqual(before.color,after.color);
  await page.keyboard.press('Escape');
  const panels=l('#studio > .of-readouts');
  await panels.locator('.top-left small').filter({hasText:'1.89 ms'}).waitFor();
  await panels.locator('.top-right small').filter({hasText:'3.08 ms'}).waitFor();
  const plots=await panels.locator('canvas').evaluateAll(ns=>ns.map(n=>n.toDataURL()));
  assert.equal(plots.length,2);assert.notEqual(plots[0],plots[1]);
  await shot('map');
  await l('#st-files').click();await l('#st-inspect input[type=checkbox]').check();
  const [saved]=await Promise.all([page.waitForEvent('download'),l('#st-export').click()]);
  await saved.saveAs(dir+'/Survey-east.json');
  const w=JSON.parse(await readFile(dir+'/Survey-east.json','utf8')).project.workspace;
  const [westView,eastView]=w.views;
  assert.equal(westView.bindings.survey.inputMap,undefined);
  assert.equal(westView.display.paths[0].highlightMap,undefined);
  assert.equal(eastView.display.paths[0].inputMap['point:west'],'point:east');
  assert.equal(eastView.display.paths[0].highlightMap['point:west'],'point:east');
  assert.equal(eastView.bindings.survey.also[2].inputMap['point:west'],'point:east');
  assert.equal(eastView.display.blocks[1].inputMap['point:west'],'point:east');
  assert.equal(eastView.display.capture.panelPlacement,'frame');
  assert.equal(eastView.display.capture.panelMargin,4);
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors,await page?.locator('#st-status,.sd-notice').allTextContents());
  await page?.screenshot({path:dir+'/inputs-error.png'}).catch(()=>{});
  throw e;
}finally{await browser?.close();await server.close();}
