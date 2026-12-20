// Convert the synthetic survey through the GUI and verify shared hardware survives a workspace export.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out='.orbital-cache/sable';
await mkdir(out,{recursive:true});
const server=process.env.RF_HOST?{url:process.env.RF_HOST,close(){}}:await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const req=r.request();
    if(!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);return r.abort();
    }
    return r.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  const l=s=>page.locator(s),f=(host,name)=>l(host+' [name="'+name+'"]');
  const button=(host,name)=>l(host).getByRole('button',{name,exact:true}).click();
  const menu=async (key,name)=>{
    await l('[data-menu="'+key+'"]').click();
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  const shot=async name=>{await page.mouse.move(8,8);await page.screenshot({path:join(out,name+'.jpg'),quality:94});};
  await page.goto(server.url+'/?studio=sable',{waitUntil:'domcontentloaded'});
  await l('#sd-spectrum .rf-foot').filter({hasText:/600 bins.*3 signals/}).waitFor({timeout:60000});
  await button('#sd-spectrum','Close Spectrum analyzer');
  await menu('Insert',/RF equipment/);
  const eq='#sd-rf-equipment';
  await f(eq,'system').fill('Sable');
  assert.match(await l('.eq-summary').innerText(),/3 paths.*3 channels/);
  await shot('equipment');
  const apply=async()=>{
    await l('#eq-apply').click();
    await l(eq).waitFor({state:'detached'});
  };
  await apply();
  const tree=name=>l('#st-list').getByRole('button',{name,exact:true});
  const front=tree('Sable · Front end');
  await front.waitFor();
  await menu('Edit',/Undo/);
  await front.waitFor({state:'detached'});
  await menu('Edit',/Redo/);
  await front.dblclick();
  const nf=f(eq,'noiseFigureDb'),base=await nf.inputValue();
  await nf.fill(String(Number(base)+1));
  await shot('equipment-settings');
  await apply();
  await front.dblclick();
  assert.equal(+await nf.inputValue(),Number(base)+1);
  await nf.fill(base);
  await apply();
  await tree('Ochre uplink').dblclick();
  await l('#chain-profile-0').click();
  assert.ok(await f('#sd-downlink','noiseFigureDb').isDisabled());
  await l('#link-analyze').click();
  await l('#link-volume').waitFor({timeout:50000});
  console.log(await l('#link-volume').innerText());
  await l('#link-apply').click();
  await button('#sd-chain','Save & inspect');
  await l('#sd-chain .sd-summary table tr').first().waitFor({timeout:50000});
  await l('#sd-chain .sd-head button').last().click();
  await menu('Analysis',/Spectrum analyzer/);
  await l('#sd-spectrum .rf-foot').filter({hasText:/600 bins.*3 signals/}).waitFor({timeout:60000});
  await shot('equipment-spectrum');
  await button('#sd-spectrum','Close Spectrum analyzer');
  await l('#st-files').click();
  await l('#st-inspect input[type=checkbox]').check();
  const [d]=await Promise.all([page.waitForEvent('download'),l('#st-export').click()]);
  const file=join(out,'Sable-system.json');
  await d.saveAs(file);
  const {project:p}=JSON.parse(await readFile(file,'utf8'));
  assert.equal(p.lab.nodes.filter(n=>n.hardware).length,12);
  assert.equal(p.lab.nodes.filter(n=>n.refs.rfEnvironment).length,3);
  assert.deepEqual(errors,[]);
  console.log('Saved one shared receiver, 3 channels and all source assignments');
  await page.goto(server.url+'/?studio=sable-system',{waitUntil:'domcontentloaded'});
  const root='#sd-rf-operations',ops=l(root);
  await ops.waitFor({timeout:50000});
  assert.equal(await ops.locator('.ro-path input:checked').count(),3);
  await button(root,'Run paired study');
  await f(root,'inspectCase').waitFor({timeout:50000});
  await shot('equipment-trade');
  const [download]=await Promise.all([page.waitForEvent('download'),button(root,'Study JSON')]);
  const results=JSON.parse(await readFile(await download.path(),'utf8'));
  const rows=results.trade.rows;
  console.log(rows.map(t=>[t.value,t.nominal,t.probability]));
  assert.deepEqual(rows.map(t=>t.value),[1,2,3]);
  assert.ok(rows[1].probability>rows[0].probability);
  assert.equal(new Set(results.inputs.paths.map(p=>p.receiverId)).size,1);
  assert.ok(results.inputs.paths.every(p=>p.receiverId&&p.interferers.length===2));
  await button(root,'Calibration');
  await shot('equipment-calibration');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await ops.evaluate(el=>el.clientWidth+1>=el.scrollWidth));
  await page.setViewportSize({width:1620,height:1020});
  await l(root+' .sd-head button').last().click();
  await menu('Analysis',/RF coverage/);
  const study='#sd-rf-study';
  await button(study,'Uncertainty & trades');
  await f(study,'axis').selectOption('noiseFigureDb');
  await f(study,'levels').fill('1.5, 4');
  await f(study,'compareTrades').check();
  await button(study,'Multi-input study…');
  await l('#lt-run').waitFor();
  assert.match(await l('#lab-trade .lt-axis select').first().getAttribute('title'),/Front end/);
  assert.equal(await l('#lab-trade .lt-measure').count(),3);
  await l('#lt-run').click();
  await l('#lt-open').waitFor({timeout:60000});
  await shot('equipment-linked-trade');
  await l('#lt-close').click();
  // Start with a blank component. Build a new path using the selected
  // channel, then create a separate two-leg regenerative chain.
  await menu('Insert',/RF equipment/);
  await button(eq,'Insert component');
  await f(eq,'kind').selectOption('rfChannel');
  await f(eq,'name').fill('Check channel');
  await f(eq,'rxMHz').fill('2200');
  await apply();
  await tree('Check channel').click();
  await menu('Insert',/RF link/);
  const chain='#sd-chain';
  assert.equal(await f(chain,'rfChannel-0').locator('option:checked').innerText(),'Check channel');
  assert.equal(await f(chain,'to').locator('option:checked').innerText(),'Sable 1');
  await l(chain+' .sd-head button').last().click();
  await tree('Ochre').click();
  await menu('Insert',/RF link/);
  await f(chain,'to').selectOption({label:'Quartz'});
  await button(chain,'Add relay');
  await f(chain,'name').fill('Bench relay');
  await l('#chain-profile-0-1').click();
  await l('#sd-downlink details[data-section=relay] > summary').click();
  await f('#sd-downlink','rf-relay-mode').selectOption('regenerative');
  await l('#link-apply').click();
  await button(chain,'Insert RF link');
  await tree('Bench relay').dblclick();
  await l('#chain-profile-0-1').click();
  assert.equal(await f('#sd-downlink','rf-relay-mode').inputValue(),'regenerative');
  assert.deepEqual(errors,[]);
  console.log('Passed browser-only shared receiver study and calibration.');
}catch(e){
  console.error(errors,await page?.locator('.sd-notice').allInnerTexts());
  await page?.screenshot({path:join(out,'eq-error.jpg')});
  throw e;
}finally{await browser?.close();await server.close();}
