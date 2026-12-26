import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);

const liveScience=process.env.NEBULA_SCIENCE_LIVE==='yes';
const document=JSON.parse(readFileSync(new URL('../examples/behavior-survey.commands.json',import.meta.url)));
const start=document.commands[0].spec.epoch;
const {page,client,connect,errors,close}=await automationFixture({agentOnly:true,liveScience,softwareGraphics:false});
let revision;
async function call(name,args={}){
  const r=await client.call(name,args,{signal:AbortSignal.timeout(50000)});
  assert.ok(r.ok,name+' '+JSON.stringify(r.error));
  revision=r.revision;
  return r.data;
}
const editor=page.locator('#sd-behavior');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const field=k=>editor.locator('[name="'+k+'"]');
async function inspect(id,seconds){
  const reply=await call('of_commands',{mode:'inspect',document:{version:1,commands:[],request:{mode:'explain',id,time:start+seconds*1000}}});
  return reply.answer.rows[0];
}
try{
  page.setDefaultTimeout(26000);
  await connect(['write','run'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const guide=(await call('of_catalog',{section:'guides',id:'behavior'})).rows[0];
  assert.ok(guide.library.find(r=>r.id==='quaternion'));
  assert.equal((await call('of_catalog',{section:'operations',id:'behavior'})).rows.length,1);
  const sample=(await call('of_catalog',{section:'examples',query:'coordinated survey'})).rows[0];
  assert.deepEqual(sample.document.commands,document.commands);
  await call('of_new',{revision,start,end:start+1200000,epoch:start,name:'Controller lab'});
  await page.locator('[data-menu="Analysis"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:'Behavior Workbench…'}).click();
  await field('template').selectOption('pid');
  await click('Load template');
  await field('id').fill('servo');
  await field('engine').selectOption('wasm');
  await click('Equations');
  await field('constantsValue0').fill('2.5');
  await field('seconds').fill('10');
  await click('Inspect');
  await editor.locator('.bw-result:not(:empty)').filter({hasNotText:'Replaying'}).waitFor();
  assert.match(await editor.locator('.bw-result').innerText(),/Follow/);
  if(!liveScience)await editor.screenshot({path:'output/agent-platform/behavior-editor.png'});
  const angle=Number(await editor.locator('.bw-cell').filter({hasText:'angleDeg'}).locator('strong').innerText());
  assert.ok(angle>10&&angle<20);
  await click('Next tick');
  await editor.locator('.bw-result').filter({hasText:'+10.05 s'}).waitFor();
  await click('Outputs');
  assert.match(await editor.locator('pre').innerText(),/servo-dir-sight/);
  await click('Create controller');
  await editor.waitFor({state:'hidden'});
  const live=await inspect('servo',10);
  const value=k=>live.details.find(c=>c.label===k).value;
  assert.equal(value('kp'),2.5);
  assert.ok(Math.abs(value('angleDeg')-angle)<1e-5);
  await call('of_view',{window:'properties',objectId:'servo'});
  const inspectButton=name=>page.locator('#st-inspect').getByRole('button',{name,exact:true}).click();
  await inspectButton('Edit controller…');
  await field('states').fill('Track');
  await click('Update states');
  await click('Apply changes');
  await editor.waitFor({state:'hidden'});
  assert.match((await inspect('servo',10)).details[0].label,/Track/);
  await inspectButton('Controller history…');
  await page.locator('#sd-reports .sd-column').first().waitFor();
  assert.equal(await page.locator('#sd-reports [name=cadence]').inputValue(),'0.1');
  await page.locator('#sd-reports .sd-head button').last().click();
  await call('of_commands',{mode:'preview',document,revision});
  await call('of_commands',{mode:'commit',document,revision});
  assert.equal((await inspect('supervisor',410)).value,4);
  const {id:job}=await call('of_run',{request:{id:'flight-log'}});
  const done=await call('of_wait',{job});
  assert.equal(done.state,'complete',JSON.stringify(done.error));
  const data=await call('of_results',{job,offset:399,count:2});
  const read=(i,k)=>Array.isArray(data.rows[i])?data.rows[i][data.summary.table.columns.findIndex(c=>c.id===k)]:data.rows[i][k];
  const modes=i=>['supervisor','bus-mode','camera-rule','camera'].map(k=>Number(read(i,k)));
  assert.deepEqual(modes(0),[3,1,2,1]);
  assert.deepEqual(modes(1),[4,2,1,0]);
  assert.deepEqual(errors,[]);
  console.log({liveScience,angle,before:modes(0),after:modes(1),total:data.total});
} catch(err){
  console.log('Editor',await editor.locator('.bw-result').allTextContents(),errors.slice(0,3));
  throw err;
} finally{await close();}
