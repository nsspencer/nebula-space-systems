// Exercise the maneuver handoff from an empty project using visible controls.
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
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Engineering-sequence';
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
  await fill('#st-create',{name:'Survey transfer',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-15T01:30'});
  await page.locator('#st-create [type=submit]').click();
  await click('st-insert');await click('st-vehicle');
  await page.locator('#mission [name=sourceType]').selectOption('circular');
  await page.locator('#mission [name=propagator]').selectOption('j2');
  await fill('#mission',{vehicleName:'Survey A',perigeeKm:475,inclination:97.55,raan:285,anomaly:0});
  const seq=page.locator('#vehicle-sequence'),action=name=>seq.getByRole('button',{name,exact:true}).click();
  await seq.locator('[data-sequence]').check();
  for(const [key,value] of Object.entries({kg:145,fuel:18,isp:230}))await seq.locator('[data-'+key+']').fill(String(value));
  await action('Append orbit raise');
  await seq.locator('.sequence-list button').first().click();
  await seq.getByLabel('Opposite apsis altitude').fill('530');
  for(const type of ['finite','impulse']){
    await seq.locator('[data-new]').selectOption(type);
    await action('+ Add segment');
  }
  await action('Run sequence');
  await seq.locator('[data-export]').waitFor();
  const [states]=await Promise.all([page.waitForEvent('download'),action('Export states')]);
  const [header,...lines]=(await readFile(await states.path(),'utf8')).trim().split(/\r?\n/);
  const expected=lines.map(line=>Object.fromEntries(line.split(',').map((x,i)=>[header.split(',')[i],x])));
  assert.equal(expected.length,5);
  await click('vehicle-add');await page.locator('#st-edit-vehicle').waitFor();
  await click('sd-engineering-open');
  const tool=page.locator('#sd-engineering');
  const press=name=>tool.getByRole('button',{name,exact:true}).click();
  const field=name=>tool.locator('[name="'+name+'"]');
  const tab=name=>tool.locator('[data-section="'+name+'"]').click();
  const group=name=>tool.locator('[data-group="'+name+'"]').click();
  const download=async name=>{
    const [file]=await Promise.all([page.waitForEvent('download'),press(name)]);
    return JSON.parse(await readFile(await file.path(),'utf8'));
  };
  await tool.waitFor();
  await field('equipment-model').selectOption('reference');
  await press('Inspect maneuver sequence');
  await press('Use matched campaign');
  await shot('mass-preview');
  await press('Run mission');
  await tool.locator('.sd-notice').filter({hasText:'Campaign needs the sequence mass'}).waitFor();
  await press('Match sequence mass');
  await press('Run mission');
  await tool.locator('.en-cards,.sd-warning').first().waitFor({timeout:45000});
  assert.equal(await tool.locator('.sd-warning').count(),0,await tool.locator('.sd-notice').innerText());
  const report=await download('Full review');
  const {events,commands,fidelity}=report.review.timeline;
  assert.equal(events.length,expected.length);assert.equal(commands.length,expected.length);
  assert.equal(fidelity.mode,'Ideal sequence campaign');
  for(const [i,row] of expected.entries()){
    const event=events[i];
    assert.equal(event.commandId,Number(row.uid));
    assert.equal(event.type,row.type);
    assert.equal(event.endMs,Date.parse(row.end));
    assert.equal(event.massKg,Number(row.massKg));
    assert.equal(event.deltaVMps,Number(row.deltaVMps));
    assert.deepEqual(event.positionKm,[+row.xKm,+row.yKm,+row.zKm]);
    assert.deepEqual(event.velocityKms,[+row.vxKmS,+row.vyKmS,+row.vzKmS]);
  }
  await press('Executed segments');
  assert.equal(await tool.locator('tbody tr').count(),5);
  await shot('executed');
  await field('engineering-result').selectOption('Sequence fidelity');
  await shot('fidelity');
  await field('engineering-result').selectOption('Mission commands');
  assert.equal(await tool.locator('tbody tr').count(),5);
  await tab('ops');await group('operations.burns');await press('Add');
  await field('operations.burns.0.enabled').check();
  await press('Run mission');await tool.locator('.sd-notice').filter({hasText:'one thrust source'}).waitFor();
  await shot('conflict');
  assert.deepEqual(errors,[]);assert.deepEqual(submissions,[]);
  const evidence={commands,events,fidelity,errors,submissions};
  await writeFile(join(out,'timeline.json'),JSON.stringify(evidence,null,2));
  console.log('Matched all five GUI segments',fidelity);
}catch(error){
  console.error(errors,submissions,await page?.locator('#sd-engineering .sd-notice').allInnerTexts().catch(()=>[]));
  await finishTrace?.(error);
  throw error;
}finally{
  await finishTrace?.();
  await browser?.close();await app.close();
}
