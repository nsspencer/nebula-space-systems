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
const out=process.env.SAVE_SABLE?'output/Sable':'.orbital-cache/sable';
await mkdir(out,{recursive:true});
const server=process.env.RF_HOST?{url:process.env.RF_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(10000);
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
    {name:'Ochre',lat:-24.05,lon:133.0,m:525,carrier:2200,power:.22,width:.012},
    {name:'Quartz',lat:-21.85,lon:131.45,m:405,carrier:2200.18,power:.55,width:.018},
    {name:'Salt',lat:-26.65,lon:134.9,m:315,carrier:2199.82,power:.38,width:.024}
  ];
  const sat='Sable 1',array='Survey array',center=Date.parse('2026-10-20T02:10:00Z');
  const tree=name=>l('#st-list').getByRole('button',{name,exact:true});
  await page.goto(server.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  await l('#st-create').waitFor({timeout:60000});
  await fill('#st-create',{name:'Sable · Passive RF survey',epoch:'2026-10-20T02:00',start:'2026-10-20T02:00',end:'2026-10-20T02:20'});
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
  await fill(mission,{vehicleName:sat,perigeeKm:550,inclination:97.6,raan:190.65,anomaly:298.14});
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
    await fill(ant,{frequencyMHz:2200,...parameters});
    await f(ant,'polarization').selectOption('rhcp');
    await expand(ant,'Mount and pointing');
    await f(ant,'law').selectOption('local');
    await expand(ant,'Globe display and contours');
    await fill(ant,{scaleKm,spanDb:26});
    await l(ant+' .rf-a-actions button.primary:enabled').waitFor();
    if(model==='array')await shot('array');
    await button(ant,'Insert antenna');
    await l(ant).waitFor({state:'detached'});
    await l('.rf-antenna-caption').filter({hasText:name}).waitFor();
  }
  await antenna(sat,array,'array',{columns:4,rows:4,spacingX:.5,spacingY:.5,elementDbi:5,efficiency:.65},380);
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
      const source=l('#chain-reuse-0 option').filter({hasText:'Ochre uplink'});
      await l('#chain-reuse-0').selectOption({label:await source.innerText()});
      await l('#chain-copy-0').click();
      assert.equal(await l('#chain-rx-0 option:checked').innerText(),array);
      assert.equal(await l('#chain-tx-0').inputValue(),'');
    }else await l('#chain-rx-0').selectOption({label:array});
    await l('#chain-tx-0').selectOption({label:s.name+' helix'});
    await l('#chain-profile-0').click();
    if(s===station[0]){
      await f(link,'service').selectOption('passive');
      await fill(link,{bandwidthMHz:.15,minSnrDb:6,noiseK:170,lossesDb:.8});
      await expand(link,'Receiver and hardware');
      await f(link,'noiseModel').selectOption('figure');
      await fill(link,{txLossDb:.7,rxLossDb:.5,noiseFigureDb:2.2,gainDb:28,sensitivityDbw:-147,overloadDbw:-51});
      await expand(link,'Timing and visibility');
      await f(link,'clock').selectOption('receive');
      await fill(link,{minElevation:5,stepSeconds:1});
      await expand(link,'Weather and interference');
      await fill(link,{zenithDb:.1,interferenceDbw:-166,atmosphere:'2100,0.04,15\n2300,0.06,17'});
    }
    assert.equal(await f(link,'service').inputValue(),'passive');
    assert.equal(await f(link,'noiseFigureDb').inputValue(),'2.2');
    await fill(link,{frequencyMHz:s.carrier,rxMHz:s.carrier,signalWidthMHz:s.width,txPowerW:s.power});
    await l('#link-analyze').click();await l('#link-volume').waitFor();
    const data=table(await download(s.name+'.csv',()=>button(link,'Save segments CSV')));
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
  await menu('Analysis',/Spectrum analyzer/);
  const primary=await l('#rf-path option').filter({hasText:'Ochre uplink'}).textContent();
  await l('#rf-path').selectOption({label:primary});
  await l('#rf-view summary').click();
  assert.equal(await l('.rf-extras input').count(),2);
  await l('#rf-all').click();
  await l('.rf-foot').filter({hasText:/768 bins.*3 signals/}).waitFor();
  await fill('#rf-view',{centerMHz:2200,spanMHz:.6,rbwKHz:1,seconds:420,rows:280});
  await l('#rf-remember').click();
  await l('#sd-spectrum .sd-notice').filter({hasText:'View applied'}).waitFor();
  await l('#rf-view summary').click();
  await l('.rf-foot').filter({hasText:/600 bins.*280 rows/}).waitFor();
  console.log(await l('.rf-foot').innerText());
  assert.match(await l('.rf-trace').getAttribute('aria-description'),/Ochre.*Quartz.*Salt/);
  await shot('waterfall');
  await l('#rf-path').selectOption({index:2});
  await l('.rf-foot').filter({hasText:/600 bins.*3 signals/}).waitFor();
  assert.equal(await l('.rf-extras input:checked').count(),2);
  await l('#rf-path').selectOption({label:primary});
  await l('.rf-foot').filter({hasText:/600 bins.*3 signals/}).waitFor();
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
  await l('.sd-lane .sd-event').nth(2).waitFor();
  await button('.sd-timebar','Fit events');
  await shot('links-pinned');
  const laneTitles=await l('.sd-lane .sd-event').evaluateAll(list=>list.map(n=>n.title));
  for(const [i,t] of laneTitles.entries()){
    const [start,end]=t.split(' · ').at(-1).split(' – ').map(v=>Date.parse(v));
    assert.ok(Math.abs((end-start)/1000-durations[i])<.005);
  }
  const title='All beacons · In-band C/(N+I)';
  await fill(study,{reportName:title,cadence:.5});
  await tab('Create budget report');
  await l('#st-plot .sd-chart .sd-legend').first().waitFor();
  const report=await csv('comparison.csv');
  console.log(report.split('\n')[0]);
  assert.equal(table(report).length,2401);
  const keys=Object.keys(table(report)[0]);
  for(const s of station)assert.ok(keys.some(k=>k.startsWith(s.name)&&k.endsWith(' dB')));
  await button('#st-plot','Expand');await shot('comparison');
  await button('#st-plot','Reduce');
  await open('Coverage');
  await f(study,'stat').selectOption('duration');
  await fill(study,{title:'Ochre type · Time above threshold',south:-29.05,north:-19.05,west:128,east:138,spacing:.2,stepSeconds:4});
  await tab('Create coverage map');
  await l('#st-plot .st-grid-body .st-map').waitFor({timeout:90000});
  const grid=await csv('duration.csv');
  console.log(grid.split('\n').slice(0,2));
  const sites=table(grid);
  assert.equal(sites.length,2601);
  const origin=sites.find(r=>Math.abs(Number(r.latitude_deg)+24.05)<.0001&&Number(r.longitude_deg)===133);
  assert.ok(Math.abs(+Object.values(origin)[3]-durations[0])<.005);
  await button('#st-plot','Locations');await button('#st-plot','Locations');
  await button('#st-plot','Expand');await shot('duration');
  await button('#st-plot','Reduce');
  await open('Coverage');
  const qty=await l(study+' [name=quantity] option').filter({hasText:/Service margin/}).textContent();
  await pick(study,'quantity',qty);
  await fill(study,{title:'Ochre type · Instantaneous margin',south:-29.05,north:-19.05,west:128,east:138,spacing:.0625,low:-12,high:9});
  await tab('Create coverage map');
  await l('#st-plot .st-grid-status').filter({hasText:/25,921 sites/}).waitFor({timeout:40000});
  await csv('margin.csv');await button('#st-plot','Expand');await shot('margin');
  await button('#st-plot','Reduce');
  await open('Uncertainty & trades');
  await f(study,'axis').selectOption('noiseFigureDb');
  await fill(study,{step:1,levels:'1.5, 3, 4',seed:127,draws:64,signalSigma:.8,noiseSigma:.4});
  await tab('Run RF study');await l('#rf-study-export').waitFor();
  await download('uncertainty.csv',()=>tab('Export study CSV'));
  await tab('Save settings');
  await f(study,'compareTrades').check();
  await tab('Multi-input study…');
  await l('#lt-run').waitFor();
  assert.equal(await l('#lab-trade .lt-measure').count(),3);
  async function axis(i,dim,values){
    const card=l('#lab-trade .lt-axis').nth(i);
    await card.locator('.lt-find').click();
    await card.locator('input[type=search]').fill('survey array elements '+dim);
    await card.getByRole('button',{name:new RegExp('Survey array.*Elements '+dim)}).click();
    await l('#lt-levels-'+i).fill(values);
  }
  await axis(0,'X','2,3,4,5,6');await l('#lt-add-input').click();await axis(1,'Y','2,3,4,5');
  for(let i=0;i<3;i++){
    await l('#lab-trade .lt-measure').nth(i).getByLabel('Constraint',{exact:true}).selectOption('gte');
    await l('#lt-limit-'+i+'-0').fill('40');
  }
  await l('#lt-run').click();
  await l('#lt-open').waitFor({timeout:60000});
  const cases=await download('designs.csv',()=>l('#lt-csv').click());
  assert.equal(table(cases).length,20);
  console.log(cases.split('\n').slice(0,3));
  await button('#lt-results','Inspect case 7');
  await l('#lt-results .lt-axes select').last().selectOption('m2');
  await l('#lt-results .lt-axes').scrollIntoViewIfNeeded();
  await shot('study');
  const pkg=JSON.parse(await download('Sable-study.json',()=>button('#lt-results','Save package · includes private data')));
  assert.equal(pkg.study.result.rows.length,20);
  const rows=pkg.study.result.rows;
  const base=rows.find(r=>r.parameters.p0===4&&r.parameters.p1===4);
  const trial=rows.find(r=>r.index===6);
  for(const [i,seconds] of durations.entries()){
    assert.ok(Math.abs(base['m'+i]-seconds)<.005);
    assert.ok(trial['m'+i]>base['m'+i]);
  }
  assert.equal(rows.filter(r=>r.feasible).length,6);
  await l('#lt-open').click();await l('#lab-trade').waitFor({state:'detached'});
  await l('#st-scenario').filter({hasText:/Case 7/}).waitFor();
  const saveScenario=async file=>{
    await l('#st-files').click();
    await l('#st-inspect input[type=checkbox]').check();
    return JSON.parse(await download(file,()=>l('#st-export').click())).project;
  };
  const chosen=await saveScenario('Sable-selected.json');
  assert.equal(chosen.lab.nodes.find(n=>n.name===array).params.columns,3);
  assert.equal(chosen.lab.nodes.find(n=>n.name===array).antenna.columns,3);
  assert.equal(chosen.workspace.desk.lanes.length,3);
  await menu('File',/New \/ Open/);
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),l('#st-import').click()]);
  await picker.setFiles(join(out,'Sable-study.json'));
  await l('#st-new').waitFor();
  await menu('Analysis',/Parameter study/);
  await l('#lt-status').filter({hasText:'Archived values'}).waitFor();
  await l('#lt-run').click();
  await l('#lt-open').waitFor({timeout:60000});
  assert.equal(await download('replay.csv',()=>l('#lt-csv').click()),cases);
  await l('#lt-close').click();
  await menu('Analysis',/Spectrum analyzer/);
  await l('.rf-foot').filter({hasText:/600 bins.*3 signals/}).waitFor();
  await button('#sd-spectrum','Close Spectrum analyzer');
  console.log('Saved',out);
  assert.deepEqual(errors,[]);
}catch(error){
  console.error(errors,await page?.locator('body').innerText().then(s=>s.slice(-740)));
  await page?.screenshot({path:'.orbital-cache/sable-error.jpg',quality:91});
  throw error;
}finally{await browser?.close();await server.close();}
