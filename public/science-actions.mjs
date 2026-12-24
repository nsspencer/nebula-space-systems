// Ordered, data-only changes are staged against a private project. Reuse the
// command validators for each operation, including the rebuilt definition.
import {ensure} from './science-model.mjs';
import {inputAssessment} from './science-validation.mjs';

const allowed=new Set(['define','capture','patch','style','remove','link','detach']);
const problem=(e,prefix='',fallback='Inspect the highlighted input and preview again.')=>{
  const path=[prefix,e.path].filter(Boolean).join('.').replace('.[','[');
  return {path,message:e.message,code:typeof e.code==='string'?e.code:'INVALID_ARGUMENT',hint:e.hint||fallback};
};
function throwAt(e,prefix){
  if(e.name==='AbortError')throw e;
  throw Object.assign(e,problem(e,prefix));
}
function patch(definition,changes){
  const d=structuredClone(definition);
  for(const [index,change] of changes.entries()){
    try{
      const {op,path,value}=change,parts=path.split('.');
      ensure(!['id','version'].includes(parts[0])&&parts.every(k=>k&&!['__proto__','prototype','constructor'].includes(k)),
        'Choose an editable field of this definition.','INVALID_PATH');
      ensure((op==='set')===Object.hasOwn(change,'value'),'Only set operations require a value.');
      let item=d;
      for(const [i,segment] of parts.entries()){
        ensure(item&&typeof item==='object','Missing parent in '+path+'.','INVALID_PATH');
        const array=Array.isArray(item),last=i===parts.length-1;
        const key=array?(/^(0|[1-9]\d*)$/.test(segment)?Number(segment):item.findIndex(x=>x?.id===segment)):segment;
        ensure(Object.hasOwn(item,key)||(!array&&last&&op==='set'),'Unknown path '+path+'.','INVALID_PATH');
        if(!last)item=item[key];
        else if(op==='set')item[key]=structuredClone(value);
        else if(array)item.splice(key,1);
        else delete item[key];
      }
    }catch(e){throwAt(e,'changes['+index+']')}
  }
  return {mode:'define',definition:d};
}
function affected(graph,seeds){
  const found=new Set(seeds);
  for(const id of graph.order){
    if(graph.parents.get(id)?.some(p=>found.has(p)))found.add(id);
  }
  return graph.order.filter(id=>found.has(id));
}
function indexGraph(graph){
  const parents=new Map(graph.nodes.map(n=>[n.id,n.inputs.map(p=>p.id)]));
  return {...graph,parents,nodes:new Map(graph.nodes.map(n=>[n.id,n]))};
}

export async function stageScience(a,{source,expected,stage,validate,guard,graphFor,estimate}){
  const planning=a.mode==='plan',single=a.mode==='patch';
  const edits=single?[{mode:'patch',id:a.id,changes:a.changes}]:a.edits??[];
  const preview={version:1,revision:expected,edits:[],affected:[]};
  const plan={version:1,revision:expected,valid:false,issues:[],steps:[],dependencies:[],affected:[]};
  let project=source;
  const seeds=new Set();
  try{
    ensure(planning||edits.length,'Provide at least one edit.');
    for(const [index,edit] of edits.entries()){
      guard();
      try{
        const {mode}=edit;
        ensure(allowed.has(mode)&&!['commit','revision','job','limits'].some(k=>Object.hasOwn(edit,k)),
          'Use only project edits in a batch. Set the revision and commit once on the outer command.','INVALID_ARGUMENT');
        validate(edit);
        const id=mode==='define'?edit.definition?.id:edit.id;
        let args=edit;
        if(mode==='patch'){
          const d=project.science?.definitions.find(d=>d.id===id);
          ensure(d,'Choose a saved definition to edit.','MISSING_INPUT');
          ensure(edit.changes?.length,'Provide one or more changes.');
          for(const k of Object.keys(edit))ensure(['mode','id','changes'].includes(k),'Unknown patch property '+k+'.');
          args=patch(d,edit.changes);
          validate(args);
        }
        project=await stage(project,args);
        ensure(project,'Invalid staged edit.');
        preview.edits.push({index,id,mode,...(mode==='patch'&&{changed:edit.changes.map(c=>c.path)})});
        if(mode!=='style')seeds.add((mode==='capture'?'dataset:':['link','detach'].includes(mode)?'wb:':'analysis:')+id);
      }catch(e){throwAt(e,single?'':'edits['+index+']')}
    }
    const graph=indexGraph(await graphFor(project));
    const prior=edits.some(e=>e.mode==='remove'||e.mode==='detach')?affected(indexGraph(await graphFor(source)),seeds):[];
    preview.affected=[...new Set([...prior,...affected(graph,seeds)])];
    if(!planning)return {project,preview};
    const target='analysis:'+a.id;
    ensure(a.id&&graph.nodes.has(target),'Choose a saved or proposed analysis as the plan target.','MISSING_INPUT');
    plan.affected=edits.length?preview.affected:affected(graph,[target]).filter(k=>k!==target);
    const closure=new Set([target]);
    for(const id of closure)for(const p of graph.parents.get(id)??[])closure.add(p);
    plan.dependencies=graph.order.filter(k=>closure.has(k)&&k!==target);
    const assessments=new Map(),definitions=new Map(project.science.definitions.map(d=>[d.id,d]));
    for(const key of [...plan.dependencies,target]){
      guard();
      const n=graph.nodes.get(key);
      if(n.state==='cycle'||n.state==='unavailable'||n.blocked){
        plan.issues.push({code:n.blocked?'CHECK_FAILED':n.state==='cycle'?'CYCLE':'MISSING_INPUT',
          message:n.reason||'Unavailable dependency.',path:key,hint:'Resolve this dependency and preview again.'});
      }
      if(n.kind!=='analysis')continue;
      const id=key.slice(9),step={id,engine:n.engine,current:n.state==='current'&&!n.blocked,
        ...(n.reason&&{reason:n.reason}),...(n.validation&&{validation:n.validation})};
      plan.steps.push(step);
      const dependency=inputAssessment(definitions.get(id),assessments);
      if(dependency.message){
        step.warning=dependency.message;
        if(dependency.blocked&&!n.blocked)plan.issues.push({code:'UPSTREAM_VALIDATION',path:key,message:dependency.message,
          hint:'Review upstream checks and the failure policy.'});
      }
      assessments.set(id,{...dependency,validation:n.validation});
      try{
        const options=Object.fromEntries(['limits',...(key===target?['parameters','study','useDefaultStudy','testId','exampleId']:[])]
          .filter(k=>a[k]!==undefined).map(k=>[k,a[k]]));
        ensure(!options.parameters||!options.study&&!options.useDefaultStudy,'Set fixed parameters in the definition before a study.');
        const {estimate:cost}=await estimate(project,id,options);
        step.estimate=cost;
        step.current&&=cost.reusable;
        step.requiresApproval=n.engine==='python'&&(key===target||!step.current);
        if(key===target)plan.estimate=cost;
        if(n.engine==='external'&&(key===target||!step.current))plan.issues.push({code:'EXTERNAL_INPUT',message:'External results cannot be executed by Studio.',
          path:key,hint:'Supply the typed results or use a browser calculation.'});
        if((key===target||!step.current)&&(cost.admissible===false||cost.peakBytes>cost.limitBytes))plan.issues.push({code:'MEMORY',
          message:cost.issues?.join(' ')||'Estimated peak exceeds this execution budget.',path:key,hint:'Reduce the working set or use streaming.'});
      }catch(e){
        if(e.name==='AbortError'||['DENIED','STALE','PAUSED'].includes(e.code))throw e;
        plan.issues.push(problem(e,key));
      }
    }
  }catch(e){
    if(!planning||e.name==='AbortError'||['DENIED','STALE','PAUSED'].includes(e.code))throw e;
    plan.issues.push(problem(e));
  }
  guard();
  plan.valid=!plan.issues.length;
  return {plan};
}
