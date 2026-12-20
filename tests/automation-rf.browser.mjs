import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {epoch,scenario,setup,settings,mapFor} from './rf-automation-case.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/rf';
await mkdir(folder,{recursive:true});
const {client,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,args,error:response.error??response}).slice(0,1500));
  revision=response.revision;
  return response.data;
};
const rf=args=>call('of_rf',args);
const batch=(commands,mode='commit')=>call('of_commands',{revision,mode,document:{version:1,commands}});
const wait=async(job,state='complete')=>{
  const end=Date.now()+60000;
  while(Date.now()<end){
    const status=await call('of_job',{job});
    if(status.state!=='running'){
      assert.equal(status.state,state,JSON.stringify(status.error));
      return status;
    }
    await new Promise(resolve=>setTimeout(resolve,35));
  }
  throw Error('Timed out waiting for '+job);
};
async function run(args,name='of_rf'){
  const {id:job}=await call(name,args);
  await wait(job);
  return {...await call('of_results',{job,count:500}),job};
}
const table=(job,table)=>run({mode:'table',job,table});
async function configure(domain,settings){
  const before=revision;
  const draft=await rf({mode:'configure',domain,settings});
  assert.equal(revision,before);
  await batch(draft.document.commands,'preview');
  assert.equal(revision,before);
  await batch(draft.document.commands);
  return draft.settings;
}
try{
  await connect();
  await call('of_status');
  await call('of_new',{revision,...scenario});
  await batch(setup);
  const {paths}=await rf({mode:'inspect'});
  assert.equal(paths.length,3);
  const config=settings(paths);
  assert.equal((await client.call('of_rf',{mode:'estimate',domain:'spectrum',
    settings:{...config.spectrum,sources:[paths[1].id]}})).error.code,'INVALID_RF');
  const profiles={};
  for(const [domain,settings] of Object.entries(config))profiles[domain]=await configure(domain,settings);
  const saved=(await rf({mode:'inspect'})).saved;
  for(const domain of Object.keys(config))assert.deepEqual(saved[domain],profiles[domain]);
  const spectrum=await run({mode:'run',domain:'spectrum',time:epoch+30000});
  const bins=await table(spectrum.job,'bins');
  const matrix=await table(spectrum.job,'waterfall');
  const contributors=await table(spectrum.job,'contributors');
  assert.equal(bins.total,64);
  assert.equal(matrix.total,20);
  assert.ok(spectrum.rows[0].active);
  assert.equal(contributors.total,2);
  const integrated=10*Math.log10(bins.rows.reduce((sum,b)=>sum+10**(b.value/10),0));
  const differenceDb=Math.abs(integrated-spectrum.rows[0].integratedDbm);
  assert.ok(differenceDb<1e-9);
  const visible=await run({mode:'run',domain:'spectrum',seek:true,time:epoch});
  assert.ok(visible.rows[0].active);
  const study=await run({mode:'run',domain:'study'});
  const studyDraws=await table(study.job,'draws');
  assert.equal(study.total,3);
  assert.equal(studyDraws.total,24);
  const estimate=await rf({mode:'estimate',domain:'campaign'});
  assert.equal(estimate.cases,3);
  const cancelled=await rf({mode:'run',domain:'campaign'});
  await call('of_job',{job:cancelled.id,action:'cancel'});
  await wait(cancelled.id,'cancelled');
  const operations=await run({mode:'run',domain:'operations'});
  const windows=await table(operations.job,'windows');
  assert.equal(operations.total,2);
  assert.ok(windows.total>=3);
  for(const id of ['schedule','locks','observations','differences','accuracy','reasons'])
    assert.ok((await table(operations.job,id)).total>0,id);
  const campaign=await run({mode:'run',domain:'campaign',table:'cases'});
  assert.equal(campaign.total,3);
  assert.deepEqual(campaign.rows.map(r=>r.jointPct),[100,25,0]);
  const draws=await table(campaign.job,'draws');
  const repeated=await run({mode:'run',domain:'campaign',table:'draws'});
  assert.deepEqual(draws.rows,repeated.rows);
  assert.equal(draws.total,24);
  for(const d of draws.rows){
    assert.equal(d.shortestS,Math.min(d.lock_0,d.lock_1));
    assert.equal(d.success,d.shortestS+1e-9>=config.operations.requirement);
    assert.equal(d.factor_shared,draws.rows[d.draw-1].factor_shared);
  }
  const exported=await call('of_export',{kind:'csv',job:draws.job,count:24});
  assert.match(exported.text,/factor_shared/);
  const passing=await run({mode:'run',sources:[{id:'draws',job:draws.job}],spec:{version:1,
    filters:[{column:'success',op:'eq',value:true}],select:[{column:'draw'},{column:'shortestS'}]}},'of_transform');
  assert.equal(passing.total,draws.rows.filter(r=>r.success).length);
  const grid=await rf({mode:'map',map:mapFor(paths[0].id)});
  assert.equal(grid.estimate.sites,9);
  await batch(grid.document.commands);
  const map=await run({request:grid.request},'of_run');
  assert.equal(map.total,9);
  assert.equal((await wait(spectrum.job)).current,true);
  assert.equal((await wait(draws.job)).current,true);
  await configure('operations',{seed:900});
  assert.equal((await wait(draws.job)).current,false);
  assert.equal((await wait(study.job)).current,true);
  await configure('spectrum',{spanMHz:12});
  assert.equal((await wait(spectrum.job)).current,false);
  const validation=await run({mode:'run',domain:'validation'});
  assert.equal(validation.summary.run.failed,0);
  assert.ok(validation.summary.run.checks>0);
  assert.deepEqual(errors,[]);
  const evidence={spectrum:{bins:bins.total,frames:matrix.total,contributors:contributors.total,differenceDb},
    study:{cases:study.total,draws:studyDraws.total},operations:operations.rows,campaign:campaign.rows,
    gates:windows.rows,repeatedDraws:repeated.total,passingDraws:passing.total,mapSites:map.total,
    referenceChecks:validation.summary.run.checks,failed:validation.summary.run.failed,
    checks:['receiver mismatch rejected','settings preview and save','visible frame seek','campaign cancellation',
      'shared factors','draws exported and filtered','selective invalidation']};
  await writeFile(join(folder,'radio.json'),JSON.stringify(evidence,null,2)+'\n');
  await writeFile(join(folder,'draws.csv'),exported.text);
  console.log('RF paired browser',evidence.spectrum,evidence.repeatedDraws,'draws,',evidence.referenceChecks,'reference checks');
}finally{
  if(errors.length)console.error(errors.slice(0,4));
  await close();
}
