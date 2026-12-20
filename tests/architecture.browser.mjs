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
    await loc('[data-key="sat:3000000010"]').click();
    await loc('#sd-open-access').click();
    await loc('#sd-access [name=to]').selectOption('point:atlantic');
    await loc('#sd-access [name=name]').fill('Qualifying contacts');
    await loc('#sd-access [name=mask]').fill('10');
    await loc('#sd-access [name=lighting]').selectOption('sunlit');
    await loc('#sd-access [name=seconds]').fill('60');
    await button('#sd-access','Compute & pin');
    await loc('.sd-summary strong').waitFor();
    assert.match(await loc('.sd-summary strong').innerText(),/2 contacts/);
    await loc('#sd-access [name=omit]').selectOption('duration');
    await loc('#sd-access .sd-summary').filter({hasText:'Trial only'}).waitFor();
    await loc('.sd-event').first().waitFor();
    await shot('access');
    await button('#sd-access','Reports & Graphs…');
    await loc('#sd-reports [data-field="field:rangeRate"]').click();
    await button('#sd-reports','+ Column');
    const details=loc('#sd-reports summary').filter({hasText:'Period, sampling'});
    await details.click();
    await loc('#sd-reports [name=display]').selectOption('polar');
    assert.match(await loc('#reports-chart-help').innerText(),/angle on X/);
    await loc('#sd-reports [data-field="field:elevation"]').click();
    await button('#sd-reports','Set X');
    assert.ok(await loc('#reports-chart-help').isHidden());
    await loc('#sd-reports [name=display]').selectOption('auto');
    await details.click();
    await loc('#sd-reports [name=title]').fill('Pass geometry');
    await shot('manager');
    await button('#sd-reports','Generate graph');
    await loc('.sd-chart').waitFor();
    await loc('.sd-event').first().click();
    await loc('.sd-readout').filter({hasText:'Pass 1'}).waitFor();
    await button('#st-plot','Passes');
    assert.equal(await loc('.sd-content tr').count(),5);
    await button('#st-plot','Plot');
    await button('#st-plot','+ Table');
    await loc('.sd-content table').waitFor();
    await loc('.sd-event').nth(1).click();
    await loc('.sd-readout').filter({hasText:'Pass 2'}).waitFor();
    await loc('.sd-content table tr[aria-current=true]').waitFor();
    await shot('tiled');
    assert.equal(await loc('.sd-document').count(),2);
    await button('#st-plot','Single');
    await loc('.sd-tablist button').filter({hasText:'Pass geometry'}).first().click();
    await loc('.sd-chart').waitFor();
    await button('#st-plot','Expand');
    await button('.sd-lane','Orbit');
    await shot('chart');
    await loc('#st-save').click();
    await page.waitForFunction(()=>document.getElementById('st-status').textContent.startsWith('Saved'));
    await loc('#st-close').click();
    await loc('#studio-open').click();
    await loc('.sd-chart').waitFor();
    await loc('.sd-event').first().waitFor();
    assert.equal(await loc('.sd-event').count(),2);
    await loc('.sd-lane button').first().click();
    await button('#st-inspect','Edit access…');
    await loc('#sd-access [name=mask]').fill('20');
    await button('#sd-access','Compute & pin');
    await loc('.sd-warning').first().waitFor();
    await button('#sd-access','Close Access');
    await button('#st-plot','Refresh');
    await page.waitForSelector('.sd-docstatus:not(.sd-warning)');
    await shot('updated');
    await loc('[data-key^="report-"]').filter({hasText:'Pass geometry'}).first().click();
    await loc('[data-menu=Analysis]').click();
    await loc('.sd-popup').getByRole('menuitem',{name:/Report styles/}).click();
    await loc('#sd-styles [name=style]').fill('Geometry template');
    await button('#sd-styles','Save in scenario');
    const style=loc('#sd-styles details').filter({hasText:'Geometry template'});
    await style.locator('summary').click();
    await style.locator('[name="sat:3000000010"]').selectOption('sat:3000000011');
    await button('#sd-styles','Generate copy');
    await loc('#st-plot .st-plot-head strong').filter({hasText:'Geometry template'}).waitFor();
    await loc('[data-menu=Analysis]').click();
    await loc('.sd-popup').getByRole('menuitem',{name:/Overlay reports/}).click();
    await loc('#sd-overlay [name=second]').selectOption({label:'Pass geometry'});
    await button('#sd-overlay','Overlay');
    await loc('.sd-readout').waitFor();
    assert.equal(await loc('.sd-legend span').count(),2);
    await button('#st-plot','Expand');
    await shot('overlay');
    const canvas=loc('.sd-field canvas').last(),bounds=await canvas.boundingBox();
    const x=bounds.x+bounds.width*.34,y=bounds.y+bounds.height*.55;
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+bounds.width*.33,y,{steps:5});await page.mouse.up();
    const download=page.waitForEvent('download');
    await button('#st-plot','CSV');
    const csv=await readFile(await (await download).path(),'utf8');
    const xs=csv.trim().split(/\r?\n/).slice(1).map(r=>Number(r.split(',').at(-1).replaceAll('"','')));
    assert.ok(xs.length>1&&xs.every(n=>n>22&&n<70));
    await loc('[data-menu=Analysis]').click();
    await loc('.sd-popup').getByRole('menuitem',{name:/Dependencies/}).click();
    await loc('.st-flow').waitFor();
    await button('#st-plot','Export…');
    await loc('#studio-export [name=format]').selectOption('svg');
    const graphFile=page.waitForEvent('download');
    await loc('#se-download').click();
    const diagram=await readFile(await (await graphFile).path(),'utf8');
    assert.match(diagram,/<text\b/);
    assert.match(diagram,/marker-end="url\(#st-tip\)"/);
    await loc('#se-close').click();
    await loc('.sd-tablist button').filter({hasText:'Geometry template / Pass geometry'}).click();
    assert.equal(await loc('.sd-legend button').isEnabled(),true);
    await loc('#st-save').click();
    await page.waitForFunction(()=>document.getElementById('st-status').textContent.startsWith('Saved'));
    await loc('#st-close').click();await loc('#studio-open').click();
    await loc('.sd-legend span').nth(1).waitFor();
    await page.waitForFunction(()=>document.querySelector('.sd-legend button:enabled'));
    assert.deepEqual(errors,[]);
    console.log('Access, data providers, pass plot, tile, timeline, scenario restore and invalidation passed');
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-900)));await shot('failure');throw err;
  }
}finally{await browser?.close();await app.close();}
