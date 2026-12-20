// Scenario and timeline checks, with a synthetic orbit and no network feeds.
import assert from 'node:assert/strict';
import { existsSync,readFileSync } from 'node:fs';

import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../server.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));
const app = await start({ port: 0, offline: true, host: '127.0.0.1' });
let browser;
try {
  const compact=process.env.ORBITAL_TEST_RENDERER==='compact';
  browser = await chromium.launch({ executablePath, args: process.platform === 'win32' ? ['--enable-gpu','--use-angle=d3d11',...(compact?['--disable-gpu-compositing']:[])] : [] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  // Capture failures even if a GPU reset leaves page evaluation unresponsive.
  const watchdog=setTimeout(()=>browser.close().catch(()=>{}),150000);
  watchdog.unref();
  page.once('crash',()=>{console.error('Chrome renderer crashed');browser.close().catch(()=>{});});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => {
    if (entry.type() === 'error' && !entry.text().startsWith('Failed to load resource')) errors.push(entry.text().slice(0, 500));
  });
  // The synthetic catalog has its own version. Never mix in a server revision.
  await page.route('**/api/updates', route => route.fulfill({ status: 204 }));
  let online = true;
  await page.route('**/api/catalog', route => route.fulfill({ json: {
    elements: online ? [['25544', 'ISS (TEST)', Date.now(), 15.5, 0.0001, 51.6, 50, 0, 70, 0, 0, 0]] : [],
    objects: {}, owners: {}, sources: [], offline: true, version: 1,
  } }));
  await page.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,200));});
  page.on('response',r=>{if(r.status()>=400&&r.url().includes('.mjs'))console.error(r.status(),r.url());});
  page.setDefaultTimeout(16000);
  const loc=s=>page.locator(s);
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  const shot=async name=>page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT??'.',name+'.jpg'),quality:91});
  try {
    const desktop=page.viewportSize();
    if(compact)await page.setViewportSize({width:740,height:660});
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    if(compact){
      await page.waitForSelector('#st-list [data-key="sat:3000000010"]',{state:'attached',timeout:60000});
      await page.setViewportSize(desktop);
      if(!await page.locator('#st-tree').isVisible())await page.locator('#st-tree-toggle').click();
    }
    await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
    const menu=async (group,name)=>{await loc('[data-menu="'+group+'"]').click();await loc('.sd-popup').getByRole('menuitem',{name}).click();};
    const sat='sat:3000000010',ground='point:atlantic';
    const props='#sd-properties',bus=k=>loc(props+' [name="'+k+'"]');
    await loc('#st-list [data-key="'+sat+'"]').first().dblclick();
    await button(props,'Pointing program');
    await bus('planMode').selectOption('priority');
    await bus('planAssessment').selectOption('on');
    await bus('planSettle').fill('1.25');
    await button(props,'Add pointing rule');
    await bus('program_kind').last().selectOption('lvlh');
    await bus('program_name').last().fill('Downlink slot');
    await bus('program_start').last().fill('15');
    await bus('program_stop').last().fill('300');
    await button(props,'Resolve schedule');
    await loc(props+' .ap-status').filter({hasText:'1 assignment'}).waitFor();
    await button(props,'OK');await loc(props).waitFor({state:'hidden'});
    await loc('[data-key="'+sat+'"]').first().click();
    await menu('Insert',/Insert child/);
    await loc('#sd-insert [name=class]').selectOption('sensor');
    await button('#sd-insert','Continue…');
    const device=(name)=>loc('#sd-device [name="'+name+'"]');
    await device('target').selectOption('earth');
    await device('law').selectOption('nadir');
    await device('name').fill('Coastal camera');
    await device('shape').selectOption('ellipse');
    await loc('#sd-device summary').filter({hasText:'Mount and tracking'}).click();
    await device('rateDegS').fill('9');
    await device('acceleration').fill('4');
    await device('mountModel').selectOption('joints');
    await device('jerk').fill('3');
    const open=async prefix=>loc(prefix+' .sd-drive-tasks > summary').click();
    const add=async(prefix,get,name,t0,t1,priority,kind,angles)=>{
      await get('driveDraft_name').fill(name);
      await get('driveDraft_start').fill(String(t0));
      await get('driveDraft_end').fill(String(t1));
      await get('driveDraft_priority').fill(String(priority));
      await get('driveDraft_kind').selectOption(kind);
      if(angles)await get('driveDraft_angles').fill(angles);
      await button(prefix,'Add task');
    };
    await open('#sd-device');
    await device('driveSettle').fill('2.5');
    await add('#sd-device',device,'Sea ice',30,180,3,'fixed','0, 22, 0');
    await add('#sd-device',device,'Calibration',90,115,5,'park');
    await loc('#sd-device .sd-drive-tasks').filter({hasText:'125 / 150 s'}).waitFor();
    await loc('#sd-device .sd-drive-tasks').scrollIntoViewIfNeeded();
    await shot('tasks');
    await button('#sd-device','Insert device');
    await loc('.sd-attitude-status').filter({hasText:'Idle'}).waitFor({timeout:25000});
    await button('#st-inspect','Device properties…');
    assert.match(await device('driveWindows').inputValue(),/Calibration/);
    assert.equal(await device('driveSettle').inputValue(),'2.5');
    await loc('#sd-device summary').filter({hasText:'Mount and tracking'}).click();
    await open('#sd-device');
    await loc('#sd-device .sd-drive-tasks').getByRole('button',{name:'Edit',exact:true}).last().click();
    await device('driveDraft_end').fill('120');
    await button('#sd-device','Update task');
    assert.match(await device('driveWindows').inputValue(),/90,120,5,park/);
    await button('#sd-device','Apply changes');await loc('#sd-device').waitFor({state:'hidden'});
    await button('#st-inspect','Show drive timeline');
    await page.getByRole('button',{name:/Coastal camera · Missed drive time/}).first().waitFor();
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.sd-range .sd-event')).some(b=>b.offsetWidth>100));
    await shot('drive-lanes');
    await loc('#sd-toggle-time').click();
    await button('#st-inspect','Mount history…');
    assert.equal(await loc('#sd-reports .sd-column').count(),11);
    await button('#sd-reports','Generate graph');
    await loc('#st-plot .sd-chart').first().waitFor({timeout:60000});
    const [csv]=await Promise.all([page.waitForEvent('download'),button('#st-plot','CSV')]);
    const file=join(process.env.ORBITAL_TEST_OUTPUT??'.','drive.csv');
    await csv.saveAs(file);
    const rows=readFileSync(file,'utf8').trim().split(/\r?\n/).slice(1).map(l=>l.split(',').slice(-4).map(Number));
    console.log('Task, state, ready, lead shortfall',rows.slice(0,7));
    assert.deepEqual(rows.slice(0,7).map(r=>r[2]),[0,1,1,0,0,1,0]);
    await loc('#st-list [data-key="'+sat+'"]').first().click();
    await menu('Insert',/RF antenna/);
    const field=name=>loc('#sd-antenna [name="'+name+'"]');
    await field('name').fill('Scheduled downlink');
    await loc('#sd-antenna summary').filter({hasText:'Mount and pointing'}).click();
    await field('mountFrame').selectOption('bus');
    await field('mountModel').selectOption('joints');
    await open('#sd-antenna');
    await field('driveSource').selectOption('tracked');
    await field('driveRule').selectOption({index:1});
    const uid=await field('driveRule').inputValue();
    assert.match(await field('driveRule').innerText(),/Downlink slot/);
    await field('driveLead').fill('8');
    await button('#sd-antenna','Insert antenna');
    await loc('#st-list [data-key^=antenna-]').first().dblclick();
    assert.equal(await field('driveLead').inputValue(),'8');
    assert.equal(await field('driveSource').inputValue(),'tracked');
    assert.equal(await field('driveRule').inputValue(),uid);
    await page.setViewportSize({width:390,height:844});
    await loc('#sd-antenna summary').filter({hasText:'Mount and pointing'}).click();
    await open('#sd-antenna');
    await field('driveRule').scrollIntoViewIfNeeded();
    assert.ok(await loc('#sd-antenna .sd-body').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
    await shot('mobile');
    assert.deepEqual(errors,[]);
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1100)).catch(()=>'<page unavailable>'));
    await shot('failure').catch(()=>{});throw err;
  }
}finally{await browser?.close();await app.close();}


