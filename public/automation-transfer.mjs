// Session-bound opaque artifact handles. The bridge sees only bounded JSON
// messages. The browser owns the bytes, the digest and every permission check.
import {incrementalSha256} from './local-sha256.mjs';

export const chunkBytes=256*1024;
const exportsAllowed=['project','checkpoint','json','csv','audit','table','properties'];
const encoder=new TextEncoder();

function fail(code,message,path='',hint='Use of_transfer status to inspect the handle and expected byte offset.'){
  throw Object.assign(new Error(message),{code,path,hint});
}
function assert(condition,message,path){
  if(!condition)fail('INVALID_ARGUMENT',message,path);
}
function token(){
  return Array.from(crypto.getRandomValues(new Uint8Array(18)),v=>v.toString(16).padStart(2,'0')).join('');
}
function base64(bytes){
  if(bytes.toBase64)return bytes.toBase64();
  let text='';
  for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(text);
}
function decode(data){
  assert(typeof data==='string'&&data.length>0&&data.length<=Math.ceil(chunkBytes/3)*4,
    'Append one nonempty chunk of at most '+chunkBytes+' raw bytes.','base64');
  let raw;
  try{
    raw=Uint8Array.fromBase64?Uint8Array.fromBase64(data,{lastChunkHandling:'strict'}):Uint8Array.from(atob(data),x=>x.charCodeAt(0));
  }catch{fail('INVALID_ARGUMENT','Expected canonical padded base64.','base64');}
  assert(raw.length<=chunkBytes&&base64(raw)===data,'Expected canonical padded base64 within the chunk budget.','base64');
  return raw;
}
function summary(t){
  const {transfer,direction,kind,offset,bytes,sha256,ready}=t;
  return {transfer,direction,kind,offset,bytes,sha256,ready,chunkBytes};
}

// Batch small appends and combine equal-sized Blob runs in binary order.
// JavaScript retains one mutable byte buffer and logarithmically many Blob
// references. Immutable payload backing storage is owned by the browser.
export function artifactBuilder(){
  const runs=[],hash=incrementalSha256();
  let buffer,used=0;
  function flush(){
    if(!used)return;
    let blob=new Blob([buffer.subarray(0,used)]),level=0;
    used=0;
    while(runs[level]){
      blob=new Blob([runs[level],blob]);
      runs[level++]=null;
    }
    runs[level]=blob;
  }
  function append(bytes){
    hash.update(bytes);
    buffer??=new Uint8Array(chunkBytes);
    for(let i=0;i<bytes.length;){
      const count=Math.min(buffer.length-used,bytes.length-i);
      buffer.set(bytes.subarray(i,i+count),used);
      used+=count;i+=count;
      if(used===buffer.length)flush();
    }
  }
  function finish(){
    flush();
    return {blob:new Blob(runs.filter(Boolean).reverse()),sha256:hash.digest()};
  }
  return {append,finish};
}

const fields={
  begin:['kind','bytes','sha256'],status:['transfer'],drop:['transfer'],
  append:['transfer','offset','base64'],finish:['transfer'],read:['transfer','offset','count']
};
export function createTransfers({check}){
  const entries=new Map();
  let closed=false,preview;
  function clearPreview(){preview=undefined}
  function active(signal){
    signal?.throwIfAborted();
    if(closed)fail('REVOKED','Transfer session has closed.','','Pair a new session.');
    check('read');
  }
  function grant(direction,kind){
    if(direction==='upload')check(['checkpoint','reference'].includes(kind)?'run':'write');
    else{
      check('export');
      if(['csv','json','table','checkpoint','portable','oem','czml','irene','svg','png','apng','webm','science'].includes(kind))check('run');
    }
  }
  function lookup(id,signal){
    active(signal);
    const t=entries.get(id);
    if(!t)fail('TRANSFER_NOT_FOUND','Transfer is absent from this session.','transfer','Begin a new upload or request a new chunked export.');
    grant(t.direction,t.kind);
    return t;
  }
  function discard(t,code,message,path){
    entries.delete(t.transfer);
    fail(code,message,path,'The invalid upload was discarded. Begin a new upload using the original file.');
  }
  function validateUtf8(t,bytes){
    if(!t.decoder)return; // OFP1 is a binary archive, not a text file.
    try{t.decoder.decode(bytes,{stream:!!bytes});}
    catch{discard(t,'TRANSFER_ENCODING','The uploaded file must be valid UTF-8.','base64');}
  }
  async function request(args,signal){
    active(signal);
    const {action,transfer,kind,bytes,sha256,offset}=args;
    assert(Object.hasOwn(fields,action),'Unknown transfer action.','action');
    for(const key of Object.keys(args))assert(key==='action'||fields[action].includes(key),key+' is not accepted by '+action+'.',key);
    if(action==='begin'){
      assert(['project','checkpoint','portable','reference','science'].includes(kind),'Upload a project, checkpoint, UTF-8 reference, scientific file or portable archive.','kind');
      grant('upload',kind);
      assert(Number.isSafeInteger(bytes)&&bytes>=0,'Supply a nonnegative exact byte count.','bytes');
      assert(typeof sha256==='string'&&/^[a-f0-9]{64}$/i.test(sha256),'Supply a SHA-256 hex digest.','sha256');
      const t={transfer:token(),direction:'upload',kind,offset:0,bytes,sha256:sha256.toLowerCase(),ready:false,
        build:artifactBuilder(),decoder:['portable','science'].includes(kind)?null:new TextDecoder('utf-8',{fatal:true})};
      entries.set(t.transfer,t);
      return summary(t);
    }
    const t=lookup(transfer,signal);
    if(action==='drop'){
      if(preview?.transfer===transfer)clearPreview();
      entries.delete(transfer);return {transfer,dropped:true};
    }
    if(t.local&&!t.sha256)fail('TRANSFER_INCOMPLETE','Decode the local file to compute its checksum.','transfer');
    if(action==='status')return summary(t);
    if(action==='read'){
      assert(t.direction==='download','Only exported artifacts may be read.','transfer');
      const count=args.count??chunkBytes;
      assert(Number.isSafeInteger(count)&&count>=1&&count<=chunkBytes,'Read 1 to '+chunkBytes+' bytes per call.','count');
      // Earlier offsets are replayable after a dropped response. No holes.
      if(!Number.isSafeInteger(offset)||offset<0||offset>t.offset)
        fail('TRANSFER_OFFSET','Read at or before byte '+t.offset+'.','offset');
      const end=Math.min(offset+count,t.bytes);
      const range=new Uint8Array(await t.blob.slice(offset,end).arrayBuffer());
      lookup(transfer,signal);
      t.offset=Math.max(t.offset,end);
      return {...summary(t),offset,next:end<t.bytes?end:null,base64:base64(range)};
    }
    assert(t.direction==='upload','Use append and finish for uploads only.','transfer');
    if(action==='append'){
      assert(!t.ready,'Upload already finalized.','transfer');
      if(offset!==t.offset)fail('TRANSFER_OFFSET','Append at byte '+t.offset+'.','offset');
      const raw=decode(args.base64);
      assert(raw.length<=t.bytes-t.offset,'Chunk exceeds declared upload size.','base64');
      validateUtf8(t,raw);
      t.build.append(raw);
      t.offset+=raw.length;
      return summary(t);
    }
    if(!t.ready){
      if(t.offset!==t.bytes)fail('TRANSFER_INCOMPLETE','Received '+t.offset+' of '+t.bytes+' bytes.','transfer');
      validateUtf8(t);
      const file=t.build.finish();
      if(file.sha256!==t.sha256||file.blob.size!==t.bytes)discard(t,'TRANSFER_DIGEST','SHA-256 or byte count mismatch.','sha256');
      t.blob=file.blob;t.ready=true;
      delete t.build;delete t.decoder;
    }
    return summary(t);
  }

  function uploaded(transfer,kind,signal){
    const t=lookup(transfer,signal);
    assert(t.direction==='upload'&&t.kind===kind,'Use a completed '+kind+' upload.','transfer');
    if(!t.ready)fail('TRANSFER_INCOMPLETE','Call finish before using the upload.','transfer');
    return {blob:t.blob,...summary(t)};
  }
  // Only the owning editor can stage a Blob. Slice strips file names and
  // other File metadata without reading bytes or copying them through JSON.
  function uploadScience(file,signal){
    active(signal);check('run');grant('upload','science');
    assert(file instanceof Blob&&file.size>0,'Choose a nonempty scientific file.');
    const blob=Blob.prototype.slice.call(file),transfer=token();
    entries.set(transfer,{transfer,direction:'upload',kind:'science',local:true,ready:true,
      bytes:blob.size,offset:blob.size,blob});
    return transfer;
  }
  async function decodeScience(transfer,{signal,key,commit,maxBytes},decode){
    const {blob}=uploaded(transfer,'science',signal);
    const reviewed=preview;
    clearPreview();
    if(commit&&reviewed?.transfer===transfer&&reviewed.key===key)
      return {file:JSON.parse(reviewed.json)};
    const result=await decode(blob);
    const t=lookup(transfer,signal);
    // The codec hashes the actual source bytes in its worker. Pin that
    // digest for local files and verify it against finalized MCP uploads.
    const digest=result.file.table.run.metadata.sha256;
    if(!/^[a-f0-9]{64}$/.test(digest)||t.sha256&&t.sha256!==digest)
      discard(t,'TRANSFER_DIGEST','The decoded file failed its SHA-256 check.','transfer');
    t.sha256=digest;
    // A single, detached review across all handles. Large imports work as
    // before without pinning a second copy while the operator reviews them.
    const budget=Math.min(1048576,Math.floor(maxBytes/8));
    if(!commit&&blob.size<=budget&&result.file.bytes*3+key.length*2<=budget){
      const json=JSON.stringify(result.file);
      if(2*(json.length+key.length)<=budget)preview={transfer,key,json};
    }
    return result;
  }
  async function text(transfer,kind,signal){
    const t=uploaded(transfer,kind,signal);
    assert(t.kind!=='portable','Read portable data through of_portable.','transfer');
    assert(t.kind!=='science','Read scientific data through of_custom in decode mode.','transfer');
    // Only explicit import or checkpoint resume materializes the validated JSON.
    const data=await t.blob.text();
    lookup(transfer,signal);
    return data;
  }
  async function download(text,kind,signal){
    active(signal);
    assert(exportsAllowed.includes(kind)&&typeof text==='string','Expected an exported text artifact.','kind');
    grant('download',kind);
    const build=artifactBuilder();
    let started=performance.now();
    for(let start=0;start<text.length;){
      let end=Math.min(text.length,start+65536);
      // Keep a UTF-16 surrogate pair together at a block boundary.
      const last=text.charCodeAt(end-1);
      if(end<text.length&&last>=0xd800&&last<=0xdbff)end--;
      build.append(encoder.encode(text.slice(start,end)));
      start=end;
      if(performance.now()-started>=20){
        if(globalThis.scheduler?.yield)await scheduler.yield();
        else await new Promise(resolve=>setTimeout(resolve,0));
        active(signal);
        started=performance.now();
      }
    }
    return downloadBlob(build.finish(),kind,signal);
  }
  // Only session code calls this with browser-worker output. Never accept
  // an external digest as evidence for an incoming artifact.
  function downloadBlob(file,kind,signal){
    active(signal);grant('download',kind);
    assert((exportsAllowed.includes(kind)||['portable','oem','czml','irene','svg','png','apng','webm','science'].includes(kind))&&
      file.blob instanceof Blob&&/^[0-9a-f]{64}$/.test(file.sha256),'Invalid artifact worker output.','kind');
    const t={transfer:token(),direction:'download',kind,offset:0,bytes:file.blob.size,ready:true,blob:file.blob,sha256:file.sha256};
    entries.set(t.transfer,t);
    return summary(t);
  }
  // A local workflow can save the immutable browser Blob without a base64
  // round trip. Never consume the transfer or change its remote read cursor.
  async function verifiedDownload(descriptor,signal){
    const {transfer,direction,kind,bytes,sha256}=descriptor;
    const t=lookup(transfer,signal);
    assert(direction==='download'&&t.direction==='download'&&t.ready&&t.kind===kind&&t.bytes===bytes&&t.sha256===sha256,
      'Choose the original descriptor for this download.','transfer');
    const hash=incrementalSha256();
    for(let offset=0;offset<bytes;offset+=chunkBytes){
      const part=await t.blob.slice(offset,offset+chunkBytes).arrayBuffer();
      lookup(transfer,signal);
      hash.update(new Uint8Array(part));
    }
    if(hash.digest()!==sha256)fail('TRANSFER_DIGEST','The file failed its SHA-256 check.','transfer','Repeat the export.');
    return t.blob;
  }
  function close(){closed=true;clearPreview();entries.clear();}
  return {request,text,uploaded,uploadScience,decodeScience,clearPreview,download,downloadBlob,verifiedDownload,close};
}
