import {budgetWorker} from './compute-settings.mjs';
import {deliveryProblem} from './delivery-planning.mjs';
import {dispatchPolicies} from './dispatch-order.mjs';
import {basisText} from './coverage-stages.mjs';
import {csvTable,formatValue} from './figures.mjs';
import {studyRun} from './run-manifest.mjs';
import {openExport} from './studio-export.mjs';
const iso=t=>t==null?'':new Date(t).toISOString();
const fmt=n=>Number.isFinite(n)?formatValue(n):'—';

export function launchPlanning(type,input,options,{signal,onProgress}={}){
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const worker=budgetWorker(new URL('./planning-worker.mjs',import.meta.url),
      type==='resource'?'Resource scheduling':'Compare delivery policies',{workerMiB:96});
    function finish(value,error){
      signal?.removeEventListener('abort',abort);
      worker.terminate();
      if(error)reject(error);else resolve(value);
    }
    const abort=()=>finish(null,signal.reason);
    signal?.addEventListener('abort',abort,{once:true});
    worker.onerror=e=>finish(null,Error(e.message||'Could not load the planning worker.'));
    worker.onmessage=({data})=>{
      if('progress' in data){onProgress?.(data);return;}
      finish(data.result,data.error&&Error(data.error));
    };
    try{worker.postMessage({type,input,options});}catch(e){finish(null,e);}
  });
}
function ledgerRows(report){
  const rows=[['policy','image','spacecraft','priority','status','reason','competing_images','release_utc','latest_start_utc',
    'exposure_utc','deadline_utc','receipt_utc','bytes','received_bytes','free_at_capture_bytes','charge_after_Wh',
    'delivered_priority','upper_priority','upper_count','delivered_pct','coverage_basis']];
  const basis=basisText(report.basis);
  for(const p of report.runs)for(const t of p.tasks)rows.push([p.policy,t.id,t.satId,t.priority,t.status,t.reason,
    t.conflicts.map(c=>c.station+' / '+c.id).join(' | '),iso(t.release),iso(t.latest),iso(t.start),iso(t.deadline),
    iso(t.arrival),t.bytes,t.received,t.freeBytesAtCapture,t.chargeAfterWh,p.value,report.bounds.upperValue,
    report.bounds.upperCount,p.deliveredPct,basis]);
  return rows;
}
export function comparePolicies({result,top,el,btn,output,download,seek,run,state}){
  const input=deliveryProblem(result);
  const dialog=el(top.parentElement,'dialog','','st-ledger st-planning');
  dialog.setAttribute('aria-label','Compare delivery policies');
  const header=el(dialog,'div','','st-row');
  el(header,'strong','Scheduling alternatives · '+output.name);
  const priorities=new Map(input.delivery.priorities?.map(r=>[r.satId,r.priority]));
  const actions=el(dialog,'div','','st-row');
  const owner=el(actions,'select');owner.setAttribute('aria-label','Spacecraft priority');
  const labels=new Map(result.satellites.map(s=>[s.id,s.name]));
  const stations=new Map(result.settings.deliveryTerminals.map(t=>[t.id,t.label]));
  for(const id of new Set(input.requests.map(r=>r.satId)))owner.add(new Option(labels.get(id)??id,id));
  const priority=el(el(actions,'label','Image priority '),'input');
  Object.assign(priority,{type:'number',min:0,step:'any'});
  owner.onchange=()=>priority.value=priorities.get(owner.value)??1;
  owner.onchange();
  const note=el(dialog,'p');
  const body=el(dialog,'div','','st-plot-body');
  let pending,report,comparison;
  const filename=()=>output.id+'-policies-'+comparison.revision;
  const json=btn(header,'Save comparison',()=>{
    const status=state?.()??'frozen';
    download(JSON.stringify({run:{...comparison,state:status},parentRun:run&&{...run,state:status},
      requests:input.requests,contacts:input.contacts,weights:Array.from(input.weights),...report},null,2),filename()+'.json','application/json');
  });
  const exporter=btn(header,'Export…',()=>{
    const status=state?.()??'frozen';
    openExport({title:output.name+' · Scheduling alternatives',filename:output.id+'-policies',rows:ledgerRows(report),
      metadata:{run:{...comparison,state:status},parentRun:run&&{...run,state:status},basis:report.basis,bounds:report.bounds}});
  });
  const table=btn(header,'Ledger CSV',()=>download(csvTable(ledgerRows(report)),filename()+'.csv','text/csv'));
  table.title='Plain values. Use Export… to include the comparison and its parent run.';
  btn(header,'Close',()=>dialog.close());
  const rerun=btn(actions,'Compare',()=>calculate(false));
  const exact=btn(actions,'Run exact reference',()=>calculate(true));
  const stop=btn(actions,'Stop',()=>pending?.abort());
  dialog.onclose=()=>{pending?.abort();dialog.remove();};
  const list=()=>Array.from(priorities,([satId,priority])=>({satId,priority}));
  function sync(){
    priority.disabled=owner.disabled=!!pending||!owner.length;
    rerun.disabled=!!pending;stop.hidden=!pending;
    exact.hidden=!!pending||!report||!!report.reference.reason||!report.reference.eligible;
    json.disabled=table.disabled=exporter.disabled=!report;
  }
  priority.oninput=()=>{
    priorities.set(owner.value,priority.valueAsNumber);
    body.replaceChildren();report=null;sync();
    note.textContent='Priorities changed. Compare to replay these imaging and terminal windows.';
  };
  async function calculate(exact){
    if([...priorities.values()].some(v=>!Number.isFinite(v)||v<0)){
      note.textContent='Use nonnegative priority values.';return;
    }
    pending=new AbortController();sync();
    note.textContent='Scheduling '+input.requests.length+' candidate images over '+input.contacts.length+' radio windows…';
    try{
      const options={exact,priorities:list()};
      const source=run?{parentRevision:run.revision}:{...input,weights:Array.from(input.weights)};
      const captured=studyRun({name:run?.scenario,epoch:run?.epoch,start:input.start,end:input.end},
        'delivery-comparison','@delivery:'+output.id,{...source,delivery:input.delivery,...options},
        (run?.dependencies??[]).map(d=>d.id),{policies:Object.keys(dispatchPolicies),...options});
      report=await launchPlanning('delivery',input,options,{
        signal:pending.signal,onProgress:r=>note.textContent=r.message});
      comparison=captured;
      note.textContent='Same opportunities and contacts for all policies. Priority defaults to 1 per complete image. Changes here are temporary. Save a policy and priorities in the coverage definition.';
      paint();
    }catch(e){note.textContent=e.name==='AbortError'?'Comparison stopped.':e.message;}
    finally{pending=null;sync();}
  }
  function paint(){
    body.replaceChildren();
    const {reference,bounds}=report;
    const summary=el(body,'table'),headers=el(el(summary,'thead'),'tr');
    for(const s of ['Inspect policy','Exposed','Delivered','Delivered share','Priority earned','To upper bound','Received MB'])el(headers,'th',s);
    const choices=el(summary,'tbody');
    el(body,'p','Optimistic limits · '+bounds.upperCount+' images · '+fmt(bounds.upperValue)+' priority. Each receiver gets its highest rate throughout the union of its usable windows. This relaxation ignores energy, pointing and image timing.');
    const ref=reference.optimum;
    el(body,'p',reference.reason??(reference.scope+' · '+reference.cases+' subsets. '+(ref?
      'Exact optimum '+fmt(ref.value)+' priority · '+ref.delivered+' delivered · Images '+(ref.ids.join(', ')||'none'):
      'Enumeration time grows exponentially. Use Stop to interrupt.')),'st-policy-reference');
    const detail=el(body,'section');
    function show(p){
      detail.replaceChildren();
      for(const row of choices.rows)row.setAttribute('aria-current',String(row.dataset.policy===p.policy));
      const title=el(detail,'p',dispatchPolicies[p.policy]+' · Terminal free time after reservations, unusable contacts and bookings','ok');
      title.title=basisText(report.basis);
      for(const t of p.terminals)el(detail,'p',(stations.get(t.station)??t.station)+' · '+fmt(t.idleMs/1000)+' / '+fmt(t.availableMs/1000)+' s free · '+fmt(t.receivedBytes/1e6)+' MB received');
      const fleet=el(detail,'details','','st-stage-description');
      el(fleet,'summary','Recorder and battery margins · '+p.fleet.length+' vehicles');
      for(const t of p.fleet)el(fleet,'p',(labels.get(t.satId)??t.satId)+' · '+fmt(t.minFreeBytes/1e6)+' MB minimum free · '+fmt(t.finalWh)+' Wh final · '+fmt(t.reserveWh)+' Wh reserve');
      const controls=el(detail,'div','','st-row');
      const filter=el(controls,'select');filter.setAttribute('aria-label','Decision filter');
      filter.add(new Option('All images','all'));filter.add(new Option('Incomplete or skipped','lost'));
      let page=0;
      const prev=btn(controls,'Previous',()=>{page--;draw();}),next=btn(controls,'Next',()=>{page++;draw();});
      const range=el(controls,'span');
      const rows=el(detail,'table'),head=el(el(rows,'thead'),'tr');
      for(const s of ['Image','Spacecraft','Priority','Decision','Received / MB','Free MB at exposure','After Wh','Reason or station conflicts'])el(head,'th',s);
      const records=el(rows,'tbody');
      filter.onchange=()=>{page=0;draw();};
      function draw(){
        records.replaceChildren();
        const data=filter.value==='all'?p.tasks:p.tasks.filter(r=>r.arrival==null);
        prev.disabled=!page;next.disabled=(page+1)*50>=data.length;
        range.textContent=data.length?(page*50+1)+'–'+Math.min(data.length,(page+1)*50)+' of '+data.length:'No images';
        for(const r of data.slice(page*50,(page+1)*50)){
          const row=el(records,'tr');
          const b=btn(el(row,'td'),String(r.id),()=>{dialog.close();seek(r.start??r.release);});
          b.title='Seek to '+iso(r.start??r.release);
          el(row,'td',labels.get(r.satId)??r.satId);el(row,'td',fmt(r.priority));
          el(row,'td',r.status,r.reason?'loss':'ok');
          el(row,'td',fmt(r.received/1e6)+' / '+fmt(r.bytes/1e6));
          el(row,'td',r.freeBytesAtCapture==null?'—':fmt(r.freeBytesAtCapture/1e6));
          el(row,'td',fmt(r.chargeAfterWh));
          el(row,'td',[r.reason,...r.conflicts.map(c=>(stations.get(c.station)??c.station)+' → image '+c.id)].filter(Boolean).join(' · '));
        }
      }
      draw();
    }
    for(const p of report.runs){
      const row=el(choices,'tr');row.dataset.policy=p.policy;
      btn(el(row,'td'),dispatchPolicies[p.policy],()=>show(p));
      for(const n of [p.images,p.delivered,formatValue(p.deliveredPct,'%'),fmt(p.value),fmt(bounds.upperValue-p.value),fmt(p.received/1e6)])el(row,'td',n);
    }
    show(report.runs.find(r=>r.policy===(input.delivery.policy??'deadline')));
  }
  dialog.showModal();
  calculate(false);
}
