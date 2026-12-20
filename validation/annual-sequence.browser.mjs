// Exercise the same two physical burns as the independent reference with
// the public mission sequence solver. One continuous segment per burn.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {launchOptions} from '../tests/live-navigation-fixture.mjs';
import {start} from '../server.mjs';
const dir='output/Annual-resolution/';
await mkdir(dir,{recursive:true});
const mode=process.argv[2]??'precise';
const {design}=JSON.parse(await readFile('public/annual-reference.json','utf8'));
const hashes={};
for(const file of ['mission-sequence','force-solver','forces','annual-checks','trajectory']){
  hashes[file]=createHash('sha256').update(await readFile('public/'+file+'.mjs')).digest('hex');
}
const app=await start({port:0,host:'127.0.0.1',offline:true});
let browser;
try{
  browser=await chromium.launch(launchOptions);
  const page=await browser.newPage();
  await page.route('**/*',r=>r.request().url().startsWith(app.url+'/')?r.continue():r.abort());
  await page.route(app.url+'/mission',r=>r.fulfill({contentType:'text/html',body:'<!DOCTYPE html>'}));
  await page.goto(app.url+'/mission');
  page.on('console',m=>console.log(m.text()));
  const result=await page.evaluate(async ({design,mode})=>{
    const lib=await import('/assets/satellite.mjs');
    const {satelliteRecord}=await import('/astro.mjs');
    const {normalizeForces,temeToItrf}=await import('/forces.mjs');
    const {epoch,record,thrustN,ispS:ispSeconds,massKg}=design;
    const {propagation,forceSource,projectedAreas,...options}=design.orbit;
    const forces=normalizeForces({...options,iau:true,inertialAxes:true,massKg,...(mode==='refined'&&{rtol:1e-12,maxStepSeconds:30})});
    const burn=along=>({type:'finite',seconds:30,direction:[0,along,0],thrustN});
    const coast=seconds=>({type:'coast',seconds});
    const sequence={massKg,propellantKg:1,ispSeconds,segments:[coast(2490),burn(1),coast(8229-2520),burn(-1)],
      ...(mode==='legacy'&&{exactIgnition:false})};
    Object.assign(record[16],{propagator:'advanced',forces,sequence});
    const mission=satelliteRecord(record,lib).mission;
    const meters=({x,y,z})=>[1000*x,1000*y,1000*z];
    const rows=[];
    const start=performance.now();
    for(const day of [0,1,3,7,30,90,180,365]){
      const t=epoch+day*86400000;
      const state=mission.propagate(t);
      const bracket=day?[-1,-.5,0,.5,1].map(dt=>{
        const sample=mission.propagate(t+dt*1000);
        return {dt,p:meters(sample.position),v:meters(sample.velocity)};
      }):null;
      rows.push({day,p:meters(state.position),vel:meters(state.velocity),bracket,
        itrfM:meters(temeToItrf(state,t,forces).position),massKg:mission.at(t).massKg});
      console.log(mode+' day '+day+' at '+Math.round((performance.now()-start)/1000)+' s');
    }
    return {epoch,mode,forces,rows,sequence,segments:mission.segments,browser:navigator.userAgent};
  },{design,mode});
  await writeFile(dir+'sequence-'+mode+'.json',JSON.stringify({...result,hashes},null,2)+'\n');
}finally{await browser?.close();await app.close();}
