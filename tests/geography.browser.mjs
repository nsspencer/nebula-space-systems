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
    for(const type of ['route','area','line','volume']){
      await loc('[data-menu="Insert"]').click();
      await loc('.sd-popup').getByRole('menuitem',{name:/^Insert object/}).click();
      await loc('#sd-insert [name=class]').selectOption(type);
      await button('#sd-insert','Continue…');
      await loc('#sd-geography [name=name]').fill('Test '+type);
      await button('#sd-geography','Insert object');
      await loc('#st-list [data-key^="point:geo-"]').filter({hasText:'Test '+type}).first().waitFor();
    }
    await loc('#st-list [data-key^="point:geo-"]').filter({hasText:'Test route'}).first().dblclick();
    await button('#sd-properties','Environment');
    await loc('#sd-properties [name=environmentSource]').fill('Local forecast');
    await loc('#sd-properties [name=cloudPct]').fill('75');
    await button('#sd-properties','Apply');
    await button('#sd-properties','Position');
    assert.match(await loc('#sd-properties [name=vertices]').inputValue(),/Z, -75.5/);
    await button('#sd-properties','OK');
    await loc('#st-module').click();await loc('#st-insert-coverage').click();
    await loc('#study-area').selectOption('polygon');
    await loc('#study-region').selectOption({label:'Test area'});
    await loc('#study-spacing').fill('1');
    assert.ok(await loc('#study-polygon').evaluate(e=>e.readOnly));
    await loc('#delivery-enable').check();
    await loc('.delivery-stations input').first().check();
    await loc('#study-delivery summary').click();
    await button('#study-delivery','＋ Link budget');
    await button('#sd-downlink','Apply profile');
    await button('#study-delivery','Edit link');
    await button('#sd-downlink','Cancel');
    await loc('#mission-apply').click();
    await loc('#st-edit-coverage').click();
    assert.match(await loc('#study-region option:checked').textContent(),/Test area/);
    assert.equal(await loc('#study-delivery').getByRole('button',{name:'Edit link'}).count(),1);
    assert.deepEqual(errors,[]);
    console.log('Inserted moving route, area, line and volume, updated weather, bound the named region and persisted a link budget.');
  }catch(e){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1100)));
    await page.screenshot({path:'.orbital-cache/geo-error.jpg'});
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}
