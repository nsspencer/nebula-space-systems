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
    const mode=field('planMode');
    await mode.selectOption('priority');
    const add=async(kind,name)=>{
      await button(prop,'Add pointing rule');
      await field('program_name').last().fill(name);
      await field('program_kind').last().selectOption(kind);
    };
    await add('target','Atlantic contact');
    await field('program_target').selectOption('point:atlantic');
    await field('program_priority').last().fill('2');
    await field('program_mask').fill('5');
    const scheduling=loc(prop+' .ap-options summary');
    await scheduling.last().click();
    await field('program_dwell').last().fill('40');
    await field('program_hysteresis').last().fill('2');
    await field('program_delay').last().fill('4');
    await add('solar','Charge');
    await field('program_light').last().selectOption('sunlight');
    await add('fixed','Eclipse safe');
    await field('program_light').last().selectOption('eclipse');
    await field('program_priority').last().fill('3');
    await scheduling.last().click();
    await field('program_lead').last().fill('75');
    await field('program_recovery').last().fill('50');
    const resolve=async()=>{
      await button(prop,'Resolve schedule');
      await loc(prop+' .ap-status').filter({hasText:'assignments'}).waitFor({timeout:30000});
      return loc(prop+' .ap-status').innerText();
    };
    const out=process.env.ORBITAL_TEST_OUTPUT??'.';
    const first=await resolve();
    console.log(first);
    await loc(prop+' .ap-lanes').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'priority.png')});
    const [file]=await Promise.all([page.waitForEvent('download'),button(prop,'Export schedule CSV')]);
    await file.saveAs(join(out,'schedule.csv'));
    const csv=await readFile(await file.path(),'utf8');
    for(const name of ['Atlantic contact','Charge','Eclipse safe'])assert.ok(csv.includes(name));
    const bar=loc(prop+' .ap-bar').nth(2);
    const rect=await bar.boundingBox();
    await page.mouse.move(rect.x+20,rect.y+7);
    await page.mouse.down();
    await page.mouse.move(rect.x+rect.width*.6,rect.y+7,{steps:3});
    await page.mouse.up();
    assert.ok(Number(await field('program_start').nth(1).inputValue())>0);
    assert.equal(await loc(prop+' .ap-lanes').count(),0);
    await mode.selectOption('duration');
    await field('planAssessment').selectOption('on');
    await field('planSettle').fill('3');
    await field('planVerify').fill('5');
    await field('program_prepare').last().fill('30');
    const second=await resolve();assert.match(second,/score/);
    console.log(second);
    await loc(prop+' .ap-output').getByText(/assignments met dwell/).waitFor();
    const [assessed]=await Promise.all([page.waitForEvent('download'),button(prop,'Export schedule CSV')]);
    await assessed.saveAs(join(out,'tracking.csv'));
    assert.ok((await readFile(await assessed.path(),'utf8')).includes('tracked,'));
    
    await button(prop,'OK');await loc(prop).waitFor({state:'hidden'});
    await sat.dblclick();await button(prop,'Pointing program');
    assert.equal(await mode.inputValue(),'duration');
    assert.equal(await field('program_lead').last().inputValue(),'75');
    assert.equal(await field('program_hysteresis').first().inputValue(),'2');
    assert.equal(await resolve(),second);
    await loc(prop+' .ap-lanes').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'optimized.png')});
    await button(prop,'Atlantic contact');
    await scheduling.first().click();
    await field('program_event').first().selectOption('intervals');
    await field('program_gate').first().selectOption('contact');
    await button(prop,'Capture intervals');
    const text=field('program_intervals').first();
    await page.waitForFunction(()=>document.querySelector('[name=program_intervals]')?.value.includes('Z,'));
    assert.equal((await text.inputValue()).split('\n').length,6);
    console.log('Six Workbench access intervals',await resolve());
    await button(prop,'OK');await loc(prop).waitFor({state:'hidden'});
    await sat.dblclick();await button(prop,'Pointing program');
    assert.equal((await text.inputValue()).split('\n').length,6);
    await field('planStep').fill('0.01');
    await button(prop,'Resolve schedule');
    await button(prop,'Cancel computation');
    await loc(prop+' .ap-status').filter({hasText:'Cancelled'}).waitFor();
    await field('planStep').fill('10');
    await page.setViewportSize({width:390,height:844});
    await resolve();
    await loc(prop+' .ap-lanes').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'mobile.png')});
    const size=await loc(prop+' .ap-plan').evaluate(n=>[n.clientWidth,n.scrollWidth]);
    assert.ok(size[1]<=size[0]+1,'Plan overflows '+size);
    await page.setViewportSize({width:1440,height:900});
    await mode.selectOption('priority');
    await loc(prop+' summary').filter({hasText:'Atlantic contact'}).first().click();
    await field('program_kind').first().selectOption('align');
    await field('program_align').first().selectOption('workbench:direction');
    await field('program_constrain').first().selectOption('normal');
    if(!(await field('program_event').first().isVisible()))await scheduling.first().click();
    await field('program_event').first().selectOption('any');
    await field('program_conditionId').first().selectOption('contact');
    await field('program_scalarId').first().selectOption('elevation');
    await field('program_threshold').first().fill('12');
    await field('program_deadband').first().fill('1.5');
    await field('program_scalarId').first().scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'live-inputs.png')});
    const live=await resolve();
    console.log('Live Workbench gates and alignment',live);
    await button(prop,'OK');await loc(prop).waitFor({state:'hidden'});
    await sat.dblclick();await button(prop,'Pointing program');
    assert.equal(await field('program_align').first().inputValue(),'workbench:direction');
    assert.equal(await field('program_conditionId').first().inputValue(),'contact');
    assert.equal(await field('program_deadband').first().inputValue(),'1.5');
    assert.equal(await resolve(),live);
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(errors,await loc('.ap-status').allTextContents(),await page.evaluate(()=>document.body.innerText.slice(-1350)));
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}


