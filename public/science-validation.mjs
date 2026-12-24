// Numerical reuse and passing the current checks are separate decisions.
// Never write a reassessment back into the original run record.
import {datasetPages,scienceDigest} from './science-data.mjs';
import {currentRuns,orderedDefinitions,ensure} from './science-model.mjs';
import {effectiveChecks} from './science-package.mjs';
import {rulesDigest} from './science-rules.mjs';

export function checkStatus(checks){
  return checks?.length?checks.every(c=>c.passed)?'checks-passed':'checks-failed':'unchecked';
}

// Group tests by port and row so one pass over the relevant pages suffices.
export async function checksFor(d,outputs,files,signal,parameters,references=files,maxBytes){
  const tests=effectiveChecks(d,parameters).map(c=>({...c,actual:null,passed:false}));
  for(const out of outputs){
    const file=files[out.digest],rows=new Map();
    for(const check of tests){
      if(check.output!==out.id)continue;
      const row=check.row??0,col=file.table.columns.findIndex(c=>c.id===check.column);
      if(col<0||row>=file.total)continue;
      if(!rows.has(row))rows.set(row,[]);
      rows.get(row).push({check,col});
    }
    if(!rows.size)continue;
    for await(const page of datasetPages(file,{signal})){
      for(let i=0;i<page.rows.length;i++){
        const row=i+page.offset;
        if(!rows.has(row))continue;
        for(const {check,col} of rows.get(row)){
          const q=page.quality[i]?.[check.column],v=page.rows[i][col];
          if(!Number.isFinite(v)||q&&q!=='valid')continue;
          check.actual=v;
          check.passed=Math.abs(v-check.expected)<=(check.atol??0)+(check.rtol??0)*Math.abs(check.expected);
        }
        rows.delete(row);
      }
      if(!rows.size)break;
    }
  }
  if(d.rules?.length){
    const {evaluateRule}=await import('./science-evidence.mjs');
    for(const rule of d.rules){
      signal?.throwIfAborted();
      const digest=outputs.find(o=>o.id===rule.output)?.digest;
      ensure(digest&&files[digest],'Missing output for '+rule.id+'.','MISSING_INPUT');
      const ref=rule.reference;
      let reference,origin='user',provenance={observed:digest};
      if(ref?.control){
        const {controlFile}=await import('./science-controls.mjs');
        const control=await controlFile(ref.control,{signal,maxBytes});
        reference=control.file;
        origin='independent-reference';
        provenance={...control.provenance,...provenance,control:ref.control,reference:control.digest,citation:control.citation};
      }else if(ref?.digest){
        reference=references[ref.digest];
        ensure(reference&&reference.sha256===ref.digest,'Missing reference for '+rule.id+'.','MISSING_INPUT');
        origin='user-reference';
        provenance={...provenance,reference:ref.digest,citation:ref.citation};
      }
      let result;
      try{result=await evaluateRule(rule,files[digest],{reference,signal,maxBytes})}
      catch(error){
        // Bad alignment is a reportable failed test. Never swallow corruption,
        // cancellation or budget errors as numerical disagreement.
        if(!/^(COMPARE_(AXES|TIME|TYPE|FRAME|SHAPE|COLUMNS?|UNIT)|INVALID_SIGMA)$/.test(error.code))throw error;
        result={actual:null,expected:null,passed:false,details:{code:error.code,reason:error.message}};
      }
      tests.push({...rule,...result,origin,provenance});
    }
  }
  return tests;
}

export function inputAssessment(d,assessments,keys){
  const failed=new Set(),blockers=new Set();
  for(const {analysis,request} of d.inputs){
    if(request)for(const id of keys?.requestFailures?.(request)??[])failed.add(id);
    if(!analysis)continue;
    const parent=assessments.get(analysis);
    if(!parent)continue;
    if(parent.validation==='checks-failed')failed.add(analysis);
    for(const id of parent.failedDependencies)failed.add(id);
    for(const id of parent.blockers??[])blockers.add(id);
  }
  const policy=d.failurePolicy??'warn',failedDependencies=[...failed];
  const message=failed.size?'Failed upstream checks in '+failedDependencies.join(', ')+'.':'';
  if(message&&policy==='block')blockers.add(d.id);
  return {policy,failedDependencies,blocked:blockers.size>0,blockers:[...blockers],message};
}

export async function assessment(d,run,files,upstream,signal,keys,options){
  const archived=checkStatus(run.checks);
  const rechecked=!run.study&&(options?.force===run.id||rulesDigest(d)!==rulesDigest(run.definition));
  const checks=rechecked?await checksFor(d,run.outputs,files,signal,run.parameters,files,options?.maxBytes):run.checks??[];
  return {current:true,rechecked,archived,checks,validation:checkStatus(checks),
    ...inputAssessment(d,upstream,keys)};
}

export async function reviewCurrent(model,current,signal,keys,options){
  const reviews=new Map();
  for(const d of orderedDefinitions(model)){
    const run=current.get(d.id);
    if(run)reviews.set(d.id,await assessment(d,run,model.files,reviews,signal,keys,options));
  }
  return reviews;
}

export async function reviewRun(model,run,keys,signal,options){
  const archived=checkStatus(run.checks);
  const history={current:false,checks:run.checks??[],validation:archived,archived,rechecked:false,
    failedDependencies:run.failedDependencies??[],policy:run.definition.failurePolicy??'warn',blocked:false};
  if(!model.definitions.some(d=>d.id===run.analysis))return history;
  const current=currentRuns({...model,runs:[...model.runs,{...run,study:undefined}]},keys,run.analysis,run.parameters);
  if(current.get(run.analysis)?.id!==run.id)return history;
  current.set(run.analysis,run);
  return (await reviewCurrent(model,current,signal,keys,options)).get(run.analysis);
}

export async function verifyRun(model,run,keys,signal,maxBytes){
  ensure(!run.study,'Verify an individual calculation. Study summaries have separate diagnostics.','INVALID_RULE');
  const review=await reviewRun(model,run,keys,signal,{force:run.id,maxBytes});
  const d=review.current?model.definitions.find(d=>d.id===run.analysis):run.definition;
  const checks=review.current?review.checks:await checksFor(d,run.outputs,model.files,signal,run.parameters,model.files,maxBytes);
  return {...review,version:1,runId:run.id,runDigest:run.digest,definitionDigest:scienceDigest(d),
    rulesDigest:rulesDigest(d),rechecked:true,validation:checkStatus(checks),checks};
}

export function reviewSignature(model,id){
  if(!model?.definitions.some(d=>d.id===id))return null;
  return scienceDigest(orderedDefinitions(model,id).map(d=>[d.id,rulesDigest(d),d.failurePolicy??'warn']));
}
