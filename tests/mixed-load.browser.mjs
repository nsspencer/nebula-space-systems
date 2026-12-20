// Run in an isolated browser profile. Optional GPU counters are OS-level
// samples for this Chromium GPU process and require Windows counter access.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {startTrace} from './release-support.mjs';
const exe=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const phone=process.argv.includes('--emulate-phone');
const dir=join(process.env.ORBITAL_TEST_OUTPUT??'output/Mixed-load',phone?'phone-emulation':'');
await mkdir(dir,{recursive:true});
const app=await start({port:0,offline:true,host:'127.0.0.1'}),errors=[],uploads=[];
let browser,page,finish;
async function gpuSamples(cdp){
  if(process.platform!=='win32'||!process.argv.includes('--gpu-counters'))return null;
  const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
  const id=processInfo.find(p=>/gpu/i.test(p.type))?.id;
  if(!Number.isSafeInteger(id))throw Error('GPU process unavailable');
  const command=`$ErrorActionPreference='Stop'
  Get-Counter -Counter '\\GPU Process Memory(*)\\Dedicated Usage','\\GPU Process Memory(*)\\Shared Usage' -SampleInterval 1 -MaxSamples 12 -ErrorAction SilentlyContinue |
    ForEach-Object {
      $selected=$_.CounterSamples | Where-Object { $_.InstanceName -like 'pid_${id}_*' -and $_.Status -in 0,1 }
      [PSCustomObject]@{time=$_.Timestamp.ToUniversalTime().ToString('o')
        dedicated=($selected | Where-Object { $_.Path -like '*Dedicated Usage' } | Measure-Object -Property CookedValue -Sum).Sum
        shared=($selected | Where-Object { $_.Path -like '*Shared Usage' } | Measure-Object -Property CookedValue -Sum).Sum
      }
    } | ConvertTo-Json -Compress
  # An unrelated disappearing process can set a failure status despite
  # usable samples for Chrome. Validate the selected rows in the caller.
  if ($?) { exit 0 }
  if ($Error.Count -and $Error[0].FullyQualifiedErrorId -like 'CounterApiError*') { exit 0 }
  exit 1`;
  const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-Command',command],{windowsHide:true});
  const rows=[JSON.parse(stdout||'[]')].flat().filter(r=>r.dedicated!=null&&r.shared!=null);
  if(!rows.some(r=>r.dedicated>0||r.shared>0))throw Error('GPU process counters were empty');
  return rows;
}
try{
  browser=await chromium.launch({executablePath:exe,args:['--enable-precise-memory-info',
    ...(process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[])]});
  page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1600,height:980},
    deviceScaleFactor:phone?2:1,isMobile:phone,hasTouch:phone,reducedMotion:'reduce',serviceWorkers:'block'});
  // DOM snapshots on every input distort timing for a 4,480-object scene.
  finish=await startTrace(page,process.argv.includes('--trace')?dir:null);
  page.setDefaultTimeout(45000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))uploads.push(r.method()+' '+r.url());});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  const cdp=await browser.newBrowserCDPSession();
  const {gpu}=await cdp.send('SystemInfo.getInfo');
  const loc=s=>page.locator(s),button=name=>loc('#sd-compute').getByRole('button',{name,exact:true});
  await page.goto(app.url+'/?studio=device-test',{waitUntil:'domcontentloaded'});
  await button('Run mixed load').waitFor();
  const field=name=>loc('#cp-mixed [name="mixed-'+name+'"]');
  assert.ok(await field('cancel').isChecked());
  await loc('#cp-mixed summary').filter({hasText:'Device, memory'}).click();
  const labels={device:process.env.MIXED_DEVICE|| (phone?'Desktop emulation':'Desktop test'),
    memory:process.env.MIXED_MEMORY||'',power:process.env.MIXED_POWER||''};
  for(const [key,value] of Object.entries(labels))await field(key).fill(value);
  await loc('#cp-mixed summary').filter({hasText:'Device, memory'}).click();
  await page.screenshot({path:join(dir,'setup.jpg')});
  if(phone){
    const session=await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate',{rate:4});
  }
  const gpuReading=gpuSamples(cdp).catch(e=>({error:e.message}));
  await button('Run mixed load').click();
  const stop=await button('Stop mixed load').elementHandle();
  const capture=page.screenshot({path:join(dir,'running.jpg')});
  let running=true;
  const complete=stop.waitForElementState('hidden',{timeout:180000}).finally(()=>{running=false;});
  while(running){
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(70);
  }
  await Promise.all([capture,complete]);
  await button('Save measurements').waitFor({timeout:5000});
  const download=async name=>{
    const [d]=await Promise.all([page.waitForEvent('download'),button(name).click()]);
    return readFile(await d.path());
  };
  const data=JSON.parse(await download('Save measurements')),oem=await download('Save OEM');
  const samples=await gpuReading;
  if(Array.isArray(samples))for(const r of data.runs){
    const rows=samples.filter(s=>Date.parse(s.time)>=r.startedAt&&Date.parse(s.time)<r.finishedAt);
    r.gpuProcess=rows.length?{samples:rows.length,peakDedicatedBytes:Math.max(...rows.map(s=>s.dedicated)),
      peakSharedBytes:Math.max(...rows.map(s=>s.shared))}:null;
  }
  const report={...data,graphics:gpu.auxAttributes.glRenderer,gpuBytes:samples,browser:browser.version(),
    profile:(phone?'Phone-sized desktop, 4× throttling':'Desktop')+', 3D + 2D, one WebGL context',uploads};
  console.log(report);
  await writeFile(join(dir,'desktop.json'),JSON.stringify(report,null,2));
  await page.screenshot({path:join(dir,'results.jpg')});
  assert.ok(data.identical);
  assert.equal(data.viewerAssets,4480);
  assert.ok(Date.parse(data.began)<Date.parse(data.ended));
  for(const [key,value] of Object.entries(labels))assert.equal(data.operator[key],value.trim()||null);
  assert.equal(data.operator.batteryBeforePct,null);
  assert.equal(data.operator.batteryAfterPct,null);
  assert.ok(await loc('#sd-compute .sd-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  const c=data.cancellation;
  assert.ok(Number.isFinite(c.cancelMs)&&c.cancelMs>=0&&c.firstTileMs>0);
  assert.ok(c.checkpointBytes>0&&c.resumed.cachedPairs>0&&c.resumed.pairs>0);
  assert.equal(c.resumed.sha256,data.runs[0].grid.sha256);
  assert.ok(c.identical);
  assert.equal(data.runs[1].export.sha256,createHash('sha256').update(oem).digest('hex'));
  assert.deepEqual(data.runs[0].firstTileExample,data.runs[1].firstTileExample);
  for(const r of data.runs){
    assert.ok(r.frames>0&&r.comparisonFrames>0&&r.inputs>0&&r.firstTileMs>0&&r.graphicsEnd.textures>0);
    assert.ok(!r.hidden);
    assert.ok(r.firstTileReadyMs>0&&r.firstTileReadyMs<=r.firstTileMs+1);
    assert.equal(r.firstTileBytes,3*8*r.firstTileCenters);
    const {latitude,longitude,coveragePct}=r.firstTileExample;
    assert.ok(Math.abs(latitude)<=90&&Math.abs(longitude)<=180&&coveragePct>=0&&coveragePct<=100);
    const start=Math.max(r.grid.startedAt,r.export.startedAt),end=Math.min(r.grid.finishedAt,r.export.finishedAt);
    assert.ok(start>=r.startedAt-1&&end<=r.finishedAt+1);
    assert.equal(r.overlapMs,Math.max(0,Math.round((end-start)*10)/10));
    assert.equal(r.overlap,end>start);
    assert.ok(r.concurrentInputs<=r.inputs);
    assert.equal(r.concurrentP95InputMs===null,r.concurrentInputs===0);
    if(r.concurrentPeakPageHeapMiB!=null)assert.ok(r.concurrentPeakPageHeapMiB<=r.peakPageHeapMiB);
    if(r.charging)assert.equal(r.batteryDropPct,null);
    if(data.device.logicalCPUs>=4&&(data.device.memoryGiB??4)>=2){assert.ok(r.overlap);assert.ok(c.concurrent);}
    assert.equal(r.export.samples,10081);
  }
  assert.ok(data.runs[1].grid.cachedPairs>0&&data.runs[0].grid.cachedPairs===0);
  const jobs=()=>page.evaluate(async()=> (await import('/compute-queue.mjs')).currentJobs().length);
  assert.equal(await jobs(),0);
  await button('Run mixed load').click();
  // A separate pass measures the actual Stop control. Include queueing
  // before dispatch, pointer release and the UI's asynchronous cleanup.
  await loc('#sd-compute').getByText(/Cold · First tile in/).waitFor();
  await button('Stop mixed load').evaluate(async stop=>{
    const {currentJobs}=await import('/compute-queue.mjs');
    const jobs=()=>currentJobs().map(({label,slots,progress})=>({label,slots,progress}));
    const sample={};window.stopSample=sample;
    stop.addEventListener('pointerdown',e=>{
      sample.pointerType=e.pointerType;sample.pointerTrusted=e.isTrusted;
      sample.pointerAt=e.timeStamp;sample.pointerDispatchAt=performance.now();
      sample.pointerJobs=jobs();
    },{once:true,capture:true});
    stop.addEventListener('click',e=>{
      sample.clickTrusted=e.isTrusted;sample.clickAt=e.timeStamp;sample.clickDispatchAt=performance.now();
      sample.clickJobs=jobs();
    },{once:true,capture:true});
    const observer=new MutationObserver(()=>{
      if(!stop.hidden)return;
      sample.ackAt=performance.now();sample.jobsAfter=jobs();
      observer.disconnect();
    });
    observer.observe(stop,{attributes:true,attributeFilter:['hidden']});
  });
  await button('Stop mixed load').click();
  await button('Stop mixed load').waitFor({state:'hidden'});
  assert.equal(await jobs(),0);
  const stopInput=await page.evaluate(()=>window.stopSample);
  const ms=x=>Math.round(x*10)/10;
  const stopReport={profile:report.profile,browser:report.browser,graphics:report.graphics,...stopInput,
    pointerDispatchMs:ms(stopInput.pointerDispatchAt-stopInput.pointerAt),
    clickDispatchMs:ms(stopInput.clickDispatchAt-stopInput.clickAt),
    pointerToReleaseMs:ms(stopInput.ackAt-stopInput.pointerAt),
    clickHandlerToReleaseMs:ms(stopInput.ackAt-stopInput.clickDispatchAt)};
  await writeFile(join(dir,'stop-input.json'),JSON.stringify(stopReport,null,2));
  assert.ok(stopInput.pointerTrusted&&stopInput.clickTrusted&&stopInput.clickJobs.length>0);
  assert.ok(stopReport.pointerToReleaseMs>=0&&stopReport.clickHandlerToReleaseMs>=0);
  assert.deepEqual(stopInput.jobsAfter,[]);
  if(!phone){
    // Check the scripting contract on a constrained budget. A serial run
    // must never report concurrency or recovery from a disabled cache.
    const serial=await page.evaluate(async()=>{
      const {activeComparisons}=await import('/studio-scene.mjs');
      const {getCompute,putCompute}=await import('/compute-settings.mjs');
      const {runMixed}=await import('/mixed-load.mjs');
      const original=getCompute();
      try{
        putCompute({...original,totalWorkers:1,tileSize:32,cacheMiB:0});
        const options={scenes:activeComparisons(),days:1/24,stepSeconds:60,hours:0.02,spacing:30};
        const {runs,cancellation}=await runMixed({...options,measureCancellation:true});
        const tiny=await runMixed({...options,spacing:90,measureCancellation:true});
        const normal=await runMixed(options);
        return {runs,cancellation,singleTile:tiny.cancellation,disabled:normal.cancellation};
      }finally{putCompute(original);}
    });
    assert.ok(serial.runs.every(r=>!r.overlap&&r.concurrentInputs===0&&r.concurrentP95InputMs===null));
    assert.equal(serial.cancellation.concurrent,false);
    assert.match(serial.cancellation.reason,/No cached rows/);
    assert.match(serial.singleTile.reason,/larger than one tile/);
    assert.equal(serial.disabled,null);
    assert.equal(await jobs(),0);
    const checks=await page.evaluate(async()=>{
      const {activeComparisons}=await import('/studio-scene.mjs');
      const {runMixed}=await import('/mixed-load.mjs');
      const scenes=activeComparisons();
      const options={scenes,days:1/24,stepSeconds:59.9996,hours:0.02,spacing:30};
      const noReading=Object.getOwnPropertyDescriptor(navigator,'getBattery');
      const stop=new AbortController();
      let stopped=false;
      try{
        Object.defineProperty(navigator,'getBattery',{configurable:true,value:()=>new Promise(()=>{})});
        const run=runMixed({...options,signal:stop.signal});
        stop.abort();
        try{await run;}catch(error){stopped=error.name==='AbortError';}
      }finally{
        if(noReading)Object.defineProperty(navigator,'getBattery',noReading);
        else delete navigator.getBattery;
      }
      const result=await runMixed(options);
      const actual=(await result.oem.text()).split(/\r?\n/).filter(line=>/^\d{4}-\d\d-\d\dT/.test(line)).length;
      let callback='';
      try{
        await runMixed({...options,onProgress:msg=>{if(msg.includes('First tile in'))throw Error('stop at preview');}});
      }catch(e){callback=e.message;}
      return {stopped,probe:!!scenes.probe,actual,reported:result.runs[1].export.samples,callback};
    });
    assert.deepEqual(checks,{stopped:true,probe:false,actual:61,reported:61,callback:'stop at preview'});
    assert.equal(await jobs(),0);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(uploads,[]);
}catch(e){
  console.error(errors,uploads,await page?.locator('#sd-compute').innerText({timeout:1000}).catch(()=>null));
  await page?.screenshot({path:join(dir,'error.jpg')}).catch(()=>{});
  await finish?.(e);throw e;
}finally{await finish?.();await browser?.close();await app.close();}
