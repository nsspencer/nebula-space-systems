import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {incrementalSha256,localSha256} from '../public/local-sha256.mjs';
import {createTransfers,chunkBytes} from '../public/automation-transfer.mjs';
import {uploadArtifact,downloadArtifact} from '../agent-client.mjs';

const sha=data=>createHash('sha256').update(data).digest('hex');
const error=code=>e=>e.code===code;
const begin=(text,kind='project')=>({action:'begin',kind,sha256:sha(text),bytes:Buffer.byteLength(text)});
function fixture(scopes=['read','write','run','export']){
  const grants=new Set(scopes);
  const store=createTransfers({check(scope){
    if(!grants.has(scope))throw Object.assign(Error('Denied'),{code:'DENIED'});
  }});
  const client={async call(name,args,{signal}={}){
    assert.equal(name,'of_transfer');
    try{return {ok:true,data:await store.request(args,signal)};}
    catch(error){return {ok:false,error};}
  }};
  return {store,client,grants};
}
test('incremental and one-shot digests match independent Node SHA-256 through split blocks and both padding paths',()=>{
  const data=Buffer.alloc(1_000_005);
  for(let i=0;i<data.length;i++)data[i]=(i*29+17)%251;
  for(const size of [...Array.from({length:195},(_,i)=>i),1_000_000]){
    const bytes=data.subarray(3,size+3);
    const expected=sha(bytes);
    assert.equal(localSha256(bytes),expected,'one-shot '+size);
    for(const stride of size<200?[1,3,31,64,73]:[617,262144]){
      const hash=incrementalSha256();
      for(let i=0;i<size;i+=stride)hash.update(bytes.subarray(i,i+stride));
      assert.equal(hash.digest(),expected,'stream '+size+'/'+stride);
      assert.equal(hash.digest(),expected);
      assert.throws(()=>hash.update(bytes),/finalized/);
    }
  }
  assert.equal(localSha256([]),'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});
test('scope enforcement, handle isolation and revocation on every operation',async()=>{
  const {store,grants}=fixture(['read']);
  await assert.rejects(store.request(begin('a')),error('DENIED'));
  await assert.rejects(store.request(begin('a','checkpoint')),error('DENIED'));
  await assert.rejects(store.download('a','project'),error('DENIED'));
  grants.add('export');
  await assert.rejects(store.download('a','checkpoint'),error('DENIED'));
  grants.add('write');
  const {transfer}=await store.request(begin('a'));
  const other=fixture();
  await assert.rejects(other.store.request({action:'status',transfer}),error('TRANSFER_NOT_FOUND'));
  grants.delete('write');
  await assert.rejects(store.request({action:'append',transfer,offset:0,base64:'YQ=='}),error('DENIED'));
  store.close();
  await assert.rejects(store.request({action:'status',transfer}),error('REVOKED'));
});
test('local workflow downloads require the original grants, handle, length and independently checked digest',async()=>{
  const {store,client,grants}=fixture();
  const data='a'.repeat(chunkBytes)+'🌐';
  const file=await store.download(data,'csv');
  assert.equal(await (await store.verifiedDownload(file)).text(),data);
  assert.equal((await store.request({action:'status',transfer:file.transfer})).offset,0);
  for(const patch of [{kind:'project'},{sha256:sha('bad')},{bytes:file.bytes-1},{direction:'upload'}])
    await assert.rejects(store.verifiedDownload({...file,...patch}),error('INVALID_ARGUMENT'));
  const other=fixture();
  await assert.rejects(other.store.verifiedDownload(file),error('TRANSFER_NOT_FOUND'));
  const upload=await uploadArtifact(client,'project',data);
  await assert.rejects(store.verifiedDownload({...upload,direction:'download'}),error('INVALID_ARGUMENT'));
  const invalid=store.downloadBlob({blob:new Blob([data]),sha256:sha('wrong')},'project');
  await assert.rejects(store.verifiedDownload(invalid),error('TRANSFER_DIGEST'));
  grants.delete('run');
  await assert.rejects(store.verifiedDownload(file),error('DENIED'));
  grants.add('run');
  const pending=store.verifiedDownload(file);
  grants.delete('export');
  await assert.rejects(pending,error('DENIED'));
  grants.add('export');
  const revoked=store.verifiedDownload(file);
  store.close();
  await assert.rejects(revoked,error('REVOKED'));
});
test('reference files require run, retain exact UTF-8 bytes, and cannot masquerade as project or binary uploads',async()=>{
  const {store,client,grants}=fixture(['read','write']);
  const text='CCSDS_OEM_VERS = 2.0\nCOMMENT Référence\n';
  await assert.rejects(uploadArtifact(client,'reference',text),error('DENIED'));
  grants.delete('write');grants.add('run');
  const file=await uploadArtifact(client,'reference',text);
  const {blob}=store.uploaded(file.transfer,'reference');
  assert.equal(await blob.text(),text);
  assert.equal(file.sha256,sha(text));
  assert.throws(()=>store.uploaded(file.transfer,'project'),error('INVALID_ARGUMENT'));
  await assert.rejects(uploadArtifact(client,'reference',Uint8Array.of(255)),error('TRANSFER_ENCODING'));
  await assert.rejects(uploadArtifact(client,'portable',Buffer.from(text)),error('DENIED'));
});
test('invalid operations, offsets, partial files and digest or encoding mismatch fail closed',async()=>{
  const {store}=fixture();
  const {transfer}=await store.request(begin('a'));
  await assert.rejects(store.request({action:'begin',kind:'script',sha256:sha('a'),bytes:1}),error('INVALID_ARGUMENT'));
  await assert.rejects(store.request({action:'read',transfer,offset:0}),error('INVALID_ARGUMENT'));
  await assert.rejects(store.request({action:'finish',transfer}),error('TRANSFER_INCOMPLETE'));
  await assert.rejects(store.text(transfer,'project'),error('TRANSFER_INCOMPLETE'));
  for(const base64 of ['','YQ','YQ= ','%%','YR==','YWE=',Buffer.alloc(chunkBytes+1).toString('base64')])
    await assert.rejects(store.request({action:'append',transfer,offset:0,base64}),error('INVALID_ARGUMENT'));
  await assert.rejects(store.request({action:'append',transfer,offset:1,base64:'YQ=='}),error('TRANSFER_OFFSET'));
  await store.request({action:'append',transfer,offset:0,base64:'Yg=='});
  await assert.rejects(store.request({action:'finish',transfer}),error('TRANSFER_DIGEST'));
  await assert.rejects(store.request({action:'status',transfer}),error('TRANSFER_NOT_FOUND'));
  const utf=await store.request(begin('x'));
  await store.request({action:'append',transfer:utf.transfer,offset:0,base64:'wg=='});
  await assert.rejects(store.request({action:'finish',transfer:utf.transfer}),error('TRANSFER_ENCODING'));
  await assert.rejects(store.request({action:'status',transfer:utf.transfer}),error('TRANSFER_NOT_FOUND'));
  const empty=await store.request(begin(''));
  assert.equal((await store.request({action:'finish',transfer:empty.transfer})).ready,true);
  assert.equal(await store.text(empty.transfer,'project'),'');
});
test('upload resumes from exact raw byte offset across a split UTF-8 character',async()=>{
  const {store,client}=fixture();
  const text='x'.repeat(chunkBytes-1)+'🛰️'+'試験'.repeat(85000);
  const c=new AbortController();
  let transfer;
  await assert.rejects(uploadArtifact(client,'project',text,{signal:c.signal,onProgress:state=>{
    if(state.stage==='upload'&&state.offset===chunkBytes){transfer=state.transfer;c.abort();}
  }}),{name:'AbortError'});
  const status=await store.request({action:'status',transfer});
  assert.equal(status.offset,chunkBytes);
  await assert.rejects(uploadArtifact(client,'project','new',{transfer}),/does not match/);
  const result=await uploadArtifact(client,'project',new Blob([text]),{transfer});
  assert.equal(result.transfer,transfer);
  assert.equal(result.sha256,sha(text));
  assert.equal(await store.text(transfer,'project'),text);
  await assert.rejects(store.text(transfer,'checkpoint'),error('INVALID_ARGUMENT'));
  await store.request({action:'drop',transfer});
  await assert.rejects(store.text(transfer,'project'),error('TRANSFER_NOT_FOUND'));
});
test('chunked downloads preserve UTF-8 boundaries, replay reads, detect corrupted bytes and close partial reads',async()=>{
  const {store,client}=fixture();
  const text='x'.repeat(65535)+'🌐'+'Réponse '.repeat(220000);
  const d=await store.download(text,'checkpoint');
  assert.equal(d.sha256,sha(text));
  assert.equal(d.bytes,Buffer.byteLength(text));
  const request={action:'read',transfer:d.transfer,offset:0,count:11};
  await assert.rejects(store.request({...request,offset:1}),error('TRANSFER_OFFSET'));
  await assert.rejects(store.request({...request,count:chunkBytes+1}),error('INVALID_ARGUMENT'));
  const first=await store.request(request);
  assert.equal(first.next,11);
  assert.deepEqual(await store.request(request),first);
  const received=[];
  const result=await downloadArtifact(client,d,chunk=>received.push(chunk));
  assert.equal(result.sha256,sha(text));
  assert.equal(Buffer.concat(received).toString('utf-8'),text);
  assert.ok(received.every(chunk=>chunk.length<=chunkBytes));
  const corrupt={async call(...args){
    const reply=await client.call(...args);
    reply.data.base64='AA'+reply.data.base64.slice(2);
    return reply;
  }};
  await assert.rejects(downloadArtifact(corrupt,d,()=>{}),/checksum mismatch/);
  const pending=store.request(request);
  store.close();
  await assert.rejects(pending,error('REVOKED'));
});
