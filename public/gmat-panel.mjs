import {budgetWorker} from './compute-settings.mjs';
import {openExport} from './studio-export.mjs';
import {download} from './studio-plot.mjs';
const format=x=>x==null?'—':typeof x==='number'?String(+x.toPrecision(5)):x;
export async function openGmat(ctx){
  const w=ctx.windowFor('gmat','GMAT and Orekit checks','wide');
  const {el,input,btn}=ctx;
  const note=t=>el(w.body,'p',t,'sd-source');
  const intro=note('Reading reference policy…');
  let policy;
  try{
    const r=await fetch(new URL('gmat-policy.json',import.meta.url),{cache:'no-cache'});
    if(!r.ok)throw Error('Cannot load the GMAT reference policy.');
    policy=await r.json();
  }catch(e){intro.textContent=e.message;return;}
  if(!w.body.isConnected)return;
  intro.textContent=policy.fixture+' · Six Earth and lunar orbits, six clock epochs and twelve frame samples. These fixed cases run separately from your project.';
  const settings=el(w.body,'details');
  el(settings,'summary','Edit tolerances');
  const pair=()=>el(settings,'div','','sd-pair');
  const fields=[];
  function number(row,label,key,frame=false){
    const value=(frame?policy.orekitFrameLimits:policy.limits)[key];
    const f=input(row,label,(frame?'frame-':'')+key,value,'number',{step:'any',min:0});
    f.required=true;
    fields.push({key,frame,f});return f;
  }
  const pos=pair(),time=pair(),frame=pair();
  number(pos,'Matched GM position (m)','positionM');number(pos,'Matched GM velocity (m/s)','velocityMps');
  number(time,'Time offset (s)','offsetS');
  number(frame,'Orekit direction (mas)','rotationMas',true);number(frame,'Orekit velocity (m/s)','velocityMps',true);
  const bar=el(w.body,'div','','sd-actions');
  const run=btn(bar,'Run checks',start,'primary');
  const stop=btn(bar,'Stop',()=>reset('Stopped. No partial results retained.'));
  const status=note('');status.setAttribute('role','status');
  const out=el(w.body,'div','','sd-summary');
  let worker;
  const busy=on=>{for(const {f} of fields)f.disabled=on;run.disabled=on;stop.hidden=!on;};
  function halt(){worker?.terminate();worker=null;busy(false);}
  function reset(s){halt();out.replaceChildren();status.textContent=s;}
  w.dispose=halt;
  for(const {f} of fields)f.oninput=()=>reset('Tolerances changed. Run again to update results.');
  reset('Uses one local worker. Frame budgets use Orekit with matched Earth orientation.');
  function start(){
    const limits={},frameLimits={};
    for(const {key,frame,f} of fields){
      if(!f.reportValidity())return;
      (frame?frameLimits:limits)[key]=f.valueAsNumber;
    }
    reset('Checking reference files and replaying states…');
    try{
      const job=worker=budgetWorker(new URL('./gmat-worker.mjs',import.meta.url),'GMAT and Orekit checks',{workerMiB:64});
      busy(true);
      job.onerror=e=>{e.preventDefault();if(job===worker)reset(e.message||'Worker failed.');};
      job.onmessage=({data})=>{
        if(job!==worker)return;
        if(data.error)return reset(data.error);
        halt();show(data.result);
      };
      job.postMessage({policy,limits,frameLimits});
    }catch(e){reset(e.message);}
  }
  function show(result){
    const {rows,...metadata}=result;
    status.textContent=(result.gates-result.failures)+' / '+result.gates+' within tolerance · '+result.failures+' over budget · '+(rows.length-result.gates)+' diagnostic values';
    const actions=el(out,'div','','sd-actions');
    btn(actions,'Export table…',()=>openExport({title:policy.fixture,filename:'gmat-checks',metadata,rows:[
      ['Model','Case','Start UTC','Elapsed s','Metric','Unit','Signed X or value','Signed Y','Signed Z','Magnitude','Budget','Result'],
      ...rows.map(r=>[r.model,r.index,new Date(r.t).toISOString(),r.dt,r.metric,r.unit,r.delta[0],r.delta[1]??'',r.delta[2]??'',r.error,r.limit??'',r.pass==null?'Diagnostic':r.pass?'Within':'Over budget'])]}));
    btn(actions,'Save JSON',()=>download(JSON.stringify(result,null,2),'gmat-validation-'+result.run.revision+'.json','application/json'));
    const toggle=btn(actions,'Show diagnostics',()=>render(!diagnostics));
    const help=el(out,'p');
    const wrap=el(out,'div','','sd-access-list'),table=el(wrap,'table','','sd-wide-table');
    table.setAttribute('aria-label','Reference discrepancies');
    let diagnostics=false;
    function render(showAll){
      diagnostics=showAll;toggle.textContent=showAll?'Show scored checks':'Show diagnostics';
      help.textContent=showAll?'Unscored differences include gravity constants, pole models, lunar axes and the GMAT Earth orientation series. Large differences remain. Use matched conventions before exchanging states.':'Each maximum uses the magnitude of browser minus reference. Direction uses position error divided by orbital radius. GM is the gravitational parameter. Exports include every case and diagnostic.';
      table.replaceChildren();
      const head=el(el(table,'thead'),'tr');
      const labels=['Model','Metric','Unit','Samples','Max error'];
      if(!showAll)labels.push('Limit','Failed');
      for(const title of labels)el(head,'th',title);
      const body=el(table,'tbody');
      for(const g of result.summary.filter(g=>(g.limit==null)===showAll)){
        const tr=el(body,'tr'),values=[g.model,g.metric,g.unit,g.count,g.max];
        if(!showAll)values.push(g.limit,g.fail);
        for(const v of values)el(tr,'td',format(v)).title=String(v);
      }
      wrap.scrollTop=0;
    }
    render(false);
    el(out,'p','Outside this check · '+policy.untested.join(' · '));
  }
}
