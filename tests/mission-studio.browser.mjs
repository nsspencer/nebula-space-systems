import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1440,height:1030},reducedMotion:'reduce'});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[['25544','ISS (TEST)',Date.now(),15.5,.0001,51.6,50,0,70,0,0,0]],
    objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test',latitude:10,longitude:22}}}));
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  const l=s=>page.locator(s),click=s=>l(s).click();
  const button=(scope,name)=>l(scope).getByRole('button',{name,exact:true}).click();
  try{
    await l('#orbit-view[data-phase="orbit"]').waitFor({timeout:45000});
    await button('#st-create','30 d');
    assert.match(await l('#st-create output').innerText(),/\b30 d\b/);
    const boundary=async key=>Date.parse(await l('#st-create [name='+key+']').inputValue()+'Z');
    assert.equal(await boundary('end')-await boundary('start'),30*86400000);
    await click('#st-create [type=submit]');await click('#st-insert');await click('#st-vehicle');
    await l('#mission [name=vehicleName]').fill('Altitude transfer');
    await l('#mission [name=propagator]').selectOption('advanced');
    await l('#mission [name=force-arcDays]').selectOption('30');
    await l('#mission [name=force-gravity]').selectOption('12');
    await l('#vehicle-sequence [data-sequence]').check();
    await button('#vehicle-sequence','Append orbit raise');
    await l('#vehicle-sequence .sequence-list button').nth(1).click();
    await l('#vehicle-sequence [data-segment-attitude]').selectOption('solar');
    await l('#vehicle-sequence [data-segment-solar]').selectOption('apparent');
    await button('#vehicle-sequence','Run sequence');
    await l('#vehicle-sequence .sequence-results button').last().scrollIntoViewIfNeeded();
    await page.screenshot({path:'.orbital-cache/mission-sequence.jpg',quality:94});
    assert.equal(await l('#vehicle-sequence .sequence-results button').count(),3);
    await click('#vehicle-add');
    const sat=l('[data-key^="sat:"]').filter({hasText:'Altitude transfer'}).first();
    await sat.dblclick();
    await button('#sd-properties','Mission sequence');
    await button('#sd-properties','Edit sequence…');
    assert.equal(await l('#mission [name=force-arcDays]').inputValue(),'30');
    assert.equal(await l('.sequence-list button').count(),3);
    await l('#vehicle-sequence .sequence-list button').nth(1).click();
    assert.equal(await l('#vehicle-sequence [data-segment-solar]').inputValue(),'apparent');
    await click('#vehicle-cancel');
    await sat.click();await click('[data-menu=Analysis]');
    await l('.sd-popup').getByRole('menuitem',{name:/Accuracy/}).click();
    await button('#sd-precision','Compare');
    await l('#sd-precision table').waitFor();
    assert.match(await l('#sd-precision').innerText(),/3D position change/);
    await page.screenshot({path:'.orbital-cache/mission-convergence.jpg',quality:94});
    await click('#sd-precision [aria-label^=Close]');
    await click('[data-menu=Analysis]');
    await l('.sd-popup').getByRole('menuitem',{name:/Workbench/}).click();
    await l('#sd-workbench [data-field="field:missionFuel"]').waitFor();
    await l('#sd-workbench [data-field="field:missionPointing"]').waitFor();
    await button('#sd-workbench','Time');
    const coast='#sd-workbench [data-field^="field:missionWindow:"]';
    assert.equal(await l(coast).count(),1);
    await click(coast);
    await button('#sd-workbench','Pin interval');
    await button('#sd-workbench','All');
    await click('#sd-workbench [data-field="field:missionFuel"]');
    await button('#sd-workbench','+ Column');
    const gate=l('#sd-workbench [name=intervalId]');
    await gate.locator('option').filter({hasText:'window'}).first().waitFor({state:'attached'});
    await gate.selectOption({index:1});
    await l('#sd-workbench [name=cadence]').fill('600');
    await button('#sd-workbench','Generate graph');
    await click('[data-menu=Analysis]');
    await l('.sd-popup').getByRole('menuitem',{name:/Accuracy/}).click();
    await l('#sd-precision [name=precision-mode]').selectOption('sampling');
    await button('#sd-precision','Compare');
    await l('#sd-precision table').waitFor();
    assert.match(await l('#sd-precision').innerText(),/300 s sampling/);
    await button('#sd-precision','Save refined report');
    await l('#sd-precision .sd-notice').filter({hasText:'Saved'}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('30-day Studio scenario, advanced transfer, preview, properties, Workbench fuel report, solver convergence and saved refined report passed');
  }catch(e){
    await page.screenshot({path:'.orbital-cache/mission-studio-failure.jpg',quality:90});
    console.log(errors,await l('#st-status').textContent(),await l('#mission-status').textContent(),
      await l('#sd-precision .sd-notice').allTextContents());
    throw e;
  }
}finally{await browser?.close();await app.close();}
