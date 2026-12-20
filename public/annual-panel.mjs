import {budgetWorker} from './compute-settings.mjs';
import {archiveColumns,comparisonColumns,defaultBudgets,loadAnnual,sourceChecks,sensitivityColumns} from './annual-checks.mjs';
import {openExport} from './studio-export.mjs';
import {download} from './studio-plot.mjs';

const fmt=v=>v==null?'—':Number.isFinite(v)?String(+v.toPrecision(5)):v;
export async function annualPanel(ctx){
  const w=ctx.windowFor('annual-controls','Annual orbit controls','wide');
  const {el,input,select,btn}=ctx;
  const note=text=>el(w.body,'p',text,'sd-source');
  const intro=note('Loading the independent Orekit states…');
  let bundle;
  try{bundle=await loadAnnual();}catch(e){intro.textContent=e.message;return;}
  if(!w.body.isConnected)return;
  intro.textContent='Replay one synthetic 550 km, 52° orbit in a browser worker. The reference uses Orekit 13.1.9 with nominal weather and Earth orientation. Your scenario stays separate. Agreement here does not predict flight accuracy.';
  const id=select(w.body,'Reference and force model','control',Object.fromEntries(bundle.controls.map(s=>[s.id,s.name])),'daily');
  const scope=note('');
  const ignitionRow=el(w.body,'label','','vd-check');
  const ignition=el(ignitionRow,'input');ignition.type='checkbox';ignition.name='exactIgnition';
  el(ignitionRow,'span','Integrate exactly to ignition · off reproduces archived burn starts');
  const row=()=>el(w.body,'div','','sd-pair');
  const period=row();
  const horizon=select(period,'Through day','horizon',{},'7');
  const step=input(period,'Maximum step (s)','step',90,'number',{min:30,max:240});
  const precision=row();
  const rtol=input(precision,'Relative tolerance','tolerance',1e-10,'number',{min:1e-12,max:1e-7});
  const refLabel=el(precision,'label','','vd-check');
  const refine=el(refLabel,'input');refine.type='checkbox';refine.name='refine';
  el(refLabel,'span','Also solve at 30 s and 1e−12');
  const checks=row();
  const distance=input(checks,'Position budget (m)','positionM',defaultBudgets.positionM,'number');
  const delay=input(checks,'Crossing budget (ms)','crossingMs',defaultBudgets.crossingMs,'number');
  const study=row();
  const source=select(study,'Optional sensitivity run','source',{none:'No input change',
    ...Object.fromEntries(Object.entries(sourceChecks).map(([key,[name]])=>[key,name]))},'none');
  const delta=input(study,'Change from nominal','delta',1,'number');
  delta.parentElement.hidden=true;
  const actions=el(w.body,'div','','sd-actions');
  const run=btn(actions,'Run control',start,'primary');
  const stop=btn(actions,'Stop',()=>clear('Stopped. No partial results retained.'));
  const status=note('');status.setAttribute('role','status');
  const out=el(w.body,'div','','sd-summary');
  const fields=[id,horizon,step,rtol,refine,distance,delay,source,delta,ignition];
  let worker;
  const busy=on=>{
    for(const n of [...fields,run])n.disabled=on;
    delta.disabled=on||source.value==='none';
    stop.hidden=!on;
  };
  const halt=()=>{worker?.terminate();worker=null;busy(false);};
  w.dispose=halt;
  function clear(message=''){
    halt();out.replaceChildren();status.textContent=message;
  }
  function configure(){
    const spec=bundle.controls.find(s=>s.id===id.value);
    ignitionRow.hidden=spec.mode!=='trim';
    ignition.checked=spec.mode==='trim'&&!!spec.reference.dailySplit;
    source.querySelector('[value=crPct]').disabled=spec.mode.endsWith('without-srp');
    source.querySelector('[value=densityPct]').disabled=spec.mode.startsWith('central');
    if(source.selectedOptions[0].disabled)source.value='none';
    const days=spec.reference.rows.map(r=>r.day).filter(d=>d>0);
    const day=+horizon.value;
    horizon.replaceChildren(...days.map(d=>new Option(String(d),d)));
    horizon.value=days.includes(day)?day:7;
    const other=bundle.controls.find(r=>r.id===spec.alternate);
    scope.textContent=spec.scope+(other?' Compare with '+other.name+' through day '+Math.min(days.at(-1),other.reference.rows.at(-1).day)+'.':' No second reference at a different step size.');
  }
  const estimate=()=>'One worker · '+horizon.value+' days × '+(1+Number(refine.checked)+Number(source.value!=='none'))+' runs. Long arcs can take several minutes. Closing this window stops the run.';
  for(const field of fields)field.oninput=()=>{
    if(field===id)configure();
    if(field===source&&source.value!=='none')delta.value=sourceChecks[source.value][1];
    delta.parentElement.hidden=source.value==='none';
    clear(estimate());
  };
  configure();clear(estimate());
  function start(){
    for(const field of fields)if(!field.reportValidity())return;
    clear('Waiting for a browser worker…');
    const options={id:id.value,day:+horizon.value,refine:refine.checked,maxStepSeconds:+step.value,
      exactIgnition:!ignitionRow.hidden&&ignition.checked,
      source:source.value==='none'?null:{key:source.value,delta:+delta.value},
      rtol:+rtol.value,positionM:+distance.value,crossingMs:+delay.value};
    try{
      const job=worker=budgetWorker(new URL('./annual-worker.mjs',import.meta.url),'Annual orbit control',{workerMiB:112});
      const started=performance.now();
      busy(true);
      job.onerror=e=>{
        e.preventDefault();
        if(worker===job)clear(e.message||'The annual worker could not start.');
      };
      job.onmessage=({data})=>{
        if(worker!==job)return;
        if(data.error)return clear(data.error);
        if('progress' in data){
          status.textContent=(data.perturbing?'Sensitivity':data.refining?'Refining':'Propagating')+' · day '+data.day+' of '+options.day+' · '+Math.floor(data.progress*100)+'%';
          return;
        }
        halt();
        display(data.result,(performance.now()-started)/1000);
      };
      job.postMessage(options);
    }catch(e){clear(e.message);}
  }
  function display(result,elapsed){
    const {rows,...metadata}=result;
    const last=rows.at(-1);
    status.textContent='Day '+last.day+' · '+fmt(last.positionM)+' m · '+fmt(last.crossingMs)+' ms · '+last.status+' · '+elapsed.toFixed(2)+' s elapsed';
    const bar=el(out,'div','','sd-actions'),name='orbit-'+result.id+'-'+result.day+'d';
    const columns={...comparisonColumns,...(result.archive&&archiveColumns),...(result.source&&sensitivityColumns)};
    const keys=Object.keys(columns);
    const data=[Object.values(columns),...rows.map(r=>keys.map(k=>r[k]))];
    btn(bar,'Export table…',()=>openExport({title:result.name,filename:name,rows:data,metadata}));
    btn(bar,'Save JSON',()=>download(JSON.stringify(result,null,2),name+'-'+result.run.revision+'.json','application/json'));
    const tabs={
      Residuals:['day','status','positionM','crossingMs','radialM','transverseM','normalM'],
      Convergence:['day','positionM','referenceChangeM','browserChangeM','interpolationM'],
      Diagnostics:['day','velocityMps','itrfM','frameOnlyM','ut1SensitivityM','massErrorKg']
    };
    if(result.archive){
      tabs['Reference history']=['day','positionM','archivePositionM','referenceShiftM','crossingMs','archiveCrossingMs'];
      el(out,'p','Same browser orbit, historical reference · '+fmt(last.archivePositionM)+' m at day '+last.day+
        '. The change in reference position is '+fmt(last.referenceShiftM)+' m. See Reference history for all dates.','sd-source');
    }
    if(result.source){
      tabs.Sensitivity=['day',...Object.keys(sensitivityColumns)];
      el(out,'p',result.source.label+' change of '+result.source.delta+' shifts the final position by '+fmt(last.sourceM)+' m relative to the nominal browser run. The Orekit comparison always uses nominal inputs.');
    }
    const controls=Object.keys(tabs).map(key=>btn(bar,key,()=>show(key)));
    const scroller=el(out,'div','','sd-access-list');
    const table=el(scroller,'table','','sd-wide-table');
    table.setAttribute('aria-label','Residuals versus Orekit');
    function show(key){
      for(const b of controls)b.setAttribute('aria-pressed',String(b.textContent===key));
      table.replaceChildren();
      const head=el(el(table,'thead'),'tr');
      for(const k of tabs[key])el(head,'th',columns[k]);
      const body=el(table,'tbody');
      for(const row of rows){
        const tr=el(body,'tr');
        for(const k of tabs[key]){
          const v=row[k];
          el(tr,'td',fmt(v)).title=v==null?'No comparison':String(v);
        }
      }
      scroller.scrollLeft=0;
    }
    show('Residuals');
    el(out,'p','Signed radial, transverse and normal errors use browser minus Orekit in TEME. A positive crossing delay means the browser reaches the plane later. The plane is normal to the reference velocity. Day zero has no timing test.');
    el(out,'p','Frame only holds the reference position fixed. The UT1 column shows the additional effect of +0.1 s. Step changes compare endpoints from the same solver. Changes above 10% of the position budget are flagged. A dash means no measurement.');
    el(out,'p',result.dailySplit?
      'The atmosphere model changes at UTC midnight even with constant weather. Reference history compares against the old unsplit integration. These are synthetic checkpoints. Save JSON for both reference hashes.':
      result.forces.drag?'This diagnostic reference can step across daily drag changes. Use the controls with daily drag resolution for the annual comparison.':
      'Drag is off in this diagnostic. Use the daily drag controls for the full force model.');
  }
}
