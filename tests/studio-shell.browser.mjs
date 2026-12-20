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
    const sat=loc('[data-key="sat:3000000010"]'),station=loc('[data-key="point:atlantic"]');
    const props=loc('#sd-properties'),menu=loc('.sd-popup');
    await sat.click({button:'right'});
    await menu.getByRole('menuitem',{name:/Properties/}).click();
    await button('#sd-properties','Orbit');
    const altitude=props.locator('[name=perigeeKm]');
    assert.equal(+await altitude.inputValue(),650);
    await altitude.fill('710');await button('#sd-properties','Reset page');
    assert.equal(+await altitude.inputValue(),650);
    await altitude.fill('710');await button('#sd-properties','Apply');
    await page.waitForFunction(()=>document.querySelector('#st-status').textContent.includes('Undo with'));
    await button('#sd-properties','3D Graphics');
    await props.locator('input[type=checkbox]:visible').first().check();
    await props.locator('[name=color]:visible').fill('#000000');
    await shot('properties');
    await button('#sd-properties','Cancel');
    assert.match(await sat.getAttribute('style'),/70edf2/);
    await page.keyboard.press('Control+z');
    await page.waitForFunction(()=>document.querySelector('#st-status').textContent.includes('Undid'));
    await sat.dblclick();
    await button('#sd-properties','Orbit');assert.equal(+await altitude.inputValue(),650);
    await button('#sd-properties','Cancel');
    await page.keyboard.press('Control+y');
    await page.waitForFunction(()=>document.querySelector('#st-status').textContent.includes('Redid'));
    await sat.dblclick();
    assert.equal(+await altitude.inputValue(),710);
    await page.keyboard.press('Escape');
    await props.waitFor({state:'detached'});
    await sat.click();await station.click({modifiers:['Control']});
    assert.equal(await loc('[data-key][aria-pressed=true]').count(),2);
    await station.press('Shift+F10');
    await menu.getByRole('menuitem',{name:/Access/}).click();
    assert.equal(await loc('#sd-access [name=from]').inputValue(),'point:atlantic');
    assert.equal(await loc('#sd-access [name=to]').inputValue(),'sat:3000000010');
    await page.keyboard.press('Escape');
    await loc('[data-menu=Analysis]').click();
    await menu.getByRole('menuitem',{name:/Workbench/}).click();
    await button('#sd-workbench','Time');
    await loc('[data-field="field:daylight"]').waitFor();
    await page.keyboard.press('Escape');
    await button('.sd-categories','Components');
    assert.equal(await sat.count(),0);
    await button('.sd-categories','Objects');
    await sat.click();
    await page.keyboard.press('Delete');
    await loc('#sd-delete').waitFor();
    assert.equal(await loc('#sd-delete button.primary').isDisabled(),true);
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:390,height:844});
    await loc('#st-inspect-toggle').click();
    await shot('phone-properties');
    assert.equal(await props.evaluate(n=>n.offsetWidth<=innerWidth&&n.getBoundingClientRect().right<=innerWidth),true);
    assert.deepEqual(errors,[]);
    console.log('Object menu, property pages, reset, apply, cancel, undo, redo, multi-selection, deletion guard and narrow layout passed.');
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-850)));await shot('shell-failure');throw err;
  }
}finally{await browser?.close();await app.close();}
