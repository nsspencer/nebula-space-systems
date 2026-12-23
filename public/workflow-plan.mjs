import {definition,checkArguments} from './automation-tools.mjs';
import {compileFunctions,keys,plain,read,safeName,transform} from './workflow-expressions.mjs';

const locals=['point','iteration','previous','response','local'];
const callFields=['id','tool','args','wait'];
const extended=['body','after','value','when','assert','message','select','sweep','repeat'];
const position=(s,i)=>'Step '+(i+1)+' ('+(s?.id??'?')+')';
const positive=n=>Number.isSafeInteger(n)&&n>0;

// Only known independent reads and awaited calculations may share a wave.
// Mutations, job controls and new tools are barriers by default.
const reads=new Set(['of_catalog','of_status','of_results']);
const jobs=new Set(['of_run','of_passes','of_analysis','of_quantity','of_design','of_transform','of_coverage','of_precision','of_query','of_validate','of_orbit_check']);
const independent=call=>reads.has(call.tool)||call.wait&&jobs.has(call.tool);
function validateStep(s,step,byId,parameters,v2,functions){
  const {deps,index}=step;
  keys(s,v2?[...callFields,...extended]:callFields,'Step');
  if(s.after!==undefined){
    if(!Array.isArray(s.after)||new Set(s.after).size!==s.after.length)throw Error('after must contain unique step names.');
    for(const id of s.after){
      if(!byId.has(id))throw Error('Unknown dependency '+String(id));
      deps.add(id);
    }
  }
  const bodyIds=new Set();
  let dynamic;
  function scan(value,allowed=[]){
    if(value===undefined)return;
    return transform(value,path=>{
      const [id,field]=path.split('.');
      if(id==='parameters')return read(path,{parameters});
      dynamic=true;
      if(v2&&locals.includes(id)){
        if(!allowed.includes(id))throw Error('Unavailable binding '+path);
        if(id==='local'&&!bodyIds.has(field))throw Error('Unknown earlier body call '+path);
        if(id==='point'&&field&&!Object.hasOwn(s.sweep??{},field))throw Error('Unknown sweep axis '+field);
        return;
      }
      if(!byId.has(id)||!v2&&byId.get(id).index>=index)throw Error('Cannot reference '+path+' before '+id+' runs.');
      deps.add(id);
    },v2,()=>{dynamic=true},functions);
  }
  const scope=['iteration'];
  if(s.sweep!==undefined){
    if(!plain(s.sweep)||!Object.keys(s.sweep).length)throw Error('Use named arrays for a sweep.');
    for(const [name,axis] of Object.entries(s.sweep)){
      if(!safeName(name))throw Error('Invalid sweep axis '+name);
      dynamic=false;
      const values=scan(axis);
      if(!dynamic&&(!Array.isArray(values)||!values.length))throw Error('Empty or invalid sweep axis '+name);
    }
    scope.push('point');
  }
  if(s.repeat!==undefined){
    keys(s.repeat,['max','until','initial'],'repeat');
    if(!positive(s.repeat.max))throw Error('Set repeat.max to a positive integer.');
    scan(s.repeat.initial,scope);
    scope.push('previous');
  }
  scan(s.when,scope);
  if([s.tool,s.body,s.value].filter(v=>v!==undefined).length!==1)throw Error('Choose one tool, body or value.');
  if(!s.tool&&(s.wait!==undefined||s.args!==undefined))throw Error('Only tool calls take args and wait.');
  function checkCall(c){
    const def=definition(c.tool);
    if(!def||c.tool==='of_workflow')throw Error('Unknown tool '+c.tool+' or nested workflow. Search the browser tool list.');
    if(c.wait!==undefined&&typeof c.wait!=='boolean')throw Error('wait must be true or false.');
    if(c.args!==undefined&&!plain(c.args))throw Error('Use an object for args.');
    dynamic=false;
    const args=scan(c.args??{},scope);
    if(!dynamic)checkArguments(def,args);
    if(!independent(c))step.parallel=false;
    step.tools.add(c.tool);
  }
  if(s.body!==undefined){
    if(!Array.isArray(s.body)||!s.body.length)throw Error('Provide body calls.');
    scope.push('local');
    for(const c of s.body){
      keys(c,callFields,'Body call');
      if(!safeName(c.id)||bodyIds.has(c.id))throw Error('Provide unique body call IDs.');
      checkCall(c);
      bodyIds.add(c.id);
    }
  }else if(s.value!==undefined)scan(s.value,scope);
  else checkCall(s);
  scope.push('response');
  scan(s.assert,scope);
  scan(s.select,scope);
  scan(s.repeat?.until,scope);
  if(s.message!==undefined&&typeof s.message!=='string')throw Error('Use text for assertion message.');
}
export function compileWorkflow(doc,functions=compileFunctions(doc?.functions)){
  const v2=doc?.version===2;
  keys(doc,v2?['version','name','parameters','functions','steps','concurrency']:['version','name','parameters','steps'],'Workflow');
  if(![1,2].includes(doc.version)||!Array.isArray(doc.steps)||!doc.steps.length)throw Error('Expected version 1 or 2 with a nonempty steps array.');
  if(doc.name!==undefined&&typeof doc.name!=='string')throw Error('Expected a workflow name.');
  if(doc.concurrency!==undefined&&!positive(doc.concurrency))throw Error('Choose a positive concurrency.');
  if(doc.parameters!==undefined&&!plain(doc.parameters))throw Error('Use named parameters.');
  const parameters=transform(doc.parameters??{});
  const byId=new Map(),reserved=v2?['parameters',...locals]:['parameters'];
  for(const [index,s] of doc.steps.entries()){
    if(!safeName(s?.id)||reserved.includes(s.id)||byId.has(s.id))throw Error(position(s,index)+' · Use a unique step ID starting with a letter.');
    byId.set(s.id,{index,id:s.id,deps:new Set(),parallel:true,tools:new Set(),next:[]});
  }
  for(const node of byId.values()){
    const s=doc.steps[node.index];
    if(!v2&&node.index)node.deps.add(doc.steps[node.index-1].id);
    try{validateStep(s,node,byId,parameters,v2,functions)}
    catch(e){throw Error(position(s,node.index)+' · '+e.message+(e.path?' · '+e.path:''))}
    node.remaining=node.deps.size;
    for(const id of node.deps)byId.get(id).next.push(node);
  }
  const order=[...byId.values()].filter(n=>!n.remaining);
  for(const entry of order)for(const next of entry.next)if(!--next.remaining)order.push(next);
  const unresolved=[...byId.values()].filter(n=>n.remaining);
  if(unresolved.length)throw Error('Cyclic workflow dependencies involving '+unresolved.map(n=>n.id).join(', '));
  return order;
}
export function validateWorkflow(doc){
  const order=compileWorkflow(doc);
  return {steps:order.length,tools:[...new Set(order.flatMap(n=>[...n.tools]))],
    ...(doc.version===2&&{plan:order.map(n=>({id:n.id,after:[...n.deps],parallel:n.parallel}))})};
}
