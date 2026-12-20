// Check the source data and terrain profile inside an offline browser session.
import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {start} from '../server.mjs';

const dir='output/Meridian-Year/weather';
const read=async f=>JSON.parse(await readFile(join(dir,f),'utf8'));
const data=await read('ground-data-terrain.json');
const raw=await Promise.all(data.stations.map(async s=>({
  hourly:(await read('weather-source/'+s.id+'.json')).hourly,
  elevation:(await read('terrain-source/'+s.id+'.json')).elevation
})));
const executablePath=[process.env.CHROME_PATH,
  join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),'/usr/bin/chromium'].find(x=>x&&existsSync(x));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage();
  await page.route('**/*',route=>{
    const req=route.request();
    if(!req.url().startsWith(app.url+'/')||req.method()!=='GET')return route.abort();
    return route.continue();
  });
  await page.goto(app.url+'/engineering-ground.mjs');
  await page.evaluate(async ()=>{
    window.ground=await import('/engineering-ground.mjs');
    window.orbit=await import('/engineering-orbit.mjs');
  });
  await page.context().setOffline(true);
  const result=await page.evaluate(({data,raw})=>{
    const {stationArchive,groundDefaults,groundService,terrainProfile}=window.ground;
    const check=(x,text)=>{if(!x)throw Error(text);};
    const sites=stationArchive(data),conditions={...groundDefaults(),outages:false,terrainMask:true};
    const c={groundArchive:data,operations:{conditions,requests:{stopS:0}}};
    const s=groundService(c,window.orbit.makeSites(sites),Date.parse(data.startUtc),365*86400+2400);
    check(s.events.length===8760,'Hourly boundaries');
    const rows=s.finish([],[]).rows;
    const csv=['id,bearingDeg,geometricTerrainDeg,localK4over3Deg,maskDeg,combinedGeometricDeg'];
    let verified=0,terrainSamples=0,maxError=0;
    for(const [i,record] of data.stations.entries()){
      const {hourly,elevation}=raw[i];
      for(let t=0;t<data.count;t++){
        check(hourly.rain[t+1]===record.rainMm[t]&&hourly.wind_speed_10m[t]===record.windMps[t],record.id+' weather '+t);
        verified++;
      }
      const grid=record.terrain;
      check(JSON.stringify(elevation)===JSON.stringify(grid.elevationsM),record.id+' terrain samples');
      terrainSamples+=elevation.length;
      const antenna=sites[i].terrainAntennaM;
      const geom=terrainProfile(grid,antenna,1),effective=terrainProfile(grid,antenna,4/3);
      check(rows[i].maxTerrainDeg===Math.max(...geom.map(x=>x[1])),record.id+' summary');
      for(const [j,[a,h]] of geom.entries()){
        for(const k of [1,4/3]){
          const r=6371000*k;
          const truth=Math.max(0,...grid.distancesM.map((distance,b)=>{
            const rr=r+elevation[1+j*grid.distancesM.length+b];
            const x=rr*Math.cos(distance/r)-(r+elevation[0]+antenna);
            const y=rr*Math.sin(distance/r);
            return Math.asin(x/Math.hypot(x,y))*180/Math.PI;
          }));
          const actual=k===1?h:effective[j][1];
          maxError=Math.max(maxError,Math.abs(actual-truth));
        }
        csv.push([record.id,a,h,effective[j][1],record.maskDeg,Math.max(h,record.maskDeg)].join(','));
      }
    }
    check(maxError<1e-8,'Horizon cross-check');
    return {verified,terrainSamples,maxError,profiles:rows.filter(r=>r.maxTerrainDeg>6).map(r=>[r.station,r.maxTerrainDeg]),csv:csv.join('\n')+'\n'};
  },{data,raw});
  const {csv,...summary}=result;
  await writeFile(join(dir,'terrain-profiles.csv'),csv);
  await writeFile(join(dir,'ground-check.json'),JSON.stringify(summary,null,2));
  console.log(summary);
}finally{
  await browser?.close();
  await app.close();
}
