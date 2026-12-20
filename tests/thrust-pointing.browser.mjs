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
    for(const [field,v] of Object.entries({name:'Propulsion checkout',epoch:'2026-01-01T00:00',start:'2026-01-01T00:00',end:'2026-01-01T00:20'}))
      await loc('#st-create [name='+field+']').fill(v);
    await loc('#st-create [type=submit]').click();
    const q=k=>loc('#vehicle-form [name='+k+']'),seq='#vehicle-sequence';
    await loc('#st-insert').click();await loc('#st-vehicle').click();
    await button('#vehicle-presets','Low Earth');
    await q('vehicleName').fill('Maneuver demonstrator');
    await q('propagator').selectOption('advanced');
    await loc('#vehicle-form summary').filter({hasText:'Spacecraft slew limits'}).click();
    await q('busRateDegS').fill('1.5');await q('busAcceleration').fill('0.3');
    await loc(seq+' [data-sequence]').check();
    const add=async type=>{
      await loc(seq+' [data-new]').selectOption(type);
      await button(seq,'+ Add segment');
    };
    await add('coast');await loc(seq).getByLabel('Duration · s',{exact:true}).fill('300');
    await add('finite');
    await loc(seq).getByLabel('Burn duration · s').fill('360');
    await loc(seq).getByLabel('Thrust · N').fill('2');
    await loc(seq+' [data-segment-attitude]').selectOption('thrust');
    const axis=loc(seq+' [data-thrust-axis] input');
    await axis.nth(1).fill('1');await axis.first().fill('0');
    await loc(seq+' [data-burn-reference]').selectOption('normal');
    await loc(seq+' [data-burn-roll] input').fill('12');
    const shot=name=>page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT??'.',name+'.jpg'),quality:93});
    await shot('engine-editor');
    await button(seq,'Run sequence');
    await loc(seq+' .sequence-results button').last().waitFor({timeout:45000});
    const ignition=loc(seq+' [data-ignition-error]');
    assert.match(await ignition.innerText(),/realized 90.000°.*commanded 0.000°/);
    const lead=loc(seq).getByLabel('Ignition lead · s');
    await lead.fill('120');
    await button(seq,'Run sequence');
    await ignition.waitFor({timeout:45000});
    console.log('Prepared',await ignition.innerText());
    assert.match(await ignition.innerText(),/realized 0\.0\d\d°/);
    await ignition.scrollIntoViewIfNeeded();
    await shot('prepared');
    const [csv]=await Promise.all([page.waitForEvent('download'),button(seq,'Export states')]);
    await csv.saveAs(join(process.env.ORBITAL_TEST_OUTPUT??'.','prepared-states.csv'));
    const [header,,last]=(await readFile(await csv.path(),'utf8')).trim().split(/\r?\n/).map(s=>s.split(','));
    assert.equal(last[header.indexOf('thrustLeadSeconds')],'120');
    for(const h of ['realized','estimated','commanded']){
      const value=last[header.indexOf(h+'IgnitionErrorDeg')];
      assert.ok(value&&+value<.001);
      console.log(h,'ignition',value);
    }
    await lead.fill('0');
    await loc('#vehicle-add').click();
    const sat=loc('#st-list [data-key^="sat:"]').filter({hasText:'Maneuver demonstrator'}).first();
    await sat.dblclick();
    await button('#sd-properties','Mission sequence');
    await button('#sd-properties','Edit sequence…');
    await loc(seq+' .sequence-list button').nth(1).click();
    assert.deepEqual(await axis.evaluateAll(ns=>ns.map(n=>n.value)),['0','1','0']);
    assert.equal(await loc(seq+' [data-burn-reference]').inputValue(),'normal');
    assert.equal(await loc(seq+' [data-burn-roll] input').inputValue(),'12');
    await loc('#vehicle-cancel').click();
    await sat.click();
    await loc('[data-menu="Analysis"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name:/Quantity explorer/}).click();
    const host='#sd-explore',select=k=>loc(host+' [name='+k+']');
    await select('object').selectOption(await select('object').locator('option').filter({hasText:'Maneuver demonstrator'}).first().getAttribute('value'));
    for(const h of ['realized','commanded']){
      await select('field').selectOption('field:missionThrustError'+(h==='realized'?'':':commanded'));
      await button(host,'Set Y');await select('kind').selectOption('line');
      await select('name').fill(h+' engine misalignment');
      await select('step').fill('5');
      await button(host,'Run');
      await loc(host+' .qe-preview svg').waitFor({timeout:30000});
      await shot(h+'-error');
      await button(host,'Export…');
      await loc('#studio-export [name=format]').selectOption('json');
      const [file]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
      await file.saveAs(join(process.env.ORBITAL_TEST_OUTPUT??'.',h+'.json'));
      const {rows}=JSON.parse(await readFile(await file.path(),'utf8'));
      const errors=rows.map(r=>Object.values(r)[1]).filter(Number.isFinite);
      console.log(h,errors.length,errors[0],errors.at(-1),Math.max(...errors));
      assert.equal(errors.length,72);
      if(h==='realized')assert.ok(errors[0]>80&&errors.at(-1)<.1);
      else assert.ok(Math.max(...errors)<1e-7);
      await loc('#se-close').click();
    }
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




