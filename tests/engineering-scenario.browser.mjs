// Build the audit's GEO relay from an empty project using visible controls.
import assert from 'node:assert/strict';
import {inspectStudy} from './open-study-check.mjs';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {startTrace} from './release-support.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(p=>p&&existsSync(p));
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Engineering-scenario';
await mkdir(out,{recursive:true});
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,finishTrace,page;
const errors=[],submissions=[];
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce',serviceWorkers:'block'});
  finishTrace=await startTrace(page);
  page.setDefaultTimeout(18000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    if(!['GET','HEAD'].includes(r.request().method())||r.request().url().includes('/api/studio-study')){
      submissions.push(r.request().method()+' '+new URL(r.request().url()).pathname);
      return r.abort();
    }
    return r.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:37.93,longitude:-75.47}}}));
  const shot=name=>page.screenshot({path:join(out,name+'.jpg'),quality:91});
  const click=id=>page.locator('#'+id).click();
  async function fill(parent,fields){
    for(const [key,value] of Object.entries(fields))await page.locator(parent+' [name="'+key+'"]').fill(String(value));
  }
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  await page.locator('#st-create').waitFor({timeout:45000});
  await fill('#st-create',{name:'Pacific relay',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-16T00:00'});
  await page.locator('#st-create [type=submit]').click();
  await click('st-insert');await click('st-vehicle');
  await page.locator('#mission [name=sourceType]').selectOption('circular');
  await page.locator('#mission [name=propagator]').selectOption('two-body');
  await fill('#mission',{vehicleName:'Pacific relay A',perigeeKm:35786,inclination:0,raan:0,anomaly:300});
  await click('vehicle-add');await page.locator('#st-edit-vehicle').waitFor();
  await click('st-insert');await click('st-location');
  await fill('#st-location-form',{label:'Honolulu',latitude:21.31,longitude:-157.86});
  await page.locator('#st-location-form [type=submit]').click();await page.locator('#st-edit-location').waitFor();
  await page.locator('#st-list [data-key^="sat:"]').first().click();
  await click('sd-engineering-open');
  const tool=page.locator('#sd-engineering');
  const press=name=>tool.getByRole('button',{name,exact:true}).click();
  const field=name=>tool.locator('[name="'+name+'"]');
  const tab=name=>tool.locator('[data-section="'+name+'"]').click();
  const group=name=>tool.locator('[data-group="'+name+'"]').click();
  const summary=()=>tool.locator('.en-source').innerText();
  const download=async name=>{
    const [file]=await Promise.all([page.waitForEvent('download'),press(name)]);
    return JSON.parse(await readFile(await file.path(),'utf8'));
  };
  await tool.waitFor();
  const span=field('operations.timing.durationS');
  assert.equal(await span.inputValue(),'86400');
  assert.match(await tool.locator('.en-trail').innerText(),/Pacific relay A/);
  assert.match(await summary(),/hardware required.*24 h.*0 stations.*0 requirements/);
  assert.match(await field('assign-stations').innerText(),/Honolulu/);
  await press('Run mission');
  await tool.locator('.sd-notice').filter({hasText:'Missing hardware'}).waitFor();
  assert.equal(await tool.locator('.en-cards').count(),0);
  await shot('relay-missing-hardware');
  await press('Assign station');
  await field('equipment-model').selectOption('reference');
  await tab('ops');await group('operations.stations');
  const id=await field('operations.stations.0.sourceId').inputValue();
  assert.ok(id);assert.ok(await field('operations.stations.0.latDeg').isDisabled());
  await field('operations.stations.0.maskDeg').fill('10');
  await shot('relay-station');
  await press('Apply to scenario');
  await tool.waitFor({state:'detached'});await click('sd-engineering-open');
  assert.equal(await span.inputValue(),'86400');
  const draft=await download('Save definition');
  assert.doesNotMatch(JSON.stringify(draft),/Arc 1|Sable A|SYS-01/);
  assert.equal(draft.operations.stations[0].sourceId,id);
  assert.equal(draft.operations.stations[0].maskDeg,10);
  assert.equal(draft.operations.beacons.length,0);
  await press('Run mission');
  await tool.locator('.en-cards,.sd-warning').first().waitFor({timeout:75000});
  assert.equal(await tool.locator('.sd-warning').count(),0,await tool.locator('.sd-notice').innerText());
  assert.match(await summary(),/example 6U hardware.*24 h.*1 station.*0 requirements/);
  await shot('relay-review');
  await inspectStudy(tool,'flight/tS');
  const report=await download('Full review');
  assert.equal(report.inputs.context.points[0].label,'Honolulu');
  assert.equal(report.inputs.context.epoch,Date.parse('2026-12-15T00:00:00Z'));
  assert.equal(report.inputs.operations.timing.durationS,86400);
  assert.equal(report.review.requirements.length,0);
  assert.equal(report.review.metrics.compliantPct,null);
  await field('engineering-result').selectOption('Events');
  assert.match(await tool.locator('tbody').innerText(),/Honolulu/);
  await tab('mission');await group('operations.timing');
  await press('Example');await press('Keep draft');
  assert.equal(await span.inputValue(),'86400');
  await press('Example');await press('Replace draft');
  assert.equal(await span.inputValue(),'14400');
  await tab('review');assert.match(await summary(),/Example · survey/);
  await tab('mission');await press('Empty analysis');await press('Replace draft');
  assert.equal(await field('spacecraft').inputValue(),'');
  await press('Use scenario');await press('Replace draft');
  assert.equal(await span.inputValue(),'86400');
  assert.match(await summary(),/hardware required/);
  await page.setViewportSize({width:390,height:844});
  await shot('relay-narrow');
  assert.ok(await tool.locator('.sd-body').evaluate(x=>x.scrollWidth<=x.clientWidth+1),'Horizontal overflow');
  assert.deepEqual(errors,[]);assert.deepEqual(submissions,[]);
  const evidence={durationS:report.inputs.operations.timing.durationS,station:report.inputs.context.points[0].label,
    checks:report.review.gates.length,requirements:report.review.requirements.length,steps:report.review.manifest.rows,errors,submissions};
  await writeFile(join(out,'scenario.json'),JSON.stringify(evidence,null,2));
  console.log('Engineering scenario passed',evidence);
}catch(error){
  console.error(errors,submissions,await page?.locator('#sd-engineering .sd-notice').allInnerTexts().catch(()=>[]));
  await finishTrace?.(error);
  throw error;
}finally{
  await finishTrace?.();
  await browser?.close();await app.close();
}
