// The two workloads, first-tile checkpoint and all integrity digests come from
// Studio's mixed workers. No project records are submitted to either worker.
import {coverageGridCount} from './definitions.mjs';
import {studyRun} from './run-manifest.mjs';
import {selectTable,storeTables} from './automation-campaign.mjs';

const epoch=Date.UTC(2026,3,1);
const names=['summary','grid','export','cancellation'];
export const mixedDefaults=Object.freeze({days:7,stepSeconds:60,hours:4,spacing:3,fps:60,measureCancellation:false,comparison:false});
const input=(condition,message,key)=>{
  if(!condition)throw Object.assign(Error(message),{code:'INVALID_ARGUMENT',path:'workload.'+key,
    hint:'Inspect the mixed workload defaults with of_compute mode estimate.'});
};

export function mixedEstimate(options={},compute){
  for(const key of Object.keys(options))input(Object.hasOwn(mixedDefaults,key),'Unknown workload setting '+key+'.',key);
  const workload={...mixedDefaults,...options};
  for(const [key,min,max] of [['days',1/24],['stepSeconds',.001],['hours',.01],['spacing',.05,90],['fps',1]]){
    input(Number.isFinite(workload[key])&&workload[key]>=min&&(!max||workload[key]<=max),
      'Choose '+key+' of at least '+min+(max?' and at most '+max:'')+'.',key);
  }
  for(const key of ['measureCancellation','comparison'])input(typeof workload[key]==='boolean','Choose true or false for '+key+'.',key);
  const {days,hours,spacing,stepSeconds,measureCancellation}=workload;
  const arcMs=Math.round(days*86400000),gridMs=Math.round(hours*3600000),stepMs=Math.round(stepSeconds*1000);
  for(const [key,ms] of [['days',arcMs],['hours',gridMs],['stepSeconds',stepMs]])
    input(Number.isSafeInteger(ms)&&epoch+ms<=8640000000000000,'The requested interval exceeds the supported UTC range.',key);
  const centers=coverageGridCount({spacing,streamed:true}),oemSamples=1+Math.ceil(arcMs/stepMs);
  const pairs=centers*12,checks=pairs*hours*360;
  input(Number.isSafeInteger(Math.ceil(checks)),'The estimated work exceeds exact indexing. Increase spacing or shorten the coverage arc.','hours');
  const estimate={passes:2,measureCancellation,perPass:{centers,pairs,oemSamples,approxVisibilityChecks:Math.ceil(checks),
    approxOemMiB:oemSamples*140/1048576},
    scheduler:{requestedSlots:2,gridMiB:64+compute.scratchMiB+compute.cacheMiB,exportMiB:96},
    note:'Studio scheduler reservations exclude retained output, temporary integration states and intermediate data. Large grids and fine OEM intervals may exhaust memory.'};
  return {workload,estimate,policy:compute,tables:names};
}

const text=id=>({id,name:id,type:'text'});
const flag=id=>({id,name:id,type:'boolean'});
const num=(id,unit='1')=>({id,name:id,type:'number',unit});
const ms=id=>num(id,'ms');
const table=(id,columns,rows)=>({id,columns,rows:rows.map(row=>Object.fromEntries(columns.map(({id})=>[id,row[id]??null])))});
export function mixedTables(report,comparison=false){
  const {runs,cancellation:c}=report;
  const metrics=[text('phase'),ms('elapsedMs'),flag('overlap'),ms('overlapMs'),ms('firstTileMs'),ms('firstTileReadyMs'),
    num('firstTileCenters'),num('firstTileBytes','B'),flag('hidden'),num('frames'),num('estimatedMissed'),num('peakSlots'),
    num('peakPageHeapMiB','MiB'),num('concurrentPeakPageHeapMiB','MiB')];
  if(comparison)metrics.push(num('comparisonFrames'),num('pixelRatio'),flag('lowDetail'),num('textures'),num('geometries'));
  // Keep an explicit allowlist. The interactive operator's input latency,
  // browser identity, battery status and any manual labels are never exported.
  return [
    table('summary',metrics,runs.map(r=>({...r,...r.graphicsEnd}))),
    table('grid',[text('phase'),num('centers'),text('engine'),num('pairs'),num('cachedPairs'),num('meanCoveragePct','%'),
      num('tileBytes','B'),ms('elapsedMs'),text('sha256')],runs.map(({phase,grid})=>({phase,...grid,meanCoveragePct:grid.mean}))),
    table('export',[text('phase'),num('samples'),num('bytes','B'),ms('elapsedMs'),text('sha256')],
      runs.map(r=>({phase:r.phase,...r.export}))),
    table('cancellation',[text('reason'),flag('concurrent'),ms('cancelMs'),ms('firstTileMs'),num('checkpointBytes','B'),
      flag('identical'),num('restoredPairs'),num('newPairs'),ms('resumeMs'),text('resumedSha256')],
      c?[{...c,restoredPairs:c.resumed?.cachedPairs,newPairs:c.resumed?.pairs,resumeMs:c.resumed?.elapsedMs,resumedSha256:c.resumed?.sha256}]:[])
  ];
}

async function measure(job,workload,scenes){
  const {runMixed}=await import('./mixed-load.mjs');
  const {signal}=job.controller;
  signal.throwIfAborted();
  const total=workload.measureCancellation?6:4;
  const report=await runMixed({...workload,scenes,signal,session:{comparison:workload.comparison,compute:job.compute},
    onPhase(phase,step){
      const completed=phase==='Resuming'?5:phase==='Cancellation'?4:(phase==='Cold'?0:2)+(step==='tile'?1:0);
      job.completed=completed;
      job.progress=completed/total;
      job.stage=phase+' · '+(phase==='Resuming'?'restoring the first checkpoint':phase==='Cancellation'?'stopping on first tile':
        step==='tile'?'first coverage tile received':'refined coverage and advanced OEM export');
    }});
  signal.throwIfAborted();
  const fixture={id:'studio-mixed-v1',epoch,arc:'550 km / 53° Advanced, GCRF OEM',grid:'12 vehicles / 3 planes, two-body, 10° mask, refined at 20 s'};
  const p={name:'Studio mixed workload',epoch,start:epoch,end:epoch+Math.max(Math.round(workload.days*86400000),Math.round(workload.hours*3600000))};
  const settings={workload,fixture,compute:job.compute};
  const {inputs,...run}=studyRun(p,'compute','@benchmark:mixed',settings,[],settings);
  const {runs,identical,cancellation,began,ended,oem}=report;
  const warnings=[];
  if(!identical)warnings.push('Numerical output changed between cold and warm runs.');
  if(runs.some(r=>!r.overlap))warnings.push('The workers did not overlap during every pass.');
  if(runs.some(r=>r.hidden))warnings.push('The page was hidden. Repeat while the tab is visible for frame timing.');
  if(workload.comparison&&runs.some(r=>!r.comparisonFrames))warnings.push('No comparison frames in at least one pass. Keep both views active and visible or increase the work duration.');
  if(cancellation?.reason)warnings.push(cancellation.reason);
  if(cancellation?.identical===false)warnings.push('The resumed coverage grid diverged from the cold pass.');
  Object.assign(run,{began,ended,identical,restoredIdentically:cancellation?.identical??null,warnings,
    scope:workload.comparison?'Existing operator comparison and mixed workers':'Mixed workers only'});
  job.benchmarkOem={blob:oem,sha256:runs[1].export.sha256};
  return storeTables(job,mixedTables(report,workload.comparison),run);
}

export async function executeBenchmark(a,{source,expected,signal,transfers,check,checkRevision,completed,begin,problem,compute}){
  const {mode,table}=a;
  check('run');
  const allowed={estimate:['workload'],mixed:['workload','table'],table:['job','table'],oem:['job']};
  for(const key of Object.keys(a))if(key!=='mode'&&!allowed[mode]?.includes(key))
    throw problem('INVALID_ARGUMENT','Remove '+key+' for '+mode+'.',key,'Configure temporary preferences in a separate of_compute call.');
  if(table!=null&&!names.includes(table))throw problem('INVALID_ARGUMENT','Unknown mixed benchmark table.','table','Use '+names.join(', ')+'.');
  if(mode==='table'||mode==='oem'){
    if(mode==='oem')check('export');
    const owner=completed(a.job);
    if(owner.type!=='mixedBenchmark')throw problem('INVALID_ARGUMENT','Expected a completed mixed benchmark job.','job','Use the original mixed job ID.');
    if(mode==='oem')return {name:'benchmark.oem',...transfers.downloadBlob(owner.benchmarkOem,'oem',signal)};
    return begin('mixedBenchmarkTable',owner.project,a,j=>selectTable(j,owner,table??'summary'),undefined,
      {sources:[owner],revision:owner.revision,compute:owner.compute});
  }
  const plan=mixedEstimate(a.workload,compute());
  const {workload,estimate,policy}=plan;
  if(mode==='estimate')return plan;
  if(mode!=='mixed')throw problem('INVALID_ARGUMENT','Unknown benchmark operation.','mode');
  const scenes=workload.comparison?(await import('./studio-scene.mjs')).activeComparisons():undefined;
  signal.throwIfAborted();checkRevision(expected);
  if(workload.comparison&&!scenes?.panes.some(p=>!p.paused))
    throw problem('NO_COMPARISON','No running comparison in the operator workspace.','workload.comparison',
      'Ask the operator to open or resume a comparison, or omit comparison for a workers-only measurement.');
  return begin('mixedBenchmark',source,{mode,workload,table},j=>measure(j,workload,scenes),estimate,
    {compute:policy,total:workload.measureCancellation?6:4,stage:'Starting benchmark workers',matches:()=>true});
}
