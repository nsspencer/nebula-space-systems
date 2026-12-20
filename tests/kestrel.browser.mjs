// Build the whole study using Studio's controls in an empty browser profile.
// No injected objects or application state. Read only user-visible results and downloads.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {parse} from 'csv-parse/sync';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out=process.env.SAVE_KESTREL?'output/Kestrel':'.orbital-cache/kestrel';
await mkdir(out,{recursive:true});
const server=process.env.RF_HOST?{url:process.env.RF_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(16000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const req=r.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);return r.abort();
    }
    return r.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  const l=s=>page.locator(s),f=(host,name)=>l(host+' [name="'+name+'"]');
  const fill=async(host,items)=>{for(const [k,v] of Object.entries(items))await f(host,k).fill(String(v));};
  const pick=async(host,name,label)=>f(host,name).selectOption({label});
  const button=(host,name)=>l(host).getByRole('button',{name,exact:true}).click();
  const menu=async (key,name)=>{
    await l('[data-menu="'+key+'"]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const shot=async name=>{await page.mouse.move(8,8);await page.screenshot({path:join(out,name+'.jpg'),quality:94});};
  const download=async(file,fn)=>{
    const [data]=await Promise.all([page.waitForEvent('download',{timeout:40000}),fn()]);
    await data.saveAs(join(out,file));return readFile(join(out,file),'utf8');
  };
  const table=txt=>parse(txt,{columns:true,skip_empty_lines:true,bom:true});
  const station=[
    {name:'Spinifex',lat:-23.3,lon:121.2,m:445,carrier:2206.5,power:.42,width:.028},
    {name:'Mirage',lat:-21.4,lon:120.35,m:385,carrier:2206.65,power:.53,width:.036},
    {name:'Wattle',lat:-25.0,lon:121.65,m:495,carrier:2206.34,power:.35,width:.021}
  ];
  const sat='Kestrel A',array='Nadir patch array',center=Date.parse('2026-09-15T03:10:00Z');
  const tree=name=>l('#st-list').getByRole('button',{name,exact:true});
  await page.goto(server.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  await l('#st-create').waitFor({timeout:60000});
  await fill('#st-create',{name:'Kestrel · S-band calibration',epoch:'2026-09-15T03:00',start:'2026-09-15T03:00',end:'2026-09-15T03:20'});
  await button('#st-create','Create scenario');
  await l('#st-new').waitFor();
  assert.equal(await l('#st-list [data-key]').count(),3);
  await l('.sd-root button').click({button:'right'});
  await l('.sd-popup').getByRole('menuitem',{name:/Scenario properties/}).click();
  await button('#sd-properties','Calculation defaults');
  await fill('#sd-properties',{stepSeconds:1,eventStep:1});
  await button('#sd-properties','OK');await l('#sd-properties').waitFor({state:'detached'});
  await l('#st-insert').click();await l('#st-vehicle').click();
  const mission='#mission';
  await f(mission,'sourceType').selectOption('circular');
  await f(mission,'propagator').selectOption('j2');
  await f(mission,'attitude').selectOption('lvlh');
  await fill(mission,{vehicleName:sat,perigeeKm:600,inclination:97.8,raan:159.24,anomaly:299.19});
  await l('#vehicle-add').click();await tree(sat).waitFor();
  await l('#st-time').click();
  console.log('Created',await l('#st-clock').innerText());
  const ant='#sd-antenna',chain='#sd-chain',link='#sd-downlink';
  const expand=(host,name)=>l(host+' summary').filter({hasText:name}).click();
  async function antenna(parent,name,model,parameters,scaleKm){
    await menu('Insert',/^RF antenna/);
    await pick(ant,'parent',parent);
    await f(ant,'name').fill(name);
    await f(ant,'model').selectOption(model);
    await fill(ant,{frequencyMHz:2206.5,...parameters});
    await f(ant,'polarization').selectOption('rhcp');
    await expand(ant,'Mount and pointing');
    await f(ant,'law').selectOption('local');
    if(model==='array'){
      await expand(ant,'Element weights');
      await fill(ant,{couplingGain:.018,couplingPhase:32});
      await expand(ant,'Installed pattern');
      await fill(ant,{shadows:'320,25,55,88,4',antennaSource:'Synthetic S-band calibration array. Neighbor coupling and bus mask are assumed.'});
    }
    await expand(ant,'Globe display and contours');
    await fill(ant,{scaleKm,spanDb:26});
    await l(ant+' .rf-a-actions button.primary:enabled').waitFor();
    if(model==='array'){await l(ant+' [name=name]').scrollIntoViewIfNeeded();await shot('array');}
    await button(ant,'Insert antenna');
    await l(ant).waitFor({state:'detached'});
    await l('.rf-antenna-caption').filter({hasText:name}).waitFor();
  }
  await antenna(sat,array,'array',{columns:4,rows:5,spacingX:.5,spacingY:.5,elementDbi:5.2,efficiency:.68},380);
  for(const site of station){
    await menu('Insert',/Ground location/);
    await fill('#st-location-form',{label:site.name,latitude:site.lat,longitude:site.lon,height:site.m});
    await button('#st-location-form','Insert location');await tree(site.name).waitFor();
    await antenna(site.name,site.name+' helix','helical',{turns:4,pitch:.23,circumference:1,efficiency:.65},95);
  }
  await shot('sites');
  const durations=[];
  for(const s of station){
    await menu('Insert',/^RF link/);
    await pick(chain,'from',s.name);
    await pick(chain,'to',sat);
    await fill(chain,{name:s.name+' uplink',mask:5,seconds:0});
    if(s!==station[0]){
      const source=l('#chain-reuse-0 option').filter({hasText:'Spinifex uplink'});
      await l('#chain-reuse-0').selectOption({label:await source.innerText()});
      await l('#chain-copy-0').click();
      assert.equal(await l('#chain-rx-0 option:checked').innerText(),array);
      assert.equal(await l('#chain-tx-0').inputValue(),'');
    }else await l('#chain-rx-0').selectOption({label:array});
    await l('#chain-tx-0').selectOption({label:s.name+' helix'});
    await l('#chain-profile-0').click();
    if(s===station[0]){
      await f(link,'service').selectOption('passive');
      await fill(link,{bandwidthMHz:.175,minSnrDb:5,noiseK:125,lossesDb:1});
      await expand(link,'Receiver and hardware');
      await f(link,'noiseModel').selectOption('figure');
      await fill(link,{txLossDb:.7,rxLossDb:.5,noiseFigureDb:2.2,gainDb:28,sensitivityDbw:-147,overloadDbw:-51});
      await expand(link,'Timing and visibility');
      await f(link,'clock').selectOption('receive');
      await fill(link,{minElevation:5,stepSeconds:1});
      await expand(link,'Weather and interference');
      await fill(link,{zenithDb:0,interferenceDbw:-165});
      const section=key=>l(link+' details[data-section="'+key+'"] > summary').click();
      await section('source');
      await f(link,'rf-source-model').selectOption('cosine');
      await fill(link,{'rf-source-rolloff':.35,'rf-source-offsetHz':18,'rf-source-driftHzS':.04,'rf-source-epochMs':'2026-09-15T03:00'});
      await section('filter');
      await f(link,'rf-filter-model').selectOption('butterworth');
      await fill(link,{'rf-filter-order':4});
      await section('receiver');
      await f(link,'rf-receiver-prefilter').selectOption('true');
      await fill(link,{'rf-receiver-adcBits':14,'rf-receiver-fullScaleDbw':-75});
    }
    assert.equal(await f(link,'service').inputValue(),'passive');
    assert.equal(await f(link,'noiseFigureDb').inputValue(),'2.2');
    await fill(link,{frequencyMHz:s.carrier,rxMHz:s.carrier,signalWidthMHz:s.width,txPowerW:s.power});
    console.log('Checking independent link',s.name);
    await l('#link-analyze').click();await l('#link-volume').waitFor();
    const data=table(await download('independent-'+s.name+'.csv',()=>button(link,'Save segments CSV')));
    const ok=data.filter(r=>+r.qualified);
    durations.push(ok.reduce((sum,r)=>sum+(r.end-r.start)/1000,0));
    console.log(s.name,await l('#link-volume').innerText(),ok.map(r=>[r.start-center,r.end-center,Math.round(+r.sinrDb*100)/100]));
    assert.ok(ok.length&&data.every(r=>+r.rateMbps===0));
    if(s===station[0]){
      await l('#link-volume').scrollIntoViewIfNeeded();await shot('budget');
    }
    await l('#link-apply').click();await button(chain,'Insert RF link');
    await l(chain).waitFor({state:'detached'});
  }
  await shot('links');
  const eq='#sd-rf-equipment';
  await menu('Insert',/^RF equipment/);
  await f(eq,'system').fill('Kestrel');
  assert.match(await l(eq+' .eq-summary').innerText(),/3 paths.*3 channels/);
  await l('#eq-apply').click();
  await tree('Kestrel · Environment').dblclick();
  await expand(eq,'Path environment');
  for(const key of ['gas','cloud','brightness','ionosphere','terrain'])await f(eq,'env-'+key).check();
  await fill(eq,{'env-temperatureK':296,'env-dryPressure':960,'env-vapourDensity':10,'env-horizon':'0,4\n80,8\n165,10\n280,6','env-provenance':'Simulated dry inland falloff, 15 Sep 2026. Sample horizon and weather, supplied for calibration only.'});
  await expand(eq,'Optional path time series');
  await fill(eq,{'env-history':'2026-09-15T03:00:00Z,0.10,14\n2026-09-15T03:10:00Z,0.23,16\n2026-09-15T03:20:00Z,0.17,15'});
  await l('#eq-apply').click();
  await l(eq).waitFor({state:'detached'});
  console.log('Connected equipment and environment');
  const saveProject=async file=>{
    await l('#st-files').click();
    await l('#st-inspect input[type=checkbox]').check();
    return JSON.parse(await download(file,()=>l('#st-export').click())).project;
  };
  const saved=await saveProject('Kestrel-draft.json');
  assert.equal(saved.lab.nodes.filter(n=>n.hardware).length,12);
  assert.equal(saved.lab.nodes.find(n=>n.op==='rfEnvironment').hardware.rfEnvironment.history.length,3);
  await menu('Analysis',/Spectrum analyzer/);
  const primary=await l('#rf-path option').filter({hasText:'Spinifex uplink'}).textContent();
  await l('#rf-path').selectOption({label:primary});
  await l('#rf-view summary').click();
  await l('#rf-all').click();
  await fill('#rf-view',{centerMHz:2206.5,spanMHz:.64,rbwKHz:1,seconds:220,rows:220});
  await l('#rf-remember').click();
  await l('#sd-spectrum .sd-notice').filter({hasText:'View applied'}).waitFor();
  await l('#rf-view summary').click();
  await l('.rf-foot').filter({hasText:/640 bins.*220 rows/}).waitFor({timeout:50000});
  console.log('Spectrum',await l('.rf-foot').innerText());
  await shot('waterfall');
  await download('waterfall.csv',()=>l('#rf-export').click());
  await button('#sd-spectrum','Close Spectrum analyzer');
  const study='#sd-rf-study',tab=name=>button(study,name);
  const open=async name=>{
    await menu('Analysis',/RF coverage/);
    await pick(study,'path',primary);
    await tab(name);
  };
  const csv=file=>download(file,()=>button('#st-plot','CSV'));
  await open('Budget reports');
  await f(study,'compareReports').check();
  await tab('Pin links on timeline');
  await l('.sd-lane .sd-event').nth(2).waitFor({timeout:60000});
  await button('.sd-timebar','Fit events');
  const lanes=await l('.sd-lane .sd-event').evaluateAll(list=>list.map(n=>n.title));
  console.log('Windows',lanes);
  await fill(study,{reportName:'Receiver quality · C/(N+I)',cadence:.5});
  await tab('Create budget report');
  await l('#st-plot .sd-chart .sd-legend').first().waitFor({timeout:60000});
  const report=await csv('quality.csv');
  console.log(report.split('\n')[0],table(report).length);
  assert.equal(table(report).length,2401);
  await button('#st-plot','Expand');await shot('quality');await button('#st-plot','Reduce');
  await open('Coverage');
  await f(study,'stat').selectOption('duration');
  await fill(study,{title:'Spinifex · Reception duration',south:-27.3,north:-19.3,west:117.2,east:125.2,spacing:.2,stepSeconds:4});
  await tab('Create coverage map');
  await l('#st-plot .st-grid-body .st-map').waitFor({timeout:150000});
  const grid=await csv('coverage.csv');
  const sites=table(grid);
  const origin=sites.find(r=>Math.abs(Number(r.latitude_deg)+23.3)<.0001&&Math.abs(Number(r.longitude_deg)-121.2)<.0001);
  console.log('Coverage',sites.length,origin);
  assert.equal(sites.length,1681);assert.ok(origin);
  const span=lanes[0].split(' · ').at(-1).split(' – ').map(v=>Date.parse(v));
  assert.ok(Math.abs(+Object.values(origin)[3]-(span[1]-span[0])/1000)<.005);
  await button('#st-plot','Expand');await shot('coverage');await button('#st-plot','Reduce');
  const ops='#sd-rf-operations',op=name=>button(ops,name);
  await menu('Analysis',/Receiver operations/);
  await f(ops,'legConstraints').selectOption('hop');
  await fill(ops,{channels:2,spanMHz:.55,step:.5,tuneLow:2206,tuneHigh:2207,start:'2026-09-15T03:08',end:'2026-09-15T03:12'});
  await expand(ops,'Lock, recovery and budgets');
  await fill(ops,{retune:.35,acquire:.65,recover:.8,energyWh:1.2,loadW:12,storageMB:12,recordMbps:.32});
  await f(ops,'overloadScope').selectOption('pool');
  await op('Observations');
  await fill(ops,{sampleS:.25,periodS:4,dutyPct:70,detectPct:95,falsePct:1.5,missingPct:3,clockUs:.08,
    driftPpm:.001,offsetHz:3,driftHzS:.015,delaySigma:.12,frequencySigma:1.6,angleSigma:.25,commonPct:25,fitCount:7});
  await op('Uncertainty');
  await fill(ops,{levels:'1, 3',requirement:55,draws:96,seed:808,sharedSigma:.3,pathSigma:.45,noiseSigma:.3,
    fadeSigma:.25,fadeSeconds:15,attitudeSigma:.3,weatherSigma:25,oscillatorSigma:1500,driftSigma:1});
  await op('Save settings');
  await l(ops+' .sd-notice').filter({hasText:'Saved settings restored'}).waitFor();
  await op('Run paired study');
  await f(ops,'inspectCase').waitFor({timeout:90000});
  await shot('channels');
  const trade=await download('channels.csv',()=>op('Study CSV'));
  console.log('Channel trade',trade);
  assert.equal(table(trade).length,3);
  const job=JSON.parse(await download('receiver.json',()=>op('Study JSON')));
  assert.equal(job.inputs.paths.length,3);
  assert.ok(job.inputs.paths.every(p=>p.interferers.length===2));
  const draws=table(await download('draws.csv',()=>op('Draws CSV')));
  assert.equal(draws.length,288);
  await op('Channel timeline');await shot('operations');
  await download('schedule.csv',()=>op('Schedule CSV'));
  await op('Calibration');await shot('calibration');
  const obs=table(await download('observations.csv',()=>op('Observations CSV')));
  console.log('Synthetic observations',obs.length);
  assert.ok(obs.length>100);
  await download('tone.csv',()=>op('Tone I/Q CSV'));
  await l(ops+' .sd-head button').last().click();
  await open('Uncertainty & trades');
  await f(study,'axis').selectOption('bandwidthMHz');
  await fill(study,{step:.5,levels:'.09, .12, .15, .20, .25',seed:808,draws:96,signalSigma:.65,noiseSigma:.3,
    from:'2026-09-15T03:08',until:'2026-09-15T03:12'});
  await tab('Run RF study');await l('#rf-study-export').waitFor({timeout:60000});
  const bandwidth=await download('bandwidth.csv',()=>tab('Export study CSV'));
  console.log('Bandwidth',bandwidth.slice(0,420));
  await shot('bandwidth');
  await tab('Save settings');
  await f(study,'compareTrades').check();
  await tab('Multi-input study…');
  await l('#lt-run').waitFor();
  assert.equal(await l('#lab-trade .lt-measure').count(),3);
  async function axis(i,dim,values){
    const card=l('#lab-trade .lt-axis').nth(i);
    await card.locator('.lt-find').click();
    await card.locator('input[type=search]').fill('nadir patch array elements '+dim);
    await card.getByRole('button',{name:new RegExp('Nadir patch array.*Elements '+dim)}).click();
    await l('#lt-levels-'+i).fill(values);
  }
  await axis(0,'X','3,4,5,6');await l('#lt-add-input').click();await axis(1,'Y','3,4,5');
  for(let i=0;i<3;i++){
    await l('#lab-trade .lt-measure').nth(i).getByLabel('Constraint',{exact:true}).selectOption('gte');
    await l('#lt-limit-'+i+'-0').fill('55');
  }
  await l('#lt-run').click();
  await l('#lt-open').waitFor({timeout:120000});
  const cases=await download('array-designs.csv',()=>l('#lt-csv').click());
  assert.equal(table(cases).length,12);
  console.log('Array trade',cases.split('\n').slice(0,3));
  await shot('array-trade');
  const pkg=JSON.parse(await download('Kestrel.json',()=>button('#lt-results','Save package · includes private data')));
  assert.equal(pkg.project.targets.length,3);
  assert.equal(pkg.project.workspace.rfOperations.draws,96);
  console.log('Saved',out);
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors,await page?.locator('.sd-notice').allInnerTexts());
  await page?.screenshot({path:join(out,'kestrel-error.jpg')});
  throw e;
}finally{await browser?.close();await server.close();}
