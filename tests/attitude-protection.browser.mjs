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
    const tool='#sd-vehicle-systems',settings=k=>loc(tool+' [name="'+k+'"]');
    const out=process.env.ORBITAL_TEST_OUTPUT??'.';
    const systems=async()=>{
      await loc('[data-menu="Analysis"]').click();
      await loc('.sd-popup').getByRole('menuitem',{name:/Spacecraft systems/}).click();
      await loc(tool).waitFor();
    };
    await sat.click();
    await systems();
    await settings('modelName').fill('Aurora rehearsal');
    await settings('spanS').fill('360');
    await settings('sampleS').fill('5');
    await loc(tool+' button[data-vs="attitude"]').click();
    await settings('law').selectOption('mission');
    await settings('inertiaXY').fill('0.5');
    await settings('magMode').selectOption('unload');
    await settings('spinX').fill('0.52');
    await settings('rodLimit').fill('6');
    await settings('rodPower').fill('1.8');
    await settings('rodLimit').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'magnetic.png')});
    await loc(tool+' button[data-vs="power"]').click();
    await settings('initialPct').fill('20');
    await loc('#vs-save').click();
    await loc(tool+' .sd-head button').last().click();
    await sat.dblclick();
    await button(prop,'Pointing program');
    await field('planMode').selectOption('priority');
    const start=await field('planStart').inputValue();
    await field('planEnd').fill(new Date(Date.parse(start+'Z')+360000).toISOString().slice(0,-1));
    await field('planAssessment').selectOption('on');
    await button(prop,'Add pointing rule');
    await field('program_name').fill('Survey');
    await field('program_kind').selectOption('lvlh');
    const protection=loc(prop+' summary').filter({hasText:'Closed-loop dynamics'});
    await protection.click();
    await field('controlModel').selectOption({label:'Aurora rehearsal'});
    await button(prop,'Add protection rule');
    await field('protection_name').fill('Low charge');
    await field('protection_solarReference').selectOption('apparent');
    await field('protection_delay').fill('15');
    await field('protection_threshold').fill('40');
    await field('protection_deadband').fill('3');
    await field('protection_delay').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'guards.png')});
    async function resolve(){
      await button(prop,'Resolve schedule');
      await loc(prop+' .ap-output').getByText(/Protection · 345 s/).waitFor({timeout:30000});
      assert.match(await loc(prop+' .ap-status').innerText(),/1 assignment · 360 s planned · 15 s commanded/);
    }
    await resolve();
    await loc(prop+' .ap-lanes').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'overrides.png')});
    const [file]=await Promise.all([page.waitForEvent('download'),button(prop,'Export schedule CSV')]);
    await file.saveAs(join(out,'protection.csv'));
    const csv=await readFile(await file.path(),'utf8');
    assert.match(csv,/safety,1,"Low charge",[^\n]*345,charge · payload off/);
    await button(prop,'OK');await loc(prop).waitFor({state:'hidden'});
    await sat.dblclick();await button(prop,'Pointing program');
    assert.equal(await field('protection_threshold').inputValue(),'40');
    assert.equal(await field('protection_solarReference').inputValue(),'apparent');
    await resolve();
    await button(prop,'Cancel');
    await sat.click();await systems();
    assert.equal(await settings('magMode').inputValue(),'unload');
    assert.equal(await settings('inertiaXY').inputValue(),'0.5');
    await loc('#vs-refine').click();
    await loc(tool+' .vs-cards').waitFor({timeout:30000});
    await page.screenshot({path:join(out,'systems.png')});
    console.log('Verified 15 s trip, 345 s protection, CSV, reopen and systems step refinement');
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(errors,await loc('.ap-status').allTextContents(),await page.evaluate(()=>document.body.innerText.slice(-1350)));
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}



