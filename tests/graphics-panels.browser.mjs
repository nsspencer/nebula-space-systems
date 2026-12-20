import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {mkdir} from 'node:fs/promises';
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-panels';
await mkdir(dir,{recursive:true});
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  const group=process.env.ORBITAL_PANELS_GROUP||'all';
  assert.ok(['all','live','studio'].includes(group));
  const compact=process.env.ORBITAL_EARTH_MEMORY==='compact';
  if(compact)await page.setViewportSize({width:1200,height:760});
  const url=query=>app.url+'/?'+query+(compact?'&earthMemory=compact':'');
  console.log('Panel workflow',group,compact?'compact':'default');
  page.setDefaultTimeout(16000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.type()==='error'&&!e.text().startsWith('Failed to load resource'))errors.push(e.text());});
  const l=s=>page.locator(s),form=l('#st-window'),live=l('#live-graphics');
  const shot=name=>page.screenshot({path:dir+'/'+name+'.png'});
  const add=async(host,name,type)=>{
    await host.getByText('＋ Add text').click();
    const field=key=>host.locator('[name="'+key+'"]').last();
    await field('blockText').fill(name);
    await host.locator('summary').filter({hasText:'Layout & content'}).last().click();
    const item=key=>field('panel-'+key);
    await item('kind').selectOption(type);
    await item('free').check();
    return item;
  };
  const text=host=>host.locator('summary').filter({hasText:'On-screen text'}).click();
  if(group!=='studio'){
  await page.goto(url('sat=25544'),{waitUntil:'domcontentloaded'});await globeReady(page);
  await l('#map-options').click();await text(live);
  await add(live,'Altitude · {altitude|1} km','gauge');
  await l('#layer-close').click();
  const box=l('.of-floating.editable').first();
  await box.waitFor();
  const before=await box.boundingBox();
  const move=async(loc,dx,dy)=>{
    const r=await loc.boundingBox();
    await page.mouse.move(r.x+r.width/2,r.y+r.height/2);
    await page.mouse.down();await page.mouse.move(r.x+r.width/2+dx,r.y+r.height/2+dy,{steps:5});
    await page.mouse.up();await page.waitForTimeout(400);
  };
  await move(box,135,155);
  const dragged=await box.boundingBox();
  assert.ok(dragged.x-before.x>120&&dragged.y-before.y>140,JSON.stringify({before,dragged}));
  await move(box.locator('.of-grip'),101,0);
  assert.ok((await box.boundingBox()).width>before.width+90);
  await shot('live-gauge');
  await page.reload({waitUntil:'domcontentloaded'});await globeReady(page);await box.waitFor();
  const restored=await box.boundingBox();
  assert.ok(Math.abs(restored.x-dragged.x)<2&&restored.width>before.width+90);
  }
  if(group!=='live'){
  await page.goto(url('studio=aurora'),{waitUntil:'domcontentloaded'});
  await globeReady(page);
  await l('#st-views').click({timeout:45000});await text(form);
  const table=await add(form,'UTC | {clock}\nElevation | {value:elevation|2}°','table');
  await table('object').selectOption('sat:3000000010');await table('x').fill('10');await table('y').fill('-20');
  const trend=await add(form,'Station elevation','trend');await trend('source').selectOption('value:elevation');
  await trend('sampling').selectOption('playback');
  await trend('low').fill('-90');await trend('high').fill('90');await trend('seconds').fill('120');
  await form.getByRole('button',{name:'Apply view',exact:true}).click();
  const root=l('#studio > .of-readouts');
  await root.locator('table').waitFor();
  await root.locator('.of-leader:visible').waitFor();
  assert.match(await root.locator('table').innerText(),/-14.76/);
  assert.equal(await root.locator('small').innerText(),'-14.76 °');
  await l('#st-play').click();await page.waitForTimeout(1100);await l('#st-play').click();
  await page.waitForTimeout(300);
  assert.notEqual(await root.locator('small').innerText(),'-14.76 °');
  const leader=root.locator('.of-leader:visible');
  const length=await leader.evaluate(node=>parseFloat(node.style.width));
  assert.ok(length>0&&Number.isFinite(length));
  console.log('Leader length',length,'px. Updated elevation',await root.locator('small').innerText());
  await shot('studio-widgets');
  }
  assert.deepEqual(errors,[]);
}catch(e){console.error(errors);if(page)await page.screenshot({path:dir+'/panel-error.png'});throw e;}
finally{await browser?.close();await app.close();}
