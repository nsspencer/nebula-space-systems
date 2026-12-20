// Browser-only calibration and RF profile editing on a simulated Sable signal.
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
  const l=s=>page.locator(s);
  const click=(parent,name)=>l(parent).getByRole('button',{name,exact:true}).click();
  await page.route('**/*',r=>{
    if(!['GET','HEAD'].includes(r.request().method())){errors.push('Unexpected upload');return r.abort();}
    return r.fallback();
  });
  await page.goto(app.url+'/?studio=sable',{waitUntil:'domcontentloaded'});
  await l('#sd-spectrum .sd-body[data-measured]').waitFor({timeout:60000});
  await click('#sd-spectrum','Close Spectrum analyzer');
  await l('#st-list').getByRole('button',{name:'Ochre uplink',exact:true}).dblclick();
  await l('#chain-profile-0').click();
  const panel=l('#sd-downlink'),section=k=>panel.locator('details[data-section='+k+']');
  const expand=k=>section(k).locator(':scope > summary').click();
  const field=k=>panel.locator('[name=rf-'+k+']');
  await expand('source');
  await field('source-model').selectOption('cosine');
  await field('source-rolloff').fill('.4');
  await field('source-offsetHz').fill('25');
  await expand('filter');
  await field('filter-model').selectOption('table');
  const file=section('filter').locator('input[type=file]');
  await file.setInputFiles({name:'example.csv',mimeType:'text/csv',buffer:Buffer.from('-50,-30\n0,0\n50,-30')});
  await section('filter').getByText('Loaded example.csv').waitFor();
  assert.match(await section('filter').innerText(),/50\.05 kHz/);
  await expand('receiver');
  await field('receiver-prefilter').selectOption('true');
  await field('receiver-adcBits').fill('14');
  await field('receiver-fullScaleDbw').fill('-70');
  await section('receiver').locator('summary').filter({hasText:'Cascade'}).click();
  await field('receiver-stages').fill('20,1.5\n9,4');
  await expand('quality');
  await field('quality-packetBits').fill('2048');
  await expand('relay');
  await field('relay-mode').selectOption('analog');
  await field('relay-upstreamCnrDb').fill('25');
  await l('#link-analyze').click();
  await l('#link-volume').waitFor({timeout:50000});
  console.log(await l('#link-volume').innerText());
  await page.setViewportSize({width:390,height:844});
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.setViewportSize({width:1490,height:940});
  await l('#link-apply').click();
  await click('#sd-chain','Save & inspect');
  await l('#sd-chain .sd-summary table tr').first().waitFor({timeout:50000});
  await l('#chain-profile-0').click();
  for(const [key,expected] of Object.entries({'source-model':'cosine','filter-model':'table','receiver-prefilter':'true',
    'receiver-adcBits':'14','quality-packetBits':'2048','relay-upstreamCnrDb':'25'})){
    assert.equal(await field(key).inputValue(),expected);
  }
  assert.deepEqual(errors,[]);
  console.log('Sable signal, measured filter import, RF cascade, ADC, quality, analog relay, calculation, profile save and mobile passed.');
}catch(e){
  console.error(await page?.locator('body').innerText().then(s=>s.slice(-450)));
  await page?.screenshot({path:'.orbital-cache/electronics-error.jpg',quality:90});
  throw e;
}finally{await browser?.close();await app.close();}
