import {openLab} from '../agent-lab.mjs';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/controls';
const c=await openLab();
let revision;
const call=async(name,args={})=>{
  const reply=await c.call(name,args);
  assert.equal(reply.ok,true,JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
};
async function control(mode,options,baseline){
  let job=await call('of_controls',{mode,options,baseline});
  const deadline=Date.now()+120000;
  while(job.state==='running'){
    assert.ok(Date.now()<deadline);
    await new Promise(r=>setTimeout(r,100));
    job=await call('of_job',{job:job.id});
  }
  assert.equal(job.state,'complete',JSON.stringify(job.error));
  const record=await call('of_results',{job:job.id,count:2000});
  assert.ok(record.total>0);assert.equal(record.total,record.rows.length);
  return record;
}
try{
  const original=await call('of_compute',{mode:'inspect'});
  const config=await call('of_compute',{mode:'configure',revision,settings:{engine:'js',parallel:'never',tileSize:256,studyBatch:4}});
  assert.equal(config.workers,1);
  const invalid=await c.call('of_compute',{mode:'configure',revision,settings:{engine:'js',tileSize:999999}});
  assert.equal(invalid.error.path,'settings.tileSize');
  const catalog=await call('of_controls',{mode:'catalog'});
  assert.ok(catalog.presets.quick.length);
  const first=await control('validation',{selected:['geometry']});
  assert.equal(first.summary.summary.status,'pass');
  const current=await control('validation',{selected:['geometry']},first.job.id);
  assert.equal(current.summary.summary.matched,first.total);
  for(const row of current.rows)assert.equal(row.delta,0);
  const gmat=await control('gmat',{});
  assert.equal(gmat.summary.summary.failures,0);assert.ok(gmat.summary.summary.gates>0);
  const annual=await control('annual',{id:'daily',day:7});
  assert.ok(annual.rows.some(r=>r.day===7&&Number.isFinite(r.positionM)));
  const {document,scenario}=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{revision,...scenario});
  await call('of_commands',{mode:'commit',document,revision});
  const finished=async job=>{
    const stop=Date.now()+60000;
    while(job.state==='running'){
      assert.ok(Date.now()<stop);await new Promise(r=>setTimeout(r,40));
      job=await call('of_job',{job:job.id});
    }
    assert.equal(job.state,'complete',JSON.stringify(job.error));
    return call('of_results',{job:job.id,count:500});
  };
  const comparison=await finished(await call('of_precision',{mode:'sampling',id:'angles',stepSeconds:80,axis:'sample'}));
  assert.ok(comparison.rows.length>0);
  assert.equal(comparison.compute.engine,'js');
  const proposal=await call('of_precision',{mode:'proposal',job:comparison.job.id,id:'refined-angles'});
  assert.equal(proposal.document.commands[0].spec.stepSeconds,40);
  await call('of_commands',{revision,mode:'commit',document:proposal.document});
  const study=await finished(await call('of_study',{mode:'start',recipe:{method:'grid',stepSeconds:60,dimensions:[
    {node:'sat:3000000701',key:'perigeeKm',values:[450,500,550]}],metrics:[{node:'el',stat:'mean',direction:'max'}]}}));
  const axes=await call('of_precision',{mode:'axes',job:study.job.id});assert.ok(axes.axes.sample);
  const decisions=await finished(await call('of_precision',{mode:'trade',axis:'sample',job:study.job.id}));
  assert.equal(decisions.summary.summary.cost.reusedOriginal,true);
  const cases=await finished(await call('of_precision',{mode:'table',job:decisions.job.id,table:'cells'}));
  assert.equal(decisions.rows.length,3);
  assert.ok(cases.rows.length>0);
  const reverted=await call('of_compute',{mode:'reset',revision});
  assert.deepEqual(original,reverted);
  await mkdir(out,{recursive:true});
  await writeFile(out+'/controls.json',JSON.stringify({config,catalog,first,current,gmat,annual,comparison,decisions,cases},null,2));
  console.log('Geometry',current.total,'metrics,',current.summary.summary.checks,'checks. GMAT fixture',gmat.summary.summary.gates,'gates. Annual day 7',annual.rows.find(r=>r.day===7).positionM,'m.');
}finally{await c.close()}
