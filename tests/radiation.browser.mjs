// Local radiation design study, device effects, exports and Workbench.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir,readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { unzipSync, strFromU8 } from 'three/addons/libs/fflate.module.js';
import { start } from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));
const app = await start({ port: 0, offline: true, host: '127.0.0.1',preloadCatalog:false });
let browser;
try {
  const errors=[];
  let context,page;
  async function openBrowser(storageState){
    browser = await chromium.launch({ executablePath, args: process.platform === 'win32' ? ['--enable-gpu','--use-angle=d3d11','--js-flags=--optimize-for-size'] : [] });
    context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce',serviceWorkers:'block',storageState });
    context.on('weberror', event => errors.push(event.error().message));
    context.on('console', entry => {
      if (entry.type() === 'error' && !entry.text().startsWith('Failed to load resource')) errors.push(entry.text().slice(0, 500));
    });
    // The synthetic catalog has its own version. Never mix in a server revision.
    await context.route('**/api/updates', route => route.fulfill({ status: 204 }));

    await context.route('**/api/catalog', route => route.fulfill({ json: {
      elements: [['25544', 'ISS (TEST)', Date.now(), 15.5, 0.0001, 51.6, 50, 0, 70, 0, 0, 0]],
      objects: {}, owners: {}, sources: [], offline: true, version: 1,
    } }));
    await context.route('**/api/config', route => route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
    context.setDefaultTimeout(18000);
    page=await context.newPage();
  }
  await openBrowser();
  const loc=s=>page.locator(s);
  const button=(parent,name)=>loc(parent).getByRole('button',{name,exact:true}).click();
  const path=process.env.ORBITAL_TEST_OUTPUT||'output/Radiation-pedigree';await mkdir(path,{recursive:true});
  const shot=async name=>{await page.waitForTimeout(220);await page.screenshot({path:join(path,name+'.jpg'),quality:94});};
  const host='#sd-radiation',press=name=>button(host,name),field=k=>r.locator('[name="'+k+'"]');
  let r=loc(host);
  async function reopen(url){
    // Do not overlap GPU allocations from consecutive Earth scenes.
    const saved=await context.storageState({indexedDB:true});
    await browser.close();
    await openBrowser(saved);
    r=loc(host);
    await page.goto(url,{waitUntil:'domcontentloaded'});
  }
  const tab=k=>r.locator('[data-tab="'+k+'"]').click();
  async function solved(){
    await r.locator('.rd-summary,.sd-notice.sd-warning').first().waitFor();
    if(!await r.locator('.rd-summary').count())throw Error(await r.locator('.sd-notice').innerText());
  }
  try{
    await page.goto(app.url+'/?studio=radiation&earthMemory=compact',{waitUntil:'domcontentloaded'});
    await r.waitFor();await shot('inputs');
    await tab('methods');await shot('methods');await tab('mission');
    assert.equal(await r.locator('.rd-fleet input:checked').count(),6);
    const [zip]=await Promise.all([page.waitForEvent('download'),press('Prepare IRENE files')]);
    const entries=unzipSync(await readFile(await zip.path()));
    const name=Object.keys(entries).find(n=>n.endsWith('.orbit.txt'));
    const positions=strFromU8(entries[name]).trim().split('\r\n').slice(1);
    assert.equal(positions.length,1441);
    const outputs=['AE9','AP9'].map(model=>{
      // Synthetic Full files check pairing only. They do not come from AFRL.
      const stem=name.replace('.orbit.txt','.'+model);
      const deck=strFromU8(entries[stem+'.input.txt']);
      assert.ok(deck.includes('OrbitFile: '+name));
      const output=stem+'.output_mean_fluenceFull.txt';
      const rows=['# Irene Model output file: '+output,'# Irene Software Version: 1.58.001',
        '# Model type: '+model,'# Flux type: 1PtDiff','# Flux direction: Omnidirectional',
        '# Energy levels (MeV): 0.1 1 10','# Time format: Modified Julian Date',
        '# Coordinate system: GEO Cartesian in km','# Data Delimiter: comma',
        '# datetime(MJD),posx(km),posy(km),posz(km),fluence,fluence,fluence(#/cm^2/MeV)',
        positions.at(-1)+',1e9,1e8,1e7'];
      return {name:output,mimeType:'text/plain',buffer:Buffer.from(rows.join('\r\n'))};
    });
    assert.match(strFromU8(entries['README.txt']),/CmdLineIrene/);
    const t=performance.now();await press('Run + half-step');await solved();
    console.log('Seven orbits with refinement in',Math.round(performance.now()-t),'ms',await r.locator('.rd-summary').innerText());
    await shot('depth');
    await r.getByLabel('Components',{exact:true}).check();
    assert.match(await r.locator('.rd-legend').innerText(),/Brems/);
    assert.equal(await field('case').locator('option').count(),7);
    await field('output').selectOption('trades');
    assert.equal(await r.locator('.rd-scroll:visible tbody tr').count(),7);await shot('orbits');
    await press('Export…');
    const [download]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
    const csv=await readFile(await download.path(),'utf8');
    assert.match(csv,/Transfer ellipse/);assert.match(csv,/TID/);
    if(await loc('#se-close').isVisible())await loc('#se-close').click();
    await field('output').selectOption('matrix');
    assert.equal(await r.locator('.rd-scroll:visible tbody tr').count(),40);
    const second=(await field('case').locator('option').nth(1).textContent()).split(' · ').slice(0,2).join(' · ');
    await r.locator('.rd-scroll:visible tbody').getByRole('button',{name:second,exact:true}).first().click();
    assert.equal(await field('case').inputValue(),'1');
    assert.equal(await field('output').inputValue(),'shield');
    await field('case').selectOption('0');
    await field('output').selectOption('map');
    await r.locator('canvas').waitFor();await shot('ground');
    for(const [key,label] of [['proton','Protons'],['electron','Electrons'],['brems','Bremsstrahlung'],['total','Total trapped']]){
      await field('mapRate').selectOption(key);
      await r.getByRole('img',{name:label+' dose rate along the spacecraft ground track'}).waitFor();
    }
    await field('output').selectOption('rate');await shot('history');
    const before=await loc('#st-time').inputValue();await press('Go to peak');
    assert.notEqual(await loc('#st-time').inputValue(),before);
    await field('output').selectOption('effects');await shot('effects');
    await tab('mission');await press('Clear');await field('model').selectOption('both');
    await tab('shield');await field('sectors').fill('1,30\n5,70');await field('reference').fill('2,5\n3,4');
    await tab('parts');await field('protonCrossSection').fill('1,0\n10,1e-10\n400,2e-10');
    await tab('spectra');await field('solar').selectOption('king');
    await press('Run study');await solved();
    assert.equal(await field('case').locator('option').count(),2);
    await field('output').selectOption('sectors');assert.match(await r.locator('table:visible').innerText(),/Weighted/);
    await field('output').selectOption('reference');assert.equal(await r.locator('.rd-scroll:visible tbody tr').count(),2);
    await field('output').selectOption('spectrum');await shot('spectrum');
    await page.setViewportSize({width:390,height:844});await shot('phone');
    await page.setViewportSize({width:1366,height:768});
    await press('Apply settings');
    await r.locator('[data-tab=mission][aria-pressed=true]').waitFor();
    assert.equal(await field('model').inputValue(),'both');
    await tab('shield');assert.match(await field('sectors').inputValue(),/5,70/);
    await press('Run study');await solved();
    await press('Publish history');await loc('#st-plot .sd-legend span').filter({hasText:'Belt dose rate'}).first().waitFor();await shot('published');
    await loc('[data-menu=Analysis]').click();await loc('.sd-popup').getByRole('menuitem',{name:/Radiation environment/}).click();
    await field('model').selectOption('import');await tab('spectra');
    const fixture='.orbital-cache/radiation/Run1.AE9.CLoutput_mc_fluence_agg_pctile_95.txt';
    if(existsSync(fixture)){
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),r.locator('#rad-electron').locator('..').locator('button').click()]);
      await chooser.setFiles(fixture);await r.locator('.sd-notice').filter({hasText:/Loaded/}).waitFor();
      assert.match(await field('source').inputValue(),/AE9/i);
    }else{
      await field('electron').fill('0.1,1e10\n1,1e9\n5,1e4');await field('source').fill('Synthetic');
    }
    await field('proton').fill('1,3e8\n10,1e7\n100,1e3');await press('Run study');await solved();
    assert.match(await r.locator('.rd-context').innerText(),/Integrated mission/);
    await tab('spectra');
    const prior=await field('source').inputValue();
    const changed=positions.at(-1).split(',');changed[1]=String(Number(changed[1])+1);
    const [bad]=await Promise.all([page.waitForEvent('filechooser'),press('Load AE9 + AP9 pair…')]);
    await bad.setFiles(outputs.map(f=>({...f,buffer:Buffer.from(f.buffer.toString().replace(positions.at(-1),changed.join(',')))})));
    await r.locator('.sd-notice').filter({hasText:/Trajectory mismatch/}).waitFor();
    assert.equal(await field('source').inputValue(),prior);await shot('altered-trajectory');
    const [pair]=await Promise.all([page.waitForEvent('filechooser'),press('Load AE9 + AP9 pair…')]);
    await pair.setFiles(outputs);
    await r.locator('.sd-notice').filter({hasText:/Loaded matched/}).waitFor();
    assert.match(await field('source').inputValue(),/AE9.*AP9/);
    assert.equal(await field('life').inputValue(),String(Number((1/365.25).toPrecision(12))));
    await r.getByText('Compare independent incident spectra',{exact:true}).click();
    await field('spectrumReferenceSource').fill('Synthetic mission check');
    await field('electronReference').fill('0.1,1e9\n1,1e8\n10,1e7');
    await press('Run study');await solved();await shot('paired');
    await press('Compare spectra');assert.equal(await field('output').inputValue(),'environment');
    assert.equal(await r.locator('.rd-scroll:visible tbody tr').count(),3);
    await r.locator('summary').filter({hasText:'Environment & shielding'}).click();
    await r.getByText(/Trajectory fingerprint matched · 1 position/).waitFor();await shot('pedigree');
    await r.locator('summary').filter({hasText:'Environment & shielding'}).click();
    await shot('incident-comparison');
    await tab('shield');await field('depth').fill('4.42');await loc('#st-recovery').filter({hasText:'Draft saved'}).waitFor();
    // Release the old WebGL scene before the next page loads. Recovery must
    // work from saved browser data without the original document or worker.
    await reopen(page.url());await loc('#st-drafts').click();
    await loc('.sr-continue').filter({hasText:/Radiation ·/}).first().click();
    assert.equal(await field('depth').inputValue(),'4.42');assert.equal(await field('model').inputValue(),'import');
    await tab('spectra');assert.equal(await field('electron').isEditable(),false);
    await press('Detach pair');assert.equal(await field('electron').isEditable(),true);
    await tab('mission');await field('model').selectOption('min');
    await field('step').fill('0.01');await press('Run study');await press('Stop');
    assert.match(await r.locator('.sd-notice').innerText(),/Stopped/);
    // A pinned catalog spacecraft exercises the actual browser WASM route.
    const {createScenario,exportScenario}=await import('../public/scenarios.mjs');
    const start=Date.UTC(2026,11,16);
    const example=createScenario({name:'Catalog replay',records:[['25544','ISS test',start,15.5,.0001,51.6,50,0,70,0,0,0]],
      selectedId:'25544',start,end:start+86400000,workspace:{}});
    await reopen(app.url+'/?mode=analysis&earthMemory=compact');
    const [dialog]=await Promise.all([page.waitForEvent('filechooser'),loc('#st-import').click()]);
    await dialog.setFiles({name:'catalog.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(example,{includePrivate:true}))});
    await loc('#st-list [data-key="sat:25544"]').click();await loc('#sd-radiation-open').click();
    await field('engine').selectOption('wasm');await press('Run study');await solved();
    assert.match(await r.locator('.rd-context').innerText(),/WASM SGP4/);
    const wasm=await r.locator('.rd-summary').innerText();
    await tab('mission');await field('engine').selectOption('js');await press('Run study');await solved();
    assert.equal(await r.locator('.rd-summary').innerText(),wasm);
    console.log('Catalog SGP4 JS and WASM UI summaries agree.');
    // Build and evaluate the nominal 150-day SMAP example through the UI.
    const {polarReference}=await import('../examples/radiation-trades.mjs');
    const study=polarReference(),polar=study.records[0];
    await reopen(app.url+'/?mode=analysis&earthMemory=compact');
    const [importStudy]=await Promise.all([page.waitForEvent('filechooser'),loc('#st-import').click()]);
    await importStudy.setFiles({name:'polar.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(study,{includePrivate:true}))});
    await loc('#st-list [data-key="sat:'+polar[0]+'"]').click();await loc('#sd-radiation-open').click();
    await field('step').fill('120');await tab('shield');
    await field('referenceGeometry').selectOption('half');await field('referenceDays').fill('150');
    await field('referenceUnit').selectOption('mil');await field('reference').fill('100,0.42');
    await shot('ref-input');await press('Run study');await solved();
    await field('output').selectOption('reference');
    assert.match(await r.locator('.rd-check').innerText(),/-3.681%/);
    assert.match(await r.locator('.rd-summary').innerText(),/0.8091/);await shot('reference');
    await tab('mission');await field('duration').fill('86400');await press('Run study');await solved();
    assert.equal(await field('output').inputValue(),'reference');
    assert.match(await r.locator('.rd-check').innerText(),/withheld/);
    assert.equal(await r.locator('.rd-scroll:visible tbody tr td').nth(3).innerText(),'—');
    await shot('mismatch');
    console.log('ZIP and synthetic paired reimport, 150-day published 2π comparison, independent 4π design and duration mismatch passed.');
    assert.deepEqual(errors,[]);
    console.log('Orbit trades, effects, sectors, solar, timeline seek, CSV, publication, external fluence, recovery and cancellation passed.');
  }catch(e){await shot('error');console.log(errors,await loc('#st-status,#sd-radiation .sd-notice').allInnerTexts());throw e;}
}finally{await browser?.close();await app.close();}
