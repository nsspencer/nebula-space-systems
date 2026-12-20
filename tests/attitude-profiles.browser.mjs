// Exercise the spacecraft program through Studio properties.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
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
  const compact=process.env.ORBITAL_TEST_RENDERER==='compact';
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11',...(compact?['--disable-gpu-compositing']:[])]:[]});
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
  const timer=setTimeout(()=>browser.close().catch(()=>{}),160000);timer.unref();
  page.once('crash',()=>browser.close().catch(()=>{}));
  if(compact)await page.setViewportSize({width:740,height:660});
  const errors=[];
  page.on('pageerror',error=>{console.error(error.message.slice(0,200));errors.push(error.message);});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],version:1,offline:true}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:38,longitude:-77}}}));
  const loc=selector=>page.locator(selector);
  const button=(selector,name)=>loc(selector).getByRole('button',{name,exact:true}).click();
  page.setDefaultTimeout(11000);
  try{
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    await loc('#st-create').waitFor({timeout:45000});
    for(const [field,v] of Object.entries({name:'Pointing campaign',epoch:'2026-01-01T00:00',start:'2026-01-01T00:00',end:'2026-01-01T06:00'}))
      await loc('#st-create [name='+field+']').fill(v);
    await loc('#st-create [type=submit]').click();
    if(compact){
      await loc('#st-insert').waitFor({state:'attached'});
      await page.setViewportSize({width:1240,height:790});
      if(!await loc('#st-tree').isVisible())await loc('#st-tree-toggle').click();
    }
    const cases=[
      ['Low Earth','Limb survey',['sunLimb','sunNadir','sunPlane','sunEcliptic','sunPole','sunLimb']],
      ['Geosynchronous','Relay calibration',['fixed','fixed','inertialNadir','qzss','reverseYaw','gpsNominal']],
      ['High ellipse','Magnetosphere',['velocitySun','groundNadir','groundRadial','spinNadir','spinSun','spin']],
      ['Low Earth','Station checkout',['xpop','xpopHold','nadirNormal','ecf','lvlh','velocity']],
      ['Low Earth','Navigation MEO',['galileoIOV','galileoFOC','gpsIIA','gpsIIF','gpsIIALinear','gpsIIR']]
    ];
    for(const [preset,name,kinds] of cases){
      await loc('#st-insert').click();
      await loc('#st-vehicle').click();
      await button('#vehicle-presets',preset);
      await loc('#vehicle-form [name=vehicleName]').fill(name);
      if(name==='Limb survey')await loc('#vehicle-form [name=solarReference]').selectOption('apparent');
      if(name==='Navigation MEO'){
        await loc('#vehicle-form [name=perigeeKm]').fill('20200');
        await loc('#vehicle-form [name=inclination]').fill('55');
        // Low beta with local noon during the final IIR observation.
        await loc('#vehicle-form [name=raan]').fill('299.73');
        await loc('#vehicle-form [name=anomaly]').fill('166');
      }
      await loc('.orbit-draft[data-state=ready]').waitFor();
      await loc('#vehicle-add').click();
      const sat=loc('#st-list [data-key^="sat:"]').filter({hasText:name}).first();
      console.log(name,'opening');
      await sat.dblclick();
      const prop='#sd-properties',field=k=>loc(prop+' [name="'+k+'"]');
      const rule=k=>field('program_'+k).last();
      if(name==='Limb survey'||name==='Magnetosphere'){
        await button(prop,'Attitude');
        if(name==='Limb survey')assert.equal(await field('solarReference').inputValue(),'apparent');
        else await field('solarReference').selectOption('precision');
      }
      await button(prop,'Pointing program');
      for(const [i,kind] of kinds.entries()){
        await button(prop,'Add pointing rule');
        assert.equal(await field('program_kind').count(),i+1);
        await rule('kind').selectOption(kind);
        await rule('name').fill(name+' '+(i+1));
        await rule('start').fill(String(i*3600));
        assert.equal(await rule('stop').inputValue(),'','New rule should have an open end');
        if(i!==5)await rule('stop').fill(String((i+1)*3600));
        if(await rule('profileOffset').isVisible())await rule('profileOffset').fill('18');
        if(kind==='sunNadir')await rule('solarReference').selectOption('geometric');
        if(kind==='spinSun')await rule('solarReference').selectOption('apparent');
        if(kind==='gpsIIR'){
          assert.equal(await rule('solarReference').isVisible(),false);
          await rule('yawRate').fill('0.19');
          await rule('kind').selectOption('galileoIOV');
          await rule('kind').selectOption(kind);
          assert.equal(await rule('yawRate').inputValue(),'0.19');
        }
        if(kind==='galileoFOC')await rule('yawBeta').fill('4.2');
        if(kind==='fixed'){
          await rule('representation').selectOption(i?'angles':'q');
          if(i){
            await rule('yawDeg').fill('90');
            await rule('pitchDeg').fill('14');
          }else await rule('quaternion').fill('0,0,0.7071067812,0.7071067812');
        }
        if(kind==='inertialNadir'){
          await rule('ra').fill('20');await rule('dec').fill('-30');
        }
        if(kind.startsWith('spin'))await rule('spin').fill('3');
        if(kind==='spin'){
          await rule('cone').fill('22');
          await rule('precession').fill('0.05');
          await rule('precessionPhase').fill('50');
          await rule('direction').fill('0,1,1');
        }
      }
      await rule('body').scrollIntoViewIfNeeded();
      await page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT??'.',name+'.jpg'),quality:90});
      console.log(name,'saving',await field('program_stop').evaluateAll(ns=>ns.map(n=>n.value)));
      await button(prop,'OK');
      await loc(prop).waitFor({state:'hidden'});
      await loc('#st-list [data-key^="sat:"]').filter({hasText:name}).first().dblclick();
      await button(prop,'Pointing program');
      if(name==='Magnetosphere'){
        assert.equal(await field('program_solarReference').nth(4).inputValue(),'apparent');
        await button(prop,'Attitude');
        assert.equal(await field('solarReference').inputValue(),'precision');
        await button(prop,'Pointing program');
      }
      if(name==='Limb survey'){
        assert.equal(await field('program_solarReference').nth(1).inputValue(),'geometric');
        assert.equal(await rule('solarReference').inputValue(),'inherit');
      }
      assert.deepEqual(await field('program_kind').evaluateAll(nodes=>nodes.map(n=>n.value)),kinds);
      if(kinds.includes('fixed')){
        assert.equal(await field('program_representation').first().inputValue(),'q');
        assert.equal(await field('program_pitchDeg').nth(1).inputValue(),'14');
      }
      if(kinds.includes('gpsIIR')){
        assert.equal(await rule('yawRate').inputValue(),'0.19');
        assert.equal(await field('program_yawBeta').nth(1).inputValue(),'4.2');
      }
      if(kinds.includes('spin'))assert.equal(await rule('precessionPhase').inputValue(),'50');
      if(kinds.includes('sunLimb'))assert.equal(await rule('profileOffset').inputValue(),'18');
      console.log(name,'reopened');
      await button(prop,'Attitude history');
      await field('arcStep').fill('5');
      const [download]=await Promise.all([page.waitForEvent('download'),button(prop,'Export history')]);
      const data=await readFile(await download.path(),'utf8');
      const lines=data.trim().split('\n').slice(1);
      assert.equal(lines.length,4321);
      for(const line of lines)assert.ok(Math.abs(Math.hypot(...line.split(',').slice(1).map(Number))-1)<1e-10);
      if(kinds.includes('fixed')){
        const [x,y,z,w]=lines[0].split(',').slice(1).map(Number);
        assert.ok(Math.abs(z/w-1)<.02&&Math.abs(x)+Math.abs(y)<.01);
      }
      await download.saveAs(join(process.env.ORBITAL_TEST_OUTPUT??'.',name+'.csv'));
      await button(prop,'Cancel');
      await loc(prop).waitFor({state:'hidden'});
      console.log(name,lines.length,'unit quaternions');
    }
    await loc('[data-menu="Analysis"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name:/Quantity explorer/}).click();
    const explore='#sd-explore',select=k=>loc(explore+' [name='+k+']');
    const target=await select('object').locator('option').filter({hasText:'Navigation MEO'}).first().getAttribute('value');
    await select('object').selectOption(target);
    for(const [field,name] of [['navigationYaw','Commanded navigation yaw'],['navigationTurn','Turn mode'],['navigationYaw:beta','Solar beta'],['navigationYaw:correction','Yaw correction'],['busAngularVelocity:z','Bus Z rate'],['solarAberration','Solar sight correction'],['solarLightTime','Solar light time']]){
      if(field==='solarAberration'){
        const craft=await select('object').locator('option').filter({hasText:'Limb survey'}).first().getAttribute('value');
        await select('object').selectOption(craft);
      }
      const stem=field.replace(':','-');
      await select('field').selectOption('field:'+field);
      const setY=loc(explore).getByRole('button',{name:'Set Y',exact:true});
      await loc(explore+' .qe-source').evaluate(node=>{node.scrollTop=node.scrollHeight;});
      assert.ok(await setY.evaluate(n=>{
        const box=n.getBoundingClientRect();
        return n.contains(document.elementFromPoint(box.left+8,box.top+8))&&n.closest('.sd-body').scrollTop===0;
      }),'Axis action must remain visible while browsing fields');
      await button(explore,'Set Y');
      await select('kind').selectOption('line');
      await select('name').fill(name);
      await button(explore,'Run');
      await loc(explore+' .qe-preview svg').waitFor();
      assert.ok(await loc(explore+' .qe-preview svg').evaluate(n=>{
        const box=n.getBoundingClientRect(),pane=n.closest('.qe-content').getBoundingClientRect();
        return box.top>=pane.top-1&&box.bottom<=pane.bottom+1;
      }),'Both axes should be visible immediately after Run');
      await page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT??'.',stem+'.jpg'),quality:92});
      await button(explore,'Export…');
      await loc('#studio-export [name=format]').selectOption('json');
      const [file]=await Promise.all([page.waitForEvent('download'),loc('#se-download').click()]);
      await file.saveAs(join(process.env.ORBITAL_TEST_OUTPUT??'.',stem+'.json'));
      const {rows}=JSON.parse(await readFile(await file.path(),'utf8'));
      assert.equal(rows.length,721);
      const samples=rows.map(row=>Object.values(row)[1]);
      if(field==='solarAberration'){
        assert.ok(samples.every(v=>v>10&&v<30));
        assert.ok(Math.max(...samples)-Math.min(...samples)>3);
      }
      if(field==='solarLightTime')assert.ok(samples.every(v=>v>480&&v<510));
      if(field==='navigationTurn')assert.deepEqual([...new Set(samples)],[0,5]);
      if(field==='navigationYaw:beta')assert.ok(samples.every(v=>Number.isFinite(v)&&v>0&&v<2));
      if(field==='navigationYaw:correction')assert.ok(Math.max(...samples.map(Math.abs))>1);
      if(field==='busAngularVelocity:z')assert.ok(samples.some(v=>Math.abs(v+.19)<.002));
      console.log(field,rows.length,rows.at(-1));
      await loc('#se-close').click();
    }
    const metrics=await page.evaluate(async()=>{
      const lib=await import('/assets/satellite.mjs'),{busSolution,satelliteRecord}=await import('/astro.mjs');
      const {createVehicle}=await import('/vehicles.mjs');
      const epoch=Date.UTC(2026,0,1),result={};
      for(const [label,opts] of [['apparent',{solarReference:'apparent'}],['ideal',{}],['limited',{busRateDegS:2,busAcceleration:0.5,busStepSeconds:1}]]){
        const record=createVehicle({id:'3000000125',epoch,name:'Timing',kind:'ideal',perigeeKm:530,inclination:53,...opts,
          attitudeProgram:{version:1,rules:[{kind:'sunLimb',light:'sunlight',profileOffset:18},{kind:'spinNadir',spin:.25}]}},lib);
        const orbit=satelliteRecord(record,lib),n=7201,at=i=>busSolution(orbit,epoch+i*1000,lib);
        let valid=0;const begin=performance.now();
        for(let i=0;i<n;i++)if(at(i).realized.valid)valid++;
        const end=performance.now();
        for(let i=n-1;i>=n-500;i--)at(i);
        result[label]={samples:n,valid,elapsedMs:end-begin,last500ReverseMs:performance.now()-end};
      }
      return result;
    });
    for(const v of Object.values(metrics))assert.equal(v.valid,v.samples);
    await (await import('node:fs/promises')).writeFile(join(process.env.ORBITAL_TEST_OUTPUT??'.','benchmark.json'),JSON.stringify(metrics,null,2));
    console.log(metrics);assert.deepEqual(errors,[]);
  }catch(e){
    console.error(e,errors);
    await page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT??'.','failed.jpg'),timeout:4000}).catch(()=>{});
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}



