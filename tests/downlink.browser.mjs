import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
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
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1480,height:950},reducedMotion:'reduce',serviceWorkers:'block'});
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:38,longitude:-77}}}));
  const l=s=>page.locator(s),chain=n=>l('#sd-chain [name="'+n+'"]'),field=n=>l('#sd-downlink [name="'+n+'"]');
  await page.goto(server.url+'/?studio=atlantic',{waitUntil:'domcontentloaded'});
  await l('#st-plot .sd-chart').waitFor({timeout:50000});
  await l('[data-menu="Insert"]').click();
  await l('.sd-popup').getByRole('menuitem',{name:/Relay chain/}).click();
  await chain('from').selectOption('sat:3000000010');
  await chain('to').selectOption('point:atlantic');
  await chain('mode').selectOption('adaptive');
  await chain('name').fill('Weather-aware test');
  await l('#chain-profile-0').click();
  await field('frequencyMHz').fill('12000');
  await field('rxMHz').fill('12000');
  await field('txPowerW').fill('2.5');
  await l('#link-analyze').click();
  await l('#link-volume').waitFor();
  const options=await l('#link-pass option').allInnerTexts();
  const best=options.map((text,i)=>({i,elevation:parseFloat(text.split('peak ')[1])})).sort((a,b)=>b.elevation-a.elevation)[0];
  await l('#link-pass').selectOption(String(best.i));
  await l('#sd-downlink output').filter({hasText:'Computing'}).waitFor({state:'hidden'});
  const clear=await l('#link-volume').innerText();
  assert.ok(!clear.startsWith('0 MB'),clear);
  if(process.env.SAVE_LINK_SHOT)await page.screenshot({path:'output/Adaptive-downlink.jpg',quality:95});
  await l('#sd-downlink summary').filter({hasText:'Weather and interference'}).click();
  await field('interferenceDbw').fill('-70');
  await l('#link-analyze').click();
  await l('#link-volume').waitFor();
  await l('#link-pass').selectOption(String(best.i));
  await l('#sd-downlink output').filter({hasText:'Computing'}).waitFor({state:'hidden'});
  assert.match(await l('#link-volume').innerText(),/^0 MB/);
  assert.match(await l('#sd-downlink article').innerText(),/Interference/);
  await field('interferenceDbw').fill('-300');
  await l('#link-apply').click();
  await l('#sd-chain').getByRole('button',{name:'Save & inspect'}).click();
  await l('#sd-chain .sd-summary table tr').first().waitFor({timeout:50000});
  await l('#sd-chain').getByRole('button',{name:'Usable rate'}).first().click();
  await l('#chain-profile-0').click();
  assert.equal(await field('txPowerW').inputValue(),'2.5');
  await page.setViewportSize({width:390,height:846});
  assert.ok(await l('#sd-downlink').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.deepEqual(errors,[]);
  console.log('Adaptive link saved and replayed. Clear pass',clear,'and strong interference yielded zero service.');
}catch(e){
  console.error(errors,await page?.locator('body').innerText().then(t=>t.slice(-900)));
  await page?.screenshot({path:'.orbital-cache/downlink-error.jpg'});
  throw e;
}finally{await browser?.close();await server.close();}
