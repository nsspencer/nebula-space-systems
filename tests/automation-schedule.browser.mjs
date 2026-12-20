import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {openLab} from '../agent-lab.mjs';
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/schedule';
const c=await openLab();
let revision;
async function call(name,args={}){
  const reply=await c.call(name,args);
  assert.equal(reply.ok,true,JSON.stringify(reply.error));revision=reply.revision;
  return reply.data;
}
async function finish(job){
  const limit=Date.now()+60000;
  while(job.state==='running'){
    assert.ok(Date.now()<limit);await new Promise(r=>setTimeout(r,50));
    job=await call('of_job',{job:job.id});
  }
  assert.equal(job.state,'complete',JSON.stringify(job.error));
  return call('of_results',{job:job.id,count:100});
}
try{
  const {scenario,document}=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{revision,...scenario});
  const [site,vehicle]=document.commands;
  const second=structuredClone(vehicle);second.id='sat:3000000702';second.spec.name='Alternate';
  const event={action:'insert',kind:'component',id:'access1',spec:{op:'window',name:'Booked time',params:{startSeconds:600,endSeconds:720}}};
  const batch=commands=>call('of_commands',{revision,mode:'commit',document:{version:1,commands}});
  await batch([site,vehicle,second,event]);
  const recipe={budget:{stepS:1,chargeW:0,initialWh:80,guardS:2},tasks:[vehicle,second].map((v,i)=>({
    owner:v.id,station:site.id,name:'Task '+i,priority:i?9:2,powerW:36,durationS:65,rateMBs:.5,event:event.id
  }))};
  const estimate=await call('of_schedule',{mode:'estimate',recipe});
  const outcome=await finish(await call('of_schedule',{mode:'run',recipe}));
  assert.equal(outcome.summary.rejected,1);assert.equal(outcome.summary.accepted,1);
  const selected=outcome.rows.find(r=>r.accepted);
  assert.equal(selected.index,1);
  assert.equal(selected.start,scenario.start+600000);
  assert.equal(selected.end,scenario.start+665000);
  assert.ok(Math.abs(selected.afterWh-79.35)<1e-10);
  assert.equal(selected.afterMB,32.5);
  const spec={job:outcome.job.id,prefix:'approved',taskIndex:1,revision};
  const preview=await call('of_schedule',{...spec,mode:'preview'});
  assert.equal(revision,spec.revision);
  const added=await call('of_schedule',{...spec,mode:'commit'});
  assert.deepEqual(preview.added,added.added);
  const published=await finish(await call('of_run',{request:{mode:'intervals',id:added.id,stepSeconds:1}}));
  const yes=published.rows.find(r=>r.set==='yes');
  assert.equal(yes.start,selected.start);assert.equal(yes.end,selected.end);
  const aggregate=await finish(await call('of_transform',{mode:'run',sources:[{job:spec.job,id:'plan'}],spec:{
    version:1,filters:[{column:'accepted',op:'eq',value:true}],aggregates:[{id:'duration',op:'sum',column:'duration'}]}}));
  assert.equal(aggregate.rows[0].duration,65);
  await batch([{...event,action:'replace',spec:{...event.spec,params:{startSeconds:650,endSeconds:720}}}]);
  assert.equal((await call('of_job',{job:spec.job})).current,false);
  const stale=await c.call('of_schedule',{...spec,prefix:'again',mode:'commit',revision});
  assert.equal(stale.error.code,'STALE');
  await mkdir(out,{recursive:true});
  await writeFile(out+'/case.json',JSON.stringify({estimate,outcome,published,aggregate,stale},null,2));
  console.log('Conflict resolved. Published',aggregate.rows[0].duration,'s ·',selected.afterWh,'Wh ·',selected.afterMB,'MB');
}finally{await c.close()}
