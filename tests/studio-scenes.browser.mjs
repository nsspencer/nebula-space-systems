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
    await loc('#st-camera').click();
    await loc('#sd-camera [name=to]').selectOption('sat:3000000010');
    await loc('#sd-camera [name=mode]').selectOption('follow');
    await button('#sd-camera','Apply view');
    await loc('.sd-cam-status').filter({hasText:/Follow/}).waitFor();
    await loc('#st-camera').click();
    await loc('#sd-camera [name=name]').fill('Earth view');
    await button('#sd-camera','Store current view');
    await button('#sd-camera','Free orbit');
    for(const mode of ['new-map','new-globe']){
      await loc('#st-compare').click();
      await loc('#sd-compare [name=source]').selectOption(mode);
      await button('#sd-compare','Add comparison');
      await loc('.sd-scene small').last().filter({hasText:'UTC'}).waitFor();
    }
    const first=loc('.sd-scene').first();
    const path=first.getByRole('button',{name:'Path'});
    assert.equal(await path.getAttribute('aria-pressed'),'true');
    await path.click();
    assert.equal(await path.getAttribute('aria-pressed'),'false');
    await first.getByRole('button',{name:'Pause'}).click();
    await loc('.sd-scene small').first().filter({hasText:'Paused'}).waitFor();
    await loc('.sd-scene canvas').last().hover();await page.mouse.wheel(0,100);
    await shot('comparison');
    await loc('#st-save').click();
    await page.waitForFunction(()=>document.getElementById('st-status').textContent.startsWith('Saved'));
    await loc('#st-close').click();await loc('#studio-open').click();
    await loc('.sd-scene small').first().filter({hasText:'Paused'}).waitFor();
    assert.equal(await loc('.sd-scene').count(),2);
    assert.equal(await path.getAttribute('aria-pressed'),'false');
    await loc('#st-plot .st-traces canvas').first().waitFor();
    await button('#st-plot','Fold');
    await first.getByRole('button',{name:'Resume'}).click();
    await path.click();
    await page.waitForFunction(()=>[...document.querySelectorAll('.sd-scene canvas')].every(c=>Math.abs(c.width/c.height-c.clientWidth/c.clientHeight)<.04));
    await shot('companion');
    await loc('#st-camera').click();
    await button('#sd-camera','Earth view');
    await loc('.sd-cam-status').filter({hasText:/Follow/}).waitFor();
    console.log('Tracking camera, stored viewpoints, simultaneous globe and map, pause and restore passed');
    assert.deepEqual(errors,[]);
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1100)));await shot('failure');throw err;
  }
}finally{await browser?.close();await app.close();}
