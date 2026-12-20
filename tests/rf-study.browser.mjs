import {chromium} from 'playwright-core';
import {startTrace} from './release-support.mjs';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {inspectStudy} from './open-study-check.mjs';
import {parse} from 'csv-parse/sync';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const server=process.env.RF_HOST?{url:process.env.RF_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page,finishTrace;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1460,height:948},reducedMotion:'reduce',serviceWorkers:'block'});
  finishTrace=await startTrace(page);
  page.setDefaultTimeout(15000);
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
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:38,longitude:-77}}}));

  const l=s=>page.locator(s),panel=l('#sd-rf-study'),field=name=>panel.locator('[name="'+name+'"]');
  const click=title=>panel.getByRole('button',{name:title,exact:true}).click();
  const open=async()=>{
    await l('[data-menu=Analysis]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/RF coverage/}).click();
    await panel.waitFor();
  };
  page.on('console',m=>{if(m.type()==='error'&&/shader|webglprogram/i.test(m.text()))errors.push(m.text());});
  await page.goto(server.url+'/?studio=aster-rf',{waitUntil:'domcontentloaded'});
  await l('#sd-spectrum .sd-body[data-measured]').waitFor({timeout:60000});
  assert.equal(await l('#rf-path').inputValue(),'uplink-path1-hop1-rate');
  if(process.env.SAVE_RF)await page.screenshot({path:'output/Aster-spectrum.jpg',quality:94});
  await l('#sd-spectrum [aria-label="Close Spectrum analyzer"]').click();
  await open();await click('Validation');await click('Run comparison');
  await panel.locator('[data-failed]').waitFor();
  assert.equal(await panel.locator('[data-failed]').getAttribute('data-failed'),'0');
  const [reference]=await Promise.all([page.waitForEvent('download'),click('Export comparison CSV')]);
  const diff=parse(await readFile(await reference.path(),'utf8'),{columns:true,skip_empty_lines:true});
  assert.equal(+diff.find(r=>r.quantity==='Spectrum bins').checks,320);
  assert.ok(diff.every(r=>+r.failed===0&&+r.max_error<=+r.limit));
  if(process.env.SAVE_RF)await page.screenshot({path:'output/Aster-validation.jpg',quality:94});
  await click('Uncertainty & trades');
  assert.equal(await field('levels').inputValue(),'0.1, 0.25, 1, 2');
  const initial=await field('draws').inputValue();
  await field('draws').fill('20000');
  let prompt;
  page.once('dialog',async d=>{prompt=d.message();await d.accept();});
  await click('Run RF study');
  assert.match(prompt,/evaluations.*MiB/);
  await click('Stop');
  await field('draws').fill(initial);
  await click('Run RF study');await l('#rf-study-export').waitFor();
  await inspectStudy(panel,'case-0/p50');
  const rows=panel.locator('section:visible tbody tr');
  assert.equal(await rows.count(),5);
  const [file]=await Promise.all([page.waitForEvent('download'),click('Export study CSV')]);
  const data=parse(await readFile(await file.path(),'utf8'),{columns:true,skip_empty_lines:true});
  assert.equal(+data[0].nominal_s,62);assert.equal(data[0].nominal_MB,'');
  assert.equal(+data[1].nominal_s,0);
  assert.equal(+data[0].p05_s,50);
  if(process.env.SAVE_RF)await page.screenshot({path:'output/Aster-uncertainty.jpg',quality:94});
  await field('seed').fill('606');await click('Save settings');
  await page.waitForFunction(()=>document.querySelector('#sd-rf-study [name="seed"]')?.value==='606'&&!document.querySelector('#sd-rf-study .sd-body')?.innerText.includes('Finished'));
  await page.setViewportSize({width:390,height:846});
  assert.ok(await panel.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await page.setViewportSize({width:1460,height:948});
  await click('Coverage');await field('quantity').selectOption('uplink-path1-hop1-sinrDb');
  assert.equal(await field('low').inputValue(),'-15');
  assert.equal(await field('high').inputValue(),'18');
  await field('spacing').fill('0.125');
  await click('Create coverage map');
  await l('#st-plot .st-grid-body .st-map').waitFor();
  assert.match(await l('#st-plot').innerText(),/dB/);
  assert.match(await l('#st-plot .st-grid-body .st-map').getAttribute('aria-description'),/18 dB/);
  if(process.env.SAVE_RF)await page.screenshot({path:'output/Aster-coverage.jpg',quality:94});
  await open();await click('Budget reports');
  await field('domain').selectOption('route');
  await click('Create budget report');
  await l('#st-plot .sd-chart,#st-plot .st-traces canvas').first().waitFor();
  await open();await click('Uncertainty & trades');
  assert.equal(await field('seed').inputValue(),'606');
  await click('Run RF study');await click('Stop');
  assert.match(await panel.innerText(),/Stopped/);
  await click('Multi-input study…');
  await l('#lt-run').waitFor();
  assert.match(await l('#lt-status').innerText(),/5 cases/);
  assert.equal(await l('#lt-step').inputValue(),'1');
  await l('#lab-trade .lt-axis .lt-find').first().click();
  await l('#lab-trade .lt-axis input[type=search]').first().fill('array elements x');
  await l('#lab-trade .lt-axis').getByRole('button',{name:/Four by four array.*Elements X/}).click();
  await l('#lt-levels-0').fill('2,4');
  await l('#lt-run').click();
  await l('#lt-results tbody').first().waitFor();
  const [exported]=await Promise.all([page.waitForEvent('download'),l('#lt-csv').click()]);
  const design=parse(await readFile(await exported.path(),'utf8'),{skip_empty_lines:true});
  assert.equal(design.length,3);
  for(const expected of [86.195,61.095,12.80040634,9.79010638])
    assert.ok(design.slice(1).flat().some(x=>Math.abs(+x-expected)<1e-5),expected+' not in '+JSON.stringify(design).slice(-450));
  if(process.env.SAVE_RF)await page.screenshot({path:'output/Aster-array-trade.jpg',quality:94});
  assert.deepEqual(errors,[]);
  console.log('Aster spectrum, five-case study, uncertainty export, saved seed, phone width, coverage, report, cancellation and array trade passed without uploads.');
}catch(error){
  await finishTrace?.(error);
  console.error(errors,await page?.locator('body').innerText().then(s=>s.slice(-1100)));
  if(!process.env.ORBITAL_TEST_OUTPUT)await page?.screenshot({path:'.orbital-cache/rf-study-error.jpg'});
  throw error;
}finally{await finishTrace?.();await browser?.close();await server.close();}
