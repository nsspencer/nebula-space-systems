// All physical and numerical comparisons execute in a fresh Chromium page.
// Node loads frozen files, records their digests and writes the report.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {launchOptions} from '../tests/live-navigation-fixture.mjs';
import {start} from '../server.mjs';
const dir='output/Annual-controls/';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const hashes={};
async function read(path){
  const bytes=await readFile(path);
  hashes[path]=hash(bytes);
  return path.endsWith('.json')?JSON.parse(bytes):bytes.toString();
}
const arcs={},archive={};
for(const mode of ['plan','trim','without-srp','central','central-without-srp','plan-tight','trim-tight','trim-exact','trim-exact-tight'])
  arcs[mode]=await read(dir+'browser-'+mode+'.json');
for(const name of ['trim','trim-tight','orekit-plan','orekit-trim','orekit-plan-coarse','orekit-trim-coarse'])
  archive[name]=await read('output/Meridian-Orbit/'+name+'.json');
const lighting=await read(dir+'lighting-checks.json'),edges=await read(dir+'penumbra-controls.json');
for(const name of ['validation/annual-report.browser.mjs','validation/annual-flight.browser.mjs','validation/accuracy-drift.py',
  'validation/annual-srp.browser.mjs','validation/build-annual.mjs','public/annual-checks.mjs','public/validation-compute.mjs',
  'validation/annual-boundary.browser.mjs',dir+'boundary-isolation.json',
  'public/annual-reference.json','public/annual-checksum.mjs'])await read(name);
const app=await start({port:0,host:'127.0.0.1',offline:true});
let browser;
try{
  browser=await chromium.launch(launchOptions);
  const page=await browser.newPage();
  await page.route('**/*',r=>r.request().url().startsWith(app.url+'/')?r.continue():r.abort());
  await page.route(app.url+'/report',r=>r.fulfill({contentType:'text/html',body:'<!DOCTYPE html>'}));
  await page.goto(app.url+'/report');
  const report=await page.evaluate(async({arcs,archive,lighting,edges})=>{
    const {loadAnnual,compareControl,sourceChecks,sourceDifference,perturbControl,propagateControl,crossing,defaultBudgets}=
      await import('/annual-checks.mjs');
    const {signedRTN}=await import('/validation-compute.mjs');
    const {flight}=await import('/engineering-orbit.mjs');
    const lib=await import('/assets/satellite.mjs');
    const {design,controls}=await loadAnnual();
    const burnMatrix=[];
    const ordinary={maxStepSeconds:90,rtol:1e-10},tightened={maxStepSeconds:30,rtol:1e-12};
    const burnRef=controls.find(s=>s.id==='trim-5').reference;
    for(const before of [ordinary,tightened]){
      for(const after of [ordinary,tightened]){
        const test=propagateControl(design,lib,{mode:'trim',overrides:before,postBurn:after,days:[0,1,3,7]});
        for(const row of compareControl(test,burnRef))burnMatrix.push({before:before.maxStepSeconds,after:after.maxStepSeconds,...row});
      }
    }
    const norm=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
    const solutions=[],legacy=[],sensitivity=[],cadence=[];
    const tight=archive['trim-tight'];
    for(const dense of [false,true]){
      const f=flight(tight.record,lib,null,tight.orbit,tight);
      if(dense)for(let s=0;s<86400;s+=10)f.plan.at(tight.epoch+s*1000);
      const p=f.plan.at(tight.epoch+86400000).p.map(v=>v*1000);
      cadence.push({dense,day:1,archiveM:norm(p,tight.rows[1].plan.p.map(v=>1000*v)),newM:norm(p,arcs['plan-tight'].rows[1].p)});
    }
    for(const spec of controls){
      const arc=arcs[spec.mode],refined=arcs[spec.mode+'-tight'];
      const alternate=controls.find(s=>s.id===spec.alternate);
      const restrict=arc=>({...arc,rows:arc.rows.filter(r=>r.day<=spec.reference.rows.at(-1).day)});
      const cases=[arc,refined];
      if(spec.mode==='trim')cases.push(arcs['trim-exact'],arcs['trim-exact-tight']);
      for(const run of cases.filter(Boolean)){
        const pair=arcs[run.mode.endsWith('-tight')?run.mode.slice(0,-6):run.mode+'-tight'];
        const rows=compareControl(restrict(run),spec.reference,{alternate:alternate?.reference,refined:pair});
        for(const row of rows)solutions.push({id:spec.id,mode:run.mode,alternate:alternate?.id||'',...row});
      }
    }
    for(const mode of ['plan','trim','plan-tight','trim-tight']){
      const key=mode.startsWith('trim')?'trajectory':'plan',coast=key==='plan';
      const source=archive[mode.endsWith('-tight')?'trim-tight':'trim'];
      const oracle=archive['orekit-'+(coast?'plan':'trim')],coarse=archive['orekit-'+(coast?'plan':'trim')+'-coarse'];
      for(const row of arcs[mode].rows){
        const old=source.rows.find(s=>s.day===row.day)[key];
        const replayM=norm(row.p,old.p.map(v=>1000*v));
        const replayMps=norm(row.vel,old.vel.map(v=>1000*v));
        const point=oracle.rows.find(s=>s.day===row.day);
        const loose=coarse.rows.find(s=>s.day===row.day);
        const [radialM,transverseM,normalM]=signedRTN(row.p,point.p,point.vel);
        const {crossingMs,interpolationM}=crossing(row.bracket,point);
        legacy.push({mode,day:row.day,replayM,replayMps,radialM,transverseM,normalM,positionM:norm(row.p,point.p),
          velocityMps:norm(row.vel,point.vel),crossingMs,interpolationM,ordinaryMaxStepS:oracle.maxStepS,
          looseMaxStepS:coarse.maxStepS,changeM:loose?norm(point.p,loose.p):null});
      }
    }
    for(const [key,[label,delta]] of Object.entries(sourceChecks)){
      const shifted=perturbControl(design,'plan',key,delta);
      const trial=propagateControl(shifted.design,lib,{days:[0,1,3,7],sampleOffsetMs:shifted.sampleOffsetMs});
      for(const [i,row] of sourceDifference(trial,arcs.plan).entries())
        sensitivity.push({key,label,delta,day:trial.rows[i].day,...row});
    }
    const max=(series,key)=>Math.max(...series.map(r=>Math.abs(r[key])));
    const illuminated=lighting.rows.filter(r=>r.reference===1),partial=lighting.rows.filter(r=>r.reference>0&&r.reference<1);
    const direct={count:lighting.rows.length,penumbra:partial.length,full:illuminated.length,
      maxRatio:max(lighting.rows,'dratio'),maxSunM:max(lighting.rows,'sunM'),
      maxForceMps2:max(lighting.rows,'forceMps2'),maxFullSunForceMps2:max(illuminated,'forceMps2')};
    const penumbra=edges.runs.map(run=>({stepS:run.step,day:run.samples.at(-1).day,
      positionM:run.samples.at(-1).positionM,deltaM:run.samples.at(-1).positionM-edges.runs[0].samples.at(-1).positionM}));
    return {userAgent:navigator.userAgent,budgets:defaultBudgets,design,controls:controls.map(({reference,...s})=>s),
      direct,penumbra,solutions,legacy,sensitivity,cadence,burnMatrix};
  },{arcs,archive,lighting,edges});
  const csv=rows=>{
    const cell=v=>v==null?'':typeof v==='number'?v:'"'+String(v).replaceAll('"','""')+'"';
    const keys=Object.keys(rows[0]);
    return [keys.join(','),...rows.map(row=>keys.map(k=>cell(row[k])).join(','))].join('\n')+'\n';
  };
  assert.equal(report.legacy.length,32);
  assert.ok(report.legacy.every(r=>r.replayM<1e-6&&r.replayMps<1e-8));
  assert.ok(report.solutions.every(r=>Number.isFinite(r.positionM)&&(!r.day||Number.isFinite(r.crossingMs))));
  assert.equal(report.sensitivity.length,28);
  for(const [name,rows] of Object.entries({controls:report.solutions,historical:report.legacy,sensitivity:report.sensitivity,burns:report.burnMatrix}))
    await writeFile(dir+name+'.csv',csv(rows));
  await writeFile(dir+'report.json',JSON.stringify({...report,hashes},null,2)+'\n');
  console.log(report.solutions.length,'controls,',report.sensitivity.length,'input shifts,',report.legacy.length,'historical checkpoints');
  console.log(report.direct,report.penumbra,report.cadence);
  console.table(report.solutions.filter(r=>r.day===365).map(r=>({case:r.id,mode:r.mode,error:r.positionM,delay:r.crossingMs})));
}finally{await browser?.close();await app.close();}
