import {budgetWorker} from './compute-settings.mjs';
import {newEngine,buildGraph,isEvent} from './lab-engine.mjs';
import {satelliteRecord,stateAt} from './astro.mjs';
import {trajectoryBounds,trajectoryProvider} from './trajectory.mjs';
import {normalizeForces,hasEarthOrientation,temeToEarthFixed,orbitUncertainty} from './forces.mjs';
import {newId} from './scenario-contract.mjs';
import {coverageInputs,coverageGridCount,coverageCellGrid,MIN_CELL_DEG} from './definitions.mjs';
import {computeCoverage,coverageEstimate,validateCoverage,withCoverageRuntime,workerRuntime,workerReport} from './coverage.mjs';
import {getCompute,monitorCompute} from './compute-settings.mjs';
import {evaluateFigures,STATISTICS} from './figures.mjs';
import {reportTiming} from './workspace-view.mjs';
import {compareTradeResolution} from './trade-convergence.mjs';
import {captureRun} from './run-manifest.mjs';

const DAY=86400000;
const stamp=time=>new Date(time).toISOString();
const pretty=n=>Number.isFinite(n)?String(+n.toPrecision(9)):'—';
const duration=rows=>rows.reduce((s,r)=>s+r.end-r.start,0)/1000;
const measure=(field,metric,unit,base,fine)=>({field,metric,unit,base,fine,
  delta:Number.isFinite(base)&&Number.isFinite(fine)?fine-base:null});
const eligible=n=>n?.type==='report'||n?.op&&(isEvent(n)||['scalar','vector'].includes(n.type));

// Compare the actual transforms at both ends of each common UTC day.
// Different provenance flags or padding rows need not mean different frames.
function disagree(a,b,start,end){
  const tables=[a.eop,b.eop].filter(t=>t?.length);
  const lo=Math.max(start,...tables.map(t=>t[0][0]));
  const hi=Math.min(end,...tables.map(t=>t.at(-1)[0]+DAY-1));
  if(lo>hi)return false;
  const p=[{x:1,y:0,z:0},{x:0,y:1,z:0}];
  const differs=t=>p.some(position=>{
    const state={position,velocity:{x:0,y:0,z:0}};
    const left=temeToEarthFixed(state,t,a),right=temeToEarthFixed(state,t,b);
    return ['x','y','z'].some(k=>Math.abs(left.position[k]-right.position[k])>1e-13
      ||Math.abs(left.velocity[k]-right.velocity[k])>1e-17);
  });
  if(!tables.length)return differs(lo);
  for(let t=lo;t<=hi;){
    const next=(Math.floor(t/DAY)+1)*DAY;
    if(differs(t)||differs(Math.min(hi,next-1)))return true;
    t=next;
  }
  return false;
}
function orientationText(f){
  if(!hasEarthOrientation(f))return 'Nominal GMST · no pole corrections';
  if(!f.eop?.length)return 'Fixed UT1−UTC '+f.dut1Seconds+' s · x/y '+f.xpArcsec+'″ / '+f.ypArcsec+'″'+
    (f.iau?' · IAU 2006/2000A · assumed EOP':' · GMST82');
  const source=[...new Set(f.eop.map(r=>r[4]))].join('/');
  return 'Daily '+source+' · '+stamp(f.eop[0][0]).slice(0,10)+' to '+stamp(f.eop.at(-1)[0]).slice(0,10)
    +(f.iau?' · IAU 2006/2000A':' · legacy ECEF')+(f.eop[0].length===9?' · dX/dY':f.eop[0].length===7?' · dψ/dε':' · pole');
}
function modelText(f){
  return [f.gravity?'EGM96 '+f.gravity+'×'+f.gravity:'Central gravity',
    f.inertialAxes?'TEME at epoch':'Legacy TEME',f.sun&&'Sun',f.moon&&'Moon',
    f.drag&&(f.weather?.length?'Drag · daily weather':'Drag · constant weather'),
    f.srp&&'Solar pressure',f.ecom&&'ECOM',f.solidTides&&'Solid tides',f.relativity&&'Relativity',
    f.antennaPowerW&&'Antenna recoil',f.arcDays>0?f.arcDays+' d':'Automatic arc','rtol '+f.rtol,'≤ '+f.maxStepSeconds+' s'].filter(Boolean).join(' · ');
}
export function precisionAssumptions({records,start,end}){
  const warnings=[],rows=[];
  let primary,mixed=false;
  for(const record of records){
    const spec=record[16],bounds=trajectoryBounds(record),name=record[1];
    const f=spec?.propagator==='advanced'?normalizeForces(spec.forces):null;
    if(hasEarthOrientation(f)){
      if(!primary)primary={name,f};
      else if(disagree(primary.f,f,start,end))
        warnings.push(name+' and '+primary.name+' use conflicting Earth orientation. Align their daily EOP tables or UT1 and polar motion settings before comparing Earth-fixed quantities.');
    }else mixed=true;
    if(start<bounds.analysisStart||end>bounds.end)
      warnings.push(name+' covers only part of this scenario. Check insertion, numerical arc and pinned environment dates.');
    rows.push({id:'sat:'+record[0],name,provider:trajectoryProvider(spec),orientation:orientationText(f),model:f?modelText(f):''});
  }
  if(primary&&mixed)warnings.push('The scenario mixes nominal GMST and corrected rotations. Check the frame used by each spacecraft and ground reference.');
  const common=primary?'Ground calculations without a specific spacecraft use the first corrected rotation from '+primary.name+' where its data is available.':'Ground rotation uses nominal GMST. UT1−UTC and polar motion are taken as zero.';
  return {warnings,rows,common};
}

function extremes(values){
  let lo=Infinity,hi=-Infinity,count=0;
  for(const sample of values){
    const v=Array.isArray(sample)&&sample.every(Number.isFinite)?Math.hypot(...sample):sample;
    if(!Number.isFinite(v))continue;
    lo=Math.min(lo,v);hi=Math.max(hi,v);count++;
  }
  return {count,lo:count?lo:null,hi:count?hi:null};
}
// A pair can be compared only when each crossing window overlaps exactly one
// window on the other grid. Pairing by index hides split and shifted passes.
function eventDifference(a,b){
  let i=0,j=0,overlap=0,worst=0,matches=0;
  while(i<a.length&&j<b.length){
    const x=a[i],y=b[j],ms=Math.min(x.end,y.end)-Math.max(x.start,y.start);
    if(ms>0){
      overlap+=ms;
      if((i===0||a[i-1].end<=y.start)&&(j===0||b[j-1].end<=x.start)
        &&(!a[i+1]||a[i+1].start>=y.end)&&(!b[j+1]||b[j+1].start>=x.end)){
        matches++;worst=Math.max(worst,Math.abs(x.start-y.start),Math.abs(x.end-y.end));
      }
    }
    if(x.end<=y.end)i++;
    if(y.end<=x.end)j++;
  }
  return {matches,worst:matches?worst/1000:null,changed:Math.round(1000*(duration(a)+duration(b))-2*overlap)/1000};
}

function samplingTiming(project,item){
  return reportTiming(project,item.channels?item:null);
}
function refineSampling(project,options,library,astronomy){
  const {id}=options;
  const item=buildGraph(project).items.get(id);
  if(!eligible(item))throw new Error('Select a report, scalar, vector, condition or interval.');
  const {stepSeconds,eventStep}={...samplingTiming(project,item),...options};
  const boundaryTolerance=options.boundaryTolerance??project.workspace?.calculation?.boundaryTolerance??.001;
  if(!Number.isFinite(boundaryTolerance)||boundaryTolerance<.001||boundaryTolerance>86400)
    throw new Error('Use an event convergence tolerance from 0.001 to 86,400 seconds.');
  const axis=options.axis??'both';
  if(!['both','sample','event'].includes(axis))throw Error('Choose samples, event search or both.');
  const validStep=(x,halve)=>Number.isFinite(x)&&x>=(halve ? .2 : .1)&&x<=86400;
  if(!validStep(stepSeconds,axis!=='event')||!validStep(eventStep,axis!=='sample'))
    throw new Error('Refined starting steps must be between 0.2 and 86,400 seconds. Unchanged steps may start at 0.1 s.');
  const engine=newEngine(library,astronomy);
  const run=scale=>engine.run(project,{id,stepSeconds:Math.round(stepSeconds*1000/(axis==='event'?1:scale))/1000,
    selection:{...item.selection,eventStep:Math.round(eventStep*1000/(axis==='sample'?1:scale))/1000}});
  const a=run(1),b=run(2),rows=[],warnings=[],events=[];
  const compare=(name,x,y,knownX,knownY)=>{
    const match=eventDifference(x,y);
    rows.push(measure(name,'Intervals','',x.length,y.length),measure(name,'Duration','s',duration(x),duration(y)),
      measure(name,'Known span','s',duration(knownX),duration(knownY)));
    const complete=match.matches>0&&match.matches===x.length&&match.matches===y.length&&
      duration(knownX)>=duration(a.passes)&&duration(knownY)>=duration(b.passes);
    const withinTolerance=complete?match.worst<=boundaryTolerance:null;
    events.push({name,...match,boundaryTolerance,withinTolerance});
    if(withinTolerance===false)warnings.push(name+' exceeds the allowed event boundary shift. Shorten the search step and compare again.');
    if(match.matches!==x.length||match.matches!==y.length)
      warnings.push(name+' has added, removed or split windows. Reduce the event step before relying on the count or duration.');
    if(duration(knownX)<duration(a.passes)||duration(knownY)<duration(b.passes))
      warnings.push(name+' has unknown intervals. Only known time contributes to event duration.');
  };
  if(a.selection.intervalId){
    compare(a.domainName+' · report gate',a.passes,b.passes,a.known,b.known);
    if(duration(a.known)<(a.end-a.start)/1000||duration(b.known)<(b.end-b.start)/1000)
      warnings.push('Part of the report period has unknown gate membership.');
  }
  for(const [i,x] of a.series.entries()){
    const y=b.series[i];
    if(isEvent(x)){compare(x.name,x.intervals,y.intervals,x.known,y.known);continue;}
    const v=extremes(x.values),w=extremes(y.values);
    const field=x.type==='vector'?x.name+' · magnitude':x.name;
    rows.push(measure(field,'Minimum',x.unit,v.lo,w.lo),measure(field,'Maximum',x.unit,v.hi,w.hi),
      measure(field,'Valid samples','',v.count,w.count));
    if(!v.count||!w.count)warnings.push(field+' is missing on one or both grids.');
    else if(v.count<x.values.length||w.count<y.values.length)warnings.push(field+' has data gaps. Extrema use finite samples only.');
  }
  if(a.selection.instants||a.selection.timeId||a.selection.edges)
    warnings.push('The source report supplies the sample instants. A shorter sampling step cannot add regular samples here. Event searches still use the refined bracket.');
  if(!a.times.length||!b.times.length)warnings.push('No samples fell inside at least one report selection.');
  const label=r=>r.stepSeconds+' s sampling · '+r.eventStep+' s event search · '+r.times.length+' samples';
  return {kind:'sampling',title:item.name,start:a.start,end:a.end,base:label(a),fine:label(b),rows,warnings,events,
    original:{stepSeconds:a.stepSeconds,selection:a.selection},cost:{originalSamples:a.times.length,refinedSamples:b.times.length},
    refined:{stepSeconds:b.stepSeconds,selection:b.selection}};
}

function refineIntegration(project,options,library){
  const record=project.records.find(r=>'sat:'+r[0]===options.id);
  const spec=record?.[16],time=options.time,epoch=record?.[2];
  if(spec?.propagator!=='advanced')throw new Error('Choose a spacecraft with advanced numerical propagation.');
  const bounds=trajectoryBounds(record);
  if(!Number.isSafeInteger(time)||time<Math.max(epoch,project.start,bounds.analysisStart)||time>Math.min(project.end,bounds.end))
    throw new Error('Choose a UTC time from the orbit epoch to the end of the available scenario arc.');
  const f=normalizeForces(spec.forces),g={...f,rtol:Math.max(1e-12,f.rtol/10),maxStepSeconds:Math.max(30,f.maxStepSeconds/2)};
  const warnings=[],rows=[],notes=[];
  if(f.rtol===g.rtol&&f.maxStepSeconds===g.maxStepSeconds)
    throw new Error('This orbit already uses the tightest tolerance and shortest permitted maximum step.');
  if(time===epoch)warnings.push('The evaluation time is the initial epoch. Choose a later time to measure integration drift.');
  const next=record.slice();next[16]={...spec,forces:g};
  const first=satelliteRecord(record,library),second=satelliteRecord(next,library);
  const a=stateAt(first,time,library),b=stateAt(second,time,library);
  if(!a||!b)throw new Error('Both integrations must reach the selected time.');
  for(const [key,scale,unit] of [['position',1000,'m'],['velocity',1e6,'mm/s']]){
    const deltas=[];
    for(const k of ['x','y','z']){
      const row=measure('TEME '+key,k.toUpperCase(),unit,a[key][k]*scale,b[key][k]*scale);
      row.delta=(b[key][k]-a[key][k])*scale;
      rows.push(row);deltas.push(row.delta);
    }
    notes.push('3D '+key+' change '+pretty(Math.hypot(...deltas))+' '+unit);
  }
  if(spec.sequence)warnings.push('Both runs resolve the mission sequence again. Differences can include shifts in event times and burns. Initial spread is available for coast-only designs without a sequence.');
  else if(options.uncertainty){
    const u=orbitUncertainty(stateAt(first,epoch,library),epoch,time,f);
    notes.push('Initial 1σ per axis '+f.sigmaPositionM+' m and '+f.sigmaVelocityMps+' m/s. First-order 3D RMS at the selected time '+pretty(u.positionRmsM)+' m and '+pretty(u.velocityRmsMps)+' m/s.');
    warnings.push('Spread includes only independent initial Cartesian uncertainties. Force model, weather, burn and tracking biases are excluded.');
  }
  const label=f=>'rtol '+pretty(f.rtol)+' · maximum step '+pretty(f.maxStepSeconds)+' s';
  return {kind:'integration',title:record[1],start:epoch,end:time,base:label(f),fine:label(g),notes,rows,warnings};
}
// A half-spacing grid shares its origin with the original grid. Match each
// new center to its enclosing old cell, including the last partial row. For
// clipped regions one grid may exclude a center the other grid includes.
function compareCells(grid,save){
  const original=coverageCellGrid(grid),columns=Math.ceil(360/grid.spacing);
  const bucket=p=>Math.floor((p.latitude+90)/grid.spacing)*columns+Math.floor((p.longitude+180)/grid.spacing);
  const lookup=grid.polygon?new Map():null;
  if(lookup)for(let i=0;i<original.length;i++)lookup.set(bucket(original.at(i)),i);
  const visited=new Uint8Array(original.length);
  const totals={changed:0,flips:0,missing:0,addedCenters:0,removedCenters:0,retained:save};
  const rows=[],fields=[];
  function visit(cells,figures,first){
    if(first)for(const _ of figures)fields.push(new Float64Array(original.length));
    let i=0;
    for(const site of cells){
      const key=bucket(site);
      const index=first?i++:lookup?lookup.get(key):key;
      if(index==null){
        totals.addedCenters++;
        if(save)rows.push([site.latitude,site.longitude,null,null,null,null,null,'Added center']);
        continue;
      }
      if(!first)visited[index]=1;
      for(let k=0;k<figures.length;k++){
        const {figure,bySite}=figures[k],v=bySite.get(site);
        if(first){fields[k][index]=Number.isFinite(v)?v:NaN;continue;}
        const base=fields[k][index],x=Number.isFinite(base)?base:null,y=Number.isFinite(v)?v:null;
        if(x===y)continue;
        totals.changed++;
        const pass=value=>figure.relation==='gte'?value>=figure.threshold:value<=figure.threshold;
        let status='Changed';
        if(x==null||y==null){totals.missing++;status='Availability changed';}
        else if(figure.threshold!=null&&pass(x)!==pass(y)){
          totals.flips++;status=pass(x)?'Pass to fail':'Fail to pass';
        }
        if(save){
          const old=original.at(index);
          rows.push([site.latitude,site.longitude,old.latitude,old.longitude,figure.id,x,y,status]);
        }
      }
    }
  }
  function finish(){
    for(let i=0;i<visited.length;i++)if(!visited[i]){
      totals.removedCenters++;
      const old=original.at(i);
      if(save)rows.push([null,null,old.latitude,old.longitude,null,null,null,'Removed center']);
    }
    return {totals,columns:['Refined latitude','Refined longitude','Original latitude','Original longitude','Figure ID','Original','Refined','Decision'],rows};
  }
  return {visit,finish};
}
function refineCoverage(project,{id,axis,saveCells=true},library){
  const def=project.coverageDefinitions?.find(d=>'coverage:'+d.id===id);
  if(!def?.settings.grid)throw new Error('Choose a coverage definition with a grid.');
  const initial={...coverageInputs(project,def),sensitivity:false};
  const candidate={...initial,grid:{...initial.grid}};
  const spatial=axis==='spacing',notes=[],rows=[];
  if(spatial){
    if(initial.grid.spacing<2*MIN_CELL_DEG)throw new Error('Halving spacing would go below 0.05°. Start at 0.1° or above, or check timing instead.');
    candidate.grid.spacing/=2;
  }else{
    if(initial.grid.mode==='refined'||coverageGridCount(initial.grid)===1)
      throw new Error('These cells already use event refinement. Compare grid spacing instead.');
    if(axis==='refine')candidate.grid.mode='refined';
    else if(axis==='time'){
      if(initial.stepSeconds<10)throw new Error('Halving the time step would go below 5 s. Compare with event refinement instead.');
      candidate.stepSeconds=Math.round(initial.stepSeconds/2);
    }else throw new Error('Choose spacing, time step or event refinement.');
  }
  // Check both geometries before doing either propagation.
  validateCoverage(initial);validateCoverage(candidate);
  const differences=compareCells(initial.grid,saveCells);
  const calculate=input=>{
    const result=computeCoverage(input,library);
    const {settings:{grid,stepSeconds},cells,areaKm2,meanCoveragePct,warnings}=result;
    const timing=cells.length===1||grid.mode==='refined'?'refined events':stepSeconds+' s sampling';
    const metrics=evaluateFigures(result,def.figures,{lookupOnly:true});
    differences.visit(cells,metrics,input===initial);
    const figures=metrics.map(({bySite,...summary})=>summary);
    return {count:cells.length,areaKm2,meanCoveragePct,figures,warnings,timing,label:grid.spacing+'° · '+cells.length+' cells · '+timing};
  };
  const a=calculate(initial),b=calculate(candidate);
  const changes=differences.finish(),{flips,addedCenters,removedCenters,changed}=changes.totals;
  const warnings=[...new Set([...a.warnings,...b.warnings])];
  if(flips)warnings.push(flips+' cell measurements switched between pass and fail at the finer resolution.');
  if(addedCenters||removedCenters)warnings.push(addedCenters+' refined centers without an original cell · '+removedCenters+' original cells without a refined center.');
  if(spatial&&a.timing!==b.timing)warnings.push('A single cell uses refined events. This comparison changes both timing and spacing. Use a multi-cell starting grid to isolate spacing.');
  rows.push(measure('Grid','Area','km²',a.areaKm2,b.areaKm2),
    measure('Grid','Mean coverage','%',a.meanCoveragePct,b.meanCoveragePct));
  for(const [i,x] of a.figures.entries()){
    const y=b.figures[i],f=x.figure;
    rows.push(measure(f.name,STATISTICS[f.statistic],f.unit,x.value,y.value),
      measure(f.name,'Valid area','%',x.validPct,y.validPct));
    if(f.threshold!=null)rows.push(measure(f.name,'Area meeting '+(f.relation==='gte'?'≥ ':'≤ ')+f.threshold+' '+f.unit,'%',x.satisfiedPct,y.satisfiedPct));
    if(x.validPct<99.999999||y.validPct<99.999999)warnings.push(f.name+' has missing cells. The statistic uses valid area. Threshold fractions use total grid area.');
  }
  notes.push(spatial?'Each fine center is compared with its enclosing coarse cell. Locations and represented area may change.':'The grid centers stay fixed so differences reflect timing alone.');
  notes.push(changed+' changed measurements · '+(saveCells?'included in the export':'counts only'));
  return {kind:'coverage',title:def.name,start:initial.start,end:initial.end,base:a.label,fine:b.label,notes,rows,warnings,
    original:def.settings,changes,cost:{original:coverageEstimate(initial),refined:coverageEstimate(candidate)},
    settings:{...def.settings,grid:candidate.grid,stepSeconds:candidate.stepSeconds,sensitivity:false}};
}
export function precisionStudy(project,options,library,astronomy){
  const now=performance.now();
  if(options.kind==='trade')return compareTradeResolution(project,options,library,astronomy);
  const result=options.kind==='coverage'?refineCoverage(project,options,library):
    options.kind==='integration'?refineIntegration(project,options,library):refineSampling(project,options,library,astronomy);
  result.cost={...result.cost,elapsedMs:performance.now()-now};
  result.run={...captureRun(project,buildGraph(project),options.id,{...options,original:result.original}),state:'current'};
  return result;
}

// Keep long integrations, finite differences and large event searches cancelable.
// Return summaries and selected change records instead of complete histories.
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=async({data:{project,options,compute,reference}})=>{
    let runtime;
    const started=performance.now();
    try{
      const [library,astronomy]=await Promise.all([import('/assets/satellite.mjs'),import('/assets/astronomy.mjs')]);
      runtime=await workerRuntime(project,compute);
      let last=0;
      const progress=value=>{
        if(value-last<.01)return;
        last=value;self.postMessage({progress:value});
      };
      self.postMessage({result:withCoverageRuntime(runtime,()=>options.kind==='trade'?
        compareTradeResolution(project,options,library,astronomy,reference,progress):
        precisionStudy(project,options,library,astronomy)),
        execution:workerReport(runtime,'Convergence',started)});
    }catch(e){self.postMessage({error:e.message});}
    finally{runtime?.close();}
  };
}

function showResult(ctx,host,result){
  const {el}=ctx,r=result;
  const info=el(host,'div','','sd-summary');
  el(info,'strong',r.title+' · '+stamp(r.start)+' → '+stamp(r.end));
  el(info,'div','Original · '+r.base);
  el(info,'div','Refined · '+r.fine);
  el(info,'div','Comparison · '+pretty(r.cost.elapsedMs/1000)+' s · revision '+r.run.revision,'sd-sample');
  for(const note of r.notes??[])el(info,'div',note,'sd-sample');
  for(const warning of r.warnings)el(info,'p',warning,'sd-warning');
  const table=el(info,'table');table.style.width='100%';table.style.marginTop='10px';
  const head=el(table,'tr');
  for(const col of ['Field','Measure','Units','Original','Refined','Change'])el(head,'th',col);
  for(const row of r.rows){
    const tr=el(table,'tr');
    const display=v=>Number.isFinite(v)?String(+v.toPrecision(14)):'—';
    for(const v of [row.field,row.metric,row.unit,display(row.base),display(row.fine),pretty(row.delta)])el(tr,'td',v);
    tr.lastChild.style.color='var(--blue)';
  }
  for(const event of r.events??[])el(info,'div',event.name+' · '+event.matches+' matched windows · '+
    (event.matches?'largest boundary shift '+pretty(event.worst)+' s · ':'')+'different membership '+pretty(event.changed)+' s · '+
    'limit '+pretty(event.boundaryTolerance)+' s · '+(event.withinTolerance==null?'inconclusive':event.withinTolerance?'within limit':'exceeds limit'),'sd-sample');
  el(info,'p',r.kind==='coverage'?'Change is refined minus original. Percentage changes are in percentage points. Results use the grid and configured figures of merit. Named targets are excluded from the grid statistics.'
    :r.kind==='integration'?'The change uses the same force model and initial state at two integration settings. Compare to observations to assess absolute accuracy.'
    :'Change is refined minus original. Equal extrema or durations can still hide missed short events. Repeat with shorter steps until the differences meet your study tolerance.');
}

export function openPrecision(ctx,change,launch={}){
  const {el,select,input,btn}=ctx,w=ctx.windowFor('precision','Accuracy & convergence','wide');
  const root=w.body,project=ctx.project,graph=ctx.graph;
  const fields=[...graph.items.values()].filter(eligible).sort((a,b)=>Number(b.type==='report')-Number(a.type==='report'));
  const advanced=[...graph.items.values()].filter(n=>n.record?.[16]?.propagator==='advanced');
  const grids=[...graph.items.values()].filter(n=>n.definition?.settings?.grid);
  const currentId=launch.id??ctx.selected;
  const selected=graph.items.get(currentId);
  const coverageId=selected?.coverageId?'coverage:'+selected.coverageId:currentId;
  const models=precisionAssumptions(project);
  const mode=select(root,'Check','precision-mode',{sampling:'Sampling & event convergence',coverage:'Coverage grid & timing',integration:'Numerical trajectory & uncertainty'},
    grids.some(n=>n.id===coverageId)?'coverage':advanced.some(n=>n.id===currentId)||!fields.length&&advanced.length?'integration':!fields.length&&grids.length?'coverage':'sampling');
  const controls=el(root,'div'),actions=el(root,'div','','sd-actions'),output=el(root,'div');
  const assumptions=el(root,'div','','sd-summary');
  el(assumptions,'strong','Scenario assumptions · '+models.rows.length+' spacecraft');
  for(const text of models.warnings)el(assumptions,'p',text,'sd-warning');
  el(assumptions,'div',models.common);
  for(const row of models.rows){
    const d=el(assumptions,'details');
    d.open=row.id===currentId||models.rows.length<=2;
    const summary=el(d,'summary',row.name+' · '+row.provider,'sd-sample');summary.style.cursor='pointer';
    el(d,'div',row.orientation);
    if(row.model)el(d,'div',row.model);
  }
  let worker,options;
  const run=btn(actions,'Compare',start,'primary'),stop=btn(actions,'Stop',()=>cancel('Calculation stopped.'));
  const observer=new MutationObserver(()=>{if(!root.isConnected){cancel();observer.disconnect();}});
  observer.observe(w.shell,{childList:true});observer.observe(w.shell.parentNode,{childList:true});
  function cancel(message=''){
    worker?.terminate();worker=null;run.disabled=false;stop.hidden=true;w.notice.textContent=message;
  }
  function reset(){
    cancel();output.replaceChildren();
    const numerical=mode.value==='integration',coverage=mode.value==='coverage',list=numerical?advanced:coverage?grids:fields;
    controls.replaceChildren();
    run.hidden=!list.length;
    if(!list.length){
      el(controls,'p',coverage?'Add a grid to a coverage definition. Named targets already use refined events.':numerical?'Insert a designed spacecraft and select Advanced under Propagator.':'Create a scalar, vector, condition, interval or report in Analysis Workbench to compare steps.','sd-source');
      return;
    }
    const source=select(controls,numerical?'Spacecraft':coverage?'Coverage definition':'Report or field','precision-source',
      Object.fromEntries(list.map(n=>[n.id,n.name+' · '+n.type])),coverage?coverageId:currentId);
    const panel=el(controls,'div');
    function setup(){
      cancel();output.replaceChildren();panel.replaceChildren();
      const item=graph.items.get(source.value);
      const pair=el(panel,'div','','sd-pair');
      if(coverage){
        const {grid,stepSeconds}=item.definition.settings;
        const axes={};
        if(grid.spacing>=2*MIN_CELL_DEG)axes.spacing='Halve spacing · '+grid.spacing+'° → '+grid.spacing/2+'°';
        if(grid.mode!=='refined'){
          if(stepSeconds>=10)axes.time='Halve time step · '+stepSeconds+' s → '+Math.round(stepSeconds/2)+' s';
          axes.refine='Compare sampled timing to refined events';
        }
        if(!Object.keys(axes).length){
          run.disabled=true;
          el(panel,'p','This grid uses refined timing and has no room to halve spacing above the 0.05° minimum. Start at 0.1° or more.','sd-warning');return;
        }
        const axis=select(panel,'Refine one parameter','precision-axis',axes);
        const save=select(panel,'Changed cell export','precision-cells',{all:'Include locations and values',counts:'Counts only · lower memory'},
          coverageGridCount(grid)*item.definition.figures.length>50000?'counts':'all');
        const preview=el(panel,'div','','sd-source');
        function estimate(){
          const base={...coverageInputs(project,item.definition),sensitivity:false};
          const candidate={...base,grid:{...base.grid}};
          if(axis.value==='spacing')candidate.grid.spacing/=2;
          else if(axis.value==='time')candidate.stepSeconds=Math.round(base.stepSeconds/2);
          else candidate.grid.mode='refined';
          const a=coverageEstimate(base),b=coverageEstimate(candidate);
          preview.textContent=a&&b?'Original + refined · '+(a.checks+b.checks).toLocaleString()+
            ' nominal checks · refined working set '+b.memoryLabel+' before change details. Extra rows can increase export memory.':'No centers in one grid.';
        }
        axis.onchange=estimate;estimate();
        options=()=>({kind:'coverage',id:item.id,axis:axis.value,saveCells:save.value==='all'});
      }else if(numerical){
        const r=item.record,bounds=trajectoryBounds(r);
        const lo=Math.max(project.start,bounds.analysisStart,r[2]),hi=Math.min(project.end,bounds.end);
        if(hi<=lo){
          run.disabled=true;
          el(panel,'p','The spacecraft has no forward integration arc inside this scenario. Check its epoch, numerical arc and pinned environment.','sd-warning');
          return;
        }
        const dt=t=>stamp(t).slice(0,-1);
        const end=input(pair,'Compare at UTC','precision-end',dt(Math.min(hi,lo+DAY)),'datetime-local',{min:dt(lo),max:dt(hi),step:.001});
        const quick=el(pair,'div','','sd-actions');
        for(const [text,t] of [['Cursor',null],['+1 d',r[2]+DAY],['End',hi]])
          btn(quick,text,()=>{output.replaceChildren();cancel();end.value=dt(t??ctx.time());}).disabled=t!=null&&(t<lo||t>hi);
        let spread;
        if(!r[16].sequence)spread=select(panel,'Initial state uncertainty','precision-spread',{no:'Skip',yes:'Include first-order spread · up to 12 more integrations'});
        el(panel,'div','Reintegrate with 10× tighter relative tolerance and half the maximum step, subject to solver limits of 1e−12 and 30 s.','sd-source');
        options=()=>({kind:'integration',id:item.id,time:Date.parse(end.value+'Z'),uncertainty:spread?.value==='yes'});
      }else{
        const seed=launch.id===item.id?launch:{};
        const {stepSeconds:step,eventStep}=samplingTiming(project,item);
        const sample=input(pair,'Sampling step · s','precision-step',seed.stepSeconds??step,'number',{min:.1,max:86400,step:.001});
        const bracket=input(pair,'Event search step · s','precision-event',seed.eventStep??eventStep,'number',{min:.1,max:86400,step:.001});
        const axis=select(panel,'Refine','precision-sampling-axis',{both:'Halve both steps',event:'Halve event search only',sample:'Halve sampling only'},seed.axis??'both');
        const limit=input(panel,'Allowed event boundary shift · s','precision-boundary',project.workspace?.calculation?.boundaryTolerance??.001,'number',{min:.001,max:86400,step:.001});
        el(panel,'div','Compare the selected steps with fixed inputs and gates. The tolerance tests boundary drift at 1 ms resolution. Input uncertainty is separate. Vectors use magnitude.','sd-source');
        options=()=>({kind:'sampling',id:item.id,axis:axis.value,stepSeconds:sample.valueAsNumber,eventStep:bracket.valueAsNumber,boundaryTolerance:limit.valueAsNumber});
      }
      panel.oninput=()=>{cancel();output.replaceChildren();};
    }
    source.onchange=setup;setup();
  }
  mode.onchange=reset;reset();
  function start(){
    for(const c of controls.querySelectorAll('input'))if(!c.reportValidity())return;
    cancel();output.replaceChildren();
    const request=options(),id=request.id;
    const key=graph.signature(id,null);
    const current=()=>ctx.graph.items.has(id)&&ctx.graph.signature(id,null)===key;
    if(!current()){w.notice.textContent='The scenario changed. Reopen Accuracy & convergence.';return;}
    const job=worker=monitorCompute(budgetWorker(new URL('./studio-precision.mjs',import.meta.url),'Resolution check',{workerMiB:96}));
    run.disabled=true;stop.hidden=false;w.notice.textContent='Comparing settings…';
    worker.onerror=()=>{if(worker===job)cancel('The convergence worker could not load.');};
    worker.onmessage=({data:{result,error}})=>{
      if(worker!==job)return;
      cancel(error??'');
      if(error)return;
      if(!current()){w.notice.textContent='Inputs changed. Reopen Accuracy & convergence.';return;}
      showResult(ctx,output,result);
      const manifest=()=>({...result.run,state:current()?'current':'stale'});
      const row=el(output,'div','','sd-actions');
      if(result.kind==='coverage'){
        if(result.changes.rows.length)btn(row,'Changed cells…',async()=>{
          const {openExport}=await import('./studio-export.mjs');
          openExport({title:'Coverage resolution differences',filename:'coverage-cell-changes',
            rows:[result.changes.columns,...result.changes.rows],metadata:{
              run:manifest(),request,settings:result.settings,cost:result.cost,totals:result.changes.totals}});
        });
        const save=btn(row,'Save refined coverage',async()=>{
          if(!current()){w.notice.textContent='Inputs changed. Reopen Accuracy & convergence.';return;}
          const p=structuredClone(ctx.snapshot()),source=p.coverageDefinitions.find(d=>'coverage:'+d.id===id);
          const copy={...source,settings:result.settings,sweep:null,id:'grid-'+newId(),name:source.name.slice(0,62)+' · refined'};
          p.coverageDefinitions.push(copy);
          await change(p,'coverage:'+copy.id,'Add refined coverage');
          save.disabled=true;w.notice.textContent='Saved '+copy.name+' as a separate definition without a sweep.';
        });
      }
      if(result.refined){
        const save=btn(row,'Save refined report',async()=>{
          if(!current()){w.notice.textContent='Inputs changed. Reopen Accuracy & convergence.';return;}
          const p=structuredClone(ctx.snapshot());p.lab??=structuredClone(ctx.graph.lab);
          const source=p.lab.reports.find(r=>r.id===id)??{channels:[id],view:'plot'};
          const copy={...source,...result.refined,id:'report-'+newId(),name:result.title.slice(0,90)+' · refined'};
          p.lab.reports.push(copy);
          await change(p,copy.id,'Add refined report');
          save.disabled=true;w.notice.textContent='Saved '+copy.name+' in Reports.';
        });
        btn(row,'Refine again',()=>{
          controls.querySelector('[name=precision-step]').value=result.refined.stepSeconds;
          controls.querySelector('[name=precision-event]').value=result.refined.selection.eventStep;
          start();
        }).disabled=(request.axis!=='event'&&result.refined.stepSeconds<.2)||(request.axis!=='sample'&&result.refined.selection.eventStep<.2);
      }
      btn(row,'Export comparison JSON',async()=>{
        const {download}=await import('./studio-plot.mjs');
        download(JSON.stringify({request,result:{...result,run:manifest()},models},null,2),'accuracy-comparison-'+result.run.revision+'.json','application/json');
      });
      el(output,'p','Comparison exports include original model inputs, which may contain locations and trajectories.','sd-source');
    };
    worker.postMessage({compute:getCompute(),project:{...project,workspace:{...project.workspace,desk:undefined}},options:request});
  }
}
