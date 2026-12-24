// Feedback-driven, browser-local optimizers. No solver knows how the study
// evaluates a case, computes a score, binds a dataset or obtains consent.
import {solverSchema} from './science-solver-schema.mjs';
export {solverSchema};

function check(ok,message){
  if(!ok)throw Object.assign(Error(message),{code:'INVALID_STUDY'});
}
const record=x=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const unit=x=>Math.min(1,Math.max(0,x));
const canonical=x=>x===0?0:x; // portable JSON has no negative zero
const controls={
  gradient:['initialStep','reduction','difference'],pattern:['initialStep','reduction'],
  differentialEvolution:['population','mutation','crossover']
};

export function validateSolver(summary){
  const {variables,mode,count,seed=0,parameters={},objective,solver={}}=summary;
  check(Object.hasOwn(controls,mode),'Choose gradient, pattern or differentialEvolution.');
  check(Number.isSafeInteger(count)&&count>0,'Choose a positive maximum number of evaluations.');
  check(Number.isInteger(seed)&&seed>=0&&seed<=4294967295,'Use an unsigned 32-bit solver seed.');
  check(['min','max'].includes(objective?.direction),'Choose the objective direction.');
  check(Array.isArray(variables)&&variables.length&&record(parameters),'Choose at least one bounded continuous parameter.');
  const used=new Set();
  for(const axis of variables){
    check(record(axis)&&typeof axis.id==='string'&&axis.id.trim()&&!used.has(axis.id),'Choose distinct variable IDs.');
    const {id,min,max}=axis;
    check(Number.isFinite(min)&&Number.isFinite(max)&&min<max&&axis.values===undefined&&axis.steps===undefined,
      'Specify increasing continuous bounds for '+id+'.');
    check(!Object.hasOwn(parameters,id)||Number.isFinite(parameters[id]),'Use a numeric initial value for '+id+'.');
    used.add(id);
  }
  const allowed=['xtol','ftol','stallGenerations',...controls[mode]];
  check(record(solver),'Specify solver controls as an object.');
  for(const key of Object.keys(solver))check(allowed.includes(key),key+' is not a '+mode+' control.');
  const resolved={};
  for(const key of allowed){
    const field=solverSchema.properties[key];
    const value=Object.hasOwn(solver,key)?solver[key]:field.default??Math.max(8,8*variables.length);
    check((field.type==='integer'?Number.isSafeInteger(value):Number.isFinite(value))&&
      !(value<field.minimum||value>field.maximum||value<=field.exclusiveMinimum||value>=field.exclusiveMaximum),
      'Invalid solver '+key+'. '+field.description);
    resolved[key]=value;
  }
  return resolved;
}

// A private Mulberry32 stream. Sampling never advances a shared RNG.
function sampler(seed){
  let state=seed;
  function word(){
    state=(state+0x6d2b79f5)>>>0;
    let t=Math.imul(state^(state>>>15),state|1);
    t^=t+Math.imul(t^(t>>>7),t|61);
    return (t^(t>>>14))>>>0;
  }
  return ()=>(word()*2097152+(word()>>>11))/2**53;
}

function initial(axis,value){
  if(value===undefined)return .5;
  const {min,max}=axis;
  if(value<=min)return 0;
  if(value>=max)return 1;
  return Number.isFinite(max-min)?(value-min)/(max-min):(value/2-min/2)/(max/2-min/2);
}
function physical({min,max},x){
  if(x<=0)return min;
  if(x>=1)return max;
  return min<0&&max>0?min*(1-x)+max*x:min+(max-min)*x;
}
function better(a,b){
  if(!b)return true;
  if(a.feasible!==b.feasible)return a.feasible;
  if(!a.feasible&&a.violation!==b.violation)return a.violation<b.violation;
  return a.score<b.score; // stable first winner on exact ties
}
function significant(before,after,tolerance){
  if(!better(after,before))return false;
  if(before.feasible!==after.feasible)return true;
  const violation=!before.feasible&&before.violation!==after.violation;
  const a=violation?before.violation:before.score,b=violation?after.violation:after.score;
  if(!Number.isFinite(a))return Number.isFinite(b);
  const scale=Math.max(1,Math.abs(a),Math.abs(b));
  return a/scale-b/scale>tolerance;
}

// Poll the positive and negative coordinate directions, using the same
// center for the entire stencil. A bound that pins an axis costs no call.
function* poll(state,center,radius){
  const {x}=center,blocked=[],prior=state.best;
  for(let i=0;i<x.length;i++){
    for(const sign of [1,-1]){
      const step=unit(x[i]+sign*radius);
      if(step===x[i])continue;
      const trial=x.slice();
      trial[i]=step;
      const candidate=yield* state.evaluate(trial);
      if(center.feasible&&!candidate.feasible&&Number.isFinite(candidate.violation))
        blocked.push({i,step});
    }
  }
  // A binding shared resource can block every single-coordinate decrease
  // while allowing a trade between two coordinates. Try paired moves only
  // at a blocked feasible point. Stop at the first improvement.
  if(state.best!==prior)return;
  for(const {i,step} of blocked){
    for(let j=0;j<x.length;j++)if(j!==i)for(const sign of [1,-1]){
      const partner=unit(x[j]+sign*radius);
      if(partner===x[j])continue;
      const trial=x.slice();
      trial[i]=step;trial[j]=partner;
      yield* state.evaluate(trial);
      if(state.best!==prior)return;
    }
  }
}

// Central differences inside the box, with a one-sided derivative when
// a bound or invalid sample excludes a neighbor. Until feasible, descend
// the aggregate constraint residual. Scale once across all directions so
// large finite responses do not overflow in the subtraction.
function* gradient(state,center,h){
  const {x,feasible}=center;
  const metric=p=>feasible?p.feasible?p.score:Infinity:p.violation;
  let scale=1;
  const slopes=[];
  for(let i=0;i<x.length;i++){
    let a=x[i],b=a,lo=metric(center),hi=lo;
    for(const sign of [-1,1]){
      const step=unit(x[i]+sign*h);
      if(step===x[i])continue;
      const trial=x.slice();
      trial[i]=step;
      const value=metric(yield* state.evaluate(trial));
      if(!Number.isFinite(value))continue;
      if(sign===-1){a=step;lo=value}else{b=step;hi=value}
    }
    if(a===b||!Number.isFinite(lo)||!Number.isFinite(hi)){slopes.push(null);continue}
    slopes.push({lo,hi,span:b-a});
    scale=Math.max(scale,Math.abs(lo),Math.abs(hi));
  }
  let norm=0;
  const dir=slopes.map((sample,i)=>{
    if(!sample)return 0;
    const v=(sample.lo/scale-sample.hi/scale)/sample.span;
    if(!Number.isFinite(v)||v<0&&x[i]===0||v>0&&x[i]===1)return 0;
    norm=Math.max(norm,Math.abs(v));
    return v;
  });
  return norm?dir.map(v=>v/norm):null;
}

function* local(state,x,settings,mode){
  const {initialStep,reduction,difference,xtol}=settings;
  let radius=initialStep;
  yield* state.evaluate(x);
  for(;;){
    const center=state.best;
    if(mode==='gradient'){
      const direction=yield* gradient(state,center,Math.min(difference,radius));
      if(direction){
        // One projected trial per iteration. Only enlarge the trust radius
        // after a successful full step, never for a tiny difference probe.
        const target=center.x.map((v,i)=>unit(v+radius*direction[i]));
        const trial=yield* state.evaluate(target);
        if(state.best===trial)radius=Math.min(initialStep,radius/reduction);
        else{
          // A steep coordinate can mask descent along a shallow one.
          const prior=state.best;
          yield* poll(state,center,radius);
          if(state.best===prior)radius*=reduction;
        }
      }else{
        // A flat, missing or constrained derivative is not a certificate of
        // stationarity. Try an actual coordinate poll before contracting.
        yield* poll(state,center,radius);
        if(state.best===center)radius*=reduction;
      }
    }else{
      yield* poll(state,center,radius);
      if(state.best===center)radius*=reduction;
      else{
        const next=state.best.x.map((v,i)=>unit(2*v-center.x[i]));
        if(next.some((v,i)=>v!==state.best.x[i]))yield* state.evaluate(next);
      }
    }
    const reason=state.stop(center,radius<=xtol);
    if(reason)return reason;
  }
}

function* evolution(state,x,settings,seed){
  const rand=sampler(seed);
  const {population,mutation,crossover,xtol}=settings,n=x.length;
  let pool=[];
  // Grow incrementally so even a budget smaller than one population
  // allocates only evaluated points and returns an honest partial result.
  const initialized=Math.min(state.limit,population);
  for(let i=0;i<initialized;i++)pool.push(yield* state.evaluate(i?x.map(()=>rand()):x));
  if(initialized<population)return 'evaluationLimit';
  for(;;){
    const start=state.best,next=[];
    for(let i=0;i<population;i++){
      const used=[i];
      // Uniform rank among the unused entries. Three different parents
      // excluding the current target, without an unbounded rejection loop.
      function parent(){
        let index=Math.floor(rand()*(population-used.length));
        for(const reserved of used)if(index>=reserved)index++;
        used.push(index);used.sort((a,b)=>a-b);
        return pool[index].x;
      }
      const a=parent(),b=parent(),c=parent(),forced=Math.floor(rand()*n);
      const target=pool[i],trial=target.x.map((v,j)=>
        j===forced||rand()<crossover?unit(a[j]+mutation*(b[j]-c[j])):v);
      const candidate=yield* state.evaluate(trial);
      next.push(better(candidate,target)?candidate:target);
    }
    pool=next;
    let span=0;
    for(let i=0;i<n;i++){
      let lo=1,hi=0;
      for(const member of pool){lo=Math.min(lo,member.x[i]);hi=Math.max(hi,member.x[i])}
      span=Math.max(span,hi-lo);
    }
    const reason=state.stop(start,span<=xtol);
    if(reason)return reason;
  }
}

// Yield only varied fields, receive one score per evaluation. No collection
// of trial histories or access to the analysis data lives in the optimizer.
export function* optimize(summary){
  const settings=validateSolver(summary);
  const {count,mode,seed=0,parameters={}}=summary;
  const axes=summary.variables.map(({id,min,max})=>({id,min,max}));
  const sign=summary.objective.direction==='max'?-1:1;
  const origins=axes.map(axis=>Object.hasOwn(parameters,axis.id)?
    Math.max(axis.min,Math.min(axis.max,parameters[axis.id])):undefined);
  const start=axes.map((axis,i)=>initial(axis,origins[i]));
  const fields=x=>Object.fromEntries(axes.map((axis,i)=>[axis.id,
    canonical(x[i]===start[i]&&origins[i]!==undefined?origins[i]:physical(axis,x[i]))]));
  const exhausted=Symbol('evaluation limit');
  let evaluations=0,iterations=0,stalled=0,feasible=0;
  const state={
    best:null,limit:count,
    *evaluate(x){
      if(evaluations===count)throw exhausted;
      const reply=yield fields(x);
      check(record(reply)&&typeof reply.feasible==='boolean'&&
        (reply.value===null||Number.isFinite(reply.value))&&
        (Number.isFinite(reply.violation)||reply.violation===Infinity)&&reply.violation>=0&&
        (!reply.feasible||reply.violation===0&&reply.value!==null),
        'A solver trial needs a finite objective or null, a feasibility flag and a nonnegative violation.');
      const point={x,index:evaluations++,score:reply.value===null?Infinity:sign*reply.value,
        feasible:reply.feasible,violation:canonical(reply.violation),value:canonical(reply.value)};
      if(point.feasible)feasible++;
      if(better(point,state.best))state.best=point;
      return point;
    },
    stop(before,narrow){
      iterations++;
      stalled=significant(before,state.best,settings.ftol)?0:stalled+1;
      if(narrow)return 'positionTolerance';
      if(stalled>=settings.stallGenerations)return 'stalled';
    }
  };
  let reason;
  try{
    reason=mode==='differentialEvolution'?yield* evolution(state,start,settings,seed):
      yield* local(state,start,settings,mode);
  }catch(e){
    if(e!==exhausted)throw e;
    reason='evaluationLimit';
  }
  const p=state.best;
  const best=p?{index:p.index,parameters:fields(p.x),value:p.value,feasible:p.feasible,
    violation:Number.isFinite(p.violation)?p.violation:null}:null;
  return {reason,converged:reason==='positionTolerance'&&!!p?.feasible,
    evaluations,iterations,feasible,stalled,best};
}
