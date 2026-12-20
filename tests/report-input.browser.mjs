import assert from 'node:assert/strict';
import {automationFixture} from './automation-fixture.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/report-input';
await mkdir(out,{recursive:true});
const {client,page,connect,errors,close}=await automationFixture();
const pane=page.locator('#sd-designer');
const button=name=>pane.getByRole('button',{name,exact:true});
const file=async(name)=>{
  const [item]=await Promise.all([page.waitForEvent('download'),button(name).click()]);
  return readFile(await item.path(),'utf8');
};
let revision;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.equal(reply.ok,true,JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
async function finish(name,args){
  let job=await call(name,args);
  const deadline=Date.now()+50000;
  while(job.state==='running'){
    assert.ok(Date.now()<deadline);
    await page.waitForTimeout(50);job=await call('of_job',{job:job.id});
  }
  assert.equal(job.state,'complete',JSON.stringify(job.error));
  return call('of_results',{job:job.id,count:10000});
}
try{
  const wf=page.locator('#of-workflow'),q=k=>wf.locator('[data-'+k+']');
  await page.locator('#st-workflow-start').click();
  await q('file').setInputFiles('output/Automation/confirmation/Harbor.workflow.json');
  await wf.locator('[data-state=checked]').waitFor();
  await q('run').click();
  await wf.locator('[data-state=complete]').waitFor({timeout:50000});
  await q('select').selectOption('r5');
  await q('design').click();
  await button('Run design').click();
  await pane.locator('tbody tr').first().waitFor();
  const lines=(await file('JSONL')).trim().split('\n').flatMap(line=>JSON.parse(line).rows);
  assert.equal(lines.length,181);
  assert.ok(Number.isFinite(lines[0].initial3dM));
  assert.equal(lines[61].arc,'prediction');
  const exported=JSON.parse(await file('Export script with private data'));
  assert.equal(exported.arguments.sources[0].dataset.rows.length,181);
  await writeFile(out+'/portable.json',JSON.stringify(exported));
  await button('Graph').click();
  await pane.locator('canvas').first().waitFor();
  await page.waitForTimeout(400);
  await pane.screenshot({path:out+'/orbit.png'});

  await button('Format page…').click();
  const formatter=page.locator('#studio-export');
  await formatter.getByRole('button',{name:'Report Designer…'}).click();
  await formatter.waitFor({state:'detached'});
  const other=pane.locator('[name=source1]');
  await other.waitFor();
  const file2=JSON.parse(await file('Export script with private data'));
  assert.equal(file2.arguments.sources.length,2);
  assert.equal(file2.arguments.sources[1].dataset.rows.length,181);
  assert.ok(file2.arguments.sources[1].dataset.time);
  await button('Run design').click();
  await pane.locator('canvas').first().waitFor();
  const both=(await file('JSONL')).trim().split('\n').flatMap(line=>JSON.parse(line).rows);
  assert.equal(both.length,181);
  assert.ok(Object.keys(both[0]).some(k=>k.startsWith('s2.')));
  await page.reload({waitUntil:'domcontentloaded'});
  await connect();
  const replay=await finish('of_design',exported.arguments);
  assert.deepEqual(replay.rows,lines);
  const {scenario,document}=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{revision,...scenario});
  await call('of_commands',{document,mode:'commit',revision});
  const base=await finish('of_run',{request:{id:'angles',stepSeconds:10}});
  const source={id:'measured',job:base.job.id};
  const args={sources:[source,{id:'live',request:{id:'angles',stepSeconds:10}}],
    spec:{version:1,align:{mode:'exact'},derive:[{id:'difference',formula:'x-y',refs:{x:'el',y:'live.el'},unit:'deg'}]}};
  const combined=await finish('of_design',args);
  assert.ok(combined.rows.length>0&&combined.rows.every(r=>r.difference===0));
  const field=doc=>call('of_commands',{mode:'commit',revision,document:{version:1,commands:[doc]}});
  await field({action:'insert',kind:'point',id:'point:unrelated',spec:{label:'Unused',latitude:1,longitude:3}});
  assert.equal((await call('of_job',{job:combined.job.id})).current,true);
  await field({action:'set',id:document.commands.find(x=>x.kind==='point').id,values:{latitude:12}});
  assert.equal((await call('of_job',{job:combined.job.id})).current,false);
  assert.equal((await client.call('of_design',args)).error.code,'STALE');
  source.allowHistorical=true;
  const history=await finish('of_design',args);
  assert.ok(history.rows.some(r=>Math.abs(r.difference)>1));
  assert.deepEqual(errors,[]);
  await writeFile(out+'/verified.json',JSON.stringify({downloaded:lines.length,replayed:replay.total,studioJoined:both.length,
    live:combined.total,unrelatedCurrent:true,staleRejected:true,historical:true,difference:history.rows[0].difference,
    units:replay.summary.table.columns.map(c=>[c.id,c.unit]),errors},null,2));
  console.log('Frozen workflow and Studio exports matched through Designer and API. Joined',combined.total,'samples.');
}catch(error){
  console.error('Designer',await pane.locator('.sd-notice').allTextContents(),errors.slice(-3));
  await page.screenshot({path:out+'/problem.png'});throw error;
}finally{await close()}
