import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';
import {start,end,config,policy,relayId,compare} from './lunar-case.mjs';

const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/lunar';
const {client,connect,disconnect,errors,close}=await automationFixture();
let revision;
const call=async(name,args={})=>{
  const reply=await client.call(name,args);
  assert.ok(reply.ok,JSON.stringify({name,error:reply.error??reply}).slice(0,900));
  revision=reply.revision;
  return reply.data;
};
const lunar=args=>call('of_lunar',args);
async function wait(job,state='complete'){
  const deadline=Date.now()+90000;
  while(Date.now()<deadline){
    const status=await call('of_job',{job});
    if(status.state!=='running'){
      assert.equal(status.state,state,JSON.stringify(status));
      return status;
    }
    await new Promise(r=>setTimeout(r,30));
  }
  throw Error('Timed out waiting for '+job);
}
async function run(args,name='of_lunar'){
  const {id:job}=await call(name,args);
  await wait(job);
  const first=await call('of_results',{job,count:500});
  let {next}=first;
  while(next!==null){
    const part=await call('of_results',{job,offset:next,count:500});
    first.rows.push(...part.rows);next=part.next;
  }
  assert.equal(first.rows.length,first.total);
  return {...first,job};
}
const table=(job,table)=>run({mode:'table',job,table});
const settings={name:config.name,id:config.id,orbit:config.orbit,station:config.station,mask:config.mask,
  stepSeconds:config.stepSeconds,searchSeconds:config.searchSeconds,
  newRelay:{id:relayId,name:'Equatorial relay',...policy.relay}};
try{
  await connect([]);
  assert.equal((await client.call('of_lunar',{mode:'catalog'})).error.code,'DENIED');
  await disconnect();
  await connect();
  await call('of_status');
  await call('of_new',{revision,start,end,name:'Selene surface access'});
  const catalog=await lunar({mode:'catalog'});
  assert.equal(catalog.total,0);
  const estimate=await lunar({mode:'estimate',settings});
  assert.equal(estimate.rows,361);
  const invalid=await client.call('of_lunar',{mode:'estimate',settings:{...settings,orbit:{axisKm:1800,eccentricity:.25}}});
  assert.equal(invalid.error.code,'INVALID_LUNAR');
  const pending=await lunar({mode:'run',settings:{...settings,stepSeconds:.1,searchSeconds:.1}});
  await call('of_job',{job:pending.id,action:'cancel'});
  await wait(pending.id,'cancelled');
  const originalRevision=revision;
  const samples=await run({mode:'run',settings});
  const {run:manifest}=samples.summary;
  const contacts=await table(samples.job,'contacts'),edges=await table(samples.job,'edges');
  const vectors=await table(samples.job,'vectors'),simultaneous=await table(samples.job,'chain');
  assert.equal(revision,originalRevision);
  assert.equal(samples.total,estimate.rows);
  assert.equal(contacts.total,24);
  assert.equal(edges.total,48);
  assert.equal(simultaneous.total,0);
  assert.ok(contacts.rows.every(r=>r.durationS===(r.end-r.start)/1000&&r.revision===manifest.revision));
  const events=Object.fromEntries(Object.keys(catalog.events).map(k=>[k,edges.rows.filter(r=>r.kind===k).map(r=>[r.offsetS,r.entered])]));
  const results=compare({events,samples:samples.rows.map((row,i)=>{
    assert.equal(row.time,vectors.rows[i].time);
    return [row.time,{...row,sight:row.relay,...Object.fromEntries(
      ['moonRelative','earthGcrf','earthTeme','stationGcrf','relayGcrf'].map(k=>[k,['X','Y','Z'].map(c=>vectors.rows[i][k+c])]))}];
  })});
  const csv=await call('of_export',{kind:'csv',job:contacts.job,count:50});
  assert.match(csv.text,/Station access/);
  assert.ok(csv.text.includes(manifest.revision));
  assert.ok(csv.text.includes(contacts.rows[0].fromUTC));
  const json=JSON.parse((await call('of_export',{kind:'json',job:samples.job,count:2})).text);
  assert.equal(json.summary.run.inputSha256,manifest.inputSha256);
  const archive=await call('of_export',{kind:'csv',job:samples.job,count:500});
  const recipe=await lunar({mode:'recipe',job:samples.job});
  assert.equal(recipe.reportId,'selene-report');
  const {document}=recipe;
  assert.equal((await call('of_commands',{mode:'preview',document,revision})).committed,false);
  assert.equal(revision,originalRevision);
  await call('of_commands',{mode:'commit',document,revision});
  const live=await lunar({mode:'catalog'});
  assert.deepEqual(live.saved,['selene']);
  assert.equal(live.relays[0].id,relayId);
  const matched=await run({mode:'run',settings:{from:'selene'}});
  assert.deepEqual(matched.rows,samples.rows);
  const report=await run({request:{id:recipe.reportId}},'of_run');
  assert.equal(report.total,samples.total);
  const channels=report.summary.table.columns;
  const compared=Object.keys(samples.rows[0]).filter(key=>key!=='time');
  for(const key of compared){
    const index=channels.findIndex(c=>c.id==='selene-'+key);
    assert.ok(index>=0,JSON.stringify(channels.map(c=>c.id)));
    for(const [i,row] of report.rows.entries())assert.equal(row[index],Number(samples.rows[i][key]),key+' sample '+i);
  }
  const near={from:'selene',station:{latitudeDeg:-53,longitudeDeg:6}};
  const trade=await run({mode:'run',settings:near});
  const variant=await run({mode:'run',settings:{...near,stepSeconds:60,searchSeconds:7.5}});
  assert.deepEqual(variant.summary.run.durations,trade.summary.run.durations);
  assert.equal(variant.total,721);
  const chain=await table(variant.job,'chain');
  assert.equal(chain.total,6);
  const aggregate=await run({mode:'run',sources:[{job:chain.job,id:'near'}],
    spec:{version:1,aggregates:[{id:'connected',column:'durationS',op:'sum'}]}},'of_transform');
  const seconds=aggregate.rows[0].connected;
  assert.ok(Math.abs(seconds-3446.722)<1e-6);
  const altEdges=await table(variant.job,'edges');
  for(const key of ['shadow','relay','umbra'])assert.deepEqual(altEdges.rows.filter(r=>r.kind===key),edges.rows.filter(r=>r.kind===key));
  await call('of_history',{direction:'undo',revision});
  assert.equal((await wait(variant.job)).current,false);
  assert.equal((await wait(chain.job)).current,false);
  assert.equal((await client.call('of_lunar',{mode:'recipe',job:variant.job})).error.code,'STALE');
  assert.deepEqual((await call('of_results',{job:chain.job})).rows,chain.rows);
  assert.deepEqual(errors,[]);
  const evidence={reference:results,samples:samples.total,contacts:contacts.total,events:edges.total,
    chainFar:manifest.durations.chain,chainNear:variant.summary.run.durations.chain,
    inputSha256:manifest.inputSha256,revision:manifest.revision,commands:document.commands.length,
    workbenchRows:report.total,workbenchChannels:compared.length,verifiedSearchSeconds:[15,7.5],errors};
  await mkdir(folder,{recursive:true});
  await Promise.all([writeFile(join(folder,'verified.json'),JSON.stringify(evidence,null,2)+'\n'),
    writeFile(join(folder,'contacts.csv'),csv.text),writeFile(join(folder,'samples.csv'),archive.text),
    writeFile(join(folder,'commands.json'),JSON.stringify(document,null,2)+'\n')]);
  console.log('Lunar paired analyst workflow verified.',JSON.stringify(evidence));
}finally{await close();}
