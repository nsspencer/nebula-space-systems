// Propagate in a fresh browser at the original campaign settings. Use the
// same TEME seed in every variant and compare against independent Orekit runs.
import {chromium} from 'playwright-core';
import {launchOptions} from '../tests/live-navigation-fixture.mjs';
import {start} from '../server.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const dir='output/Accuracy/',archive='output/Meridian-Orbit/',hashes={};
async function read(path){
  const b=await readFile(path);
  hashes[path]=createHash('sha256').update(b).digest('hex');
  return JSON.parse(b);
}
const {epoch,orbit,rows,massKg}=await read(archive+'trim.json');
const app=await start({port:0,host:'127.0.0.1',offline:true});
let browser;
try{
  browser=await chromium.launch(launchOptions);
  const page=await browser.newPage();
  await page.route('**/*',r=>r.request().url().startsWith(app.url+'/')?r.continue():r.abort());
  await page.route(app.url+'/check',r=>r.fulfill({contentType:'text/html',body:'<!DOCTYPE html>'}));
  await page.goto(app.url+'/check');
  const result=[];
  for(const mode of ['without-drag','without-srp','itrf','itrf-without-srp','itrf-without-drag','plan','trim','trim-tight','once']){
    const archived=['plan','trim','trim-tight','once'].includes(mode);
    const path=archived?archive:dir;
    const reference=await read(path+'orekit-'+(mode==='trim-tight'?'trim':mode)+'.json');
    const past=archived?(mode==='plan'?rows:(await read(path+mode+'.json')).rows):null;
    const samples=await page.evaluate(async ({epoch,mode,orbit,massKg,initial,reference,past})=>{
      const {advancedTrajectory}=await import('/forces.mjs');
      const {signedRTN}=await import('/validation-compute.mjs');
      const {projectedAreas,forceSource,propagation,...settings}=orbit;
      const vector=([x,y,z])=>({x,y,z});
      const forces={...settings,inertialAxes:true,iau:true,massKg,
        drag:!mode.endsWith('without-drag'),srp:!mode.endsWith('without-srp')};
      const at=advancedTrajectory({position:vector(initial.p),velocity:vector(initial.vel)},epoch,forces);
      return reference.rows.map(({day,p,vel})=>{
        let value;
        if(past){
          const prev=past.find(row=>row.day===day);
          value=(mode==='plan'?prev.plan:prev.trajectory).p;
        }else{
          const {x,y,z}=at(epoch+day*86400000).position;
          value=[x,y,z];
        }
        const actual=value.map(x=>x*1000);
        const [R,T,N]=signedRTN(actual,p,vel);
        const positionM=Math.hypot(R,T,N);
        const equivalentDelayS=-T/Math.hypot(...vel);
        return {mode,day,R,T,N,positionM,equivalentDelayS,archived:!!past};
      });
    },{epoch,mode,orbit,massKg,initial:rows[0].plan,reference,past});
    assert.ok(samples[0].positionM<1e-5);
    assert.ok(samples.every(row=>Number.isFinite(row.positionM)));
    result.push(...samples);
    console.log(mode,samples.at(-1));
    await writeFile(dir+'diagnosis.json',JSON.stringify({hashes,result},null,2));
  }
  const fields=Object.keys(result[0]);
  await writeFile(dir+'diagnosis.csv',[fields.join(','),...result.map(row=>fields.map(k=>row[k]).join(','))].join('\n')+'\n');
}finally{await browser?.close();await app.close();}
