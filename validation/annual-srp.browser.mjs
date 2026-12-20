// Numerical controls only. Each browser context receives the same installed
// code except for the stated penumbra integration ceiling on the isolated
// response. No source file, reference state or installed server is modified.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {launchOptions} from '../tests/live-navigation-fixture.mjs';
import {start} from '../server.mjs';
const dir='output/Annual-controls/';
await mkdir(dir,{recursive:true});
const hashes={};
async function read(path){
  const text=await readFile(path,'utf8');
  hashes[path]=createHash('sha256').update(text).digest('hex');
  return path.endsWith('.json')?JSON.parse(text):text;
}
const probes=(await read(dir+'orekit-lighting.json')).probes;
const source=await read('public/force-solver.mjs');
const {epoch,orbit,rows,massKg}=await read('output/Meridian-Orbit/trim.json');
const reference=await read('output/Accuracy/orekit-itrf.json');
const app=await start({port:0,host:'127.0.0.1',offline:true});
let browser;
try{
  browser=await chromium.launch(launchOptions);
  const runs=[];
  const steps=(process.env.SRP_STEPS??'0.5,0.125,0.03125').split(',').map(Number);
  for(const step of steps){
    if(!Number.isFinite(step)||step<=0)throw Error('Choose positive time steps.');
    const page=await browser.newPage();
    await page.route('**/*',r=>r.request().url().startsWith(app.url+'/')?r.continue():r.abort());
    await page.route(app.url+'/check',r=>r.fulfill({contentType:'text/html',body:'<!DOCTYPE html>'}));
    const edited=source.replace('Math.abs(h) > 0.5','Math.abs(h) > '+step)
      .replace('Math.max(0.5, Math.abs(h) / 4)','Math.max('+step+', Math.abs(h) / 4)');
    if(!edited.includes('Math.max('+step+', Math.abs(h) / 4)'))throw Error('Check the control substitution.');
    await page.route(app.url+'/force-solver.mjs',r=>r.fulfill({contentType:'text/javascript',body:edited}));
    await page.goto(app.url+'/check');
    page.on('console',m=>console.log(step,m.text()));
    const data=await page.evaluate(async ({probes,epoch,orbit,massKg,initial,reference,days})=>{
      const {forceDerivative,sunlightFraction,bodyVectors,advancedTrajectory}=await import('/forces.mjs');
      const {signedRTN}=await import('/validation-compute.mjs');
      const {projectedAreas,forceSource,propagation,...settings}=orbit;
      const f={...settings,inertialAxes:true,iau:true,massKg};
      const full=forceDerivative(f),dark=forceDerivative({...f,srp:false});
      const direct=probes.map(({seconds,ratio,temeM,sunTemeM,srpMps2})=>{
        const ms=epoch+seconds*1000,p=temeM.map(v=>v*.001),a=[],b=[];
        const model=full(ms,[...p,0,0,0],a);
        dark(ms,[...p,0,0,0],b);
        const sameSun=sunlightFraction(...p,...sunTemeM.map((x,i)=>x*.001-p[i]));
        const diff=srpMps2.map((x,i)=>1000*(a[i+3]-b[i+3])-x);
        const sun=bodyVectors(ms);
        return {seconds,reference:ratio,model,sameSun,dratio:model-ratio,
          sunM:Math.hypot(...sunTemeM.map((x,i)=>1000*sun[i]-x)),forceMps2:Math.hypot(...diff)};
      });
      const vector=([x,y,z])=>({x,y,z});
      const at=advancedTrajectory({position:vector(initial.p),velocity:vector(initial.vel)},epoch,f);
      const started=performance.now();
      const samples=reference.rows.filter(r=>r.day<=days).map(({day,p,vel})=>{
        const {x,y,z}=at(epoch+day*86400000).position;
        const [R,T,N]=signedRTN([x*1000,y*1000,z*1000],p,vel);
        const result={day,R,T,N,positionM:Math.hypot(R,T,N),elapsedS:(performance.now()-started)/1000};
        console.log(JSON.stringify(result));
        return result;
      });
      return {direct,samples};
    },{probes,epoch,orbit,massKg,initial:rows[0].plan,reference,days:Number(process.env.SRP_DAYS??30)});
    if(!runs.length)await writeFile(dir+'lighting-checks.json',JSON.stringify({hashes,rows:data.direct},null,2));
    runs.push({step,samples:data.samples});
    await writeFile(dir+'penumbra-controls.json',JSON.stringify({hashes,runs},null,2));
    await page.close();
  }
}finally{await browser?.close();await app.close();}
