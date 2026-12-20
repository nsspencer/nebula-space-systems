// Build a deck-mounted terminal and GEO relay from an empty project using visible controls.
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
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Moving-platform';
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
  await fill('#st-create',{name:'Pacific relay',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-15T00:30'});
  await page.locator('#st-create [type=submit]').click();
  await click('st-insert');await click('st-vehicle');
  await page.locator('#mission [name=sourceType]').selectOption('circular');
  await page.locator('#mission [name=propagator]').selectOption('two-body');
  await fill('#mission',{vehicleName:'Pacific relay A',perigeeKm:35786,inclination:0,raan:263.66614396219,anomaly:0});
  await click('vehicle-add');await page.locator('#st-edit-vehicle').waitFor();
  const l=s=>page.locator(s);
  const button=(s,name)=>l(s).getByRole('button',{name,exact:true}).click();
  const insert=async name=>{
    await l('[data-menu="Insert"]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const sat=await l('#st-list [data-key^="sat:"]').first().getAttribute('data-key');
  await insert(/^Insert object/);
  await l('#sd-insert [name=class]').selectOption('route');
  await button('#sd-insert','Continue…');
  await fill('#sd-geography',{name:'Research ship',vertices:'2026-12-15T00:00:00Z,179.94,17.1,.005\n2026-12-15T00:30:00Z,-179.95,17.13,.006'});
  await l('#sd-geography summary').filter({hasText:'Platform attitude'}).click();
  await fill('#sd-geography',{attitude:'2026-12-15T00:00:00Z,350,3,-5\n2026-12-15T00:30:00Z,10,-2,6',
    mountM:'4.2,-1.3,12',gaps:'2026-12-15T00:10:11.5Z,2026-12-15T00:10:13.25Z'});
  await shot('deck');
  await button('#sd-geography','Insert object');
  const ship=l('#st-list [data-key^="point:geo-"]').filter({hasText:'Research ship'}).first();
  await ship.click();
  const site=await ship.getAttribute('data-key');
  await insert(/RF antenna/);
  await l('#sd-antenna [name=parent]').selectOption(site);
  await l('#sd-antenna [name=model]').selectOption('horn');
  await l('#sd-antenna summary').filter({hasText:'Mount and pointing'}).click();
  await fill('#sd-antenna',{name:'Deck feed',mountOffDeg:15});
  await l('#sd-antenna .rf-a-actions button.primary:enabled').waitFor();
  await shot('horn');
  await button('#sd-antenna','Insert antenna');
  await l('.rf-antenna-caption').filter({hasText:'Deck feed'}).waitFor();
  await insert(/RF link/);
  await l('#sd-chain [name=from]').selectOption(sat);
  await l('#sd-chain [name=to]').selectOption(site);
  await l('#chain-profile-0').click();
  await fill('#sd-downlink',{frequencyMHz:2200,rxMHz:2200});
  await l('#sd-downlink summary').filter({hasText:'Antennas and polarization'}).click();
  await l('#sd-downlink [name=rxAntennaId]').selectOption({label:'Deck feed'});
  await shot('downlink');
  await l('#link-apply').click();
  await button('#sd-chain','Insert RF link');
  await l('#sd-chain').waitFor({state:'hidden'});
  await l('#st-list [data-key^="sat:"]').first().click();
  await click('sd-engineering-open');
  const tool=l('#sd-engineering'),press=name=>button('#sd-engineering',name);
  await tool.waitFor();await press('Assign station');
  await tool.locator('[name=equipment-model]').selectOption('reference');
  await tool.locator('[data-section=ops]').click();
  await tool.locator('[data-group="operations.stations"]').click();
  await tool.locator('.en-limits').filter({hasText:'Moving route'}).waitFor();
  await shot('station');
  await press('Run mission');
  await tool.locator('.en-cards,.sd-warning').first().waitFor({timeout:75000});
  assert.equal(await tool.locator('.sd-warning').count(),0,await tool.locator('.sd-notice').innerText());
  const [file]=await Promise.all([page.waitForEvent('download'),press('Full review')]);
  const report=JSON.parse(await readFile(await file.path(),'utf8'));
  const route=report.inputs.context.points[0].geometry;
  assert.equal(route.attitude.length,2);assert.equal(route.gaps.length,1);
  assert.deepEqual(route.mountM,[4.2,-1.3,12]);
  await tool.locator('[name=engineering-result]').selectOption('Events');
  await shot('service');
  assert.match(await tool.locator('tbody').innerText(),/Research ship/);
  assert.deepEqual(errors,[]);assert.deepEqual(submissions,[]);
  const evidence={route,events:await tool.locator('tbody').innerText(),errors,submissions};
  await writeFile(join(out,'evidence.json'),JSON.stringify(evidence,null,2));
  console.log('Mobile ship, RF deck feed, link and mission service passed');
}catch(error){
  console.error(errors,submissions,await page?.locator('.sd-notice').allInnerTexts().catch(()=>[]));
  await page?.screenshot({path:join(out,'error.jpg')});
  await finishTrace?.(error);
  throw error;
}finally{
  await finishTrace?.();
  await browser?.close();await app.close();
}
