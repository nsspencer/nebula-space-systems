// Meridian comparison, aperture selection, raw GNSS links, calibration and export.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir,readFile } from 'node:fs/promises';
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

  await page.route('**/api/catalog', route => route.fulfill({ json: {
    elements: [['25544', 'ISS (TEST)', Date.now(), 15.5, 0.0001, 51.6, 50, 0, 70, 0, 0, 0]],
    objects: {}, owners: {}, sources: [], offline: true, version: 1,
  } }));
  await page.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  page.setDefaultTimeout(18000);
  const loc=s=>page.locator(s);
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  const path='.orbital-cache/pnt/meridian';await mkdir(path,{recursive:true});
  const shot=async name=>{await page.waitForTimeout(220);await page.screenshot({path:join(path,name+'.jpg'),quality:94});};
  const host='#sd-pnt',r=loc(host),press=name=>button(host,name),field=k=>r.locator('[name="'+k+'"]');
  const tab=k=>r.locator('[data-tab="'+k+'"]').click();
  const pane=k=>field('result').selectOption(k);
  async function solve(){
    await press('Run study');
    await r.locator('.pnt-report,.sd-notice.sd-warning').first().waitFor();
    if(!await r.locator('.pnt-report').count())throw Error(await r.locator('.sd-notice').innerText());
  }
  try{
    await page.goto(app.url+'/?studio=meridian',{waitUntil:'domcontentloaded'});
    await r.waitFor();await shot('study');
    assert.equal(await field('study').inputValue(),'zenith');
    await tab('antennas');await shot('antennas');await press('Compare studies');
    await r.locator('.pnt-report table').waitFor({timeout:60000});
    await shot('comparison');
    const records=await r.locator('.pnt-report tbody tr').allTextContents();
    assert.equal(records.length,11);
    await press('Export…');
    const [out]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
    const exported=await readFile(await out.path(),'utf8');
    assert.match(exported,/1304/);assert.match(exported,/767/);assert.match(exported,/Zenith/);
    await page.keyboard.press('Escape');
    await pane('reception');await shot('reception');
    await field('receptionPlot').selectOption('power');await shot('power');
    await press('Inspect signals');
    await r.locator('.pnt-sky h3').waitFor();await shot('channels');
    assert.equal(await field('observables').inputValue(),'links');
    await press('Export run…');
    const [linkLog]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
    const text=await readFile(await linkLog.path(),'utf8');
    assert.match(text,/blocked/);assert.match(text,/tracking/);assert.match(text,/Zenith/);
    await page.keyboard.press('Escape');
    await field('observables').selectOption('measurements');
    await r.locator('th').filter({hasText:'Pseudorange'}).waitFor();await shot('measurements');
    await pane('comparison');await press('Zenith · Sun pointing');assert.equal(await field('study').inputValue(),'solar');
    await solve();assert.match(await r.locator('.pnt-report').innerText(),/1304 of 1441/);
    await press('First gap');await r.locator('.pnt-sky h3').waitFor();await shot('gap');
    await tab('antennas');await r.locator('[data-layout=dual]').click();
    await solve();assert.match(await r.locator('.pnt-report').innerText(),/1441 of 1441/);
    await tab('antennas');await r.locator('[data-layout=zenith]').click();
    await field('pose_mode').selectOption('lvlh');await field('calibration').selectOption('none');
    await tab('navigation');await field('noise').uncheck();await solve();
    console.log('Uncorrected panel',await r.locator('.rd-summary').innerText());
    assert.match(await r.locator('.rd-summary').innerText(),/0\.16 m/);
    await tab('antennas');await field('calibration').selectOption('full');await solve();
    console.log('Calibrated panel',await r.locator('.rd-summary').innerText());
    assert.doesNotMatch(await r.locator('.rd-summary').innerText(),/0\.16 m/);
    await pane('reception');await page.setViewportSize({width:390,height:844});await shot('mobile');
    assert.deepEqual(errors,[]);console.log('Meridian browser checks passed.');
  }catch(e){await shot('error');console.log(errors,await loc('#st-status,#sd-pnt .sd-notice').allInnerTexts());throw e;}
}finally{await browser?.close();await app.close();}
