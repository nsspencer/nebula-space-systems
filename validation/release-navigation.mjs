// No tracing during timing. Compare a fresh profile with its own reload,
// keeping the server, catalog, viewport and readiness milestone identical.
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {livePage,launchOptions,desktop,globeReady} from '../tests/live-navigation-fixture.mjs';
import {timingSummary} from './release-metrics.mjs';

const n=Number(process.env.ORBITAL_NAV_PAIRS??5);
if(!Number.isSafeInteger(n)||n<1)throw Error('ORBITAL_NAV_PAIRS must be a positive integer.');
// The orbit phase can begin while textures are still being uploaded. Make
// reload during startup a distinct, reproducible stress case (0 ms).
const settleMs=Number(process.env.ORBITAL_NAV_SETTLE_MS??8000);
if(!Number.isSafeInteger(settleMs)||settleMs<0)throw Error('ORBITAL_NAV_SETTLE_MS must be a nonnegative integer.');
const path=join(process.env.ORBITAL_TEST_OUTPUT,'navigation.json');
const app=await start({port:0,host:'127.0.0.1',offline:true});
const report={
  pairs:n,headless:true,desktop,flags:launchOptions.args,settleMs,
  start:'Immediately before goto or reload. Browser launch excluded.',
  ready:'Orbit phase visible, using the same selector as the live navigation test.',
  cold:'New browser process with a new profile per pair. The loopback server and OS file caches are shared.',
  warm:'Same page reload after '+settleMs+' ms. Route interception disables the HTTP cache in both cases.',
  fixture:'37 synthetic objects, offline loopback, blocked service workers, no trace.',
  rows:[],summary:{}
};
try{
  for(let pair=1;pair<=n;pair++){
    const browser=await chromium.launch(launchOptions);
    try{
      report.browser=browser.version();
      const page=await livePage(browser);
      for(const kind of ['cold','warm']){
        const row={pair,kind};
        if(kind==='warm'&&settleMs)await page.waitForTimeout(settleMs);
        const t=performance.now();
        try{
          const options={waitUntil:'domcontentloaded',timeout:45000};
          if(kind==='cold')await page.goto(app.url+'/',options);
          else await page.reload(options);
          row.domMs=Math.round(performance.now()-t);
          await globeReady(page);
          row.readyMs=Math.round(performance.now()-t);
          row.browser=await page.evaluate(()=>{
            const nav=performance.getEntriesByType('navigation')[0];
            const assets=performance.getEntriesByType('resource');
            return {documentReceivedMs:nav?.responseEnd,unloadEndMs:nav?.unloadEventEnd,
              firstResourceMs:assets[0]?.startTime,interactiveMs:nav?.domInteractive};
          });
        }catch(e){
          row.error=e.message;
          row.elapsedMs=Math.round(performance.now()-t);
        }
        report.rows.push(row);
        console.log(row);
        if(row.error)break;
      }
    }finally{await browser.close();}
    for(const kind of ['cold','warm']){
      report.summary[kind]=timingSummary(report.rows.filter(s=>s.kind===kind));
    }
    await writeFile(path,JSON.stringify(report,null,2));
  }
  console.log(report.summary);
  if(report.rows.some(row=>row.error))process.exitCode=1;
}finally{await app.close();}
