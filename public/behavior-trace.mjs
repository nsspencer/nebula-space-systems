// A Python command history is immutable data. No graph query, project import,
// timeline seek or controller inspection may start an interpreter.
import {scienceDigest} from './science-digest.mjs';
import {quaternionAxes} from './attitude-history.mjs';
import {unit} from './component-math.mjs';

const check=(ok,why)=>{if(!ok)throw Error('Python controller · '+why)};
const channels=['qx','qy','qz','qw','wx','wy','wz'];
const axes=['xAxis','yAxis','zAxis'];

export function controllerKey(graph,node,project){
  const {params,refs}=node;
  // The form shows defaults explicitly. Merely opening an agent-created
  // controller in that form must not make its saved commands stale.
  const program=JSON.parse(params.program);
  program.initial??=program.states[0];
  program.memory??={};program.constants??={};
  program.python={seed:0,packages:[],directions:[],channels:[],...program.python};
  if(program.plant)program.plant={q:[0,0,0,1],omega:[0,0,0],...program.plant};
  return scienceDigest([1,project.start,project.end,project.epoch??null,params.stepSeconds,program,Object.keys(program.memory??{}),
    Object.entries(refs).map(([key,id])=>[key,id,graph.signature(id,'controller')])]);
}

export function traceWidth(m){
  return 4+Object.keys(m.memory).length+m.python.channels.length+3*m.python.directions.length+(m.initialPlant?7:0);
}
export function checkSamples(rows,n,m){
  check(Array.isArray(rows)&&rows.length===n,'Incomplete output page.');
  const width=traceWidth(m),inputs=Object.keys(m.refs).length;
  for(const row of rows){
    if(Number.isInteger(row)&&row>=0&&row<inputs)continue;
    check(Array.isArray(row)&&row.length===width&&row.every(Number.isFinite)&&
      Number.isInteger(row[0])&&row[0]>=1&&row[0]<=m.states.length&&
      Number.isSafeInteger(row[1])&&row[1]>=0&&[0,1].includes(row[2])&&[0,row[0]].includes(row[3]),
      'Expected a finite row of declared controller outputs.');
    if(m.initialPlant)check(Math.abs(Math.hypot(...row.slice(-7,-3))-1)<1e-8,'Invalid plant quaternion.');
  }
  return rows;
}
export function traceIndex({version,key,count,pageSize,hashes,environment}){
  return scienceDigest([version,key,count,pageSize,hashes,environment]);
}
export function bindControllers(graph,project){
  for(const n of graph.objects.values())if(n.op==='behavior'&&n.params.engine==='python'){
    const trace=n.pythonTrace;
    if(!trace)continue;
    // Keep the bulk data out of graph signatures and command summaries.
    Object.defineProperty(n,'pythonTrace',{value:trace,enumerable:false});
    check(trace.version===1&&Number.isSafeInteger(trace.count)&&trace.count>0&&Number.isSafeInteger(trace.pageSize)&&trace.pageSize>0&&
      Array.isArray(trace.pages)&&Array.isArray(trace.hashes)&&trace.pages.length===Math.ceil(trace.count/trace.pageSize)&&
      trace.pages.length===trace.hashes.length&&trace.pages.every(p=>typeof p==='string')&&trace.digest===traceIndex(trace),
      'Invalid saved trace index.');
    n.traceDigest=trace.digest;
  }
  // Dependencies include retained upstream controller digests. Establish all
  // digests before walking the graph, independent of node insertion order.
  for(const n of graph.objects.values())if(n.op==='behavior'&&n.params.engine==='python'){
    const key=controllerKey(graph,n,project);
    Object.defineProperty(n,'controllerKey',{value:key});
  }
}

export function pythonHistory(model,start,end,node,read){
  const trace=node?.pythonTrace;
  if(!trace||!node.controllerKey||trace.key!==node.controllerKey||trace.count!==Math.floor((end-start)/model.step)+1){
    const reason=trace?'Python inputs changed. Run Python again.':'Run Python in Behavior Workbench to generate commands.';
    return ()=>({reason});
  }
  const entries=Object.entries(model.refs),cache=new Map(),dt=model.step/1000;
  const values=[...Object.keys(model.memory),...model.python.channels];
  return time=>{
    const tick=Math.floor((time-start)/model.step);
    if(tick<0||tick>=trace.count)return {reason:'Outside controller time range.'};
    const page=Math.floor(tick/trace.pageSize);
    if(!cache.has(page)){
      const packed=trace.pages[page];
      check(scienceDigest(packed)===trace.hashes[page],'Saved page failed its integrity check.');
      const n=Math.min(trace.pageSize,trace.count-page*trace.pageSize);
      if(cache.size>=3)cache.delete(cache.keys().next().value);
      cache.set(page,checkSamples(JSON.parse(packed),n,model));
    }
    const row=cache.get(page)[tick%trace.pageSize];
    if(typeof row==='number')return {missing:entries[row][0]};
    const [mode,age,entered,transition]=row;
    const v={...model.constants,mode,elapsed:age*dt,entered,transition,tick,t:tick*dt,dt};
    // Reading a command, state or memory register must never resample a
    // costly native input. Only explicit input inspection needs this lookup.
    for(const [k,type] of entries){
      let sample;
      const get=()=>sample??=read(k,start+tick*model.step);
      if(type==='vector')for(const [i,s] of ['X','Y','Z'].entries())
        Object.defineProperty(v,k+s,{enumerable:true,get:()=>get()?.[i]??null});
      else Object.defineProperty(v,k,{enumerable:true,get:()=>get()==null?null:Number(get())});
    }
    let pos=4;
    for(const k of values)v[k]=row[pos++];
    const directions={};
    for(const name of model.python.directions){
      directions[name]=unit(row.slice(pos,pos+3));pos+=3;
    }
    if(model.initialPlant){
      const plant=row.slice(pos);
      channels.forEach((k,i)=>v[k]=plant[i]);
      quaternionAxes(plant).forEach((a,i)=>directions[axes[i]]=a);
    }
    return {values:v,directions,streak:[]};
  };
}
