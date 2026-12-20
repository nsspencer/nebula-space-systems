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
  const compact=process.env.ORBITAL_TEST_RENDERER==='compact';
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11',...(compact?['--disable-gpu-compositing']:[])]:[]});
  const page=await browser.newPage({viewport:{width:1536,height:1010},reducedMotion:'reduce',serviceWorkers:'block'});
  const timer=setTimeout(()=>browser.close().catch(()=>{}),160000);timer.unref();
  page.once('crash',()=>browser.close().catch(()=>{}));
  if(compact)await page.setViewportSize({width:740,height:660});
  const errors=[];
  page.on('pageerror',error=>{console.error(error.message.slice(0,200));errors.push(error.message);});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],version:1,offline:true}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:38,longitude:-77}}}));
  const loc=selector=>page.locator(selector);
  const button=(selector,name)=>loc(selector).getByRole('button',{name,exact:true}).click();
  page.setDefaultTimeout(11000);
  try{
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    await loc('#st-create').waitFor({timeout:45000});
    for(const [field,v] of Object.entries({name:'Solar drag demonstration',epoch:'2026-01-01T00:00',start:'2026-01-01T00:00',end:'2026-01-01T00:20'}))
      await loc('#st-create [name='+field+']').fill(v);
    await loc('#st-create [type=submit]').click();
    const q=k=>loc('#vehicle-form [name='+k+']'),seq='#vehicle-sequence';
    await loc('#st-insert').click();await loc('#st-vehicle').click();
    await button('#vehicle-presets','Low Earth');
    await q('vehicleName').fill('Surveyor');
    await q('anomaly').fill('150');
    await q('attitude').selectOption('minDrag');
    await loc('#vehicle-add').click();
    const sat=loc('#st-list [data-key^="sat:"]').filter({hasText:'Surveyor'}).first(),prop='#sd-properties',tool='#sd-vehicle-systems';
    const field=k=>loc(prop+' [name="'+k+'"]'),settings=k=>loc(tool+' [name="'+k+'"]');
    const out=process.env.ORBITAL_TEST_OUTPUT??'.';
    const shot=name=>page.screenshot({path:join(out,name+'.jpg'),quality:92});
    const systems=async()=>{
      await sat.click();
      await loc('[data-menu="Analysis"]').click();
      await loc('.sd-popup').getByRole('menuitem',{name:/Spacecraft systems/}).click();
      await loc(tool).waitFor();
    };
    await systems();
    await settings('modelName').fill('Surveyor hardware');
    await settings('sampleS').fill('5');
    await loc(tool+' button[data-vs="attitude"]').click();
    await settings('law').selectOption('mission');
    await loc(tool+' button[data-vs="geometry"]').click();
    await settings('drive').selectOption('fixed');
    for(const [key,value] of Object.entries({sizeX:2,sizeY:1,sizeZ:.5,panelArea:3,hinge0:10}))
      await settings(key).fill(String(value));
    await loc('#vs-save').click();
    await loc(tool+' .sd-head button').last().click();
    await sat.dblclick();
    await button(prop,'Pointing program');
    for(const [profile,start,stop] of [['maxPower',400,800],['thermalSafe',800,1200]]){
      await button(prop,'Add pointing rule');
      await field('program_kind').last().selectOption(profile);
      await field('program_start').last().fill(String(start));
      await field('program_stop').last().fill(String(stop));
    }
    const openEng=()=>loc(prop+' summary').filter({hasText:'Engineering pointing'}).click();
    await openEng();
    await field('engineeringModel').selectOption({label:'Surveyor hardware'});
    await field('minPanelPct').fill('45');
    await field('radiatorKeepOut').fill('120');
    await field('dragClock').selectOption('power');
    await field('radiatorKeepOut').scrollIntoViewIfNeeded();
    await shot('settings');
    await button(prop,'OK');await loc(prop).waitFor({state:'hidden'});
    await sat.dblclick();await button(prop,'Pointing program');
    assert.equal(await field('minPanelPct').inputValue(),'45');
    assert.equal(await field('radiatorKeepOut').inputValue(),'120');
    assert.equal(await field('dragClock').inputValue(),'power');
    assert.equal(await field('engineeringModel').locator('option:checked').textContent(),'Surveyor hardware');
    await button(prop,'OK');await loc(prop).waitFor({state:'hidden'});
    await systems();
    await loc('#vs-run').click();await loc(tool+' .vs-cards').waitFor({timeout:40000});
    await shot('systems');
    const exportStudy=async tag=>{
      await settings('source').selectOption('all');
      await loc('#vs-export').click();
      await loc('#studio-export [name=format]').selectOption('json');
      const [file]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
      await file.saveAs(join(out,tag+'.json'));
      const data=JSON.parse(await readFile(await file.path(),'utf8'));
      const model=JSON.parse(data.metadata.run.inputs).model;
      assert.equal(model.params.hinge0,10);
      assert.equal(model.params.law,tag);
      console.log(tag,data.rows.length);
      assert.equal(data.rows.length,241);
      const peak=Math.max(...data.rows.map(x=>x['Available solar power (W)']));
      console.log('Peak array power',peak);
      assert.ok(peak>100);
      if(tag==='tumble')assert.ok(data.rows.every(x=>x['Wheel power (W)']===0&&x['Control torque magnitude (N·m)']===0));
      await loc('#se-close').click();
    };
    await exportStudy('mission');
    await loc(tool+' .sd-head button').last().click();
    await sat.click();
    await loc('[data-menu="Analysis"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name:/Quantity explorer/}).click();
    const host='#sd-explore',select=k=>loc(host+' [name='+k+']');
    await select('object').selectOption(await select('object').locator('option').filter({hasText:'Surveyor'}).first().getAttribute('value'));
    for(const h of ['ramArea','panelIncidence','radiatorSun','radiatorEarth']){
      await select('field').selectOption('field:'+h);
      await button(host,'Set Y');await select('kind').selectOption('line');
      await select('name').fill('Surveyor '+h);
      await select('step').fill('5');
      await button(host,'Run');
      await loc(host+' .qe-preview svg').waitFor({timeout:30000});
      await shot(h);
      await button(host,'Export…');
      await loc('#studio-export [name=format]').selectOption('json');
      const [file]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
      await file.saveAs(join(process.env.ORBITAL_TEST_OUTPUT??'.',h+'.json'));
      const {rows}=JSON.parse(await readFile(await file.path(),'utf8'));
      const errors=rows.map(r=>Object.values(r)[1]).filter(Number.isFinite);
      console.log(h,errors.length,errors[0],errors.at(-1),Math.max(...errors));
      assert.equal(errors.length,241);
      if(h==='ramArea')assert.ok(errors.slice(0,80).every(x=>Math.abs(x-.83970023184)<1e-6));
      if(h==='panelIncidence'){
        assert.ok(errors.slice(80,160).every(x=>x>99.999));
        assert.ok(errors.slice(160,240).every(x=>x>44.999));
      }
      if(h==='radiatorSun')assert.ok(errors.slice(160,240).every(x=>x>119.999));
      await loc('#se-close').click();
    }
    await loc(host+' .sd-head button').last().click();
    await systems();
    await loc(tool+' button[data-vs="attitude"]').click();
    await settings('law').selectOption('tumble');
    await settings('rateX').fill('4');
    await settings('rateY').fill('-3');
    await settings('rateZ').fill('1');
    await settings('inertiaXY').fill('0.6');
    await shot('release');
    await loc('#vs-save').click();
    await loc(tool+' .sd-head button').last().click();
    await sat.dblclick();await button(prop,'Pointing program');
    await loc(prop+' summary').filter({hasText:'Closed-loop dynamics'}).click();
    await field('controlModel').selectOption({label:'Surveyor hardware'});
    await loc(prop).getByText(/Uncontrolled tumble · wheel commands/).waitFor();
    await shot('dynamics');
    await button(prop,'OK');await loc(prop).waitFor({state:'hidden'});
    await systems();
    await loc('#vs-run').click();await loc(tool+' .vs-cards').waitFor({timeout:40000});
    await exportStudy('tumble');
    await loc(tool+' .sd-head button').last().click();
    await sat.click();await loc('[data-menu="Analysis"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name:/Quantity explorer/}).click();
    await select('object').selectOption(await select('object').locator('option').filter({hasText:'Surveyor'}).first().getAttribute('value'));
    await select('field').selectOption('field:ramArea');
    await button(host,'Set Y');await select('kind').selectOption('line');
    await select('name').fill('Passive release · projected area');
    await select('step').fill('5');
    await button(host,'Run');
    await loc(host+' .qe-preview svg').waitFor({timeout:30000});
    await shot('tumble-area');
    await button(host,'Export…');
    await loc('#studio-export [name=format]').selectOption('json');
    const [file]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
    await file.saveAs(join(out,'tumble-area.json'));
    const values=JSON.parse(await readFile(await file.path(),'utf8')).rows.map(r=>Object.values(r)[1]);
    assert.equal(values.length,241);
    assert.ok(values.every(Number.isFinite)&&Math.max(...values)-Math.min(...values)>1);
    const physical=JSON.parse(await readFile(join(out,'tumble.json'),'utf8')).rows;
    const diff=Math.max(...physical.map((r,i)=>Math.abs(r['Projected frontal area (m²)']-values[i])));
    console.log('Systems vs Workbench area peak difference',diff);
    assert.ok(diff<.00005);
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(e,errors);
    await page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT??'.','failed.jpg'),timeout:4000}).catch(()=>{});
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}





