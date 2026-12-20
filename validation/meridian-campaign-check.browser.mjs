import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
const directory='output/Meridian-Orbit';
const read=async id=>JSON.parse(await readFile(directory+'/'+id+'.json','utf8'));
const data={};
for(const id of ['orekit-plan','orekit-once','orekit-trim','trim','once','nominal-day','orekit-day',
                 'trim-tight','hold','quiet','annual','reserved'])data[id]=await read(id);
// Orekit writes a record at each milestone. An interrupted run must never
// replace a complete comparison with a shorter, apparently successful report.
for(const [id,study] of Object.entries(data)){
  if(id.endsWith('-day'))continue;
  if(study.mode!==id.replace(/^orekit-/,'')||study.rows.map(r=>r.day).join(',')!=='0,1,3,7,30,90,180,365')
    throw Error(id+' requires all eight campaign epochs before this check can run.');
  if(id.startsWith('orekit-')){
    if(study.positionToleranceM!==1e-8||study.maxStepS!==75||
       study.orekit!==data['orekit-plan'].orekit||JSON.stringify(study.sha256)!==JSON.stringify(data['orekit-plan'].sha256))
      throw Error(id+' does not use the same high-accuracy reference settings and data files.');
  }else if(study.epoch!==data.trim.epoch||study.massKg!==data.trim.massKg||
      study.ispS!==data.trim.ispS||study.thrustN!==data.trim.thrustN||study.orbit.propagation!=='Campaign'||
      study.orbit.projectedAreas!==false||study.record[0]!==data.trim.record[0]){
    throw Error(id+' differs from the nominal vehicle, epoch or dynamics.');
  }
}
const ground=JSON.parse(await readFile('output/Meridian-Month/ground-data.json','utf8'));
data.mask=await read('orekit-mask');
data.sites=ground.stations.map(({id,latDeg,lonDeg,heightKm,maskDeg})=>({id,latDeg,lonDeg,heightKm,maskDeg}));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH??join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe')});
  const page=await browser.newPage();
  await page.route('**/*',route=>route.request().url().startsWith(app.url+'/')?route.continue():route.abort());
  await page.route(app.url+'/test',route=>route.fulfill({contentType:'text/html',body:'<!DOCTYPE html>'}));
  await page.goto(app.url+'/test');
  const result=await page.evaluate(async data=>{
    const {makeSites,bestLink}=await import('/engineering-orbit.mjs');
    const rows=[];
    const delta=(x,y,k=1)=>Math.hypot(...x.map((v,i)=>k*v-y[i]));
    const reference=data['orekit-plan'].rows;
    for(const mode of ['plan','once','trim']){
      const actual=data[mode==='plan'?'trim':mode].rows;
      for(const target of data['orekit-'+mode].rows){
        const d=target.day,match=actual.find(x=>x.day===d);
        const a=mode==='plan'?match.plan:match.trajectory;
        const offsetM=mode==='plan'?0:match.offsetM;
        const plan=reference.find(x=>x.day===d);
        const orekitOffsetM=delta(target.p,plan.p);
        const relativeVectorM=delta(a.p.map((v,i)=>v-match.plan.p[i]),target.p.map((v,i)=>v-plan.p[i]),1000);
        rows.push({mode,day:d,positionM:delta(a.p,target.p,1000),velocityMps:delta(a.vel,target.vel,1000),
          fixedM:delta(a.position,target.position),massErrorKg:(mode==='plan'?actual[0].massKg:match.massKg)-target.massKg,
          offsetM,orekitOffsetM,offsetErrorM:offsetM-orekitOffsetM,relativeVectorM});
      }
    }
    const tighter=data['trim-tight'];
    if(tighter.orbit.maxStepSeconds!==30||tighter.orbit.rtol!==1e-12)
      throw Error('Re-run the browser tolerance case.');
    const convergence=tighter.rows.map((r,i)=>{
      const base=data.trim.rows[i],ref=data['orekit-trim'].rows[i];
      return {day:r.day,positionChangeM:1000*delta(base.trajectory.p,r.trajectory.p),
        referenceChangeM:1000*delta(base.plan.p,r.plan.p),
        velocityChangeMps:1000*delta(base.trajectory.vel,r.trajectory.vel),
        tighterVsOrekitM:delta(r.trajectory.p,ref.p,1000)};
    });
    const controlCases=['once','trim','annual','reserved','hold','quiet'].flatMap(mode=>
      data[mode].rows.map(({day,offsetM,stationkeepingCommands,stationkeepingDeltaVMps,executedDeltaVMps,massKg})=>
        ({mode,day,offsetM,stationkeepingCommands,stationkeepingDeltaVMps,executedDeltaVMps,massKg})));
    for(const row of [...rows,...convergence,...controlCases])for(const [key,value] of Object.entries(row))
      if(key!=='mode'&&!Number.isFinite(value))throw Error('Missing or invalid '+key);
    const tracking=[];
    for(const mode of ['annual','reserved']){
      const {sixHour,...summary}=data[mode].tracking;
      if(sixHour.length!==1460||!sixHour.every((r,i)=>r.day===(i+1)/4&&Number.isFinite(r.offsetM)))
        throw Error('Incomplete six-hour control comparison.');
      tracking.push({mode,...summary});
    }
    const nominal=data['nominal-day'],expected=data['orekit-day'];
    if(nominal.length!==8641||expected.length!==8641)throw Error('Missing first-day samples.');
    const sites=makeSites(data.sites);
    if(!sites.every((s,i)=>data.mask.ids[i]===s.id)||data.mask.values.length!==nominal.length)
      throw Error('Incompatible site metadata.');
    let eclipseDisagreements=0,lightErrorS=0,peakPositionM=0,dark=0,plannedDark=0;
    const contacts=sites.map(s=>({id:s.id,visible:0,orekit:0,disagree:0,passes:0,was:false}));
    for(let i=0;i<nominal.length;i++){
      const [t,x,y,z,f]=nominal[i],[t1,X,Y,Z,F]=expected[i];
      if(t!==t1||t!==10*i)throw Error('Incompatible sampling.');
      peakPositionM=Math.max(peakPositionM,delta([x,y,z],[X,Y,Z]));
      if((f>.5)!==(F>.5))eclipseDisagreements++;
      dark+=F<=.5;plannedDark+=f<=.5;
      lightErrorS+=(i&&i<8640?1:.5)*(f-F)*10;
      if(data.mask){
        const state={position:[x,y,z],velocity:[0,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]],sunAngleDeg:0,sunCross:0,sunProjection:1};
        for(const [j,site] of sites.entries()){
          const row=contacts[j],visible=!!bestLink([site],state),other=!!(data.mask.values[i]&(1<<j));
          row.visible+=+visible;row.orekit+=+other;row.disagree+=+(visible!==other);
          if(visible&&!row.was)row.passes++;
          row.was=visible;
        }
      }
    }
    return {rows,convergence,controlCases,tracking,firstDay:{peakPositionM,eclipseDisagreements,dark,plannedDark,lightErrorS,
      contacts:contacts.map(({was,...row})=>row),totalDisagreements:contacts.reduce((s,x)=>s+x.disagree,0),
      samples:contacts.length*nominal.length,visible:contacts.reduce((s,x)=>s+x.visible,0)}};
  },data);
  console.table(result.rows.map(({mode,day,positionM,velocityMps,offsetErrorM})=>({mode,day,m:positionM.toFixed(3),mps:velocityMps.toFixed(5),deltaM:offsetErrorM?.toFixed(2)})));
  const {contacts,...summary}=result.firstDay;
  console.log(summary);
  console.table(result.convergence);
  await writeFile(directory+'/comparison.json',JSON.stringify(result,null,2));
  for(const kind of ['rows','convergence','controlCases','tracking']){
    const keys=Object.keys(result[kind][0]);
    await writeFile(directory+'/'+kind+'.csv',[keys.join(','),...result[kind].map(r=>keys.map(k=>r[k]).join(','))].join('\n')+'\n');
  }
  const template=await readFile('validation/meridian-campaign-figure.html','utf8');
  const html=template.replace('__COMPARISON__',JSON.stringify({rows:result.rows,controlCases:result.controlCases}));
  await writeFile(directory+'/orbits.html',html);
  await page.context().setOffline(true);
  await page.setViewportSize({width:1360,height:760});
  await page.setContent(html);
  if(await page.locator('svg polyline').count()!==7)throw Error('Missing orbit series.');
  await page.screenshot({path:directory+'/orbits.png',fullPage:true});
  await page.locator('#day').press('Home');
  if(await page.locator('#day-label').innerText()!=='1')throw Error('Milestone control did not select day one.');
  await page.setViewportSize({width:380,height:780});
  if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Mobile plot overflow.');
}finally{await browser?.close();await app.close();}
