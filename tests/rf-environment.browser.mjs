// Verify the weighted aperture, imported complex gain and environment controls in offline Studio.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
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
  const page=await browser.newPage({viewport:{width:1500,height:940},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',entry=>{if(/shader error|shader failed|WebGLProgram: Shader Error/i.test(entry.text()))errors.push(entry.text());});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],version:1,offline:true}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:38,longitude:-77}}}));
  const l=s=>page.locator(s);
  const button=(s,name)=>l(s).getByRole('button',{name,exact:true}).click();
  const field=n=>l('#sd-antenna [name="'+n+'"]');
  const mobile=()=>page.setViewportSize({width:390,height:844});
  const desktop=()=>page.setViewportSize({width:1500,height:940});
  const fits=async host=>{
    const overflows=await l(host).evaluate(root=>{
      const box=root.getBoundingClientRect();
      return [root,...root.querySelectorAll('details,textarea,input,select,summary,button')].flatMap(e=>{
        const r=e.getBoundingClientRect(),style=getComputedStyle(e);
        if(!r.width||style.visibility==='hidden')return [];
        return r.right>Math.min(box.right,innerWidth)+2||r.left<Math.max(0,box.left)-2||
          (e===root||e.tagName==='DETAILS')&&e.scrollWidth>e.clientWidth+2?
          [e.tagName+' '+(e.name||e.id||e.className)+' at '+[Math.round(r.left),Math.round(r.right),e.scrollWidth,e.clientWidth].join('/')]:[];
      });
    });
    assert.deepEqual(overflows,[],host+' mobile overflow '+JSON.stringify(overflows));
  };
  const insert=async name=>{
    await l('[data-menu="Insert"]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  page.setDefaultTimeout(12000);
  try{
    await page.goto(app.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await l('#st-plot .st-traces canvas').first().waitFor({timeout:50000});
    const sat='sat:3000000010',site='point:atlantic';
    const expand=async(host,title)=>l(host+' summary').filter({hasText:title}).click();
    const hardware='#sd-rf-equipment',shared=key=>l(hardware+' [name="env-'+key+'"]');
    await insert(/RF equipment/);
    await button(hardware,'Insert component');
    await l(hardware+' [name=kind]').selectOption('rfEnvironment');
    await l(hardware+' [name=name]').fill('Column test');
    await mobile();
    await expand(hardware,'Path environment');
    for(const name of ['gas','cloud','scintillation','rain','brightness','ionosphere','terrain'])await shared(name).check();
    await shared('horizon-file').setInputFiles({name:'terrain.csv',mimeType:'text/csv',buffer:Buffer.from('az,mask\n0,3\n80,10\n260,9')});
    await shared('liquidWater').fill('0.125');
    await shared('provenance').fill('Lab site');
    await expand(hardware,'Optional path time series');
    await shared('history-file').setInputFiles({name:'column.csv',mimeType:'text/csv',buffer:Buffer.from('UTC,water,tec\n2026-12-15T00:00:00Z,0.2,10\n2026-12-15T01:00:00Z,0.4,15')});
    await l(hardware).getByText('2 rows loaded').waitFor();
    await fits(hardware);
    await l(hardware+' [name=rainRate]').fill('12');
    assert.match(await l(hardware+' .rf-env-source').innerText(),/zero/);
    await button(hardware,'Insert equipment');
    assert.ok(await l(hardware).isVisible());
    await l(hardware+' [name=rainRate]').fill('0');
    await button(hardware,'Set residual zenith loss to zero');
    assert.equal(await l(hardware+' [name=zenithDb]').inputValue(),'0');
    await button(hardware,'Insert equipment');
    await l(hardware).waitFor({state:'detached'});
    await desktop();
    await insert(/RF equipment/);
    await button(hardware,'Properties');
    await expand(hardware,'Path environment');
    assert.equal(await shared('rain').isChecked(),true);
    assert.equal(await shared('provenance').inputValue(),'Lab site');
    assert.equal(await shared('liquidWater').inputValue(),'0.125');
    assert.equal(await shared('horizon').inputValue(),'0,3\n80,10\n260,9');
    assert.match(await shared('history').inputValue(),/Z,0.4,15/);
    await button(hardware,'Cancel');
    if(!await l('#st-tree').isVisible())await l('#st-tree-toggle').click();
    await l('#st-list [data-key="'+sat+'"]').first().click();
    await insert(/RF antenna/);
    assert.equal(await field('parent').inputValue(),sat);
    await field('name').fill('Survey array');
    await field('model').selectOption('array');
    await mobile();
    await expand('#sd-antenna','Element weights');
    await field('weights').fill('0,0,0.5,45\n4,1,0,0');
    await field('couplingGain').fill('0.03');
    await field('couplingPhase').fill('45');
    await expand('#sd-antenna','Mount and pointing');
    await field('law').selectOption('track');
    await field('trackLimitDeg').fill('75');
    await field('mountHistory').fill('2026-12-15T00:00:00Z,0,3,20\n2026-12-15T01:00:00Z,12,7,32');
    await expand('#sd-antenna','Installed pattern');
    await field('shadows').fill('340,10,120,140,5');
    await field('antennaSource').fill('Test fixture');
    await fits('#sd-antenna');
    await button('#sd-antenna','Insert antenna');
    await desktop();
    await l('.rf-antenna-caption').filter({hasText:'Survey array'}).waitFor();
    if(!await l('#st-tree').isVisible())await l('#st-tree-toggle').click();
    await l('#st-list [data-key^=antenna-]').first().dblclick();
    assert.equal(await field('weights').inputValue(),'0,0,0.5,45\n4,1,0,0');
    assert.equal(await field('couplingGain').inputValue(),'0.03');
    assert.equal(await field('antennaSource').inputValue(),'Test fixture');
    assert.equal(await field('trackLimitDeg').inputValue(),'75');
    assert.match(await field('mountHistory').inputValue(),/Z,12,7,32/);
    await button('#sd-antenna','Cancel');
    await insert(/RF antenna/);
    await field('parent').selectOption(site);
    await field('name').fill('Test polar feed');
    await field('model').selectOption('measured');
    await field('patternFile').setInputFiles({name:'polar.csv',mimeType:'text/csv',buffer:Buffer.from('8200,0,0,3,0,0,1\n8200,0,90,0.3,0,0,0.1\n8200,0,180,0.03,0,0,0.01')});
    await l('#sd-antenna .rf-a-actions').filter({hasText:'10.00 dBi'}).waitFor();
    assert.ok(await field('polarization').isHidden());
    await button('#sd-antenna','Insert antenna');
    await l('.rf-antenna-caption').filter({hasText:'Test polar feed'}).waitFor();
    await insert(/RF link/);
    await l('#sd-chain [name=from]').selectOption(site);
    await l('#sd-chain [name=to]').selectOption(sat);
    await l('#chain-profile-0').click();
    const env=key=>l('#sd-downlink [name="env-'+key+'"]');
    await expand('#sd-downlink','Antennas and polarization');
    await l('#sd-downlink [name=rxAntennaId]').selectOption({label:'Survey array'});
    await l('#sd-downlink [name=txAntennaId]').selectOption({label:'Test polar feed'});
    await l('#sd-downlink [name=frequencyMHz]').fill('8200');
    await l('#sd-downlink [name=rxMHz]').fill('8200');
    await expand('#sd-downlink','Path environment');
    for(const name of ['gas','cloud','scintillation','rain','brightness','ionosphere','terrain'])await env(name).check();
    await env('horizon').fill('0,6\n90,7\n180,6\n270,7');
    await env('rain001').fill('30');
    await env('liquidWater').fill('0.42');
    await env('provenance').fill('Synthetic atmosphere');
    await expand('#sd-downlink','Optional path time series');
    await env('history').fill('2026-12-15T00:00:00Z,0.42,12\n2026-12-15T01:00:00Z,0.51,13');
    await l('#sd-downlink [name=frequencyMHz]').fill('2200');
    assert.match(await l('#sd-downlink .rf-env-source').innerText(),/4–55/);
    await l('#link-apply').click();
    assert.ok(await l('#sd-downlink').isVisible());
    await l('#sd-downlink [name=frequencyMHz]').fill('8200');
    await mobile();
    await fits('#sd-downlink');
    await desktop();
    await l('#link-analyze').click();
    await l('#link-volume').waitFor({timeout:45000});
    await l('#link-apply').click();
    await l('#chain-profile-0').click();
    assert.equal(await env('rain001').inputValue(),'30');
    assert.equal(await env('liquidWater').inputValue(),'0.42');
    assert.equal(await env('provenance').inputValue(),'Synthetic atmosphere');
    assert.match(await env('history').inputValue(),/Z,0.51,13/);
    assert.equal(await env('gas').isChecked(),true);
    assert.deepEqual(errors,[]);
    console.log('Installed antenna controls, field CSV, pointing history, environment models, mobile view and worker pass verified.');
  }catch(e){
    console.error(errors,(await page.locator('body').innerText()).slice(-750));
    await page.screenshot({path:'.orbital-cache/rf-environment-failure.jpg'});
    throw e;
  }
}finally{await browser?.close();await app.close();}
