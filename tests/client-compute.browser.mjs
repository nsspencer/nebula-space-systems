// Exercise the real UI with the HTTP process gone. The data server may be
// needed to open a different tool, but must never be needed to solve a case.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {unzipSync} from 'three/addons/libs/fflate.module.js';
import {start} from '../server.mjs';
import {startTrace} from './release-support.mjs';
import {radiationExample} from '../examples/radiation-trades.mjs';
import {exportScenario} from '../public/scenarios.mjs';

const executablePath=[
  process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(p=>p&&existsSync(p));

const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,page,finishTrace,stopped=false;
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/radiation/gui';
await mkdir(dir,{recursive:true});
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1430,height:896},reducedMotion:'reduce',serviceWorkers:'block'});
  finishTrace=await startTrace(page);
  page.setDefaultTimeout(25000);
  const errors=[],uploads=[],late=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.context().on('request',request=>{
    const url=new URL(request.url());
    if(!/^https?:$/.test(url.protocol))return;
    if(!['GET','HEAD'].includes(request.method())||request.postData())uploads.push(url.pathname);
    requests.push(url.pathname);
    if(stopped&&/radiation-|vendor\/sgp4|fflate|coastlines/.test(url.pathname))late.push(url.pathname);
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test',latitude:0,longitude:0}}}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  const p=radiationExample();
  p.records.push(['25544','Catalog check',p.start,15.5,.0001,51.6,50,0,70,0,0,0]);
  p.workspace.radiation={[p.selectedId]:{step:60,life:3,compare:p.records.map(v=>v[0]).filter(id=>id!==p.selectedId)}};
  const loc=s=>page.locator(s),r=loc('#sd-radiation');
  const press=name=>r.getByRole('button',{name,exact:true}).click();
  const field=name=>r.locator('[name="'+name+'"]');
  const tab=name=>r.locator('[data-tab="'+name+'"]').click();
  async function run(name='Run study'){
    await press(name);
    await r.locator('.rd-summary,.sd-notice.sd-warning').first().waitFor();
    if(!await r.locator('.rd-summary').count())throw Error(await r.locator('.sd-notice').innerText());
    return r.locator('.rd-summary strong').first().innerText();
  }
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),loc('#st-import').click()]);
  await chooser.setFiles({name:'solver-check.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(p,{includePrivate:true}))});
  await loc('#st-list [data-key="sat:'+p.selectedId+'"]').click();
  await loc('#sd-radiation-open').click();
  await r.locator('.rd-local[data-status=ready]').waitFor();
  await page.context().setOffline(true);
  await app.close();stopped=true;
  assert.equal(app.server.listening,false);
  console.log('Test server closed and browser offline before first calculation.');
  const first=await run('Run + half-step');
  assert.equal(first,'3.237');
  assert.equal(await field('case').locator('option').count(),8);
  await field('case').selectOption('7');
  assert.match(await r.locator('.rd-context').innerText(),/WASM SGP4/);
  await field('case').selectOption('0');
  await field('output').selectOption('map');await r.locator('canvas').waitFor();
  await field('output').selectOption('shield');await tab('shield');
  await field('depth').fill('5');const second=await run();
  assert.ok(+second>0&&+second<+first);
  await tab('mission');await field('step').fill('0.01');await press('Run study');
  await r.locator('.sd-notice').filter({hasText:/%/}).waitFor();await press('Stop');
  await field('step').fill('60');assert.equal(await run(),second);
  await tab('mission');
  const [zip]=await Promise.all([page.waitForEvent('download'),press('Prepare IRENE files')]);
  const contents=unzipSync(await readFile(await zip.path()));
  assert.ok(Object.keys(contents).some(name=>name.endsWith('.orbit.txt')));
  await press('Import AE9 / AP9…');
  await field('source').fill('Local example · synthetic spectrum');
  const [load]=await Promise.all([page.waitForEvent('filechooser'),loc('#rad-electron').locator('..').locator('button').click()]);
  await load.setFiles({name:'incident.csv',mimeType:'text/csv',buffer:Buffer.from('0.1,1e10\n1,1e9\n5,1e4')});
  await r.locator('.sd-notice').filter({hasText:/Loaded/}).waitFor();
  await field('proton').fill('1,3e8\n10,1e7\n100,1e3');
  await run();
  assert.match(await r.locator('.rd-context').innerText(),/Integrated mission/);
  await press('Export…');
  const [csv]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
  assert.match(await readFile(await csv.path(),'utf8'),/Local example/);
  assert.deepEqual(uploads,[]);assert.deepEqual(late,[]);
  assert.equal(requests.filter(path=>path==='/radiation-maps.bin').length,1);
  assert.deepEqual(errors,[]);
  console.log({cases:8,kradAt2_54mm:first,kradAt5mm:second,uploads:uploads.length,solverRequestsAfterDisconnect:late.length});
  console.log('Disconnected solve, WASM SGP4, maps, cancellation, repeat, local data import, orbit ZIP and CSV passed.');
}catch(error){
  await finishTrace?.(error);
  if(page)await page.screenshot({path:dir+'/client-error.jpg'}).catch(()=>{});
  throw error;
}finally{await finishTrace?.();await browser?.close();if(!stopped)await app.close();}
