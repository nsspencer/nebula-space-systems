// Interactive and numerical checks, using the same offline app and workers as
// ordinary LAN jobs. All exports, captures and timings stay in the local cache.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out='.orbital-cache/compute-verification';await mkdir(out,{recursive:true});
const server=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,page;
const errors=[],uploads=[],evidence={};
try{
  const args=process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[];
  if(process.env.CPU_ONLY)args.push('--disable-webgl2');
  if(process.env.TEST_LAN)args.push('--host-resolver-rules=MAP studio.test 127.0.0.1');
  const origin=process.env.TEST_LAN?server.url.replace('127.0.0.1','studio.test'):server.url;
  browser=await chromium.launch({executablePath,args});
  page=await browser.newPage({viewport:{width:1490,height:980},acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block'});
  evidence.browser=browser.version();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))uploads.push(r.method()+' '+r.url());});
  page.on('console',m=>{if(m.type()==='error')console.log('Console:',m.text().slice(0,260));});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  const l=s=>page.locator(s),panel='#sd-compute';
  const field=k=>l(panel+' [name="'+k+'"]');
  const button=name=>l(panel).getByRole('button',{name,exact:true}).click();
  const shot=name=>page.screenshot({path:join(out,name+'.jpg'),quality:90});
  const open=async()=>{
    await l('[data-menu=Utilities]').click();
    await l('.sd-popup').getByRole('menuitem',{name:/Computation/}).click();
    await field('engine').waitFor();
  };
  const close=()=>button('Close Computation & benchmarks');
  const save=async name=>{
    const dialog=l('#studio-export');
    await dialog.locator('[name=format]').selectOption('json');
    const [d]=await Promise.all([page.waitForEvent('download'),dialog.locator('#se-download').click()]);
    await d.saveAs(join(out,name+'.json'));
    await dialog.locator('#se-close').click();
    return JSON.parse(await readFile(join(out,name+'.json'),'utf8'));
  };
  page.setDefaultTimeout(12000);
  await page.goto(origin+'/?studio=aurora',{waitUntil:'domcontentloaded'});
  await l('#st-plot .st-traces canvas').first().waitFor({timeout:60000});
  if(process.env.TEST_LAN)assert.equal(await page.evaluate(()=>isSecureContext),false);
  evidence.threads=await page.evaluate(()=>navigator.hardwareConcurrency);
  await open();
  await field('engine').selectOption('wasm');
  await field('workers').fill('3');await field('parallel').selectOption('always');
  await field('studyBatch').fill('2');
  await field('tileSize').fill('512');await field('cacheMiB').fill('0');
  await field('verify').check();await button('Apply');
  await shot('engine');
  await button('Export settings…');
  assert.equal((await save('policy')).find(x=>x.Property==='workers').Value,3);
  await close();
  await page.goto(origin+'/?studio=aurora',{waitUntil:'domcontentloaded'});
  await l('#st-plot .st-traces canvas').first().waitFor({timeout:60000});
  await open();
  assert.equal(await field('workers').inputValue(),'3');
  assert.equal(await field('verify').isChecked(),true);
  await button('Benchmark');
  await l('#cp-run').click();await l('#cp-stop').click();
  assert.equal(await l('#cp-run').isEnabled(),true);
  for(const mode of ['sampled','refined']){
    await field('workload').selectOption(mode);
    await field('rounds').fill(process.env.ROUNDS||'3');
    await l('#cp-run').click();
    await l('#cp-stop').waitFor({state:'hidden',timeout:140000});
    await l('#cp-results').waitFor({timeout:2000});
    await shot('bench-'+mode);
    await l('#cp-export').click();
    const rows=await save('bench-'+mode);
    evidence[mode]=rows;
    console.log(mode,JSON.stringify(rows));
    assert.ok(rows.every(r=>r['Exact match']));
    assert.equal(rows.find(r=>r.Requested==='SIMD').Workers,1);
    assert.match(rows.find(r=>r.Requested==='SIMD').Actual,/WASM SIMD/);
    assert.equal(rows.find(r=>r.Requested==='SIMD pool').Workers,3);
    if(mode==='sampled'){
      const gpu=rows.find(r=>r.Requested==='GPU + CPU');
      if(process.env.CPU_ONLY)assert.ok(gpu.Fallbacks.includes('GPU unavailable'));
      else assert.ok(gpu.Actual.includes('WebGL')||gpu.Fallbacks.includes('GPU'));
    }
  }
  await button('Use SIMD');await button('Apply');
  assert.equal(await field('parallel').inputValue(),'never');
  await field('parallel').selectOption('always');await button('Apply');
  await close();
  // Select a newly authored definition, bypass checkpoints, then execute a
  // local, audited study and its Workbench report under the persisted policy.
  await l('#st-module').click();await l('#st-insert-coverage').click();
  await l('#study-name').fill('Engine verification');
  await l('#study-area').selectOption('global');
  await l('#study-spacing').fill('15');
  await l('#study-sense').uncheck();
  await l('#study-mode').selectOption('sampled');
  await l('#study-step').fill('60');
  await l('#mission-apply').click();
  await l('#mission-apply').waitFor({state:'hidden'});
  await open();await button('Benchmark');
  await field('workload').selectOption({label:'Engine verification · scenario'});
  await field('compare').selectOption('selected');await field('rounds').fill('1');
  await l('#cp-run').click();
  await l('#cp-results').waitFor({timeout:30000});
  await l('#cp-export').click();
  const current=(await save('bench-current')).find(r=>r.Requested==='Current controls');
  assert.equal(current.Workers,3);assert.equal(current['Exact match'],true);
  assert.match(current.Actual,/WASM SIMD/);
  await close();
  const jobs=await page.evaluate(async()=>{
    const lib=await import('/assets/satellite.mjs'),astro=await import('/assets/astronomy.mjs');
    const {startStudy,checkpoint}=await import('/studio-jobs.mjs');
    const {getCompute,getComputeHistory,labWorker}=await import('/compute-settings.mjs');
    const {atlanticExample}=await import('/studio-script.mjs');
    const {coverageDefinition}=await import('/definitions.mjs');
    const {coverageRecipe,solveLabTrade}=await import('/lab-trade.mjs');
    const {buildGraph}=await import('/lab-engine.mjs');
    const project=await atlanticExample(),defs=project.coverageDefinitions;
    const i=defs.findIndex(d=>d.id==='station');
    defs[i]=coverageDefinition({...defs[i],settings:{...defs[i].settings,grid:{spacing:20,mode:'sampled'},stepSeconds:15},
      window:{start:project.start,end:project.start+1200000}});
    const recipe=coverageRecipe(buildGraph(project),'coverage:station');
    const result=solveLabTrade(project,recipe,lib,astro);
    const solve=saved=>new Promise((resolve,reject)=>{
      startStudy(project,recipe,result.rows.length,'checkpoint',saved,data=>{
        if(data.error)reject(Error(data.error));
        if(data.result)resolve(data.result);
      });
    });
    const first=await solve(null);
    const resumed=await solve(await checkpoint(project));
    const study=getComputeHistory().filter(r=>r.kind==='Parameter study');
    const worker=labWorker();
    const report=engine=>new Promise((resolve,reject)=>{
      worker.onerror=event=>reject(Error(event.message));
      worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);
      worker.postMessage({project,compute:{...getCompute(),engine},request:{id:'gap-value'}});
    });
    try{
      const simd=await report('wasm'),js=await report('js');
      return {study,match:[first,resumed].every(out=>JSON.stringify(out.rows)===JSON.stringify(result.rows)),
        simd:simd.execution,js:js.execution,reportEqual:!!simd.result.series?.length&&JSON.stringify(simd.result.series)===JSON.stringify(js.result.series)};
    }finally{worker.terminate();}
  });
  assert.equal(jobs.match,true);assert.equal(jobs.reportEqual,true);
  assert.equal(jobs.study[1].workers,3);assert.equal(jobs.study[1].cases,6);
  assert.equal(jobs.study[1].requested,'wasm');assert.ok(jobs.study[1].auditPairs>=2430);
  assert.equal(jobs.study[0].engine,'Saved cases');assert.equal(jobs.study[0].restored,6);
  assert.equal(jobs.simd.engine,'WASM SIMD');assert.equal(jobs.js.engine,'JavaScript');
  assert.equal(jobs.js.doubleSamples,jobs.simd.simdSamples);
  assert.ok(jobs.simd.auditPairs>0);
  evidence.studies=jobs;
  const test=async(engine,mode)=>page.evaluate(async({engine,mode})=>{
    const {runCoverage,computeCoverage}=await import('/coverage.mjs');
    const {getCompute}=await import('/compute-settings.mjs');
    const {shellRecords}=await import('/trades.mjs');
    const lib=await import('/assets/satellite.mjs');
    const start=Date.UTC(2026,3,1);
    const records=shellRecords({planes:2,perPlane:2,altitudeKm:600,inclination:53,phase:10,propagator:'two-body'},start,lib);
    const input={records,start,end:start+4201007,mask:0,daylight:'night',halfCone:43,
      grid:{mode,spacing:9,streamed:true},sensitivity:true,stepSeconds:30,targets:[]};
    const compute={...getCompute(),engine};
    if(engine==='gpu')compute.parallel='never';
    let execution;
    const result=await runCoverage(input,{compute,onExecution:r=>execution=r});
    return {equal:JSON.stringify(result)===JSON.stringify(computeCoverage(input,lib)),execution};
  },{engine,mode});
  const one=await test('wasm','refined');
  assert.equal(one.equal,true);
  assert.equal(one.execution.workers,3);assert.ok(one.execution.auditPairs>3200);
  assert.deepEqual(one.execution.fallbacks,[]);
  const gpu=await test('gpu','sampled');
  assert.equal(gpu.equal,true);assert.ok(gpu.execution.auditPairs>3200);
  evidence.gpu=gpu.execution;
  evidence.audited=one.execution;
  await page.route('**/compute-kernel.wasm',r=>r.fulfill({status:404}));
  const fallback=await test('wasm','sampled');
  assert.equal(fallback.equal,true);
  assert.ok(fallback.execution.fallbacks.some(m=>m.includes('SIMD')));
  await page.unroute('**/compute-kernel.wasm');
  await open();await button('Job history');
  await l('#cp-runs summary').first().click();
  await shot('history');
  await button('Export history…');const rows=await save('history');
  assert.ok(rows.some(r=>r.Workers===3&&r.Audited>3000));
  await page.setViewportSize({width:390,height:844});
  await button('Engine');await shot('phone');
  for(const tab of ['Engine','Benchmark','Job history']){
    await button(tab);
    assert.ok(await l('#sd-compute .sd-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1),tab);
  }
  await button('Clear history');await l('#cp-runs').filter({hasText:'No jobs recorded'}).waitFor();
  await button('Engine');await button('Defaults');await button('Apply');await close();
  assert.deepEqual(errors,[]);assert.deepEqual(uploads,[]);
  await writeFile(join(out,'evidence.json'),JSON.stringify(evidence,null,2));
  console.log('Browser GUI, exact comparisons, accelerator fallback, settings, history, exports and mobile passed.');
}catch(e){
  console.error(errors,uploads,await page?.locator('#sd-compute .sd-notice').allInnerTexts());
  await page?.screenshot({path:join(out,'error.jpg')});throw e;
}finally{await browser?.close();await server.close();}
