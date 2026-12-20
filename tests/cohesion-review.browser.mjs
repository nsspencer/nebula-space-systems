import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/cohesion-review';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],states=[];
try{
  browser=await chromium.launch(launchOptions);
  page=await livePage(browser);
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(11500);
  await page.setViewportSize({width:1220,height:760});
  const l=s=>page.locator(s);
  const snap=async name=>{
    await page.waitForTimeout(310);
    const state=await page.evaluate(()=>Object.fromEntries(['#st-inspect','#st-tabs','#st-tree','#st-shortcuts','#sd-properties'].map(sel=>{
      const n=document.querySelector(sel);
      if(!n?.clientWidth)return [sel,null];
      const b=n.getBoundingClientRect();
      return [sel,{width:b.width,height:b.height,scroll:n.scrollHeight,overflow:n.scrollWidth-n.clientWidth,
        actions:[...n.querySelectorAll('button,summary')].filter(e=>e.offsetWidth).map(btn=>btn.innerText.trim().slice(0,70))}];
    })));
    states.push({name,...state});
    console.log(name,JSON.stringify(state['#st-inspect'])?.slice(0,270));
    await page.screenshot({path:dir+'/'+name+'.png'});
  };
  await page.goto(server.url+'/?studio=aurora&earthMemory=compact&graphicsApi=1',{waitUntil:'domcontentloaded'});
  await globeReady(page);
  const object=l('#st-tree [data-key="sat:3000000010"]').first();
  await object.click();
  await snap('satellite');
  const jump=l('.sd-inspect-nav select'),props=l('#sd-properties');
  const actions=l('.sd-inspect-nav [aria-haspopup=menu]');
  const menu=l('.sd-popup:not([hidden])');
  await actions.click();
  await menu.getByRole('menuitem',{name:'Graphics manager…'}).waitFor();
  await snap('object-menu');
  await page.keyboard.press('Escape');
  assert.ok(await actions.evaluate(n=>n===document.activeElement));
  await l('#st-inspect-toggle').click();
  await l('.sd-props').waitFor();
  await snap('properties');
  const pages=await props.locator('.sd-props nav button').allTextContents();
  assert.deepEqual(await jump.locator('option[value^="page:"]').allTextContents(),pages);
  const name=props.locator('[name=name]').first();
  await name.fill('Retained orbit draft');
  await props.getByRole('button',{name:/^Minimize/}).click();
  await jump.selectOption('page:Attitude');
  assert.equal(await props.locator('.sd-page:visible h3').first().innerText(),'Attitude');
  await props.locator('nav').getByText('Basic',{exact:true}).click();
  assert.equal(await name.inputValue(),'Retained orbit draft');
  await props.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await l('#st-inspect h2').first().innerText(),'Aurora 01');
  await l('#st-views').click();
  await l('#st-window').waitFor();
  await snap('view');
  assert.equal(await l('#st-inspect h2').first().innerText(),'View settings');
  assert.equal(await l('#st-views').innerText(),'View settings');
  await object.click();
  await page.setViewportSize({width:960,height:650});
  await snap('compact');
  for(const key of ['compact','satellite']){
    const sample=states.find(r=>r.name===key);
    const tabAction=sample['#st-tabs'].actions.includes('View settings');
    if(key==='satellite')assert.equal(tabAction,false,'Duplicate view settings');
    const inspector=states.find(r=>r.name===key)['#st-inspect'];
    assert.equal(inspector.overflow,0);
  }
  const clearance=await l('#st-inspect').evaluate(el=>el.getBoundingClientRect().bottom-el.querySelector('dl').getBoundingClientRect().bottom);
  assert.ok(clearance>0,'Orbit details below fold by '+(-clearance)+' px');
  await jump.selectOption('Connections');
  await l('#sd-users').waitFor();
  assert.match(await l('#sd-users').innerText(),/Station elevation/);
  await page.keyboard.press('Escape');
  console.log('Verified selection commands, focus return, tab parity, retained draft, cancel, view naming, connections. Summary clearance',clearance);
  await writeFile(dir+'/review.json',JSON.stringify(states,null,2));
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors);
  await page?.screenshot({path:dir+'/failed.png'});throw e;
}finally{await browser?.close();await server.close();}

