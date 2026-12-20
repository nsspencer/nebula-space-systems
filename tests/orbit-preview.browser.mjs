import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {startTrace} from './release-support.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(file=>file&&existsSync(file));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,finishTrace;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
  finishTrace=await startTrace(page);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',msg=>{if(msg.type()==='error'&&!msg.text().startsWith('Failed to load resource'))errors.push(msg.text().slice(0,300));});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test',latitude:40,longitude:-74}}}));
  const by=selector=>page.locator(selector);
  const button=(panel,name)=>by(panel).getByRole('button',{name,exact:true}).click();
  const shot=name=>page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache',''+name+'.jpg'),quality:91});
  page.setDefaultTimeout(12000);
  try{
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded',timeout:45000});
    await by('#st-create').waitFor({timeout:45000});
    for(const [field,v] of Object.entries({name:'Orbit design',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-16T00:00'}))
      await by('#st-create [name='+field+']').fill(v);
    await by('#st-create [type=submit]').click();
    async function rate(selector,n){
      await by(selector).selectOption('custom');
      await by('.playback-editor input').fill(String(n));
      await by('.playback-editor [type=submit]').click();
      assert.equal(await by(selector).inputValue(),String(n));
    }
    await rate('#st-rate',17.5);
    await by('#st-insert').click();
    await by('#st-vehicle').click();
    const ready=async()=>{await by('.orbit-draft[data-state=ready]').waitFor();await page.waitForTimeout(140);};
    const mode=name=>button('.op-header',name);
    const preset=async name=>{await button('#vehicle-presets',name);await ready();};
    const field=name=>by('#vehicle-form [name='+name+']');
    const slider=by('.orbit-draft input');
    const canvas=by('.op-space canvas'),map=by('.op-map canvas');
    const pixels=canvas=>canvas.evaluate(c=>c.toDataURL());
    await ready();await page.waitForTimeout(420);await shot('both');
    const initial=await pixels(canvas),ground=await pixels(map);
    await field('inclination').fill('80');await ready();
    assert.ok(initial!==await pixels(canvas)&&ground!==await pixels(map));
    await field('perigeeKm').fill('');
    await by('.orbit-draft[data-state=invalid]').waitFor();
    await field('perigeeKm').fill('850');await ready();
    await slider.fill('2500');await page.waitForTimeout(130);
    assert.match(await by('.op-readout b').innerText(),/°N/);
    await mode('3D');assert.ok(!await map.isVisible());
    const box=await canvas.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+70,y+100,{steps:4});await page.mouse.up();
    await page.mouse.wheel(0,-50);await shot('rotated');
    await by('.op-reset').click();await preset('High ellipse');await shot('ellipse');
    await mode('2D');assert.ok(!await canvas.isVisible());
    await preset('Polar');await shot('polar');
    await mode('Both');await preset('Geosynchronous');await shot('geo');
    await by('.op-play').click();await page.waitForTimeout(400);await by('.op-play').click();
    assert.notEqual(await slider.inputValue(),'2500');
    await preset('Low Earth');await field('sourceType').selectOption('cartesian');await ready();
    await field('frame').selectOption('ECEF');await ready();
    await field('propagator').selectOption('j2');await ready();
    await page.setViewportSize({width:390,height:844});await by('#mission').evaluate(n=>n.scrollTop=0);
    await page.waitForTimeout(250);await shot('phone');
    assert.ok(await by('#mission').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await page.setViewportSize({width:1366,height:768});
    await by('#vehicle-cancel').click();await by('#mission').waitFor({state:'hidden'});
    assert.equal(await by('#st-edit-vehicle').count(),0);
    await by('#st-insert').click();await by('#st-vehicle').click();await ready();
    await rate('.op-rate',7.25);
    await field('attitude').selectOption('ecf');
    await by('#vehicle-form summary').filter({hasText:'Spacecraft slew limits'}).click();
    await field('busRateDegS').fill('0.65');await field('busAcceleration').fill('0.1');
    await field('busStepSeconds').fill('0.5');
    await field('launch').selectOption('illustrative');await ready();
    await by('#vehicle-north').click();await ready();
    assert.equal(await field('epoch').inputValue(),await field('insertion').inputValue());
    const phases=by('.op-phases select'),stats=by('.op-phases span');
    await phases.selectOption('0');
    await slider.fill('4000');await page.waitForTimeout(170);
    assert.match(await by('.op-readout span').innerText(),/Illustrative/);
    await shot('launch');
    await by('[data-sequence]').check();
    await by('#vehicle-sequence [data-example]').click();await ready();
    await phases.selectOption('all');await page.waitForTimeout(150);
    assert.match(await stats.innerText(),/184.60/);
    const transfer=await pixels(map);
    await by('.sequence-detail').getByLabel('Opposite apsis altitude · km').fill('1450');
    await ready();assert.ok(transfer!==await pixels(map));
    assert.doesNotMatch(await stats.innerText(),/184.60/);
    await by('#vehicle-sequence [data-new]').selectOption('finite');
    await by('#vehicle-sequence [data-add]').click();await ready();
    assert.equal(await phases.locator('option').count(),7);
    await phases.selectOption('4');await slider.fill('4500');await page.waitForTimeout(150);
    await shot('burn');
    await phases.selectOption('all');await slider.fill('2800');await page.waitForTimeout(150);
    await shot('mission');
    await by('#vehicle-add').click();await by('#st-edit-vehicle').click();await ready();
    assert.equal(await field('attitude').inputValue(),'ecf');
    assert.equal(await field('busRateDegS').inputValue(),'0.65');
    assert.equal(await field('busAcceleration').inputValue(),'0.1');
    assert.equal(await phases.locator('option').count(),7);
    await by('#vehicle-cancel').click();
    await by('#st-insert').click();await by('#st-vehicle').click();await ready();
    await preset('MEO');await by('#vehicle-add').click();await by('#st-edit-vehicle').click();await ready();
    assert.equal(await field('perigeeKm').inputValue(),'20200');
    await by('#vehicle-cancel').click();
    assert.deepEqual(errors,[]);
    console.log('Live preview, views, scrubbing, presets, Cartesian, mobile, cancel and re-edit passed.');
  }catch(error){
    console.error(errors,(await by('body').innerText({timeout:3000}).catch(()=>'')).slice(-850));
    await shot('failure').catch(()=>{});throw error;
  }
}catch(e){await finishTrace?.(e);throw e;}
finally{await finishTrace?.();await browser?.close();await app.close();}
