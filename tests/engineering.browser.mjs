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
const app = process.env.ENGINEERING_URL?{url:process.env.ENGINEERING_URL,close:async()=>{}}:await start({ port: 0, offline: true, host: '127.0.0.1' });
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
  const path='.orbital-cache/engineering/ui';await mkdir(path,{recursive:true});
  const H='#sd-engineering',r=loc(H),press=name=>button(H,name),field=k=>r.locator('[name="'+k+'"]');
  const tab=async k=>{
    const narrow=field('engineering-section');
    if(await narrow.isVisible())await narrow.selectOption(k);
    else await r.locator('[data-section="'+k+'"]').click();
  };
  const group=k=>r.locator('[data-group="'+k+'"]').click();
  const result=name=>field('engineering-result').selectOption(name);
  const shot=async name=>{await page.waitForTimeout(200);await page.screenshot({path:join(path,name+'.png')});};
  const requests=[];
  await page.route('**/*',async route=>{
    if(!['GET','HEAD'].includes(route.request().method())){requests.push(route.request().method());return route.abort();}
    return route.fallback();
  });
  const solve=async()=>{
    await press('Run mission');
    await r.locator('.en-cards,.sd-warning').first().waitFor({timeout:20000});
    if(await r.locator('.sd-warning').count())throw Error(await r.locator('.sd-notice').innerText());
  };
  try{
    await page.goto(app.url+'/?studio=integrated',{waitUntil:'domcontentloaded'});
    await r.waitFor();await shot('mission');
    await press('Run mission');await press('Checkpoint');
    await r.locator('.sd-notice').filter({hasText:'Checkpoint saved'}).waitFor();
    await press('Resume');await r.locator('.en-cards').waitFor();
    console.log('Baseline',await r.locator('.en-cards').innerText());
    await shot('overview');assert.match(await r.locator('.en-cards').innerText(),/40 \/ 52/);
    await r.getByRole('button',{name:/Mount margin/}).click();
    assert.equal(await field('engineering-result').inputValue(),'Fit · Components');
    await result('Overview');await press('Freeze baseline');
    const readDownload=async name=>{
      const [f]=await Promise.all([page.waitForEvent('download'),press(name)]);
      return readFile(await f.path());
    };
    const safe=JSON.parse(await readDownload('Counts only'));assert.equal(safe.redacted,true);assert.equal(safe.inputs,undefined);
    const full=JSON.parse(await readDownload('Full review'));assert.equal(full.review.requirements.length,8);
    const campaign=JSON.parse(await readFile('validation/engineering-independent.json','utf8'));
    assert.equal(full.review.manifest.inputSha256,campaign.casesChecked[0].inputSha256);
    await press('Compare designs');
    const alternative=r.getByRole('button',{name:'Combined redesign',exact:true});
    await alternative.waitFor({timeout:65000});
    assert.match(await r.innerText(),/Budget Failures/i);
    assert.doesNotMatch(await r.innerText(),/Low %/);
    await shot('original-comparison');await alternative.click();
    await solve();await shot('redesign');
    const revised=JSON.parse(await readDownload('Full review'));
    assert.equal(revised.review.manifest.inputSha256,campaign.casesChecked.find(x=>x.case==='Combined redesign').inputSha256);
    assert.match(await r.locator('.en-cards').innerText(),/50 \/ 52/);
    await result('Changes');assert.match(await r.innerText(),/throughputMBps/);
    await tab('mission');await press('Restore baseline settings');await solve();
    assert.equal(JSON.parse(await readDownload('Full review')).review.manifest.inputSha256,full.review.manifest.inputSha256);
    await tab('mission');await tab('results');
    await result('Geometry');await r.locator('.en-geometry svg').first().waitFor();
    await r.locator('.en-geometry svg').first().scrollIntoViewIfNeeded();await shot('geometry');
    await result('Verification');await shot('verification');
    await result('Products');
    const [file]=await Promise.all([page.waitForEvent('download'),(async()=>{await press('Export…');await loc('#se-download').click();})()]);
    const csv=await readFile(await file.path(),'utf8');assert.match(csv,/Sable/);await page.keyboard.press('Escape');
    await result('RF bench');await shot('lab');assert.match((await readDownload('SigMF archive')).subarray(0,40).toString(),/bench-[a-f0-9]+\.sigmf-meta/);
    for(const k of ['Procedure checks','Navigation filter','Position estimate','Position trials','I/Q samples','Class matrix','Encounters','Schedule','Fit · Deployment','Budgets','Lifecycle','Manifest']){
      await result(k);assert.ok(await r.locator('tbody tr').count(),k);
    }
    await tab('vehicle');await shot('components');await group('vehicle.thermalLinks');
    await tab('qualification');await group('qualification.mechanics');await field('qualification.mechanics.panelLaunchDeg').fill('90');
    await tab('ops');await group('operations.instrument');await field('operations.instrument.angularLimitDeg').fill('75');
    await tab('payload');await group('signals.navigation');await field('signals.navigation.layout').selectOption('dual');
    await group('signals.classifier');await shot('classifier');
    const cal=await readDownload('Example CSV');
    const [fc]=await Promise.all([page.waitForEvent('filechooser'),press('Load calibration CSV…')]);
    await fc.setFiles({name:'calibration.csv',mimeType:'text/csv',buffer:cal});
    await r.getByText(/Loaded ·/).waitFor();await press('Clear calibration');
    await tab('avionics');await group('avionics.reference');await shot('avionics');
    await tab('review');await shot('requirements');await tab('life');await group('program.lunar');await field('program.lunar.enabled').check();
    await solve();console.log('Revision',await r.locator('.en-cards').innerText());
    await result('Changes');assert.match(await r.innerText(),/angularLimitDeg/);
    await tab('fleet');await field('fleet.settings.enabled').check();await solve();
    await result('Fleet · Members');assert.equal(await r.locator('tbody tr').count(),2);await shot('fleet');
    await tab('fleet');await field('fleet.settings.enabled').uncheck();
    await tab('trade');await group('study.uncertainties');await shot('trades');
    await press('Compare designs');await r.locator('tbody tr,.sd-warning').first().waitFor({timeout:65000});
    await shot('comparison');assert.ok(await r.locator('tbody tr').count()>=8,await r.innerText());
    await page.setViewportSize({width:390,height:844});await shot('mobile');await tab('mission');await shot('mobile-mission');
    await page.setViewportSize({width:1366,height:768});await press('Apply to scenario');
    await r.waitFor({state:'detached'});await loc('#sd-engineering-open').click();
    await tab('ops');await group('operations.instrument');assert.equal(await field('operations.instrument.angularLimitDeg').inputValue(),'75');
    await solve();
    await press('Publish to Workbench');await r.waitFor({state:'detached'});
    await page.goto(app.url+'/?studio=integrated',{waitUntil:'domcontentloaded'});
    await r.waitFor();await solve();await press('Insert achieved orbit');await r.waitFor({state:'detached'});
    await page.locator('#studio').getByText(/Meridian 01 · Achieved/).first().waitFor();
    await page.goto(app.url+'/?studio=meridian-flight',{waitUntil:'domcontentloaded'});
    await r.waitFor();await press('Find setting…');
    await r.getByRole('searchbox',{name:'Find engineering setting'}).fill('operations.processing.ceilingPct');
    await r.locator('.en-matches button').first().click();
    assert.equal(await field('operations.processing.ceilingPct').inputValue(),'90');
    await solve();await shot('flight');
    const flight=JSON.parse(await readDownload('Full review'));
    assert.equal(flight.review.decision.status,'pass');
    assert.ok(Math.abs(flight.review.requirements.find(x=>x.id==='ATT-01').value-18.855)<.01);
    for(const k of ['Gates','Hardware margins','Failure modes','Installation','Traceability','Timing paths','Antenna response']){
      await result(k);assert.ok(await r.locator('tbody tr').count(),k);
    }
    await tab('payload');await group('signals.response');
    const data=await readDownload('Example response');
    const [rf]=await Promise.all([page.waitForEvent('filechooser'),press('Load response CSV…')]);
    await rf.setFiles({name:'response.csv',mimeType:'text/csv',buffer:data});
    await r.getByText(/Imported ·/).waitFor();await shot('response');
    await tab('mission');await group('exposure');await field('exposure.annualize').check();
    await press('Calculate dose');
    await r.getByRole('button',{name:'Apply shielded rate'}).waitFor({timeout:45000});
    await shot('dose');await press('Apply shielded rate');await solve();await result('Applied exposure');
    await tab('mission');await group('exposure');await press('Detach dose');
    await group('audit');await field('audit.steps').fill('10, 5');await press('Run resolution audit');
    await r.locator('[name="engineering-result"]').waitFor({timeout:75000});
    assert.equal(await field('engineering-result').inputValue(),'Resolution audit');
    assert.equal(await r.locator('tbody tr').count(),3);await shot('audit');
    console.log('Flight, calibration, exposure and convergence audit passed.');
    await page.goto(app.url+'/?studio=meridian-network',{waitUntil:'domcontentloaded'});
    await r.waitFor();await solve();
    assert.match(await r.locator('.en-cards').innerText(),/74 \/ 105/);await shot('network-overview');
    await press('Fleet · fail');assert.equal(await field('engineering-result').inputValue(),'Fleet · Checks');
    for(const k of ['Fleet · Members','Fleet · Slots','Fleet · Terminals','Fleet · Checks']){
      await result(k);assert.ok(await r.locator('tbody tr').count(),k);
      if(k==='Fleet · Members')await shot('network');
    }
    await tab('trade');await group('study');await field('study.parallelism').fill('2');
    await press('Compare designs');await press('Checkpoint');
    await r.locator('.sd-notice').filter({hasText:'Checkpoint saved'}).waitFor({timeout:45000});
    await press('Resume');await r.getByRole('button',{name:'Two channels',exact:true}).waitFor({timeout:95000});
    await result('Trials');assert.equal(await r.locator('tbody tr').count(),3);
    await result('Comparison');assert.match(await r.innerText(),/Fleet Delivered/i);assert.match(await r.locator('tbody').innerText(),/103\s+105/);await shot('stations');console.log('Coupled network checkpoint and resume passed.');
    // Import the published files through Studio. Disable all networking
    // after module load and before the first mission in each new window.
    if(process.env.ENGINEERING_RELEASE){
      const load=async file=>{
        await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
        const [pick]=await Promise.all([page.waitForEvent('filechooser'),loc('#st-import').click()]);
        await pick.setFiles('output/Engineering/'+file+'.json');
        await loc('#st-list [data-key="sat:3000000221"]').click();
        await loc('#sd-engineering-open').click();
        await loc(H+'[data-engineering-compute="ready"],'+H+' [data-engineering-compute="ready"]').first().waitFor({state:'attached'});
        await page.context().setOffline(true);
      };
      try{
        for(const file of ['meridian-reserved','meridian-flight','meridian-network']){
          const saved=JSON.parse(await readFile('output/Engineering/'+file+'-review.json','utf8'));
          await load(file);await solve();
          const run=JSON.parse(await readDownload('Full review'));
          assert.equal(run.review.manifest.inputSha256,saved.review.manifest.inputSha256);
          assert.equal(run.review.decision.status,saved.review.decision.status);
          assert.deepEqual(run.review.requirements.map(x=>x.status),saved.review.requirements.map(x=>x.status));
          if(file==='meridian-network'){
            await result('Fleet · Checks');assert.match(await r.innerText(),/of 54/);
            assert.equal(await r.locator('tbody tr').count(),50);await shot('network-checks');
            await press('›');assert.equal(await r.locator('tbody tr').count(),4);
            await r.getByPlaceholder('Filter rows').fill('SYS-01');
            await r.getByText('1–2 of 2').waitFor();assert.equal(await r.locator('tbody tr').count(),2);
          }
          await page.context().setOffline(false);
        }
        await load('meridian-redesign');await solve();
        assert.match(await r.locator('.en-cards').innerText(),/50 \/ 52/);
        await tab('mission');await press('Restore baseline settings');await solve();
        assert.match(await r.locator('.en-cards').innerText(),/40 \/ 52/);
        await page.context().setOffline(false);
        await load('meridian-uncertainty');await press('Compare designs');
        await r.getByRole('button',{name:'Reserved CPU',exact:true}).waitFor({timeout:200000});
        const table=await r.locator('tbody').innerText();
        assert.match(table,/84\.375/);assert.match(table,/91\.046/);assert.match(table,/71\.815/);
        await result('Trials');assert.match(await r.innerText(),/of 64/);
        await result('Comparison');await shot('uncertainty');
        console.log('Imported projects passed offline. Replayed both designs and all 64 trials.');
      }finally{await page.context().setOffline(false);}
    }
    assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);console.log('Integrated mission browser checks passed.');
  }catch(e){await shot('error');console.log(errors,await loc('#st-status,#sd-engineering .sd-notice').allInnerTexts());throw e;}
}finally{await browser?.close();await app.close();}
