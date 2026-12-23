// Preserve the source flight and the inputs of each independent evaluation.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {launchOptions} from './live-navigation-fixture.mjs';
import {startTrace} from './release-support.mjs';
import {start} from '../server.mjs';
const dir=process.env.ORBITAL_TEST_OUTPUT||'output/Provenance-followup/engineering-'+Date.now();
await mkdir(dir,{recursive:true});
const app=await start({host:'127.0.0.1',port:0,offline:true});
let browser,page,finish;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);
  page=await browser.newPage({viewport:{width:1590,height:1030},reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  finish=await startTrace(page);
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(30000);
  await page.route('**/*',r=>{
    const req=r.request();
    if(!req.url().startsWith(app.url+'/')||!['GET','HEAD'].includes(req.method())||req.url().includes('/api/studio-study')){
      errors.push(req.method()+' '+new URL(req.url()).pathname);return r.abort();
    }
    return r.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Sample',latitude:0,longitude:0}}}));
  const host=page.locator('#sd-engineering'),press=name=>host.getByRole('button',{name,exact:true}).click();
  const field=name=>host.locator('[name="'+name+'"]');
  const tab=name=>host.locator('[data-section="'+name+'"]').click();
  const group=name=>host.locator('[data-group="'+name+'"]').click();
  const download=async(name,action)=>{
    const [d]=await Promise.all([page.waitForEvent('download'),action()]);
    await d.saveAs(join(dir,name));
    return readFile(join(dir,name),'utf8');
  };
  const trace=[];
  async function save(name,source){
    await press('Export…');
    const fmt=name.split('.').at(-1);
    await page.locator('#studio-export [name=format]').selectOption(fmt);
    const saved=await download(name,()=>page.locator('#se-download').click());
    await page.locator('#se-close').click();
    const {metadata,rows}=fmt==='json'?JSON.parse(saved):{
      metadata:JSON.parse(saved.split('\n')[0].replace(/^\uFEFF?# Nebula Space Systems /,'')),rows:saved.trim().split('\n').slice(2)};
    assert.equal(metadata.run.source,'@engineering'+source);
    assert.ok(metadata.run.revision);
    const item={name,revision:metadata.run.revision,state:metadata.run.state,source:metadata.run.source,rows:rows.length};
    trace.push(item);console.log(item);
    return {metadata,rows,run:metadata.run,request:JSON.parse(metadata.run.inputs)};
  }
  await page.goto(app.url+'/?studio=integrated',{waitUntil:'domcontentloaded'});
  await press('Run mission');
  await host.locator('.en-cards').waitFor({timeout:75000});
  await field('engineering-result').selectOption('Telemetry');
  const flight=await save('telemetry.json','');
  assert.equal(flight.run.settings.epoch,flight.request.context.epoch);
  assert.equal(flight.run.state,'current');
  await host.getByPlaceholder('Filter rows').fill('no telemetry rows');
  const empty=await save('empty.csv','');
  assert.equal(empty.rows.length,0);
  assert.equal(empty.metadata.selection.filter,'no telemetry rows');
  assert.equal(empty.run.revision,flight.run.revision);
  await host.getByPlaceholder('Filter rows').fill('');
  await field('engineering-result').selectOption('RF bench');
  const [sigmf]=await Promise.all([page.waitForEvent('download'),press('SigMF archive')]);
  assert.equal(sigmf.suggestedFilename(),'bench-'+flight.run.revision+'.sigmf');
  await sigmf.saveAs(join(dir,sigmf.suggestedFilename()));
  await field('engineering-result').selectOption('I/Q samples');
  assert.equal((await save('iq.json','')).run.revision,flight.run.revision);
  await press('Compare designs');
  await host.getByRole('button',{name:'Combined redesign',exact:true}).waitFor({timeout:120000});
  const study=await save('design.json',':design');
  assert.notEqual(study.run.revision,flight.run.revision);
  assert.ok(study.request.settings.study.alternatives.length);
  await tab('mission');await group('audit');await press('Run resolution audit');
  await field('engineering-result').waitFor({timeout:120000});
  assert.equal(await field('engineering-result').inputValue(),'Resolution audit');
  const audit=await save('audit.json',':audit');
  assert.ok(audit.request.settings.audit.steps);
  assert.notEqual(audit.run.revision,flight.run.revision);
  await field('engineering-result').selectOption('Metrics');
  assert.equal((await save('metrics.json','')).run.revision,flight.run.revision);
  await tab('life');await group('lifetime');
  if(await host.getByRole('button',{name:'Configure lifetime'}).count())await press('Configure lifetime');
  await field('lifetime.draws').fill('8');
  await press('Project lifetime');
  await field('engineering-result').waitFor({timeout:90000});
  const life=await save('lifetime.json',':life');
  assert.equal(life.run.settings.parentRevision,flight.run.revision);
  const projection=JSON.parse(await download('projection.json',()=>press('Save projection')));
  assert.equal(projection.settings.draws,8);
  assert.equal(projection.run.revision,life.run.revision);
  await host.screenshot({path:join(dir,'projection.png')});
  assert.deepEqual(errors,[]);
  await writeFile(join(dir,'trace.json'),JSON.stringify(trace,null,2));
  await finish();
}catch(e){
  console.error(errors,await page?.locator('#sd-engineering .sd-notice').first().innerText({timeout:500}).catch(()=>null));
  await finish?.(e);
  if(page)await page.screenshot({path:join(dir,'failure.png')}).catch(()=>{});
  throw e;
}finally{await browser?.close();await app.close();}
