import {engineeringWorker} from './compute-settings.mjs';
// Parallel browser-only paired trials. Workers run one deterministic trial
// at a time. The original draw-major order is restored before aggregation.
import {designCases,summarizeStudy,engineeringExperiment} from './engineering-trades.mjs';
import {localSha256} from './local-sha256.mjs';
import {installationNode} from './rf-installation.mjs';

// The GUI and automation must freeze the exact same worker inputs. A design
// can enable the fleet or switch station IDs even if the baseline does not.
export function engineeringInputs(p,c){
  return {start:p.start,end:p.end,records:c.fleet.settings.enabled||c.study.alternatives.some(a=>a.enabled&&a.path==='fleet.settings.enabled')?p.records:p.records.filter(r=>r[0]===c.spacecraft),targets:p.targets,
    ...(c.installationId&&{lab:{nodes:[installationNode(p,c.installationId,'sat:'+c.spacecraft)]}}),
    workspace:{...(p.workspace.constraints&&{constraints:p.workspace.constraints}),radiation:c.appliedDose?p.workspace.radiation:undefined}};
}

const kind='engineering-study',version=1;
const check=(condition,message)=>{if(!condition)throw Error(message);};
export function createBatch({project,config,restore,progress=()=>{},done,fail,engine,sink}){
  const workers=[],rows=new Map();
  const priorError=engine?.onerror??null;
  let names=[],total=0,next=0,closed=false,signature,restoring=!!restore?.archive;
  // Freeze the batch independently of subsequent GUI edits. The hash
  // prevents mixing mission settings when a checkpoint is reloaded.
  [project,config]=structuredClone([project,config]);
  const fingerprint=()=>signature??=localSha256(new TextEncoder().encode(JSON.stringify([project,config])));
  function validate(index,trial){
    check(Number.isSafeInteger(index)&&index>=0&&index<total&&!rows.has(index),'Duplicate or invalid batch trial.');
    check(trial?.design===names.nameAt(index%names.length)&&trial.trial===Math.floor(index/names.length)+1&&
      typeof trial.pass==='boolean'&&(trial.objective===null||Number.isFinite(trial.objective)),
      'Mismatched batch trial '+(index+1)+'.');
  }
  function insert(index,trial){
    validate(index,trial);
    rows.set(index,sink?sink.accept(index,trial):trial);
  }
  function snapshot(){
    // Only completed trials are durable. An interrupted trial is replayed
    // from its index and the original seeded draw on resume.
    if(restoring)return restore;
    const meta={kind,version,hash:fingerprint(),total,completed:rows.size};
    if(sink)return sink.snapshot(meta);
    return {...meta,
      rows:Array.from(rows,([index,trial])=>({index,trial:structuredClone(trial)})).sort((a,b)=>a.index-b.index)};
  }
  function retire(success){
    if(closed)return;
    closed=true;
    for(const worker of workers){
      worker.onmessage=null;worker.onmessageerror=null;
      worker.onerror=success&&worker===engine?priorError:null;
      if(!success||worker!==engine)worker.terminate();
    }
    // Also retire a supplied worker if cancelled before the first task.
    if(!success&&engine&&!workers.includes(engine))engine.terminate();
    workers.length=0;
  }
  function abort(error){
    if(closed)return;
    retire(false);
    fail(error instanceof Error?error:new Error(String(error)));
  }
  function complete(){
    const ordered=Array.from({length:total},(_,i)=>rows.get(i));
    if(sink)rows.clear();
    const study={...summarizeStudy(config.study,ordered),experiment:engineeringExperiment(config,project)};
    // Release the cloned design definitions in a warm worker before the
    // next mission. Other workers are retired immediately.
    if(engine&&workers.includes(engine))engine.postMessage({batchClose:true});
    retire(true);
    done(study);
  }
  function connect(worker){
    workers.push(worker);
    let current=null;
    function schedule(){
      if(closed)return;
      while(next<total&&rows.has(next))next++;
      if(next===total)return;
      current=next++;
      worker.postMessage({batchIndex:current});
    }
    worker.onerror=e=>abort(new Error(e.message||'The local study worker stopped unexpectedly.'));
    worker.onmessageerror=()=>abort(new Error('Unable to read a local trial result.'));
    worker.onmessage=({data})=>{
      if(closed||data?.ready)return;
      try{
        if(data?.error)throw Error(data.error);
        check(current!==null&&current===data?.index,'Unexpected trial index from the local study worker.');
        insert(current,data.trial);
        current=null;
        progress({progress:rows.size/total,name:data.trial.design,completed:rows.size,total});
        if(closed)return;
        if(rows.size===total)complete();
        else schedule();
      }catch(e){abort(e);}
    };
    // Messages sent to one worker are processed FIFO, including while
    // its module graph is loading. There is no round trip per init.
    worker.postMessage({batchInit:{project,config}});
    schedule();
  }
  async function start(){
    if(closed)return;
    try{
      if(restore){
        check(restore.kind===kind&&restore.version===version&&restore.hash===fingerprint()&&
          restore.total===total&&restore.completed===(restoring?restore.archive.stats.rows:Array.isArray(restore.rows)?restore.rows.length:-1),
          'The comparison checkpoint does not match this mission or study.');
        if(restoring){
          for await(const {index,trial} of restore.archive.rows()){
            if(closed)return;
            insert(index,trial);
          }
          restoring=false;
        }else for(const {index,trial} of restore.rows)insert(index,structuredClone(trial));
        progress({progress:rows.size/total,name:'Restored',completed:rows.size,total});
        if(closed)return;
        if(rows.size===total){complete();return;}
      }
      const requested=config.study.parallelism??1;
      check(Number.isSafeInteger(requested)&&requested>=1,'Choose a positive whole number of study workers.');
      const cpu=globalThis.navigator?.hardwareConcurrency;
      const count=Math.min(requested,total-rows.size,cpu>0?cpu:requested);
      for(let i=0;i<count&&!closed;i++){
        const worker=!i&&engine?engine:engineeringWorker();
        connect(worker);
      }
    }catch(e){abort(e);}
  }
  try{
    names=designCases(config,{preview:true});
    total=config.study.draws*names.length;
    check(Number.isSafeInteger(total)&&total>0,'The trial count exceeds the integer index range.');
    queueMicrotask(start);
  }catch(error){queueMicrotask(()=>abort(error));}
  return {snapshot,cancel:()=>retire(false)};
}
