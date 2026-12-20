import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {stageFile} from './coverage-stage-fixture.mjs';
import {downloadArtifact,uploadArtifact} from '../agent-client.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/trades';
const {client,connect,disconnect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const reply=await client.call(name,args);
  assert.ok(reply.ok,JSON.stringify({name,error:reply.error??reply}).slice(0,800));
  revision=reply.revision;
  return reply.data;
};
async function denied(args,code){
  const reply=await client.call('of_trades',args);
  assert.equal(reply.ok,false,JSON.stringify(reply).slice(0,700));
  assert.equal(reply.error.code,code,JSON.stringify(reply.error));
}
async function wait(job,state='complete'){
  const deadline=Date.now()+45000;
  while(Date.now()<deadline){
    const status=await call('of_job',{job});
    if(status.state!=='running'){
      assert.equal(status.state,state,JSON.stringify(status));
      return status;
    }
    await new Promise(r=>setTimeout(r,25));
  }
  throw Error('Timed out waiting for '+job);
}
async function run(args,name='of_trades',count=50){
  const {id:job}=await call(name,args);
  await wait(job);
  return {...await call('of_results',{job,count}),job};
}
async function open(file){
  await call('of_status');
  await call('of_import',{revision,text:file});
}
const file=stageFile(false,true),id='coverage:coverage-1';
try{
  await connect([]);
  await denied({mode:'catalog'},'DENIED');
  await disconnect();
  await connect(['write','run']);
  await open(file);
  const catalog=await call('of_trades',{mode:'catalog',id});
  assert.equal(catalog.definitions[0].delivery,true);
  const [sweep,explicit]=catalog.examples;
  const notExportable=await call('of_trades',{...sweep,pauseAfter:1});
  await wait(notExportable.id,'paused');
  await denied({mode:'checkpoint',job:notExportable.id},'DENIED');
  await disconnect();
  await connect();
  await open(file);
  const estimate=await call('of_trades',{...sweep,mode:'estimate'});
  assert.equal(estimate.count,4);
  const pause=await call('of_trades',{...sweep,pauseAfter:2});
  assert.equal((await wait(pause.id,'paused')).completed,2);
  const backup=await call('of_trades',{mode:'checkpoint',job:pause.id});
  const parts=[];
  await downloadArtifact(client,backup,b=>parts.push(b));
  const data=Buffer.concat(parts);
  const local=await run({mode:'sweep',job:pause.id});
  const full=await run(sweep);
  assert.equal(full.total,4);
  assert.deepEqual(local.rows,full.rows);
  assert.equal(local.summary.run.revision,full.summary.run.revision);
  assert.equal(local.summary.run.inputSha256,estimate.inputSha256);
  const saved=await call('of_export',{kind:'json',job:full.job});
  assert.deepEqual(JSON.parse(saved.text).summary.run,full.summary.run);
  await disconnect();
  await connect();
  await open(file);
  await denied({mode:'sweep',job:pause.id},'NO_JOB');
  const corrupt=JSON.parse(data);
  corrupt.rows[0].meanCoveragePct=123;
  const bad=await uploadArtifact(client,'checkpoint',Buffer.from(JSON.stringify(corrupt)));
  await denied({mode:'sweep',transfer:bad.transfer},'INVALID_CHECKPOINT');
  const {transfer}=await uploadArtifact(client,'checkpoint',data);
  await denied({mode:'sweep',transfer,sweep:{parameter:'mask',values:[1,3]}},'STALE');
  const resumed=await run({mode:'sweep',transfer});
  assert.equal(resumed.summary.run.resumedCases,2);
  assert.deepEqual(resumed.rows,full.rows);
  for(const table of ['figures','sensitivity']){
    const details=await run({mode:'table',job:resumed.job,table});
    assert.ok(details.total>0);
  }
  const replay=await run({mode:'dispatch',job:resumed.job,index:0});
  assert.equal(replay.summary.run.parameters.perPlane,3);
  const coverage=await run({mode:'run',id},'of_coverage');
  const shared=await run({mode:'dispatch',job:coverage.job,priorities:[{satId:'3000000991',priority:9}],exact:true});
  assert.equal(shared.summary.run.reference.optimum.value,9);
  const {start,end}=shared.summary.run;
  const policies=Object.fromEntries(shared.rows.map(x=>[x.policy,x.value]));
  assert.equal(policies.priority,9);
  assert.equal(policies.deadline,1);
  const details={};
  for(const {id:table,total} of shared.summary.tables.slice(1)){
    const part=await run({mode:'table',job:shared.job,table},'of_trades',1);
    assert.equal(part.total,total);
    details[table]=total;
    if(table==='tasks'){
      assert.equal(part.next,1);
      const rest=await call('of_results',{job:part.job,offset:1,count:7});
      assert.equal(rest.next,null);
      const sorted=await run({mode:'run',sources:[{job:part.job,id:'tasks'}],
        spec:{version:1,filters:[{column:'status',op:'eq',value:'Delivered'}],
          select:[{column:'policy'},{column:'priority'},{column:'satId'}],
          sort:[{column:'priority',direction:'desc'}]}},'of_transform');
      assert.equal(sorted.total,4);
      assert.equal(sorted.rows[0].priority,9);
      const csv=await call('of_export',{kind:'csv',job:sorted.job});
      assert.match(csv.text,/3000000991/);
    }
  }
  const blocked=await run({mode:'dispatch',id,reservations:[{station:'station',start,end}]});
  assert.ok(blocked.rows.every(x=>x.backlogBytes===4e6&&x.receivedBytes===0&&x.delivered===0));
  assert.equal((await run({mode:'table',job:blocked.job,table:'reservations'})).rows[0].durationS,450);
  const reference=await run(explicit);
  assert.equal(reference.summary.run.reference.optimum.value,11);
  const heavy={mode:'sweep',id,sweep:{method:'latin',seed:40,samples:500,dimensions:[{parameter:'mask',min:5,max:44}]}};
  const pending=await call('of_trades',heavy);
  await call('of_job',{job:pending.id,action:'pause'});
  const paused=await wait(pending.id,'paused');
  assert.ok(paused.completed>0&&paused.completed<500);
  const cancel=await call('of_trades',{mode:'sweep',job:pending.id});
  await call('of_job',{job:cancel.id,action:'cancel'});
  await wait(cancel.id,'cancelled');
  await open(stageFile(true));
  assert.equal((await wait(resumed.job)).current,false);
  await denied({mode:'sweep',transfer},'STALE');
  await denied({mode:'dispatch',job:resumed.job,index:0},'STALE');
  assert.deepEqual((await call('of_results',{job:resumed.job})).rows,full.rows);
  assert.deepEqual(errors,[]);
  const evidence={cases:full.rows.map(({index,rank,spacecraft,requiredCount,meanCoveragePct})=>
    ({index,rank,spacecraft,requiredCount,meanCoveragePct})),inputSha256:estimate.inputSha256,
    recoveredCases:resumed.summary.run.resumedCases,checkpointBytes:backup.bytes,revision:full.summary.run.revision,
    policies,details,reference:shared.summary.run.reference,blockedBacklogBytes:blocked.rows[0].backlogBytes,
    explicitReference:reference.summary.run.reference,independentSessions:4,errors};
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'verified.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log('Browser coverage sweep, recovery, reservations and dispatch verified.',JSON.stringify(evidence));
}finally{await close();}
