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
  page.setDefaultTimeout(11000);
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
    await loc('#sd-device .sd-gimbal summary').filter({hasText:'Tilt'}).click();
    await device('tiltMaxDeg').fill('50');
    await device('tiltRate').fill('6');
    await device('tiltJerk').fill('2');
    await device('stepSeconds').fill('1');
    await device('obstructions').fill('0, 0, 1, 0.12');
    await shot('sensor');
    await button('#sd-device','Insert device');
    await loc('[data-key^="instrument-"]').filter({hasText:'Coastal camera'}).first().waitFor({timeout:30000});
    await loc('.sd-attitude-status').filter({hasText:'Target obstructed'}).waitFor({timeout:30000});
    await shot('mounted-view');
    await button('#st-inspect','Device properties…');
    for(const [k,v] of Object.entries({mountModel:'joints',jerk:3,tiltMaxDeg:50,tiltRate:6,tiltJerk:2,obstructions:'0, 0, 1, 0.12'}))
      assert.equal(await device(k).inputValue(),String(v),k);
    await device('target').selectOption(ground);
    await device('law').selectOption('target');
    await button('#sd-device','Apply changes');
    await loc('#sd-device').waitFor({state:'hidden'});
    await button('#st-inspect','Mount history…');
    assert.equal(await loc('#sd-reports .sd-column').count(),8);
    assert.equal(await loc('#sd-reports [name=intervalId]').inputValue(),'');
    await shot('channels');
    await button('#sd-reports','Generate graph');
    await loc('#st-plot .sd-chart').first().waitFor({timeout:60000});
    await shot('history');
    const [csv]=await Promise.all([page.waitForEvent('download'),button('#st-plot','CSV')]);
    const file=join(process.env.ORBITAL_TEST_OUTPUT??'.','mount.csv');
    await csv.saveAs(file);
    const rows=readFileSync(file,'utf8').trim().split(/\r?\n/).slice(1).map(l=>l.split(',').slice(-8).map(Number));
    assert.equal(rows.length,2881);
    assert.ok(rows.every(r=>r.every(Number.isFinite)&&r[1]>=-1e-7&&r[1]<=50.000001&&r[3]<=9.000001));
    assert.ok(rows.some(r=>r[6]>1)&&rows.some(r=>r[6]<.000001));
    console.log('History samples',rows.length,'peak speed',Math.max(...rows.map(r=>r[3])));
    await loc('#st-list [data-key="'+sat+'"]').first().click();
    await menu('Insert',/RF antenna/);
    const field=name=>loc('#sd-antenna [name="'+name+'"]');
    await field('name').fill('S band tracker');
    await loc('#sd-antenna summary').filter({hasText:'Mount and pointing'}).click();
    await field('mountFrame').selectOption('bus');
    await field('mountModel').selectOption('joints');
    await field('rateDegS').fill('4');await field('jerk').fill('1.2');
    await loc('#sd-antenna .sd-gimbal summary').filter({hasText:'Azimuth'}).click();
    await field('azMaxDeg').fill('150');await field('azAccel').fill('0.7');
    await field('obstructions').fill('0,0,1,0.1');
    await shot('antenna');
    await button('#sd-antenna','Insert antenna');
    await loc('.rf-antenna-caption').filter({hasText:'Boresight obstructed'}).waitFor({timeout:30000});
    await loc('#st-list [data-key^=antenna-]').first().dblclick();
    for(const [k,v] of Object.entries({mountModel:'joints',mountFrame:'bus',jerk:1.2,azAccel:0.7,azMaxDeg:150,obstructions:'0,0,1,0.1'}))
      assert.equal(await field(k).inputValue(),String(v),k);
    await page.setViewportSize({width:390,height:844});
    await loc('#sd-antenna summary').filter({hasText:'Mount and pointing'}).click();
    await field('jerk').scrollIntoViewIfNeeded();
    assert.ok(await loc('#sd-antenna .sd-body').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
    await shot('mobile');
    console.log('Saved and reopened mechanical sensor and antenna, 3D obstruction label, 390px layout.');
    assert.deepEqual(errors,[]);
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1100)));await shot('failure');throw err;
  }
}finally{await browser?.close();await app.close();}

