// Integration check of the actual live worker, independently of the UI.
// Use a disposable cache so the test never changes any live catalog.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(p=>p&&existsSync(p));
await mkdir('.orbital-cache',{recursive:true});
const cache=await mkdtemp('.orbital-cache/catalog-worker-test-');
const site=await start({host:'127.0.0.1',port:0,cache,offline:true,token:'test-feed'});
let browser;
try{
  const before=await (await fetch(site.url+'/api/catalog')).json();
  const base=before.elements.find(r=>r[0]==='25544');
  assert.ok(base,'The bundled catalog needs ISS for this test.');
  const row={NORAD_CAT_ID:base[0],OBJECT_NAME:'Invalid replacement',EPOCH:new Date(base[2]+86400000).toISOString(),
    MEAN_MOTION:35,ECCENTRICITY:0.001,INCLINATION:50,RA_OF_ASC_NODE:40,ARG_OF_PERICENTER:70,MEAN_ANOMALY:12};
  const push=body=>fetch(site.url+'/api/elements',{method:'POST',headers:{Authorization:'Bearer test-feed'},body:JSON.stringify(body)});
  assert.equal((await push({...row,EPOCH:'2026-02-29T00:00:00Z'})).status,400);
  assert.equal((await push(row)).status,202);
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage();
  await page.goto(site.url+'/worker.mjs');
  const result=await page.evaluate(async()=>{
    const worker=window.worker=new Worker('/worker.mjs',{type:'module'});
    const ask=window.ask=data=>new Promise((resolve,reject)=>{
      worker.onmessage=e=>e.data.error?reject(Error(e.data.error)):resolve(e.data.result);
      worker.onerror=e=>reject(Error(e.message));
      worker.postMessage(data);
    });
    const {total,rejectedPushes,propagator}=await ask({type:'catalog',id:1});
    const initial=await ask({type:'live-elements',id:2,satelliteId:'25544'});
    return {total,rejectedPushes,propagator,epoch:initial[2]};
  });
  assert.equal(result.rejectedPushes,1);
  assert.equal(result.epoch,base[2]);
  // Prevent every network request, including localhost, before propagation.
  await page.context().setOffline(true);
  const length=await page.evaluate(async time=>{
    const frame=await window.ask({type:'orbit-frame',id:3,time,view:{globe:true},trails:false});
    window.worker.terminate();
    return frame.heads.length;
  },base[2]+3600000);
  assert.ok(length>result.total,'Missing offline frame for bundled catalog.');
  console.log(result.total,'records ·',result.propagator,'· invalid push skipped · offline head buffer',length);
}finally{
  await browser?.close();
  await site.close();
}
