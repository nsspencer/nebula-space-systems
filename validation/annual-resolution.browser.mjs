// Compare locally produced independent validation fixtures to Chrome
// trajectories. The harness only reads files, starts Chrome and saves output.
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {launchOptions} from '../tests/live-navigation-fixture.mjs';
import {start} from '../server.mjs';

const dir='output/Annual-resolution',archive='output/Annual-controls';
const hashes={};
async function load(path){
  const data=await readFile(path);
  hashes[path]=createHash('sha256').update(data).digest('hex');
  return path.endsWith('.json')?JSON.parse(data):null;
}
const cases=[];
const preview=process.argv.includes('--preview');
for(const tag of await readdir(dir,{withFileTypes:true})){
  if(!tag.isDirectory())continue;
  const folder=dir+'/'+tag.name;
  for(const name of await readdir(folder)){
    if(!name.startsWith('orekit-itrf-adaptive')||!name.endsWith('.json'))continue;
    const mode=name.includes('trim')?'trim-exact':'plan';
    const ref=await load(folder+'/'+name);
    const flights=preview?archive:dir;
    const arc=await load(flights+'/browser-'+mode+'.json');
    const fine=await load(flights+'/browser-'+mode+'-tight.json');
    const other=await load(archive+'/'+name.replace('-tight',''));
    const deep=await load(archive+'/deep/'+name.replace(/(-tight)?\.json$/,'-tight.json'));
    for(const key of ['lnxp1990.440','tai-utc.dat','egm96-12.txt'])assert.equal(ref.sha256[key],other.sha256[key]);
    cases.push({tag:tag.name,mode,ref,arc,fine,other,deep});
  }
}
const sequence=await Promise.all(['baseline','legacy','precise','refined'].map(mode=>load(dir+'/sequence-'+mode+'.json')));
// The old epoch rotation added sub-picometre/s noise. The adjacent
// interpolation samples straddle midnight and may intentionally differ.
assert.equal(sequence[0].rows.length,sequence[1].rows.length);
for(const [i,a] of sequence[0].rows.entries()){
  const b=sequence[1].rows[i];
  for(const k of ['day','p','itrfM','massKg'])assert.deepEqual(a[k],b[k],k+' at day '+a.day);
  if(a.day===0)assert.ok(Math.hypot(...a.vel.map((x,j)=>x-b.vel[j]))<1e-11);
  else assert.deepEqual(a.vel,b.vel,'Legacy velocity at day '+a.day);
}
for(const file of ['validation/annual-sequence.browser.mjs','validation/accuracy-drift.py','validation/ShadowDP853.java','public/annual-checks.mjs','validation/annual-resolution.browser.mjs'])await load(file);
const app=await start({port:0,host:'127.0.0.1',offline:true});
let browser;
try{
  browser=await chromium.launch(launchOptions);
  const page=await browser.newPage();
  await page.route('**/*',r=>r.request().url().startsWith(app.url+'/')?r.continue():r.abort());
  await page.route(app.url+'/compare',r=>r.fulfill({contentType:'text/html',body:'<!DOCTYPE html>'}));
  await page.goto(app.url+'/compare');
  const report=await page.evaluate(async ({cases,sequence})=>{
    const {compareControl,defaultBudgets}=await import('/annual-checks.mjs');
    const results=[];
    for(const {tag,mode,ref,arc,fine,other,deep} of cases){
      const mate=cases.find(c=>c.mode===mode&&c.tag===tag&&c.ref.penumbraStepS!==ref.penumbraStepS);
      const rows=compareControl(arc,ref,{refined:fine,alternate:mate?.ref});
      const a=compareControl(arc,other),b=compareControl(arc,deep);
      for(const [i,row] of rows.entries())if(Number.isFinite(row.positionM)){
        results.push({tag,mode,stepS:ref.penumbraStepS,...row,oneSecondM:a[i].positionM,quarterSecondM:b[i].positionM});
      }
    }
    const handoff=[];
    const oracle=cases.find(c=>c.tag==='shadow-daily'&&c.mode==='trim-exact'&&c.ref.penumbraStepS===.45);
    const alt=cases.find(c=>c.tag==='shadow-daily'&&c.mode==='trim-exact'&&c.ref.penumbraStepS===.9);
    for(const run of sequence.slice(1)){
      const reference=oracle.ref.rows.at(-1).day===365?oracle.ref:alt.ref;
      const rows=compareControl(run,reference,{alternate:alt.ref,refined:sequence[3]});
      for(const [i,r] of rows.entries()){
        const delta=Math.hypot(...run.rows[i].p.map((x,j)=>x-oracle.arc.rows[i].p[j]));
        handoff.push({mode:run.mode,...r,vsEngineeringM:delta});
      }
    }
    return {userAgent:navigator.userAgent,budgets:defaultBudgets,results,handoff};
  },{cases,sequence});
  for(const mode of ['legacy','precise','refined']){
    const year=report.handoff.find(r=>r.day===365&&r.mode===mode);
    console.log('Sequence',mode,'year difference m',year.positionM,'vs campaign m',year.vsEngineeringM);
  }
  for(const c of cases){
    const rows=report.results.filter(r=>r.tag===c.tag&&r.mode===c.mode&&r.stepS===c.ref.penumbraStepS);
    console.log(c.tag,c.mode,c.ref.penumbraStepS,rows.map(r=>r.day+': '+r.transverseM.toFixed(5)).join(' '));
  }
  if(!preview){
    assert.ok(report.results.filter(r=>r.tag==='shadow-daily'&&r.day===365).length===4);
    assert.ok(report.handoff.every(r=>Number.isFinite(r.positionM)));
    const keys=Object.keys(report.results[0]);
    const cell=v=>typeof v==='string'?'"'+v.replaceAll('"','""')+'"':v??'';
    const csv=[keys.join(','),...report.results.map(r=>keys.map(k=>cell(r[k])).join(','))].join('\n')+'\n';
    await writeFile(dir+'/resolution.csv',csv);
    const heads=Object.keys(report.handoff[0]);
    await writeFile(dir+'/sequence.csv',[heads.join(','),...report.handoff.map(r=>heads.map(k=>cell(r[k])).join(','))].join('\n')+'\n');
    await writeFile(dir+'/resolution.json',JSON.stringify({...report,hashes},null,2)+'\n');
  }
}finally{await browser?.close();await app.close();}
