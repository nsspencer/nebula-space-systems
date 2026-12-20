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
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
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
    const cases=[['Low Earth','Imager','align'],['Geosynchronous','Relay','fixed'],['High ellipse','Spinner','spin']];
    for(const [preset,name,kind] of cases){
      await loc('#st-insert').click();
      await loc('#st-vehicle').click();
      await button('#vehicle-presets',preset);
      await loc('#vehicle-form [name=vehicleName]').fill(name);
      await loc('.orbit-draft[data-state=ready]').waitFor();
      await loc('#vehicle-add').click();
      await loc('#st-list [data-key^="sat:"]').filter({hasText:name}).first().dblclick();
      const prop='#sd-properties',field=k=>loc(prop+' [name="'+k+'"]');
      await button(prop,'Pointing program');
      await button(prop,'Add pointing rule');
      await field('program_kind').selectOption(kind);
      if(kind==='align'){
        await field('program_align').selectOption('nadir');
        await field('program_constrain').selectOption('velocity');
      }else if(kind==='fixed')await field('program_frame').selectOption('LVLH');
      else{
        await field('program_spin').fill('3');
        await field('program_cone').fill('25');
        await field('program_precession').fill('0.1');
      }
      await button(prop,'OK');
      await loc(prop).waitFor({state:'hidden'});
      await loc('#st-list [data-key^="sat:"]').filter({hasText:name}).first().dblclick();
      await button(prop,'Attitude history');
      await field('arcStep').fill('5');
      const [download]=await Promise.all([page.waitForEvent('download'),button(prop,'Export history')]);
      const data=await readFile(await download.path(),'utf8');
      const lines=data.trim().split('\n').slice(1);
      assert.equal(lines.length,4321);
      for(const line of lines)assert.ok(Math.abs(Math.hypot(...line.split(',').slice(1).map(Number))-1)<1e-10);
      await download.saveAs(join(process.env.ORBITAL_TEST_OUTPUT??'.',name+'.csv'));
      await button(prop,'Cancel');
      await loc(prop).waitFor({state:'hidden'});
      console.log(name,lines.length,'unit quaternions');
    }
    const metrics=await page.evaluate(async()=>{
      const lib=await import('/assets/satellite.mjs'),{busSolution,satelliteRecord}=await import('/astro.mjs');
      const {createVehicle}=await import('/vehicles.mjs');
      const epoch=Date.UTC(2026,0,1),result={};
      for(const [label,opts] of [['ideal',{}],['limited',{busRateDegS:2,busAcceleration:0.5,busStepSeconds:1}]]){
        const record=createVehicle({id:'3000000125',epoch,name:'Timing',kind:'ideal',perigeeKm:530,inclination:53,...opts,
          attitudeProgram:{version:1,rules:[{kind:'solar',light:'sunlight'},{kind:'lvlh'}]}},lib);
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
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1350)));
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}


