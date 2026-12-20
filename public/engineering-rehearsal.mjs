// Discrete events for observation, compression, bus and ground processing.
// Recorder accounting is physical MB, separate from completed product count.
const round=t=>Math.round(1000*t)/1000;
export const during=(x,t)=>x.enabled!==false&&t>=round(x.startS)&&t<round(x.startS+x.durationS);
export function startLedger(){
  return {products:[],transfers:[],events:[],pending:[],next:0,storage:0,raw:0,saved:0,sent:0,discard:0,
    delivered:0,relay:[],step:0,active:-1,boot:0,ground:'',since:0,mode:'',modeSince:0,reason:'',waiting:[],sync:0};
}
export function log(q,tS,event,detail='',product=''){
  q.events.push({tS,event,detail,product});
}
export function reserve(q,r,t,site){
  if(t+1e-6<q.next||t<r.startS||r.stopS>0&&t>=r.stopS)return;
  q.next=round(t+r.periodS);
  if(!site)return;
  const p={id:q.products.length+1,source:site,product:r.product,priority:r.priority,requestedS:t,
    closesS:round(t+r.windowS),deadlineS:round(t+r.deadlineS),status:'requested',reason:'Waiting for opportunity',
    exposedS:0,qualityPct:null,clockNs:null,captureS:null,processedS:null,remainingMB:0,sentMB:0,receiptS:null,latencyS:null};
  q.active=q.products.push(p)-1;
  log(q,t,'Requested',site,p.id);
}
export function housekeeping(q,t,c){
  if(q.active!==-1){
    const p=q.products[q.active];
    if(t>=p.closesS-1e-7||t>=p.deadlineS){
      p.status='missed';q.active=-1;log(q,t,'Missed',p.reason,p.id);
    }
  }
  q.relay=q.relay.filter(f=>f.arrival>t);
  q.pending=q.pending.filter(i=>{
    const p=q.products[i];
    if(p.receiptS!=null&&t>=p.receiptS-1e-7){
      p.status=p.receiptS<=p.deadlineS?'delivered':'late';p.reason=p.status==='late'?'Ground processing exceeded deadline':'';
      p.latencyS=p.receiptS-p.requestedS;q.delivered+=p.sentMB;
      log(q,p.receiptS,p.status==='late'?'Late':'Delivered',p.route,p.id);return false;
    }
    if(p.receiptS==null&&t>=p.deadlineS&&c.discardExpired){
      q.discard+=p.remainingMB;q.storage-=p.remainingMB;p.remainingMB=0;
      p.reason=p.status==='processing'?'Processing deadline':'Downlink deadline';p.status='expired';
      log(q,t,'Expired',p.reason,p.id);return false;
    }
    return true;
  });
}
export function dispatch(o,q,t,ctx){
  const command=o.commands.find(x=>during(x,t));
  let m=command??(q.override?.until>t?q.override:null);
  const engaged=x=>x.enabled&&round(x.startS)<=t&&(!x.endS||t<round(x.endS));
  if(ctx.safe)m=o.modes.find(x=>engaged(x)&&x.action==='safe'&&['safe','low charge','high temperature'].includes(x.condition)&&ctx[x.condition])
    ??{name:'Protection',action:'safe',pitchDeg:o.behavior.emergencyPitchDeg};
  if(!m){
    const prev=o.modes.find(x=>x.name===q.mode&&engaged(x));
    if(prev&&t<round(q.modeSince+prev.minimumS))m=prev;
  }
  m??=o.modes.find(x=>engaged(x)&&ctx[x.condition])??{name:'Coast',action:'coast',pitchDeg:0};
  if(m.name!==q.mode){q.mode=m.name;q.modeSince=t;log(q,t,'Mode',m.name+' · '+m.action);}
  return m;
}
export function instrument(o,orbit,v,offDeg,sig,cloud,sight){
  const a=o.instrument,b=o.structure,f=b.forcingHz/b.modeHz,
    response=1/Math.hypot(1-f*f,2*b.dampingPct/100*f),jitter=Math.hypot(a.jitterArcsec,b.baseJitterArcsec*response);
  const light=sight?.illumination??0,slant=1000*(sight?.rangeKm??orbit.altitudeKm);
  const gsdM=slant*a.pixelUm*.001/a.focalMm,smearM=orbit.speedMps*a.exposureMs/1000,
    resolutionM=Math.hypot(gsdM,smearM,slant*jitter*Math.PI/648000);
  const electrons=a.signalE*light*(1-cloud/100);
  const imageSnr=electrons/Math.sqrt(Math.max(1e-12,electrons+a.readNoiseE**2));
  const imageQuality=light*100<a.minIlluminationPct?0:100*Math.min(1,a.requiredGsdM/Math.max(.001,resolutionM))*imageSnr/(imageSnr+5);
  const quality=o.requests.product==='radio'?sig.qualityPct:o.requests.product==='image'?imageQuality:a.scienceYieldPct;
  return {targetLightPct:100*light,gsdM,smearM,resolutionM,imageSnr,jitterArcsec:jitter,productQualityPct:quality??0};
}
// A rate limiter reserves CPU for other tasks without changing the equipment.
export function processingRate(c,taskPct=0){
  const room=Math.max(0,(c.ceilingPct??100)-c.housekeepingPct-taskPct);
  return Math.min(c.busMBps,c.throughputMBps*room/100);
}
export function completionTime(c,q,t,taskPct){
  const rate=processingRate(c,taskPct);
  if(!rate)return 0;
  const jobs=q.pending.map(i=>q.products[i]).filter(p=>p.status==='processing');
  if(!jobs.length)return 0;
  const order=c.order==='priority'?(a,b)=>b.priority-a.priority:c.order==='oldest'?(a,b)=>a.id-b.id:(a,b)=>a.deadlineS-b.deadlineS;
  // The bus may delay this boundary. It must never finish work before it fits.
  return t+Math.max(.001,Math.ceil(jobs.sort(order)[0].workMB/rate*1000-1e-8)/1000);
}
export function payloadStep(o,q,t,dt,v,sig,opt,ctx){
  const {requests:r,processing:c,network:n}=o,end=t+dt;
  const load=c.housekeepingPct+(ctx.taskPct??0);
  let bus=c.busMBps*dt;
  let compute=ctx.process&&v.cpuOn&&v.recorderOn?processingRate(c,ctx.taskPct)*dt:0;
  const available=compute;
  const order=c.order==='priority'?(a,b)=>b.priority-a.priority:c.order==='oldest'?(a,b)=>a.id-b.id:(a,b)=>a.deadlineS-b.deadlineS;
  const jobs=q.pending.map(i=>q.products[i]).sort(order);
  // Data produced this interval cannot be transmitted until the next interval.
  let capacity=ctx.rate*dt;
  if(ctx.ground==='Relay')capacity=Math.min(capacity,Math.max(0,n.relayCapacityMB-q.relay.reduce((v,x)=>v+x.mb,0)));
  for(const p of jobs){
    if(p.status==='ready'&&ctx.send&&v.downlinkOn&&v.recorderOn&&capacity>0&&bus>0){
      const size=Math.min(p.remainingMB,capacity,bus);
      if(size<=1e-10)continue;
      const arrival=end+ctx.delay;
      p.remainingMB-=size;p.sentMB+=size;q.sent+=size;capacity-=size;bus-=size;q.storage-=size;
      q.transfers.push({tS:t,endS:end,arrivalS:arrival,id:p.id,station:ctx.ground,mb:size,rateMBps:ctx.rate});
      if(ctx.ground==='Relay')q.relay.push({mb:size,arrival});
      p.route=ctx.ground;
      p.lastArrivalS=Math.max(p.lastArrivalS??0,arrival);
      if(p.remainingMB<1e-9){p.status='in transit';p.receiptS=p.lastArrivalS+n.groundProcessingS;}
    }else if(p.status==='processing'&&compute>0&&bus>0){
      const work=Math.min(compute,bus,p.workMB);
      p.workMB-=work;compute-=work;bus-=work;
      if(p.workMB<1e-9){
        const delta=p.remainingMB*(1-1/r.compression);
        p.remainingMB-=delta;q.saved+=delta;q.storage-=delta;p.processedS=end;p.status='ready';log(q,end,'Processed','',p.id);
      }
    }
  }
  let acquisitionBusMB=0;
  if(q.active!==-1){
    const p=q.products[q.active];
    const requiredBus=r.rawMB*Math.min(dt,r.exposureS-p.exposedS)/r.exposureS;
    const why=!ctx.visible?'Outside view':!ctx.observe?'Mode · '+q.mode:!v.payloadOn?'Payload unpowered':
      !v.recorderOn?'Recorder unavailable':!ctx.settled?'Pointing or warmup':r.product==='radio'&&!sig.detected?'Receiver · '+sig.reason:
      r.requireFix&&!sig.fix?'GNSS outage':r.requireIntegrity&&!ctx.integrity?'Navigation alert':!v.clockOn||!Number.isFinite(sig.clockNs)||Math.abs(sig.clockNs)>r.maxClockNs?'Timing limit':
      opt.productQualityPct<r.qualityMinPct?'Quality limit':q.storage+r.rawMB>c.recorderMB+1e-9?'Recorder full':
      bus+1e-8<requiredBus?'Bus throughput':'';
    if(why){p.reason=why;p.exposedS=0;p.qualityPct=p.clockNs=null;}
    else{
      p.qualityPct=Math.min(p.qualityPct??100,opt.productQualityPct);p.clockNs=Math.max(p.clockNs??0,Math.abs(sig.clockNs));
      acquisitionBusMB=requiredBus;p.exposedS+=dt;
      if(p.exposedS>=r.exposureS-1e-7){
        p.captureS=end;p.status='processing';p.reason='';p.workMB=p.remainingMB=r.rawMB;
        q.raw+=r.rawMB;q.storage+=r.rawMB;q.pending.push(q.active);q.active=-1;
        log(q,end,'Captured',r.product,p.id);
      }else p.reason='Incomplete exposure';
    }
  }
  if(Math.abs(q.storage)<1e-8)q.storage=0;
  const work=available-compute;
  const cpuMeanPct=v.cpuOn?Math.min(100,load+100*work/(c.throughputMBps*dt)):0;
  // The last fraction of a processing interval can be idle. Report peak and
  // mean separately, including the millisecond rounding of completion times.
  const cpuPct=v.cpuOn?Math.min(100,load+(work>1e-12?100*processingRate(c,ctx.taskPct)/c.throughputMBps:0)):0;
  return {acquisitionBusMB,processingBusMB:work,cpuPct,cpuMeanPct,storageMB:q.storage,deliveredMB:q.delivered,
    queueDepth:q.pending.length,recorderResidualMB:q.raw-q.saved-q.sent-q.discard-q.storage};
}
export function ageModel(o,v){
  const a=o.environment,y=a.designYears,dose=a.doseKradPerYear*y*a.shieldFactor;
  const reduction=Math.min(100,dose*a.damagePctPerKrad+y*a.surfaceLossPctPerYear);
  v.panel.efficiencyPct=Math.max(.001,v.panel.efficiencyPct*(1-reduction/100));
  const structural=o.structure;
  return {doseKrad:dose,doseMarginKrad:a.partLimitKrad-dose,expectedUpsets:a.upsetsPerDay*y*365.25,
    impactProbabilityPct:-100*Math.expm1(-a.impactRatePerYear*y),chargeMarginV:a.chargingLimitV-Math.abs(a.assumedPotentialV),
    degradationPct:reduction,launchMarginG:structural.qualificationG-structural.launchG,
    emcMarginDb:structural.immunityDbuv-structural.emissionDbuv,clearanceMm:structural.clearanceMm};
}
