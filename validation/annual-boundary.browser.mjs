// Isolated numerical experiment. End ordinary DOP853 steps on one or
// both prescribed ignition times. No installed source file is modified.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {launchOptions} from '../tests/live-navigation-fixture.mjs';
import {start} from '../server.mjs';
const app=await start({port:0,host:'127.0.0.1',offline:true});
let browser;
try{
  const file=await readFile('public/force-solver.mjs','utf8');
  const {design}=JSON.parse(await readFile('public/annual-reference.json','utf8'));
  const events=design.commands.filter((c,i,list)=>!i||c.t!==list[i-1].t+list[i-1].dt).map(c=>design.epoch+c.t*1000);
  const samples=[];
  browser=await chromium.launch(launchOptions);
  for(const selection of [[],events.slice(0,1),events.slice(1),events]){
    const page=await browser.newPage();
    await page.route('**/*',r=>r.request().url().startsWith(app.url+'/')?r.continue():r.abort());
    await page.route(app.url+'/check',r=>r.fulfill({contentType:'text/html',body:'<!DOCTYPE html>'}));
    const body=file.replace('const remaining = limitSeconds - elapsed;',
      'const limit = Math.min(limitSeconds,...'+JSON.stringify(selection)+
      '.map(t=>(t-epoch)/1000).filter(t=>t>elapsed)); const remaining = limit - elapsed;')
      .replace('=== remaining ? limitSeconds :','=== remaining ? limit :');
    if(!body.includes('const remaining = limit - elapsed;'))throw Error('Check the solver instrumentation.');
    await page.route('**/force-solver.mjs',r=>r.fulfill({contentType:'text/javascript',body}));
    await page.goto(app.url+'/check');
    const data=await page.evaluate(async()=>{
      const {annualReplay,loadAnnual}=await import('/annual-checks.mjs');
      const lib=await import('/assets/satellite.mjs');
      const bundle=await loadAnnual();
      return annualReplay(bundle,lib,{id:'trim-5',day:7});
    });
    console.log(selection.map(t=>(t-design.epoch)/1000),data.rows.map(r=>r.positionM));
    samples.push({selection,rows:data.rows});
    await page.close();
  }
  await writeFile('output/Annual-controls/boundary-isolation.json',JSON.stringify({
    solverSHA256:createHash('sha256').update(file).digest('hex'),events,samples},null,2));
}finally{await browser?.close();await app.close();}
