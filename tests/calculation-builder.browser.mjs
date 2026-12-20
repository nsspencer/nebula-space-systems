// Scenario and timeline checks, with a synthetic orbit and no network feeds.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));
const app = await start({ port: 0, offline: true, host: '127.0.0.1' });
let browser;
try {
  browser = await chromium.launch({ executablePath, args: process.platform === 'win32' ? ['--enable-gpu','--use-angle=d3d11'] : [] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => {
    if (entry.type() === 'error' && !entry.text().startsWith('Failed to load resource')) errors.push(entry.text().slice(0, 500));
  });
  // The synthetic catalog has its own version. Never mix in a server revision.
  await page.route('**/api/updates', route => route.fulfill({ status: 204 }));
  await page.route('**/api/catalog', route => route.fulfill({ json: {
    elements: [['25544', 'ISS (TEST)', Date.now(), 15.5, 0.0001, 51.6, 50, 0, 70, 0, 0, 0]],
    objects: {}, owners: {}, sources: [], offline: true, version: 1,
  } }));
  await page.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  const byId = id => page.locator('#' + id);
  const click = id => byId(id).click({timeout:8000});
  const ready = async () => {
    await byId('orbit-view[data-phase="orbit"]').waitFor({timeout:40000});
    assert.deepEqual(errors, []);
  };

  page.setDefaultTimeout(7500);
  const shot=async name=>{
    if(process.env.MISSION_SHOTS)await page.screenshot({path:'.orbital-cache/cb-'+name+'.jpg',quality:95});
  };
  const active=page.locator('#cb-steps [data-active=true]');
  const control=name=>active.locator('[name="'+name+'"]');
  const add=async op=>{
    await byId('cb-search').fill(op);
    await page.locator('#cb-items [data-key="'+op+'"]').click();
  };
  const results=()=>page.waitForSelector('#cb-preview canvas');
  try {
    await page.goto(app.url+'/?studio=aurora&builder=1',{waitUntil:'domcontentloaded'});await ready();
    await byId('calc-builder').waitFor();
    await shot('start');
    await add('altitude');
    await control('ref-satellite').selectOption('sat:3000000010');
    const altitude=await active.locator('.cb-step-label').textContent();
    await add('range');
    await control('ref-from').selectOption('sat:3000000010');
    await control('ref-to').selectOption('point:atlantic');
    await click('cb-formula');
    await active.getByRole('button',{name:'＋ Variable'}).click();
    await control('ref-1').selectOption({label:altitude+' · km'});
    await active.getByRole('button',{name:'＋ Variable'}).click();
    await control('ref-2').selectOption('elevation');
    for(const [i,name] of ['slant','height','el'].entries()){
      await control('var-'+i).fill(name);await control('var-'+i).blur();
    }
    await control('name').fill('Excess path above horizon');
    await control('formula').fill('if(el > 0, slant - missing, 0)');
    assert(await byId('cb-apply').isDisabled());
    await control('formula').fill('if(el > 0, slant - height, 0)');
    await control('unit').fill('km');
    await page.locator('#cb-settings [name=resultName]').fill('Path geometry');
    assert.equal(await control('unit').inputValue(),'km');
    assert.equal(await page.locator('#cb-settings [name=resultName]').inputValue(),'Path geometry');
    await results();await shot('formula');
    await click('cb-apply');
    await page.waitForFunction(()=>document.querySelectorAll('.st-traces canvas').length===3);
    await shot('result');
    await click('st-edit-builder');
    await results();
    assert.equal(await page.locator('#cb-settings [name=resultName]').inputValue(),'Path geometry');
    assert.equal(await control('formula').inputValue(),'if(el > 0, slant - height, 0)');
    await page.locator('#cb-settings [name=mode]').selectOption('table');
    await click('cb-apply');await page.waitForSelector('#st-plot td');
    await click('st-save');
    await page.waitForFunction(()=>document.querySelector('#st-status').textContent.startsWith('Saved'));
    await click('st-edit-builder');
    assert.equal(await page.locator('#cb-settings [name=mode]').inputValue(),'table');
    await click('cb-close');
    await page.locator('#st-list [data-key="sat:3000000010"]').click();
    await click('st-use-input');
    assert.equal(await page.locator('#cb-items [data-key=threshold]').count(),0);
    await byId('cb-filter').getByRole('button').click();
    await add('threshold');
    await active.getByRole('button',{name:'Create input for Value'}).click();
    await add('altitude');await control('ref-satellite').selectOption('sat:3000000010');
    await results();
    await click('cb-undo');await click('cb-redo');await results();
    await page.setViewportSize({width:390,height:844});
    await page.locator('.cb-mobile [data-page=edit]').click();
    await shot('phone');
    await page.locator('.cb-mobile [data-page=result]').click();
    await page.locator('#cb-settings [name=mode]').selectOption('events');
    await results();await shot('phone-result');
    await click('cb-apply');await page.waitForSelector('#st-plot td');
    await page.setViewportSize({width:1440,height:900});
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});await ready();
    await byId('st-create').locator('button[type=submit]').click();
    await click('st-analysis');await shot('analysis');await click('st-build');
    await add('elevation');
    await active.getByRole('button',{name:'Insert object for Observer'}).click();
    await page.fill('#cb-location [name=label]','Ground A');
    await page.fill('#cb-location [name=latitude]','44');
    await page.fill('#cb-location [name=longitude]','38');
    await byId('cb-location').locator('button').click();
    await active.getByRole('button',{name:'Insert object for Look toward'}).click();
    await click('cb-design');
    await page.fill('#mission [name=vehicleName]','Survey vehicle');
    await click('vehicle-add');
    await results();
    await shot('native');
    assert.equal(await page.locator('#st-list [data-key^="sat:"]').count(),0);
    await click('cb-undo');
    assert.equal(await byId('cb-apply').isDisabled(),true);
    await click('cb-redo');await results();
    await click('cb-apply');
    await page.waitForSelector('#st-plot .st-traces canvas');
    assert.equal(await page.locator('#st-list [data-key^="sat:"]').count(),1);
    assert.equal(await page.locator('#st-list [data-key^="point:"]').count(),1);
    await click('st-analysis');await click('st-build');
    await click('cb-objects');await click('cb-insert');
    await page.fill('#cb-shelf [name=catalog]','25544');
    await page.locator('#cb-shelf .cb-match').first().click();
    await add('altitude');await results();
    assert.equal(await control('ref-satellite').inputValue(),'sat:25544');
    await click('cb-close');await page.locator('#cb-status').getByText('Discard',{exact:true}).click();
    assert.equal(await page.locator('#st-list [data-key^="sat:"]').count(),1);
    assert.deepEqual(errors,[]);
    console.log('Nested input creation, three-variable formula validation, plot, table edit, undo/redo, filtered sources, mobile event report passed.');
  }catch(error){
    console.log(errors,await byId('cb-status').textContent({timeout:500}).catch(()=>null),await byId('st-status').textContent({timeout:500}).catch(()=>null));
    await shot('error');throw error;
  }
} finally {await browser?.close();await app.close();}
