import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {automationFixture} from './automation-fixture.mjs';
import {downloadArtifact} from '../agent-client.mjs';
import {circle,epoch} from './campaign-case.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/benchmark';
await mkdir(folder,{recursive:true});
const {client,page,connect,disconnect,errors,close}=await automationFixture();
const workload={days:.5,stepSeconds:59.9996,hours:.02,spacing:10,fps:60,measureCancellation:true};
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response}).slice(0,900));
  revision=response.revision;
  return response.data;
};
const compute=args=>call('of_compute',args);
const denied=async(args,code='DENIED')=>{
  const result=await client.call('of_compute',args);
  assert.equal(result.error?.code,code,JSON.stringify(result).slice(0,700));
};
const stages=new Set();
async function wait(job,state='complete'){
  const stop=Date.now()+80000;
  let progress=0;
  while(Date.now()<stop){
    const row=await call('of_job',{job});
    if(row.state!=='running'){
      assert.equal(row.state,state,JSON.stringify(row.error));
      return row;
    }
    if(row.stage)stages.add(row.stage);
    assert.ok(row.progress>=progress);
    progress=row.progress;
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  throw Error('Timed out waiting for benchmark '+job);
}
async function run(args){
  const {id:job}=await compute(args);
  await wait(job);
  return {...await call('of_results',{job,count:10}),job};
}
const table=(job,table)=>run({mode:'table',job,table});
const policyKey=()=>page.evaluate(()=>localStorage.getItem('orbital.compute.v1'));
try{
  await connect(['run']);
  const original=await policyKey();
  await call('of_status');
  await denied({mode:'configure',revision,settings:{engine:'js'}});
  await denied({mode:'oem',job:'ungranted'});
  await denied({mode:'mixed',workload:{...workload,comparison:true}},'NO_COMPARISON');
  await denied({mode:'estimate',workload:{spacing:.001}},'INVALID_ARGUMENT');
  const estimate=await compute({mode:'estimate',workload});
  assert.equal(estimate.estimate.perPass.oemSamples,721);
  assert.equal(estimate.estimate.perPass.centers,648);
  const interrupted=await compute({mode:'mixed',workload});
  await call('of_job',{job:interrupted.id,action:'cancel'});
  await wait(interrupted.id,'cancelled');
  await disconnect();await connect();
  await call('of_status');
  await call('of_new',{revision,name:'Comparison scene',start:epoch,end:epoch+3600000,epoch});
  await call('of_commands',{revision,mode:'commit',document:{version:1,commands:[circle]}});
  const owner=await compute({mode:'inspect'});
  const temporary=await compute({mode:'configure',revision,settings:{engine:'js',tileSize:32,cacheMiB:8}});
  assert.equal(temporary.policy.engine,'js');
  const paired=await run({mode:'mixed',workload});
  assert.deepEqual(paired.rows.map(r=>r.phase),['Cold','Warm']);
  assert.ok(paired.rows.every(r=>!('comparisonFrames' in r)));
  assert.equal(paired.summary.run.identical,true);
  assert.equal(paired.summary.run.settings.compute.tileSize,32);
  assert.equal(paired.summary.run.restoredIdentically,true);
  const checkpoints=await table(paired.job,'cancellation');
  assert.ok(checkpoints.rows[0].restoredPairs>0);
  const grid=await table(paired.job,'grid');
  assert.equal(grid.rows[0].centers,648);
  assert.ok(grid.rows[1].cachedPairs>0);
  assert.equal(checkpoints.rows[0].resumedSha256,grid.rows[0].sha256);
  const arc=await table(paired.job,'export');
  assert.equal(arc.rows[1].samples,721);
  const csv=await call('of_export',{kind:'csv',job:grid.job,count:2});
  assert.match(csv.text,/cachedPairs/);
  const file=await compute({mode:'oem',job:paired.job});
  const parts=[];await downloadArtifact(client,file,part=>parts.push(part));
  const bytes=Buffer.concat(parts);
  assert.match(bytes.toString('utf8'),/REF_FRAME = GCRF/);
  const hash=createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash,arc.rows[1].sha256);
  assert.equal(original,await policyKey());
  const reset=await compute({mode:'reset',revision});
  assert.deepEqual(reset.policy,owner.policy);

  // The owner explicitly opens a scenario and adds a comparison using the GUI.
  await page.locator('#of-pair [data-open]').click();
  await page.locator('[data-menu=Utilities]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/Computation/}).click();
  const button=name=>page.locator('#sd-compute').getByRole('button',{name,exact:true});
  await button('Mixed load').click();
  await button('Add comparison map').click();
  await page.locator('#cp-mixed summary').filter({hasText:'Workload and display'}).click();
  for(const [name,k] of [['days','days'],['step','stepSeconds'],['hours','hours'],['spacing','spacing'],['fps','fps']]){
    await page.locator('#cp-mixed [name=mixed-'+name+']').fill(String(workload[k]));
  }
  await page.locator('#cp-mixed [name=mixed-cancel]').check();
  await button('Run mixed load').click();
  const [event]=await Promise.all([page.waitForEvent('download',{timeout:80000}),button('Save measurements').click({timeout:80000})]);
  const gui=JSON.parse(await readFile(await event.path(),'utf8'));
  const watched=await run({mode:'mixed',workload:{...workload,comparison:true}});
  const watchedGrid=await table(watched.job,'grid'),watchedExport=await table(watched.job,'export');
  assert.deepEqual(watchedGrid.rows.map(r=>r.sha256),gui.runs.map(r=>r.grid.sha256));
  assert.deepEqual(watchedExport.rows.map(r=>r.sha256),gui.runs.map(r=>r.export.sha256));
  assert.deepEqual(watched.rows.map(r=>r.phase),gui.runs.map(r=>r.phase));
  assert.ok(watched.rows.every(r=>Number.isFinite(r.comparisonFrames)));
  assert.ok(watched.rows.some(r=>r.comparisonFrames>0));
  assert.ok(stages.size>1);
  const slice=await call('of_results',{job:watchedGrid.job,offset:1,count:1});
  assert.deepEqual(slice.rows,[watchedGrid.rows[1]]);
  assert.equal(slice.next,null);
  assert.ok(!/battery|userAgent|concurrentInputs|p95Input|charging/.test(JSON.stringify(watched)));
  assert.equal(original,await policyKey());
  assert.deepEqual(errors,[]);
  const evidence={estimate:estimate.estimate,stages:[...stages],policyUnchanged:true,abort:true,
    temporaryGrid:grid.rows,restored:checkpoints.rows[0],oem:{samples:arc.rows[1].samples,bytes:bytes.length,sha256:hash},
    guiMatch:true,comparison:watched.rows,warnings:watched.summary.run.warnings};
  await writeFile(join(folder,'mixed.json'),JSON.stringify(evidence,null,2)+'\n');
  await writeFile(join(folder,'grid.csv'),csv.text);
  console.log('Mixed load',checkpoints.rows[0].restoredPairs,'restored pairs,',bytes.length,'OEM bytes,',
    watched.rows.map(v=>v.comparisonFrames),'comparison frames. Studio grid and OEM hashes match.');
}finally{
  if(errors.length)console.error(errors.slice(0,4));
  await close();
}
