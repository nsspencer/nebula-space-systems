// Exercise diagnostic filters, user budgets, export and the worker from a
// clean browser. All analysis requests must stay local to the browser.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {launchOptions} from './live-navigation-fixture.mjs';
import {startTrace} from './release-support.mjs';
import {start} from '../server.mjs';
const dir=process.env.ORBITAL_TEST_OUTPUT||'output/GMAT';
await mkdir(dir,{recursive:true});
const app=await start({host:'127.0.0.1',port:0,offline:true});
let browser,page,finish;
try{
  browser=await chromium.launch(launchOptions);
  page=await browser.newPage({viewport:{width:1590,height:1030},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  finish=await startTrace(page);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(20000);
  await page.route('**/*',r=>{
    const req=r.request();
    if(!req.url().startsWith(app.url+'/')||!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);return r.abort();
    }
    return r.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
  await page.locator('#st-plot .st-traces canvas').first().waitFor({timeout:60000});
  await page.locator('[data-menu=Analysis]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/Validation dashboard/}).click();
  await page.locator('#sd-validation').getByRole('button',{name:/GMAT checks/}).click();
  const host=page.locator('#sd-gmat');
  const button=name=>host.getByRole('button',{name,exact:true});
  const save=async(name,b)=>{
    const [d]=await Promise.all([page.waitForEvent('download'),b.click()]);
    const path=join(dir,name);
    await d.saveAs(path);return readFile(path,'utf8');
  };
  await button('Run checks').click();
  await host.getByText(/120 \/ 120 within/).waitFor();
  const result=JSON.parse(await save('validation.json',button('Save JSON')));
  assert.equal(result.gates,120);
  assert.equal(result.failures,0);
  assert.equal(result.rows.length,276);
  await host.screenshot({path:join(dir,'checks.png')});
  await button('Show diagnostics').click();
  await host.getByText('Lunar orientation',{exact:true}).waitFor();
  await host.screenshot({path:join(dir,'diagnostic.png')});
  await button('Export table…').click();
  await page.locator('#studio-export [name=format]').selectOption('csv');
  const csv=await save('validation.csv',page.locator('#se-download'));
  const metadata=JSON.parse(csv.split('\n')[0].replace(/^\uFEFF?# Nebula Space Systems /,''));
  assert.equal(metadata.run.revision,result.run.revision);
  assert.equal(metadata.run.state,'frozen');
  assert.match(csv,/Signed X/);assert.match(csv,/Lunar orientation/);
  await page.keyboard.press('Escape');
  await host.locator('details summary').click();
  await host.locator('[name=positionM]').fill('0');
  assert.equal(await button('Save JSON').count(),0);
  await button('Run checks').click();
  await host.getByText(/[1-9]\d* over budget/).waitFor();
  assert.deepEqual(errors,[]);
  console.log('GMAT and Orekit checks GUI passed',result.gates,result.rows.length);
}catch(e){
  await finish?.(e);
  if(page)await page.screenshot({path:join(dir,'failure.png')}).catch(()=>{});
  throw e;
}finally{await finish?.();await browser?.close();await app.close();}
