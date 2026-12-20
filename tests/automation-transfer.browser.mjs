import {automationFixture} from './automation-fixture.mjs';
import {uploadArtifact,downloadArtifact} from '../agent-client.mjs';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const sha=value=>createHash('sha256').update(value).digest('hex');
const {client,connect,disconnect,errors,close}=await automationFixture();
let revision;
const evidence={date:new Date().toISOString()};
async function call(name,args={}){
  const response=await client.call(name,args);
  assert.ok(response.ok,JSON.stringify({name,error:response.error??response.code}));
  revision=response.revision;
  return response.data;
}
async function denied(name,args,code){
  const result=await client.call(name,args);
  assert.equal(result.ok,false,name);
  assert.equal(result.error.code,code);
}
async function until(job){
  const deadline=Date.now()+60000;
  while(Date.now()<deadline){
    const state=await call('of_job',{job});
    if(state.state!=='running'){
      assert.notEqual(state.state,'failed',JSON.stringify(state.error));
      return state;
    }
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  throw Error('Study timeout');
}
async function fetchFile(args){
  const descriptor=await call('of_export',{...args,chunked:true});
  assert.equal(descriptor.text,undefined);
  const parts=[];
  const complete=await downloadArtifact(client,descriptor,bytes=>parts.push(bytes));
  const raw=Buffer.concat(parts);
  assert.equal(raw.length,complete.bytes);
  assert.equal(sha(raw),descriptor.sha256);
  const {transfer}=descriptor;
  await call('of_transfer',{action:'drop',transfer});
  await denied('of_transfer',{action:'status',transfer},'TRANSFER_NOT_FOUND');
  return {raw,descriptor,chunks:parts.length};
}
try{
  await connect([]);
  const begin={action:'begin',bytes:2,sha256:sha('{}')};
  for(const kind of ['project','checkpoint'])await denied('of_transfer',{...begin,kind},'DENIED');
  await denied('of_export',{kind:'project',chunked:true},'DENIED');
  await disconnect();
  await connect();
  const bad=await call('of_transfer',{...begin,kind:'project'});
  await denied('of_transfer',{action:'append',transfer:bad.transfer,offset:1,base64:'W10='},'TRANSFER_OFFSET');
  await call('of_transfer',{action:'append',transfer:bad.transfer,offset:0,base64:'W10='});
  await denied('of_transfer',{action:'finish',transfer:bad.transfer},'TRANSFER_DIGEST');
  await denied('of_import',{transfer:bad.transfer,revision},'TRANSFER_NOT_FOUND');
  const examples=await call('of_catalog',{section:'examples'});
  const {scenario,document}=examples.rows.find(row=>row.title==='Look angle report');
  await call('of_new',{...scenario,name:'Transfer · 太平洋 🛰',revision});
  await call('of_commands',{revision,mode:'commit',document});
  const dim=(await call('of_catalog',{section:'inputs',query:'perigeeKm'})).rows[0];
  const metric=(await call('of_catalog',{section:'outputs',query:'Look angle'})).rows[0];
  const recipe={method:'grid',seed:1997,stepSeconds:30,
    dimensions:[{node:dim.node,key:dim.key,values:Array.from({length:53},(_,i)=>400+i*10)}],
    metrics:[{node:metric.node,stat:'max',direction:'max'}]};
  const started=await call('of_study',{mode:'start',recipe,pauseAfter:2});
  assert.equal((await until(started.id)).state,'paused');
  const copy=await fetchFile({kind:'project',private:true});
  const saved=await fetchFile({kind:'checkpoint'});
  const run=await call('of_study',{mode:'resume'});
  assert.equal((await until(run.id)).state,'complete');
  const baseline=await call('of_results',{job:run.id,count:53});
  assert.equal(baseline.rows.length,53);
  const page={kind:'csv',job:run.id,offset:3,count:2};
  const csv=await fetchFile(page);
  assert.equal(csv.descriptor.offset,3);
  assert.equal(csv.descriptor.next,5);
  assert.equal(csv.raw.toString(),(await call('of_export',page)).text);
  const redacted=JSON.parse((await fetchFile({kind:'project'})).raw);
  assert.equal(redacted.project.targets.length,0);

  // Real data for a multichunk download. Whitespace increases the upload past
  // the bridge's normal 32 MiB frame budget without changing model complexity.
  const grid=JSON.parse(copy.raw);
  for(let i=0;i<6000;i++)grid.project.targets.push({...grid.project.targets[0],
    id:'grid_'+i,label:'Point '+i,latitude:-59+Math.floor(i/100)*2,longitude:-178.2+(i%100)*3.6});
  const file=new Blob([JSON.stringify(grid),' '.repeat(32*1024*1024)]);
  const interrupted=new AbortController();
  let transfer;
  const start=performance.now();
  await assert.rejects(uploadArtifact(client,'project',file,{signal:interrupted.signal,onProgress:state=>{
    if(state.stage==='upload'&&state.offset>=2*state.chunkBytes){transfer=state.transfer;interrupted.abort();}
  }}),{name:'AbortError'});
  const partial=await call('of_transfer',{action:'status',transfer});
  assert.equal(partial.offset,2*partial.chunkBytes);
  await denied('of_import',{revision,transfer},'TRANSFER_INCOMPLETE');
  const upload=await uploadArtifact(client,'project',file,{transfer});
  assert.equal(upload.bytes,file.size);
  assert.equal(upload.ready,true);
  await denied('of_import',{revision,transfer,text:'{}'},'INVALID_ARGUMENT');
  const before=revision;
  const opened=await call('of_import',{revision,transfer});
  assert.equal(opened.locations,6001);
  await denied('of_import',{revision:before,transfer},'STALE');
  const large=await fetchFile({kind:'project',private:true});
  assert.ok(large.chunks>1);
  assert.equal(JSON.parse(large.raw).project.targets.length,6001);
  evidence.large={bytes:file.size,paddingBytes:32*1024*1024,uploadChunks:Math.ceil(file.size/partial.chunkBytes),
    resumedAt:partial.offset,downloadedBytes:large.raw.length,downloadChunks:large.chunks,locations:opened.locations,
    elapsedMs:Math.round(performance.now()-start)};
  await disconnect();
  await connect();
  await denied('of_transfer',{action:'status',transfer},'TRANSFER_NOT_FOUND');
  await call('of_status');
  const mission=await uploadArtifact(client,'project',copy.raw);
  const restore=await uploadArtifact(client,'checkpoint',new Blob([saved.raw,' '.repeat(300000)]));
  await denied('of_import',{revision,transfer:restore.transfer},'INVALID_ARGUMENT');
  await call('of_import',{revision,transfer:mission.transfer});
  await denied('of_study',{mode:'resume',transfer:mission.transfer},'INVALID_ARGUMENT');
  const resumed=await call('of_study',{mode:'resume',transfer:restore.transfer});
  assert.equal((await until(resumed.id)).state,'complete');
  const replay=await call('of_results',{job:resumed.id,count:53});
  assert.deepEqual(replay.rows,baseline.rows);
  const audit=JSON.parse((await fetchFile({kind:'audit'})).raw);
  assert.ok(audit.some(e=>e.name==='of_transfer'));
  assert.ok(!JSON.stringify(audit).includes(restore.transfer));
  assert.deepEqual(errors,[]);
  evidence.study={checkpointBytes:saved.raw.length,paddingBytes:300000,identicalCases:replay.rows.length,seed:recipe.seed};
  evidence.denials={readOnly:true,wrongOffset:true,wrongDigest:true,incomplete:true,stale:true,wrongKind:true,revoked:true};
  evidence.csv={offset:csv.descriptor.offset,next:csv.descriptor.next,identical:true};
  await mkdir('output/Automation/transfer',{recursive:true});
  await writeFile('output/Automation/transfer/verified.json',JSON.stringify(evidence,null,2)+'\n');
  console.log(evidence);
}finally{await close();}
