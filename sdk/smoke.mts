// End-to-end, runs only the local isolated SDK headless workspace.
import {strict as assert} from 'node:assert';
import {Session,NebulaError} from './index.mts';

const session=await Session.open({headless:true,grants:['read','write','run','export'],signal:AbortSignal.timeout(60000)});
try{
  const info=await session.status();
  assert.equal(info.data.scenario.records,0);
  assert((await session.tools()).some(t=>t.name==='of_run'));
  const examples=await session.call('of_catalog',{section:'examples'});
  const item=(examples.data as {rows:any[]}).rows.find(row=>row.title==='Look angle report');
  const fresh=await session.call('of_new',{...item.scenario,revision:info.revision});
  const plan=await session.preview(item.document,fresh.revision);
  await plan.commit();
  await assert.rejects(plan.commit(),e=>e instanceof NebulaError&&e.code==='STALE');
  const job=await session.wait(await session.run({id:'angles',stepSeconds:10}),{signal:AbortSignal.timeout(45000)});
  let count=0;
  for await(const page of session.pages(job,75)){assert.equal(page.offset,count);count+=page.rows.length;}
  assert.equal(count,361);
  const current=await session.status();
  const frozen=await session.call('of_reports',{action:'freeze',mode:'commit',job:job.id,revision:current.revision,name:'SDK sample'});
  const chunks:Uint8Array[]=[];
  await session.pack(chunk=>chunks.push(chunk),{includePrivate:true});
  await session.restore(Buffer.concat(chunks),frozen.revision);
  const restored=await session.status();
  assert.equal(restored.data.scenario.records,1);
  console.log('Headless TypeScript: preview, commit, stale rejection,',count,'rows, pack and restore',restored.data.scenario.name);
}finally{session.close();}
