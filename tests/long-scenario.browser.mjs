import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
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
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1440,height:1030},reducedMotion:'reduce'});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('response',r=>{if(r.status()>=400&&r.url().endsWith('.mjs'))console.error(r.status(),r.url());});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[['25544','ISS (TEST)',Date.now(),15.5,.0001,51.6,50,0,70,0,0,0]],
    objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test',latitude:10,longitude:22}}}));
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  const l=s=>page.locator(s),click=s=>l(s).click();
  const button=(scope,name)=>l(scope).getByRole('button',{name,exact:true}).click();
  try{
    await l('#orbit-view[data-phase="orbit"]').waitFor({timeout:45000});
    const name='Annual survey';
    await l('#st-create [name=name]').fill(name);
    await l('#st-create [name=epoch]').fill('2026-11-01T00:00');
    await button('#st-create','365 d');
    assert.match(await l('#st-create output').innerText(),/365 d/);
    assert.equal(await l('#st-create [name=end]').inputValue(),'2027-11-01T00:00');
    await click('#st-create [type=submit]');
    await click('#st-insert');await click('#st-vehicle');
    await l('#mission [name=vehicleName]').fill('Mapper');
    await l('#mission [name=propagator]').selectOption('two-body');
    await click('#vehicle-add');
    const sat=l('#st-list [data-key^="sat:"]').first();
    await sat.waitFor();
    const id=await sat.getAttribute('data-key');
    await click('#st-clock');
    await l('.sd-jump input').fill('2027-09-09T19:30:00.125');
    await button('.sd-jump','Go to UTC');
    const checkTime=async()=>assert.equal(await l('#st-time').inputValue(),String(Date.parse('2027-09-09T19:30:00.125Z')));
    await checkTime();
    await click('#st-files');
    await l('#st-dates [name=end]').fill('2028-01-15T06:00');
    await click('#st-dates [type=submit]');
    await page.waitForFunction(()=>document.querySelector('#st-time').max===String(Date.parse('2028-01-15T06:00Z')));
    await checkTime();
    await click('#st-script');
    await l('#st-source').fill('add shadow eclipse '+JSON.stringify({name:'In eclipse',refs:{satellite:id}}));
    await click('#st-execute');
    await click('#st-list [data-key="shadow"]');
    await button('#st-inspect','Pin on timeline');
    await l('.sd-lane canvas').waitFor({timeout:45000});
    assert.match(await l('.sd-timebar').innerText(),/2028-01-15/);
    await button('.sd-timebar','Next event');
    const next=+await l('#st-time').inputValue();
    assert.ok(next>Date.parse('2027-09-09T19:30:00.125Z'));
    await button('.sd-timebar','Previous event');
    assert.ok(+await l('#st-time').inputValue()<next);
    await button('.sd-timebar','Next event');
    await click('#st-save');
    await page.waitForFunction(()=>document.getElementById('st-status').textContent.startsWith('Saved'));
    await page.reload({waitUntil:'domcontentloaded'});
    await l('.st-files button').filter({hasText:name}).click({timeout:45000});
    await sat.waitFor();
    assert.equal(await l('#st-time').getAttribute('max'),String(Date.parse('2028-01-15T06:00Z')));
    assert.equal(+await l('#st-time').inputValue(),next);
    await l('.sd-lane canvas').waitFor({timeout:45000});
    await l('#st-time').press('End');
    await page.waitForFunction(()=>document.getElementById('st-clock').textContent.includes('2028-01-15 06:00:00'));
    assert.deepEqual(errors,[]);
    console.log('Created 365 d scenario, jumped to subsecond UTC, extended into 2028, navigated dense eclipse lane, saved and reloaded exact time and scrubbed to stop.');
  }catch(error){
    console.error(errors,await l('#st-status').allInnerTexts(),await l('#st-inspect').allInnerTexts().then(t=>t.join('').slice(0,500)));
    await page.screenshot({path:'.orbital-cache/long-scenario-error.jpg'});
    throw error;
  }
}finally{await browser?.close();await app.close();}
