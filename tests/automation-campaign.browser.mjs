import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {uploadArtifact} from '../agent-client.mjs';
import {epoch,day,chaser,reference,circle,circularReference,expectedMetres} from './campaign-case.mjs';

const orekit=JSON.parse(await readFile(new URL('../validation/inputs/mission-rendezvous.json',import.meta.url)));
const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/campaign';
await mkdir(folder,{recursive:true});
const {client,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response}).slice(0,900));
  revision=response.revision;
  return response.data;
};
const campaign=args=>call('of_campaign',args);
const batch=(commands,mode='commit')=>call('of_commands',{revision,mode,document:{version:1,commands}});
const wait=async(job,state='complete')=>{
  const end=Date.now()+60000;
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
async function run(args){
  const {id:job}=await campaign(args);
  await wait(job);
  return {...await call('of_results',{job,count:100}),job};
}
const table=(job,table)=>run({mode:'table',job,table});
async function rejected(args,code){
  const response=await client.call('of_campaign',args);
  assert.equal(response.ok,false);
  assert.equal(response.error.code,code,JSON.stringify(response.error));
}
try{
  await connect();
  await call('of_status');
  await call('of_new',{revision,name:'Rendezvous and calibration',start:epoch,end:epoch+day*7,epoch});
  await batch([chaser,reference]);
  const id=chaser.id;
  const inspect=await campaign({mode:'inspect',id,reference:reference.id});
  assert.ok(inspect.controls.some(c=>c.unit==='m/s'));
  const profile=inspect.rendezvous;
  await rejected({mode:'targeting',id},'NO_PROFILE');
  await rejected({mode:'targeting',id,profile:{...profile,iterations:0}},'INVALID_ARGUMENT');
  const bad=await run({mode:'targeting',id,profile:{...profile,iterations:1}});
  assert.equal(bad.rows[0].success,false);
  await rejected({mode:'proposal',job:bad.job},'NO_SOLUTION');
  const cancelled=await campaign({mode:'targeting',id,profile});
  await call('of_job',{job:cancelled.id,action:'cancel'});
  await wait(cancelled.id,'cancelled');
  const correction=await run({mode:'targeting',id,profile});
  const row=correction.rows[0];
  assert.ok(row.success,row.reason);
  assert.equal(row.rank,12);
  const massKg=Math.abs(row.finalKg-orekit.finalMassKg),dvMps=Math.abs(row.deltaVMps-orekit.deltaVMps);
  assert.ok(massKg<2e-6&&dvMps<5e-5);
  assert.ok(Math.abs(row.rocketEquationErrorKg)<1e-11);
  const trace=await table(correction.job,'history');
  assert.ok(trace.rows[0].norm>trace.rows.at(-1).norm);
  const goals=await table(correction.job,'goals'),controls=await table(correction.job,'controls');
  assert.equal(goals.rows.length,6);
  assert.ok(goals.rows.every(g=>g.pass));
  assert.ok((await table(correction.job,'continuity')).rows[0].pass);
  assert.ok((await table(correction.job,'paths')).rows[0].pass);
  const expectedControls=[...orekit.departureRICHatMps,...orekit.arrivalRICHatMps];
  const maxBurnErrorMps=Math.max(...controls.rows.map((r,i)=>Math.abs(r.solved-expectedControls[i])));
  assert.ok(maxBurnErrorMps<5e-5);
  const csv=await call('of_export',{kind:'csv',job:trace.job,count:100});
  assert.match(csv.text,/residual_0/);
  await batch([circle]);
  assert.equal((await wait(correction.job)).current,true);
  const before=revision;
  const proposal=await campaign({mode:'proposal',job:correction.job});
  assert.equal(revision,before);
  await batch(proposal.document.commands,'preview');
  assert.equal(revision,before);
  await batch(proposal.document.commands);
  assert.notEqual(revision,before);
  assert.equal((await wait(trace.job)).current,false);
  await rejected({mode:'proposal',job:correction.job},'STALE');
  const saved=await run({mode:'targeting',id});
  assert.ok(saved.rows[0].success);
  const drift=Math.abs(saved.rows[0].deltaVMps-row.deltaVMps);
  assert.ok(drift<1e-6);

  const text=circularReference(),product=new Blob([text]);
  const {transfer,sha256}=await uploadArtifact(client,'reference',product);
  const job=await run({mode:'forecast',aliases:'Arc = Truth',references:[{name:'control.oem',transfer}],table:'checks'});
  const runInfo=job.summary.run;
  assert.equal(runInfo.files.references[0].sha256,sha256);
  assert.equal(runInfo.origin,'active');
  assert.equal(runInfo.scored,3);
  assert.equal(runInfo.issues,2);
  assert.ok(!JSON.stringify(job).includes('CCSDS_OEM_VERS'));
  const result=job.rows.map(r=>r.metres);
  assert.deepEqual(job.rows.map(r=>r.day),[1,3,7]);
  const errorM=Math.max(...result.map((m,i)=>Math.abs(m-expectedMetres[i])));
  assert.ok(errorM<1e-4);
  assert.equal((await table(job.job,'issues')).total,2);
  assert.equal((await table(job.job,'gaps')).total,0);
  const forecastCSV=await call('of_export',{kind:'csv',job:job.job,count:3});
  assert.match(forecastCSV.text,/metres/);
  await call('of_transfer',{action:'drop',transfer});
  const project=await call('of_export',{kind:'project',private:true});
  const archived=await run({mode:'forecast',aliases:'Arc=Truth',scenarios:[{name:'archive.json',text:project.text}],
    references:[{name:'truth.oem',text}]});
  assert.equal(archived.summary.run.origin,'uploaded');
  assert.deepEqual(result,[archived.rows[0].day1M,archived.rows[0].day3M,archived.rows[0].day7M]);
  await batch([{action:'insert',kind:'point',id:'point:extra',spec:{label:'Observer',latitude:30,longitude:15}}]);
  assert.equal((await wait(job.job)).current,true);
  await batch([{...circle,action:'replace',spec:{...circle.spec,perigeeKm:570}}]);
  assert.equal((await wait(job.job)).current,false);
  assert.equal((await wait(archived.job)).current,true);
  assert.deepEqual(errors,[]);
  const evidence={orekitFixture:orekit.orekitJPype,deltaVMps:row.deltaVMps,iterations:row.iterations,rank:row.rank,
    differences:{massKg,dvMps,maxBurnErrorMps,replayMps:drift},closedForm:{errorM,expectedMetres,result,sha256},
    checks:['failure rejected','cancellation','stale proposal rejected','preview and commit','saved profile rerun',
      'UTF-8 reference upload','active and imported forecast agreement','missing reference issues','selective invalidation']};
  await writeFile(join(folder,'campaign.json'),JSON.stringify(evidence,null,2)+'\n');
  await writeFile(join(folder,'search.csv'),csv.text);
  await writeFile(join(folder,'forecast.csv'),forecastCSV.text);
  console.log('Paired targeting and forecast',evidence);
}finally{
  if(errors.length)console.error(errors.slice(0,4));
  await close();
}
