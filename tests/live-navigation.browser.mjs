import { chromium } from 'playwright-core';
import { start } from '../server.mjs';
import {startTrace} from './release-support.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const root=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/ux-live';
await mkdir(root,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page,finishTrace;
const errors=[];
const group=process.env.ORBITAL_EXPORT_GROUP||'all';
assert.ok(['all','catalog','layers','handoff','mobile','ride'].includes(group));
const run=name=>group==='all'||group===name;
try{
  browser=await chromium.launch(launchOptions);
  const mobile={width:390,height:844},small={width:340,height:690};
  page=await livePage(browser);
  if(group!=='all')await page.setViewportSize(['mobile','ride'].includes(group)?mobile:{width:960,height:650});
  finishTrace=await startTrace(page);
  page.setDefaultNavigationTimeout(45000);
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  const l=s=>page.locator(s);
  await page.goto(server.url+'/'+(process.env.ORBITAL_EARTH_MEMORY==='compact'?'?earthMemory=compact':''),{waitUntil:'domcontentloaded'});
  await globeReady(page);

  const checkBounds = async selector => {
    const {x,y,width,height}=await l(selector).boundingBox();
    const size=page.viewportSize();
    assert.ok(x>=0 && y>=0 && x+width<=size.width+1 && y+height<=size.height+1, selector+' outside viewport');
  };
  const waitCount=text=>page.getByText(text,{exact:true}).waitFor();
  const query=l('#globe-query'), layer=name=>l('#world-layers [name="'+name+'"]');


  // The explorer must reach the entire catalog, including lower-ranked partial matches.
  if(run('catalog')){
  await page.keyboard.press('/');
  await waitCount('1–24 of 37');
  await query.fill('sat');
  await waitCount('1–24 of 33');
  await l('#globe-search-next').click();
  await waitCount('25–33 of 33');
  await checkBounds('#globe-search');
  await page.screenshot({path:join(root,'catalog.png')});
  assert.equal(await l('#globe-results button').count(),9);
  assert.match(await l('#globe-results button').last().innerText(),/50032/);
  await query.press('PageUp');
  await waitCount('1–24 of 33');
  await l('#globe-search-type').selectOption('debris');
  await waitCount('0 matches');
  await l('#globe-search-type').selectOption('payload');
  await waitCount('1–24 of 33');
  await l('#globe-search-orbit').selectOption('GEO');
  await waitCount('0 matches');
  await l('#globe-search-reset').click();
  await waitCount('1–24 of 37');
  await query.fill('500');
  await waitCount('1–24 of 33');
  await query.press('ArrowDown');
  await query.press('ArrowDown');
  await query.press('Enter');
  await l('#orbit-norad').filter({hasText:'50001'}).waitFor();
  await page.keyboard.press('Control+k');
  await waitCount('1–24 of 37');
  assert.match(await l('#globe-results button').first().innerText(),/50001/);
  await query.press('Escape');
  assert.equal(await l('#globe-search').isVisible(),false);
  await l('#globe-dismiss').click();
  }

  // The globe has independent layers. Disabled layers survive a reload or a trip through Studio.
  if(run('layers')||run('handoff')){
  await page.keyboard.press('l');
  await layer('clouds').uncheck();
  assert.equal(await layer('shadows').isDisabled(),true);
  await layer('satellites').uncheck();
  await layer('track').uncheck();
  await l('#layer-close').click();
  assert.equal(await l('#globe-bands').isVisible(),false);
  assert.equal(await l('#globe-trails').isDisabled(),true);
  if(run('layers')){
  await page.keyboard.press('m');
  await l('#world-view[aria-pressed=true]').waitFor();
  await l('#map-options').click();
  assert.equal(await layer('clouds').isChecked(),true);
  assert.equal(await layer('stars').isVisible(),false);
  await layer('night').uncheck();
  await l('#layer-weather').click();
  assert.equal(await l('#lightning-visible').isVisible(),false);
  await l('#sources-close').click();
  await page.keyboard.press('g');
  await l('#orbit-earth[aria-pressed=true]').waitFor();
  await page.reload({waitUntil:'domcontentloaded'});
  await globeReady(page);
  }
  if(run('handoff')){
  await l('#studio-open').click();
  await l('#st-create').waitFor();
  await l('#st-create [type=submit]').click();
  await l('body.studio-open #st-scenario').waitFor();
  await page.screenshot({path:join(root,'handoff.png')});
  await l('#st-close').click();
  await l('body.studio-open').waitFor({state:'detached'});
  await globeReady(page);
  }
  await l('#map-options').click();
  assert.equal(await layer('clouds').isChecked(),false);
  assert.equal(await layer('track').isChecked(),false);
  await l('#reset-layers').click();
  assert.equal(await layer('clouds').isChecked(),true);
  assert.equal(await l('#globe-bands').isVisible(),true);
  await l('#layer-close').click();
  }

  // Small touch-sized layouts, fast Enter, typed live elevation and a non-default time window.
  if(run('mobile')||run('ride')){
  await page.setViewportSize(mobile);
  await l('#globe-find').click();
  await waitCount('1–24 of 37');
  await checkBounds('#globe-search');
  await query.fill('25544');
  await query.press('Enter');
  await l('#globe-fly').waitFor();
  await page.setViewportSize(small);
  await checkBounds('#globe-dismiss');
  await checkBounds('#globe-tools');
  if(run('mobile')){
  await l('#globe-analyze').click();
  await l('#analysis-results').waitFor();
  await l('#live-mask').fill('90');
  await l('#live-mask').press('Enter');
  assert.equal(await l('#analysis-period').isDisabled(),true);
  assert.equal(await l('#analysis-results').getAttribute('inert'),'');
  await l('#live-mask').fill('13.5');
  await l('#live-mask').press('Enter');
  await l('#analysis-period').selectOption('6');
  await l('#analysis-results').waitFor();
  assert.equal(await l('#analysis-mask').inputValue(),'13.5');
  assert.match(await l('#analysis-status').innerText(),/6 h from/);
  await l('#light-tab').click();
  await checkBounds('#analysis-panel');
  await page.screenshot({path:join(root,'mobile.png')});
  await l('#analysis-close').click();
  }
  await l('#world-view').click();
  if(run('mobile')){
  await l('#map-options').click();
  if(group==='all')assert.equal(await layer('night').isChecked(),false);
  await checkBounds('#world-layers');
  await l('#reset-layers').click();
  await l('#layer-close').click();
  }
  if(run('ride')){
  await l('#globe-fly').click();
  await l('#orbit-map-toggle').waitFor();
  await l('#orbit-map-toggle').click();
  await l('#orbit-map-close').click();
  await l('#globe-find').click();
  await l('#globe-search-close').click();
  assert.ok(await l('#orbit-back').isVisible(),'Cancelling Find should preserve the ride');
  await l('#orbit-back').click();
  await l('#world-map').waitFor();
  await l('#view-sky').click();
  await l('#apply-location').click();
  await l('#sky-dismiss').waitFor();
  await l('#selected-name').filter({hasText:'ISS'}).waitFor();
  await page.keyboard.press('Control+k');
  await l('#objects-dialog').waitFor();
  assert.ok(await l('#find-object').evaluate(n=>n===document.activeElement));
  await page.keyboard.press('Escape');
  await l('#objects-dialog').waitFor({state:'hidden'});
  await l('#sky-dismiss').click();
  assert.equal(await l('#sky-dismiss').isVisible(),false);
  await l('#open-earth').click();
  await globeReady(page);
  }
  }
  if(run('catalog')){
  await page.setViewportSize({width:768,height:348});
  await l('#globe-find').click();
  await waitCount('1–24 of 37');
  await checkBounds('#globe-search');
  await l('#globe-search-close').click();
  }
  assert.deepEqual(errors,[]);
  console.log('Live navigation passed',group);
}catch(e){
  await finishTrace?.(e);
  console.error(e,errors,await page?.locator('body').innerText({timeout:3000}).then(s=>s.slice(0,500)).catch(()=>''));
  await page?.screenshot({path:join(root,'failed.jpg'),timeout:4000}).catch(()=>{});
  throw e;
}finally{await finishTrace?.();await browser?.close();await server.close();}
