// Replay fixed-schedule candidates as separate full missions in browser pages.
// Every case uses the saved terrain screen as its immutable reference.
import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {start} from '../server.mjs';
const root='output/Meridian-Year/screen';
const read=f=>readFile(join(root,f+'.json'),'utf8');
const [source,screen,ledger,raw]=await Promise.all(['scenario','subsets','products','flight'].map(read));
const study=await readFile('validation/meridian-year-study.json','utf8');
const executablePath=[process.env.CHROME_PATH,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),'/usr/bin/chromium'].find(x=>x&&existsSync(x));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath});
  const setup=async tag=>{
    const page=await browser.newPage();
    await page.route('**/*',route=>route.request().url().startsWith(app.url+'/')&&route.request().method()==='GET'?route.continue():route.abort());
    await page.route(app.url+'/check',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Meridian subset replay</title>'}));
    await page.goto(app.url+'/check');
    await page.evaluate(async()=>{
      window.libs=await Promise.all(['/scenarios.mjs','/assets/satellite.mjs','/engineering-mission.mjs','/local-sha256.mjs'].map(url=>import(url)));
      window.pack=flight=>{
        const payload={format:'Meridian flight evidence 1',flight};
        return {...payload,sha256:window.libs[3].localSha256(new TextEncoder().encode(JSON.stringify(payload)))};
      };
    });
    await page.context().setOffline(true);
    page.on('console',message=>console.log(tag,message.text()));
    return page;
  };
  const verify=await setup('Comparison');
  const reference=await verify.evaluate(raw=>window.pack(JSON.parse(raw)),raw);
  await writeFile(join(root,'flight-evidence.json'),JSON.stringify(reference));
  async function run(tag){
    const dir=join(root,tag);
    await mkdir(dir,{recursive:true});
    const page=await setup(tag);
    const out=await page.evaluate(({source,screen,ledger,study,tag})=>{
      const [{importScenario,exportScenario},sat,{createMission}]=window.libs;
      const project=importScenario(source),c=project.workspace.engineering,o=c.operations;
      project.name='Meridian · Terrain replay · '+tag;
      o.conditions.screenNetwork=false;
      if(tag==='adverse'){
        for(const [path,value] of Object.entries(JSON.parse(study).cases['Adverse service'])){
          const keys=path.split('.'),name=keys.pop(),obj=keys.reduce((x,k)=>x[k],c);
          if(!Object.hasOwn(obj,name))throw Error('Missing adverse setting '+path);
          obj[name]=value;
        }
      }else o.conditions.includeIds=JSON.parse(screen).find(x=>x.hosts===+tag).includeIds;
      const scenario=exportScenario(project,{includePrivate:true});
      const mission=createMission(project,c,sat);
      let p=0;
      while(p<1){
        const last=p;p=mission.advance(3200);
        if(Math.floor(last*5)<Math.floor(p*5))console.log('Progress',Math.round(p*100));
      }
      const {metrics,installation,inputs,operationsReport,review,finalState,products,transfers}=mission.finish();
      const expected=JSON.parse(ledger);
      if(metrics.unresolvedProducts||products.length!==expected.length||
        products.some((x,i)=>['id','source','requestedS','deadlineS'].some(f=>x[f]!==expected[i][f])))throw Error('Request schedule changed.');
      const flight=window.pack({metrics,installation,inputs,operationsReport,review,finalState});
      return {scenario,flight:JSON.stringify(flight),products:JSON.stringify(products),transfers:JSON.stringify(transfers)};
    },{source,screen,ledger,study,tag});
    for(const [key,value] of Object.entries(out))await writeFile(join(dir,key+'.json'),value);
    await page.close();
    return {tag,archive:out.flight};
  }
  const cases=await Promise.all(['17','13','adverse'].map(run));
  const summary=await verify.evaluate(({reference,cases,screen})=>{
    const rows=JSON.parse(screen);
    return [{tag:'22',archive:JSON.stringify(reference)},...cases].map(({tag,archive})=>{
      const {flight}=JSON.parse(archive),m=flight.metrics,s=rows.find(r=>r.hosts===+tag);
      const {activeStations,requested,captured,delivered,onTimePct,worstDayPct,worstMonthPct,groundCostUsd,programCostUsd,
        peakStorageResidualMB,minBatteryPct,navAvailabilityPct,offsetM}=m;
      return {case:tag,activeStations,requested,captured,delivered,onTimePct,worstDayPct,worstMonthPct,
        groundCostUsd,programCostUsd,screenDelivered:s?.retained??null,
        additionalVsScreen:s?delivered-s.retained:null,groundCostDifferenceUsd:s?groundCostUsd-s.groundCostUsd:null,
        peakStorageResidualMB,minBatteryPct,navAvailabilityPct,offsetM,
        monthlyGoal:worstMonthPct>=90,dailyGoal:worstDayPct>=80,engineering:flight.review.decision.status,
        digest:flight.review.manifest.metricSha256};
    });
  },{reference,cases,screen});
  await writeFile(join(root,'comparison.json'),JSON.stringify(summary,null,2));
  console.table(summary.map(({case:id,delivered,onTimePct,worstDayPct,worstMonthPct,groundCostUsd,additionalVsScreen})=>
    ({id,delivered,onTimePct,worstDayPct,worstMonthPct,groundCostUsd,additionalVsScreen})));
}finally{await browser?.close();await app.close();}
