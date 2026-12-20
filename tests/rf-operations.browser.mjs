// Receiver operations exercised through the GUI on synthetic paths only.
import {chromium} from 'playwright-core';
import {startTrace} from './release-support.mjs';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {inspectStudy} from './open-study-check.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out=process.env.ORBITAL_TEST_OUTPUT??'.orbital-cache/rf-operations';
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
  const open=()=>menu('Analysis',/Receiver operations/);
  const download=async name=>{
    const [d]=await Promise.all([page.waitForEvent('download'),click(name)]);
    return readFile(await d.path(),'utf8');
  };
  await page.goto(server.url+'/?studio=sable',{waitUntil:'domcontentloaded'});
  await l('#sd-spectrum .rf-foot').filter({hasText:/600 bins.*3 signals/}).waitFor({timeout:60000});
  await button('#sd-spectrum','Close Spectrum analyzer');
  await open();await panel.waitFor();
  assert.equal(await panel.locator('.ro-path input:checked').count(),3);
  await shot('setup');
  const initial=await input('step').inputValue();
  await input('step').fill('.01');
  for(const proceed of [false,true]){
    let prompt;
    page.once('dialog',async d=>{prompt=d.message();if(proceed)await d.accept();else await d.dismiss();});
    await click('Run paired study');
    assert.match(prompt,/RF evaluations.*MiB/);
    if(proceed)await click('Stop');
    assert.ok(await panel.locator('#rf-op-run').isEnabled());
  }
  await input('step').fill(initial);
  await click('Observations');
  await input('observationMode').selectOption('none');
  await click('Run operations');await panel.locator('.ro-cards').waitFor({timeout:30000});
  await inspectStudy(panel,'allocation-0/allocatedS');
  assert.equal(await panel.getByRole('button',{name:'Calibration',exact:true}).count(),0);
  assert.match(await panel.innerText(),/128.458/);
  await click('Settings ↑');
  await input('observationMode').selectOption('all');
  await click('Channels');
  await click('Run operations');
  await panel.locator('.ro-cards').waitFor({timeout:30000});
  await shot('schedule');
  assert.match(await panel.innerText(),/128.458/);
  const schedule=await download('Schedule CSV');
  assert.match(schedule,/Channel busy/);
  await click('Settings ↑');
  await input('channels').fill('3');
  await click('Observations');
  await input('dutyPct').fill('80');
  await click('Uncertainty');
  await input('levels').fill('1, 2');
  await input('draws').fill('8');
  await input('attitudeSigma').fill('0.5');
  await input('weatherSigma').fill('10');
  await input('oscillatorSigma').fill('22');
  await input('driftSigma').fill('0.01');
  await click('Run paired study');
  await input('inspectCase').waitFor({timeout:30000});
  await shot('trade');
  const a=await download('Study CSV');
  assert.match(a,/45.954,51.542,41.526/);
  assert.equal(a.trim().split('\n').length,4);
  assert.equal((await download('Draws CSV')).trim().split('\n').length,25);
  const replay=JSON.parse(await download('Study JSON'));
  assert.equal(replay.inputs.paths.length,3);
  assert.ok(replay.trade.factors.some(q=>q.rotation&&q.weather&&q.offset&&q.drift));
  await click('Calibration');
  await shot('observations');
  const observations=await download('Observations CSV');
  assert.match(observations,/detected/);
  assert.match(observations,/quiet/);
  assert.equal((await download('Tone I/Q CSV')).trim().split('\n').length,257);
  await click('Save settings');
  await panel.locator('.sd-notice').filter({hasText:'Saved settings restored'}).waitFor();
  assert.equal(await input('channels').inputValue(),'3');
  assert.equal(await input('dutyPct').inputValue(),'80');
  assert.equal(await input('attitudeSigma').inputValue(),'0.5');
  await click('Run operations');await panel.locator('.ro-cards').waitFor();
  await page.setViewportSize({width:390,height:844});
  await click('Channel timeline');
  await shot('phone');
  assert.ok(await panel.locator('.sd-body').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await page.setViewportSize({width:1620,height:1020});
  await click('Calibration');
  await click('Add observed series');
  await panel.waitFor({state:'detached'});
  await open();
  await click('Run operations');await panel.locator('.ro-cards').waitFor();
  await click('Pin locked intervals');
  await panel.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  console.log('Receiver channels, paired study, measurement exports, settings, phone layout, Workbench and timeline replay passed.');
}catch(error){
  await finishTrace?.(error);
  console.error(errors,await page?.locator('#sd-rf-operations').innerText({timeout:2000}).then(s=>s.slice(-720)).catch(()=>null));
  await page?.screenshot({path:join(out,'error.jpg'),quality:93});throw error;
}finally{await finishTrace?.();await browser?.close();await server.close();}
