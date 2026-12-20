// Exercise one shared spacecraft mount, phase centre and oscillator across PNT and engineering.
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
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Installed-equipment';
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
  await fill('#st-create',{name:'Installed calibration',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-15T00:05'});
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
  await antenna.locator('[name=model]').selectOption('isotropic');
  await antenna.locator('[name=polarization]').selectOption('rhcp');
  await fill('#sd-antenna',{name:'Shared L1 receiver',frequencyMHz:1575.42});
  await antenna.getByText('Mount and pointing',{exact:true}).click();
  await fill('#sd-antenna',{mountOffDeg:180});
  await antenna.getByText('Shared installation & oscillator',{exact:true}).click();
  await antenna.locator('[name=sharedMode]').selectOption('on');
  await fill('#sd-antenna',{mountM2:-.22,pcoM2:.008,'osc-biasNs':8,'osc-offsetPpb':.25,calibrationSource:'Test bench A',
    validFrom:'2026-12-15T00:00',validTo:'2026-12-15T00:01',instrumentDelays:'0,10,9\n60,16,11'});
  await antenna.getByText(/At scenario start · valid/).waitFor();
  await shot('calibration');
  await act(antenna,'Insert antenna');await antenna.waitFor({state:'detached'});
  await selectVehicle();await click('sd-pnt-open');
  const pnt=page.locator('#sd-pnt');
  const field=name=>pnt.locator('[name="'+name+'"]');
  const [id]=await field('installationId').selectOption({label:'Shared L1 receiver'});
  assert.ok(id);
  await pnt.locator('[data-tab=antennas]').click();
  await pnt.getByText(/Shared LVLH phase centre/).waitFor();await shot('pnt-antenna');
  await act(pnt,'Run study');
  await pnt.locator('.pnt-report,.sd-warning').first().waitFor();
  assert.equal(await pnt.locator('.sd-warning').count(),0,await pnt.locator('.sd-notice').innerText());
  await field('result').selectOption('timing');
  assert.match(await pnt.locator('.pnt-report').innerText(),/3 of 11 epochs/);await shot('clock');
  await act(pnt,'Apply to scenario');await pnt.waitFor({state:'detached'});
  await selectVehicle();await click('sd-engineering-open');
  const tool=page.locator('#sd-engineering');
  await tool.locator('[name=equipment-model]').selectOption('reference');
  await tool.locator('[data-section=payload]').click();
  await tool.locator('[data-group="signals.clock"]').click();
  await tool.locator('[name=installationId]').selectOption(id);
  const bias=tool.locator('[name="signals.clock.biasNs"]');
  assert.equal(await bias.inputValue(),'8');assert.ok(await bias.isDisabled());
  await shot('engineering-clock');
  await act(tool,'Run mission');
  await tool.locator('.en-cards,.sd-warning').first().waitFor({timeout:70000});
  assert.equal(await tool.locator('.sd-warning').count(),0,await tool.locator('.sd-notice').innerText());
  const [file]=await Promise.all([page.waitForEvent('download'),act(tool,'Full review')]);
  const {inputs}=JSON.parse(await readFile(await file.path(),'utf8'));
  assert.equal(inputs.signals.installed.id,id);
  assert.equal(inputs.signals.clock.biasNs,8);
  assert.equal(inputs.signals.navigation.installedAntenna.mountM[2],.22);
  await act(tool,'Apply to scenario');await tool.waitFor({state:'detached'});
  await selectVehicle();await click('sd-pnt-open');
  assert.equal(await field('installationId').inputValue(),id);
  assert.deepEqual(errors,[]);assert.deepEqual(submissions,[]);
  await writeFile(join(out,'linked-receiver.json'),JSON.stringify({installed:inputs.signals.installed,errors,submissions},null,2));
  console.log('Shared timing, antenna and engineering GUI passed',id);
}catch(error){
  console.error(errors,submissions,await page?.locator('.sd-notice').allInnerTexts().catch(()=>[]));
  await finishTrace?.(error);
  throw error;
}finally{
  await finishTrace?.();
  await browser?.close();await app.close();
}
