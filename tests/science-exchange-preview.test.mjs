import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {uploadArtifact} from '../agent-client.mjs';
import {createAutomationSession} from '../public/automation-session.mjs';
import {bindLive} from '../public/agent-live.mjs';

const grants=['read','run','write'];
const notebook=data=>JSON.stringify({nbformat:4,cells:[{outputs:[{data:{'application/json':data}}]}]});
const source=notebook({columns:[{id:'z',unit:'m'}],rows:[[2],[3]]});
const sha=createHash('sha256').update(source).digest('hex');
test('a live import preserves operator state and history still undoes the dataset',async t=>{
  const changes=[],controller=new AbortController();
  let project;
  const host={read:()=>({selected:'operator'}),snapshot:()=>structuredClone(project),subscribe(){},
    apply(next,options){options.guard();changes.push(options);project=next;return next}};
  const live=bindLive({host,mode:'live',follow:()=>true,review:()=>false,signal:controller.signal});
  const client=createAutomationSession({grants,live});
  t.after(()=>{controller.abort();client.close()});
  project=client.snapshot();
  const time=project.start+500;
  project.time=time;
  const transfer=client.uploadScience(new Blob([source]));
  const args={mode:'decode',id:'ramp',format:'ipynb',transfer,revision:client.inspectLocal(false).revision};
  assert.ok((await client.call('of_custom',args)).ok);
  assert.equal(changes.length,0);
  const applied=await client.call('of_custom',{...args,commit:true});
  assert.ok(applied.ok,applied.error?.message);
  assert.equal(changes[0].scienceOnly,true);
  assert.equal(changes[0].selection,'operator');
  assert.equal(project.time,time);
  assert.equal(project.science.datasets[0].id,'ramp');
  const undone=await client.call('of_history',{direction:'undo',revision:applied.revision});
  assert.ok(undone.ok,undone.error?.message);
  assert.ok(!changes[1].scienceOnly);
  assert.ok(!project.science?.datasets.length);
});

function setup(t){
  const client=createAutomationSession({grants});
  t.after(()=>client.close());
  // In Node the same codec runs inline, so each source read is observable.
  const read=t.mock.method(Blob.prototype,'arrayBuffer');
  const reads=()=>read.mock.callCount();
  const upload=()=>client.uploadScience(new File([source],'private-location.ipynb'));
  const revision=()=>client.inspectLocal(false).revision;
  const decode=(transfer,args={},options)=>client.call('of_custom',{
    mode:'decode',id:'signal',format:'ipynb',revision:revision(),transfer,...args},options);
  const drop=transfer=>client.call('of_transfer',{action:'drop',transfer});
  return {client,reads,upload,revision,decode,drop};
}
test('local import reads the file only in the codec and commits the exact review',async t=>{
  const {client,reads,upload,revision,decode,drop}=setup(t);
  const before=revision(),transfer=upload(),progress=[];
  assert.equal(reads(),0);
  const preview=await decode(transfer,{}, {onProgress:e=>progress.push(e.progress)});
  assert.equal(preview.ok,true);
  assert.ok(progress.length>0);
  assert.equal(reads(),1);
  assert.equal(revision(),before);
  const status=await client.call('of_transfer',{action:'status',transfer});
  assert.equal(status.data.sha256,sha);
  const committed=await decode(transfer,{commit:true});
  assert.equal(committed.data.preview.digest,preview.data.preview.digest);
  assert.equal(reads(),1);
  assert.notEqual(revision(),before);
  await drop(transfer);
  const {science}=client.snapshot();
  assert.equal(science.files[preview.data.preview.digest].table.run.metadata.sha256,sha);
  assert.doesNotMatch(JSON.stringify(science),/private-location/);
});
test('MCP keeps its chunked upload and checksum checks, and shares the review optimization',async t=>{
  const {client,reads,decode}=setup(t);
  const {transfer}=await uploadArtifact(client,'science',new Blob([source]));
  const before=reads();
  assert.ok((await decode(transfer)).ok);
  assert.ok((await decode(transfer,{commit:true})).ok);
  assert.equal(reads()-before,1);
});
test('only the latest small review with matching settings, handle and revision can be reused',async t=>{
  const {client,reads,upload,revision,decode}=setup(t);
  const transfer=upload(),second=upload();
  for(const change of [{name:'Renamed'},{id:'other'},{limits:{timeoutMs:5000}}]){
    const before=reads();
    assert.ok((await decode(transfer)).ok);
    assert.ok((await decode(transfer,{...change,commit:true})).ok);
    assert.equal(reads()-before,2);
  }
  const before=reads();
  await decode(transfer);
  await decode(second);
  assert.ok((await decode(transfer,{commit:true})).ok);
  assert.equal(reads()-before,3);
  const old=revision();
  await decode(transfer);
  client.applyLocal({...client.snapshot(),name:'Edited'},old);
  assert.equal((await decode(transfer,{commit:true,revision:old})).error.code,'STALE');
  assert.ok((await decode(transfer,{commit:true})).ok);
  assert.equal(reads()-before,5);
  // This is valid input but too large for the small review cache.
  const large=client.uploadScience(new Blob([notebook({columns:[{id:'z',type:'text'}],rows:[['x'.repeat(12000)]]})]));
  const limits={memoryMiB:1};
  assert.ok((await decode(large,{limits})).ok);
  assert.ok((await decode(large,{limits,commit:true})).ok);
  assert.equal(reads()-before,7);
});
test('local staging and review enforce grants, cancellation, pause, drop and revocation',async t=>{
  for(const deny of grants){
    const restricted=createAutomationSession({grants:grants.filter(g=>g!==deny)});
    assert.throws(()=>restricted.uploadScience(new Blob([source])),{code:'DENIED'});
    restricted.close();
  }
  const {client,revision,upload,decode,drop}=setup(t);
  const before=revision(),transfer=upload();
  const signal=AbortSignal.abort();
  assert.throws(()=>client.uploadScience(new Blob([source]),signal),{name:'AbortError'});
  await decode(transfer);
  assert.equal((await decode(transfer,{commit:true},{signal})).error.code,'CANCELLED');
  client.setPaused(true);
  assert.throws(upload,{code:'PAUSED'});
  assert.equal((await decode(transfer,{commit:true})).error.code,'PAUSED');
  client.setPaused(false);
  await drop(transfer);
  assert.equal((await decode(transfer,{commit:true})).error.code,'TRANSFER_NOT_FOUND');
  const pending=upload();
  let dropped;
  const late=await decode(pending,{commit:true},{onProgress:()=>{dropped??=drop(pending)}});
  assert.ok((await dropped).ok);
  assert.equal(late.error.code,'TRANSFER_NOT_FOUND');
  assert.equal(revision(),before);
  client.close();
  assert.throws(upload,{code:'REVOKED'});
});
