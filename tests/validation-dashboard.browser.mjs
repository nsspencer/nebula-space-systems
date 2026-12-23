// Reopen an offline Studio in a clean profile. Cross-check the GUI and actual downloads.
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {existsSync} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {parse} from 'csv-parse/sync';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(file=>file&&existsSync(file));
const out=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/validation';
await mkdir(out,{recursive:true});
const server=await start({port:0,offline:true,host:'127.0.0.1'});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1620,height:1020},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  page.setDefaultTimeout(16000);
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
  const download=async(file,fn)=>{
    const [data]=await Promise.all([page.waitForEvent('download',{timeout:40000}),fn()]);
    await data.saveAs(join(out,file));return readFile(join(out,file),'utf8');
  };
  const d='#sd-validation',btn=(name)=>button(d,name);
  const open=async()=>{
    await page.goto(server.url+'/?studio=aurora',{waitUntil:'domcontentloaded'});
    await l('#st-plot .st-traces canvas').first().waitFor({timeout:60000});
    await menu('Analysis',/Validation dashboard/);
    await l('#vd-cases').waitFor();
  };
  const full=process.env.VALIDATE_FULL==='1';
  const finish=async()=>{
    await l('#vd-stop').waitFor({state:'hidden',timeout:360000});
    await l(d+' .vd-strip').waitFor();
  };
  const saved=async file=>{
    const x='#studio-export';
    await f(x,'format').selectOption(file.split('.').at(-1));
    const value=await download(file,()=>l('#se-download').click());
    await l('#se-close').click();
    await l(x).waitFor({state:'detached'});
    return value;
  };
  let launches=0;
  page.on('worker',w=>{if(w.url().includes('validation-worker'))launches++;});
  await open();
  await l(d+' .vd-checks').waitFor();
  assert.equal(launches,0);
  await shot('cases');
  if(full)await btn('Full replay');
  await l('#vd-run').click();
  await finish();await shot('results');
  const initial=JSON.parse(await download(full?'full-record.json':'quick-record.json',()=>btn('Run record'))).run;
  const groups=Object.fromEntries(initial.selected.map(id=>[id,initial.rows.filter(r=>r.suite===id).reduce((n,r)=>n+r.count,0)]));
  console.log('Browser gates',initial.status,initial.elapsed,'ms',groups,initial.errors);
  assert.equal(initial.status,'pass');
  assert.equal(initial.selected.length,full?12:5);
  assert.ok(initial.rows.every(r=>r.original.status==='pass'||r.original.status==='observed'));
  if(full){
    assert.equal(groups.low+groups.slr+groups.gnss,23166);
    assert.equal(groups.envelopes,156);
    await f(d,'group').selectOption('envelopes');
    await l('[data-metric="envelopes.day7rtn1"]').click();
    await f(d,'vehicle').selectOption('LEO');
    await l(d+' svg[aria-label*="signed residuals"]').waitFor();
    await shot('holdout');
    await btn('Export samples…');
    const {rows:signed,metadata:holdout}=JSON.parse(await saved('holdout.json'));
    assert.equal(holdout.run.state,'frozen');
    assert.equal(holdout.selection.vehicle,'LEO');
    assert.equal(signed.length,1);
    assert.ok(Math.abs(Number(signed[0].Current))>.01);
    await f(d,'group').selectOption('low');
    await l('[data-metric="low.day7"]').click();
    await f(d,'vehicle').selectOption('SWA');
    await shot('forecast');
    await btn('Export samples…');
    const {rows:points,metadata:forecast}=JSON.parse(await saved('forecast.json'));
    assert.equal(forecast.run.revision,holdout.run.revision);
    assert.equal(forecast.selection.vehicle,'SWA');
    assert.equal(points.length,4);
    assert.ok(points.every(p=>p.Sample.startsWith('SWA')));
    await f(d,'group').selectOption('all');
  }
  await btn('Pin baseline');
  const metric='frames.position';
  await l('[data-metric="'+metric+'"]').click();
  await f(d,'limit').fill('0');
  await btn('Apply limit');
  assert.equal(await l(d+' .vd-strip .vd-pill').getAttribute('data-v-state'),'fail');
  await f(d,'status').selectOption('fail');
  assert.equal(await l(d+' .vd-metric').count(),1);
  await btn('Export metrics…');
  const csv=await saved('outside.csv');
  const meta=JSON.parse(csv.split('\n')[0].replace(/^\uFEFF?# Nebula Space Systems /,''));
  assert.equal(meta.runId,initial.id);
  assert.equal(meta.run.state,'frozen');
  const inputs=JSON.parse(meta.run.inputs);
  assert.deepEqual(inputs.recordedPolicy,initial.config);
  assert.equal(inputs.activePolicy.limits[metric],0);
  assert.equal(inputs.comparison.id,initial.id);
  const rows=parse(csv.slice(csv.indexOf('\n')+1),{columns:true});
  assert.equal(rows.length,1);
  assert.equal(rows[0].Outcome,'fail');
  assert.equal(rows[0]['Recorded outcome'],'pass');
  await f(d,'points').selectOption('out');
  await btn('Export samples…');
  const svg=await saved('residual.svg');assert.ok(svg.includes('polyline'));
  await f(d,'query').fill('no matching metric');
  await btn('Export metrics…');
  const empty=JSON.parse(await saved('empty.json'));
  assert.equal(empty.rows.length,0);
  assert.equal(empty.metadata.run.revision,meta.run.revision);
  assert.equal(empty.metadata.selection.search,'no matching metric');
  await f(d,'query').fill('');
  await btn('Default');
  await l('#vd-cases').click();
  await btn('Quick');
  await l('#vd-run').click();
  await finish();
  const second=JSON.parse(await download('repeat.json',()=>btn('Run record'))).run;
  assert.equal(second.status,'pass');
  assert.equal(second.compared,second.rows.length);
  assert.equal(second.baselineId,initial.id);
  await l('#vd-options').click();
  await f(d,'auto').selectOption('open');
  await f(d,'runLabel').fill('Verification replay');
  await btn('Save settings');
  const profile=await download('settings.json',()=>btn('Export settings'));
  assert.equal(JSON.parse(profile).auto,'off');
  await open();
  await l(d+' .vd-strip').filter({hasText:'Verification replay'}).waitFor({timeout:80000});
  await finish();
  assert.equal(launches,3);
  await l('#vd-history').click();
  assert.ok(await l(d+' .vd-session').filter({hasText:'Studio open'}).count());
  await shot('history');
  await l('#vd-options').click();
  await l(d+' input[type="file"]').setInputFiles(join(out,'settings.json'));
  await l(d+' .sd-notice').filter({hasText:'Imported'}).waitFor();
  assert.equal(await f(d,'auto').inputValue(),'off');
  await l('#vd-cases').click();await btn('Full replay');
  await l('#vd-run').click();await l('#vd-stop').click();
  await l(d+' .vd-alert').filter({hasText:'Cancelled'}).waitFor();
  await page.setViewportSize({width:390,height:844});
  for(const id of ['cases','options','sources','history']){
    await l('#vd-'+id).click();
    assert.ok(await l(d+' .sd-body').evaluate(n=>n.scrollWidth<=n.clientWidth+1),'Mobile overflow in '+id);
  }
  await l(d+' .vd-session').filter({hasText:'Studio open'}).getByRole('button',{name:'Open',exact:true}).click();
  await l(d+' .vd-detail h3').waitFor();
  await shot('mobile');
  assert.ok(await l(d+' .sd-body').evaluate(n=>n.scrollWidth<=n.clientWidth+1),'Mobile result overflow');
  // A corrupt HTTP fixture must fail closed and must not replace a pinned baseline.
  await page.route('**/validation-bundle.json',r=>r.fulfill({json:{schema:1}}));
  await l('#vd-run').click();
  await l(d+' .vd-alert').filter({hasText:'checksum mismatch'}).waitFor();
  assert.equal(await l(d+' .vd-strip .vd-pill').getAttribute('data-v-state'),'missing');
  assert.deepEqual(errors,[]);
  console.log('Validated gate overrides, exports, pinned comparison, fresh-session automation, cancellation, 390 px layout, digest rejection and local-only computation.');
}catch(error){
  console.error(error.message,errors,await page?.locator('#sd-validation .sd-notice,#sd-validation .vd-alert,#st-status').allInnerTexts());
  await page?.screenshot({path:join(out,'error.jpg')});
  throw error;
}finally{await browser?.close();await server.close();}
