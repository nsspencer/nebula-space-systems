import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
const {client,page,connect,close,errors}=await automationFixture({agentOnly:true});
async function run(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));return reply;
}
try{
  await connect(['write','run'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const revision=(await run('of_status')).revision;
  await run('of_new',{name:'Window check',revision,start:Date.UTC(2026,1,1),end:Date.UTC(2026,1,2)});
  await page.locator('[data-menu=View]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/Messages/}).click();
  const id='tool:messages';
  const tool=async(action,args={})=>(await run('of_windows',{action,id,...args})).data.windows.find(w=>w.id===id);
  assert.equal((await tool('dock',{side:'left'})).side,'left');
  assert.ok((await tool('fold')).folded);
  assert.ok((await tool('restore')).visible);
  assert.ok((await tool('float')).floating);
  assert.equal((await client.call('of_windows',{action:'close',id})).error.code,'INVALID_ARGUMENT');
  await page.locator('#sd-messages [aria-label="Close Messages"]').click();
  assert.equal(await tool('list'),undefined);
  const start=(await run('of_design',{sources:[{id:'a',dataset:{version:1,name:'Bench',columns:[{id:'x'},{id:'y'}],rows:Array.from({length:60},(_,i)=>[i,i*i])}}],spec:{version:1}})).data;
  assert.equal((await run('of_wait',{job:start.id})).data.state,'complete');
  const graph=(await run('of_view',{window:'plot',jobId:start.id,chart:{type:'line',x:'x',series:[{field:'y'}]}})).data.tabId;
  const canvas=await page.locator('.ai-result canvas').elementHandle();
  await canvas.evaluate(async c=>(await import('/vendor/echarts/echarts.esm.min.js')).getInstanceByDom(c).dispatchAction({type:'dataZoom',start:12,end:60}));
  await run('of_view',{window:'table',jobId:start.id});
  await page.waitForFunction(c=>c.width<=8,canvas,{timeout:22000});
  await run('of_windows',{action:'activate',id:graph});
  await page.waitForFunction(c=>c.width>=300,canvas);
  assert.equal(await canvas.evaluate(async c=>(await import('/vendor/echarts/echarts.esm.min.js')).getInstanceByDom(c).getOption().dataZoom[0].start),12);
  assert.deepEqual(errors,[]);console.log('Dock, minimize, restore, float, protect editor, hidden canvas release and zoom recovery passed.');
}finally{await close()}
