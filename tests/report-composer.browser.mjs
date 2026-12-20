// Build a multi-column report, derive a quantity and filter it by a condition.
// No scenario fixtures, injected components, stored projects or server-side setup.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {mkdir} from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));
await mkdir('.orbital-cache/ux-reports',{recursive:true});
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

  const loc=s=>page.locator(s);
  const click=s=>loc(s).click();
  const button=(host,name)=>loc(host).getByRole('button',{name,exact:true}).click();
  const menu=async(group,entry)=>{
    await click('[data-menu="'+group+'"]');
    await loc('.sd-popup').getByRole('menuitem',{name:entry}).click();
  };
  const fill=async(host,fields)=>{
    for(const [key,value] of Object.entries(fields))await loc(host+' [name='+key+']').fill(String(value));
  };
  const shot=name=>page.screenshot({path:'.orbital-cache/ux-reports/'+name+'.jpg',quality:96});
  page.setDefaultTimeout(14000);
  try{
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded',timeout:60000});
    await loc('#st-create').waitFor({timeout:45000});
    await fill('#st-create',{name:'Blue Ridge | Contact study',epoch:'2026-12-16T00:00'});
    await button('#st-create','6 h');
    assert.equal(await loc('#st-create [name=end]').inputValue(),'2026-12-16T06:00');
    await button('#st-create','24 h');

    await button('#st-create','Create scenario');
    await loc('#st-new').waitFor();
    assert.equal(await loc('#st-list [data-key]').count(),3);
    await click('#st-new');await click('#st-class-picker');
    await loc('#sd-insert [name=method]').selectOption('elliptical');
    await button('#sd-insert','Continue…');
    await fill('#mission',{vehicleName:'Kestrel 01',perigeeKm:520,apogeeKm:690,inclination:66,raan:42,argument:25,anomaly:0});
    await loc('#mission [name=propagator]').selectOption('j2');
    await click('#vehicle-add');await loc('#st-edit-vehicle').waitFor();
    await menu('Insert',/Ground location/);
    await fill('#st-location-form',{label:'Dulles',latitude:38.95,longitude:-77.45,height:100});
    await button('#st-location-form','Insert location');

    await click('[data-key^="sat:"]');
    await click('#st-manager');
    const search=loc('#sd-reports input[type=search]');
    const report='#sd-reports',form=k=>loc(report+' [name="'+k+'"]'),tool=name=>button(report,name);
    const columns=loc('#sd-reports .sd-column');
    await search.waitFor();
    await loc('#sd-reports .sd-sample').filter({hasText:'UTC'}).waitFor();
    await shot('draft');
    const category=loc('#sd-reports').getByLabel('Field group');
    await category.selectOption('Vectors');
    assert.equal(await loc('#sd-reports [data-field="field:altitude"]').count(),0);
    await search.fill('notavisiblefield');
    await tool('Reset filters');
    assert.equal(await search.inputValue(),'');
    assert.equal(await category.inputValue(),'');
    await search.fill('altitude');
    assert.equal(await loc('#sd-reports [data-field][aria-pressed=true]').getAttribute('data-field'),'field:altitude');
    await search.press('Enter');
    await search.fill('speed');await shot('speed2');
    await tool('+ Speed');
    assert.equal(await columns.count(),2);
    await tool('ƒx Formula');
    await form('set-formula').fill('a / b');
    await loc('#sd-reports .sd-sample').filter({hasText:'UTC'}).waitFor();
    await shot('formula2');
    await tool('+ Column');
    assert.equal(await columns.count(),3);
    await columns.nth(2).getByLabel('Column name').fill('Height over speed');
    await page.setViewportSize({width:390,height:844});
    await tool('Columns · 3');
    await columns.nth(2).getByRole('button',{name:/Move up/}).click();
    assert.equal(await columns.nth(1).getByLabel('Column name').inputValue(),'Height over speed');
    await columns.nth(1).getByRole('button',{name:/Move down/}).click();
    assert.equal(await columns.nth(2).getByLabel('Column name').inputValue(),'Height over speed');
    await tool('Columns · 3');
    assert.ok(await loc('#sd-reports .sd-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await shot('phone2');
    await tool('Timing');await shot('phone3');
    await tool('Display');await shot('phone4');
    await tool('Fields');
    await tool('All');
    await search.fill('sunlit');
    await tool('Filter time');
    await shot('phone5');
    await page.setViewportSize({width:1366,height:768});
    await form('title').fill('Flight measurements');
    await tool('Generate graph');
    await loc('#st-plot .sd-chart').waitFor();
    assert.equal(await loc('#st-plot .sd-legend span').count(),3);
    await loc('#st-plot .sd-legend').filter({hasText:'Height over speed'}).waitFor();
    await shot('result');
    await button('#st-plot','Table');
    await loc('#st-plot table td').first().waitFor();
    await shot('table');
    const values=(await loc('#st-plot table tr').filter({has:loc('td')}).first().locator('td').allInnerTexts()).slice(-3).map(Number);
    assert.ok(Math.abs(values[2]-values[0]/values[1])<0.001,values.join(', '));
    console.log('Report composer desktop, narrow layout, expression, filter, chart and table passed',values);
    assert.deepEqual(errors,[]);

  }catch(err){
    console.error(errors, await loc('#sd-reports .sd-notice').allInnerTexts());
    await shot('oops');throw err;
  }
}finally{await browser?.close();await app.close();}
