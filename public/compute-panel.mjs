import {defaults,engines,parallels,limits,getCompute,putCompute,getComputeHistory,writeHistory,workerLimit,budgetWorker} from './compute-settings.mjs';
import {deviceBudget,currentJobs,sharedQueue} from './compute-queue.mjs';
import {clearCoverageTiles} from './coverage-stream.mjs';
import {coverageInputs} from './definitions.mjs';
import {openExport} from './studio-export.mjs';

const n=x=>Number(x??0).toLocaleString('en-US',{maximumFractionDigits:1});
const benchHeader=['Requested','Actual','Workers','Exact match','Median (ms)','Speedup','SIMD checks','GPU candidates tested','JS checks','State hits','Fallbacks'];
const runHeader=['UTC','Task','Status','Requested','Actual','Workers','Timing','Elapsed (ms)','New asset–cell pairs','Restored pairs','Audited','SIMD checks','GPU checks','JS checks','State hits','Fallbacks','New cases','Saved cases'];
const runRow=r=>[r.finished,r.kind,r.status,r.requested,r.engine??'No counters',r.workers,r.timing,r.elapsedMs,
  r.pairs,r.cachedPairs,r.auditPairs,r.simdSamples,r.gpuSamples,r.doubleSamples,r.reusedStates,r.fallbacks?.join(' / '),r.cases,r.restored];
const benchRows=report=>[[...benchHeader,...Array.from({length:report.rounds},(_,i)=>'Round '+(i+1)+' (ms)')],
  ...report.rows.map(r=>[r.name,r.actual,r.workers,r.equal,r.ms,r.speed,r.simdSamples,r.gpuSamples,r.doubleSamples,
    r.reusedStates,r.fallbacks.join(' / '),...r.times])];
function figure(report){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  function node(tag,x,y,attrs,text){
    const el=document.createElementNS(svg.namespaceURI,tag);
    for(const [key,val] of Object.entries({x,y,...attrs}))el.setAttribute(key,val);
    if(text!=null)el.textContent=text;
    svg.append(el);
  }
  const font={'font-family':'monospace','font-size':13,fill:'#c3d8e9'};
  svg.setAttribute('viewBox','0 0 660 '+(report.rows.length*34+46));
  svg.setAttribute('role','img');svg.setAttribute('aria-label','Median run times in milliseconds, lower is faster');
  const max=Math.max(1,...report.rows.map(r=>r.ms));
  node('text',8,21,font,n(report.pairs)+' asset–cell pairs · '+report.mode+' · median of '+report.rounds+' (ms)');
  for(const [i,r] of report.rows.entries()){
    const y=i*34+49;
    node('text',8,y,font,r.name);
    node('rect',171,y-12,{rx:3,width:335,height:13,fill:'#193146'});
    node('rect',171,y-12,{rx:3,width:335*r.ms/max,height:13,fill:!r.equal?'#ef8b7e':i?'#80dada':'#fbcd8e'});
    node('text',650,y,{...font,'text-anchor':'end'},n(r.ms)+'   '+(r.speed==null?'—':r.speed.toFixed(2)+'×'));
  }
  return svg;
}
export function openCompute(ctx,initial='settings'){
  const {el,btn,input,select}=ctx;
  const w=ctx.windowFor('compute','Computation & benchmarks','wide');
  const notice=(text,error=false)=>{w.notice.textContent=text;w.notice.classList.toggle('sd-warning',error);};
  const body=w.body,nav=el(body,'div','','sd-actions cp-nav');
  const panes={},buttons={};
  function tab(id){
    for(const [key,section] of Object.entries(panes)){
      section.hidden=key!==id;
      buttons[key].setAttribute('aria-pressed',String(key===id));
    }
    body.scrollTop=0;
    if(id==='runs')history();
    if(id==='active')activeJobs();
  }
  for(const [key,title] of Object.entries({settings:'Engine',active:'Active jobs',bench:'Benchmark',mixed:'Mixed load',runs:'Job history'})){
    buttons[key]=btn(nav,title,()=>tab(key));
    panes[key]=el(body,'section');panes[key].id='cp-'+key;
  }
  const note=(p,text)=>el(p,'p',text,'sd-source');
  const section=(p,title)=>el(p,'h3',title);
  function checkbox(p,text,name,v){
    const row=el(p,'label','','cp-toggle'),c=el(row,'input');
    c.type='checkbox';c.name=name;c.checked=v;el(row,'span',text);
    return c;
  }
  function number(host,title,name,value,[min,max],step=1){
    const elem=input(host,title,name,value,'number',{min,max});
    elem.required=true;elem.step=step;return elem;
  }
  function read(fields){
    const data={};
    for(const [k,c] of Object.entries(fields)){
      if(c.disabled){if(k==='stepSeconds')data[k]=5;continue;}
      if(!c.checkValidity()){c.reportValidity();throw Error('Review '+c.parentElement.firstChild.textContent+'.');}
      data[k]=c.type==='checkbox'?c.checked:c.type==='number'?c.valueAsNumber:c.value;
    }
    return data;
  }
  const engine=panes.settings,configured=getCompute();
  section(engine,'Local execution');
  const device=note(engine,'');
  const grid=el(engine,'div','','sd-pair');
  const fields={
    engine:select(grid,'Coverage accelerator','engine',engines,configured.engine),
    parallel:select(grid,'Parallel execution','parallel',parallels,configured.parallel)
  };
  for(const [name,title] of Object.entries({totalWorkers:'Total worker budget · 0 automatic',memoryMiB:'Memory budget · MiB (0 automatic)',
      workers:'Workers per job · 0 automatic',studyBatch:'Trade cases per worker · target',
      tileSize:'Coverage centers per tile',cacheMiB:'Grid checkpoints · MiB (0 off)',scratchMiB:'Kernel scratch per worker · MiB',
      stateCache:'Exact state cache per worker',history:'Retain recent jobs · 0 off'})){
    fields[name]=number(grid,title,name,configured[name],limits[name]);
  }
  fields.verify=checkbox(engine,'Audit every grid tile against independent JS execution before saving','verify',configured.verify);
  function status(){
    const limit=workerLimit({parallel:fields.parallel.value,workers:fields.workers.valueAsNumber||0});
    const {slots,memoryMiB}=deviceBudget({totalWorkers:fields.totalWorkers.valueAsNumber,memoryMiB:fields.memoryMiB.valueAsNumber});
    device.textContent=(navigator.hardwareConcurrency??'Unknown')+' logical CPUs · '+slots+' total worker slots · '+n(memoryMiB)+' MiB estimated budget · up to '+Math.min(slots,limit)+' workers per grid or study.';
  }
  grid.oninput=status;status();
  note(engine,'Automatic settings leave a CPU for rendering where possible. With multiple slots, one stays available for interactive work. A job larger than the memory estimate runs alone with one worker.');
  const actions=el(engine,'div','','sd-actions');
  function show(value){
    for(const [key,c] of Object.entries(fields)){
      if(c.type==='checkbox')c.checked=value[key];else c.value=value[key];
    }
    status();
  }
  function apply(){
    try{
      const config=read(fields);
      const saved=putCompute(config);
      writeHistory(getComputeHistory().slice(0,config.history));
      notice(saved?'Applied to new jobs on this browser.':'Storage unavailable. Applied in this tab only.');
    }catch(e){notice(e.message,true);}
  }
  btn(actions,'Apply',apply,'primary').id='cp-apply';
  btn(actions,'Defaults',()=>{show(defaults);notice('Defaults loaded. Choose Apply to keep them.');});
  btn(actions,'Export settings…',()=>{
    const data=read(fields);
    openExport({title:'Local compute settings',filename:'compute-settings',rows:[['Property','Value'],...Object.entries(data)]});
  });
  const clear=btn(actions,'Clear grid checkpoints',async()=>{
    if(!confirm('Clear saved grid work in this browser? Reports and scenarios will stay.'))return;
    try{await clearCoverageTiles();notice('Cleared saved grid tiles.');}catch(e){notice(e.message,true);}
  });
  clear.title='The checkpoint limit is a pruning target. Zero bypasses existing checkpoints.';
  const help=el(engine,'details');
  el(help,'summary','How engines, budgets and checks work');
  for(const text of [
    'Automatic uses double-precision SIMD on grid scans with at least 32 samples. It distributes large refined jobs when additional workers are available. Adaptive trade optimizations run serially.',
    'GPU screens midpoint rays conservatively using integer WebGL 2. CPU checks every possible contact. Refined boundaries stay on the CPU. A failed accelerator falls back locally and records the reason.',
    'The named-point solver, event search, instrument response and delivery simulation stay in JavaScript. Scratch limits cover acceleration buffers. Orbit readers, plots, browser storage and the final report use additional memory.',
    'Checkpoint size is a pruning target. Zero bypasses saved grid tiles. Smaller tiles reduce peak work but cost additional transfers. Timing or geometry changes can invalidate old tiles.',
    'Audit repeats the grid calculation using the same physical model and an unaccelerated numerical path. It increases runtime and does not validate physical assumptions. Existing scenario limits still apply.'
  ])note(help,text);
  const bench=panes.bench;
  section(bench,'Test this device');
  note(bench,'Compare actual coverage results with the unaccelerated solver. The test uses the Engine controls above and bypasses checkpoints. It does not modify the scenario.');
  const form=el(bench,'div','','sd-pair'),samples={};
  const defs=ctx.project?.coverageDefinitions?.filter(d=>d.settings?.grid)??[];
  const source=select(form,'Workload','workload',{sampled:'Sampled world grid',refined:'Refined world grid',
    ...Object.fromEntries(defs.map(d=>['definition:'+d.id,d.name+' · scenario']))},'sampled');
  const compare=select(form,'Compare','compare',{all:'Available engines',selected:'Current controls only'},'all');
  const rounds=number(form,'Timing rounds','rounds',3,[1,7]);
  const gpu=checkbox(form,'Include GPU on sampled grids','includeGPU',true);
  const advanced=el(bench,'details');
  el(advanced,'summary','Workload geometry, timing & constellation');
  const inputs=el(advanced,'div','','sd-pair');
  for(const [key,title,value,min,max,step] of [
    ['planes','Orbital planes',2,1,8],['perPlane','Vehicles per plane',2,1,8],
    ['altitudeKm','Circular altitude · km',600,200,40000,.1],['inclination','Inclination · °',53,0,180,.1],
    ['minutes','Duration · minutes',180,1,1440],['spacing','World grid spacing · °',5,2,30,.5],
    ['stepSeconds','Midpoint step · s',5,1,600],['mask','Elevation floor · °',5,0,89,.1]
  ])samples[key]=number(inputs,title,key,value,[min,max],step);
  const scope=note(bench,'');
  function refresh(){
    const saved=source.value.startsWith('definition:');
    const refined=saved?defs.find(d=>d.id===source.value.slice(11))?.settings.grid.mode==='refined':source.value==='refined';
    advanced.hidden=saved;samples.stepSeconds.disabled=refined;
    gpu.disabled=refined||compare.value==='selected';
    scope.textContent=saved?'Uses the selected definition and its saved settings. Large definitions may exceed the benchmark budget.':
      'Circular two-body orbits · 1 Apr 2026 UTC · '+samples.planes.valueAsNumber*samples.perPlane.valueAsNumber+
      ' spacecraft · '+samples.minutes.value+' min · '+samples.spacing.value+'° grid · '+(refined?'10 s brackets':samples.stepSeconds.value+' s step');
  }
  form.oninput=refresh;advanced.oninput=refresh;refresh();
  const commands=el(bench,'div','','sd-actions'),output=el(bench,'div');
  let worker;
  function stop(){
    worker?.terminate();worker=null;
    run.disabled=false;abort.hidden=true;
  }
  const run=btn(commands,'Run benchmark',()=>{
    try{
      const compute=read(fields),mode=source.value;
      const workload=mode.startsWith('definition:')?{input:coverageInputs(ctx.snapshot(),mode.slice(11))}:{...read(samples),mode};
      const options={...workload,...read({rounds,compare}),gpu:gpu.checked,compute};
      output.replaceChildren();
      worker=budgetWorker(new URL('./compute-bench.mjs',import.meta.url),'Benchmark',{
        desired:workerLimit(compute),workerMiB:48+compute.scratchMiB,
        prepare:(v,slots)=>({...v,compute:{...v.compute,workers:slots}})
      });
      const current=worker;
      worker.onmessage=({data})=>{
        if(worker!==current)return;
        if(data.progress){notice(data.progress.step+' / '+data.progress.total+' · '+data.progress.label);return;}
        stop();
        if(data.error)return notice(data.error,true);
        render(data.result);
      };
      worker.onerror=e=>{stop();notice(e.message||'Could not load the local benchmark worker.',true);};
      worker.postMessage(options);
      run.disabled=true;abort.hidden=false;notice('Preparing the local benchmark…');
    }catch(e){stop();notice(e.message,true);}
  },'primary');
  run.id='cp-run';
  const abort=btn(commands,'Stop',()=>{stop();notice('Stopped.');});abort.hidden=true;abort.id='cp-stop';
  function render(report){
    const chart=figure(report);
    chart.id='cp-results';output.append(chart);
    const all=report.rows.every(r=>r.equal);
    notice(all?'Every timed run matched the reference.':'One or more runs failed reference comparison.',!all);
    note(output,'Mean coverage '+report.mean.toFixed(5)+'%. Timings include engine setup, propagation and assembly, excluding result comparison. Lower is faster.');
    const a=el(output,'div','','sd-actions');
    btn(a,'Export benchmark…',()=>openExport({title:'Coverage benchmark',filename:'coverage-benchmark',
      rows:benchRows(report),visual:chart,metadata:{...report,rows:undefined}})).id='cp-export';
    const records=el(output,'div','','cp-records');
    for(const r of report.rows){
      const row=el(records,'div','','cp-record');
      el(row,'strong',r.name+' · '+(r.equal?'Exact':'Mismatch'));
      el(row,'span',r.actual+' · '+r.workers+' worker'+(r.workers===1?'':'s')+' · '+r.times.map(n).join(' / ')+' ms');
      if(r.fallbacks.length)el(row,'span',r.fallbacks.join(' · '),'cp-warn');
      if(r.equal&&!r.fallbacks.length){
        btn(row,'Use '+r.name,()=>{
          const value={...report.settings.compute,engine:r.engine,parallel:r.parallel};
          show(value);tab('settings');notice('Benchmark settings loaded. Choose Apply to keep them.');
        });
      }
    }
    chart.scrollIntoView({block:'nearest'});
  }
  const mixed=panes.mixed;
  section(mixed,'Two-view workload');
  const fixture=initial==='mixed';
  note(mixed,(fixture?'Run adds a comparison map to the '+n(ctx.project.records.length)+'-vehicle example. ':
    'Keep a globe and a comparison open. ')+
    'Keep this tab visible. Tap here, move the pointer or press an arrow key throughout both passes to measure input delay.');
  const parameters=el(mixed,'details');
  el(parameters,'summary','Workload and display settings');
  note(parameters,'Cold starts new workers. Warm reuses them and a private grid cache. The 48×48 gravity arc includes drag, solar pressure, the Moon, Sun and tides. The refined grid uses a separate 12-vehicle shell.');
  const options=el(parameters,'div','','sd-pair');
  const fieldsMixed={
    days:number(options,'Advanced arc · days','mixed-days',7,[1/24,Number.MAX_SAFE_INTEGER],'any'),
    stepSeconds:number(options,'OEM spacing · s','mixed-step',60,[.001,Number.MAX_SAFE_INTEGER],'any'),
    hours:number(options,'Coverage arc · h','mixed-hours',4,[.01,Number.MAX_SAFE_INTEGER],'any'),
    spacing:number(options,'World grid · °','mixed-spacing',3,[.05,90],'any'),
    fps:number(options,'Display target · Hz','mixed-fps',60,[1,Number.MAX_SAFE_INTEGER],'any')
  };
  const workload=note(parameters,'');
  function updateMixed(){
    const {days,stepSeconds,hours,spacing}=Object.fromEntries(Object.entries(fieldsMixed).map(([k,v])=>[k,v.valueAsNumber]));
    const centers=Math.ceil(180/spacing)*Math.ceil(360/spacing);
    workload.textContent='Per pass · '+n(1+Math.ceil(Math.round(days*86400000)/Math.round(stepSeconds*1000)))+' exported states · ~'+n(centers)+
      ' centers · ~'+n(centers*12*hours*360)+' visibility checks. Large runs may exhaust memory.';
  }
  options.oninput=updateMixed;updateMixed();
  const labels=el(mixed,'details');
  el(labels,'summary','Device, memory and power · optional');
  note(labels,'These notes stay in your downloaded report. For a battery test unplug the device, record its charge here and enter the final reading after the run.');
  const labelFields=el(labels,'div','','sd-pair');
  const label=(title,key,placeholder)=>input(labelFields,title,'mixed-'+key,'','text',{required:false,maxLength:120,placeholder});
  const deviceLabels={device:label('Device and graphics','device','Model and GPU'),
    memory:label('Installed memory','memory','RAM or memory limits'),power:label('Power mode','power','Battery, balanced')};
  function batteryInput(host,when){
    return input(host,'Battery '+when+' · %','mixed-'+when,'','number',{min:0,max:100,step:'any',required:false});
  }
  const before=batteryInput(labelFields,'before');
  const measureCancellation=checkbox(mixed,'Check cancellation and resume after the warm pass','mixed-cancel',fixture);
  const mixedActions=el(mixed,'div','','sd-actions'),mixedOutput=el(mixed,'div');
  const addMap=btn(mixedActions,'Add comparison map',()=>{
    try{ctx.monitorScenes.add('new-map',8);notice('Map added to this workspace. Close the comparison when finished.');}
    catch(e){notice(e.message,true);}
  });
  let pending;
  function mixedFile(name,blob){
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  const startMixed=btn(mixedActions,'Run mixed load',async()=>{
    if(pending)return;
    try{
      const values=read({...fieldsMixed,measureCancellation}),labels=read(deviceLabels);
      if(!before.checkValidity()){before.closest('details').open=true;before.reportValidity();return;}
      const batteryBefore=before.value===''?null:before.valueAsNumber;
      if(!ctx.monitorScenes?.panes.some(v=>!v.paused)){
        if(fixture&&!ctx.monitorScenes.panes.length)ctx.monitorScenes.add('new-map',8);
        else throw Error('Add a comparison map or resume an existing comparison first.');
      }
      pending=new AbortController();
      mixedOutput.replaceChildren();startMixed.disabled=addMap.disabled=true;stopMixed.hidden=false;
      const viewerAssets=ctx.project.records.length;
      const {runMixed}=await import('./mixed-load.mjs');
      const {oem,...report}=await runMixed({...values,labels,scenes:ctx.monitorScenes,signal:pending.signal,onProgress:notice});
      report.viewerAssets=viewerAssets;
      const c=report.cancellation;
      const correct=report.identical&&c?.identical!==false;
      const warnings=[];
      if(report.runs.some(v=>!v.comparisonFrames||v.hidden))warnings.push('Keep both views active and visible.');
      if(report.runs.some(v=>!v.inputs))warnings.push('Repeat with input in both passes.');
      if(report.runs.some(v=>!v.overlap)||c?.concurrent===false)warnings.push('Worker overlap was incomplete.');
      if(report.runs.some(v=>v.overlap&&!v.concurrentInputs))warnings.push('Input missing during worker overlap.');
      if(c?.reason)warnings.push(c.reason);
      const summary=correct?'Cold and warm checksums match.':'Numerical output changed. Inspect the JSON before using these settings.';
      notice([summary,...warnings].join(' '),!correct||warnings.length>0);
      const after=batteryBefore==null?null:batteryInput(mixedOutput,'after');
      const actions=el(mixedOutput,'div','','sd-actions');
      btn(actions,'Save measurements',()=>{
        if(after&&!after.reportValidity())return;
        report.operator.batteryBeforePct=batteryBefore;
        report.operator.batteryAfterPct=after?.value?after.valueAsNumber:null;
        mixedFile('mixed-load.json',new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
      });
      btn(actions,'Save OEM',()=>mixedFile('benchmark.oem',oem));
      if(c?.cancelMs!=null){
        const resume=c.resumed?n(c.resumed.cachedPairs)+' pairs restored · '+(c.identical?'grid checksum matched':'grid mismatch'):'no replay';
        note(mixedOutput,'Stop acknowledged in '+n(c.cancelMs)+' ms · '+(c.concurrent?'both workers started and pending':'no overlap observed')+' · '+resume+'.');
      }
      for(const r of report.runs){
        section(mixedOutput,r.phase+' · '+n(r.elapsedMs)+' ms');
        note(mixedOutput,(r.firstTileMs==null?'No tile preview':'First coverage tile '+n(r.firstTileMs)+' ms')+' · '+n(r.grid.cachedPairs)+' cached pairs · '+n(r.comparisonFrames)+
          ' comparison frames · '+n(r.estimatedMissed)+' estimated missed refreshes.');
        note(mixedOutput,(r.inputs?'Input p95 '+n(r.p95InputMs)+' ms across '+r.inputs+' events':'No interactions captured')+
          ' · '+(r.peakPageHeapMiB?n(r.peakPageHeapMiB)+' MiB peak page heap':'Heap unavailable')+
          ' · '+n(r.pageTransferBytes/1024)+' KiB transferred to page · '+n(r.export.bytes/1024)+' KiB exported.');
        if(r.overlap)note(mixedOutput,'Both workers active for '+n(r.overlapMs)+' ms · '+
          (r.concurrentInputs?'Input p95 '+n(r.concurrentP95InputMs)+' ms across '+r.concurrentInputs+' events':'No input recorded')+
          ' · '+(r.concurrentPeakPageHeapMiB?n(r.concurrentPeakPageHeapMiB)+' MiB peak page heap':'Heap unavailable'));
        if(r.firstTileExample){
          const {latitude,longitude,coveragePct}=r.firstTileExample;
          note(mixedOutput,'First tile · '+n(r.firstTileCenters)+' centers · '+n(coveragePct)+'% coverage at '+n(latitude)+'°, '+n(longitude)+'°.');
        }
        if(r.graphicsStart&&r.graphicsEnd){
          const quality=sample=>n(sample.pixelRatio)+'× '+(sample.lowDetail?'reduced detail':'standard detail');
          note(mixedOutput,'Render scale and detail · '+quality(r.graphicsStart)+' → '+quality(r.graphicsEnd));
        }
        note(mixedOutput,(r.graphicsEnd?n(r.graphicsEnd.textures)+' renderer textures':'Renderer counters unavailable')+
          ' · GPU bytes require OS tools · '+(r.batteryDropPct==null?'Battery drain unavailable':n(r.batteryDropPct)+' percentage points of battery used'));
      }
      actions.scrollIntoView({block:'nearest'});
    }catch(e){notice(e.name==='AbortError'?'Mixed load stopped.':e.message,e.name!=='AbortError');}
    finally{pending=null;startMixed.disabled=addMap.disabled=false;stopMixed.hidden=true;}
  },'primary');
  const stopMixed=btn(mixedActions,'Stop mixed load',()=>pending?.abort());stopMixed.hidden=true;
  const active=panes.active;
  section(active,'Jobs in this tab');
  const summary=note(active,''),entries=el(active,'div','','cp-records');
  note(active,'Memory figures are estimates for active calculations. Return to Parameter study to resume paused cases. Run a stopped coverage definition again to reuse saved tiles when grid checkpoints are enabled.');
  const cards=new Map();
  function activeJobs(){
    if(active.hidden)return;
    const list=currentJobs(),{slots,memoryMiB}=deviceBudget(getCompute());
    const busy=list.reduce((s,r)=>s+r.slots,0),reserved=list.reduce((s,r)=>s+(r.slots?r.estimatedMiB:0),0);
    summary.textContent=(list.length?busy+' of '+slots+' slots · '+n(reserved)+' of '+n(memoryMiB)+' MiB':'No active jobs')+
      ' · '+(sharedQueue()?'Budget shared across tabs':'Budget for this tab');
    for(const [id,{row}] of cards)if(!list.some(j=>j.id===id)){row.remove();cards.delete(id);}
    for(const job of list){
      if(!cards.has(job.id)){
        const row=el(entries,'div','','cp-record'),title=el(row,'strong'),status=el(row,'span');
        btn(row,job.action,job.stop).setAttribute('aria-label',job.action+' '+job.label);
        cards.set(job.id,{row,title,status});
      }
      const {title,status}=cards.get(job.id);
      title.textContent=job.label+' · '+(job.slots?'Running':'Queued')+
        (job.progress==null?'':' · '+n(100*job.progress)+'%');
      status.textContent=job.priority+' · '+job.slots+' / '+job.desired+' slots · ~'+n(job.estimatedMiB)+' MiB'+
        (job.estimatedMiB>memoryMiB?' · above budget':'');
    }
  }
  const runs=panes.runs;
  function history(){
    runs.replaceChildren();
    const data=getComputeHistory();
    section(runs,'Coverage, Workbench grids and studies');
    note(runs,'Local job summaries omit object names and locations. Open a row for counts, settings and fallback reasons. Benchmark runs are separate.');
    const bar=el(runs,'div','','sd-actions');
    if(!data.length){note(runs,'No jobs recorded in this browser. Run a coverage definition or a parameter study.');return;}
    btn(bar,'Export history…',()=>openExport({title:'Local execution history',filename:'compute-history',
      rows:[runHeader,...data.map(runRow)],metadata:{runs:data}}));
    btn(bar,'Clear history',()=>{writeHistory([]);history();});
    for(const job of data){
      const entry=el(runs,'details');
      el(entry,'summary',[job.kind,job.engine??'No counters',n(job.elapsedMs)+' ms',job.status].join(' · '));
      const list=el(entry,'dl');
      function pair(k,v){if(v!=null&&v!==''){el(list,'dt',k);el(list,'dd',String(v));}}
      runRow(job).forEach((v,i)=>pair(runHeader[i],v));
      for(const [k,v] of Object.entries(job.policy??{}))pair(k,v);
    }
  }
  const refreshHistory=()=>{if(!runs.hidden)history();};
  window.addEventListener('orbital-compute',refreshHistory);
  window.addEventListener('orbital-jobs',activeJobs);
  const observer=new MutationObserver(()=>{
    if(!body.isConnected){
      observer.disconnect();window.removeEventListener('orbital-compute',refreshHistory);
      window.removeEventListener('orbital-jobs',activeJobs);stop();pending?.abort();
    }
  });
  observer.observe(w.shell.parentElement,{childList:true,subtree:true});
  tab(initial);
}
