import {budgetWorker,getCompute} from './compute-settings.mjs';
import {currentJobs} from './compute-queue.mjs';

const rounded=n=>Math.round(n*10)/10;
const clock=()=>performance.timeOrigin+performance.now();
const measuring=new WeakSet();
const workerPair={panes:[]};
export function frameStats(frames,fps,events){
  const sorted=events.slice().sort((a,b)=>a-b);
  let missed=0;
  for(let i=1;i<frames.length;i++)missed+=Math.max(0,Math.round((frames[i]-frames[i-1])*fps/1000)-1);
  return {frames:frames.length,estimatedMissed:missed,inputs:events.length,
    p95InputMs:events.length?rounded(sorted[Math.ceil(.95*events.length)-1]):null};
}
// Use the task interval recorded inside each worker, even if completion
// messages or input handlers were delayed by a busy page. Sort by time of
// input creation so a long dispatch delay cannot remove itself from the tail.
export function simultaneousStats(grid,arc,events,heaps){
  const from=Math.max(grid.startedAt,arc.startedAt),to=Math.min(grid.finishedAt,arc.finishedAt);
  const during=at=>at>=from&&at<to;
  const lags=events.filter(e=>during(e.at)).map(e=>e.lag);
  let peak=0;
  for(const h of heaps)if(during(h.at))peak=Math.max(peak,h.bytes);
  return {overlap:to>from,overlapMs:rounded(Math.max(0,to-from)),
    concurrentInputs:lags.length,concurrentP95InputMs:frameStats([],0,lags).p95InputMs,
    concurrentPeakPageHeapMiB:peak?rounded(peak/1048576):null};
}
async function batteryStatus(signal){
  if(!navigator.getBattery)return null;
  let timer,stop;
  try{
    // An optional power reading must not hold up Stop or block the test.
    return await Promise.race([navigator.getBattery(),new Promise(resolve=>{
      stop=()=>resolve(null);
      timer=setTimeout(stop,500);
      signal?.addEventListener('abort',stop,{once:true});
    })]);
  }catch{return null;}
  finally{clearTimeout(timer);if(stop)signal?.removeEventListener('abort',stop);}
}
export async function runMixed({scenes,days=7,stepSeconds=60,hours=4,spacing=3,fps=60,
  measureCancellation=false,labels={},signal,onProgress=()=>{},session,onPhase=()=>{}}={}){
  if(![days,stepSeconds,hours,spacing,fps].every(v=>Number.isFinite(v)&&v>0))
    throw Error('Choose positive arc, coverage, display rate and sampling settings.');
  // The paired session may exercise the two native workers without opening
  // a scene. Its compute preferences are a snapshot, never written to storage.
  if(session&&!session.comparison)scenes=workerPair;
  else if(!scenes?.panes.some(p=>!p.paused))throw Error('Add a comparison or resume one for the two-view test.');
  signal?.throwIfAborted();
  const compute=session?.compute??getCompute();
  const settings={days,stepSeconds,hours,spacing,fps,compute,measureCancellation};
  const operator=Object.fromEntries(['device','memory','power'].map(k=>[k,String(labels[k]??'').trim().slice(0,120)||null]));
  const workers=[],runs=[];
  const battery=session?null:await batteryStatus(signal);
  if(scenes.probe||measuring.has(scenes))throw Error('A benchmark is already measuring this workspace.');
  signal?.throwIfAborted();
  const began=new Date().toISOString();
  const url=new URL('./mixed-worker.mjs',import.meta.url);
  function openWorkers(withExport=true){
    workers.push(budgetWorker(url,'Mixed load grid',{workerMiB:64+compute.scratchMiB+compute.cacheMiB}));
    if(withExport)workers.push(budgetWorker(url,'Advanced OEM export',{workerMiB:96}));
  }
  function closeWorkers(){
    for(const w of workers.splice(0))w.terminate();
  }
  function perform(worker,task,{tile,startedWork,trial,checkpoint}={}){
    return new Promise((resolve,reject)=>{
      const started=performance.now();
      function stop(){
        signal?.removeEventListener('abort',abort);
        trial?.removeEventListener('abort',abort);
      }
      function abort(event){stop();reject(event.target.reason);}
      signal?.throwIfAborted();
      signal?.addEventListener('abort',abort,{once:true});
      trial?.addEventListener('abort',abort,{once:true});
      worker.onerror=worker.onmessageerror=e=>{stop();reject(Error(e.message||'Local benchmark failed.'));};
      worker.onmessage=({data})=>{
        try{
          if(data.started){startedWork?.(data.startedAt);return;}
          if(data.tileCenters){tile?.(data);return;}
        }catch(error){stop();reject(error);return;}
        stop();
        if(data.error)reject(Error(data.error));
        else resolve({...data.result,elapsedMs:rounded(performance.now()-started)});
      };
      worker.postMessage({task,...settings,captureTile:!!trial,checkpoint});
    });
  }
  async function pair(tile,trial){
    // At cancellation the workers have no final timestamps. Report only
    // starts observed before tile readiness with both requests still pending.
    let active=0,lastStart=0;
    function startedWork(at){active++;lastStart=Math.max(lastStart,at);}
    function finished(){active--;}
    // When both jobs can run, wait for actual OEM startup on the trial.
    // Otherwise a fast grid can send its tile before the other worker loads.
    // Serial devices still start the grid first, so the probe stays short.
    const gridTask=()=>perform(workers[0],'grid',{trial,startedWork,tile:v=>tile(v,active===2&&lastStart<=v.tileReadyAt)}).finally(finished);
    let ready;
    const gridRun=trial&&runs[0].overlap?new Promise(resolve=>{ready=resolve;}).then(gridTask):gridTask();
    const arcRun=perform(workers[1],'oem',{trial,startedWork:at=>{startedWork(at);ready?.();}}).finally(finished);
    const [grid,arc]=await Promise.all([gridRun,arcRun]);
    return {grid,arc};
  }
  async function pass(phase){
    const frames=[],events=[],heaps=[],seen=new Map(scenes.panes.map(p=>[p,p.last]));
    const started=performance.now(),startedAt=performance.timeOrigin+started,charge=battery?.level,charging=battery?.charging;
    let firstTileMs=null,firstTileCenters=null,comparisonFrames=0,peakHeap=0,maxSlots=0,animation,resources=0,transfer=0,first,last;
    let firstTileReadyMs=null,firstTileBytes=null,firstTileExample=null;
    let hidden=document.hidden,powerChanged=false;
    const visibility=()=>{hidden||=document.hidden;};
    const changed=()=>{powerChanged=true;};
    const observe=new PerformanceObserver(list=>collect(list.getEntries()));
    function collect(list){
      for(const entry of list)if(entry.startTime>=started){
        resources++;transfer+=entry.transferSize||0;
      }
    }
    if(!session)observe.observe({type:'resource'});
    const event=e=>{
      if(!e.isTrusted)return;
      const now=clock(),at=e.timeStamp>1e12?e.timeStamp:performance.timeOrigin+e.timeStamp;
      if(at>=startedAt)events.push({at,lag:Math.max(0,now-at)});
    };
    // Input timing, battery and device details stay exclusive to a local
    // operator's explicit interactive measurement.
    const names=session?[]:['pointerdown','pointermove','keydown','wheel'];
    for(const name of names)window.addEventListener(name,event,{capture:true,passive:true});
    document.addEventListener('visibilitychange',visibility);
    battery?.addEventListener('chargingchange',changed);
    scenes.probe=record=>{first??=record;last=record;};
    function tick(t){
      frames.push(t);
      const heap=performance.memory?.usedJSHeapSize??0;
      peakHeap=Math.max(peakHeap,heap);
      if(heap)heaps.push({at:clock(),bytes:heap});
      maxSlots=Math.max(maxSlots,currentJobs().reduce((n,j)=>n+j.slots,0));
      for(const p of scenes.panes)if(p.drawn&&seen.get(p)!==p.last){seen.set(p,p.last);comparisonFrames++;}
      animation=requestAnimationFrame(tick);
    }
    animation=requestAnimationFrame(tick);
    try{
      onPhase(phase,'workers');
      onProgress(phase+' · Refined coverage and advanced OEM export. Tap, move the pointer or press an arrow key.');
      const {grid,arc}=await pair(data=>{
        onPhase(phase,'tile');
        firstTileMs=rounded(performance.now()-started);
        firstTileReadyMs=rounded(data.tileReadyAt-startedAt);
        firstTileCenters=data.tileCenters;
        firstTileBytes=data.tile.byteLength;
        const [latitude,longitude,coveragePct]=data.tile;
        firstTileExample={latitude,longitude,coveragePct};
        onProgress(phase+' · First tile in '+firstTileMs+' ms · First center '+rounded(coveragePct)+'% covered · Keep tapping or moving the pointer.');
      });
      const {oem,...exported}=arc;
      collect(observe.takeRecords());
      const finishedAt=clock(),elapsed=rounded(finishedAt-startedAt);
      const discharge=charge!=null&&!charging&&!battery.charging&&!powerChanged?rounded((charge-battery.level)*100):null;
      runs.push({phase,startedAt,finishedAt,elapsedMs:elapsed,...frameStats(frames,fps,events.map(e=>e.lag)),comparisonFrames,
        firstTileMs,firstTileReadyMs,firstTileCenters,firstTileBytes,firstTileExample,peakSlots:maxSlots,
        hidden,...simultaneousStats(grid,arc,events,heaps),
        peakPageHeapMiB:peakHeap?rounded(peakHeap/1048576):null,resources,pageTransferBytes:transfer,
        batteryDropPct:discharge,batteryStartPct:charge==null?null:rounded(charge*100),
        batteryEndPct:battery?rounded(battery.level*100):null,charging:charging??null,powerChanged,
        graphicsStart:first,graphicsEnd:last,grid,export:exported});
      return oem;
    }finally{
      scenes.probe=null;
      for(const name of names)window.removeEventListener(name,event,true);
      document.removeEventListener('visibilitychange',visibility);
      battery?.removeEventListener('chargingchange',changed);
      cancelAnimationFrame(animation);observe.disconnect();
    }
  }
  async function cancellationCheck(){
    const cold=runs[0];
    if(!cold.firstTileCenters||cold.firstTileCenters>=cold.grid.centers)
      return {reason:'Choose a grid larger than one tile to measure cancellation.'};
    closeWorkers();
    openWorkers();
    onPhase('Cancellation','workers');
    onProgress('Cancellation check · Stopping both workers after the first grid tile…');
    const controller=new AbortController(),start=performance.now();
    let checkpoint,requested,concurrent;
    try{
      await pair((data,overlap)=>{
        if(data.progress>=1)return;
        checkpoint=data.checkpoint;
        concurrent=overlap;
        requested=performance.now();
        controller.abort();
      },controller.signal);
    }catch(error){
      if(error!==controller.signal.reason)throw error;
    }finally{closeWorkers();}
    if(requested==null)return {reason:'No partial tile checkpoint was observed.'};
    // This measures the abort request through Promise rejection, local job
    // release and terminate() calls. OS memory reclamation is asynchronous.
    const cancelMs=rounded(performance.now()-requested);
    const result={concurrent,cancelMs,firstTileMs:rounded(requested-start),checkpointBytes:checkpoint.bytes};
    signal?.throwIfAborted();
    if(!checkpoint.rows.length)return {...result,reason:'No cached rows to resume. Check the grid checkpoint budget.'};
    onPhase('Resuming','tile');
    onProgress('Cancellation check · Restoring the first tile and comparing the completed grid…');
    openWorkers(false);
    const resumed=await perform(workers[0],'grid',{checkpoint});
    return {...result,resumed,identical:resumed.sha256===cold.grid.sha256};
  }
  try{
    measuring.add(scenes);
    openWorkers();
    await pass('Cold');
    const oem=await pass('Warm');
    const identical=runs[0].grid.sha256===runs[1].grid.sha256&&runs[0].export.sha256===runs[1].export.sha256;
    const cancellation=measureCancellation?await cancellationCheck():null;
    if(session)return {began,ended:new Date().toISOString(),runs,settings,identical,oem,cancellation};
    return {began,ended:new Date().toISOString(),runs,settings,identical,oem,cancellation,operator,
      device:{logicalCPUs:navigator.hardwareConcurrency,memoryGiB:navigator.deviceMemory??null,
        viewport:[innerWidth,innerHeight],devicePixelRatio,charging:battery?.charging??null,browser:navigator.userAgent}};
  }finally{measuring.delete(scenes);closeWorkers();}
}
