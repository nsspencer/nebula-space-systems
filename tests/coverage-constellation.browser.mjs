import {chromium} from 'playwright-core';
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
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Constellation';
await mkdir(out,{recursive:true});
const server=process.env.COVERAGE_HOST?{url:process.env.COVERAGE_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(16000);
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
  page.on('response',r=>{if(r.status()>=400&&/\.(mjs|wasm|json)(\?|$)/.test(r.url())) errors.push(r.url()+' ('+r.status()+')');});
  const l=s=>page.locator(s);
  const button=(host,name)=>l(host).getByRole('button',{name,exact:true}).click();
  const shot=async name=>{if(process.env.COVERAGE_SHOTS)await page.screenshot({path:join(out,name+'.jpg'),quality:94});};
  const {shellRecords}=await import('../public/trades.mjs');
  const {createScenario,exportScenario}=await import('../public/scenarios.mjs');
  const lib=await import('satellite.js');
  const epoch=Date.UTC(2026,10,1);
  const fleet=shellRecords({planes:3,perPlane:4,phase:10,inclination:53,altitudeKm:600,propagator:'j2'},epoch,lib);
  const scenario=createScenario({name:'Meridian · 12 spacecraft',start:epoch,end:epoch+86400000,records:fleet,selectedId:fleet[0][0]});
  await page.goto(server.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  if(process.argv.includes('--import')){
    const [chooser]=await Promise.all([page.waitForEvent('filechooser',{timeout:45000}),l('#st-import').click({timeout:45000})]);
    await chooser.setFiles({name:'meridian.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(scenario,{includePrivate:true}))});
  }else{
    await l('#st-create').waitFor({timeout:45000});
    for(const [key,value] of Object.entries({name:'Crosswind · 12 spacecraft',epoch:'2026-11-01T00:00',start:'2026-11-01T00:00',end:'2026-11-02T00:00'}))
      await l('#st-create [name='+key+']').fill(value);
    await l('#st-create [type=submit]').click();
    await l('[data-menu=Insert]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/Constellation/}).click();
    const dialog='#sd-constellation';
    await l(dialog+' [name=name]').fill('Crosswind');
    await l(dialog+' [name=altitudeKm]').fill('600');
    const document=JSON.parse(await l(dialog+' textarea').inputValue());
    assert.equal(document.commands[0].spec.epoch,epoch);
    await shot('shell');
    await button(dialog,'Insert group');
    await l(dialog).waitFor({state:'detached'});
    await l('#st-list [data-key^="shell-"]').first().waitFor();
    await shot('tree');
  }
  await l('#st-list [data-key^="sat:"]').first().waitFor();
  await l('#st-module').click();await l('#st-insert-coverage').click();
  await l('#study-name').fill('Meridian · global visibility');
  assert.equal(await l('#study-area').inputValue(),'global');
  await l('#study-mask').fill('10');
  await l('#study-add-figure').click();
  assert.equal(await l('#study-mode').inputValue(),'refined');
  // Reproduce the original 60-second sampled studies deliberately.
  await l('#study-mode').selectOption('sampled');
  await l('#study-spacing').scrollIntoViewIfNeeded();
  const estimate=l('#study-estimate');
  assert.equal(await l('#study-spacing').inputValue(),'1');
  assert.match(await estimate.innerText(),/64,800 cells/);
  await shot('meridian-definition');
  await button('#study-resolutions','0.5°');
  assert.match(await estimate.innerText(),/259,200 cells/);
  assert.match(await estimate.innerText(),/GiB/);
  await button('#study-resolutions','1°');
  await l('#mission-apply').click();
  await l('#st-output-map').click();
  await l('#st-output-form [type=submit]').click();
  await l('.coverage-cost').waitFor();
  await shot('meridian-warning');
  await button('.coverage-cost','Cancel');
  await l('#st-status').filter({hasText:'cancelled before starting'}).waitFor();
  await l('#st-run').click();
  const run=async (expectCache=false)=>{
    await l('.coverage-cost').waitFor();
    const start=Date.now();
    await button('.coverage-cost','Run anyway');
    await l('#st-status').filter({hasText:'Mean coverage'}).waitFor({timeout:90000});
    await l('#st-plot .st-map:visible').waitFor();
    const stats=await page.evaluate(async()=>(await import('/compute-settings.mjs')).getComputeHistory().find(s=>s.kind==='Coverage'));
    assert.equal(stats.status,'Completed');
    assert.equal(stats.cachedPairs+stats.pairs,12*64800);
    if(expectCache)assert.equal(stats.cachedPairs,12*64800);
    const status=await l('#st-status').innerText();
    console.log({status,elapsedMs:Date.now()-start,engine:stats.engine,computed:stats.pairs,cached:stats.cachedPairs});
    return Number(status.match(/Mean coverage ([\d.]+)%/)[1]);
  };
  async function example(id){
    if(!process.env.COVERAGE_EXPORT)return;
    const folder=out;
    await mkdir(folder,{recursive:true});
    const csv=page.waitForEvent('download');
    await button('#st-plot','CSV');
    await (await csv).saveAs(join(folder,id+'.csv'));
    await l('#st-files').click();
    await l('#st-inspect input[type=checkbox]').check();
    const json=page.waitForEvent('download');
    await l('#st-export').click();
    await (await json).saveAs(join(folder,id+'.json'));
    const saved=JSON.parse(await readFile(join(folder,id+'.json'),'utf8')).project;
    assert.deepEqual(saved.records.map(r=>r.slice(2,9)),fleet.map(r=>r.slice(2,9)));
    if(!process.argv.includes('--import'))assert.equal(saved.lab.groups[0].members.length,12);
  }
  const single=await run();
  assert.ok(single>20&&single<23);
  await button('#st-plot','Expand');
  await shot('meridian-global');
  await example('one-or-more');
  await l('#st-plot [aria-label="Inspect extreme locations"]').selectOption('highest');
  await button('#st-plot','Contacts');
  await l('.st-site-view td button').first().click();
  await l('.st-site-view tr[aria-current=true]').waitFor();
  const download=page.waitForEvent('download');
  await button('#st-plot','CSV');
  const text=await readFile(await (await download).path(),'utf8');
  assert.match(text,/Entry UTC,Exit UTC/);
  assert.ok(text.trim().split('\n').length>2);
  await button('#st-plot','← Map');
  await l('#st-list [data-key^="coverage:"]').first().click();
  await l('#st-edit-coverage').click();
  await l('#study-required').fill('2');
  assert.equal(await l('#study-mode').inputValue(),'refined');
  await l('#study-mode').selectOption('sampled');
  await l('#mission-apply').click();
  await button('#st-inspect','Time covered map · Meridian · global visibility');
  const dual=await run(true);
  assert.ok(dual>0&&dual<single);
  await shot('meridian-dual');
  await example('two-or-more');
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors,await page?.locator('.sd-notice').allInnerTexts());
  await page?.screenshot({path:join(out,'meridian-error.jpg')});throw error;
}finally{await browser?.close();await server.close();}
