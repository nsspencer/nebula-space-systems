import {readFile} from 'node:fs/promises';
import {parse} from 'csv-parse/sync';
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
const app=process.env.TIDEWATCH_HOST?{url:process.env.TIDEWATCH_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1536,height:928},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',msg=>{
    if(msg.type()==='error'&&/shader|webglprogram/i.test(msg.text()))errors.push(msg.text());
  });
  const l=s=>page.locator(s);
  await page.route('**/*',route=>{
    const request=route.request();
    if(!['GET','HEAD'].includes(request.method())||request.url().includes('/api/studio-study')){
      errors.push(request.method()+' '+new URL(request.url()).pathname);
      return route.abort();
    }
    return route.continue();
  });
  if(!process.env.TIDEWATCH_HOST){
    await page.route('**/api/updates',r=>r.fulfill({status:204}));
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:37.93,longitude:-75.47}}}));
  }
  const button=(host,name)=>l(host).getByRole('button',{name,exact:true}).click();
  async function download(host,name,file){
    const [data]=await Promise.all([page.waitForEvent('download'),button(host,name)]);
    const local='.orbital-cache/tidewatch-fleet-'+file;
    await data.saveAs(local);
    return readFile(local,'utf8');
  }
  const fromCsv=text=>parse(text,{columns:true,skip_empty_lines:true});
  const map=l('#st-plot .st-map');
  page.setDefaultTimeout(20000);
  try{
    await page.goto(app.url+'/?studio=tidewatch-fleet',{waitUntil:'domcontentloaded'});
    await map.waitFor({timeout:150000});
    await button('#st-plot','Expand');
    const panel=l('#st-plot .st-delivery');
    assert.deepEqual(await panel.locator('strong').allTextContents(),['100.00%','100.00%','86.71%','54.07%']);
    const rows=fromCsv(await download('.st-coverage-head','CSV','coverage.csv'));
    assert.equal(rows.filter(v=>v.type==='cell').length,30);
    await page.screenshot({path:'output/Tidewatch-fleet-map.jpg',quality:92});
    await panel.locator('button').click();
    const images=fromCsv(await download('.st-ledger','CSV','images.csv'));
    assert.equal(images.length,29);
    assert.equal(images.filter(i=>i.arrival_utc).length,10);
    assert.equal(images.filter(i=>i.station_id==='inuvik'&&i.arrival_utc).length,5);
    await l('.st-ledger tbody tr').nth(4).locator('button').first().click();
    await page.screenshot({path:'output/Tidewatch-fleet-ledger.jpg',quality:92});
    await l('.st-ledger select').selectOption('Incomplete');
    assert.equal((await l('.st-ledger tbody tr:visible').count()),3);
    await button('.st-ledger','Close');
    await map.click();
    await button('#st-plot','Contacts');
    await l('#st-plot .st-asset-status summary').waitFor();
    assert.equal(await l('#st-plot .st-asset-status span').count(),3);
    await button('#st-plot','← Map');
    await l('#st-list [data-key^="coverage:"]').filter({hasText:'Daylight to ground'}).first().click();
    await l('#st-edit-coverage').click();
    assert.equal(await l('#delivery-enable').isChecked(),true);
    assert.equal(await l('#delivery-deadlineS').inputValue(),'1800');
    assert.equal(await l('.delivery-stations input:checked').count(),2);
    assert.equal(await l('#study-sensor').inputValue(),'@assets');
    await l('#delivery-deadlineS').fill('500');
    await l('#study-delivery summary').click();
    await l('#delivery-rateMbps').fill('24');
    await l('#delivery-chargeW').scrollIntoViewIfNeeded();
    await page.screenshot({path:'.orbital-cache/fleet-editor.jpg',quality:92});
    await l('#mission-apply').click();
    await l('#st-edit-coverage').click();
    assert.equal(await l('#delivery-deadlineS').inputValue(),'500');
    assert.equal(await l('#delivery-rateMbps').inputValue(),'24');
    await l('#study-run').click();
    await l('#report-rerun').waitFor({timeout:150000});
    await l('#report-edit').click();
    assert.equal(await l('.delivery-stations input:checked').count(),2);
    assert.equal(await l('#delivery-rateMbps').inputValue(),'24');
    assert.deepEqual(errors,[]);
    console.log('Client-only fleet delivered 10 images across two stations, replayed the ledger, edited the policy and restored the report.');
  }catch(e){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1300)));
    await page.screenshot({path:'.orbital-cache/fleet-error.jpg',quality:84});
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}
