// Private child of orbital_field.py. Only data crosses stdin/stdout. There
// are no path, module-loading, source-evaluation or network commands.
import { readSync, writeSync } from 'node:fs';
import * as satellite from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {
  createVehicle, createScenario, validateScenario, exportScenario, importScenario,
  createStateEvaluator, analyzeOrbit, conditionIntervals, sampleScalar, trajectoryBounds,
  coverageDefinition, runStudy, exportReport, importReport, compareReports,
  union, intersect, minDuration,
} from './analysis.mjs';
import { studioExample, compileRecipe } from './public/studio-script.mjs';
import { newEngine, buildGraph, reportCSV } from './public/lab-engine.mjs';
import { solveLabTrade, labTradeProject, labTradeCSV } from './public/lab-trade.mjs';
import { createEvaluator, operations, componentTemplates } from './public/components.mjs';
import { solveTrade } from './public/trades.mjs';
import {precisionStudy} from './public/studio-precision.mjs';
import {applyActions,orbitOem,replayStudy} from './public/analysis-api.mjs';

// The JS event solver calls back synchronously at irregular refinement times.
// Keep a single ordered request in flight and allow a value reply at each probe.
const chunk=Buffer.allocUnsafe(65536);
let buffer = Buffer.alloc(0);
function readLine() {
  const parts=[];
  let length=0;
  for (;;) {
    if (!buffer.length) {
      const count=readSync(0,chunk,0,chunk.length,null);
      if (!count) return null;
      buffer=chunk.subarray(0,count);
    }
    const i=buffer.indexOf(10);
    if (i>=0) {
      parts.push(buffer.subarray(0,i));
      buffer=buffer.subarray(i+1);
      return JSON.parse(Buffer.concat(parts).toString('utf8'));
    }
    length+=buffer.length;
    if (length>128*1024*1024) throw new Error('Request exceeds 128 MiB.');
    parts.push(Buffer.from(buffer));
    buffer=Buffer.alloc(0);
  }
}
function send(value) {
  const bytes=Buffer.from(JSON.stringify(value)+'\n');
  let offset=0;
  while(offset<bytes.length) offset+=writeSync(1,bytes,offset,Math.min(65536,bytes.length-offset));
}
function callback(state) {
  send({probe:state});
  const response=readLine();
  if(!response||response.cancel||!Object.hasOwn(response,'value'))throw new Error('Python callback cancelled.');
  return response.value;
}

const engine=newEngine(satellite,astronomy);
let project;
function select(p) {
  buildGraph(p); // Validate operation, reference and report types before commit.
  project=p;
  return p;
}
function obj(id,kind) {
  if (kind==='satellite'&&Array.isArray(id))return id;
  if (kind==='point'&&id&&typeof id==='object')return id;
  const row=kind==='satellite'
    ?project.records.find(r=>r[0]===String(id).replace(/^sat:/,''))
    :project.targets.find((p,i)=>(p.id??'target-'+i)===String(id).replace(/^point:/,''));
  if(!row)throw new Error('Unknown '+kind+' '+id+'.');
  return row;
}
function windowOf(r) {
  const start=r.start??project.start,end=r.end??project.end;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||!Number.isSafeInteger(end-start)||
      Math.max(Math.abs(start),Math.abs(end))>8640000000000000)
    throw new Error('Choose a valid UTC window with the stop after the start.');
  const stepSeconds=r.stepSeconds??10;
  if(!Number.isFinite(stepSeconds)||stepSeconds<.001||stepSeconds>86400)
    throw new Error('Choose a step from 0.001 to 86400 seconds.');
  return {start,end,stepSeconds};
}
function orbitRequest(r) {
  const record=obj(r.satellite,'satellite');
  const target=r.target==null?undefined:obj(r.target,'point');
  if(r.op==='state')return createStateEvaluator(record,target)(r.time??project.time);
  const {start,end,stepSeconds}=windowOf(r);
  if(r.op==='access') {
    if (!target)throw new Error('Choose a ground point for access analysis.');
    return analyzeOrbit(record,target,start,{end,minElevation:r.minElevation??project.mask});
  }
  const bounds=trajectoryBounds(record),step=Math.round(1000*stepSeconds);
  const from=Math.max(start,bounds.analysisStart),until=Math.min(end,bounds.end);
  const count=Math.ceil((until-from)/step);
  if(r.op==='scalar'&&count>250000)throw new Error('Over 250,000 samples. Use a longer step or a shorter window.');
  if(r.op==='states') {
    if(count>50000)throw new Error('Request up to 50,000 states at a time. Use a longer step or split the window.');
    const at=createStateEvaluator(record,target);
    const rows=[];
    for(let t=from;t<until;t+=step)rows.push(at(t));
    return rows;
  }
  const operation=r.op==='condition'?conditionIntervals:sampleScalar;
  return operation({record,target,start,end,stepSeconds},callback);
}
async function dispatch(r) {
  switch(r.op) {
    case 'vehicle':return createVehicle(r.options);
    case 'schema':return {operations,templates:componentTemplates};
    case 'create':return select(createScenario(r.options));
    case 'example':return select(await studioExample());
    case 'replay':return replayStudy(r.text,satellite,astronomy);
    case 'load':return select(importScenario(r.text));
    case 'use':return select(validateScenario(r.project));
    case 'csv':return reportCSV(r.result,r.events);
    case 'labTradeCSV':return labTradeCSV(r.result);
    case 'reportExport':return exportReport(r.report,{includePrivate:r.includePrivate});
    case 'reportImport':return importReport(r.text);
    case 'compare':return compareReports(r.a,r.b);
    case 'union':return union(...r.sets);
    case 'intersect':return intersect(...r.sets);
    case 'minDuration':return minDuration(r.rows,r.milliseconds);
  }
  if(!project)throw new Error('Create or load a scenario first.');
  switch (r.op) {
    case 'save':return exportScenario(project,{includePrivate:r.includePrivate});
    case 'oem':return orbitOem(project,r.id,r.options,satellite);
    case 'actions':{
      const edited=applyActions(project,r.document,satellite);
      const result=edited.request?engine.run(edited.project,edited.request):null;
      return {...edited,project:select(edited.project),result};
    }
    case 'recipe': {
      const {project:p,request,...details}=compileRecipe(project,r.source);
      const result=request?engine.run(p,request):null;
      return {...details,project:select(p),result};
    }
    case 'graph': {
      const g=buildGraph(project);
      return [...g.items.values()].map(({id,name,type,op})=>({
        id,name,type,op,unit:g.objects.has(id)?g.unit(id):'',inputs:g.inputs.get(id),users:g.users.get(id)??[],
      }));
    }
    case 'precision':return precisionStudy(project,r.options,satellite,astronomy);
    case 'explain':case 'at':case 'run':return engine.run(project,{id:r.id,mode:r.op,time:r.time,stepSeconds:r.stepSeconds});
    case 'intervals': {
      const {start,end,stepSeconds}=windowOf(r);
      const {objects}=buildGraph(project);
      return createEvaluator({project,objects,library:satellite,astronomy}).intervals(r.id,start,end,stepSeconds);
    }
    case 'state':case 'states':case 'scalar':case 'condition':case 'access':return orbitRequest(r);
    case 'labTrade':return solveLabTrade(project,r.recipe,satellite,astronomy);
    case 'labTradeProject':return labTradeProject(project,r.recipe,r.index,satellite,undefined,astronomy);
    case 'study': {
      const {report,figures}=runStudy(project,r.definition??project.activeCoverageId);
      return {report,figures};
    }
    case 'trade': {
      const ref=r.definition??project.activeCoverageId;
      const def=typeof ref==='object'&&ref?ref:project.coverageDefinitions?.find(d=>d.id===ref);
      if(!def?.sweep)throw new Error('Select a coverage definition with a sweep.');
      const {cases,...result}=solveTrade(project,coverageDefinition(def),satellite);
      return r.includeCases?{...result,cases}:result;
    }
    default:throw new Error('Unknown request.');
  }
}

for (;;) {
  const request=readLine();
  if(request===null)break;
  try {
    send({result:await dispatch(request)});
  } catch(error) {
    send({error:error.message??String(error)});
  }
}
