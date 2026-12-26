// Shared Studio and MCP path. Inputs are sampled by a native evaluator in a
// separate worker. Only ordered numeric input pages cross the Python sandbox.
import {buildGraph} from './lab-engine.mjs';
import {compileBehavior} from './behavior.mjs';
import {checkSamples,traceWidth,traceIndex} from './behavior-trace.mjs';
import {controllerSource} from './behavior-python-step.mjs';
import {scienceDigest} from './science-digest.mjs';
import {requestScienceConsent} from './science-consent.mjs';
import {estimatePython,runPythonStream,scienceEnvironment} from './science-python.mjs';
import {getCompute} from './compute-settings.mjs';
import {deviceBudget} from './compute-queue.mjs';

const MiB=1048576;
function requireValue(ok,message,code='INVALID_ARGUMENT'){
  if(!ok)throw Object.assign(Error(message),{code});
}
function prepare(project,id,limits={}){
  const graph=buildGraph(project),node=graph.objects.get(id);
  requireValue(node?.op==='behavior'&&node.params.engine==='python','Select a Python behavior controller.');
  const refs=Object.entries(node.refs),types=Object.fromEntries(refs.map(([k,v])=>[k,graph.objects.get(v).type]));
  const m=compileBehavior(node.params,types),{packages,source,seed,channels,directions}=m.python;
  const environment=scienceEnvironment(packages);
  const ticks=Math.floor((project.end-project.start)/m.step)+1;
  const width=traceWidth(m),pageSize=Math.max(1,Math.min(1024,Math.floor(8192/Math.max(width,m.ports.length))));
  const count=1+Math.ceil(ticks/pageSize); // First packet starts the interpreter without sampling any inputs.
  const parameters={start:project.start,ms:m.step,states:m.states,initial:m.first,aliases:refs.map(([k])=>k),
    constants:m.constants,memory:m.memory,registers:Object.keys(m.memory),plant:m.initialPlant,inertia:m.inertia,channels,directions};
  const definition={name:node.name,source,seed,mode:'stream',inputs:node.refs,outputs:{channels,directions,states:m.states}};
  const inputs=refs.map(([k,v])=>({id:k+' ← '+v,rows:ticks,columns:[{id:graph.objects.get(v).name,unit:graph.unit(v)}]}));
  const body=controllerSource(source);
  const capacityBytes=new TextEncoder().encode(JSON.stringify({source:body,parameters})).length+4096+pageSize*(16+m.ports.length*32);
  const allowance=deviceBudget(getCompute()).memoryMiB;
  const outputBytes=limits.outputBytes??Math.min(Math.floor(allowance*MiB/8),Math.max(512*1024,ticks*(width*26+4)+count*128));
  const args={source:body,packages,parameters,seed,capacityBytes,outputBytes,timeoutMs:limits.timeoutMs??60000,
    automaticMemory:limits.memoryMiB==null||limits.automaticMemory===true,memoryMiB:limits.memoryMiB,
    hostBytes:outputBytes*3+(refs.length?64*MiB:0)};
  const estimate=estimatePython({...args,count});
  const key=node.controllerKey;
  const summary={id,key,ticks,stepSeconds:m.step/1000,pageSize,pages:count-1,inputs,environment,estimate,
    trace:node.pythonTrace?.key===key?'current':node.pythonTrace?'stale':'missing'};
  return {m,summary,args,plan:{definition,environment,parameters,inputs,limits:args,count,estimate,controller:true,key}};
}
export function controllerPlan(project,id,limits){
  return prepare(project,id,limits).summary;
}
export function attachTrace(project,id,trace){
  const node=buildGraph(project).objects.get(id);
  requireValue(node?.op==='behavior'&&node.params.engine==='python'&&node.controllerKey===trace?.key,
    'Controller or inputs changed. Run the current program again.','STALE');
  const lab={...project.lab,nodes:project.lab.nodes.map(n=>n.id===id?{...n,pythonTrace:trace}:n)};
  return {...project,lab};
}

export async function simulateController(project,id,{signal,limits,progress=()=>{},guard=()=>{},onPage}){
  signal.throwIfAborted();
  const {m,summary,args,plan}=prepare(project,id,limits);
  const {ticks,key,pageSize,pages,environment}=summary;
  const trace={version:1,key,count:ticks,pageSize,environment:environment.digest,pages:[],hashes:[]};
  const inputs=Object.keys(m.refs).length;
  let sampler,approved=false,before,started,missing=0,log='';
  async function* packets(){
    yield {inputs:{start:true}};
    for(let i=0;i<pages;i++){
      signal.throwIfAborted();guard();
      const offset=i*pageSize,count=Math.min(ticks-offset,pageSize);
      let rows=[];
      if(inputs){
        // The sampler's memory is part of the Python reservation. Do not queue
        // another reservation behind our own on a single-worker workstation.
        sampler??=new Worker('/lab-worker.mjs',{type:'module'});
        rows=await new Promise((resolve,reject)=>{
          sampler.onerror=e=>reject(Error(e.message||'Input sampling failed.'));
          sampler.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.rows);
          sampler.postMessage({serial:i,...(!i&&{project}),request:{mode:'controllerInputs',id,offset,count}});
        });
      }
      yield {inputs:{offset,count,rows}};
    }
  }
  try{
    await runPythonStream(args,packets(),{signal,count:pages+1,
      authorize:async packet=>{
        signal.throwIfAborted();guard();
        if(!packet.batchIndex){
          approved=await requestScienceConsent(plan,signal);
          before=performance.now();
        }
        guard();
        return approved&&packet.source===args.source&&packet.environment.digest===environment.digest;
      },
      onProgress:progress,
      onBatch:({outputs,log:text},index)=>{
        signal.throwIfAborted();guard();
        log+=(text??'').slice(0,Math.max(0,16384-log.length));
        if(!index){
          requireValue(outputs.ready===true,'Controller initialization failed.');
          started=performance.now();return;
        }
        const offset=(index-1)*pageSize,count=Math.min(ticks-offset,pageSize);
        const rows=checkSamples(outputs.samples,count,m);
        for(const row of rows)if(typeof row==='number')missing++;
        const packed=JSON.stringify(rows);
        trace.pages.push(packed);trace.hashes.push(scienceDigest(packed));
        onPage?.({offset,count,packed});
        progress(.78+.21*index/pages,'Controller · '+(offset+count).toLocaleString()+' / '+ticks.toLocaleString()+' ticks');
      }
    });
    guard();signal.throwIfAborted();
    requireValue(trace.pages.length===pages,'Controller stopped before completing the run.');
    trace.digest=traceIndex(trace);
    const columns=['mode','ageTicks','entered','transition',...Object.keys(m.memory),...m.python.channels,
      ...m.python.directions.flatMap(k=>['X','Y','Z'].map(s=>k+'.'+s)),...(m.initialPlant?['qx','qy','qz','qw','wx','wy','wz']:[])];
    return {trace,summary:{...summary,trace:'current',columns,digest:trace.digest,missing,log,
      elapsedMs:performance.now()-before,simulationMs:performance.now()-started}};
  }finally{sampler?.terminate()}
}

export async function controllerAction(a,ctx,apply){
  const {source,begin}=ctx;
  if(a.mode==='controllerApply'){
    const job=ctx.completed(a.job);
    requireValue(job.type==='controller'&&job.controlTrace&&ctx.current(job),'Choose a completed controller job with unchanged inputs.','STALE');
    const next=attachTrace(source,job.input.id,job.controlTrace);
    return apply(source.science,job.output,next.lab);
  }
  const summary=controllerPlan(source,a.id,a.limits);
  if(a.mode==='controllerPlan')return {mode:a.mode,...summary};
  const matches=p=>buildGraph(p).objects.get(a.id)?.controllerKey===summary.key;
  return begin('controller',source,a,async job=>{
    let checked=source;
    function requireCurrent(){
      const now=ctx.jobProject();
      if(now===checked)return;
      requireValue(matches(now),'Scenario changed while running the controller.','STALE');
      checked=now;
    }
    const result=await simulateController(source,a.id,{signal:job.controller.signal,limits:a.limits,
      guard:requireCurrent,
      progress:(f,label)=>{job.progress=f;job.stage=label},
      onPage:({offset,count,packed})=>{
        job.chunks.push({offset,count,blob:new Blob([packed])});job.completed=offset+count;job.total=summary.ticks;
      }});
    job.controlTrace=result.trace;
    return {total:summary.ticks,...result.summary};
  },summary.estimate,{matches});
}
