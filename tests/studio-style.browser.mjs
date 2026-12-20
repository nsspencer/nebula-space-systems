// Scenario and timeline checks, with a synthetic orbit and no network feeds.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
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
  browser = await chromium.launch({ executablePath, args: process.platform === 'win32' ? ['--enable-gpu','--use-angle=d3d11'] : [] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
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
  const shot=async name=>page.screenshot({path:'.orbital-cache/architecture-'+name+'.jpg',quality:91});
  try {
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
    const menu=async (group,name)=>{await loc('[data-menu="'+group+'"]').click();await loc('.sd-popup').getByRole('menuitem',{name}).click();};
    const one=loc('[data-key="sat:3000000010"]');
    await one.dblclick();
    await button('#sd-properties','Data graphics');
    await loc('#sd-properties [name=driver]').selectOption('contact');
    assert.match(await loc('#sd-driver-help').innerText(),/Choose a scalar/);
    await loc('#sd-properties [name=driver]').selectOption('elevation');
    assert.match(await loc('#sd-driver-help').innerText(),/threshold/);
    await loc('#sd-properties [name=effect]').selectOption('label');
    await button('#sd-properties','＋ Add effect');
    await loc('#sd-properties [name=driver-1]').selectOption('elevation');
    await loc('#sd-properties [name=effect-1]').selectOption('opacity');
    await loc('#sd-properties [name=low-1]').fill('-90');
    await loc('#sd-properties [name=high-1]').fill('90');
    await loc('#sd-properties [name=outputMin-1]').fill('30');
    await loc('#sd-properties [name=outputMax-1]').fill('90');
    await button('#sd-properties','Track & model');
    await loc('#sd-properties [name=interval]').selectOption('contact');
    await button('#sd-properties','OK');
    await loc('.sd-bindings button').filter({hasText:'Station elevation'}).first().waitFor();
    assert.equal(await loc('.sd-bindings button').filter({hasText:'Station elevation'}).count(),2);
    await page.waitForFunction(()=>[...document.querySelectorAll('.workspace-markers button')].some(b=>parseFloat(b.style.opacity)>.54&&parseFloat(b.style.opacity)<.56));
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.workspace-markers button')).some(n=>n.textContent.includes('°')));
    await one.click();
    await loc('[data-key="sat:3000000011"]').click({modifiers:['Control']});
    await button('#st-inspect','Browse data');
    await loc('#sd-reports [data-field="field:altitude"]').click();
    await button('#sd-reports','Compare 2');
    assert.equal(await loc('.sd-columns .sd-column').count(),2);
    await loc('.sd-column select').first().selectOption('m');
    await button('#sd-reports','Generate graph');
    await loc('.sd-chart .sd-legend span').first().waitFor();
    const names=await loc('.sd-chart .sd-legend span').allTextContents();
    assert.match(names.join(' '),/Aurora 01/);assert.match(names.join(' '),/Aurora 02/);
    assert.match(names[0],/\(m\)/);assert.match(names[1],/\(km\)/);
    await button('#st-plot','Fold');await shot('fold');
    await button('#st-plot','Restore');
    await menu('Analysis',/Report styles/);
    await button('#sd-styles','Save in scenario');
    await loc('#sd-styles details').first().locator('summary').click();
    await button('#sd-styles','Generate copy');
    await loc('.sd-chart').waitFor();
    console.log('Appearance binding, filtered path settings, multi-object comparison, units and stored style passed');
    assert.deepEqual(errors,[]);
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1100)));await shot('failure');throw err;
  }
}finally{await browser?.close();await app.close();}
