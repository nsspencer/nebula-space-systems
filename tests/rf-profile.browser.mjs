// Reuse a saved route on a different station, then check the saved budget in the GUI.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1490,height:940},reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:38,longitude:-77}}}));
  const l=s=>page.locator(s),chain=name=>l('#sd-chain [name='+name+']');
  const click=(parent,name)=>l(parent).getByRole('button',{name,exact:true}).click();
  const insert=async name=>{
    await l('[data-menu=Insert]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  await page.goto(app.url+'/?studio=aster-rf',{waitUntil:'domcontentloaded'});
  await l('#sd-spectrum .sd-body[data-measured]').waitFor({timeout:50000});
  await click('#sd-spectrum','Close Spectrum analyzer');
  await insert(/Ground location/);
  for(const [key,value] of Object.entries({label:'Synthetic beta',longitude:1,latitude:0,height:0}))
    await l('#st-location-form [name='+key+']').fill(String(value));
  await click('#st-location-form','Insert location');
  await l('#sd-open-access').waitFor();
  await insert(/RF antenna/);
  await l('#sd-antenna [name=parent]').selectOption({label:'Synthetic beta'});
  const beta=await l('#sd-antenna [name=parent]').inputValue();
  await l('#sd-antenna [name=name]').fill('Beta antenna');
  await click('#sd-antenna','Insert antenna');
  await l('.rf-antenna-caption').filter({hasText:'Beta antenna'}).waitFor();
  await insert(/RF link/);
  assert.equal(await chain('name').inputValue(),'Synthetic beta → Aster 01');
  await chain('name').fill('Beta to Aster');
  const tx=l('#chain-tx-0'),rx=l('#chain-rx-0');
  const copy=async()=>{
    await l('#chain-reuse-0').selectOption('uplink-path1-hop1-rate');
    await l('#chain-copy-0').click();
  };
  await chain('from').selectOption('point:calibration');
  await chain('to').selectOption('sat:3000000041');
  assert.equal(await chain('name').inputValue(),'Beta to Aster');
  await copy();
  assert.equal(await tx.inputValue(),'beacon-dish');
  assert.equal(await rx.inputValue(),'survey-array');
  await chain('from').selectOption(beta);
  assert.equal(await tx.inputValue(),'');
  assert.equal(await rx.inputValue(),'survey-array');
  await copy();
  assert.equal(await tx.inputValue(),'');
  assert.equal(await rx.inputValue(),'survey-array');
  await tx.selectOption({label:'Beta antenna'});
  const mount=await tx.inputValue();
  assert.ok(mount&&mount!=='beacon-dish');
  await copy();
  assert.equal(await tx.inputValue(),mount);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await l('#sd-chain .sd-body').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await page.setViewportSize({width:1490,height:940});
  if(process.env.RF_COPY_SHOT)await page.screenshot({path:'.orbital-cache/rf-copy.jpg',quality:94});
  await l('#chain-profile-0').click();
  const field=name=>l('#sd-downlink [name='+name+']');
  assert.equal(await field('service').inputValue(),'passive');
  assert.equal(await field('signal-powerDbw').count(),2);
  assert.equal(await field('rxAntennaId').inputValue(),'survey-array');
  assert.equal(await field('txAntennaId').inputValue(),mount);
  await field('frequencyMHz').fill('2200.04');
  await l('#link-apply').click();
  await click('#sd-chain','Save & inspect');
  await l('#sd-chain [aria-label="Close Chain properties"]').waitFor();
  assert.equal(await chain('from').inputValue(),beta);
  assert.equal(await tx.inputValue(),mount);
  assert.equal(await rx.inputValue(),'survey-array');
  await l('#chain-profile-0').click();
  assert.equal(await field('frequencyMHz').inputValue(),'2200.04');
  await click('#sd-downlink','Cancel');
  await chain('to').selectOption(beta);
  await chain('from').selectOption('sat:3000000041');
  assert.equal(await tx.inputValue(),'survey-array');
  assert.equal(await rx.inputValue(),mount);
  assert.deepEqual(errors,[]);
  console.log('RF profile copy, changed endpoint, antenna assignment, profile edit, save, reversal and phone layout passed.');
}catch(error){
  console.error(await page?.locator('body').innerText().then(s=>s.slice(-1200)));
  await page?.screenshot({path:'.orbital-cache/rf-copy-error.jpg',quality:90});
  throw error;
}finally{await browser?.close();await app.close();}
