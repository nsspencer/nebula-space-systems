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
  const shot=async name=>page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache','architecture-'+name+'.jpg'),quality:91});
  try {
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
    const menu=async (group,name)=>{await loc('[data-menu="'+group+'"]').click();await loc('.sd-popup').getByRole('menuitem',{name}).click();};
    await loc('[data-key=direction]').click();
    await loc('#st-edit-builder').click();
    await loc('#cb-preview canvas[aria-label*="direction"]').waitFor();
    await loc('#cb-close').click();
    await loc('[data-key=footprint]').click();
    await loc('#st-edit-builder').click();
    await button('#cb-preview','Preview grid at cursor');
    await loc('#cb-preview small').filter({hasText:'first height'}).waitFor();
    await loc('#cb-close').click();
    await loc('#st-manager').click();
    await loc('#sd-reports [data-tab="Spatial Analysis"]').click();
    await loc('#sd-reports [data-field="coverage:ocean"]').click();
    await button('#sd-reports','Link live');
    await loc('#sd-reports .sd-info h3').filter({hasText:'live'}).waitFor();
    await menu('Analysis',/Inspect value/);
    const quantity=loc('#sd-explain select[name="quantity"]');
    await quantity.selectOption(await quantity.locator('option').filter({hasText:/· live/}).first().getAttribute('value'));
    await loc('#sd-explain .sd-trace details').filter({hasText:/Covered locations/}).waitFor({state:'attached',timeout:45000});
    await shot('inspect');
    await loc('#sd-explain').getByRole('button',{name:'Close Inspect value'}).click();
    await loc('#sd-reports [data-tab="Spatial Analysis"]').click();
    await loc('#sd-reports [data-field="coverage:ocean"]').click();
    await button('#sd-reports','Use snapshot as field');
    await loc('#sd-reports .sd-info h3').filter({hasText:'snapshot'}).waitFor({timeout:45000});
    await button('#sd-reports','Quick plot');
    await loc('.sd-docstatus').filter({hasText:'Snapshot input'}).waitFor();
    await loc('[data-key="figure:global:figure-1"]').dblclick();
    await button('#sd-properties','Satisfaction');
    await loc('#sd-properties [name=threshold]').fill('50');
    await button('#sd-properties','Graphics');
    await loc('#sd-properties [name=palette]').selectOption('requirement');
    await button('#sd-properties','OK');
    await loc('#sd-properties').waitFor({state:'detached'});
    await loc('[data-key="coverage:global"]').click();
    await button('#st-inspect','Add Workbench figure…');
    await loc('#sd-spatial [name=component]').selectOption('elevation');
    await loc('#sd-spatial [name=assets]').selectOption('max');
    await loc('#sd-spatial [name=stat]').selectOption('instant');
    await button('#sd-spatial','Apply & map');
    await loc('.st-grid-status').filter({hasText:'2592 valid'}).waitFor();
    const before=await loc('.st-grid-body canvas').boundingBox();
    await loc('.st-grid-status details summary').click();
    assert.deepEqual(await loc('.st-grid-body canvas').boundingBox(),before);
    const basis=await loc('.st-grid-status details p').innerText();
    assert.match(basis,/2592 cells.*Replace.*Parent vote and access constraints ignored/);
    assert.ok((await loc('.st-grid-body canvas').getAttribute('aria-description')).includes(basis));
    await shot('spatial');
    await loc('.st-grid-status details summary').click();
    await button('#st-plot','Export…');
    await loc('#studio-export [name=format]').selectOption('json');
    const mapFile=page.waitForEvent('download');
    await loc('#se-download').click();
    const {metadata,rows:cells}=JSON.parse(await readFile(await (await mapFile).path(),'utf8'));
    assert.equal(metadata.coverageBasis,basis);
    assert.equal(cells[0].coverage_basis,basis);
    assert.equal(metadata.run.state,'current');
    assert.equal(cells.length,2592);
    assert.equal(new Set(cells.map(c=>c.UTC)).size,1);
    assert.match(cells[0].UTC,/Z$/);
    await loc('#se-close').click();
    await loc('.st-grid-body canvas').click();
    await button('#st-plot','Point history');
    await loc('#sd-reports .sd-info h3').filter({hasText:'snapshot'}).waitFor();
    await button('#sd-reports','Quick plot');
    await loc('.sd-chart').waitFor();
    await button('#st-plot','Table');
    await loc('.sd-filter select').last().selectOption('≥');
    await loc('.sd-filter input').fill('0');
    await button('.sd-filter','Apply');
    assert.ok(await loc('#st-plot tbody tr,#st-plot table tr').count()>1);
    await menu('Analysis',/Report styles/);
    await button('#sd-styles','Polar sky');
    await button('#sd-reports','Generate graph');
    await loc('.sd-axis').filter({hasText:'clockwise'}).waitFor();
    await button('#st-plot','Expand');await shot('polar');
    console.log('Figure properties, Workbench spatial analysis, sample history, report filters and polar display passed');
    assert.deepEqual(errors,[]);
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1100)));await shot('failure');throw err;
  }
}finally{await browser?.close();await app.close();}
