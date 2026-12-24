import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
const editor=page.locator('#sd-science');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const status=message=>editor.locator('.sd-notice').filter({hasText:message}).waitFor();
const channel='peakHeight',key='wb:'+channel;
let revision;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
const commit=args=>call('of_custom',{...args,revision,commit:true});
const measure=peak=>commit({mode:'capture',id:'readings',dataset:{
  version:1,columns:[{id:'height',type:'number',unit:'m'}],rows:[[0],[peak],[4]]
}});
const state=async()=>{
  const {graph}=await call('of_custom',{mode:'graph',focus:key});
  const node=graph.nodes.find(n=>n.id===key);
  assert.ok(node,'No Workbench node '+key);
  return node;
};
async function value(){
  const {id:job}=await call('of_run',{request:{mode:'at',id:channel}});
  const complete=await call('of_wait',{job,timeoutMs:10000});
  assert.equal(complete.state,'complete',JSON.stringify(complete.error));
  const {rows}=await call('of_results',{job});
  assert.equal(rows.length,1);
  return rows[0].value;
}
try{
  page.setDefaultTimeout(12000);
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  await call('of_new',{...example.scenario,name:'Linked measurements',revision});
  await measure(11);
  await commit({mode:'define',definition:{
    id:'peak',name:'Highest sample',version:1,engine:'transform',
    inputs:[{id:'telemetry',dataset:'readings'}],
    spec:{version:1,aggregates:[{id:'highest',column:'height',op:'max'}]},
    outputs:[{id:'peak',kind:'scalar',columns:[{id:'highest',unit:'m'}]}]
  }});
  await page.locator('[data-science=peak]').click();
  await click('Save & run');
  const cell=editor.locator('.sci-run table td').first();
  assert.equal(await cell.textContent(),'11');
  await editor.locator('summary').filter({hasText:'Publish a quantity to Analysis Workbench'}).click();
  await editor.locator('select[name="Binding"]').selectOption('live');
  await editor.locator('input[name="Quantity ID"]').fill(channel);
  await click('Publish quantity');
  await status('Linked '+channel);
  const initial=await state();
  assert.equal(initial.state,'current');assert.equal(initial.link.column,'highest');
  assert.equal(await value(),11);

  await measure(37);
  const stale=await state();
  assert.equal(stale.state,'stale');assert.ok(stale.reason);
  await click('Dependencies');
  await editor.locator('.sci-trace [data-dependency="'+key+'"]').first().click();
  const focus=editor.locator('.sci-focus');
  await focus.filter({hasText:key}).filter({hasText:'Stale'}).waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await click('Refresh link');
  await status('Refreshed live links');
  await focus.filter({hasText:key}).filter({hasText:'Current'}).waitFor();
  const updated=await state();
  assert.equal(updated.state,'current');assert.notEqual(updated.link.runId,initial.link.runId);
  assert.equal(await value(),37);
  await click('Results');assert.equal(await cell.textContent(),'37');
  await click('Dependencies');
  page.once('dialog',dialog=>dialog.accept());
  await click('Freeze copy');await status('Link disconnected');
  const detached=await state();
  assert.equal(detached.state,'frozen');assert.equal(detached.link,undefined);
  await measure(91);
  assert.equal(await value(),37,'A detached copy must retain the last refreshed measurement');
  assert.equal((await call('of_custom',{mode:'list'})).runs.length,2);
  assert.equal(await page.locator('.science-consent').count(),0);
  assert.deepEqual(errors,[]);
  console.log('GUI live channel and MCP input edit · 11 m → 37 m · frozen at 37 m after the 91 m update');
}catch(error){
  console.error('Science editor',await editor.locator('.sd-notice').textContent({timeout:1000}).catch(()=>''),errors.slice(0,3));
  throw error;
}finally{await close()}
