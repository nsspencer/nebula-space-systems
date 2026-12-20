import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {uploadArtifact,downloadArtifact} from '../agent-client.mjs';
import {setupCampaign} from './engineering-automation-case.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/engineering';
await mkdir(folder,{recursive:true});
const {client,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response}).slice(0,900));
  revision=response.revision;
  return response.data;
};
const compare=args=>call('of_engineering',args);
const batch=(commands,mode='commit')=>call('of_commands',{revision,mode,document:{version:1,commands}});
const wait=async(job,state='complete')=>{
  const end=Date.now()+80000;
  while(Date.now()<end){
    const status=await call('of_job',{job});
    if(status.state!=='running'){
      assert.equal(status.state,state,JSON.stringify(status.error));
      return status;
    }
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  throw Error('Timed out waiting for '+job);
};
async function run(args,name='of_engineering'){
  const {id:job}=await call(name,args);
  await wait(job);
  return {...await call('of_results',{job,count:1000}),job};
}
const table=(job,table)=>run({mode:'table',job,table});
try{
  await connect();
  await call('of_status');
  const {scenario,study,commands}=setupCampaign((await call('of_catalog',{section:'studyConfig'})).rows);
  const {start,end,name}=scenario;
  await call('of_new',{revision,name,start,end,epoch:start});
  await batch(commands);
  const detail=await compare({mode:'inspect',query:'fasteners'});
  assert.ok(detail.paths.rows.some(i=>i.path==='qualification.mechanics.fasteners'&&i.baseline===4));
  assert.equal(detail.study.draws,study.draws);
  const {estimate}=await compare({mode:'estimate'});
  assert.equal(estimate.evaluations,study.draws*2);
  const {id:job}=await compare({mode:'run',pauseAfter:3});
  const pause=await wait(job,'paused');
  assert.equal(pause.completed,3);
  const abort=await compare({mode:'run'});
  await call('of_job',{job:abort.id,action:'cancel'});
  await wait(abort.id,'cancelled');
  const file=await compare({mode:'checkpoint',job});
  const chunks=[];
  await downloadArtifact(client,file,chunk=>chunks.push(chunk));
  const data=Buffer.concat(chunks);
  const bad=JSON.parse(data);
  const stateDigest=createHash('sha256').update(JSON.stringify(bad.state)).digest('hex');
  assert.equal(stateDigest,bad.sha256);
  assert.equal(JSON.stringify(bad),data.toString());
  bad.state.rows[0].trial.pass=!bad.state.rows[0].trial.pass;
  const damaged=await uploadArtifact(client,'checkpoint',Buffer.from(JSON.stringify(bad)));
  const corrupt=await client.call('of_engineering',{mode:'resume',transfer:damaged.transfer});
  assert.equal(corrupt.error?.code,'INVALID_ARGUMENT');
  const {transfer}=await uploadArtifact(client,'checkpoint',data);
  const resumed=await run({mode:'resume',transfer});
  assert.equal(resumed.summary.run.settings.resumedTrials,pause.completed);
  assert.equal(resumed.summary.run.settings.checkpointSha256,stateDigest);
  assert.deepEqual(resumed.rows.map(r=>[r.design,r.passPct,r.feasible]),[['Reinforced',100,true],['Reference',0,false]]);
  const baseline=await run({mode:'run',table:'trials'});
  const trials=await table(resumed.job,'trials');
  assert.deepEqual(trials.rows,baseline.rows);
  const fromMemory=await run({mode:'resume',job,table:'trials'});
  assert.equal(fromMemory.summary.run.settings.checkpointSha256,stateDigest);
  assert.deepEqual(fromMemory.rows,baseline.rows);
  const tables={};
  for(const key of ['summary','trials','designs','gates','convergence','paired','sensitivity']){
    const result=key==='summary'?resumed:key==='trials'?trials:await table(resumed.job,key);
    const rows=result.rows;
    assert.ok(rows.length>0,key);
    for(const other of [baseline,fromMemory]){
      const original=key==='trials'?other:await table(other.job,key);
      assert.deepEqual(rows,original.rows,key);
      assert.deepEqual(result.summary.table.columns,original.summary.table.columns,key);
    }
    tables[key]=rows;
  }
  const {paging}=resumed.summary.run;
  assert.equal(paging.raw.rows,trials.total);
  assert.equal(paging.trials.rows,trials.total);
  assert.equal(paging.gates.rows,tables.gates.length);
  assert.ok(paging.gates.pages>1);
  assert.ok(paging.rankingBytes*10<paging.raw.bytes);
  for(const stats of [paging.raw,paging.trials,paging.gates]){
    assert.ok(stats.peakPageRows<=paging.pageRows);
    assert.ok(stats.peakPageBytes<=paging.pageBytes);
  }
  assert.equal(tables.paired[0].pairs,study.draws);
  assert.ok(tables.gates.some(x=>x.id==='MOUNT'&&x.status==='fail'));
  const csv=await call('of_export',{job:trials.job,kind:'csv',count:trials.total});
  assert.match(csv.text,/minBatteryPct/);
  const original=revision;
  const choice={job:resumed.job,revision,design:'Reinforced'};
  const failed=await compare({...choice,design:'Reference',mode:'preview'});
  assert.ok(failed.warning);
  const preview=await compare({...choice,mode:'preview'});
  assert.equal(preview.changes.length,3);
  assert.equal(revision,original);
  const deny=await client.call('of_engineering',{...choice,mode:'promote',token:failed.token});
  assert.equal(deny.error?.code,'INVALID_ARGUMENT');
  const promoted=await compare({...choice,mode:'promote',token:preview.token});
  assert.notEqual(revision,original);
  assert.equal(promoted.scenario.name,preview.name);
  assert.equal((await wait(resumed.job)).current,false);
  const path=await compare({mode:'inspect',query:'qualification.mechanics.fasteners'});
  assert.equal(path.paths.rows[0].baseline,12);
  const stale=await client.call('of_engineering',{...choice,revision,mode:'preview'});
  assert.equal(stale.error?.code,'STALE');
  const mismatch=await client.call('of_engineering',{mode:'resume',transfer});
  assert.equal(mismatch.error?.code,'STALE');
  await call('of_history',{revision,direction:'undo'});
  assert.equal((await wait(resumed.job)).current,true);
  assert.deepEqual(errors,[]);
  const evidence={estimate,paused:pause.completed,identicalTrials:trials.total,resumed:['file','session'],
    comparedTables:Object.keys(tables),paging,checkpointSha256:stateDigest,
    summary:resumed.rows,tables:resumed.summary.tables,paired:tables.paired,changes:preview.changes,
    inputSha256:resumed.summary.run.settings.inputSha256,damaged:corrupt.error.code,token:deny.error.code,stale:stale.error.code,
    promoted:promoted.scenario.name,undo:true};
  await writeFile(join(folder,'engineering.json'),JSON.stringify(evidence,null,2)+'\n');
  await writeFile(join(folder,'trials.csv'),csv.text);
  console.log('Engineering',pause.completed,'paused,',trials.total,'reproduced,',preview.changes.length,'promoted edits');
}finally{
  if(errors.length)console.error(errors.slice(0,4));
  await close();
}
