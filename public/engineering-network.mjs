// Causal, shared station scheduling on a fixed allocation clock. Each vehicle
// advances only after all grants have been determined at the same epoch.


export function networkRun(p,c,lib,saved,factory,opt,compare,ground){
  const s=opt.settings,duration=c.operations.timing.durationS,period=s.allocationS;
  if(!Number.isFinite(period)||period<.001)throw Error('Use a terminal allocation interval of at least 1 ms.');
  if(c.operations.network.relayMbps>0)throw Error('Coupled mode uses direct terminals. Turn off the relay, or select shared replay.');
  const overrides=c.fleet.members.filter(x=>x.enabled);
  const flights=[...opt.selected.values()].map((m,i)=>{
    const child=structuredClone(c),runtime={until:0,granted:''},o=child.operations;
    if(i){
      const settings=overrides[i-1];
      child.spacecraft=m.id;
      o.requests.startS+=m.requestOffsetS;
      o.network.downlinkMbps*=m.downlinkPct/100;
      for(const [k,group,dest] of [['batteryWh',child.vehicle.battery,'capacityWh'],['recorderMB',o.processing,'recorderMB'],['processingMBps',o.processing,'throughputMBps']]){
        const value=settings[k]??0;
        if(!Number.isFinite(value)||value<0)throw Error('Use zero to inherit the reference value for '+k+'.');
        if(value)group[dest]=value;
      }
      delete child.baseline;
    }
    return {m,child,runtime,run:factory(p,child,lib,saved?.flights[i],runtime)};
  });
  let t=saved?.t??0;
  const contention=saved?.contention??[],slots=saved?.slots??[],terminals=saved?.terminals??[...opt.sites].map(([station,r])=>({
    station,busyS:0,waitingS:0,channels:r.channels,handoverS:0,lanes:Array.from({length:Math.min(flights.length,r.channels)},()=>({owner:'',available:0}))
  }));
  const tick=v=>Math.round(v*1000)/1000;
  function advance(){
    const end=Math.min(duration,tick(t+period));
    const offers=[];
    for(const f of flights){
      f.runtime.until=end;f.runtime.granted='';
      const q=f.run.demand();
      if(q)offers.push({...q,flight:f,priority:f.m.priority,rank:f.m.rank,product:0});
    }
    for(const site of terminals){
      const policy=opt.sites.get(site.station),reserved=new Set();
      const closed=q=>policy.outageDurationS>0&&t+q.delay<policy.outageStartS+policy.outageDurationS&&end+q.delay>policy.outageStartS;
      const candidates=offers.filter(q=>q.station===site.station);
      const owns=q=>site.lanes.some(l=>l.owner===q.flight.m.id);
      candidates.sort((a,b)=>Number(b.ready)-Number(a.ready)||(!s.preempt&&Number(owns(b))-Number(owns(a)))||compare(a,b)||a.rank-b.rank);
      const winners=candidates.filter(q=>!closed(q)).slice(0,site.lanes.length);
      for(const q of winners){
        const lane=site.lanes.find(l=>l.owner===q.flight.m.id);
        if(lane){reserved.add(lane);q.lane=lane;}
      }
      for(const q of candidates){
        const id=q.flight.m.id;
        let reason='Terminal busy';
        if(closed(q))reason='Station outage';
        else if(winners.includes(q)){
          const lane=q.lane??site.lanes.filter(x=>!reserved.has(x)).sort((a,b)=>a.available-b.available)[0];
          reserved.add(lane);
          const guard=lane.owner&&lane.owner!==id?s.switchS:0;
          // Slant range changes continuously for one link. Its own adjacent
          // slots meet at a common receive epoch even as delay decreases.
          if(lane.owner===id||t+q.delay+1e-8>=lane.available+guard){
            lane.owner=id;lane.available=end+q.delay;
            q.flight.runtime.granted=site.station;site.busyS+=end-t;
            slots.push({tS:t,endS:end,station:site.station,spacecraft:id,lane:site.lanes.indexOf(lane)+1,queued:q.ready});
            continue;
          }
          site.handoverS+=end-t;reason='Handover or propagation guard';
        }
        if(q.ready){
          site.waitingS+=end-t;
          contention.push({tS:t,endS:end,station:site.station,spacecraft:id,reason});
        }
      }
    }
    for(const f of flights)f.run.advanceTo(end);
    t=end;
  }
  function finish(options){
    if(t<duration)throw Error('Fleet is still advancing.');
    const results=flights.map((f,i)=>f.run.finish(i?{compact:true,skipLab:options?.skipLab}:options));
    const primary=results[0],products=[],transfers=[];
    for(const [i,data] of results.entries()){
      const {id:spacecraft,rank,priority,name}=flights[i].m;
      for(const item of data.products){
        const row={...item,spacecraft,rank,priority,name,product:item.id};
        if(item.lastArrivalS!=null&&item.remainingMB<=1e-9&&item.receiptS!=null){
          row.status='transmitted';row.arrivalS=item.lastArrivalS;
        }
        products.push(row);
      }
      for(const part of data.transfers)transfers.push({...part,spacecraft,product:part.id});
    }
    const queue=ground(products,s,compare,duration,c.operations.network.groundProcessingS);
    const members=flights.map(({m,child},i)=>{
      const r=results[i],a=r.metrics,local=products.filter(x=>x.spacecraft===m.id);
      const ok=local.filter(x=>x.status==='delivered');
      // Every member is verified after the common processing queue.
      for(const row of local){
        const item=r.products[row.id-1];
        for(const k of ['status','reason','receiptS','latencyS','waitS'])if(k in row)item[k]=row[k];
      }
      if(!i){
        r.events=r.events.filter(x=>!['Delivered','Late'].includes(x.event));
        for(const x of local)if(['delivered','late'].includes(x.status))r.events.push({tS:x.receiptS,event:x.status==='late'?'Late':'Delivered',detail:x.route,product:x.id});
        r.events.sort((a,b)=>a.tS-b.tS);
      }
      a.delivered=ok.length;a.missed=local.length-ok.length;a.onTimePct=local.length?100*ok.length/local.length:null;
      a.meanLatencyS=ok.length?ok.reduce((sum,x)=>sum+x.latencyS,0)/ok.length:null;
      return {spacecraft:m.id,name:m.name,requested:local.length,delivered:ok.length,onTimePct:local.length?100*ok.length/local.length:null,
        minBatteryPct:a.minBatteryPct,energyUsedWh:a.energyUsedWh,peakTemperatureK:a.peakTemperatureK,clockP95Ns:a.clockP95Ns,
        batteryWh:child.vehicle.battery.capacityWh,recorderMB:child.operations.processing.recorderMB,
        peakStorageMB:a.peakStorageMB,remainingMB:a.remainingMB,sentMB:a.sentMB,residualMB:a.peakStorageResidualMB,protectedS:a.protectedS};
    });
    const delivered=members.reduce((s,m)=>s+m.delivered,0);
    const sum=(rows,key)=>rows.reduce((s,x)=>s+x[key],0);
    const metrics={fleetSize:members.length,fleetRequested:products.length,fleetDelivered:delivered,
      fleetOnTimePct:products.length?100*delivered/products.length:null,fleetWaitS:sum(terminals,'waitingS'),fleetGroundWaitS:sum(queue,'waitS'),
      fleetSentMB:sum(members,'sentMB'),fleetStorageResidualMB:sum(members,'residualMB'),fleetEnergyWh:sum(members,'energyUsedWh'),
      fleetMinBatteryPct:Math.min(...members.map(m=>m.minBatteryPct))};
    const fleet={members,products,transfers,queue,contention,slots,metrics,
      terminals:terminals.map(({lanes,...site})=>({...site,allocationPct:site.channels?100*site.busyS/(duration*site.channels):null}))};
    // Shared ground completion may change a requirement. Re-evaluate using
    // the original unthinned evidence rather than the plotted output.
    // A second vehicle can violate a local constraint even with excellent
    // aggregate throughput. Apply the common program to each physical member.
    const checks=[],memberGates=[];
    function record(i,review){
      const member=members[i];
      member.status=review.decision.status;member.reason=review.decision.reason;
      for(const table of ['requirements','budgets','gates'])for(const row of review[table]){
        if(row.metric==='memberFeasible')continue;
        checks.push({spacecraft:member.spacecraft,name:member.name,table,id:row.id,status:row.status,
          metric:row.metric,value:row.value,limit:row.limit,margin:row.margin,units:row.units,tS:row.tS,
          issue:row.issue,revision:row.revision});
      }
    }
    for(let i=1;i<flights.length;i++){
      const {review}=flights[i].run.finalizeFleet(results[i],fleet);
      record(i,review);
      const member=members[i],d=review.decision;
      memberGates.push({id:'Fleet-'+member.spacecraft,name:member.name,status:d.status,verdict:d.status,
        metric:'memberFeasible',value:d.feasible?1:d.status==='fail'?0:null,units:'1',limit:1,operator:'atLeast',
        margin:d.feasible?0:d.status==='fail'?-1:null,issue:d.reason,revision:review.manifest.inputSha256});
    }
    const final=flights[0].run.finalizeFleet(primary,fleet,memberGates);
    // The member row is local. The primary review also includes partner gates.
    record(0,final.review);
    members[0].status=final.review.localDecision.status;
    members[0].reason=final.review.localDecision.reason;
    fleet.checks=checks;
    return final;
  }
  return {
    advance(n=128){for(let k=0;k<n&&t<duration;k++)advance();return t/duration;},
    finish,checkpoint:()=>structuredClone({t,slots,terminals,contention,flights:flights.map(f=>f.run.checkpoint())})
  };
}
