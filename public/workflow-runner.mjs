// Workflows only invoke the same permission-checked public calls as MCP.
// The host owns job lifetime and the permitted compute and memory budgets.
import {getCompute,workerLimit} from './compute-settings.mjs';
import {deviceBudget} from './compute-queue.mjs';
import {compileWorkflow} from './workflow-plan.mjs';
import {compileFunctions,transform,read,bool} from './workflow-expressions.mjs';
export {validateWorkflow} from './workflow-plan.mjs';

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
function pointAt(axes,index){
  const point={};
  for(let i=axes.length-1;i>=0;i--){
    const [key,values]=axes[i];
    point[key]=values[index%values.length];
    index=Math.floor(index/values.length);
  }
  return point;
}
function parallelBudget(doc,settings){
  const {slots,memoryMiB}=deviceBudget(settings);
  return Math.min(doc.concurrency??1,workerLimit(settings),slots,
    Math.max(1,Math.floor(memoryMiB/(settings.scratchMiB+settings.cacheMiB+32))));
}
const jobTools=new Set(['of_custom','of_run','of_passes','of_analysis','of_quantity','of_design','of_transform','of_trades','of_precision',
  'of_render','of_query','of_validate','of_orbit_check','of_reports','of_arc','of_portable','of_templates',
  'of_controls','of_compute','of_schedule','of_coverage','of_study','of_stream','of_estimate','of_lunar','of_rf','of_engineering','of_compare','of_campaign']);
const title=s=>s.tool??(s.body?'body':'value');

// The browser workflow editor owns its private session. MCP callers share
// a workspace and must never close it or cancel an unrelated job.
export function workflowRunner(document,session,notify=()=>{},{compute,revision:readRevision,checkpoint,shared}={}){
  const doc=structuredClone(document),functions=compileFunctions(doc.functions);
  const order=compileWorkflow(doc,functions),{steps}=doc,v2=doc.version===2;
  const control=new AbortController(),signal=control.signal;
  const pending=new Map(order.map(n=>[n.id,n])),inflight=new Set(),activeJobs=new Set();
  // Job IDs are addresses in a live tab. A recovered workflow may
  // regenerate completed report or analysis jobs for a dependent read,
  // but never replay writes, transfers, exports or job control operations.
  const recovery=new Map(),replayed=new Map(),replayable=new Map();
  const context=Object.assign(Object.create(null),{parameters:doc.parameters??{}});
  const cursors=new Map(),revision=readRevision??(()=>undefined);
  // Temporary engine settings are separate from the scenario revision.
  // A resumed sweep must never mix policies without an explicit step.
  const policyKey=()=>JSON.stringify(compute?.());
  let expectedPolicy=policyKey(),replayCount=0;
  let expected=revision(),busy=false,pausing=false,failure,lastYield=performance.now();
  const budget=()=>parallelBudget(doc,compute?.()??getCompute());
  if(checkpoint){
    const saved=structuredClone(checkpoint);
    for(const [id,response] of saved.results){
      if(!pending.delete(id)||!response.ok)throw Error('Invalid checkpoint result.');
      context[id]=response;
    }
    for(const [id,state] of saved.cursors){
      if(!pending.has(id))throw Error('Invalid checkpoint cursor.');
      cursors.set(id,state);
    }
    expected=saved.revision;
    expectedPolicy=saved.policy??expectedPolicy;
    for(const [job,record] of saved.recipes??[])recovery.set(job,record);
  }
  const ready=new Set();
  for(const n of pending.values()){
    n.remaining=[...n.deps].filter(id=>pending.has(id)).length;
    if(!n.remaining)ready.add(n);
  }
  function snapshot(){
    return structuredClone({results:order.filter(n=>!pending.has(n.id)).map(n=>[n.id,context[n.id]]),
      cursors:[...cursors],recipes:[...recovery,...replayable],revision:expected,policy:expectedPolicy,
      unsafe:[...inflight].some(n=>!n.parallel)});
  }
  function guard(){
    signal.throwIfAborted();
    if(expected!==revision())failed({code:'STALE',message:'Workspace changed outside this workflow.',hint:'Inspect the revision and start a reviewed workflow.'});
    if(expectedPolicy!==policyKey())failed({code:'STALE',message:'Compute policy changed outside this workflow.',hint:'Restore the original compute settings before resuming.'});
  }
  async function restoreRead(tool,args,info){
    if(!recovery.size||!['of_results','of_query','of_validate','of_quantity','of_transform','of_design','of_custom'].includes(tool))return args;
    const result=structuredClone(args);
    for(const source of [result,...(Array.isArray(result.sources)?result.sources:[])]){
      const old=source?.job;
      if(typeof old!=='string')continue;
      const recipe=recovery.get(old);
      if(!recipe)continue;
      const {tool:producer,args:request,revision,policy}=recipe;
      // Never replay an unretained calculation, script, commit or approval.
      // Only a completed, immutable run can be reopened from its saved ID.
      const reopen=producer==='of_custom'&&request?.mode==='open'&&typeof request.runId==='string'&&
        Object.keys(request).every(k=>['mode','runId','output'].includes(k));
      if((!reopen&&!['of_run','of_analysis'].includes(producer))||revision!==expected||policy!==policyKey())
        failed({code:'STALE',message:'Cannot replay a job from another revision or compute policy.',hint:'Re-run the source analysis explicitly.'});
      if(reopen&&tool==='of_custom'&&['open','inspect'].includes(args.mode)){
        delete source.job;source.runId=request.runId;
        continue;
      }
      if(!replayed.has(old)){
        replayCount++;
        replayed.set(old,invoke({tool:producer,args:request,wait:true},()=>request,info).then(r=>r.data.id));
      }
      source.job=await replayed.get(old);
    }
    return result;
  }
  async function invoke(c,resolve,info){
    let args=resolve(c.args??{});
    if(recovery.size&&!['of_run','of_analysis'].includes(c.tool))args=await restoreRead(c.tool,args,info);
    guard();
    const policy=expectedPolicy;
    const response=await session.call(c.tool,args,{signal});
    if(!response.ok)failed(response.error);
    if(c.tool==='of_job'&&args.action==='forget')replayable.delete(args.job);
    const created=jobTools.has(c.tool)&&response.data?.state==='running'&&response.data.id;
    if(shared&&created&&c.tool==='of_custom'&&args.mode==='run'){
      // An unfinished or unretained result is never replayable as a script.
      replayable.set(created,{tool:'of_custom',output:args.output,revision:expected,policy});
    }
    if(shared&&created&&signal.aborted)void session.call('of_job',{job:created,action:'cancel'});
    // Repetition cannot enqueue a new worker per point without backpressure.
    // Wait for a newly created job even if the author omitted wait in a loop.
    const wait=c.wait||created&&info.repeating;
    if(created&&wait)activeJobs.add(created);
    if(response.revision!=null&&readRevision)expected=response.revision;
    if(shared&&c.tool==='of_custom'&&args.mode==='retain'&&response.data?.committed){
      const runId=response.data.preview?.runs?.at(-1)?.id;
      if(runId){
        const output=replayable.get(args.job)?.output;
        replayable.set(args.job,{tool:'of_custom',args:{mode:'open',runId,...(output&&{output})},revision:expected,policy});
      }
    }
    if(c.tool==='of_compute'&&['configure','reset'].includes(args.mode)&&compute)
      expectedPolicy=JSON.stringify(response.data.policy);
    guard();
    if(wait){
      let job=response.data;
      if(!job?.id||!job?.state)throw Error('wait requires a tool response containing a job ID and state.');
      let delay=30;
      while(job.state==='running'){
        notify({...info,state:'running',job});
        await pause(signal,delay);
        delay=Math.min(500,Math.round(delay*1.35));
        const poll=await session.call('of_job',{job:job.id},{signal});
        if(!poll.ok)failed(poll.error);
        guard();
        job=poll.data;
      }
      activeJobs.delete(job.id);
      if(!['complete','paused'].includes(job.state))failed(job.error??{message:'Job '+job.state});
      if(shared&&['of_run','of_analysis'].includes(c.tool)&&job.state==='complete'){
        replayable.set(job.id,{tool:c.tool,args,revision:expected,policy});
      }
      if(shared&&c.tool==='of_custom'&&job.state==='complete'){
        if(args.mode==='open'&&args.runId&&!args.allowHistorical){
          replayable.set(job.id,{tool:'of_custom',args:{mode:'open',runId:args.runId,
            ...(args.output&&{output:args.output})},revision:expected,policy});
        }
      }
      response.data=job;
    }
    return response;
  }
  async function cycle(node){
    const {id,index}=node,s=steps[index],info={index,id,tool:title(s)};
    const bindings={};
    const resolve=v=>transform(v,path=>read(path,Object.hasOwn(bindings,path.split('.')[0])?bindings:context),v2,false,functions);
    const envelope=data=>({version:1,ok:true,revision:expected,data});
    inflight.add(node);
    try{
      guard();
      let cur=cursors.get(id);
      if(!cur){
        const axes=s.sweep?Object.entries(resolve(s.sweep)):[];
        let total=1;
        for(const [name,axis] of axes){
          if(!Array.isArray(axis)||!axis.length)throw Error('Missing values for axis '+name);
          total*=axis.length;
          if(!Number.isSafeInteger(total))throw Error('Number of sweep cases exceeds integer precision.');
        }
        cur={axes,total,rows:[],iteration:0};
        cursors.set(id,cur);
      }
      const {axes,total,rows,iteration}=cur;
      if(v2){
        bindings.iteration=iteration;
        if(s.sweep)bindings.point=pointAt(axes,rows.length);
        if(s.repeat)bindings.previous=iteration?cur.previous:s.repeat.initial===undefined?null:resolve(s.repeat.initial);
      }
      Object.assign(info,{iteration:iteration+1,point:rows.length+1,total,repeating:!!(s.sweep||s.repeat)});
      notify({...info,state:'running'});
      let response;
      const skipped=s.when!==undefined&&!bool(resolve(s.when));
      if(skipped)response={...envelope(null),skipped:true};
      else {
        if(s.body){
          bindings.local=cur.local??{};
          for(const c of s.body){
            if(Object.hasOwn(bindings.local,c.id))continue;
            if(pausing){cur.local=bindings.local;return}
            response=await invoke(c,resolve,{...info,tool:c.tool,call:c.id});
            bindings.local[c.id]=response;
          }
          delete cur.local;
        }else if(s.tool)response=await invoke(s,resolve,info);
        else response=envelope(resolve(s.value));
        if(v2)bindings.response=response;
        if(s.assert!==undefined&&!bool(resolve(s.assert)))failed({code:'ASSERTION_FAILED',message:s.message??'Workflow assertion failed.',path:'steps['+index+'].assert'});
        if(s.select!==undefined)response={...response,data:resolve(s.select)};
      }
      if(s.repeat&&!skipped){
        const condition=s.repeat.until!==undefined;
        const done=condition?bool(resolve(s.repeat.until)):iteration+1===s.repeat.max;
        if(!done){
          if(iteration+1>=s.repeat.max)failed({code:'NO_CONVERGENCE',message:'Convergence condition failed after '+s.repeat.max+' iterations.',path:'steps['+index+'].repeat.until'});
          cur.previous=response;
          cur.iteration++;
          return;
        }
        response={...response,iterations:iteration+1,...(condition&&{converged:true})};
      }
      if(s.sweep){
        rows.push({point:bindings.point,response});
        cur.iteration=0;
        delete cur.previous;
        if(rows.length<total)return;
        response=envelope({total,rows});
      }
      cursors.delete(id);
      context[id]=response;
      pending.delete(id);
      ready.delete(node);
      inflight.delete(node);
      notify({...info,state:skipped&&!s.sweep?'skipped':'complete',response});
      return response;
    }catch(e){
      notify({...info,state:signal.aborted?'cancelled':'failed',error:e.detail??{message:e.message}});
      const error=Error('Step '+(index+1)+' ('+id+') · '+e.message);
      error.detail=e.detail;
      throw error;
    }finally{inflight.delete(node)}
  }
  function releaseScratch(){
    cursors.clear();
    replayable.clear();
    replayed.clear();
    recovery.clear();
  }
  function abort(){
    control.abort();
    if(!shared)session.close();
    else for(const job of activeJobs)void session.call('of_job',{job,action:'cancel'}).catch(()=>{});
    activeJobs.clear();
    releaseScratch();
  }
  async function process(single){
    if(busy)throw Error('A step is already in progress.');
    if(failure)throw failure;
    guard();busy=true;pausing=false;
    try{
      while(pending.size&&!pausing){
        if(!ready.size)throw Error('Blocked workflow. Check dependencies.');
        const batch=[],count=single?1:budget();
        for(const n of ready){
          if(batch.length&&!n.parallel)break;
          batch.push(n);
          if(!n.parallel||batch.length>=count)break;
        }
        const results=await Promise.all(batch.map(n=>cycle(n)));
        for(const node of batch)if(!pending.has(node.id)){
          for(const next of node.next)if(pending.has(next.id)&&!--next.remaining)ready.add(next);
        }
        if(single)return results[0];
        if(performance.now()-lastYield>20){await pause(signal,0);lastYield=performance.now()}
      }
    }catch(e){failure=e;if(shared&&!signal.aborted)abort();throw e}
    finally{busy=false;if(!pending.size||failure)releaseScratch()}
  }
  return {step:()=>process(true),run:()=>process(false),cancel:abort,pause(){pausing=true},snapshot,
    get done(){return !pending.size},get index(){return steps.length-pending.size},get next(){const n=ready.values().next().value;return n&&title(steps[n.index])},
    get replayCount(){return replayCount},get current(){return expected===revision()&&expectedPolicy===policyKey()},
    get budget(){return budget()},get revision(){return expected},
    result(id,page){
      const response=context[id];
      if(page&&doc.steps.find(s=>s.id===id)?.sweep&&response){
        const {rows,total}=response.data,{offset=0,count=50}=page,end=Math.min(total,offset+count);
        return structuredClone({...response,data:{total,rows:rows.slice(offset,end),offset,next:end<total?end:null}});
      }
      return structuredClone(response);
    }};
}
