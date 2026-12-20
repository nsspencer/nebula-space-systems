// Operational station selection for long, continuous mission runs.
// Archive samples represent intervals starting at the archive UTC epoch.
import {rainCoefficients,rainSpecific} from './studio-link-budget.mjs';
import {bestLink,stationAt} from './engineering-orbit.mjs';
import {localSha256} from './local-sha256.mjs';
const day=86400,rad=Math.PI/180;
const ensure=(ok,why)=>{if(!ok)throw Error(why);};
export const groundDefaults=()=>({
  enabled:true,stationCount:0,includeIds:'',surveyFirst:false,weather:true,archiveOffsetS:0,
  carrierGHz:8.2,rainLayerKm:3,fadeLimitDb:4,windStowMps:18,
  outages:true,outageSeed:78043,maintenanceHours:3,meanUptimeDays:21,meanRepairHours:4,
  repeatHours:0,regionalUptimeDays:0,regionalRepairHours:4,adaptiveLink:false,competingPct:0,slotMinutes:15,
  leaseUsdPerDay:0,usageUsdPerMin:0,terrainMask:false,effectiveRadiusFactor:1,screenNetwork:false
});
export const terminalDefaults=()=>({
  region:'',horizon:'',bookings:'',minGHz:0,maxGHz:0,slewDegPerS:0,trackDegPerS:0,peakMbps:0,
  referenceMarginDb:6,referenceRangeKm:1000,extraLeaseUsdPerDay:0,extraUsageUsdPerMin:0,terrainAntennaM:8,windProtected:false
});
const terminalKeys=Object.keys(terminalDefaults());
function terminalSettings(s){
  const profile=terminalDefaults();
  for(const key of terminalKeys)if(Object.hasOwn(s,key)){
    ensure(typeof profile[key]!=='number'?typeof s[key]===typeof profile[key]:
      Number.isFinite(s[key])&&(key==='referenceMarginDb'||s[key]>=0),s.id+' · Invalid '+key+'.');
    profile[key]=s[key];
  }
  ensure(profile.referenceRangeKm>0&&(!profile.maxGHz||profile.maxGHz>=profile.minGHz),
    s.id+' · Check reference distance and carrier band limits.');
  return profile;
}
export function stationArchive(data){
  ensure(Number.isFinite(Date.parse(data?.startUtc))&&data.stepS===3600&&Number.isSafeInteger(data.count)&&data.count>0&&
    Array.isArray(data.stations)&&data.stations.length,'Choose an hourly station archive with a UTC start and a station list.');
  const ids=new Set();
  for(const s of data.stations){
    ensure(typeof s.id==='string'&&s.id.trim()&&!ids.has(s.id)&&!s.id.includes(',')&&Number.isFinite(s.latDeg)&&Math.abs(s.latDeg)<=90&&
      Number.isFinite(s.lonDeg)&&Math.abs(s.lonDeg)<=180&&Number.isFinite(s.heightKm)&&Number.isFinite(s.maskDeg)&&s.maskDeg>=0&&s.maskDeg<90,
      'Duplicate or invalid station, antenna mask or position.');
    ids.add(s.id);
    for(const key of ['rainMm','windMps'])ensure(Array.isArray(s[key])&&s[key].length===data.count&&s[key].every(x=>Number.isFinite(x)&&x>=0),
      s.id+' · Missing or invalid hourly '+key+'.');
  }
  return data.stations.map(s=>({id:s.id,latDeg:s.latDeg,lonDeg:s.lonDeg,heightKm:s.heightKm,maskDeg:s.maskDeg,sourceId:'',...terminalSettings(s)}));
}
// makeSites resolves linked points at the active project revision. Validate
// against that physical location even if a local draft once had other values.
export function matchesArchiveSite(record,site,terrainOnly=false){
  return !!record&&record.id===site.id&&Math.abs(site.latDeg-record.latDeg)<1e-6&&
    Math.abs(site.lonDeg-record.lonDeg)<1e-6&&(terrainOnly||Math.abs(site.heightKm-record.heightKm)<1e-6);
}
const encoder=new TextEncoder();
const seedFor=parts=>parseInt(localSha256(encoder.encode(JSON.stringify(parts))).slice(0,13),16);
function combineSeed(seed,index){
  // A deterministic permutation for 32-bit slot indices. Unlike a mutable
  // generator this is independent of visibility, integration step and resumption.
  let x=((index>>>0)+seed)>>>0;
  x=Math.imul(x^(x>>>16),0x7feb352d);
  x=Math.imul(x^(x>>>15),0x846ca68b);
  return ((x^(x>>>16))>>>0)/4294967296;
}
export function outagePlan(opts,sites,duration){
  if(!opts.outages)return [];
  const result=[],regions=new Map();
  for(const site of sites){
    const draw=(kind,i)=>{
      return (seedFor(['Station/v1',opts.outageSeed,site.id,kind,i])+.5)/2**52;
    };
    const add=(cause,t,len)=>{
      const startS=Math.max(0,Math.round(t)),endS=Math.min(duration,Math.round(t+len));
      if(endS>startS)result.push({station:site.id,cause,startS,endS,durationS:endS-startS,visibleS:0});
    };
    if(opts.maintenanceHours>0)for(let i=0;i*30*day<duration;i++){
      // Stagger local daytime servicing across the month.
      const start=(i*30+Math.floor(30*draw('date',i)))*day+((9+5*draw('hour',i)-site.lonDeg/15+24)%24)*3600;
      add('Maintenance',start,opts.maintenanceHours*3600);
    }
    if(opts.meanRepairHours>0&&opts.meanUptimeDays>0){
      let t=0;
      for(let i=0;t<duration;i++){
        t+=Math.max(1,-Math.log(draw('uptime',i))*opts.meanUptimeDays*day);
        const repair=Math.max(1,-Math.log(draw('repair',i))*opts.meanRepairHours*3600);
        add('Repair',t,repair);t+=repair;
      }
    }
    const region=site.region?.trim();
    if(region&&opts.regionalUptimeDays>0&&opts.regionalRepairHours>0){
      if(!regions.has(region))regions.set(region,[]);
      regions.get(region).push(site.id);
    }
  }
  for(const [region,members] of regions){
    const draw=(kind,i)=>(seedFor(['Region/v1',opts.outageSeed,region,kind,i])+.5)/2**52;
    let t=0;
    for(let i=0;t<duration;i++){
      t+=Math.max(1,-Math.log(draw('uptime',i))*opts.regionalUptimeDays*day);
      const repair=Math.max(1,-Math.log(draw('repair',i))*opts.regionalRepairHours*3600);
      const startS=Math.round(t),endS=Math.min(duration,Math.round(t+repair));
      if(endS>startS)for(const station of members)result.push({station,cause:'Regional',region,startS,endS,durationS:endS-startS,visibleS:0});
      t+=repair;
    }
  }
  return result.sort((a,b)=>a.startS-b.startS);
}
export function dailyService(products,epoch,duration){
  const rows=Array.from({length:Math.ceil(duration/day)},(_,i)=>({day:i+1,startUtc:new Date(epoch+i*day*1000).toISOString(),
    requested:0,captured:0,delivered:0,late:0,expired:0,missedCapture:0,unfinished:0,meanLatencyS:null,maxLatencyS:null,onTimePct:null}));
  for(const p of products){
    const r=rows[Math.floor(p.requestedS/day)];
    ensure(r,'Product falls outside the analysis window.');
    r.requested++;
    if(p.captureS!=null)r.captured++;
    if(p.status==='delivered'){
      r.delivered++;r.meanLatencyS+=p.latencyS;r.maxLatencyS=Math.max(r.maxLatencyS??0,p.latencyS);
    }else if(p.status==='missed')r.missedCapture++;
    else if(['expired','late'].includes(p.status))r[p.status]++;
    else r.unfinished++;
  }
  for(const r of rows){
    if(r.delivered)r.meanLatencyS/=r.delivered;
    if(r.requested)r.onTimePct=100*r.delivered/r.requested;
  }
  return rows;
}
// Elevation at the terminal relative to its tangent plane. Both ends use
// heights from the same DEM so an ellipsoid/geoid offset is not applied twice.
// k=1 is geometric. Other k values approximate local terrestrial refraction only.
export function terrainProfile(grid,antennaM,k=1){
  const {bearings:n,distancesM:d,elevationsM:h}=grid??{},r=6371000*k;
  ensure(Number.isFinite(antennaM)&&antennaM>=0&&Number.isFinite(k)&&k>0&&Number.isSafeInteger(n)&&n>=3&&
    Array.isArray(d)&&d.length&&d.every((x,i)=>Number.isFinite(x)&&x>0&&x<Math.PI*r/2&&(!i||d[i-1]<x))&&
    Array.isArray(h)&&h.length===1+n*d.length&&h.every(Number.isFinite),
    'Check the radial terrain grid, antenna height and effective Earth radius.');
  return Array.from({length:n},(_,i)=>{
    let high=0;
    for(let j=0;j<d.length;j++){
      const angle=d[j]/r,obstacle=h[1+i*d.length+j],radius=r+obstacle;
      const rise=obstacle-h[0]-antennaM-2*radius*Math.sin(angle/2)**2;
      high=Math.max(high,Math.atan2(rise,radius*Math.sin(angle))/rad);
    }
    return [i*360/n,high];
  });
}
function angleTable(site,profile){
  if(!profile&&!site.horizon.trim())return null;
  const points=profile?.slice()??site.horizon.split(',').map(entry=>{
    const parts=entry.split(':').map(x=>x.trim()),[az,el]=parts.map(Number);
    ensure(parts.length===2&&parts.every(Boolean)&&az>=0&&az<360&&el>=0&&el<=90,
      site.id+' · Enter the horizon in degrees, e.g. 0:6,90:8,180:6,270:9.');
    return [az,el];
  }).sort(([a],[b])=>a-b);
  for(let i=1;i<points.length;i++)ensure(points[i-1][0]!==points[i][0],site.id+' · Duplicate horizon azimuth.');
  points.push([points[0][0]+360,points[0][1]]);
  const [x,y,z]=site.up,horizontal=Math.hypot(x,y),sinLon=horizontal?y/horizontal:0,cosLon=horizontal?x/horizontal:1;
  return direction=>{
    // Link direction is from satellite to station. Local azimuth increases east from north.
    const [a,b,c]=direction,east=a*sinLon-b*cosLon,north=z*(a*cosLon+b*sinLon)-c*horizontal;
    let az=(Math.atan2(east,north)/rad+360)%360;
    if(az<points[0][0])az+=360;
    let i=1;
    while(i<points.length-1&&points[i][0]<az)i++;
    const [[az0,el0],[az1,el1]]=[points[i-1],points[i]];
    return el0+(el1-el0)*(az-az0)/(az1-az0);
  };
}
function reservations(site,duration,events){
  if(!site.bookings.trim())return [];
  return site.bookings.split(',').map(entry=>{
    const parts=entry.split('-').map(x=>x.trim()),[startS,endS]=parts.map(Number);
    ensure(parts.length===2&&parts.every(Boolean)&&startS>=0&&endS>startS&&Number.isFinite(endS)&&
      Math.round(startS*1000)<Math.round(endS*1000),site.id+' · Enter booked intervals in elapsed seconds, e.g. 0-180,900-1200.');
    const start=Math.round(startS*1000)/1000,end=Math.round(endS*1000)/1000;
    if(start<duration)events.push(start,end);
    return {start,end};
  });
}
// A calibrated full-rate Eb/N0 margin at the reference slant range.
// Halving the symbol information rate at fixed power recovers 10 log10(2) dB.
const halfRateGain=10*Math.log10(2);
const level=margin=>margin>=0 ? 1 : margin>=-halfRateGain ? .5 : margin>=-2*halfRateGain ? .25 : 0;
function angularSpeed(link,velocity){
  const [dx,dy,dz]=link.direction,[vx,vy,vz]=velocity;
  return Math.hypot(dy*vz-dz*vy,dz*vx-dx*vz,dx*vy-dy*vx)/(link.rangeKm*1000*rad);
}
// Binary search the sorted outage starts, then scan only possibly concurrent intervals.
// Prefix maxima protect long intervals containing several shorter outages.
function overlapping(windows,ends,t){
  let a=0,b=windows.length;
  while(a<b){
    const m=(a+b)>>>1;
    if(windows[m].startS<=t)a=m+1;else b=m;
  }
  let hits;
  for(let i=a-1;i>=0&&ends[i]>t;i--)if(windows[i].endS>t)(hits??=[]).push(windows[i]);
  return hits;
}
// Fixed-schedule network screen. Only credit a substitute that can carry an
// entire radio episode. This keeps the original bus, packet and command times.
// A fresh integrated mission is still required for any proposed subset.
export function screenStations(intervals,products,transfers,terminals,network,usageUsdPerMin,epoch){
  const stations=terminals.map(({site,row})=>({id:site.id,lease:row.leaseCostUsd,
    use:(usageUsdPerMin+site.extraUsageUsdPerMin)/60}));
  const rates=new Map(stations.map(s=>[s.id,s.use]));
  const transferAt=new Map(),episodes=[],bySource=new Map();
  const onTime=products.filter(p=>p.status==='delivered');
  const denominator=products.length,setup=network.stationSetupS;
  const byId=new Map(products.map(p=>[p.id,p]));
  const cohort=new Map(),month=new Map(),counts=new Map(),months=new Map();
  for(const p of products){
    const d=Math.floor(p.requestedS/day),m=new Date(epoch+p.requestedS*1000).toISOString().slice(0,7);
    cohort.set(p.id,d);month.set(p.id,m);
    counts.set(d,(counts.get(d)??0)+1);months.set(m,(months.get(m)??0)+1);
  }
  for(const x of transfers){
    if(!transferAt.has(x.tS))transferAt.set(x.tS,[]);
    transferAt.get(x.tS).push(x);
  }
  let episode;
  const covered=new Set();
  for(const {t,dt,station,links} of intervals){
    const part=transferAt.get(t)??[],end=t+dt;
    if(!episode||t-episode.end>=setup-1e-7||station!==episode.station){
      ensure(!episode||t-episode.end>=setup-1e-7,'Station change without setup time. Check the network schedule.');
      episode={station,start:t,end,usedS:0,ids:new Set(),eligible:new Set(links.map(x=>x.station))};
      episodes.push(episode);
    }
    let mb=0,limit=Infinity;
    for(const x of part){
      const p=byId.get(x.id);
      ensure(p&&x.station===station&&Math.abs(x.endS-end)<1e-6,'Inconsistent transfer or station interval.');
      mb+=x.mb;
      if(p.status!=='delivered')continue;
      episode.ids.add(x.id);covered.add(x.id);
      limit=Math.min(limit,p.deadlineS-network.groundProcessingS-end);
    }
    transferAt.delete(t);
    episode.usedS+=dt;episode.end=end;
    const valid=new Set();
    for(const x of links){
      if(x.start<=episode.start-setup+1e-7&&x.rate*dt+1e-8>=mb&&x.delay<=limit+1e-8)
        valid.add(x.station);
    }
    for(const id of episode.eligible)if(!valid.has(id))episode.eligible.delete(id);
    ensure(episode.eligible.has(station),'Serving station failed its own timing or capacity check at '+t+' s.');
  }
  ensure(!transferAt.size&&covered.size===onTime.length,'The station screen requires a complete direct-transfer ledger.');
  const hostAlternatives=[];
  for(const x of episodes){
    if(!bySource.has(x.station))bySource.set(x.station,{episodes:0,used:new Set(),alternates:0});
    const s=bySource.get(x.station);
    s.episodes++;
    for(const id of x.ids)s.used.add(id);
    x.choices=[x.station,...[...x.eligible].filter(id=>id!==x.station).sort((a,b)=>rates.get(a)-rates.get(b))];
    if(x.choices.length>1)s.alternates++;
    hostAlternatives.push({station:x.station,startS:x.start,endS:x.end,usedS:x.usedS,timelyProducts:x.ids.size,
      otherHosts:x.choices.length-1,alternatives:x.choices.slice(1).join(',')});
  }
  const percent=n=>denominator?100*n/denominator:null;
  const floor=(totals,observations)=>{
    let worst=null;
    for(const [key,n] of totals)worst=Math.min(worst??100,100*(observations.get(key)??0)/n);
    return worst;
  };
  function score(kept,removed=''){
    const ids=new Set(kept.map(x=>x.id)),lost=new Set(),served=new Map(),received=new Map();
    let usageCostUsd=0,unservedEpisodes=0;
    for(const x of episodes){
      const id=x.choices.find(k=>ids.has(k));
      if(id)usageCostUsd+=rates.get(id)*x.usedS;
      else{
        unservedEpisodes++;
        for(const k of x.ids)lost.add(k);
      }
    }
    for(const {id} of onTime)if(!lost.has(id)){
      const d=cohort.get(id),m=month.get(id);
      served.set(d,(served.get(d)??0)+1);received.set(m,(received.get(m)??0)+1);
    }
    const leaseCostUsd=kept.reduce((v,s)=>v+s.lease,0),retained=onTime.length-lost.size;
    return {hosts:kept.length,removed,retained,lost:lost.size,requested:denominator,
      onTimePct:percent(retained),worstDayPct:floor(counts,served),worstMonthPct:floor(months,received),
      unservedEpisodes,leaseCostUsd,usageCostUsd,groundCostUsd:leaseCostUsd+usageCostUsd,includeIds:[...ids].join(',')};
  }
  const subsets=[score(stations)],stationInfluence=[];
  let pool=stations;
  while(pool.length){
    const options=pool.map(s=>score(pool.filter(x=>x!==s),s.id));
    if(pool===stations)for(const x of options){
      const s=bySource.get(x.removed);
      stationInfluence.push({station:x.removed,episodes:s?.episodes??0,substitutable:s?.alternates??0,
        usedByTimelyProducts:s?.used.size??0,lostWithout:x.lost,onTimeWithoutPct:x.onTimePct,worstDayWithoutPct:x.worstDayPct,
        leaseSavingUsd:subsets[0].leaseCostUsd-x.leaseCostUsd});
    }
    // Score losing the sole station for influence, but never return an empty
    // inclusion list as a candidate. An empty list selects all active sites.
    if(pool.length===1)break;
    options.sort((a,b)=>a.lost-b.lost||b.worstDayPct-a.worstDayPct||b.worstMonthPct-a.worstMonthPct||
      a.groundCostUsd-b.groundCostUsd||a.unservedEpisodes-b.unservedEpisodes);
    subsets.push(options[0]);pool=pool.filter(x=>x.id!==options[0].removed);
  }
  return {stationInfluence,subsets,hostAlternatives};
}
export function groundService(c,sites,epoch,duration,saved){
  const o=c.operations;
  if(!o.conditions?.enabled)return null;
  const opts={...groundDefaults(),...o.conditions};
  const {stationCount,includeIds,weather,carrierGHz,rainLayerKm,fadeLimitDb,windStowMps,archiveOffsetS,
    repeatHours,adaptiveLink,competingPct,slotMinutes,leaseUsdPerDay,usageUsdPerMin}=opts;
  ensure(Number.isSafeInteger(stationCount)&&stationCount>=0&&stationCount<=sites.length&&typeof includeIds==='string','Check the active station count and IDs.');
  ensure(Number.isSafeInteger(opts.outageSeed)&&[opts.maintenanceHours,opts.meanUptimeDays,opts.meanRepairHours,archiveOffsetS,
    opts.regionalUptimeDays,opts.regionalRepairHours].every(x=>Number.isFinite(x)&&x>=0),'Check the outage seed and time settings.');
  const slotMs=Math.round(slotMinutes*60000);
  ensure([competingPct,leaseUsdPerDay,usageUsdPerMin,slotMinutes].every(x=>Number.isFinite(x)&&x>=0)&&
    competingPct<=100&&(!competingPct||slotMs>=1),'Check competing share, slot length, lease and usage charges.');
  ensure(Number.isFinite(carrierGHz)&&carrierGHz>0&&typeof adaptiveLink==='boolean','Check carrier and adaptive link settings.');
  const ids=includeIds.split(',').map(x=>x.trim()).filter(Boolean);
  ensure(ids.every(id=>sites.some(s=>s.id===id)),'An included station ID is missing.');
  const active=ids.length?sites.filter(s=>ids.includes(s.id)):sites.slice(0,stationCount||sites.length);
  ensure(!(weather||opts.terrainMask)||!active.some(s=>s.route),'Archived weather and terrain assume fixed stations. Exclude moving routes or disable those archives.');
  ensure(active.length&&new Set(active.map(x=>x.id)).size===active.length,'Select distinct ground stations.');
  // Preserve existing archived manifests and export columns until the analyst
  // actually enables a new field or chooses the extended station schema.
  const extended=opts.screenNetwork||['repeatHours','regionalUptimeDays','regionalRepairHours','adaptiveLink','competingPct','slotMinutes','terrainMask',
    'leaseUsdPerDay','usageUsdPerMin'].some(key=>Object.hasOwn(o.conditions,key))||
    active.some(s=>terminalKeys.some(key=>Object.hasOwn(s,key)));
  const wx=new Map(),data=c.groundArchive;
  const events=[];
  if(weather){
    stationArchive(data);
    ensure(Number.isSafeInteger(repeatHours)&&repeatHours>=0&&repeatHours<=data.count,
      'Use zero for strict coverage or enter the number of complete hours to repeat within the archive.');
    ensure(repeatHours||archiveOffsetS+duration<=data.stepS*data.count,'The weather archive does not cover this entire run. Adjust archive offset, load more hours or explicitly select a repeat period.');
    ensure(carrierGHz>=1&&carrierGHz<=1000&&rainLayerKm>0&&fadeLimitDb>0&&windStowMps>=0,'Check frequency, rain depth, fade limit and wind threshold.');
    for(const s of active){
      const record=data.stations.find(x=>x.id===s.id);
      ensure(matchesArchiveSite(record,s),
        'Weather data are missing or the location changed for '+s.id+'. Reload the archive or turn weather off.');
      wx.set(s.id,record);
    }
    for(let t=data.stepS-archiveOffsetS%data.stepS;t<duration;t+=data.stepS)events.push(t);
  }
  const k=weather?rainCoefficients(carrierGHz):null;
  const windows=saved?.windows??outagePlan(opts,active,duration);
  const outages=new Map(active.map(s=>[s.id,[]]));
  for(const w of windows){events.push(w.startS,w.endS);outages.get(w.station).push(w);}
  const totals={accessS:0,availableS:0,outageBlockedS:0,competitionBlockedS:0,terminalBlockedS:0,weatherBlockedS:0,divertedS:0,...saved?.totals};
  const rows=active.map((s,i)=>({station:s.id,latDeg:s.latDeg,lonDeg:s.lonDeg,visibleS:0,outageOverlapS:0,
    windOverlapS:0,fadeOverlapS:0,usedS:0,wetS:0,peakFadeDb:0,weatherCapacityLossMB:0,sentMB:0,
    busyOverlapS:0,horizonBlockedS:0,bandBlockedS:0,slewS:0,trackingBlockedS:0,marginBlockedS:0,adaptiveReducedS:0,
    maxTrackDegPerS:0,...saved?.rows[i]}));
  const stats=new Map(rows.map(x=>[x.station,x]));
  // Optional sizing evidence. Keep only transmitter-on intervals, plus one
  // continuous-access cursor per terminal. Independent of telemetry thinning.
  const screen=opts.screenNetwork?(saved?.screen??{intervals:[],since:active.map(()=>null)}):null;
  if(screen)ensure(!c.fleet?.settings?.enabled&&o.network&&o.network.relayMbps===0,
    'Network screening requires one spacecraft and direct ground service. Disable relay and fleet service or turn off Screen network.');
  const mounts=new Map(saved?.mounts??[]);
  const downlink=o.network?.downlinkMbps??0;
  const terminals=active.map((s,index)=>{
    const site={...s,...terminalSettings(s)},row=stats.get(s.id),list=outages.get(s.id);
    if(s.stationFloor)Object.defineProperty(site,'stationFloor',{value:s.stationFloor});
    let terrain=null;
    if(opts.terrainMask){
      const record=wx.get(site.id)??data?.stations?.find(x=>x.id===site.id);
      ensure(record?.terrain&&matchesArchiveSite(record,site,true),
        site.id+' · Missing or displaced terrain samples. Load a matching terrain archive or turn off terrain masking.');
      const profile=terrainProfile(record.terrain,site.terrainAntennaM,opts.effectiveRadiusFactor);
      row.maxTerrainDeg=profile.reduce((x,p)=>Math.max(x,p[1]),0);
      row.terrainBlockedS??=0;
      terrain=angleTable(site,profile);
    }
    row.region=site.region;
    row.leaseCostUsd=(leaseUsdPerDay+site.extraLeaseUsdPerDay)*duration/day;
    let high=0;
    const ends=list.map(w=>high=Math.max(high,w.endS));
    return {site,row,list,ends,index,history:wx.get(s.id),mask:Math.sin(site.maskDeg*rad),angle:angleTable(site),terrain,
      bookings:reservations(site,duration,events),seed:competingPct?seedFor(['Busy/v1',opts.outageSeed,s.id])>>>0:0,
      band:(site.minGHz>0&&carrierGHz<site.minGHz)||(site.maxGHz>0&&carrierGHz>site.maxGHz),
      ceiling:downlink>0&&site.peakMbps>0?Math.min(1,site.peakMbps/downlink):1};
  });
  // The preview used for fleet arbitration must not modify the next accounting
  // interval, current mount state or the schedule of the committed simulation.
  const visible=[];
  const offers=[];
  let current,previous=saved?.previous??null,nextReadyS=0;
  function select(s,t,excluded=[],track=true){
    const raw=weather?Math.floor((archiveOffsetS+t)/data.stepS):0,slot=repeatHours?raw%repeatHours:raw;
    const booking=competingPct?Math.floor(Math.round(t*1000)/slotMs):0;
    let next=competingPct?(booking+1)*slotMs/1000:Infinity;
    if(track){visible.length=0;if(screen)offers.length=0;}
    let best=null,highest=-1,bestScore=-Infinity,stage=0;
    for(const p of terminals){
      const {mask}=p,site=stationAt(p.site,s.ms);
      if(!site)continue;
      const dx=site.pos[0]-s.position[0],dy=site.pos[1]-s.position[1],dz=site.pos[2]-s.position[2];
      const proj=-(dx*site.up[0]+dy*site.up[1]+dz*site.up[2]);
      if(proj<0||proj<mask*Math.sqrt(dx*dx+dy*dy+dz*dz))continue;
      const link=bestLink([site],s);
      if(!link)continue;
      const {row,list,ends,history,bookings,band,ceiling}=p;
      const angle=p.site.route&&p.angle?angleTable(site):p.angle;
      const id=site.id,hits=list.length?overlapping(list,ends,t):undefined;
      const unavailable=!!hits||excluded.includes(id)||excluded.includes('*');
      const busy=!!((competingPct&&combineSeed(p.seed,booking)<competingPct/100)||bookings.some(b=>t>=b.start&&t<b.end));
      const rain=history?.rainMm[slot]??0,wind=history?.windMps[slot]??0;
      const loss=rain>0?rainSpecific(k,rain,link.elevationDeg,45)*Math.min(link.rangeKm,rainLayerKm/Math.sin(Math.max(1,link.elevationDeg)*rad)):0;
      const stow=weather&&!site.windProtected&&windStowMps>0&&wind>=windStowMps,fade=weather&&loss>=fadeLimitDb;
      const terrain=!!p.terrain&&link.elevationDeg<p.terrain(link.direction);
      const horizon=terrain||!!angle&&link.elevationDeg<angle(link.direction);
      const trackDegPerS=extended?angularSpeed(link,site.velocity?s.velocity.map((x,i)=>x-site.velocity[i]):s.velocity):0;
      const tracking=site.trackDegPerS>0&&trackDegPerS>site.trackDegPerS;
      const margin=adaptiveLink?site.referenceMarginDb+20*Math.log10(site.referenceRangeKm/link.rangeKm):null;
      const clear=adaptiveLink?level(margin):1,adapted=adaptiveLink?level(margin-loss):10**(-loss/10);
      const blocked=band||tracking||horizon||!clear;
      let slew=false;
      if(site.slewDegPerS>0&&!busy&&!unavailable&&!blocked&&!stow){
        // Start each uninterrupted opportunity at zenith. The earliest
        // intercept depends on the moving target's current zenith angle.
        const mount=mounts.get(id),continuing=mount&&mount.last===previous,since=continuing?mount.since:t;
        const ready=since+(90-link.elevationDeg)/site.slewDegPerS;
        if(!(continuing&&mount.locked)&&ready>t+.0005){
          slew=true;
          next=Math.min(next,Math.ceil(ready*1000)/1000);
        }
        if(track)mounts.set(id,{since,last:t,locked:!slew});
      }
      if(track)visible.push({row,hits,unavailable,rain,loss,stow,fade,busy,band,horizon,terrain,tracking,slew,trackDegPerS,clear,adapted});
      highest=Math.max(highest,link.elevationDeg);
      if(unavailable)continue;
      stage=Math.max(stage,1);
      if(busy)continue;
      stage=Math.max(stage,2);
      if(blocked||slew)continue;
      stage=3;
      if(stow||fade||!adapted)continue;
      const rateFactor=ceiling*adapted;
      if(track&&screen){
        const earlier=screen.since[p.index];
        const start=earlier&&earlier.last===previous?earlier.start:t;
        screen.since[p.index]={last:t,start};
        const n=o.network;
        const rate=n.downlinkMbps/8*n.protocolPct/100*(1-n.weatherLossPct/100)*rateFactor*
          (n.scaleWithElevation?Math.sin(link.elevationDeg*rad):1);
        offers.push({station:id,start,rate,delay:link.rangeKm/299792.458});
      }
      const score=adaptiveLink?rateFactor*(o.network?.scaleWithElevation?Math.sin(link.elevationDeg*rad):1):link.elevationDeg;
      if(!best||score>bestScore||score===bestScore&&link.elevationDeg>best.elevationDeg){
        best={...link,fadeDb:loss,windMps:wind,rainMm:rain,rateFactor,trackDegPerS,marginDb:adaptiveLink?margin-loss:null};
        bestScore=score;
      }
    }
    if(track){current={best,stage,highest};previous=t;nextReadyS=Number.isFinite(next)?next:0;}
    return best;
  }
  function account(dt,rate,sending){
    const {best,stage,highest}=current;
    if(screen&&best&&sending)screen.intervals.push({t:previous,dt,station:best.id,links:offers.slice()});
    if(visible.length)totals.accessS+=dt;
    if(best){
      totals.availableS+=dt;
      if(best.elevationDeg<highest)totals.divertedS+=dt;
    }else if(visible.length)totals[['outageBlockedS','competitionBlockedS','terminalBlockedS','weatherBlockedS'][stage]]+=dt;
    for(const v of visible){
      const {row,hits,unavailable,rain,loss,stow,fade,busy,band,horizon,tracking,slew,trackDegPerS,clear,adapted}=v;
      row.visibleS+=dt;
      if(hits){
        if(extended)for(const w of hits)w.visibleS+=dt;
        else hits.at(-1).visibleS+=dt;
      }
      if(unavailable)row.outageOverlapS+=dt;
      if(busy)row.busyOverlapS+=dt;
      if(stow)row.windOverlapS+=dt;
      if(fade||(clear&&!adapted))row.fadeOverlapS+=dt;
      if(horizon)row.horizonBlockedS+=dt;
      if(v.terrain)row.terrainBlockedS+=dt;
      if(band)row.bandBlockedS+=dt;
      if(!clear)row.marginBlockedS+=dt;
      if(tracking)row.trackingBlockedS+=dt;
      if(slew)row.slewS+=dt;
      row.peakFadeDb=Math.max(row.peakFadeDb,loss);
      row.maxTrackDegPerS=Math.max(row.maxTrackDegPerS,trackDegPerS);
      if(best?.id===row.station&&sending){
        row.usedS+=dt;
        if(adaptiveLink&&adapted<1)row.adaptiveReducedS+=dt;
        if(rain>0)row.wetS+=dt;
        row.weatherCapacityLossMB+=rate*dt*(clear/adapted-1);
      }
    }
  }
  function finish(products,transfers){
    let leaseCostUsd=0,usageCostUsd=0;
    for(const {site,row} of terminals){
      row.sentMB=0;row.usageCostUsd=(usageUsdPerMin+site.extraUsageUsdPerMin)*row.usedS/60;
      row.groundCostUsd=row.leaseCostUsd+row.usageCostUsd;
      leaseCostUsd+=row.leaseCostUsd;usageCostUsd+=row.usageCostUsd;
    }
    for(const x of transfers)if(stats.has(x.station))stats.get(x.station).sentMB+=x.mb;
    const daily=dailyService(products,epoch,Math.min(duration,o.requests.stopS||duration));
    const populated=daily.filter(x=>x.requested);
    const fields=extended?totals:{accessS:totals.accessS,availableS:totals.availableS,outageBlockedS:totals.outageBlockedS,
      weatherBlockedS:totals.weatherBlockedS,divertedS:totals.divertedS};
    const reportRows=extended?rows:rows.map(row=>Object.fromEntries(['station','latDeg','lonDeg','visibleS','outageOverlapS',
      'windOverlapS','fadeOverlapS','usedS','wetS','peakFadeDb','weatherCapacityLossMB','sentMB'].map(key=>[key,row[key]])));
    const alternatives=screen?screenStations(screen.intervals,products,transfers,terminals,o.network,usageUsdPerMin,epoch):null;
    return {daily,windows,rows:reportRows,...alternatives,metrics:{...fields,activeStations:rows.length,weatherCapacityLossMB:rows.reduce((v,r)=>v+r.weatherCapacityLossMB,0),
      wetLinkS:rows.reduce((v,x)=>v+x.wetS,0),stationOutages:windows.length,
      ...(extended?{regionalOutages:new Set(windows.filter(w=>w.cause==='Regional').map(w=>JSON.stringify([w.region,w.startS]))).size,
        leaseCostUsd,usageCostUsd,groundCostUsd:leaseCostUsd+usageCostUsd}:{}),
      worstDayPct:populated.length?populated.reduce((v,r)=>Math.min(v,r.onTimePct),100):null,
      daysWithRequests:populated.length,unresolvedProducts:daily.reduce((v,x)=>v+x.unfinished,0)}};
  }
  return {events,select,account,finish,get nextReadyS(){return nextReadyS;},
    checkpoint:()=>({windows,totals,rows,previous,mounts:[...mounts],...(screen?{screen}:{})})};
}
