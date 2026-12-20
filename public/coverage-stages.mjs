// A population always comes from one run. Named targets are reference
// markers when a grid exists. A missing metric stays in the threshold base.
const iso=t=>new Date(t).toISOString();
const percent=(a,b)=>b>0?Math.min(100,100*a/b):null;
const sitesFor=r=>r.cells.length?r.cells:r.targets;
const sumWeights=sites=>sites.reduce((sum,s)=>sum+(s.areaKm2||1),0);
const overlap=(a,b)=>a.start<b.end&&b.start<a.end;
export function groupedVotes(settings){
  return (settings.assets??[]).filter(a=>a.grouped).map(({id})=>{
    const group=settings.sensor?.groups?.find(g=>g.id===id);
    return {id,name:group?.name??id,ids:group?.members??[]};
  });
}
export const groupedText=groups=>groups?.length?' · One vote per collapsed group ('+groups.map(g=>g.name).join(', ')+')':'';
const metricStages={
  geometricS:'Voted geometry',geometricPct:'Voted geometry',
  sensorS:'After pointing',daylightS:'After ground light',
  capturedPct:'Collection',deliveredPct:'Timely delivery',latencyS:'Timely delivery',
  deliveredMB:'Received volume including partial transfers',windowS:'Analysis duration',
  maxSimultaneous:'Peak concurrent contributors before required group tests',
  custom:'Expression'
};
export function coverageBasis(result,rows=[]){
  const {settings={},cells,start,end,missingMs}=result,sites=sitesFor(result);
  const required=settings.requiredCount??1;
  const groups=(settings.sensor?.requirements??[]).map(r=>({name:r.name,ids:r.ids}));
  const countBy=settings.countBy==='sensor'?'sensors':'spacecraft';
  const metrics=rows.map(row=>{
    const {id,name,metric,expression,unit,relation,threshold,statistic}=row.figure??row;
    return {id,name,metric,expression,statistic,stage:metricStages[metric]??'Qualified opportunity',unit,relation,threshold,
      validPct:row.validPct??null};
  });
  return {population:cells.length?'cells':'targets',count:sites.length,
    weight:cells.length&&result.areaKm2>0?result.areaKm2:sumWeights(sites),unit:cells.length?'km²':'points',
    weights:cells.length?'Full area of cells with centers inside the region. Named targets excluded.':'Equal weights for named targets.',
    startUTC:iso(start),endUTC:iso(end),validSeconds:missingMs==null?null:(end-start-missingMs)/1000,
    durationSeconds:(end-start)/1000,required,countBy,groups,grouped:groupedVotes(settings),metrics,
    timing:cells.length>1&&settings.grid?.mode!=='refined'&&settings.stepSeconds?settings.stepSeconds+' s grid samples':'Refined events',
    delivery:settings.delivery&&{deadlineSeconds:settings.delivery.deadlineS,exposureSeconds:settings.delivery.exposureS},
    missing:'Missing orbits contribute no votes. Use the full window. Missing metrics fail thresholds and are excluded from statistics.'};
}
export function basisText(b){
  const rules=b.groups.length?' and one from each of '+b.groups.map(g=>g.name??g.ids.join('/')).join(' + '):'';
  const delivery=b.delivery?' · '+b.delivery.exposureSeconds+' s exposure, receive within '+b.delivery.deadlineSeconds+' s of exposure end':'';
  return b.count+' '+b.population+' · '+Number(b.weight.toFixed(5))+' '+b.unit+' · '+b.weights+
    ' ≥'+b.required+' simultaneous distinct '+b.countBy+rules+groupedText(b.grouped)+' · '+b.timing+
    ' · '+b.startUTC+' to '+b.endUTC+' · '+(b.validSeconds??'Unknown')+' / '+b.durationSeconds+' s with sufficient orbital data'+
    delivery+'. '+b.missing+b.metrics.map(m=>' '+m.name+' ('+m.stage+(m.expression?' '+m.expression:'')+
      (m.statistic?' · '+m.statistic:'')+') '+
      (m.threshold==null?'no threshold':(m.relation==='lte'?'≤ ':'≥ ')+m.threshold+' '+(m.unit??''))+
      (m.validPct==null?'':' · '+Number(m.validPct.toFixed(5))+'% valid')+'.').join('');
}

// Geometry before a vote is only available from the device histories or
// the optional flag on new multi-spacecraft grids. Never infer an old miss.
export function stageValues(site,settings={}){
  const voted=site.stages.geometric>0;
  const geometric=voted||((settings.requiredCount??1)===1&&!settings.sensor?.requirements?.length?false:
    site.assetContacts?.some(r=>r.geometric.length>0)??site.anyGeometric??null);
  return {geometric,voted,opportunity:site.contactMs>0,
    collected:site.delivery?site.delivery.capturedPct>0:null,
    delivered:site.delivery?site.delivery.deliveredPct>0:null};
}
export const stageTitles={geometric:'Geometry · any asset',voted:'Simultaneous geometry',
  opportunity:'Qualified opportunity',collected:'Collected',delivered:'Delivered by deadline'};
export function coverageLoss(site,settings){
  if(!site.delivery||site.stages.geometric>0)return site.delivery?.loss;
  const {geometric}=stageValues(site,settings);
  return geometric?'Individual crossings did not meet the simultaneous vote':
    geometric==null?'No voted geometry · individual crossings unknown':site.delivery.loss;
}

export function stageSummary(result){
  const basis=coverageBasis(result);
  const stages=Object.entries(stageTitles).map(([key,title])=>({key,title,count:0,weight:0,known:0}));
  for(const site of sitesFor(result)){
    const flags=stageValues(site,result.settings),weight=site.areaKm2||1;
    for(const s of stages){
      if(flags[s.key]!=null)s.known+=weight;
      if(flags[s.key]){s.count++;s.weight+=weight;}
    }
  }
  for(const s of stages){
    s.pct=s.known?percent(s.weight,basis.weight):null;
    s.knownPct=percent(s.known,basis.weight);
  }
  return {basis,stages};
}

export function cellChain(result,site){
  const {settings={},satellites=[],delivery}=result;
  const sensors=settings.sensor?.members??[];
  const rows=site.assetContacts??site.contributors??[];
  const names=new Map(satellites.map(s=>[s.id,s.name]));
  const duration=spans=>spans?.reduce((t,r)=>t+r.end-r.start,0)??null;
  const assets=rows.map(r=>({
    id:r.assetId??'sat:'+r.id,satId:r.id,vote:r.key??r.id,spacecraft:names.get(r.id)??r.id,
    name:sensors.find(m=>m.id===r.assetId)?.name??settings.sensor?.name??names.get(r.id)??r.id,
    geometric:r.geometric??null,available:r.available??null,pointing:r.attitude??null,daylight:r.daylight??null,eligible:r.intervals,
    durationMs:{geometric:duration(r.geometric),pointing:duration(r.attitude),daylight:duration(r.daylight),eligible:duration(r.intervals)}
  }));
  if(site.stageLosses){
    const index=new Map(assets.map(a=>[a.satId,a]));
    for(const [satId,geometric,pointing,daylight] of site.stageLosses){
      let asset=index.get(satId);
      if(!asset){
        const spacecraft=names.get(satId)??satId;
        assets.push(asset={id:'sat:'+satId,satId,vote:satId,spacecraft,name:spacecraft,
          geometric:null,available:null,pointing:null,daylight:null,eligible:[],durationMs:{eligible:0}});
      }
      Object.assign(asset.durationMs,{geometric,pointing,daylight});
    }
  }
  // A union interval can contain handovers. Clip each contributor to the
  // actual voted window and keep its individual entry/exit boundaries.
  const positions=new Uint32Array(assets.length);
  const opportunities=site.intervals.map(window=>{
    const contributors=[];
    for(const [i,a] of assets.entries()){
      while(a.eligible[positions[i]]?.end<=window.start)positions[i]++;
      for(let j=positions[i];j<a.eligible.length&&a.eligible[j].start<window.end;j++){
        const w=a.eligible[j];
        contributors.push({id:a.id,satId:a.satId,vote:a.vote,name:a.name,
          start:Math.max(window.start,w.start),end:Math.min(window.end,w.end)});
      }
    }
    return {...window,contributors};
  });
  const images=(site.delivery?.indices??[]).map(i=>{
    const r=delivery.observations[i];
    const transfers=r.transfers.map(t=>{
      const contact=delivery.contacts.find(c=>c.satId===r.satId&&c.station===t.station&&c.start<=t.start&&c.end>=t.end);
      return {...t,stationName:settings.deliveryTerminals?.find(s=>s.id===t.station)?.label??t.station,contact:contact??null};
    });
    const related=opportunities.findIndex(w=>r.start==null?
      overlap(w,{start:r.release,end:r.latest+Math.ceil(settings.delivery.exposureS*1000)}):w.start<=r.start&&w.end>=r.end);
    const source=opportunities[related]?.contributors.find(a=>a.id===r.assetId&&a.satId===r.satId&&
      (r.start==null?overlap(a,{start:r.release,end:r.latest+Math.ceil(settings.delivery.exposureS*1000)}):
        a.start<=r.start&&a.end>=r.end));
    return {...r,opportunity:related<0?null:related+1,source:source??null,transfers,
      transferredBytes:transfers.reduce((total,t)=>total+t.bytes,0)};
  });
  return {location:site.label,latitude:site.latitude,longitude:site.longitude,areaKm2:site.areaKm2,
    flags:stageValues(site,settings),stages:site.stages,assets,opportunities,images,loss:coverageLoss(site,settings),
    population:result.cells?.length&&!site.areaKm2?'Reference only':site.areaKm2?'Grid cell':'Named target'};
}
