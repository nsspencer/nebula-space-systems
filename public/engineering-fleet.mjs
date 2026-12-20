// Shared-ground planning replay. Fly each spacecraft with the same equipment
// assumptions, then arbitrate the powered transmission windows on a common
// clock. Capture opportunities and atmospheric states are held fixed.
import {networkRun} from './engineering-network.mjs';
export function coupledFleet(p,c,lib,restore,factory){
  const options=definition(p,c);
  return networkRun(p,c,lib,restore,factory,options,comparator(options.settings.policy),processGround);
}
export const fleetChoices={policy:['deadline','priority','oldest']};
export function fleetDefaults(){
  return {
    settings:{enabled:false,coupled:false,allocationS:5,policy:'deadline',preempt:true,switchS:5,channels:1,groundServers:1,referencePriority:5},
    members:[{enabled:true,spacecraft:'',priority:5,downlinkPct:100,requestOffsetS:0,batteryWh:0,recorderMB:0,processingMBps:0}],
    terminals:[{enabled:false,station:'',channels:1,outageStartS:0,outageDurationS:0}]
  };
}
const check=(ok,message)=>{if(!ok)throw Error(message);};
const finite=Number.isFinite,eps=1e-9;
const whole=v=>Number.isSafeInteger(v)&&v>=0;
const nonnegative=v=>finite(v)&&v>=0;
const pct=(a,b)=>b>0?100*a/b:null;
const sum=(a,k)=>a.reduce((s,r)=>s+r[k],0);
const tick=t=>Math.round(t*1e9)/1e9;

function definition(project,config){
  const {settings:s,members,terminals}=config.fleet;
  check(s&&Array.isArray(members)&&Array.isArray(terminals),'Use the fleet planning template.');
  check(fleetChoices.policy.includes(s.policy)&&typeof s.preempt==='boolean'&&nonnegative(s.switchS)&&whole(s.channels)&&s.channels>0&&
    whole(s.groundServers)&&finite(s.referencePriority),'Check fleet policy, switch time, ground servers and channels.');
  const ids=new Map(project.records.map(r=>[r[0],r[1]]));
  const selected=new Map();
  function add(id,priority,downlinkPct,requestOffsetS){
    check(ids.has(id),'Select another existing spacecraft for the fleet.');
    check(!selected.has(id),'Each spacecraft may appear once in the fleet. The reference is included automatically.');
    check(finite(priority)&&nonnegative(downlinkPct)&&nonnegative(requestOffsetS),'Check member priority, downlink percentage and request offset.');
    selected.set(id,{id,name:ids.get(id),priority,downlinkPct,requestOffsetS,rank:selected.size});
  }
  add(config.spacecraft,s.referencePriority,100,0);
  const explicit=new Set(members.filter(m=>m.enabled&&m.spacecraft).map(m=>m.spacecraft));
  for(const m of members)if(m.enabled){
    const id=m.spacecraft||[...ids.keys()].find(k=>!selected.has(k)&&!explicit.has(k));
    add(id,m.priority,m.downlinkPct,m.requestOffsetS);
  }
  const sites=new Map(config.operations.stations.map(x=>[x.id,{station:x.id,channels:s.channels}]));
  if(config.operations.network.relayMbps>0){
    check(!sites.has('Relay'),'Reserve the name Relay for the scheduled relay.');
    sites.set('Relay',{station:'Relay',channels:s.channels});
  }
  for(const r of terminals)if(r.enabled){
    check(sites.has(r.station),'Unknown fleet terminal '+r.station+'.');
    check(!sites.get(r.station).enabled,'Use a single override per terminal.');
    check(whole(r.channels)&&nonnegative(r.outageStartS)&&nonnegative(r.outageDurationS),'Check terminal capacities and outage times.');
    sites.set(r.station,r);
  }
  return {settings:s,selected,sites};
}

function history(project,config,lib,runMission,reference,m,sites){
  const o=config.operations,seconds=o.timing.durationS;
  let data=m.rank===0?reference:null;
  if(!data||o.timing.keepEvery!==1||data.samples.length!==data.metrics.steps){
    const {baseline,...input}=config;
    const solo={...input,spacecraft:m.id,fleet:{...config.fleet,settings:{...config.fleet.settings,enabled:false}},
      operations:{...o,timing:{...o.timing,keepEvery:1},requests:{...o.requests,startS:o.requests.startS+m.requestOffsetS}}};
    data=runMission(project,solo,lib,{compact:true,skipLab:true});
  }
  const windows=[];
  for(const row of data.samples){
    const station=row.station;
    if(!station||row.action!=='downlink'||!row.downlinkOn||!row.recorderOn)continue;
    const site=sites.get(station);
    check(site,'Missing fleet station '+station+'.');
    const delay=row.propagationDelayS;
    const bus=o.processing.busMBps-(row.processingBusMB+(row.acquisitionBusMB??0))/row.dtS;
    const rate=Math.min(bus,row.downlinkRateMBps*m.downlinkPct/100);
    check(finite(rate)&&nonnegative(delay)&&row.dtS>0,'Recalculate powered contact windows with full telemetry.');
    if(rate<=0)continue;
    function add(start,stop){
      const t=tick(Math.max(0,start)),end=tick(Math.min(seconds,stop));
      if(end>t)windows.push({station,t,end,delay,rate});
    }
    const t=row.tS,end=row.tS+row.dtS;
    // Outages are in station receipt time, while the transmitter owns its
    // spacecraft slot in scenario time. Clip both partial edges.
    if(site.outageDurationS>0){
      const a=site.outageStartS-delay,b=a+site.outageDurationS;
      add(t,Math.min(end,a));add(Math.max(t,b),end);
    }else add(t,end);
  }
  return {...m,windows,products:data.products,soloDelivered:data.metrics.delivered};
}

function comparator(policy){
  return (a,b)=>{
    const byPriority=b.priority-a.priority,byDeadline=a.deadlineS-b.deadlineS,byAge=a.requestedS-b.requestedS;
    return (policy==='priority'?byPriority:policy==='oldest'?byAge:byDeadline)||
      byDeadline||byPriority||byAge||a.rank-b.rank||a.product-b.product;
  };
}

// Shared, non-interruptible ground processing. Zero servers denotes unlimited
// parallelism. Work becomes eligible only after the final fragment arrives.
function processGround(products,s,compare,duration,serviceS){
  const jobs=products.filter(p=>p.status==='transmitted').sort((a,b)=>a.arrivalS-b.arrivalS||compare(a,b));
  const queue=[],waiting=[];
  if(!jobs.length)return queue;
  const free=Array(Math.min(s.groundServers||jobs.length,jobs.length)).fill(0);
  let i=0,last=0;
  while(i<jobs.length||waiting.length){
    let server=0;
    if(!s.groundServers)server=i-waiting.length;
    else for(let k=1;k<free.length;k++)if(free[k]<free[server])server=k;
    const t=Math.max(last,free[server],waiting.length?0:jobs[i].arrivalS);
    last=t;
    while(i<jobs.length&&jobs[i].arrivalS<=t)waiting.push(jobs[i++]);
    waiting.sort(compare);
    const p=waiting.shift();
    p.waitS=t-p.arrivalS;
    p.receiptS=free[server]=t+serviceS;
    p.latencyS=p.receiptS-p.requestedS;
    p.status=p.receiptS>duration+eps?'in transit':p.receiptS<=p.deadlineS+eps?'delivered':'late';
    p.reason=p.status==='delivered'?'':p.status==='late'?'Ground deadline':'Run ended before receipt';
    queue.push({spacecraft:p.spacecraft,product:p.product,server:server+1,arrivalS:p.arrivalS,tS:t,
      waitS:p.waitS,receiptS:p.receiptS,deadlineS:p.deadlineS,status:p.status});
  }
  return queue;
}

function plan(histories,options,ops,detail){
  const {settings:s,sites}=options;
  const compare=comparator(s.policy);
  const duration=ops.timing.durationS;
  const flights=[],products=[],transfers=[],contention=[];
  const terminal=new Map();
  for(const [name,site] of sites){
    const lanes=Array.from({length:Math.min(histories.length,site.channels)},()=>({last:null,owner:null,receiveEnd:0}));
    terminal.set(name,{site,lanes,contacts:new Map(),busy:0,mb:0,preempted:0,waiting:0,relay:[]});
  }
  const schedule=new Map();
  function event(t,kind,f){
    if(t==null||t<0||t>duration+eps)return;
    const k=tick(t);
    if(!schedule.has(k))schedule.set(k,[[],[],[],[],[]]);
    schedule.get(k)[kind].push(f);
  }
  // End reservations, expire, process, capture, then open new service.
  for(const h of histories){
    const flight={h,pending:new Set(),jobs:[],raw:0,storage:0,peak:0,sent:0,compressed:0,discarded:0,wait:0};
    flights.push(flight);
    for(const w of h.windows){
      const site=terminal.get(w.station);
      event(w.t,4,()=>site.contacts.set(flight,w));
      event(w.end,0,()=>site.contacts.delete(flight));
    }
    for(const item of h.products){
      const p={spacecraft:h.id,name:h.name,product:item.id,source:item.source,status:'missed',reason:item.reason||'No acquisition',
        priority:h.priority,requestedS:item.requestedS,deadlineS:item.deadlineS,captureS:item.captureS,
        processedS:item.processedS,arrivalS:null,waitS:null,receiptS:null,latencyS:null,sentMB:0,
        remainingMB:0,contendedS:0,soloStatus:item.status,rank:h.rank};
      products.push(p);flight.jobs.push(p);
      if(item.captureS==null)continue;
      function processed(){
        if(p.status!=='processing')return;
        const delta=p.remainingMB*(1-1/ops.requests.compression);
        p.remainingMB-=delta;flight.storage-=delta;flight.compressed+=delta;
        p.status='ready';p.reason='Pending contact';flight.pending.add(p);
      }
      event(item.captureS,3,()=>{
        if(ops.processing.discardExpired&&item.deadlineS<=item.captureS){
          p.reason='Deadline at acquisition';p.status='expired';p.captureS=p.processedS=null;return;
        }
        if(flight.storage+ops.requests.rawMB>ops.processing.recorderMB+eps){
          p.reason='Fleet recorder full';p.status='rejected';p.captureS=p.processedS=null;return;
        }
        p.status='processing';p.reason='Processing';p.remainingMB=ops.requests.rawMB;
        flight.raw+=p.remainingMB;flight.storage+=p.remainingMB;
        flight.peak=Math.max(flight.peak,flight.storage);
        if(item.processedS===item.captureS)processed();
      });
      event(item.processedS,2,processed);
      if(ops.processing.discardExpired)event(item.deadlineS,1,()=>{
        if(p.status!=='ready'&&p.status!=='processing')return;
        flight.pending.delete(p);flight.storage-=p.remainingMB;flight.discarded+=p.remainingMB;
        p.remainingMB=0;p.status='expired';p.reason=p.contendedS>0?'Contended deadline':'Deadline';
      });
    }
  }
  const times=[...schedule.keys()].sort((a,b)=>a-b);
  if(times.at(-1)!==duration)times.push(duration);
  function wait(request,site,t,next,reason){
    const {flight,job}=request;
    flight.wait+=next-t;site.waiting+=next-t;job.contendedS+=next-t;
    if(!detail)return;
    const old=flight.lastWait;
    if(old&&old.endS===t&&old.station===site.site.station&&old.product===job.product&&old.reason===reason)old.endS=next;
    else{
      const row={tS:t,endS:next,station:site.site.station,spacecraft:job.spacecraft,product:job.product,reason};
      contention.push(row);flight.lastWait=row;
    }
  }
  // Within each pair of fixed boundaries, dynamically repartition time at
  // product completions, guard expiration and relay capacity changes.
  for(let i=0;i<times.length-1;i++){
    let t=times[i];
    const stop=times[i+1];
    for(const kind of schedule.get(t))for(const f of kind)f();
    while(t<stop){
      const sending=[],blocked=[];
      let next=stop;
      for(const site of terminal.values()){
        const relay=site.site.station==='Relay';
        let capacity=Infinity,rate=0;
        if(relay){
          const active=site.relay=site.relay.filter(x=>x.arrival>t+eps);
          capacity=Math.max(0,ops.network.relayCapacityMB-sum(active,'mb'));
          if(active.length)next=Math.min(next,active[0].arrival);
        }
        const candidates=[];
        for(const [flight,w] of site.contacts){
          if(!flight.pending.size)continue;
          const ongoing=site.lanes.find(l=>l.owner?.flight===flight&&flight.pending.has(l.owner.job));
          let job;
          if(!s.preempt&&ongoing)job=ongoing.owner.job;
          else for(const pending of flight.pending)if(!job||compare(pending,job)<0)job=pending;
          candidates.push({flight,w,job,ongoing});
        }
        candidates.sort((a,b)=>(!s.preempt&&(Number(!!b.ongoing)-Number(!!a.ongoing)))||compare(a.job,b.job));
        const winners=candidates.slice(0,site.lanes.length);
        const occupied=new Set();
        // Retain the same chain if possible to avoid needless reacquisition.
        for(const q of winners){
          const lane=site.lanes.find(l=>l.last===q.flight&&!occupied.has(l));
          if(lane){q.lane=lane;occupied.add(lane);}
        }
        for(const q of winners)if(!q.lane){
          let earliest=Infinity;
          for(const lane of site.lanes)if(!occupied.has(lane)&&lane.receiveEnd<earliest){
            q.lane=lane;earliest=lane.receiveEnd;
          }
          occupied.add(q.lane);
        }
        for(const lane of site.lanes){
          const previous=lane.owner;
          const winner=winners.find(q=>q.lane===lane);
          if(previous&&previous.job.status==='ready'&&previous.job.sentMB>0&&lane.last===previous.flight&&
             site.contacts.has(previous.flight)&&winner&&winner.job!==previous.job){
            site.preempted++;
          }
          lane.owner=winner??null;
        }
        for(const q of candidates){
          if(!q.lane){blocked.push([q,site,'Terminal busy']);continue;}
          if(capacity<=eps){blocked.push([q,site,'Relay buffer full']);continue;}
          const guard=q.lane.last&&q.lane.last!==q.flight?s.switchS:0;
          const earliest=q.lane.receiveEnd+guard-q.w.delay;
          if(earliest>t+eps){
            next=Math.min(next,earliest);
            if(q.lane.last!==q.flight)blocked.push([q,site,'Handover']);
            continue;
          }
          rate+=q.w.rate;
          next=Math.min(next,t+q.job.remainingMB/q.w.rate);
          sending.push([q,site]);
        }
        if(rate>0)next=Math.min(next,t+capacity/rate);
      }
      if(!(next>t))throw Error('Fleet service interval is below numerical precision. Check the rates.');
      if(stop-next<eps)next=stop;
      for(const [q,site,reason] of blocked)wait(q,site,t,next,reason);
      for(const [q,site] of sending){
        const {flight,w,job,lane}=q;
        const amount=Math.min(job.remainingMB,w.rate*(next-t));
        const arrival=next+w.delay;
        lane.last=flight;lane.receiveEnd=arrival;
        flight.storage-=amount;flight.sent+=amount;
        job.sentMB+=amount;job.remainingMB-=amount;
        site.busy+=next-t;site.mb+=amount;
        job.arrivalS=Math.max(job.arrivalS??0,arrival);
        if(w.station==='Relay'&&w.delay>0)site.relay.push({arrival,mb:amount});
        if(detail){
          const prior=lane.fragment;
          if(prior&&prior.endS===t&&prior.spacecraft===job.spacecraft&&prior.product===job.product&&
             prior.rateMBps===w.rate&&Math.abs(t+w.delay-prior.arrivalS)<eps){
            prior.endS=next;prior.arrivalS=arrival;prior.mb+=amount;
          }else{
            const row={tS:t,endS:next,station:w.station,channel:site.lanes.indexOf(lane)+1,
              spacecraft:job.spacecraft,product:job.product,mb:amount,rateMBps:w.rate,
              receiveStartS:t+w.delay,arrivalS:arrival};
            transfers.push(row);lane.fragment=row;
          }
        }
        if(job.remainingMB<=eps){
          job.remainingMB=0;flight.pending.delete(job);job.status='transmitted';
        }
      }
      t=next;
    }
  }
  for(const kind of schedule.get(tick(duration))??[])for(const f of kind)f();
  const queue=processGround(products,s,compare,duration,ops.network.groundProcessingS);
  for(const p of products){
    if(p.status==='ready'||p.status==='processing'){
      p.status='unfinished';p.reason='Run ended before delivery';
    }
    delete p.rank;
  }
  const members=flights.map(f=>{
    const requested=f.jobs.length,delivered=f.jobs.filter(p=>p.status==='delivered').length;
    return {spacecraft:f.h.id,name:f.h.name,requested,delivered,onTimePct:pct(delivered,requested),
      soloDelivered:f.h.soloDelivered,soloOnTimePct:pct(f.h.soloDelivered,requested),priority:f.h.priority,
      contendedS:f.wait,peakStorageMB:f.peak,recorderLosses:f.jobs.filter(p=>p.status==='rejected').length,
      acquiredMB:f.raw,compressedAwayMB:f.compressed,sentMB:f.sent,discardedMB:f.discarded,
      remainingMB:Math.max(0,f.storage),residualMB:f.raw-f.compressed-f.discarded-f.sent-Math.max(0,f.storage)};
  });
  const terminals=[...terminal.values()].map(t=>({
    station:t.site.station,channels:t.site.channels,busyS:t.busy,waitingS:t.waiting,preemptions:t.preempted,
    outageS:t.site.outageDurationS?Math.max(0,Math.min(t.site.outageDurationS,duration-t.site.outageStartS)):0,
    sentMB:t.mb,utilizationPct:pct(t.busy,t.site.channels*duration)
  }));
  return {members,products,transfers,terminals,contention,queue};
}

export function runFleet(project,config,lib,runMission,referenceResult){
  if(!config.fleet?.settings?.enabled)return null;
  const options=definition(project,config);
  const histories=[...options.selected.values()].map(m=>history(project,config,lib,runMission,referenceResult,m,options.sites));
  const result=plan(histories,options,config.operations,true);
  const {members,terminals,queue}=result;
  for(let i=0;i<histories.length;i++){
    // Same processor service and station schedules with no shared users:
    // distinguishes competition from sub-step packet completion effects.
    const solo=histories.length===1?members[i]:plan([histories[i]],options,config.operations,false).members[0];
    members[i].isolatedDelivered=solo.delivered;
    members[i].lostToSharing=solo.delivered-members[i].delivered;
  }
  const n=sum(members,'requested'),delivered=sum(members,'delivered'),isolated=sum(members,'isolatedDelivered');
  return {metrics:{fleetSize:members.length,fleetRequested:n,fleetDelivered:delivered,fleetOnTimePct:pct(delivered,n),
      fleetSoloOnTimePct:pct(sum(members,'soloDelivered'),n),fleetIsolatedOnTimePct:pct(isolated,n),
      fleetLostToSharing:isolated-delivered,fleetPreemptions:sum(terminals,'preemptions'),
      fleetWaitS:sum(terminals,'waitingS'),fleetGroundWaitS:sum(queue,'waitS'),
      fleetSentMB:sum(members,'sentMB'),fleetRecorderLosses:sum(members,'recorderLosses'),
      fleetStorageResidualMB:sum(members.map(m=>({residual:Math.abs(m.residualMB)})),'residual')},
    ...result};
}
