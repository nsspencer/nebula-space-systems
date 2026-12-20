// Coverage definitions and trade studies, with a synthetic orbit and no network feeds.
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
  const page = await browser.newPage({ viewport: { width: 1600, height: 1060 }, reducedMotion: 'reduce' });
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
  const down=async id=>{
    const [file]=await Promise.all([page.waitForEvent('download',{timeout:8000}),click(id)]);
    return readFile(await file.path(),'utf8');
  };
  const pageFit=async id=>assert.ok(await byId(id).evaluate(n=>n.scrollWidth<=n.clientWidth+1),id+' overflowed');
  const first=key=>page.locator('#study-figures [name="'+key+'"]').first();
  const result=async()=>{
    await page.waitForFunction(()=>document.querySelector('#report-result')?.hidden===false ||
      document.querySelector('#report-busy')?.hidden && document.querySelector('#report-status')?.textContent,{},{timeout:40000});
    assert.ok(await byId('report-result').isVisible(),await byId('report-status').innerText());
    await page.waitForTimeout(260);
  };
  try{
    await open();
    await click('projects');
    await click('mission-example');
    await byId('study-name').fill('Global access');
    await click('study-copy');
    await byId('study-name').fill('Atlantic availability');
    await click('study-scope');
    await page.locator('#study-assets input').last().uncheck();
    await page.locator('#study-targets input').last().uncheck();
    await byId('study-window').uncheck();
    await byId('study-end').fill('2026-12-15T12:00:00');
    await click('study-scope');
    await byId('study-spacing').fill('15');
    await byId('study-mode').selectOption('refined');
    await byId('study-required').fill('1');
    await first('metric').selectOption('longestGapS');
    await first('statistic').selectOption('p95');
    await first('relation').selectOption('lte');
    await first('threshold').fill('21600');
    await click('study-add-figure');
    const second=key=>page.locator('#study-figures [name="'+key+'"]').last();
    await second('metric').selectOption('custom');
    await second('name').fill('Contact minutes');
    await second('statistic').selectOption('mean');
    await second('expression').fill('contactS / 60');
    await second('unit').fill('min');
    await page.locator('#study-trade-options summary').click();
    await byId('study-parameter').selectOption('propagator');
    await byId('study-values').fill('two-body, j2, j3');
    await byId('study-definitions').selectOption({index:0});
    assert.equal(await byId('study-spacing').inputValue(),'5');
    await byId('study-definitions').selectOption({index:2});
    assert.equal(await byId('study-spacing').inputValue(),'15');
    assert.match(await byId('study-scope').innerText(),/2 spacecraft · 2 targets/);
    assert.equal(await second('expression').inputValue(),'contactS / 60');
    await pageFit('mission');
    await shot('definition');
    await click('study-trade');
    await result();
    assert.equal(await page.locator('#report-trades tbody tr').count(),3);
    assert.equal(await byId('report-metric').inputValue(),'figure0');
    assert.match(await byId('report-figures').innerText(),/meet/);
    await byId('report-metric').selectOption('meets-figure0');
    assert.match(await byId('report-point').innerText(),/Met|Missed/);
    await page.locator('#report-figures button').last().click();
    assert.equal(await byId('report-metric').inputValue(),'figure1');
    assert.match(await byId('report-point').innerText(),/Contact minutes/);
    await shot('trade');
    const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#report-trades button').first().click()]);
    assert.match(await readFile(await file.path(),'utf8'),/two-body[\s\S]*j2[\s\S]*j3/);
    assert.ok(await byId('report-csv').isDisabled());
    assert.ok(await byId('report-table').isDisabled());
    assert.ok(await byId('report-trade').isDisabled());
    await click('report-consent');
    assert.match(await down('report-csv'),/Contact minutes \(min\)/);
    const table=async kind=>{
      await click('report-'+kind);
      await page.locator('#studio-export [name=format]').selectOption('json');
      const [d]=await Promise.all([page.waitForEvent('download'),click('se-download')]);
      if(process.env.ORBITAL_TEST_OUTPUT)await d.saveAs(join(process.env.ORBITAL_TEST_OUTPUT,kind+'.json'));
      const result=JSON.parse(await readFile(await d.path(),'utf8'));
      await click('se-close');
      assert.equal(result.metadata.run.state,'frozen');
      return result;
    };
    const trade=await table('trade'),figures=await table('table');
    assert.equal(trade.rows.length,3);
    assert.ok(file.suggestedFilename().includes(trade.metadata.run.revision));
    assert.notEqual(trade.metadata.run.revision,figures.metadata.run.revision);
    const full=JSON.parse(await down('report-export')).report;
    assert.deepEqual(JSON.parse(figures.metadata.run.inputs).inputs,full.inputs);
    assert.equal(full.inputs.records.length,2);
    assert.equal(full.inputs.records[0][16].propagator,'j3');
    assert.equal(full.inputs.targets.length,2);
    assert.equal(full.inputs.grid.mode,'refined');
    assert.equal(full.end-full.start,43200000);
    assert.equal(full.definition.figures[1].unit,'min');
    await page.locator('#report-trades tbody button').first().click();
    await page.waitForFunction(()=>document.querySelector('#report-title').textContent.includes('two-body'));
    await click('report-pin');
    await page.waitForFunction(()=>document.querySelector('#report-pin').textContent.includes('Pinned'));
    await page.locator('#report-trades tbody button').last().click();
    await page.waitForFunction(()=>document.querySelector('#report-title').textContent.includes('j3'));
    await byId('report-compare').selectOption({index:1});
    await page.waitForFunction(()=>document.querySelector('#report-metric').value==='deltaPct');
    await page.locator('#report-figures button').first().click();
    assert.equal(await byId('report-metric').inputValue(),'deltaFigure0');
    await page.setViewportSize({width:390,height:844});
    await pageFit('study');await shot('trade-mobile');
    await click('report-close');
    await pageFit('mission');
    await page.setViewportSize({width:1366,height:850});
    await click('mission-save');
    await byId('mission').waitFor({state:'hidden'});
    await click('projects');await click('mission-study');
    assert.equal(await byId('study-name').inputValue(),'Atlantic availability');
    assert.equal(await byId('study-values').inputValue(),'two-body, j2, j3');
    const noLocations=JSON.parse(await down('mission-export'));
    assert.equal(noLocations.project.coverageDefinitions,undefined);
    await click('mission-private');
    const saved=JSON.parse(await down('mission-export'));
    assert.equal(saved.project.coverageDefinitions.length,3);
    await click('mission-objects');
    await click('mission-design');
    await page.selectOption('[name=sourceType]','keplerian');
    await page.selectOption('[name=anomalyType]','true');
    await page.selectOption('[name=propagator]','j3');
    await page.selectOption('[name=launch]','illustrative');
    await page.waitForFunction(()=>document.querySelector('[name=site]').value);
    await page.fill('[name=vehicleName]','Research demonstrator');
    await click('vehicle-add');await click('mission-save');
    await byId('mission').waitFor({state:'hidden'});
    await click('departure');
    await page.waitForFunction(()=>document.querySelector('#globe-telemetry').textContent.includes('Illustrative'));
    await click('insertion');await click('globe-center');await click('globe-analyze');
    await byId('analysis-results').waitFor();
    assert.match(await byId('analysis-status').innerText(),/J2 \+ J3/);
    await click('analysis-close');await click('world-view');await click('globe-fly');
    await byId('orbit-back').waitFor();await click('orbit-back');
    await click('projects');
    await page.locator('#mission-records .project-item').last().getByText('Edit').click();
    await page.fill('[name=vehicleName]','Research prime');
    await click('vehicle-add');await click('mission-save');await click('insertion');
    await click('view-sky');await click('apply-location');
    await byId('orbit-view').waitFor({state:'hidden'});
    await click('open-earth');await ready();
    await click('projects');await click('mission-leave');
    await byId('mission').waitFor({state:'hidden'});
    await click('globe-find');await byId('globe-query').fill('Research prime');
    await page.waitForFunction(()=>document.querySelector('#globe-results').textContent.includes('No matching'));
    assert.deepEqual(errors,[]);
    console.log('Named definitions, figure CSV, privacy, sweeps, custom A/B map, selected spacecraft and sites, refinement, mobile, J3 design preview and ride passed.');
  }catch(error){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-900)));
    await shot('workbench-error');
    throw error;
  }
} finally {
  await browser?.close();await app.close();
}
