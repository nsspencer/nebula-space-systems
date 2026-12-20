// Build an installed nadir water-level instrument and a live report.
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
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Civil-altimeter';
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
  await fill('#st-create',{name:'Civil water survey',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-15T00:05'});
  await page.locator('#st-create [type=submit]').click();
  await click('st-insert');await click('st-vehicle');
  await page.locator('#mission [name=sourceType]').selectOption('circular');
  await fill('#mission',{vehicleName:'Survey spacecraft',perigeeKm:550,inclination:51.6,raan:22,anomaly:10});
  await click('vehicle-add');await page.locator('#st-edit-vehicle').waitFor();
  const selectVehicle=()=>page.locator('#st-list [data-key^="sat:"]').first().click();
  await selectVehicle();
  await page.locator('[data-menu="Insert"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/RF antenna/}).click();
  const antenna=page.locator('#sd-antenna'),act=(host,name)=>host.getByRole('button',{name,exact:true}).click();
  await antenna.locator('[name=model]').selectOption('horn');
  await antenna.locator('[name=polarization]').selectOption('rhcp');
  await fill('#sd-antenna',{name:'Nadir horn',frequencyMHz:13600});
  await antenna.getByText('Mount and pointing',{exact:true}).click();
  await fill('#sd-antenna',{mountOffDeg:0});
  await antenna.getByText('Shared installation & oscillator',{exact:true}).click();
  await antenna.locator('[name=sharedMode]').selectOption('on');
  await fill('#sd-antenna',{mountM2:2,pcoM2:.3,'osc-biasNs':8,'osc-offsetPpb':.25,calibrationSource:'Test bench A',
    validFrom:'2026-12-15T00:00',validTo:'2026-12-15T00:05',instrumentDelays:'0,12,9\n300,12,9'});
  await antenna.getByText(/At scenario start · valid/).waitFor();
  await shot('calibration');
  await act(antenna,'Insert antenna');await antenna.waitFor({state:'detached'});
  const l=s=>page.locator(s);
  await l('[data-menu="Insert"]').click();
  await l('.sd-popup').getByRole('menuitem',{name:/^Insert object/}).click();
  await l('#sd-insert [name=class]').selectOption('component');
  await act(l('#sd-insert'),'Continue…');
  await l('#calc-builder').waitFor();
  const active=l('#cb-steps [data-active=true]');
  const control=name=>active.locator('[name="'+name+'"]');
  const add=async op=>{
    await l('#cb-search').fill(op);
    await l('#cb-items [data-key="'+op+'"]').click();
  };
  await add('waterAltimeter');
  const mount=control('ref-mount');
  const mountId=await mount.locator('option').filter({hasText:'Nadir horn'}).getAttribute('value');
  await mount.selectOption(mountId);
  await control('calibration').selectOption('require');
  await fill('#cb-steps [data-active=true]',{name:'Lake survey',heightM:200,excessM:2.57,dryM:-2.32,wetM:-.16,
    ionoM:-.11,seaStateM:.02,orbitSigmaM:.03,rangeSigmaM:.04});
  await control('rangeSigmaM').blur();
  await l('#cb-preview canvas').first().waitFor();await shot('altimetry');
  await add('altimeterValue');
  const source=control('ref-instrument');
  await source.selectOption(await source.locator('option').filter({hasText:'Lake survey'}).getAttribute('value'));
  await control('quantity').selectOption('heightSigmaM');
  await control('name').fill('Height uncertainty');await control('name').blur();
  const level=l('#cb-steps [data-op=waterAltimeter] .cb-output');
  if(await level.getAttribute('aria-pressed')==='false')await level.click();
  await l('#cb-settings [name=resultName]').fill('Water level and uncertainty');
  await l('#cb-settings [name=mode]').selectOption('table');
  await shot('uncertainty');
  await click('cb-apply');await l('#st-plot td').first().waitFor();
  await shot('report');
  const table=await l('#st-plot table').first().innerText();
  assert.match(table,/0\.04999/);assert.match(table,/199\.55/);
  await click('st-files');await l('#st-inspect input[type=checkbox]').check();
  const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
  const design=JSON.parse(await readFile(await file.path(),'utf8'));
  const nodes=design.project.lab.nodes;
  const sensor=nodes.find(n=>n.op==='waterAltimeter'),sigma=nodes.find(n=>n.op==='altimeterValue');
  assert.equal(sensor.refs.mount,mountId);assert.equal(sigma.refs.instrument,sensor.id);
  assert.equal(sensor.params.dryM,-2.32);assert.equal(sensor.params.heightM,200);
  assert.deepEqual(errors,[]);assert.deepEqual(submissions,[]);
  await writeFile(join(out,'design.json'),JSON.stringify(design,null,2));
  await writeFile(join(out,'report.tsv'),table);
  console.log('Civil altimetry, mounted hardware and channel report passed.');
}catch(error){
  console.error(errors,submissions,await page?.locator('.sd-notice,#cb-preview').allInnerTexts().catch(()=>[]));
  await page?.screenshot({path:join(out,'error.jpg')});
  await finishTrace?.(error);
  throw error;
}finally{
  await finishTrace?.();
  await browser?.close();await app.close();
}
