// Build a custom receiver-dependent field, move time, reuse it as a
// condition and open its intervals. No real catalog, observer or feeds.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import * as satellite from 'satellite.js';
import {start} from '../server.mjs';
import {studioExample} from '../public/studio-script.mjs';
import {newEngine} from '../public/lab-engine.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try {
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1600,height:980},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',entry=>{
    if(entry.type()==='error'&&!entry.text().startsWith('Failed to load resource'))errors.push(entry.text().slice(0,400));
  });
  page.setDefaultTimeout(10000);
  await page.route('**/api/updates',route=>route.fulfill({status:204}));
  await page.route('**/api/catalog',route=>route.fulfill({json:{
    elements:[['25544','TEST',Date.now(),15.5,.0001,51.6,50,0,70,0,0,0]],objects:{},owners:{},sources:[],offline:true,version:1,
  }}));
  await page.route('**/api/config',route=>route.fulfill({json:{observer:{label:'Test',latitude:0,longitude:0}}}));
  const click=id=>page.locator('#'+id).click();
  const button=(name,host='#st-inspect')=>page.locator(host).getByRole('button',{name,exact:true}).click();
  const byName=name=>page.locator('#calc-builder [name="'+name+'"]');
  const item=name=>page.locator('#st-list').getByRole('button',{name,exact:true});
  const shot=async name=>{if(process.env.MISSION_SHOTS)await page.screenshot({path:'.orbital-cache/builder-map-'+name+'.jpg',quality:94});};
  try {
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
    await page.locator('#st-list [data-key=elevation]').click();
    await button('Map signal');
    await click('cb-formula');
    assert.equal(await byName('ref-0').inputValue(),'elevation');
    await button('＋ Variable','#calc-builder');
    await byName('ref-1').selectOption('sunlight');
    const title='Adaptive horizon margin';
    await byName('name').fill(title);
    await byName('formula').fill('a - 20 + 5*b');
    await byName('unit').fill('°');
    await byName('unit').press('Tab');
    await byName('resultName').fill('Horizon margin');
    assert.equal(await byName('mode').inputValue(),'map');
    assert.equal(await byName('pointId').inputValue(),'point:atlantic');
    assert.equal(await byName('stat').inputValue(),'instant');
    await byName('spacing').fill('5');
    await page.waitForSelector('#cb-preview canvas');
    await shot('builder');
    await click('cb-apply');
    await page.waitForSelector('#st-plot .st-map');
    const oracle=await studioExample();
    const engine=newEngine(satellite);
    const t=oracle.start+3600000;
    await page.locator('#st-time').evaluate((node,t)=>{
      node.value=String(t);
      node.dispatchEvent(new Event('input',{bubbles:true}));
    },t);
    await page.waitForFunction(t=>Date.parse(document.querySelector('.st-grid-status time').dateTime)===t,t);
    await page.waitForTimeout(400);
    await shot('map');
    const [download]=await Promise.all([page.waitForEvent('download'),button('CSV','#st-plot')]);
    const lines=(await readFile(await download.path(),'utf8')).trim().split('\n').slice(1);
    const illumination=engine.run(oracle,{id:'sunlight',mode:'at',time:t}).value;
    for(const index of [0,53,Math.floor(lines.length/2),lines.length-1]) {
      const [latitude,longitude,heightKm,value]=lines[index].split(',').map(Number);
      const scenario=structuredClone(oracle);
      Object.assign(scenario.targets.find(p=>p.id==='atlantic'),{latitude,longitude,heightKm});
      const expected=engine.run(scenario,{id:'elevation',mode:'at',time:t}).value-20+5*illumination;
      assert(Math.abs(expected-value)<1e-8);
    }
    await page.selectOption('#st-rate','360');
    await click('st-play');
    await page.waitForFunction(t=>Date.parse(document.querySelector('.st-grid-status time').dateTime)>t+120000,t);
    await click('st-play');
    await item(title).click();
    await button('Use in calculation →');
    await page.locator('#cb-items [data-key=threshold]').click();
    await byName('threshold').fill('0');
    await byName('mode').selectOption('events');
    await byName('resultName').fill('Positive margin windows');
    await byName('stepSeconds').fill('30');
    await page.waitForSelector('#cb-preview canvas');
    await click('cb-apply');
    await page.waitForSelector('#st-plot tr td button');
    const intervals=await page.locator('#st-plot tr td button').count();
    assert(intervals>0);
    assert.equal(await page.locator('#st-plot button[aria-pressed=true]').first().innerText(),'Events');
    await shot('events');
    await page.locator('#st-plot tr td button').first().click();
    const eventStart=+await page.locator('#st-time').inputValue();
    const inside=eventStart+1000;
    const elevation=engine.run(oracle,{id:'elevation',mode:'at',time:inside}).value;
    const sun=engine.run(oracle,{id:'sunlight',mode:'at',time:inside}).value;
    assert(elevation-20+5*sun>=0);
    await click('st-edit-builder');
    assert.equal(await byName('mode').inputValue(),'events');
    await byName('mode').selectOption('table');
    await click('cb-apply');
    await page.waitForFunction(()=>document.querySelector('#st-plot button[aria-pressed=true]')?.textContent==='Table');
    await button('At cursor','#st-plot');
    assert.equal(await page.locator('#st-plot tr[aria-current=true]').count(),1);
    assert.deepEqual(errors,[]);
    console.log('Builder formula → '+lines.length+' map sites → verified values → 360× updates → '+intervals+' intervals → table and cursor passed.');
  } catch(error) {
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1050)));
    await shot('error');throw error;
  }
} finally {await browser?.close();await app.close();}
