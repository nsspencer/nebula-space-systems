// Standalone browser replay of the GUI's reserved service scenario. No flight
// calculation runs in Node. The browser also verifies the fixed-schedule ledger.
import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {start} from '../server.mjs';

const root='output/Meridian-Year',dir=join(root,'screen');
await mkdir(dir,{recursive:true});
const source=await readFile(join(root,'reserved/scenario.json'),'utf8');
const data=await readFile(join(root,'weather/ground-data-terrain.json'),'utf8');
const executablePath=[process.env.CHROME_PATH,
  join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),'/usr/bin/chromium'].find(x=>x&&existsSync(x));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage();
  await page.route('**/*',route=>route.request().url().startsWith(app.url+'/')&&route.request().method()==='GET'?route.continue():route.abort());
  await page.route(app.url+'/check',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Meridian network sizing</title>'}));
  await page.goto(app.url+'/check');
  await page.evaluate(async()=>{
    window.libs=await Promise.all(['/scenarios.mjs','/assets/satellite.mjs','/engineering-mission.mjs','/engineering-ground.mjs'].map(url=>import(url)));
  });
  await page.context().setOffline(true);
  page.on('console',message=>console.log(message.text()));
  const results=await page.evaluate(({source,data})=>{
    const [{importScenario,exportScenario},sat,{createMission},{groundDefaults,terminalDefaults}]=window.libs;
    const project=importScenario(source),c=project.workspace.engineering,o=c.operations;
    const duration=30*86400;
    project.name='Meridian · Reserved service · Terrain and station sizing';
    project.end=project.start+1000*(duration+2400);
    o.timing.durationS=duration+2400;o.timing.stepS=10;o.requests.stopS=duration;
    c.groundArchive=JSON.parse(data);
    o.stations=o.stations.map(s=>({...terminalDefaults(),...s}));
    o.conditions={...groundDefaults(),...o.conditions,terrainMask:true,screenNetwork:true};
    const scenario=exportScenario(project,{includePrivate:true});
    const run=createMission(project,c,sat);
    let p=0;
    while(p<1){
      const last=p;p=run.advance(3000);
      if(Math.floor(last*10)<Math.floor(p*10))console.log('Progress',Math.round(p*100));
    }
    const {metrics,installation,inputs,operationsReport,review,finalState,products,transfers}=run.finish();
    const {stationInfluence,subsets,hostAlternatives}=operationsReport;
    if(subsets.length!==22||stationInfluence.length!==22||subsets[0].retained!==metrics.delivered||
      subsets[0].worstDayPct!==metrics.worstDayPct||Math.abs(subsets[0].groundCostUsd-metrics.groundCostUsd)>.00001||
      subsets.some((x,i)=>x.hosts!==22-i||x.lost<(subsets[i-1]?.lost??0)))throw Error('Screen verification failed.');
    const flight={metrics,installation,inputs,operationsReport,review,finalState};
    return {scenario,flight:JSON.stringify(flight),products:JSON.stringify(products),transfers:JSON.stringify(transfers),
      subsets:JSON.stringify(subsets,null,2),stationInfluence:JSON.stringify(stationInfluence,null,2),
      hostAlternatives:JSON.stringify(hostAlternatives)};
  },{source,data});
  for(const [key,value] of Object.entries(results))await writeFile(join(dir,key+'.json'),value);
  console.log('Screen ready');
}finally{await browser?.close();await app.close();}
