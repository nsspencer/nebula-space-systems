// The operator pairs with the GUI. Everything that follows uses the public
// MCP contract, including creation, import, download and study recovery.
import {automationFixture} from './automation-fixture.mjs';
import {uploadArtifact,downloadArtifact} from '../agent-client.mjs';
import {readOrbitFile} from '../public/orbit-exchange.mjs';
import {inspectProject} from '../public/portable-index.mjs';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const {client,connect,disconnect,errors,close}=await automationFixture();
const evidence={date:new Date().toISOString(),denials:[]},sha=b=>createHash('sha256').update(b).digest('hex');
let revision;
async function call(name,args={}){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,JSON.stringify({name,action:args.action,error:reply.error??reply.code}).slice(0,600));
  revision=reply.revision;
  return reply.data;
}
async function denied(name,args,code){
  const reply=await client.call(name,args);
  assert.equal(reply.ok,false,name+' '+args.action);
  assert.equal(reply.error.code,code,JSON.stringify(reply.error));
  evidence.denials.push([name,args.action,code]);
}
async function complete(job,state='complete'){
  const stop=Date.now()+120000;
  while(Date.now()<stop){
    const result=await call('of_job',{job});
    if(result.state!=='running'){
      assert.equal(result.state,state,JSON.stringify(result.error));
      return result;
    }
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  throw Error('Timed out waiting for artifact job');
}
async function fetchFile(descriptor){
  const parts=[];
  const digest=await downloadArtifact(client,descriptor,bytes=>parts.push(bytes));
  const data=Buffer.concat(parts);
  assert.equal(data.length,descriptor.bytes);
  assert.equal(sha(data),digest.sha256);
  await call('of_transfer',{action:'drop',transfer:descriptor.transfer});
  return data;
}
const templates=(action,options={})=>call('of_templates',{action,...options});
const archive=(action,options={})=>call('of_portable',{action,...options});
const upload=(bytes,kind='portable')=>uploadArtifact(client,kind,bytes);
async function arc(options){
  const estimate=await call('of_arc',{...options,action:'estimate'});
  const job=await call('of_arc',{...options,action:'start'});
  const done=await complete(job.id);
  assert.equal(done.completed,estimate.samples);
  const {summary}=await call('of_results',{job:done.id});
  assert.equal(summary.samples,estimate.samples);
  assert.equal(summary.metadata.output.frame,estimate.frame);
  const raw=await fetchFile(summary.file);
  return {estimate,summary,raw};
}
try{
  await connect([]);
  await call('of_status');
  await denied('of_portable',{action:'pack'},'DENIED');
  await denied('of_templates',{action:'save',name:'Forbidden',revision},'DENIED');
  await denied('of_arc',{action:'estimate',id:'sat:1',format:'CZML'},'DENIED');
  assert.equal((await archive('history')).total,0);
  await disconnect();
  await connect();
  const examples=await call('of_catalog',{section:'examples'});
  const {scenario,document}=examples.rows.find(row=>row.title==='Look angle report');
  const id=document.commands.find(c=>c.kind==='vehicle').id;
  await call('of_new',{...scenario,name:'Exchange validation',revision});
  await call('of_commands',{revision,mode:'commit',document});

  // An independent template copy has a distinct project identity. Editing it
  // must never change another instance or the saved template defaults.
  const name='Earth single vehicle';
  const saved=await templates('save',{name,revision});
  await denied('of_templates',{action:'save',revision,name},'STALE_TEMPLATE');
  const a=await templates('instantiate',{name,revision,scenarioName:'A'});
  const dimension=(await call('of_catalog',{section:'inputs',query:'perigeeKm'})).rows[0];
  const edit={version:1,commands:[{action:'set',id,values:{perigeeKm:dimension.value+35}}]};
  await call('of_commands',{mode:'commit',revision,document:edit});
  assert.equal((await call('of_catalog',{section:'inputs',query:'perigeeKm'})).rows[0].value,dimension.value+35);
  const b=await templates('instantiate',{name,revision,scenarioName:'B',priorSha256:saved.sha256});
  assert.notEqual(a.scenario.id,b.scenario.id);
  assert.equal((await call('of_catalog',{section:'inputs',query:'perigeeKm'})).rows[0].value,dimension.value);
  const template=await fetchFile(await templates('export',{name,private:true}));
  assert.equal(sha(template),saved.sha256);
  const redacted=JSON.parse(await fetchFile(await templates('export',{name})));
  assert.equal(redacted.project.targets.length,0);
  evidence.templates={independent:true,retainedPerigeeKm:dimension.value,exportBytes:template.length};

  // Compare imported GCRF coordinates to the original TEME state evaluated
  // at the same exact UTC epochs. The worker performs both transformations.
  const oem={id,format:'OEM',stepSeconds:.7,objectId:'2026-300A',created:scenario.start};
  const truth=await arc({...oem,frame:'TEME'});
  const external=await arc({...oem,frame:'GCRF'});
  const [reference]=readOrbitFile(truth.raw.toString());
  const [gcrf]=readOrbitFile(external.raw.toString());
  assert.equal(gcrf.frame,'GCRF');assert.equal(gcrf.clock,'UTC');
  assert.equal(gcrf.start,scenario.start);assert.equal(gcrf.end,scenario.end);
  const replayId='sat:3000000795';
  await call('of_commands',{mode:'commit',revision,document:{version:1,commands:[
    {action:'insert',kind:'ephemeris',id:replayId,spec:{text:external.raw.toString()}}
  ]}});
  const restored=await arc({...oem,id:replayId,frame:'TEME'});
  const [comparison]=readOrbitFile(restored.raw.toString());
  assert.equal(comparison.rows.length,reference.rows.length);
  let positionKm=0,velocityKmS=0;
  for(const [i,row] of comparison.rows.entries()){
    assert.equal(row[0],reference.rows[i][0]);
    const diff=row.map((v,j)=>v-reference.rows[i][j]);
    positionKm=Math.max(positionKm,Math.hypot(...diff.slice(1,4)));
    velocityKmS=Math.max(velocityKmS,Math.hypot(...diff.slice(4)));
  }
  assert.ok(positionKm<1e-7&&velocityKmS<1e-8);
  const czml=await arc({id,format:'CZML',stepSeconds:1.5});
  const [,entity]=JSON.parse(czml.raw);
  assert.equal(entity.position.referenceFrame,'FIXED');
  assert.equal(entity.position.cartesianVelocity.length,7*czml.estimate.samples);
  await denied('of_arc',{action:'start',id,format:'CZML',frame:'GCRF'},'INVALID_ARGUMENT');
  const longer=await arc({...oem,stepSeconds:.07});
  assert.ok(longer.estimate.samples>50001);
  const stop=await call('of_arc',{...oem,action:'start',stepSeconds:.001});
  await call('of_job',{job:stop.id,action:'cancel'});
  await complete(stop.id,'cancelled');
  evidence.trajectory={frames:['TEME','GCRF','TEME'],samples:comparison.rows.length,positionKm,velocityKmS,
    toleranceKm:1e-7,toleranceKmS:1e-8,czmlSamples:czml.estimate.samples,
    largeSamples:longer.estimate.samples,largeBytes:longer.raw.length,cancelled:true};

  const orbitOnly=await archive('pack');
  assert.equal(orbitOnly.manifest.scope,'orbit');
  assert.equal(orbitOnly.manifest.spacecraft,1);
  assert.equal(orbitOnly.manifest.locations,0);
  await fetchFile(orbitOnly);
  await denied('of_portable',{action:'pack',checkpoint:true},'INVALID_ARGUMENT');
  const metric=(await call('of_catalog',{section:'outputs',query:'Look angle'})).rows[0];
  const recipe={method:'grid',seed:212,stepSeconds:30,
    dimensions:[{node:dimension.node,key:dimension.key,values:Array.from({length:60},(_,i)=>400+i*4)}],
    metrics:[{node:metric.node,stat:'max',direction:'max'}]};
  const paused=await call('of_study',{mode:'start',recipe,pauseAfter:3});
  await complete(paused.id,'paused');
  const packed=await archive('pack',{private:true,checkpoint:true});
  assert.equal(packed.manifest.checkpoint,true);assert.equal(packed.manifest.spacecraft,2);
  const bytes=await fetchFile(packed);
  const run=await call('of_study',{mode:'resume'});
  await complete(run.id);
  const baseline=await call('of_results',{job:run.id,count:60});
  assert.equal(baseline.rows.length,60);
  await disconnect();
  await connect();

  assert.equal((await templates('list')).total,0);
  assert.equal((await archive('history')).total,0);
  const projectUpload=await upload(template,'project');
  await templates('import',{name,revision,transfer:projectUpload.transfer});
  assert.equal((await templates('list')).total,1);
  await templates('remove',{name,revision});
  assert.equal((await templates('list')).total,0);
  const initial=revision;
  const {manifest,ranges}=await inspectProject(new Blob([bytes]));
  const sampleHash=manifest.parts.find(p=>p.path[0]==='samples').hashes[0];
  const [sampleAt]=ranges.get(sampleHash);
  const damaged=Buffer.from(bytes);
  damaged[sampleAt+1]^=1;
  const altered=await upload(damaged);
  const inspection=await archive('inspect',{transfer:altered.transfer});
  await denied('of_portable',{action:'open',revision,transfer:altered.transfer,indexSha256:inspection.indexSha256},'ARTIFACT_INVALID');
  const truncated=await upload(bytes.subarray(0,bytes.length-1));
  await denied('of_portable',{action:'verify',transfer:truncated.transfer},'ARTIFACT_INVALID');
  assert.equal(revision,initial);
  const {transfer}=await upload(bytes);
  const preview=await archive('inspect',{transfer});
  const {indexSha256,expandedBytes}=preview;
  assert.equal(indexSha256,packed.manifest.indexSha256);
  assert.equal(preview.sha256,packed.sha256);
  const parts=await archive('parts',{transfer,count:3});
  assert.equal(parts.next,3);
  assert.equal(parts.total,preview.parts);
  assert.equal((await archive('verify',{transfer,indexSha256,expandedBytes})).verified,true);
  await denied('of_portable',{action:'open',transfer,revision,indexSha256:'0'.repeat(64)},'ARTIFACT_INVALID');
  await call('of_status');
  assert.equal(revision,initial);
  const one=await archive('open',{revision,transfer,indexSha256,expandedBytes});
  await denied('of_portable',{action:'open',transfer,indexSha256,revision:initial},'STALE');
  const two=await archive('open',{revision,transfer,indexSha256,restoreCheckpoint:true});
  assert.notEqual(one.scenario.id,two.scenario.id);
  assert.equal(two.checkpointRestored,true);
  const history=await archive('history',{count:1});
  assert.equal(history.total,2);assert.equal(history.next,1);
  assert.equal((await archive('history',{offset:1})).rows[0].sha256,packed.sha256);
  const resumed=await call('of_study',{mode:'resume'});
  await complete(resumed.id);
  const replay=await call('of_results',{job:resumed.id,count:60});
  assert.deepEqual(replay.rows,baseline.rows);
  const reopened=await arc({...oem,id:replayId,frame:'TEME'});
  assert.equal(sha(reopened.raw),sha(restored.raw));
  evidence.package={bytes:bytes.length,expandedBytes,parts:preview.parts,chunks:preview.chunks,
    privateSpacecraft:two.scenario.records,privateLocations:two.scenario.locations,
    orbitSpacecraft:orbitOnly.manifest.spacecraft,orbitLocations:orbitOnly.manifest.locations,
    copies:history.total,matchingStudyCases:replay.rows.length,identicalReexport:true};
  assert.deepEqual(errors,[]);
  const out='output/Automation/artifacts';
  await mkdir(out,{recursive:true});
  await writeFile(out+'/verified.json',JSON.stringify(evidence,null,2)+'\n');
  console.log(evidence);
}finally{await close();}
