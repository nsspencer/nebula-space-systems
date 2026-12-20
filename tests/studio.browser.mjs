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
  const byId = id => page.locator('#' + id);
  const click = id => byId(id).click({timeout:8000});
  const ready = async () => {
    await byId('orbit-view[data-phase="orbit"]').waitFor({timeout:40000});
    assert.deepEqual(errors, []);
  };
  const open = async () => {
    await page.goto(app.url + '/?view=earth', { waitUntil:'domcontentloaded' });
    await ready();
  };
  const shot = async name => {
    if (process.env.MISSION_SHOTS) await page.screenshot({path:'.orbital-cache/mission-'+name+'.jpg',quality:92});
  };

  try {
    await open();
    await click('studio-open');
    await byId('studio').waitFor({timeout:10000});
    await shot('studio-home');
    await click('st-demo');
    const status=()=>byId('st-status').innerText();
    const done=async(count=1)=>page.waitForFunction(n=>document.querySelectorAll('.st-traces canvas').length===n&&
      document.getElementById('st-stop').hidden,count,{timeout:15000});
    await done(4);
    await page.waitForTimeout(650);
    await shot('studio');
    assert.match(await status(),/4 computed/);
    await click('st-graph');
    assert.equal(await page.locator('#st-plot [data-node=panel-charge]').count(),1);
    await page.locator('#st-plot [data-node=panel-charge]').click();
    await page.waitForTimeout(250);
    assert.match(await byId('st-inspect').innerText(),/Battery charge/);
    await page.locator('#st-plot [data-node=survey]').click();
    await click('st-run');
    await done(4);
    assert.match(await status(),/4 reused/);
    const select=async key=>page.locator('#st-list [data-key="'+key+'"]').click({timeout:5000});
    const button=async(label,host='#st-inspect')=>page.locator(host).getByRole('button',{name:label,exact:true}).click({timeout:6000});
    await button('Events','#st-plot');
    assert.equal(await page.locator('#st-plot td button').count(),6);
    await page.locator('#st-plot td button').first().click();
    const t=await byId('st-time').inputValue();
    assert.ok(+t>Date.UTC(2026,11,15));
    await select('contact');await button('Edit');
    await page.fill('#st-form [name=mask]','12');
    await button('Apply changes');await done(4);
    assert.match(await status(),/1 computed · 3 reused/);
    await select('direction');await click('st-run');await done(3);
    await shot('studio-vector');
    await button('3D layer','#st-plot');
    await select('footprint');await click('st-run');
    await page.locator('.st-map').waitFor({timeout:17000});
    await page.locator('#st-plot select').selectOption('10');
    await button('Expand','#st-plot');
    await page.waitForTimeout(450);await shot('studio-grid');
    await click('st-new');await button('Analysis template  ↗');
    await page.selectOption('#st-form [name=op]','ric');
    await button('Create');await done(3);
    await click('st-new');await button('Analysis template  ↗');
    await page.selectOption('#st-form [name=op]','signals');
    await page.fill('#st-form [name=frequencyMHz]','437.5');
    await button('Create');await done(3);
    const readings=await page.locator('.st-traces label span').allTextContents();
    assert.match(readings[0],/ ms$/);
    assert.match(readings[1],/^[01]\.\d{9}$/);
    assert.match(readings[2],/ Hz$/);
    await button('Table','#st-plot');
    const firstSample=await page.locator('#st-plot tr').nth(1).locator('td').allTextContents();
    assert.match(firstSample[2],/^[01]\.\d{9}$/);
    assert.ok(Math.abs((+firstSample[2]-1)*437.5e6-Number(firstSample[3]))<1);
    await click('st-script');
    await button('Example');
    await click('st-execute');await done(1);
    await page.fill('#st-source','set contact {"params":{"mask":25}}\nrun survey');
    await click('st-execute');await done(4);
    await click('st-save');
    await page.waitForFunction(()=>document.getElementById('st-status').textContent.startsWith('Saved'),null,{timeout:6000});
    await click('st-close');await click('studio-open');
    await select('contact');
    assert.match(await byId('st-inspect').innerText(),/25/);
    await click('st-close');
    await page.setViewportSize({width:390,height:844});
    await click('studio-open');
    await click('st-tree-toggle');await select('survey');await click('st-run');await done(4);
    await page.waitForTimeout(400);await shot('studio-phone');
    assert.equal(await byId('studio').evaluate(n=>n.scrollWidth<=n.clientWidth),true);
    await click('st-close');
    assert.deepEqual(errors,[]);
    console.log('Studio, dependency reuse, six contacts, vector and grid layers, script, save and phone passed.');
  }catch(err){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-900)));
    await shot('studio-error');throw err;
  }
} finally {await browser?.close();await app.close();}
