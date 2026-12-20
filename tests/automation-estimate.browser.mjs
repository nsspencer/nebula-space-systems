import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {uploadArtifact} from '../agent-client.mjs';
import {epoch,circle,circularReference} from './campaign-case.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/estimation';
await mkdir(folder,{recursive:true});
const {client,page,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response}).slice(0,900));
  revision=response.revision;
  return response.data;
};
const campaign=args=>call('of_estimate',args);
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
  const response=await client.call('of_estimate',args);
  assert.equal(response.ok,false);
  assert.equal(response.error.code,code,JSON.stringify(response.error));
}
try{
  await connect();
  await call('of_status');
  const start=epoch,end=epoch+7200000,cutoff=epoch+3600000;
  const trial={...circle,id:'sat:3000000489',spec:{...circle.spec,name:'Seed',perigeeKm:550.05}};
  await call('of_new',{revision,name:'Position arc',start,end,epoch});
  await batch([trial,circle]);
  const id=trial.id,reference=circle.id;
  const info=await campaign({mode:'inspect',id,reference});
  assert.deepEqual(info.available,['state']);
  assert.equal(info.defaults.cutoff,cutoff);
  const request={mode:'run',id,reference,fit:['state'],cutoff};
  await rejected({...request,cutoff:end},'INVALID_ARGUMENT');
  await rejected({...request,fit:['drag']},'INVALID_ARGUMENT');
  const basic=await run({mode:'run',id,reference});
  await rejected({mode:'proposal',job:basic.job},'NO_SOLUTION');
  const fit=await run(request);
  const held=fit.rows[1];
  assert.equal(held.count,60);
  assert.ok(held.initialRmsM>100&&held.solutionRmsM<1e-4,JSON.stringify(held));
  const parameters=await table(fit.job,'parameters');
  assert.equal(parameters.total,6);
  const covariance=await table(fit.job,'covariance');
  assert.equal(covariance.total,36);
  const residuals=await table(fit.job,'residuals');
  assert.equal(residuals.total,121);
  const sample=await call('of_export',{kind:'table',job:residuals.job,count:2,
    preset:{format:'json',time:'iso',precision:4,showUnits:false}});
  const typed=JSON.parse(sample.text);
  assert.equal(typed[0].time,new Date(start).toISOString());
  assert.equal(typed[1].time,new Date(start+60000).toISOString());
  assert.equal(typed[1].initial3dM,Number(residuals.rows[1].initial3dM.toFixed(4)));
  const elapsed=await call('of_export',{kind:'table',job:residuals.job,count:2,
    preset:{format:'json',time:'elapsed',epoch:new Date(start).toISOString(),columns:[0]}});
  assert.deepEqual(JSON.parse(elapsed.text).map(r=>r.time),[0,60]);
  assert.equal(residuals.rows[60].arc,'training');
  assert.equal(residuals.rows[61].arc,'prediction');
  const before=revision;
  const insert=await campaign({mode:'proposal',job:fit.job});
  assert.equal(insert.revision,before);
  const record=insert.document.commands[0].changes[0].after;
  assert.equal(record[16].positionFit.prediction.solution,held.solutionRmsM);
  await batch(insert.document.commands,'preview');
  assert.equal(revision,before);
  // Run the same mission independently through the Studio user interface.
  await page.locator('#of-pair [data-open]').click();
  await page.locator('[data-key="'+id+'"]').first().click();
  await page.locator('[data-menu="Analysis"]').click();
  await page.getByRole('menuitem',{name:/Orbit comparison/}).click();
  const w=page.locator('#sd-estimation'),btn=name=>w.getByRole('button',{name,exact:true});
  const prop=name=>w.locator('[name='+name+']');
  assert.equal(await prop('trial').inputValue(),id.slice(4));
  assert.equal(await prop('reference').inputValue(),reference.slice(4));
  await prop('state').check();
  await btn('Estimate & compare').click();
  const [event]=await Promise.all([page.waitForEvent('download'),btn('Export result JSON').click()]);
  const {result}=JSON.parse(await readFile(await event.path(),'utf8'));
  assert.deepEqual(result.fit.parameters.map(p=>p.value),parameters.rows.map(p=>p.value));
  assert.deepEqual(result.fit.covariance,record[16].positionFit.covariance);
  assert.deepEqual(result.prediction,record[16].positionFit.prediction);
  assert.deepEqual(result.training,record[16].positionFit.training);
  assert.deepEqual(result.estimated[16].definition,record[16].definition);
  await btn('Insert estimated orbit').click();
  await page.locator('#st-list').getByText('Seed · estimate',{exact:false}).first().waitFor();
  await batch(insert.document.commands);
  assert.notEqual(revision,before);
  const inserted=await campaign({mode:'inspect',id:insert.id});
  assert.deepEqual(inserted.positionFit,record[16].positionFit);
  const saved=await run({mode:'run',id:insert.id,reference,start:cutoff+60000,end});
  assert.ok(Math.abs(saved.rows[0].initialRmsM-held.solutionRmsM)<1e-6);
  const collision=await client.call('of_commands',{revision,mode:'commit',document:insert.document});
  assert.equal(collision.ok,false);
  const {transfer,sha256}=await uploadArtifact(client,'reference',new Blob([circularReference()]));
  const file={name:'truth.oem',transfer};
  const nativeArc=await run({mode:'run',id,file,table:'residuals'});
  assert.equal(nativeArc.total,3);
  const csv=await call('of_export',{kind:'csv',job:residuals.job,count:121});
  assert.match(csv.text,/solutionRadialM/);
  const external=await run({mode:'run',id,file,start,end:epoch+86400000,cutoff:epoch+43200000,fit:['state']});
  assert.equal(external.summary.run.settings.arc.fileIdentity.sha256,sha256);
  assert.equal(external.rows[1].count,12);
  const invalid=await campaign({mode:'run',id,file:{name:'broken.oem',text:'missing orbit'}});
  await wait(invalid.id,'failed');
  const moved={...circle,action:'replace',spec:{...circle.spec,perigeeKm:551}};
  await batch([moved]);
  await rejected({mode:'proposal',job:fit.job},'STALE');
  assert.equal((await wait(residuals.job)).current,false);
  assert.equal((await wait(external.job)).current,true);
  assert.deepEqual(errors,[]);
  const evidence={studioIdentical:true,trial:id,reference,training:result.training,prediction:result.prediction,
    insertedPredictionRmsM:saved.rows[0].initialRmsM,parameters:parameters.rows,covarianceEntries:covariance.total,
    residuals:residuals.total,referenceFile:{sha256,held:external.rows[1]},staleRejected:true,duplicateRejected:true};
  await writeFile(join(folder,'estimate.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log('Studio and API identical',held.initialRmsM,held.solutionRmsM,saved.rows[0].initialRmsM);
}finally{
  if(errors.length)console.error(errors.slice(0,4));
  await close();
}
