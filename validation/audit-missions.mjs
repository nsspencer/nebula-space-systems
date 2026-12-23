// Build an imaging mission exclusively with visible Studio controls in a fresh profile.
import {writeFile,readFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';

import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(p=>p&&existsSync(p));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1536,height:928},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[],submitted=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      submitted.push(req.method()+' '+new URL(req.url()).pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:37.93,longitude:-75.47}}}));
  const loc=selector=>page.locator(selector);
  const click=id=>loc('#'+id).click();
  const button=(panel,name)=>loc(panel).getByRole('button',{name,exact:true}).click();
  const menu=async (group,name)=>{
    await loc('[data-menu="'+group+'"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name}).click();
  };
  async function fill(parent,fields) {
    for(const [key,value] of Object.entries(fields))await loc(parent+' [name="'+key+'"]').fill(String(value));
  }

  const out='output/Integrity/';
  await mkdir(out,{recursive:true});
  async function exportContacts(name,file){
    const [csv]=await Promise.all([page.waitForEvent('download'),button('#sd-access',name)]);
    await csv.saveAs(out+file+'.csv');
    const [first,header,...data]=(await readFile(await csv.path(),'utf8')).trim().split(/\r?\n/);
    assert.ok(first.startsWith('# Nebula Space Systems '));
    const meta=JSON.parse(first.slice('# Nebula Space Systems '.length));
    assert.match(header,/Entry limit,Exit limit/);
    assert.equal(meta.contacts,data.length);
    assert.equal(meta.run.settings.boundaryMs,1);
    assert.equal(meta.run.epoch,Date.parse('2026-12-15T00:00Z'));
    assert.ok(meta.run.inputs.includes('Honolulu'));
    return {meta,data};
  }
  const shot=async name=>{await page.waitForTimeout(200);await page.screenshot({path:out+name+'.jpg',quality:92});};
  const evidence={errors,submitted,cases:[]};
  page.setDefaultTimeout(9500);
  for(const [key,title,source,orbit,site,mask] of [
    ['relay','Pacific relay','circular',{perigeeKm:35786,inclination:0,raan:0,anomaly:300},['Honolulu',21.31,-157.86],10],
    ['north','Arctic telemetry','elliptical',{perigeeKm:600,apogeeKm:39700,inclination:63.435,argument:270,raan:20,anomaly:0},['Longyearbyen',78.22,15.65],15],
    ['polar','Polar survey','circular',{perigeeKm:450,inclination:97.2,raan:190,anomaly:120},['McMurdo',-77.85,166.67],5]
  ]){
    const entry={key,title,source,orbit,site,mask};evidence.cases.push(entry);
    try{
      await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
      await loc('#st-create').waitFor({timeout:45000});
      await fill('#st-create',{name:title,epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-16T00:00'});
      await loc('#st-create [type=submit]').click();
      await click('st-insert');if(key==='relay')await shot('insert');
      await click('st-vehicle');
      const f=k=>loc('#mission [name='+k+']');
      await f('sourceType').selectOption(source);
      await f('propagator').selectOption(key==='relay'?'two-body':'j2');
      await fill('#mission',{vehicleName:title+' A',...orbit});
      await shot(key+'-orbit');
      await click('vehicle-add');await loc('#st-edit-vehicle').waitFor();
      await click('st-edit-vehicle');
      entry.reopened={};for(const k of Object.keys(orbit))entry.reopened[k]=await f(k).inputValue();
      await click('vehicle-add');
      await click('st-insert');await click('st-location');
      await fill('#st-location-form',{label:site[0],latitude:site[1],longitude:site[2]});
      await loc('#st-location-form [type=submit]').click();await loc('#st-edit-location').waitFor();
      await menu('Analysis',/Access/);
      await fill('#sd-access',{name:title+' pass',mask,seconds:60});
      const start=Date.now();
      await button('#sd-access','Compute & pin');
      await loc('#sd-access .sd-summary strong').first().waitFor({timeout:25000});
      entry.waitMs=Date.now()-start;
      entry.access=(await loc('#sd-access').innerText()).slice(-1100);
      await shot(key+'-contacts');
      if(key==='relay'){
        const {meta,data}=await exportContacts('CSV','relay-current');
        assert.equal(meta.run.settings.access.mask,10);
        assert.equal(meta.run.state,'current');
        assert.equal(meta.run.settings.eventStep,10);
        assert.match(data[0],/86400,Scenario start,Scenario end/);
        entry.revision=meta.run.revision;
      }
      await loc('#sd-access [name=mask]').fill('89');
      await page.waitForTimeout(400);
      entry.edited=(await loc('#sd-access').innerText()).slice(-620);
      await shot(key+'-edit');
      if(key==='relay'){
        assert.equal(await loc('#sd-access').getByRole('button',{name:'CSV',exact:true}).count(),0);
        const {meta}=await exportContacts('Last run CSV','relay-while-edited');
        assert.equal(meta.run.revision,entry.revision);
        assert.equal(meta.run.settings.access.mask,10);
        assert.equal(meta.run.state,'stale');
        await button('#sd-access','Export last run…');
        await loc('#studio-export [name=format]').selectOption('json');
        const [json]=await Promise.all([page.waitForEvent('download'),click('se-download')]);
        const bundle=JSON.parse(await readFile(await json.path(),'utf8'));
        assert.deepEqual(bundle.metadata.run,meta.run);
        assert.equal(bundle.rows.length,1);
        await click('se-close');
      }
      await button('#sd-access','Compute & pin');
      await loc('#sd-access .sd-summary strong').filter({hasText:'0 contacts'}).waitFor({timeout:25000});
      entry.updated=(await loc('#sd-access').innerText()).slice(-500);
      await shot(key+'-high');
      if(key==='relay'){
        const {meta,data}=await exportContacts('CSV','relay-zero');
        assert.notEqual(meta.run.revision,entry.revision);
        assert.equal(meta.run.settings.access.mask,89);
        assert.equal(meta.run.state,'current');
        assert.equal(data.length,0);
      }
      await button('#sd-access','Close Access');
      await shot(key+'-tree');
      if(key==='polar'){
        await loc('.sd-root button[title^="Scenario properties"]').click({button:'right'});
        await loc('.sd-popup').getByRole('menuitem',{name:/Scenario properties/}).click();
        await button('#sd-properties','Calculation defaults');
        await fill('#sd-properties',{eventStep:1800});
        await shot('event-settings');
        await button('#sd-properties','OK');
        await loc('#st-list button[data-key^="access-"]').filter({hasText:'Polar survey pass'}).first().dblclick();
        await loc('#sd-access .sd-summary strong').first().waitFor();
        await fill('#sd-access',{name:title+' pass',mask,seconds:60});
        await button('#sd-access','Compute & pin');
        await loc('#sd-access .sd-summary strong').first().waitFor({timeout:25000});
        entry.coarse=await loc('#sd-access .sd-summary').innerText();
        await shot('coarse-search');
        await button('#sd-access','Close Access');
        await click('st-module');await click('st-insert-coverage');
        await loc('#study-name').fill('Dateline ice survey');
        await loc('#study-area').selectOption('polygon');
        await loc('#study-polygon').fill('175,-72\n-175,-72\n-175,-67\n175,-67');
        await loc('#study-spacing').fill('1');
        await loc('#study-mask').fill('10');
        await page.waitForTimeout(700);await shot('date-line');
        await click('mission-apply');await page.waitForTimeout(800);await shot('date-line-check');
        entry.coverage=(await loc('body').innerText()).slice(-640);
      }
    }catch(e){entry.error=e.message.slice(0,500);await shot(key+'-error');}
    console.log(key,entry.error??entry.access.slice(-240));
    await writeFile(out+'missions.json',JSON.stringify(evidence,null,2));
  }
  assert.deepEqual(errors,[]);assert.deepEqual(submitted,[]);
  for(const entry of evidence.cases)assert.ok(!entry.error,entry.error);
}finally{await browser?.close();await app.close();}
