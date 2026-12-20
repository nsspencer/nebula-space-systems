// Device tuning never becomes a physical model input. The same portable study
// can be replayed on another host with different memory and thread budgets.
import {reserveJob,deviceBudget} from './compute-queue.mjs';
const key='orbital.compute.v1',historyKey=key+'.runs';
export const defaults=Object.freeze({
  engine:'auto',workers:0,parallel:'auto',tileSize:512,cacheMiB:96,scratchMiB:32,
  stateCache:8192,verify:false,studyBatch:16,history:20,totalWorkers:0,memoryMiB:0
});
export const limits={workers:[0,8],totalWorkers:[0,Number.MAX_SAFE_INTEGER],memoryMiB:[0,Number.MAX_SAFE_INTEGER],tileSize:[32,4096],cacheMiB:[0,512],scratchMiB:[1,128],stateCache:[0,65536],studyBatch:[1,1024],history:[0,100]};
export const engines={auto:'Automatic',wasm:'WebAssembly SIMD',js:'JavaScript reference',gpu:'GPU prefilter + CPU'};
export const parallels={auto:'Automatic',always:'Parallel when possible',never:'One worker'};
export function computeSettings(value={}){
  const result={...defaults};
  if(!value||typeof value!=='object')return result;
  for(const [k,[lo,hi]] of Object.entries(limits)){
    if(Number.isInteger(value[k])&&value[k]>=lo&&value[k]<=hi)result[k]=value[k];
  }
  if(Object.hasOwn(engines,value.engine))result.engine=value.engine;
  if(Object.hasOwn(parallels,value.parallel))result.parallel=value.parallel;
  result.verify=value.verify===true;
  return result;
}
let memory,history;
if(typeof window!=='undefined')window.addEventListener('storage',event=>{
  if(event.key===key||event.key==null)memory=undefined;
  if(event.key===historyKey||event.key==null){
    history=undefined;window.dispatchEvent(new Event('orbital-compute'));
  }
});
export function getCompute(){
  if(memory)return {...memory};
  try{return computeSettings(JSON.parse(localStorage.getItem(key)));}
  catch{return {...defaults};}
}
export function putCompute(value){
  memory=computeSettings(value);
  try{localStorage.setItem(key,JSON.stringify(memory));return true;}catch{return false;}
}
export function workerLimit(settings,cores=globalThis.navigator?.hardwareConcurrency||2){
  return settings.parallel==='never'?1:settings.workers||Math.max(1,Math.min(4,cores-1));
}
export function getComputeHistory(){
  if(history)return history.slice();
  try{
    const parsed=JSON.parse(localStorage.getItem(historyKey));
    if(Array.isArray(parsed))return parsed.filter(x=>x&&typeof x==='object').slice(0,100);
  }catch{}
  return [];
}
export function writeHistory(entries){
  history=entries.slice(0,100);
  try{localStorage.setItem(historyKey,JSON.stringify(history));}catch{}
  if(typeof window!=='undefined')window.dispatchEvent(new Event('orbital-compute'));
}
export function recordExecution(job){
  if(typeof window==='undefined')return;
  const cap=getCompute().history;
  if(cap)writeHistory([{...job,finished:new Date().toISOString()},...getComputeHistory()].slice(0,cap));
}
export function monitorCompute(worker){
  worker.addEventListener('message',({data})=>{if(data.execution)recordExecution(data.execution);});
  return worker;
}
export const scheduleJob=options=>reserveJob(options,deviceBudget(getCompute()));

// Keep warmed module graphs and pinned inputs. Charge the budget from request
// to last response, not for the lifetime of an idle results or preview window.
// Snapshot a request immediately so queued jobs cannot observe later UI edits.
export function budgetWorker(url,label,{interactive=false,workerMiB=48,desired=1,options={type:'module'},
    control=()=>false,final=data=>!('progress' in data)&&!data.ready,prepare=value=>value}={}){
  const worker=new Worker(url,options);
  if(typeof window==='undefined'||!worker.addEventListener)return worker;
  const send=worker.postMessage.bind(worker),terminate=worker.terminate.bind(worker);
  let job,waiting=[],running=0,granted=0,closed=false;
  function release(){
    job?.release();job=null;running=granted=0;waiting=[];
  }
  worker.terminate=()=>{closed=true;release();terminate();};
  function fail(reason){
    worker.terminate();
    worker.dispatchEvent(new ErrorEvent('error',{message:reason,cancelable:true}));
  }
  function dispatch(data,options){
    send(prepare(data,granted),options);
    running++;
  }
  worker.addEventListener('error',release);
  worker.addEventListener('messageerror',release);
  worker.addEventListener('message',({data})=>{
    if(!job)return;
    job.progress(data.progress??data.i/data.count);
    if(final(data)&&--running===0)release();
  });
  worker.postMessage=(value,options)=>{
    if(closed)return;
    if(value?.cancel){
      if(granted)send(value,options);
      release();return;
    }
    if(control(value)){
      if(waiting.length)waiting.push({value:structuredClone(value),control:true});
      else send(value,options);
      return;
    }
    if(granted){dispatch(value,options);return;}
    const transfer=Array.isArray(options)?options:options?.transfer;
    const copy=structuredClone(value,{transfer});
    waiting.push({value:copy});
    if(job)return;
    const ticket=job=scheduleJob({label,interactive,workerMiB,desired,cancel:()=>fail(label+' stopped in Active jobs.')});
    ticket.ready.then(slots=>{
      if(job!==ticket||!slots)return;
      granted=slots;
      try{
        for(const entry of waiting){
          if(entry.control)send(entry.value);else dispatch(entry.value);
        }
        waiting=[];
      }catch(e){fail(e.message);}
    });
  };
  return worker;
}
export const labWorker=()=>monitorCompute(budgetWorker('/lab-worker.mjs','Workbench',{interactive:true}));

// A path solve is synchronous inside the worker. Give the shared graphics
// cache one lazily allocated worker so a stop can interrupt that solve without
// killing reports, properties or analysis jobs in the desk's worker.
export function pathSolver(project,create=()=>budgetWorker('/lab-worker.mjs','Orbit events',{interactive:true})){
  let worker,serial=0,pending,idle;
  function stop(reason){
    clearTimeout(idle);
    const old=worker;worker=null;
    if(old){
      old.onmessage=old.onerror=old.onmessageerror=null;
      old.terminate();
    }
    pending?.(reason??new DOMException('Orbit events canceled.','AbortError'));
  }
  function compute(request,signal){
    if(pending)return Promise.reject(Error('The previous orbit event batch is still running.'));
    if(signal?.aborted)return Promise.reject(signal.reason);
    clearTimeout(idle);
    return new Promise((resolve,reject)=>{
      const first=!worker,token=++serial;
      const cancel=()=>stop();
      pending=(error,result)=>{
        pending=null;
        signal?.removeEventListener('abort',cancel);
        if(error)reject(error);
        else{
          // Release the pinned scenario after inactivity even if the viewer
          // remains open. Packed intervals still live in the bounded cache.
          idle=setTimeout(()=>stop(),30000);
          resolve(result);
        }
      };
      try{
        const current=worker??=create();
        signal?.addEventListener('abort',cancel,{once:true});
        current.onmessage=({data})=>{
          if(current!==worker||data.serial!==token||!pending)return;
          if(data.error)stop(Error(data.error));
          else pending(null,data.result);
        };
        current.onerror=current.onmessageerror=e=>{
          if(current===worker)stop(Error(e.message||'Unable to load orbit events.'));
        };
        current.postMessage({serial:token,request,project:first?
          {...project,workspace:{...project.workspace,desk:undefined}}:null});
      }catch(error){stop(error);}
    });
  }
  compute.dispose=()=>stop();
  return compute;
}
export const engineeringWorker=()=>budgetWorker('/engineering-worker.mjs','Mission engineering',{
  workerMiB:96,control:data=>data.batchInit||data.batchClose||data.checkpoint,
  final:data=>!data.ready&&!data.recoveryError&&!('progress' in data)
});
