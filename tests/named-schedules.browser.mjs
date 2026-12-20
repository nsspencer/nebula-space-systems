import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/named-schedules';
const {client,page,connect,errors,close}=await automationFixture();
let revision;
const start=1797292800000,source='@schedule:plan',request={id:'resource-schedule',source};
const event={action:'insert',kind:'component',id:'open',spec:{name:'Opportunity',op:'window',params:{startSeconds:10,endSeconds:50}}};
const recipe={budget:{stepS:1,guardS:2,chargeW:0},tasks:[
  {name:'Test',event:'open',durationS:30,priority:1},
  {name:'Image',id:'image',event:'open',durationS:30,priority:5,powerW:60,rateMBs:4}]};
const save={source,name:'Morning',recipe};
async function call(tool,args={}){
  const result=await client.call(tool,args);
  assert.ok(result.ok,JSON.stringify(result.error??result).slice(0,480));
  revision=result.revision;return result.data;
}
const schedule=(mode,a={})=>call('of_schedule',{mode,...(mode==='list'?{}:{revision}),...a});
const edits=(...commands)=>call('of_commands',{mode:'commit',revision,document:{version:1,commands}});
async function finish(job,expected='complete'){
  const until=Date.now()+30000;
  while(Date.now()<until){
    const x=await call('of_job',{job});
    if(x.state!=='running'){
      assert.equal(x.state,expected,JSON.stringify(x.error));
      if(expected!=='complete')return x;
      return {...await call('of_results',{job,count:200}),job};
    }
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  throw Error('Timeout');
}
const run=async(name,args,expected)=>finish((await call(name,args)).id,expected);
const bind=(id,quantity,behavior='live')=>call('of_bind',{revision,mode:'commit',id,quantity,behavior,request,name:id});
try{
  await connect();await call('of_status');
  await call('of_new',{revision,name:'Shared pool',start,end:start+60000,epoch:start});
  await edits(event);
  const preview=await schedule('previewSave',save);
  assert.equal(preview.committed,false);assert.equal((await schedule('list')).total,0);
  const saved=await schedule('save',save);
  assert.deepEqual(saved.saved,preview.saved);
  const item=(await schedule('list',{source})).rows[0];
  const other=item.recipe.tasks[0].id;
  assert.ok(other);assert.equal(item.recipe.tasks[1].id,'image');
  assert.equal((await call('of_catalog',{section:'sources'})).rows.find(r=>r.source===source).id,request.id);
  const native=await run('of_schedule',{mode:'run',source});
  assert.equal(native.rows.find(r=>r.taskId==='image').offeredS,40);
  const job=await run('of_analysis',{request});
  const field=k=>job.rows.find(r=>r.quantity===k);
  assert.equal(field('task/'+other+'/offered').value,40);
  assert.equal(field('task/'+other+'/duration').value,0);
  assert.equal(field('task/image/duration').value,30);
  assert.equal(field('pool/pool/storageMB').value,120);
  assert.equal(field('pool/pool/energyWh').value,.5);
  const active=await run('of_quantity',{job:job.job,quantity:'task/image/active'});
  assert.deepEqual(active.rows.map(r=>[(r.time-start)/1000,r.value]),[[0,0],[10,1],[40,0],[42,0],[59.999,0]]);
  await bind('imaging','task/image/active');
  await bind('frozen','task/image/active','frozen');
  await bind('volume','pool/pool/storageMB');
  const report={action:'insert',kind:'report',id:'comparison',
    spec:{name:'Plan review',channels:['imaging','frozen','volume'],stepSeconds:5}};
  await edits(report);
  const before=await run('of_run',{request:{id:report.id}});
  assert.deepEqual(before.rows.map(r=>r[1]),before.rows.map(r=>r[2]));
  assert.equal(before.rows[8][1],0);assert.equal(before.rows.at(-1)[1],null);
  const revised=structuredClone(item.recipe);
  revised.tasks.reverse();revised.tasks[0].durationS=15;
  const update=await schedule('save',{...save,recipe:revised});
  assert.deepEqual(update.pending.sort(),['imaging','volume']);
  assert.equal((await call('of_job',{job:job.job})).current,false);
  const refused=await run('of_run',{request:{id:report.id}},'failed');
  assert.match(JSON.stringify(refused.error),/stale/i);
  await call('of_refresh',{revision,mode:'commit'});
  const after=await run('of_run',{request:{id:report.id}});
  assert.deepEqual(after.rows.map(r=>r[2]),before.rows.map(r=>r[2]));
  assert.deepEqual(after.rows[5].slice(1),[0,1,60]);
  await edits({action:'editProperties',id:'open',patch:{params:{startSeconds:20}}});
  assert.equal((await call('of_catalog',{section:'bindings'})).rows.find(r=>r.id==='imaging').state,'stale');
  await call('of_refresh',{revision,mode:'commit'});
  const shifted=await run('of_run',{request:{id:report.id}});
  assert.deepEqual(shifted.rows[2].slice(1),[0,1,60]);
  assert.equal((await client.call('of_schedule',{mode:'remove',source,revision})).error.code,'INVALID_SCHEDULE');
  const copy={...save,source:'@schedule:backup',name:'Backup'};
  await schedule('save',copy);
  assert.equal((await schedule('previewRemove',{source:copy.source})).committed,false);
  await schedule('remove',{source:copy.source});
  const file=await call('of_export',{kind:'project',private:true});
  await call('of_import',{revision,text:file.text});
  assert.deepEqual((await run('of_run',{request:{id:report.id}})).rows,shifted.rows);

  const l=s=>page.locator(s);
  if(!await l('#of-pair').isVisible())await l('#of-connected').click();
  await l('#of-pair [data-open]').click();
  await l('[data-menu="Analysis"]').click();
  await l('.sd-popup').getByRole('menuitem',{name:/Resource schedule/}).click();
  const w=l('#sd-schedule'),fieldUI=k=>w.locator('[name="'+k+'"]'),click=name=>w.getByRole('button',{name,exact:true}).click();
  await fieldUI('savedSchedule').selectOption('plan');await click('Load saved');
  assert.equal(await fieldUI('taskId').first().inputValue(),'image');
  assert.equal(await fieldUI('durationS').first().inputValue(),'15');
  await fieldUI('scheduleName').fill('Alternate');await click('Save as new');
  await w.getByText(/Saved Alternate/).waitFor();
  const alt=await fieldUI('savedSchedule').inputValue();
  assert.ok(alt&&alt!=='plan');
  await fieldUI('durationS').first().fill('12');await click('Update schedule');
  await fieldUI('savedSchedule').selectOption('plan');await click('Load saved');
  assert.equal(await fieldUI('durationS').first().inputValue(),'15');
  await fieldUI('savedSchedule').selectOption(alt);await click('Load saved');
  assert.equal(await fieldUI('durationS').first().inputValue(),'12');
  await click('Build schedule');await w.getByText(/scheduled · 1 rejected/).first().waitFor();
  await click('Remove saved');await w.getByText(/Removed Alternate/).waitFor();
  assert.equal(await fieldUI('savedSchedule').locator('option').count(),2);
  assert.deepEqual(errors,[]);
  const evidence={source,stableTask:other,outputs:job.total,offeredS:40,scheduledS:30,updatedS:15,initialMB:120,
    updatedMB:60,frozenPreserved:true,refreshAfterEvent:true,roundtrip:true,gui:['load','save as','update','compute','remove'],errors};
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'named-schedules.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log('Named schedules verified',JSON.stringify(evidence));
}finally{if(errors.length)console.error(errors);await close();}
