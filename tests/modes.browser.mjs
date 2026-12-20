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
    page.setDefaultTimeout(8500);
    const insert=async id=>{await click('st-insert');await click(id);};
    const submit=async id=>byId(id).locator('[type=submit]').click();
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    await ready();
    await byId('st-create').waitFor();
    await shot('new-launch');
    const date='2026-12-14T16:00';
    await page.fill('#st-create [name=name]','Polar imaging');
    await page.fill('#st-create [name=epoch]',date);
    await page.fill('#st-create [name=start]','2026-12-14T15:00');
    await page.fill('#st-create [name=end]','2026-12-15T15:00');
    await submit('st-create');
    await byId('st-insert').waitFor();
    assert.equal(await page.locator('#st-list button').count(),3);
    await shot('new-empty');
    await insert('st-vehicle');
    assert.match(await page.inputValue('#mission [name=epoch]'),/2026-12-14T16:00/);
    await page.fill('#mission [name=vehicleName]','Meridian 1');
    await page.selectOption('#mission [name=propagator]','j2');
    await shot('new-vehicle');
    await click('vehicle-add');
    await byId('st-edit-vehicle').waitFor();
    await click('st-ride');
    await byId('st-end-ride').waitFor({timeout:18000});
    await ready();
    await click('st-end-ride');
    await page.locator('#orbit-view.globe-mode').waitFor();
    await ready();
    assert.equal(await page.locator('[data-key^="coverage:"]').count(),0);
    await shot('new-graphics');
    await insert('st-catalog');
    await byId('st-search').fill('25544');
    await page.locator('#st-inspect button').filter({hasText:'ISS (TEST)'}).click();
    await click('st-confirm-pin');
    await page.locator('[data-key="sat:25544"]').waitFor();
    await click('st-clone-vehicle');
    assert.equal(await page.inputValue('#mission[open] [name=sourceType]'),'omm');
    await click('vehicle-add');
    await page.waitForFunction(()=>document.querySelectorAll('#st-list [data-key^="sat:"]').length===3);
    await page.locator('#st-inspect').getByRole('button',{name:'Remove spacecraft'}).click();
    await page.locator('#sd-delete').getByRole('button',{name:'Delete',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('#st-list [data-key^="sat:"]').length===2);
    await insert('st-location');
    await click('st-pick-location');
    await page.mouse.click(683,384);
    await page.locator('#orbit-view:not(.picking)').waitFor();
    assert(await page.inputValue('#st-location-form [name=latitude]'));
    await page.fill('#st-location-form [name=label]','Station A');
    await page.fill('#st-location-form [name=latitude]','37');
    await page.fill('#st-location-form [name=longitude]','-80');
    await submit('st-location-form');
    await byId('st-edit-location').waitFor();
    await click('st-views');
    await click('st-add-map');
    await page.fill('#st-window [name=name]','Ground tracks');
    await page.locator('#st-window').getByLabel('Current cloud layer').uncheck();
    await submit('st-window');
    await page.locator('.world-map-mode').first().waitFor({state:'attached'});
    await page.waitForTimeout(350);await shot('new-map');
    await page.locator('#st-tabs [data-view=main]').click();
    await page.waitForFunction(()=>!document.getElementById('orbit-view').classList.contains('world-map-mode'));
    await click('st-views');
    await page.selectOption('#st-window [name=frame]','eci');
    await submit('st-window');
    await page.locator('#globe-eci[aria-pressed=true]').waitFor({state:'attached'});
    await click('st-module');await click('st-insert-coverage');
    await page.fill('#study-name','Network access');
    await shot('new-definition');
    await click('mission-apply');
    await byId('st-output-curve').waitFor();
    await click('st-study');
    await page.locator('#study-panel[open],#studies[open],dialog[open]').first().waitFor();
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({state:'hidden'});
    for(const kind of ['curve','map','table']) {
      await click('st-output-'+kind);
      await submit('st-output-form');
      const sel={curve:'.st-curve',map:'.st-map',table:'tbody td'}[kind];
      await page.locator('#st-plot '+sel).first().waitFor({timeout:20000});
      await page.waitForTimeout(240);
      await shot('new-'+kind);
      await page.locator('#st-list [data-key^="coverage:"]').click();
    }
    await click('st-save');
    await page.waitForFunction(()=>document.getElementById('st-status').textContent.startsWith('Saved'));
    await click('st-close');
    await byId('studio-open').waitFor();
    assert(!page.url().includes('mode=analysis'));
    assert.equal(await page.locator('.workspace-markers button').count(),0);
    await page.reload();await ready();
    await click('studio-open');
    await page.locator('.st-files button').filter({hasText:'Polar imaging'}).click();
    await byId('st-files').waitFor();
    assert.equal(await page.locator('#st-tabs [data-view]').count(),2);
    assert.equal(await page.locator('#st-list [data-key^="output:"]').count(),3);
    await click('st-files');
    assert.match(await page.inputValue('#st-dates [name=epoch]'),/2026-12-14T16:00/);
    await page.locator('#st-tabs [data-view]').last().click();
    await page.locator('.world-map-mode').first().waitFor({state:'attached'});
    await click('st-views');
    assert.equal(await page.locator('#st-window').getByLabel('Current cloud layer').isChecked(),false);
    await click('st-script');
    await byId('st-source').fill('add to-moon vector {"name":"Line to Moon","refs":{"from":"sat:25544","to":"moon"}}\nrun to-moon 120');
    await click('st-execute');
    await page.locator('.st-traces canvas').first().waitFor({timeout:15000});
    assert(await byId('world-map').isVisible());
    await page.locator('#st-list [data-key="sat:25544"]').click();
    await page.locator('#st-graphics').getByLabel('Visible').uncheck();
    await submit('st-graphics');
    await page.locator('#st-focus:disabled').waitFor();
    assert.equal(await page.locator('.workspace-markers button[aria-label="ISS (TEST)"]').count(),0);
    await click('st-results');
    await page.locator('#st-inspect button').filter({hasText:'Coverage over time'}).first().click();
    await page.locator('#st-plot .st-curve').waitFor();
    await click('st-close');await byId('studio-open').waitFor();
    await page.setViewportSize({width:390,height:844});
    await click('studio-open');
    await click('st-analysis');
    await shot('new-analysis-phone');
    await click('st-files');
    await click('st-library');
    await shot('new-saved-phone');
    await click('st-close');
    await byId('studio-open').waitFor();
    assert.deepEqual(errors,[]);
    console.log('Isolated scenario, epoch, J2, live pin, location, ECI, two views, coverage results, save and reload passed.');
  }catch(err) {
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-900)));
    await shot('new-error');throw err;
  }
} finally {await browser?.close();await app.close();}
