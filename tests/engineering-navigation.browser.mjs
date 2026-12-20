// Verify the mission editor navigation and bulk changes through visible GUI controls.
import assert from 'node:assert/strict';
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
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Engineering-navigation';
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
  await click('st-insert');await click('st-location');
  await fill('#st-location-form',{label:'Hilo',latitude:19.72,longitude:-155.08});
  await page.locator('#st-location-form [type=submit]').click();await page.locator('#st-edit-location').waitFor();
  await page.locator('#st-list [data-key^="point:"]').filter({hasText:'Hilo'}).first().click();
  await click('sd-engineering-open');
  const candidate=page.locator('#sd-engineering [name="assign-stations"] option:checked');
  assert.match(await candidate.innerText(),/Hilo/);
  await page.locator('#sd-engineering .sd-head button').last().click();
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
  const startAt=performance.now(),elapsed=()=>Math.round(performance.now()-startAt);
  const timing={};
  await field('equipment-model').selectOption('reference');
  await press('Assign station');await press('Assign station');
  const span=field('operations.timing.durationS');
  await span.fill('600');
  assert.match(await summary(),/2 stations/);
  assert.match(await summary(),/Run 10 min/);
  assert.match(await tool.innerText(),/Scenario span · 24 h/);
  timing.assignAndSetDurationMs=elapsed();
  await page.keyboard.press('Control+f');
  const find=tool.getByRole('searchbox',{name:'Find engineering setting'});
  await find.fill('operations.stations.0.maskDeg');
  await find.press('Enter');
  const mask=field('operations.stations.0.maskDeg');
  assert.ok(await mask.evaluate(n=>n===document.activeElement));
  await mask.fill('12');
  const limits=tool.locator('.en-limits');
  assert.match(await limits.innerText(),/Honolulu/);
  assert.match(await limits.innerText(),/Effective minimum 12°/);
  await press('Locate in tree');
  await tool.locator('.sd-notice').filter({hasText:'Honolulu selected'}).waitFor();
  await press('Pacific relay A');
  await tool.locator('.sd-notice').filter({hasText:'Pacific relay A selected'}).waitFor();
  await tool.locator('.en-matrix summary').click();
  await field('matrix-property').selectOption('maskDeg');
  await press('Select all');
  await field('matrix-value').fill('15');
  await shot('bulk-edit');
  await press('Apply to selection');
  assert.equal(await mask.inputValue(),'15');
  assert.match(await limits.innerText(),/Effective minimum 15°/);
  const item=field('item-operations.stations');
  await item.selectOption('1');
  assert.equal(await field('operations.stations.1.maskDeg').inputValue(),'15');
  assert.match(await limits.innerText(),/Hilo/);
  await press('Previous property');
  assert.equal(await item.inputValue(),'0');
  await page.keyboard.press('Alt+ArrowRight');
  assert.equal(await item.inputValue(),'1');
  await group('operations.conditions');
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),press('Attach station archive…')]);
  const stations=[['Honolulu',21.31,-157.86],['Hilo',19.72,-155.08]].map(([id,latDeg,lonDeg])=>
    ({id,latDeg,lonDeg,heightKm:0,maskDeg:6,rainMm:[0],windMps:[1]}));
  const archive={startUtc:'2026-12-15T00:00:00Z',count:1,stepS:3600,stations};
  await chooser.setFiles({name:'weather.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(archive))});
  await tool.locator('.sd-notice').filter({hasText:'Station list preserved'}).waitFor();
  await group('operations.stations');
  assert.match(await limits.innerText(),/Weather site matches/);
  assert.equal(await field('operations.stations.1.maskDeg').inputValue(),'15');
  timing.bulkEditAndNavigationMs=elapsed();
  await tab('review');await group('program.requirements');
  await press('Add');
  await field('program.requirements.0.metric').locator('..').getByText('Browse metrics…').click();
  const metricSearch=tool.getByLabel('Find engineering metric',{exact:true});
  await metricSearch.fill('minimum battery');
  await tool.locator('.en-matches button').filter({hasText:/minBatteryPct/}).first().click();
  assert.equal(await field('program.requirements.0.metric').inputValue(),'minBatteryPct');
  for(const [k,v] of Object.entries({id:'EPS-01',name:'Battery margin',units:'%',limit:99})){
    await field('program.requirements.0.'+k).fill(String(v));
  }
  await tab('ops');assert.equal(await item.inputValue(),'1');
  await press('Run mission');
  await tool.locator('.en-cards,.sd-warning').first().waitFor({timeout:75000});
  assert.equal(await tool.locator('.sd-warning').count(),0,await tool.locator('.sd-notice').innerText());
  const report=await download('Full review');
  assert.equal(report.inputs.operations.timing.durationS,600);
  assert.equal(report.review.requirements[0].status,'fail');
  await press('Failed requirements · 1');
  await shot('failed');
  await tool.getByRole('button',{name:'EPS-01',exact:true}).press('Enter');
  assert.equal(await field('program.requirements.0.name').inputValue(),'Battery margin');
  await page.keyboard.press('Alt+ArrowLeft');
  assert.equal(await field('engineering-result').inputValue(),'Failed requirements');
  await press('Previous property');
  assert.equal(await field('engineering-result').inputValue(),'Overview');
  await page.keyboard.press('Alt+ArrowLeft');
  assert.equal(await item.inputValue(),'1');
  assert.match(await limits.innerText(),/Hilo/);
  timing.totalAutomatedMs=elapsed();
  await shot('returned-selection');
  await press('Next property');
  assert.equal(await field('engineering-result').inputValue(),'Overview');
  assert.deepEqual(errors,[]);assert.deepEqual(submissions,[]);
  const evidence={timing,requirements:report.review.requirements,stations:report.inputs.operations.stations,errors,submissions};
  await writeFile(join(out,'navigation.json'),JSON.stringify(evidence,null,2));
  console.log('Engineering navigation passed',timing);
}catch(error){
  console.error(errors,submissions,await page?.locator('#sd-engineering .sd-notice').allInnerTexts().catch(()=>[]));
  await finishTrace?.(error);
  throw error;
}finally{
  await finishTrace?.();
  await browser?.close();await app.close();
}
