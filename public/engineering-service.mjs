import {compareReady} from './dispatch-order.mjs';
// Scheduling is a preference passed to the existing command/safety dispatcher.
// It never changes the order of commands, active faults or interlocks.
export const planningChoices={policy:['Mode order','Observe first','Earliest deadline','Priority','Look ahead','Pass planning']};
export function planningDefaults(){
  return {policy:'Mode order',horizonS:300,minimumChargePct:35,recorderHighPct:80,downlinkReserveS:30,
    observationWeight:1,deliveryWeight:1,storageWeight:1,energyWeight:1,logChoices:true};
}
// Predict remaining line of sight to the *current* site. A short two-body
// coast and Earth rotation avoid consulting future random faults or weather.
// This is a dispatch estimate only. The actual grant still uses groundService.
export function remainingPass(state,site,now,horizon){
  if(!site||!state)return horizon;
  const {pos,up}=site,p=state.position.slice(),v=state.velocity.slice();
  const w=7.292115e-5,sinMask=Math.sin(site.maskDeg*Math.PI/180);
  const until=(site.bookings??'').split(',').reduce((limit,b)=>{
    const start=Number(b.trim().split('-')[0]);
    return start>now?Math.min(limit,start-now):limit;
  },horizon);
  v[0]-=w*p[1];v[1]+=w*p[0];
  function gravity(){return -3.986004418e14/Math.hypot(...p)**3;}
  let g=gravity(),lastHeight=0;
  for(let t=0;t<=until;){
    const c=Math.cos(w*t),s=Math.sin(w*t);
    const dx=c*p[0]+s*p[1]-pos[0],dy=-s*p[0]+c*p[1]-pos[1],dz=p[2]-pos[2];
    const height=up[0]*dx+up[1]*dy+up[2]*dz-sinMask*Math.hypot(dx,dy,dz);
    if(height<0)return t===0?0:t-Math.min(10,t%10||10)*(-height)/(lastHeight-height);
    if(t===until)return until;
    lastHeight=height;
    const dt=Math.min(10,until-t);
    for(let k=0;k<3;k++){v[k]+=.5*dt*g*p[k];p[k]+=dt*v[k];}
    g=gravity();
    for(let k=0;k<3;k++)v[k]+=.5*dt*g*p[k];
    t+=dt;
  }
  return until;
}
export function planner(settings){
  const c={...planningDefaults(),...settings};
  if(!planningChoices.policy.includes(c.policy)||c.horizonS<=0||
     Object.values(c).some(v=>typeof v==='number'&&(!Number.isFinite(v)||v<0))||
     c.minimumChargePct>100||c.recorderHighPct>100)throw Error('Check the scheduler policy, horizon, reserve and weights.');
  if(c.policy==='Mode order')return null;
  return (o,q,t,job,contact,charge,rate,forecast)=>{
    const ready=q.pending.map(i=>q.products[i]).filter(p=>p.status==='ready'&&p.remainingMB>0);
    // Preserve the recorder's selected queue order when forecasting drain time.
    if(['priority','deadline'].includes(o.processing.order))ready.sort((a,b)=>compareReady(o.processing.order,a,b));
    const fill=100*q.storage/o.processing.recorderMB;
    const low=charge<c.minimumChargePct,full=fill>=c.recorderHighPct||q.storage+o.requests.rawMB>o.processing.recorderMB;
    const available=contact&&ready.length>0&&rate>0;
    let observe=!!job,send=available,reason='No work',passS=null,replanS=0;
    const work=job?Math.max(0,o.requests.exposureS-job.exposedS)+(job.exposedS?0:o.behavior.startupS):0;
    const close=job?Math.min(job.closesS,job.deadlineS)-t-work:Infinity;
    let slack=Infinity,queued=0,value=0;
    if(available)for(const p of ready){
      queued+=p.remainingMB;
      const wait=p.deadlineS-t-o.network.groundProcessingS-queued/Math.min(rate,o.processing.busMBps)-c.downlinkReserveS;
      slack=Math.min(slack,wait);
      value+=Math.max(1,p.priority)*Math.max(0,1-wait/c.horizonS);
    }
    if(['Look ahead','Pass planning'].includes(c.policy)&&low&&!full&&slack>work){
      observe=send=false;reason='Charge reserve';
    }else if(available&&job){
      let deliver=false;
      if(c.policy==='Earliest deadline')deliver=slack<close;
      if(c.policy==='Priority')deliver=Math.max(...ready.map(p=>p.priority))>job.priority;
      if(c.policy==='Look ahead'){
        const pressure=c.storageWeight*fill/100;
        const risk=c.energyWeight*Math.max(0,(c.minimumChargePct+10-charge)/10);
        const capture=c.observationWeight*Math.max(1,job.priority)*(1+Math.max(0,1-close/c.horizonS));
        const transmit=c.deliveryWeight*value+pressure+risk;
        deliver=full||slack<=work||transmit>capture;
      }
      if(c.policy==='Pass planning'){
        passS=forecast?forecast(c.horizonS):c.horizonS;
        // Compare acquiring immediately with each feasible prefix of the
        // current transmit queue. Credit products only once fully transmitted.
        const capacity=Math.min(o.processing.busMBps,rate),readyBy=ready.map(p=>p.deadlineS-t-o.network.groundProcessingS-c.downlinkReserveS);
        let best=-Infinity;
        const startup=o.behavior.startupS,window=Math.min(job.closesS,job.deadlineS)-t;
        let before=0;
        for(let n=0;n<=ready.length;n++){
          if(n)before+=ready[n-1].remainingMB/capacity;
          if(before>passS)break;
          const canObserve=!full&&before+(n?startup+o.requests.exposureS:work)<=window;
          const acquisition=canObserve?(n?startup+o.requests.exposureS:work):0;
          const chargeRisk=c.energyWeight*Math.max(0,(c.minimumChargePct+10-charge)/10);
          let score=canObserve?c.observationWeight*Math.max(1,job.priority)-chargeRisk:0;
          let elapsed=0;
          for(let i=0;i<ready.length;i++){
            if(i===n)elapsed+=acquisition;
            elapsed+=ready[i].remainingMB/capacity;
            if(elapsed>passS)break;
            if(elapsed<=readyBy[i])score+=c.deliveryWeight*Math.max(1,ready[i].priority);
          }
          score+=c.storageWeight*fill/100*Math.min(1,before*capacity/o.processing.recorderMB);
          if(score>best){best=score;deliver=n>0;replanS=before;}
        }
        if(full||close<0)deliver=true;
      }
      observe=!deliver;send=deliver;reason=deliver?(full?'Recorder reserve':'Delivery priority'):'Protect observation';
    }else if(available)reason='Drain queue';
    else if(observe)reason='Capture opportunity';
    return {contact:send,observation:observe,reason,passS,replanS,slackS:Number.isFinite(slack)?slack:null,fillPct:fill};
  };
}
// Column storage preserves exact evidence at every step, including smoothed
// navigation metrics. Component extrema need constant space. No model decimation.
export function verificationStore(program,vehicle,saved){
  const fields=[...new Set([...program.requirements,...program.budgets,...(program.gates??[])]
    .filter(x=>x.statistic!=='summary').map(x=>x.metric?.trim()).filter(Boolean))];
  const peaks=[...new Set(vehicle.components.flatMap(x=>['nodeK_'+x.node,'deviceW_'+x.id,'railMarginW_'+x.rail]))];
  const blockSize=8192;
  const data=saved??{length:0,blocks:[],modes:[],extrema:{},shade:null};
  return {
    data,
    get length(){return data.length;},
    peak(key){return data.extrema[key]??null;},
    push(row){
      const index=data.length++%blockSize;
      if(fields.length){
        if(!index)data.blocks.push({values:fields.map(()=>new Float64Array(blockSize)),time:new Float64Array(blockSize),
          dt:new Float64Array(blockSize),mode:new Uint32Array(blockSize)});
        const block=data.blocks.at(-1);
        let mode=data.modes.indexOf(row.mode);
        if(mode<0)mode=data.modes.push(row.mode)-1;
        block.time[index]=row.tS;block.dt[index]=row.dtS;block.mode[index]=mode;
        for(let j=0;j<fields.length;j++){
          const v=row[fields[j]];
          block.values[j][index]=Number.isFinite(v)||typeof v==='boolean'?Number(v):NaN;
        }
      }
      for(const k of peaks){
        const v=row[k],prior=data.extrema[k];
        if(prior===null)continue;
        data.extrema[k]=!Number.isFinite(v)?null:prior===undefined?v:k.startsWith('railMarginW_')?Math.min(prior,v):Math.max(prior,v);
      }
      if(row.sunlightPct>0&&Number.isFinite(row.blockedPct))data.shade=Math.max(data.shade??0,row.blockedPct);
    },
    *channel(key){
      const k=fields.indexOf(key);
      let left=data.length;
      for(const b of data.blocks){
        const n=Math.min(left,blockSize);
        for(let i=0;i<n;i++){
          const row={tS:b.time[i],dtS:b.dt[i],mode:data.modes[b.mode[i]]};
          if(k>=0&&key!=='mode')row[key]=b.values[k][i];
          yield row;
        }
        left-=n;
      }
    }
  };
}
export function serviceMonths(products,epoch){
  const bins=new Map();
  for(const p of products){
    const month=new Date(epoch+p.requestedS*1000).toISOString().slice(0,7);
    if(!bins.has(month))bins.set(month,{month,requested:0,captured:0,delivered:0,expired:0,late:0,missed:0,unfinished:0});
    const m=bins.get(month);m.requested++;m.captured+=+(p.captureS!=null);
    if(['delivered','expired','late','missed'].includes(p.status))m[p.status]++;else m.unfinished++;
  }
  return [...bins.values()].map(m=>({...m,onTimePct:100*m.delivered/m.requested}));
}
