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
    await menu('Window',/Freeze report/);
    await loc('.sd-docstatus').filter({hasText:'Frozen'}).waitFor();
    async function frozenManifest(){
      await loc('#st-plot [data-run-export]:visible').first().click();
      const [file]=await Promise.all([page.waitForEvent('download'),button('#studio-export','Save run JSON')]);
      const {run}=JSON.parse(await readFile(await file.path(),'utf8'));
      assert.equal(run.state,'frozen');
      assert.ok(run.frozenUTC&&run.settings.eventStep&&run.epoch&&run.inputs&&run.revision);
      assert.ok(run.dependencies.some(d=>d.type==='satellite'));
      await loc('#se-close').click();
      return run;
    }
    const original=await frozenManifest();
    await loc('[data-key="sat:3000000010"]').click();
    await menu('Insert',/Insert child/);
    await loc('#sd-insert [name=class]').selectOption('receiver');
    await button('#sd-insert','Continue…');
    await loc('#sd-device [name=target]').selectOption('point:atlantic');
    await loc('#sd-device [name=name]').fill('Onboard radio');
    await button('#sd-device','Insert device');
    await loc('#st-list [data-key^="instrument-"]').filter({hasText:'Onboard radio'}).first().waitFor();
    await menu('Utilities',/Import time series/);
    await loc('#sd-import [name=name]').fill('Battery sample');
    await loc('#sd-import [name=unit]').fill('V');
    await loc('#sd-import textarea').fill(await loc('#sd-import textarea').getAttribute('placeholder'));
    await button('#sd-import','Import as scalar');
    await loc('#st-list [data-key^="data-"]').waitFor();
    await menu('Window',/Float/);
    await loc('#st-plot.sd-detached').waitFor();
    await loc('#st-save').click();
    await page.waitForFunction(()=>document.getElementById('st-status').textContent.startsWith('Saved'));
    await loc('#st-close').click();await loc('#studio-open').click();
    await loc('#st-plot.sd-detached .sd-docstatus').filter({hasText:'Frozen'}).waitFor();
    assert.deepEqual(await frozenManifest(),original);
    await button('#st-plot','Dock');
    await menu('Window',/Frozen results/);
    await loc('#sd-snapshots p').filter({hasText:'samples'}).waitFor();
    await shot('data');
    console.log('Frozen results, device insertion, dataset import and detached layout restored');
    assert.deepEqual(errors,[]);
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1100)));await shot('failure');throw err;
  }
}finally{await browser?.close();await app.close();}
