import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {openLab} from '../agent-lab.mjs';
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/evidence';
const client=await openLab();
let revision;
const call=async(name,args={})=>{
  const r=await client.call(name,args);
  assert.ok(r.ok,JSON.stringify(r.error));revision=r.revision;return r.data;
};
const reports=(action,fields={})=>call('of_reports',{revision,action,mode:'commit',...fields});
async function finish(job){
  const limit=Date.now()+30000;
  while(job.state==='running'){
    assert.ok(Date.now()<limit);
    await new Promise(r=>setTimeout(r,40));job=await call('of_job',{job:job.id});
  }
  assert.equal(job.state,'complete',JSON.stringify(job.error));
  return call('of_results',{job:job.id,count:500});
}
try{
  const {document,scenario}=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{revision,...scenario});
  await call('of_commands',{revision,mode:'commit',document});
  const base=await finish(await call('of_run',{request:{id:'angles'},blockSize:19}));
  const request={job:base.job.id,name:'Ground reference',offset:16,count:163};
  const before=revision;
  await reports('freeze',{...request,mode:'preview'});assert.equal(revision,before);
  const snap=await reports('freeze',request);
  assert.equal(snap.count,163);
  const preview=async command=>call('of_commands',{revision,mode:'preview',document:{version:1,commands:[command]}});
  const span=await preview({action:'scenario',spec:{end:scenario.end+60000}});
  assert.ok(span.affected.includes('angles'));
  assert.ok(span.preserved.some(e=>e.id===snap.id));
  const renamed=await preview({action:'scenario',spec:{name:'New display name'}});
  assert.ok(!renamed.affected.includes('angles'));
  const extracted=await call('of_library',{action:'extract',id:'angles'});
  const tool=extracted.tool;
  assert.ok(tool.inputs.length===2&&!JSON.stringify(tool).includes('latitude'));
  await call('of_library',{action:'validate',tool});
  const roles=Object.fromEntries(tool.inputs.map(i=>[i.id,i.type==='satellite'?'sat:3000000701':'point:gs']));
  const bad=await client.call('of_library',{action:'bind',tool,bindings:{...roles,input1:'moon'}});
  assert.equal(bad.ok,false);
  const proposed=await call('of_library',{action:'bind',tool,bindings:roles});
  await call('of_commands',{mode:'commit',revision,document:proposed.document});
  assert.deepEqual((await finish(await call('of_run',{request:{id:proposed.id}}))).rows,base.rows);
  const style=await reports('saveStyle',{report:'angles',name:'Angles'});
  const site=document.commands[0];
  const other={...site,id:'point:other',spec:{...site.spec,label:'North',latitude:58}};
  const update=commands=>call('of_commands',{revision,mode:'commit',document:{version:1,commands}});
  await update([other,{...site,id:'point:ridge',spec:{...site.spec,label:'Ridge',latitude:39.7,longitude:-105.2}}]);
  const horizon=await call('of_terrain',{id:'point:ridge'});
  assert.equal(horizon.document.commands[0].values.horizon.profile.split(';').length,360);
  assert.ok(horizon.peakDeg>0);
  await update(horizon.document.commands);
  const rebound=await reports('bindStyle',{id:style.id,name:'Another angle',bindings:{[site.id]:other.id}});
  const second=await finish(await call('of_run',{request:{id:rebound.id}}));
  assert.notDeepEqual(second.rows,base.rows);
  await update([{...site,action:'replace',spec:{...site.spec,latitude:39}}]);
  assert.equal((await client.call('of_reports',{action:'freeze',revision,mode:'commit',...request})).error.code,'STALE');
  const project=await call('of_export',{kind:'project',private:true});
  await call('of_import',{revision,text:project.text});
  const list=await call('of_reports',{action:'list'});
  assert.ok(list.rows.some(r=>r.id===style.id));
  const stored=await finish(await call('of_reports',{action:'read',id:snap.id}));
  assert.equal(stored.summary.frozen,true);
  assert.equal(stored.summary.table.run.revision,snap.revision);
  assert.deepEqual(stored.rows,base.rows.slice(16,179));
  const metadata=await call('of_reports',{action:'list',id:snap.id});
  await reports('remove',{id:snap.id});
  assert.equal((await call('of_job',{job:stored.job.id})).current,false);
  await call('of_history',{revision,direction:'undo'});
  assert.equal((await call('of_job',{job:stored.job.id})).current,true);
  await mkdir(out,{recursive:true});await writeFile(out+'/evidence.json',JSON.stringify({list,metadata,style,rebound,horizon,tool,verified:stored.total},null,2));
  console.log('Rebound a style, preserved',stored.total,'rows, verified exact data after reload and rejected a stale snapshot.');
}finally{await client.close()}
