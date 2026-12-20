import {budgetWorker} from './compute-settings.mjs';
import {rfPaths} from './rf-paths.mjs';
import {operationFields,operationFactors,tradeAxes,normalizeRFOperations,rfOperationsCost,complexSample,selectReceiverPaths} from './rf-operations-model.mjs';
import {scheduledFields} from './studio-schedule.mjs';
import {makeNode} from './studio-script.mjs';
import {newId} from './scenario-contract.mjs';
import {download} from './studio-plot.mjs';
import {csvTable} from './figures.mjs';
import {rfExport,rfFrame,propertyRows,caseChart,radioRun,radioSource} from './rf-export.mjs';
import {publishChannel} from './run-manifest.mjs';

const fmt=(v,digits=3)=>Number.isFinite(v)?v.toLocaleString('en-US',{maximumFractionDigits:digits}):'—';
const pct=v=>Number.isFinite(v)?fmt(100*v,1)+'%':'—';
const iso=t=>new Date(t).toISOString();
const stamp=t=>iso(t).slice(11,23);
const labels=['Delay · µs','Frequency shift · Hz','Receive azimuth · °'];
const units=['µs','Hz','°'];
const sid=x=>x.name.split(' · ').at(-1).split(' → ')[0];
const sum=a=>a.reduce((n,v)=>n+v,0);
const colors={setup:'#fac882',locked:'#86ddda',rejected:'#ff9288',overload:'#f38bd7'};
const qualified=q=>q.code==='locked'||q.code==='rejected'||q.code==='setup';
const rfColor='#799fef';
function timelineFigure(paths,bookings,first,last,seek){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const add=(tag,attrs,text,parent=svg)=>{
    const el=document.createElementNS(svg.namespaceURI,tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    if(text!=null)el.textContent=text;
    parent.append(el);
    return el;
  };
  const height=102+46*paths.length;
  svg.setAttribute('viewBox','0 0 840 '+height);svg.setAttribute('width','840');svg.setAttribute('height',height);
  svg.setAttribute('aria-label','Receiver schedule and RF qualification. Select a time bar to seek.');
  svg.setAttribute('font-family','monospace');svg.setAttribute('font-size',13);
  svg.setAttribute('fill','#b2cadd');
  const x=t=>158+664*(t-first)/(last-first);
  add('rect',{width:840,height,fill:'#06121f',rx:6});
  const day=t=>iso(t).slice(0,10)+' '+stamp(t);
  add('text',{x:13,y:24,fill:'#deedf6'},'Receiver schedule · UTC');
  add('text',{x:823,y:24,'text-anchor':'end'},day(first)+' – '+day(last));
  for(let i=0;i<=4;i++){
    const t=first+(last-first)*i/4;
    add('line',{x1:x(t),x2:x(t),y1:52,y2:height-40,stroke:'#274157'});
    add('text',{x:x(t),y:46,'text-anchor':i===0?'start':i===4?'end':'middle','font-size':12},stamp(t));
  }
  for(const [i,list] of bookings.entries()){
    const y=58+46*i,label=sid(paths[i]);
    const title=add('text',{x:13,y:y+19,fill:'#e3edf9'},label.length>13?label.slice(0,12)+'…':label);
    add('title',{},paths[i].name,title);
    for(const [j,s] of ['RF','Use'].entries()){
      add('text',{x:146,y:y+(j?25:9),'text-anchor':'end','font-size':11},s);
      add('rect',{x:158,y:y+(j?14:0),width:664,height:j?15:10,rx:2,fill:'#182e41'});
    }
    for(const q of list){
      if(!colors[q.code])continue;
      const attrs={x:x(q.start),width:Math.max(.6,x(q.end)-x(q.start))};
      if(qualified(q))add('rect',{...attrs,y,height:10,fill:rfColor});
      add('rect',{...attrs,y:y+14,height:15,fill:colors[q.code]});
      const text=label+' · '+q.reason+' · '+stamp(q.start)+' to '+stamp(q.end)+' UTC';
      const hit=add('rect',{...attrs,y,height:29,fill:'transparent',tabindex:0,role:'button',cursor:'pointer','aria-label':text});
      add('title',{},text,hit);
      hit.onclick=()=>seek(q.start);
      hit.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();seek(q.start);}};
    }
  }
  for(const [j,[key,label]] of [['rf','RF qualified'],['locked','Locked'],['setup','Setup'],['rejected','Unavailable'],['overload','Overload']].entries()){
    const x=16+j*166;
    add('rect',{x,y:height-25,width:11,height:11,rx:2,fill:colors[key]??rfColor});
    add('text',{x:x+18,y:height-15},label);
  }
  return svg;
}
function tabs(ctx,nav,items,initial,activate=()=>{}){
  const controls=new Map();
  const display=key=>{
    for(const [k,btn] of controls)btn.setAttribute('aria-pressed',String(k===key));
    activate(key);
  };
  for(const [key,text] of Object.entries(items))controls.set(key,ctx.btn(nav,text,()=>display(key)));
  display(initial);
  return display;
}
function table({el},host,headers,rows){
  const wrap=el(host,'div','','ro-table'),t=el(wrap,'table'),head=el(el(t,'thead'),'tr');
  for(const text of headers)el(head,'th',text);
  const body=el(t,'tbody');
  for(const row of rows){
    const tr=el(body,'tr');
    for(const value of row){
      const td=el(tr,'td');
      if(typeof value==='function')value(td);
      else td.textContent=value;
    }
  }
  return body;
}
function cards({el},host,items){
  const box=el(host,'div','','ro-cards');
  for(const [label,value] of items){
    const card=el(box,'div');
    el(card,'small',label);el(card,'strong',value);
  }
}
export function openRFOperations(ctx,id,{paired=false}={}){
  const {el,btn,select,input}=ctx,p=ctx.project,g=ctx.graph;
  const w=ctx.windowFor('rf-operations','Receiver operations & uncertainty','wide'),host=w.body;
  const paths=rfPaths(p),saved=p.workspace.rfOperations;
  if(!paths.length){
    el(host,'p','Create an RF link with a receiving endpoint to inspect receiver capacity and simulated observations.');
    btn(host,'Insert RF link…',()=>{w.close();ctx.command('rfLink');},'primary');
    return;
  }
  const node=key=>g.objects.get(key);
  const {defaults,chosen:initial,stale,target,reset}=selectReceiverPaths(paths,id??ctx.selected,saved,node);
  const receiverName=path=>node(path.receiverId??path.to)?.name??path.to;
  let chosen=initial;
  const preset=stale?{}:(saved??{});
  const form=el(host,'div','','ro-form'),nav=el(form,'div','','ro-tabs');
  const sections=Object.fromEntries(['hardware','samples','trade'].map(k=>[k,el(form,'section')]));
  const controls=el(host,'div','','ro-actions'),results=el(host,'div','','ro-results');
  const fields={};
  const note=(text,error=false)=>{w.notice.textContent=text;w.notice.classList.toggle('sd-warning',error);};
  const fresh=()=>{if(ctx.graph!==g)throw Error('Scenario changed. Reopen receiver operations.');};
  const settings=(group,title,keys,help,open=true)=>{
    const section=el(group,'details');section.open=open;
    el(section,'summary',title);
    const grid=el(section,'div','','ro-grid');
    for(const k of keys.split(' ')){
      const [label,def,min,max,int]=operationFields[k];
      const f=fields[k]=input(grid,label,k,preset[k]??(k==='step'?Math.max(1,Math.ceil((p.end-p.start)/2500000)):def),'number',{min,max});
      if(int)f.step=1;
    }
    if(help)el(section,'p',help);
    return section;
  };
  const hardware=sections.hardware;
  const introduction=el(hardware,'div','','ro-title');
  el(introduction,'strong','Paths in priority order');
  const pathCount=el(introduction,'small');
  const list=el(hardware,'div','','ro-picker');
  function rebuild(){
    list.replaceChildren();
    pathCount.textContent=chosen.length+' of '+paths.length;
    const ranks=new Map(chosen.map((r,i)=>[r,i]));
    for(const path of [...chosen,...paths.filter(r=>!ranks.has(r))]){
      const line=el(list,'div','','ro-path'),name=el(line,'label');
      const check=el(name,'input');check.type='checkbox';check.checked=ranks.has(path);check.name='includePath';check.value=path.id;
      const title=path.receiverId?receiverName(path)+' · '+path.name:path.name;
      const text=el(name,'span',title);text.title=title;
      el(line,'small',path.profile.rxMHz+' MHz');
      const index=ranks.get(path)??-1;
      check.onchange=()=>{
        if(check.checked)chosen.push(path);else chosen.splice(index,1);
        rebuild();invalidate();
      };
      if(index>=0){
        for(const [dir,label] of [[-1,'↑'],[1,'↓']]){
          const b=btn(line,label,()=>{
            const target=index+dir;
            [chosen[target],chosen[index]]=[path,chosen[target]];rebuild();invalidate();
          });
          b.setAttribute('aria-label','Move '+path.name+(dir<0?' up':' down'));
          b.disabled=!chosen[index+dir];
        }
      }
    }
  }
  rebuild();
  const pick=el(hardware,'div','','sd-actions');
  btn(pick,'All at receiver',()=>{chosen=[...defaults];rebuild();invalidate();});
  btn(pick,'Clear paths',()=>{chosen=[];rebuild();invalidate();});
  el(pick,'small',receiverName(target));
  const grid=el(hardware,'div','','ro-pair');
  const pool=select(grid,'Share hardware by','pool',{receiver:'Receiver · fallback to platform',platform:'Receiving platform',path:'Independent paths'},preset.pool);
  const events=[...g.objects.values()].filter(n=>['condition','interval'].includes(n.type)&&!n.owner);
  const gate=select(grid,'Availability · optional','gate',{'':'Entire window',...Object.fromEntries(events.map(n=>[n.id,n.name]))},preset.gate);
  if(preset.gate&&!events.some(n=>n.id===preset.gate))gate.add(new Option('Unavailable · choose again',preset.gate,true,true));
  const date=(label,k,v)=>input(grid,label,k,iso(v).slice(0,-1),'datetime-local',{step:.001,min:iso(p.start).slice(0,-1),max:iso(p.end).slice(0,-1)});
  const start=date('Start · UTC','start',Math.max(p.start,preset.start??p.start));
  const end=date('End · UTC','end',Math.min(p.end,preset.end??p.end));
  const legConstraints=select(hardware,'Per-path availability','legConstraints',{
    radio:'Link budget only',hop:'Also require each hop’s geometry and constraint'
  },preset.legConstraints?'hop':'radio');
  el(hardware,'p','Hop constraints apply each link’s range, elevation and assigned event at reception UTC. Availability above applies to every selected path. Select a chain there to require end-to-end service and its minimum duration.');
  settings(hardware,'Receiver limits','channels spanMHz step tuneLow tuneHigh lossDb',
    'Zero span is unrestricted. Full channel filters must fit within tuning limits and shared span. Existing bookings keep priority. Choose an availability event to apply additional constraints.');
  const limits=settings(hardware,'Lock, recovery and budgets','retune acquire recover energyWh loadW storageMB recordMbps',
    'Zero energy or storage limit is unbounded. Retuning applies when a channel changes frequency. Setup consumes power. Passive logging consumes storage only. Data links use modeled goodput. Budgets apply separately to each pool.',false);
  const overload=select(limits,'Overload recovery scope','overloadScope',{path:'Affected path',pool:'Shared receiver pool'},preset.overloadScope);
  const samples=sections.samples;
  const mode=select(samples,'Observation products','observationMode',{
    all:'Observations and simultaneous differences',single:'Path observations only',none:'Scheduling only · omit calibration'
  },preset.observationMode??'all');
  const clocks=p.workspace.pnt?.clocks??[],stored=preset.oscillator;
  const oscillator=select(samples,'Receiver oscillator','oscillator',{
    '':'Manual errors only',...(stored?{saved:'Saved snapshot · '+stored.name}:{}),
    ...Object.fromEntries(clocks.map(c=>['clock-'+c.id,'PNT · '+c.name]))
  },stored?'saved':'');
  el(samples,'p','Apply a clock in Navigation & timing to make its profile available here. A profile adds one free oscillator per resource pool to the errors below. It shifts timestamps and apparent frequency on simulated observations only. Settings capture a copy.','sd-hint');
  settings(samples,'Simulated calibration source','sampleS periodS dutyPct detectPct falsePct missingPct',
    'Synthetic observations sample locked intervals. The burst pattern starts at the analysis epoch. Detection and false-alarm percentages are assumed per on and off sample. They do not change channel reservations.');
  settings(samples,'Clock and measurement errors','clockUs driftPpm offsetHz driftHzS delaySigma frequencySigma angleSigma commonPct fitCount',
    'Drift starts at the analysis epoch. Shared variance correlates simultaneous timing and frequency errors. Local linear estimates use observed samples within the same lock, with at least three valid points.');
  settings(samples,'Complex tone preview','iqCount iqRate iqTone',
    'Generate normalized I/Q samples of a test tone at the selected observation’s modeled signal-to-noise-plus-interference ratio. Noise is white and Gaussian.',false);
  const trade=sections.trade;
  const cases=el(trade,'div','','ro-pair');
  const axis=select(cases,'Vary across cases','axis',Object.fromEntries(tradeAxes.map(k=>[k,operationFields[k][0]])),preset.axis);
  const levels=input(cases,'Other values · comma separated','levels',preset.levels?.join(', ')??'2, 3','text',{required:false});
  axis.onchange=()=>{levels.value='';};
  settings(trade,'Joint requirement','requirement draws seed',
    'The baseline is included. A draw passes only when every selected path has the required locked time. The same random inputs are used in all cases. The seed also controls simulated observations.');
  settings(trade,'Error model','sharedSigma pathSigma noiseSigma fadeSigma fadeSeconds pointingSigma',
    'Gaussian power offsets apply across all paths, to each path, and to thermal noise per receiver pool. A correlated fade varies over time per path. The additional pool pointing loss is a half-normal dB proxy. Zero removes a term.');
  settings(trade,'Tuning, attitude and weather','oscillatorSigma driftSigma attitudeSigma weatherSigma',
    'One tuning offset and drift per pool shift its filters. Rotations about two axes change the desired arrival direction. Tracking may compensate. Ground sites share a rain and cloud loss multiplier with the specified coefficient of variation. Zero disables each term.');
  const navItems={hardware:'Channels',samples:'Observations',trade:'Uncertainty'};
  tabs(ctx,nav,navItems,'hardware',key=>{
    for(const [k,section] of Object.entries(sections))section.hidden=k!==key;
  });
  const read=()=>{
    fresh();
    if(!chosen.length)throw Error('Select at least one RF path.');
    if(gate.value&&!events.some(n=>n.id===gate.value))throw Error('Select an available event or choose Entire window.');
    const vals=levels.value.trim()?levels.value.split(',').map(s=>s.trim()?Number(s):NaN):[];
    const raw={ids:chosen.map(path=>path.id),pool:pool.value,gate:gate.value,legConstraints:legConstraints.value==='hop',start:start.valueAsNumber,end:end.valueAsNumber,observationMode:mode.value,
      oscillator:oscillator.value==='saved'?stored:clocks.find(c=>'clock-'+c.id===oscillator.value),
      axis:axis.value,levels:vals,overloadScope:overload.value,...Object.fromEntries(Object.entries(fields).map(([k,f])=>[k,f.valueAsNumber]))};
    if(raw.start<p.start||raw.end>p.end)throw Error('Choose a UTC window inside the scenario.');
    return normalizeRFOperations(raw);
  };
  let worker,serial=0,last;
  const estimate=el(host,'p','','sd-hint');
  host.insertBefore(estimate,controls);
  function describe(cost){
    const n=v=>v.toLocaleString('en-US');
    return n(cost.evaluations)+' RF evaluations · '+n(cost.allocations)+' schedules · up to '+n(cost.observations)+
      ' samples, '+n(cost.differences)+' differences · ~'+n(cost.memoryMiB)+' MiB';
  }
  function refreshCost(){
    try{
      const c=read();
      estimate.textContent='Operations · '+describe(rfOperationsCost(chosen,c))+
        '. Paired study · '+describe(rfOperationsCost(chosen,c,true))+'. Estimates exclude additional event refinements.';
    }catch(e){estimate.textContent=e.message;}
  }
  function idle(){
    serial++;worker?.terminate();worker=null;
    form.inert=false;run.disabled=study.disabled=save.disabled=false;cancel.hidden=true;
  }
  function invalidate(){
    refreshCost();
    if(last){results.replaceChildren();last=null;note('Settings changed. Run again to update results.');}
  }
  form.oninput=form.onchange=invalidate;
  refreshCost();
  const launch=async trades=>{
    try{
      const c=read(),cost=rfOperationsCost(chosen,c,trades);
      if(cost.large&&!window.confirm(describe(cost)+'. Runtime and memory depend on link transitions and browser limits. You can omit calibration products under Observations. Continue?'))return;
      idle();const token=serial;
      last=null;results.replaceChildren();form.inert=true;
      run.disabled=study.disabled=save.disabled=true;cancel.hidden=false;
      note(c.gate||c.legConstraints?'Computing availability…':'Evaluating RF paths locally…');
      const intervals=async id=>(await ctx.compute({id,mode:'intervals',stepSeconds:Math.max(.1,c.step)},p)).yes;
      const windows=c.gate?await intervals(c.gate):null;
      const legWindows=c.legConstraints?[]:null;
      if(legWindows)for(const path of chosen){
        if(token!==serial)return;
        const key=path.id.slice(0,-4);
        legWindows.push(await intervals(key+(g.objects.has(key+'constraint')?'constraint':'geometry')));
      }
      if(token!==serial)return;
      fresh();
      const request={paths:chosen,settings:c,trades,gate:windows,legWindows};
      const manifest=radioRun(p,'operations',request,chosen,[c.gate]);
      const job=worker=budgetWorker('/rf-operations-worker.mjs','RF operations',{workerMiB:cost.memoryMiB});
      job.onmessage=({data})=>{
        if(job!==worker)return;
        if(data.progress!=null){note('Local worker · '+Math.round(100*data.progress)+'%');return;}
        idle();
        if(data.error){note(data.error,true);return;}
        last=data.result;
        note(trades?'Completed '+last.trade.rows.length+' paired cases · seed '+c.seed:'Completed locally · reception epoch · seed '+c.seed);
        radioSource(results,manifest);
        offerStudyFields(ctx,w,studyFields(manifest,last.allocation.stats.map((s,i)=>({
          id:'allocation-'+i,title:s.name??chosen[i].name,summary:s,columns:{
            visibleS:['Visible','s'],qualifiedS:['Qualified','s'],occupiedS:['Occupied','s'],allocatedS:['Allocated','s'],
            recordedMB:['Recorded','MB'],deliveredMB:['Delivered','MB'],energyWh:['Energy','Wh']}
        }))),controls);
        drawResults(ctx,w,results,last,chosen,trades,fresh,windows,legWindows,manifest);
        results.scrollIntoView({block:'start'});
      };
      job.onerror=e=>{idle();note(e.message||'Receiver worker could not load.',true);};
      job.postMessage(request);
    }catch(error){idle();note(error.message,true);}
  };
  const run=btn(controls,'Run operations',()=>launch(false),'primary');run.id='rf-op-run';
  const study=btn(controls,'Run paired study',()=>launch(true));study.id='rf-op-trade';
  const cancel=btn(controls,'Stop',()=>{idle();note('Stopped.');});cancel.hidden=true;
  const save=btn(controls,'Save settings',async()=>{
    try{
      const c=read(),copy=structuredClone(ctx.snapshot());copy.workspace.rfOperations=c;
      await ctx.change(copy,chosen[0].owner,'Saved receiver operations settings');w.close();
      openRFOperations(ctx,chosen[0].id);
    }catch(error){note(error.message,true);}
  });
  save.id='rf-op-save';
  btn(controls,'Settings ↑',()=>{host.scrollTop=0;});
  const observer=new MutationObserver(()=>{
    if(!host.isConnected){idle();observer.disconnect();}
    else if(ctx.graph!==g&&!host.inert){
      idle();host.inert=true;results.replaceChildren();note('Scenario changed. Reload the current RF paths. ',true);
      btn(w.notice,'Reload paths',()=>openRFOperations(ctx,chosen[0]?.id));
    }
  });
  observer.observe(w.shell.parentElement,{childList:true,subtree:true});
  if(stale)note('A saved path no longer exists. Review the selected paths and save again.',true);
  else if(saved&&reset)note('Selected paths for '+receiverName(target)+'. Other saved settings restored.');
  else if(saved)note('Saved settings restored. Run to recompute from the current scenario.');
  else note('Receiver-level calculation. Select an availability event to include route or schedule constraints.');
  if(paired&&saved&&!stale&&!reset)return launch(true);
}

function groupedRows(header,groups,values,format){
  let count=0;
  const stops=groups.map(group=>count+=values(group).length);
  return {header,count,rowAt:j=>{
    let lo=0,hi=groups.length;
    while(lo<hi){
      const mid=Math.floor((lo+hi)/2);
      if(j<stops[mid])hi=mid;else lo=mid+1;
    }
    const group=groups[lo],i=j-(stops[lo-1]??0);
    return format(values(group)[i],group,lo,i);
  }};
}
import {studyFields,offerStudyFields} from './study-outputs.mjs';
function drawResults(ctx,w,host,result,paths,trades,fresh,gate,legWindows,manifest){
  const {el,btn,select}=ctx,{settings:c,allocation:a,observations:o,trade}=result;
  const csv=async(filename,rows)=>{
    if(rows.rowAt){
      const {header,count,rowAt}=rows;
      if(count*header.length>=250000){
        const {openExport}=await import('./studio-export.mjs');
        return openExport({title:'RF · '+filename,filename:'RF-'+filename,rows,metadata:{run:{...manifest,state:'frozen'}}});
      }
      rows=[header,...Array.from({length:count},(_,i)=>rowAt(i))];
    }
    download(csvTable(rows),'RF-'+filename+'-'+manifest.revision+'.csv','text/csv');
  };
  const bar=el(host,'div','','ro-tabs'),body=el(host,'div');
  const checks={timeline:'Channel timeline',...(o?{observations:'Calibration'}:{}),...(trades?{trade:'Trade results'}:{})};
  const ids=Object.fromEntries(paths.map((path,i)=>[i,path.name]));
  const settingsExport={label:'Run settings',source:()=>({rows:propertyRows({modelVersion:result.modelVersion,...c})})};
  const saveNodes=async(nodes,id,title,pin=false)=>{
    fresh();const p=structuredClone(ctx.snapshot());
    p.workspace.rfOperations=c;p.lab??=structuredClone(ctx.graph.lab);
    for(const node of nodes)publishChannel(p.lab,node,manifest,node.name);
    await ctx.change(p,id,title);
    if(pin)ctx.pin(id);
    w.close();
  };
  function timeline(){
    cards(ctx,body,[['Receiver time',fmt(a.unionS)+' s'],['Channel total',fmt(sum(a.stats.map(s=>s.allocatedS)))+' s'],
      ['Energy',fmt(sum(a.stats.map(s=>s.energyWh)),5)+' Wh'],['Recorded',fmt(sum(a.stats.map(s=>s.recordedMB)))+' MB']]);
    const windows=a.bookings.flat().filter(row=>colors[row.code]);
    let figure;
    if(windows.length){
      const first=windows.reduce((t,q)=>Math.min(t,q.start),Infinity),last=windows.reduce((t,q)=>Math.max(t,q.end),-Infinity);
      const extent=select(body,'Timeline range','timelineRange',{fit:'Fit opportunities',full:'Full analysis window'},'fit');
      const chart=el(body,'div','','ro-chart');
      extent.onchange=()=>{
        const full=extent.value==='full';
        figure=timelineFigure(paths,a.bookings,full?c.start:first,full?c.end:last,t=>ctx.seek(t));
        chart.replaceChildren(figure);
      };
      extent.onchange();
      el(body,'p','RF shows when the link meets receiver requirements. Use shows setup and lock after '+(c.legConstraints?'hop constraints, ':'')+'availability and resource limits. Select a bar to seek.');
    }else el(body,'p','No receiver opportunities. Inspect the status table for geometry and RF loss reasons.','sd-warning');
    table(ctx,body,['Path','Visible · s','RF · s','Occupied · s','Locked · s','Delivery · MB','Energy · Wh'],
      a.stats.map((s,i)=>[sid(paths[i]),fmt(s.visibleS),fmt(s.qualifiedS),fmt(s.occupiedS),fmt(s.allocatedS),paths[i].profile.service==='passive'?'—':fmt(s.deliveredMB),fmt(s.energyWh,5)]));
    const row=el(body,'div','','sd-actions'),scope=select(row,'Inspect path','inspectPath',ids,'0');
    const publish=btn(row,'Pin locked intervals',async()=>{
      const i=Number(scope.value);
      const rows=a.byPath[i].map(r=>({...r,index:i,accepted:true}));
      const {nodes,id}=scheduledFields({start:ctx.project.start,tasks:a.stats,rows},i);
      await saveNodes(nodes,id,'Pinned receiver lock snapshot',true);
    });
    const times=(items,filter=()=>true)=>[
      ['path','pool','start_utc','end_utc','channel','state','reason','duration_s','recorded_MB','energy_Wh','RF_qualified'],
      ...items.filter(filter).map(q=>[paths[q.path].name,a.stats[q.path].pool,iso(q.start),iso(q.end),q.channel,q.code,q.reason,(q.end-q.start)/1000,q.dataMB,q.energyWh,qualified(q)])
    ];
    btn(row,'Schedule CSV',()=>csv('operations',times(a.bookings.flat())));
    rfExport(body,'Receiver timeline',{
      schedule:{label:'All paths · schedule and chart',source:()=>({rows:times(a.bookings.flat()),visual:figure})},
      allocation:{label:'All paths · resource totals',source:()=>({rows:[
        ['path','id','pool','visible_s','RF_qualified_s','occupied_s','locked_s','RF_without_lock_s','recorded_MB','delivered_MB','energy_Wh'],
        ...a.stats.map((s,i)=>[s.name,s.id,s.pool,s.visibleS,s.qualifiedS,s.occupiedS,s.allocatedS,Math.max(0,s.qualifiedS-s.allocatedS),
          s.recordedMB,paths[i].profile.service==='passive'?null:s.deliveredMB,s.energyWh])
      ]})},
      lock:{label:'All paths · locked intervals',source:()=>({rows:times(a.bookings.flat(),q=>q.code==='locked')})},
      losses:{label:'RF qualified without lock',source:()=>({rows:times(a.bookings.flat(),q=>qualified(q)&&q.code!=='locked')})},
      selected:{label:'Inspected path · schedule',source:()=>({rows:times(a.bookings[+scope.value])})},
      settings:settingsExport
    });
    const box=el(body,'div');
    function detail(){
      box.replaceChildren();
      const i=Number(scope.value),records=a.bookings[i];
      publish.disabled=!a.byPath[i].length;
      el(box,'p','Timeline bars seek to the event. Published intervals are fixed offsets from scenario start. All paths use the receiver clock. Energy and storage limits apply per pool.');
      el(box,'div',Object.entries(a.stats[i].reason).map(([key,s])=>key+' · '+fmt(s)+' s').join('   /   '),'ro-hint');
      table(ctx,box,['Open · UTC','Close · UTC','State','Channel','Seconds'],records.slice(0,120).map(q=>[
        td=>btn(td,stamp(q.start),()=>ctx.seek(q.start)),stamp(q.end),q.reason,q.channel??'—',fmt((q.end-q.start)/1000)]));
      if(records.length>120)el(box,'p','Showing the first 120 segments. The CSV contains the entire schedule.');
    }
    scope.onchange=detail;detail();
  }
  function calibration(){
    const chooser=el(body,'div','','ro-pair');
    const path=select(chooser,'Receiver path','samplePath',ids,'0');
    const variable=select(chooser,'Observable','quantity',Object.fromEntries(labels.entries()),'1');
    const mode=select(chooser,'Residual series','calibrationSeries',{observed:'Observed − truth',fitted:'Estimate − truth',both:'Show both'},'observed');
    const limits=select(chooser,'Vertical range','residualRange',{auto:'Fit visible values',all:'Shared across paths',manual:'Fixed symmetric range'},'auto');
    const manual=ctx.input(chooser,'Half range · selected units','residualHalfRange',1,'number',{min:.000000001,max:1e12});
    function observations(){
      const fields=['delay_us','frequency_Hz','bearing_deg'].flatMap(k=>['truth_','observed_','estimate_','half95_'].map(s=>s+k));
      return groupedRows(['path','utc','outcome',...fields,'lock_window','SINR_dB'],o.series,s=>s.records,(r,s,i)=>{
        return [paths[i].name,iso(r.time),r.status,...[0,1,2].flatMap(k=>[r.truth?.[k],r.observed?.[k],r.fit?.[k]?.value,r.fit?.[k]?.half95]),r.window+1,r.snrDb];
      });
    }
    const differences=()=>groupedRows(
      ['a','b','utc','delta_us','delta_Hz','delta_deg','timing_error_us','frequency_error_Hz','angle_error_deg','timing_sigma_us','frequency_sigma_Hz','angle_sigma_deg'],
      o.pairs,pair=>pair.matches,(r,pair)=>[paths[pair.i].name,paths[pair.j].name,iso(r.time),...r.observed,...r.err,...pair.sigma]
    );
    const allObservations={label:'All paths · observations and fits',source:()=>({rows:observations()})};
    const stats={label:'All paths · error statistics',source:()=>({rows:[
      ['path','observable','detected','missed','quiet','false_alarms','missing','bias','RMS','fit_RMS','fitted_samples','inside_95_band_pct'],
      ...o.series.flatMap((s,i)=>s.metrics.map((r,k)=>[paths[i].name,labels[k],s.counts.detected,s.counts.missed,s.counts.quiet,s.counts.falseAlarm,s.counts.missing,
        r.bias,r.rms,r.fitRms,r.fitted,r.within==null?null:r.within*100]))
    ]})};
    const box=el(body,'div');
    function show(){
      box.replaceChildren();
      const i=Number(path.value),k=Number(variable.value),series=o.series[i];
      manual.parentElement.hidden=limits.value!=='manual';
      if(limits.value==='manual'&&!manual.checkValidity()){
        el(box,'p','Enter a positive range in '+units[k]+'.','sd-warning');return;
      }
      const {detected,missed,quiet,falseAlarm,missing}=series.counts;
      if(!series.records.length){
        el(box,'p','No observation instants during lock. Inspect the timeline, shorten the cadence or change the receiver limits.','sd-warning');
        rfExport(box,'Calibration',{observations:allObservations,statistics:stats,settings:settingsExport});
        return;
      }
      cards(ctx,box,[['Detected',detected+' / '+(detected+missed)],['False alarms',falseAlarm+' / '+(quiet+falseAlarm)],
        ['Missing',String(missing)],['Fits',String(series.metrics[k].fitted)]]);
      table(ctx,box,['Observable','Bias','Raw RMS','Fit RMS','In 95% band'],series.metrics.map((r,h)=>[labels[h],fmt(r.bias),fmt(r.rms),fmt(r.fitRms),pct(r.within)]));
      const chart=el(box,'div','','ro-plot');
      const sample=series.records.filter(r=>Number.isFinite(r.observed?.[k]));
      const residual=(r,fit=false)=>{
        const x=fit?r.fit?.[k]?.value:r.observed?.[k],y=r.truth?.[k];
        if(!Number.isFinite(x)||!Number.isFinite(y))return null;
        return k===2?angleDiff(x,y):x-y;
      };
      let visual;
      if(sample.length){
        const canvas=el(chart,'canvas');canvas.width=1000;canvas.height=220;canvas.setAttribute('aria-label','Calibration residuals in '+units[k]);
        const pen=canvas.getContext('2d'),scaleRows=limits.value==='all'?o.series:[series];
        const seriesShown=mode.value==='both'?[false,true]:[mode.value==='fitted'];
        let limit=.000001;
        if(limits.value==='manual')limit=manual.valueAsNumber;
        else for(const s of scaleRows)for(const r of s.records)for(const fit of seriesShown)limit=Math.max(limit,Math.abs(residual(r,fit)??0));
        let clipped=0;
        pen.strokeStyle='#2b455c';pen.beginPath();pen.moveTo(0,110);pen.lineTo(1000,110);pen.stroke();
        const x=t=>6+988*(t-sample[0].time)/Math.max(1,sample.at(-1).time-sample[0].time);
        for(const fit of seriesShown){
          pen.fillStyle=fit?'#ffcf80':'#83e2e0';
          for(const r of sample){
            const v=residual(r,fit);
            if(v!=null&&Math.abs(v)>limit)clipped++;
            else if(v!=null)pen.fillRect(x(r.time)-2,108-99*v/limit,5,5);
          }
        }
        const scale=el(chart,'div','','ro-title');
        const title=mode.value==='both'?'Cyan observed · gold fit':mode.selectedOptions[0].text;
        el(scale,'small',stamp(sample[0].time));el(scale,'span',title+' · ±'+fmt(limit,6)+' '+units[k]);el(scale,'small',stamp(sample.at(-1).time));
        if(mode.value!=='observed'&&!series.metrics[k].fitted)el(chart,'p','Insufficient observations for a local fit.','sd-warning');
        if(clipped)el(chart,'p',clipped+' points outside the displayed range. The data export retains all samples.','sd-warning');
        visual=rfFrame(canvas,sid(paths[i])+' · '+labels[k]+' residuals · '+title,
          iso(sample[0].time)+' – '+iso(sample.at(-1).time)+' · ±'+fmt(limit,6)+' '+units[k]);
      }else el(chart,'p','No valid measurements of this observable during lock.','sd-warning');
      el(box,'p','True values are withheld from the local observation fit. The approximate 95% bands describe random scatter around a line. Bias, drift or sharp motion can reduce coverage. No fit is shown with fewer than three observations.');
      const actions=el(box,'div','','sd-actions');
      function publish(label,source,values){
        const control=btn(actions,label,async()=>{
          const id='obs-'+newId().slice(0,10);
          const node=makeNode(id,'measurements',{name:(source+' · '+sid(paths[i])+' · '+labels[k]).slice(0,75),
            params:{source:'RF calibration · seed '+c.seed,frame:'Receiver · synthetic',unit:units[k],interpolation:'exact',
              csv:values.map(([t,v])=>iso(t)+','+v).join('\n')}});
          await saveNodes([node],id,'Saved receiver measurements');
        });
        control.disabled=!values.length;
      }
      publish('Add observed series','Observation',sample.map(r=>[r.time,r.observed[k]]));
      publish('Add fitted series','Estimate',sample.filter(r=>Number.isFinite(r.fit?.[k]?.value)).map(r=>[r.time,r.fit[k].value]));
      btn(actions,'Observations CSV',()=>csv('observations',observations()));
      const tone=()=>{
        const s=sample[Math.floor(sample.length/2)];
        return {header:['instant_utc','modeled_SINR_dB','time_us','I','Q'],count:c.iqCount,rowAt:i=>{
          const r=complexSample(c,s.snrDb,i);
          return [iso(s.time),s.snrDb,r.us,r.i,r.q];
        }};
      };
      const iq=btn(actions,'Tone I/Q CSV',()=>csv('test-tone',tone()));
      iq.disabled=!sample.length||!Number.isFinite(sample[Math.floor(sample.length/2)]?.snrDb);
      iq.title='Synthetic baseband test tone at the middle valid observation';
      rfExport(box,'Calibration',{
        observations:allObservations,
        residuals:{label:'Selected observable · residuals and plot',source:()=>({
          visual,rows:{header:['path','utc','outcome','observable','unit','truth','observed','estimate','half95','observed_error','estimate_error'],
            count:series.records.length,rowAt:j=>{
              const r=series.records[j];
              return [paths[i].name,iso(r.time),r.status,labels[k],units[k],r.truth?.[k],r.observed?.[k],r.fit?.[k]?.value,r.fit?.[k]?.half95,residual(r),residual(r,true)];
            }}
        })},statistics:stats,
        tone:!iq.disabled&&{label:'Synthetic test tone · I/Q',source:()=>({rows:tone()})},
        differences:o.pairs.length&&{label:'Simultaneous differences',source:()=>({rows:differences()})},
        settings:settingsExport
      });
      if(o.pairs.length){
        el(box,'h3','Simultaneous observations');
        el(box,'p','A minus B at matched receiver epochs. The expected standard deviation describes random error. Bearings are in separate local frames. Empty pairs have no shared detections.');
        table(ctx,box,['A / B','Samples','Expected σ','RMS residual'],o.pairs.map(r=>[
          paths[r.i].name+' / '+paths[r.j].name,r.matches.length,fmt(r.sigma[k]),
          fmt(rms(r.matches.map(q=>q.err[k]).filter(Number.isFinite)))]));
        btn(box,'Differences CSV',()=>csv('differences',differences()));
      }
      table(ctx,box,['UTC','Outcome','Truth','Observed','Estimate','±95%'],series.records.slice(0,100).map(r=>[
        td=>btn(td,stamp(r.time),()=>ctx.seek(r.time)),r.status,fmt(r.truth?.[k]),fmt(r.observed?.[k]),fmt(r.fit?.[k]?.value),fmt(r.fit?.[k]?.half95)
      ]));
      if(series.records.length>100)el(box,'p','First 100 samples shown. Export for all observation epochs.');
    }
    path.onchange=variable.onchange=mode.onchange=limits.onchange=manual.oninput=show;show();
  }
  function tradeResults(){
    const {rows,axis,factors}=trade;
    el(body,'h3',operationFields[axis][0]);
    el(body,'p','Joint success requires '+fmt(c.requirement)+' s of lock on each of '+paths.length+' paths in the same draw. The range is the 95% Wilson interval for that probability.');
    table(ctx,body,['Case','Joint pass','95% interval','P05 · s','P50 · s','P95 · s','Best share'],
      rows.map((r,i)=>[(i?'':'Base · ')+fmt(r.value),pct(r.probability),r.ci.map(pct).join(' – '),fmt(r.p05),fmt(r.median),fmt(r.p95),pct(r.winShare)]));
    const figure=caseChart(ctx,body,operationFields[axis][0],rows,{
      joint:{label:'Joint pass · %',span:'95% Wilson interval',percent:true,data:r=>[100*r.probability,...r.ci.map(v=>100*v)]},
      shortest:{label:'Shortest lock · s',span:'Median and P05–P95',data:r=>[r.median,r.p05,r.p95]},
      wins:{label:'Best share · %',percent:true,data:r=>[100*r.winShare]}
    });
    el(body,'p','Percentiles use the shortest locked time among paths. Best share counts wins on that same measure, splitting ties evenly. All cases use the same draws.');
    const caseList=select(body,'Inspect case','inspectCase',Object.fromEntries(rows.map((r,i)=>[i,operationFields[axis][0]+' · '+r.value+(i?'':' · baseline')])),'0');
    const panel=el(body,'div');
    function detail(){
      const r=rows[Number(caseList.value)];
      panel.replaceChildren();
      table(ctx,panel,['Path','Nominal · s','Median · s','Meets minimum'],r.perPath.map((item,i)=>[
        sid(paths[i]),fmt(r.nominal[i]),fmt(item.median),td=>{
          const bar=el(td,'meter');bar.min=0;bar.max=1;bar.value=item.probability;td.append(' '+pct(item.probability));
        }]));
      el(panel,'h3','Input correlations');
      el(panel,'div',r.drivers.map(m=>operationFactors[m.name][0]+' · '+fmt(m.r)).join('   /   ')||'No varying input or outcome.','ro-hint');
      el(panel,'p','Pearson correlation with shortest lock time uses the realized input averages. It can miss nonlinear effects. Seed '+c.seed+' · '+c.draws+' draws per case.');
    }
    caseList.onchange=detail;detail();
    const actions=el(body,'div','','sd-actions');
    const cases=()=>[
      [axis,'draws','seed','required_s','joint_pass_pct','ci_low_pct','ci_high_pct','shortest_p05_s','shortest_p50_s','shortest_p95_s','best_share_pct',...paths.map(p=>p.name+' / nominal s')],
      ...rows.map(r=>[r.value,c.draws,c.seed,c.requirement,r.probability*100,...r.ci.map(n=>n*100),r.p05,r.median,r.p95,r.winShare*100,...r.nominal])
    ];
    const draws=()=>groupedRows(
      [axis,'seed','draw','shortest_s','joint_success',...Object.keys(factors[0]).map(k=>k+'_'+operationFactors[k][1]),...paths.map(p=>p.name+' / lock s')],
      rows,r=>r.shortest,(s,r,i,j)=>[r.value,c.seed,j+1,s,Number(s+1e-9>=c.requirement),...Object.values(factors[j]),...r.seconds.map(x=>x[j])]
    );
    btn(actions,'Study CSV',()=>csv('operating-cases',cases()));
    btn(actions,'Draws CSV',()=>csv('operating-draws',draws()));
    btn(actions,'Study JSON',()=>download(JSON.stringify({...result,inputs:{paths,gate,legWindows},run:{...manifest,state:'frozen'}}),
      'RF-operations-'+manifest.revision+'.json','application/json'));
    rfExport(body,'Paired study',{
      cases:{label:'All cases · results and plot',source:()=>({rows:cases(),visual:figure()})},
      draws:{label:'All draws and inputs',source:()=>({rows:draws()})},
      paths:{label:'Per-path results by case',source:()=>({rows:[
        [axis,'path','nominal_s','median_s','required_s','meets_requirement_pct'],
        ...rows.flatMap(r=>r.perPath.map((p,i)=>[r.value,paths[i].name,r.nominal[i],p.median,c.requirement,100*p.probability]))
      ]})},
      correlations:{label:'Input correlations by case',source:()=>({rows:[
        [axis,'factor','input_unit','correlation_with_shortest_lock'],
        ...rows.flatMap(r=>r.drivers.map(v=>[r.value,...operationFactors[v.name],v.r]))
      ]})},settings:settingsExport
    });
    el(body,'p','Study JSON includes path profiles, site coordinates, trajectories and availability intervals to reproduce the inputs. Keep it with the scenario.');
  }
  tabs(ctx,bar,checks,trades?'trade':'timeline',key=>{
    body.replaceChildren();
    if(key==='timeline')timeline();else if(key==='observations')calibration();else tradeResults();
  });
}
const rms=values=>values.length?Math.sqrt(sum(values.map(v=>v*v))/values.length):null;
const angleDiff=(a,b)=>((a-b+540)%360)-180;
