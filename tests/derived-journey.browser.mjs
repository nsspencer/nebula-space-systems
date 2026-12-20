// Build a new orbit, station, derived measurement and event list using only Studio's GUI.
import assert from 'node:assert/strict';
import {roundTripStudy} from './journey-files.mjs';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
  page.setDefaultTimeout(14000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',entry=>{if(entry.type()==='error'&&!entry.text().startsWith('Failed to load resource'))errors.push(entry.text().slice(0,300));});
  await page.route('**/api/updates',route=>route.fulfill({status:204}));
  await page.route('**/api/catalog',route=>route.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',route=>route.fulfill({json:{observer:{label:'Test',latitude:0,longitude:0}}}));
  const locate=s=>page.locator(s),click=s=>locate(s).click();
  const button=(s,name)=>locate(s).getByRole('button',{name,exact:true}).click();
  const field=(s,name)=>locate(s+' [name="'+name+'"]');
  const step=name=>field('#cb-steps [data-active=true]',name),setting=name=>field('#cb-settings',name);
  const shot=async name=>{if(process.argv.includes('--shots'))await page.screenshot({path:'.orbital-cache/derived-'+name+'.jpg',quality:94});};
  async function add(term){
    await locate('#cb-search').fill(term);
    await locate('#cb-items button').filter({has:page.getByText(term,{exact:true})}).first().click();
  }
  try{
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded',timeout:45000});
    await page.waitForSelector('#orbit-view[data-phase="orbit"]',{timeout:45000});
    await field('#st-create','name').fill('Coastal link study');
    await field('#st-create','epoch').fill('2026-12-15T00:00');
    await field('#st-create','start').fill('2026-12-15T00:00');
    await field('#st-create','end').fill('2026-12-16T00:00');
    await button('#st-create','Create scenario');
    await click('#st-insert');await click('#st-vehicle');
    await field('#mission','vehicleName').fill('Tide 1');
    await field('#mission','perigeeKm').fill('550');
    await field('#mission','inclination').fill('51.6');
    await field('#mission','raan').fill('45');
    await field('#mission','anomaly').fill('0');
    await click('#vehicle-add');
    await locate('#st-list').getByRole('button',{name:'Tide 1',exact:true}).waitFor();
    await click('#st-insert');await click('#st-location');
    await field('#st-location-form','label').fill('Hampton');
    await field('#st-location-form','latitude').fill('37.04');
    await field('#st-location-form','longitude').fill('-76.34');
    await button('#st-location-form','Insert location');
    await locate('#st-list').getByRole('button',{name:'Hampton',exact:true}).waitFor();
    await click('#st-analysis');await click('#st-build');
    await add('Range rate');
    await step('ref-from').selectOption({label:'Hampton'});
    await step('ref-to').selectOption({label:'Tide 1'});
    await click('#cb-formula');
    await step('name').fill('Closing speed');
    await step('var-0').fill('rate');
    await step('formula').fill('-rate');
    await step('unit').fill('km/s');
    await locate('#cb-preview canvas').first().waitFor();
    await shot('formula');
    await add('Threshold');
    await step('name').fill('Fast approach');
    await step('threshold').fill('2');
    await add('Geometric access');
    await step('ref-from').selectOption({label:'Hampton'});
    await step('ref-to').selectOption({label:'Tide 1'});
    await step('mask').fill('10');
    await add('Intersection');
    await step('name').fill('Approach above mask');
    await button('#cb-settings','Only show Approach above mask');
    assert.equal(await locate('#cb-settings .cb-channel').count(),1);
    await setting('mode').selectOption('events');
    await setting('resultName').fill('Approach contacts');
    await setting('stepSeconds').fill('10');
    await locate('#cb-preview canvas').first().waitFor();
    const summary=locate('#cb-preview .cb-events summary');
    assert.match(await summary.innerText(),/^6 events/);
    await summary.click();
    const inspect=locate('#cb-preview .cb-events select');
    assert.equal(await inspect.locator('option').count(),6);
    await inspect.selectOption('1');
    await inspect.scrollIntoViewIfNeeded();
    await shot('before');
    const rows=locate('#st-plot table tr').filter({hasText:'Approach above mask'});
    await click('#cb-apply');
    await rows.first().waitFor();
    await shot('events');
    assert.equal(await rows.count(),6);
    const spans=await Promise.all((await rows.all()).map(async row=>{
      const cells=await row.locator('td').allTextContents();
      return [cells[1],cells[2]].map(s=>Date.parse(s.replace(' ','T')+'Z'));
    }));
    assert.equal(await locate('#st-plot table tr').count(),7);
    assert.ok(spans.some(([a,b])=>b-a<540000),'a contact shorter than the coarse preview spacing');
    await click('#st-edit-builder');
    await locate('#calc-builder [name=newReport]').check();
    await click('#cb-channel');
    await locate('#cb-items button').filter({hasText:'Closing speed'}).click();
    await button('#cb-settings','Only show Closing speed');
    await setting('mode').selectOption('table');
    await setting('resultName').fill('In-pass closing rate');
    await setting('intervalId').selectOption({label:'Approach above mask'});
    await setting('eventStep').fill('10');
    await setting('stepSeconds').fill('5');
    await locate('#cb-preview canvas').first().waitFor();
    await locate('#cb-preview canvas').first().scrollIntoViewIfNeeded();await shot('during');
    assert.equal(await setting('previewPass').locator('option').count(),7);
    await setting('previewPass').selectOption('0');
    assert.equal(await locate('#cb-preview input[type=range]').getAttribute('max'),'7');
    await locate('#cb-preview canvas').first().scrollIntoViewIfNeeded();await shot('detail');
    const sampleCount=+(await locate('#cb-samples').innerText()).match(/\d+/)[0];
    assert.ok(sampleCount>6&&sampleCount<500);
    await click('#cb-apply');
    await locate('#st-plot table tr td').first().waitFor();
    const [download]=await Promise.all([page.waitForEvent('download'),button('#st-plot','CSV')]);
    const csv=(await readFile(await download.path(),'utf8')).trim().split(/\r?\n/);
    assert.equal(csv.length-1,sampleCount);
    const samples=csv.slice(1).map(line=>line.replaceAll('"','').split(','));
    for(const [stamp,name,pass,start,end,speed] of samples){
      const [a,b]=spans[+pass-1];
      assert.equal(name,'Approach above mask');
      assert.equal(Date.parse(start),a);assert.equal(Date.parse(end),b);
      assert.ok(a<=Date.parse(stamp)&&Date.parse(stamp)<=b);
      assert.ok(+speed>=1.999,'approach exceeds the threshold within timing tolerance');
    }
    await click('#st-save');
    await locate('#st-status').filter({hasText:'Saved'}).waitFor();
    await click('#st-edit-builder');
    assert.equal(await field('#cb-settings','intervalId').locator('option:checked').innerText(),'Approach above mask');
    assert.equal(await setting('eventStep').inputValue(),'10');
    await click('#cb-close');
    await locate('.sd-tablist button').filter({hasText:'Approach contacts'}).click();
    assert.equal(await rows.count(),6);
    await locate('.sd-tablist button').filter({hasText:'In-pass closing rate'}).click();
    await button('#st-plot','Passes');
    assert.equal(await locate('#st-plot table tr').count(),7);
    await shot('passes');
    await button('#st-plot','Plot');
    const axis=locate('#st-plot').getByLabel('Displayed time range');
    await axis.waitFor();
    assert.equal(await axis.inputValue(),'passes');
    assert.equal(await axis.locator('option').count(),8);
    await shot('chart');
    await axis.selectOption('0');
    assert.match(await axis.locator('option:checked').innerText(),/^Pass 1 /);
    await shot('chart-detail');
    await axis.selectOption('full');assert.equal(await axis.inputValue(),'full');
    await axis.selectOption('passes');assert.equal(await axis.inputValue(),'passes');
    await roundTripStudy(page,'derived');
    await axis.waitFor();
    assert.equal(await axis.inputValue(),'passes');
    console.log('Created Tide 1 and Hampton from scratch, verified six approach windows, '+sampleCount+' gated samples, CSV and editable report domain.');
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1120)));await shot('failure');throw e;
  }
}finally{await browser?.close();await app.close();}
