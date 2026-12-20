import {stageNames} from './delivery-coverage.mjs';
import {csvTable} from './figures.mjs';
import {basisText,coverageBasis,coverageLoss} from './coverage-stages.mjs';
import {comparePolicies} from './delivery-planning-view.mjs';
import {openExport} from './studio-export.mjs';

const iso=t=>t==null?'':new Date(t).toISOString();
const fmt=t=>iso(t).slice(5,-1).replace('T',' ');
const latency=r=>r.arrival==null?'':(r.arrival-r.end)/1000;

function deliveryRows(result,indices){
  const {delivery:{observations},settings:{deliveryTerminals}}=result;
  const sites=[...result.targets,...result.cells];
  const data=[['image_id','spacecraft_id','instrument_id','locations','earliest_utc','last_start_utc','exposure_start_utc','exposure_end_utc',
    'deadline_utc','bytes','stored_bytes','energy_Wh','first_transfer_utc','arrival_utc','latency_s','received_bytes','loss',
    'transfer','station_id','station','transfer_start_utc','transfer_end_utc','segment_bytes','Mbps','remaining_Wh','signal_delay_ms']];
  for(const i of indices){
    const r=observations[i];
    const info=[r.id,r.satId,r.assetId,r.locations.map(j=>sites[j].label).join(' | '),iso(r.release),iso(r.latest),
      iso(r.start),iso(r.end),iso(r.deadline),r.bytes,r.storedBytes??'',r.chargeWh??'',iso(r.firstTransfer),iso(r.arrival),
      latency(r),r.received,r.reason??''];
    if(!r.transfers.length)data.push([...info,...Array(9).fill('')]);
    r.transfers.forEach((t,j)=>data.push([...info,j+1,t.station,deliveryTerminals.find(p=>p.id===t.station).label,
      iso(t.start),iso(t.end),t.bytes,t.rateMbps,t.chargeWh,t.delayMs??0]));
  }
  const basis=basisText(coverageBasis(result))+' Stages count each location once. Delivery requires complete receipt by deadline.';
  data[0].push('coverage_basis');
  for(let i=1;i<data.length;i++)data[i].push(basis);
  return data;
}
export const deliveryCsv=(result,indices)=>csvTable(deliveryRows(result,indices));

export function deliveryPanel({result,top,body,el,btn,seek,output,download,run,state}){
  btn(top,'Compare policies',()=>comparePolicies({result,top,el,btn,seek,output,download,run,state}));
  const {observations,stats}=result.delivery;
  const {deliveryTerminals,delivery,sensor}=result.settings;
  const strip=el(top.parentElement,'div','','st-delivery');
  const grid=result.settings.grid;
  const population=coverageBasis(result),description=basisText(population);
  const basis=(grid?grid.spacing+'° grid · '+population.timing:'Named locations')+' · ≥1 event';
  const hint=el(strip,'span',basis);
  hint.title=description+' Grid spacing changes the collection schedule. Coarse time samples may miss short exposures.';
  body.before(strip);
  const labels={geometricPct:'Voted geometry',visiblePct:'Qualified opportunity',deliveredPct:'Delivered on time'};
  for(const [key,stage] of Object.entries(stageNames)){
    const name=labels[key]??stage;
    const cell=el(strip,'div');
    el(cell,'span',name);el(cell,'strong',stats[key].toFixed(2)+'%');
    cell.title=description+' '+name+' at least once. Geometry includes the simultaneous vote.';
  }
  const dialog=el(top.parentElement,'dialog','','st-ledger');
  dialog.setAttribute('aria-label','Image ledger');
  const header=el(dialog,'div','','st-row');
  const title=el(header,'strong','Image ledger');
  const filter=el(header,'select');
  filter.setAttribute('aria-label','Image status');
  for(const name of ['All opportunities','Delivered','Not collected','Incomplete'])filter.add(new Option(name,name));
  const all=observations.map((_,i)=>i);
  let subset=all,shown=all,page=0;
  const captured=()=>run?{...run,state:state?.()??'frozen'}:{state:'unavailable',revision:'unknown'};
  btn(header,'Export…',()=>openExport({title:output.name+' · '+title.textContent,filename:output.id+'-images',
    rows:deliveryRows(result,shown),metadata:{run:captured(),basis:coverageBasis(result),
      selection:{scope:title.textContent,status:filter.value,images:shown.length}}}));
  btn(header,'CSV',()=>download(deliveryCsv(result,shown),output.id+'-images-'+captured().revision+'.csv','text/csv'))
    .title='Plain values. Use Export… to include the run inputs and image selection.';
  const close=btn(header,'Close',()=>dialog.close());
  const subtitle=el(dialog,'p');
  const host=el(dialog,'div','','st-plot-body');
  const nav=el(dialog,'div','','st-row'),range=el(nav,'span');
  const prev=btn(nav,'Previous',()=>{page--;draw();});
  const next=btn(nav,'Next',()=>{page++;draw();});
  const station=id=>deliveryTerminals.find(t=>t.id===id)?.label??id;
  function instant(cell,t){
    if(t==null)return el(cell,'span','—');
    const b=btn(cell,fmt(t),()=>{dialog.close();seek(t);});
    b.title='Seek to '+iso(t);
    return b;
  }
  function draw(){
    host.replaceChildren();
    const table=el(host,'table'),head=el(el(table,'thead'),'tr');
    for(const col of ['Image','Locations','Collection UTC','First transfer UTC','Received · MB','Arrival UTC','Latency · s','Result'])el(head,'th',col);
    const body=el(table,'tbody');
    const start=page*50;
    for(const i of shown.slice(start,start+50)){
      const r=observations[i],row=el(body,'tr');
      const sat=result.satellites.find(s=>s.id===r.satId)?.name??r.satId;
      const expand=btn(el(row,'td'),'＋ '+r.id+' · '+sat,()=>{detail.hidden=!detail.hidden;expand.setAttribute('aria-expanded',String(!detail.hidden));});
      expand.setAttribute('aria-expanded','false');
      el(row,'td',String(r.locations.length));
      instant(el(row,'td'),r.start);instant(el(row,'td'),r.firstTransfer);
      el(row,'td',String(r.received/1e6)+' / '+r.bytes/1e6);
      instant(el(row,'td'),r.arrival);el(row,'td',String(latency(r)||'—'));
      el(row,'td',r.reason??'Delivered',r.reason?'loss':'ok');
      const detail=el(body,'tr');detail.hidden=true;
      const text=el(detail,'td');text.colSpan=8;
      const name=sensor?.members?.find(m=>m.id===r.assetId)?.name??sensor?.name??sat;
      const line=el(text,'div',name+' · Feasible starts ');
      instant(line,r.release);el(line,'span',' to ');instant(line,r.latest);
      if(r.start!=null){
        el(line,'span',' · Deadline ');instant(line,r.deadline);
        el(line,'span',' · '+r.storedBytes/1e6+' MB stored · '+r.chargeWh.toFixed(3)+' Wh');
      }
      for(const t of r.transfers){
        const log=el(text,'div',station(t.station)+' · ');
        instant(log,t.start);el(log,'span',' to ');instant(log,t.end);
        el(log,'span',' · '+t.bytes.toLocaleString()+' bytes · '+t.rateMbps+' Mbit/s · '+t.chargeWh.toFixed(3)+' Wh'+
          (t.delayMs?' · '+t.delayMs+' ms light time':''));
      }
      const places=r.locations.map(j=>(result.targets[j]??result.cells[j-result.targets.length]).label);
      el(text,'div',places.join('  ·  '),'st-places');
    }
    if(!shown.length)el(host,'p','No opportunities match this selection.');
    range.textContent=shown.length?(start+1)+'–'+Math.min(shown.length,start+50)+' of '+shown.length:'0 images';
    prev.disabled=!page;next.disabled=start+50>=shown.length;host.scrollTop=0;
  }
  filter.onchange=()=>{
    shown=subset.filter(i=>{
      const r=observations[i];
      return [true,r.arrival!=null,r.start==null,r.start!=null&&r.arrival==null][filter.selectedIndex];
    });
    page=0;draw();
  };
  function show(site){
    subset=site?.delivery.indices??all;
    title.textContent=site?'Images · '+site.label:'Image ledger';
    subtitle.textContent=basis+'  /  '+(site?coverageLoss(site,result.settings)??'Delivered':stats.images+' collected · '+stats.delivered+' delivered · '+(stats.bytes/1e6)+' MB received')+
      '  /  '+delivery.deadlineS+' s deadline  /  Select an image to inspect transfers or a time to seek.';
    filter.selectedIndex=0;filter.onchange();
    dialog.showModal();close.focus();
  }
  btn(strip,'Images · '+observations.length,()=>show());
  return {strip,show};
}
