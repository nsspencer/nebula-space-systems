// Node opens an isolated browser and handles files. Mission and lifetime
// calculations use the same client workers as Studio, never a Node solver.
import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {start} from '../server.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
import {lifetimeDefaults} from '../public/engineering-lifetime.mjs';
import {campaignSettings} from '../public/engineering-orbit.mjs';
import {groundDefaults,terminalDefaults,stationArchive} from '../public/engineering-ground.mjs';
import {planningDefaults} from '../public/engineering-service.mjs';
const dir='output/Meridian-Year',name=process.argv[2]??'annual',days=Number(process.argv[3]??365),step=Number(process.argv[4]??10);
const mode=process.argv[5]??'flight';
const terrain=process.env.USE_TERRAIN==='1'||name.startsWith('array');
const weather=JSON.parse(await readFile(join(dir,terrain?'weather/ground-data-terrain.json':'weather/ground-data.json'),'utf8'));
const target=join(dir,name);
await mkdir(target,{recursive:true});
const write=(file,data)=>writeFile(join(target,file),data);
const project=importScenario(await readFile('output/Meridian-Month/chosen-scenario.json','utf8'));
const c=project.workspace.engineering,o=c.operations;
project.name='Meridian · '+name;
const duration=days*86400;
project.end=project.start+1000*(duration+2400);
Object.assign(o.timing,{durationS:duration+2400,...(days>=60?{recoveryPct:15}:{}),stepS:step,keepEvery:days>=60?500:days>=7?50:5});
o.requests.stopS=duration;
Object.assign(o.orbit,{projectedAreas:false,propagation:'Campaign'});
o.campaign={...campaignSettings(),burnErrorPct:1,pointingErrorDeg:.2,odPositionM:3,odVelocityMps:.002};
c.groundArchive=weather;
o.conditions={...groundDefaults(),...o.conditions,stationCount:0,surveyFirst:true,adaptiveLink:true,competingPct:10,
  regionalUptimeDays:60,regionalRepairHours:6,leaseUsdPerDay:40,usageUsdPerMin:1.25};
o.stations=stationArchive(weather).map(s=>({...terminalDefaults(),...s,region:s.lonDeg<-40?'West':s.lonDeg<45?'Central':'East',
  horizon:'0:6,90:8,180:6,270:7',minGHz:8,maxGHz:8.5,slewDegPerS:6,trackDegPerS:2,peakMbps:9}));
o.network.scaleWithElevation=false;
o.scheduler={...planningDefaults(),policy:'Mode order'};
c.lifetime={...lifetimeDefaults(),years:1,annualDoseKrad:1,loadSolarRho:-.25};
c.study={...c.study,parallelism:4,draws:1,alternatives:[],criteria:[{metric:'worstMonthPct',operator:'atLeast',limit:90},
  {metric:'worstDayPct',operator:'atLeast',limit:80},{metric:'minBatteryPct',operator:'atLeast',limit:25}]};
const custom=process.argv[6]?JSON.parse(await readFile(process.argv[6],'utf8')):{};
function set(obj,path,v){
  const keys=path.split('.'),k=keys.pop();
  const x=keys.reduce((a,b)=>a[b],obj);
  assert.ok(Object.hasOwn(x,k),path);x[k]=v;
}
if(custom.verify){
  const req=c.program.requirements.find(r=>r.id==='SYS-01');
  for(const [id,label,metric,limit] of [['SVC-M','Each UTC month','worstMonthPct',90],['SVC-D','Each request day','worstDayPct',80],
    ['NAV-F','Filter availability','navAvailabilityPct',95],['NAV-I','Filter integrity','navIntegrityPct',95]]){
    c.program.requirements.push({...req,id,name:label,metric,limit,parent:'SYS-01',dependsOn:''});
  }
  c.program.requirements.find(x=>x.id==='NAV-01').name='GNSS fix availability';
}
if(terrain){
  o.conditions.terrainMask=true;
  c.vehicle.panel.sunPositiveDeg=180;c.vehicle.panel.sunNegativeDeg=180;
}
for(const [k,v] of Object.entries(custom.base??{}))set(c,k,v);
if(mode==='checkpoint')o.timing.recoveryPct=25;
if(['review','project'].includes(mode)){
  const archived=importScenario(await readFile(join(dir,custom.source??'annual','scenario.json'),'utf8'));
  const options=c.lifetime;
  Object.assign(project,archived);
  project.workspace.engineering.lifetime=options;
}
const src=exportScenario(project,{includePrivate:true});
await write('start.json',src);
const persist=days>=60&&mode==='flight';
const app=process.env.YEAR_URL?{url:process.env.YEAR_URL,close:async()=>{}}:await start({port:persist?(name==='annual'?18361:name==='reserved'?18362:name==='array-year'?18363:name==='array-small'?18365:18364):0,host:'127.0.0.1',offline:true});
const executablePath=[process.env.CHROME_PATH,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),'/usr/bin/chromium'].find(x=>x&&existsSync(x));
let browser;
try{
  const opts={executablePath,args:['--js-flags=--max-old-space-size=4096']};
  const view={viewport:{width:1650,height:1030},reducedMotion:'reduce'};
  browser=persist?await chromium.launchPersistentContext(join('.orbital-cache','validation','year-'+name),{...opts,...view}):await chromium.launch(opts);
  const page=persist?await browser.newPage():await browser.newPage(view);
  page.setDefaultTimeout(40000);
  page.on('pageerror',e=>console.log('Page error',e.message));
  page.on('console',s=>{if(s.type()==='error')console.log(s.text().slice(0,160));});
  await page.route('**/api/catalog',route=>route.fulfill({json:{elements:[['25544','ISS (TEST)',Date.now(),15.5,.0001,51.6,50,0,70,0,0,0]],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/updates',route=>route.fulfill({status:204}));
  await page.route('**/api/config',route=>route.fulfill({json:{observer:{label:'Example',latitude:38,longitude:-77}}}));
  await page.route('**/*',route=>{
    const req=route.request();
    return req.url().startsWith(app.url+'/')&&['GET','HEAD'].includes(req.method())?route.fallback():route.abort();
  });
  const r=page.locator('#sd-engineering'),press=s=>r.getByRole('button',{name:s,exact:true}).click();
  const tab=k=>r.locator('[data-section="'+k+'"]').click(),group=k=>r.locator('[data-group="'+k+'"]').click();
  const field=k=>r.locator('[name="'+k+'"]'),entry=(k,v)=>typeof v==='boolean'?field(k).setChecked(v):field(k).fill(String(v));
  const shot=file=>page.screenshot({path:join(target,file+'.png')});
  const report=k=>field('engineering-result').selectOption(k);
  const upload=async(click,file)=>{
    const [pick]=await Promise.all([page.waitForEvent('filechooser'),click()]);
    await pick.setFiles(file);
  };
  async function download(click){
    const [d]=await Promise.all([page.waitForEvent('download',{timeout:120000}),click()]);
    return readFile(await d.path(),'utf8');
  }
  async function table(label,file){
    await report(label);
    await press('Export…');
    await page.locator('#studio-export [name=format]').selectOption('json');
    const data=await download(()=>page.locator('#se-download').click());
    const value=JSON.parse(data),rows=value.rows??value;
    await write(file+'.json',JSON.stringify(rows));
    if(await page.locator('#studio-export').isVisible())await page.keyboard.press('Escape');
    return rows;
  }
  async function captureScenario(){
    await tab('mission');
    const config=JSON.parse(await download(()=>press('Save definition')));
    project.workspace.engineering=config;
    const json=exportScenario(project,{includePrivate:true});
    assert.deepEqual(importScenario(json).workspace.engineering,config);
    await write('scenario.json',json);
  }
  async function execute(){
    if(mode==='open'){
      const launch=process.env.YEAR_EXAMPLE??'meridian-year';
      await page.goto(app.url+'/?studio='+encodeURIComponent(launch),{waitUntil:'domcontentloaded'});
      if(launch==='meridian-planning'){
        await tab('trade');await group('study.alternatives');await shot('alternatives');
        console.log('Opened the 30-day trade settings');return;
      }
      await r.getByRole('button',{name:'Inspect completed year'}).waitFor({timeout:85000});
      await shot('launch');
      if(custom.inspect){
        await press('Inspect completed year');
        await r.locator('.en-investigate,.sd-warning').first().waitFor();
        if(await r.locator('.sd-warning').count())throw Error(await r.locator('.sd-notice').innerText());
        await shot('investigate');
        const dayBefore=await r.getByLabel('Request day').inputValue();
        await press('Load products');
        await r.locator('.en-issues button,.sd-warning').first().waitFor();
        if(await r.locator('.sd-warning').count())throw Error(await r.locator('.sd-notice').innerText());
        await r.locator('.en-issues button').first().click();
        assert.equal(await field('engineering-result').inputValue(),'Product history');
        await shot('milestones');
        await press('Back to investigation');
        assert.equal(await r.getByLabel('Request day').inputValue(),dayBefore);
        await report('Flight verification');await shot('requirements');
        await report('Monthly delivery');await shot('months');
        console.log('Reviewed saved annual result in app');
      }
      return;
    }
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    await upload(()=>page.locator('#st-import').click(),join(target,'start.json'));
    await page.locator('#st-list [data-key="sat:3000000221"]').click();
    await page.locator('#sd-engineering-open').click();
    await page.locator('#sd-engineering[data-engineering-compute=ready],#sd-engineering [data-engineering-compute=ready]').first().waitFor({state:'attached'});
    await tab('ops');await group('operations.scheduler');
    if(!['review','project'].includes(mode))await field('operations.scheduler.policy').selectOption(custom.policy??'Observe first');
    if(mode!=='study')await page.context().setOffline(true);
    await tab('mission');await group('operations.campaign');
    if(custom.control!==undefined)await entry('operations.campaign.stationkeeping',custom.control);
    await shot('controls');
    if(mode==='study'){
      await tab('trade');await group('study.alternatives');
      for(const [trial,changes] of Object.entries(custom.cases))for(const [path,value] of Object.entries(changes)){
        await press('Add');
        const i=await field('item-study.alternatives').inputValue(),prefix='study.alternatives.'+i+'.';
        await entry(prefix+'name',trial);await entry(prefix+'path',path);await entry(prefix+'value',String(value));await entry(prefix+'enabled',true);
      }
    }
    await captureScenario();
    console.log('Scenario ready',name,days,'days, step',step,'s');
    const t=Date.now();
    const ticker=setInterval(async()=>{try{const msg=[name,Math.round((Date.now()-t)/1000)+'s',await r.locator('small').last().innerText({timeout:1500}),await r.locator('.sd-notice').innerText({timeout:1500})].join(' ');console.log(msg);await write('progress.txt',msg);}catch{}},30000);
    try{
      if(mode==='review'){
        await tab('life');await group('lifetime');
        await upload(()=>press('Load flight evidence…'),join(dir,custom.source??'annual',custom.evidence??'flight.json'));
        await press('Inspect flight');
        await upload(()=>press('Compare saved flight…'),join(dir,custom.compare??'reserved','flight.json'));
        await r.locator('.en-legend').getByText(/Comparison/).waitFor();
        const range=r.getByLabel('Request day');
        const where=await range.inputValue();
        await press('Save view');await r.locator('.sd-notice').filter({hasText:/Saved this view/}).waitFor();
        await r.getByLabel('Daily quantity').selectOption('requested');
        await press('Restore view');
        await r.locator('.en-digest').filter({hasText:'Change (pp)'}).waitFor();
        await shot('comparison');
        console.log('Opened saved flights offline, worst day',where,await r.locator('.en-digest').innerText());
        const rows=await table('Monthly delivery','months');
        assert.ok(rows.every(v=>v.delivered<=v.requested));
        return;
      }
      if(mode==='project'){
        await tab('life');await group('lifetime');
        await upload(()=>press('Load flight evidence…'),join(dir,custom.source??'annual','flight.json'));
        await r.getByText(/Imported flight/).waitFor();
        await press('Project lifetime');
        await r.locator('.sd-notice').filter({hasText:/Projection complete/}).or(r.locator('.sd-warning')).first().waitFor({timeout:900000});
        if(await r.locator('.sd-warning').count())throw Error(await r.locator('.sd-notice').innerText());
        const saved=await download(()=>press('Save projection'));await write('life.json',saved);
        await shot('projection');console.log(JSON.parse(saved).results.summary[0]);
        await tab('life');await group('lifetime');
        await r.getByRole('button',{name:'Save projection'}).waitFor();
        await entry('lifetime.seed',812569);
        assert.equal(await r.getByRole('button',{name:'Save projection'}).count(),0);
        assert.equal(await r.getByRole('button',{name:'Project lifetime'}).isEnabled(),true);
        return;
      }
      if(mode==='study'){
        await press('Compare designs');
        await r.locator('.sd-notice').filter({hasText:/trials ·/}).or(r.locator('.sd-warning')).first().waitFor({timeout:7200000});
        if(await r.locator('.sd-warning').count())throw Error(await r.locator('.sd-notice').innerText());
        await report('Comparison');await shot('study');
        await table('Comparison','comparison');
        const rows=await table('Trials','trials');
        for(const a of rows)console.log(a.design,a.requested,a.delivered,a.onTimePct,a.worstDayPct,a.groundCostUsd,a.reason);
        assert.equal(rows.length,1+Object.keys(custom.cases).length);
        assert.ok(rows.every(x=>Number.isFinite(x.onTimePct)));return;
      }
      if(mode==='checkpoint'){
        await press('Run mission');
        await r.getByText(/Automatic recovery saved/).first().waitFor({timeout:120000});
        await press('Cancel');
        await page.context().setOffline(false);
        await press('Resume');
        await page.locator('[data-engineering-compute=ready]').first().waitFor({state:'attached'});
        console.log('Resuming from automatic checkpoint');
        await page.context().setOffline(true);
      }else await press(process.env.RESUME_YEAR?'Resume':'Run mission');
      await r.locator('.en-cards,.sd-warning').first().waitFor({timeout:7200000});
      if(await r.locator('.sd-warning').count())throw Error(await r.locator('.sd-notice').innerText());
      const saved=await download(()=>press('Save flight evidence'));
      await write('flight.json',saved);
      const {metrics:m,review}=JSON.parse(saved).flight;
      console.log('Completed in',Math.round((Date.now()-t)/1000)+'s',m.requested,m.delivered,m.onTimePct,m.worstDayPct,m.worstMonthPct,m.offsetM,m.groundCostUsd,review.decision);
      await shot('overview');await report('Monthly delivery');await shot('monthly');
      await table('Products','products');await table('Transfers','transfers');
      if(await field('engineering-result').locator('option').filter({hasText:'Investigation'}).count()){
        await report('Investigation');await shot('investigation');
        if(mode==='inspect'){
          await r.locator('.en-issues button').first().click();
          assert.equal(await field('engineering-result').inputValue(),'Product history');
          await shot('incident');
          await press('Back to investigation');
          await upload(()=>press('Compare saved flight…'),join(dir,'short','flight.json'));
          await r.locator('.en-legend').getByText(/Comparison/).waitFor();
          await press('Go to day');await press('Detach plot');
          const panel=page.locator('[id^="sd-flight-"]').filter({has:page.locator('.en-trace')});
          await panel.getByLabel('Time span').selectOption('5400');
          await panel.getByLabel('Trace sample').fill('1');
          await shot('detached');
          console.log('Event inspection, comparison and detached plot tested.');
        }
      }
      assert.equal(m.unresolvedProducts,0);
    }finally{clearInterval(ticker);}
  }
  try{await execute();}catch(e){await shot('error').catch(()=>{});throw e;}
}finally{await browser?.close();await app.close();}
