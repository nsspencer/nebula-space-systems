// Synchronous sampled-data controllers. Each evaluator owns its history.
// Expressions see one input snapshot. A command at tick k affects the plant at k+1.
import {validateVariables,unit} from './component-math.mjs';
import {quaternionAxes} from './attitude-history.mjs';
import {equation} from './behavior-wasm.mjs';

function check(test,message){if(!test)throw Error('Behavior · '+message);}
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const triple=v=>Array.isArray(v)&&v.length===3;
const keys=(obj,allowed,label)=>{
  check(object(obj),'Expected an object for '+label);
  for(const k of Object.keys(obj))check(allowed.includes(k),'Unexpected '+label+' field “'+k+'”');
};
const plantNames=['qx','qy','qz','qw','wx','wy','wz'];
const axes=['xAxis','yAxis','zAxis'];
const system=['mode','elapsed','dt','entered','transition','tick'];
const normalize=q=>{
  const n=Math.hypot(...q);
  check(n>1e-14&&Number.isFinite(n),'Invalid quaternion. Check the step and torques.');
  return q.map(x=>x/n);
};
// Body-to-inertial, scalar-last quaternion and body rates in rad/s.
// Euler's rigid-body equations with diagonal inertia and zero-order hold torque.
function integrate(state,I,tau,dt){
  const slope=([x,y,z,w,a,b,c])=>[
    (w*a+y*c-z*b)/2,(w*b+z*a-x*c)/2,(w*c+x*b-y*a)/2,-(x*a+y*b+z*c)/2,
    (tau[0]+(I[1]-I[2])*b*c)/I[0],(tau[1]+(I[2]-I[0])*c*a)/I[1],(tau[2]+(I[0]-I[1])*a*b)/I[2]];
  const plus=(d,s)=>state.map((x,i)=>x+s*d[i]);
  const a=slope(state),b=slope(plus(a,dt/2)),c=slope(plus(b,dt/2)),d=slope(plus(c,dt));
  const next=plus(a.map((x,i)=>x+2*b[i]+2*c[i]+d[i]),dt/6);
  check(next.every(Number.isFinite),'Unstable plant integration. Reduce the control step.');
  return [...normalize(next.slice(0,4)),...next.slice(4)];
}

export function compileBehavior(params,refs={}){
  let p;
  try{p=JSON.parse(params.program);}catch(error){throw Error('Behavior · invalid program JSON. '+error.message);}
  keys(p,['version','states','initial','constants','memory','sense','rules','enter','exit','signals','update','vectors','plant','python'],'program');
  const {states,constants={},memory={},rules=[],plant}=p;
  check(p.version===1&&Array.isArray(states)&&states.length&&states.every(s=>typeof s==='string'&&s.trim())&&
    new Set(states).size===states.length,'Use version 1 and distinct nonempty state names.');
  const stateNo=s=>{const code=states.indexOf(s)+1;check(code,'Unknown state “'+s+'”');return code;};
  const first=stateNo(p.initial??states[0]);
  const step=Math.round(params.stepSeconds*1000);
  check(Number.isSafeInteger(step)&&step>=1&&Math.abs(params.stepSeconds*1000-step)<1e-6,'Use an integer number of milliseconds per tick.');
  const dt=step/1000,engine=params.engine;
  check(['auto','wasm','js','python'].includes(engine),'Choose a controller runtime.');
  check((engine==='python')===Object.hasOwn(p,'python'),'Select the Python runtime for a Python program.');
  for(const v of [constants,memory])check(object(v)&&Object.values(v).every(Number.isFinite),'Use finite initial memory and constants.');
  const inputNames=Object.keys(refs);
  validateVariables(inputNames);
  const ports=inputNames.flatMap(k=>refs[k]==='vector'?[k+'X',k+'Y',k+'Z']:[k]);
  const names=[...system,...ports,...Object.keys(constants),...Object.keys(memory)];
  let initialPlant;
  if(plant){
    keys(plant,['inertia','q','omega','torque'],'plant');
    const {q=[0,0,0,1],omega=[0,0,0],inertia,torque}=plant;
    check(triple(inertia)&&inertia.every(x=>Number.isFinite(x)&&x>0)&&triple(omega)&&omega.every(Number.isFinite)&&
      Array.isArray(q)&&q.length===4&&q.every(Number.isFinite)&&(p.python?torque===undefined:triple(torque)),
      'Supply three inertias, body rates and a scalar-last quaternion. In Python return torque from step().');
    initialPlant=[...normalize(q),...omega];
    names.push(...plantNames);
  }
  validateVariables(names);
  if(engine==='python'){
    keys(p,['version','states','initial','constants','memory','plant','python'],'Python program');
    keys(p.python,['source','channels','directions','packages','seed'],'Python');
    const {source,channels=[],directions=[],packages=[],seed=0}=p.python;
    check(typeof source==='string'&&source.trim(),'Define step(sample, memory) in Python.');
    check(Array.isArray(packages)&&packages.every(x=>typeof x==='string')&&Number.isInteger(seed)&&seed>=0&&seed<2**32,
      'Supply a package list and unsigned 32-bit seed.');
    check(Array.isArray(channels)&&Array.isArray(directions),'Use arrays of channel and direction names.');
    validateVariables([...names,...channels]);
    const vectorKeys=[...directions,...(plant?axes:[])];
    validateVariables(vectorKeys);
    return {python:{source,channels,directions,packages,seed},states,first,refs,step,initialPlant,
      constants,memory,inertia:plant?.inertia,ports,vectorKeys,names:[...names,...channels,'t']};
  }
  function expr(text,path){
    try{
      const f=equation(typeof text==='number'?String(text):text,[...names],engine);
      return v=>{
        const value=f(v);
        check(Number.isFinite(value),path+' is undefined at +'+v.t+' s');
        return value;
      };
    }catch(e){throw Error('Behavior · '+path+' · '+e.message);}
  }
  function assignments(data,label,declare=false){
    check(object(data),'Expected equations for '+label);
    return Object.entries(data).map(([k,text])=>{
      if(!declare)check(Object.hasOwn(memory,k),'Declare memory “'+k+'” before writing it.');
      const f=expr(text,label+'.'+k);
      if(declare){names.push(k);validateVariables(names);}
      return [k,f];
    });
  }
  const actions=label=>{
    const map=p[label]??{};
    check(object(map),'Use state names for '+label);
    return new Map(Object.entries(map).map(([key,data])=>[stateNo(key),assignments(data,label+'.'+key)]));
  };
  const sense=assignments(p.sense??{},'sense',true);
  const enter=actions('enter'),exit=actions('exit');
  check(Array.isArray(rules),'Use an ordered list of rules.');
  const gates=rules.map((r,i)=>{
    const label='rule '+(i+1);
    keys(r,['from','to','when','edge','hold','after','set'],label);
    const {after=0,hold=0,edge='level'}=r;
    check([after,hold].every(x=>Number.isFinite(x)&&x>=0)&&['rising','falling','level'].includes(edge),'Check edge and timing on '+label);
    return {from:r.from==null?0:stateNo(r.from),to:stateNo(r.to),after,hold,edge,
      test:expr(r.when??1,label),write:assignments(r.set??{},label+'.set')};
  });
  const signals=assignments(p.signals??{},'signals',true),update=assignments(p.update??{},'update');
  const torque=plant?.torque.map((s,i)=>expr(s,'torque '+i));
  const vectors=p.vectors??{};
  check(object(vectors),'Use named vectors.');
  const vectorKeys=[...Object.keys(vectors),...(plant?axes:[])];
  validateVariables(vectorKeys);
  const directions=Object.entries(vectors).map(([k,v])=>{
    check(triple(v),'Supply three components for '+k);
    return [k,v.map((s,i)=>expr(s,k+'['+i+']'))];
  });
  function initial(){
    return {mode:first,registers:memory,plant:initialPlant,age:0,seen:false,streak:[],prior:[]};
  }
  function tick(last,index,inputs){
    const v={...constants,...last.registers,...inputs,t:index*dt,dt,tick:index,mode:last.mode,elapsed:last.age*dt,
      entered:Number(!last.seen),transition:0};
    if(plant)plantNames.forEach((k,i)=>v[k]=last.plant[i]);
    const write=list=>Object.assign(v,Object.fromEntries((list??[]).map(([k,f])=>[k,f(v)])));
    for(const [k,f] of sense)v[k]=f(v);
    if(!last.seen)write(enter.get(v.mode));
    const prior=[],streak=[];
    let winner=-1;
    for(const [i,r] of gates.entries()){
      const value=!!r.test(v);
      prior.push(value);
      const match=r.edge==='falling'?!value:value;
      const eligible=(!r.from||r.from===v.mode)&&match;
      const onset=r.edge==='level'||last.prior[i]===!value;
      const count=eligible&&(onset||last.streak[i])?(last.streak[i]??0)+1:0;
      streak.push(count);
      const held=(count-1)*dt;
      if(winner<0&&count&&v.elapsed+1e-10>=r.after&&held+1e-10>=r.hold&&
        (r.to!==v.mode||r.from===v.mode))winner=i;
    }
    if(winner>=0){
      const r=gates[winner];
      write(exit.get(v.mode));write(r.write);
      v.mode=r.to;v.elapsed=0;v.transition=winner+1;v.entered=1;
      write(enter.get(v.mode));streak.fill(0);
    }
    for(const [k,f] of signals)v[k]=f(v);
    const out=Object.fromEntries(directions.map(([k,fs])=>[k,unit(fs.map(f=>f(v)))]));
    if(plant)quaternionAxes(last.plant).forEach((a,i)=>out[axes[i]]=a);
    const registers=Object.fromEntries(Object.keys(memory).map(k=>[k,v[k]]));
    for(const [k,f] of update)registers[k]=f(v);
    const next={mode:v.mode,age:winner>=0?1:last.age+1,registers,prior,streak,seen:true,
      plant:plant&&integrate(last.plant,plant.inertia,torque.map(f=>f(v)),dt)};
    return {values:v,directions:out,next,streak};
  }
  return {initial,tick,step,states,refs,vectorKeys,names:[...names,'t'],rules:gates.length};
}

// Retain a short history plus sparse seeds. Evicting a seed only changes the
// replay cost. A seek never advances a controller twice for the same tick.
export function behaviorHistory(model,start,read){
  check(!model.python,'Use an approved Python controller trace.');
  const rows=new Map(),seeds=new Map(),entries=Object.entries(model.refs);
  const estimate=512+model.names.length*64+model.rules*32+model.vectorKeys.length*128;
  const capacity=Math.max(2,Math.floor(2**20/estimate)),stride=Math.max(32,Math.floor(capacity/2));
  function store(map,i,row,limit){
    map.set(i,row);
    if(map.size>limit)map.delete(map.keys().next().value);
  }
  function advance(last,i){
    const inputs={};
    for(const [name,type] of entries){
      const v=read(name,start+i*model.step);
      if(v==null)return {missing:name,next:{...last,streak:[],prior:[]}};
      if(type==='vector')for(const [j,s] of ['X','Y','Z'].entries())inputs[name+s]=v[j];
      else inputs[name]=Number(v);
    }
    return model.tick(last,i,inputs);
  }
  let cursor=-1,next;
  return time=>{
    const index=Math.floor((time-start)/model.step);
    if(rows.has(index))return rows.get(index);
    if(cursor<0||cursor>=index){
      cursor=-1;next=model.initial();
      for(const [i,state] of seeds)if(i<=index&&i>cursor+1){cursor=i-1;next=state;}
    }
    for(let i=cursor+1;i<=index;i++){
      if(i%stride===0)store(seeds,i,next,capacity);
      const row=advance(next,i);
      store(rows,i,row,capacity);
      next=row.next;cursor=i;
    }
    return rows.get(index);
  };
}
