import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
const runMode=process.argv[2]??'trim';
if(!['once','trim','hold','quiet','trim-tight','annual','reserved'].includes(runMode))throw Error('Unknown campaign case.');
const annual=['annual','reserved'].includes(runMode);
const file=annual?'output/Meridian-Year/'+runMode+'/scenario.json':'output/Meridian-Month/chosen-scenario.json';
const scenario=await readFile(file,'utf8');
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH??join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe')});
  const page=await browser.newPage();
  page.on('console',msg=>console.log(msg.text()));
  await page.route('**/*',route=>route.request().url().startsWith(app.url+'/')?route.continue():route.abort());
  await page.route(app.url+'/test',route=>route.fulfill({contentType:'text/html',body:'<!DOCTYPE html>'}));
  await page.goto(app.url+'/test');
  const result=await page.evaluate(async ({scenario,mode})=>{
    const {importScenario}=await import('/scenarios.mjs');
    const lib=await import('/assets/satellite.mjs');
    const {flight}=await import('/engineering-orbit.mjs');
    const {assembledVehicle}=await import('/engineering-design.mjs');
    const {vehicleProperties}=await import('/engineering-vehicle.mjs');
    const p=importScenario(scenario),c=p.workspace.engineering;
    const vehicle=assembledVehicle(c.vehicle,c.signals);
    vehicle.components.find(x=>x.type==='bus').massKg+=c.operations.structure.harnessKg;
    const {massKg}=vehicleProperties(vehicle),epoch=p.start;
    const record=p.records.find(x=>x[0]===c.spacecraft);

    const orbit={...c.operations.orbit,propagation:'Campaign',projectedAreas:false};
    if(mode==='trim-tight')Object.assign(orbit,{maxStepSeconds:30,rtol:1e-12});
    const guidance=mode==='annual'||mode==='reserved'?c.operations.campaign:
      mode==='hold'?{stationkeeping:true,burnErrorPct:1,pointingErrorDeg:.2,odPositionM:10,odVelocityMps:.01}:
      mode==='quiet'?{stationkeeping:true,burnErrorPct:1,pointingErrorDeg:.2,odPositionM:2,odVelocityMps:.001,deadbandM:5000}: {};
    const f=flight(record,lib,null,orbit,{epoch,massKg,...guidance});
    const prop=vehicle.propulsion,exhaust=prop.ispS*9.80665,thrust=prop.thrustN,flow=thrust/exhaust;
    const controls=c.operations.burns.filter(b=>b.enabled).slice(0,mode==='once'?1:2);
    const cadence=guidance.checkEveryS??21600;
    const samples=[0,1,3,7,30,90,180,365].map(d=>d*86400);
    const encounters=Array.from({length:8641},(_,i)=>i*10);
    const diagnostics=mode==='annual'||mode==='reserved'?Array.from({length:1460},(_,i)=>(i+1)*21600):[];
    const stops=[...new Set([...samples,...controls.flatMap(b=>[b.startS,b.startS+b.durationS]),...encounters,...diagnostics])].sort((a,b)=>a-b);
    const t0=performance.now(),rows=[],firstDay=[],commands=[],sixHour=[];
    const fields=s=>({p:s.p,vel:s.vel,position:s.position,velocity:s.velocity,sunlight:s.sunlight});
    let mass=massKg,t=0,i=0;
    for(;;){
      const ms=epoch+t*1000,s=f.at(ms),nominal=f.plan.at(ms);
      if(diagnostics.length&&t>0&&t%21600===0)sixHour.push({day:t/86400,offsetM:s.offsetM});
      if(samples.includes(t)){
        rows.push({day:t/86400,plan:fields(nominal),trajectory:fields(s),offsetM:s.offsetM,
          altitudeKm:s.altitudeKm,massKg:mass,...f.metrics()});
        console.log(mode+' '+(t/86400)+' days, offset '+s.offsetM.toFixed(1)+' m, elapsed '+((performance.now()-t0)/1000).toFixed(1)+' s');
      }
      if(t<=86400&&Number.isInteger(t/10)&&mode==='trim')firstDay.push([t,...nominal.position,nominal.sunlight]);
      if(t===samples.at(-1))break;
      while(stops[i]<=t)i++;
      const burn=controls.find(b=>b.startS<=t&&t<b.startS+b.durationS)??f.control(t,s,mass,thrust);
      const dt=Math.min(stops[i]-t,guidance.stationkeeping?(Math.floor(t/cadence)+1)*cadence-t:Infinity,
        burn?.durationS??Infinity);
      if(!(dt>0))throw new Error('Nonpositive interval');
      const endMass=mass-(burn?flow*dt:0),dv=exhaust*Math.log(mass/endMass);
      if(endMass<massKg-prop.propellantKg)throw new Error('Propellant exhausted');
      if(burn)commands.push({t,dt,axis:burn.axis,auto:!!burn.auto,dv});
      f.advance(s,dt,dv,burn?.axis,0,null,{massKg:mass,endMassKg:endMass,thrustN:burn?thrust:0});
      mass=endMass;
      t=Math.round((t+dt)*1000)/1000;
    }
    let tracking;
    if(diagnostics.length){
      if(sixHour.length!==diagnostics.length)throw Error('Incomplete orbital control samples.');
      const ordered=[...sixHour].sort((a,b)=>a.offsetM-b.offsetM);
      tracking={samples:ordered.length,medianM:(ordered[729].offsetM+ordered[730].offsetM)/2,
        p95M:ordered[Math.ceil(.95*sixHour.length)-1].offsetM,
        peakM:ordered.at(-1).offsetM,peakDay:ordered.at(-1).day,
        above8Km:sixHour.filter(p=>p.offsetM>8000).length,sixHour};
    }
    return {mode,epoch,record,orbit,massKg,thrustN:thrust,ispS:prop.ispS,guidance,rows,commands,firstDay,tracking};
  },{scenario,mode:runMode});
  const {mode,firstDay,...rest}=result;
  const directory='output/Meridian-Orbit';
  await mkdir(directory,{recursive:true});
  if(firstDay.length)await writeFile(directory+'/nominal-day.json',JSON.stringify(firstDay));
  await writeFile(directory+'/'+mode+'.json',JSON.stringify({mode,scenario:file,...rest},null,2));
}finally{await browser?.close();await app.close();}
