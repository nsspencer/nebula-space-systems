import {studyFields,offerStudyFields} from './study-outputs.mjs';
import {budgetWorker} from './compute-settings.mjs';
import {rfPaths} from './rf-paths.mjs';
import {normalizeSpectrum,receiverDefaults,fitSpectra,spectrumAxis,powerUnits} from './rf-spectrum.mjs';
import {spectrumPlots} from './rf-spectrum-plot.mjs';
import {rfExport,rfFrame,propertyRows,radioRun,radioSource} from './rf-export.mjs';

const fmt=(n,k=2)=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:k}):'—';
const utc=t=>new Date(t).toISOString().replace('T',' ').slice(0,23);
function saveCsv(blob,revision){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download='rf-waterfall-'+revision+'.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}

export function openSpectrum(ctx,id,local){
  const {windowFor,el,btn,input,select}=ctx;
  const w=windowFor('spectrum','Spectrum analyzer','wide'),host=w.body;
  const paths=rfPaths(ctx.project);
  let graph=ctx.graph,saved=ctx.project.workspace.spectrum;
  if(!paths.length){
    el(host,'p','Create a modeled RF link to inspect the received spectrum. Select a transmitter, a receiving platform and the radio profile, then save the link.','rf-help');
    btn(host,'Create RF link…',()=>{w.close();ctx.command('rfLink');},'primary');
    return;
  }
  const initial=paths.find(p=>[p.id,p.owner,p.route].includes(id)&&id)??paths.find(p=>p.id===saved?.id)??paths[0];
  const options=local??saved;
  let path=initial,worker,config,axis,grid,row,busy=false,requestTime=ctx.time();
  let stopped=false,saving=false,list=[];
  function note(text,error=false){
    w.notice.textContent=text;w.notice.style.color=error?'#ffac93':'';
  }
  const header=el(host,'div','','rf-path');
  const source=select(header,'Receiving path','path',Object.fromEntries(paths.map(p=>[p.id,p.name])),path.id);
  source.id='rf-path';
  const next=btn(header,'Visible pass',()=>send('seek',ctx.time()));next.id='rf-seek';
  next.title='Seek the midpoint of the next sampled line-of-sight interval, wrapping at the scenario end.';
  const csv=btn(header,'Save CSV',()=>send('csv'));csv.id='rf-export';
  csv.title='Export the displayed waterfall matrix in its current units.';
  const form=el(host,'form');form.id='rf-view';
  const controls={};
  function number(parent,key,label,min,max){
    controls[key]=input(parent,label,key,'','number',{min,max});
  }
  const main=el(form,'div','','rf-controls');
  number(main,'centerMHz','Center · MHz',.001,1e6);
  number(main,'spanMHz','Span · MHz',.000001,1e6);
  number(main,'rbwKHz','RBW · kHz',.000001,1e9);
  number(main,'seconds','Window · s',.1,Number.MAX_SAFE_INTEGER/1000);
  const apply=el(main,'button','Apply','primary');apply.type='submit';apply.id='rf-apply';
  const opts=el(form,'details');
  const optsTitle=el(opts,'summary','Sources, receiver filter and display');
  const settings=el(opts,'div','','rf-settings');
  number(settings,'rows','Time samples',16,480);controls.rows.step=1;
  controls.filter=select(settings,'Measurement','filter',{input:'Wideband input',band:'Receiver passband'});
  controls.units=select(settings,'Units','units',powerUnits);
  controls.scale=select(settings,'Power scale','scale',{auto:'Fit to window',manual:'Manual'});
  number(settings,'top','Upper limit',-500,300);number(settings,'range','Range · dB',5,250);
  const extras=el(opts,'div','','rf-extras');
  const guide=el(opts,'p','','rf-help');
  const actions=el(opts,'div','','rf-options');
  const all=btn(actions,'All paths at receiver',()=>{
    const inputs=[...extras.querySelectorAll('input')];
    if(inputs.length>15){note('Select up to 15 additional paths individually.',true);return;}
    for(const field of inputs)field.checked=true;
    fitSelected();
  });
  all.id='rf-all';
  function fitSelected(){
    const selected=[...extras.querySelectorAll('input:checked')].map(n=>paths.find(p=>p.id===n.value));
    try{
      const fitted=fitSpectra([path,...selected,...(path.interferers??[])].map(p=>p.profile));
      for(const [key,v] of Object.entries(fitted))controls[key].value=Number(v.toPrecision(14));
      controls.filter.value='input';
      apply.click();
    }catch(error){note(error.message,true);}
  }
  btn(actions,'Fit selected signals',fitSelected);
  btn(actions,'Fit receiver band',()=>{const next=receiverDefaults(path.id,path.profile);
    for(const key of ['spanMHz','centerMHz','rbwKHz'])controls[key].value=next[key];
    apply.click();
  });
  const remember=btn(actions,'Keep in scenario',async()=>{
    try{
      const params=read();if(!form.reportValidity())return;
      const p=ctx.snapshot();
      p.workspace.spectrum=params;
      saving=true;remember.disabled=true;
      await ctx.change(p,ctx.selected,'Set spectrum view');
      if(!host.isConnected)return;
      saved=ctx.project.workspace.spectrum;graph=ctx.graph;
      begin(params);note('View applied. Save the scenario to retain this setup.');
    }catch(e){note(e.message,true);}
    finally{saving=false;remember.disabled=false;}
  });remember.id='rf-remember';
  const info=el(host,'div','','rf-info');
  const stat=el(info,'span'),power=el(info,'strong'),epoch=el(info,'time');
  const plots=el(host,'div','','rf-plots');
  const title=el(plots,'div','','rf-title');
  const units=el(title,'strong');
  el(title,'span','Noise + background','rf-baseline');
  el(title,'span','Receiver band','rf-band');
  const trace=el(plots,'canvas','','rf-trace');trace.tabIndex=0;
  trace.setAttribute('aria-label','Received spectrum by frequency in MHz. Use left and right arrows to inspect bins.');
  const band=el(plots,'div','','rf-title');
  el(band,'strong','Waterfall · UTC');
  const lo=el(band,'span');el(band,'span','','rf-ramp');const hi=el(band,'span');
  const fall=el(plots,'canvas','','rf-fall');fall.tabIndex=0;
  fall.setAttribute('aria-label','Waterfall by frequency in MHz. Use arrow keys to explore and Enter to seek the selected time.');
  const readout=el(host,'output','','rf-readout');
  const summary=el(host,'div','','rf-foot');
  const iso=t=>new Date(t).toISOString();
  const exportControls=rfExport(host,'Spectrum',{
    trace:{label:'Current spectrum · bins and plot',source:()=>{
      const {values,base,time}=row,unit=powerUnits[config.units];
      const {min,width,bins}=axis;
      return {rows:{header:['utc','center_MHz','width_kHz','total_'+unit,'noise_and_background_'+unit],
        count:bins,rowAt:j=>[iso(time),min+(j+.5)*width,width*1000,values[j],base[j]]},
        visual:rfFrame(trace,path.name,iso(time)+' · '+unit+' · MHz · '+(config.filter==='band'?'Filtered':'Input'))};
    }},
    waterfall:{label:'Waterfall · matrix and plot',source:()=>{
      const {data,times}=grid,{bins,min,width}=axis,unit=powerUnits[config.units];
      return {rows:{header:['utc / MHz · '+unit,...Array.from({length:bins},(_,j)=>String(min+(j+.5)*width))],
        count:times.length,rowAt:i=>[iso(times[i]),...data.subarray(i*bins,(i+1)*bins)]},
        visual:rfFrame(fall,path.name,iso(times[0])+' – '+iso(times.at(-1))+' · MHz · '+lo.textContent+' to '+hi.textContent)};
    }},
    samples:{label:'Waterfall · one row per sample',source:()=>{
      const {data,times}=grid,{bins,min,width}=axis,unit=powerUnits[config.units];
      const dates=Array.from(times,iso);
      return {rows:{header:['utc','center_MHz','width_kHz','power_'+unit],count:data.length,
        rowAt:i=>[dates[Math.floor(i/bins)],min+(i%bins+.5)*width,width*1000,data[i]]}};
    }},
    contributions:{label:'Current source contributions',source:()=>({rows:[
      ['utc','source','center_MHz','width_kHz','low_MHz','high_MHz','in_span_dBm','in_span_dBW'],
      ...(row.contributions??[]).map(s=>[iso(row.time),typeof s.label==='number'?list[s.label].name:s.label,s.centerMHz,
        s.widthMHz*1e3,s.low,s.high,s.level,s.level-30])
    ]})},
    instrument:{label:'Analyzer properties',source:()=>({rows:propertyRows({...config,axis,path:path.name})})}
  });
  const names=el(host,'details');
  el(names,'summary','Contributions at the current time');
  const breakdown=el(names,'div','','rf-sources');
  function contributors(){
    breakdown.replaceChildren();
    if(!names.open||!row)return;
    if(!row.contributions?.length){
      el(breakdown,'p',row.missing?'Source state unavailable.':'No modeled carrier in this span.','rf-help');return;
    }
    const dbw=config.units==='dBW';
    for(const title of ['Signal','MHz','Width · kHz','In span · '+(dbw?'dBW':'dBm')])el(breakdown,'b',title);
    for(const item of row.contributions){
      const name=typeof item.label==='number'?list[item.label].name:item.label;
      el(breakdown,'span',name);
      el(breakdown,'span',fmt(item.centerMHz,9));
      el(breakdown,'span',fmt(item.widthMHz*1e3,6));
      el(breakdown,'span',fmt(item.level-(dbw?30:0),3));
    }
  }
  names.ontoggle=contributors;
  const chart=spectrumPlots(plots,readout,t=>ctx.seek(t));
  function fill(params){
    for(const [key,field] of Object.entries(controls))field.value=params[key];
    extras.replaceChildren();
    const other=paths.filter(p=>p.id!==path.id&&p.to===path.to);
    all.hidden=!other.length;
    if(other.length){
      el(extras,'b','Add incident carriers at this platform');
      for(const p of other){
        const label=el(extras,'label'),item=el(label,'input');
        Object.assign(item,{type:'checkbox',value:p.id,checked:params.sources.includes(p.id)});
        el(label,'span',p.name);
      }
    }
    const profile=path.profile;
    guide.textContent='Spectra use the transmit masks and selected receiver filter. '+(path.interferers?.length?
      path.interferers.length+' shared interference paths are included automatically. ':'')+(other.length?
      'Extra display paths never edit the budget. Shared sources count once. ':'')+
      'The selected path supplies the feeder, receiver noise and '+(profile.signals?.length??0)+' interference signals. '+
      'Wideband assumes flat thermal noise beyond the tuned band. Hatching means outside the filter or missing data. '+
      'RBW is the maximum bin width. The display fits whole bins across the exact span.';
    scale();
  }
  function scale(){
    controls.top.disabled=controls.range.disabled=controls.scale.value==='auto';
  }
  controls.scale.onchange=scale;
  function read(){
    return normalizeSpectrum({id:path.id,...Object.fromEntries(Object.entries(controls).map(([k,f])=>[k,f.type==='number'?f.valueAsNumber:f.value])),
      sources:[...extras.querySelectorAll('input:checked')].map(n=>n.value)});
  }
  function pending(on){
    busy=on;csv.disabled=on||!grid;next.disabled=on||!worker;
    exportControls.button.disabled=!grid||!row;
    host.setAttribute('aria-busy',String(on));
  }
  function send(task,time){
    if(busy||!worker)return;
    if(task==='seek')note('Looking for the next modeled pass…');
    if(task==='csv')note('Preparing the waterfall matrix…');
    pending(true);worker.postMessage({task,time,revision:gridRevision});
  }
  function show(result){
    if(result.grid)grid=result.grid;
    row=result.row;
    const {bottom,top}=chart.set(result,config,axis,path.profile,sourceNames),unit=powerUnits[config.units];
    const n=grid.times.length;
    lo.textContent=fmt(bottom,1);hi.textContent=fmt(top,1)+' '+unit;
    units.textContent=unit+' · MHz';
    const label=row.missing?'Missing orbit or route data':!row.active?'Primary carrier absent':
      'Doppler '+(row.dopplerHz>0?'+':'')+fmt(row.dopplerHz,1)+' Hz';
    stat.textContent=label;
    const dbw=config.units==='dBW';
    power.textContent=Number.isFinite(row.integratedDbm)?fmt(row.integratedDbm-(dbw?30:0),2)+(dbw?' dBW':' dBm')+' total':'—';
    epoch.textContent=utc(row.time)+' UTC';epoch.dateTime=new Date(row.time).toISOString();
    stat.title=row.reason||label;
    summary.textContent=axis.bins+' bins · '+fmt(axis.width*1000,7)+' kHz actual RBW · '+
      n+' rows · '+fmt((grid.times[n-1]-grid.times[0])/(n-1)/1000,3)+' s step · '+
      (row.missing?'—':row.count)+(row.count===1?' signal':' signals')+' in span'+(grid.missing?' · '+grid.missing+' missing rows':'')+
      (row.responseBins?' · Shading follows filter response':'');
    contributors();
    host.dataset.measured=String(row.time);
  }
  function stop(){
    if(worker){worker.onmessage=worker.onerror=null;worker.terminate();worker=null;}
    pending(false);
  }
  let sourceNames=[],gridRevision;
  function begin(params){
    stop();config=params;axis=spectrumAxis(config);grid=row=null;
    list=[path,...config.sources.map(id=>paths.find(p=>p.id===id))];
    sourceNames=list.map(p=>{
      const name=ctx.graph.objects.get(p.from)?.name;
      return name&&list.filter(q=>q.from===p.from).length===1?name:p.name.split(' · ')[0];
    });
    contributors();
    chart.reset();delete host.dataset.measured;
    for(const field of [stat,power,epoch,summary,lo,hi,units])field.textContent='';
    stat.textContent='Computing in this browser…';
    optsTitle.textContent='Sources, receiver filter and display · '+list.length+' path'+(list.length!==1?'s':'');
    note('');requestTime=ctx.time();
    const {start,end}=ctx.project;
    const request={task:'init',config,start,end,time:requestTime,paths:list};
    const source=ctx.project;
    let manifest=radioRun(source,'spectrum',request,list);
    gridRevision=manifest.revision;
    radioSource(host,key=>['waterfall','samples'].includes(key)||!row?manifest:
      radioRun(source,'spectrum',{...request,time:row.time},request.paths),ctx,()=>({sampleUTC:row&&iso(row.time),axis}));
    worker=budgetWorker('/rf-spectrum-worker.mjs','Spectrum',{interactive:true});
    worker.onmessage=({data})=>{
      if(stopped||!host.isConnected)return;
      pending(false);
      if(data.error){note(data.error,true);if(!grid){stop();stat.textContent='No result';}return;}
      if(data.file){saveCsv(data.file,manifest.revision);note('');}
      else if(data.seek!=null){note('');ctx.seek(data.seek);}
      else {
        if(data.grid){
          const {times,data:values}=data.grid,{width,min,bins}=axis,unit=powerUnits[params.units];
          const run=manifest=radioRun(source,'spectrum',{...request,time:data.row.time},request.paths);
          gridRevision=run.revision;
          const name=path.name;
          // Build bin descriptors only when an analyst asks for the catalog.
          let fields;
          offerStudyFields(ctx,w,()=>fields??=studyFields(run,[{id:'waterfall',title:name,rows:times,time:t=>t,
            gapSeconds:Math.ceil((times.at(-1)-times[0])/(times.length-1))/1000,
            frame:'Spectrum · '+params.filter+' · '+width*1000+' kHz bins',
            columns:Object.fromEntries(Array.from({length:bins},(_,j)=>['bin-'+j,[
              (min+(j+.5)*width)+' MHz',unit,'nearest',(_,i)=>values[i*bins+j]]]))}]),header);
        }
        show(data);
      }
      pending(busy);
    };
    worker.onerror=()=>{stop();note('Spectrum worker could not load.',true);};
    pending(true);
    worker.postMessage(request);
  }
  form.onsubmit=e=>{
    e.preventDefault();
    try{begin(read());}catch(err){note(err.message,true);}
  };
  form.oninput=()=>note('Apply to update the display. CSV uses the displayed settings.');
  source.onchange=()=>{
    path=paths.find(p=>p.id===source.value);
    const previous=[config.id,...config.sources];
    const defaults=previous.includes(path.id)?
      {...config,id:path.id,sources:previous.filter(id=>id!==path.id)}:
      saved?.id===path.id?{...saved,sources:saved.sources.filter(id=>paths.some(p=>p.id===id&&p.to===path.to))}:
      receiverDefaults(path.id,path.profile);
    fill(defaults);begin(defaults);
  };
  // A floating pane can be replaced, closed, or torn down with the project.
  // Observe its two immediate containers, without polling or watching the charts.
  const disposal=new MutationObserver(()=>{
    if(host.isConnected)return;
    stopped=true;stop();chart.dispose();disposal.disconnect();
  });
  disposal.observe(w.shell,{childList:true});disposal.observe(w.shell.parentElement,{childList:true});
  w.sync=time=>{
    if(stopped||saving||!host.isConnected)return;
    if(graph!==ctx.graph){
      graph=ctx.graph;
      const changed=JSON.stringify(saved)!==JSON.stringify(ctx.project.workspace.spectrum);
      return openSpectrum(ctx,changed?undefined:path.id,changed?undefined:config);
    }
    if(!worker||busy||!grid||time===row?.time||time===requestTime)return;
    requestTime=time;
    send(time<grid.times[0]||time>grid.times.at(-1)?'slice':'row',time);
  };
  const first=options?.id===path.id?options:receiverDefaults(path.id,path.profile);
  const compatible=first.sources.filter(id=>paths.some(p=>p.id===id&&p.to===path.to));
  const params={...first,sources:compatible};
  fill(params);begin(params);
  if(compatible.length<first.sources.length)note('An unavailable source was removed. Check the selected paths.',true);
  else if(options&&!id&&options.id!==path.id)note('The saved path is unavailable. Showing the first compatible path.',true);
}
