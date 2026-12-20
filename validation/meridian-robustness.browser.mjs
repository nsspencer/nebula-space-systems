// Reproduce the study by driving the Studio controls and reading downloaded results.
// Browser workers perform every mission and uncertainty calculation.
import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {start} from '../server.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
const root='output/Meridian-Robustness',input='output/Engineering/meridian-uncertainty.json';
await mkdir(root,{recursive:true});
const save=(name,data)=>writeFile(join(root,name),data);
const get=name=>readFile(join(root,name),'utf8');
const original=importScenario(await readFile(input,'utf8'));
const mode=process.argv[2]??'design',threads=Number(process.env.STUDY_THREADS??8);
const app=await start({port:0,offline:true,host:'127.0.0.1'});
const executablePath=[process.env.CHROME_PATH,join(process.env.ProgramFiles??'', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'', 'Microsoft/Edge/Application/msedge.exe'),'/usr/bin/chromium'].find(x=>x&&existsSync(x));
let browser;
try{
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1536,height:960},reducedMotion:'reduce'});
  page.setDefaultTimeout(13000);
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
    assert.ok(Array.isArray(rows)&&rows.length);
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
      console.log(JSON.stringify(rows.map(x=>[x.design,x.valid,x.passPct,x.onTimePct,x.status])));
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
  try{
    if(mode==='design'){
      await load(input);
      const old=await study('original',64);
      const failed=old.trials.filter(x=>x.design==='Reserved CPU'&&!x.pass);
      assert.deepEqual(failed.map(x=>x.trial),[2,3,18,22,23]);
      await report('Trials');await r.getByPlaceholder('Filter rows').fill('SYS-01 fail');
      await shot('original-failures');await report('Comparison');await press('Reserved CPU');
      await clearAlternatives();
      for(const [name,value] of [['Double rate',18],['High rate',50]])await alternative(name,'operations.network.downlinkMbps',value);
      await alternative('Scheduled relay','operations.network.relayMbps',2);
      for(const [name,lat,lon] of [['South site',-43.5,172.6],['Central site',-41.3,174.8],['North site',-37,175]]){
        await alternative(name,'operations.stations.1.latDeg',lat);await alternative(name,'operations.stations.1.lonDeg',lon);
      }
      await shot('alternatives');
      const c=await pack('meridian-site-trade','Delivery alternatives');
      assert.equal(c.study.alternatives.length,9);assert.equal(c.operations.processing.ceilingPct,90);
      const {trials}=await study('trade',7*32);
      for(const trial of trials){
        const a=old.trials.find(x=>x.trial===trial.trial&&x.design==='Reserved CPU');
        for(const v of c.study.uncertainties)assert.equal(trial[v.path],a[v.path]);
        assert.equal(trial.requested,52);
        if(trial.design==='Reference')assert.equal(trial.delivered,a.delivered);
      }
      await table('Paired differences','trade-paired');
    }else if(mode==='holdout'){
      const freeze=JSON.parse(await get('freeze.json'));
      const file=join(root,'meridian-site-trade.json');
      assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'),freeze.tradeSha256);
      await load(file);
      await study('trade',224);
      await report('Comparison');await press(freeze.winner);
      await clearAlternatives();
      await tab('ops');await group('operations.stations');await field('item-operations.stations').selectOption('1');
      await shot('selected-site');
      const fixed=await pack('meridian-selected','Selected ground network');
      assert.deepEqual(fixed.operations.stations[1],freeze.station);
      await tab('trade');await group('study');
      await set('study.seed',freeze.seed);await set('study.draws',freeze.draws);
      await field('study.sampler').selectOption('SHA-256');
      await tab('payload');await group('signals.clock');await set('signals.clock.seed',freeze.clockSeed);
      await tab('trade');await group('study');await shot('validation-settings');
      await group('study.alternatives');
      for(const edit of freeze.control)await alternative(edit.name,edit.path,edit.value);
      const validation=await pack('meridian-holdout','Independent validation');
      const expected=structuredClone(fixed);
      Object.assign(expected.study,{sampler:'SHA-256',seed:freeze.seed,draws:freeze.draws});
      expected.signals.clock.seed=freeze.clockSeed;
      expected.study.alternatives=freeze.control;
      assert.deepEqual(validation,expected);
      await load(join(root,'meridian-holdout.json'));
      const {trials}=await study('holdout',freeze.draws*2);
      assert.ok(trials.every(t=>t.requested===52));
      await table('Paired differences','holdout-paired');
      await table('Convergence','holdout-convergence');
    }else throw Error('Choose design or holdout.');
    assert.deepEqual(errors,[]);
  }catch(e){
    await shot('error-'+mode);
    console.log(await r.locator('.sd-notice').allInnerTexts());
    throw e;
  }
}finally{await browser?.close();await app.close();}
