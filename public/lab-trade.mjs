// Component design studies. Only a recipe and the compact case summaries travel
// across the worker boundary. All cases start from the same graph snapshot.
import { buildGraph, isEvent,bindAttitudeInputs } from './lab-engine.mjs';
import {linkedFields} from './rf-equipment.mjs';
import { operations, createEvaluator, validateComponent } from './components.mjs';
import { rankTrade, tradeSensitivity, tradeStatistics, tradeSummary, metricValue, varyOrbit, shellRecords } from './trades.mjs';
import { coverageInputs, coverageWithOverrides, tradeMetrics, PARAMETERS, DISCRETE, MIN_CELL_DEG, MAX_SHELL_ASSETS } from './definitions.mjs';
import {computeCoverage,workerRuntime,withCoverageRuntime} from './coverage.mjs';
import {EARTH_MU,attachTrajectory,withStudyArcs} from './trajectory.mjs';
import { csvTable } from './figures.mjs';
import { createScenario, validateScenario } from './scenarios.mjs';
import {bindPointingTargets} from './attitude-program.mjs';
import {nativeParameters,assignNative,paramRef,paramUnit} from './studio-data.mjs';
import {createVehicle} from './vehicles.mjs';
import {correlate,patternSearch,targetError,metricLimits} from './studio-optimizer.mjs';
import {defineAccess,readAccess} from './studio-catalog.mjs';
import {deliveryControls,normalizeDelivery,withDeliveryValue} from './delivery.mjs';

import {designSeries,experiment,experimentBatches,revisionOf} from './experiment.mjs';
const check=(ok,msg)=>{if(!ok) throw new Error(msg);};
const numeric={min:'Minimum',max:'Maximum',mean:'Time mean',rms:'RMS',initial:'Initial',final:'Final'};
const events={coverage:'Time active',duration:'Duration',count:'Count',longest:'Longest event',longestGap:'Longest gap'};
const units={coverage:'%',duration:'s',count:'events',longest:'s',longestGap:'s'};
export const measureUnit=(field,stat)=>field?.statUnits?.[stat]??units[stat]??field?.unit??'';
export const samplingMethods={grid:'Full grid',latin:'Latin hypercube','monte-carlo':'Monte Carlo',correlated:'Correlated Monte Carlo',optimize:'Constrained search'};

const propagators={'two-body':'Two body',j2:'J2',j3:'J3',advanced:'Advanced'};
const shellControls={
  planes:[1,MAX_SHELL_ASSETS,''],perPlane:[1,MAX_SHELL_ASSETS,''],phase:[0,360,'°'],altitudeKm:[.001,undefined,'km'],
  inclination:[0,180,'°'],propagator:[undefined,undefined,'',propagators]
};
export function studyShell(node,settings={}){
  const {mode='extend',planes=2,perPlane=3,phase=0,altitudeKm=550,inclination=53,propagator='two-body'}=settings;
  return {node,mode,planes,perPlane,phase,altitudeKm,inclination,propagator};
}
const validInput=(field,v)=>field.type==='select'?typeof v==='string'&&Object.hasOwn(field.options,v):
  Number.isFinite(v)&&(!field.integer||Number.isInteger(v))&&v>=(field.min??-Infinity)&&v<=(field.max??Infinity);
const inDesign=(axis,v)=>axis.values?axis.values.includes(v):
  Number.isFinite(v)&&v>=axis.min&&v<=axis.max&&(!axis.integer||Number.isInteger(v));

import {gimbalKeys} from './gimbal.mjs';
import {appliesToAntenna} from './rf-paths.mjs';
export function labTradeOptions(graph,shells=[]) {
  const inputs=[],outputs=[];
  const counts=new Map();
  for(const node of graph.objects.values())if(node.op)counts.set(node.name,1+(counts.get(node.name)??0));
  for(const node of graph.objects.values()) {
    if(!node.op)continue;
    const name=counts.get(node.name)>1?node.name+' ['+node.id+']':node.name;
    for(const item of operations[node.op].params) {
      if(node.op==='mountMotion'&&(node.params.mountModel!=='joints'&&gimbalKeys.includes(item.key)||item.key==='mountModel'||node.params.mountModel==='joints'&&item.key==='limitFrame'))continue;
      if(node.op==='rfAntenna'&&!appliesToAntenna(node,item.key))continue;
      if(node.op==='pntClock'&&item.key==='quantity')continue; // Keep the output dimension fixed across cases.
      if(node.op==='downlinkRate'&&linkedFields(node.refs).includes(item.key))continue;
      if(node.op==='downlinkRate'&&(
        ['txGainDbi','txTilt','txRoll','txOffset'].includes(item.key)&&(node.refs.txAntenna||node.downlink?.txAntenna)||
        ['rxGainDbi','rxTilt','rxRoll','rxOffset'].includes(item.key)&&(node.refs.rxAntenna||node.downlink?.rxAntenna)||
        ['minElevation','rainRate','rainHeightKm','zenithDb'].includes(item.key)&&graph.objects.get(node.refs.satellite)?.record&&graph.objects.get(node.refs.station)?.record||
        ['noiseFigureDb','feederK'].includes(item.key)&&node.downlink?.noiseModel!=='figure'||
        ['txGainDb','txSatDbw'].includes(item.key)&&node.downlink?.transmitter!=='amplifier'||
        ['symbolsMbaud','implementationDb','rolloff'].includes(item.key)&&node.downlink?.service==='passive'||
        ['signalWidthMHz','minSnrDb'].includes(item.key)&&node.downlink?.service!=='passive'))continue;
      if(!['number','select'].includes(item.type)||node.refs?.[paramRef(item.key)])continue;
      const value=node.params?.[item.key]??node.downlink?.[item.key]??item.default;
      const unit=paramUnit(node,item.key,graph.unit);
      const access=graph.objects.get(node.owner)?.relationship;
      const mask=access&&node.id===node.owner+'-limit';
      const device=graph.objects.get(node.owner);
      const lens=device?.device&&node.id===node.owner+'-cone';
      const internal=!!(access&&!mask&&!(node.id===node.owner+'-geometry'&&item.key==='maxRangeKm')||
        device?.device&&node.op==='mountAxis'&&(item.key==='axis'||node.id===node.owner+'-horizontal')||
        lens&&node.params.shape==='custom'&&['halfHeight','halfCone'].includes(item.key));
      const label=lens?device.name+' · '+item.label:node.op==='constant'?name:name+' · '+item.label;
      inputs.push({...item,node:node.id,value,unit,internal,...(mask?{min:0,max:89.999}:{}),
        label:label+(unit&&!item.label.includes(' · '+unit)?' · '+unit:'')});
    }
    const vector=node.type==='vector';
    outputs.push({node:node.id,label:name+(vector?' · Magnitude':''),stats:isEvent(node)?events:numeric,unit:graph.unit(node.id)});
  }
  for(const node of graph.objects.values())if(!node.op)inputs.push(...nativeParameters(node).filter(f=>!f.readOnly));
  for(const node of graph.objects.values())if(node.point){
    const limits=graph.endpointLimits[node.id]??{};
    for(const [key,label,unit,max] of [['mask','Station elevation','°',89.999],['maxRangeKm','Station range','km',Infinity]])
      inputs.push({node:node.id,key,type:'number',unit,label:node.name+' · '+label+' · '+unit,
        value:limits[key]??0,min:0,max});
  }
  for(const item of graph.items.values())if(item.definition){
    const {definition:d,id:node}=item,s=d.settings;
    const members=graph.inputs.get(node).map(id=>graph.objects.get(id));
    const fleet=members.filter(n=>n?.record).map(n=>n.record);
    const shell=shells.find(a=>a.node===node);
    function axis(key,min,max,unit='',value=s[key],options,extra={}){
      inputs.push({node,key,type:options?'select':'number',unit,label:d.name+' · '+(extra.shell?'Shell · ':'')+PARAMETERS[key],
        value,min,max,integer:DISCRETE.includes(key),...(options&&{options}),...extra});
    }
    axis('mask',0,89.999,'°');
    for(const field of deliveryControls(s.delivery)){
      inputs.push({...field,node,type:'number',label:d.name+' · '+field.label+' · '+field.unit});
    }
    const separate=!s.sensorId&&!s.assets;
    if(s.attitude!=='track'&&(shell||separate||item.members?.some(m=>!m.sensorId&&!m.chainId)))axis('halfCone',.001,90,'°');
    if(shell)for(const [key,[min,max,unit,options]] of Object.entries(shellControls)){
      axis(key,min,max,unit,shell[key],options,{shell:true});
    }
    if(!s.grid&&!members.some(n=>n?.point))continue;
    if(shell||fleet.length)axis('requiredCount',1,shell?MAX_SHELL_ASSETS+(shell.mode==='extend'?fleet.length:0):item.capacity??fleet.length);
    if(!shell&&separate&&fleet.length)axis('fleetSize',1,fleet.length,'',fleet.length);
    if(s.grid){
      axis('spacing',MIN_CELL_DEG,90,'°',s.grid.spacing);
      if(s.grid.mode!=='refined')axis('stepSeconds',1,600,'s');
    }
    if(!shell&&fleet.length&&fleet.every(r=>r[16]?.kind==='ideal'&&!r[16].samples&&r[16].insertion==null)){
      // A shared level sets every selected orbit. Preserve the heterogeneous
      // source for baseline evaluation and avoid inventing a numeric delta.
      const shared=(key,read)=>{const values=fleet.map(read),[min,max,unit,options]=shellControls[key];
        axis(key,min,max,unit,values[0],options,{mixed:values.some(v=>v!==values[0])});};
      if(fleet.every(r=>r[4]<1e-10))
        shared('altitudeKm',r=>Math.cbrt(EARTH_MU/(2*Math.PI*r[3]/86400)**2)-6378.137);
      shared('inclination',r=>r[5]);
      shared('propagator',r=>r[16].propagator);
    }
    if(!shell&&!fleet.length)continue;
    const statUnits={meanCoveragePct:'%',longestGapS:'s',meanEclipseS:'s',spacecraft:''};
    for(const f of d.figures){statUnits['figure:'+f.id]=f.unit;statUnits['satisfied:'+f.id]='%';}
    const stats=tradeMetrics(d.figures);
    if(fleet.some(r=>r[16]?.sequence)){
      stats.fuelUsedKg='Fleet propellant consumed since mission start';
      stats.minReserveKg='Least propellant remaining at window end';
      statUnits.fuelUsedKg=statUnits.minReserveKg='kg';
    }
    for(const k of Object.keys(stats))if(statUnits[k]&&stats[k].endsWith(statUnits[k]))
      stats[k]=stats[k].slice(0,-statUnits[k].length).replace(/\s*·?\s*$/,'');
    outputs.push({node,label:'Coverage · '+d.name,stats,statUnits,coverage:true});
  }
  return {inputs,outputs};
}

// Import a saved coverage design, keeping its sampling order and limits.
export function coverageRecipe(graph,node) {
  const d=graph.items.get(node)?.definition,s=d?.sweep;
  check(s,'Save a sweep on the coverage definition first.');
  const shells=s.constellation?[studyShell(node,{...s.constellation,mode:'replace'})]:[];
  const fields=labTradeOptions(graph,shells).inputs.filter(f=>f.node===node);
  const dimensions=(s.dimensions??[s]).map(({parameter:key,values,min,max})=>{
    check(fields.some(f=>f.key===key),'Use the Coverage editor for '+PARAMETERS[key]+' with these assets or grid settings.');
    check(key!=='halfCone'||d.settings.attitude!=='track','Target tracking has no cone limit. Choose a fixed pointing law.');
    return {node,key,...(values?{values}:{min,max})};
  });
  const metrics=(s.objectives??[{metric:'meanCoveragePct',direction:'max'}]).map(({metric:stat,direction})=>({node,stat,direction}));
  for(const {metric:stat,relation,threshold} of s.constraints??[]){
    let m=metrics.find(r=>r.stat===stat);
    if(!m){m={node,stat};metrics.push(m);}
    if(m.relation)(m.limits??=[]).push({relation,threshold});
    else Object.assign(m,{relation,threshold});
  }
  return labTradeRecipe(graph,{method:s.method,samples:s.samples,seed:s.seed,dimensions,metrics,shells,continueOnError:true});
}

// Canonical, label-free recipe. IDs can include dots and colons, so references
// always have two explicit fields and ranking uses local opaque column indices.
export function labTradeRecipe(graph,data) {
  check(data && (data.version===1 || data.version===undefined),'Unsupported component trade version.');
  const rawShells=data.shells??[];
  check(Array.isArray(rawShells)&&new Set(rawShells.map(s=>s?.node)).size===rawShells.length,
    'Choose a separate coverage definition for each shell.');
  const shells=rawShells.map(raw=>{
    const settings=graph.items.get(raw?.node)?.definition?.settings;
    check(settings,'Choose a coverage definition for the generated shell.');
    const shell=studyShell(raw.node,raw);
    check(shell.mode==='extend'||shell.mode==='replace'&&!settings.sensorId&&!settings.assets,
      'Extend mounted assets with a shell or choose an independent coverage definition.');
    return shell;
  });
  const {inputs,outputs}=labTradeOptions(graph,shells);
  for(const field of inputs.filter(f=>f.shell))check(validInput(field,field.value),'Check '+field.label+'.');
  const {method='grid',samples=24,seed=42,stepSeconds=30,eventStep}=data;
  const large=data.large===true;
  check(typeof method==='string'&&Object.hasOwn(samplingMethods,method),'Choose a sampling method.');
  check(Number.isSafeInteger(samples)&&samples>0,'Use a positive whole number of draws.');
  check(Number.isSafeInteger(seed)&&seed>=0&&seed<=4294967295,'Use a whole seed from 0 to 4294967295.');
  check(Number.isFinite(stepSeconds)&&stepSeconds>=.1&&stepSeconds<=86400,'Use an output step from 0.1 to 86400 seconds.');
  check(eventStep===undefined||Number.isFinite(eventStep)&&eventStep>=.1&&eventStep<=86400,
    'Use an event search step from 0.1 to 86400 seconds or leave it blank to follow the output step.');
  check(Array.isArray(data.dimensions)&&data.dimensions.length>0,'Choose at least one input to vary.');
  const seen=new Set();
  let count=1;
  const dimensions=data.dimensions.map((axis,i)=>{
    const field=inputs.find(f=>f.node===axis?.node&&f.key===axis.key);
    check(field,'Missing or unsupported parameter on input '+(i+1)+'.');
    check(!seen.has(field),'Use each input once. Check '+field.label+'.');
    seen.add(field);
    const {node,key}=field;
    const valid=v=>validInput(field,v);
    const {values,min,max}=axis;
    if(values===undefined) {
      check(!field.integer||method!=='correlated'||i>=2,'Use continuous ranges for the first two correlated inputs.');
      check(method!=='grid'&&field.type==='number'&&valid(min)&&valid(max)&&max>min&&Number.isFinite(max-min),
        'Check the range for '+field.label+'. Grids require explicit levels.');
      return {node,key,min,max,...(field.integer&&{integer:true})};
    }
    check(Array.isArray(values)&&values.length>0&&values.every(valid)&&
      new Set(values).size===values.length,'Use distinct, valid levels for '+field.label+'.');
    count*=values.length;
    check(method!=='grid'||Number.isSafeInteger(count),'Grid cardinality exceeds exact integer indexing.');
    return {node,key,values:[...values]};
  });
  const orbitOwners=new Set();
  for(const {node,key} of dimensions){
    if(!graph.items.get(node).definition||shells.some(s=>s.node===node)||
      !['altitudeKm','inclination','propagator'].includes(key))continue;
    for(const id of graph.inputs.get(node).filter(id=>graph.objects.get(id)?.record)){
      const slot=id+'#'+key;
      const overlap=k=>k===key||key==='altitudeKm'&&['perigeeKm','apogeeKm','semiMajorAxisKm','eccentricity'].includes(k)||
        key==='propagator'&&k.startsWith('force_');
      check(!orbitOwners.has(slot)&&!dimensions.some(d=>d.node===id&&overlap(d.key)),
        'Choose a single control for '+graph.objects.get(id).name+' · '+PARAMETERS[key]+'.');
      orbitOwners.add(slot);
    }
  }
  check(Array.isArray(data.metrics)&&data.metrics.length>0,'Choose at least one measure.');
  let objectives=0;
  const unique=new Set();
  const metrics=data.metrics.map((m,i)=>{
    const {node,stat,key,direction=null,relation=null,threshold}=m??{};
    check(typeof stat==='string','Select a statistic for measure '+(i+1)+'.');
    const metric={node,stat,direction};
    if(stat==='parameter') {
      check([...seen].some(f=>f.node===node&&f.key===key&&f.type==='number'),'Choose a numeric input that varies in this study.');
      metric.key=key;
    } else {
      const output=outputs.find(o=>o.node===node);
      check(output&&Object.hasOwn(output.stats,stat),'Choose a compatible output and statistic for measure '+(i+1)+'.');
    }
    const k=JSON.stringify([node,stat,metric.key]);
    check(!unique.has(k),'Each output statistic should appear once. Add a limit on the same row.');
    unique.add(k);
    check([null,'max','min','target'].includes(direction),'Choose minimize, maximize, target or monitor.');
    if(direction==='target'){
      check(method==='optimize','Use constrained search for target values.');
      check(stat!=='parameter'&&Number.isFinite(m.goal)&&m.tolerance>0&&Number.isFinite(m.tolerance),
        'Choose a calculated measure, target value and positive tolerance on row '+(i+1)+'.');
      Object.assign(metric,{goal:m.goal,tolerance:m.tolerance});
    }
    if(direction)objectives++;
    check((relation===null||['gte','lte'].includes(relation))&&(m.limits===undefined||Array.isArray(m.limits)),
      'Choose minimum or maximum limits.');
    const limits=metricLimits(m);
    check(limits.every(c=>['gte','lte'].includes(c?.relation)&&Number.isFinite(c.threshold)),
      'Enter finite limits on measure '+(i+1)+'.');
    if(limits.length)Object.assign(metric,{relation:limits[0].relation,threshold:limits[0].threshold});
    if(limits.length>1)metric.limits=limits.slice(1).map(({relation,threshold})=>({relation,threshold}));
    return metric;
  });
  check(objectives>=1,'Choose at least one objective to minimize or maximize.');
  if(method==='optimize'){
    check(objectives===1||metrics.filter(m=>m.direction==='target').length===objectives,
      'Choose one objective or a set of targets. Change other measures to Monitor.');
    check(samples>=4,'Allow at least four evaluations for constrained search.');
  }
  if(method==='correlated'){
    check(dimensions.length>=2&&!dimensions[0].values&&!dimensions[1].values,'Enter min..max ranges for the first two correlated inputs.');
    check(Number.isFinite(data.rho)&&Math.abs(data.rho)<=1,'Choose a correlation between −1 and +1.');
  }
  check(metrics.some(m=>m.stat!=='parameter'),'Add at least one component output.');
  const minValid=data.minValid??100;
  check(Number.isFinite(minValid)&&minValid>=0&&minValid<=100,'Minimum valid data must be between 0 and 100%.');
  // Absence means follow the sample step. Preserve that distinction when
  // saving or resuming older recipes, including their checkpoint signatures.
  return {version:1,method,samples,seed,stepSeconds:Math.round(stepSeconds*1000)/1000,
    ...(eventStep!==undefined&&{eventStep:Math.round(eventStep*1000)/1000}),dimensions,metrics,
    ...(large&&{large:true}),
    minValid,continueOnError:data.continueOnError===true,...(shells.length&&{shells}),...(method==='correlated'?{rho:data.rho}:{})};
}

export function tradeSeries(outputs){
  // A restricted scalar performs two operations. Its interval source is
  // searched even when no event statistic is requested separately.
  const series=outputs.filter(n=>!n.definition).map(n=>({id:n.id,event:isEvent(n)}));
  const known=new Set(series.map(s=>s.id));
  for(const n of outputs)if(n.op==='restrict'&&!known.has(n.refs.source)){
    series.push({id:n.refs.source,event:true,gate:true});
    known.add(n.refs.source);
  }
  return series;
}
export function seriesCost({start,end},plan){
  const cases=plan.count+1; // includes the unmodified baseline
  const checks=event=>cases*plan.series.filter(s=>s.event===event).length*
    (Math.ceil((end-start)/Math.round(1000*(event?plan.eventSeconds:plan.sampleSeconds)))+1);
  const scalarSamples=checks(false),eventProbes=checks(true);
  return {scalarSamples,eventProbes,nominalSamples:scalarSamples+eventProbes};
}
export function labTradePlan(graph,data) {
  const recipe=labTradeRecipe(graph,data);
  const {inputs,outputs}=labTradeOptions(graph,recipe.shells);
  const titles={};
  const param=({node,key})=>inputs.find(f=>f.node===node&&f.key===key).label;
  const upstream=new Set();
  const sweep={dimensions:[],objectives:[],constraints:[]};
  recipe.dimensions.forEach((d,i)=>{
    titles['p'+i]=param(d);
    sweep.dimensions.push({parameter:'p'+i});
  });
  recipe.metrics.forEach((m,i)=>{
    const metric='m'+i;
    if(m.stat==='parameter')titles[metric]=param(m);
    else {
      const output=outputs.find(o=>o.node===m.node);
      const unit=measureUnit(output,m.stat);
      titles[metric]=output.label+' · '+output.stats[m.stat]+(unit?' ('+unit+')':'');
      graph.walk(m.node).forEach(id=>upstream.add(id));
    }
    if(m.direction==='target'){
      if(!sweep.objectives.length)sweep.objectives.push({metric:'targetError',direction:'min'});
    }else if(m.direction)sweep.objectives.push({metric,direction:m.direction});
    for(const c of metricLimits(m))sweep.constraints.push({metric,...c});
  });
  const unused=recipe.dimensions.filter(d=>!upstream.has(d.node)).map(param);
  const dimensions=recipe.dimensions.map((d,i)=>{
    const f=inputs.find(f=>f.node===d.node&&f.key===d.key);
    return {...d,id:'p'+i,integer:f.integer,unit:f.unit,label:f.label,type:f.type==='select'?'string':f.integer?'integer':'number'};
  });
  const cases=designSeries({...recipe,dimensions,adjust:recipe.method==='correlated'?
    (row,random)=>correlate([row],dimensions,recipe.rho,random):null});
  const spec=experiment({domain:'workbench',method:recipe.method,seed:recipe.seed,parameters:dimensions,
    objectives:sweep.objectives,constraints:sweep.constraints,count:cases.length,measures:recipe.metrics.length,recipe});
  spec.timing={sampleSeconds:recipe.stepSeconds,eventSeconds:recipe.eventStep??recipe.stepSeconds,
    linked:recipe.eventStep===undefined,boundaryMs:1};
  spec.series=tradeSeries([...new Set(recipe.metrics.filter(m=>m.stat!=='parameter').map(m=>graph.items.get(m.node)))]);
  spec.estimate.nominalSamples=null; // window supplied at solve time
  sweep.experiment=spec;
  return {recipe,titles,sweep,unused,cases,experiment:spec};
}

// A shell belongs to a definition. Keep unrelated 'all spacecraft' definitions
// pinned to their original fleet and preserve each authored spacecraft's ID.
// Rebuild once so live reports, figures and the eventual promotion all see
// the same generated spacecraft as direct coverage outputs.
function addShells(project,recipe,values,library){
  const original=project.records.map(r=>r[0]),used=new Set(original);
  const records=[...project.records];
  const coverageDefinitions=project.coverageDefinitions.map(def=>{
    const shell=recipe.shells.find(s=>s.node==='coverage:'+def.id);
    if(!shell)return def.assetIds||def.settings.assets?def:{...def,assetIds:original};
    const fields={...shell};
    recipe.dimensions.forEach(({node,key},i)=>{
      if(node===shell.node&&Object.hasOwn(shellControls,key))fields[key]=values['p'+i];
    });
    const created=shellRecords(fields,def.window?.start??project.start,library,used);
    for(const record of created)records.push(record);
    const ids=created.map(r=>r[0]),settings={...def.settings};
    if(shell.mode==='replace')return {...def,assetIds:ids};
    if(settings.assets||settings.sensorId){
      const base=settings.assets??[{id:settings.sensorId}];
      settings.assets=[...base,...ids.map(id=>({id:'sat:'+id}))];
      delete settings.sensorId;
      return {...def,assetIds:null,settings};
    }
    return {...def,assetIds:[...(def.assetIds??original),...ids]};
  });
  return {...project,records,coverageDefinitions};
}

function vary(project,graph,recipe,values,library) {
  let adjusted;
  if(recipe.shells){
    adjusted=project=addShells(project,recipe,values,library);
    graph=buildGraph(adjusted);
  }
  // A station limit is a workspace property. Rebuild managed accesses
  // before applying independent edits to their masks and other parameters.
  const endpoints=new Map();
  recipe.dimensions.forEach(({node,key},i)=>{
    if(!graph.objects.get(node)?.point||!['mask','maxRangeKm'].includes(key))return;
    const limits=endpoints.get(node)??{mask:0,maxRangeKm:0,...graph.endpointLimits[node]};
    limits[key]=values['p'+i];endpoints.set(node,limits);
  });
  if(endpoints.size){
    adjusted={...project,workspace:{...project.workspace,constraints:{...graph.endpointLimits,...Object.fromEntries(endpoints)}}};
    for(const row of graph.lab.nodes.filter(r=>r.relationship&&[r.relationship.from,r.relationship.to].some(id=>endpoints.has(id))))
      adjusted.lab=defineAccess(adjusted,readAccess(adjusted,row.id)).lab;
    graph=buildGraph(adjusted);
  }
  const changed=new Map();
  const orbitEdits=new Map();
  const deliveryEdits=new Map();
  recipe.dimensions.forEach(({node,key},i)=>{
    if(endpoints.has(node)&&['mask','maxRangeKm'].includes(key))return;
    if(Object.hasOwn(shellControls,key)&&recipe.shells?.some(s=>s.node===node))return;
    const original=changed.get(node)??graph.items.get(node);
    const value=values['p'+i];
    if(original.definition){
      const next=structuredClone(original),def=next.definition;
      if(key==='spacing')def.settings.grid.spacing=value;
      else if(key.startsWith('delivery_')){
        if(!deliveryEdits.has(node))deliveryEdits.set(node,{});
        deliveryEdits.get(node)[key.slice(9)]=value;
      }
      else if(key==='fleetSize')def.assetIds=project.records.filter(r=>!def.assetIds||def.assetIds.includes(r[0])).slice(0,value).map(r=>r[0]);
      else if(['altitudeKm','inclination','propagator'].includes(key)){
        if(!orbitEdits.has(node))orbitEdits.set(node,{});
        orbitEdits.get(node)[key]=value;
      }else def.settings[key]=value;
      changed.set(node,next);return;
    }
    if(original.op){
      changed.set(node,{...original,params:{...original.params,[key]:value}});
      // A single physical mount drives both axes. Keep the FOV roll reference
      // in sync with a varied boresight, including on promoted designs.
      if(original.op==='mountAxis'&&graph.objects.get(original.owner)?.device&&key!=='axis'){
        for(const suffix of ['axis','setpoint','horizontal','desired-x']){
          const id=original.owner+'-'+suffix,part=changed.get(id)??graph.objects.get(id);
          if(part?.op==='mountAxis')changed.set(id,{...part,params:{...part.params,[key]:value}});
        }
      }
    }
    else{
      const next=changed.has(node)?original:structuredClone(original);
      assignNative(next.point??next.record[16].definition,key,value,next.record?.[16]);
      changed.set(node,next);
    }
  });
  for(const [node,edits] of deliveryEdits){
    const {settings}=changed.get(node).definition,keys=Object.keys(edits);
    // Check coupled values such as initial charge and capacity together.
    settings.delivery=keys.length===1?withDeliveryValue(settings.delivery,'delivery_'+keys[0],edits[keys[0]]):
      normalizeDelivery({...settings.delivery,...edits});
  }
  const objects=new Map(graph.objects);
  if(adjusted)objects.adjusted=adjusted;
  for(const [id,node] of changed){
    if(node.definition)continue;
    if(node.record){
      const r=node.record;
      check(library,'Orbit studies need the satellite propagation library.');
      node.record=createVehicle({...r[16],id:r[0],name:r[1],epoch:r[2]},library);
    }
    objects.set(id,node);
  }
  for(const [node,edits] of orbitEdits){
    const definition=changed.get(node).definition;
    const ids=definition.settings.assets?graph.items.get(node).members.map(m=>m.recordId):definition.assetIds;
    for(const row of project.records){
      if(ids&&!ids.includes(row[0]))continue;
      const id='sat:'+row[0];
      let record=objects.get(id).record;
      for(const key of ['altitudeKm','inclination','propagator'])
        if(edits[key]!=null)record=varyOrbit(record,key,edits[key],library);
      objects.set(id,{...objects.get(id),record});
    }
  }
  // Recreate target snapshots from this case, including the unchanged
  // spacecraft observing a changed site or peer. Never mutate the baseline.
  if(project.records.some(r=>r[16]?.attitudeBindings||r[16]?.attitudeInputs)){
    const records=project.records.map(original=>{
      const id='sat:'+original[0],node=objects.get(id);
      if(!node.record[16]?.attitudeProgram)return node.record;
      const record=node.record.slice();
      record[16]={...record[16]};
      objects.set(id,{...node,record});
      return record;
    });
    bindPointingTargets(records,project.targets.map((point,i)=>objects.get('point:'+(point.id??'target-'+i)).point));
    bindAttitudeInputs({...project,records},graph,objects);
  }
  for(const node of changed.values())if(node.op)validateComponent(node,objects);
  if([...changed.values()].some(n=>n.definition))objects.definitions=new Map([...changed].filter(([,n])=>n.definition).map(([k,n])=>[k,n.definition]));
  return objects;
}

function eventStats(e,id,start,end,step,minValid) {
  const {yes,known}=e.intervalSets(id,step/1000);
  const duration=rows=>rows.reduce((sum,r)=>sum+r.end-r.start,0);
  const valid=duration(known);
  if(!valid||100*valid/(end-start)<minValid)return {};
  let i=0,longest=0,gap=0;
  const trace={};
  function consider(a,b){
    if(b-a>gap){gap=b-a;trace.longestGap={start:a,end:b,label:'Longest gap within known time'};}
  }
  for(const part of known){
    let last=part.start;
    while(i<yes.length&&yes[i].start<part.end){
      const r=yes[i++];consider(last,r.start);
      if(r.end-r.start>longest){longest=r.end-r.start;trace.longest={start:r.start,end:r.end,label:'Longest event'};}
      last=r.end;
    }
    consider(last,part.end);
  }
  const ms=duration(yes);
  return {trace,coverage:100*ms/valid,duration:ms/1000,count:yes.length,longest:longest/1000,longestGap:gap/1000};
}

// Stream time-weighted statistics without allocating the plot time series.
function sampledStats(e,id,start,end,step,minValid,node,search) {
  let min=Infinity,max=-Infinity,initial,final,area=0,energy=0,valid=0;
  const restricted=node.op==='restrict';
  const {yes,known}=restricted?e.intervalSets(node.refs.source,search/1000):{yes:[{start,end}]};
  const duration=rows=>rows.reduce((n,r)=>n+r.end-r.start,0);
  // A known-false gate excludes time by design. Unknown availability and
  // missing data *inside* the gate still count against the validity threshold.
  const eligible=restricted?duration(yes)+(end-start-duration(known)):end-start;
  if(!yes.length||!eligible)return {};
  for(const w of yes){
    let previous,priorTime;
    for(let t=w.start;;t=Math.min(t+step,w.end)){
      // Integrate to the left limit of each half-open pass. Never join gaps.
      const sample=restricted?e.at(node.refs.value,Math.min(t,w.end-1)):e.at(id,t);
      const value=Array.isArray(sample)?Math.hypot(...sample):sample;
      if(Number.isFinite(value)){
        min=Math.min(min,value);max=Math.max(max,value);
        if(t===yes[0].start)initial=value;
      }
      if(Number.isFinite(previous)&&Number.isFinite(value)){
        const dt=t-priorTime;
        valid+=dt;
        area+=dt*(previous+value)/2;
        energy+=dt*(previous**2+value**2)/2;
      }
      if(t===w.end){final=value;break;}
      previous=value;priorTime=t;
    }
  }
  return !valid||100*valid/eligible<minValid?{}:
    {initial,final,min,max,mean:area/valid,rms:Math.sqrt(energy/valid)};
}

function fleetPropellant({records,end}){
  let fuelUsedKg=0,minReserveKg=Infinity;
  for(const r of records){
    const initial=r[16]?.sequence?.propellantKg;
    if(!Number.isFinite(initial))return {fuelUsedKg:null,minReserveKg:null};
    const reserve=attachTrajectory(r).mission?.at(end)?.propellantKg;
    if(!Number.isFinite(reserve))return {fuelUsedKg:null,minReserveKg:null};
    fuelUsedKg+=initial-reserve;
    minReserveKg=Math.min(minReserveKg,reserve);
  }
  return {fuelUsedKg,minReserveKg};
}

export function solveLabTrade(source,data,library,astronomy,options) {
  return withStudyArcs(()=>solveStudy(source,data,library,astronomy,options));
}

function solveStudy(source,data,library,astronomy,{signal,onProgress,onCase,prior=[],shard,priorBaseline,refinement}={}) {
  const project=validateScenario(source),{start,end}=project;
  const graph=buildGraph(project);
  const {recipe,sweep,cases,titles,unused}=labTradePlan(graph,data);
  const authored=Math.round(recipe.stepSeconds*1000);
  const step=refinement?.axis==='sample'?Math.round(authored/2):authored;
  const eventMs=Math.round((recipe.eventStep??recipe.stepSeconds)*1000);
  const search=refinement?.axis==='event'?Math.round(eventMs/2):eventMs;
  check(Math.min(search,step)>=100,'Halving this cadence would fall below 0.1 s.');
  const outputs=new Set(recipe.metrics.filter(m=>m.stat!=='parameter').map(m=>m.node));
  // Native states can be shared. Histories, expressions and interval caches
  // depend on the altered components and must be recreated for every case.
  const orbits=new Map(),cache=new Map(),fixed=new Map();
  const native=recipe.dimensions.some(d=>!graph.items.get(d.node).op);
  function evaluate(parameters,index){
    const row={index,parameters,partial:false,missing:[]};
    try {
      const all=index<0?graph.objects:vary(project,graph,recipe,parameters,library);
      const e=createEvaluator({project:all.adjusted??project,library,astronomy},native?{all}:{all,orbits,cache,fixed});
      const computed=new Map();
      for(const id of outputs) {
        const current=all.adjusted??project;
        const definition=all.definitions?.get(id)??(graph.items.get(id).definition&&current.coverageDefinitions.find(d=>'coverage:'+d.id===id));
        if(definition){
          const study={...current,records:current.records.map(r=>all.get('sat:'+r[0]).record),
            targets:current.targets.map((p,i)=>all.get('point:'+(p.id??'target-'+i)).point)};
          const projected=definition.settings.sensorId||definition.settings.assets?coverageWithOverrides(study,all):study;
          const input=coverageInputs(projected,definition);
          const result=computeCoverage({...input,sensitivity:false},library);
          const summary=tradeSummary({parameters:{},definition,index},result);
          if(summary.partial)row.missing.push(definition.name+' · incomplete orbital data');
          const values=Object.fromEntries(Object.keys(tradeMetrics(definition.figures)).map(k=>[k,metricValue(summary,k)]));
          if(recipe.metrics.some(m=>m.node===id&&['fuelUsedKg','minReserveKg'].includes(m.stat))){
            Object.assign(values,fleetPropellant(input));
            if(values.fuelUsedKg==null)row.missing.push(definition.name+' · every contributing spacecraft needs a fuel history through the window end');
          }
          computed.set(id,values);
          continue;
        }
        const event=isEvent(all.get(id));
        const stats=event?eventStats:sampledStats;
        computed.set(id,stats(e,id,start,end,event?search:step,recipe.minValid,all.get(id),search));
      }
      recipe.metrics.forEach(({node,key,stat},i)=>{
        const value=stat==='parameter'?parameters['p'+recipe.dimensions.findIndex(d=>d.node===node&&d.key===key)]:computed.get(node)[stat];
        const trace=computed.get(node)?.trace?.[stat]??(all.get(node)?.live&&e.gap(node));
        if(trace)(row.trace??={})['m'+i]=trace;
        if(!Number.isFinite(value))row.missing.push(titles['m'+i]);
        row['m'+i]=Number.isFinite(value)?value:null;
      });
      row.partial=!!row.missing.length;
    } catch(error) {
      if(index>=0&&!recipe.continueOnError)throw new Error('Case '+(index+1)+' · '+error.message);
      row.partial=true;row.error=error.message;row.missing.push(error.message);
    }
    return row;
  }
  signal?.throwIfAborted();
  const inputs=labTradeOptions(graph,recipe.shells).inputs;
  const baseline=shard?.index>0?null:priorBaseline??evaluate(Object.fromEntries(recipe.dimensions.map((d,i)=>{
    const f=inputs.find(f=>f.node===d.node&&f.key===d.key);
    return ['p'+i,f.mixed?'Mixed':f.shell?'No shell':f.value];
  })),-1);
  const completed=new Map(prior.map(r=>[r.index,r]));
  let done=0;
  function sample(parameters,index){
    signal?.throwIfAborted();
    let row=completed.get(index);
    if(!row||JSON.stringify(row.parameters)!==JSON.stringify(parameters)){
      row=evaluate(parameters,index);onCase?.(row);
    }
    onProgress?.(++done/(refinement?.locked?.length??cases.length));
    return row;
  }
  // Recheck the points actually visited by a target search. A new search
  // would conflate changes in the design with changes in numerical settings.
  const locked=refinement?.locked;
  if(locked)check(recipe.method==='optimize'&&locked.length>0&&locked.length<=cases.length&&
    locked.every(p=>recipe.dimensions.every((d,i)=>inDesign(d,p['p'+i]))),'Invalid comparison designs.');
  function stream(){
    const rows=[];
    for(const batch of experimentBatches(cases,{start:shard?.index,stride:shard?.count,signal})){
      for(const {index,parameters} of batch){
        const row=sample(parameters,index);
        if(!shard?.stream)rows.push(row);
      }
    }
    return rows;
  }
  const summaries=locked?locked.map(sample):recipe.method==='optimize'?patternSearch(recipe,cases,sample):stream();
  if(shard)return {baseline,summaries,recipe,sweep,titles,unused,start,end};
  return finishLabTrade({recipe,sweep,titles,unused,start,end,baseline,summaries});
}

export function finishLabTrade({recipe,sweep,titles,unused,start,end,baseline,summaries}){
  const primary=sweep.objectives[0].metric;
  if(primary==='targetError'){
    const scored=row=>({...row,targetError:targetError(recipe.metrics,row)});
    summaries=summaries.map(scored);baseline=scored(baseline);
    titles={...titles,targetError:'Worst error · multiples of tolerance'};
  }
  const ranked=rankTrade({sweep},summaries);
  const rows=ranked.map(row=>({...row,reasons:row.partial?row.missing.map(label=>'Incomplete '+label):
    row.reasons.map(r=>r.replace(/^m\d+/,key=>titles[key]??key))}));
  if(primary==='targetError')for(const row of rows)row.converged=row.feasible&&row.targetError<=1;
  const spec=sweep.experiment;
  const estimate=spec?.series&&seriesCost({start,end},{...spec.timing,series:spec.series,count:rows.length});
  const experiment=estimate?{...spec,estimate:{...spec.estimate,...estimate}}:spec;
  return {recipe,titles,experiment,rows,baseline,unused,start,end,primary,stats:tradeStatistics(rows,primary),sensitivity:tradeSensitivity({sweep},rows,primary)};
}

// Archived cases are measurements. Validate primitive cells against the
// packaged recipe, then rebuild the chart, ranks and statistics locally.
// Never use an imported summary as a computed case or executable checkpoint.
export function archivedStudy(project,study){
  check(study?.version===1,'Unsupported study archive.');
  const graph=buildGraph(project),{recipe,titles,sweep,unused,cases}=labTradePlan(graph,study.recipe);
  // In a grid the parameter columns alone cannot reveal an edited seed,
  // gate cadence, threshold or objective. Do not relabel old measurements.
  const saved=study.result?.experiment?.revision,measured=study.result?.recipe;
  if(saved!=null)check(saved===sweep.experiment.revision,'The study revision differs from the archived measurements. Load the recipe alone and run it again.');
  if(measured)check(revisionOf(labTradeRecipe(graph,measured))===revisionOf(recipe),
    'The measurement recipe differs from the packaged study. Load the recipe alone and run it again.');
  const {rows,start,end,baseline}=study.result??{};
  check(Array.isArray(rows)&&rows.length>0&&rows.length<=cases.length&&
    (rows.length===cases.length||recipe.method==='optimize')&&start===project.start&&end===project.end,
    'The saved window or cases differ from the packaged scenario.');
  const ids=new Set();
  function sample(raw){
    const index=raw?.index;
    check(Number.isInteger(index)&&!ids.has(index)&&(raw===baseline?index===-1:index>=0&&index<rows.length),'Check the archived case IDs.');
    ids.add(index);
    const row={index,parameters:{},missing:[],partial:raw.partial===true};
    recipe.dimensions.forEach((d,i)=>{
      const value=raw.parameters?.['p'+i];
      check((Number.isFinite(value)||typeof value==='string'&&value.length<=256)&&
        (index<0||(recipe.method==='optimize'?inDesign(d,value):cases[index]['p'+i]===value)),
        'An archived parameter differs from the saved recipe.');
      row.parameters['p'+i]=value;
    });
    recipe.metrics.forEach((_,i)=>{
      const key='m'+i,v=raw[key];
      check(Number.isFinite(v)||row.partial&&v==null,'Check archived measurement '+(i+1)+'.');
      if(v==null)row.missing.push(titles[key]);
      row[key]=v??null;
    });
    return row;
  }
  const summaries=rows.map(sample).sort((a,b)=>a.index-b.index);
  return finishLabTrade({recipe,titles,sweep,unused,start,end,summaries,baseline:sample(baseline)});
}

export function labTradeProject(source,data,index,library,actual,astronomy) {
  const original=validateScenario(source),graph=buildGraph(original);
  const {recipe,cases}=labTradePlan(graph,data);
  check(Number.isSafeInteger(index)&&cases[index],'Select a valid case.');
  let selected=cases[index];
  if(recipe.method==='optimize'){
    const values=actual??solveLabTrade(source,data,library,astronomy).rows.find(r=>r.index===index)?.parameters;
    check(values&&recipe.dimensions.every((d,i)=>inDesign(d,values['p'+i])),'Missing optimized design.');
    selected=values;
  }
  const objects=vary(original,graph,recipe,selected,library);
  const project=objects.adjusted??original;
  if(objects.definitions)project.coverageDefinitions=project.coverageDefinitions.map(d=>objects.definitions.get('coverage:'+d.id)??d);
  project.records=project.records.map(r=>objects.get('sat:'+r[0]).record);
  project.targets=project.targets.map((p,i)=>objects.get('point:'+(p.id??'target-'+i)).point);
  const authored=objects.adjusted?.lab??graph.lab;
  const profiles=new Map();
  const lab={...authored,nodes:authored.nodes.map(node=>{
    const params={...node.params};
    if(node.op==='mountAxis'&&graph.objects.get(node.owner)?.device)
      return {...node,params:{...objects.get(node.id).params}};
    for(const d of recipe.dimensions)if(d.node===node.id)params[d.key]=objects.get(node.id).params[d.key];
    // Retain one consistent design in the editable object, the underlying
    // calculation and portable JSON (including clients reading the profile).
    if(node.op==='rfAntenna')return {...node,params,antenna:{...node.antenna,...params}};
    if(node.op==='downlinkRate'){
      const downlink={...node.downlink,...params};
      profiles.set(node.id,downlink);
      return {...node,params,downlink};
    }
    return {...node,params};
  })};
  for(const n of lab.nodes)if(n.chain?.mode==='adaptive'){
    n.chain=structuredClone(n.chain);
    for(const [i,path] of n.chain.paths.entries())for(const [j,leg] of path.legs.entries()){
      const profile=profiles.get(n.id+'-path'+(i+1)+'-hop'+(j+1)+'-rate');
      if(profile)leg.profile=structuredClone(profile);
    }
  }
  const name=project.name.slice(0,103)+' · Case '+(index+1);
  const {id,updatedAt,runs,reports,...base}=project;
  return createScenario({...base,name,lab});
}

export function labTradeRows({recipe,titles,rows,start,end}) {
  const columns=Object.keys(titles).filter(k=>k.startsWith('p')||k==='targetError'||recipe.metrics[+k.slice(1)].stat!=='parameter');
  const metadata=[recipe.method,recipe.seed,recipe.stepSeconds,new Date(start).toISOString(),new Date(end).toISOString()];
  return [['Case','Method','Seed','Step s','Start UTC','End UTC','Feasible','Rank','Pareto front','Excluded by',
    ...columns.map(key=>titles[key]),'Event search s','API index'],...rows.map(r=>[r.index+1,...metadata,r.feasible,r.rank,r.front,r.reasons.join(' / '),
    ...columns.map(k=>r.parameters[k]??r[k]),recipe.eventStep??recipe.stepSeconds,r.index])];
}
export function labTradeCSV(result){return csvTable(labTradeRows(result));}

// Explicit opt-in keeps this module safe to import in other workers and Node.
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope&&new URL(import.meta.url).searchParams.has('solve')) {
  let header;
  self.onmessage=async({data:{project,recipe,shard,prior,baseline,complete,finish,compute}})=>{
    let runtime;
    try {
      if(finish){
        self.postMessage({result:finishLabTrade({...header,...finish})});
        return;
      }
      if(complete&&baseline){
        const {titles,sweep,unused}=labTradePlan(buildGraph(project),recipe);
        self.postMessage({result:finishLabTrade({recipe,titles,sweep,unused,start:project.start,end:project.end,baseline,summaries:prior})});
        return;
      }
      const [library,astronomy]=await Promise.all([import('/assets/satellite.mjs'),import('/assets/astronomy.mjs')]);
      runtime=await workerRuntime(project,compute);
      let batch=[],last=-Infinity;
      const flush=()=>{if(batch.length){self.postMessage({rows:batch,usage:runtime?.take()});batch=[];last=performance.now();}};
      const result=withCoverageRuntime(runtime,()=>solveLabTrade(project,recipe,library,astronomy,{shard,prior,priorBaseline:baseline,
        onCase:shard?row=>{batch.push(row);if(batch.length>=(compute?.studyBatch??16)||performance.now()-last>=100)flush();}:null,
        onProgress:shard?null:progress=>self.postMessage({progress})}));
      flush();
      if(!shard)self.postMessage({result});
      else{
        const {summaries,...metadata}=result;
        header=metadata;
        self.postMessage({baseline:result.baseline,usage:runtime?.stats});
      }
    } catch(error) { self.postMessage({error:error.message,usage:runtime?.stats}); }
    finally{runtime?.close();}
  };
}
