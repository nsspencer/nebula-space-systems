// Workbench channels are materialized locally, never an instruction to run
// arbitrary code. Signatures use the already-built graph to avoid recursively
// constructing another graph for a custom analysis's Workbench inputs.
import {calculationDefaults} from './workspace-view.mjs';
import {channelKey} from './run-manifest.mjs';
import {currentRuns,orderedDefinitions} from './science-model.mjs';
import {freshness} from './science-environment.mjs';
import {coordinateFields} from './science-data.mjs';
import {reviewSignature} from './science-validation.mjs';
import {scienceDigest} from './science-digest.mjs';

const check=(ok,message)=>{if(!ok)throw Error(message)};
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const text=s=>typeof s==='string'&&s.trim().length>0;
const name=s=>text(s)&&/^[A-Za-z][\w-]*$/.test(s);
const stale=msg=>Object.assign(Error(msg),{code:'STALE'});

export function rawWorkbenchRequestKey(project,graph,request,keys=new Map()){
  const {id,mode='run',stepSeconds,time}=request;
  if(time!=null&&(!Number.isSafeInteger(time)||time<project.start||time>project.end))return null;
  const item=graph.items.get(id);
  if(!item)return null;
  const t=mode==='at'||mode==='explain'||item.type==='grid'?time??project.time:null;
  const step=stepSeconds??(['intervals','routes'].includes(mode)?calculationDefaults(project).eventStep:null);
  const label=JSON.stringify([id,mode,t,step]);
  if(!keys.has(label)){
    const names=Array.from(graph.walk(id),key=>{
      const n=graph.items.get(key);
      return [key,n.name,n.record&&project.catalogPins?.[n.record[0]],n.origin?.revision];
    });
    keys.set(label,graph.signature(id,[label,names]));
  }
  return keys.get(label);
}

export function requestInputs(graph,request){
  const ids=graph.walk(request.id);
  for(const k of ['intervalId','timeId','peakId','groupId']){
    const key=request.selection?.[k];
    if(key)graph.walk(key,graph.inputs,ids);
  }
  return ids;
}

// A review can change without a new numerical run. Track those changes
// across linked Workbench publications as well as direct analysis inputs.
export function linkReviewSignature(project,analysis,graph){
  const own=reviewSignature(project.science,analysis);
  if(!own)return null;
  const links=new Map();
  for(const d of orderedDefinitions(project.science,analysis)){
    for(const {request} of d.inputs)if(request){
      for(const id of requestInputs(graph,request)){
        const link=graph.items.get(id)?.scienceLink;
        if(link)links.set(id,[link.review,link.failedDependencies]);
      }
    }
  }
  return links.size?scienceDigest([own,...links]):own;
}

// Check at the point of use, before reading cached report blocks, schedules
// or cursor previews. An unrelated stale link must not disable the workspace.
export function guardScienceInputs(graph,request){
  if(!graph.hasScienceLinks)return;
  for(const id of requestInputs(graph,request)){
    const node=graph.items.get(id);
    if(node?.scienceLink)node.guardScience(graph.objects);
  }
}
export function workbenchRequestKey(project,graph,request,keys){
  try{
    guardScienceInputs(graph,request);
    return rawWorkbenchRequestKey(project,graph,request,keys);
  }catch{return null}
}

function validateLink(n){
  const link=n.scienceLink;
  const scalar=n.op==='constant',msg='Invalid live scientific binding on '+n.name+'.';
  const fields=['version','analysis','output','column','runId','digest','fileDigest','review','failedDependencies',
    ...(scalar?['row']:['time','interpolation','gapSeconds'])];
  check((scalar||n.op==='measurements')&&!n.specialist&&!n.live&&!n.external&&!n.sampleSource&&
    n.origin?.domain==='table'&&link&&Object.getPrototypeOf(link)===Object.prototype&&
    Object.keys(link).every(k=>fields.includes(k))&&link.version===1&&name(link.analysis)&&name(link.output)&&
    name(link.runId)&&text(link.column)&&hash(link.digest)&&hash(link.fileDigest)&&hash(link.review)&&
    Array.isArray(link.failedDependencies)&&link.failedDependencies.every(name),msg);
  if(scalar)check(Number.isSafeInteger(link.row)&&link.row>=0,msg);
  else check(text(link.time)&&['exact','hold','linear','nearest'].includes(link.interpolation)&&
    Number.isFinite(link.gapSeconds)&&link.gapSeconds>=0,msg);
}

function checkBinding(n,project,graph,keys){
  const model=project.science;
  const link=n.scienceLink;
  const run=currentRuns(model,keys,link.analysis).get(link.analysis);
  check(run&&run.id===link.runId&&run.digest===link.digest,'Source run, inputs, parameters or runtime changed.');
  const output=run.outputs.find(o=>o.id===link.output);
  const file=output&&model.files[output.digest];
  check(file&&output.digest===link.fileDigest&&file.sha256===link.fileDigest,'Output identity changed.');
  check(link.review===linkReviewSignature(project,link.analysis,graph),'Validation checks or policy changed. Review these results again.');
  check(n.origin.fingerprint===channelKey(n)&&n.origin.quantity===link.column,'Published quantity or saved values changed.');
  const publication=graph.lab.publications[n.origin.revision];
  const saved=JSON.parse(publication.inputs).run;
  check(saved?.digest===link.digest&&saved.runId===link.runId&&saved.analysis===link.analysis&&
    saved.tableColumn===link.column,'The saved publication belongs to another run or column.');
  const columns=[...file.table.columns,...coordinateFields(file,file.table).map(field=>field.column)];
  const column=columns.find(c=>c.id===link.column);
  check(column&&column.unit===n.params.unit&&['number','scalar'].includes(column.type),'Output column or units changed.');
  if(n.op==='constant')check(link.row<file.total&&saved.sourceRow===link.row,'Constant row is missing or changed.');
  else check(publication.settings.clock===link.time&&columns.some(c=>c.id===link.time&&c.type==='time')&&
    link.interpolation===n.params.interpolation&&link.gapSeconds===n.params.gapSeconds,'Clock or interpolation changed.');
}

export function bindScienceLinks(project,graph){
  const model=project.science,links=[...graph.objects.values()].filter(n=>Object.hasOwn(n,'scienceLink'));
  if(!links.length)return;
  graph.hasScienceLinks=true;
  for(const n of links)validateLink(n);
  const active=new Set(),done=new Set(),cache=new Map();
  const keys=freshness(r=>rawWorkbenchRequestKey(project,graph,r,cache));
  function inspect(n){
    if(done.has(n))return;
    check(!active.has(n),'Circular Workbench binding at '+n.name+'.');
    active.add(n);
    let state='current',reason='';
    const deps=new Set();
    try{
      if(!model||!model.definitions.some(d=>d.id===n.scienceLink.analysis)){
        state='unavailable';
        throw Error('Source analysis unavailable.');
      }
      // Walk native requests behind every custom parent. This also captures
      // mixed chains such as request -> analysis -> channel -> request.
      for(const d of orderedDefinitions(model,n.scienceLink.analysis)){
        for(const {request} of d.inputs)if(request){
          for(const id of requestInputs(graph,request)){
            const input=graph.items.get(id);
            check(input,'Missing Workbench source '+id+'.');
            deps.add(id);
            if(input.specialist)check(input.specialistState==='current','Refresh study input '+input.name+'.');
            if(input.scienceLink){
              inspect(input);
              check(input.scienceState==='current','Refresh linked input '+input.name+'. '+input.scienceReason);
              for(const dep of input.scienceDependencies)deps.add(dep);
            }
          }
        }
      }
      checkBinding(n,project,graph,keys);
    }catch(e){
      if(state==='current')state='stale';
      reason=e.message;
    }
    // The resolved state and closures belong only to this graph. They must
    // never be serialized into a project, publication or numerical cache key.
    Object.defineProperties(n,{
      scienceState:{value:state},scienceReason:{value:reason},scienceDependencies:{value:Object.freeze([...deps])},
      guardScience:{value:(objects,override)=>{
        if(state!=='current')throw stale(n.name+' is '+state+'. '+reason+' Refresh the link or use a frozen copy.');
        for(const id of deps)if(override?.id===id||objects.definitions?.has(id)||objects.get(id)!==graph.objects.get(id))
          throw stale('Workbench input '+id+' varied while evaluating '+n.name+'. Recompute each case or use a frozen copy.');
      }}
    });
    done.add(n);active.delete(n);
  }
  for(const n of links)inspect(n);
}
