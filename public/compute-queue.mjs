// Admission only. No scenario, orbital elements or computed values travel
// between tabs. The coordinator shares the browser's origin / storage scope.
export function deviceBudget(settings={},hardware=globalThis.navigator??{}){
  const cores=hardware.hardwareConcurrency||2;
  return {slots:settings.totalWorkers||Math.max(1,cores-1),
    memoryMiB:settings.memoryMiB||Math.max(128,Math.floor((hardware.deviceMemory||4)*256))};
}

export class TaskQueue {
  constructor(){this.entries=new Map();}
  remove(key){
    if(this.entries.delete(key))this.drain();
  }
  add(key,request,grant){
    this.entries.set(key,{...request,grant,slots:0});
    this.drain();
  }
  drain(){
    const entries=[...this.entries.values()];
    const pending=entries.filter(j=>!j.slots).sort((a,b)=>Number(b.interactive)-Number(a.interactive));
    let busy=0,batch=0,memory=0;
    for(const j of entries)if(j.slots){
      busy+=j.slots;
      if(!j.interactive)batch+=j.slots;
      memory+=j.baseMiB+j.workerMiB*j.slots;
    }
    for(const j of pending){
      // Reserve one lane for short requests even if there are many batches.
      let available=Math.min(j.desired,j.limits.slots-busy);
      if(!j.interactive)available=Math.min(available,Math.max(1,j.limits.slots-1)-batch);
      if(available<1)continue;
      const room=Math.floor((j.limits.memoryMiB-memory-j.baseMiB)/j.workerMiB);
      // Oversize jobs run alone, at minimum width. Estimates must never
      // reject a scientific workload. FIFO within a class prevents starvation.
      if(room<1&&busy)break;
      j.slots=Math.min(available,Math.max(1,room));
      busy+=j.slots;
      if(!j.interactive)batch+=j.slots;
      memory+=j.baseMiB+j.workerMiB*j.slots;
      j.grant(j.slots);
    }
  }
}

if(typeof SharedWorkerGlobalScope!=='undefined'&&self instanceof SharedWorkerGlobalScope){
  const pool=new TaskQueue();
  self.onconnect=({ports:[port]})=>{
    const keys=new Map();
    function close(){
      for(const key of keys.values())pool.remove(key);
      keys.clear();
      port.close();
    }
    port.onmessage=({data:{id,request,disconnect}})=>{
      if(disconnect)return close();
      if(request){
        const key={};keys.set(id,key);
        pool.add(key,request,slots=>port.postMessage({id,slots}));
      }else{
        pool.remove(keys.get(id));keys.delete(id);
      }
    };
    port.onmessageerror=close;
    port.addEventListener('close',close);
  };
}

const local=new TaskQueue(),jobs=new Map();
let broker,sequence=0,redraw=false;
function change(){
  if(!redraw&&typeof window!=='undefined'){
    redraw=true;
    setTimeout(()=>{redraw=false;window.dispatchEvent(new Event('orbital-jobs'));},100);
  }
}
export function currentJobs(){
  return [...jobs.values()].map(({id,label,request,slots,progress,action,started,stop})=>({
    id,label,slots,progress,action,started,stop,priority:request.interactive?'Interactive':'Batch',
    estimatedMiB:request.baseMiB+request.workerMiB*(slots||request.desired),
    desired:request.desired,limits:{...request.limits}
  }));
}
export function sharedQueue(){return !!broker;}
function fallback(){
  broker?.port.close();broker=null;
  for(const j of jobs.values()){
    local.add(j.id,j.slots?{...j.request,desired:j.slots}:j.request,j.grant);
  }
}
function connect(){
  if(broker!==undefined)return;
  broker=null;
  if(typeof window==='undefined'||typeof SharedWorker==='undefined')return;
  try{
    const shared=new SharedWorker(new URL('./compute-queue.mjs',import.meta.url),{type:'module',name:'Orbital Field compute v1'});
    shared.onerror=e=>{e.preventDefault();if(broker===shared)fallback();};
    shared.port.onmessage=({data:{id,slots}})=>jobs.get(id)?.grant(slots);
    shared.port.onmessageerror=()=>{if(broker===shared)fallback();};
    broker=shared;
  }catch{/* Some private contexts only support a tab-local registry. */}
}
if(typeof window!=='undefined')window.addEventListener('pagehide',event=>{
  // A page in the back/forward cache still owns its frozen jobs and resumes
  // with the same reservations. Closing a page relinquishes all of its lanes.
  if(!event.persisted)broker?.port.postMessage({disconnect:true});
});

export function reserveJob({label,interactive=false,desired=1,baseMiB=0,workerMiB=48,action='Stop',cancel,
  releaseAfterTeardown=false},limits){
  connect();
  const id=++sequence,started=performance.now();
  const request={interactive,desired:Math.max(1,Math.floor(desired)||1),limits,
    baseMiB:Math.max(0,Math.ceil(baseMiB)||0),workerMiB:Math.max(1,Math.ceil(workerMiB)||1)};
  let resolve;
  const ready=new Promise(done=>{resolve=done;});
  function release(){
    if(!jobs.delete(id))return;
    resolve(0);
    if(broker)broker.port.postMessage({id});else local.remove(id);
    change();
  }
  function grant(slots){job.slots=slots;resolve(slots);change();}
  let stopping=false;
  function stop(){
    if(!jobs.has(id)||stopping)return;
    stopping=true;
    try{cancel?.();}catch(error){release();throw error}
    // An asynchronous teardown can keep its slot until its own finally
    // releases it. Waiting jobs own no resources and always stop immediately.
    if(!releaseAfterTeardown||!cancel||!job.slots)release();
  }
  const job={id,label,request,slots:0,started,grant,action,stop};
  jobs.set(id,job);
  if(broker)broker.port.postMessage({id,request});else local.add(id,request,grant);
  change();
  return {id,ready,release,stop,progress(value){if(Number.isFinite(value)){job.progress=value;change();}}};
}
