// Link edits are staged in the same transaction as retained outputs. No
// observation, graph query or project import starts a worker or grants consent.
import {buildGraph} from './lab-engine.mjs';
import {publishTypedColumn} from './result-channel.mjs';
import {validateScenario} from './scenarios.mjs';
import {currentRuns,ensure,orderedDefinitions,outputFile,withRun} from './science-model.mjs';
import {restoreDataset,scienceDigest} from './science-data.mjs';
import {reviewRun} from './science-validation.mjs';
import {linkReviewSignature,requestInputs} from './science-links.mjs';
import {evaluateChain} from './science-execution.mjs';

export const hasLinks=p=>!!p.lab?.nodes?.some(n=>n.scienceLink);
export function liveNode(project,id){
  const node=project.lab?.nodes.find(n=>n.id===id);
  ensure(node?.scienceLink,'Choose a live Workbench quantity.','MISSING_INPUT');
  return node;
}
export function detached(project,id){
  const {scienceLink,...copy}=liveNode(project,id);
  return {...project,lab:{...project.lab,nodes:project.lab.nodes.map(n=>n.id===id?copy:n)}};
}

// Cache only within the lifetime of the immutable project snapshot.
const cache=new WeakMap();
export function requestLinks(project,request){
  if(!hasLinks(project))return [];
  if(!cache.has(project))cache.set(project,buildGraph(project));
  const g=cache.get(project);
  return [...requestInputs(g,request)].map(id=>g.items.get(id)).filter(n=>n?.scienceLink);
}
export function linkPlan(project,id,targetLink){
  const links=new Map(),needed=new Map(),visiting=new Set(),seen=new Set();
  const add=node=>{
    const producer=node.scienceLink.analysis;
    visit(producer);
    if(!needed.has(producer))needed.set(producer,new Set());
    needed.get(producer).add(node.id);
    links.set(node.id,node.scienceLink);
  };
  function visit(key){
    if(seen.has(key))return;
    ensure(!visiting.has(key),'Cyclic dependency at '+key+'.','CYCLE');
    visiting.add(key);
    for(const d of orderedDefinitions(project.science,key)){
      for(const input of d.inputs)if(input.request)for(const node of requestLinks(project,input.request))add(node);
    }
    visiting.delete(key);seen.add(key);
  }
  if(targetLink)add(liveNode(project,targetLink));else visit(id);
  return {links,needed,producers:[...needed.keys()]};
}

export async function linkOutput(project,run,args,{signal,maxBytes,keys,replace=false}){
  const model=project.science;
  const {id,name,column,output}=args;
  ensure(id&&column&&output,'Supply an ID, output and column for the live quantity.');
  ensure(currentRuns(model,keys,run.analysis).get(run.analysis)?.id===run.id,
    'Live links require the latest retained result with default parameters. Freeze a copy for historical or study data.','STALE');
  const assessment=await reviewRun(model,run,keys,signal);
  ensure(assessment.current&&!assessment.blocked,'Resolve blocked upstream checks before publishing a live result.','UPSTREAM_VALIDATION');
  const file=outputFile(model,run,output);
  const failedDependencies=[...assessment.failedDependencies];
  if(assessment.validation==='checks-failed')failedDependencies.push(run.analysis);
  const selection=args.row!=null?{row:args.row}:
    {time:args.time??file.table.time,interpolation:args.interpolation??'exact',gapSeconds:args.gapSeconds??0};
  ensure(args.row==null||(!args.time&&!args.interpolation&&args.gapSeconds==null),'A constant has no interpolation settings.');
  const scienceLink={version:1,analysis:run.analysis,output,column,runId:run.id,digest:run.digest,
    fileDigest:file.sha256,...selection,review:linkReviewSignature(project,run.analysis,buildGraph(project)),failedDependencies};
  const old=replace?liveNode(project,id):null;
  let next=project;
  if(!old||old.scienceLink.digest!==run.digest){
    const source=await restoreDataset(file,{includeAxes:true,signal,maxBytes});
    source.table.run={sourceType:'custom',analysis:run.analysis,runId:run.id,digest:run.digest,environment:run.environment.digest};
    const args={id,name,column,...selection};
    const result=await publishTypedColumn(project,{source,origin:run.digest,args},replace);
    next=result.project;
  }
  const node={...next.lab.nodes.find(n=>n.id===id),scienceLink};
  const lab={...next.lab,nodes:next.lab.nodes.map(n=>n.id===id?node:n)};
  signal.throwIfAborted();
  return {project:validateScenario({...next,lab}),preview:{id,unit:node.params.unit,scienceLink,assessment}};
}

// Merge only the nodes this calculation refreshed. Never copy an earlier
// snapshot of other edits back over the analyst's latest Workbench.
export function mergeStage(project,stage){
  const science=stage.results.reduce(withRun,project.science);
  if(!stage.changes?.size)return {...project,science};
  const lab=project.lab,publications={...lab.publications};
  const nodes=lab.nodes.map(node=>{
    const change=stage.changes.get(node.id);
    if(!change)return node;
    ensure(scienceDigest(node.scienceLink??null)===change.before||
      scienceDigest(node.scienceLink??null)===change.after,'A link changed during the refresh.','STALE');
    publications[change.node.origin.revision]=change.publication;
    return {...node,...change.node,name:node.name};
  });
  for(const key of stage.changes.keys())ensure(nodes.some(n=>n.id===key),'A refreshed link was removed.','STALE');
  return {...project,science,lab:{...lab,nodes,publications}};
}

export async function refreshChain(project,id,ctx){
  const {targetLink,keysFor,signal,progress}=ctx;
  const plan=linkPlan(project,id,targetLink);
  const changes=new Map(),results=[];
  const steps=[...plan.producers,...(targetLink?[]:[id])];
  let working=project,run;
  for(const [index,key] of steps.entries()){
    ctx.guard();signal.throwIfAborted();
    const final=key===id;
    const model=working.science,keys=keysFor(working);
    const report=(fraction,label)=>progress((index+fraction)/steps.length,label);
    run=!ctx.study&&!ctx.overrides||!final?currentRuns(model,keys,key).get(key):null;
    if(!run){
      const stage=await evaluateChain(model,key,{...ctx,keys,progress:report,study:final?ctx.study:undefined,
        overrides:final?ctx.overrides:undefined,request:req=>ctx.request(req,working)});
      results.push(...stage.results);
      working={...working,science:stage.model};run=stage.run;
    }else{
      const review=await reviewRun(model,run,keys,signal);
      ensure(!review.blocked,review.message,'UPSTREAM_VALIDATION');
      report(1,'Reusing '+run.analysis+' · checked saved values');
    }
    for(const channel of plan.needed.get(key)??[]){
      const node=liveNode(working,channel);
      const linked=await linkOutput(working,run,{...node.scienceLink,id:node.id,name:node.name},
        {signal,maxBytes:ctx.limits.bufferBytes,keys:keysFor(working),replace:true});
      const updated=liveNode(linked.project,channel);
      const before=scienceDigest(node.scienceLink),after=scienceDigest(updated.scienceLink);
      if(before!==after)changes.set(channel,{before,after,node:updated,
        publication:linked.project.lab.publications[updated.origin.revision]});
      working=linked.project;
    }
  }
  return {model:working.science,run,results,changes,project:working};
}
