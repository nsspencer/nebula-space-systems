// Drive a short measured attitude arc through Studio's real 3D overlay and timeline.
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
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await loc('#st-plot .st-traces canvas').first().waitFor({timeout:45000});

    await loc('#st-list [data-key="sat:3000000010"]').first().click();
    await loc('[data-menu="Insert"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name:/Insert child/}).click();
    await loc('#sd-insert [name=class]').selectOption('sensor');
    await button('#sd-insert','Continue…');
    const field=k=>loc('#sd-device [name="'+k+'"]');
    await field('name').fill('Polar camera');
    await field('target').selectOption('point:atlantic');
    await field('law').selectOption('nadir');
    await loc('#sd-device summary').filter({hasText:'Mount and tracking'}).click();
    await field('rateDegS').fill('0.2');
    await field('acceleration').fill('0.04');
    await field('limitFrame').selectOption('body');
    await loc('#sd-attitude summary').click();
    await field('bodyMode').selectOption('playback');
    await field('attitudeObjectId').fill('2026-999A');
    await field('attitudeCsv').fill('seconds,qx,qy,qz,qw\n0,0,0,0,1\n5,0,0,0.7071067811865476,0.7071067811865476');
    const [file]=await Promise.all([page.waitForEvent('download'),button('#sd-attitude','Export AEM')]);
    if(process.env.ORBITAL_TEST_OUTPUT)await file.saveAs(join(process.env.ORBITAL_TEST_OUTPUT,'arc.aem'));
    const text=await readFile(await file.path(),'utf8');
    assert.ok(text.includes('OBJECT_ID = 2026-999A'));
    assert.ok(file.suggestedFilename().includes(text.match(/COMMENT Nebula Space Systems revision (\w+)/)[1]));
    await loc('#sd-attitude input[type=file]').setInputFiles({name:'arc.aem',mimeType:'text/plain',buffer:Buffer.from(text)});
    await loc('#sd-attitude p').filter({hasText:/Imported TEME/}).waitFor();
    await field('body-settleSeconds').fill('600');
    const csv='seconds,qx,qy,qz,qw,hinge_deg\n120,0,0,0,1,0\n1800,0,0,0,1,30';
    await loc('#sd-attitude input[type=file]').setInputFiles({name:'arc.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
    await loc('#sd-attitude p').filter({hasText:/2 samples/}).waitFor();
    await button('#sd-device','Insert device');
    await loc('#sd-pointing-time').click();
    const status=loc('.sd-attitude-status');
    await status.filter({hasText:'No attitude data'}).waitFor();
    const phase=k=>loc('.sd-lane').filter({hasText:'Polar camera · '+k}).locator('.sd-range button').first();
    await phase('Settling').click();
    await status.filter({hasText:'Settling'}).waitFor();
    await phase('Ready').click();
    await status.filter({hasText:'Ready'}).waitFor();
    assert.match(await status.textContent(),/hinge 10.7°/);
    await loc('#st-inspect').getByRole('button',{name:'Device properties…'}).click();
    assert.equal(await field('bodyMode').inputValue(),'playback');
    assert.equal(await field('attitudeCsv').inputValue(),csv);
    assert.equal(await field('rateDegS').inputValue(),'0.2');
    assert.equal(await field('acceleration').inputValue(),'0.04');
    assert.deepEqual(errors,[]);
    console.log('Loaded a measured attitude, checked missing arc, settling, ready, articulation on the globe and restored editor inputs.');
  }catch(e){
    console.error(errors,await page.evaluate(()=>document.body.innerText.slice(-1350)));
    throw e;
  }
}finally{
  await browser?.close();
  await app.close();
}
