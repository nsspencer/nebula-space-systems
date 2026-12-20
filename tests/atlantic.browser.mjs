import assert from 'node:assert/strict';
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
  const page=await browser.newPage({viewport:{width:1536,height:932},reducedMotion:'reduce'});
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
  try {
    page.setDefaultTimeout(18000);
    await page.goto(server.url+'/?studio=atlantic',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#st-plot .sd-chart',{timeout:45000});
    await loc('#st-scenario').getByText('Atlantic service',{exact:true}).waitFor();
    await page.screenshot({path:'.orbital-cache/atlantic-view.jpg',quality:95});
    await loc('[data-key=by-station]').click();
    await button('#st-inspect','Compute map');
    const mapStatus=loc('.st-grid-status').filter({hasText:'1 valid'});
    await mapStatus.waitFor();
    assert.match(await mapStatus.innerText(),/2\.367/);
    await loc('.st-map').waitFor();
    await loc('[data-key=service-report]').click();
    await button('#st-inspect','Reuse a column…');
    await loc('#sd-column select[name=stat]').selectOption('max');
    await button('#sd-column','Link live');
    await loc('#sd-reports .sd-info h3').filter({hasText:/Maximum.*live/}).waitFor();
    await loc('#sd-reports .sd-head button').last().click();
    await loc('[data-key=service-report]').click();
    await button('#st-inspect','Reuse a column…');
    await loc('#sd-column select[name=stat]').selectOption('mean');
    await button('#sd-column','Freeze copy');
    await loc('#sd-reports .sd-info h3').filter({hasText:/mean.*snapshot/}).waitFor();
    await loc('#sd-reports .sd-head button').last().click();
    await menu(/Parameter study/);
    assert.equal(await loc('#lt-coverage-source').inputValue(),'coverage:station');
    await click('lt-coverage');
    assert.equal(await loc('#lt-levels-1').inputValue(),'1, 2, 3');
    await click('lt-run');
    await loc('#lt-open').waitFor({timeout:45000});
    assert.equal(await loc('.lt-table tbody tr').count(),6);
    await click('lt-service');
    const rows=loc('.lt-table tbody tr');
    await loc('#lt-file').setInputFiles('output/Atlantic-service.json');
    await loc('#lt-status').filter({hasText:'Archived values'}).waitFor();
    assert.equal(await rows.count(),6);
    const before=await rows.allTextContents();
    await click('lt-run');
    await loc('#lt-open').waitFor({timeout:45000});
    assert.deepEqual(await rows.allTextContents(),before);
    await page.screenshot({path:'.orbital-cache/atlantic-study.jpg',quality:95});
    await loc('.lt-detail button').filter({hasText:/Start ·/}).first().click();
    await loc('#lab-trade').waitFor({state:'detached'});
    await loc('#st-scenario').getByText(/Atlantic service · Case/).first().waitFor();
    assert.deepEqual(errors,[]);
    console.log('Atlantic chart, station map, archive, six-case replay and opening a gap boundary passed.');
  }catch(e){
    console.error(errors,await loc('body').innerText().then(t=>t.slice(-1050)));
    await page.screenshot({path:'.orbital-cache/atlantic-failed.jpg'});
    throw e;
  }
}finally{await browser?.close();await server.close();}
