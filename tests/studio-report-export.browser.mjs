// Verify display properties and export behavior through the offline Studio GUI.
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
  await page.route('**/*',r=>{
    if(r.request().method()!=='GET')errors.push('Unexpected request '+r.request().method());
    return r.continue();
  });
  await page.route('**/api/updates', route => route.fulfill({ status: 204 }));
  await page.route('**/api/catalog', route => route.fulfill({ json: {
    elements: [['25544', 'ISS (TEST)', Date.now(), 15.5, 0.0001, 51.6, 50, 0, 70, 0, 0, 0]],
    objects: {}, owners: {}, sources: [], offline: true, version: 1,
  } }));
  await page.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  page.setDefaultTimeout(20000);
  const loc=s=>page.locator(s);
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  const shot=async name=>page.screenshot({path:'.orbital-cache/report-export-'+name+'.jpg',quality:91});
  try {
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
    const one=loc('[data-key="sat:3000000010"]');
    const report='#sd-reports',plot='#st-plot',s=k=>loc(report+' [name="'+k+'"]');
    const view=name=>button(plot,name);
    const mode=loc('#studio-export [name=format]');
    const download=async format=>{
      await mode.selectOption(format);
      const [file]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
      return readFile(await file.path());
    };
    const close=()=>loc('#se-close').click();
    await one.click();
    await loc('[data-key="sat:3000000011"]').click({modifiers:['Control']});
    await button('#st-inspect','Browse data');
    await loc(report+' [data-field="field:altitude"]').click();
    await button(report,'Compare 2');
    const options=loc('.st-format summary');
    await options.click();
    await s('notation').selectOption('fixed');
    await loc('.sd-column input[type=number]').first().fill('3');
    await s('stroke').selectOption('dash');
    await s('weight').fill('2.5');
    await s('paneMin').fill('300');
    await s('paneMax').fill('900');
    await options.click();
    await loc(report+' summary').filter({hasText:'Period, sampling'}).click();
    await s('fitVisible').selectOption('visible');
    await s('missingText').fill('n/a');
    await s('rowsPerPage').selectOption('25');
    await s('followCursor').selectOption('off');
    await s('title').fill('Orbit comparison');
    await button(report,'Generate graph');
    const series=loc(plot+' .sd-legend span');
    await series.nth(1).click();
    assert.equal(await series.nth(1).getAttribute('aria-pressed'),'false');
    await view('Export…');
    const first=JSON.parse((await download('json')).toString());
    assert.ok(first.length>25);
    assert.ok(Object.keys(first[0]).some(k=>k.includes('Aurora 01')));
    assert.ok(!Object.keys(first[0]).some(k=>k.includes('Aurora 02')));
    const png=await download('png');
    assert.equal(png.toString('ascii',1,4),'PNG');
    assert.ok(png.length>4000);
    await close();
    await series.nth(1).press('Enter');
    assert.equal(await series.nth(1).getAttribute('aria-pressed'),'true');
    await view('Table');
    assert.equal(await loc('#st-plot .st-page-size').inputValue(),'25');
    assert.equal(await loc('#st-plot tr').count(),26);
    assert.match(await loc('#st-plot tr').nth(1).locator('td').nth(1).innerText(),/\d+\.\d{3}$/);
    await loc('#st-plot th button').nth(1).click();
    await view('Export…');
    const sorted=JSON.parse((await download('json')).toString());
    const key=Object.keys(sorted[0]).find(k=>k.includes('Aurora 01'));
    assert.ok(sorted.length>25&&sorted[0][key]<=sorted[1][key]);
    assert.equal(typeof sorted[0][key],'number');
    assert.ok(sorted.some(r=>r[key]!==+r[key].toFixed(3)));
    const index=Object.keys(sorted[0]).indexOf(key);
    await loc('#studio-export .se-column[data-index="'+index+'"] .se-config').click();
    await loc('#studio-export [name="unit-'+index+'"]').selectOption('m');
    const metres=JSON.parse((await download('json')).toString());
    assert.equal(metres[0][key.replace('(km)','(m)')],sorted[0][key]*1000);
    await close();
    await view('Passes');await view('Export…');
    const passes=JSON.parse((await download('json')).toString());
    assert.ok(passes[0]['Entry UTC'].endsWith('Z'));
    await close();
    await page.setViewportSize({width:390,height:844});
    if(await loc('#st-inspect').isVisible())await button('#st-inspect','Hide properties');
    if(await loc('#st-tree').isVisible())await loc('#st-tree-toggle').click();
    await view('Style…');
    await loc(report+' .st-format').waitFor();
    await page.waitForFunction(()=>document.querySelector('#sd-reports .sd-body').scrollTop>0);
    await options.click();
    assert.equal(await s('stroke').inputValue(),'dash');
    assert.equal(await s('notation').inputValue(),'fixed');
    assert.equal(await s('paneMax').inputValue(),'900');
    await loc(report+' .st-format').scrollIntoViewIfNeeded();
    assert.ok(await loc(report+' .st-format').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await shot('style');
    console.log('Saved series styling, legend selection, typed ordered data beyond page 1, PNG and per-pass UTC export passed.');
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(errors,await loc('body').innerText().then(s=>s.slice(-1080)));
    await shot('failure');throw e;
  }
}finally{await browser?.close();await app.close();}
