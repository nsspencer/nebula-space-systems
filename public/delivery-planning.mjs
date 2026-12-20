import {scheduleTransfers,normalizeDelivery,contactSegments} from './delivery.mjs';
import {dispatchPolicies} from './dispatch-order.mjs';
import {coverageBasis} from './coverage-stages.mjs';

// Replay the same imaging and service windows without propagating a single
// orbit again. Keep the original image-to-cell and image-to-task mapping.
export function deliveryProblem(result){
  if(!result.delivery)throw Error('Compute coverage with delivery enabled first.');
  const {start,end,settings:{delivery},delivery:{contacts,observations},cells,targets}=result;
  const requests=observations.map(({id,assetId,satId,locations,release,latest})=>
    ({id,assetId,satId,locations,release,latest}));
  const weights=new Float64Array(cells.length+targets.length);
  if(cells.length)cells.forEach((cell,i)=>{weights[targets.length+i]=cell.areaKm2;});
  else weights.fill(1);
  return {start,end,delivery,requests,contacts,weights,basis:coverageBasis(result)};
}
const sum=(rows,fn)=>rows.reduce((s,r)=>s+fn(r),0);
const priorityOf=p=>{
  const priorities=new Map(p.priorities?.map(x=>[x.satId,x.priority]));
  return r=>r.priority??priorities.get(r.satId)??1;
};
function terminalBudget({start,end,delivery,contacts}){
  const terminals=new Map(delivery.stations.map(station=>[station,{station,windows:[],peakMbps:0}]));
  const links=contactSegments(contacts,delivery);
  for(const rows of links.values())for(const c of rows){
    const lo=Math.max(start,c.start)+c.delayMs,hi=Math.min(end,c.end+c.delayMs);
    if(lo>=hi)continue;
    const t=terminals.get(c.station);
    t.windows.push([lo,hi]);t.peakMbps=Math.max(t.peakMbps,c.rateMbps);
  }
  const budgets=[];
  for(const {station,windows,peakMbps} of terminals.values()){
    // A single receiver cannot use two simultaneous passes. The fastest
    // rate across all passes gives an optimistic, never additive, bound.
    let until=-Infinity,availableMs=0;
    windows.sort((a,b)=>a[0]-b[0]);
    for(const [lo,hi] of windows){
      availableMs+=Math.max(0,hi-Math.max(lo,until));until=Math.max(until,hi);
    }
    budgets.push({station,availableMs,peakMbps,upperBytes:Math.ceil(availableMs*peakMbps*125)});
  }
  return {links,budgets};
}
function upperBounds(budgets,tasks){
  // Fractional knapsack relaxation. Ignore timing, pointing, storage and
  // energy. Count and value maxima may correspond to different selections.
  let bytes=sum(budgets,b=>b.upperBytes),upperCount=0,upperValue=0,remaining=bytes;
  const sorted=tasks.slice().sort((a,b)=>a.bytes-b.bytes);
  for(const r of sorted){
    if(r.bytes>remaining)break;
    upperCount++;remaining-=r.bytes;
  }
  sorted.sort((a,b)=>b.priority/b.bytes-a.priority/a.bytes);
  for(const t of sorted){
    if(bytes<=0)break;
    upperValue+=t.priority*Math.min(1,bytes/t.bytes);
    bytes-=t.bytes;
  }
  return {upperCount,upperValue};
}
function ledger(problem,policy,context){
  const {start,end,weights}=problem,p={...problem.delivery,policy};
  const priority=priorityOf(p),rows=scheduleTransfers({...problem,delivery:p});
  const terminals=context.budgets.map(x=>({...x,usedMs:0,receivedBytes:0}));
  const terminalById=new Map(terminals.map(x=>[x.station,x]));
  const bookings=new Map(),vehicles=new Map(),covered=new Set();
  const tasks=rows.map(r=>{
    const t={id:r.id,satId:r.satId,assetId:r.assetId,priority:priority(r),release:r.release,latest:r.latest,
      start:r.start,end:r.end,deadline:r.deadline,arrival:r.arrival,bytes:r.bytes,received:r.received,
      status:r.arrival!=null?'Delivered':r.start==null?'Skipped':'Incomplete',reason:r.reason,
      transfers:r.transfers,freeBytesAtCapture:r.start==null?null:Math.round(p.storageMB*1e6)-r.storedBytes,
      chargeAfterWh:r.transfers.at(-1)?.chargeWh??r.chargeWh??null,conflicts:[]};
    if(r.arrival!=null)for(const i of r.locations??[])covered.add(i);
    if(!vehicles.has(r.satId))vehicles.set(r.satId,{satId:r.satId,peakBytes:0,charge:p.initialWh,at:start});
    const vehicle=vehicles.get(r.satId);
    vehicle.peakBytes=Math.max(vehicle.peakBytes,r.storedBytes??0);
    const at=r.transfers.at(-1)?.end??r.end;
    if(at!=null&&at>=vehicle.at){vehicle.at=at;vehicle.charge=t.chargeAfterWh;}
    for(const segment of r.transfers){
      const {station,delayMs=0}=segment,terminal=terminalById.get(station);
      terminal.usedMs+=segment.end-segment.start;
      terminal.receivedBytes+=segment.bytes;
      if(!bookings.has(station))bookings.set(station,[]);
      bookings.get(station).push({start:segment.start+delayMs,end:segment.end+delayMs,id:r.id,satId:r.satId,station});
    }
    return t;
  });
  for(const t of terminals){
    t.idleMs=t.availableMs-t.usedMs;
    const windows=bookings.get(t.station)??[];
    windows.sort((a,b)=>a.start-b.start);
    if(t.idleMs<0||windows.some((w,i)=>i&&w.start<windows[i-1].end))
      throw Error('Terminal accounting found overlapping bookings for '+t.station+'.');
  }
  for(const t of tasks){
    if(t.arrival!=null||t.start==null)continue;
    const busy=new Map();
    for(const c of context.links.get(t.satId)??[]){
      const lo=Math.max(c.start,t.end)+c.delayMs,hi=Math.min(end,t.deadline,c.end+c.delayMs);
      if(lo>=hi)continue;
      const list=bookings.get(c.station)??[];
      let a=0,b=list.length;
      while(a<b){const m=(a+b)>>>1;if(list[m].end<=lo)a=m+1;else b=m;}
      for(;a<list.length&&list[a].start<hi;a++)if(list[a].id!==t.id)busy.set(list[a].id,list[a]);
    }
    t.conflicts=[...busy.values()];
  }
  const fleet=Array.from(vehicles.values(),v=>({satId:v.satId,minFreeBytes:Math.round(p.storageMB*1e6)-v.peakBytes,
    finalWh:Math.min(p.capacityWh,v.charge+p.chargeW*(end-v.at)/3600000),reserveWh:p.reserveWh}));
  const completed=tasks.filter(r=>r.arrival!=null);
  const area=weights&&sum(weights,x=>x);
  return {policy,tasks,terminals,fleet,images:tasks.filter(r=>r.start!=null).length,delivered:completed.length,
    value:sum(completed,t=>t.priority),received:sum(tasks,t=>t.received),
    deliveredPct:area?100*sum([...covered],i=>weights[i])/area:null};
}

// Exact small reference for the fixed-exposure, preemptible, one-receiver
// problem. One request per spacecraft removes any inter-image onboard
// resource coupling. An integral byte rate ensures splitting at integer ms
// never loses a byte. EDF is a feasibility oracle for each selected subset.
function referenceJobs(problem,context,run){
  const {delivery:p,end}=problem;
  if(p.stations.length!==1)return {reason:'The exact reference needs a single receiving station.'};
  if(new Set(run.tasks.map(t=>t.satId)).size!==run.tasks.length)
    return {reason:'The exact reference needs one image request per spacecraft.'};
  const jobs=[],turn=Math.ceil((p.slewS+p.settleS)*1000);
  for(const t of run.tasks){
    if(t.start==null)continue;
    const windows=[];
    for(const c of context.links.get(t.satId)??[]){
      const open=Math.max(c.start,t.end+turn),close=Math.min(end,t.deadline,c.end);
      if(close<=open)continue;
      if(c.delayMs||!Number.isSafeInteger(c.rateMbps*125))return {reason:'The exact reference needs zero delay and integral bytes per millisecond.'};
      const last=windows.at(-1);
      if(last&&open<=last.close&&c.rateMbps===last.rate)last.close=Math.max(last.close,close);
      else windows.push({open,close,rate:c.rateMbps});
    }
    if(windows.length>1)return {reason:'The exact reference needs one contiguous fixed-rate service window per spacecraft.'};
    if(!windows.length)continue;
    const {open,close,rate}=windows[0],duration=Math.ceil(t.bytes/(rate*125));
    if(duration>close-open)continue;
    const atCapture=Math.min(p.capacityWh,p.initialWh+p.chargeW*(t.start-problem.start)/3600000);
    const charge=Math.min(p.capacityWh,atCapture+(p.chargeW-p.collectW)*(t.end-t.start)/3600000);
    if(charge-Math.max(0,p.transmitW-p.chargeW)*duration/3600000<p.reserveWh-1e-12)
      return {reason:'The exact reference needs sufficient energy at capture to send without waiting for recharge.'};
    jobs.push({id:t.id,satId:t.satId,priority:t.priority,open,close,duration});
  }
  return {jobs:jobs.sort((a,b)=>a.open-b.open||a.close-b.close),station:p.stations[0]};
}
function feasible(chosen){
  const ready=[],segments=[];
  let clock=0,i=0;
  while(i<chosen.length||ready.length){
    if(!ready.length)clock=chosen[i].open;
    while(i<chosen.length&&chosen[i].open<=clock)ready.push({...chosen[i++]});
    ready.sort((a,b)=>b.close-a.close);
    const job=ready.at(-1),stop=Math.min(clock+job.duration,chosen[i]?.open??Infinity);
    if(stop>job.close)return null;
    segments.push({id:job.id,satId:job.satId,start:clock,end:stop});
    job.duration-=stop-clock;clock=stop;
    if(!job.duration)ready.pop();
  }
  return segments;
}
export function compareDeliveryPolicies(input,{policies=Object.keys(dispatchPolicies),priorities,exact=false,onProgress=()=>{},signal}={}){
  if(!policies.length)throw Error('Choose at least one scheduling policy.');
  const delivery=normalizeDelivery({...input.delivery,...(priorities&&{priorities})});
  const problem={...input,delivery},context=terminalBudget(problem);
  const runs=policies.map((policy,i)=>{
    signal?.throwIfAborted();
    onProgress({progress:i/policies.length,message:'Comparing '+dispatchPolicies[policy]});
    return ledger(problem,policy,context);
  });
  const bounds=upperBounds(context.budgets,runs[0].tasks);
  const model=referenceJobs(problem,context,runs[0]);
  const reference={scope:'Maximum delivered priority with frozen exposures and preemptible single-station transfers',
    reason:model.reason??null,eligible:model.jobs?.length??0};
  if(model.jobs){
    const n=model.jobs.length;
    reference.cases=n<53?String(2**n):'2^'+n;
    if(exact){
      const count=1n<<BigInt(n);
      let best={value:0,delivered:0,segments:[],ids:[]},last=0;
      for(let mask=0n;mask<count;mask++){
        if((mask&255n)===0n){
          signal?.throwIfAborted();
          if(performance.now()-last>100){
            onProgress({progress:Number((mask*10000n)/count)/10000,message:'Exact reference · '+mask+' / '+reference.cases});
            last=performance.now();
          }
        }
        const selected=model.jobs.filter((_,j)=>mask&(1n<<BigInt(j)));
        const value=sum(selected,t=>t.priority);
        if(value<best.value||value===best.value&&selected.length<=best.delivered)continue;
        const segments=feasible(selected);
        if(segments)best={value,delivered:selected.length,segments,ids:selected.map(t=>t.id)};
      }
      reference.optimum={...best,station:model.station};
    }
  }
  return {basis:problem.basis,delivery,runs,bounds,reference};
}
