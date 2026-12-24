// Code inspection has no execution side effects. A trace gets its own
// temporary analysis identity and never enters the retained-run collection.
import {definitionOf,ensure,freshScience,withDefinition} from './science-model.mjs';
import {scienceDigest} from './science-digest.mjs';

const textOf=d=>d.engine==='transform'?JSON.stringify(d.spec,null,2):d.source;
function choose(model,id,runId){
  const d=runId?model.runs.find(r=>r.id===runId)?.definition:model.definitions.find(d=>d.id===id);
  ensure(d,'No matching saved analysis.','MISSING_INPUT');
  return d;
}
export async function editorAction(a,ctx,limits,execute){
  const {source,guard,expected}=ctx,model=source.science??freshScience();
  const {mode,id,runId,definition}=a;
  if(mode==='show'){
    ctx.check('write');
    ensure([id,runId,a.datasetId].filter(Boolean).length===1,'Select one analysis, dataset or run to display.');
    if(id)choose(model,id);
    if(runId||a.datasetId)ensure(['Results','Figures','Exchange'].includes(a.tab),'Choose Results, Figures or Exchange for a saved output.');
    if(a.datasetId)ensure(model.datasets.some(f=>f.id===a.datasetId),'Unknown dataset.','MISSING_INPUT');
    if(runId)choose(model,null,runId);
    if(a.output)ensure(model.runs.find(r=>r.id===runId)?.outputs.some(o=>o.id===a.output),'Choose an existing run output.');
    ensure(ctx.showEditor,'Connect to a live Studio session and enable Follow.','VIEW_CONTROL');
    ensure(!a.line||!a.tab||a.tab==='Definition','Line navigation is available on the Definition tab.');
    const target={...(id&&{id}),tab:a.tab??'Definition',...(a.line&&{line:a.line}),
      ...(a.datasetId&&{datasetId:a.datasetId}),...(runId&&{runId}),...(a.output&&{output:a.output})};
    await ctx.showEditor(target,guard);
    guard();
    return {mode,editor:target};
  }
  const supplied=[id,runId,definition].filter(Boolean);
  ensure(supplied.length===1||!supplied.length&&mode==='code'&&a.source!==undefined,
    'Select one definition, id or historical run. For a quick source check supply source alone.');
  const d=definition?definitionOf(definition):supplied.length?choose(model,id,runId):{engine:a.engine??'python'};
  if(mode==='code'){
    ensure([a.against!==undefined,a.otherId,a.otherRunId].filter(Boolean).length<=1,'Select one comparison source.');
    const source=a.source??textOf(d);
    const against=a.otherId||a.otherRunId?textOf(choose(model,a.otherId,a.otherRunId)):a.against;
    ensure(a.cursor==null||a.cursor<=source.length,'Cursor is outside the submitted source.');
    ensure((source.length+(against?.length??0))*12<=limits.bufferBytes,'Code review exceeds the browser memory allowance.','MEMORY');
    const {sourceTools}=await import('./science-code.mjs');
    guard();
    const code=sourceTools(source,{cursor:a.cursor,engine:a.engine??d.engine,against,highlight:a.highlight??false,
      modules:d.library?.modules,parameters:d.parameters,inputs:d.inputs,outputs:d.outputs});
    ensure(new TextEncoder().encode(JSON.stringify(code)).length<=limits.outputBytes,
      'The requested code review exceeds the output budget. Reduce the source selection or omit highlighting.','MEMORY');
    return {mode,code:{...code,sourceDigest:scienceDigest(source)}};
  }
  const {debugDefinition}=await import('./science-debug.mjs');
  const options=Object.fromEntries(['breakpoints','watches','offset','count','maxEvents']
    .filter(key=>d.editor?.[key]!=null).map(key=>[key,d.editor[key]]));
  const temporary=debugDefinition(d,{...options,...a.debug},limits);
  // Keep the original analysis visible to its downstream consumers. A
  // private identity cannot accidentally match a cached ordinary result.
  const ids=new Set(model.definitions.map(x=>x.id));
  let index=0;
  do{temporary.id='debugTrace'+(++index)}while(ids.has(temporary.id));
  const pinned=scienceDigest(d);
  let last,staged;
  const attached=project=>{
    if(project===last)return staged;
    if(id)ensure(scienceDigest(choose(project.science,id))===pinned,'The debug target changed. Start a fresh trace.','STALE');
    ensure(!project.science?.definitions.some(x=>x.id===temporary.id),'The debug workspace changed.','STALE');
    staged={...project,science:withDefinition(project.science??freshScience(),temporary)};
    last=project;
    return staged;
  };
  guard();
  const invocation={mode:'run',id:temporary.id,revision:expected,...(a.parameters&&{parameters:a.parameters}),...(a.limits&&{limits:a.limits})};
  return execute(invocation,{...ctx,source:attached(source),jobProject:()=>attached(ctx.jobProject()),
    begin:(type,p,args,task,estimate)=>ctx.begin('customDebug',source,a,async job=>{
      try{
        const output=await task(job);
        const matches=job.matches;
        job.matches=p=>matches(attached(p));
        return output;
      }finally{
        delete job.science;
      }
    },estimate)
  });
}
