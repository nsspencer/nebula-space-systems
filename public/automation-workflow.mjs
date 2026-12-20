// Data-only orchestration. Arguments go through exactly the same session checks
// as MCP calls. No dynamic imports from a workflow, eval, fetch or file effects.
import {definition,checkArguments} from './automation-tools.mjs';

const unsafe=['constructor','__proto__','prototype'];
const plain=x=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
function validateKeys(obj,allowed,where){
  if(!plain(obj))throw Error(where+' must be an object.');
  for(const k of Object.keys(obj))if(!allowed.includes(k))throw Error(where+' has an unknown field "'+k+'".');
}
function transform(value,resolve){
  if(Array.isArray(value))return value.map(v=>transform(v,resolve));
  if(value===null||typeof value==='string'||typeof value==='boolean'||Number.isFinite(value))return value;
  if(!plain(value))throw Error('Workflow values must be JSON.');
  if(Object.hasOwn(value,'$ref')&&resolve){
    validateKeys(value,['$ref'],'Reference');
    const path=value.$ref;
    if(typeof path!=='string'||!path||path.split('.').some(k=>!k||unsafe.includes(k)))throw Error('Invalid reference '+String(path));
    return resolve(path);
  }
  const result={};
  for(const [k,v] of Object.entries(value)){
    if(unsafe.includes(k))throw Error('Invalid key '+k);
    result[k]=transform(v,resolve);
  }
  return result;
}
function read(path,inputs){
  let v=inputs;
  for(const k of path.split('.')){
    if(!v||typeof v!=='object'||!Object.hasOwn(v,k))throw Error('Cannot resolve '+path+'. Check the preceding response or parameter name.');
    v=v[k];
  }
  return v;
}
export function validateWorkflow(doc){
  validateKeys(doc,['version','name','parameters','steps'],'Workflow');
  if(doc.version!==1||!Array.isArray(doc.steps)||!doc.steps.length)throw Error('Expected version 1 with a nonempty steps array.');
  if(doc.name!==undefined&&typeof doc.name!=='string')throw Error('Expected a workflow name.');
  if(doc.parameters!==undefined&&!plain(doc.parameters))throw Error('Use named parameters.');
  const parameters=transform(doc.parameters??{});
  const ids=new Set();
  for(const [i,s] of doc.steps.entries()){
    try{
      validateKeys(s,['id','tool','args','wait'],'Step');
      if(typeof s.id!=='string'||!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(s.id)||s.id==='parameters'||unsafe.includes(s.id)||ids.has(s.id))
        throw Error('Use a unique step ID starting with a letter.');
      const def=definition(s.tool);
      if(!def)throw Error('Unknown tool '+s.tool+'. Search the browser tool list.');
      if(s.wait!==undefined&&typeof s.wait!=='boolean')throw Error('wait must be true or false.');
      if(s.args!==undefined&&!plain(s.args))throw Error('Use an object for args.');
      let dynamic=false;
      const args=transform(s.args??{},path=>{
        const id=path.split('.')[0];
        if(id==='parameters')return read(path,{parameters});
        if(!ids.has(id))throw Error('Cannot reference '+path+' before '+id+' runs.');
        dynamic=true;
      });
      if(!dynamic)checkArguments(def,args);
      ids.add(s.id);
    }catch(e){throw Error('Step '+(i+1)+' ('+(s?.id??'?')+') · '+e.message+(e.path?' · '+e.path:''))}
  }
  return {steps:ids.size,tools:[...new Set(doc.steps.map(s=>s.tool))]};
}
function pause(signal,ms){
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms);
    function abort(){clearTimeout(timer);reject(signal.reason)}
    signal.addEventListener('abort',abort,{once:true});
  });
}
function failed(error){
  const err=Error([error?.code,error?.message,error?.path,error?.hint].filter(Boolean).join(' · ')||'Operation failed.');
  err.detail=error;
  throw err;
}
// The caller owns the isolated session. Session close stops all outstanding jobs.
export function workflowRunner(document,session,notify=()=>{}){
  validateWorkflow(document);
  const {parameters={},steps}=structuredClone(document);
  const context=Object.assign(Object.create(null),{parameters});
  const control=new AbortController(),signal=control.signal;
  let cursor=0,busy=false;
  async function step(){
    signal.throwIfAborted();
    if(busy)throw Error('A step is already in progress.');
    if(cursor===steps.length)return;
    busy=true;
    const s=steps[cursor],info={index:cursor,id:s.id,tool:s.tool};
    try{
      const args=transform(s.args??{},path=>read(path,context));
      notify({...info,state:'running'});
      const response=await session.call(s.tool,args,{signal});
      signal.throwIfAborted();
      if(!response.ok)failed(response.error);
      if(s.wait){
        let job=response.data;
        if(!job?.id||!job?.state)throw Error('wait requires a tool response containing a job ID and state.');
        let delay=30;
        while(job.state==='running'){
          notify({...info,...{state:'running',job}});
          await pause(signal,delay);
          delay=Math.min(500,Math.round(delay*1.35));
          const poll=await session.call('of_job',{job:job.id},{signal});
          signal.throwIfAborted();
          if(!poll.ok)failed(poll.error);
          job=poll.data;
        }
        if(!['complete','paused'].includes(job.state))failed(job.error??{message:'Job '+job.state});
        response.data=job;
      }
      context[s.id]=response;cursor++;
      notify({...info,state:'complete',response});
      return response;
    }catch(e){
      notify({...info,state:signal.aborted?'cancelled':'failed',error:e.detail??{message:e.message}});
      throw Error('Step '+(cursor+1)+' ('+s.id+') · '+e.message);
    }finally{busy=false}
  }
  return {step,async run(){while(cursor<steps.length)await step()},cancel(){control.abort();session.close()},
    get done(){return cursor===steps.length},get index(){return cursor},result:id=>structuredClone(context[id])};
}
