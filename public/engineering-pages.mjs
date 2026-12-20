// Bounded working pages for native engineering worker results. Only the
// numerical ranking projection stays as trial objects until summarization.
// The full trial and gate evidence is kept in immutable browser Blobs.
import {incrementalSha256} from './local-sha256.mjs';
import {artifactBuilder} from './automation-transfer.mjs';

const encode=new TextEncoder();
const schema='orbital-field/engineering-checkpoint/1';
const limits={pageRows:64,pageBytes:512*1024};
const ranking=['design','trial','objective','pass','status','reason','feasible',
  'onTimePct','clockP95Ns','minBatteryPct','programCostUsd','missed'];
const comma=encode.encode(',');
const damaged=()=>{throw Error('Invalid or damaged engineering checkpoint.')};

function meter(){
  return {pages:0,rows:0,bytes:0,largestRowBytes:0,peakPageBytes:0,peakPageRows:0};
}

// A single oversize record gets its own page. Flush synchronously before
// dispatching the next trial, so pending Blob writes never form a queue.
function writer(stats,raw,save){
  let items=[],indices=[],bytes=0;
  function flush(){
    if(!indices.length)return;
    const blob=raw?new Blob(items):new Blob(['[',...items,']'],{type:'application/json'});
    save(blob,indices,stats.rows);
    stats.pages++;
    stats.bytes+=blob.size;
    stats.rows+=indices.length;
    stats.peakPageRows=Math.max(stats.peakPageRows,indices.length);
    stats.peakPageBytes=Math.max(stats.peakPageBytes,blob.size);
    items=[];indices=[];bytes=0;
  }
  function append(row,index){
    const data=encode.encode(JSON.stringify(row));
    stats.largestRowBytes=Math.max(stats.largestRowBytes,data.length);
    if(indices.length&&bytes+1+data.length+(raw?0:2)>limits.pageBytes)flush();
    if(indices.length){items.push(raw?'\n':',');bytes++}
    indices.push(index);
    items.push(data);
    bytes+=data.length;
    if(indices.length===limits.pageRows||bytes>=limits.pageBytes)flush();
  }
  return {append,flush};
}

function archive(base){
  const stats=base?{...base.stats}:meter(),slots=new Map(base?.slots);
  const output=writer(stats,true,(page,indices)=>{
    for(const [slot,index] of indices.entries()){
      if(slots.has(index))damaged();
      slots.set(index,{page,slot});
    }
  });
  async function* lines(signal,consume=false){
    signal?.throwIfAborted();
    output.flush();
    const indices=Array.from(slots.keys()).sort((a,b)=>a-b);
    let last,lines,tick=performance.now();
    for(const index of indices){
      signal?.throwIfAborted();
      const {page,slot}=slots.get(index);
      if(page!==last){
        lines=undefined;
        lines=(await page.text()).split('\n');
        last=page;
        signal?.throwIfAborted();
      }
      if(consume)slots.delete(index);
      yield lines[slot];
      if(performance.now()-tick>12){
        await new Promise(resolve=>setTimeout(resolve,0));
        tick=performance.now();
      }
    }
  }
  async function* rows(signal){
    for await(const text of lines(signal))yield JSON.parse(text);
  }
  // A resumed batch may be paused again or independently consumed. Copy
  // descriptors but share immutable Blob storage with the paused original.
  function fork(){
    output.flush();
    return archive({slots,stats});
  }
  return {...output,stats,lines,rows,fork,has:index=>slots.has(index)};
}

function table(){
  const stats=meter(),types=new Map([['design','text']]),chunks=[];
  const output=writer(stats,false,(blob,indices,offset)=>chunks.push({blob,offset,count:indices.length}));
  function append(row){
    // Keep first-seen column order and the first non-null native type.
    for(const [key,value] of Object.entries(row)){
      if(!types.get(key))types.set(key,value==null?null:typeof value==='string'?'text':typeof value);
    }
    output.append(row);
  }
  function finish(){
    output.flush();
    return {types,packed:{chunks,total:stats.rows}};
  }
  return {append,finish,stats};
}

export function createEngineeringPages(study,restore){
  const raw=restore?.archive?.fork()??archive();
  const fields=[...ranking,...study.uncertainties.filter(x=>x.enabled).map(x=>x.path)];
  const paging={...limits,raw:raw.stats,rankingBytes:0};
  function accept(index,trial){
    if(!raw.has(index))raw.append({index,trial},index);
    const compact={};
    for(const key of fields)if(Object.hasOwn(trial,key))compact[key]=trial[key];
    // The design table uses the first draw's declared settings per design.
    if(trial.trial===1)for(const key of Object.keys(trial)){
      if(key.startsWith('design.'))compact[key]=trial[key];
    }
    paging.rankingBytes+=encode.encode(JSON.stringify(compact)).length;
    return compact;
  }
  function snapshot(meta){
    raw.flush();
    return {...meta,archive:raw};
  }
  async function pack(signal){
    const trials=table(),gates=table();
    for await(const line of raw.lines(signal,true)){
      const {trial:{_gates=[],...row}}=JSON.parse(line);
      trials.append(row);
      for(const gate of _gates)gates.append({design:row.design,trial:row.trial,...gate});
    }
    const tables={trials:trials.finish(),gates:gates.finish()};
    return {tables,paging:{...paging,trials:trials.stats,gates:gates.stats}};
  }
  return {accept,snapshot,pack};
}

// Keep byte-for-byte compatibility with the original V1 JSON envelope. The
// inner digest covers only canonical state JSON. The transfer hashes the
// whole artifact independently, including its schema and inner digest.
const prefix=meta=>JSON.stringify(meta).slice(0,-1)+',"rows":[';
export async function engineeringCheckpoint({archive:raw,...meta},signal,emit=true){
  const build=emit?artifactBuilder():null,hash=incrementalSha256();
  build?.append(encode.encode('{"schema":"'+schema+'","state":'));
  function append(bytes){hash.update(bytes);build?.append(bytes)}
  append(encode.encode(prefix(meta)));
  let count=0;
  for await(const line of raw.lines(signal)){
    if(count++)append(comma);
    append(encode.encode(line));
  }
  if(count!==meta.completed)damaged();
  append(encode.encode(']}'));
  const sha256=hash.digest();
  build?.append(encode.encode(',"sha256":"'+sha256+'"}'));
  return {sha256,file:build?.finish()};
}

// V1 used a single JSON line. Scan the rows array across fixed UTF-8
// boundaries, ignoring commas/brackets inside escaped strings and nested
// records. Integrity checks, duplicate checks and row counts all precede
// worker dispatch. No entire-file text or parsed rows array is allocated.
export async function readEngineeringCheckpoint(blob,signal){
  const raw=archive(),hash=incrementalSha256();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let meta,head='',tail='',row='',depth=0,quoted=false,escaped=false,ended=false,count=0;
  function begin(){
    const {schema:id,state}=JSON.parse(head+']}}');
    if(id!==schema||!Array.isArray(state.rows)||state.kind!=='engineering-study'||state.version!==1||
      !Number.isSafeInteger(state.total)||state.total<1||!Number.isSafeInteger(state.completed)||
      state.completed<0||state.completed>state.total||!/^[0-9a-f]{64}$/.test(state.hash))damaged();
    const {kind,version,hash:key,total,completed}=state;
    meta={kind,version,hash:key,total,completed};
    if(JSON.stringify(state)!==JSON.stringify({...meta,rows:[]}))damaged();
    hash.update(encode.encode(prefix(meta)));
  }
  function accept(){
    const entry=JSON.parse(row);
    const {index,trial}=entry;
    if(!Number.isSafeInteger(index)||index<0||index>=meta.total||!trial||
      typeof trial.design!=='string'||!Number.isSafeInteger(trial.trial)||
      typeof trial.pass!=='boolean'||!(trial.objective===null||Number.isFinite(trial.objective))||
      trial._gates!==undefined&&!Array.isArray(trial._gates))damaged();
    if(count++)hash.update(comma);
    hash.update(encode.encode(JSON.stringify(entry)));
    raw.append(entry,index);
    row='';
  }
  let tick=performance.now();
  for(let offset=0;offset<blob.size;offset+=65536){
    signal?.throwIfAborted();
    const bytes=await blob.slice(offset,offset+65536).arrayBuffer();
    const block=decoder.decode(bytes,{stream:offset+65536<blob.size});
    let start=0;
    if(!meta){
      const open=block.indexOf('[');
      // All V1 header fields have fixed types and a canonical size under
      // 256 bytes. Reject unrelated files before accumulating their text.
      if(open<0)damaged();
      start=open+1;
      head+=block.slice(0,start);
      begin();
    }
    if(ended){
      if(tail.length>65536)damaged();
      tail+=block;
      continue;
    }
    for(let i=start;i<block.length;i++){
      const c=block[i];
      if(quoted){
        if(escaped)escaped=false;
        else if(c==='\\')escaped=true;
        else if(c==='"')quoted=false;
      }else if(c==='"')quoted=true;
      else if(c==='{'||c==='[')depth++;
      else if(depth===0&&(c===','||c===']')){
        row+=block.slice(start,i);
        if(c===','||count||row.trim())accept();
        start=i+1;
        if(c===']'){ended=true;break}
      }else if(c==='}'||c===']'){
        if(--depth<0)damaged();
      }
    }
    if(ended)tail+=block.slice(start);
    else row+=block.slice(start);
    if(performance.now()-tick>12){
      await new Promise(resolve=>setTimeout(resolve,0));
      tick=performance.now();
    }
  }
  signal?.throwIfAborted();
  if(!ended||count!==meta.completed)damaged();
  raw.flush();
  hash.update(encode.encode(']}'));
  const {sha256,state}=JSON.parse(head+']'+tail);
  if(JSON.stringify(state)!==JSON.stringify({...meta,rows:[]}))damaged();
  if(sha256!==hash.digest())damaged();
  return {restore:{...meta,archive:raw},sha256};
}
