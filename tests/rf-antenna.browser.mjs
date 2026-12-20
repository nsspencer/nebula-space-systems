// Verify standalone and paired antennas in a clean, local, offline Studio.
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
  const page=await browser.newPage({viewport:{width:1500,height:940},reducedMotion:'reduce',serviceWorkers:'block'});
  // Capture failures even if a GPU reset leaves page evaluation unresponsive.
  const watchdog=setTimeout(()=>browser.close().catch(()=>{}),150000);
  watchdog.unref();
  page.once('crash',()=>{console.error('Chrome renderer crashed');browser.close().catch(()=>{});});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',entry=>{if(/shader error|shader failed|WebGLProgram: Shader Error/i.test(entry.text()))errors.push(entry.text());});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],version:1,offline:true}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:38,longitude:-77}}}));
  const l=s=>page.locator(s);
  const button=(s,name)=>l(s).getByRole('button',{name,exact:true}).click();
  const field=n=>l('#sd-antenna [name="'+n+'"]');
  const insert=async name=>{
    await l('[data-menu="Insert"]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  page.setDefaultTimeout(12000);
  try{
    const desktop=page.viewportSize();
    if(compact)await page.setViewportSize({width:740,height:660});
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    if(compact){
      await page.waitForSelector('#st-list [data-key="sat:3000000010"]',{state:'attached',timeout:60000});
      await page.setViewportSize(desktop);
      if(!await page.locator('#st-tree').isVisible())await page.locator('#st-tree-toggle').click();
    }
    await l('#st-plot .st-traces canvas').first().waitFor({timeout:50000});
    const sat='sat:3000000010',site='point:atlantic';
    await l('#st-list [data-key="'+sat+'"]').first().click();
    await insert(/RF antenna/);
    assert.equal(await field('parent').inputValue(),sat);
    await field('name').fill('Survey array');
    await field('model').selectOption('array');
    await field('steerOffDeg').fill('15');
    await field('steerAzDeg').fill('35');
    await l('#sd-antenna summary').filter({hasText:'Mount and pointing'}).click();
    await field('mountFrame').selectOption('bus');
    await field('rateDegS').fill('3');await field('acceleration').fill('0.4');
    await field('stepSeconds').fill('1');
    await l('#sd-antenna .rf-a-actions button.primary:enabled').waitFor();
    const preview=l('#sd-antenna .rf-a-view');
    const before=await preview.screenshot();
    await preview.press('ArrowLeft');
    await preview.press('ArrowLeft');
    assert.notDeepEqual(await preview.screenshot(),before);
    const [sample]=await Promise.all([page.waitForEvent('download'),button('#sd-antenna','Save cut CSV')]);
    assert.equal((await readFile(await sample.path(),'utf8')).trim().split('\n').length,1442);
    await field('previewMHz').fill('3300');
    await l('#sd-antenna .rf-a-title').filter({hasText:'3300 MHz'}).waitFor();
    assert.equal(await field('frequencyMHz').inputValue(),'2200');
    await field('previewMHz').fill('');
    await l('#sd-antenna .rf-a-title').filter({hasText:'2200 MHz'}).waitFor();
    if(process.env.RF_ANTENNA_SHOTS)await page.screenshot({path:'output/RF-antenna.jpg',quality:95});
    await button('#sd-antenna','Insert antenna');
    await l('.rf-antenna-caption').filter({hasText:'Survey array'}).waitFor();
    const item=l('#st-list [data-key^=antenna-]').first();
    await item.dblclick();
    assert.equal(await field('steerAzDeg').inputValue(),'35');
    assert.equal(await field('acceleration').inputValue(),'0.4');
    assert.equal(await field('mountFrame').inputValue(),'bus');
    await page.setViewportSize({width:390,height:844});
    assert.ok(await l('#sd-antenna .sd-body').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
    await page.setViewportSize({width:1500,height:940});
    await button('#sd-antenna','Cancel');
    await insert(/RF antenna/);
    await field('parent').selectOption(site);
    await field('name').fill('Ground feed');
    await field('model').selectOption('measured');
    await field('patternFile').setInputFiles({name:'pattern.csv',mimeType:'text/csv',buffer:Buffer.from('2200,0,0,22\n2200,0,75,-10\n2200,0,180,-25')});
    await l('#sd-antenna .rf-a-actions').filter({hasText:'22.00 dBi'}).waitFor();
    await button('#sd-antenna','Insert antenna');
    await l('.rf-antenna-caption').filter({hasText:'Ground feed'}).waitFor();
    await insert(/RF link/);
    await l('#sd-chain [name=from]').selectOption(sat);
    await l('#sd-chain [name=to]').selectOption(site);
    await l('#chain-profile-0').click();
    await l('#sd-downlink [name=frequencyMHz]').fill('2200');
    await l('#sd-downlink [name=rxMHz]').fill('2200');
    await l('#sd-downlink summary').filter({hasText:'Antennas and polarization'}).click();
    await l('#sd-downlink [name=txAntennaId]').selectOption({label:'Survey array'});
    await l('#sd-downlink [name=rxAntennaId]').selectOption({label:'Ground feed'});
    await l('#link-apply').click();
    await button('#sd-chain','Insert RF link');
    await l('.rf-antenna-caption').nth(1).waitFor();
    const [a,b]=await l('.rf-antenna-caption').evaluateAll(list=>list.map(el=>el.getBoundingClientRect().toJSON()));
    assert.ok(a.bottom<=b.top);
    if(process.env.RF_ANTENNA_SHOTS){
      await button('#st-plot','Fold');
      await page.mouse.move(730,444);
      await page.mouse.wheel(0,-1250);
      await page.waitForTimeout(600);
      await page.mouse.down();await page.mouse.move(610,480,{steps:18});await page.mouse.up();
      await page.waitForTimeout(850);
      await page.screenshot({path:'output/RF-antenna-globe.jpg',quality:95});
    }
    assert.deepEqual(errors,[]);
    console.log('Orbiting antenna preview, CSV, measured gain, linked TX and RX layers, mobile layout and reload from definition passed.');
  }catch(e){
    console.error(errors,(await page.locator('body').innerText()).slice(-1200));
    await page.screenshot({path:'.orbital-cache/antenna-failure.jpg'});
    throw e;
  }
}finally{await browser?.close();await app.close();}
