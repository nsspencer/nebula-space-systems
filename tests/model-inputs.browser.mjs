// Offline GUI regression, including a second browser context with empty storage.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import * as library from 'satellite.js';
import {start} from '../server.mjs';
import {studioExample} from '../public/studio-script.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import {attachDevice} from '../public/studio-devices.mjs';
import {exportScenario,importScenario} from '../public/scenarios.mjs';
import {newEngine} from '../public/lab-engine.mjs';

const executablePath=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(path=>path&&existsSync(path));
const p=await studioExample(),role=p.lab.groups[0].members[0],site='point:atlantic';
p.records=p.records.map(r=>createVehicle({...r[16],id:r[0],name:r[1],epoch:r[2],propagator:'advanced',
  forces:{drag:true,gravity:2,cd:2.1,srp:true,dragAreaM2:2,srpAreaM2:3,massKg:100}},library));
const device=attachDevice(p,{name:'Camera',parent:role,target:site,kind:'sensor',law:'nadir',tiltDeg:7});
p.lab=device.lab;
const app=await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
const l=selector=>page.locator(selector);
const button=(scope,name)=>l(scope).getByRole('button',{name,exact:true}).click();
const menu=async(group,name)=>{
  await l('[data-menu="'+group+'"]').click();
  await l('.sd-popup').getByRole('menuitem',{name}).click();
};
const work='#sd-workbench',sat='#st-list [data-key="'+role+'"]';
const field=key=>l(work+' [data-field="'+key+'"]').click();
const control=name=>l(work+' [name="'+name+'"]');
const sample=text=>l(work+' .sd-sample').filter({hasText:text}).waitFor();
async function load(text){
  page=await browser.newPage({viewport:{width:1550,height:940},reducedMotion:'reduce'});
  page.setDefaultTimeout(15000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/updates',route=>route.fulfill({status:204}));
  await page.route('**/api/catalog',route=>route.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',route=>route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  await l('#st-create').waitFor({timeout:60000});
  const [choose]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
  await choose.setFiles({name:'model-inputs.json',mimeType:'application/json',buffer:Buffer.from(text)});
  await l(sat).waitFor({timeout:60000});
}
async function open(){
  await l(sat).click();await menu('Analysis',/Workbench/);
  await control('owner').selectOption(role);
  await control('partner').selectOption(site);
}
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  await load(exportScenario(p,{includePrivate:true}));
  await open();
  await field('property:force_cd');
  assert.match(await l(work+' .sd-info').innerText(),/Frame.*Limits.*0 … 5/);
  await field('configure:calculate');
  await control('bind-a').selectOption('property:force_cd');
  await button(work,'+ Input');await control('bind-b').selectOption('property:force_dragAreaM2');
  await button(work,'+ Input');await control('bind-c').selectOption('property:force_massKg');
  await control('set-formula').fill('a+b');
  await l(work+' .sd-info').filter({hasText:'matching dimensions'}).waitFor();
  await control('set-formula').fill('a*b/c');
  await sample('0.042 m²/kg');
  await button(work,'+ Column');
  await field('property:force_cd');await button(work,'+ Column');
  await control('title').fill('Drag response');
  await control('cadence').fill('600');
  await button(work,'Generate table');
  await l('#st-plot').filter({hasText:'0.042'}).waitFor();
  await open();await field('property:force_cd');
  await l(work+' .sd-info').filter({hasText:'Drag response'}).waitFor();
  await button(work,'Force inputs…');
  await l('#sd-properties [name=force_cd]').fill('2.5');
  await button('#sd-properties','OK');
  await l('#st-status').filter({hasText:'Undo with'}).waitFor();
  await sample('2.5');
  await l('#st-plot').filter({hasText:'0.05'}).waitFor();
  await page.keyboard.press('Control+z');
  await l('#st-status').filter({hasText:'Undid'}).waitFor();await sample('2.1');
  await l('#st-plot').filter({hasText:'0.042'}).waitFor();
  await page.keyboard.press('Control+y');
  await l('#st-status').filter({hasText:'Redid'}).waitFor();await sample('2.5');
  await l('#st-plot').filter({hasText:'0.05'}).waitFor();
  await field('configure:signedAngle');
  await control('bind-a').selectOption('direction');
  await control('bind-b').selectOption(device.id+'-axis');
  await control('bind-normal').selectOption('field:velocity');
  await sample('°');
  await button(work,'Reduce…');
  await l('#sd-spatial [name=assetId]').selectOption(role);
  await l('#sd-spatial [name=assets]').selectOption('max');
  await l('#sd-spatial [name=name]').fill('Fleet angles');
  await button('#sd-spatial','Create calculation');
  await l('#sd-reports .sd-info').filter({hasText:'Fleet angles'}).waitFor();
  await button('#sd-reports','Quick plot');
  await l('#st-plot canvas').first().waitFor();
  await l('#st-files').click();await l('#st-inspect input[type=checkbox]').check();
  const [download]=await Promise.all([page.waitForEvent('download'),l('#st-export').click()]);
  const exported=await readFile(await download.path(),'utf8');
  const project=importScenario(exported),engine=newEngine(library);
  const report=project.lab.reports.find(r=>r.name==='Drag response');
  const grouped=project.lab.nodes.find(n=>n.name==='Fleet angles');
  assert.equal(grouped.live.group,'fleet');
  assert.equal(engine.run(project,{id:report.id}).series[0].values[0],.05);
  assert.ok(Number.isFinite(engine.run(project,{id:grouped.id,mode:'at',time:p.start}).value));
  await page.close();await load(exported);
  await open();await field('property:force_cd');await sample('2.5');
  await field('component:'+report.channels[0]);await sample('0.05 m²/kg');
  await l(work+' .sd-actions:visible button').filter({hasText:/^Study…$/}).first().click();
  await l('#lab-trade[open]').waitFor();
  assert.match(await l('.lt-axis select option:checked').first().textContent(),/Drag coefficient Cd/);
  await l('#lt-levels-0').fill('1.6, 2.4');
  await l('#lt-step').fill('600');
  await l('#lt-run').click();
  await l('.lt-table tbody tr').nth(1).waitFor();
  const values=await l('.lt-table tbody').innerText();
  assert.match(values,/0\.032/);assert.match(values,/0\.048/);
  await l('#lt-close').click();
  await open();await field('component:'+grouped.id);await sample('°');
  assert.deepEqual(errors,[]);
  console.log('GUI passed · force input, checked three-input formula, live table, edit, undo, redo, grouped camera and station geometry, graph, clean export/import, two-level study');
}catch(error){
  if(page&&!page.isClosed())console.error(errors,await page.locator('body').innerText().then(t=>t.slice(-2000)));
  throw error;
}finally{await browser?.close();await app.close();}
