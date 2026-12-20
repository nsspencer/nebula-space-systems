// End-to-end fleet benchmark with designed orbits and an offline test server.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { largeFleet, fleetSize } from './fleet-fixture.mjs';
import { exportScenario } from '../public/scenarios.mjs';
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
  await page.route('**/api/catalog', route => route.fulfill({ json: {elements:[],objects:{},owners:{},sources:[],offline:true,version:1} }));
  await page.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  page.setDefaultTimeout(45000);
  const loc=s=>page.locator(s);
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  const tree=loc('#st-tree'),host=loc('#st-list'),field=loc('#st-find');
  const report={fleetSize};
  const folder='.orbital-cache/fleet-browser';
  await mkdir(folder,{recursive:true});
  try {
    const project=largeFleet();
    const buffer=Buffer.from(exportScenario(project,{includePrivate:true}));
    const rows=host.locator('[data-key^="sat:"]');
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),loc('#st-import').click()]);
    const startTime=performance.now();
    await chooser.setFiles({name:'fleet.json',mimeType:'application/json',buffer});
    await rows.first().waitFor();
    report.openMs=Math.round(performance.now()-startTime);
    report.initialRows=await rows.count();
    report.domNodes=await page.locator('*').count();
    console.log('Imported',report);
    // Isolate synchronous input, layout and next repaint from browser-driver overhead.
    const filter=async term=>field.evaluate(async (input,term)=>{
      const t=performance.now();
      input.value=term;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      const after=performance.now(),scrollHeight=document.getElementById('st-list').scrollHeight;
      const layout=performance.now();
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      return {term,syncMs:Math.round(after-t),layoutMs:Math.round(layout-t),paintMs:Math.round(performance.now()-t),scrollHeight};
    },term);
    await page.waitForTimeout(1200);
    report.filters=[];
    for(const query of ['shell 3','shell 3 plane 18','spacecraft','shell 5','3901004479','']){
      const sample=await filter(query);report.filters.push(sample);
      console.log('Search',sample);
    }
    await loc('#st-rate').selectOption('360');await loc('#st-play').click();
    await page.waitForTimeout(600);
    report.animation=await page.evaluate(async()=>{
      const t=performance.now(),dt=[];
      let last=t;
      const time=document.getElementById('st-time');
      const epoch=Number(time.value);
      while(last-t<2500){
        await new Promise(requestAnimationFrame);
        const now=performance.now();dt.push(now-last);last=now;
      }
      dt.sort((a,b)=>a-b);
      return {fps:+(1000*dt.length/(last-t)).toFixed(1),p50Ms:Math.round(dt[Math.floor(.50*dt.length)]),
        p95Ms:Math.round(dt[Math.floor(.95*dt.length)]),simulatedSeconds:Math.round((Number(time.value)-epoch)/1000)};
    });
    await loc('#st-play').click();
    console.log('Animation',report.animation);
    assert(report.animation.simulatedSeconds>0);
    await page.screenshot({path:join(folder,'desktop.jpg'),quality:93});
    assert(report.initialRows>0&&report.initialRows<100,'Tree should mount a bounded window of spacecraft rows.');
    const tool=name=>button('#st-tree',name);
    const count=loc('.ob-selection [role=status]');
    const focused=()=>page.evaluate(()=>document.activeElement?.dataset.key);
    const id=i=>'sat:'+project.records.at(i)[0];
    const item=i=>host.locator('[data-key="'+id(i)+'"]');
    const title=loc('#st-tree strong').first();
    // Verify that the compound search does not mistake a plane or slot
    // number for a shell number. A specific result uses the native tree.
    await field.fill('shell 3 plane 18');
    assert.equal(await rows.count(),20);
    await field.fill('shell 3');
    assert.match(await count.innerText(),/^720 matches/);
    await tool('All shown');assert.equal(await title.innerText(),'720 selected');
    await tool('Clear');await tool('Done');
    await field.fill('spacecraft');
    assert.match(await count.innerText(),/^4480 matches/);
    await field.press('ArrowDown');assert.equal(await focused(),id(0));
    const clickMs=async locator=>locator.evaluate(async b=>{
      const start=performance.now();b.click();const syncMs=performance.now()-start;
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      return {syncMs:Math.round(syncMs),paintMs:Math.round(performance.now()-start)};
    });
    report.select=await clickMs(item(0));
    await page.keyboard.press('End');assert.equal(await focused(),id(-1));
    await item(-1).click({modifiers:['Shift']});
    assert.equal(await title.innerText(),fleetSize+' selected');
    await item(-1).click({modifiers:['Control']});
    assert.equal(await title.innerText(),(fleetSize-1)+' selected');
    await page.keyboard.press('Home');
    assert(await host.locator('.ob-folder:focus').count());
    await page.keyboard.press('ArrowDown');
    assert.equal(await focused(),id(0));
    assert.equal(await item(0).getAttribute('aria-pressed'),'true');
    await tool('Clear');
    await tool('Collapse all folders');assert.equal(await rows.count(),0);
    await tool('Expand all folders');
    await rows.first().waitFor();
    report.scroll=await host.evaluate(async list=>{
      const start=performance.now();let maxRows=0;
      for(let i=0;i<40;i++){
        list.scrollTop=i*(list.scrollHeight-list.clientHeight)/39;
        await new Promise(requestAnimationFrame);
        maxRows=Math.max(maxRows,list.querySelectorAll('[data-key]').length);
      }
      return {maxRows,elapsedMs:Math.round(performance.now()-start)};
    });
    assert(report.scroll.maxRows<100);
    await item(-1).waitFor();
    await item(-1).click();
    report.access=await clickMs(loc('#sd-open-access'));
    const from=loc('#sd-access [name=from]');
    assert.equal(await from.inputValue(),id(-1));
    assert.equal(await from.locator('option').count(),fleetSize);
    if(await from.evaluate(s=>getComputedStyle(s).appearance==='base-select')){
      await from.click();
      await page.screenshot({path:join(folder,'access-picker.jpg'),quality:93});
      await page.keyboard.press('Escape');
      await from.waitFor();
    }
    await button('#sd-access','Search choices for To');
    const choices=loc('.st-choices input');
    await choices.fill('shell 5 plane 8 unit 32');
    assert.equal(await loc('.st-choice-list button').count(),0);
    await choices.fill('shell 5 plane 8 unit 31');
    assert.equal(await loc('.st-choice-list button').count(),1);
    await choices.press('Enter');
    await loc('.st-choices').waitFor({state:'detached'});
    assert.equal(await loc('#sd-access [name=to]').inputValue(),id(-2));
    await button('#sd-access','Search choices for From');
    await choices.fill(id(-2));await choices.press('Enter');
    await loc('.st-choices').waitFor({state:'detached'});
    assert.equal(await loc('#sd-access [name=from]').inputValue(),id(-2));
    assert.notEqual(await loc('#sd-access [name=to]').inputValue(),id(-2));
    await page.keyboard.press('Escape');
    report.reports=await clickMs(loc('#st-manager'));
    await loc('#sd-reports [name=owner]').waitFor();
    assert.equal(await loc('#sd-reports [name=owner]').inputValue(),id(-1));
    await page.screenshot({path:join(folder,'reports.jpg'),quality:93});
    await button('#sd-reports','Search choices for Relative to');
    await choices.fill(id(-1));assert.equal(await loc('.st-choice-list button').count(),0);
    await choices.fill(id(-2));await choices.press('Enter');
    await loc('.st-choices').waitFor({state:'detached'});
    assert.equal(await loc('#sd-reports [name=partner]').inputValue(),id(-2));
    await button('#sd-reports','Search choices for Object');
    await choices.fill(id(-2));await choices.press('Enter');
    await loc('.st-choices').waitFor({state:'detached'});
    assert.equal(await loc('#sd-reports [name=owner]').inputValue(),id(-2));
    assert.equal(await loc('#sd-reports [name=partner]').inputValue(),'');
    await page.keyboard.press('Escape');
    console.log('Interactions',report.select,report.scroll,report.access,report.reports);
    await page.keyboard.press('Control+k');
    const term=loc('#sd-palette [name=term]');
    await term.fill(project.records[2048][0]);await term.press('Enter');
    await item(2048).waitFor();
    assert.equal(await item(2048).getAttribute('aria-pressed'),'true');
    await field.fill('shell 2');await tool('By type');await tool('Sort objects by name');
    await field.press('ArrowDown');await page.keyboard.press('End');
    assert.equal(await focused(),id(3167));
    await page.setViewportSize({width:390,height:844});
    if(!await tree.isVisible())await loc('#st-tree-toggle').click();
    await field.fill('spacecraft');
    await tool('Select');
    await item(0).click();
    await host.evaluate(list=>list.scrollTop=list.scrollHeight);
    await item(-1).click();
    assert.equal(await title.innerText(),'3 selected');
    await page.screenshot({path:join(folder,'phone.jpg'),quality:93});
    await writeFile(join(folder,'timings.json'),JSON.stringify(report,null,2)+'\n');
    assert.deepEqual(errors,[]);
  }catch(err){
    console.error(errors,await loc('#st-launch-status,#st-status').allInnerTexts());
    await page.screenshot({path:join(folder,'error.jpg')});throw err;
  }
}finally{await browser?.close();await app.close();}
