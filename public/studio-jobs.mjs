import {buildGraph as checkpointGraph} from './lab-engine.mjs';
import {getCompute,workerLimit,recordExecution,scheduleJob} from './compute-settings.mjs';
import {counters,sumCounters,executionLabel} from './compute-engine.mjs';
// Computation stays on the device. An open tab owns its workers independently
// of the study dialog. Only the latest resumable study per scenario is saved.
const schema=4;
const running=new Map(),memory=new Map();
function identity(p){
  // Camera moves and timeline seeks do not change sample times or inputs.
  const inputs=[schema,p.epoch,p.start,p.end,p.records,p.targets,p.lab,p.coverageDefinitions,p.workspace?.constraints,p.workspace?.calculation];
  // Live channels keep their previous values until refreshed. Consult their
  // effective inputs, including workspace settings outside the lab. The old
  // identity remains valid for projects whose saved sources still match.
  const live=p.lab?.nodes?.filter(n=>n.specialist)??[];
  if(live.length){
    const graph=checkpointGraph(p);
    const invalid=live.filter(n=>graph.items.get(n.id)?.specialistState!=='current');
    if(invalid.length)inputs.push({invalidBindings:invalid.map(n=>n.id)});
  }
  return JSON.stringify(inputs);
}
export {identity as checkpointSignature};
// Rebuilding a private project can change the insertion order of fields
// (e.g. detached trajectory arrays). JSON object order is immaterial. Keep
// the fast path for normal saves and preserve order of time series and cases.
function matches(a,b){
  if(a===b)return true;
  if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;
  function equal(x,y){
    if(x===y)return true;
    if(!x||!y||typeof x!=='object'||typeof y!=='object'||Array.isArray(x)!==Array.isArray(y))return false;
    const keys=Object.keys(x);
    return keys.length===Object.keys(y).length&&keys.every(k=>Object.hasOwn(y,k)&&equal(x[k],y[k]));
  }
  try{return equal(JSON.parse(a),JSON.parse(b));}catch{return false;}
}
let db;
function database(){
  return db??=new Promise((resolve,reject)=>{
    const req=indexedDB.open('orbital-field-studies',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('checkpoints');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function store(id,value,insert=false){
  const databaseHandle=await database();
  return new Promise((resolve,reject)=>{
    const tx=databaseHandle.transaction('checkpoints',value===undefined?'readonly':'readwrite');
    const s=tx.objectStore('checkpoints');
    const req=value===undefined?s.get(id):value===null?s.delete(id):insert?s.add(value,id):s.put(value,id);
    tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error);
  });
}
function remember(id,state){
  memory.delete(id);
  memory.set(id,state);
  if(memory.size>3)memory.delete(memory.keys().next().value);
}
export async function checkpoint(project,sessionStates){
  const id=project.id;
  const saved=running.get(id)?.state??(sessionStates?sessionStates.get(id):memory.get(id)??await store(id));
  if(matches(saved?.signature,identity(project)))return saved;
  if(running.has(id))return {stale:true};
  return null;
}
// Portable checkpoints are distinct from historical CSV/report values. Replay
// the design (including adaptive search decisions), never executable code.
// Provenance and trust in the measured values still belong to the importer.
export async function validateCheckpoint(project,input){
  const [{buildGraph},{labTradePlan,labTradeOptions},{patternSearch}]=await Promise.all([
    import('./lab-engine.mjs'),import('./lab-trade.mjs'),import('./studio-optimizer.mjs')]);
  const require=(ok,why)=>{if(!ok)throw Error('Study checkpoint · '+why);};
  const signature=identity(project);
  require(matches(input?.signature,signature),'stale scenario or unsupported schema.');
  require(input.mode==='checkpoint'&&Array.isArray(input.rows),'expected a resumable parameter study.');
  const graph=buildGraph(project),{recipe,cases}=labTradePlan(graph,input.recipe);
  const recipeSignature=JSON.stringify(recipe);
  require(input.recipeSignature===undefined||matches(input.recipeSignature,recipeSignature),'changed study definition.');
  const count=cases.length,complete=input.complete===true,search=recipe.method==='optimize';
  require(input.count===count&&input.rows.length<=count,'wrong number of cases.');
  const ids=new Set();
  function readRow(raw,baseline=false){
    const index=raw?.index;
    require(Number.isInteger(index)&&!ids.has(index)&&(baseline?index===-1:index>=0&&index<count),'invalid or duplicate case index.');
    ids.add(index);
    require(typeof raw.partial==='boolean'&&Array.isArray(raw.missing)&&raw.missing.every(x=>typeof x==='string')&&
      raw.partial===(raw.missing.length>0),'invalid quality flags.');
    const row={index,parameters:{},partial:raw.partial,missing:raw.missing.slice()};
    if(typeof raw.error==='string'&&raw.partial)row.error=raw.error;
    recipe.dimensions.forEach((_,i)=>{
      const k='p'+i,value=raw.parameters?.[k];
      require((Number.isFinite(value)||typeof value==='string')&&(baseline||search||value===cases[index][k]),'invalid design input.');
      row.parameters[k]=value;
    });
    recipe.metrics.forEach((_,i)=>{
      const k='m'+i,v=raw[k],trace=raw.trace?.[k];
      require(Number.isFinite(v)||row.partial&&v==null,'invalid measurement.');
      if(v!==undefined)row[k]=v;
      if(trace){
        const {start,end,label}=trace;
        require(Number.isFinite(start)&&Number.isFinite(end)&&end>=start&&typeof label==='string','invalid interval.');
        const point={start,end,label};
        for(const field of ['before','after'])if(trace[field]!=null){
          require(Array.isArray(trace[field])&&trace[field].every(x=>typeof x==='string'),'invalid interval participants.');
          point[field]=trace[field].slice();
        }
        if(typeof trace.missing==='boolean')point.missing=trace.missing;
        (row.trace??={})[k]=point;
      }
    });
    return row;
  }
  const rows=input.rows.map(r=>readRow(r)).sort((a,b)=>a.index-b.index);
  if(search){
    // An optimizer has a deterministic prefix and can finish before its budget.
    const stop=Symbol();let replayed=0,done=false;
    try{
      patternSearch(recipe,cases,(point,i)=>{
        if(!rows[i])throw stop;
        require(rows[i].index===i&&Object.keys(point).every(k=>point[k]===rows[i].parameters[k]),'invalid search trajectory.');
        replayed++;return rows[i];
      });
      done=true;
    }catch(e){if(e!==stop)throw e;}
    require(replayed===rows.length&&(!complete||done),'incomplete search.');
  }else require(!complete||rows.length===count,'incomplete sample set.');
  const state={signature,mode:'checkpoint',recipe,recipeSignature,count,rows};
  if(input.baseline){
    const baseline=readRow(input.baseline,true),{inputs}=labTradeOptions(graph,recipe.shells);
    recipe.dimensions.forEach((d,i)=>{
      const field=inputs.find(f=>f.node===d.node&&f.key===d.key);
      require(baseline.parameters['p'+i]===(field.mixed?'Mixed':field.shell?'No shell':field.value),'invalid baseline.');
    });
    state.baseline=baseline;
  }
  if(complete){require(state.baseline,'missing baseline.');state.complete=true;}
  return structuredClone(state);
}
export async function restoreCheckpoint(project,input,sessionStates){
  const state=await validateCheckpoint(project,input),id=project.id;
  if(!id||running.has(id)||memory.has(id))throw Error('Choose a fresh scenario for study recovery.');
  if(sessionStates){
    if(sessionStates.has(id))throw Error('Choose a fresh session workspace for study recovery.');
    sessionStates.set(id,state);
    return state;
  }
  await store(id,state,true);
  if(!running.has(id))remember(id,state);
  return state;
}
export function studyRunning(id){return running.has(id);}
export function pauseStudy(id){running.get(id)?.pause();}
export async function forgetCheckpoint(project){
  pauseStudy(project.id);
  memory.delete(project.id);
  await store(project.id,null);
}
// A paired workspace supplies a private map. Only ordinary Studio jobs use IndexedDB.
// The resolved value distinguishes pause from an empty feasible set.
export async function runParameterStudy(project,data,{resume=false,keep=true,signal,onProgress,onBatch,compute,sessionStates}={}){
  signal?.throwIfAborted();
  const [{buildGraph},{labTradePlan}]=await Promise.all([import('./lab-engine.mjs'),import('./lab-trade.mjs')]);
  const prior=resume?await checkpoint(project,sessionStates):null;
  if(resume&&!prior?.signature)throw Error('No matching checkpoint to resume.');
  if(studyRunning(project.id))throw Error('A study is already running in this project.');
  const {recipe,cases}=labTradePlan(buildGraph(project),data??prior?.recipe);
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const detach=()=>signal?.removeEventListener('abort',abort);
    const abort=()=>{subscription.terminate(true);detach();reject(signal.reason);};
    const subscription=startStudy(project,recipe,cases.length,keep?'checkpoint':'browser',prior,message=>{
      try{
        if(message.progress!=null){
          if(message.batch)onBatch?.(structuredClone(message.batch));
          onProgress?.(message.progress);return;
        }
        if(message.warning)return;
        detach();
        if(message.error)reject(Error(message.error));
        else resolve(message.result??{paused:message.paused,stopped:true});
      }catch(error){subscription.terminate(true);detach();reject(error);}
    },undefined,compute,sessionStates);
    signal?.addEventListener('abort',abort,{once:true});
  });
}

export function startStudy(project,recipe,count,mode,saved,notify,badge=()=>{},compute,sessionStates){
  const id=project.id,keep=mode==='checkpoint';
  const existing=running.get(id);
  if(existing){
    if(saved!==existing.state)throw Error('A study is already running. Open it or pause it first.');
    return existing.attach(notify);
  }
  const workers=[];
  const policy=compute??getCompute(),started=performance.now();
  const usage=counters();
  let stopped=false,listener,writeTimer,job,last=0,persistence=keep;
  const state={signature:identity(project),mode,recipe,recipeSignature:JSON.stringify(recipe),count,rows:saved?.rows.slice()??[]};
  if(saved&&(!matches(saved.signature,state.signature)||!matches(JSON.stringify(saved.recipe),state.recipeSignature)||
      saved.count!==count||saved.recipeSignature&&!matches(saved.recipeSignature,state.recipeSignature)))
    throw Error('The study checkpoint no longer matches this scenario or design.');
  const seen=new Set(state.rows.map(r=>r.index));
  const emit=data=>listener?.(data);
  function save(){
    if(!persistence)return;
    clearTimeout(writeTimer);writeTimer=null;last=Date.now();
    if(sessionStates){sessionStates.set(id,state);return}
    store(id,state).catch(()=>{
      persistence=false;
      if(!stopped)emit({warning:'Local storage unavailable. Progress is held only in this tab.'});
    });
  }
  const flush=()=>{if(writeTimer)save();};
  function end(message){
    if(stopped)return;
    stopped=true;
    const restored=saved?.rows.length??0;
    const performed=usage.pairs||seen.size>restored;
    const actual=performed?executionLabel(usage):restored?'Saved cases':'No counters';
    recordExecution({...usage,kind:'Parameter study',requested:policy.engine,engine:actual,
      timing:recipe.method,workers:workers.length,status:message?.result?'Completed':message?.error?'Error':'Stopped',
      cases:seen.size-restored,restored,policy,elapsedMs:performance.now()-started});
    running.delete(id);
    workers.forEach(w=>w.terminate());
    job?.release();
    removeEventListener('pagehide',flush);
    document.removeEventListener('visibilitychange',flush);
    if(keep){
      if(!sessionStates)remember(id,state);
      save();
    }
    if(!listener&&keep)badge(id,message?.result?'Study ready':message?.error?'Study failed':'Study paused');
    if(message)emit(message);
    listener=null;
  }
  function attach(fn){
    listener=fn;
    badge(id,'');
    // The caller stores its subscription before the first notification.
    queueMicrotask(()=>{if(listener===fn)emit({progress:seen.size/count});});
    return {terminate(pause=false){
      if(listener!==fn)return;
      listener=null;
      if(stopped)return;
      if(!keep||pause)end();
      else {flush();badge(id,'Study '+seen.size+' / '+count);}
    }};
  }
  function fail(e){end({error:e.message||'The study worker failed to load.'});}
  const desired=recipe.method==='optimize'||count<policy.studyBatch||saved?.complete?1:
    Math.min(workerLimit(policy),Math.ceil(count/policy.studyBatch));
  let finished=0;
  function launch(total){
    if(stopped||!total)return;
    for(let i=0;i<total;i++){
      const worker=new Worker(new URL('./lab-trade.mjs?solve',import.meta.url),{type:'module'});
      workers.push(worker);
      worker.onerror=fail;
      worker.onmessage=({data})=>{
        if(stopped)return;
        if(data.usage)sumCounters(usage,data.usage);
        if(data.error)return end(data);
        if(data.rows||data.row){
          for(const row of data.rows??[data.row])if(!seen.has(row.index)){
            seen.add(row.index);state.rows.push(row);
          }
          if(persistence){
            if(Date.now()-last>1200)save();
            else if(!writeTimer)writeTimer=setTimeout(save,1200);
          }
          if(!listener&&keep)badge(id,'Study '+seen.size+' / '+count);
          job.progress(seen.size/count);
          emit({progress:seen.size/count,batch:data.rows??[data.row]});
          return;
        }
        if(data.result){
          state.complete=true;
          end(data);
          return;
        }
        // Every worker emits a row once. Only the first worker computes
        // the shared baseline and ranks the complete set off the UI thread.
        if(data.baseline)state.baseline=data.baseline;
        if(++finished===total){
          state.rows.sort((a,b)=>a.index-b.index);
          workers[0].postMessage({finish:{baseline:state.baseline,summaries:state.rows}});
        }
      };
      const prior=total===1?state.rows:state.rows.filter(r=>r.index%total===i);
      worker.postMessage({project,recipe,compute:policy,shard:{index:i,count:total,stream:true},prior,
        baseline:saved?.baseline,complete:saved?.complete});
    }
  }
  function pause(){end({stopped:true,paused:keep});}
  job=scheduleJob({label:'Parameter study',desired,workerMiB:48+policy.scratchMiB,
    baseMiB:state.signature.length*2/1048576+count*(192+64*recipe.metrics.length)/1048576,
    action:keep?'Pause':'Stop',cancel:pause});
  job.progress(seen.size/count);
  job.ready.then(launch).catch(fail);
  running.set(id,{state,attach,pause});
  if(keep){
    addEventListener('pagehide',flush);
    document.addEventListener('visibilitychange',flush);
    if(saved?.baseline)state.baseline=saved.baseline;
    save();
  }
  return attach(notify);
}
