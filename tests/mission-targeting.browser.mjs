import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {startTrace} from './release-support.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,finishTrace;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1440,height:1030},reducedMotion:'reduce'});
  finishTrace=await startTrace(page);
  page.setDefaultTimeout(14000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test',latitude:10,longitude:22}}}));
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  const l=s=>page.locator(s),click=s=>l(s).click();
  const box=l('#vehicle-sequence'),action=name=>box.getByRole('button',{name,exact:true}).click();
  try{
    await l('#orbit-view[data-phase="orbit"]').waitFor({timeout:45000});
    await click('#st-create [type=submit]');await click('#st-insert');await click('#st-vehicle');
    await l('#mission [name=vehicleName]').fill('Linden');
    await l('#mission [name=propagator]').selectOption('advanced');
    await l('#mission [name=force-gravity]').selectOption('8');
    await box.locator('[data-sequence]').check();
    await action('+ Add segment');
    await box.locator('[data-stop]').selectOption('custom');
    await box.getByLabel('Expression 1').fill('t');
    await box.locator('[data-target]').fill('65');
    await action('+ Stop');
    await box.locator('[data-target]').last().fill('60');
    await action('+ Add segment');
    await box.getByLabel('Duration · s').fill('80');
    await action('+ Repeat block');
    await action('+ Repeat block');
    await box.locator('.repeat-block [data-first]').last().selectOption({index:0});
    await action('Run sequence');
    assert.equal(await box.locator('.sequence-results button').count(),6);
    assert.equal(await box.locator('.sequence-results button').filter({hasText:'Stop 2'}).count(),2);
    await action('Set goals…');
    const maximum=box.locator('.target-control').first().getByLabel('Maximum');
    await maximum.fill('600');
    const goals=box.locator('.target-goal');
    for(const [i,value] of ['650','55','3'].entries())await goals.nth(i).getByLabel('Target',{exact:true}).fill(value);
    await action('Solve goals');
    await box.locator('.target-summary').filter({hasText:'Outside tolerance'}).waitFor();
    assert.equal(await box.getByRole('button',{name:'Apply solution'}).isDisabled(),true);
    assert.equal(await l('#mission [name=perigeeKm]').inputValue(),'550');
    await maximum.fill('1000');await action('Solve goals');
    await box.locator('.target-summary').filter({hasText:'All goals within tolerance'}).waitFor();
    assert.equal(await box.locator('[data-met=true]').count(),3);
    const [exported]=await Promise.all([page.waitForEvent('download'),action('Export correction')]);
    const correction=JSON.parse(await readFile(await exported.path(),'utf8'));
    assert.ok(correction.history.length>=2&&correction.success);
    await action('Apply solution');
    assert.ok(+await l('#mission [name=perigeeKm]').inputValue()>640);
    await click('#vehicle-add');
    const sat=l('#st-list [data-key^="sat:"]').filter({hasText:'Linden'}).first();
    await sat.dblclick();
    await l('#sd-properties').getByRole('button',{name:'Mission sequence'}).click();
    await l('#sd-properties').getByRole('button',{name:'Edit sequence…'}).click();
    await action('Edit goals…');
    assert.equal(await maximum.inputValue(),'1000');
    await action('Solve goals');
    await box.locator('.target-summary').filter({hasText:'All goals within tolerance. 0 iterations'}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('Nested blocks, first of two stops, bounded infeasibility, correction export, apply, reopen and replay passed',correction.residuals);
  }catch(err){
    console.error(errors,await page.locator('body').innerText({timeout:3000}).then(t=>t.slice(-2200)).catch(()=>''));throw err;
  }
}catch(e){await finishTrace?.(e);throw e;}
finally{await finishTrace?.();await browser?.close();await app.close();}
