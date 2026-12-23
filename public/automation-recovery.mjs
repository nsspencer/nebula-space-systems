// Local and operator-owned. The bridge never sees the index, the parent
// workspace or credentials from a previous connection.
import {newId} from './scenarios.mjs';

let database;
function open(){
  if(database)return database;
  database=new Promise((resolve,reject)=>{
    const request=indexedDB.open('nebula-agent-branches',1);
    request.onupgradeneeded=()=>{
      for(const key of ['summaries','snapshots'])request.result.createObjectStore(key,{keyPath:'id'});
    };
    request.onsuccess=()=>{
      const db=request.result;
      db.onversionchange=()=>{db.close();database=null};
      resolve(db);
    };
    request.onerror=()=>reject(request.error);
  }).catch(error=>{database=null;throw error});
  return database;
}
async function request(store,read){
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(store);
    const result=read(tx.objectStore(store));
    tx.oncomplete=()=>resolve(result.result);
    tx.onabort=()=>reject(tx.error);
  });
}
export const listBranches=()=>request('summaries',s=>s.getAll()).then(rows=>rows.sort((a,b)=>b.saved-a.saved));
export const branchInfo=id=>request('summaries',s=>s.get(id));
export async function readBranch(id){
  const saved=await request('snapshots',s=>s.get(id));
  if(!saved||saved.format!==1||!saved.revision||!saved.project||!saved.base)throw Error('Local version unavailable. Refresh the branch list.');
  return saved;
}
export function branchSummary(row){
  return {id:row.id,label:row.context.branch,name:row.project.name,saved:row.saved,revision:row.revision,
    family:row.family,parent:row.parent,version:row.version,serial:row.serial,study:row.study?.rows?.length,
    workflows:row.workflows?.runs?.length};
}
async function store(row,remove=false){
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['summaries','snapshots'],'readwrite');
    const summaries=tx.objectStore('summaries'),snapshots=tx.objectStore('snapshots');
    const found=summaries.get(row.id);
    let reason;
    found.onsuccess=()=>{
      // Prevent a stale tab from restoring a deleted branch or overwriting
      // a newer revision. A saved version never changes in place.
      try{
        const previous=found.result;
        if((previous?.serial??0)!==(remove?row.serial:row.serial-1)||(!remove&&previous?.version))
          throw Error('Branch changed or deleted in another tab. Save a new version to keep this work.');
        if(remove){summaries.delete(row.id);snapshots.delete(row.id)}
        else{summaries.put(branchSummary(row));snapshots.put(row)}
      }catch(error){reason=error;tx.abort()}
    };
    tx.oncomplete=()=>resolve(remove?null:branchSummary(row));
    tx.onabort=()=>reject(reason??tx.error);
  });
}
export const deleteBranch=summary=>store(summary,true);

export function sessionBranch({restored,project,context}){
  const id=newId();
  return {id,family:restored?.family??id,parent:restored?.version?restored.parent:restored?.id,base:project,context};
}

// A new fork must never persist a withheld run, even if it disconnects
// before the lazy workflow service has checked its own permissions.
export function recoveryInputs(restored,grants){
  const flows=restored?.workflows;
  const match=flows?.version===1&&JSON.stringify(flows.grants)===JSON.stringify([...grants].sort());
  return {
    workflows:match?flows:undefined,
    withheld:!!flows?.runs?.length&&!match,
    study:grants.includes('run')?restored?.study:undefined
  };
}

// One writer, one dirty flag. A long study must never build up a queue of
// copies while IndexedDB is busy. Capture the final state before revocation.
export function recoveryWriter({session,branch,changed,save=store,activity=()=>[]}){
  let serial=0,dirty=false,ending=false,pending,timer,last;
  const capture=async()=>{
    const {revision,retries,workflows,jobs}=session.inspectLocal();
    const project=session.snapshot();
    const row={...branch,format:1,project,revision,retries,workflows,context:structuredClone(branch.context),
      saved:Date.now(),activity:activity().slice(),jobs:jobs.map(({id,type,state,progress,revision})=>({id,type,state,progress,revision}))};
    const study=await session.checkpointLocal();
    if(study&&!study.stale)row.study=study;
    return row;
  };
  async function drain(){
    while(dirty){
      dirty=false;
      try{
        const snapshot=last??capture();
        const result=await save({...await snapshot,serial:serial+1});
        serial++;
        changed?.(result);
      }catch(error){
        changed?.(null,error);
        if(!dirty)throw error;
      }
    }
  }
  function flush(){
    clearTimeout(timer);timer=null;
    if(!dirty)return pending??Promise.resolve();
    return pending??=drain().finally(()=>{pending=null});
  }
  function mark(){
    if(ending)return;
    dirty=true;
    timer??=setTimeout(()=>flush().catch(()=>{}),350);
  }
  function end(){
    if(!ending){
      ending=true;
      last=capture();
      last.catch(()=>{});
      dirty=true;
    }
    return flush();
  }
  async function pin(label){
    const snapshot=await capture();
    return save({...snapshot,id:newId(),version:true,serial:1,parent:branch.id,base:snapshot.project,
      context:{...snapshot.context,branch:label}});
  }
  return {flush,mark,end,pin};
}
