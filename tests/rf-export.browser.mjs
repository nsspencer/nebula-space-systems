// RF dialog and data export exercised through the GUI on synthetic paths only.
import {chromium} from 'playwright-core';
import {startTrace} from './release-support.mjs';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out=process.env.ORBITAL_TEST_OUTPUT??'.orbital-cache/rf-export';
await mkdir(out,{recursive:true});
const server=process.env.RF_HOST?{url:process.env.RF_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page,finishTrace;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  finishTrace=await startTrace(page);
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const req=r.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);return r.abort();
    }
    return r.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  const l=s=>page.locator(s),f=(host,name)=>l(host+' [name="'+name+'"]');
  const button=(host,name)=>l(host).getByRole('button',{name,exact:true}).click();
  const menu=async (key,name)=>{
    await l('[data-menu="'+key+'"]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const shot=async name=>{await page.mouse.move(8,8);await page.screenshot({path:join(out,name+'.jpg'),quality:94});};
  const root='#sd-rf-operations',panel=l(root),input=k=>f(root,k);
  const click=name=>button(root,name);
  const x='#studio-export';
  let operationsRevision;
  async function exportFile(scope,key,format='json',modify){
    const bar=l('.rf-output[data-export-scope="'+scope+'"]');
    const selector=bar.locator('select');
    if(await selector.count())await selector.selectOption(key);
    await bar.locator('button').click();
    await f(x,'format').selectOption(format);
    if(format==='tsv')await f(x,'includeMeta').uncheck();
    if(modify)await modify();
    const [d]=await Promise.all([page.waitForEvent('download'),l('#se-download').click()]);
    const bytes=await readFile(await d.path());
    assert.ok(bytes.length>15);
    console.log(scope,key,format,bytes.length);
    await l('#se-close').click();await l(x).waitFor({state:'detached'});
    const text=bytes.toString('utf8');
    if(format==='png')assert.equal(bytes.readUInt32BE(0),0x89504e47);
    if(format!=='json')return text;
    const data=JSON.parse(text),run=data.metadata.run;
    assert.ok(run.inputs&&run.revision&&run.state,scope+' missing a captured run');
    assert.equal(data.metadata.dataset,key);
    if(['Paired study','Receiver timeline','Calibration'].includes(scope)){
      assert.equal(run.domain,'rf-operations');
      operationsRevision??=run.revision;
      assert.equal(run.revision,operationsRevision);
      assert.equal(JSON.parse(run.inputs).paths.length,3);
    }
    if(scope==='RF validation'){
      const request=JSON.parse(run.inputs);
      assert.equal(run.epoch,request.reference.epoch);
      assert.equal(request.reference.samples.length,19);
    }
    return data.rows;
  }
  const tree=name=>l('#st-list').getByRole('button',{name,exact:true});
  const close=host=>l(host+' .sd-head button').last().click();
  await page.goto(server.url+'/?studio=sable-system',{waitUntil:'domcontentloaded'});
  await panel.waitFor({timeout:45000});
  await input('legConstraints').selectOption('hop');
  await click('Run paired study');await input('inspectCase').waitFor({timeout:50000});
  const cases=await exportFile('Paired study','cases');
  assert.deepEqual(cases.map(r=>r.channels),[1,2,3]);
  await input('caseQuantity').selectOption('shortest');
  await input('caseRange').selectOption('auto');
  await shot('paired');
  assert.match(await exportFile('Paired study','cases','svg'),/Shortest lock/);
  assert.equal((await exportFile('Paired study','draws')).length,96);
  assert.equal((await exportFile('Paired study','paths')).length,9);
  await click('Channel timeline');
  await input('timelineRange').selectOption('full');
  await shot('timeline');
  const totals=await exportFile('Receiver timeline','allocation');
  const schedule=await exportFile('Receiver timeline','schedule');
  assert.equal(totals.length,3);
  for(const p of totals){
    const qualified=schedule.filter(r=>r.path===p.path&&r.RF_qualified);
    assert.ok(Math.abs(qualified.reduce((v,r)=>v+r.duration_s,0)-p.RF_qualified_s)<.00001);
    assert.ok(p.locked_s<=p.RF_qualified_s+.00001);
  }
  assert.match(await exportFile('Receiver timeline','schedule','svg'),/Receiver schedule/);
  await click('Calibration');
  await input('calibrationSeries').selectOption('both');
  await input('residualRange').selectOption('manual');
  await input('residualHalfRange').fill('0.2');
  assert.match(await panel.innerText(),/points outside/);
  await input('residualRange').selectOption('all');
  const all=await exportFile('Calibration','observations');
  assert.equal(new Set(all.map(r=>r.path)).size,3);
  assert.ok(all.some(r=>Number.isFinite(r.estimate_frequency_Hz)));
  await exportFile('Calibration','residuals','png');
  await exportFile('Calibration','tone','tsv');
  await exportFile('Calibration','statistics','html');
  await page.setViewportSize({width:390,height:844});
  const values=await exportFile('Calibration','residuals','json',async()=>{
    await f(x,'filename').fill('Receiver history');
    await f(x,'precision').fill('4');
    await shot('phone-export');
  });
  assert.ok(values.some(r=>Number.isFinite(r.estimate_error)));
  assert.ok(await panel.locator('.sd-body').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await page.setViewportSize({width:1620,height:1020});
  await close(root);
  await menu('Analysis',/Spectrum analyzer/);
  await l('#sd-spectrum .rf-foot').filter({hasText:/600 bins.*3 signals/}).waitFor({timeout:50000});
  assert.equal((await exportFile('Spectrum','trace')).length,600);
  const matrix=await exportFile('Spectrum','waterfall','tsv');
  assert.equal(matrix.trim().split('\n').length,281);
  assert.equal((await exportFile('Spectrum','contributions')).length,3);
  await exportFile('Spectrum','waterfall','png');
  await close('#sd-spectrum');
  if(!await l('#st-list').isVisible())await l('#st-tree-toggle').click();
  await tree('Ochre uplink').dblclick();
  await l('#sd-chain .sd-summary table tr').first().waitFor({timeout:50000});
  assert.ok((await exportFile('Route results','routes')).length>0);
  await l('#chain-profile-0').click();
  assert.ok((await exportFile('Link properties','profile')).length>25);
  await l('#link-analyze').click();
  await l('#link-volume').waitFor({timeout:50000});
  await exportFile('Pass budget','segments','png');
  assert.ok((await exportFile('Pass budget','sources')).length>1);
  const qualified=await exportFile('Pass budget','qualified');
  assert.ok(qualified.length&&qualified.every(r=>r.qualified===1));
  await l('#link-apply').click();await close('#sd-chain');
  await tree('Sable · Front end').dblclick();
  const dep=await exportFile('RF equipment','dependents');
  assert.equal(dep.length,3);
  await close('#sd-rf-equipment');
  await tree('Survey array').dblclick();
  await l('.rf-a-cut').waitFor();
  assert.equal((await exportFile('Antenna','cut')).length,1441);
  await exportFile('Antenna','pattern','png');
  assert.equal((await exportFile('Antenna','pattern')).length,120*159);
  await close('#sd-antenna');
  await menu('Analysis',/RF coverage/);
  await button('#sd-rf-study','Uncertainty & trades');
  await f('#sd-rf-study','draws').fill('4');
  await f('#sd-rf-study','levels').fill('');
  await l('#rf-study-run').click();
  await l('#rf-study-export').waitFor({timeout:35000});
  await f('#sd-rf-study','caseQuantity').selectOption('service');
  await exportFile('RF study','cases','png');
  assert.equal((await exportFile('RF study','draws')).length,4);
  await button('#sd-rf-study','Validation');
  await button('#sd-rf-study','Run comparison');
  await l('[data-export-scope="RF validation"]').waitFor({timeout:35000});
  const checks=await exportFile('RF validation','validation');
  assert.ok(checks.length&&checks.every(r=>r.failed===0&&r.checks>0));
  assert.deepEqual(errors,[]);
  console.log('Typed exports, shared constraints, calibration charts and receiver schedule verified.');
}catch(e){
  await finishTrace?.(e);
  console.error(errors,await page?.locator('.sd-notice,.rf-output small,.se-feedback').allInnerTexts());
  await page?.screenshot({path:join(out,'error.jpg')});
  throw e;
}finally{await finishTrace?.();await browser?.close();await server.close();}
