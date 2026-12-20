// Wide reports and exports with local synthetic data and a clean profile.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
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
  await page.route('**/api/catalog', route => route.fulfill({ json: {elements:[],objects:{},owners:{},sources:[],offline:true,version:1} }));
  await page.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  const fleet=process.argv.includes('--fleet');
  page.setDefaultTimeout(fleet?60000:15000);
  const loc=s=>page.locator(s);

  const {shellRecords}=await import('../public/trades.mjs');
  const {createScenario,exportScenario}=await import('../public/scenarios.mjs');
  const lib=await import('satellite.js');
  const epoch=Date.UTC(2026,10,1);
  const records=shellRecords({planes:6,perPlane:12,phase:5,inclination:53,altitudeKm:550,propagator:'two-body'},epoch,lib,new Set(),72);
  const scenario=fleet?(await import('./fleet-fixture.mjs')).largeFleet():
    createScenario({name:'Walker · 72 spacecraft',start:epoch,end:epoch+3600000,records,selectedId:records[0][0]});
  const count=scenario.records.length;
  scenario.end=scenario.start+3600000;
  const button=(host,name)=>loc(host).getByRole('button',{name,exact:true}).click();
  const manager='#sd-reports',plot='#st-plot',tool=name=>button(manager,name),view=name=>button(plot,name);
  const shot=async name=>page.screenshot({path:'.orbital-cache/wide-reports/'+(fleet?'fleet-':'')+name+'.png'});
  await mkdir('.orbital-cache/wide-reports',{recursive:true});
  try {
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    const [chooser]=await Promise.all([page.waitForEvent('filechooser',{timeout:45000}),loc('#st-import').click({timeout:45000})]);
    await chooser.setFiles({name:'fleet.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(scenario,{includePrivate:true}))});
    await loc('#st-list [data-key^="sat:"]').first().waitFor();
    await loc('#st-find').fill('spacecraft');
    await loc('#st-list [data-key^="sat:"]').first().press('Control+a');
    await loc('#st-manager').click();
    await loc(manager+' [data-field="field:altitude"]').click();
    const t=performance.now();
    await tool('Compare '+count);await loc(manager+' .sd-column').first().waitFor();
    const compareMs=Math.round(performance.now()-t);
    console.log('Compare action',count,compareMs,'ms');
    const columns=loc(manager+' .sd-column');
    assert.equal(await columns.count(),48);
    await tool('Columns · '+count);
    await loc(manager+' [aria-label="Displayed report columns"]').selectOption(String(Math.floor((count-1)/48)*48));
    assert.equal(await columns.count(),count%48||48);
    const last=columns.last().getByLabel('Column name');
    await last.fill('Last satellite');
    await tool('Previous report columns');
    await tool('Next report columns');
    assert.equal(await last.inputValue(),'Last satellite');
    await loc(manager+' [name=title]').fill('All orbital heights');
    await tool('ƒx Formula');
    const second=loc(manager+' [name=bind-b]');
    const lastKey=await second.evaluate(el=>Array.from(el.options).find(o=>o.textContent.includes('Last satellite'))?.value);
    assert.ok(lastKey,'Formula picker includes the final column');
    await second.selectOption(lastKey);
    assert.equal(await second.inputValue(),lastKey);
    await tool('Display');
    assert.equal(await loc(manager+' [name=axes]').inputValue(),'lanes');
    if(fleet){
      await loc(manager+' [name=cadence]').fill('0.1');
      await tool('Generate graph');
      await loc(manager+' .sd-source.sd-warning').first().waitFor();
      assert.match(await loc(manager).innerText(),/at least .* s/);
    }
    await loc(manager+' [name=cadence]').fill('30');
    await shot('editor');
    const startPlot=performance.now();
    await tool('Generate graph');
    await loc(plot+' .sd-chart').waitFor({timeout:45000});
    console.log('Graph and computation',Math.round(performance.now()-startPlot),'ms');
    const legend=loc(plot+' .sd-legend span');
    assert.equal(await legend.count(),32);
    await legend.first().click();await view('Next plot channels');
    const lanePages=loc(plot+' [aria-label="Displayed plot channels"]');
    await lanePages.selectOption(String(Math.floor((count-1)/32)*32));
    assert.equal(await legend.count(),count%32||32);
    assert.match(await legend.last().innerText(),/Last satellite/);
    await page.waitForTimeout(200);await shot('graph');
    const csv=async()=>{
      const [download]=await Promise.all([page.waitForEvent('download'),view('CSV')]);
      return (await readFile(await download.path(),'utf8')).trim().split(/\r?\n/);
    };
    const visible=await csv();
    assert.equal(visible.length,122);
    assert.equal(visible[0].split(',').length,count+4);
    assert.match(visible[0],/Last satellite/);
    await lanePages.selectOption('0');
    assert.equal(await legend.first().getAttribute('aria-pressed'),'false');
    await view('Table');
    assert.equal(await loc(plot+' tr').first().locator('th').count(),49);
    await loc(plot+' [aria-label="Displayed table columns"]').selectOption(String(Math.floor((count-1)/48)*48));
    assert.equal(await loc(plot+' tr').first().locator('th').count(),(count%48||48)+1);
    const tail=loc(plot+' th button').last();assert.match(await tail.innerText(),/Last satellite/);
    await tail.click();
    const all=await csv();
    assert.equal(all.length,122);
    assert.equal(all[0].split(',').length,count+5);
    const values=all.slice(1).map(row=>Number(row.split(',').at(-1)));
    assert.ok(values.every((v,i)=>v>500&&v<600&&(!i||v>=values[i-1])));
    await view('Plot');
    assert.equal(await legend.first().getAttribute('aria-pressed'),'false');
    assert.equal((await csv())[0],visible[0]);
    await view('Table');
    await view('Export…');await loc('#studio-export [name=format]').selectOption('json');
    const [file]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
    const {rows,metadata}=JSON.parse(await readFile(await file.path(),'utf8'));
    assert.ok(metadata.run.revision&&metadata.channels.length===count);
    assert.equal(rows.length,121);
    assert.equal(Object.keys(rows[0]).length,count+5);
    await loc('#se-close').click();
    await shot('table');
    await view('Passes');
    const stats=loc(plot+' .sd-pass-channel');
    assert.equal(await stats.count(),Math.min(128,count));
    if(count>128)await loc(plot+' [aria-label="Displayed pass statistics"]').selectOption(String(Math.floor((count-1)/128)*128));
    assert.match(await stats.last().innerText(),/Last satellite/);
    const summary=await csv();
    assert.equal(summary.length,count+1);
    assert.match(summary.at(-1),/Last satellite/);
    await shot('passes');
    assert.deepEqual(errors,[]);
    console.log(count+' satellites × 121 timestamps, paging, edits, visibility, sorting, CSV and JSON passed. Compare action '+compareMs+' ms.');
  }catch(err){
    console.error(errors,await loc('#st-status').allInnerTexts(),await loc('#sd-reports .sd-notice').allInnerTexts());
    await shot('failure');throw err;
  }
}finally{await browser?.close();await app.close();}
