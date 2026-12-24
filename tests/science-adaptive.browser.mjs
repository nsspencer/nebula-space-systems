import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
const {client,page,connect,errors,close}=await automationFixture({agentOnly:true});
let revision;
async function call(name,args){
  const r=await client.call(name,args);
  assert.ok(r.ok,JSON.stringify(r.error));revision=r.revision;return r.data;
}
try{
  await connect(['write','run'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const row=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  await call('of_new',{...row.scenario,revision});
  const definition={id:'verify',name:'Minimize thermal offset',version:1,engine:'python',
    parameters:[{id:'offset',value:0,unit:'K'}],
    source:'def analyze(inputs, parameters):\n    return {"loss": parameters["offset"]**2}',
    outputs:[{id:'loss',kind:'scalar',columns:[{id:'error',unit:'K2'}]}]};
  const study={mode:'pattern',count:8,solver:{xtol:.11},variables:[{id:'offset',min:0,max:1}],
    objective:{output:'loss',column:'error',direction:'min'}};
  await call('of_custom',{mode:'define',definition,commit:true,revision});
  const {id:job}=await call('of_custom',{mode:'run',id:'verify',study});
  const dialog=page.locator('.science-consent');
  await dialog.waitFor({timeout:8000}).catch(async e=>{console.error(await call('of_job',{job}));throw e});
  assert.match(await dialog.innerText(),/Adaptive optimization/);
  await dialog.getByRole('button',{name:'Allow this run'}).click();
  const finished=await call('of_wait',{job,timeoutMs:35000});
  assert.equal(finished.state,'complete',JSON.stringify(finished.error));
  const {rows}=await call('of_results',{job});
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(r=>r[1]),[0,.2]);
  const {preview:{runs:[run]}}=await call('of_custom',{mode:'retain',job,commit:true,revision});
  assert.equal(run.best.value,0);
  assert.equal(run.statistics.termination.reason,'positionTolerance');
  assert.deepEqual(errors,[]);
  console.log('Python pattern search stopped after 2 of 8 authorized evaluations. Exact minimum zero.');
}finally{await close()}
