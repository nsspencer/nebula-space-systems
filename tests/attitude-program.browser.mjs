// Exercise the spacecraft program through Studio properties.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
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

    const sat=loc('#st-list [data-key="sat:3000000010"]').first(),prop='#sd-properties';
    const field=k=>loc(prop+' [name="'+k+'"]');
    await sat.dblclick();
    await button(prop,'Pointing program');
    await button(prop,'Add pointing rule');
    await field('program_name').fill('Equatorial scan');
    await field('program_kind').selectOption('radec');
    await field('program_ra').fill('60');
    await field('program_dec').fill('-30');
    await field('program_stop').fill('300');
    await field('programBias').fill('1, 0, 0');
    await button(prop,'Add pointing rule');
    await field('program_kind').last().selectOption('spin');
    await field('program_light').last().selectOption('eclipse');
    await field('program_spin').last().fill('12');
    await field('program_priority').last().fill('1');
    await button(prop,'Add pointing rule');
    await field('program_kind').last().selectOption('target');
    await field('program_target').selectOption('point:atlantic');
    await field('program_mask').fill('8');
    await page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT??'.','rules.png')});
    await button(prop,'OK');
    await loc(prop).waitFor({state:'hidden'});
    await sat.dblclick();
    await button(prop,'Pointing program');
    assert.equal(await field('program_kind').count(),3);
    assert.equal(await field('program_target').inputValue(),'point:atlantic');
    assert.equal(await field('program_mask').inputValue(),'8');
    assert.equal(await field('program_dec').first().inputValue(),'-30');
    assert.equal(await field('program_spin').nth(1).inputValue(),'12');
    assert.equal(await field('program_light').nth(1).inputValue(),'eclipse');
    assert.equal(await field('programBias').inputValue(),'1, 0, 0');
    await button(prop,'Attitude history');
    await field('busSeries').selectOption('estimated');
    await field('busFormat').selectOption('aem');
    await field('arcStep').fill('60');
    await field('arcId').fill('2025-098A');
    const [download]=await Promise.all([page.waitForEvent('download'),button(prop,'Export history')]);
    assert.match(download.suggestedFilename(),/estimated\.aem$/);
    const exported=await (await import('node:fs/promises')).readFile(await download.path(),'utf8');
    assert.match(exported,/CCSDS_AEM_VERS/);
    assert.match(exported,/OBJECT_ID = 2025-098A/);
    assert.match(exported,/DATA_STOP/);
    const out=process.env.ORBITAL_TEST_OUTPUT??'.';
    await download.saveAs(join(out,'estimate.aem'));
    await field('busFormat').selectOption('csv');
    const [csv]=await Promise.all([page.waitForEvent('download'),button(prop,'Export history')]);
    await csv.saveAs(join(out,'estimate.csv'));
    assert.deepEqual(errors,[]);
    console.log('Added and reopened time, eclipse and target rules with estimate bias.');
  }catch(e){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1350)));
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}

