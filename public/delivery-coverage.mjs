import {normalizeDelivery,scheduleTransfers} from './delivery.mjs';
import {computeOrbitAnalysis,stationWindows} from './orbit-analysis.mjs';
import {stationHorizon} from './station-horizon.mjs';
import {normalizeGeometry} from './geography.mjs';
import {linkSegments} from './studio-link-pass.mjs';
import {satelliteRecord} from './astro.mjs';

export function deliveryInputs(input){
  const delivery=normalizeDelivery(input.delivery);
  if(!delivery)return {};
  const deliveryTerminals=delivery.stations.map(id=>{
    const p=input.deliveryTerminals?.find(t=>t.id===id);
    if(!p||!Number.isFinite(p.latitude)||!Number.isFinite(p.longitude)||Math.abs(p.latitude)>90||
      Math.abs(p.longitude)>180||!Number.isFinite(p.heightKm??0))throw Error('Refresh the delivery stations before computing coverage.');
    let limits;
    if(input.inheritStationConstraints&&p.stationLimits){
      const {mask=0,maxRangeKm=0,horizon}=p.stationLimits;
      if(!Number.isFinite(mask)||mask<0||mask>=90||!Number.isFinite(maxRangeKm)||maxRangeKm<0)throw Error('Invalid delivery terminal limits.');
      limits={mask,maxRangeKm,...(horizon&&{horizon:stationHorizon(p,horizon).settings})};
    }
    return {id,label:p.label??id,latitude:p.latitude,longitude:p.longitude,heightKm:p.heightKm??0,
      ...(limits&&{stationLimits:limits}),
      ...(p.geometry&&{geometry:normalizeGeometry(p.geometry)})};
  });
  return {delivery,deliveryTerminals};
}

// Intersect each individual field with the simultaneous/required asset
// predicate. A single frame can cover many cell centers. Sort feasible start
// intervals by last start and group those that share a common exposure.
export function observationWindows(sites,exposureS){
  const byAsset=new Map(),duration=Math.ceil(exposureS*1000);
  sites.forEach((site,index)=>{
    if(!site.intervals.length)return;
    for(const a of site.assetContacts??site.contributors){
      const assetId=a.assetId??'sat:'+a.id;
      let i=0;
      for(const w of a.intervals){
        while(i<site.intervals.length&&site.intervals[i].end<=w.start)i++;
        for(let j=i;j<site.intervals.length&&site.intervals[j].start<w.end;j++){
          const release=Math.max(w.start,site.intervals[j].start),latest=Math.min(w.end,site.intervals[j].end)-duration;
          if(latest<release)continue;
          if(!byAsset.has(assetId))byAsset.set(assetId,[]);
          byAsset.get(assetId).push({index,satId:a.id,release,latest});
        }
      }
    }
  });
  const batches=[];
  for(const [assetId,windows] of byAsset){
    let batch;
    for(const {satId,index,release,latest} of windows.sort((a,b)=>a.latest-b.latest||a.release-b.release)){
      if(!batch||release>batch.latest){
        batch={assetId,satId,release,latest,locations:[]};
        batches.push(batch);
      }
      batch.release=Math.max(batch.release,release);
      batch.locations.push(index);
    }
  }
  return batches.sort((a,b)=>a.release-b.release||a.latest-b.latest);
}

export const stageNames={geometricPct:'Geometry',visiblePct:'Visible',capturedPct:'Collected',deliveredPct:'Delivered'};
export function deliveryReport(sites,observations){
  const refs=sites.map(()=>[]);
  observations.forEach((o,i)=>{for(const index of o.locations)refs[index].push(i);});
  const stats={geometricPct:0,visiblePct:0,capturedPct:0,deliveredPct:0,bytes:0,images:0,delivered:0};
  const area=sites.reduce((sum,s)=>sum+s.areaKm2,0);
  for(const r of observations){
    stats.bytes+=r.received;
    if(r.start!=null)stats.images++;
    if(r.arrival!=null)stats.delivered++;
  }
  const locations=sites.map((s,i)=>{
    const indices=refs[i],rows=indices.map(n=>observations[n]),captured=rows.filter(r=>r.start!=null);
    const first=captured.filter(r=>r.arrival!=null).sort((a,b)=>a.arrival-b.arrival)[0];
    const loss=first?null:!s.stages.geometric?'No geometric opportunity':!s.stages.attitude?'Pointing, range or availability':
      !s.stages.daylight?'Ground lighting':!s.intervals.length?'Spacecraft lighting':!rows.length?'Exposure exceeds visibility window':
      [...new Set((captured.length?captured:rows).map(r=>r.reason))].join(' · ');
    const location={indices,geometricPct:s.stages.geometric?100:0,visiblePct:s.intervals.length?100:0,
      capturedPct:captured.length?100:0,deliveredPct:first?100:0,latencyS:first?(first.arrival-first.end)/1000:null,
      deliveredMB:rows.reduce((sum,r)=>sum+r.received,0)/1e6,loss};
    const weight=area?s.areaKm2/area:1/sites.length;
    for(const key of Object.keys(stageNames))stats[key]+=location[key]*weight;
    return location;
  });
  for(const key of Object.keys(stageNames))stats[key]=Math.min(100,stats[key]);
  return {locations,stats};
}

export function applyDelivery(result,records,lib){
  const {settings,start,end}=result,{delivery,deliveryTerminals}=settings;
  if(!delivery)return;
  if(settings.grid)result.warnings.push('The grid determines which exposures share a frame. Compare delivered area at finer spacing before relying on a ranking.'+
    (settings.grid.mode==='refined'?'':' Sampled windows can miss short exposures. Use refined events for delivery studies.'));
  const contacts=[];
  for(const record of records){
    if(result.satellites.find(s=>s.id===record[0])?.start==null)continue;
    for(const terminal of deliveryTerminals){
      const orbit=computeOrbitAnalysis(record,terminal,start,delivery.minElevation,lib,end,settings);
      const pair={satId:record[0],station:terminal.id};
      const link=delivery.links?.find(l=>l.station===terminal.id&&l.satId===record[0]);
      const vehicle=link&&satelliteRecord(record,lib);
      for(const w of stationWindows(record,terminal,orbit,lib)){
        const bounds={start:w.start,end:w.end};
        if(!link){contacts.push({...pair,...bounds});continue;}
        const segments=linkSegments(link.profile,{...bounds,record,station:terminal,lib,orbit:vehicle});
        if(!segments.length)contacts.push({...pair,...bounds,rateMbps:0,delayS:0});
        for(const s of segments)contacts.push({...pair,...s});
      }
    }
  }
  const sites=[...result.targets,...result.cells];
  const requests=observationWindows(sites,delivery.exposureS);
  const observations=scheduleTransfers({start,end,delivery,requests,contacts});
  const {locations,stats}=deliveryReport(sites,observations);
  sites.forEach((site,i)=>{site.delivery=locations[i];});
  result.delivery={contacts,observations,stats};
}
