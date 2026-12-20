// Mounted GNSS configuration, preview, validation and scenario round trip.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.type()==='error'&&!e.text().startsWith('Failed to load resource'))errors.push(e.text().slice(0,500));});
  await page.route('**/api/updates',route=>route.fulfill({status:204}));
  await page.route('**/api/catalog',route=>route.fulfill({json:{
    elements:[['25544','ISS (TEST)',Date.now(),15.5,.0001,51.6,50,0,70,0,0,0]],
    objects:{},owners:{},sources:[],offline:true,version:1
  }}));
  await page.route('**/api/config',route=>route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  page.setDefaultTimeout(18000);
  const path='.orbital-cache/pnt/mount';await mkdir(path,{recursive:true});
  const shot=name=>page.screenshot({path:join(path,name+'.jpg'),quality:94});
  const panel=page.locator('#sd-pnt'),field=k=>panel.locator('[name="'+k+'"]');
  const press=name=>panel.getByRole('button',{name,exact:true}).click();
  const tab=name=>panel.locator('[data-tab="'+name+'"]').click();
  const layout=name=>panel.locator('[data-layout="'+name+'"]').click();
  const section=name=>panel.locator('details[data-section="'+name+'"] summary').click();
  const upload=(k,text)=>field(k+'File').setInputFiles({name:k+'.csv',mimeType:'text/csv',buffer:Buffer.from(text)});
  const verifyWidth=async()=>assert.ok(await panel.locator('.sd-body').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  try{
    await page.goto(app.url+'/?studio=meridian',{waitUntil:'domcontentloaded'});
    await tab('antennas');
    assert.equal(await field('hardware_mode').inputValue(),'mounted');
    assert.equal(await field('antenna_mountM_2').inputValue(),'0.16');
    await shot('zenith');await verifyWidth();
    await layout('side');assert.equal(await field('pattern_mountOffDeg').inputValue(),'90');
    await press('Undo layout');assert.equal(await field('pattern_mountOffDeg').inputValue(),'0');
    await layout('diversity');await shot('diversity');
    assert.equal(await field('antenna_index').locator('option').count(),6);
    await field('antenna_mountM_2').fill('0');
    const blockage=panel.getByText(/inside a structural box/);
    assert.ok(await blockage.isVisible());
    await field('antenna_mountM_2').fill('0.16');assert.ok(await blockage.isHidden());
    await field('antenna_index').selectOption('1');
    assert.equal(await field('pattern_mountOffDeg').inputValue(),'180');
    await field('antenna_enabled').uncheck();await press('Duplicate');
    assert.equal(await field('antenna_index').locator('option').count(),7);
    await press('Remove');await press('Confirm');await press('XZ');
    await field('antenna_index').selectOption('0');
    await field('antenna_name').fill('Upper deck');
    await field('antenna_pcoM_2').fill('0.012');
    await field('calibration').selectOption('mount');
    await field('pose_mode').selectOption('tumble');await field('pose_rateYDegS').fill('0.625');
    await field('pose_mode').selectOption('file');
    await upload('pose_csv','seconds,qx,qy,qz,qw\n0,0,0,0,1\n14400,0,0,0,1');
    await panel.getByText('2 rows',{exact:true}).waitFor();
    await shot('attitude');await section('pose');
    await section('pattern');await field('pattern_model').selectOption('array');
    await field('pattern_columns').fill('3');await field('pattern_model').selectOption('measured');
    const original=await field('pattern_samples').inputValue();
    await upload('pattern_samples','1575.42,0,0,5\n1575.42,0,90,-10');
    await panel.locator('.sd-notice.sd-warning').filter({hasText:/off-axis samples/}).waitFor();
    assert.equal(await field('pattern_samples').inputValue(),original);
    await upload('pattern_samples','MHz,az,off,dBi\n1575.42,0,0,5\n1575.42,0,90,-10\n1575.42,0,180,-29');
    await panel.getByText('3 rows',{exact:true}).waitFor();
    await panel.locator('.pnt-mount-chart svg').scrollIntoViewIfNeeded();await shot('pattern');
    await section('masks');await field('antenna_mask').fill('0,-20\n180,5');
    await field('antenna_pcvMm').fill('0,1\n180,3');await field('antenna_codeBiasMm').fill('0,0\n180,4');
    await field('pattern_shadows').fill('350,10,70,90,5');
    await section('receiver');await field('hardware_acquireS').fill('10');
    await field('hardware_outages').fill('33,65\n300,306');
    await section('structure');await field('hardware_boxes').fill('1,0,0,-1,1,1');
    await press('Run study');await panel.locator('.sd-notice.sd-warning').filter({hasText:/body boxes/i}).waitFor();
    await field('hardware_boxes').fill('-0.1,-0.1,-0.15,0.1,0.1,0.15');
    await section('transmitter');await field('hardware_txLimitDeg').fill('45');
    await tab('study');await tab('antennas');
    await field('hardware_mode').selectOption('geometry');assert.ok(await field('pose_mode').isDisabled());
    await field('hardware_mode').selectOption('mounted');await press('Run study');
    await panel.locator('.pnt-report').waitFor();
    await tab('antennas');await press('Apply to scenario');await panel.waitFor({state:'detached'});
    await page.locator('#sd-pnt-open').click();await tab('antennas');
    assert.equal(await field('antenna_index').locator('option').count(),6);
    assert.equal(await field('antenna_name').inputValue(),'Upper deck');
    assert.equal(await field('antenna_pcoM_2').inputValue(),'0.012');
    assert.equal(await field('calibration').inputValue(),'mount');
    assert.equal(await field('pose_mode').inputValue(),'file');
    await section('pose');assert.match(await field('pose_csv').inputValue(),/14400,0,0,0,1/);
    await section('pose');await section('masks');assert.equal(await field('antenna_pcvMm').inputValue(),'0,1\n180,3');
    await section('pattern');assert.match(await field('pattern_samples').inputValue(),/180,-29/);
    await section('receiver');assert.equal(await field('hardware_outages').inputValue(),'33,65\n300,306');
    await verifyWidth();await page.setViewportSize({width:390,height:844});
    await tab('study');await tab('antennas');await shot('mobile');await verifyWidth();
    // Import an independent pattern from a Studio antenna with a different mount.
    await page.setViewportSize({width:1366,height:768});
    await press('Apply to scenario');await panel.waitFor({state:'detached'});
    await page.locator('[data-menu=Insert]').click();
    await page.locator('.sd-popup').getByRole('menuitem',{name:/RF antenna/}).click();
    const rf=page.locator('#sd-antenna');
    await rf.locator('[name=name]').fill('Meridian feed');
    await rf.locator('[name=model]').selectOption('helical');
    await rf.locator('[name=turns]').fill('11');
    await rf.getByRole('button',{name:'Insert antenna',exact:true}).click();
    await rf.waitFor({state:'detached'});
    await page.locator('#st-list [data-key="sat:3000000221"]').first().click();
    await page.locator('#sd-pnt-open').click();await tab('antennas');
    await field('antenna_index').selectOption('2');await section('pattern');
    await press('Copy pattern');
    assert.equal(await field('pattern_model').inputValue(),'helical');
    assert.equal(await field('pattern_turns').inputValue(),'11');
    assert.equal(await field('pattern_mountOffDeg').inputValue(),'90');
    assert.equal(await field('antenna_mountM_0').inputValue(),'0.16');
    await shot('studio-pattern');
    assert.deepEqual(errors,[]);console.log('Mounted PNT editor browser checks passed.');
  }catch(e){await shot('error');console.log(errors,await page.locator('#st-status,#sd-pnt .sd-notice').allInnerTexts());throw e;}
}finally{await browser?.close();await app.close();}
