// Fresh profiles, a loopback-only server and no analysis uploads.
// Set SAVE_FLEET_STUDY=1 to refresh the documented example and screenshots.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const server=await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
const l=s=>page.locator(s),click=id=>l('#'+id).click();
const save=process.env.SAVE_FLEET_STUDY==='1';
const shot=name=>save?page.screenshot({path:'output/Tidewatch-fleet-'+name+'.jpg',quality:93}):null;
const choose=async (select,re)=>{
  const label=await select.locator('option').filter({hasText:re}).first().textContent();
  await select.selectOption({label});
};
async function open(name){
  await page?.context().close();
  page=await browser.newPage({viewport:{width:1600,height:968},reducedMotion:'reduce',serviceWorkers:'block'});
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(14000);
  await page.route('**/*',route=>{
    const req=route.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:38,longitude:-77}}}));
  await page.goto(server.url+'/?studio='+name,{waitUntil:'domcontentloaded'});
  await l(name==='atlantic'?'#st-plot .sd-chart':'#st-plot .st-map').waitFor({timeout:90000});
}
async function menu(key,name){
  await l('[data-menu="'+key+'"]').click();
  await l('.sd-popup').getByRole('menuitem',{name}).click();
}
const study=()=>menu('Analysis',/Parameter study/);
const axis=i=>l('.lt-axis').nth(i);
const measure=i=>l('.lt-measure').nth(i);
async function input(i,pattern,levels){
  if(i)await click('lt-add-input');
  await choose(axis(i).locator('select'),pattern);
  await l('#lt-levels-'+i).fill(levels);
}
async function metric(i,stat,relation,threshold){
  if(i)await click('lt-add-measure');
  await choose(measure(i).locator('select').first(),/^Coverage · Daylight to ground/);
  await measure(i).getByLabel('Statistic').selectOption(stat);
  if(i===0)await measure(i).getByLabel('Objective').selectOption('max');
  if(relation){
    await measure(i).getByLabel('Constraint').selectOption(relation);
    await l('#lt-limit-'+i+'-0').fill(threshold);
  }
}
async function run(){
  assert.ok(await l('#lt-run').isEnabled(),await l('#lt-status').innerText());
  await click('lt-run');
  await l('#lt-open, #lt-status.lt-alert').first().waitFor({timeout:180000});
  assert.ok(await l('#lt-open').isVisible(),await l('#lt-status').innerText());
  return l('.lt-table tbody tr').allTextContents();
}
async function download(){
  const [file]=await Promise.all([page.waitForEvent('download'),l('#lt-results').getByRole('button',{name:/Save package/}).click()]);
  return readFile(await file.path());
}
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  await open('atlantic');
  await study();
  await click('lt-coverage');
  await l('[aria-label="Remove input 2"]').click();
  await l('.lt-shell summary').click();
  await l('#lt-shell-source').selectOption('coverage:station');
  await click('lt-shell-add');
  await l('#lt-shell-mode-0').selectOption('replace');
  await l('#lt-shell-0-perPlane').fill('2');
  await l('.lt-shell').getByRole('button',{name:'Vary Orbit planes'}).click();
  await l('#lt-levels-1').fill('1, 2');
  assert.equal((await run()).length,4);
  await click('lt-open');
  await l('#lab-trade').waitFor({state:'detached'});
  await l('#st-scenario').getByText(/Atlantic service · Case/).first().waitFor();
  console.log('Shell generation, four cases and promotion passed.');

  await open('tidewatch-fleet');
  await l('#st-list [data-key^="coverage:"]').filter({hasText:'Daylight to ground'}).first().click();
  await click('st-coverage-parameters');
  await l('#lt-method').selectOption('optimize');
  await l('#lt-samples').fill('6');
  await l('#lt-seed').fill('404');
  await input(0,/Daylight to ground · Circular altitude/,'460,480');
  await input(1,/Tidewatch 1 .*Opposite apsis/,'505,540');
  await input(2,/Tidewatch 1 .*Drag coefficient/,'2..2.7');
  await input(3,/Coastal multispectral camera .*Horizontal half-angle/,'8..29');
  await input(4,/Daylight to ground .*Downlink rate/,'8,16');
  await metric(0,'figure:figure-1');
  await metric(1,'figure:figure-5','lte','1800');
  await metric(2,'fuelUsedKg','lte','6.1');
  await metric(3,'minReserveKg','gte','15');
  await click('lt-add-limit-3');
  await l('#lt-limit-3-1').fill('18');
  await l('.lt-axis').first().scrollIntoViewIfNeeded();
  await shot('plan');
  const expected=await run(),file=await download();
  const {study:stored}=JSON.parse(file);
  const rows=stored.result.rows,winner=rows[0],rejected=rows.find(r=>!r.feasible&&!r.partial);
  assert.equal(expected.length,6);
  console.log(rows.map(r=>[r.index,r.feasible,r.m0,r.m1,r.m2,r.m3,r.reasons]));
  assert.ok(winner.feasible&&rejected);
  assert.ok(rows.every(r=>r.feasible===(r.m1<=1800&&r.m2<=6.1&&r.m3>=15&&r.m3<=18&&!r.partial)));
  await l('.lt-table tr[data-index="'+rejected.index+'"]').click();
  await click('lt-pin');
  await l('.lt-table tr[data-index="'+winner.index+'"]').click();
  assert.match(await l('.lt-detail').innerText(),/excluded/i);
  await l('#lt-results').evaluate(el=>el.scrollTop=0);
  await shot('results');
  await click('lt-open');
  await l('#lab-trade').waitFor({state:'detached'});
  await l('#st-scenario').getByText(/Case /).first().waitFor();
  console.log('Promoted case',winner.index+1);

  await open('atlantic');
  await menu('File',/New \/ Open/);
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
  await chooser.setFiles({name:'Fleet-study.json',mimeType:'application/json',buffer:file});
  await l('#st-new').waitFor();
  await study();
  await l('#lt-status').filter({hasText:/Archived values/}).waitFor();
  assert.deepEqual(await l('.lt-table tbody tr').allTextContents(),expected);
  assert.deepEqual(await run(),expected);
  const verified=JSON.parse(await download()).study;
  assert.deepEqual(verified.result.rows,rows);
  assert.deepEqual(errors,[]);
  if(save)await writeFile('output/Tidewatch-fleet-study.json',file);
  console.log('Clean browser reproduced the advanced study and every case at full precision.');
}catch(error){
  console.error(errors,await page?.locator('body').innerText().then(t=>t.slice(-1300)));
  await page?.screenshot({path:'.orbital-cache/unified-study-error.jpg'});
  throw error;
}finally{await browser?.close();await server.close();}
