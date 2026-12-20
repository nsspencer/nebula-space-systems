// Reproduce the study by driving the Studio controls and reading downloaded results.
// Browser workers perform every mission and uncertainty calculation.
import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {groundDefaults,stationArchive} from '../public/engineering-ground.mjs';
import {start} from '../server.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
const root='output/Meridian-Month',input='output/Meridian-Robustness/meridian-selected.json';
await mkdir(root,{recursive:true});
const save=(name,data)=>writeFile(join(root,name),data);
const get=name=>readFile(join(root,name),'utf8');
const original=importScenario(await readFile(input,'utf8'));
const mode=process.argv[2]??'base',threads=Number(process.env.STUDY_THREADS??5);
const key=process.argv[3]??mode,archive=JSON.parse(await get('ground-data.json'));
const duration=2592000;
original.end=original.start+1000*(duration+2400);
const c=original.workspace.engineering;
Object.assign(c.operations.timing,{durationS:duration+2400,keepEvery:100});
c.operations.requests.stopS=duration;
Object.assign(c.study,{draws:1,parallelism:threads});
c.study.uncertainties.forEach(x=>{x.enabled=false;});
c.operations.conditions={...groundDefaults(),weather:false,outages:false};
if(mode!=='legacy'){
  if(mode==='base')archive.stations=archive.stations.slice(0,5);
  c.groundArchive=archive;
  c.operations.stations=stationArchive(archive);
  Object.assign(c.operations.conditions,{stationCount:5,weather:true,outages:true});
  c.operations.network.weatherLossPct=0;
}
original.name='Meridian · month · '+key;
const source=exportScenario(original,{includePrivate:true});
if(mode!=='offline')await save(key+'-input.json',source);
const app=process.env.MONTH_URL?{url:process.env.MONTH_URL,close:async()=>{}}:await start({port:0,offline:true,host:'127.0.0.1'});
const executablePath=[process.env.CHROME_PATH,join(process.env.ProgramFiles??'', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'', 'Microsoft/Edge/Application/msedge.exe'),'/usr/bin/chromium'].find(x=>x&&existsSync(x));
let browser;
try{
  browser=await chromium.launch({executablePath,args:['--js-flags=--max-old-space-size=4096']});
  const page=await browser.newPage({viewport:{width:1536,height:960},reducedMotion:'reduce'});
  page.setDefaultTimeout(35000);
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.log('Page error',e.message);});
  await page.route('**/api/catalog',route=>route.fulfill({json:{elements:[['25544','ISS (TEST)',Date.now(),15.5,.0001,51.6,50,0,70,0,0,0]],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/updates',route=>route.fulfill({status:204}));
  await page.route('**/api/config',route=>route.fulfill({json:{observer:{label:'Example',latitude:38,longitude:-77}}}));
  const r=page.locator('#sd-engineering'),button=name=>r.getByRole('button',{name,exact:true}),press=name=>button(name).click();
  const tab=k=>r.locator('[data-section="'+k+'"]').click(),group=k=>r.locator('[data-group="'+k+'"]').click();
  const field=k=>r.locator('[name="'+k+'"]'),set=(k,v)=>field(k).fill(String(v));
  const report=k=>field('engineering-result').selectOption(k);
  const shot=name=>page.screenshot({path:join(root,name+'.png')});
  async function download(click){
    const [d]=await Promise.all([page.waitForEvent('download',{timeout:90000}),click()]);
    return readFile(await d.path(),'utf8');
  }
  async function table(name,file){
    await report(name);
    await press('Export…');
    await page.locator('#studio-export [name=format]').selectOption('json');
    const data=await download(()=>page.locator('#se-download').click({timeout:90000}));
    await save(file+'.json',data);
    if(await page.locator('#studio-export').isVisible())await page.keyboard.press('Escape');
    const rows=JSON.parse(data);
    assert.ok(Array.isArray(rows));
    return rows;
  }
  async function pack(name,title){
    await tab('mission');
    const definition=JSON.parse(await download(()=>press('Save definition')));
    const project=structuredClone(original);
    project.workspace.engineering=definition;project.name='Meridian · '+title;
    const text=exportScenario(project,{includePrivate:true});
    assert.deepEqual(importScenario(text).workspace.engineering,definition);
    await save(name+'.json',text);
    return definition;
  }
  async function load(file){
    await page.context().setOffline(false);
    await page.route('**/*',route=>{
      const req=route.request();
      if(!req.url().startsWith(app.url+'/')||!['GET','HEAD'].includes(req.method()))return route.abort();
      return route.fallback();
    });
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    const [pick]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
    await pick.setFiles(file);
    await page.locator('#st-list [data-key="sat:3000000221"]').click();
    await page.locator('#sd-engineering-open').click();
    await page.locator('#sd-engineering[data-engineering-compute=ready],#sd-engineering [data-engineering-compute=ready]').first().waitFor({state:'attached'});
    await tab('trade');await group('study');await set('study.parallelism',threads);
    console.log('Opened',file,'workers',threads);
  }
  async function study(key,n){
    const t=Date.now();
    await press('Compare designs');
    const ticker=setInterval(async()=>{try{console.log(key,Math.floor((Date.now()-t)/1000),'seconds',await r.locator('small').last().innerText({timeout:3000}));}catch{}},20000);
    try{
      await r.locator('.sd-notice').filter({hasText:new RegExp(n+' trials|unavailable')}).or(r.locator('.sd-warning')).first().waitFor({timeout:1800000});
      const note=await r.locator('.sd-notice').innerText();
      console.log(key,note,Math.round((Date.now()-t)/1000)+'s');
      assert.ok(note.startsWith(n+' trials')&&!note.includes('unavailable'),note);
      await report('Comparison');await shot(key);
      const rows=await table('Comparison',key+'-summary');
      console.log(JSON.stringify(rows.map(x=>[x.design,x.delivered,x.onTimePct,x.engineering])));
      const trials=await table('Trials',key+'-trials');
      assert.equal(trials.length,n);
      return {rows,trials};
    }finally{clearInterval(ticker);}
  }
  async function clearAlternatives(){
    await tab('trade');await group('study.alternatives');
    for(let i=0;i<25&&await button('Remove').count();i++)await press('Remove');
    assert.equal(await button('Remove').count(),0);
  }
  async function alternative(name,path,value){
    await press('Add');
    const i=await field('item-study.alternatives').inputValue(),prefix='study.alternatives.'+i+'.';
    await set(prefix+'name',name);await set(prefix+'path',path);await set(prefix+'value',value);await field(prefix+'enabled').check();
  }
  async function solve(tag){
    const t=Date.now();
    await press('Run mission');
    const pulse=setInterval(async()=>{try{console.log(tag,Math.round((Date.now()-t)/1000),await r.locator('small').last().innerText({timeout:3000}));}catch{}},20000);
    try{
      await r.locator('.en-cards,.sd-warning').first().waitFor({timeout:900000});
      if(await r.locator('.sd-warning').count())throw Error(await r.locator('.sd-notice').innerText());
      console.log(tag,Math.round((Date.now()-t)/1000)+'s',await r.locator('.en-cards').innerText());
      await shot(tag+'-overview');
      const review=await download(()=>press('Full review'));
      await save(tag+'-review.json',review);console.log('Decision',JSON.parse(review).review.decision);
      for(const [name,path] of [['Daily delivery','daily'],['Products','products'],['Ground summary','ground'],['Station usage','stations'],['Station outages','outages'],['Verification','requirements'],['Budgets','budgets'],['Gates','gates'],['Manifest','manifest']]){
        if(!await field('engineering-result').locator('option').filter({hasText:name}).count())continue;
        await report(name);
        if(!await r.locator('tbody tr').count())continue;
        if(['daily','stations'].includes(path))await shot(tag+'-'+path);
        const rows=await table(name,tag+'-'+path);
        console.log(path,rows.length);
      }
    }finally{clearInterval(pulse);}
  }
  try{
    if(mode==='offline'){
      await load(join(root,'chosen-scenario.json'));
      await page.locator('#sd-engineering[data-engineering-compute=ready],#sd-engineering [data-engineering-compute=ready]').first().waitFor({state:'attached'});
      await page.context().setOffline(true);
      await tab('ops');await group('operations.conditions');
      await r.getByText(/Select stations · 22 of 22 active/).click();
      await r.getByText(/Select stations · 22 of 22 active/).scrollIntoViewIfNeeded();
      await shot('offline-sites');
      await press('Run mission');
      await r.locator('.en-cards,.sd-warning').first().waitFor({timeout:900000});
      assert.match(await r.locator('.en-cards').innerText(),/90.015%/);
      const previous=JSON.parse(await get('chosen-review.json')).review,review=JSON.parse(await download(()=>press('Full review'))).review;
      assert.deepEqual(review.manifest,previous.manifest);
      assert.deepEqual(review.decision,previous.decision);
      await press('Daily delivery');await shot('offline-daily');
      assert.equal(await r.locator('tbody tr').count(),30);
      await page.context().setOffline(false);
      console.log('Offline browser replay passed',review.manifest);
    }else{
    await load(join(root,key+'-input.json'));
    if(['phase','evaluate','challenge'].includes(mode)){
      await tab('ops');await group('operations.burns');await press('Duplicate');
      await set('operations.burns.1.startS',8229);
      await field('operations.burns.1.axis').selectOption('retrograde');
      await field('operations.burns.1.enabled').uncheck();
      await shot(key+'-maneuvers');
    }
    if(mode==='trade'||mode==='phase'){
      if(await field('study.draws').count())assert.equal(await field('study.draws').inputValue(),'1');
      const options=JSON.parse(await get(key+'-cases.json'));
      await clearAlternatives();
      for(const [name,edits] of Object.entries(options))for(const [path,value] of Object.entries(edits))await alternative(name,path,value);
      await pack(key+'-study','30 days · '+key);
      await study(key,Object.keys(options).length+1);
    }else{
      await tab('ops');await group('operations.conditions');
      const edits=process.argv[4]?JSON.parse(await get(process.argv[4])):{};
      for(const [path,value] of Object.entries(edits)){
        const [domain,section,item]=path.split('.');
        const mission=['timing','requests','behavior','orbit'].includes(section);
        await tab(domain==='vehicle'?'vehicle':mission?'mission':'ops');await group(domain+'.'+section);
        if(/^\d+$/.test(item))await field('item-'+domain+'.'+section).selectOption(item);
        if(typeof value==='boolean')await field(path).setChecked(value);
        else await set(path,value);
      }
      await tab('ops');await group('operations.conditions');await shot(key+'-settings');
      const saved=await pack(key+'-scenario','30 days · '+key);
      for(const [path,value] of Object.entries(edits))assert.equal(path.split('.').reduce((x,k)=>x[k],saved),value);
      if(mode==='challenge'){
        const options=JSON.parse(await get(key+'-cases.json'));
        await clearAlternatives();
        for(const [name,edits] of Object.entries(options))for(const [path,value] of Object.entries(edits))await alternative(name,path,value);
        await pack(key+'-study','30-day independent challenges');
        await study(key,Object.keys(options).length+1);
      }else await solve(key);
    }
    }
    assert.deepEqual(errors,[]);
  }catch(e){
    await shot('error-'+key);
    console.log(await r.locator('.sd-notice').allInnerTexts());
    throw e;
  }
}finally{await browser?.close();await app.close();}
