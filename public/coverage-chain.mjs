import {createRegionMap,regionScale} from './region-map.mjs';
import {stageSummary,stageValues,cellChain,basisText} from './coverage-stages.mjs';
import {csvTable,formatValue} from './figures.mjs';
import {openExport} from './studio-export.mjs';

const iso=t=>new Date(t).toISOString();
export function compareStages({container,result,selected,seek,el,btn,download,output,run,state,stageLayer}){
  const sites=result.cells.length?result.cells:result.targets;
  const {basis,stages}=stageSummary(result);
  const dialog=el(container,'dialog','','st-ledger st-chain');
  dialog.setAttribute('aria-label','Coverage stages');
  const head=el(dialog,'div','','st-row');
  el(head,'strong','Coverage stages · '+output.name);
  const body=el(dialog,'div','','st-plot-body');
  const rule=basisText(basis)+' A location counts once per stage when it has at least one event.';
  const description=el(body,'details','','st-stage-description');
  el(description,'summary',basis.count+' '+basis.population+' · '+formatValue(basis.weight,basis.unit)+
    ' · ≥'+basis.required+' simultaneous '+basis.countBy+' · ≥1 event per stage · View calculation details');
  el(description,'p',rule);
  el(description,'p','Any geometry tests elevation and station range. Simultaneous geometry applies the contributor and required group rules before pointing. Qualified opportunities also require sensor availability, field of view, pointing and lighting. Collection requires an exposure. Delivery requires the entire image by its deadline.');
  if(!result.delivery)el(body,'p','Collection and delivery were not modeled. To compute them, enable delivery in the coverage definition.','loss');
  const maps=[],pane=el(body,'div','','st-stage-maps');
  const pick=el(body,'div','','st-row st-stage-pick');
  const field=el(pick,'input');
  field.type='search';field.placeholder='Find location…';field.setAttribute('aria-label','Find stage location');
  const number=el(pick,'span'),status=el(body,'p','','st-stage-status');
  const log=el(body,'div','','st-stage-log');
  let site,chain;
  function show(entry){
    if(!entry)return;
    site=entry;
    chain=cellChain(result,entry);
    for(const map of maps)map.select(entry);
    const n=sites.indexOf(entry);
    number.textContent=(n<0?'Reference target · outside area denominator':(n+1)+' / '+sites.length)+' · '+site.label+
      (site.areaKm2?' · '+formatValue(site.areaKm2,'km²'):'');
    const {opportunities,images,loss}=chain;
    const exposures=images.filter(r=>r.start!=null).length;
    status.textContent='Simultaneous geometry '+formatValue(site.stages.geometric/1000,'s')+
      ' · '+opportunities.length+(opportunities.length===1?' qualified opportunity':' qualified opportunities')+
      ' · '+formatValue(site.contactMs/1000,'s')+
      (result.delivery?' · '+exposures+(exposures===1?' exposure':' exposures')+' · '+(loss??'Delivered by deadline'):'');
    log.replaceChildren();
    if(!chain.assets.length&&chain.flags.geometric)
      el(log,'p','This report retained geometric access but no asset histories before filtering. Recompute to inspect contributor losses.');
    const seekAt=(parent,t)=>btn(parent,iso(t),()=>{dialog.close();seek(t);});
    function span(parent,w){seekAt(parent,w.start);el(parent,'small',' to ');seekAt(parent,w.end);}
    function list(title,items,render,open=true){
      const details=el(log,'details');
      el(details,'summary',title+' · '+items.length);
      let limit=0;
      const next=btn(details,'Show more',draw);
      function draw(){
        for(const end=Math.min(items.length,limit+20);limit<end;limit++){
          const item=el(details,'div');
          render(item,items[limit],limit);next.before(item);
        }
        next.hidden=limit>=items.length;
      }
      details.ontoggle=()=>{if(details.open&&!limit)draw();};
      details.open=open;
      if(open)draw();
    }
    list('Opportunity windows and contributor handovers',opportunities,(row,w,i)=>{
      el(row,'b','Pass '+(i+1)+' · ');span(row,w);
      for(const a of w.contributors){
        const line=el(row,'div',a.name+' · '+a.satId+' · ');
        span(line,a);
      }
    });
    if(result.delivery)list('Images and station transfers',images,(row,r)=>{
      el(row,'b',r.id+' · '+r.assetId+' · '+r.satId+' · Pass '+(r.opportunity??'—')+' · '+(r.reason??'Delivered'),r.reason?'loss':'ok');
      if(r.source)el(row,'div','Source · '+r.source.name+' · vote '+r.source.vote);
      const timing=el(row,'div',r.start==null?'Feasible starts ':'Exposure ');
      span(timing,r.start==null?{start:r.release,end:r.latest}:r);
      if(r.deadline!=null){el(timing,'small',' · Due ');seekAt(timing,r.deadline);}
      if(r.arrival!=null){el(timing,'small',' · Arrived ');seekAt(timing,r.arrival);}
      el(row,'div',r.transferredBytes.toLocaleString()+' / '+r.bytes.toLocaleString()+' bytes from '+r.transfers.length+
        (r.transfers.length===1?' transfer':' transfers')+(r.locations.length>1?' · Shared frame across '+r.locations.length+' locations':''));
      for(const t of r.transfers){
        const line=el(row,'div',t.stationName+' · '+t.bytes.toLocaleString()+' bytes · ');
        span(line,t);
        if(t.contact){el(line,'small',' · Contact ');span(line,t.contact);}
      }
    });
    list('Individual assets before voting',chain.assets,(row,a)=>{
      el(row,'b',a.name+' · '+a.satId+' · vote '+a.vote);
      if(a.durationMs.geometric!=null)el(row,'div',[
        ['Geometry',a.durationMs.geometric],['After pointing',a.durationMs.pointing],
        ['After ground light',a.durationMs.daylight],['Eligible',a.durationMs.eligible]
      ].filter(([,ms])=>ms!=null).map(([name,ms])=>name+' '+formatValue(ms/1000,'s')).join(' → '));
      for(const [title,spans] of [['Geometry',a.geometric],['Available',a.available],['Pointing',a.pointing],
        ['After ground light',a.daylight],['Eligible',a.eligible]]){
        if(!spans)continue;
        const section=el(row,'details');
        el(section,'summary',title+' · '+spans.length);
        section.ontoggle=()=>{
          if(section.open&&section.children.length===1)for(const w of spans)span(el(section,'div'),w);
        };
      }
    },!opportunities.length);
  }
  function find(step,query=''){
    const from=sites.indexOf(site);
    for(let i=1;i<=sites.length;i++){
      const candidate=sites[(from+step*i+2*sites.length)%sites.length];
      if(!query||candidate.label.toLowerCase().includes(query)){
        maps[0].inspect(candidate);
        return;
      }
    }
    field.setCustomValidity('No match in this population.');field.reportValidity();
  }
  field.oninput=()=>field.setCustomValidity('');
  const search=()=>find(1,field.value.trim().toLowerCase());
  field.onkeydown=e=>{if(e.key==='Enter')search();};
  btn(pick,'Find',search);
  btn(pick,'Previous',()=>find(-1));btn(pick,'Next',()=>find(1));
  btn(head,'Fit maps',()=>{for(const map of maps)map.reset();});
  function stageRows(){
    const rows=[['location','latitude_deg','longitude_deg','area_km2',...stages.map(s=>s.key),'coverage_basis']];
    for(const s of sites){
      const flags=stageValues(s,result.settings);
      rows.push([s.label,s.latitude,s.longitude,s.areaKm2,...stages.map(stage=>flags[stage.key]),rule]);
    }
    return rows;
  }
  const captured=()=>run?{...run,state:state?.()??'frozen'}:{state:'unavailable',revision:'unknown'};
  btn(head,'Export…',()=>openExport({title:output.name+' · Coverage stages',filename:output.id+'-stages',
    rows:stageRows(),metadata:{run:captured(),basis,stages,rule}}));
  btn(head,'Stages CSV',()=>download(csvTable(stageRows()),output.id+'-stages-'+captured().revision+'.csv','text/csv'))
    .title='Plain values. Use Export… to include the run inputs and coverage basis.';
  btn(head,'Cell JSON',()=>download(JSON.stringify({run:captured(),basis,stages,
    timeUnit:'UTC milliseconds',cell:chain},null,2),output.id+'-cell-'+captured().revision+'.json','application/json'));
  btn(head,'Close',()=>dialog.close());
  dialog.onclose=()=>{maps.forEach(map=>map.destroy());dialog.remove();};
  dialog.showModal();
  for(const s of stages){
    if(!result.delivery&&['collected','delivered'].includes(s.key))continue;
    const card=el(pane,'section'),title=el(card,'div',s.title);
    title.title=rule;
    el(card,'b',s.pct==null?'Unavailable':formatValue(s.pct,'%')+' · '+s.count+' / '+basis.count+
      (s.knownPct<99.99999?' · '+formatValue(s.knownPct,'%')+' known':''));
    const canvas=el(card,'canvas');
    canvas.setAttribute('aria-description',s.title+' · '+rule);
    const map=createRegionMap(canvas,show,{},pose=>{for(const other of maps)if(other!==map)other.setCamera(pose);});
    const figure={requirement:true,figure:{relation:'gte',threshold:1},valueAt:site=>{
      const value=stageValues(site,result.settings)[s.key];return value==null?null:Number(value);
    }};
    const scale=regionScale('stage',sites,figure);
    scale.title='Event';
    scale.label=(n,detail)=>Number.isFinite(n)?(detail?s.title+' · ':'')+(n?'Yes':'No'):'No data';
    map.draw({cells:result.cells,targets:result.cells.length?[]:result.targets,
      polygon:result.settings.grid?.polygon,metric:'stage',figure},scale);
    if(stageLayer)btn(card,'Show on Earth',()=>{
      dialog.close();
      stageLayer(s.key,{samples:sites,scale,read:figure.valueAt,points:!result.cells.length,
        step:result.settings.grid?.spacing,title:output.name+' · '+s.title,
        description:'At least one event during the analysis interval',
        time:()=>iso(result.start)+' – '+iso(result.end)});
    },'ef-stage');
    maps.push(map);
  }
  show(sites.includes(selected)||result.targets.includes(selected)?selected:
    sites.find(s=>s.delivery?.deliveredPct)||sites.find(s=>s.contactMs)||sites[0]);
}
