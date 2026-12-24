// A local per-project checkpoint journal and replaceable binary page cache.
// There is no executable state or authority here. Only the outer Studio holds
// this handle. A recovered checkpoint must go through new operator review.
import {localSha256} from './local-sha256.mjs';

const MiB=1024*1024,dbName='nebula-science-v1',buckets=['records','pages','usage','recency'];
const volatile=new Map(),memoryCeiling=32*MiB;
const error=(message,code='STORAGE')=>Object.assign(Error(message),{code});
const quota=()=>error('Scientific storage is full. Free space or choose smaller checkpoint batches.','STORAGE_QUOTA');
const validHash=hash=>typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash);
const empty=()=>({records:0,recordBytes:0,pages:0,pageBytes:0,evicted:0,clock:0});
const sum=stats=>stats.recordBytes+stats.pageBytes;
const restricted=/^(?:__proto__|prototype|constructor|approval|approvals|approved|authorized|authorization|grant|grants|consent|credentials|password|token|accessToken|apiKey|bearer|sourceCode)$/i;
function keyCheck(k,prefix=false){
  if(typeof k!=='string'||!prefix&&!k.trim())throw error('Expected a local storage key.','STORAGE_KEY');
}
function allowance(value){
  if(!Number.isSafeInteger(value)||value<0)throw error('Use a non-negative storage byte allowance.','STORAGE_BUDGET');
  return value;
}
// Detach typed slices, including subarrays of larger private buffers. Charge
// decoded working bytes conservatively before persisting checkpoint data.
function capture(item,limit){
  const seen=new Set();
  let bytes=0;
  const charge=n=>{bytes+=n;if(bytes>limit)throw quota()};
  function copy(v,depth){
    if(depth>48||seen.has(v))throw error('Expected an acyclic checkpoint.','STORAGE_VALUE');
    charge(8);
    if(v===null||Number.isFinite(v)||typeof v==='boolean')return v;
    if(typeof v==='string'){charge(2*v.length);return v}
    if(ArrayBuffer.isView(v)&&!(v instanceof DataView)){
      charge(v.byteLength);
      return v instanceof Uint8Array?new Uint8Array(v):new v.constructor(v);
    }
    if(!v||typeof v!=='object'||!Array.isArray(v)&&![Object.prototype,null].includes(Object.getPrototypeOf(v)))
      throw error('Expected plain checkpoint data.','STORAGE_VALUE');
    seen.add(v);
    const out=Array.isArray(v)?[]:{};
    for(const k of Object.keys(v)){
      if(restricted.test(k))throw error('Credentials and approvals cannot be saved in science storage.','STORAGE_VALUE');
      if(v[k]===undefined)continue;
      charge(2*k.length);
      out[k]=copy(v[k],depth+1);
    }
    seen.delete(v);
    return out;
  }
  const value=copy(item,0);
  return {value,bytes};
}

function openDatabase(factory,signal){
  return new Promise((resolve,reject)=>{
    const op=factory.open(dbName,1);
    let ended=false;
    const finish=(ok,result)=>{
      if(ended){if(ok)result.close();return}
      ended=true;
      signal?.removeEventListener('abort',stop);
      if(ok)resolve(result);else reject(result);
    };
    const stop=()=>finish(false,signal.reason);
    signal?.addEventListener('abort',stop,{once:true});
    op.onupgradeneeded=()=>{
      if(ended){op.transaction.abort();return}
      for(const name of buckets){
        const store=op.result.createObjectStore(name);
        if(name==='recency')store.createIndex('oldest',['owner','tick']);
      }
    };
    op.onerror=()=>finish(false,op.error);
    op.onblocked=()=>finish(false,error('Local database is busy in another tab.'));
    op.onsuccess=()=>{
      const db=op.result;
      db.onversionchange=()=>db.close();
      finish(true,db);
    };
  });
}
function read(request){
  return new Promise((resolve,reject)=>{
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>resolve(request.result);
  });
}

// Compound keys avoid prefix collisions, even when a project ID contains
// separators. Arrays sort above every string and numeric recency counter.
function durable(db,owner){
  const range=IDBKeyRange.bound([owner],[owner,[]],false,true);
  function run(write,signal,task){
    signal?.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(buckets,write?'readwrite':'readonly');
      let answer,failure;
      const stop=reason=>{failure??=reason;try{tx.abort()}catch{}};
      const onAbort=()=>stop(signal.reason);
      const clean=()=>signal?.removeEventListener('abort',onAbort);
      signal?.addEventListener('abort',onAbort,{once:true});
      tx.onabort=()=>{clean();reject(failure??tx.error??error('Local database transaction failed.'))};
      tx.oncomplete=()=>{clean();resolve(answer)};
      const table=name=>tx.objectStore(name);
      const ops={
        get:(name,key)=>read(table(name).get([owner,key])),
        set:(name,key,value)=>read(table(name).put(value,[owner,key])),
        remove:(name,key)=>read(table(name).delete([owner,key])),
        oldest:()=>read(table('recency').index('oldest').get(range)),
        clear:()=>Promise.all(buckets.map(name=>read(table(name).delete(range)))),
        entries:(prefix,accept)=>new Promise((done,fail)=>{
          const cursor=table('records').openCursor(IDBKeyRange.bound([owner,prefix],[owner,[]],false,true));
          cursor.onerror=()=>fail(cursor.error);
          cursor.onsuccess=()=>{
            const current=cursor.result;
            if(!current||!current.key[1].startsWith(prefix)){done();return}
            try{accept(current.key[1],current.value);current.continue()}catch(e){fail(e)}
          };
        })
      };
      Promise.resolve(task(ops)).then(value=>{answer=value},stop);
    });
  }
  return {run,close:()=>db.close()};
}

// The fallback is shared only within this JS realm. Serialize mutations so
// independent sessions see complete records. Never retain unbounded raw data.
let pending=Promise.resolve();
function temporary(owner){
  function run(write,signal,task){
    const perform=async()=>{
      signal?.throwIfAborted();
      const saved=volatile.get(owner);
      const data=saved??Object.fromEntries(buckets.map(k=>[k,new Map()]));
      // Keep an undo log for transaction aborts, without copying every page.
      const undo=[];
      function change(name,key,value){
        const table=data[name],old=table.get(key);
        undo.push(()=>old===undefined?table.delete(key):table.set(key,old));
        if(value===undefined)table.delete(key);else table.set(key,value);
      }
      try{
        const result=await task({
          get:(name,key)=>data[name].get(key),set:change,remove:(name,key)=>change(name,key),
          clear:()=>{for(const name of buckets)for(const key of data[name].keys())change(name,key)},
          oldest:()=>{
            let old;
            for(const entry of data.recency.values())if(!old||entry.tick<old.tick)old=entry;
            return old;
          },
          entries:(prefix,accept)=>{
            for(const key of [...data.records.keys()].sort())if(key.startsWith(prefix))accept(key,data.records.get(key));
          }
        });
        signal?.throwIfAborted();
        if(write){
          const stats=data.usage.get('total')??empty();
          const charged=(id,s)=>sum(s)+s.pages*512+s.records*128+2*id.length;
          let used=charged(owner,stats);
          for(const [id,v] of volatile)if(id!==owner)used+=charged(id,v.usage.get('total'));
          if(used>memoryCeiling)throw quota();
          if(stats.records||stats.pages)volatile.set(owner,data);else volatile.delete(owner);
        }
        return result;
      }catch(e){for(const restore of undo.reverse())restore();throw e}
    };
    const result=pending.then(perform);
    pending=result.catch(()=>{});
    return result;
  }
  return {run,close(){}};
}

const usage=async io=>({...await io.get('usage','total')??empty()});
const save=(io,stats)=>io.set('usage','total',stats);
async function removePage(io,stats,entry){
  await io.remove('pages',entry.key);
  await io.remove('recency',entry.key);
  stats.pages--;stats.pageBytes-=entry.bytes;stats.evicted++;
}
async function trim(io,stats,room){
  while((stats.pageBytes>room||stats.pages>16384)&&stats.pages){
    const oldest=await io.oldest();
    if(!oldest)throw error('Missing cache index. Clear local science storage for this project.');
    await removePage(io,stats,oldest);
  }
}

// The cache can be rebuilt from .ofp pages. Never evict checkpoints to
// satisfy a cache write. Quota errors on checkpoints remain observable.
export async function openScienceStore(projectId,options={}){
  keyCheck(projectId);
  const {signal}=options;
  signal?.throwIfAborted();
  const memoryBytes=Math.min(allowance(options.memoryBytes??8*MiB),memoryCeiling);
  const requested=allowance(options.cacheBytes??64*MiB);
  const maxRecordBytes=allowance(options.maxRecordBytes??32*MiB);
  let db,quotaBytes=null,cacheBytes=requested,warning='',hits=0,misses=0,closed=false;
  try{
    const factory=Object.hasOwn(options,'indexedDB')?options.indexedDB:globalThis.indexedDB;
    if(factory&&globalThis.IDBKeyRange)db=await openDatabase(factory,signal);
  }catch{signal?.throwIfAborted()}
  const persistent=!!db;
  if(persistent){
    try{
      const estimate=await globalThis.navigator?.storage?.estimate?.();
      if(Number.isFinite(estimate?.quota)){
        quotaBytes=estimate.quota;
        cacheBytes=Math.min(cacheBytes,Math.floor(Math.max(0,quotaBytes-(estimate.usage??0))/16));
      }
    }catch{} // The estimate is optional. Writes also handle actual quota errors.
  }else{
    warning='IndexedDB unavailable. Recovery is in memory only and will be lost on reload.';
    cacheBytes=Math.min(cacheBytes,memoryBytes);
    quotaBytes=memoryBytes;
  }
  if(signal?.aborted){db?.close();signal.throwIfAborted()}
  const access=persistent?durable(db,projectId):temporary(projectId);
  const room=stats=>persistent?cacheBytes:Math.min(cacheBytes,memoryBytes-stats.recordBytes);
  async function run(write,signal,task){
    if(closed)throw error('Local science store is closed.','STORAGE_CLOSED');
    signal?.throwIfAborted();
    try{return await access.run(write,signal,task)}
    catch(e){
      signal?.throwIfAborted();
      if(e.name==='QuotaExceededError')throw quota();
      throw e;
    }
  }
  async function write(signal,task){
    try{return await run(true,signal,task)}
    catch(e){
      if(e.code!=='STORAGE_QUOTA')throw e;
      const retry=await run(true,signal,async io=>{
        const stats=await usage(io);
        if(!stats.pages)return false;
        await trim(io,stats,0);
        await save(io,stats);
        return true;
      });
      if(!retry)throw e;
      return run(true,signal,task);
    }
  }
  const detach=row=>persistent?row.value:structuredClone(row.value);
  return {
    async get(key,{signal}={}){
      keyCheck(key);
      return run(false,signal,async io=>{
        const row=await io.get('records',key);
        return row&&detach(row);
      });
    },
    async put(key,value,{signal}={}){
      keyCheck(key);
      signal?.throwIfAborted();
      const row=capture(value,persistent?maxRecordBytes:Math.min(maxRecordBytes,memoryBytes));
      row.bytes+=key.length*2;
      return write(signal,async io=>{
        const stats=await usage(io),previous=await io.get('records',key);
        if(!previous)stats.records++;
        stats.recordBytes+=row.bytes-(previous?.bytes??0);
        if(!persistent&&stats.recordBytes>memoryBytes)throw quota();
        await trim(io,stats,room(stats));
        await io.set('records',key,row);
        await save(io,stats);
        return true;
      });
    },
    async delete(key,{signal}={}){
      keyCheck(key);
      return run(true,signal,async io=>{
        const previous=await io.get('records',key);
        if(!previous)return false;
        const stats=await usage(io);
        stats.records--;
        stats.recordBytes-=previous.bytes;
        await io.remove('records',key);
        await save(io,stats);
        return true;
      });
    },
    async entries(prefix='',{signal,maxBytes=maxRecordBytes}={}){
      keyCheck(prefix,true);
      allowance(maxBytes);
      return run(false,signal,async io=>{
        const entries=[];
        let bytes=0;
        await io.entries(prefix,(key,row)=>{
          signal?.throwIfAborted();
          bytes+=row.bytes;
          if(bytes>maxBytes)throw error('Checkpoint list exceeds the read allowance. Use a narrower prefix.','STORAGE_BUDGET');
          entries.push([key,detach(row)]);
        });
        return entries;
      });
    },
    async putPage(hash,raw,{signal}={}){
      signal?.throwIfAborted();
      if(!validHash(hash)||!(raw instanceof Uint8Array)||!raw.length||raw.length>MiB)
        throw error('Expected a binary page of at most 1 MiB and a SHA-256 hash.','DATASET_INTEGRITY');
      const bytes=raw.length,page=new Uint8Array(raw);
      if(localSha256(page)!==hash)throw error('Binary page hash mismatch.','DATASET_INTEGRITY');
      try{
        const ok=bytes<=cacheBytes&&await write(signal,async io=>{
          const stats=await usage(io);
          if(bytes>room(stats))return false;
          const old=await io.get('recency',hash);
          if(old){stats.pages--;stats.pageBytes-=old.bytes}
          stats.pages++;stats.pageBytes+=bytes;
          await io.set('pages',hash,page);
          await io.set('recency',hash,{key:hash,owner:projectId,bytes,tick:++stats.clock});
          await trim(io,stats,room(stats));
          await save(io,stats);
          return true;
        });
        if(!ok)warning='Page cache allowance reached. Data remains in the project.';
        return ok;
      }catch(e){
        signal?.throwIfAborted();
        if(e.code!=='STORAGE_QUOTA')throw e;
        warning='Page cache storage full. Data remains in the project.';
        return false;
      }
    },
    async getPage(hash,{signal}={}){
      if(!validHash(hash))throw error('Expected a SHA-256 page hash.','DATASET_INTEGRITY');
      const result=await run(true,signal,async io=>{
        const row=await io.get('recency',hash);
        if(!row)return;
        const raw=await io.get('pages',hash),stats=await usage(io);
        if(!(raw instanceof Uint8Array)||raw.length!==row.bytes||raw.length>MiB||localSha256(raw)!==hash){
          await removePage(io,stats,{...row,key:hash});
          await save(io,stats);
          warning='Removed a damaged cache page. Reading original project data.';
          return;
        }
        await io.set('recency',hash,{...row,tick:++stats.clock});
        await save(io,stats);
        return persistent?raw:raw.slice();
      });
      if(result)hits++;else misses++;
      return result;
    },
    async status({signal}={}){
      return run(false,signal,async io=>{
        const {clock,...stats}=await usage(io);
        return {persistent,backend:persistent?'indexeddb':'memory',...stats,bytes:sum(stats),quotaBytes,cacheBytes,
          hits,misses,warning};
      });
    },
    async clear({signal}={}){
      await run(true,signal,io=>io.clear());
      hits=misses=0;
    },
    close(){if(!closed){closed=true;access.close()}}
  };
}
