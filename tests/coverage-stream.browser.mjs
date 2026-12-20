// Test durable tile recovery in new workers, including a full page reload.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(p=>p&&existsSync(p));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],version:1,offline:true}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:38,longitude:-77}}}));
  const loc=selector=>page.locator(selector);
  const button=(selector,name)=>loc(selector).getByRole('button',{name,exact:true}).click();
  page.setDefaultTimeout(11000);
  try{
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await loc('#st-plot canvas').first().waitFor({timeout:45000});

    await loc('#st-module').click();await loc('#st-insert-coverage').click();
    await loc('#study-name').fill('Large grid');
    await loc('#study-area').selectOption('global');
    await loc('#study-spacing').fill('2');
    await loc('#study-estimate').filter({hasText:'16,200 cells'}).waitFor();
    await loc('#study-sense').uncheck();
    await loc('#study-mode').selectOption('sampled');
    await loc('#study-step').fill('60');
    await loc('#mission-apply').click();
    await loc('#st-edit-coverage').click();
    assert.equal(await loc('#study-spacing').inputValue(),'2');
    await loc('#study-clear-tiles').click();
    await loc('#mission-status').filter({hasText:'Cleared local grid checkpoints'}).waitFor();
    await loc('#mission-close').click();
    await button('#st-inspect','Add Workbench figure…');
    await loc('#sd-spatial [name=component]').selectOption('elevation');
    await loc('#sd-spatial [name=assets]').selectOption('max');
    await loc('#sd-spatial [name=stat]').selectOption('instant');
    await button('#sd-spatial','Apply & map');
    await loc('.st-grid-status').filter({hasText:/16,?200 valid/}).waitFor({timeout:45000});
    async function run(mode){
      return page.evaluate(async mode=>{
        const {runCoverage}=await import('/coverage.mjs');
        const {shellRecords}=await import('/trades.mjs');
        const lib=await import('/assets/satellite.mjs');
        const start=Date.UTC(2026,3,1);
        const records=shellRecords({planes:2,perPlane:2,altitudeKm:600,inclination:53,phase:10,propagator:'two-body'},start,lib);
        const controller=new AbortController();
        let last,tiles=0,preview=0;
        const t=performance.now();
        try{
          const precise=mode==='refined';
          const output=await runCoverage({start,end:start+(precise?10800000:3600000),records,mask:5,requiredCount:mode==='vote'?2:1,
            targets:[],grid:{spacing:precise?5:2,streamed:true,mode:precise?'refined':'sampled'},stepSeconds:30},{
            signal:controller.signal,onTile:event=>{
              last=event;
              if(event.cells){tiles++;preview+=event.cells.length;}
              if(mode==='abort'&&tiles===3)controller.abort();
            }});
          return {preview,tiles,reused:last.reused,total:last.total,cells:output.cells.length,mean:output.meanCoveragePct,ms:Math.round(performance.now()-t)};
        }catch(e){if(e.name==='AbortError')return {aborted:true,tiles};throw e;}
      },mode);
    }
    const cold=await run('abort');
    assert.deepEqual(cold,{aborted:true,tiles:3});
    await page.reload({waitUntil:'domcontentloaded'});
    const resumed=await run('resume');
    assert.equal(resumed.cells,16200);assert.equal(resumed.preview,16200);
    assert.ok(resumed.reused>=3*512*4&&resumed.reused<resumed.total);
    const warm=await run('warm');
    assert.equal(warm.reused,warm.total);
    assert.equal(resumed.mean,warm.mean);
    const change=await run('vote');
    assert.equal(change.reused,warm.total);
    assert.ok(change.mean<warm.mean);
    const refined=await run('refined'),restored=await run('refined');
    assert.equal(refined.reused,0);
    assert.equal(refined.total,restored.reused);
    assert.equal(refined.mean,restored.mean);
    const long=days=>page.evaluate(async days=>{
      const {runCoverage}=await import('/coverage.mjs');
      const {shellRecords}=await import('/trades.mjs');
      const lib=await import('/assets/satellite.mjs');
      const start=Date.UTC(2026,10,1);
      const records=shellRecords({planes:1,perPlane:1,phase:0,altitudeKm:600,inclination:53,propagator:'j2'},start,lib);
      let last;
      const result=await runCoverage({start,end:start+days*86400000,records,mask:10,
        grid:{mode:'sampled',spacing:30},stepSeconds:60},{preview:false,onTile:t=>last=t});
      return {blocks:last.blocks,total:last.total,reused:last.reused,missing:result.missingMs,stop:result.series.at(-1).time-start};
    },days);
    assert.deepEqual(await long(42),{blocks:6,total:432,reused:0,missing:0,stop:42*86400000});
    await page.reload({waitUntil:'domcontentloaded'});
    assert.deepEqual(await long(50),{blocks:8,total:576,reused:432,missing:0,stop:50*86400000});
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({resumed,warm,change,refined,restored}));
  }catch(e){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1250)));
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}
