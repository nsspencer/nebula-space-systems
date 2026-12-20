import {budgetWorker} from './compute-settings.mjs';
import {makeAntenna,antennaSettings,rfPaths} from './rf-paths.mjs';
import {newId} from './scenario-contract.mjs';
import {normalizeRFStudy,sweepAxes,rfStudyCost} from './rf-study.mjs';
import {radioObservables,radioFields} from './studio-link-budget.mjs';
import {inputOwner} from './rf-equipment.mjs';
import {studyFields,offerStudyFields} from './study-outputs.mjs';
import {csvTable} from './figures.mjs';
import {rfExport,propertyRows,caseChart,radioRun,radioSource} from './rf-export.mjs';

export async function editRFAntenna(ctx,id,parent){
  const g=ctx.graph,n=id&&g.objects.get(id);
  const {openAntenna}=await import('./rf-antenna-editor.mjs');
  const key=id??'antenna-'+newId().slice(0,12);
  function proposal(value){
    if(ctx.graph!==g)throw Error('Scenario changed. Reopen antenna properties.');
    const p=ctx.snapshot();
    p.lab=structuredClone(g.lab);
    const index=p.lab.nodes.findIndex(node=>node.id===key);
    const node=makeAntenna(key,value);
    if(index>=0)p.lab.nodes[index]=node;
    else p.lab.nodes.push(node);
    return p;
  }
  return openAntenna(ctx,{id,parent:n?.refs.parent??parent,name:n?.name,antenna:n?antennaSettings(n):undefined,
    onPreview:value=>ctx.reviewEdit(proposal(value),'Save antenna · '+value.name),
    async onSave(value){
      await ctx.change(proposal(value),key,(id?'Updated ':'Created ')+value.name);
    }});
}

const format=v=>Number.isFinite(v)?v.toLocaleString('en-US',{maximumFractionDigits:3}):'—';
const utc=t=>new Date(t).toISOString().slice(0,23);
const quantityId=(path,key)=>path.id.slice(0,-4)+key;
const hasQuantity=(graph,path,key)=>graph.objects.has(quantityId(path,key))&&
  (path.profile.service!=='passive'||!['esNo','rate'].includes(key));
const quantityTitle=key=>key==='rate'?'Usable rate':radioObservables[key][0];
function linkTitle(graph,path){
  const {name,chain}=graph.objects.get(path.owner);
  const i=chain.paths.findIndex((_,j)=>path.route===path.owner+'-path'+(j+1));
  return chain.paths.length>1&&i>=0?name+' · Route '+(i+1):name;
}

// Keep a single shared sample clock and distinguish paths even if they
// originate on the same platform or are alternatives in the same link.
export function receiverReport(graph,paths,keys){
  if(!paths.length||!keys.length)throw Error('Select at least one path and quantity for this report.');
  const names=paths.map(r=>graph.objects.get(r.from).name);
  const columns={},channels=[];
  for(const key of keys)for(const [i,r] of paths.entries()){
    if(r.to!==paths[0].to||!hasQuantity(graph,r,key))throw Error('Choose a quantity available on every selected receiver path.');
    const id=quantityId(r,key);
    if(Object.hasOwn(columns,id))throw Error('Choose distinct report channels.');
    const repeated=names.indexOf(names[i])!==names.lastIndexOf(names[i]);
    const label=repeated?names[i]+' / '+graph.objects.get(r.owner).name+' #'+(i+1):names[i];
    channels.push(id);
    columns[id]={label:label.replaceAll(' · ',' / ')+' — '+quantityTitle(key)};
  }
  return {channels,chart:{columns,display:'line',overlay:keys.length===1}};
}
export function durationMetrics(paths){
  if(!paths.length)throw Error('Select at least one path for a study.');
  return paths.map((r,i)=>({node:r.route??r.owner,stat:'duration',direction:paths.length<=4||!i?'max':null}));
}
const csvDownload=(rows,filename,manifest)=>{
  rows=rows.map((r,i)=>i?[...r,manifest.revision,'frozen']:[...r,'run_revision','state']);
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([csvTable(rows)],{type:'text/csv;charset=utf-8'}));
  link.download=filename;link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
export function openRFStudy(ctx,id,tab='map'){
  const {el,btn,select,input}=ctx,project=ctx.project;
  const w=ctx.windowFor('rf-study','RF coverage & trades','wide'),host=w.body;
  const paths=rfPaths(project);
  if(!paths.length){
    el(host,'p','Create a link to study its coverage, hardware and uncertainty.');
    btn(host,'Create RF link…',()=>{w.close();ctx.command('rfLink');},'primary');
    return;
  }
  const stored=project.workspace.rfStudy;
  let graph=ctx.graph;
  const selected=paths.find(x=>[x.id,x.owner,x.route].includes(id??ctx.selected))??paths.find(x=>x.id===stored?.id)??paths[0];
  const pathField=select(host,'RF path','path',Object.fromEntries(paths.map(x=>[x.id,x.name])),selected.id);
  const bar=el(host,'nav','','rf-st-tabs'),body=el(host,'div','','rf-st-body');
  const buttons=new Map(),views=new Map();
  let worker,replay;
  function stop(){
    worker?.terminate();worker=null;
  }
  const watcher=new MutationObserver(()=>{
    if(!host.isConnected){stop();replay?.terminate();watcher.disconnect();}
    else if(ctx.graph!==graph){
      stop();replay?.terminate();body.inert=true;
      w.notice.textContent='Scenario changed. Reopen RF coverage & trades to use the new settings.';
    }
  });
  watcher.observe(w.shell.parentElement,{childList:true,subtree:true});
  function fresh(){
    if(ctx.graph!==graph)throw Error('Scenario changed. Reopen RF coverage & trades.');
  }
  function show(key){
    pathField.disabled=key==='validation';
    for(const [k,v] of views){v.hidden=k!==key;buttons.get(k).setAttribute('aria-pressed',String(k===key));}
    tab=key;
  }
  for(const [k,title] of [['map','Coverage'],['report','Budget reports'],['trade','Uncertainty & trades'],['validation','Validation']]){
    buttons.set(k,btn(bar,title,()=>show(k)));
    views.set(k,el(body,'section'));
  }
  function buildValidation(host){
    const report=el(host,'a','Sable · Orekit and RF validation report ↗');
    report.href='/sable-validation/index.html';report.target='_blank';report.rel='noopener';
    report.className='rf-validation-link';
    el(host,'h3','Independent reference pass');
    el(host,'p','Compare the browser engine with a fixed Python reference for a 550 km synthetic uplink, a 120 ms outage and a detuned receiver. This tests the model under matched assumptions. Your scenario and selected path stay unchanged.');
    const pair=el(host,'div','','rf-st-pair');
    const step=input(pair,'Workbench search step · s','validationStep',30,'number',{min:.1,max:60,step:.1});
    const actions=el(pair,'div','','sd-actions'),state=el(host,'p','','rf-st-hint'),out=el(host,'div');
    const run=btn(actions,'Run comparison',()=>{
      fresh();
      if(!step.reportValidity())return;
      reset();
      state.textContent='Replaying in this browser…';
      const request={validate:{stepSeconds:step.valueAsNumber}};
      const job=replay=budgetWorker('/rf-study-worker.mjs','RF study');
      run.disabled=true;cancel.hidden=false;
      job.onmessage=({data})=>{
        if(job!==replay)return;
        reset();
        if(data.error){state.textContent=data.error;return;}
        const {checks,failed,rows,stepSeconds}=data.result;
        const manifest=radioRun({name:'RF independent reference',start:data.reference.epoch,end:data.reference.end},
          'validation',{...request,reference:data.reference});
        state.textContent=(checks-failed)+' of '+checks+' checks passed · '+rows.length+' groups';
        state.dataset.failed=String(failed);
        const scroll=el(out,'div','','rf-st-scroll'),table=el(scroll,'table');
        const head=el(el(table,'thead'),'tr');
        for(const label of ['Quantity','Unit','Checks','Max error','Limit','Result'])el(head,'th',label);
        const tbody=el(table,'tbody'),number=n=>String(+n.toPrecision(4));
        for(const row of rows){
          const tr=el(tbody,'tr');
          if(row.failed)tr.className='rf-failed';
          for(const value of [row.name,row.unit,row.count,number(row.worst),row.limit,row.failed?row.failed+' failed':'Pass'])el(tr,'td',String(value));
        }
        el(out,'p','Errors are absolute. Missing values, mismatched states and interval counts also fail the comparison. The Workbench step affects only its event search.');
        const comparison=()=>[
          ['quantity','unit','checks','max_error','limit','failed','workbench_step_s'],
          ...rows.map(r=>[r.name,r.unit,r.count,r.worst,r.limit,r.failed,stepSeconds])
        ];
        radioSource(out,manifest);
        btn(out,'Export comparison CSV',()=>csvDownload(comparison(),'RF-validation-'+manifest.revision+'.csv',manifest));
        rfExport(out,'RF validation',{validation:{label:'Reference comparison',source:()=>({rows:comparison()})}});
      };
      job.onerror=()=>{if(job===replay){reset();state.textContent='Could not load the reference worker.';}};
      job.postMessage(request);
    },'primary');
    const cancel=btn(actions,'Stop',()=>{reset();state.textContent='Stopped.';});cancel.hidden=true;
    function reset(){
      replay?.terminate();replay=null;run.disabled=false;cancel.hidden=true;
      state.textContent='';delete state.dataset.failed;out.replaceChildren();
    }
    step.oninput=reset;
  }
  buildValidation(views.get('validation'));
  function comparePicker(host,paths,kind,caption,changed){
    if(paths.length<2)return {chosen:()=>[paths[0]],active:()=>false};
    const box=el(host,'div','','rf-st-compare');
    const label=el(box,'label'),enabled=el(label,'input');
    enabled.type='checkbox';enabled.name='compare'+kind;
    label.append(caption);
    const count=el(label,'span'),body=el(box,'div');
    body.hidden=true;
    const rows=el(body,'div','','rf-st-checks');
    const checks=paths.map((r,i)=>{
      const line=el(rows,'label'),input=el(line,'input');
      input.type='checkbox';input.name='paths'+kind;input.value=r.id;
      input.checked=true;input.disabled=i===0;
      const detail=el(line,'span');
      el(detail,'b',graph.objects.get(r.from).name+(i===0?' · primary':''));
      el(detail,'small',linkTitle(graph,r)+' · '+r.profile.frequencyMHz+' MHz');
      line.title=r.name;
      return input;
    });
    const tools=el(body,'div','','sd-actions');
    const chosen=()=>paths.filter((_,i)=>i===0||enabled.checked&&checks[i].checked);
    const update=()=>{
      body.hidden=!enabled.checked;
      count.textContent=enabled.checked?chosen().length+' / '+paths.length:paths.length+' paths';
      changed();
    };
    if(paths.length>2){
      btn(tools,'All paths',()=>{checks.forEach(b=>b.checked=true);update();});
      btn(tools,'Primary only',()=>{checks.forEach((b,i)=>b.checked=i===0);update();});
    }
    if(kind==='Reports')btn(tools,'Pin links on timeline',()=>{
      fresh();
      const links=[...new Set(chosen().map(p=>p.owner))];
      ctx.pin(links);
      w.notice.textContent=links.length+' link timelines pinned. Each link includes its route and duration constraints.';
    }).title='Pin each distinct parent link. Alternative routes share one service lane.';
    enabled.onchange=rows.onchange=update;
    count.textContent=paths.length+' paths';
    return {chosen,active:()=>enabled.checked};
  }
  function make(){
    stop();
    w.notice.textContent='';
    const path=paths.find(x=>x.id===pathField.value),p=path.profile;
    const peers=[path,...paths.filter(r=>r.id!==path.id&&r.to===path.to)];
    const sourceTitle=linkTitle(graph,path);
    const settings=stored?.id===path.id?stored:null;
    const base=path.id.slice(0,-4),event=path.route??path.owner;
    const fields={};
    for(const [key,[name,unit]] of Object.entries(radioObservables)){
      if(hasQuantity(graph,path,key))fields[base+key]=name+' · '+unit;
    }
    if(p.service!=='passive')fields[path.id]='Usable rate · Mbit/s';
    const defaultSignal=Object.hasOwn(fields,base+'sinrDb')?base+'sinrDb':base+'powerDbw';
    const stage=views.get('map'),report=views.get('report'),trial=views.get('trade');
    for(const row of [stage,report,trial])row.replaceChildren();
    const pair=holder=>el(holder,'div','','rf-st-pair');
    const num=(host,label,key,v,min,max)=>input(host,label,key,v,'number',{min,max});
    const info=el(stage,'div','','rf-st-sub');
    el(info,'b',path.peer?'Inter-satellite path':path.uplink?'Ground → orbit':'Orbit → ground');
    el(info,'span',p.frequencyMHz+' MHz   /   '+(p.service==='passive'?'Passive measurement':'Data link'));
    if(!path.station){
      el(stage,'p','A ground map needs a ground endpoint. Use Budget reports or Uncertainty & trades for this crosslink.');
    }else{
      const site=path.station;
      const title=input(stage,'Map name','title','RF · '+(path.uplink?'Uplink':'Downlink')+' coverage','text',{maxLength:100});
      let authored=false;
      title.oninput=()=>authored=true;
      const row=pair(stage);
      const choices=event?{[event]:'Route available',...fields}:fields;
      const component=select(row,'Quantity','quantity',choices,event??defaultSignal);
      const stat=select(row,'Statistic','stat',{});
      const scales=pair(stage);
      const low=input(scales,'Color floor · optional','low','','number',{required:false});
      const high=input(scales,'Color ceiling · optional','high','','number',{required:false});
      const describe=el(stage,'p');
      function rates(){
        const isGate=component.value===event;
        const items=isGate?{coverage:'Percent of time',instant:'Instantaneous',duration:'Service time',count:'Contacts',longestGap:'Longest gap'}:
          {instant:'Instantaneous',max:'Peak',min:'Minimum',mean:'Time mean'};
        stat.replaceChildren(...Object.entries(items).map(([value,label])=>new Option(label,value)));
        scales.hidden=isGate;
        const quantity=isGate?'RF coverage':choices[component.value].split(' · ')[0];
        if(!authored)title.value=(quantity+' · '+(paths.length>1?sourceTitle:path.uplink?'Uplink':'Downlink')).slice(0,100);
        const defaults={sinrDb:[-15,18],snrDb:[-15,24],marginDb:[-20,20]}[component.value.slice(base.length)];
        low.value=defaults?.[0]??'';high.value=defaults?.[1]??'';
        describe.textContent=(isGate?'Service includes geometry, radio thresholds and the route gates. Chain-level minimum duration applies only to the full chain.':
          'Raw fields use valid samples. In-band quantities are missing when the signal is absent. Use Route available to apply gates.')+
          ' Each grid point replaces the '+(path.uplink?'transmitting':'receiving')+' location. Hardware stays fixed.';
      }
      component.onchange=rates;rates();
      const grid=el(stage,'div','','rf-st-grid');
      const coords={},lon=v=>v>180?v-360:v< -180?v+360:v;
      for(const [key,label,v,min,max] of [
        ['south','South · °',Math.max(-90,site.latitude-6),-90,90],['north','North · °',Math.min(90,site.latitude+6),-90,90],
        ['west','West · °',lon(site.longitude-8),-180,180],['east','East · °',lon(site.longitude+8),-180,180],
        ['spacing','Spacing · °',1,.01,180],['stepSeconds','Time step · s',Math.max(10,Math.ceil((project.end-project.start)/1000/4000)),.1,86400],
        ['heightKm','Height · km',site.heightKm??0,-.5,100000]
      ])coords[key]=num(grid,label,key,+v.toFixed(6),min,max);
      const estimate=el(stage,'p','','rf-st-hint');
      const refresh=()=>{
        const s=coords.spacing.valueAsNumber,dx=coords.east.valueAsNumber-coords.west.valueAsNumber;
        const count=Math.max(0,1+Math.floor((coords.north.valueAsNumber-coords.south.valueAsNumber)/s+1e-9))*
          Math.min(Math.ceil(360/s),1+Math.floor((dx<0?dx+360:dx)/s+1e-9));
        const per=stat.value==='instant'?1:Math.ceil((project.end-project.start)/1000/coords.stepSeconds.valueAsNumber)+1;
        estimate.textContent=format(count)+' sites · '+format(count*per)+' planned samples · '+(per===1?'Scenario clock':'Full scenario window');
      };
      grid.oninput=stat.onchange=refresh;
      component.onchange=()=>{rates();refresh();};refresh();
      btn(stage,'Create coverage map',async()=>{
        fresh();
        const spec=Object.fromEntries(Object.entries(coords).map(([k,input])=>[k,input.valueAsNumber]));
        const {heightKm,...extent}=spec;
        const r={id:'rf-map-'+newId().slice(0,12),name:title.value.trim(),component:component.value,stat:stat.value,
          pointId:path.uplink?path.from:path.to,heights:[heightKm],...extent};
        if(!scales.hidden&&(low.value||high.value))r.colorRange=[low.valueAsNumber,high.valueAsNumber];
        const {gridLayout}=await import('./lab-model.mjs');
        const sites=gridLayout(r).length,samples=sites*(r.stat==='instant'?1:1+Math.ceil((project.end-project.start)/1000/r.stepSeconds));
        if(samples>=5000000&&!window.confirm(format(samples)+' planned samples · ~'+Math.ceil(sites*256/1048576)+
          ' MiB for mapped sites plus working batches. Continue?'))return;
        await insert('grids',r);
      },'primary').id='rf-map-create';
    }
    async function insert(key,item){
      fresh();
      const next=structuredClone(ctx.snapshot());
      next.lab[key].push(item);
      await ctx.change(next,item.id,'Created '+item.name);w.close();
      await ctx.run({id:item.id});
    }
    const comparisons=comparePicker(report,peers,'Reports','Compare paths to this receiver',refreshReport);
    const reportHeader=pair(report);
    const defaultName=paths.length>1?('Link budget · '+sourceTitle).slice(0,100):'RF · Link budget';
    const reportName=input(reportHeader,'Report name','reportName',defaultName,'text',{maxLength:100});
    let named=false;
    reportName.oninput=()=>named=true;
    const step=num(reportHeader,'Sample step · s','cadence',Math.max(1,Math.ceil((project.end-project.start)/1000/10000)),.1,86400);
    const limit=select(report,'Time selection','domain',{all:'Entire scenario',...(event?{route:'During primary route availability'}:{})},'all');
    const overview=el(report,'div','','rf-st-sub');
    const count=el(overview,'b');
    btn(overview,'Clear quantities',()=>{activeKeys().clear();refreshReport();});
    const channels=el(report,'div','','rf-st-checks');
    const single=new Set(['passbandDbw','noiseDbw','totalInterferenceDbw','marginDb','sinrDb','dopplerHz']);
    const together=new Set([defaultSignal.slice(base.length)]);
    const activeKeys=()=>comparisons.active()?together:single;
    const boxes=[];
    for(const [id,label] of Object.entries(fields)){
      const line=el(channels,'label'),box=el(line,'input');
      box.type='checkbox';box.name='reportQuantity';box.value=id.slice(base.length);line.append(label);
      box.onchange=()=>{
        const keys=activeKeys();
        if(box.checked)keys.add(box.value);else keys.delete(box.value);
        refreshReport();
      };
      boxes.push(box);
    }
    const note=el(report,'p');
    const reportKeys=()=>boxes.filter(b=>b.checked).map(b=>b.value);
    const create=btn(report,'Create budget report',async()=>{
      const keys=reportKeys();
      const layout=comparisons.active()?receiverReport(graph,comparisons.chosen(),keys):{channels:keys.map(k=>base+k)};
      await insert('reports',{id:'rf-report-'+newId().slice(0,12),name:reportName.value.trim(),stepSeconds:step.valueAsNumber,...layout,
        ...(limit.value==='route'?{selection:{intervalId:event,eventStep:Math.min(10,step.valueAsNumber)}}:{})});
    },'primary');
    create.id='rf-report-create';
    function refreshReport(){
      const paths=comparisons.chosen(),compare=comparisons.active();
      for(const box of boxes){
        box.checked=activeKeys().has(box.value);
        const available=paths.every(r=>hasQuantity(graph,r,box.value));
        box.disabled=!available&&!box.checked;
        box.parentElement.title=available?'':'Unavailable on one or more selected paths';
      }
      const keys=reportKeys(),total=keys.length*paths.length;
      const missing=keys.filter(k=>!paths.every(r=>hasQuantity(graph,r,k)));
      create.disabled=!total||!!missing.length;
      if(!named)reportName.value=compare?((keys.length===1?quantityTitle(keys[0]):'RF comparison')+' · '+graph.objects.get(path.to).name).slice(0,100):defaultName;
      count.textContent=(compare?paths.length+(paths.length===1?' path × ':' paths × ')+keys.length+(keys.length===1?' quantity · ':' quantities · '):'')+total+(total===1?' channel':' channels');
      note.classList.toggle('sd-warning',create.disabled);
      note.textContent=!total?'Select a quantity to create a report.':
        missing.length?'Remove '+missing.map(quantityTitle).join(', ')+' or choose paths with those quantities.':
        compare?'One quantity overlays all paths. Multiple quantities use separate panes. Each budget uses its own configured interference.':
        'Reopen the saved report in Reports & Graphs to customize plot style, units and time selections.';
    }
    refreshReport();
    buildTrades(trial,path,settings,peers);
    show(tab);
  }
  function buildTrades(trial,path,saved,peers){
    const p=path.profile;
    const info=el(trial,'div','','rf-st-sub');
    el(info,'b','Paired Monte Carlo');
    el(info,'span','Same draws for every design');
    const controls=el(trial,'div','','rf-st-pair');
    const keys=sweepAxes(path);
    const axis=select(controls,'Vary input','axis',Object.fromEntries(keys.map(k=>[k,radioFields[k].slice(0,2).join(' · ')])),saved?.axis??'txPowerW');
    const levels=input(controls,'Cases · comma separated','levels',saved?.levels.join(', ')??'','text',{required:false});
    const hint=el(trial,'p','','rf-st-hint');
    const ownerOf=key=>inputOwner(graph.objects.get(path.id),key,graph.objects);
    function update(){
      const [label,unit]=radioFields[axis.value];
      const owner=ownerOf(axis.value);
      hint.textContent='Baseline · '+label+' '+p[axis.value]+' '+unit+' is included. Leave cases empty for baseline only.'+
        (owner.hardware?' Run RF study tests this path alone. Multi-input study changes '+owner.name+' for every dependent path.':'');
      levels.placeholder=axis.value==='txPowerW'?'1, 3, 5':'Additional values';
    }
    axis.onchange=()=>{levels.value='';update();};update();
    const bounds=el(trial,'div','','rf-st-pair');
    const when=(label,key,t)=>input(bounds,label,key,utc(t),'datetime-local',{step:.001,min:utc(project.start),max:utc(project.end)});
    const from=when('Start · UTC','from',Math.max(project.start,Math.min(project.end-1,saved?.start??project.start)));
    const until=when('End · UTC','until',Math.min(project.end,Math.max(project.start+1,saved?.end??project.end)));
    const options={};
    const stats=el(trial,'div','','rf-st-grid');
    for(const [key,label,v,min,max] of [
      ['step','Step · s',Math.max(1,Math.ceil((project.end-project.start)/1000/3000)),.1,86400],
      ['draws','Draws',32,1,Number.MAX_SAFE_INTEGER],['seed','Seed',404,0,4294967295],
      ['signalSigma','Signal σ · dB',1,0,20],['noiseSigma','Thermal σ · dB',.5,0,20]
    ])options[key]=input(stats,label,key,saved?.[key]??v,'number',{min,max});
    el(trial,'p','Independent Gaussian offsets in received power and thermal noise stay fixed for each draw. The worker samples the RF profile at bin midpoints and splits at configured time changes. Route gates, scheduling and chain masks are excluded. Reduce the step for short events.');
    if(p.environment.length)el(trial,'p','Timed weather rows override rain, clear-sky loss and background interference from each timestamp onward.','sd-warning');
    const estimate=el(trial,'p','','rf-st-hint');
    const commands=el(trial,'div','','sd-actions'),out=el(trial,'div','','rf-st-out');
    function settings(){
      fresh();
      const vals=levels.value.trim()?levels.value.split(',').map(x=>x.trim()?Number(x):NaN):[];
      const config=normalizeRFStudy({id:path.id,start:from.valueAsNumber,end:until.valueAsNumber,axis:axis.value,levels:vals,
        ...Object.fromEntries(Object.entries(options).map(([k,el])=>[k,el.valueAsNumber]))});
      if(config.start<project.start||config.end>project.end)throw Error('Select UTC times inside the scenario.');
      return config;
    }
    function refresh(){
      try{
        const cost=rfStudyCost(path,settings());
        estimate.textContent=format(cost.cases)+' cases · '+format(cost.evaluations)+
          ' evaluations before extra timing cuts · ~'+format(cost.memoryMiB)+' MiB. Geometry is sampled in batches.';
      }catch(e){estimate.textContent=e.message;}
    }
    trial.addEventListener('change',refresh);refresh();
    function idle(){
      stop();launch.disabled=false;cancel.hidden=true;
    }
    const launch=btn(commands,'Run RF study',()=>{
      const config=settings(),cost=rfStudyCost(path,config);
      refresh();
      if(cost.large&&!window.confirm(estimate.textContent+' Continue?'))return;
      out.replaceChildren();stop();
      const request={path,settings:config},manifest=radioRun(project,'study',request,[path]);
      const job=worker=budgetWorker('/rf-study-worker.mjs','RF study',{workerMiB:cost.memoryMiB});
      launch.disabled=true;cancel.hidden=false;
      w.notice.textContent='Sampling path in a local worker…';
      job.onmessage=({data})=>{
        if(job!==worker)return;
        if(data.progress!=null){w.notice.textContent=Math.round(data.progress*100)+'% · evaluating cases';return;}
        idle();
        if(data.error){w.notice.textContent=data.error;return;}
        if(ctx.graph!==graph)return;
        radioSource(out,manifest,ctx);
        showResults(out,data.result,manifest);
        w.notice.textContent='Finished · '+config.draws+' draws per case · seed '+config.seed;
        out.scrollIntoView({block:'nearest'});
      };
      job.onerror=e=>{idle();w.notice.textContent=e.message||'RF study worker failed to load.';};
      job.postMessage(request);
    },'primary');
    launch.id='rf-study-run';
    const cancel=btn(commands,'Stop',()=>{idle();w.notice.textContent='Stopped.';});cancel.hidden=true;
    btn(commands,'Save settings',async()=>{
      const config=settings();
      const copy=ctx.snapshot();copy.workspace.rfStudy=config;
      await ctx.change(copy,ctx.selected,'Saved RF study settings');w.close();
      openRFStudy(ctx,path.id,'trade');
    });
    const section=el(trial,'div','','rf-st-design');
    const comparisons=comparePicker(section,peers,'Trades','Compare route durations',refreshDesign);
    const about=el(section,'p');
    const multi=btn(section,'Multi-input study…',async()=>{
      const {axis,levels,step}=settings();
      const values=[p[axis],...levels.filter(v=>v!==p[axis])];
      const metrics=durationMetrics(comparisons.chosen());
      const sinr=path.id.slice(0,-4)+'sinrDb';
      if(!comparisons.active()&&graph.objects.has(sinr))metrics.push({node:sinr,stat:'max',direction:'max'});
      const source=ownerOf(axis).id;
      const recipe={method:'grid',dimensions:[{node:source,key:axis,values}],metrics,stepSeconds:step,minValid:0};
      w.close();ctx.pick(source);await ctx.trade(false,recipe);
    });
    function refreshDesign(){
      const n=comparisons.chosen().length;
      about.textContent=comparisons.active()?(n<=4?'Maximize each selected duration. ':'Start with the primary duration as the objective and monitor the others. Edit objectives in the study. ')+
          'The initial input follows the primary path to its linked equipment. Use Find to vary another object. These selections apply only to Multi-input study.':
          'Multi-input study copies the levels and step into an editable full-scenario grid. It includes route gates and starts without random offsets. Peak C/(N+I) uses valid spans only.';
    }
    refreshDesign();
    trial.oninput=e=>{if(section.contains(e.target))return;idle();out.replaceChildren();refresh();w.notice.textContent='Inputs changed · rerun to compare.';};
    function showResults(out,result,manifest){
      const {rows,passive,settings:s,seconds,available,visible}=result;
      const [title,unit]=radioFields[s.axis];
      offerStudyFields(ctx,w,studyFields(manifest,rows.map((r,i)=>({id:'case-'+i,
        title:path.name+' · '+title+' '+r.value+' '+unit,summary:{...r,seconds:r.nominal.seconds,margin:r.nominal.minMargin,
          ...(passive?{}:{volume:r.nominal.mb,med:r.medianMB})},columns:{
          value:[title,unit],seconds:['Nominal duration','s'],p05:['P05 duration','s'],p50:['Median duration','s'],
          p95:['P95 duration','s'],successPct:['Any service','%'],margin:['Minimum margin','dB'],
          lowMargin:['P05 minimum margin','dB'],volume:['Nominal volume','MB'],med:['Median volume','MB']}}))),out);
      el(out,'h3',title+' · '+unit);
      el(out,'p',format(visible)+' s line of sight · '+format(available)+' of '+format(seconds)+' s with states');
      if(available<seconds-.0001)el(out,'p','Partial window · missing states were excluded.','sd-warning');
      el(out,'p','Bars span the 5th to 95th percentiles of usable time. Gold marks the median. The first row is the baseline.');
      const top=Math.max(1,...rows.flatMap(r=>[r.p95,r.nominal.seconds]));
      const scroll=el(out,'div','','rf-st-scroll'),table=el(scroll,'table'),head=el(el(table,'thead'),'tr');
      for(const s of [unit,'Duration · s','Nominal','P05','P50','P95','Any service',...(passive?[]:['P50 MB'])])el(head,'th',s);
      const tbody=el(table,'tbody');
      for(const row of rows){
        const tr=el(tbody,'tr');el(tr,'td',format(row.value));
        const cell=el(tr,'td'),track=el(cell,'div','','rf-st-track');
        const part=el(track,'span');part.style.left=100*row.p05/top+'%';part.style.width=100*(row.p95-row.p05)/top+'%';
        el(track,'i').style.left=100*row.p50/top+'%';
        for(const x of [row.nominal.seconds,row.p05,row.p50,row.p95])el(tr,'td',format(x));
        el(tr,'td',format(row.successPct)+'%');
        if(!passive)el(tr,'td',format(row.medianMB));
      }
      el(out,'p','Any service is the fraction of draws with at least one qualifying sample. It depends on the selected uncertainties and time step.');
      const figure=caseChart(ctx,out,title+' · '+unit,rows,{
        duration:{label:'Usable time · s',span:'Median and P05–P95',data:r=>[r.p50,r.p05,r.p95]},
        nominal:{label:'Nominal time · s',data:r=>[r.nominal.seconds]},
        service:{label:'Any service · %',percent:true,data:r=>[r.successPct]},
        ...(!passive?{volume:{label:'Median delivered · MB',data:r=>[r.medianMB]}}:{})
      });
      const cases=()=>[
        ['path_id','axis','unit','value','start_utc','end_utc','step_s','draws','seed','signal_sigma_db','thermal_sigma_db','valid_s','visible_s',
          'nominal_s','p05_s','median_s','p95_s','any_service_pct','nominal_min_margin_db','p05_min_margin_db','nominal_MB','median_MB'],
        ...rows.map(r=>[s.id,s.axis,unit,r.value,utc(s.start)+'Z',utc(s.end)+'Z',s.step,s.draws,s.seed,s.signalSigma,s.noiseSigma,available,visible,
          r.nominal.seconds,r.p05,r.p50,r.p95,r.successPct,r.nominal.minMargin,r.lowMargin,passive?null:r.nominal.mb,passive?null:r.medianMB])
      ];
      btn(out,'Export study CSV',()=>csvDownload(cases(),'RF-study-'+manifest.revision+'.csv',manifest)).id='rf-study-export';
      rfExport(out,'RF study',{
        cases:{label:'All cases · results and plot',source:()=>({rows:cases(),visual:figure()})},
        draws:{label:'Individual Monte Carlo draws',source:()=>({rows:{
          header:['path_id','seed',s.axis+' / '+unit,'draw','signal_offset_dB','thermal_offset_dB','service_s','minimum_margin_dB','delivered_MB'],
          count:result.runs.length,rowAt:i=>[s.id,s.seed,...result.runs[i]]
        }})},
        inputs:{label:'Study and path properties',source:()=>({rows:propertyRows({settings:s,profile:path.profile})})}
      });
    }
  }
  pathField.onchange=make;
  make();
}
