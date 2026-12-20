// Offline browser check through the same spacecraft designer used by Studio.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try {
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1260,height:970}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(app.url+'/',route=>route.fulfill({contentType:'text/html',body:
    '<!doctype html><meta charset="UTF-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/mission.css"><link rel="stylesheet" href="/studio-export.css">'+
    '<dialog id="mission" open><div class="mission-page" id="editor"></div></dialog>'}));
  await page.goto(app.url+'/');
  await page.evaluate(async()=>{
    const {vehicleEditor}=await import('/design.mjs');
    const start=Date.UTC(2026,1,10,17);
    window.edit=record=>vehicleEditor(document.getElementById('editor'),{
      record,project:{records:[],start,end:start+180*86400000},
      onSave:vehicle=>{window.saved=vehicle;},say:error=>{throw Error(error);},cancel(){},
    });
    window.edit();
  });
  const editor=page.locator('#vehicle-sequence');
  const click=label=>editor.getByRole('button',{name:label,exact:true}).click();
  const status=editor.locator('.sequence-summary');
  await editor.locator('[data-sequence]').check();
  await click('Append orbit raise');
  assert.equal(await editor.locator('[data-segment-attitude]').count(),0);
  await editor.locator('.sequence-list button').nth(1).click();
  await editor.getByLabel('Segment attitude').selectOption('inertial');
  await click('Run sequence');
  assert.match(await status.textContent(),/184\.600 m\/s/);
  assert.match(await editor.locator('.sequence-results').textContent(),/900\.00 × 900\.00 km/);
  const download=page.waitForEvent('download');
  await click('Export states');
  const plain=(await download).suggestedFilename();
  await click('Export…');
  await page.locator('#studio-export [name=format]').selectOption('json');
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#se-download').click()]);
  if(process.env.ORBITAL_TEST_OUTPUT)await file.saveAs(join(process.env.ORBITAL_TEST_OUTPUT,'mission-states.json'));
  const {metadata:{run},rows}=JSON.parse(await readFile(await file.path(),'utf8'));
  await page.locator('#se-close').click();
  assert.equal(plain,'mission-segments-'+run.revision+'.csv');
  assert.equal(run.state,'frozen');
  assert.equal(rows.length,3);
  assert.equal(JSON.parse(run.inputs).record[16].sequence.segments[1].attitude,'inertial');
  await editor.locator('[data-new]').selectOption('finite');
  await click('+ Add segment');
  await editor.getByLabel('Thrust · N').fill('30');
  await editor.getByLabel('Segment attitude').selectOption('solar');
  await click('Copy');
  await click('Move segment up');
  await click('Remove');
  await click('Run sequence');
  assert.equal(await editor.locator('.sequence-results button').count(),4);
  await page.locator('#vehicle-add').click();
  const saved=await page.evaluate(()=>window.saved);
  assert.equal(saved[16].sequence.segments[3].thrustN,30);
  assert.equal(saved[16].sequence.segments[1].attitude,'inertial');
  assert.equal(saved[16].sequence.segments[3].attitude,'solar');
  await page.evaluate(()=>{window.edit(window.saved);delete window.saved;});
  await page.locator('#vehicle-add').click();
  assert.deepEqual(await page.evaluate(()=>window.saved),saved);
  await page.locator('[name=propagator]').selectOption('j2');
  await editor.locator('[data-kg]').fill('145');
  await page.locator('[name=propagator]').selectOption('advanced');
  assert.equal(await page.locator('[name=force-arcDays]').inputValue(),'auto');
  const exact=editor.locator('[data-exact-ignition]');
  assert.ok(await exact.isVisible()&&await exact.isChecked());
  await exact.uncheck();
  assert.equal(await page.locator('[name=force-massKg]').inputValue(),'145');
  assert.equal(await editor.locator('[data-kg]').inputValue(),'145');
  await page.locator('[name=force-arcDays]').selectOption('30');
  assert.match(await page.locator('#vehicle-check').textContent(),/Orbit ends early.*Automatic/);
  await page.locator('[name=force-massKg]').fill('123');
  assert.equal(await editor.locator('[data-kg]').inputValue(),'123');
  await click('Run sequence');
  assert.match(await status.textContent(),/Total Δv/);
  await editor.locator('[data-fuel]').fill('1');
  await click('Run sequence');
  assert.match(await status.textContent(),/Insufficient propellant/);
  const json=JSON.stringify({...saved[16].sequence,massKg:123});
  await editor.locator('[data-file]').setInputFiles({name:'example.json',mimeType:'application/json',buffer:Buffer.from(json)});
  await page.waitForFunction(()=>document.querySelector('[data-fuel]').value==='20');
  assert.ok(await exact.isChecked());
  await page.setViewportSize({width:390,height:844});
  await click('Run sequence');
  assert.match(await status.textContent(),/Total Δv/);
  assert.ok(await page.locator('#mission').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  await page.locator('#vehicle-add').click();
  assert.equal(await page.evaluate(()=>window.saved[16].sequence.massKg),123);
  assert.equal(await page.evaluate(()=>window.saved[16].forces.arcDays),30);
  assert.equal(await page.evaluate(()=>window.saved[16].sequence.exactIgnition),true);
  await exact.uncheck();
  await page.locator('[name=force-arcDays]').selectOption('custom');
  await page.locator('[name=force-customDays]').fill('180');
  assert.doesNotMatch(await page.locator('#vehicle-check').textContent(),/Orbit ends early/);
  await page.locator('#vehicle-add').click();
  assert.equal(await page.evaluate(()=>window.saved[16].forces.arcDays),180);
  await page.evaluate(()=>{window.edit(window.saved);delete window.saved;});
  assert.equal(await page.locator('[name=force-customDays]').inputValue(),'180');
  assert.equal(await exact.isChecked(),false);
  await page.locator('[name=force-arcDays]').selectOption('auto');
  await page.locator('#vehicle-add').click();
  assert.equal(await page.evaluate(()=>window.saved[16].forces.arcDays),undefined);
  await page.setViewportSize({width:1366,height:912});
  for(const inertialAxes of [true,false]){
    await page.evaluate(inertialAxes=>{
      const record=structuredClone(window.saved);
      delete record[16].sequence.exactIgnition;
      Object.assign(record[16].forces,{inertialAxes,iau:true});
      window.edit(record);
    },inertialAxes);
    assert.equal(await exact.isChecked(),inertialAxes);
    await page.locator('#vehicle-add').click();
    assert.equal(await page.evaluate(()=>window.saved[16].sequence.exactIgnition),inertialAxes);
  }
  await page.locator('[name=propagator]').selectOption('j2');
  const large=JSON.stringify({massKg:123,propellantKg:18,ispSeconds:300,segments:[
    {type:'repeat',count:250000,segments:[{type:'coast',uid:5,seconds:1}]}]});
  await editor.locator('[data-file]').setInputFiles({name:'repeat.json',mimeType:'application/json',buffer:Buffer.from(large)});
  const passes=editor.locator('[data-count]');
  await passes.waitFor();
  await click('Run sequence');
  await click('Cancel preview');
  assert.match(await status.textContent(),/cancelled/);
  await passes.fill('1025');
  await click('Run sequence');
  await status.filter({hasText:/Total Δv|failed|Invalid/}).waitFor({timeout:30000});
  assert.match(await status.textContent(),/Total Δv/);
  const history=editor.locator('.sequence-results');
  assert.equal(await history.locator('button').count(),102);
  await editor.getByLabel('Go to executed segment').fill('1025');
  await editor.getByLabel('Go to executed segment').press('Tab');
  await history.getByText('Pass 1025',{exact:true}).waitFor();
  assert.equal(await history.locator('button').count(),27);
  await page.locator('#vehicle-add').click();
  assert.equal(await page.evaluate(()=>window.saved[16].sequence.repeats[0].count),1025);
  assert.deepEqual(errors,[]);
  console.log('Mission sequence preview, CSV, editing, saved replay, JSON import, mass checks and phone layout passed.');
} finally {
  await browser?.close();
  await app.close();
}
