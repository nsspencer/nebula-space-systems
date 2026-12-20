import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {unzipSync} from 'three/addons/libs/fflate.module.js';
import {automationFixture} from './automation-fixture.mjs';
import {uploadArtifact,downloadArtifact} from '../agent-client.mjs';
import {settings,products} from './comparison-case.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/comparisons';
await mkdir(folder,{recursive:true});
const {client,connect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response}).slice(0,900));
  revision=response.revision;
  return response.data;
};
const compare=args=>call('of_compare',args);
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
async function run(args,name='of_compare'){
  const {id:job}=await call(name,args);
  await wait(job);
  return {...await call('of_results',{job,count:1000}),job};
}
const table=(job,table)=>run({mode:'table',job,table});
try{
  await connect();
  await call('of_status');
  const config=(await call('of_catalog',{section:'studyConfig'})).rows;
  const {source,commands}=settings(config);
  const {start}=config[0].scenario;
  await call('of_new',{revision,name:'Instrument comparison',start,epoch:start,end:start+600000});
  await batch(commands);
  const buses=await run({mode:'run',domain:'spacecraft-systems',source:'bus',sources:['economy'],refine:true});
  assert.equal(buses.total,4);
  assert.ok(buses.rows[0].demandWh>buses.rows[2].demandWh);
  assert.equal(buses.rows[1].stepS,buses.rows[0].stepS/2);
  const changes=await table(buses.job,'refinement');
  assert.ok(changes.total);
  const systems=await table(buses.job,'states');
  assert.ok(systems.total>0);
  const pnt=await run({mode:'run',domain:'pnt',source:'@pnt:main',sources:['@pnt:highMask'],signals:'both'});
  const ensemble=await table(pnt.job,'ensemble');
  assert.equal(pnt.total,2);
  assert.equal(ensemble.total,3);
  assert.ok(pnt.rows[0].tracked>pnt.rows[1].tracked);
  const measurements=await table(pnt.job,'measurements'),links=await table(pnt.job,'links');
  assert.ok(measurements.total>0&&links.total>0);
  assert.equal(measurements.rows[0].time,start);
  assert.ok(Number.isFinite(measurements.rows[0].pseudorangeM));
  const builtIn=await run({mode:'run',domain:'radiation',source,refine:true});
  assert.equal(builtIn.rows[0].halfStep,30);
  const decks=await run({mode:'decks',source});
  const file=await compare({mode:'download',job:decks.job});
  assert.equal(file.sha256,decks.rows[0].sha256);
  const chunks=[];
  await downloadArtifact(client,file,chunk=>chunks.push(chunk));
  const zip=unzipSync(Buffer.concat(chunks));
  const orbit=Object.keys(zip).find(k=>k.endsWith('.orbit.txt'));
  assert.equal(Object.keys(zip).length,4);
  assert.ok(orbit);
  const data=new TextDecoder().decode(zip[orbit]);
  const altered=await compare({mode:'pair',source,files:products(orbit,data,1)});
  const rejected=await wait(altered.id,'failed');
  assert.match(rejected.error.message,/Trajectory mismatch/);
  const files=[];
  for(const {name,text} of products(orbit,data)){
    const {transfer}=await uploadArtifact(client,'reference',new Blob([text]));
    files.push({name,transfer});
  }
  const matched=await run({mode:'pair',source,files});
  assert.ok(matched.rows[0].bound&&matched.rows[0].matchedName);
  assert.equal(matched.rows[0].count,11);
  assert.ok(matched.rows[0].maxErrorKm<1e-6);
  assert.equal((await table(matched.job,'spectra')).total,6);
  const before=revision;
  const draft=await compare({mode:'proposal',job:matched.job});
  await batch(draft.document.commands,'preview');
  assert.equal(revision,before);
  await batch(draft.document.commands);
  assert.equal((await wait(matched.job)).current,false);
  const stale=await client.call('of_compare',{mode:'proposal',job:matched.job});
  assert.equal(stale.error.code,'STALE');
  assert.equal((await wait(pnt.job)).current,true);
  assert.equal((await wait(buses.job)).current,true);
  const dose=await run({mode:'run',domain:'radiation',source});
  assert.equal(dose.rows[0].model,'import');
  assert.equal(dose.rows[0].halfStep,null);
  const residuals=await table(dose.job,'spectralResiduals');
  assert.equal(residuals.total,6);
  assert.ok(residuals.rows.every(row=>row.method==='Native node'&&row.residual===0));
  const shielding=await table(dose.job,'shielding');
  assert.ok(shielding.total>=3);
  const csv=await call('of_export',{kind:'csv',job:shielding.job,count:100});
  assert.match(csv.text,/headroomKrad/);
  const existing=await run({request:{id:'radiation',source}},'of_analysis');
  assert.equal(existing.summary.headline.runs[0].totalRadSi,dose.rows[0].total);
  assert.deepEqual(errors,[]);
  const evidence={syntheticExchange:true,actualIrenePrediction:false,decks:decks.rows[0],mismatch:rejected.error.message,
    pair:matched.rows[0],spectralResiduals:residuals.rows,doseAgreementRadSi:0,shieldingDepths:shielding.total,
    halfStepS:builtIn.rows[0].halfStep,navigation:pnt.rows,measurements:measurements.total,links:links.total,
    ensembleTrials:ensemble.total,busSummaries:buses.total,busDeltas:changes.total};
  await writeFile(join(folder,'comparisons.json'),JSON.stringify(evidence,null,2)+'\n');
  await writeFile(join(folder,'synthetic-shielding.csv'),csv.text);
  console.log('Comparisons',matched.rows[0].count,'verified positions,',residuals.total,'spectral residuals,',
    measurements.total,'measurements,',links.total,'links,',changes.total,'systems deltas');
}finally{
  if(errors.length)console.error(errors.slice(0,4));
  await close();
}
