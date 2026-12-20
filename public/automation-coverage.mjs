// Use the same cached, tiled solver, bracketed events and figures as the Coverage window.
// Keep expensive orbit, area, percentile and serialization work in the browser worker.
import {coverageInputs} from './definitions.mjs';
import {EVENT_STEP_MS} from './orbit-analysis.mjs';
import {validateCoverage,coverageEstimate,coverageReceiver} from './coverage.mjs';
import {streamCoverage} from './coverage-stream.mjs';
import {coverageBasis} from './coverage-stages.mjs';
import {METRICS,evaluateFigures,locationMetrics} from './figures.mjs';
import {getCompute,computeSettings,scheduleJob,workerLimit,recordExecution} from './compute-settings.mjs';
import {runtimeFor,executionLabel} from './compute-engine.mjs';
import {revisionKey} from './run-manifest.mjs';
import {problem} from './automation-tools.mjs';

function resolved(project,id){
  const found=project.coverageDefinitions?.find(d=>'coverage:'+d.id===id);
  if(!found)throw problem('UNKNOWN_COVERAGE','Unknown coverage definition '+id+'.','id',
    'List the coverage objects or insert a coverage definition, then use its coverage: ID.');
  try{
    const {sweep,...definition}=found;
    return {epoch:project.epoch??project.start,definition,input:coverageInputs(project,found)};
  }catch(error){throw invalid(error);}
}
const invalid=error=>problem('INVALID_COVERAGE',error.message,'id','Inspect the definition, its selected spacecraft, targets, sensors and time bounds.');
export const coverageSignature=(project,id)=>JSON.stringify(resolved(project,id));

export function coverageEstimateFor(project,{id,cellIntervals=false}){
  const {definition,input}=resolved(project,id);
  try{
    const valid=validateCoverage(input);
    const {records,targets,start,end}=valid;
    const grid=coverageEstimate(valid);
    const assets=valid.sensor?.members?.length??records.length;
    return {id,name:definition.name,start,end,spacecraft:records.length,assets,targets:targets.length,
      cells:grid?.count??0,grid,figures:definition.figures.length,
      targetBrackets:Math.ceil((end-start)/EVENT_STEP_MS)*targets.length*assets,
      cellIntervals,notes:'Grid estimates exclude named targets and saved table pages. Contact counts depend on the orbits and constraints.'};
  }catch(error){throw invalid(error);}
}

const number=(id,name,unit='1')=>({id,name,type:'number',unit:unit==='count'||!unit?'1':unit});
const text=(id,name)=>({id,name,type:'text'});
const time=(id,name)=>({id,name,type:'time',unit:'ms'});
const flag=(id,name)=>({id,name,type:'boolean'});
const seconds=ms=>ms==null?null:ms/1000;
const metrics=Object.entries(METRICS).filter(([id])=>id!=='custom').map(([id,[name,unit]])=>number(id,name,unit));
const area=number('areaKm2','Grid area','km²');
const missing=number('missingS','Unavailable orbit data','s');
const siteKey=[text('site','Location ID'),text('label','Location')];
const bounds=[time('start','Start UTC'),time('end','Stop UTC')];
const countKeys=[number('targets','Named targets'),number('cells','Grid cells'),number('assets','Spacecraft')];
const summaryColumns=[...bounds,...countKeys,area,missing,number('windowS','Duration','s'),number('meanCoveragePct','Mean coverage','%')];
const figureColumns=[text('id','Figure ID'),text('name','Figure'),text('metric','Metric'),text('statistic','Statistic'),
  text('expression','Expression'),text('unit','Unit'),text('relation','Comparison'),number('threshold','Threshold'),number('value','Value'),
  number('validPct','Valid','%'),number('satisfiedPct','Satisfied','%')];
const baseColumns=[...siteKey,number('latitude','Latitude','°'),number('longitude','Longitude','°'),number('heightKm','Height','km')];
const cellColumns=[area,...['west','east','north','south'].map(id=>number(id,id,'°'))];
const assetColumns=[text('id','Spacecraft ID'),text('name','Spacecraft'),time('epoch','Orbit epoch UTC'),...bounds,missing,
  number('eclipseS','Eclipse','s'),number('sunlightS','Sunlight','s'),number('penumbraS','Penumbra','s'),number('longestEclipseS','Longest eclipse','s')];
const intervalColumns=[...siteKey,text('kind','Location type'),number('pass','Pass number'),...bounds,number('durationS','Duration','s')];
const timelineColumns=[time('time','UTC'),{...number('coveragePct','Instantaneous coverage','%'),interpolation:'hold'}];

// Rows become immutable browser-managed pages before crossing the worker boundary.
// Keep only one pending block per table, even for millions of timeline changes.
function sink(id,columns,emit){
  let rows=[],offset=0;
  function flush(){
    if(!rows.length)return;
    const blob=new Blob([JSON.stringify(rows)],{type:'application/json'});
    emit({id,chunk:{offset,count:rows.length,blob}});
    offset+=rows.length;
    rows=[];
  }
  return {write(row){rows.push(row);if(rows.length===512)flush();},
    finish(){flush();return {id,total:offset,columns};}};
}

function assemble({result,definition,input,timeline,cellIntervals,emit,progress}){
  const evaluated=evaluateFigures(result,definition.figures,{lookupOnly:true});
  const basis=coverageBasis(result,evaluated);
  const siteMetrics=[...metrics],aggregate=[...summaryColumns];
  const figures=sink('figures',figureColumns,emit);
  const {start,end,targets,cells,satellites,meanCoveragePct}=result;
  const summaryRow={start,end,targets:targets.length,cells:cells.length,assets:satellites.length,
    areaKm2:cells.length?result.areaKm2:null,missingS:seconds(result.missingMs),windowS:seconds(end-start),meanCoveragePct};
  for(const {figure:f,value,validPct,satisfiedPct} of evaluated){
    const key='figure_'+f.id,valid='validPct_'+f.id,satisfied='satisfiedPct_'+f.id;
    const column=number(key,f.name,f.unit);
    aggregate.push(column,number(valid,f.name+' valid','%'),number(satisfied,f.name+' satisfied','%'));
    siteMetrics.push(column);
    if(f.threshold!=null)siteMetrics.push(flag('met_'+f.id,f.name+' met'));
    Object.assign(summaryRow,{[key]:value,[valid]:validPct,[satisfied]:satisfiedPct});
    figures.write({id:f.id,name:f.name,metric:f.metric,statistic:f.statistic,expression:f.expression??null,unit:f.unit,
      relation:f.relation,threshold:f.threshold,value,validPct,satisfiedPct});
  }
  const summary=sink('summary',aggregate,emit);
  summary.write(summaryRow);
  for(const row of result.series??[])timeline.write(row);
  const assets=sink('assets',assetColumns,emit);
  for(const a of satellites)assets.write({id:'sat:'+a.id,name:a.name,epoch:a.epoch,start:a.start,end:a.end,
    missingS:seconds(a.missingMs),eclipseS:seconds(a.eclipseMs),sunlightS:seconds(a.sunlightMs),
    penumbraS:seconds(a.penumbraMs),longestEclipseS:seconds(a.longestEclipseMs)});
  const intervals=sink('intervals',intervalColumns,emit);
  let completed=0;
  function locations(id,sites,grid){
    const out=sink(id,[...baseColumns,...(grid?cellColumns:[]),...siteMetrics],emit);
    for(const [i,site] of sites.entries()){
      const key=grid?'cell:'+i:'point:'+input.targets[i].id;
      const row={site:key,label:site.label,latitude:site.latitude,longitude:site.longitude,heightKm:site.heightKm,
        ...locationMetrics(site,result)};
      if(grid)for(const c of cellColumns)row[c.id]=site[c.id];
      for(const {figure:f,bySite} of evaluated){
        const value=bySite.get(site);
        row['figure_'+f.id]=value;
        if(f.threshold!=null)row['met_'+f.id]=Number.isFinite(value)&&(f.relation==='gte'?value>=f.threshold:value<=f.threshold);
      }
      out.write(row);
      if(!grid||cellIntervals){
        for(const [index,{start,end}] of site.intervals.entries())intervals.write({site:key,label:site.label,
          kind:grid?'cell':'target',pass:index+1,start,end,durationS:seconds(end-start)});
      }
      if(++completed%512===0)progress(.85+.15*completed/(targets.length+cells.length),'Writing coverage tables');
    }
    return out.finish();
  }
  const tables=[summary.finish(),figures.finish(),locations('targets',targets,false),locations('cells',cells,true),
    timeline.finish(),intervals.finish(),assets.finish()];
  return {tables,basis,warnings:result.warnings,sensitivity:result.sensitivity,provenance:result.provenance};
}

// Injection of the orbit library and storage keeps the worker path directly testable.
export async function computeCoverageTables(snapshot,library,{emit,progress=()=>{},runtime,store,cellIntervals=false}){
  const {definition,input}=snapshot;
  const timeline=sink('timeline',timelineColumns,emit);
  let receiver;
  const result=await streamCoverage(input,library,{
    preview:false,runtime,store,
    onProgress:value=>progress(.82*value,'Computing coverage'),
    onPacket:packet=>(receiver??=coverageReceiver(input)).append(packet),
    onTimeline:data=>{
      for(let i=0;i<data.length;i+=2)timeline.write({time:data[i],coveragePct:data[i+1]});
    }
  });
  if(receiver){
    if(receiver.cells.length!==receiver.count)throw Error('Incomplete coverage grid.');
    result.cells=receiver.cells;
  }
  progress(.85,'Evaluating coverage figures');
  return assemble({result,definition,input,timeline,cellIntervals,emit,progress});
}

if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope&&self.location.href===import.meta.url){
  self.onmessage=async({data:{snapshot,compute,cellIntervals}})=>{
    let runtime,last=-Infinity;
    try{
      const library=await import('/assets/satellite.mjs');
      if(snapshot.input.grid)runtime=await runtimeFor(compute);
      const emit=packet=>self.postMessage(packet);
      const result=await computeCoverageTables(snapshot,library,{runtime,cellIntervals,emit,progress(progress,stage){
        const now=performance.now();
        if(now-last>=100||progress===.85){last=now;emit({progress,stage});}
      }});
      const execution=runtime?{...runtime.stats,engine:executionLabel(runtime.stats),policy:runtime.settings}:{engine:'JavaScript',workers:1};
      emit({result,execution});
    }catch(error){self.postMessage({error:error.message});}
    finally{runtime?.close();}
  };
}

function selected(job,owner){
  const {run,tables,pages}=owner.coverage;
  const id=job.input.table??'summary',meta=tables.find(t=>t.id===id);
  if(!meta)throw problem('UNKNOWN_TABLE','Unknown coverage table.','table','Choose a table listed by of_results for the original job.');
  job.chunks=pages.get(id)?.chunks??[];
  const revision=revisionKey(run.revision,id,String(id==='intervals'&&run.cellIntervals));
  return {kind:'coverage',total:meta.total,keys:meta.columns.map(c=>c.id),selected:id,
    tables:tables.map(({id,total})=>({id,total})),run,
    table:{columns:meta.columns,revision,run,epoch:run.epoch,...(id==='timeline'&&{time:'time'})}};
}
export async function coverageTable(job,owner){
  job.controller.signal.throwIfAborted();
  return selected(job,owner);
}

export async function runCoverageJob(job){
  const {id,cellIntervals=false}=job.input;
  const {signal}=job.controller;
  signal.throwIfAborted();
  const snapshot=resolved(job.project,id);
  const policy=computeSettings(job.compute??getCompute());
  const grid=job.estimate.grid;
  const desired=grid&&(grid.refined||policy.parallel==='always')?workerLimit(policy):1;
  const ticket=scheduleJob({label:'Coverage tables',desired,workerMiB:32+policy.scratchMiB,
    baseMiB:(grid?.high??0)/1048576,cancel:()=>job.controller.abort()});
  let worker,abort=()=>ticket.release();
  const pages=new Map(),started=performance.now();
  job.stage='Waiting for a coverage worker';
  try{
    signal.addEventListener('abort',abort,{once:true});
    const workers=await ticket.ready;
    signal.removeEventListener('abort',abort);
    signal.throwIfAborted();
    if(!workers)throw Error('Coverage worker reservation cancelled.');
    worker=new Worker(new URL('./automation-coverage.mjs',import.meta.url),{type:'module'});
    const {result,execution}=await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      signal.addEventListener('abort',abort,{once:true});
      worker.onerror=e=>reject(Error(e.message||'Failed to start the coverage worker.'));
      worker.onmessageerror=()=>reject(Error('Failed to read a coverage page.'));
      worker.onmessage=({data})=>{
        if(data.error)return reject(invalid(Error(data.error)));
        if(data.result)return resolve(data);
        if(data.chunk){
          const entry=pages.get(data.id)??{chunks:[],count:0};
          if(data.chunk.offset!==entry.count)return reject(Error('Out-of-order coverage page.'));
          entry.chunks.push(data.chunk);
          entry.count+=data.chunk.count;
          pages.set(data.id,entry);
        }else{
          job.stage=data.stage;job.progress=Math.max(job.progress,data.progress);
          ticket.progress(job.progress);
        }
      };
      worker.postMessage({snapshot,cellIntervals,compute:{...policy,workers}});
    });
    for(const table of result.tables)if((pages.get(table.id)?.count??0)!==table.total)throw Error('Incomplete coverage table '+table.id+'.');
    recordExecution({kind:'Coverage tables',status:'Completed',requested:policy.engine,policy,...execution,elapsedMs:performance.now()-started});
    const {tables,...metadata}=result;
    const {epoch,definition,input:{start,end}}=snapshot;
    const run={domain:'coverage',source:id,revision:revisionKey(JSON.stringify(snapshot)),epoch,start,end,
      definition,cellIntervals,execution,...metadata};
    job.coverage={run,tables,pages};
    job.stage='Coverage tables ready';
    return selected(job,job);
  }finally{
    signal.removeEventListener('abort',abort);
    worker?.terminate();ticket.release();
  }
}
