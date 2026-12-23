// Measure the stdio bridge and real Studio in isolation from model inference.
import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
const {client,page,connect,errors,close}=await automationFixture({agentOnly:true});
let revision;
async function call(name,args={}){
  const r=await client.call(name,args);
  assert.ok(r.ok,name+' '+JSON.stringify(r.error));revision=r.revision;return r.data;
}
try{
  await connect(['write','run'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{...example.scenario,name:'Response time',revision});
  await call('of_commands',{mode:'commit',document:example.document,revision});
  const start=performance.now();
  const job=(await call('of_run',{request:{id:'angles'}})).id;
  assert.equal((await call('of_wait',{job})).state,'complete');
  const page1=await call('of_results',{job,count:5});
  assert.equal(page1.total,361);
  console.log('361 rows, run + wait + first read (ms)',Math.round(performance.now()-start));
  const queries=[['of_status',{}],['of_live',{}],['of_windows',{action:'list'}],['of_results',{job,count:5}]];
  const stats=[];
  for(let i=0;i<12;i++){
    let bytes=0;
    const t=performance.now();
    for(const [name,args] of queries)bytes+=JSON.stringify(await call(name,args)).length;
    stats.push({ms:performance.now()-t,bytes});
  }
  const sorted=stats.slice(2).sort((a,b)=>a.ms-b.ms);
  console.log('4 sequential reads, median ms, max ms, last chars',Math.round(sorted[5].ms),Math.round(sorted[9].ms),stats.at(-1).bytes);
  const compact=await call('of_status',{compact:true});
  assert.equal(compact.jobs[0].id,job);
  assert.equal(compact.scenario.name,'Response time');
  assert.ok(compact.visible.length);
  const t=performance.now();
  const run=await call('of_run',{request:{id:'angles'},previewRows:5,fresh:true});
  console.log('Single call with first 5 rows (ms)',Math.round(performance.now()-t),'compact status chars',JSON.stringify(compact).length);
  assert.equal(run.preview.next,5);
  assert.equal(run.preview.total,361);
  assert.deepEqual(run.preview.rows,page1.rows);
  assert.deepEqual((await call('of_wait',{job,previewRows:5})).preview.rows,page1.rows);
  const hit=await call('of_run',{request:{id:'angles'},previewRows:5});
  assert.ok(hit.reusedFrom);
  assert.deepEqual(hit.preview.rows,page1.rows);
  assert.equal((await client.call('of_run',{request:{id:'angles'},previewRows:-1})).ok,false);
  assert.deepEqual(errors,[]);
}finally{await close()}
