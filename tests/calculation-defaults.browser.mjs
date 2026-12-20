import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(path=>path&&existsSync(path));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1400,height:930}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(15000);
  const loc=s=>page.locator(s);
  const click=(scope,name)=>loc(scope).getByRole('button',{name,exact:true}).click();
  const pref='#sd-properties';
  const prop=name=>loc(pref+' [name='+name+']');
  const menu=async name=>{
    await loc('[data-menu="Analysis"]').click();
    await loc('.sd-popup').getByRole('menuitem',{name}).click();
  };
  async function open(){
    await loc('.sd-root button').click({button:'right'});
    await loc('.sd-popup').getByRole('menuitem',{name:/Scenario properties/}).click();
    await click(pref,'Calculation defaults');
  }
  async function apply(){
    await click(pref,'OK');await loc(pref).waitFor({state:'detached'});
  }
  async function timing(scope,step,event){
    assert.equal(+await loc(scope+' [name=cadence]').inputValue(),step);
    assert.equal(+await loc(scope+' [name=eventStep]').inputValue(),event);
  }
  try{
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('#st-plot .st-traces canvas',{timeout:45000});
    await open();
    await click(pref,'Time');
    const times=()=>Promise.all(['epoch','start','end'].map(async k=>Date.parse(await prop(k).inputValue()+'Z')));
    const originals=await times();
    await prop('epoch').fill('1978-12-15T12:00');
    await prop('timeScale').selectOption('GPS');
    assert.equal(await prop('timeScale').inputValue(),'UTC');
    assert.equal(await prop('epoch').inputValue(),'1978-12-15T12:00');
    await click(pref,'Reset page');
    for(const [scale,offset] of Object.entries({GPS:18000,TAI:37000,UTC:0,TT:69184})){
      await prop('timeScale').selectOption(scale);
      assert.deepEqual(await times(),originals.map(t=>t+offset));
    }
    const updated=originals[0]+123;
    await prop('epoch').fill(new Date(updated+69184).toISOString().slice(0,-1));
    await prop('timeScale').selectOption('UTC');
    assert.deepEqual(await times(),[updated,originals[1],originals[2]]);
    await prop('timeScale').selectOption('TT');
    await page.screenshot({path:'.orbital-cache/scenario-clock.jpg'});
    await click(pref,'Calculation defaults');
    await loc(pref+' .sd-page:visible p').filter({hasText:'TT = '+new Date(updated).toISOString().slice(0,-1)+' UTC'}).waitFor();
    assert.equal(await prop('environmentId').inputValue(),'');
    await prop('stepSeconds').fill('61.5');
    await prop('boundaryTolerance').fill('0.025');
    await prop('eventStep').fill('4.5');
    await prop('inputFrame').selectOption('GCRF');
    await loc(pref+' summary').filter({hasText:'Review Earth orientation'}).click();
    await loc(pref+' .sd-summary').filter({hasText:'Nominal GMST'}).waitFor();
    await page.screenshot({path:'.orbital-cache/calculation-defaults.jpg'});
    await apply();
    await loc('#st-insert').click();await loc('#st-vehicle').click();
    await loc('#mission [name=sourceType]').selectOption('cartesian');
    assert.equal(await loc('#mission [name=frame]').inputValue(),'GCRF');
    await loc('#vehicle-cancel').click();
    await loc('[data-key="sat:3000000010"]').click();
    await loc('#sd-open-access').click();
    await loc('#sd-access [name=name]').fill('Sampled passes');
    await click('#sd-access','Compute & pin');
    await loc('#sd-access .sd-summary').filter({hasText:'Search 4.5 s'}).waitFor();
    await loc('.sd-lane [title*="Event search 4.5 s"]').waitFor();
    await click('#sd-access','Reports & Graphs…');
    await timing('#sd-reports',61.5,4.5);
    await loc('#sd-reports [data-field="field:range"]').click();
    await click('#sd-reports','+ Column');
    await loc('#sd-reports [name=cadence]').fill('12');
    await loc('#sd-reports [name=eventStep]').fill('3');
    await loc('#sd-reports [name=title]').fill('Explicit timing');
    await click('#sd-reports','Generate graph');
    await loc('.sd-docstatus').filter({hasText:/Sample 12 s.*Search 3 s/}).waitFor();
    await open();
    assert.equal(await prop('timeScale').inputValue(),'TT');
    assert.equal(+await prop('boundaryTolerance').inputValue(),.025);
    assert.deepEqual(await times(),[updated,originals[1],originals[2]].map(t=>t+69184));
    await prop('eventStep').fill('8');
    await apply();
    await loc('.sd-lane [title*="Event search 8 s"]').waitFor();
    await menu(/Workbench/);
    await timing('#sd-workbench',61.5,8);
    await page.keyboard.press('Escape');
    await loc('#st-list [data-key]').filter({hasText:'Explicit timing'}).click();
    await menu(/Reports & Graphs/);
    await timing('#sd-reports',12,3);
    await loc('#sd-reports summary').filter({hasText:'Period, sampling'}).click();
    await click('#sd-reports','Use scenario timing');
    await timing('#sd-reports',61.5,8);
    assert.deepEqual(errors,[]);
    console.log('Scenario defaults, Earth orientation, Cartesian frame, Access, timeline changes and report timing overrides passed.');
  }catch(e){
    await page.screenshot({path:'.orbital-cache/calculation-defaults-error.jpg'});
    console.error(errors,await loc('#st-status').textContent());
    throw e;
  }
}finally{await browser?.close();await app.close();}
