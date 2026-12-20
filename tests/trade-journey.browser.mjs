// New project through promotion, without a prebuilt lab or example scenario.
import assert from 'node:assert/strict';
import {roundTripStudy,saveDownload} from './journey-files.mjs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(p=>p&&existsSync(p));
const server=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try {
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{latitude:38,longitude:-77,label:'Sample'}}}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  const loc=key=>page.locator(key);
  const click=key=>loc('#'+key).click();
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  const menu=async name=>{
    await loc('[data-menu=Analysis]').click();
    await loc('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const shot=name=>page.screenshot({path:'.orbital-cache/trade-journey-'+name+'.jpg',quality:92});
  const fill=async (parent,fields)=>{
    for(const [field,value] of Object.entries(fields))await loc(parent+' [name='+field+']').fill(value);
  };
  try {
    page.setDefaultTimeout(12000);
    await page.goto(server.url+'/?mode=analysis',{waitUntil:'domcontentloaded',timeout:45000});
    await loc('#orbit-view[data-phase=orbit]').waitFor({timeout:45000});
    await fill('#st-create',{name:'Coast watch',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-16T00:00'});
    await loc('#st-create [type=submit]').click();
    await click('st-insert');await click('st-vehicle');
    await fill('#vehicle-form',{vehicleName:'Sea Scout',perigeeKm:'550',inclination:'67',raan:'35',anomaly:'0'});
    await click('vehicle-add');
    await loc('#st-edit-vehicle').waitFor();
    await click('st-insert');await click('st-location');
    await fill('#st-location-form',{label:'Bergen',latitude:'60.39',longitude:'5.32'});
    await loc('#st-location-form [type=submit]').click();
    await loc('#st-edit-location').waitFor();
    await menu(/Parameter study/);
    await loc('#lab-trade[open]').waitFor();
    assert.equal(await loc('#lt-run').isDisabled(),true);
    await loc('#lt-provider').selectOption('field:elevation');
    await shot('fresh');
    await button('#lab-trade','Add field & measure');
    const choose=async (target,re)=>{
      const option=target.locator('option').filter({hasText:re}).first();
      await target.selectOption(await option.getAttribute('value'));
    };
    const axis=i=>loc('.lt-axis select').nth(i);
    const metric=(i,j)=>loc('.lt-measure').nth(i).locator('select').nth(j);
    await choose(axis(0),/Sea Scout · Altitude/);
    await loc('#lt-levels-0').fill('500, 550, 600');
    await metric(0,1).selectOption('max');
    await click('lt-run');
    await loc('.lt-table tbody tr').first().waitFor();
    assert.equal(await loc('.lt-table tbody tr').count(),3);
    await shot('elevation');
    console.log('Elevation',await loc('.lt-detail').innerText());
    await click('lt-close');
    await loc('#lab-trade').waitFor({state:'detached'});
    await menu(/Access/);
    await fill('#sd-access',{name:'Bergen contact',mask:'10',seconds:'60'});
    await button('#sd-access','Compute & pin');
    await loc('.sd-summary strong').waitFor();
    console.log(await loc('.sd-summary strong').innerText());
    await button('#sd-access','Close Access');
    await menu(/Parameter study/);
    await loc('#lt-levels-0').waitFor();
    assert.match(await axis(0).locator('option:checked').textContent(),/Bergen contact · Minimum elevation · °/);
    assert.match(await loc('#lt-measure-help-0').innerText(),/time and count/);
    assert.match(await loc('#lt-levels-0').inputValue(),/10/);
    await loc('#lt-levels-0').fill('5, 10, 15');
    await click('lt-add-input');
    assert.match(await axis(1).locator('option:checked').textContent(),/Sea Scout · Altitude/);
    await loc('#lt-levels-1').fill('500, 550, 600');
    await shot('setup');
    await click('lt-run');
    await loc('.lt-table tbody tr').first().waitFor();
    assert.equal(await loc('.lt-table tbody tr').count(),9);
    console.log('Cases',await loc('.lt-table tbody').innerText());
    await shot('cases');
    const recipe=await saveDownload(page,'#lt-recipe','trade-recipe.json');
    await saveDownload(page,'#lt-csv','trade-grid.csv');
    const duration=async i=>Number((await loc('.lt-table tbody tr[data-index="'+i+'"] td').last().innerText()).replaceAll(',',''));
    const seconds=await duration(8);
    assert.ok(seconds>0&&seconds<await duration(2));
    await loc('.lt-table tbody tr[data-index="8"] button').click();
    await shot('inspect');
    console.log('Design',await loc('.lt-detail').innerText());
    await click('lt-open');
    await loc('#lab-trade').waitFor({state:'detached'});
    assert.match(await loc('#st-scenario').textContent(),/Case 9/);
    await loc('#st-list button').filter({hasText:'Sea Scout'}).first().dblclick();
    await button('#sd-properties','Orbit');
    assert.equal(+await loc('#sd-properties [name=perigeeKm]').inputValue(),600);
    await button('#sd-properties','Cancel');
    await loc('#st-list button[data-key^="access-"]').filter({hasText:/^Bergen contact$/}).first().dblclick();
    assert.equal(+await loc('#sd-access [name=mask]').inputValue(),15);
    await loc('.sd-summary strong').waitFor();
    const contacts=await loc('.sd-summary strong').innerText();
    console.log('Promoted',contacts);
    assert.ok(Math.abs(Number(contacts.match(/([\d.]+) min/)[1])*60-seconds)<1);
    await button('#sd-access','Close Access');
    await click('st-return');
    await loc('#st-return').waitFor({state:'hidden'});
    await loc('#st-list button[data-key^="access-"]').filter({hasText:/^Bergen contact$/}).first().dblclick();
    assert.equal(+await loc('#sd-access [name=mask]').inputValue(),10);
    await button('#sd-access','Close Access');
    await menu(/Parameter study/);
    await button('#lab-trade','Last study');
    assert.match(await loc('#lt-status').textContent(),/9 cases/);
    await page.setViewportSize({width:390,height:844});
    await loc('#lab-trade summary').first().click();
    await loc('#lt-provider').selectOption('field:rangeRate');
    await button('#lab-trade','Add field & measure');
    await metric(1,1).selectOption('min');
    await click('lt-run');
    await loc('.lt-table tbody tr').first().waitFor();
    assert.equal(await loc('.lt-table tbody tr').count(),9);
    assert.ok(await loc('#lab-trade').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await shot('phone');
    await click('lt-close');
    await page.setViewportSize({width:1366,height:768});
    await roundTripStudy(page,'trade');
    await menu(/Parameter study/);
    const picker=page.waitForEvent('filechooser');
    await button('#lab-trade','Load recipe');
    await (await picker).setFiles(recipe);
    await loc('#lt-status').filter({hasText:'9 cases'}).waitFor();
    await click('lt-run');
    await loc('.lt-table tbody tr').first().waitFor();
    assert.equal(await duration(8),seconds);
    console.log('Trade provider, access constraints, case promotion, return, recipe recovery and phone passed.');
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(errors,await page.locator('body').innerText().then(t=>t.slice(-830)));
    await shot('failure');
    throw e;
  }
}finally{await browser?.close();await server.close();}
