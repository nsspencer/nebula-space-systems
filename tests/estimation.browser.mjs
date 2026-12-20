import assert from 'node:assert/strict';
import {inspectStudy} from './open-study-check.mjs';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import * as library from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {satelliteRecord,stateAt} from '../public/astro.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1350,height:880}});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
  await page.locator('[data-key="sat:3000000010"]').click();
  await page.locator('[data-menu="Analysis"]').click();
  await page.getByRole('menuitem',{name:/Orbit comparison/}).click();
  const w=page.locator('#sd-estimation'),btn=name=>w.getByRole('button',{name,exact:true});
  const prop=name=>w.locator('[name='+name+']');
  const archive=async(name,action)=>{
    const [event]=await Promise.all([page.waitForEvent('download'),btn(name).click()]);
    const {run}=JSON.parse(await readFile(await event.path(),'utf8'));
    assert.equal(run.settings.action,action);
    assert.equal(run.state,'frozen');
    assert.ok(event.suggestedFilename().includes(run.revision));
    return JSON.parse(run.inputs);
  };
  try{
    await btn('Compare orbits').click();
    await w.locator('canvas').waitFor();
    const start=Date.UTC(2026,11,15),end=start+7200000,utc=t=>new Date(t).toISOString();
    const sat=satelliteRecord(createVehicle({name:'External',kind:'ideal',epoch:start,perigeeKm:650.05,inclination:50,raan:30},library),library);
    const lines=['CCSDS_OEM_VERS = 2.0','META_START','OBJECT_NAME = Test orbit','CENTER_NAME = EARTH','REF_FRAME = TEME',
      'TIME_SYSTEM = UTC','START_TIME = '+utc(start),'STOP_TIME = '+utc(end),'META_STOP'];
    for(let t=start;t<=end;t+=120000){
      const {position:p,velocity:v}=stateAt(sat,t,library);
      lines.push([utc(t),p.x,p.y,p.z,v.x,v.y,v.z].join(' '));
    }
    const upload=(name,data)=>w.locator('[type=file]').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(data)});
    await upload('test.oem',lines.join('\n'));
    await btn('Insert reference orbit').waitFor();
    await prop('state').check();
    await btn('Estimate & compare').click();
    await inspectStudy(w,'residuals/solution0');
    await w.locator('canvas').waitFor();
    const summary=await w.locator('.sd-summary').first().innerText();
    console.log(summary);
    assert.match(summary,/Held-out prediction/);
    assert.ok(Number(summary.trim().split('→').at(-1).split(' ')[1])<.01);
    await prop('residual').selectOption('sigma');
    await page.screenshot({path:'.orbital-cache/estimation.jpg'});
    await btn('Add residual fields').click();
    await page.locator('#st-list [data-key^="data-"]').first().waitFor();
    await btn('Insert estimated orbit').click();
    await page.locator('#st-list').getByText('Aurora 01 · estimate',{exact:false}).first().waitFor();
    await btn('Insert reference orbit').click();
    await page.locator('#st-list').getByText('Test orbit · OEM',{exact:false}).first().waitFor();
    const aem=['CCSDS_AEM_VERS = 2.0','META_START','OBJECT_NAME = Attitude','REF_FRAME_A = TEME','REF_FRAME_B = SC_BODY_1',
      'TIME_SYSTEM = UTC','START_TIME = '+utc(start),'STOP_TIME = '+utc(end),'ATTITUDE_TYPE = QUATERNION','META_STOP',
      'DATA_START',utc(start)+' 0 0 0 1',utc(end)+' 0 0 1 0','DATA_STOP'];
    await upload('attitude.aem',aem.join('\n'));
    await btn('Preview attitude').waitFor();
    await prop('cadence').selectOption('step');
    await btn('Preview attitude').click();
    await btn('Add boresight fields').waitFor();
    assert.ok((await archive('Export attitude JSON','attitude')).arc.fileIdentity.sha256);
    await page.setViewportSize({width:390,height:850});
    await page.screenshot({path:'.orbital-cache/estimation-mobile.jpg'});
    assert.ok(await w.locator('.sd-body').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await btn('Add boresight fields').click();
    await page.locator('#st-list').getByText('Attitude +Z',{exact:false}).first().waitFor({state:'attached'});
    await page.setViewportSize({width:1350,height:880});
    await page.locator('[data-menu="File"]').click();
    await page.getByRole('menuitem',{name:/New \/ Open/}).click();
    const picker=page.waitForEvent('filechooser');
    await page.getByText('Import scenario JSON…',{exact:true}).click();
    await (await picker).setFiles('output/Orbit-forecast/Scenarios/G03-2024-03-10.json');
    await page.locator('#st-scenario').getByText('G03-2024-03-10',{exact:true}).waitFor();
    await page.locator('[data-menu="Analysis"]').click();
    await page.getByRole('menuitem',{name:/Orbit comparison/}).click();
    await w.locator('[type=file]').setInputFiles('output/Orbit-forecast/References/truth-gnss.json');
    await btn('Insert reference orbit').waitFor();
    await btn('Compare orbits').click();
    await btn('Day 7').click();
    assert.equal((await archive('Export result JSON','compare')).arc.fileIdentity.name,'truth-gnss.json');
    assert.match(await w.innerText(),/Original 23\.36\d m/);
    await page.screenshot({path:'.orbital-cache/estimation-real.jpg'});
    await btn('Forecast replay').click();
    const folder='output/Orbit-forecast/';
    await prop('scenarios').setInputFiles(['G03-2024-03-10','G03-2024-03-10-fit','SWA-2024-03-10'].map(s=>folder+'Scenarios/'+s+'.json'));
    await prop('references').setInputFiles(['truth-gnss','truth-slr','realized-weather'].map(s=>folder+'References/'+s+'.json'));
    await btn('Replay forecasts').click();
    await btn('Export replay CSV').waitFor({timeout:60000});
    assert.equal((await archive('Export replay JSON','replay')).scenarios.length,3);
    assert.equal(await w.locator('tbody tr').count(),2);
    assert.match(await w.innerText(),/2 forecasts · 6 checkpoints/);
    assert.match(await w.innerText(),/No reference named SWA/);
    assert.match(await w.innerText(),/realized-weather.json/);
    const event=page.waitForEvent('download');
    await btn('Export replay CSV').click();
    const csv=await readFile(await (await event).path(),'utf8');
    assert.match(csv,/day7_error_m/);
    assert.match(csv,/23\.366/);
    assert.match(csv,/44\.535/);
    await page.screenshot({path:'.orbital-cache/estimation-replay.jpg'});
    await btn('Single orbit').click();
    await btn('Compare orbits').waitFor();
    assert.deepEqual(errors,[]);
    console.log('Reference, state fit, covariance, scenario insertion, RTN, attitude, ESA G03 and batch forecast replay passed.');
  }catch(e){
    console.error(errors,await w.innerText({timeout:3000}).catch(()=>''));await page.screenshot({path:'.orbital-cache/estimation-error.jpg'});throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}
