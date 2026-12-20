// Combined, offline load. Collect actual input dispatch lag in the analysis
// GUI, process memory where available, cancellation latency and exact replay.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {startTrace} from './release-support.mjs';

const exe=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const out=process.env.ORBITAL_TEST_OUTPUT||'output/Compute-budget';
await mkdir(out,{recursive:true});
const server=await start({port:0,offline:true,host:'127.0.0.1'}),report={runs:[]};
let browser;
try{
  const args=['--enable-precise-memory-info','--host-resolver-rules=MAP studio.test 127.0.0.1'];
  if(process.platform==='win32')args.push('--enable-gpu','--use-angle=d3d11');
  browser=await chromium.launch({executablePath:exe,args});
  report.browser=browser.version();
  const browserCDP=await browser.newBrowserCDPSession();
  async function sampleBrowser(){
    if(process.platform!=='win32')return null;
    // Count private memory across this isolated browser, including renderers,
    // workers and GPU process. This is a point sample, not a hard upper bound.
    const {processInfo}=await browserCDP.send('SystemInfo.getProcessInfo');
    const pids=processInfo.map(p=>p.id).filter(n=>Number.isSafeInteger(n)&&n>0);
    const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-Command',
      '(Get-Process -Id '+pids.join(',')+' -ErrorAction SilentlyContinue | Measure-Object -Property PrivateMemorySize64 -Sum).Sum'],
      {windowsHide:true});
    return Math.round(Number(stdout.trim())/1048576);
  }
  for(const mobile of [false,true]){
    const profile=mobile?'phone-emulation':'desktop';
    const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1490,height:980},
      isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
    const errors=[],uploads=[],origin=server.url.replace('127.0.0.1','studio.test');
    const page=await context.newPage(),other=await context.newPage();
    const dir=join(out,profile);await mkdir(dir,{recursive:true});
    const finish=await startTrace(page,process.env.ORBITAL_TEST_OUTPUT?dir:null);
    try{
      page.setDefaultTimeout(30000);
      page.on('pageerror',e=>errors.push(e.message));
      context.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))uploads.push(r.method()+' '+r.url());});
      await context.route('**/api/updates',r=>r.fulfill({status:204}));
      await context.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
      await context.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
      await other.goto(origin+'/compute-settings.mjs');
      await page.bringToFront();
      await page.goto(origin+'/?studio=aurora',{waitUntil:'domcontentloaded'});
      await page.locator('#st-plot .st-traces canvas').first().waitFor({timeout:60000});
      const panel=page.locator('#sd-compute'),button=name=>panel.getByRole('button',{name,exact:true});
      await page.locator('[data-menu=Utilities]').click();
      await page.locator('.sd-popup').getByRole('menuitem',{name:/Computation/}).click();
      for(const [key,value] of Object.entries({totalWorkers:3,workers:2,memoryMiB:1536,tileSize:64,cacheMiB:128})){
        await panel.locator('[name='+key+']').fill(String(value));
      }
      await panel.locator('[name=parallel]').selectOption('always');
      await button('Apply').click();await button('Active jobs').click();
      if(mobile){
        const session=await context.newCDPSession(page);
        await session.send('Emulation.setCPUThrottlingRate',{rate:4});
      }
      const memory=[await sampleBrowser()];
      await page.evaluate(async()=>{
        const [queue,settings,bench,lib,coverage,orbit]=await Promise.all([
          import('/compute-queue.mjs'),import('/compute-settings.mjs'),import('/compute-bench.mjs'),
          import('/assets/satellite.mjs'),import('/coverage.mjs'),import('/orbit-analysis.mjs')]);
        const input=bench.workload({minutes:480,planes:3,perPlane:4,altitudeKm:550,inclination:53,
          mask:10,spacing:3,stepSeconds:20,mode:'refined'},lib);
        const m=window.loadTest={input,queue,settings,coverage,jobs:0,tiles:0,keys:[],heap:0,orbits:0,active:true};
        document.addEventListener('keydown',e=>{
          if(e.key==='ArrowLeft'&&e.isTrusted&&m.active)m.keys.push(Math.max(0,performance.now()-e.timeStamp));
        },true);
        document.addEventListener('click',e=>{
          if(e.target.closest('[aria-label="Stop Coverage"]'))m.clicked=performance.now();
        },true);
        function sample(){
          const jobs=queue.currentJobs(),usage=jobs.reduce((n,j)=>n+j.slots,0);
          m.jobs=Math.max(m.jobs,usage);
          m.heap=Math.max(m.heap,performance.memory?.usedJSHeapSize??0);
          if(m.active)requestAnimationFrame(sample);
        }
        sample();
        m.coverageRun=coverage.runCoverage(input,{preview:false,onTile:t=>{m.tiles++;}}).then(()=>m.status='completed',
          e=>{m.cancelled=performance.now();m.status=e.name;});
        m.propagation=(async()=>{
          while(m.active){
            const result=await orbit.analyzeOrbit(input.records[m.orbits%input.records.length],
              {latitude:30,longitude:-40},input.start+m.orbits*60000);
            if(!(result.end>result.start))throw Error('Invalid propagated window');
            m.orbits++;
          }
        })();
      });
      await page.waitForFunction(()=>loadTest.jobs===3&&loadTest.tiles>0);
      const peak=sampleBrowser();
      await other.evaluate(async()=>{
        const {scheduleJob}=await import('/compute-settings.mjs');
        const ticket=window.waiting=scheduleJob({label:'Contending batch'});
        ticket.ready.then(slots=>window.granted=slots);
      });
      const stop=button('Stop Coverage');await stop.waitFor();
      await page.screenshot({path:join(dir,'jobs.jpg'),quality:90});
      assert.ok(await panel.locator('.sd-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      for(let i=0;i<80;i++)await page.keyboard.press('ArrowLeft');
      assert.equal(await other.evaluate(()=>window.granted),undefined);
      await stop.click();
      await page.evaluate(async()=>{await loadTest.coverageRun;loadTest.active=false;await loadTest.propagation;});
      await other.waitForFunction(()=>window.granted===1);
      await other.evaluate(()=>window.waiting.release());
      memory.push(await peak);
      const data=await page.evaluate(async()=>{
        const m=loadTest;
        const samples=m.keys.sort((a,b)=>a-b);
        return {keyCount:samples.length,p95InputMs:samples[Math.ceil(samples.length*.95)-1],maxInputMs:samples.at(-1),
          peakPageHeapMiB:Math.round(m.heap/1048576),peakWorkers:m.jobs,coordinatedAcrossTabs:m.queue.sharedQueue(),
          hardwareConcurrency:navigator.hardwareConcurrency,secure:isSecureContext,orbitAnalyses:m.orbits,
          tileEvents:m.tiles,stopped:m.status,cancelMs:m.cancelled-m.clicked};
      });
      assert.equal(data.stopped,'AbortError');assert.equal(data.peakWorkers,3);assert.ok(data.coordinatedAcrossTabs);
      assert.equal(data.keyCount,80);assert.ok(data.orbitAnalyses>=1);assert.equal(data.secure,false);
      console.log(profile,data);
      const replay=page.evaluate(async()=>{
        const {input,settings,coverage,queue}=loadTest;
        const policy=settings.getCompute();let execution;
        const resumed=await coverage.runCoverage(input,{onExecution:v=>execution=v,preview:false});
        const clean=await coverage.runCoverage(input,{compute:{...policy,cacheMiB:0},preview:false});
        return {cachedPairs:execution.cachedPairs,freshPairs:execution.pairs,centers:clean.cells.length,
          identical:JSON.stringify(resumed)===JSON.stringify(clean),remaining:queue.currentJobs().length};
      });
      memory.push(await sampleBrowser());const comparison=await replay;
      assert.ok(comparison.cachedPairs>0&&comparison.freshPairs>0);
      assert.ok(comparison.identical);assert.equal(comparison.remaining,0);
      assert.deepEqual(errors,[]);assert.deepEqual(uploads,[]);
      const measures={profile,throttle:mobile?4:1,...data,...comparison,
        sampledBrowserPrivateMiB:memory,peakSampledBrowserPrivateMiB:memory[0]?Math.max(...memory):null};
      report.runs.push(measures);console.log(profile,comparison);
      await writeFile(join(out,'combined-load.json'),JSON.stringify(report,null,2));
      await finish();
    }catch(e){
      console.error(errors,uploads,await page.locator('#cp-active').allInnerTexts());
      await page.screenshot({path:join(dir,'error.jpg')}).catch(()=>{});
      await finish(e);throw e;
    }finally{await context.close();}
  }
}finally{await browser?.close();await server.close();}
