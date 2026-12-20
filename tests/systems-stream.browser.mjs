// Exercise the spacecraft program through Studio properties.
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
].find(p=>p&&existsSync(p));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  const compact=process.env.ORBITAL_TEST_RENDERER==='compact';
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11',...(compact?['--disable-gpu-compositing']:[])]:[]});
  const page=await browser.newPage({viewport:{width:1536,height:1010},reducedMotion:'reduce',serviceWorkers:'block'});
  const timer=setTimeout(()=>browser.close().catch(()=>{}),160000);timer.unref();
  page.once('crash',()=>browser.close().catch(()=>{}));
  if(compact)await page.setViewportSize({width:740,height:660});
  const errors=[];
  page.on('pageerror',error=>{console.error(error.message.slice(0,200));errors.push(error.message);});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],version:1,offline:true}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:38,longitude:-77}}}));
  const loc=selector=>page.locator(selector);
  const button=(selector,name)=>loc(selector).getByRole('button',{name,exact:true}).click();
  page.setDefaultTimeout(11000);
  try{
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    await loc('#st-create').waitFor({timeout:45000});
    for(const [field,v] of Object.entries({name:'Solar drag demonstration',epoch:'2026-01-01T00:00',start:'2026-01-01T00:00',end:'2026-01-01T01:45'}))
      await loc('#st-create [name='+field+']').fill(v);
    await loc('#st-create [type=submit]').click();
    const q=k=>loc('#vehicle-form [name='+k+']'),seq='#vehicle-sequence';
    await loc('#st-insert').click();await loc('#st-vehicle').click();
    await button('#vehicle-presets','Low Earth');
    await q('vehicleName').fill('Surveyor');
    await q('anomaly').fill('150');
    await q('attitude').selectOption('lvlh');
    await loc('#vehicle-add').click();
    const sat=loc('#st-list [data-key^="sat:"]').filter({hasText:'Surveyor'}).first(),prop='#sd-properties',tool='#sd-vehicle-systems';
    const field=k=>loc(prop+' [name="'+k+'"]'),settings=k=>loc(tool+' [name="'+k+'"]');
    const out=process.env.ORBITAL_TEST_OUTPUT??'.';
    const shot=name=>page.screenshot({path:join(out,name+'.jpg'),quality:92});
    const systems=async()=>{
      await sat.click();
      await loc('[data-menu="Analysis"]').click();
      await loc('.sd-popup').getByRole('menuitem',{name:/Spacecraft systems/}).click();
      await loc(tool).waitFor();
    };
    await systems();
    await settings('modelName').fill('Extended attitude test');
    await settings('spanS').fill('6200');
    await settings('stepS').fill('0.01');
    await settings('sampleS').fill('0.25');
    const estimate=await loc(tool+' .vs-summary').innerText();
    console.log(estimate);
    assert.match(estimate,/620,000 steps/);
    assert.match(estimate,/24,801 samples/);
    await shot('workload');
    await loc('#vs-run').click();
    await page.waitForTimeout(500);
    await button(tool,'Stop');
    await loc(tool).getByText('Stopped.',{exact:true}).waitFor();
    const started=Date.now();
    await loc('#vs-run').click();
    await loc(tool+' .vs-cards').waitFor({timeout:115000});
    console.log('Run and render',Date.now()-started,'ms');
    const slider=loc(tool+' [aria-label="Inspect recorded sample"]');
    assert.equal(await slider.getAttribute('max'),'24800');
    await slider.fill('19216');
    await slider.scrollIntoViewIfNeeded();
    assert.match(await loc(tool+' .vs-cursor output').innerText(),/01:20:04/);
    await shot('cursor');
    console.log(await loc(tool).getByText(/Completed locally/).innerText());
    await settings('source').selectOption('attitude');
    await loc('#vs-export').click();
    await loc('#studio-export [name=format]').selectOption('csv');
    await loc('#studio-export [name=includeMeta]').uncheck();
    const [file]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
    const lines=(await readFile(await file.path(),'utf8')).trim().split(/\r?\n/);
    assert.equal(lines.length,24802);
    assert.match(lines.at(-1),/01:43:20/);
    console.log(lines.length-1,'exported records',lines.at(-1).slice(0,32));
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(e,errors);
    await page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT??'.','failed.jpg'),timeout:4000}).catch(()=>{});
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}






