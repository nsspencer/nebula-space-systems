// Drafts stay separate from saved projects, including after reload.
import {largeFleet,fleetSize} from './fleet-fixture.mjs';
import {exportScenario} from '../public/scenarios.mjs';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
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
  page.setDefaultTimeout(45000);
  const loc=s=>page.locator(s);
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  await mkdir('.orbital-cache/engineering',{recursive:true});
  const shot=async name=>{await page.waitForTimeout(300);await page.screenshot({path:'.orbital-cache/engineering/fleet-draft-'+name+'.jpg',quality:92});};
  const go=async(url='?studio=aurora')=>page.goto(app.url+'/'+url,{waitUntil:'domcontentloaded'});
  try {

    const project=largeFleet();
    const buffer=Buffer.from(exportScenario(project,{includePrivate:true}));
    await go('?mode=analysis');
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),loc('#st-import').click()]);
    await picker.setFiles({name:'Meridian.json',mimeType:'application/json',buffer});
    const first=loc('#st-list [data-key^="sat:"]').first();
    await first.waitFor();await loc('#st-find').fill('spacecraft');await first.press('Control+a');
    await loc('#st-manager').click();
    await loc('#sd-reports [data-field="field:altitude"]').click();
    const tool=name=>button('#sd-reports',name);
    await tool('Compare '+fleetSize);await tool('Columns · '+fleetSize);
    const pageSelect=loc('#sd-reports [aria-label="Displayed report columns"]');
    const end=await pageSelect.locator('option').last().getAttribute('value');
    await pageSelect.selectOption(end);
    const last=loc('#sd-reports .sd-column').last().getByLabel('Column name');
    await last.fill('Final member · recovery check');
    const title=loc('#sd-reports [name=title]');
    await title.fill('Meridian heights');
    await loc('#sd-reports [name=cadence]').fill('240');
    const status=loc('#st-recovery');
    await status.filter({hasText:/Draft saved|Draft error/}).waitFor();
    assert.equal(await status.innerText(),'Draft saved',await status.getAttribute('title'));
    // Exercise pagehide while another edit is pending.
    await title.fill('Meridian heights · final edit');
    await page.reload({waitUntil:'domcontentloaded'});
    await loc('#st-drafts').click();
    const draft=loc('.sr-continue').filter({hasText:'Meridian heights'});
    await draft.waitFor();
    const before=performance.now();
    await draft.click();await title.waitFor();
    const recoveredMs=Math.round(performance.now()-before);
    assert.equal(await title.inputValue(),'Meridian heights · final edit');
    assert.equal(await loc('#sd-reports [name=cadence]').inputValue(),'240');
    await tool('Columns · '+fleetSize);await pageSelect.selectOption(end);
    assert.equal(await last.inputValue(),'Final member · recovery check');
    await shot('editor');
    await tool('Generate table');
    await loc('#st-plot table td').first().waitFor({timeout:120000});
    await shot('table');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({fleetSize,recoveredMs,bytes:buffer.length,confirmed:'Last label, edit before reload and full report generation'}));

  }catch(error){await shot('failure');console.log(errors,await loc('#st-status,#st-recovery-dialog').allInnerTexts());throw error;}
}finally{await browser?.close();await app.close();}
