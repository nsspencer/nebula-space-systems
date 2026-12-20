// Studio navigation and retained drafts. Synthetic objects and no network feeds.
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
  page.setDefaultTimeout(11000);
  const loc=s=>page.locator(s);
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  await mkdir('.orbital-cache/engineering',{recursive:true});
  const shot=async name=>{await page.waitForTimeout(300);await page.screenshot({path:'.orbital-cache/engineering/studio-navigation-'+name+'.jpg',quality:92});};
  const go=async(url='?studio=aurora')=>page.goto(app.url+'/'+url,{waitUntil:'domcontentloaded'});
  const menu=async name=>loc('[data-menu="'+name+'"]').click();
  const esc=async()=>page.keyboard.press('Escape');
  const command=async(name)=>loc('.sd-popup').getByRole('menuitem',{name}).click();
  const resize=(width,height)=>page.setViewportSize({width,height});
  try {

    await go('?mode=analysis');
    await loc('#st-create').waitFor({timeout:45000});
    assert(await loc('#st-create button[type=submit]').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
    await shot('start');
    await loc('.st-open input[type=search]:visible').fill('coverage constellation');
    assert.equal(await loc('.st-examples button:visible').count(),1);
    await loc('#st-demo').click();
    await loc('#st-plot .st-traces canvas').first().waitFor({timeout:45000});
    await shot('desktop');
    const active=loc('.sd-popup:not([hidden])');
    await menu('File');await page.keyboard.press('ArrowRight');
    assert.match(await active.getAttribute('aria-label'),/^Edit/);
    await page.keyboard.press('End');
    assert(await active.locator('button:enabled').last().evaluate(el=>el===document.activeElement));
    await esc();
    const divider=loc('.sd-grip.left');
    await divider.focus();
    const width=Number(await divider.getAttribute('aria-valuenow'));
    await divider.press('ArrowLeft');
    assert.equal(Number(await divider.getAttribute('aria-valuenow')),width+10);
    await divider.press('ArrowRight');
    await loc('[data-key="sat:3000000010"]').click();
    await menu('Analysis');await shot('analysis');await esc();
    await loc('#st-analysis').click();
    await loc('[name=operationType]').selectOption('vector');
    const findOp=loc('[name=operationSearch]');
    await findOp.fill('range rate');
    assert.equal(await loc('.st-operations button').count(),0);
    await loc('[name=operationType]').selectOption('scalar');
    assert(await loc('.st-operations button').count()>0);
    await findOp.press('Enter');
    await loc('#cb-steps [data-active=true]').waitFor();
    await esc();
    await button('#calc-builder','Discard');
    await loc('#st-manager').click();
    const title=loc('#sd-reports [name=title]');
    await title.fill('Draft to keep');
    await loc('#st-manager').click();
    assert.equal(await title.inputValue(),'Draft to keep');
    const minimize=loc('#sd-reports [aria-label^=Minimize]');
    await minimize.click();await menu('Window');
    await command(/Reports & Graphs.*Minimized/);
    assert.equal(await title.inputValue(),'Draft to keep');
    await minimize.click();
    const palette=async()=>{await page.keyboard.press('Control+k');await loc('#sd-palette [name=term]').waitFor();};
    const term=loc('#sd-palette [name=term]');
    await palette();await button('.sg-scopes','Open tools');
    await term.press('Enter');
    assert.equal(await title.inputValue(),'Draft to keep');
    await loc('#sd-reports [aria-label^=Close]').first().click();
    await palette();await button('.sg-scopes','Calculations');
    await term.press('PageDown');assert.match(await loc('.sg-page').innerText(),/Page 2/);
    await term.fill('range rate');
    assert.match(await loc('.sg-command [aria-current=true]').innerText(),/Range rate/i);
    await shot('find');
    await term.fill('');await button('.sg-scopes','Commands');await term.fill('access');
    await loc('.sg-pin[aria-label*="Access"]').first().click();
    const pinned=loc('#st-shortcuts [data-command=access]');
    assert.equal(await pinned.count(),1);await esc();
    await loc('#st-custom').click();
    await loc('#sd-customize [name=density]').selectOption('compact');
    await palette();await button('.sg-scopes','Commands');await term.fill('access');
    const pin=loc('.sg-pin[aria-label*="Access"]').first();
    await pin.click();
    assert.equal(await loc('#sd-customize [aria-label*="Move earlier"][aria-label*="Access"]').count(),0);
    await pin.click();await esc();
    await loc('#sd-customize [aria-label*="Move earlier"][aria-label*="Access"]').click();
    const order=()=>loc('#st-shortcuts button:visible').evaluateAll(rows=>rows.map(b=>b.dataset.command));
    assert.equal((await order()).at(-2),'access');
    await shot('customize');await button('#sd-customize','Done');
    await resize(390,844);await page.reload({waitUntil:'domcontentloaded'});
    await loc('#st-create').waitFor({timeout:45000});
    await button('.st-jump','Open & examples');
    assert(await loc('#st-demo').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
    await loc('#st-demo').click();await resize(1366,768);
    await loc('#st-plot .st-traces canvas').first().waitFor({timeout:45000});
    assert.equal((await order()).at(-2),'access');
    assert(await loc('#studio.sd-compact').count());
    await resize(390,844);await shot('phone');
    await loc('.sd-menu-flip').click();
    await menu('Window');await active.waitFor();await esc();
    await loc('#st-more').click();await command(/^Access/);
    await loc('#sd-access').waitFor();await esc();
    await loc('#st-custom').click();
    await button('#sd-customize','Restore defaults');await button('#sd-customize','Done');
    assert.equal((await order()).includes('access'),false);
    await loc('.sd-search-commands').click();await term.fill('velocity');
    await button('.sg-scopes','Calculations');await shot('phone-search');
    assert(await loc('.sg-command').count()>0);
    assert(await loc('#sd-palette .sd-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.deepEqual(errors,[]);
    console.log('Grouped menus, division resizing, calculation search, draft recovery, pinning, saved toolbar and mobile controls passed.');

  }catch(error){await shot('failure');console.log(errors,await loc('#st-status').allInnerTexts());throw error;}
}finally{await browser?.close();await app.close();}
