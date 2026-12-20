// Stable external merge sort. Keep one run during generation and at most three
// disk pages during each merge. Binary carries bound run metadata to O(log n).
// Use a separate private DB per invocation, including nested group + final sorts.
const namespace='orbital-report-sort-locked-v1-';
function removeDB(id){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.deleteDatabase(id);
    req.onsuccess=()=>resolve();
    req.onerror=()=>reject(req.error);
  });
}
// Forced worker termination skips finally. The browser releases its Web Lock,
// so the next sort can safely reap that DB without touching concurrent runs.
async function acquire(id){
  const locks=globalThis.navigator.locks;
  if(indexedDB.databases){
    for(const {name} of await indexedDB.databases()){
      if(name?.startsWith(namespace)&&/^\d+-\d+-\d+-\d+$/.test(name.slice(namespace.length)))
        await locks.request(name,{ifAvailable:true},lock=>lock?removeDB(name):undefined);
    }
  }
  let acquired,fail,release;
  const ready=new Promise((resolve,reject)=>{acquired=resolve;fail=reject;});
  const held=new Promise(resolve=>{release=resolve;});
  const finished=locks.request(id,()=>{acquired();return held;}).catch(fail);
  await ready;
  return async()=>{release();await finished;};
}
async function temporaryStore(){
  if(!globalThis.indexedDB)throw new Error('Sorting more than runRows needs browser IndexedDB. Enable local storage or increase runRows if memory permits.');
  const locked=!!globalThis.navigator?.locks;
  const id=(locked?namespace:'orbital-report-sort-')+Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  const release=locked?await acquire(id):null;
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open(id,1);
    req.onupgradeneeded=()=>req.result.createObjectStore('pages');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  }).catch(async e=>{await release?.();throw e;});
  const transaction=(mode,operate)=>new Promise((resolve,reject)=>{
    const tx=db.transaction('pages',mode,{durability:'relaxed'});
    tx.onabort=()=>reject(tx.error??new Error('Temporary sort storage failed. Check local storage space.'));
    const req=operate(tx.objectStore('pages'));
    tx.oncomplete=()=>resolve(req.result);
  });
  return {
    write:(id,page,rows)=>transaction('readwrite',s=>s.add(rows,[id,page])),
    read:(id,page)=>transaction('readonly',s=>s.get([id,page])),
    remove:id=>transaction('readwrite',s=>s.delete(IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]))),
    close:async()=>{
      db.close();
      try{await removeDB(id);}finally{await release?.();}
    }
  };
}

export async function* sortRows(input,compare,{signal,runRows,onProgress},stage){
  let store,serial=0,runs=0,seen=0;
  const levels=[],pageSize=Math.min(runRows,512);
  const report=()=>onProgress?.({stage,rows:seen,runs,spill:true,runRows,pageSize});
  const newRun=()=>({id:serial++,pages:0});
  async function writePage(run,rows){
    signal?.throwIfAborted();
    await store.write(run.id,run.pages++,rows);
  }
  function reader(run){
    let index=0,offset=0,rows=[];
    return {
      get value(){return rows[offset];},
      async advance(){
        signal?.throwIfAborted();
        if(++offset<rows.length)return;
        rows=index<run.pages?await store.read(run.id,index++):[];
        offset=0;
      }
    };
  }
  async function merge(left,right){
    const a=reader(left),b=reader(right),out=newRun();
    await Promise.all([a.advance(),b.advance()]);
    let rows=[];
    while(a.value||b.value){
      // The left run always came first, including final uneven merges.
      const next=!b.value||a.value&&compare(a.value,b.value)<=0?a:b;
      rows.push(next.value);
      await next.advance();
      if(rows.length===pageSize){await writePage(out,rows);rows=[];}
    }
    if(rows.length)await writePage(out,rows);
    await store.remove(left.id);
    await store.remove(right.id);
    return out;
  }
  async function flush(rows){
    rows.sort(compare);
    store??=await temporaryStore();
    let run=newRun();
    for(let i=0;i<rows.length;i+=pageSize)await writePage(run,rows.slice(i,i+pageSize));
    rows.length=0;
    runs++;
    report();
    let level=0;
    while(levels[level]){
      run=await merge(levels[level],run);
      levels[level++]=null;
    }
    levels[level]=run;
  }
  try{
    let rows=[];
    for await(const row of input){
      signal?.throwIfAborted();
      if(rows.length===runRows)await flush(rows);
      rows.push(row);
      seen++;
    }
    if(!store){
      signal?.throwIfAborted();
      rows.sort(compare);
      for(const row of rows){signal?.throwIfAborted();yield row;}
      return;
    }
    if(rows.length)await flush(rows);
    let run=null;
    for(const level of levels)if(level)run=run?await merge(level,run):level;
    report();
    for(let i=0;i<run.pages;i++){
      signal?.throwIfAborted();
      for(const row of await store.read(run.id,i)){signal?.throwIfAborted();yield row;}
    }
  }finally{
    await store?.close();
  }
}
