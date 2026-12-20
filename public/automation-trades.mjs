// Shared by discovery, the local browser session and a dedicated worker.
// All solver imports are lazy. A stdio client never opens a solver or storage.
const text=description=>({type:'string',minLength:1,description});
const integer=(minimum,description)=>({type:'integer',minimum,description});
const choice=(...values)=>({type:'string',enum:values});
const list=items=>({type:'array',items});
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const utc={type:'integer',description:'UTC Unix milliseconds'};
const value={type:'number'};
const satId=text('Raw spacecraft ID in the delivery problem, without the sat: prefix.');
const station=text('Raw station ID, without the point: prefix.');
const windowFields={station,start:utc,end:utc};
const policies=['deadline','priority','smallest','density'];
const deliveryExample={start:0,end:8000,delivery:{stations:['east'],exposureS:1,deadlineS:7,rateMbps:8,slewS:0,settleS:0},
  requests:[['a',3,1],['b',3,7],['c',1,4]].map(([satId,imageMB,priority])=>({id:satId,satId,release:0,latest:0,imageMB,priority})),
  contacts:[['a',1000,5000],['b',1000,6000],['c',2000,3000]].map(([satId,start,end])=>({satId,start,end,station:'east'}))};
const sweepExample={method:'grid',dimensions:[{parameter:'perPlane',values:[3,6]},{parameter:'requiredCount',values:[1,2]}],
  constellation:{planes:2,perPlane:3,phase:30,altitudeKm:550,inclination:53,propagator:'two-body'}};
const checkpointType='orbital-field/coverage-sweep/1';

export function tradesTool(){
  return {name:'of_trades',scope:'run',description:'[run] Coverage shell studies and delivery planning. Use mode catalog for controls, examples and tables. Estimate or run a sweep on a coverage: ID. Dispatch on a delivery coverage ID, a sweep job and case index, or an explicit problem. Inspect of_results for the primary table. Use mode table to open additional tables. Pause a sweep with of_job, then resume with mode sweep and job, or export a private checkpoint and re-upload it as kind checkpoint.',
    inputSchema:structuredClone(object({
      mode:choice('catalog','estimate','sweep','dispatch','table','checkpoint'),
      id:text('Coverage definition, including coverage: prefix.'),
      job:text('Owning job. Use with table, checkpoint, sweep resume or dispatch replay.'),
      index:integer(0,'Original zero-based sweep case, independent of ranking.'),
      table:text('One of the table IDs in the owner’s of_results summary.'),
      transfer:text('Finished private checkpoint upload. Supply with mode sweep.'),
      pauseAfter:integer(1,'Pause after this many additional cases, unless complete.'),
      sweep:object({method:choice('grid','latin','monte-carlo'),seed:{type:'integer'},samples:integer(1,'Stochastic case count'),
        dimensions:list(object({parameter:text('Parameter ID'),values:list({}),min:value,max:value},['parameter'])),
        parameter:text('Single sweep parameter'),values:list({}),constellation:object({
          planes:{type:'integer'},perPlane:{type:'integer'},phase:value,altitudeKm:value,inclination:value,propagator:{type:'string'}}),
        objectives:list(object({metric:text('Objective ID'),direction:choice('min','max')},['metric','direction'])),
        constraints:list(object({metric:text('Metric ID'),relation:choice('lte','gte'),threshold:value},['metric','relation','threshold']))}),
      problem:object({start:utc,end:utc,delivery:{type:'object',description:'Native station and resource settings. See mode catalog.'},
        requests:list(object({id:text('Observation ID'),assetId:{type:'string'},satId,release:utc,latest:utc,imageMB:value,
          exposureS:value,priority:value,locations:list(integer(0,'Index into weights'))},['satId','release','latest'])),
        contacts:list(object({...windowFields,satId,rateMbps:value,delayS:value},['station','satId','start','end'])),
        weights:list(value)},['start','end','delivery','requests','contacts']),
      reservations:list(object(windowFields,['station','start','end'])),
      replaceReservations:{type:'boolean',description:'Replace configured station blackouts rather than adding reservations.'},
      priorities:list(object({satId,priority:{type:'number',minimum:0}},['satId','priority'])),
      policies:{...list(choice(...policies)),minItems:1},
      exact:{type:'boolean',description:'Enumerate eligible subsets for the supported single-station reference. Cost grows as 2^N.'}
    },['mode']))};
}

const fail=(ok,msg,path='')=>{
  if(!ok)throw Object.assign(Error(msg),{code:'INVALID_TRADE',path,hint:'Use of_trades mode catalog for the supported fields and examples.'});
};
function fields(input,...allowed){
  for(const key of Object.keys(input))fail(key==='mode'||allowed.includes(key),'Remove '+key+' for '+input.mode+'.',key);
}
function stable(v){
  return JSON.stringify(v,(key,x)=>x&&Object.getPrototypeOf(x)===Object.prototype?
    Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
}
async function digest(value){
  const {localSha256}=await import('./local-sha256.mjs');
  return localSha256(new TextEncoder().encode(stable(value)));
}
async function catalog(project,id){
  const [{PARAMETERS,DISCRETE,tradeMetrics},{deliveryControls},{dispatchPolicies}]=await Promise.all([
    import('./definitions.mjs'),import('./delivery.mjs'),import('./dispatch-order.mjs')]);
  const definitions=project.coverageDefinitions??[];
  const found=definitions.find(d=>'coverage:'+d.id===id);
  if(id)fail(found,'Select an existing coverage: definition.','id');
  return {definitions:definitions.filter(d=>!id||d===found).map(d=>({id:'coverage:'+d.id,name:d.name,
      delivery:!!d.settings.delivery,stations:d.settings.delivery?.stations,sweep:d.sweep,metrics:tradeMetrics(d.figures)})),
    parameters:Object.entries(PARAMETERS).map(([id,name])=>({id,name,integer:DISCRETE.includes(id)})),
    methods:['grid','latin','monte-carlo'],metrics:tradeMetrics(found?.figures??[]),policies:dispatchPolicies,
    resources:deliveryControls({}).map(({key,...rest})=>({key:key.slice(9),...rest})),
    examples:[{mode:'sweep',id:id??'coverage:'+(definitions[0]?.id??'access'),sweep:sweepExample},
      {mode:'dispatch',problem:deliveryExample,exact:true}],
    reference:'Exhaustive subset search applies only to frozen exposures, one request per spacecraft and one receiver with contiguous eligible windows. Inspect reference.reason for unsupported inputs. Run first with exact:false to see the case count.',
    tables:{sweep:['cases','figures','sensitivity'],dispatch:['policies','tasks','bookings','conflicts','terminals','fleet','contacts','reservations','reference']}};
}

function coverageSnapshot(project,id,override,defs){
  const d=project.coverageDefinitions?.find(x=>'coverage:'+x.id===id);
  fail(d,'Choose a coverage definition by its coverage: ID.','id');
  const definition=defs.coverageDefinition(override?{...d,sweep:override}:d);
  const input=defs.coverageInputs(project,definition);
  return {definition,input,epoch:project.epoch??project.start};
}
function validateProblem(problem){
  const {start,end,delivery,requests,contacts,weights}=problem;
  fail(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&end>start,'Choose increasing UTC milliseconds.','problem.start');
  fail(delivery?.stations?.length&&Array.isArray(requests)&&Array.isArray(contacts),'Provide receivers, requests and contact windows.','problem');
  if(weights)fail(weights.every(x=>Number.isFinite(x)&&x>=0),'Weights must be finite and nonnegative.','problem.weights');
  for(const [index,r] of requests.entries()){
    const path='problem.requests['+index+']';
    fail(r.satId&&Number.isSafeInteger(r.release)&&Number.isSafeInteger(r.latest)&&r.latest>=r.release,'Invalid request time window.',path);
    fail(!r.locations||r.locations.every(i=>weights&&i>=0&&i<weights.length),'Map each location to a supplied weight.',path+'.locations');
  }
  for(const [index,c] of contacts.entries())fail(c.satId&&delivery.stations.includes(c.station)&&Number.isSafeInteger(c.start)&&
    Number.isSafeInteger(c.end)&&c.end>c.start&&(c.rateMbps==null||c.rateMbps>0)&&(c.delayS==null||c.delayS>=0),
    'Invalid station, contact window, delay or rate.','problem.contacts['+index+']');
}
function compareOptions(a,problem){
  const list=a.policies??policies;
  fail(list.length&&new Set(list).size===list.length&&list.every(p=>policies.includes(p)),'Choose distinct supported dispatch policies.','policies');
  const fleet=new Set([...problem.requests,...problem.contacts].map(r=>r.satId));
  for(const p of a.priorities??[])fail(fleet.has(p.satId),'Unknown active spacecraft '+p.satId+'. Use the raw ID in the contact or request list.','priorities');
  return {policies:list,priorities:a.priorities,exact:a.exact??false};
}
function reserved(problem,a,normalize){
  const blackouts=[...(a.replaceReservations?[]:problem.delivery.blackouts??[]),...(a.reservations??[])];
  return {...problem,delivery:normalize({...problem.delivery,blackouts})};
}

const col=(id,name,unit='1')=>({id,name:name??id,type:'number',unit:unit||'1'});
const txt=(id,name)=>({id,name:name??id,type:'text'});
const flag=(id,name)=>({id,name:name??id,type:'boolean'});
const time=(id,name)=>({id,name:name??id,type:'time',unit:'ms'});
const bytes=(id,name)=>col(id,name,'B');
const seconds=(id,name)=>col(id,name,'s');
const windows=[time('start','Start UTC'),time('end','Stop UTC')];
function tablesFor(emit){
  const tables=[];
  function open(id,columns){
    const meta={id,columns,total:0};
    tables.push(meta);
    let rows=[];
    function flush(){
      if(!rows.length)return;
      const blob=new Blob([JSON.stringify(rows)],{type:'application/json'});
      emit({table:id,chunk:{offset:meta.total,count:rows.length,blob}});
      meta.total+=rows.length;rows=[];
    }
    function write(source){
      const row={};
      for(const c of columns)row[c.id]=source[c.id]??null;
      rows.push(row);
      if(rows.length>=512)flush();
    }
    return {write,flush};
  }
  return {tables,open};
}

function sweepTables(def,rows,sensitivity,defs,emit){
  const {tables,open}=tablesFor(emit);
  const dimensions=(def.sweep.dimensions??[def.sweep]).map(x=>x.parameter);
  const parameters=dimensions.map(id=>id==='propagator'?txt(id,'Gravity model'):col(id,defs.PARAMETERS[id],
    id==='fleetSize'?'1':defs.PARAMETERS[id].split(' · ')[1]));
  const index=col('index','Case index');
  const cases=open('cases',[index,col('rank'),col('front','Pareto front'),flag('pareto'),flag('feasible'),flag('partial'),
    txt('reasons'),...parameters,col('spacecraft'),col('cells'),col('meanCoveragePct','Mean coverage','%'),
    seconds('longestGapS','Worst gap'),seconds('meanEclipseS','Mean eclipse'),txt('basis','Coverage basis'),
    ...def.figures.flatMap(f=>[col('figure_'+f.id,f.name,f.unit),col('validPct_'+f.id,f.name+' valid','%'),
      col('satisfiedPct_'+f.id,f.name+' meeting threshold','%')])]);
  const figures=open('figures',[index,txt('id'),txt('name'),txt('metric'),txt('statistic'),txt('unit'),col('value'),
    col('validPct','Valid','%'),col('satisfiedPct','Satisfied','%')]);
  for(const row of rows){
    const values={...row,...row.parameters,reasons:row.reasons.join(' · ')};
    for(const {figure:f,value,validPct,satisfiedPct} of row.figures){
      figures.write({index:row.index,...f,value,validPct,satisfiedPct});
      values['figure_'+f.id]=value;values['validPct_'+f.id]=validPct;values['satisfiedPct_'+f.id]=satisfiedPct;
    }
    cases.write(values);
  }
  cases.flush();figures.flush();
  const bins=open('sensitivity',[txt('parameter'),txt('lo'),txt('hi'),col('count'),col('mean'),col('min'),col('max'),col('effect')]);
  for(const {parameter,effect,bins:levels} of sensitivity)
    for(const level of levels)bins.write({parameter,effect,...level,lo:String(level.lo),hi:String(level.hi)});
  bins.flush();
  return tables;
}

function dispatchTables(report,problem,emit){
  const {tables,open}=tablesFor(emit);
  const policy=txt('policy'),id=txt('id','Task ID'),craft=txt('satId','Spacecraft'),receiver=txt('station','Receiver');
  const backlog=bytes('backlogBytes','Remaining collected data');
  const summaries=open('policies',[policy,col('requests'),col('images'),col('delivered'),col('skipped'),col('incomplete'),
    col('value','Delivered priority'),col('deliveredPct','Delivered area','%'),bytes('collectedBytes'),bytes('receivedBytes'),backlog,
    col('referenceValue','Optimum priority'),col('priorityGap','Priority shortfall'),col('referenceOnly','Selected only by reference')]);
  const tasks=open('tasks',[policy,id,craft,txt('assetId'),col('priority'),time('release'),time('latest'),...windows,
    time('deadline'),time('arrival'),bytes('bytes','Image size'),bytes('received','Received'),backlog,txt('status'),txt('reason'),
    bytes('freeBytesAtCapture'),col('chargeAfterWh','Charge','Wh'),col('conflicts'),flag('optimal'),flag('missedOptimal')]);
  const bookings=open('bookings',[policy,id,craft,receiver,...windows,time('receiveStart'),time('receiveEnd'),
    seconds('delayS'),bytes('bytes'),col('rateMbps','Rate','Mbit/s'),col('chargeWh','Remaining energy','Wh')]);
  const conflicts=open('conflicts',[policy,id,craft,txt('blockingId'),txt('blockingSatId'),receiver,...windows]);
  const terminals=open('terminals',[policy,receiver,seconds('availableS'),seconds('usedS'),seconds('idleS'),
    col('peakMbps','Peak rate','Mbit/s'),bytes('receivedBytes'),bytes('upperBytes')]);
  const fleet=open('fleet',[policy,craft,bytes('minFreeBytes'),col('finalWh','End charge','Wh'),col('reserveWh','Reserve','Wh')]);
  const contacts=open('contacts',[craft,receiver,...windows,col('rateMbps','Rate','Mbit/s'),seconds('delayS')]);
  const reservations=open('reservations',[receiver,...windows,seconds('durationS')]);
  const reference=open('reference',[id,craft,receiver,...windows,seconds('durationS')]);
  const optimum=report.reference.optimum;
  const selected=optimum?new Set(optimum.ids):null;
  for(const run of report.runs){
    const {policy}=run;
    let collectedBytes=0,skipped=0,incomplete=0,referenceOnly=0;
    for(const t of run.tasks){
      const optimal=selected?.has(t.id)??null,missedOptimal=optimal==null?null:optimal&&t.arrival==null;
      if(t.start!=null)collectedBytes+=t.bytes;else skipped++;
      if(t.status==='Incomplete')incomplete++;
      if(missedOptimal)referenceOnly++;
      tasks.write({policy,...t,id:String(t.id),assetId:t.assetId==null?null:String(t.assetId),
        backlogBytes:t.start==null?0:t.bytes-t.received,conflicts:t.conflicts.length,optimal,missedOptimal});
      for(const b of t.transfers){
        const delay=b.delayMs??0;
        bookings.write({policy,id:String(t.id),satId:t.satId,...b,delayS:delay/1000,receiveStart:b.start+delay,receiveEnd:b.end+delay});
      }
      for(const c of t.conflicts)conflicts.write({policy,id:String(t.id),satId:t.satId,blockingId:String(c.id),blockingSatId:c.satId,
        station:c.station,start:c.start,end:c.end});
    }
    summaries.write({...run,requests:run.tasks.length,skipped,incomplete,collectedBytes,receivedBytes:run.received,
      backlogBytes:collectedBytes-run.received,referenceValue:optimum?.value,priorityGap:optimum?optimum.value-run.value:null,
      referenceOnly:optimum?referenceOnly:null});
    for(const t of run.terminals)terminals.write({policy,...t,availableS:t.availableMs/1000,usedS:t.usedMs/1000,idleS:t.idleMs/1000});
    for(const vehicle of run.fleet)fleet.write({policy,...vehicle});
  }
  for(const c of problem.contacts)contacts.write({...c,rateMbps:c.rateMbps??problem.delivery.rateMbps,delayS:c.delayS??0});
  for(const b of problem.delivery.blackouts)reservations.write({...b,durationS:(b.end-b.start)/1000});
  for(const s of optimum?.segments??[])reference.write({...s,id:String(s.id),station:optimum.station,durationS:(s.end-s.start)/1000});
  for(const writer of [summaries,tasks,bookings,conflicts,terminals,fleet,contacts,reservations,reference])writer.flush();
  return tables;
}

// A sweep retains per-case figures, never per-case ephemerides or coverage grids.
// The same case generator also reconstructs an individual dispatch problem.
export async function computeTrade({project,request:a,prior=[],compute},library,emit,pause=()=>false){
  const [defs,trades,{streamCoverage},{deliveryProblem,compareDeliveryPolicies},{normalizeDelivery,deliveryControls}]=await Promise.all([
    import('./definitions.mjs'),import('./trades.mjs'),import('./coverage-stream.mjs'),
    import('./delivery-planning.mjs'),import('./delivery.mjs')]);
  const snapshot=a.problem?null:coverageSnapshot(project,a.id,a.sweep,defs);
  const {definition,input}=snapshot??{};
  const inputSha256=await digest(snapshot??a.problem);
  let runtime,execution={engine:'JavaScript',workers:1},last=-Infinity;
  const progress=(progress,stage,flush=false)=>{
    const now=performance.now();
    if(flush||now-last>100){last=now;emit({progress,stage});}
  };
  async function solve(options,onProgress){
    if(options.grid&&compute&&!runtime){
      const {runtimeFor}=await import('./compute-engine.mjs');
      runtime=await runtimeFor({...compute,workers:1,parallel:'never'});
    }
    return streamCoverage(options,library,{onProgress,runtime,preview:false,store:compute?undefined:null});
  }
  async function result(meta,tables){
    if(runtime){
      const {executionLabel}=await import('./compute-engine.mjs');
      execution={...runtime.stats,engine:executionLabel(runtime.stats),policy:runtime.settings};
    }
    const {job,mode,pauseAfter,transfer,problem,...controls}=a;
    if(mode==='sweep'||controls.index!=null)controls.sweep=definition.sweep;
    const revision=await digest({version:checkpointType,inputSha256,mode,controls,compute});
    const run={domain:mode==='sweep'?'coverage-sweep':'delivery-dispatch',revision,inputSha256,controls,
      source:a.id??'explicit',epoch:snapshot?.epoch??a.problem.start,start:input?.start??a.problem.start,
      end:input?.end??a.problem.end,definition,execution,...meta};
    return {run,tables};
  }
  try{
    if(a.mode==='sweep'){
      fail(definition.sweep,'Configure sweep controls or select a definition with a sweep.','sweep');
      const cases=trades.tradeCases(project,definition,library,{lazy:true});
      const rows=prior.slice();
      fail(prior.length<cases.length,'The checkpoint has no remaining cases.','transfer');
      for(let i=0;i<prior.length;i++){
        const row=prior[i];
        fail(row?.index===i&&stable(row.parameters)===stable(cases[i].parameters)&&
          row.figures?.length===definition.figures.length&&row.figures.every((f,j)=>f.figure?.id===definition.figures[j].id),
          'Checkpoint case '+i+' differs from the reconstructed design.','transfer');
      }
      for(let i=prior.length;i<cases.length;i++){
        const entry=cases[i];
        const stage='Coverage case '+(i+1)+' of '+cases.length;
        const coverage=await solve(entry.inputs,f=>progress((i+f)/cases.length,stage));
        const summary=trades.tradeSummary(entry,coverage);
        rows.push(summary);
        emit({summary,stage,progress:rows.length/cases.length});
        if(rows.length<cases.length){
          if(globalThis.scheduler?.yield)await scheduler.yield();
          else await new Promise(resolve=>setTimeout(resolve,0));
          if(pause()||rows.length-prior.length===a.pauseAfter)return {paused:true};
        }
      }
      progress(1,'Ranking coverage cases',true);
      const ranked=trades.rankTrade(definition,rows),metric=definition.sweep.objectives?.[0]?.metric??'meanCoveragePct';
      const sensitivity=trades.tradeSensitivity(definition,ranked,metric);
      return await result({metric,statistics:trades.tradeStatistics(ranked,metric),resumedCases:prior.length,
        experiment:trades.coverageExperiment(definition.sweep)},sweepTables(definition,ranked,sensitivity,defs,emit));
    }
    let raw=a.problem,entry;
    if(!raw){
      if(a.index!=null){
        const cases=trades.tradeCases(project,definition,library,{lazy:true});
        entry=cases[a.index];fail(entry,'Select an original zero-based case index.','index');
      }
      const options=entry?.inputs??input;
      fail(options.delivery,'Enable delivery and choose a ground station for this coverage definition.','id');
      raw=deliveryProblem(await solve(options,f=>progress(.6*f,'Rebuilding imaging and service windows')));
    }else{
      validateProblem(raw);
      const allowed=new Set(['stations','policy','priorities','blackouts',...deliveryControls({}).map(x=>x.key.slice(9))]);
      for(const key of Object.keys(raw.delivery))fail(allowed.has(key),'Unknown direct dispatch setting '+key+'. Provide contact rates explicitly.','problem.delivery.'+key);
    }
    const problem=reserved(raw,a,normalizeDelivery),options=compareOptions(a,problem);
    const report=compareDeliveryPolicies(problem,{...options,onProgress:({progress:f,message})=>{
      const fraction=options.exact?(message.startsWith('Exact reference') ? .5+f/2 : f/2):f;
      progress(a.problem?fraction:.6+.4*fraction,message);
    }});
    const {optimum,...reference}=report.reference;
    if(optimum)reference.optimum={station:optimum.station,delivered:optimum.delivered,value:optimum.value};
    return await result({parameters:entry?.parameters,delivery:report.delivery,policies:options.policies,exact:options.exact,
      bounds:report.bounds,reference,basis:report.basis,requests:problem.requests.length,contacts:problem.contacts.length},
      dispatchTables(report,problem,emit));
  }finally{runtime?.close();}
}

if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope&&self.location.href===import.meta.url){
  let paused=false;
  self.onmessage=async({data})=>{
    if(data.control==='pause'){paused=true;return;}
    try{
      const library=await import('/assets/satellite.mjs');
      const result=await computeTrade(data,library,packet=>self.postMessage(packet),()=>paused);
      self.postMessage({result});
    }catch(error){
      self.postMessage({error:{code:error.code,message:error.message,path:error.path,hint:error.hint}});
    }
  };
}

function selectTable(job,owner){
  job.controller.signal.throwIfAborted();
  const {pages,run,tables}=owner.trades;
  const id=job.input.table??tables[0].id,meta=tables.find(t=>t.id===id);
  fail(meta,'Choose a table listed by of_results for the original study.','table');
  job.chunks=pages.get(id)?.chunks??[];
  return {kind:run.domain,total:meta.total,keys:meta.columns.map(c=>c.id),selected:id,
    tables:tables.map(({id,total})=>({id,total})),run,
    table:{columns:meta.columns,revision:run.revision+':'+id,run,epoch:run.epoch}};
}

async function runWorker(job){
  const {signal}=job.controller;
  let worker,paused=false;
  if(job.tradeCheckpoint)job.pauseTrade=()=>{
    paused=true;job.stage='Pausing after the current case';
    worker?.postMessage({control:'pause'});
  };
  const pages=new Map();
  try{
    const {budgetWorker}=await import('./compute-settings.mjs');
    signal.throwIfAborted();
    worker=budgetWorker('/automation-trades.mjs','Coverage and delivery studies',{
      control:data=>data.control==='pause',final:data=>!!(data.result||data.error)});
    const result=await new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      worker.onmessageerror=()=>reject(Error('Failed to read coverage study output.'));
      worker.onerror=event=>{event.preventDefault();reject(Error(event.message||'Study worker failed.'));};
      worker.onmessage=({data})=>{
        if(data.error)return reject(Object.assign(Error(data.error.message),data.error));
        if(data.result)return resolve(data.result);
        if(data.progress!=null)job.progress=data.progress;
        if(data.stage&&!paused)job.stage=data.stage;
        if(data.summary){
          job.tradeCheckpoint.rows.push(data.summary);
          job.completed=job.tradeCheckpoint.rows.length;
        }
        if(data.chunk){
          if(!pages.has(data.table))pages.set(data.table,{chunks:[],count:0});
          const page=pages.get(data.table);
          if(data.chunk.offset!==page.count)return reject(Error('Gap in '+data.table+' delivery.'));
          page.chunks.push(data.chunk);page.count+=data.chunk.count;
        }
      };
      worker.postMessage({project:job.input.problem?undefined:job.project,request:job.input,
        compute:job.compute,prior:job.tradeCheckpoint?.rows});
      if(paused)worker.postMessage({control:'pause'});
    });
    signal.throwIfAborted();
    if(result.paused){job.stage='Paused at a completed case';return result;}
    for(const t of result.tables)if((pages.get(t.id)?.count??0)!==t.total)throw Error('Incomplete trade table '+t.id+'.');
    job.trades={...result,pages};
    delete job.tradeCheckpoint;
    job.stage='Tables ready';
    return selectTable(job,job);
  }finally{worker?.terminate();delete job.pauseTrade;}
}

function suspended(owner,problem,current){
  if(owner.state!=='paused'||!owner.tradeCheckpoint)throw problem('NOT_PAUSED',
    'Choose a paused coverage sweep.','job','Pause a running sweep using of_job, or specify pauseAfter.');
  if(current&&!current(owner))throw problem('STALE','Coverage inputs changed after pausing.','job',
    'Restore the original mission and settings or start a new sweep.');
  return owner.tradeCheckpoint;
}
async function readCheckpoint(transfer,{transfers,signal,problem}){
  let raw=await transfers.text(transfer,'checkpoint',signal);
  try{raw=JSON.parse(raw);}catch{throw problem('INVALID_CHECKPOINT','Unreadable checkpoint.','transfer','Upload the original JSON.');}
  const {checksum,...data}=raw??{};
  if(data.type!==checkpointType||!data.sweep||!Array.isArray(data.rows)||!data.rows.length||!checksum||checksum!==await digest(data))
    throw problem('INVALID_CHECKPOINT','Coverage checkpoint failed its schema or digest check.','transfer',
      'Upload the original JSON exported from of_trades mode checkpoint.');
  return data;
}
export async function executeTrades(a,ctx){
  const {source,expected,signal,transfers,check,checkRevision,completed,current,lookup,begin,problem}=ctx;
  check('run');
  if(a.mode==='catalog'){fields(a,'id');return catalog(source,a.id);}
  if(a.mode==='table'){
    fields(a,'job','table');
    const owner=completed(a.job);
    fail(owner.trades?.tables.some(t=>t.id===a.table),'Choose a named table from an original sweep or dispatch job.','table');
    return begin('tradeTable',owner.project,a,job=>selectTable(job,owner),undefined,
      {sources:[owner],revision:owner.revision,compute:owner.compute});
  }
  if(a.mode==='checkpoint'){
    fields(a,'job');check('export');
    const saved=suspended(lookup(a.job),problem);
    const file=JSON.stringify({...saved,checksum:await digest(saved)});
    return {name:'coverage-sweep.json',completed:saved.rows.length,...await transfers.download(file,'checkpoint',signal)};
  }
  fail(['estimate','sweep','dispatch'].includes(a.mode),'Choose catalog, estimate, sweep, dispatch, table or checkpoint.','mode');
  const defs=await import('./definitions.mjs');
  let saved,request={...a},estimate,tradeCheckpoint,matches=()=>true;
  if(a.mode==='dispatch'){
    fields(a,'problem','id','job','index','priorities','policies','reservations','replaceReservations','exact');
    fail([a.problem,a.job,a.id].filter(Boolean).length===1,'Choose a delivery definition, prior job or explicit problem.','id');
    if(a.job){
      const owner=completed(a.job);
      fail(owner.type==='tradeSweep'||owner.type==='coverage','Choose a completed coverage or sweep job.','job');
      if(!current(owner))throw problem('STALE','The original coverage job is stale.','job','Rerun on the current mission before comparing policies.');
      request.id=owner.input.id;
      if(owner.type==='tradeSweep'){
        fail(Number.isSafeInteger(a.index)&&a.index>=0&&a.index<owner.total,'Supply the original zero-based sweep case.','index');
        request.sweep=owner.trades.run.definition.sweep;
      }
    }
    fail(a.index==null||request.sweep,'Index requires a completed sweep job.','index');
  }else if(a.mode==='sweep'){
    fields(a,'id','job','transfer','sweep','pauseAfter');
    fail(!(a.job&&a.transfer),'Use a paused job or uploaded checkpoint.','job');
    if(a.job)saved=suspended(lookup(a.job),problem,current);
    if(a.transfer)saved=await readCheckpoint(a.transfer,ctx);
    if(saved){
      request.id??=saved.id;
      request.sweep??=saved.sweep;
      delete request.transfer;
    }
  }else fields(a,'id','sweep','problem');
  if(a.problem){
    fail(!a.id&&!a.sweep,'Explicit problem and coverage inputs cannot be combined.','problem');
    validateProblem(a.problem);
    const {normalizeDelivery}=await import('./delivery.mjs');
    reserved(a.problem,a,normalizeDelivery);
    compareOptions(a,a.problem);
    const n=a.problem.requests.length;
    estimate={requests:n,contacts:a.problem.contacts.length,referenceUpperCases:n<53?String(2**n):'2^'+n,
      notes:'Exact subset enumeration is optional. Eligibility and actual search size appear in run.reference after a dispatch.'};
  }else{
    const snapshot=coverageSnapshot(source,request.id,request.sweep,defs);
    const {definition,input}=snapshot;
    const signature=stable(snapshot);
    matches=p=>stable(coverageSnapshot(p,request.id,request.sweep,defs))===signature;
    if(a.mode==='dispatch'){
      fail(input.delivery,'Enable delivery under the coverage definition before dispatch.','id');
      const {normalizeDelivery}=await import('./delivery.mjs');
      reserved(input,a,normalizeDelivery);
      estimate={spacecraft:input.records.length,stations:input.delivery.stations.length,
        notes:'Imaging windows and contact counts are solved from this mission. Run without exact first to see reference eligibility and case count.'};
    }else{
      fail(definition.sweep,'Configure a sweep or supply a sweep override.','sweep');
      const {coverageExperiment}=await import('./trades.mjs');
      const experiment=coverageExperiment(definition.sweep);
      const inputSha256=await digest(snapshot);
      if(saved&&saved.inputSha256!==inputSha256)throw problem('STALE','Checkpoint inputs or sweep settings changed.','transfer',
        'Reopen the same scenario with all selected vehicles, targets, constraints and time bounds. Reuse the original sweep.');
      fail(!saved||saved.rows.length<experiment.estimate.count,'No remaining cases.','transfer');
      estimate={...experiment.estimate,method:experiment.method,seed:experiment.seed,parameters:experiment.parameters,
        inputSha256,notes:'Summary size excludes the active case grid, ephemerides and output pages. One case at a time is propagated.'};
      tradeCheckpoint={type:checkpointType,id:request.id,sweep:definition.sweep,inputSha256,rows:saved?.rows.slice()??[]};
    }
  }
  if(a.mode==='estimate')return estimate;
  signal.throwIfAborted();checkRevision(expected);
  const n=tradeCheckpoint?.rows.length??0;
  return begin(a.mode==='sweep'?'tradeSweep':'tradeDispatch',source,request,runWorker,estimate,
    {matches,tradeCheckpoint,total:estimate.count,completed:n,progress:n/(estimate.count??1)});
}
