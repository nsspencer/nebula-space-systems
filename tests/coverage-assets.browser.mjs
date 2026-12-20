// Exercise the same-camera bus, a second satellite, and a saved group with
// the real worker, then reload the frozen coverage in a clean browser.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(p=>p&&existsSync(p));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],version:1,offline:true}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:38,longitude:-77}}}));
  const loc=selector=>page.locator(selector);
  const button=(selector,name)=>loc(selector).getByRole('button',{name,exact:true}).click();
  page.setDefaultTimeout(11000);
  try{
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await loc('#st-plot .st-traces canvas').first().waitFor({timeout:45000});
    for(const [i,bus] of [0,0,1].entries()){
      await loc('#st-list [data-key="sat:300000001'+bus+'"]').first().click();
      await loc('[data-menu="Insert"]').click();
      await loc('.sd-popup').getByRole('menuitem',{name:/Insert child/}).click();
      await loc('#sd-insert [name=class]').selectOption('sensor');
      await button('#sd-insert','Continue…');
      const field=k=>loc('#sd-device [name="'+k+'"]');
      const name='Camera '+(i+1);
      await field('name').fill(name);
      await field('target').selectOption('point:atlantic');
      await field('law').selectOption('nadir');
      await field('halfCone').fill(String(30+5*i));
      await button('#sd-device','Insert device');
      await loc('[data-key^="instrument-"]').filter({hasText:name}).first().waitFor();
    }
    await loc('#st-module').click();await loc('#st-insert-coverage').click();
    await loc('#study-name').fill('Joint survey');
    await loc('#study-sensor').selectOption({index:1});
    await loc('#study-sensor').selectOption('@assets');
    assert.equal(await loc('#study-members .member').count(),1);
    const add=async id=>{
      await loc('#study-member').selectOption(id);
      await loc('#study-member-add').click();
    };
    await add('fleet');
    const grouped=loc('#study-members .member[data-id=fleet]');
    await grouped.locator('[data-key=grouped]').check();
    assert.match(await loc('#study-member-status').textContent(),/1 of 1/);
    await grouped.locator('button').click();
    await add({index:0});
    await add({index:0});
    await loc('#study-required').fill('3');
    assert.equal(await loc('#study-run').isDisabled(),true);
    assert.match(await loc('#study-member-status').textContent(),/between 1 and 2/);
    await loc('#study-count-by').selectOption('sensor');
    await loc('#study-required').fill('2');
    await loc('#study-members [data-key=required]').first().check();
    assert.match(await loc('#study-member-status').textContent(),/2 of 3 simultaneous · 1 required/);
    await loc('#study-scope').click();
    for(const box of await loc('#study-targets input:not([value=atlantic])').all())await box.uncheck();
    await loc('#study-scope').click();
    await loc('#mission-apply').click();
    await loc('#st-output-table').click();
    await loc('#st-output-form [type=submit]').click();
    await loc('#st-plot tbody td button').first().click({timeout:30000});
    const heading=loc('#st-plot .st-asset-status summary');
    await heading.waitFor();
    assert.equal(await loc('.st-asset-status span').count(),3);
    const pass=loc('#st-plot .st-site-view tbody tr').first();
    await pass.locator('button').first().click();
    await heading.filter({hasText:/required · Met/}).waitFor();
    assert.ok(await loc('.st-asset-status .ok').count()>=2);
    await pass.locator('button').last().click();
    await heading.filter({hasText:/Missing|Insufficient/}).waitFor();
    await loc('#st-list [data-key^="coverage:"]').filter({hasText:'Joint survey'}).first().click();
    await loc('#st-edit-coverage').click();
    assert.equal(await loc('#study-members .member').count(),3);
    assert.equal(await loc('#study-members [data-key=required]:checked').count(),1);
    assert.equal(await loc('#study-count-by').inputValue(),'sensor');
    await loc('#study-run').click();
    await loc('#report-rerun').waitFor({timeout:30000});
    assert.match(await loc('#report-setup').textContent(),/required Camera 1/);
    await loc('#report-rerun').click();
    await loc('#report-status').filter({hasText:'Reproduced from saved inputs'}).waitFor({timeout:30000});
    await loc('#report-edit').click();
    assert.equal(await loc('#study-sensor').inputValue(),'@assets');
    assert.equal(await loc('#study-members .member').count(),3);
    assert.equal(await loc('#study-required').inputValue(),'2');
    assert.deepEqual(errors,[]);
    console.log('Combined coverage passes selection, group voting, distinct count validation, editing, replay and reopening.');
  }catch(e){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1450)));
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}
