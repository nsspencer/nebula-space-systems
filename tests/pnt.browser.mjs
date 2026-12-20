// End-to-end browser-only civil PNT studies.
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
  const path='.orbital-cache/pnt/gui';await mkdir(path,{recursive:true});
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
    await page.goto(app.url+'/?studio=pnt',{waitUntil:'domcontentloaded'});
    await r.waitFor();await shot('inputs');
    await tab('limits');await shot('limits');
    assert.match(await r.locator('.rd-check').innerText(),/Outside.*117.7/);
    await solve();await shot('overview');
    console.log(await r.locator('.rd-summary').innerText());
    assert.match(await r.locator('.pnt-report').innerText(),/421 of 481/);
    await press('First gap');await r.getByText('Planned outage',{exact:true}).waitFor();await shot('gap');
    await field('epoch').fill('180');await r.getByText(/signals · valid fix/).waitFor();await shot('sky');
    await press('Export run…');
    const [signals]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
    const log=await readFile(await signals.path(),'utf8');
    assert.match(log,/Pseudorange/);assert.match(log,/2026-12-15T01:30:00/);assert.doesNotMatch(log,/2026-12-15T01:15:00/);
    assert.ok(log.split('\n').length>2100);await page.keyboard.press('Escape');
    await pane('navigation');await shot('navigation');
    await pane('link');await shot('link');await pane('frequency');await pane('geometry');
    await pane('timing');await shot('comparison');
    await field('trace-phaseNs').uncheck();await shot('corrected');
    assert.doesNotMatch(await r.locator('.rd-legend').innerText(),/Free time/);
    await pane('stability');await shot('stability');await pane('trades');await shot('trades');
    await tab('study');await field('trials').fill('48');await solve();await pane('ensemble');
    assert.match(await r.locator('.rd-summary').innerText(),/10 \/ 48/);await shot('doppler');
    await tab('navigation');await field('fitS').fill('600');await solve();await press('View 48 trials');
    assert.match(await r.locator('.rd-summary').innerText(),/48 \/ 48/);await shot('fitted');
    await tab('study');await field('trials').fill('1');
    await tab('limits');await field('size-frequencySigmaPpb').click();
    assert.match(await r.locator('.rd-check').innerText(),/Meets/);
    await tab('clocks');
    assert.ok(Math.abs(Number(await field('clock_frequencySigmaPpb').inputValue())-.95*.01636927594)<1e-10);
    await field('local').selectOption('oven');assert.equal(await field('clock_frequencySigmaPpb').inputValue(),'0.02');
    await tab('clocks');await press('Duplicate as new profile');
    await field('clock_name').fill('Calibrated oven');
    await field('clock_frequencySigmaPpb').fill('0.015');
    await tab('limits');assert.match(await r.locator('.rd-check').innerText(),/Meets.*93.5/);
    await solve();await pane('overview');
    await tab('study');await field('study').selectOption('space');await tab('transfer');await shot('transfer');
    await solve();await pane('overview');await shot('orbiter');
    console.log(await r.locator('.pnt-report .rd-summary').innerText());
    await pane('guidance');await shot('guidance');
    await pane('stamps');assert.match(await r.locator('.pnt-report').innerText(),/51 successful/);
    await press('Export…');
    const [download]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
    const csv=await readFile(await download.path(),'utf8');assert.match(csv,/Forward/);assert.match(csv,/2026-12-15/);
    await page.keyboard.press('Escape');
    await pane('overview');await press('Publish…');await field('publish-model.boundNs').check();await shot('publish');await press('Create report');
    await loc('#st-plot .sd-legend span').filter({hasText:'Time error'}).first().waitFor();await shot('published');
    await loc('#st-plot .sd-legend span').filter({hasText:'Time bound'}).first().waitFor();
    await loc('#st-list [data-key="point:station"]').first().click();await loc('#sd-pnt-open').click();
    await tab('clocks');assert.equal(await field('clock_name').inputValue(),'Calibrated oven');
    await field('local').selectOption('oven');
    await tab('study');await field('trials').fill('3000');await press('Run study');
    assert.match(await r.locator('.sd-notice').innerText(),/epoch solves/);
    await field('trials').fill('1');
    await tab('navigation');assert.equal(await field('fitS').inputValue(),'600');await field('maskDeg').fill('89');await solve();
    assert.match(await r.locator('.rd-summary').innerText(),/0%/);
    await page.setViewportSize({width:390,height:844});await shot('mobile');await tab('limits');await shot('mobile-limits');
    await page.setViewportSize({width:1366,height:768});
    await page.goto(app.url+'/?studio=sable-system',{waitUntil:'domcontentloaded'});
    const ops='#sd-rf-operations';
    await loc(ops+' .sd-head button').last().click();
    const menu=async name=>{await loc('[data-menu=Analysis]').click();await loc('.sd-popup').getByRole('menuitem',{name}).click();};
    await menu(/Positioning, navigation/);await tab('clocks');
    await field('clock_name').fill('RF local oscillator');await press('Apply to scenario');await r.waitFor({state:'detached'});
    await menu(/Receiver operations/);await button(ops,'Observations');
    await loc(ops+' [name=oscillator]').selectOption('clock-oven');await shot('receiver');
    await button(ops,'Run paired study');await loc(ops+' [name=inspectCase]').waitFor({timeout:50000});
    const [out]=await Promise.all([page.waitForEvent('download'),button(ops,'Study JSON')]);
    const saved=JSON.parse(await readFile(await out.path(),'utf8'));
    assert.equal(saved.settings.oscillator.name,'RF local oscillator');
    assert.ok(saved.observations.series.some(s=>s.records.some(r=>Number.isFinite(r.receiverTimeNs))));
    assert.deepEqual(errors,[]);console.log('PNT browser exercises passed.');
  }catch(e){await shot('error');console.log(errors,await loc('#st-status,#sd-pnt .sd-notice').allInnerTexts());throw e;}
}finally{await browser?.close();await app.close();}
