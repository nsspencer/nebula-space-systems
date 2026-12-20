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
    const out=process.env.ORBITAL_TEST_OUTPUT??'.';
    const epoch=Date.parse((await field('planStart').inputValue())+'Z');
    await field('planEnd').fill(new Date(epoch+110000).toISOString().slice(0,-1));
    for(const [name,start,stop,roll] of [['Baseline',0,10,0],['Calibrate',80,110,120]]){
      await add('fixed',name);
      await field('program_frame').last().selectOption('TEME');
      for(const [key,value] of Object.entries({start,stop,roll}))await field('program_'+key).last().fill(String(value));
    }
    await field('slewMode').selectOption('sCurve');
    for(const [key,value] of Object.entries({rate:12,acceleration:4,jerk:3,settle:3,step:.5}))await field('slew_'+key).fill(String(value));
    await field('slew_search').selectOption('direct');
    await button(prop,'Add pointing constraint');
    await field('zone_name').fill('Bright object');
    await field('zone_body').fill('1,0,0');
    await field('zone_angle').fill('22');
    await field('zone_source').selectOption('inertial');
    await field('zone_direction').fill('0.5,0.866025403784,0');
    const resolve=async()=>{
      await button(prop,'Resolve schedule');
      await loc(prop+' .ap-status').filter({hasText:'assignment'}).waitFor({timeout:30000});
      const note=await loc(prop+' .ap-status').evaluate(el=>el.nextElementSibling.innerText);
      console.log(note.slice(0,420));
      return note;
    };
    assert.match(await resolve(),/1 skipped/);
    await loc(prop+' .ap-lanes').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'blocked.png')});
    await field('slew_search').selectOption('avoid');
    const result=await resolve();
    assert.match(result,/1 detour.*0 skipped.*0 realized/);
    await loc(prop+' .ap-lanes').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'detour.png')});
    const inspect=loc(prop+' .ap-turn');
    await inspect.locator('summary').click();
    const value=inspect.locator('.ap-detail');
    await value.filter({hasText:'Clearance'}).waitFor();
    const old=await value.innerText();
    console.log(old);
    assert.match(old,/00:01:07.129 UTC .*Clearance 8.000°/);
    await inspect.scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'sphere.png')});
    await inspect.locator('canvas').press('ArrowLeft');
    await inspect.locator('input[type=range]').press('Home');
    await value.filter({hasText:'0.00°/s'}).waitFor();
    assert.notEqual(await value.innerText(),old);
    await inspect.locator('select').last().selectOption('3');
    await value.filter({hasNotText:'Clearance'}).waitFor();
    await inspect.locator('summary').click();
    const [file]=await Promise.all([page.waitForEvent('download'),button(prop,'Export schedule CSV')]);
    await file.saveAs(join(out,'slews.csv'));
    const csv=await readFile(await file.path(),'utf8');
    assert.match(csv,/transitions,2,"Calibrate".*Detour/);
    const fields=csv.split(/\r?\n/).find(l=>l.startsWith('transitions,')).split(',');
    assert.equal(Number(fields[5]),19.742);
    assert.ok(Math.abs(Number(fields[13])-5.32164)<.00001);
    assert.ok(Math.abs(Number(fields[12])-12)<.001);
    await button(prop,'OK');await loc(prop).waitFor({state:'hidden'});
    await sat.dblclick();await button(prop,'Pointing program');
    assert.equal(await field('zone_name').inputValue(),'Bright object');
    assert.equal(await field('slewMode').inputValue(),'sCurve');
    await page.setViewportSize({width:390,height:844});
    assert.equal(await resolve(),result);
    await loc(prop+' .ap-lanes').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'mobile.png')});
    await inspect.locator('summary').click();
    await value.filter({hasText:'Clearance'}).waitFor();
    await inspect.scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'mobile-sphere.png')});
    assert.ok(await loc(prop).evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await inspect.locator('summary').click();
    await page.setViewportSize({width:1440,height:950});
    for(const f of [field('zone_name'),field('program_kind').last()]){
      const card=f.locator('xpath=ancestor::details[1]');
      if(!await f.isVisible())await card.locator('summary').first().click();
    }
    await button(prop,'Remove constraint');
    await field('program_kind').last().selectOption('spin');
    for(const [key,n] of Object.entries({start:50,stop:90,roll:60,spin:8,precession:1,cone:25}))
      await field('program_'+key).last().fill(String(n));
    await field('slew_handoff').selectOption('rest');
    assert.equal(await field('slew_minRamp').isVisible(),false);
    await field('slew_handoff').selectOption('match');
    await field('slew_minRamp').fill('1.2');
    await field('slew_handoffStep').fill('0.1');
    await field('slew_rate').fill('4');
    assert.match(await resolve(),/1 skipped/);
    await field('slew_rate').fill('12');
    assert.match(await resolve(),/3 slews.*0 skipped/);
    await inspect.locator('summary').click();
    await inspect.locator('select').first().selectOption('1');
    await inspect.locator('input[type=range]').press('End');
    await value.filter({hasText:'00:00:49.999'}).waitFor();
    console.log(await value.innerText());
    await inspect.scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'handoff.png')});
    const [data]=await Promise.all([page.waitForEvent('download'),button(prop,'Export schedule CSV')]);
    await data.saveAs(join(out,'handoff.csv'));
    const rows=await readFile(await data.path(),'utf8');
    for(const label of ['Match tracking rate','Brake after tracking','Settle while tracking'])assert.ok(rows.includes(label));
    await button(prop,'OK');await loc(prop).waitFor({state:'hidden'});
    await sat.dblclick();await button(prop,'Pointing program');
    assert.equal(await field('slew_handoff').inputValue(),'match');
    assert.equal(await field('slew_minRamp').inputValue(),'1.2');
    assert.match(await resolve(),/3 slews.*0 skipped/);
    await mode.selectOption('duration');
    await field('slew_optimize').selectOption('on');
    await add('fixed','Alternate');
    await field('program_frame').last().selectOption('TEME');
    for(const [k,v] of Object.entries({start:50,stop:90,roll:5}))await field('program_'+k).last().fill(String(v));
    const weight=field('program_weight').last();
    if(!await weight.isVisible())await weight.locator('xpath=ancestor::details[1]').locator('summary').first().click();
    await weight.fill('0.98');
    assert.match(await resolve(),/1 slew.*0 skipped/);
    const status=loc(prop+' .ap-status');
    assert.match(await status.innerText(),/score 49.2.*routes checked.*50 before motion/);
    await loc(prop+' .ap-lanes').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(out,'optimized.png')});
    const [optimized]=await Promise.all([page.waitForEvent('download'),button(prop,'Export schedule CSV')]);
    await optimized.saveAs(join(out,'optimized.csv'));
    const csv2=await readFile(await optimized.path(),'utf8');
    assert.match(csv2,/selected,3,"Alternate"/);
    assert.doesNotMatch(csv2,/selected,2,"Calibrate"/);
    await mode.selectOption('value');
    assert.match(await resolve(),/3 slews.*0 skipped/);
    await field('slew_rate').fill('4');
    assert.match(await resolve(),/1 slew.*1 skipped/);
    await button(prop,'OK');await loc(prop).waitFor({state:'hidden'});
    await sat.dblclick();await button(prop,'Pointing program');
    assert.equal(await field('slew_optimize').inputValue(),'on');
    assert.match(await resolve(),/1 slew.*1 skipped/);
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(errors,await loc('.ap-status').allTextContents(),await page.evaluate(()=>document.body.innerText.slice(-1350)));
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}



