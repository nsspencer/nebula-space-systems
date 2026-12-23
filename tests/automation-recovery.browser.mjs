import {chromium} from 'playwright-core';
import {launchOptions} from './live-navigation-fixture.mjs';
import {openAutomation} from '../agent-client.mjs';
import {start} from '../server.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import assert from 'node:assert/strict';
guardGraphics(import.meta.url);
const app=await start({host:'127.0.0.1',port:0,offline:true});
let browser,client,revision;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);
  const page=await browser.newPage({viewport:{width:680,height:720},serviceWorkers:'block'});
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await page.goto(app.url+'/?mode=analysis&tool=agent&earthMemory=compact');
  const panel=page.locator('#of-pair'),l=selector=>panel.locator(selector);
  async function call(tool,args={}){
    const response=await client.call(tool,args);
    assert.ok(response.ok,tool+' '+JSON.stringify(response.error));
    revision=response.revision;
    return response.data;
  }
  async function pair(restore){
    await l('[name=provider]').selectOption('bridge');
    await l('[name=collaboration]').selectOption('independent');
    client=await openAutomation({origin:app.url});
    const {port,code}=await client.pairing();
    if(restore){
      await l('[data-list]').click();
      const option=l('option').filter({hasText:'Before reload'}).first();
      await l('[name=source]').selectOption(await option.getAttribute('value'));
    }
    await l('[name=branch]').fill(restore?'Recovered':'Before reload');
    await l('[name=port]').fill(String(port));
    await l('[name=code]').fill(code);
    for(const scope of ['run','write','keep'])await l('[name='+scope+']').check();
    await l('[type=submit]').click();
    try{await page.locator('#of-connected').waitFor()}
    catch(error){throw Error((await l('[role=status]').innerText())+' '+errors.join(' ')+' '+error.message)}
    const status=await call('of_status');
    await call('of_compute',{mode:'configure',revision,settings:{workers:1,studyBatch:3}});
    return status;
  }
  const wait=async id=>call('of_wait',{job:id,timeoutMs:20000});
  await pair(false);
  const example=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  await call('of_new',{...example.scenario,revision,name:'Recovery test'});
  await call('of_commands',{revision,mode:'commit',document:example.document});
  const dimension=(await call('of_catalog',{section:'inputs',query:'perigeeKm'})).rows[0];
  const metric=(await call('of_catalog',{section:'outputs',query:'Look angle'})).rows[0];
  const recipe={method:'grid',seed:212,stepSeconds:30,
    dimensions:[{node:dimension.node,key:dimension.key,values:Array.from({length:60},(_,i)=>400+i*4)}],
    metrics:[{node:metric.node,stat:'max',direction:'max'}]};
  const paused=await wait((await call('of_study',{mode:'start',recipe,pauseAfter:3})).id);
  assert.equal(paused.state,'paused',paused.error?.message);
  const {id}=await call('of_workflow',{mode:'start',document:{version:1,name:'Station list',steps:[
    {id:'stations',tool:'of_catalog',args:{section:'objects'}}
  ]}});
  const stop=Date.now()+10000;
  while(Date.now()<stop&&(await call('of_workflow',{mode:'status',id})).state==='running')
    await page.waitForTimeout(30);
  const baseline=await call('of_workflow',{mode:'result',id,step:'stations'});
  await l('[data-saved]').filter({hasText:'study rows · 1 workflow'}).waitFor();
  const previous=revision;
  await page.reload();
  client.close();
  const fresh=await pair(true);
  assert.equal(revision,previous);
  assert.equal(fresh.scenario.name,'Recovery test');
  assert.deepEqual(await call('of_workflow',{mode:'result',id,step:'stations'}),baseline);
  const resumed=await call('of_study',{mode:'resume'});
  assert.ok(resumed.completed>0&&resumed.completed<60);
  const result=async job=>{
    const state=await wait(job.id);
    assert.equal(state.state,'complete',state.error?.message);
    return (await call('of_results',{job:job.id,count:60})).rows;
  };
  const recovered=await result(resumed);
  const reference=await result(await call('of_study',{mode:'start',recipe}));
  assert.deepEqual(recovered,reference);
  assert.equal(recovered.length,60);
  assert.equal(await page.locator('canvas[data-earth-memory]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Look-angle study resumed from',resumed.completed,'cases. All 60 rows matched fresh run after tab reload and new MCP process. Workflow output also restored.');
}finally{
  client?.close();
  await browser?.close();
  await app.close();
}
