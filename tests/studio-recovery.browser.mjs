// Drafts stay separate from saved projects, including after reload.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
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
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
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
  page.setDefaultTimeout(11000);
  const loc=s=>page.locator(s);
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  await mkdir('.orbital-cache/engineering',{recursive:true});
  const shot=async name=>{await page.waitForTimeout(300);await page.screenshot({path:'.orbital-cache/engineering/draft-'+name+'.jpg',quality:92});};
  const go=async(url='?studio=aurora')=>page.goto(app.url+'/'+url,{waitUntil:'domcontentloaded'});
  const menu=async name=>loc('[data-menu="'+name+'"]').click();
  const esc=async()=>page.keyboard.press('Escape');
  const command=async(name)=>loc('.sd-popup').getByRole('menuitem',{name}).click();
  const resize=(width,height)=>page.setViewportSize({width,height});
  try {

    const click=s=>loc(s).click();
    const fill=(s,v)=>loc(s).fill(v);
    const reload=async()=>{
      await page.reload({waitUntil:'domcontentloaded'});
      await loc('#st-create').waitFor({timeout:45000});
      await click('#st-drafts');
      await loc('.sr-versions article').first().waitFor();
    };
    const restored=async title=>{
      await loc('.sr-versions article').first().locator('.sr-continue').filter({hasText:title}).click();
      await loc('#st-recovery-dialog').waitFor({state:'detached'});
    };
    const check=async()=>{
      await loc('#st-recovery').filter({hasText:/Draft saved|Draft error/}).waitFor();
      assert.equal(await loc('#st-recovery').innerText(),'Draft saved',await loc('#st-recovery').getAttribute('title'));
    };
    const by=s=>loc('#sd-reports [name='+s+']');
    const tool=name=>button('#sd-reports',name);
    const satellite='[data-key="sat:3000000010"]';
    await go();
    await loc('#st-plot .st-traces canvas').first().waitFor({timeout:45000});
    await click(satellite);await click('#st-save');
    await loc('#st-status').filter({hasText:/Saved/}).waitFor();
    await click('#st-manager');
    const query=loc('#sd-reports input[type=search]').first();
    await query.fill('altitude');await query.press('Enter');
    await query.fill('speed');await tool('+ Speed');
    await tool('ƒx Formula');await by('set-formula').fill('a / b');await tool('+ Column');
    await loc('#sd-reports .sd-column').last().getByLabel('Column name').fill('Recovery ratio');
    await tool('All');await query.fill('sunlit');await tool('Filter time');
    await by('title').fill('Unfinished sunlight study');
    await by('cadence').fill('54');await check();
    await click('#sd-reports [aria-label^=Minimize]');
    await click('#st-inspect-toggle');
    await fill('#sd-properties input[name=name]','Aurora draft only');
    await check();
    await click('#sd-properties [aria-label^=Minimize]');
    await click('#st-script');
    await fill('#st-source','list\n# never automatically executed');
    await check();await reload();
    assert.equal(await loc('.sr-versions article').count(),1);
    const [recovery]=await Promise.all([page.waitForEvent('download'),button('#st-recovery-dialog','Save private workflow')]);
    const flow=JSON.parse(await (await import('node:fs/promises')).readFile(await recovery.path(),'utf8'));
    assert.equal(flow.parameters.draft.editors.length,3);
    assert.ok(JSON.stringify(flow.parameters.draft.editors).includes('never automatically executed'));
    assert.deepEqual(flow.steps.map(s=>s.tool),['of_status','of_import','of_draft']);
    await button('#st-recovery-dialog','Close recovery');await click('#st-workflow-start');
    const wf=loc('#of-workflow');
    await wf.locator('[data-file]').setInputFiles(await recovery.path());
    await wf.locator('[data-state=checked]').waitFor();
    await wf.locator('[data-run]').click();
    await wf.locator('[data-state=complete]').waitFor();
    assert.equal(JSON.parse(await wf.locator('[data-output]').innerText()).data.total,3);
    await wf.locator('[data-hide]').click();await click('#st-drafts');
    await loc('.sr-versions article').first().waitFor();
    await shot('library');await resize(390,844);await shot('phone');await resize(1366,768);
    await restored('Unfinished sunlight study');
    assert.equal(await by('title').inputValue(),'Unfinished sunlight study');
    assert.equal(await by('cadence').inputValue(),'54');
    assert(await by('intervalId').inputValue());
    assert.equal(await loc('#sd-reports .sd-column').count(),3);
    assert.equal(await loc('#sd-reports .sd-column').last().getByLabel('Column name').inputValue(),'Recovery ratio');
    await tool('Generate graph');
    await loc('#st-plot .sd-legend span').filter({hasText:'Recovery ratio'}).first().waitFor();
    await click('#st-recovery');await restored('Properties');
    assert.equal(await loc('#sd-properties input[name=name]').inputValue(),'Aurora draft only');
    await button('#sd-properties','OK');
    await loc(satellite).filter({hasText:'Aurora draft only'}).waitFor();
    await click('#st-recovery');await restored('Script console');
    assert.equal(await loc('#st-source').inputValue(),'list\n# never automatically executed');
    await click('#st-analysis');await click('#st-formula');
    await fill('#cb-settings [name=resultName]','Recovery calculation');
    await esc();await button('#calc-builder','Keep draft & close');
    await loc('#calc-builder').waitFor({state:'detached'});
    await reload();
    assert.equal(await loc('.sr-versions article').count(),1);
    await restored('Recovery calculation');
    assert.equal(await loc('#cb-settings [name=resultName]').inputValue(),'Recovery calculation');
    await esc();await button('#calc-builder','Discard');
    await click('#st-insert');await click('#st-vehicle');
    await fill('#vehicle-form [name=vehicleName]','New satellite');
    await check();await reload();await restored('New satellite');
    assert.equal(await loc('#vehicle-form [name=vehicleName]').inputValue(),'New satellite');
    await esc();await click('#st-module');await click('#st-insert-coverage');
    await fill('#study-name','Unfinished grid');
    await loc('#study-area').selectOption('polygon');
    await fill('#study-polygon','-81,32\n-65,32\n-65,46\n-81,46');
    await fill('#study-spacing','1.75');
    const figures=loc('#study-figures > *');
    const original=await figures.count();
    await click('#study-add-figure');
    await check();await reload();await restored('Unfinished grid');
    assert.equal(await loc('#study-area').inputValue(),'polygon');
    assert.equal(await loc('#study-spacing').inputValue(),'1.75');
    assert.equal(await figures.count(),original+1);
    await esc();await click(satellite);await menu('Insert');await command(/Insert child/);
    await loc('#sd-insert [name=class]').selectOption('sensor');await button('#sd-insert','Continue…');
    await fill('#sd-device [name=name]','Draft camera');
    await loc('#sd-device [name=shape]').selectOption('ellipse');await check();await esc();
    await click('#sd-open-access');
    await loc('#sd-access [name=to]').selectOption('point:atlantic');
    await fill('#sd-access [name=mask]','16.25');
    await fill('#sd-access [name=name]','Draft pass');
    await check();await esc();
    await menu('Analysis');await command(/Parameter study/);
    await fill('#lt-levels-0','3, 6, 12');await click('#lt-close');
    await check();await reload();await restored('Draft camera');
    assert.equal(await loc('#sd-device [name=shape]').inputValue(),'ellipse');
    await esc();await click('#st-recovery');await restored('Draft pass');
    assert.equal(await loc('#sd-access [name=mask]').inputValue(),'16.25');
    await esc();await click('#st-recovery');await restored('Parameter study');
    assert.equal(await loc('#lt-levels-0').inputValue(),'3, 6, 12');await click('#lt-close');
    await click('#st-scenario');await button('#st-dates','7 d');
    const end=await loc('#st-dates [name=end]').inputValue();
    await click('#st-views');await click('#st-add-globe');
    await fill('#st-window [name=name]','Unfinished viewer');
    await loc('#st-window [name=frame]').selectOption('eci');
    await click('#st-results');await click('#st-new-output');
    await loc('#st-output-form [name=kind]').selectOption('map');
    await fill('#st-output-form [name=name]','Proposed map');
    await check();await reload();await restored('Proposed map');
    assert.equal(await loc('#st-output-form [name=kind]').inputValue(),'map');
    assert.equal(await loc('#st-output-form [name=name]').inputValue(),'Proposed map');
    await button('#st-output-form','Cancel');
    await click('#st-recovery');await restored('Unfinished viewer');
    assert.equal(await loc('#st-window [name=frame]').inputValue(),'eci');
    assert.equal(await loc('#st-window [name=name]').inputValue(),'Unfinished viewer');
    await button('#st-window','Cancel');
    await click('#st-recovery');await restored('Scenario properties');
    assert.equal(await loc('#st-dates [name=end]').inputValue(),end);
    await button('#st-dates','Cancel');
    await click('#st-recovery');
    assert.equal(await loc('.sr-continue').filter({hasText:/Unfinished viewer|Proposed map|Scenario properties/}).count(),0);
    await loc('.sr-tool [aria-label*="Script console"]').first().click();
    await button('#st-recovery-dialog','Discard editor');
    await loc('.sr-continue').filter({hasText:'Script console'}).waitFor({state:'detached'});
    assert(await loc('.sr-continue').filter({hasText:'Draft camera'}).count());
    await button('#st-recovery-dialog','Close recovery');
    await menu('File');await command(/New \/ Open/);
    await loc('#st-launch .st-files button').filter({hasText:'Aurora'}).first().click();
    await loc(satellite).filter({hasText:'Aurora 01'}).waitFor();
    await menu('File');await command(/Recover drafts/);
    const rows=loc('.sr-versions article');const count=await rows.count();
    await rows.first().getByRole('button',{name:'Discard…'}).click();
    await rows.first().getByRole('button',{name:'Discard this draft'}).click();
    await page.waitForFunction(n=>document.querySelectorAll('.sr-versions article').length===n-1,count);
    await loc('#st-recovery-dialog input[type=checkbox]').uncheck();
    await button('#st-recovery-dialog','Close recovery');
    assert.equal(await loc('#st-recovery').innerText(),'Drafts off');
    assert.deepEqual(errors,[]);
    console.log('Recovered formula report, property edits, script, builder, spacecraft and coverage after reload. Original remained independent. Discard and opt-out passed.');

  }catch(error){await shot('failure');console.log(errors,await loc('#st-status,#st-recovery-dialog').allInnerTexts());throw error;}
}finally{await browser?.close();await app.close();}
