// Local study recovery. No scripts, credentials or approvals enter this
// journal. A pointer advances only after its preceding records are durable.
import {newId} from './scenario-contract.mjs';
import {ensure} from './science-model.mjs';
import {scienceDigest} from './science-digest.mjs';

const head=id=>'resume:'+id,part=(id,n)=>'case:'+id+':'+n;
const bytes=v=>new TextEncoder().encode(JSON.stringify(v)).byteLength;
const seal=body=>({...body,checksum:scienceDigest(body)});
function checked(entry){
  ensure(entry&&entry.checksum,'Local study checkpoint is missing.','MISSING_CHECKPOINT');
  const {checksum,...value}=entry;
  ensure(checksum===scienceDigest(value),'Checkpoint failed its integrity check.','CHECKPOINT_INTEGRITY');
  return value;
}
function inspect(v){
  const c=checked(v);
  ensure(c.version===1&&Number.isSafeInteger(c.completed)&&c.completed>0&&c.completed<c.total&&
    Number.isSafeInteger(c.parts)&&c.parts>0&&c.parts<=c.completed,'Invalid checkpoint progress.','CHECKPOINT_INTEGRITY');
  return c;
}
export async function readCheckpoint(store,id){
  const c=inspect(await store.get(head(id)));
  ensure(c.id===id,'Checkpoint identity changed.','CHECKPOINT_INTEGRITY');
  return c;
}
export async function localStatus(store,identity){
  const status=await store.status(),checkpoints=[];
  for(const [key,entry] of await store.entries('resume:')){
    const id=key.slice(7);
    try{
      const c=inspect(entry);
      let compatible=false;
      try{compatible=id===c.id&&c.identity===identity(c.analysis)}catch{}
      const {analysis,name,created,updated,completed,total,bytes,study,environment}=c;
      checkpoints.push({id,analysis,name,created,updated,completed,total,bytes,study,environment,compatible,
        ...(!compatible&&{reason:'Inputs, validation rules, runtime or definition changed. Restore the original inputs to resume.'})});
    }catch(e){checkpoints.push({id,compatible:false,name:'Unreadable checkpoint',completed:0,total:0,bytes:0,reason:e.message})}
  }
  return {storage:{...status,entries:status.records},checkpoints};
}
export async function discardCheckpoint(store,id){
  const saved=await store.get(head(id));
  await store.delete(head(id));
  // Drop the pointer first. A stopped cleanup can leave unused pages but
  // never a valid-looking resumable pointer to half of a study.
  let count;
  try{count=inspect(saved).parts}catch{return}
  for(let n=0;n<count;n++)await store.delete(part(id,n));
}
export function studyJournal(plan,d,bound,environment,spec,ctx){
  const {store,checkpointEvery:every,resume,signal}=ctx;
  if(!every&&!resume)return null;
  ensure(store&&ctx.checkpointIdentity,'This study needs a local checkpoint store.','STORAGE_UNAVAILABLE');
  const inputs=Object.entries(bound).map(([id,file])=>[id,d.mode==='stream'?file.sha256:file.contentSha256]);
  const key=scienceDigest([plan.summary.digest,inputs,environment.digest,ctx.checkpointIdentity]);
  ensure(!resume||resume.key===key,'The planned cases, resolved input values or runtime changed.','STALE');
  const batch=d.vectorBatch??1;
  const cadence=Math.ceil((resume?.every??every)/batch)*batch;
  ensure(Number.isSafeInteger(cadence)&&cadence>=1,'Choose a positive case interval for checkpoints.');
  const now=Date.now();
  let cursor=resume??{version:1,id:'study-'+newId(),analysis:d.id,name:d.name,created:now,
    key,identity:ctx.checkpointIdentity,environment:environment.digest,every:cadence,completed:0,total:plan.count,
    bytes:0,parts:0,study:spec,tail:null};
  const offset=cursor.completed;
  ensure(offset%batch===0,'Checkpoint is not on a complete vector boundary.','CHECKPOINT_INTEGRITY');
  const buffered=[];
  async function record(index,id,values){
    if(index<=offset||index===plan.count)return;
    buffered.push({id,values});
    if(index%cadence!==0)return;
    signal.throwIfAborted();ctx.guard();
    const payload=seal({key,previous:cursor.tail,offset:cursor.completed,values:buffered});
    await store.put(part(cursor.id,cursor.parts),payload,{signal});
    const next={...cursor,completed:index,updated:Date.now(),parts:cursor.parts+1,
      tail:payload.checksum,bytes:cursor.bytes+bytes(payload)};
    await store.put(head(cursor.id),seal(next),{signal});
    cursor=next;buffered.length=0;
    ctx.progress(.1+.75*index/plan.count,'Saved '+index+' of '+plan.count+' cases');
  }
  async function* prefix(){
    if(!resume)return;
    let previous=null,count=0;
    for(let n=0;n<resume.parts;n++){
      signal.throwIfAborted();ctx.guard();
      const raw=await store.get(part(cursor.id,n),{signal}),page=checked(raw);
      ensure(page.key===key&&page.previous===previous&&page.offset===count&&page.values?.length===cadence,
        'Checkpoint data is missing or out of order.','CHECKPOINT_INTEGRITY');
      for(const row of page.values){count++;yield row}
      previous=raw.checksum;
    }
    ensure(count===offset&&previous===resume.tail,'Checkpoint does not match its saved progress.','CHECKPOINT_INTEGRITY');
  }
  function* remaining(){
    let count=0;
    for(const item of plan.cases)if(count++>=offset)yield item;
  }
  return {id:cursor.id,offset,prefix,record,remaining:{offset,summary:plan.summary,count:plan.count-offset,finished:plan.finished,
    cases:{[Symbol.iterator]:remaining}}};
}
