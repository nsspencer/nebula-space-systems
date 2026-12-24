import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
let revision;
async function call(name,args){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
const custom=a=>call('of_custom',a);
const consent=page.locator('.science-consent');
const answer=async(job,approve=true)=>{
  await consent.getByRole('button',{name:approve?'Allow this run':'Decline'}).click({timeout:8000}).catch(async e=>{
    console.error(await call('of_job',{job}));throw e;
  });
  const done=await call('of_wait',{job,timeoutMs:35000});
  if(!approve){assert.equal(done.error?.code,'DENIED');return}
  assert.equal(done.state,'complete',JSON.stringify(done.error));
  return call('of_results',{job});
};
try{
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  await call('of_new',{...example.scenario,name:'Vector power trade',revision});
  const study={mode:'grid',variables:[{id:'watts',values:[1,2,3]}],objective:{output:'loss',column:'heat',direction:'min'}};
  const definition={id:'thermal',name:'Thermal loss',version:1,engine:'python',packages:['numpy'],
    defaults:{study,checkpointEvery:1},vectorBatch:2,parameters:[{id:'watts',unit:'W',value:4}],
    source:'import numpy as np\ndef analyze(inputs, parameters):\n    p = np.asarray(parameters["watts"])\n    return {"loss": p**2 + np.asarray(parameters["__caseIndices"])}',
    outputs:[{id:'loss',kind:'scalar',columns:[{id:'heat',unit:'W'}]}]};
  await custom({mode:'define',definition,revision,commit:true});
  const opts={id:definition.id,useDefaultStudy:true};
  const {estimate}=await custom({mode:'estimate',...opts});
  assert.equal(estimate.batches,2);assert.equal(estimate.cases,3);
  assert.ok(estimate.peakBytes>0);
  const original=await answer((await custom({mode:'run',...opts})).id);
  assert.deepEqual(original.rows.map(r=>r[2]),[1,5,11]);
  const recovery=await custom({mode:'storage'});
  assert.ok(recovery.storage.persistent);
  const [point]=recovery.checkpoints;
  assert.equal(point.completed,2);assert.equal(point.total,3);
  const resume=()=>custom({mode:'resume',id:point.id});
  await answer((await resume()).id,false);
  assert.equal((await custom({mode:'storage'})).checkpoints[0].completed,2);
  const {id:job}=await resume();
  const result=await answer(job);
  assert.deepEqual(result.rows,original.rows);
  await custom({mode:'retain',job,revision,commit:true});
  assert.equal((await custom({mode:'storage'})).checkpoints.length,0);
  const single=await answer((await custom({mode:'run',id:'thermal'})).id);
  assert.equal(single.rows[0][0],16);
  assert.deepEqual(errors,[]);
  console.log('Two vector groups, 3 cases, final partial group. Denied then approved resume at case 3. Single result 16. Peak estimate MiB',estimate.peakBytes/1048576);
}finally{await close()}
