import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';

guardGraphics(import.meta.url);
const {client,page,connect,disconnect,errors,close}=await automationFixture({agentOnly:true});
const panel=page.locator('#of-workflow'),q=k=>panel.locator('[data-'+k+']');
async function state(k){
  await panel.locator('[data-state='+k+'],[data-state=failed]').waitFor();
  assert.equal(await q('status').getAttribute('data-state'),k,await q('status').innerText());
}
async function call(args){
  const answer=await client.call('of_workflow',args);
  assert.equal(answer.ok,true,JSON.stringify(answer.error));
  return answer.data;
}
try{
  await page.locator('#of-pair [data-hide]').click();
  await page.locator('#st-workflow-start').click();
  await q('example').click();await state('checked');
  const doc=JSON.parse(await q('edit').inputValue());
  assert.equal(doc.version,2);
  assert.equal((JSON.parse(await q('output').innerText())).at(-1).id,'finest');
  await q('step').click();await state('stepped');
  await q('run').click();await state('complete');
  await q('select').selectOption('r4');
  const expected=JSON.parse(await q('output').innerText()).data.rows.map(r=>r.response.data.samples);
  assert.deepEqual(expected,[361,181,121]);
  await page.setViewportSize({width:390,height:780});
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await q('hide').click();
  await page.setViewportSize({width:1150,height:800});
  await page.locator('#st-start-automation').click();
  const paired=page.locator('#of-pair');
  await paired.locator('[name=keep]').check();
  await connect(['write','run']);
  // Use a real MCP process and a separate, empty Studio workspace.
  const {plan}=await call({mode:'validate',document:doc});
  assert.deepEqual(plan.find(n=>n.id==='samples').after,['build']);
  const {id}=await call({mode:'start',document:doc});
  const done=async state=>{
    const until=Date.now()+30000;
    while(Date.now()<until){
      const s=await call({mode:'status',id});
      if(['complete','paused','failed'].includes(s.state)){
        assert.equal(s.state,state,JSON.stringify(s.error));
        return;
      }
      await sleep(40);
    }
    throw Error('Timeout waiting for workflow '+state);
  };
  await call({mode:'checkpoint',id});
  await done('paused');
  await paired.locator('[data-version-name]').fill('Flow checkpoint');
  await paired.locator('[data-checkpoint]').click();
  await paired.locator('[role=status]').filter({hasText:'Flow checkpoint'}).waitFor();
  await disconnect();
  await page.reload({waitUntil:'domcontentloaded'});
  await paired.locator('[name=collaboration]').selectOption('independent');
  await paired.locator('[data-list]').click();
  const opt=paired.locator('[name=source] option').filter({hasText:'Flow checkpoint'});
  await paired.locator('[name=source]').selectOption(await opt.first().getAttribute('value'));
  await connect(['write','run']);
  assert.equal((await client.call('of_status')).data.workflows[0].state,'paused');
  const restored=await call({mode:'status',id});
  assert.equal(restored.recovered,true);
  assert.equal(restored.state,'paused');
  assert.equal((await client.call('of_status')).data.workflows[0].state,'paused');
  await call({mode:'resume',id});
  await done('complete');
  const samples=await call({mode:'result',id,step:'samples'});
  assert.deepEqual(samples.data.rows.map(r=>r.response.data.samples),expected);
  assert.equal((await call({mode:'result',id,step:'finest'})).data.total,361);
  assert.deepEqual(errors,[]);
  console.log('Studio and real MCP look-angle sampling sweep agreed after checkpoint, reload, fresh pairing and resume',expected);
}finally{await close()}
