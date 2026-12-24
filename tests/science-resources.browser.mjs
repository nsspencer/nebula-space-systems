import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {fitData} from '../public/science-contract.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
const editor=page.locator('#sd-science');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const status=message=>editor.locator('.sd-notice').filter({hasText:message}).waitFor();
let revision,workerRequests=0;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
const custom=args=>call('of_custom',args);
const commit=args=>custom({...args,revision,commit:true});
const third=Promise.withResolvers(),release=Promise.withResolvers();
try{
  page.setDefaultTimeout(12000);
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  await call('of_new',{...example.scenario,name:'Execution controls',revision});
  await commit({mode:'capture',id:'sample',dataset:fitData()});
  await commit({mode:'define',definition:{
    version:1,id:'usable',name:'Usable samples',engine:'transform',
    inputs:[{id:'primary',dataset:'sample'}],parameters:[{id:'threshold',value:0,min:0,max:4}],
    spec:{version:1,filters:[{column:'seconds',op:'ge',value:{$parameter:'threshold'}}],aggregates:[{id:'accepted',op:'count'}]},
    outputs:[{id:'counts',kind:'scalar',columns:[{id:'accepted',unit:'1'}]}]
  }});
  await page.locator('[data-science=usable]').click();
  await click('Save & run');
  await status('Retained 1 run');
  assert.equal(await editor.locator('.sci-run table td').first().textContent(),'5');
  await click('Execution');
  await click('Estimate run');
  await editor.locator('.sci-estimate progress').waitFor();
  await click('Run with reuse');
  await status('Reused the matching');
  assert.equal((await custom({mode:'list'})).runs.length,1);

  await click('Definition');
  await editor.locator('summary').filter({hasText:'Trade & uncertainty studies'}).click();
  const grid={mode:'grid',variables:[{id:'threshold',min:0,max:4,steps:5}],
    objective:{output:'counts',column:'accepted',direction:'max'},constraints:[]};
  await editor.locator('textarea[aria-label="Study specification"]').fill(JSON.stringify(grid));
  await editor.locator('input[name="Checkpoint every"]').fill('2');
  await click('Estimate study');
  await status('Estimate ready');

  // Let two real workers finish. Delay fetching the third so cancellation
  // is independent of CPU speed. No application or worker code is changed.
  await page.route('**/automation-worker.mjs*',async route=>{
    if(++workerRequests===3){
      third.resolve();
      await release.promise;
    }
    await route.fallback().catch(()=>{});
  });
  await click('Save & run study');
  let timer;
  try{
    await Promise.race([third.promise,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Third worker never reached. Requests '+workerRequests)),12000);
    })]);
    await click('Cancel calculation');
    await status(/cancel|abort/i);
  }finally{clearTimeout(timer);release.resolve()}
  await click('Execution');
  await editor.getByText(/2 of 5 cases complete/).waitFor();
  const partial=await custom({mode:'storage'});
  assert.equal(partial.storage.persistent,true);
  assert.equal(partial.checkpoints.length,1);
  assert.equal(partial.checkpoints[0].completed,2);
  assert.equal(partial.checkpoints[0].compatible,true);
  page.once('dialog',dialog=>dialog.accept());
  await click('Resume study');
  await status('Retained 1 run');
  await editor.getByText(/5 feasible cases/).waitFor();
  assert.equal(workerRequests,6,'Resume should launch only the three remaining cases');
  await click('Execution');
  await editor.getByText(/No checkpoints here/).waitFor();
  const done=await custom({mode:'storage'});
  assert.equal(done.checkpoints.length,0);
  if(done.storage.bytes||done.storage.entries){
    page.once('dialog',dialog=>dialog.accept());
    await click('Clear local cache');
    await status('Local cache cleared');
    assert.equal((await custom({mode:'storage'})).storage.entries,0);
  }
  assert.equal((await custom({mode:'list'})).runs.length,2);
  assert.equal(await page.locator('.science-consent').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Execution · estimate and reuse · checkpoint 2/5 · resumed three real workers · 2 retained runs');
}catch(error){
  console.error('Science editor',await editor.locator('.sd-notice').textContent({timeout:1000}).catch(()=>''),errors.slice(0,3));
  throw error;
}finally{release.resolve();await close()}
