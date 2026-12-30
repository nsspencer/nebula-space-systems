// Browser-owned workspace. No ambient access to Studio, drafts or private
// files. The owner chooses a copy explicitly and can revoke it at any time.
import {createScenario,importScenario,exportScenario,validateScenario,newId} from './scenarios.mjs';
import {budgetWorker,getCompute,computeSettings,limits,workerLimit} from './compute-settings.mjs';
import {automationTools,definition,checkArguments,problem,windowTarget} from './automation-tools.mjs';
import {checkpoint,checkpointSignature,restoreCheckpoint,runParameterStudy,pauseStudy,studyRunning} from './studio-jobs.mjs';
import {samplingMethods} from './lab-trade.mjs';
import {registry,objectKind} from './studio-registry.mjs';
import {canBind} from './studio-data.mjs';
import {operations} from './component-catalog.mjs';
import {createArtifacts,artifactEdit} from './automation-artifacts.mjs';
import {createTransfers} from './automation-transfer.mjs';
import {specialistPlan} from './specialist-state.mjs';
import {buildGraph} from './lab-engine.mjs';
import {dimensionPowers,unitInfo} from './unit-catalog.mjs';
import {workbenchRequestKey,rawWorkbenchRequestKey} from './science-links.mjs';
import {revisionKey} from './run-manifest.mjs';
import {plotExamples,withChart} from './plot-schema.mjs';

// Cache only the resolved handler. Even an already-loaded dynamic import
// waits on the browser's task queue, which can be busy drawing Earth.
let scienceHandler;

function work(data,signal,onUpdate){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker=budgetWorker('/automation-worker.mjs','Automation · '+data.type);
    function finish(fn,value){
      signal.removeEventListener('abort',abort);
      worker.terminate();
      fn(value);
    }
    const abort=()=>finish(reject,signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    worker.onerror=e=>finish(reject,Error(e.message||'Analysis worker unavailable.'));
    worker.onmessageerror=()=>finish(reject,Error('Worker response could not be read.'));
    worker.onmessage=({data})=>{
      if(data.failure)return finish(reject,Object.assign(Error(data.failure.message),data.failure));
      if('progress' in data){
        try{onUpdate?.(data)}catch(error){finish(reject,error)}
        return;
      }
      finish(resolve,data.result);
    };
    try{worker.postMessage({compute:getCompute(),...data})}
    catch(error){finish(reject,error)}
  });
}
function fieldMetadata(field){
  if(!field?.unit)return field;
  try{
    const {d,scale}=unitInfo(field.unit);
    return {...field,dimensions:dimensionPowers(d),baseScale:scale};
  }catch{return field} // Leave specialist unit labels intact when no conversion is known.
}
function resultMetadata(summary){
  if(!summary)return summary;
  const table=summary.table;
  if(!table?.columns&&!summary.column?.unit)return summary;
  return {...summary,...(summary.column?.unit&&{column:fieldMetadata(summary.column)}),
    ...(table?.columns&&{table:{...table,columns:table.columns.map(fieldMetadata)}})};
}
function page(rows,{offset=0,count=50}){
  const end=Math.min(rows.length,offset+count);
  return {offset,total:rows.length,next:end<rows.length?end:null,rows:rows.slice(offset,end)};
}
function failure(error){
  const message=error.message||String(error);
  const command=/^Command (\d+) · /.exec(message);
  const cancelled=error.name==='AbortError';
  return {code:cancelled?'CANCELLED':typeof error.code==='string'?error.code:'INVALID_OPERATION',message,
    path:error.path??(command?'commands['+(+command[1]-1)+']':''),
    hint:error.hint??(cancelled?'Start again when ready.':'Inspect of_catalog for supported inputs and submit a preview before committing.'),
    ...(error.issues&&{issues:error.issues})};
}
const readOnly=new Set(['providers','inspect','impact','list','describe','requireInput','frames','recipe','templates','workspace']);
async function catalog(project,args){
  const {section,query=''}=args;
  const {commandCatalog,operationCatalog}=await import('./command-catalog.mjs');
  let rows;
  switch(section){
    case 'objects':rows=registry(project).find().map(n=>({id:n.id,name:n.name,kind:objectKind(n),type:n.type,operation:n.op}));break;
    case 'inputs':case 'outputs':rows=registry(project).study()[section];break;
    case 'tools':rows=automationTools();break;
    case 'layers':{
      const {viewDefaults,supportsStudioLayer}=await import('./workspace-view.mjs');
      rows=Object.entries(viewDefaults).map(([id,enabled])=>({id,enabled,
        projections:['map','globe'].filter(view=>supportsStudioLayer(view,id)),
        example:{action:'configureWorkspace',spec:{views:[{id:project.workspace?.views?.[0]?.id??'main',layers:{[id]:!enabled}}]}}}));
      break;
    }
    case 'guides':rows=(await import('./agent-guides.mjs')).guides();break;
    case 'charts':rows=plotExamples();break;
    case 'examples':{
      const {examples,exampleScenario}=commandCatalog();
      rows=examples.map(r=>({...r,scenario:{name:r.title,...exampleScenario}}));break;
    }
    case 'operations':rows=operationCatalog(operations,canBind);break;
    case 'units':rows=(await import('./command-catalog.mjs')).unitCatalog();break;
    case 'figure':rows=[structuredClone(definition('of_stream').inputSchema.properties.figure)];break;
    case 'map':rows=[(await import('./report-map.mjs')).reportMapSchema()];break;
    case 'studyConfig':rows=(await import('./specialist-config.mjs')).studyConfigCatalog();break;
    case 'specialists':rows=(await import('./specialist-dispatch.mjs')).specialistCatalog();break;
    case 'sources':rows=(await import('./specialist-dispatch.mjs')).specialistSources(project);break;
    case 'bindings':rows=(await import('./specialist-bindings.mjs')).specialistStatus(project);break;
    case 'extension':rows=[(await import('./extension-contract.mjs')).extensionContract()];break;
    case 'science':rows=[(await import('./science-contract.mjs')).scienceGuide()];break;
    case 'transform':rows=[(await import('./report-transform-schema.mjs')).transformSchema()];break;
    case 'request':rows=[commandCatalog().requestSchema];break;
    default:rows=commandCatalog()[section];
  }
  const terms=query.trim().toLowerCase().split(/\s+/);
  if(args.id)rows=rows.filter(r=>[r.id,r.action,r.kind,r.name,r.operation,r.op,r.symbol,r.unit,r.key,r.title].includes(args.id));
  if(args.detail==='summary')rows=rows.map(({inputSchema,outputSchema,requestSchema,documentSchema,setup,example,examples,properties,...r})=>r);
  const filtered=query?rows.filter(row=>{
    const text=JSON.stringify(row).toLowerCase();
    return terms.every(term=>text.includes(term));
  }):rows;
  return page(filtered,args);
}
function makeProject(input){
  const {updatedAt,...data}=input;
  return validateScenario({...data,id:newId(),lab:data.lab??{},workspace:data.workspace??{}});
}
const details=p=>({id:p.id,name:p.name,epoch:p.epoch,start:p.start,end:p.end,time:p.time,
  records:p.records.length,locations:p.targets.length,calculations:p.lab?.nodes?.length??0});

export function createAutomationSession({initial,grants=['read'],notify=()=>{},worker:dispatch=work,captures=new Map(),
  restoredRevision,context={objective:'',assumptions:[],branch:'Main'},retries=[],workflows,live,auditLimit=250}={}){
  let preferences;
  const compute=()=>preferences??getCompute();
  const worker=(data,...rest)=>dispatch({compute:compute(),...data},...rest);
  const scopes=new Set(grants),jobs=new Map(),audit=[],back=[],forward=[];
  if(live?.mode==='observe')for(const grant of scopes)if(grant!=='read')scopes.delete(grant);
  let project=initial?(restoredRevision||live?validateScenario(initial):makeProject(initial)):createScenario({lab:{},workspace:{}});
  let generation=0,closed=false,busy=false,paused=false,flows;
  let revision=restoredRevision||stamp(project);
  const receipts=new Map(retries.map(r=>[r.key,r])),inFlight=new Map();
  const lifetime=new AbortController(),transfers=createTransfers({check});
  const sessionStates=new Map();
  const saveSession=(p,saved)=>restoreCheckpoint(p,saved,sessionStates);
  const artifacts=createArtifacts({check,transfers,checkpoint:p=>checkpoint(p,sessionStates),restoreCheckpoint:saveSession});
  function stamp(p){
    // File identities cover their pages. Avoid serializing every binary page
    // again on camera, styling and property changes.
    const state=p.science?{...p,science:{...p.science,files:Object.keys(p.science.files)}}:p;
    return revisionKey(restoredRevision??'',String(++generation),JSON.stringify(state));
  }
  function check(scope){
    if(closed)throw problem('REVOKED','This session has been closed.','','Ask the operator to pair a new session.');
    if(!scopes.has(scope))throw problem('DENIED','Session lacks the '+scope+' grant.','','The operator controls grants in Studio.');
  }
  let sequence=0;
  function log(name,ok,code,job,observed=revision){
    const entry={sequence:++sequence,utc:new Date().toISOString(),name,ok,revision:observed,code,job};
    if(auditLimit>0){audit.push(entry);if(audit.length>auditLimit)audit.shift()}
    notify(entry);
  }
  const unsubscribe=live?.subscribe?.((kind,next)=>{
    if(closed)return;
    if(next){
      // Operator edits are a history boundary. Agent undo must never undo human work.
      project=validateScenario(next);revision=stamp(project);back.length=forward.length=0;
      transfers.clearPreview();
      live?.refresh?.(current);
    }
    log('operator.'+kind,true);
  });
  function checkRevision(expected){
    if(expected!==revision)throw problem('STALE','The mission changed or the revision is missing.','revision','Call of_status, inspect the changed inputs and repeat the preview.');
  }
  function publish(next,expected,signal,options={}){
    const guard=()=>{
      signal.throwIfAborted();check('write');checkRevision(expected);
      if(paused)throw problem('PAUSED','Operator paused edits.');
    };
    guard();
    const checked=validateScenario(next);
    const finish=applied=>{
      if(options.history){
        const [src,dst]=options.history;
        dst.push(project);src.pop();
      }else if(!options.view){back.push(project);forward.length=0}
      project=applied?validateScenario(applied):checked;revision=stamp(project);
      transfers.clearPreview();
      live?.refresh?.(current);
      return details(project);
    };
    if(!live)return finish();
    return Promise.resolve(live.apply(checked,{...options,previous:project,signal,guard})).then(finish);
  }
  // Reuse only on exact, structurally identical inputs. A revision display
  // hash is never an authorization or cache key. The graph is built at most
  // once per immutable project snapshot and released with that snapshot.
  const cache=new WeakMap();
  function bindings(p){
    if(!cache.has(p))cache.set(p,{keys:new Map()});
    return cache.get(p);
  }
  function runKey(p,request,raw=false){
    const entry=bindings(p);
    try{
      const g=entry.graph??=buildGraph(p);
      return raw?rawWorkbenchRequestKey(p,g,request,entry.rawKeys??=new Map()):workbenchRequestKey(p,g,request,entry.keys);
    }catch{return null} // A removed or invalid dependency can never match.
  }
  const sameStudy=p=>(bindings(p).study??=checkpointSignature(p));
  function matchingStudy(request){
    return [...jobs.values()].find(j=>j.type==='analysis'&&j.state==='complete'&&j.input.request.id===request.id&&
      j.input.request.source===request.source&&j.input.request.at===request.at&&current(j))?.solved;
  }
  function current(job){
    // A source name, signature or valid parent cannot grant access to a
    // different mission. A derived job can have its own parameters as well.
    if(job.project.id!==project.id)return false;
    if(job.sources&&!job.sources.every(current))return false;
    if(job.matches){
      try{return !!job.matches(project)}catch{return false}
    }
    if(job.project===project)return true;
    if(job.sources?.length&&job.type!=='design')return true;
    if(job.type==='analysis'&&job.solved){
      try{
        const entry=bindings(project);
        const next=specialistPlan(project,entry.graph??=buildGraph(project),job.input.request).run;
        return next.inputs===job.solved.run.inputs&&next.revision===job.solved.run.revision;
      }catch{return false}
    }
    if(job.type==='design')return job.input.sources.every((s,i)=>!s.request||job.keys[i]&&job.keys[i]===runKey(project,s.request));
    if(job.type==='study')return sameStudy(project)===sameStudy(job.project);
    return job.type==='run'&&!!job.key&&job.key===runKey(project,job.input.request);
  }
  function describe(job){
    const elapsedMs=Math.max(0,(job.ended??Date.now())-job.created);
    return {id:job.id,type:job.type,revision:job.revision,current:current(job),state:job.state,progress:job.progress,stage:job.stage,
      elapsedMs,...(job.state==='running'&&job.progress>0&&job.progress<1&&{estimatedRemainingMs:Math.round(elapsedMs*(1/job.progress-1))}),
      ...(job.state==='complete'&&{typedTable:!!job.output?.table}),
      ...(job.type==='download'&&{format:job.output?.format}),
      total:job.output?.samples??job.total,completed:job.output?.samples??job.completed,created:job.created,ended:job.ended,reusedFrom:job.reusedFrom,error:job.error,estimate:job.estimate};
  }
  function lookup(id){
    const job=jobs.get(id);
    if(!job)throw problem('NO_JOB','No such session job.','job','Read jobs from of_status.');
    return job;
  }
  // Completion wakes only this job's waiters. Keep callbacks out of saved
  // job state and remove them on timeout, cancellation and disconnect.
  const waiters=new WeakMap();
  function untilChange(job,signal,ms){
    signal.throwIfAborted();
    if(job.state!=='running')return;
    return new Promise(resolve=>{
      let listeners=waiters.get(job);
      if(!listeners)waiters.set(job,listeners=new Set());
      const finish=()=>{
        clearTimeout(timer);
        listeners.delete(finish);
        signal.removeEventListener('abort',finish);
        resolve();
      };
      const timer=setTimeout(finish,ms);
      listeners.add(finish);
      signal.addEventListener('abort',finish,{once:true});
    });
  }
  async function waitForJob(job,{timeoutMs=15000,previewRows},signal,onProgress){
    const deadline=performance.now()+timeoutMs;
    let last=-1;
    while(job.state==='running'&&performance.now()<deadline){
      signal.throwIfAborted();
      if(job.progress>last){last=job.progress;onProgress?.({progress:last,total:1,message:job.stage??job.type})}
      const remaining=deadline-performance.now();
      await untilChange(job,signal,onProgress?Math.min(250,remaining):remaining);
    }
    signal.throwIfAborted();
    let preview;
    if(previewRows&&job.state==='complete'&&job.type!=='download'){
      const {offset,total,next,rows,summary,quality}=await results(job,{count:previewRows});
      preview={offset,total,next,rows,summary,...(quality&&{quality})};
    }
    return {...describe(job),...(preview&&{preview})};
  }
  function createJob(type,source,input,task,estimate,fields={}){
    check('run');
    const job={type,project:source,revision,compute:compute(),id:newId(),state:'running',input,created:Date.now(),
      progress:0,completed:0,chunks:[],controller:new AbortController(),estimate,...fields};
    jobs.set(job.id,job);
    Promise.resolve().then(()=>task(job)).then(output=>{
      job.controller.signal.throwIfAborted();
      if(output?.paused||output?.stopped)job.state=output.paused?'paused':'cancelled';
      else{
        job.output=output;job.state='complete';job.progress=1;
        job.total=job.completed=type==='study'?output.rows.length:output.total;
      }
    }).catch(error=>{
      job.error=failure(error);
      job.state=job.controller.signal.aborted?'cancelled':'failed';
      job.chunks=[];
    }).finally(()=>{
      job.ended=Date.now();
      waiters.get(job)?.forEach(wake=>wake());
      if(!closed)log(type+'.'+job.state,job.state==='complete'||job.state==='paused',job.error?.code,job.id);
    });
    return describe(job);
  }
  function receive(job,data){
    if(data.chunk){job.chunks.push(data.chunk);job.completed+=data.chunk.count;job.total=data.total}
    job.progress=data.progress;
  }
  function completed(id){
    const job=lookup(id);
    if(job.state!=='complete')throw problem('NOT_READY','Job is '+job.state+'.','job','Use of_job to inspect progress or the failure.');
    return job;
  }
  // Frozen archives remain inspectable via of_results. Reusing a table for
  // a new calculation requires a fresh source or a deliberate historical bind.
  function typedSource(id,{allowHistorical=false,path='job'}={}){
    check('run');
    const job=completed(id);
    if(job.project.id!==project.id)throw problem('STALE','This job belongs to another mission.',path,
      'Choose a job from the current mission. Historical access is limited to the same project.');
    const valid=current(job);
    if(!valid&&allowHistorical!==true)throw problem('STALE','The source inputs changed.',path,
      'Recompute or explicitly set allowHistorical on this source to retain its earlier values.');
    if(!job.output?.table)throw problem('NO_TABLE','Choose a completed typed table.',path,
      'Run a report, select a table or extract an analysis quantity first.');
    return {job,current:valid};
  }
  async function results(job,{offset=0,count=50}){
    if(job.type==='download')throw problem('NO_TABLE','This result is an exported file.','job','Use of_stream mode file to download it.');
    const header={job:describe(job),scenario:details(job.project),input:job.input,compute:job.compute};
    if(job.type==='study'){
      const {rows,...summary}=job.output;
      return {...header,summary:resultMetadata(summary),...page(rows,{offset,count})};
    }
    const end=Math.min(job.total,offset+count),rows=[],quality=[];
    let left=0,right=job.chunks.length;
    while(left<right){
      const mid=Math.floor((left+right)/2),part=job.chunks[mid];
      if(part.offset+part.count<=offset)left=mid+1;else right=mid;
    }
    for(let n=left;n<job.chunks.length;n++){
      const part=job.chunks[n];
      if(part.offset>=end)break;
      if(part.offset+part.count<=offset)continue;
      const data=JSON.parse(await part.blob.text());
      const lo=Math.max(0,offset-part.offset),hi=Math.min(part.count,end-part.offset);
      const base=rows.length;
      for(let i=lo;i<hi;i++){
        rows.push((data.rows??data)[i]);
        if(data.quality?.[i]&&Object.keys(data.quality[i]).length)quality[base+i-lo]=data.quality[i];
      }
    }
    return {...header,summary:resultMetadata(job.output),...(quality.length&&{quality:Array.from(rows,(_,i)=>quality[i]??{})}),offset,total:job.total,next:end<job.total?end:null,rows};
  }
  async function execute(name,a,signal,onProgress,onStarted){
    const source=project,expected=revision;
    const begin=(...args)=>{
      signal.throwIfAborted();checkRevision(expected);
      const status=createJob(...args);
      onStarted(jobs.get(status.id));
      return status;
    };
    const invoke=(type,options)=>worker({type,project:source,...options},signal);
    if(!flows&&(name==='of_workflow'||(name==='of_status'&&workflows?.runs?.length))){
      const {createWorkflowService}=await import('./automation-workflow.mjs');
      signal.throwIfAborted();
      flows??=createWorkflowService({call,compute,grants:[...scopes],revision:()=>revision,restore:workflows,notify});
      workflows=undefined;
    }
    switch(name){
      case 'of_custom':{
        const executeScience=scienceHandler??=(await import('./science-session.mjs')).executeScience;
        const jobProject=()=>{
          check('run');
          if(project.id!==source.id)throw problem('STALE','The active mission changed.');
          if(paused)throw problem('PAUSED','Operator paused the session.');
          return project;
        };
        const guard=()=>{jobProject();checkRevision(expected);signal.throwIfAborted()};
        guard();
        const validateRequest=request=>checkArguments(definition('of_run'),{request});
        const validateTransform=spec=>checkArguments(definition('of_transform'),{mode:'preview',sources:[{id:'input',job:'preview'}],spec});
        const validateStyle=settings=>checkArguments(definition('of_view'),{...settings,window:'dashboard'});
        const validateEdit=edit=>checkArguments(definition('of_custom'),edit);
        return executeScience(a,{source,expected,signal,worker,runKey,validateRequest,validateTransform,validateStyle,validateEdit,computer:compute(),completed,typedSource,current,
          showEditor:live?.showEditor,transfers,onProgress,begin,guard,jobProject,check,checkRevision,publish,problem});
      }
      case 'of_live':return {mode:live?.mode??'independent',follow:!!live?.follow(),...live?.read(),
        sequence,events:structuredClone(audit.filter(e=>e.sequence>(a.since??0)).slice(-60))};
      case 'of_windows':{
        if(!live?.windows)throw problem('VIEW_CONTROL','Connect a live Studio session to arrange windows.');
        if(a.action!=='list'){
          if(!live.follow())throw problem('VIEW_CONTROL','Operator retains view control.');
          checkRevision(a.revision??expected);
        }
        const windows=live.read().windows??[],target=windowTarget(a,windows);
        if(a.action==='list'){
          // Keep ordinary state reads light. Only the owning session can read
          // an individual tab's applied chart, never an unconfirmed preview.
          const chart=target&&live.chart?.(target.id);
          return {windows:a.id===undefined?windows:target?[chart?{...target,chart:structuredClone(chart)}:target]:[]};
        }
        if(target?.group==='tab')check('run');
        if(target?.group==='view'){
          if(a.action!=='activate')throw problem('INVALID_ARGUMENT','Activate a named view, or use of_view to edit its camera.','action');
          if(!target.active)await execute('of_view',{window:target.kind,viewId:a.id.slice(5),revision:expected},signal,onProgress,onStarted);
          else live.windows(a,target);
        }else live.windows(a,target);
        return {windows:live.read().windows};
      }
      case 'of_view':{
        if(!live||!live.follow())throw problem('VIEW_CONTROL','Operator retains view control.','','Request Follow agent in a live session.');
        checkRevision(a.revision??expected);
        const report=['report','table','plot','dashboard'].includes(a.window);
        if(report||a.window==='coverage'||a.jobId)check('run');
        let job=a.jobId?completed(a.jobId):null;
        if(report&&!job&&a.resultId){
          const started=await execute('of_run',{request:{id:a.resultId}},signal,onProgress,onStarted);
          job=lookup(started.id);
          const stop=()=>job.controller.abort();
          signal.addEventListener('abort',stop,{once:true});
          try{
            while(job.state==='running'){
              signal.throwIfAborted();
              checkRevision(expected);
              if(paused||!live.follow())throw problem('VIEW_CONTROL','View control is paused.');
              onProgress?.({progress:job.progress,total:1,message:job.stage??job.type});
              await untilChange(job,signal,120);
            }
            if(job.error)throw Object.assign(Error(job.error.message),job.error);
            completed(job.id);
          }catch(error){stop();throw error}
          finally{signal.removeEventListener('abort',stop)}
        }
        if(a.window==='coverage'&&job&&job.type!=='coverage')throw problem('INVALID_ARGUMENT','Choose the original coverage job.','jobId');
        if(job&&!current(job))throw problem('STALE','This result belongs to earlier inputs.');
        const guard=()=>{signal.throwIfAborted();checkRevision(expected);if(paused||!live.follow())throw problem('VIEW_CONTROL','View control is paused.')};
        if(a.window==='ride'||a.objectId?.startsWith('sat:')&&['2d','3d'].includes(a.window))check('run');
        guard();
        const view=report&&a.window!=='table'?withChart(a,job?.input.view?.chart):a;
        let chartData;
        if(view.chart){
          if(!job||!report||a.window==='table')throw problem('INVALID_ARGUMENT','Choose a result job and plot, report or dashboard.','chart');
          const {captureJob}=await import('./report-input.mjs');
          chartData=await worker({type:'chart',source:captureJob(job,current(job)),chart:view.chart},signal,
            p=>onProgress?.({progress:p.progress,total:1,message:'Preparing chart'}));
          guard();
        }
        const shown=await live.view(view,{job,guard,signal,chartData,
          page:options=>{check('run');if(!current(job))throw problem('STALE','Inputs changed. Refresh this result.');return results(job,options)},
          publish:next=>publish(next,expected,signal,{workspace:true,selected:a.objectId,view:a.window!=='coverage'&&!a.motion})});
        return {window:a.window,...(job&&{jobId:job.id}),...(chartData&&{chart:chartData.metadata}),...shown};
      }
      case 'of_status':{
        if(a.compact){
          const view=paused?null:live?.read();
          return {version:1,grants:[...scopes],mode:live?.mode??'independent',paused,sequence,follow:!!live?.follow(),
            scenario:{...details(project),time:view?.time??project.time},selected:view?.selected??null,
            visible:(view?.windows??[]).filter(w=>w.visible).map(({id,title,active})=>({id,title,active})),
            jobs:[...jobs.values()].map(j=>({id:j.id,type:j.type,state:j.state,revision:j.revision,progress:j.progress,current:current(j)}))};
        }
        return {version:1,grants:[...scopes],scenario:{...details(project),time:live?.read().time??project.time},jobs:[...jobs.values()].map(describe),
        mode:live?.mode??'independent',
        context:structuredClone(context),paused,workflows:flows?.list()??[],
        undo:back.length,redo:forward.length,methods:samplingMethods,
        workflow:'Use of_catalog section guides for analysis recipes, layers, custom functions and plots. See examples, kinds, operations and tools for schemas. of_new accepts UTC milliseconds. Preview then commit of_commands at the same revision. Use of_run with previewRows:5 for one-call results, of_wait for running jobs and of_results for more rows. Use of_view to present and of_stream for files. Changes stay in this tab.'};
      }
      case 'of_session':{
        checkRevision(a.revision);
        if(a.objective!==undefined)context.objective=a.objective;
        if(a.assumptions!==undefined)context.assumptions=a.assumptions;
        return structuredClone(context);
      }
      case 'of_workflow':return flows.execute(a,signal);
      case 'of_wait':return waitForJob(lookup(a.job),a,signal,onProgress);
      case 'of_catalog':return catalog(project,a);
      case 'of_new':{
        checkRevision(a.revision);
        const {revision:unused,...options}=a;
        return publish(createScenario({...options,lab:{},workspace:{}}),expected,signal);
      }
      case 'of_portable':case 'of_arc':case 'of_templates':return artifacts.execute(name,a,{source,expected,signal,checkRevision,publish,makeProject,begin});
      case 'of_transfer':return transfers.request(a,signal);
      case 'of_draft':{
        const {updated,selected,editors}=a.draft;
        if(a.index!=null){
          if(!editors[a.index])throw problem('INVALID_ARGUMENT','Editor does not exist.','index','List the supplied editors first.');
          return {updated,selected,index:a.index,...editors[a.index]};
        }
        return {updated,selected,...page(editors.map(({title,kind},index)=>({index,title,kind})),a)};
      }
      case 'of_import':{
        checkRevision(a.revision);
        if(!!a.transfer===!!a.text)throw problem('INVALID_ARGUMENT','Supply a project as text or transfer.','text');
        const text=a.transfer?await transfers.text(a.transfer,'project',signal):a.text;
        return publish(makeProject(importScenario(text)),expected,signal);
      }
      case 'of_library':case 'of_terrain':{
        const answer=await invoke(name==='of_library'?'library':'terrain',{args:a});
        checkRevision(expected);
        return answer;
      }
      case 'of_publish':{
        check('run');checkRevision(a.revision);
        const {job:owner,current:valid}=typedSource(a.job,a);
        const table=owner.output.table;
        const {project:next,...info}=await invoke('publishTable',{args:a,origin:owner.revision,historical:!valid,source:{table,total:owner.total,
          ...(owner.type==='study'?{cases:owner.output.rows}:{chunks:owner.chunks})}});
        checkRevision(expected);
        if(a.mode==='commit')await publish(next,expected,signal);
        return {...info,committed:a.mode==='commit'};
      }
      case 'of_reports':{
        const {executeReports}=await import('./automation-reports.mjs');
        signal.throwIfAborted();
        return executeReports(a,{source,expected,signal,check,checkRevision,completed,current,begin,publish,problem,worker,receive});
      }
      case 'of_history':{
        checkRevision(a.revision);
        const [src,dst]=a.direction==='undo'?[back,forward]:[forward,back];
        if(!src.length)throw problem('NO_HISTORY','There is nothing to '+a.direction+'.','direction','Inspect the undo and redo counts with of_status.');
        return publish(src.at(-1),expected,signal,{history:[src,dst]});
      }
      case 'of_commands':{
        const {mode,document}=a;
        if(mode==='inspect'){
          if(document.functions||document.args||!Array.isArray(document.commands)||document.commands.some(c=>!readOnly.has(c?.action)))
            throw problem('READ_ONLY','Use a preview or commit for edits and specialist actions.','document.commands','Read-only commands include list, inspect, providers, impact, describe, frames and recipe.');
        }else{check('write');checkRevision(a.revision)}
        if(document.request||document.functions||document.commands?.some?.(c=>['fitPriorForces','tracking'].includes(c?.action)||
          c?.action==='configureWorkspace'&&c.spec?.controls?.some?.(v=>v?.action==='focus'&&v?.id?.startsWith?.('sat:'))))check('run');
        const studies=[...jobs.values()].filter(j=>j.type==='analysis'&&j.state==='complete'&&current(j));
        let studyOutputs;
        if(studies.length){
          const {packStudyFields}=await import('./study-outputs.mjs');
          const {expandScript}=await import('./script-program.mjs');
          const unique=new Map(studies.flatMap(j=>j.solved.fields.map(f=>[f.key,f])));
          studyOutputs=packStudyFields([...unique.values()],expandScript(document));
        }
        const {project:next,...out}=await invoke('commands',{document,studyOutputs,commit:mode==='commit',execute:mode==='inspect'||mode==='commit'});
        if(mode!=='inspect')checkRevision(expected);
        if(next)out.scenario=await publish(next,expected,signal,{selected:out.selected,workspace:document.commands?.some(c=>c.action==='configureWorkspace')});
        return {...out,committed:!!next};
      }
      case 'of_passes':{
        if(a.table==='access'&&!a.station)throw problem('INVALID_ARGUMENT','Choose a station for geometric access.','station');
        const start=a.start??source.start,end=a.end??source.end;
        if(start<source.start||end>source.end||start>=end)throw problem('INVALID_ARGUMENT','Choose an increasing time span inside the current mission.','start');
        return begin('passes',source,a,j=>worker({type:'passes',project:source,args:a},j.controller.signal,d=>receive(j,d)));
      }
      case 'of_run':{
        if(live&&a.request.time==null&&['at','explain'].includes(a.request.mode)){
          a.request.time=live.read().time??source.time;
        }
        const key=runKey(source,a.request);
        const hit=key&&a.fresh!==true&&[...jobs.values()].find(j=>j.type==='run'&&j.state==='complete'&&j.key===key&&j.project.id===source.id&&JSON.stringify(j.compute)===JSON.stringify(compute()));
        const status=hit?begin('run',source,a,()=>hit.output,undefined,{key,chunks:hit.chunks,reusedFrom:hit.id}):
          begin('run',source,a,job=>worker({type:'run',project:source,request:a.request,blockSize:a.blockSize??2048},
          job.controller.signal,data=>receive(job,data)),undefined,{key});
        return a.timeoutMs!=null||a.previewRows?waitForJob(lookup(status.id),a,signal,onProgress):status;
      }
      case 'of_compute':{
        if(['estimate','mixed','table','oem'].includes(a.mode)){
          const {executeBenchmark}=await import('./automation-benchmark.mjs');
          return executeBenchmark(a,{source,expected,signal,transfers,check,checkRevision,completed,begin,problem,compute});
        }
        if(a.mode!=='inspect'){
          check('write');checkRevision(a.revision);
          if(a.mode==='reset')preferences=undefined;
          else{
            if(!a.settings)throw problem('INVALID_ARGUMENT','Specify temporary compute preferences.','settings');
            const checked=computeSettings({...compute(),...a.settings});
            for(const [key,value] of Object.entries(a.settings))if(checked[key]!==value)
              throw problem('INVALID_ARGUMENT','Unsupported compute preference.','settings.'+key,'Use of_compute inspect to see accepted ranges.');
            preferences=checked;
          }
        }
        return {policy:compute(),overridden:!!preferences,workers:workerLimit(compute()),limits,scope:'Per session. Host controls total workers and memory.'};
      }
      case 'of_precision':{
        if(a.mode==='proposal'){
          const job=completed(a.job);
          if(job.type!=='precision'||!current(job))throw problem('STALE','Choose a current precision comparison.','job');
          const result=job.precision,prior=job.input.id,id=a.id;
          if(!id||buildGraph(source).items.has(id))throw Error('Provide an unused destination ID.');
          let spec,kind;
          if(result.kind==='coverage'){
            if(!id.startsWith('coverage:'))throw Error('Prefix the new ID with coverage:.');
            const {id:old,...settings}=source.coverageDefinitions.find(d=>'coverage:'+d.id===prior);
            kind='coverage';spec={...settings,settings:result.settings,name:settings.name.slice(0,62)+' · refined',sweep:null};
          }else if(result.refined){
            const {id:old,...settings}=source.lab.reports.find(r=>r.id===prior)??{channels:[prior],view:'plot'};
            kind='report';spec={...settings,...result.refined,name:result.title.slice(0,90)+' · refined'};
          }else throw Error('Choose a coverage or sampling comparison.');
          return {source:prior,document:JSON.parse(JSON.stringify({version:1,commands:[{action:'insert',kind,id,spec}]}))};
        }
        const {precision,precisionPage}=await import('./automation-controls.mjs');
        signal.throwIfAborted();
        if(a.mode==='table'){
          const owner=completed(a.job);
          if(owner.type!=='precision')throw Error('Choose a completed precision run.');
          return begin('precisionTable',owner.project,a,job=>precisionPage(job,owner.precision,a.table),undefined,{sources:[owner],revision:owner.revision});
        }
        checkRevision(expected);
        if(a.mode==='trade'||a.mode==='axes'){
          const study=completed(a.job);
          if(study.type!=='study'||!current(study))throw Error('Choose a current completed parameter study.');
          const {tradeResolutionPlan}=await import('./trade-convergence.mjs');
          const plan=tradeResolutionPlan(source,study.output.recipe,study.total);
          if(a.mode==='axes')return plan;
          if(!Object.hasOwn(plan.axes,a.axis))throw problem('INVALID_ARGUMENT','Choose a supported refinement axis.','axis','Inspect of_precision with mode axes.');
          signal.throwIfAborted();checkRevision(expected);
          return begin('precision',source,a,job=>precision(job,study.output),undefined,{sources:[study]});
        }
        if(!a.id)throw problem('INVALID_ARGUMENT','Select a Workbench item.','id');
        if(a.mode==='coverage'&&!['spacing','time','refine'].includes(a.axis))throw problem('INVALID_ARGUMENT','Use spacing, time or refine.','axis');
        const request={id:a.id,time:a.time};
        const key=runKey(source,request);
        return begin('precision',source,a,job=>precision(job),undefined,{matches:p=>!!key&&runKey(p,request)===key&&
          JSON.stringify(p.workspace?.calculation)===JSON.stringify(source.workspace?.calculation)});
      }
      case 'of_controls':{
        const {executeControls}=await import('./automation-controls.mjs');
        return executeControls(a,{source,begin,lookup,completed,problem,signal,checkRevision,expected});
      }
      case 'of_schedule':{
        const {prepareSchedule,scheduledFields,executeScheduleEdit}=await import('./studio-schedule.mjs');
        if(['list','save','previewSave','remove','previewRemove'].includes(a.mode))
          return executeScheduleEdit(a,{source,expected,signal,check,checkRevision,publish,problem});
        if(a.mode==='preview'||a.mode==='commit'){
          check('write');checkRevision(a.revision);
          const job=completed(a.job);
          if(job.type!=='schedule'||!current(job))throw problem('STALE','Choose a current schedule.','job','Rebuild it from the current availability windows.');
          if(!a.prefix||!/^[-a-zA-Z0-9_]+$/.test(a.prefix))throw Error('Choose an ID prefix of letters, digits, dashes and underscores.');
          const {id,nodes}=scheduledFields(job.solved.result,a.taskIndex??null,a.prefix);
          const next=structuredClone(source),graph=buildGraph(source);
          const {publishChannel}=await import('./run-manifest.mjs');
          for(const n of nodes){
            if(graph.items.has(n.id))throw Error('ID already in use. Change the prefix.');
            publishChannel(next.lab,n,job.solved.manifest,n.name);
          }
          const checked=validateScenario(next);
          buildGraph(checked);
          const commit=a.mode==='commit';
          return {id,added:nodes.map(n=>n.id),committed:commit,...(commit&&{scenario:await publish(checked,expected,signal)})};
        }
        if(!!a.source===!!a.recipe)throw problem('INVALID_ARGUMENT','Specify one resource recipe or named schedule source.','recipe');
        const saved=p=>p.workspace?.schedules?.find(s=>'@schedule:'+s.id===a.source)?.recipe;
        if(a.source&&!saved(source))throw problem('INVALID_ARGUMENT','No such resource schedule.','source','Use of_schedule list.');
        const plan=prepareSchedule(source,buildGraph(source),a.recipe??saved(source),a.source);
        const {estimate,recipe,manifest}=plan;
        if(a.mode==='estimate')return {estimate,recipe};
        const {scheduleRows}=await import('./automation-analysis.mjs');
        signal.throwIfAborted();checkRevision(expected);
        const matches=p=>{
          const next=prepareSchedule(p,buildGraph(p),a.source?saved(p):recipe,a.source).manifest;
          return next.inputs===manifest.inputs&&next.revision===manifest.revision;
        };
        return begin('schedule',source,{recipe,...(a.source&&{source:a.source})},job=>scheduleRows(job,plan),estimate,{matches});
      }
      case 'of_trades':{
        const {executeTrades}=await import('./automation-trades.mjs');
        signal.throwIfAborted();
        return executeTrades(a,{source,expected,signal,transfers,check,checkRevision,completed,current,lookup,begin,problem});
      }
      case 'of_compare':{
        const {executeComparison}=await import('./automation-comparison.mjs');
        signal.throwIfAborted();
        return executeComparison(a,{source,expected,signal,transfers,check,checkRevision,completed,current,begin,problem});
      }
      case 'of_satellites':{
        const {executeSatelliteCatalog}=await import('./automation-catalog.mjs');
        signal.throwIfAborted();
        return executeSatelliteCatalog(a,{source,expected,signal,lifetime:lifetime.signal,check,checkRevision,publish,problem});
      }
      case 'of_estimate':{
        const {executeEstimate}=await import('./automation-estimate.mjs');
        signal.throwIfAborted();
        return executeEstimate(a,{source,expected,signal,transfers,checkRevision,completed,current,begin,problem});
      }
      case 'of_engineering':{
        const {executeEngineering}=await import('./automation-engineering.mjs');
        if(a.mode==='promote'){check('write');checkRevision(a.revision)}
        signal.throwIfAborted();
        return executeEngineering(a,{source,expected,signal,transfers,check,checkRevision,lookup,completed,current,begin,problem,publish});
      }
      case 'of_lunar':{
        const {executeLunar}=await import('./automation-lunar.mjs');
        signal.throwIfAborted();
        return executeLunar(a,{source,expected,signal,transfers,check,checkRevision,completed,current,begin,problem});
      }
      case 'of_rf':{
        const {executeRF}=await import('./automation-rf.mjs');
        signal.throwIfAborted();
        return executeRF(a,{source,expected,signal,transfers,check,checkRevision,completed,current,begin,problem,worker,runKey});
      }
      case 'of_campaign':{
        const {executeCampaign}=await import('./automation-campaign.mjs');
        signal.throwIfAborted();
        return executeCampaign(a,{source,expected,signal,transfers,check,checkRevision,completed,current,begin,problem});
      }
      case 'of_coverage':{
        const {coverageEstimateFor,runCoverageJob,coverageTable,coverageSignature}=await import('./automation-coverage.mjs');
        signal.throwIfAborted();
        if(a.mode==='table'){
          const prior=completed(a.job);
          if(prior.type!=='coverage'||!a.table)throw problem('INVALID_ARGUMENT','Select a table and its original coverage run.','table');
          return begin('coverageTable',prior.project,a,j=>coverageTable(j,prior),undefined,{sources:[prior],revision:prior.revision});
        }
        if(!a.id?.startsWith('coverage:'))throw problem('INVALID_ARGUMENT','Select a coverage definition.','id');
        checkRevision(expected);
        const estimate=coverageEstimateFor(source,a);
        if(a.mode==='estimate')return estimate;
        const key=coverageSignature(source,a.id);
        return begin('coverage',source,a,runCoverageJob,estimate,{matches:project=>coverageSignature(project,a.id)===key});
      }
      case 'of_analysis':{
        const {analyze}=await import('./automation-analysis.mjs');
        signal.throwIfAborted();checkRevision(expected);
        return begin('analysis',source,a,analyze);
      }
      case 'of_quantity':{
        const owner=completed(a.job);
        if(owner.type!=='analysis')throw problem('NO_STUDY','Choose a completed specialist analysis.','job','Start with of_analysis.');
        if(!!a.quantities===!!a.quantity)throw problem('INVALID_ARGUMENT','Supply quantity or quantities.','quantity');
        const {samples}=await import('./automation-analysis.mjs');
        signal.throwIfAborted();
        return begin('quantity',owner.project,a,j=>samples(j,owner,a.quantity??a.quantities),undefined,{sources:[owner],revision:owner.revision});
      }
      case 'of_bind':case 'of_refresh':{
        check('run');checkRevision(a.revision);
        const {bindSpecialist,refreshSpecialists,specialistStatus}=await import('./specialist-bindings.mjs');
        const {project:next,...result}=name==='of_bind'?
          await bindSpecialist(source,a,{signal,result:matchingStudy(a.request)}):
          await refreshSpecialists(source,{ids:a.ids,signal});
        const bindings=specialistStatus(next);
        const keys=result.updated??[result.selected];
        const affected=keys.length?registry(next).impact(keys).affected.map(n=>n.id):[];
        const commit=a.mode==='commit'&&keys.length>0;
        return {...result,bindings,affected,committed:commit,...(commit&&{scenario:await publish(next,expected,signal)})};
      }
      case 'of_extension':{
        const {prepareExtension}=await import('./extension-client.mjs');
        signal.throwIfAborted();
        try{
          return await prepareExtension(a.package,{scenarioStart:source.start,signal,action:a.action??'insert',bindings:a.bindings??{},
            previewTime:a.previewTime??source.time,budgetMiB:a.budgetMiB??64,timeSeconds:a.timeSeconds??10});
        }catch(error){
          if(signal.aborted)throw signal.reason;
          let path='package';
          const id=error.message.split(' · ')[0];
          for(const section of ['instances','providers','models','constraints','objectives','reports']){
            const rows=a.package[section];
            const i=Array.isArray(rows)?rows.findIndex(e=>e?.id===id):-1;
            if(i>=0){path+='.'+section+'['+i+']';break}
          }
          throw problem('INVALID_EXTENSION',error.message,path,'Check model dependencies, input and output units, validity and budgets against of_catalog section extension.');
        }
      }
      case 'of_design':{
        const {captureJob}=await import('./report-input.mjs');
        signal.throwIfAborted();checkRevision(expected);
        const dependencies=[],keys=[],attachments=[];
        const sources=a.sources.map((s,i)=>{
          const path='sources['+i+']';
          if([s.request,s.dataset,s.job,s.capture].filter(Boolean).length!==1||s.allowHistorical!=null&&!s.job)
            throw problem('INVALID_ARGUMENT','Choose one request, job or dataset. Only a job accepts allowHistorical.',path);
          keys.push(s.request?runKey(source,s.request):null);
          if(s.request)return s;
          if(s.job){
            const {job:prior,current:valid}=typedSource(s.job,{allowHistorical:s.allowHistorical,path:path+'.job'});
            dependencies.push(prior);
            attachments[i]=captureJob(prior,valid);
            return s;
          }
          if(s.capture){
            if(!captures.has(s.capture))throw problem('MISSING_DATASET','This local attachment is unavailable.',path+'.capture','Reopen the source or supply a portable dataset.');
            attachments[i]=captures.get(s.capture);
            return s;
          }
          const {rows,quality,...schema}=s.dataset;
          attachments[i]={dataset:s.dataset};
          return {id:s.id,dataset:{...schema,count:rows.length}};
        });
        const definition={...a,sources};
        return begin('design',source,definition,job=>worker({type:'design',project:source,definition,attachments},
          job.controller.signal,data=>receive(job,data)),undefined,{keys,sources:dependencies});
      }
      case 'of_orbit_check':{
        const record=source.records.find(r=>'sat:'+r[0]===a.vehicle);
        if(!record)throw problem('INVALID_ARGUMENT','Unknown mission vehicle.','vehicle');
        const start=a.start??source.start,end=a.end??source.end,stepMs=Math.round((a.stepSeconds??60)*1000);
        if(start>=end||start<source.start||end>source.end||!Number.isSafeInteger(stepMs)||!Number.isSafeInteger(end-start))
          throw problem('INVALID_ARGUMENT','Choose an increasing UTC span within the scenario and a representable step.','start');
        const estimate={states:1+Math.ceil((end-start)/stepMs),stepMs,start,end};
        if(a.estimate)return estimate;
        return begin('orbitCheck',source,a,j=>worker({type:'orbitCheck',record,start,end,stepMs,args:a},
          j.controller.signal,data=>receive(j,data)),estimate);
      }
      case 'of_query':case 'of_validate':{
        const {job:owner,current:valid}=typedSource(a.job,a);
        const input={total:owner.total,table:{...owner.output.table,run:{...owner.output.table.run,job:owner.id,scenarioRevision:owner.revision,...(!valid&&{historical:true})}},
          ...(owner.type==='study'?{cases:owner.output.rows}:{chunks:owner.chunks})};
        const {queryPlan}=await import('./automation-query.mjs');
        signal.throwIfAborted();checkRevision(expected);
        const estimate=queryPlan(input,a);
        if(a.estimate)return estimate;
        return begin(name.slice(3),owner.project,a,job=>worker({type:'query',source:input,args:a,validate:name==='of_validate'},
          job.controller.signal,data=>receive(job,data)),estimate,{sources:[owner],revision:owner.revision});
      }
      case 'of_transform':{
        const prior=[];
        const sources=a.sources.map((s,i)=>{
          const {job,current:valid}=typedSource(s.job,{allowHistorical:s.allowHistorical,path:'sources['+i+'].job'});
          prior.push(job);
          const table={...job.output.table,id:s.id,run:{...job.output.table.run,scenarioRevision:job.revision,job:job.id,...(!valid&&{historical:true})}};
          return {table,total:job.total,...(job.type==='study'?{cases:job.output.rows}:{chunks:job.chunks})};
        });
        const {previewTables}=await import('./automation-reports.mjs');
        signal.throwIfAborted();checkRevision(expected);
        const schema=previewTables(sources,a.spec);
        if(a.mode==='preview')return schema;
        return begin('transform',source,a,job=>worker({type:'transform',sources,spec:a.spec},
          job.controller.signal,data=>receive(job,data)),undefined,{sources:prior});
      }
      case 'of_study':{
        if(a.mode!=='estimate'&&[...jobs.values()].some(j=>j.type==='study'&&j.project.id===source.id&&j.state==='running'))
          throw problem('BUSY','Study in progress.','mode','Inspect of_status or pause the running study.');
        if(a.transfer){
          if(a.checkpoint||a.mode!=='resume')throw problem('INVALID_ARGUMENT','Use transfer alone in resume mode.','transfer');
          a.checkpoint=JSON.parse(await transfers.text(a.transfer,'checkpoint',signal));
        }
        if(a.checkpoint&&a.mode!=='resume')throw Error('A checkpoint is only valid in resume mode.');
        const resume=a.mode==='resume';
        const saved=resume?a.checkpoint??await checkpoint(source,sessionStates):undefined;
        if(resume&&(!saved||saved.stale))throw Error('No matching checkpoint. Import the exact project and provide its exported checkpoint.');
        const plan=await invoke('plan',{recipe:a.recipe??saved?.recipe});
        if(a.mode==='estimate')return plan;
        checkRevision(expected);signal.throwIfAborted();
        if(a.checkpoint)await saveSession(source,a.checkpoint);
        checkRevision(expected);signal.throwIfAborted();
        if(a.pauseAfter&&a.keep===false)throw Error('Choose keep to pause at a checkpoint.');
        return begin('study',source,{recipe:plan.recipe,keep:a.keep!==false},async job=>{
          job.total=plan.count;job.completed=saved?.rows?.length??0;
          let added=0;
          const result=await runParameterStudy(source,plan.recipe,{sessionStates,resume,keep:a.keep!==false,signal:job.controller.signal,compute:job.compute,
            onProgress:p=>job.progress=p,onBatch:rows=>{
              added+=rows.length;job.completed+=rows.length;
              if(a.pauseAfter&&added>=a.pauseAfter&&job.completed<job.total)queueMicrotask(()=>pauseStudy(source.id));
            }});
          if(!result.paused&&!result.stopped){
            const {studyTable}=await import('./automation-reports.mjs');
            result.table=studyTable(result,registry(source).study(),{epoch:source.epoch,revision:job.revision});
          }
          return result;
        },plan.estimate,{total:plan.count,completed:saved?.rows?.length??0,progress:(saved?.rows?.length??0)/Math.max(1,plan.count)});
      }
      case 'of_render':{
        check('run');
        if(a.mode==='preview'){
          const owner=completed(a.job);
          if(owner.output.format!=='png'||!owner.artifact)throw problem('INVALID_ARGUMENT','Choose a finished PNG job.','job');
          if(owner.artifact.blob.size>2*1048576)throw problem('TRANSFER_SIZE','Image is larger than 2 MiB.','job','Use of_stream mode file for verified chunked transfer.');
          const bytes=new Uint8Array(await owner.artifact.blob.arrayBuffer());
          let raw='';
          for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
          return {mimeType:'image/png',base64:btoa(raw),width:owner.output.width,height:owner.output.height,revision:owner.revision,sha256:owner.artifact.sha256};
        }
        const {renderPlan,renderSources}=await import('./agent-camera.mjs');
        const args={...a,views:a.views?.map(v=>v.projection==='plot'&&v.job?withChart(v,completed(v.job).input.view?.chart):v)};
        const plots=renderSources(source,args,completed,current);
        const plan=renderPlan(source,args,plots);
        if(a.mode==='estimate')return plan;
        return begin('download',source,a,async job=>{
          const {artifact}=await worker({type:'render',args,project:source,plots},job.controller.signal,
            p=>{job.progress=p.progress;job.completed=Math.round(plan.frames*p.progress)});
          job.artifact=artifact;
          return {kind:'download',source:source.id,...plan,total:plan.frames,pages:plan.frames,
            revision:job.revision,bytes:artifact.blob.size,sha256:artifact.sha256};
        },plan,{total:plan.frames});
      }
      case 'of_stream':{
        check('run');
        if(a.mode!=='start'&&(a.figure||a.format||a.pageRows)||a.mode==='file'&&a.pauseAfter||a.figure&&a.format!=='svg')
          throw problem('INVALID_ARGUMENT','Specify the format and its settings only when starting an export. Figure settings require SVG.','mode');
        if(a.mode==='file'){
          const job=completed(a.job);
          if(job.type!=='download'||!job.artifact)throw problem('INVALID_ARGUMENT','Select a finished file export.','job');
          const {format,revision,total,pages,source:owner}=job.output;
          return {name:'results.'+format,revision,total,pages,source:owner,
            ...(job.output.figure&&{figure:job.output.figure}),
            ...transfers.downloadBlob(job.artifact,format==='jsonl'?'json':format,signal)};
        }
        const {downloadCursor,writeReport}=await import('./report-download.mjs');
        checkRevision(expected);signal.throwIfAborted();
        const prior=lookup(a.job);
        let cursor;
        if(a.mode==='resume'){
          if(prior.type!=='download'||prior.state!=='paused'||!prior.cursor)
            throw problem('NOT_READY','No resumable file for this job.','job','Use the latest paused export in this session.');
          cursor=prior.cursor;delete prior.cursor;
        }else{
          const owner=completed(a.job);
          if(!owner.output?.table)throw problem('NO_TABLE','Select a completed typed result.','job');
          if(a.format==='svg'){
            if(a.pageRows||a.pauseAfter)throw problem('INVALID_ARGUMENT','SVG uses the complete source. Omit pageRows and pauseAfter.','format');
            const saved=owner.input.view;
            const override=withChart(a.figure??{},saved?.chart,true);
            const view=override.chart?override:{...saved,...a.figure};
            if(!override.chart)delete view.chart;
            const {captureJob}=await import('./report-input.mjs');
            const source=captureJob(owner,current(owner));
            return begin('download',owner.project,a,async job=>{
              const {artifact,pages,metadata}=await worker({type:'figure',source,view},job.controller.signal,
                p=>{job.progress=p.progress;job.completed=Math.floor(owner.total*job.progress)});
              job.artifact=artifact;
              return {kind:'download',source:owner.id,format:'svg',total:owner.total,pages,figure:metadata,
                revision:owner.revision,bytes:artifact.blob.size,sha256:artifact.sha256};
            },{rows:owner.total,passes:view.chart?1:2},{sources:[owner],revision:owner.revision,total:owner.total});
          }
          cursor=downloadCursor(owner,a.format??'csv',a.pageRows??512,describe(owner));
        }
        const {owner}=cursor;
        return begin('download',owner.project,a,job=>writeReport(job,cursor,results),
          {pageRows:cursor.pageRows,rows:owner.total,storage:'Immutable file in this browser'},
          {sources:[owner],revision:owner.revision,total:owner.total,completed:cursor.next,progress:cursor.next/Math.max(1,owner.total)});
      }
      case 'of_job':{
        const job=lookup(a.job);
        if(a.action==='forget'){
          if(job.state==='running')throw Error('Cancel or pause this job before forgetting it.');
          jobs.delete(a.job);live?.refresh?.(owner=>owner!==job);return {forgotten:a.job};
        }
        if(job.state==='paused'&&job.cursor&&a.action==='cancel'){delete job.cursor;job.state='cancelled'}
        if(job.state==='running'){
          if(a.action==='cancel')job.controller.abort();
          if(a.action==='pause'){
            if(job.pauseExport){job.pauseExport();return describe(job)}
            if(job.type==='download')throw problem('INVALID_ARGUMENT','Only CSV and JSONL exports can pause. Cancel a running SVG with of_job.','action');
            if(job.pauseTrade){job.pauseTrade();return describe(job)}
            if(job.type!=='study'||!job.input.keep)throw Error('Only studies with checkpoints can pause.');
            if(!studyRunning(job.project.id))throw Error('Still preparing study. Retry pause after startup.');
            pauseStudy(job.project.id);
          }
        }
        return describe(job);
      }
      case 'of_results':{
        const job=lookup(a.job);
        if(a.partial&&job.state==='running'&&job.chunks.length){
          const chunks=job.chunks.slice(),last=chunks.at(-1);
          const view={...job,chunks,total:last.offset+last.count};
          return {...await results(view,a),partial:true};
        }
        return results(completed(a.job),a);
      }
      case 'of_promote':{
        check('run');checkRevision(a.revision);
        const job=completed(a.job);
        if(job.type!=='study'||!current(job))throw Error('Choose a study on this revision before promoting a case.');
        const row=job.output.rows.find(r=>r.index===a.index);
        if(!row||row.partial)throw Error('Select an evaluated case without missing outputs.');
        const {project:next,...diff}=await invoke('promote',{recipe:job.output.recipe,index:a.index,parameters:row.parameters});
        checkRevision(expected);
        return {...diff,case:row,...(a.mode==='commit'?{scenario:await publish(next,expected,signal)}:{})};
      }
      case 'of_export':{
        if(a.kind==='properties'){
          if(!a.private)throw problem('INVALID_ARGUMENT','Properties include private settings.','private','Set private to true only for an authorized export.');
          if(a.job)throw problem('INVALID_ARGUMENT','Properties use the current revision. Remove job.','job');
          if(a.offset||a.revision!==undefined)checkRevision(a.revision);
          const metadata={revision:expected,scenario:details(source),private:true,selection:a.selection??{},
            offset:a.offset??0,preset:a.preset??{}};
          const {artifact,...info}=await invoke('exportTable',{metadata,pageSize:a.count??50,chunked:a.chunked});
          return {...info,...(artifact?transfers.downloadBlob(artifact,'properties',signal):{})};
        }
        if(a.selection||a.revision!==undefined)throw problem('INVALID_ARGUMENT','Use properties for a selection or revision.','kind');
        if(a.preset&&a.kind!=='table')throw problem('INVALID_ARGUMENT','Use table or properties to apply a preset.','kind');
        if(a.kind==='table'){
          check('run');
          const job=completed(a.job),offset=a.offset??0,end=Math.min(job.total,offset+(a.count??50));
          if(offset>job.total)throw problem('INVALID_ARGUMENT','Offset exceeds job row count.','offset');
          const metadata={job:job.id,type:job.type,revision:job.revision,scenario:details(job.project),inputs:job.input,
            compute:job.compute,run:job.output.table?.run,offset,next:end<job.total?end:null,total:job.total,preset:a.preset??{}};
          const {rows,...summary}=job.output;
          const result=await worker({type:'exportTable',summary,metadata,
            cases:job.type==='study'?rows.slice(offset,end):undefined,
            chunks:job.chunks.filter(p=>p.offset+p.count>offset&&p.offset<end),end,chunked:a.chunked},signal);
          const {artifact,...info}=result;
          return {...info,...(artifact?transfers.downloadBlob(artifact,'table',signal):{}),...metadata};
        }
        const file=async(name,text,extra={})=>{
          if(!a.chunked)return {name,text,...extra};
          const {inputs,...metadata}=extra;
          return {name,...await transfers.download(text,a.kind,signal),...metadata};
        };
        if(a.kind==='audit')return file('audit.json',JSON.stringify(audit));
        if(a.kind==='project'){
          if(a.job)check('run');
          const origin=a.job?lookup(a.job):null;
          return file('mission.json',exportScenario(origin?.project??source,{includePrivate:a.private===true}),{private:a.private===true,revision:origin?.revision??expected});
        }
        check('run');
        if(a.kind==='checkpoint'){
          const saved=await checkpoint(source,sessionStates);
          if(!saved||saved.stale)throw Error('No checkpoint for this mission.');
          return file('study-checkpoint.json',JSON.stringify(saved));
        }
        const job=completed(a.job),record=await results(job,a);
        const meta={offset:record.offset,next:record.next,total:record.total,revision:job.revision};
        if(a.kind==='json')return file('results.json',JSON.stringify(record),meta);
        const {resultCsv}=await import('./report-download.mjs');
        if(job.type!=='study'&&!record.summary.keys&&!record.summary.columns&&!job.keys){
          const keys=new Set();
          for(const part of job.chunks){
            signal.throwIfAborted();
            const data=JSON.parse(await part.blob.text());
            for(const row of data.rows??data)for(const key of Object.keys(row))keys.add(key);
          }
          job.keys=[...keys];
        }
        return file('results.csv',resultCsv(record,job.type==='study'||record.summary.columns?undefined:job.keys),{...meta,inputs:job.input,scenario:details(job.project)});
      }
    }
    throw problem('UNKNOWN_TOOL','Unsupported operation.');
  }
  async function call(name,args={},options={}){
    // Persist compact receipts only. Never persist the payload, a permission
    // token, an exported file, or an arbitrary job result in the retry log.
    if(options.requestKey===undefined)return invokeTool(name,args,options);
    const key=options.requestKey;
    try{
      check('read');
      const tool=definition(name);
      checkArguments(tool,args);check(tool.scope);
      if(typeof key!=='string'||!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw problem('INVALID_ARGUMENT','Invalid request key.');
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([name,args])));
      const hash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
      check('read');
      const old=receipts.get(key)??inFlight.get(key);
      if(old){
        if(old.grants?.some(grant=>!scopes.has(grant)))throw problem('DENIED','Prior request used a different grant set.','requestKey','Ask the operator to review the saved workspace.');
        if(old.hash!==hash)throw problem('KEY_CONFLICT','Request key already used for different inputs.','requestKey','Use a unique key for each distinct operation.');
        if(old.promise)return structuredClone(await old.promise);
        throw problem('ALREADY_APPLIED','This operation already succeeded at revision '+old.revision+'.','requestKey',
          old.job&&scopes.has('run')?'Inspect job '+old.job+' via of_job.':'Inspect of_status and the current scenario. Do not repeat the edit.');
      }
      const promise=invokeTool(name,args,{...options,receipt:{key,hash,grants:[...scopes]}});
      inFlight.set(key,{hash,promise});
      try{return await promise}finally{inFlight.delete(key)}
    }catch(e){return {version:1,ok:false,revision,error:failure(e)}}
  }
  async function invokeTool(name,args,options){
    let locked=false,started;
    const readRevision=revision;
    const signal=options.signal?AbortSignal.any([lifetime.signal,options.signal]):lifetime.signal;
    try{
      check('read');
      const tool=definition(name);checkArguments(tool,args);check(tool.scope);
      if(paused&&name!=='of_status'&&!(name==='of_job'&&args.action!=='forget')&&
        !(name==='of_workflow'&&['status','list','pause','checkpoint','cancel'].includes(args.mode)))
        throw problem('PAUSED','Operator paused the session.','','Wait for the operator to resume.');
      signal.throwIfAborted();
      const scienceEdit=name==='of_custom'&&['define','retain','capture','style','remove','reclaim','link','detach','purge','batch','patch','decode','controllerApply'].includes(args.mode);
      const edit=scienceEdit||artifactEdit(name,args)||name==='of_engineering'&&args.mode==='promote'||name==='of_reports'&&!['list','read'].includes(args.action)||name==='of_satellites'&&args.mode==='commit'||name==='of_compute'&&['configure','reset'].includes(args.mode)||tool.scope==='write'||name==='of_schedule'&&!['estimate','run','list'].includes(args.mode)||name==='of_commands'&&args.mode!=='inspect'||name==='of_study'&&args.mode!=='estimate';
      if(edit){
        if(busy)throw problem('BUSY','Another transaction is pending.','','Retry after it finishes and refresh of_status.');
        busy=locked=true;
      }
      const data=await execute(name,structuredClone(args),signal,options.onProgress,job=>{started=job});
      if(options.receipt)receipts.set(options.receipt.key,{...options.receipt,revision,job:jobs.has(data?.id)?data.id:undefined});
      signal.throwIfAborted();
      // Polling shouldn't advance its own cursor or evict actual operator edits.
      if(name!=='of_live')log(name,true,undefined,data?.job?.id??(jobs.has(data?.id)?data.id:undefined),locked?revision:readRevision);
      return {version:1,ok:true,revision:locked?revision:readRevision,data};
    }catch(e){
      // A cancellation between allocation and delivery must not orphan work.
      // Once returned, the job belongs to the session, independent of this call.
      if(started?.state==='running')started.controller.abort();
      const error=failure(e);
      if(!closed)log(name,false,error.code);
      return {version:1,ok:false,revision,error};
    }finally{if(locked)busy=false}
  }
  function close(){
    if(closed)return;
    closed=true;unsubscribe?.();lifetime.abort();flows?.close();artifacts.close();transfers.close();
    for(const job of jobs.values())if(job.state==='running')job.controller.abort();
    jobs.clear();sessionStates.clear();back.length=0;forward.length=0;
  }
  // Only the owning tab can hand a dataset to another local Studio window.
  async function capture(id){
    check('read');check('run');check('export');
    const {captureJob}=await import('./report-input.mjs');
    const job=completed(id);
    return captureJob(job,current(job));
  }
  function tables(){
    check('read');check('run');check('export');
    return [...jobs.values()].reverse().filter(j=>j.state==='complete'&&j.output?.table).map(j=>({
      id:j.id,rows:j.total,mission:j.project.name,current:current(j),label:j.output.selected??j.input.request?.id??j.output.table.name??j.type
    }));
  }
  function reportProject(id){
    check('read');check('run');check('export');
    return structuredClone(completed(id).project);
  }
  return {call,close,capture,tables,reportProject,grants:[...scopes],
    uploadScience(file,signal){
      check('read');
      if(paused)throw problem('PAUSED','Operator paused the session.');
      return transfers.uploadScience(file,signal);
    },
    download:(descriptor,signal)=>transfers.verifiedDownload(descriptor,signal?AbortSignal.any([lifetime.signal,signal]):lifetime.signal),
    snapshot:()=>{check('read');return structuredClone(project)},audit:()=>structuredClone(audit),
    inspectLocal:(includeRecovery=true)=>{check('read');return {revision,paused,name:project.name,jobs:[...jobs.values()].map(describe),
      ...(includeRecovery&&{retries:structuredClone([...receipts.values()]),workflows:flows?.snapshot()??workflows}),workflowStatus:flows?.list()??[]}},
    checkpointLocal:()=>{check('read');return checkpoint(project,sessionStates)},
    restoreLocal:saved=>{check('run');return saveSession(project,saved)},
    applyLocal:(next,expected)=>{
      if(busy)throw problem('BUSY','Another transaction is pending.');
      const result=publish(next,expected,lifetime.signal);
      if(live)return result.then(value=>{log('operator.merge',true);return value});
      log('operator.merge',true);
      return result;
    },
    setPaused:value=>{check('read');paused=!!value;if(paused)flows?.pause()},
  };
}
