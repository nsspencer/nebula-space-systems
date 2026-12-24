import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {fitData} from '../public/science-contract.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
const editor=page.locator('#sd-science');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const status=message=>editor.locator('.sd-notice').filter({hasText:message}).waitFor();
const select=(name,value)=>editor.locator('select[name="'+name+'"]').selectOption(value);
const value=editor.locator('textarea[aria-label="New value"]');
let revision;
async function call(name,args){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
const custom=args=>call('of_custom',args);
const commit=args=>custom({...args,revision,commit:true});
try{
  page.setDefaultTimeout(12000);
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  const start=Date.UTC(2026,0,1);
  await call('of_new',{revision,start,end:start+600000,epoch:start,name:'Reviewed changes'});
  await commit({mode:'capture',id:'sample',dataset:fitData()});
  await commit({mode:'define',definition:{
    version:1,id:'usable',name:'Usable samples',engine:'transform',
    inputs:[{id:'primary',dataset:'sample'}],parameters:[{id:'threshold',value:0,min:0,max:4}],
    spec:{version:1,filters:[{column:'seconds',op:'ge',value:{$parameter:'threshold'}}],aggregates:[{id:'accepted',op:'count'}]},
    outputs:[{id:'counts',kind:'scalar',columns:[{id:'accepted',unit:'1'}]}]
  }});
  await page.locator('[data-science=usable]').click();
  await click('Save & run');await status('Retained 1 run');
  await click('Plan');
  await select('Plan inputs','patch');
  await value.fill('7');await click('Preview plan');await status('Review the issues');
  await editor.locator('.sci-issues').filter({hasText:'edits[0]'}).waitFor();
  await value.fill('2');await click('Preview plan');await status('Plan checked');
  await click('Preview edit');await status('Preview ready');
  assert.equal((await custom({mode:'inspect',id:'usable'})).definition.parameters[0].value,0);
  // The reviewed revision must not survive a concurrent edit.
  await commit({mode:'patch',id:'usable',changes:[{op:'set',path:'description',value:'Latest draft'}]});
  await editor.getByRole('button',{name:'Commit edit',exact:true}).waitFor({state:'detached'});
  assert.equal(await value.inputValue(),'2');
  await click('Preview edit');
  page.once('dialog',dialog=>dialog.accept());
  await click('Commit edit');await status('Applied edit');
  const saved=(await custom({mode:'inspect',id:'usable'})).definition;
  assert.equal(saved.parameters[0].value,2);assert.equal(saved.description,'Latest draft');

  await select('Property','name');await value.fill('Filtered observations');await click('Add to batch');
  await select('Property','description');await value.fill('Two seconds and later');await click('Add to batch');
  await click('Preview batch');
  const submit=editor.getByRole('button',{name:'Commit batch',exact:true});
  await submit.waitFor();
  page.once('dialog',dialog=>dialog.dismiss());
  await submit.click();
  assert.equal((await custom({mode:'inspect',id:'usable'})).definition.name,'Usable samples');
  page.once('dialog',dialog=>dialog.accept());
  await submit.click();await status('Applied batch');
  await click('Definition');
  assert.equal(await editor.locator('input[name="Name"]').inputValue(),'Filtered observations');
  await click('Save & run');await status('Retained 1 run');
  await click('Summary');
  const summary=editor.getByRole('table',{name:'Quality and statistics'});
  assert.equal(await summary.locator('tr').last().locator('td').nth(6).textContent(),'3');
  await click('Compare');await click('Calculate differences');
  const pairs=editor.getByRole('table',{name:'Paired differences'});
  await pairs.waitFor();
  assert.deepEqual((await pairs.locator('tr').last().locator('td').allTextContents()).slice(-4),['2','2','2','2']);
  await select('Compare to','data:sample');await click('Calculate differences');
  await editor.locator('.sci-insights .sci-warn').filter({hasText:'COMPARE_'}).waitFor();
  assert.equal((await custom({mode:'list'})).runs.length,2);
  assert.deepEqual(errors,[]);
  console.log('Plan · invalid then valid · MCP conflict · reviewed patch and batch · 5 vs 3 samples · Δ = 2');
}catch(error){
  console.error('Science editor',await editor.locator('.sd-notice').textContent({timeout:1000}).catch(()=>''),errors.slice(0,3));
  throw error;
}finally{await close()}
