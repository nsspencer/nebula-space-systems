// Supplemental 365-day eclipse-step check. The immutable controls served
// by Studio retain the original 30-day 0.25 s source and digest.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {launchOptions} from '../tests/live-navigation-fixture.mjs';
import {start} from '../server.mjs';

const base='output/Annual-controls/',dir=base+'deep/';
const hashes={};
async function load(path){
  const data=await readFile(path);
  hashes[path]=createHash('sha256').update(data).digest('hex');
  return path.endsWith('.json')?JSON.parse(data):null;
}
const specs=[];
const short=await load('public/annual-reference.json');
for(const suffix of ['','-trim']){
  const id='adaptive'+suffix,source='orekit-itrf-'+id+'-tight.json';
  const reference=await load(dir+source);
  const published=short.controls.find(s=>s.id===id+'-tight').reference;
  assert.equal(reference.orekit,published.orekit);
  assert.equal(reference.penumbraStepS,.25);
  assert.equal(reference.maxStepS,75);
  assert.deepEqual(reference.sha256,published.sha256);
  assert.deepEqual(reference.rows.slice(0,published.rows.length),published.rows);
  assert.deepEqual(reference.rows.map(r=>r.day),[0,1,3,7,30,90,180,365]);
  const alternate=short.controls.find(s=>s.id===id).reference;
  for(const mode of suffix?['trim','trim-exact']:['plan']){
    const arc=await load(base+'browser-'+mode+'.json');
    const refined=await load(base+'browser-'+mode+'-tight.json');
    specs.push({id,mode,reference,alternate,arc,refined});
  }
}
for(const path of ['validation/annual-convergence.browser.mjs','validation/accuracy-drift.py',
  'public/annual-checks.mjs','public/validation-compute.mjs'])await load(path);
const app=await start({port:0,host:'127.0.0.1',offline:true});
let browser;
try{
  browser=await chromium.launch(launchOptions);
  const page=await browser.newPage();
  await page.route('**/*',r=>r.request().url().startsWith(app.url+'/')?r.continue():r.abort());
  await page.route(app.url+'/compare',r=>r.fulfill({contentType:'text/html',body:'<!DOCTYPE html>'}));
  await page.goto(app.url+'/compare');
  const report=await page.evaluate(async cases=>{
    const {compareControl,defaultBudgets}=await import('/annual-checks.mjs');
    const results=[];
    for(const {id,reference,alternate,arc,refined} of cases){
      for(const request of [arc,refined]){
        const comparison=request===arc?refined:arc;
        const rows=compareControl(request,reference,{alternate,refined:comparison});
        const ordinary=compareControl(request,alternate);
        for(const [i,row] of rows.entries()){
          const c=ordinary[i];
          results.push({id,mode:request.mode,...row,oneSecondM:c.positionM,oneSecondMs:c.crossingMs,
            timingChangeMs:row.day?row.crossingMs-c.crossingMs:null});
        }
      }
    }
    return {userAgent:navigator.userAgent,budgets:defaultBudgets,results};
  },specs);
  assert.equal(report.results.length,48);
  assert.ok(report.results.every(r=>Number.isFinite(r.positionM)&&Number.isFinite(r.referenceChangeM)&&
    Number.isFinite(r.browserChangeM)&&(!r.day||Number.isFinite(r.crossingMs))));
  const keys=Object.keys(report.results[0]);
  const cell=v=>typeof v==='string'?'"'+v.replaceAll('"','""')+'"':v??'';
  const csv=[keys.join(','),...report.results.map(r=>keys.map(k=>cell(r[k])).join(','))].join('\n')+'\n';
  await writeFile(dir+'convergence.csv',csv);
  await writeFile(dir+'convergence.json',JSON.stringify({...report,hashes},null,2)+'\n');
  console.table(report.results.filter(r=>r.day===365).map(r=>({mode:r.mode,positionM:r.positionM,crossingMs:r.crossingMs,
    referenceChangeM:r.referenceChangeM,browserChangeM:r.browserChangeM,status:r.status})));
}finally{await browser?.close();await app.close();}
