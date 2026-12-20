import {budgetWorker} from './compute-settings.mjs';
import {studyFields,offerStudyFields} from './study-outputs.mjs';
import {availableEstimates,comparisonCsv,estimatedOrbitRecord,forecastCsv} from './orbit-estimation.mjs';
import {frameProvenance,frameSummary,stationFile,importStation,orbitExportMetadata} from './frame-metadata.mjs';
import {newId} from './scenario-contract.mjs';
import {makeNode} from './studio-script.mjs';
import {download} from './studio-plot.mjs';
import {trajectoryBounds} from './trajectory.mjs';
import {mountTracking} from './tracking-panel.mjs';
import {publishChannel} from './run-manifest.mjs';
import {normalizeForces} from './forces.mjs';

const stamp=t=>new Date(t).toISOString();
const utc=t=>stamp(t).slice(0,-1);
const time=control=>Date.parse(control.value+'Z');
const pretty=n=>String(+n.toPrecision(5));
const keys=['3D','Radial','Along track','Normal'];
const hue={original:'#f9c586',solution:'#66eed3',sigma:'#acbfff'};
function plot(ctx,output,result,active){
  const {el,select,btn}=ctx;
  const bar=el(output,'div','','sd-actions'),choices={0:'3D distance',1:'Radial',2:'Along track',3:'Orbit normal'};
  if(result.fit)choices.sigma='Position σ by component';
  const mode=select(bar,'Residual · metres','residual',choices);
  const legend=el(bar,'span','','sd-source');
  const canvas=el(output,'canvas');
  canvas.style.cssText='display:block;width:100%;height:200px;background:#06101c;border-radius:6px;cursor:crosshair';
  canvas.setAttribute('aria-label','Position errors over time in metres. Use the time slider for values.');
  const samples=result.samples,lo=samples[0].t,hi=samples.at(-1).t;
  const slider=el(output,'input');
  Object.assign(slider,{type:'range',min:0,max:samples.length-1,value:samples.length-1});
  slider.style.cssText='width:100%;padding:3px 0;accent-color:#66eed3';
  slider.setAttribute('aria-label','Residual sample');
  const row=el(output,'div','','sd-actions'),value=el(row,'span','','sd-sample');
  const seek=btn(row,'Go to time',()=>ctx.seek(samples[+slider.value].t));
  for(const d of [1,3,7]){
    const i=samples.findIndex(s=>s.t===lo+d*86400000);
    if(i>0)btn(row,'Day '+d,()=>{slider.value=i;draw()});
  }
  const c=canvas.getContext('2d');
  let x,y,w,lines;
  function draw(){
    if(!active()||canvas.clientWidth<150)return;
    const dpr=Math.min(window.devicePixelRatio||1,2),h=canvas.clientHeight;
    w=canvas.clientWidth;
    canvas.width=w*dpr;canvas.height=h*dpr;c.scale(dpr,dpr);
    const i=+slider.value,s=samples[i],span=hi-lo;
    seek.disabled=s.t<ctx.project.start||s.t>ctx.project.end;
    x=t=>64+(t-lo)/span*(w-84);
    const extent=Math.max(.001,...lines.map(l=>l.peak))*1.1;
    const bottom=+mode.value>0?-extent:0;
    y=v=>15+(extent-v)/(extent-bottom)*(h-48);
    function line(a,b,d,e,color){
      c.beginPath();c.moveTo(a,b);c.lineTo(d,e);c.strokeStyle=color;c.stroke();
    }
    c.font='10px Consolas,monospace';c.textAlign='right';c.fillStyle='#b4cad9';
    for(let j=0;j<=4;j++){
      const v=bottom+(extent-bottom)*j/4;
      line(x(lo),y(v),x(hi),y(v),j===2?'#40576b':'#21374c');
      c.fillText(String(+v.toPrecision(3)),58,y(v)+3);
    }
    const divs=w<420?3:6;c.textAlign='center';
    for(let j=0;j<=divs;j++){
      const t=lo+span*j/divs;
      c.fillText('+'+String(+((t-lo)/3600000).toPrecision(3))+'h',x(t),h-11);
    }
    if(result.fit){
      c.fillStyle='#66eed30d';c.fillRect(x(result.cutoff),12,x(hi)-x(result.cutoff),h-43);
      c.setLineDash([4,4]);line(x(result.cutoff),12,x(result.cutoff),h-30,'#88b5d4');c.setLineDash([]);
    }
    for(const [a,b] of result.flags??[]){
      if(a>hi||b<lo)continue;
      c.fillStyle='#ef756650';c.fillRect(x(Math.max(a,lo)),12,Math.max(2,x(Math.min(b,hi))-x(Math.max(a,lo))),h-43);
    }
    for(const l of lines){
      c.strokeStyle=l.color;c.beginPath();
      samples.forEach((s,k)=>c.lineTo(x(s.t),y(l.v[k])));
      c.stroke();c.fillStyle=l.color;c.beginPath();c.arc(x(s.t),y(l.v[i]),3,0,2*Math.PI);c.fill();
    }
    line(x(s.t),12,x(s.t),h-30,'#f3f4ff77');
    value.textContent=stamp(s.t)+' · '+lines.map(l=>l.label+' '+pretty(l.v[i])+' m').join(' · ');
  }
  function update(){
    const index=+mode.value;
    const definitions=mode.value==='sigma'?
      [['Radial',hue.original,s=>s.sigma[0]],['Along track',hue.solution,s=>s.sigma[1]],['Normal',hue.sigma,s=>s.sigma[2]]]:
      [['Original',hue.original,s=>s.initial[index]],...(result.fit?[['Estimate',hue.solution,s=>s.solution[index]]]:[])];
    legend.replaceChildren();
    lines=definitions.map(([label,color,fn])=>{
      el(legend,'span','● '+label+'  ').style.color=color;
      const v=samples.map(fn);
      return {label,color,v,peak:v.reduce((m,x)=>Math.max(m,Math.abs(x)),0)};
    });
    if(result.fit)el(legend,'span',' · Dashed line ends the fit');
    draw();
  }
  canvas.onpointerdown=canvas.onpointermove=e=>{
    if(e.type==='pointermove'&&e.pointerType==='touch'&&!e.buttons)return;
    const t=lo+(e.offsetX-64)*(hi-lo)/(w-84);
    let a=0,b=samples.length-1;
    while(b-a>1){const m=(a+b)>>>1;if(samples[m].t<t)a=m;else b=m}
    slider.value=Math.abs(t-samples[a].t)<Math.abs(t-samples[b].t)?a:b;draw();
  };
  mode.onchange=update;slider.oninput=draw;update();
  const observer=new ResizeObserver(draw);observer.observe(canvas);
  return ()=>observer.disconnect();
}

function replayTable(ctx,output,result,manifest,insertRecovery){
  const {el,btn}=ctx,{rows,issues}=result;
  const available=rows.filter(r=>r.checks.some(c=>!c.error)).length;
  const n=rows.reduce((a,r)=>a+r.checks.filter(c=>!c.error).length,0);
  const head=el(output,'div','','sd-actions');
  el(head,'strong',available+' forecasts · '+n+' checkpoints');
  btn(head,'Export replay CSV',()=>download(forecastCsv(result),'forecast-replay-'+manifest.revision+'.csv','text/csv'));
  btn(head,'Export replay JSON',()=>download(JSON.stringify({run:manifest,result}),'forecast-replay-'+manifest.revision+'.json','application/json'));
  if(rows.length){
    const wrap=el(output,'div','','sd-summary');
    wrap.style.cssText='overflow:auto;max-height:435px';
    const table=el(wrap,'table');
    table.style.width='100%';
    const headers=el(el(table,'thead'),'tr');
    for(const k of ['Scenario / object','Epoch UTC','Day 1 · m','Day 3 · m','Day 7 · m']){
      const th=el(headers,'th',k);
      th.style.cssText='position:sticky;top:0;background:#14273a;white-space:nowrap';
    }
    const body=el(table,'tbody');
    for(const row of rows){
      const tr=el(body,'tr');
      const names=el(tr,'td',row.scenario);
      el(names,'div',row.name+(row.reference!==row.name?' → '+row.reference:''),'sd-source');
      names.title=row.file+' · '+row.provider;
      el(tr,'td',stamp(row.start).replace('T',' ').replace('.000Z',''));
      for(const c of row.checks){
        const cell=el(tr,'td',c.error?'—':pretty(c.metres)+(c.flags?' *':''));
        cell.style.whiteSpace='nowrap';
        cell.title=stamp(c.t)+' · '+(c.error??(c.file+' · '+c.metres.toFixed(5)+' m'+(c.flags?' · '+c.flags+' flagged windows':'')));
        if(c.gaps)el(cell,'div',c.gaps+' gap'+(c.gaps===1?'':'s'),'sd-warning');
        if(c.recovered)el(cell,'div','New '+pretty(c.recovered.seconds/3600)+' h · '+pretty(c.recovered.metres)+' m','sd-source');
      }
    }
    el(output,'p','First line shows original 3D error at the exact epoch. * marks a maneuver flag since the start. Hover over a value for full precision.','sd-source');
    const alerts=rows.filter(r=>r.diagnostics.overlap||r.diagnostics.missingStart||r.diagnostics.gaps.length);
    if(alerts.length){
      const detail=el(output,'details');
      detail.open=true;
      el(detail,'summary','Reference continuity · '+alerts.length+' forecast'+(alerts.length===1?'':'s'));
      el(detail,'p','Gaps describe the selected files. A larger error across a gap does not establish a maneuver. New forecasts start after the gap and retain the saved force settings.','sd-source');
      for(const row of alerts){
        const {missingStart,overlap,gaps}=row.diagnostics;
        const block=el(detail,'fieldset');
        el(block,'legend',row.name+' · '+row.scenario);
        if(missingStart)el(block,'div','Reference coverage does not include the forecast start.','sd-source');
        if(overlap)el(block,'div','Overlapping segments. Choose a single reference per epoch for gap diagnostics.','sd-warning');
        for(const g of gaps){
          el(block,'strong',stamp(g.before)+' → '+stamp(g.after));
          el(block,'div',g.error??('Original error · '+pretty(g.beforeM)+' → '+pretty(g.afterM)+' m'),'sd-source');
          if(g.recoveryError)el(block,'div',g.recoveryError,'sd-warning');
          if(g.recovery){
            const {start,time,samples}=g.recovery;
            el(block,'div','New forecast from '+stamp(time)+' · '+(samples===1?'supplied state':samples+' positions since '+stamp(start)));
            if(g.bridgeError)el(block,'div',g.bridgeError,'sd-source');
            if(g.bridgeM!=null)el(block,'div','Initialized before gap · '+pretty(g.bridgeM)+' m disagreement at the new epoch','sd-source');
            if(row.checks.some(c=>c.recovered?.cutoff===time)){
              const actions=el(block,'div','','sd-actions');
              btn(actions,'Insert new forecast',()=>insertRecovery({name:row.name,reference:row.reference,
                seed:g.recovery,model:row.recoveryModel,revision:manifest.revision}));
              el(actions,'span','Adds a separate spacecraft in the open scenario.','sd-source');
            }
          }
        }
        for(const c of row.checks){
          if(c.recoveryError)el(block,'div','Day '+c.day+' · '+c.recoveryError,'sd-warning');
          const s=c.recovered;
          if(s){
            el(block,'strong','Day '+c.day+' endpoint · new '+pretty(s.seconds/3600)+' h forecast error '+pretty(s.metres)+' m');
            el(block,'div',s.count+' withheld epochs · '+pretty(s.rmsM)+' m RMS · peak '+pretty(s.peakM)+' m at '+stamp(s.peakTime),'sd-source');
          }
        }
      }
    }
  }
  const skipped=[...issues,...rows.flatMap(r=>r.checks.filter(c=>c.error).map(c=>({file:r.file,name:r.name,error:'Day '+c.day+' · '+c.error})))];
  if(skipped.length){
    const detail=el(output,'details');detail.open=true;
    el(detail,'summary',skipped.length+' skipped files, objects or checkpoints');
    for(const item of skipped)el(detail,'div',[item.file,item.name,item.error].filter(Boolean).join(' · '),'sd-warning');
  }
}

export function mountEstimation(ctx,change){
  const {el,btn,input,select}=ctx;
  const w=ctx.windowFor('estimation','Orbit comparison & estimation','wide'),host=w.body;
  const modes=el(host,'div','','sd-actions');
  const one=btn(modes,'Single orbit',()=>mode('single')),many=btn(modes,'Forecast replay',()=>mode('batch'));
  const frames=btn(modes,'Frames & time',()=>mode('frames'));
  const track=btn(modes,'Station tracking',()=>mode('tracking'));
  track.setAttribute('aria-pressed','false');
  frames.setAttribute('aria-pressed','false');
  one.setAttribute('aria-pressed','true');many.setAttribute('aria-pressed','false');
  const batch=el(host,'div');batch.hidden=true;
  const extra=el(host,'div');extra.hidden=true;
  let scenarios,references,aliases,recovery,section='single';
  function mode(name){
    if(section===name)return;
    section=name;
    const replay=section==='batch';
    form.hidden=section!=='single';batch.hidden=!replay;extra.hidden=!form.hidden||replay;run.hidden=!extra.hidden;
    one.setAttribute('aria-pressed',String(!form.hidden));many.setAttribute('aria-pressed',String(replay));
    frames.setAttribute('aria-pressed',String(section==='frames'));
    track.setAttribute('aria-pressed',String(section==='tracking'));
    extra.replaceChildren();
    if(section==='frames')frameTools();
    if(section==='tracking')mountTracking(ctx,{extra,output,trial,task,clear,insert,measurements});
    if(replay&&!scenarios){
      el(batch,'p','Select local files from both folders. Each forecast runs from the spacecraft epoch with its saved settings. Studio checks exact reference positions at 24, 72 and 168 hours. This leaves the open scenario unchanged.');
      const fields=el(batch,'div','','sd-pair');
      const picker=(label,name,accept)=>{
        const control=input(fields,label,name,'','file',{multiple:true,accept});
        control.style.maxWidth='100%';
        return control;
      };
      scenarios=picker('Studio scenarios · JSON','scenarios','.json');
      references=picker('Truth JSON, SP3 or OEM · gzip accepted','references','.json,.sp3,.oem,.txt,.kvn,.gz');
      aliases=input(batch,'Optional name aliases · spacecraft = reference','aliases','','text',{required:false,placeholder:'S1A19=S1A'});
      el(batch,'p','Names match exactly. Separate aliases with commas. For the archived 2019 Sentinel files enter S1A19=S1A. Select consecutive daily files to check reference continuity.','sd-source');
      recovery=select(batch,'After a reference gap','recovery',{
        none:'Show gaps and original errors only',fit25:'Also forecast again · smooth 25 positions',end9:'Also forecast again · differentiate 9 positions'
      },'none');
      const info=el(batch,'p','Advanced coasts only. Use supplied velocities when available. Otherwise initialize at the last of the selected number of post-gap positions. Each gap can add two integrations and evaluation at all withheld epochs. Original scores stay unchanged.','sd-source');
      info.hidden=true;
      recovery.onchange=()=>info.hidden=recovery.value==='none';
      batch.oninput=()=>{clear();sync()};
    }
    clear();sync();
  }
  const form=el(host,'div'),pair=el(form,'div','','sd-pair');
  const trial=select(pair,'Prediction or seed settings','trial',{}),reference=select(pair,'Reference trajectory','reference',{});
  const open=el(form,'div','','sd-actions');
  const file=el(open,'input');file.type='file';file.accept='.sp3,.gz,.oem,.aem,.txt,.kvn,.json';
  file.style.cssText='max-width:100%;flex:1 0 200px;min-width:0';
  file.setAttribute('aria-label','SP3, OEM or AEM file');
  el(open,'span','SP3 or .gz · CCSDS OEM / AEM text · ESA campaign JSON','sd-source');
  const fileSection=el(form,'div'),arcSelect=select(fileSection,'File segment','arc',{});
  const details=el(fileSection,'p','','sd-source'),fileActions=el(fileSection,'div','','sd-actions');
  const timing=el(form,'div','','sd-pair');
  const date=(host,label,key)=>input(host,label,key,'','datetime-local',{step:'.001'});
  const from=date(timing,'From · UTC','from'),to=date(timing,'Through · UTC','to');
  const settings=el(form,'div','','sd-pair');
  const step=input(settings,'Sample step · s','step',60,'number',{min:.001});
  const axis=select(settings,'Body direction','axis',{0:'+X',1:'+Y',2:'+Z'},'2');
  const native=select(settings,'Attitude samples','cadence',{file:'File epochs',step:'Resample by step'});
  const fitting=el(form,'div'),options=el(fitting,'fieldset');
  el(options,'legend','Estimate from reference positions');
  const blocks={state:'Epoch position and velocity',drag:'Drag area',srp:'Solar area',ecom:'Empirical solar pressure · 7 terms'};
  const checks={};
  const controls=el(options,'div','','sd-pair');
  for(const [key,title] of Object.entries(blocks)){
    const row=el(controls,'label'),box=el(row,'input');box.type='checkbox';box.name=key;
    el(row,'span',title);checks[key]=box;
  }
  const fitSettings=el(fitting,'div','','sd-pair');
  const cutoff=date(fitSettings,'Fit through · UTC','cutoff');
  const sigma=input(fitSettings,'Position σ per axis · m','sigma',1,'number',{min:1e-9});
  const help=el(fitting,'p','','sd-source');
  const runBar=el(host,'div','','sd-actions');
  const run=btn(runBar,'Compare orbits',compute,'primary');
  const cancel=btn(runBar,'Stop',()=>{stop();w.notice.textContent='Stopped.'});cancel.hidden=true;
  const state=el(runBar,'span','','sd-source'),output=el(host,'div');
  let arcs=[],worker,selectedFile='',disposePlot;
  const record=()=>ctx.project.records.find(r=>r[0]===trial.value);
  const refRecord=()=>ctx.project.records.find(r=>r[0]===reference.value);
  const arc=()=>reference.value==='file'?arcs[+arcSelect.value]:undefined;
  const attitude=()=>arc()?.type==='AEM';
  const estimates=()=>Object.keys(checks).filter(k=>!checks[k].disabled&&checks[k].checked);
  const alive=()=>host.isConnected;
  function clear(){
    disposePlot?.();disposePlot=null;output.replaceChildren();
    state.textContent='';w.notice.textContent='';
  }
  function stop(){
    worker?.terminate();worker=null;modes.inert=batch.inert=form.inert=extra.inert=false;cancel.hidden=true;runBar.removeAttribute('aria-busy');
    if(alive())sync();
  }
  const lifecycle=new MutationObserver(()=>{
    if(!alive()){lifecycle.disconnect();stop();disposePlot?.()}
  });
  lifecycle.observe(ctx.root,{childList:true});lifecycle.observe(w.shell,{childList:true});
  function task(action,request,done){
    stop();clear();modes.inert=batch.inert=form.inert=extra.inert=true;cancel.hidden=false;run.disabled=true;runBar.setAttribute('aria-busy','true');
    w.notice.textContent=action==='read'?'Reading local file…':'Computing…';
    const job=worker=budgetWorker('/estimation-worker.mjs','Orbit estimation',{workerMiB:96});
    function fail(message){
      if(job!==worker)return;
      stop();ctx.notice(message,true);
    }
    job.onerror=()=>fail('Could not run the estimation worker.');
    job.onmessage=async({data})=>{
      if(job!==worker||!alive())return;
      if(data.error)return fail(data.error);
      if(data.progress){w.notice.textContent=data.progress;return}
      stop();w.notice.textContent='';
      try{await done(data.result,data.manifest&&{...data.manifest,state:'frozen'})}catch(e){ctx.notice(e.message,true)}
    };
    const {name,start,end,epoch}=ctx.project;
    job.postMessage({action,request,context:{name,start,end,epoch},file:action==='read'?file.files[0]:undefined});
  }
  function choices(t=trial.value||ctx.selected?.replace(/^sat:/,''),r=reference.value){
    for(const control of [trial,reference]){
      control.replaceChildren();
      if(control===reference&&arcs.length)control.add(new Option(selectedFile,'file'));
      for(const rec of ctx.project.records)control.add(new Option(rec[1],rec[0]));
      if(!control.options.length)control.add(new Option(control===trial?'No prediction yet':'Choose a file',''));
    }
    if(ctx.project.records.some(rec=>rec[0]===t))trial.value=t;
    const other=ctx.project.records.find(rec=>rec[0]!==trial.value);
    if(r==='file'&&arcs.length)reference.value=r;
    else if(ctx.project.records.some(rec=>rec[0]===r)&&trial.value!==r)reference.value=r;
    else if(other)reference.value=other[0];
    else if(arcs.length)reference.value='file';
  }
  function sync(){
    if(!extra.hidden)return;
    if(!batch.hidden){
      run.textContent='Replay forecasts';
      run.disabled=!!worker||!scenarios.files.length||!references.files.length;
      const bytes=[...references.files,...scenarios.files].reduce((n,f)=>n+f.size,0);
      state.textContent=scenarios.files.length+' scenarios · '+references.files.length+' reference files · '+(bytes/1048576).toFixed(1)+' MiB on disk';
      return;
    }
    const source=arc(),sat=record(),aem=attitude(),allowed=availableEstimates(sat);
    fileSection.hidden=!source;
    const direct=source||refRecord()?.[16]?.kind==='ephemeris';
    axis.parentNode.hidden=native.parentNode.hidden=!aem;
    step.parentNode.hidden=aem?native.value==='file':!!direct;
    fitting.hidden=aem;
    for(const [key,box] of Object.entries(checks)){
      box.disabled=!allowed.includes(key);if(box.disabled)box.checked=false;
      box.parentNode.hidden=box.disabled;
    }
    options.hidden=!allowed.length;
    const fit=estimates().length>0;
    cutoff.parentNode.hidden=sigma.parentNode.hidden=!fit;
    help.textContent=fit?'Positions through the cutoff drive the fit. Later positions test prediction. Use a nearby initial orbit.':
      (allowed.length?'Leave all boxes clear to compare. Enable forces on an Advanced design for area estimates.':'Fit requires a designed orbit without a launch or maneuver sequence.')+
      (direct?' Reference positions use file epochs.':'');
    run.textContent=aem?'Preview attitude':fit?'Estimate & compare':'Compare orbits';
    run.disabled=!!worker||!aem&&(!sat||!source&&(!refRecord()||trial.value===reference.value));
    if(source){
      const provenance=frameProvenance(source,sat?.[16]?.forces);
      details.classList.toggle('sd-warning',!!provenance.warnings.length);
      details.textContent=source.type+' · '+source.rows.length+' epochs · '+frameSummary(provenance)+
        (source.excluded?' · '+source.excluded+' flagged or excluded records':'')+
        (!source.velocity?' · Derived velocities for display. Advanced seed uses nine preceding or current positions.':'')+
        (aem?' · Quaternion interpolation in the file frame.':'');
    }
    state.textContent=run.disabled&&!worker?'Choose two separate trajectories or load a reference file.':'';
  }
  function frameTools(){
    const p=ctx.project;
    const save=(value,name)=>download(JSON.stringify(value,null,2),name,'application/json');
    const card=el(extra,'fieldset');el(card,'legend','Trajectory exchange');
    if(p.records.length){
      const row=el(card,'div','','sd-pair');
      const sat=select(row,'Orbit','frameOrbit',Object.fromEntries(p.records.map(r=>[r[0],r[1]])),trial.value,true);
      const frame=select(row,'OEM frame','frameOutput',{GCRF:'GCRF',TEME:'TEME',ITRF:'ITRF',EME2000:'EME2000',ECEF:'ECEF · internal only'},'GCRF');
      const limits=el(card,'div','','sd-pair');
      const start=date(limits,'From · UTC','frameStart'),end=date(limits,'Through · UTC','frameEnd');
      const controls=el(card,'div','','sd-pair');
      const designator=input(controls,'Object ID','frameObjectId','');
      const step=input(controls,'Maximum step · s','frameStep',60,'number',{min:.001});
      const orientation=el(card,'details');
      el(orientation,'summary','Earth orientation override for export');
      el(orientation,'p','Load CelesTrak EOP CSV or daily EOP rows in JSON. Changes the frame transformation only. The spacecraft trajectory stays unchanged.','sd-source');
      const pin=el(orientation,'input');pin.type='file';pin.name='frameEop';pin.accept='.csv,.json';
      pin.setAttribute('aria-label','Earth orientation for export');
      const status=el(orientation,'p','','sd-source');
      let override;
      const clear=btn(orientation,'Use orbit settings',()=>{override=null;pin.value='';status.textContent='';refresh();});
      pin.onchange=async()=>{
        const f=pin.files[0];if(!f)return;
        try{
          const text=await f.text();
          const eop=/^\s*\[/.test(text)?JSON.parse(text):(await import('./force-editor.mjs')).parseEnvironment(text,'eop',
            time(start),Math.max(3,Math.ceil((time(end)-time(start))/86400000)+1));
          override=normalizeForces({eop,iau:true}).eop;
          status.textContent=override.length+' orientation days pinned for export.';refresh();
        }catch(e){clear.click();status.textContent=e.message;}
      };
      const source=el(card,'p','','sd-source'),preview=el(card,'p','','sd-source'),cost=el(card,'p','','sd-source');
      const actions=el(card,'div','','sd-actions');
      const record=()=>p.records.find(r=>r[0]===sat.value);
      const forces=()=>override?{...record()[16]?.forces,eop:override,iau:true}:record()[16]?.forces;
      const options=()=>({start:time(start),end:time(end),frame:frame.value,stepSeconds:step.valueAsNumber,objectId:designator.value.trim(),
        maxSamples:null,...(override&&{forces:forces()})});
      const manifest=()=>({source:record()[16]?.exchange??null,output:frameProvenance(options(),forces(),true)});
      const fileInfo=type=>orbitExportMetadata(p,record(),options(),forces(),type);
      function send(type){
        const o=options(),count=Math.ceil((o.end-o.start)/Math.round(o.stepSeconds*1000))+1;
        if(count*560>=128*1048576&&!confirm('About '+Math.ceil(count*560/1048576)+
          ' MiB working memory for '+count.toLocaleString()+' samples. Stop cancels preparation. Continue?'))return;
        const id=sat.value;
        task(type,{project:ctx.snapshot(),id:'sat:'+id,options:o},
          ({text,revision})=>download(text,id+'-'+revision+'.'+type,
            type==='oem'?'text/plain':'application/json'));
      }
      const write=btn(actions,'Export orbit OEM',()=>send('oem'),'primary');
      const czml=btn(actions,'Export CZML',()=>send('czml'));
      const json=btn(actions,'Export frame report',()=>{
        const report=fileInfo('OEM');save(report,'frames-'+report.run.revision+'.json');
      });
      const detail=el(card,'p','','sd-source');
      function refresh(){
        const o=options(),valid=o.start<o.end&&o.stepSeconds>=.001&&o.objectId;
        write.disabled=json.disabled=czml.disabled=!valid;
        if(!valid){preview.textContent='Check the time range, object ID and step.';cost.textContent=detail.textContent='';return}
        const {source:input,output}=manifest();
        source.textContent=input?.provenance?'Original · '+frameSummary(input.provenance):'Internal · TEME, UTC, km and km/s';
        preview.textContent='Export · '+frameSummary(output);
        preview.classList.toggle('sd-warning',!!output.warnings.length);
        const fixed=frameProvenance({...o,frame:'ITRF'},forces(),true);
        if(fixed.eop&&!fixed.eop.covered){czml.disabled=true;if(['ITRF','ECEF'].includes(o.frame))write.disabled=true;}
        detail.textContent='CZML uses Earth-fixed ITRF positions and velocities in m and m/s. '+
          (o.frame==='ITRF'?'Same transformation as the selected OEM.':fixed.warnings.join(' '));
        detail.classList.toggle('sd-warning',o.frame!=='ITRF'&&!!fixed.warnings.length);
        const count=Math.ceil((o.end-o.start)/Math.round(o.stepSeconds*1000))+1;
        cost.textContent=count.toLocaleString()+' samples · about '+(count*140/1048576).toFixed(2)+' MiB text. The worker also holds states and formatted rows.';
      }
      function reset(){
        const r=record(),b=trajectoryBounds(r);
        start.value=utc(Math.max(p.start,b.analysisStart));end.value=utc(Math.min(p.end,b.end));
        designator.value=r[0];refresh();
      }
      sat.onchange=reset;card.oninput=e=>{if(e.target!==sat)refresh()};reset();
      el(card,'div','Use Single orbit to import OEM or SP3. Earth orientation uses the selected orbit’s force settings.','sd-source');
    }else el(card,'p','Import an orbit on Single orbit or create a spacecraft.');
    const stations=el(extra,'fieldset');el(stations,'legend','Fixed ITRF stations');
    const sites=p.targets.filter(t=>!t.geometry);
    if(sites.length){
      const pick=select(stations,'Station','frameStation',Object.fromEntries(sites.map(t=>[t.id,t.label])),sites.find(t=>t.id===p.targets[p.targetIndex]?.id)?.id,true);
      const preview=el(stations,'p','','sd-source');
      const data=()=>stationFile(sites.find(t=>String(t.id)===pick.value),p.epoch??p.start);
      pick.onchange=()=>{const s=data();preview.textContent=s.epoch+' · XYZ '+s.position.map(x=>x.toFixed(7)).join(', ')+' km · '+s.convention};
      pick.onchange();
      btn(stations,'Export station JSON',()=>save(data(),'station.json'));
    }
    const file=input(stations,'Station JSON · label, frame ITRF, epoch, position, units km','stationFile','','file',{accept:'.json'});
    const read=el(stations,'p','','sd-source');
    let point;
    const add=btn(stations,'Insert ITRF station',async()=>{
      const project=structuredClone(ctx.snapshot()),id=newId();
      project.targetIndex=project.targets.push({...point,id})-1;
      await change(project,'point:'+id,'Insert '+point.label);
      extra.replaceChildren();frameTools();
      w.notice.textContent='Added '+point.label+'.';
    });
    add.disabled=true;
    file.onchange=async()=>{
      add.disabled=true;point=null;read.textContent='';
      if(!file.files.length)return;
      try{
        const data=JSON.parse(await file.files[0].text());point=importStation(data);
        read.textContent=point.label+' · '+data.epoch+' · ITRF km → static WGS84 · '+point.latitude.toFixed(7)+'°, '+point.longitude.toFixed(7)+'° · '+(point.heightKm*1000).toFixed(2)+' m';
        add.disabled=false;
      }catch(e){read.textContent=e.message}
    };
  }
  function resetInterval(){
    const p=ctx.project,source=arc();
    const bounds=source?[]:[record(),refRecord()].filter(Boolean).map(trajectoryBounds);
    const overlap=source&&source.end>p.start&&source.start<p.end;
    const start=source?(overlap?Math.max(source.start,p.start):source.start):Math.max(p.start,...bounds.map(b=>b.analysisStart));
    const end=source?(overlap?Math.min(source.end,p.end):source.end):Math.min(p.end,...bounds.map(b=>b.end));
    from.value=utc(start);to.value=utc(end);
    cutoff.value=utc(Math.round(start+Math.min(86400000,(end-start)/2)));
    clear();sync();
  }
  function selectedRequest(){
    if(!from.reportValidity()||!to.reportValidity()||!step.parentNode.hidden&&!step.reportValidity())return;
    const start=time(from),end=time(to),fit=estimates();
    if(!(end>start))throw new Error('Choose a start before the end time.');
    return {trial:record(),reference:refRecord(),arc:arc(),fileName:selectedFile,start,end,
      stepSeconds:attitude()&&native.value==='file'?null:step.valueAsNumber,axis:+axis.value,fit,
      cutoff:time(cutoff),sigmaM:sigma.valueAsNumber};
  }
  async function insert(rec){
    const p=structuredClone(ctx.snapshot());
    rec=structuredClone(rec);
    rec[0]=String(3000000000+crypto.getRandomValues(new Uint32Array(1))[0]%1000000000);
    p.records.push(rec);p.selectedId=rec[0];
    await change(p,'sat:'+rec[0],'Insert '+rec[1]);
    choices(rec[0],reference.value);clear();sync();
    w.notice.textContent='Added '+rec[1]+'.'+(p.end<rec[2]||p.start>trajectoryBounds(rec).end?' Set the scenario interval to the file to view this orbit.':'');
  }
  async function measurements(name,labels,rows,unit,frame,source,manifest){
    const p=structuredClone(ctx.snapshot());p.lab??=structuredClone(ctx.graph.lab);
    let id;
    labels.forEach((label,i)=>{
      id='data-'+newId().slice(0,10);
      const csv=rows.map(row=>stamp(row[0])+','+row[i+1]).join('\n');
      publishChannel(p.lab,makeNode(id,'measurements',{name:(name.slice(0,50)+' · '+label),params:{unit,frame,
        source:source.slice(0,96),interpolation:'exact',gapSeconds:0,outside:'missing',csv}}),manifest,label);
    });
    await change(p,id,'Insert '+labels.length+' snapshot fields');
    w.notice.textContent='Added exact-time scalar fields. Choose dataset times when generating a report.';
  }
  function renderAttitude(rows,request,manifest){
    const source=request.arc,label=source.name+' +'+('XYZ'[request.axis]),title=['Qx','Qy','Qz','Qs','TEME X','TEME Y','TEME Z'];
    el(output,'p',label+' · '+rows.length+' samples · Scalar last, external frame to body. Direction in TEME.');
    const slider=el(output,'input');Object.assign(slider,{type:'range',min:0,max:rows.length-1,value:0});
    slider.style.width='100%';slider.setAttribute('aria-label','Attitude sample');
    const read=el(output,'div','','sd-sample');
    slider.oninput=()=>{const [t,...v]=rows[+slider.value];read.textContent=stamp(t)+' · '+v.map((x,i)=>title[i]+' '+pretty(x)).join('  ')};
    slider.oninput();
    const row=el(output,'div','','sd-actions');
    btn(row,'Add boresight fields',()=>measurements(label,title.slice(4),rows.map(r=>[r[0],...r.slice(5)]),'1','TEME direction',request.fileName,manifest));
    btn(row,'Export attitude CSV',()=>download(['utc,qx,qy,qz,qs,x_teme,y_teme,z_teme',...rows.map(([t,...v])=>[stamp(t),...v].join(','))].join('\n'),'attitude-'+manifest.revision+'.csv','text/csv'));
    btn(row,'Export attitude JSON',()=>download(JSON.stringify({run:manifest,columns:['UTC ms',...title],rows}),'attitude-'+manifest.revision+'.json','application/json'));
  }
  function render(result,request,manifest){
    const {prediction,training,samples,fit}=result;
    const title=result.initialName+' − '+result.referenceName+(request.arc?' ('+request.arc.type+')':'');
    el(output,'strong',title);
    const meta=el(output,'details');el(meta,'summary','Time, frames and environment');
    for(const [role,m] of Object.entries(result.frames))el(meta,'p',role+' · '+frameSummary(m),m.warnings.length?'sd-warning':'sd-source');
    el(output,'div',samples.length+' epochs · '+stamp(samples[0].t)+' to '+stamp(samples.at(-1).t)+' · reference RTN','sd-source');
    const summary=el(output,'div','','sd-summary');
    result.flags=request.arc?.windows?.filter(([a,b])=>b>=samples[0].t&&a<=samples.at(-1).t);
    if(result.flags?.length)el(summary,'div','Red bands show flagged maneuver windows. The estimator does not model those changes.','sd-warning');
    const metric=(n,tag)=>el(summary,'strong',tag+' · '+n.count+' epochs · 3D RMS '+pretty(n.initial)+' m'+(fit?' → '+pretty(n.solution)+' m':''));
    if(fit)metric(training,'Estimation');
    metric(prediction,fit?'Held-out prediction':'Comparison');
    if(fit&&prediction.solution>prediction.initial)el(summary,'div','The estimated orbit worsened prediction error on the held-out arc.','sd-warning');
    disposePlot=plot(ctx,output,result,alive);
    if(fit){
      const info=el(output,'details');el(info,'summary','Estimated parameters · '+fit.stop);
      const table=el(el(info,'div','','sd-summary'),'table');
      const addRow=(values,tag='td')=>{const tr=el(table,'tr');values.forEach(v=>el(tr,tag,String(v)))};
      addRow(['At epoch · TEME','Initial','Estimate','Formal σ','Unit'],'th');
      fit.parameters.forEach(p=>addRow([p.name,+p.initial.toPrecision(11),+p.value.toPrecision(11),pretty(p.sigma),p.unit]));
      el(info,'p','Initial epoch '+stamp(fit.epoch)+' · Accepted RMS values in m '+fit.history.map(pretty).join(' → '));
      el(info,'p','Local linear covariance assumes independent '+fit.sigma+' m position noise on each axis. It omits force errors and future disturbances. Empirical pressure terms use Gaussian priors.','sd-source');
    }
    const actions=el(output,'div','','sd-actions');
    const columns={};
    for(const [kind,name] of [['initial','Original'],...(fit?[['solution','Estimate'],['sigma','Formal σ']]:[])]){
      const labels=kind==='sigma'?keys.slice(1):keys;
      labels.forEach((label,i)=>columns[kind+i]=[name+' · '+label,'m','exact',s=>s[kind]?.[i]]);
    }
    offerStudyFields(ctx,w,studyFields(manifest,[{id:'residuals',title,rows:samples,time:s=>s.t,
      frame:'Reference RTN',gapSeconds:request.stepSeconds??0,columns}]),actions);
    if(fit)btn(actions,'Insert estimated orbit',()=>insert(estimatedOrbitRecord(result)),'primary');
    btn(actions,'Add residual fields',()=>measurements(title,keys,samples.map(s=>[s.t,...(s.solution??s.initial)]),'m','Reference RTN',title+(fit?' · estimated':' · original'),manifest));
    btn(actions,'Export CSV',()=>download(comparisonCsv(result),'orbit-residuals-'+manifest.revision+'.csv','text/csv'));
    btn(actions,'Export result JSON',()=>{
      const {arc,...config}=request;
      const product=arc?{name:arc.name,clock:arc.clock,frame:arc.frame,type:arc.type,start:arc.start,end:arc.end,excluded:arc.excluded}:undefined;
      download(JSON.stringify({run:manifest,config,product,result}),'orbit-comparison-'+manifest.revision+'.json','application/json');
    });
  }
  function compute(){
    if(!batch.hidden){
      task('replay',{scenarios:[...scenarios.files],references:[...references.files],aliases:aliases.value,recovery:recovery.value},
        (result,manifest)=>replayTable(ctx,output,result,manifest,spec=>task('recoverForecast',spec,insert)));
      return;
    }
    const request=selectedRequest();if(!request)return;
    const aem=attitude();
    task(aem?'attitude':'compare',request,(result,manifest)=>{
      (aem?renderAttitude:render)(result,request,manifest);
      output.scrollIntoView({block:'nearest'});
    });
  }
  function fileControls(){
    fileActions.replaceChildren();
    if(!arc())return;
    if(!attitude()){
      btn(fileActions,'Insert reference orbit',()=>{const r=selectedRequest();if(r)task('insert',r,insert)});
      btn(fileActions,'Seed Advanced orbit',()=>{const r=selectedRequest();if(r)task('seed',r,insert)});
    }
    btn(fileActions,'Set scenario to interval',async()=>{
      const r=selectedRequest();if(!r)return;
      const p=structuredClone(ctx.snapshot());
      p.time=p.start=p.epoch=r.start;p.end=r.end;
      await change(p,ctx.selected,'Use file interval');clear();sync();
    });
  }
  file.onchange=()=>{
    if(!file.files[0])return;
    const name=file.files[0].name;
    task('read',null,data=>{
      arcs=data;selectedFile=name;arcSelect.replaceChildren();
      arcs.forEach((arc,i)=>arcSelect.add(new Option(arc.name+' · '+stamp(arc.start)+' · '+arc.rows.length+' epochs',i)));
      const match=arcs.findIndex(a=>a.name===record()?.[1]);
      if(match>=0)arcSelect.value=match;
      choices(trial.value,'file');resetInterval();fileControls();
      w.notice.textContent=arcs.length+' continuous file segment'+(arcs.length===1?'':'s')+'. No interpolation between segments.';
    });
  };
  trial.onchange=()=>{choices(trial.value,reference.value);resetInterval();fileControls()};
  reference.onchange=arcSelect.onchange=()=>{resetInterval();fileControls()};
  form.oninput=e=>{
    if(e.target===file)return;
    if(e.target===checks.srp&&checks.srp.checked)checks.ecom.checked=false;
    if(e.target===checks.ecom&&checks.ecom.checked)checks.srp.checked=false;
    clear();sync();
  };
  choices();resetInterval();
}
