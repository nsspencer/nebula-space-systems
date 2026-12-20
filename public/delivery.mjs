import {normalizeLink} from './studio-link-budget.mjs';
import {compareReady,dispatchPolicies,dispatchQueue} from './dispatch-order.mjs';
// Resource model for a coverage definition. Times on the wire are UTC milliseconds.
// Use decimal MB and Mbit/s. Energy is usable battery energy after the bus load.
const fields=[
  ['deadlineS','Delivery deadline','s',1800,0,31557600],
  ['exposureS','Exposure','s',1,0.001,86400],
  ['imageMB','Data per exposure','MB',40,0.000001,1e8],
  ['storageMB','Storage','MB',4096,0,1e9],
  ['minElevation','Terminal elevation mask','°',10,0,89.999999],
  ['minPassS','Minimum contact','s',0,0,86400],
  ['rateMbps','Downlink rate','Mbit/s',80,0.000001,1e6],
  ['slewS','Change pointing','s',3,0,86400],
  ['settleS','Settling','s',1,0,86400],
  ['capacityWh','Usable capacity','Wh',500,0,1e9],
  ['initialWh','Initial charge','Wh',350,0,1e9],
  ['reserveWh','Battery reserve','Wh',40,0,1e9],
  ['chargeW','Net recharge','W',6,0,1e8],
  ['collectW','Camera draw','W',40,0,1e8],
  ['transmitW','Transmitter draw','W',100,0,1e8]
];
export function deliveryControls(raw){
  if(!raw)return [];
  return fields.map(([name,label,unit,value,min,max])=>({key:'delivery_'+name,label,unit,value:raw[name]??value,min,max}));
}
export function normalizeDelivery(raw){
  if(raw==null)return null;
  const stations=raw.stations;
  if(!Array.isArray(stations)||!stations.length||stations.some(id=>typeof id!=='string'||!id)||new Set(stations).size!==stations.length)
    throw Error('Choose distinct ground stations for delivery.');
  const result={stations:[...stations]};
  if(raw.policy!=null){
    if(!Object.hasOwn(dispatchPolicies,raw.policy))throw Error('Choose an image scheduling policy.');
    result.policy=raw.policy;
  }
  if(raw.priorities?.length){
    const used=new Set();
    result.priorities=raw.priorities.map(({satId,priority})=>{
      if(typeof satId!=='string'||!satId||used.has(satId)||!Number.isFinite(priority)||priority<0)
        throw Error('Choose one nonnegative priority per spacecraft.');
      used.add(satId);
      return {satId,priority};
    });
  }
  if(raw.links?.length){
    const seen=new Set();
    result.links=raw.links.map(({satId,station,profile})=>{
      const key=satId+':'+station;
      if(!stations.includes(station)||typeof satId!=='string'||!satId||seen.has(key))throw Error('Choose one link budget per spacecraft and station pair.');
      seen.add(key);
      return {satId,station,profile:normalizeLink(profile)};
    });
  }
  for(const {key,label,value,min,max,unit} of deliveryControls(raw)){
    if(value===''||!Number.isFinite(+value)||+value<min||+value>max)throw Error(label+' must be between '+min+' and '+max+' '+unit+'.');
    result[key.slice(9)]=+value;
  }
  if(result.initialWh>result.capacityWh||result.reserveWh>result.capacityWh)throw Error('Initial charge and reserve must fit in the battery.');
  if(!Array.isArray(raw.blackouts??[]))throw Error('Expected a list of ground station reservations.');
  result.blackouts=(raw.blackouts??[]).map(({station,start,end})=>{
    if(!stations.includes(station)||!Number.isFinite(start)||!Number.isFinite(end)||end<=start)throw Error('Check the station and UTC times of each reservation.');
    return {station,start,end};
  });
  return result;
}
export function withDeliveryValue(raw,key,value){
  if(!deliveryControls(raw).some(x=>x.key===key))throw Error('Unknown delivery property '+key);
  return normalizeDelivery({...raw,[key.slice(9)]:value});
}

export function contactSegments(contacts,policy){
  const map=new Map();
  for(const c of contacts){
    if(!policy.stations.includes(c.station)||!(c.end>c.start))continue;
    const row={...c,rateMbps:c.rateMbps??policy.rateMbps,delayMs:Math.ceil((c.delayS??0)*1000)};
    if(!Number.isFinite(row.rateMbps)||row.rateMbps<=0)continue;
    if(!map.has(row.satId))map.set(row.satId,[]);
    const rows=map.get(row.satId);
    let cursor=row.start;
    const add=end=>{if(end>cursor)rows.push({...row,start:cursor,end});};
    for(const block of policy.blackouts.filter(b=>b.station===row.station).sort((a,b)=>a.start-b.start)){
      if(block.start-row.delayMs>=row.end)break;
      add(block.start-row.delayMs);
      cursor=Math.max(cursor,block.end-row.delayMs);
    }
    add(row.end);
  }
  for(const [key,rows] of map){
    if(policy.minPassS>0){
      const usable=[];
      rows.sort((a,b)=>a.station.localeCompare(b.station)||a.start-b.start);
      for(let i=0;i<rows.length;){
        let j=i+1;
        while(j<rows.length&&rows[j].station===rows[i].station&&rows[j-1].end===rows[j].start)j++;
        if(rows[j-1].end-rows[i].start>=policy.minPassS*1000)for(let k=i;k<j;k++)usable.push(rows[k]);
        i=j;
      }
      map.set(key,usable);
    }
    map.get(key).sort((a,b)=>a.start-b.start||b.rateMbps-a.rateMbps);
  }
  return map;
}

// Mutable min-heap of pending actions. A candidate acquires all resources only
// when it reaches the front. Other assignments can move its start later.
function pendingActions(policy){
  return dispatchQueue((a,b)=>a.time-b.time||Number(b.send)-Number(a.send)||
    (policy!=='deadline'&&compareReady(policy,a,b))||a.limit-b.limit||a.index-b.index);
}

// Chronological, work-conserving heuristic. A single vehicle cannot expose
// and transmit together. A station serves at most one vehicle. Data expires at
// the deadline. A completed downlink releases its bytes for the next exposure.
export function scheduleTransfers({start,end,delivery,requests,contacts}){
  const p=normalizeDelivery(delivery),rows=contactSegments(contacts,p);
  const actions=pendingActions(p.policy??'deadline'),fleet=new Map(),stations=new Map(),ids=new Set();
  const priorities=new Map(p.priorities?.map(x=>[x.satId,x.priority]));
  const storage=Math.round(p.storageMB*1e6),turn=Math.ceil((p.slewS+p.settleS)*1000);
  const observations=requests.map((r,index)=>{
    const id=r.id??String(index+1),duration=Math.ceil((r.exposureS??p.exposureS)*1000);
    const bytes=Math.round((r.imageMB??p.imageMB)*1e6);
    if(ids.has(id)||!r.satId||![r.release,r.latest,bytes,duration].every(Number.isFinite)||bytes<1||duration<1)
      throw Error('Check the observation ID, spacecraft, time, duration and data size.');
    ids.add(id);
    if(!fleet.has(r.satId))fleet.set(r.satId,{free:start,charge:p.initialWh,buffers:new Set(),waiting:new Map()});
    const row={...r,id,bytes,received:0,start:null,end:null,deadline:null,arrival:null,firstTransfer:null,transfers:[],reason:null};
    const priority=r.priority??priorities.get(r.satId)??1;
    if(!Number.isFinite(priority)||priority<0)throw Error('Image priority must be a nonnegative number.');
    actions.push({time:Math.max(start,Math.ceil(r.release)),index,send:false,limit:Math.min(end-duration,r.latest),duration,priority,bytes});
    return row;
  });
  const chargeAt=(v,t)=>Math.min(p.capacityWh,v.charge+p.chargeW*(t-v.free)/3600000);
  function earliest(v,t,wh){
    const needed=p.reserveWh+wh;
    if(needed>p.capacityWh+1e-12)return Infinity;
    if(chargeAt(v,t)>=needed-1e-12)return t;
    return p.chargeW?t+Math.ceil((needed-chargeAt(v,t))*3600000/p.chargeW):Infinity;
  }
  function commit(v,pointing,t,dt,w){
    v.charge=Math.min(p.capacityWh,chargeAt(v,t)+(p.chargeW-w)*dt/3600000);
    v.free=t+dt;v.pointing=pointing;
    return v.charge;
  }
  function wake(v,t){
    for(const task of v.waiting.values())actions.push({...task,time:Math.max(task.time,t)});
    v.waiting.clear();
  }
  function failure(row,message){row.reason=message;}
  let a;
  while((a=actions.pop())){
    const r=observations[a.index],v=fleet.get(r.satId);
    if(a.wake){
      if(v.waiting.get(a.index)!==a.wake)continue;
      v.waiting.delete(a.index);
      delete a.wake;
    }
    const available=key=>v.free+(v.pointing&&v.pointing!==key?turn:0);
    if(!a.send){
      const key='capture:'+(r.assetId??r.satId);
      const ready=Math.max(a.time,available(key));
      if(ready>a.limit){
        failure(r,a.blocked??(r.release>a.limit?'Exposure exceeds visibility window':v.free>a.limit?'Vehicle busy':'Slew or settling time'));
        continue;
      }
      const t=earliest(v,ready,Math.max(0,p.collectW-p.chargeW)*a.duration/3600000);
      if(t>a.limit){failure(r,'Insufficient collection power');continue;}
      if(t>a.time){actions.push({...a,time:t});continue;}
      let used=0,expiry=Infinity;
      for(const file of v.buffers){
        if(file.deadline<=t||file.received===file.bytes){v.buffers.delete(file);continue;}
        used+=file.bytes-file.received;expiry=Math.min(expiry,file.deadline);
      }
      if(r.bytes>storage){failure(r,'Image exceeds storage capacity');continue;}
      if(used+r.bytes>storage){
        // Wake on the next completed transmission or expiry, whichever comes first.
        if(v.buffers.size&&[...v.buffers].some(f=>!f.reason)){
          const wake={...a,blocked:'Storage full'};
          v.waiting.set(a.index,wake);
          if(expiry<=a.limit)actions.push({...wake,time:expiry,wake});
          continue;
        }
        if(expiry<=a.limit){actions.push({...a,time:expiry,blocked:'Storage full'});continue;}
        failure(r,'Storage full');continue;
      }
      r.start=t;r.end=t+a.duration;r.deadline=r.end+Math.floor(p.deadlineS*1000);
      r.storedBytes=used+r.bytes;
      r.chargeWh=commit(v,key,t,a.duration,p.collectW);
      v.buffers.add(r);
      actions.push({time:r.end,index:a.index,send:true,limit:Math.min(end,r.deadline),priority:a.priority,bytes:r.bytes});
      continue;
    }
    let best=null,reason='No subsequent contact';
    const options=rows.get(r.satId)??[];
    if(!options.length&&contacts.some(c=>c.satId===r.satId&&c.end>r.end))reason='Reserved or too short';
    if(contacts.some(c=>c.satId===r.satId&&c.rateMbps===0&&c.end>r.end&&c.start<a.limit))reason='No usable radio service';
    for(const c of options){
      if(c.end<=a.time)continue;
      if(best&&c.start>best.t)break;
      if(c.start>=a.limit){if(reason==='No subsequent contact')reason='Contact after deadline';break;}
      const key='transmit:'+c.station;
      const unoccupied=Math.max(a.time,c.start,available(key));
      const free=Math.max(unoccupied,(stations.get(c.station)??start)-c.delayMs);
      const stop=Math.min(a.limit-c.delayMs,c.end);
      if(c.start>=a.limit-c.delayMs){reason='Signal arrives after deadline';continue;}
      if(free>=stop){reason=unoccupied<stop?'Ground station busy':a.time>=stop?'Transfer exceeds deadline':v.free>=stop?'Vehicle busy':'Slew or settling time';continue;}
      const bytesPerMs=c.rateMbps*125,need=Math.ceil((r.bytes-r.received)/bytesPerMs);
      const drain=Math.max(0,p.transmitW-p.chargeW);
      const dt=Math.min(need,stop-free);
      // A transmission may use part of a pass. Reserve enough charge for
      // this segment. If waiting shortens it, find the first feasible ms.
      let t=free;
      if(drain>0&&earliest(v,free,dt*drain/3600000)>free&&p.chargeW>0){
        const desired=Math.min(dt,Math.floor((p.capacityWh-p.reserveWh)*3600000/drain));
        let lo=free,hi=stop;
        while(lo<hi){
          const mid=Math.floor((lo+hi)/2);
          if(earliest(v,mid,Math.min(desired,stop-mid)*drain/3600000)<=mid)hi=mid;
          else lo=mid+1;
        }
        t=lo;
      }
      const maxPowerMs=drain?Math.floor((chargeAt(v,t)-p.reserveWh)*3600000/drain+1e-8):Infinity;
      const duration=Math.min(stop-t,need,maxPowerMs);
      const bytes=Math.min(r.bytes-r.received,Math.floor(duration*bytesPerMs+1e-8));
      if(!(bytes>0&&duration>=1&&chargeAt(v,t)>=p.reserveWh-1e-12)){reason='Insufficient transmission power';continue;}
      if(!best||t<best.t||t===best.t&&bytes>best.bytes)best={key,t,duration,bytes,station:c.station,rateMbps:c.rateMbps,delayMs:c.delayMs};
    }
    if(!best){
      if(r.received>0&&reason==='No subsequent contact')reason='Partial transfer';
      if(a.limit===end&&reason==='No subsequent contact'&&r.deadline>end)reason='Analysis window ended';
      failure(r,reason);wake(v,a.time);continue;
    }
    if(best.t>a.time){actions.push({...a,time:best.t});continue;}
    const {key,t,duration,bytes,station,rateMbps,delayMs}=best;
    const chargeWh=commit(v,key,t,duration,p.transmitW);
    stations.set(station,t+duration+delayMs);
    r.firstTransfer??=t;r.received+=bytes;
    r.transfers.push({station,start:t,end:t+duration,bytes,chargeWh,rateMbps,...(delayMs&&{delayMs})});
    if(r.received===r.bytes)r.arrival=r.transfers.reduce((latest,x)=>Math.max(latest,x.end+(x.delayMs??0)),0);
    else actions.push({...a,time:t+duration,bytes:r.bytes-r.received});
    wake(v,v.free);
  }
  return observations;
}
