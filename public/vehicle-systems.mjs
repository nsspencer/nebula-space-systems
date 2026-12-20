import {budgetWorker} from './compute-settings.mjs';
import {systemsCost} from './systems-schema.mjs';
import {sampleReader,graphEnvelope,systemsFields,systemsSections,systemsOutputs,systemsChoices,systemsParameters,normalizeVehicleSystems,
  normalizeSystemsWorkspace,systemsAxis,systemsVersion} from './vehicle-systems-model.mjs';
import {axesQuaternion} from './attitude-history.mjs';
import {newId} from './scenario-contract.mjs';
import {makeNode} from './studio-script.mjs';
import {trajectoryBounds,trajectoryProvider} from './trajectory.mjs';
import {openExport} from './studio-export.mjs';
import {studyRun,runExport} from './run-manifest.mjs';

const id=prefix=>prefix+'-'+newId().slice(0,10);
const iso=t=>new Date(t).toISOString();
const text=(v,d=3)=>Number.isFinite(v)?v.toLocaleString('en-US',{maximumFractionDigits:d}):'—';
const val=(v,u,d=3)=>text(v,d)+' '+u;
import {studyFields,offerStudyFields} from './study-outputs.mjs';
const all=Object.keys(systemsOutputs);
const list=items=>Object.fromEntries(items.map(i=>[i.id,i.name]));
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const groups={
  orbit:'sun solarFlux albedoFlux density earthAngle altitude incidence hinge panelProjected dragArea radiationArea dragN pressureN',
  power:'charge health energyWh usableWh cycles generation availableLoad demand lostW curtailed cellW terminalW chargeLoss heater wheelW payload thrustW generatedWh demandWh unservedWh curtailedWh',
  thermal:'solarIn reflectedIn infraredIn internal radiated storedHeat balanceW busT batteryT panelT radiatorT batteryQ panelQ radiatorQ thermalWh',
  attitude:'error rate momentum torque wheelLimited unloading fieldNT fieldX fieldY fieldZ rodW rodX rodY rodZ magTorque magTorqueX magTorqueY magTorqueZ attitudeAngle sunAngle rateX rateY rateZ hX hY hZ torqueX torqueY torqueZ externalX externalY externalZ qX qY qZ qW zX zY zZ panelX panelY panelZ',
  prop:'fuelKg massKg thrustN thrustW deltaV impulse'
};
const presets={
  power:['charge','generation'],thermal:['batteryT','panelT'],attitude:['error','momentum'],orbit:['sun','panelProjected'],prop:['thrustN','fuelKg']
};
const groupLabels={all:'All outputs',orbit:'Orbit & environment',power:'Power & battery',thermal:'Thermal network',attitude:'Pointing & wheels',prop:'Propulsion'};
const topic=k=>all.filter(s=>k==='all'||groups[k].split(' ').includes(s));
import {headline,systemsBatches} from './specialist-fields.mjs';
const summaryRows=(a,b)=>[
  ['Metric','Unit','Original run',...(b?['Refined run','Refined − original']:[])],
  ...Object.entries(headline).map(([k,[label,u]])=>[label,u,a[k],...(b?[b[k],b[k]-a[k]]:[])])];
const energyRows=(a,b)=>[
  ['Energy flow','Unit','Original run',...(b?['Refined run','Refined − original']:[])],
  ...Object.entries(a.integratedWh).map(([k,v])=>[systemsOutputs[k][0],'Wh',v,...(b?[b.integratedWh[k],b.integratedWh[k]-v]:[])])];

function chart(ctx,parent,result,prefs){
  const rows=result.rows,start=rows[0].time,end=rows.at(-1).time;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 820 316');svg.setAttribute('width','820');svg.setAttribute('height','316');
  svg.setAttribute('fill','#a9bfd2');svg.setAttribute('font-family','monospace');svg.setAttribute('font-size',13);
  svg.setAttribute('aria-label',result.name+' · scroll through samples to move the scenario clock');
  const add=(tag,attrs,value)=>{
    const n=document.createElementNS(svg.namespaceURI,tag);
    for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
    if(value!=null)n.textContent=value;
    svg.append(n);return n;
  };
  const x=t=>92+(t-start)/(end-start)*636;
  add('rect',{width:820,height:316,rx:6,fill:'#06131f'});
  add('text',{x:15,y:22,fill:'#d4e7f9'},result.name.slice(0,34)+' · UTC');
  add('text',{x:805,y:22,'text-anchor':'end'},iso(start).slice(0,19)+' – '+iso(end).slice(0,19));
  for(let i=0;i<=4;i++){
    const tick=start+(end-start)*i/4,px=x(tick),y=74+i*46;
    add('path',{d:'M'+px+' 74V258M92 '+y+'H728',stroke:'#243c53'});
    add('text',{x:px,y:283,'text-anchor':'middle'},end-start>86400000?iso(tick).slice(5,16).replace('T',' '):iso(tick).slice(11,end-start<300000?23:19));
  }
  const keys=[prefs.primary,...(prefs.secondary!=='none'?[prefs.secondary]:[])],colors=['#80e0d5','#ffcf89'];
  const label=n=>Math.abs(n)>1e5||Math.abs(n)>0&&Math.abs(n)<.001?n.toExponential(2):text(n,4);
  for(const [i,k] of keys.entries()){
    const series=graphEnvelope(rows,k);
    let a=Infinity,b=-Infinity;
    for(const r of series){a=Math.min(a,r[k]);b=Math.max(b,r[k]);}
    if(prefs.scale==='zero'){a=Math.min(0,a);b=Math.max(0,b);}
    if(b===a){const d=Math.max(.005,.01*Math.abs(a));a-=d;b+=d;}
    const y=v=>258-184*(v-a)/(b-a);
    const color=colors[i];
    add('text',{x:i?805:15,y:49,fill:color,'text-anchor':i?'end':'start'},(i?'Right':'Left')+'  '+systemsChoices[k]);
    for(let t=0;t<=4;t++)add('text',{x:i?740:80,y:262-46*t,'text-anchor':i?'start':'end',fill:color},label(a+(b-a)*t/4));
    const d=series.map((r,j)=>(j?'L':'M')+x(r.time).toFixed(2)+' '+y(r[k]).toFixed(2)).join('');
    add('path',{d,stroke:color,'stroke-width':2,fill:'none'});
    if(prefs.showDots==='on')for(const [j,r] of rows.entries())if(j%Math.ceil(rows.length/500)===0)
      add('circle',{cx:x(r.time),cy:y(r[k]),r:2.5,fill:color});
  }
  add('text',{x:15,y:306,fill:'#8caabb','font-size':11},rows.length+' epochs · '+result.settings.sampleS+' s recording · '+result.settings.stepS+' s maximum integration');
  const line=add('line',{x1:92,x2:92,y1:69,y2:263,stroke:'#fff','stroke-dasharray':'3 4'});
  parent.append(svg);
  const cursor=ctx.el(parent,'div','','vs-cursor');
  const slider=ctx.el(cursor,'input');
  slider.type='range';slider.min=0;slider.max=rows.length-1;slider.step=1;slider.value=0;
  slider.setAttribute('aria-label','Inspect recorded sample');
  const readout=ctx.el(cursor,'output');
  const show=index=>{
    const r=rows[index];slider.value=index;
    for(const key of ['x1','x2'])line.setAttribute(key,x(r.time));
    readout.textContent=iso(r.time)+' · '+keys.map(k=>label(r[k])+' '+systemsOutputs[k][1]).join(' / ');
  };
  const active=()=>rows[slider.valueAsNumber].time;
  slider.oninput=()=>show(slider.valueAsNumber);
  function track(event){
    const r=svg.getBoundingClientRect(),f=Math.max(0,Math.min(1,((event.clientX-r.left)/r.width*820-92)/636));
    show(Math.min(rows.length-1,Math.round((end-start)*f/Math.round(result.settings.sampleS*1000))));
  }
  svg.onpointermove=event=>{if(event.pointerType==='mouse')track(event);};
  svg.onclick=e=>{track(e);ctx.seek(active());};
  ctx.btn(cursor,'Go to UTC',()=>ctx.seek(active()));
  show(0);
  return svg;
}

export function openVehicleSystems(ctx,selection=ctx.selected,restore){
  const {el,btn,input,select}=ctx,p=ctx.project,g=ctx.graph;
  const w=ctx.windowFor('vehicle-systems','Spacecraft systems','wide'),host=w.body;
  const satIds=p.records.map(r=>'sat:'+r[0]);
  if(!satIds.length){el(host,'p','Insert a spacecraft before configuring its engineering model.');return;}
  const byId=id=>g.items.get(id),picked=byId(selection);
  const active=picked?.op==='vehicleBus'?picked:byId(picked?.refs?.bus);
  const busModels=[...g.objects.values()].filter(o=>o.op==='vehicleBus');
  const initial=active?.refs.satellite??(picked?.record?selection:busModels[0]?.refs.satellite)??satIds[0];
  const header=el(host,'div','','vs-top');
  const vehicle=select(header,'Spacecraft','vehicle',list(satIds.map(byId)),initial);
  let model=active??busModels.find(m=>m.refs.satellite===initial);
  w.propertyId=model?.id;
  const current=byId(initial),record=current.record;
  const modelChoices=busModels.filter(m=>m.refs.satellite===initial);
  const definition=select(header,'Model','bus',{...list(modelChoices),new:'＋ New model'},model?.id??'new');
  const name=input(header,'Model name','modelName',model?.name??(record[1]+' · Systems').slice(0,84),'text',{maxLength:90});
  const nav=el(host,'nav','','vs-nav'),pages=new Map(),tabs=new Map();
  const note=(msg,bad=false)=>{w.notice.textContent=msg;w.notice.classList.toggle('sd-warning',bad);};
  const error=e=>note(e.message,true);
  const guard=fn=>async()=>{try{await fn();}catch(e){error(e);}};
  const fresh=()=>check(g===ctx.graph,'The scenario changed. Reopen Spacecraft systems.');
  const display=key=>{
    for(const [k,page] of pages){page.hidden=k!==key;tabs.get(k).setAttribute('aria-pressed',String(k===key));}
    host.scrollTop=0;
  };
  const page=(key,title)=>{
    const tab=btn(nav,title,()=>display(key));tab.dataset.vs=key;
    tabs.set(key,tab);
    const area=el(host,'section','','vs-page');pages.set(key,area);return area;
  };
  const fields={};
  const raw=systemsParameters(model?.params??{});
  if(!model){
    const bounds=trajectoryBounds(record),first=Math.max(p.start,bounds.analysisStart);
    raw.offsetS=(first-p.start)/1000;
    const arc=Math.min(p.end,bounds.end)-first;
    if(arc<p.end-first||arc>86400000)raw.spanS=Math.max(0,Math.min(86400,arc/1000));
  }
  let job,draftId=model?.id??id('bus'),result=restore?.result,finer=restore?.finer,dirty=false;
  const preferences=normalizeSystemsWorkspace(p,{[record[0]]:p.workspace.vehicleSystems?.[record[0]]})[record[0]];
  const summary=el(host,'div','','vs-summary');
  for(const [k,title,heading,help,params] of systemsSections){
    const pane=pages.get(k)??page(k,title);
    const block=el(pane,'div','','vs-block');
    el(block,'h3',heading);el(block,'p',help,'sd-source');
    const grid=el(block,'div','','vs-fields');
    for(const f of params){
      const field=f.type==='select'?select(grid,f.label,f.key,f.options,raw[f.key]):
        input(grid,f.label,f.key,raw[f.key],'number',{min:f.min,max:f.max});
      fields[f.key]=field;
      if(f.type==='number')field.title=f.min+' to '+f.max+(f.unit?' '+f.unit:'');
    }
  }
  const runPage=pages.get('run');
  const guide=el(runPage,'div','','vs-block');
  el(guide,'h3','Reuse another model');
  el(guide,'p','Copy the physical settings from any other spacecraft. The active spacecraft, model name and payload links stay unchanged.','sd-source');
  const bar=el(guide,'div','','vs-inline');
  const copy=select(bar,'Copy from','copy',{defaults:'Default small spacecraft',...list(busModels)});
  const setParams=params=>{for(const k in fields)fields[k].value=params[k];};
  btn(bar,'Apply preset',()=>{setParams(systemsParameters(byId(copy.value)?.params));touch();});
  const power=pages.get('power'),links=el(power,'div','','vs-block');power.prepend(links);
  el(links,'h3','Workbench links');
  el(links,'p','A linked condition replaces the periodic schedule. A linked scalar replaces active demand. Missing samples stop the run. Both dependencies follow the published model.','sd-source');
  const linked=el(links,'div','','vs-fields');
  const compatible=test=>list([...g.objects.values()].filter(n=>test(n)&&(!model||!g.walk(n.id).has(model.id))));
  const gate=select(linked,'Payload availability','payloadGate',{'':'Use duty cycle',...compatible(n=>['condition','interval'].includes(n.type))},model?.refs.payloadGate??'');
  const powerSource=select(linked,'Active payload demand','payloadSource',{'':'Fixed power',...compatible(n=>n.type==='scalar'&&g.unit(n.id)==='W')},model?.refs.payloadSource??'');
  const resultHost=page('results','Results'),resultTab=tabs.get('results');
  const controls=el(w.shell,'div','','vs-controls');
  const run=btn(controls,'Run',()=>launch(false),'primary');run.id='vs-run';
  const refine=btn(controls,'Check step',()=>launch(true));refine.id='vs-refine';
  const stop=btn(controls,'Stop',()=>{idle();note('Stopped.');});stop.hidden=true;
  const save=btn(controls,'Save model',guard(()=>commit()));save.id='vs-save';
  btn(controls,'Show script',guard(()=>ctx.reviewEdit(read().project,'Save spacecraft systems model')));
  btn(controls,'Export settings…',guard(()=>exportSettings(read().model)));
  const restart=btn(controls,'Reload',()=>openVehicleSystems(ctx,initial));restart.hidden=true;
  function idle(){
    job?.terminate();job=null;
    run.disabled=refine.disabled=save.disabled=false;stop.hidden=true;
  }
  const observer=new MutationObserver(()=>{
    if(!host.isConnected){idle();observer.disconnect();}
    else if(ctx.graph!==g&&!host.inert){
      idle();host.inert=true;run.disabled=refine.disabled=save.disabled=true;restart.hidden=false;
      note('Scenario changed. Reload to use the current trajectory.',true);
    }
  });
  observer.observe(w.shell.parentElement,{childList:true,subtree:true});
  const relevant=()=>{
    const v=key=>fields[key].value;
    for(const [k,f] of Object.entries(fields)){
      const command=v('propulsion')==='command',replay=v('propulsion')==='mission';
      f.disabled=Boolean((['thrustN','ispS','startBurnS','burnS'].includes(k)&&!command)||
        (['dryKg','fuelKg'].includes(k)&&replay)||((k.startsWith('mount')||k.startsWith('thrustAxis')||['burnW','burnHeat'].includes(k))&&v('propulsion')==='off')||
        (['hingeRate','hingeLimit'].includes(k)&&v('drive')!=='hinge')||
        (k==='hinge0'&&v('drive')==='ideal')||(['periodS','duty'].includes(k)&&gate.value)||
        (k==='payloadW'&&powerSource.value)||
        (['damping','gain','slewRate','wheelIdleW','wheelPower','wheelTorque'].includes(k)&&['drift','tumble'].includes(v('law')))||
        (k.startsWith('residual')&&v('magMode')==='off')||
        (['rodLimit','rodPower','unloadTime','unloadOn','unloadOff'].includes(k)&&v('magMode')!=='unload'));
    }
    const t=p.start+Math.round(fields.offsetS.valueAsNumber*1000),d=fields.spanS.valueAsNumber;
    const end=d===0?p.end:Math.min(p.end,t+Math.round(d*1000));
    summary.textContent=trajectoryProvider(record[16])+'   ·   '+(Number.isSafeInteger(t)&&Number.isSafeInteger(end)&&t<end?
      iso(t).slice(0,19)+' – '+iso(end).slice(0,19)+' UTC':'Review the study window');
    const c={start:t,end,law:v('law')};
    for(const k of ['sampleS','stepS','orbitS','rateX','rateY','rateZ'])c[k]=fields[k].valueAsNumber;
    const cost=systemsCost(c,record[16]?.attitudeProgram?.dynamics?.modelId===draftId);
    if(t<end&&Number.isFinite(cost.steps)&&cost.steps>0)summary.textContent+=' · ~'+cost.steps.toLocaleString()+' steps · '+
      cost.rows.toLocaleString()+' samples · ~'+(cost.outputMiB+cost.historyMiB).toFixed(1)+' MiB retained';
  };
  function touch(){
    if(job)idle();
    dirty=true;result=finer=null;resultHost.replaceChildren();resultTab.disabled=true;relevant();
    note('Draft changed. Run to preview or save the model.');
  }
  for(const node of [name,...Object.values(fields),powerSource,gate])node.addEventListener('input',touch);
  function confirmChange(){
    if(!dirty)return true;
    return window.confirm('Discard unsaved settings on this spacecraft?');
  }
  vehicle.onchange=()=>{
    if(!confirmChange()){vehicle.value=initial;return;}
    openVehicleSystems(ctx,vehicle.value);
  };
  definition.onchange=()=>{
    if(!confirmChange()){definition.value=model?.id??'new';return;}
    if(definition.value!=='new'){openVehicleSystems(ctx,definition.value);return;}
    model=null;w.propertyId=undefined;draftId=id('bus');name.value=(record[1]+' · Systems '+(modelChoices.length+1)).slice(0,90);
    setParams(systemsParameters());gate.value=powerSource.value='';touch();display('run');
  };
  function read(){
    fresh();
    const refs={satellite:initial,...(gate.value&&{payloadGate:gate.value}),...(powerSource.value&&{payloadSource:powerSource.value})};
    const params={};
    for(const [k,field] of Object.entries(fields)){
      if(!field.checkValidity()){
        display(systemsSections.find(row=>row[4].some(f=>f.key===k))[0]);field.reportValidity();throw Error('Check '+field.parentElement.firstChild.textContent+'.');
      }
      params[k]=field.type==='number'?field.valueAsNumber:field.value;
    }
    const settings=normalizeVehicleSystems(p,params);
    check(name.value.trim(),'Give this model a name.');
    const node=makeNode(draftId,'vehicleBus',{name:name.value.trim(),refs,params});
    const pending=structuredClone(ctx.snapshot());
    pending.lab??=structuredClone(g.lab);
    pending.lab.nodes=pending.lab.nodes.filter(n=>n.id!==draftId).concat(node);
    pending.workspace.vehicleSystems={...pending.workspace.vehicleSystems,[record[0]]:preferences};
    return {project:pending,model:node,settings};
  }
  function exportSettings(model,run){
    return openExport({title:model.name+' · Applied draft settings',filename:model.name+'-settings',
      metadata:run&&runExport(run,g===ctx.graph?'current':'stale',{source:'Model settings'}),
      rows:[['Parameter','Label','Value','Unit'],...Object.entries(model.refs).map(([k,v])=>[k,byId(v)?.name,v,'ID']),
        ...systemsFields.map(f=>[f.key,f.label,model.params[f.key],f.unit??''])]});
  }
  async function commit(publish){
    const {project,model,settings}=read();
    const nodes=project.lab.nodes;
    const channels=[];
    for(const key of publish?.keys??[]){
      const axis=key.startsWith('axis:'),kind=axis?'vehicleAxis':'vehicleValue',argument=axis?'bodyAxis':'quantity';
      const field=axis?key.slice(5):key;
      let n=nodes.find(n=>n.op===kind&&n.refs.bus===model.id&&n.params[argument]===field);
      const title=axis?(field==='panel'?'Panel normal':'Body +'+field):systemsOutputs[key][0];
      if(!n){
        n=makeNode(id('system'),kind,{name:(model.name+' · '+title).slice(0,100),refs:{bus:model.id},params:{[argument]:field}});
        nodes.push(n);
      }
      channels.push(n.id);
    }
    let selected=channels[0]??model.id;
    if(publish?.report){
      const stepSeconds=Math.max(.1,settings.sampleS);
      selected=id('systems-report');
      project.lab.reports.push({id:selected,name:(model.name+' · Engineering report').slice(0,100),channels,stepSeconds,
        selection:{start:settings.start,end:settings.end}});
    }
    await ctx.change(project,selected,publish?'Published linked systems outputs':'Saved spacecraft systems');
    w.close();
    if(!publish)openVehicleSystems(ctx,model.id,{result,finer});
    else if(publish.report)await ctx.run({id:selected});
  }
  function launch(checkStep){
    try{
      idle();
      const x=read();
      const roots=Object.values(x.model.refs);
      const manifest=studyRun(p,'spacecraft-systems',x.model.id,
        {model:x.model,inputs:roots.map(id=>[id,g.signature(id,0)]),refine:checkStep},
        roots.flatMap(id=>[...g.walk(id)]),{model:systemsVersion,provider:trajectoryProvider(record[16]),
          sampleSeconds:x.settings.sampleS,stepSeconds:x.settings.stepS,refine:checkStep});
      const cost=systemsCost(x.settings,record[16]?.attitudeProgram?.dynamics?.modelId===x.model.id);
      const workerMiB=cost.workerMiB*(checkStep?2:1);
      const estimate=Math.ceil(cost.outputMiB+workerMiB);
      if(estimate>384&&!confirm('This run may need about '+estimate.toLocaleString()+' MiB across the page and worker. Additional events, rotation samples and exports can require more. Continue?'))return;
      const stream=sampleReader(),began=performance.now();
      const worker=job=budgetWorker('/vehicle-systems-worker.mjs','Vehicle systems',{workerMiB,
        final:data=>!!(data.error||data.result)});
      worker.onmessage=({data})=>{
        if(worker!==job)return;
        if(data.samples){stream.accept(data.samples);return;}
        if(data.progress!=null){
          const f=data.progress,seconds=(performance.now()-began)/1000;
          const eta=f>.005&&f<1&&seconds>=1?' · ~'+Math.ceil(seconds*(1-f)/f).toLocaleString()+' s remaining':'';
          note('Running locally · '+Math.round(100*f)+'%'+eta);return;
        }
        idle();
        if(data.error){note(data.error,true);return;}
        if(stream.rows.length!==cost.rows){note('Incomplete systems output. Run the model again.',true);return;}
        result=data.result;result.rows=stream.rows;finer=data.finer;result.manifest=manifest;result.model=x.model;
        offerStudyFields(ctx,w,studyFields(manifest,systemsBatches(result,x.model.name)),controls);
        render(result,finer);
      };
      worker.onerror=e=>{idle();note(e.message||'Could not load the local spacecraft worker.',true);};
      run.disabled=refine.disabled=save.disabled=true;stop.hidden=false;
      note(checkStep?'Comparing two integration steps…':'Computing spacecraft states…');
      worker.postMessage({project:x.project,modelId:x.model.id,refine:checkStep,streamRows:true});
    }catch(e){idle();error(e);}
  }

  function render(data,fine){
    resultHost.replaceChildren();resultTab.disabled=false;
    const a=data.summary,b=fine?.summary,settings=data.settings;
    const keyPairs=()=>[preferences.primary,...(preferences.secondary==='none'?[]:[preferences.secondary])];
    const selected=new Set(keyPairs());
    const cards=el(resultHost,'div','','vs-cards');
    for(const k of ['minCharge','maxBatteryK','maxPointing','deltaV']){
      const item=el(cards,'div');
      el(item,'span',headline[k][0]);el(item,'strong',val(a[k],headline[k][1],3));
    }
    const findings=[];
    if(data.safety){
      const duration=filter=>data.safety.filter(filter).reduce((n,w)=>n+(w.end-w.start)/1000,0);
      el(resultHost,'p','Closed-loop attitude · '+val(duration(()=>true),'s')+' in protection · '+val(duration(w=>w.shed),'s')+' with payload switched off. See Pointing program for the timeline.');
    }
    if(a.unservedWh>1e-7)findings.push(val(a.unservedWh,'Wh')+' unserved');
    if(a.underReserveS)findings.push(val(a.underReserveS,'s')+' below reserve');
    if(a.outsideTempS)findings.push(val(a.outsideTempS,'s')+' outside battery temperature limits');
    if(a.wheelLimitedS)findings.push(val(a.wheelLimitedS,'s')+' with torque or momentum constraints');
    if(settings.propulsion==='command'&&a.finiteBurnS<Math.min(settings.burnS,(settings.end-settings.start)/1000-settings.startBurnS)-.001)
      findings.push('Commanded burn was shortened by fuel or power');
    if(findings.length)el(resultHost,'p',findings.join(' · '),'sd-warning');
    const chartBox=el(resultHost,'div','','vs-block');
    const commands=el(chartBox,'div','','vs-inline');
    for(const [k,label] of Object.entries(groupLabels))if(presets[k])btn(commands,label,()=>{
      [left.value,right.value]=presets[k];group.value=k;redraw();
    });
    const axes=el(chartBox,'div','','vs-fields vs-pair');
    const left=select(axes,'Left axis','primary',systemsChoices,preferences.primary);
    const right=select(axes,'Right axis','secondary',{none:'Hidden',...systemsChoices},preferences.secondary);
    const figure=el(chartBox,'div','','vs-plot');
    const chartConfig=el(chartBox,'details');el(chartConfig,'summary','Plot & table settings');
    const chartOptions=el(chartConfig,'div','','vs-fields');
    const scale=select(chartOptions,'Scale','scale',{fit:'Fit each curve',zero:'Include zero'},preferences.scale);
    const dots=select(chartOptions,'Sample markers','showDots',{off:'Hidden',on:'Show up to 500'},preferences.showDots);
    const digits=select(chartOptions,'Table decimals','digits',Object.fromEntries([2,3,4,6,9].map(n=>[n,n])),3);
    const exports=el(resultHost,'div','','vs-inline');
    const source=select(exports,'Export source','source',{plot:'Visible curves & image',all:'Every recorded field',group:'Current group',
      selected:'Checked channels',summary:'Run metrics',energy:'Integrated energy flows',attitude:'Attitude history · TEME',settings:'Model settings'});
    const headerFor=key=>systemsOutputs[key][0];
    const exportBtn=btn(exports,'Export…',guard(async()=>{
      const key=source.value;
      if(key==='settings')return exportSettings(data.model,data.manifest);
      let rows,units;
      if(key==='summary')rows=summaryRows(a,b);
      else if(key==='energy')rows=energyRows(a,b);
      else if(key==='attitude'){
        rows=[['UTC','qx','qy','qz','qw','hinge_deg'],...data.rows.map(r=>[iso(r.time),
          ...axesQuaternion(['X','Y','Z'].map(k=>systemsAxis(data,r.time,k))),r.hinge])];
      }else{
        const keys=key==='all'?all:key==='selected'?[...selected].filter(k=>!k.startsWith('axis:')):key==='group'?topic(group.value):[...new Set(keyPairs())];
        const vectors=key==='selected'?[...selected].filter(k=>k.startsWith('axis:')).map(k=>k.slice(5)):[];
        check(keys.length+vectors.length,'Check at least one channel.');
        rows=[['UTC',...keys.map(headerFor),...vectors.flatMap(k=>['X','Y','Z'].map(axis=>k+' direction · TEME '+axis))],
          ...data.rows.map(r=>[iso(r.time),...keys.map(k=>r[k]),...vectors.flatMap(k=>systemsAxis(data,r.time,k))])];
        units=['',...keys.map(k=>systemsOutputs[k][1]),...vectors.flatMap(()=>['1','1','1'])];
      }
      await openExport({title:record[1]+' · '+source.selectedOptions[0].text,filename:'systems-'+record[0]+'-'+key,rows,units,
        visual:key==='plot'?svg:null,metadata:runExport(data.manifest,g===ctx.graph?'current':'stale',
          {model:systemsVersion,recordId:record[0],provider:data.manifest.settings.provider,settings,source:key,
            start:iso(settings.start),end:iso(settings.end),refinedMaximumStep:fine?.stepS,
            payloadAvailability:data.model.refs.payloadGate??'',payloadSource:data.model.refs.payloadSource??''})});
    }));exportBtn.id='vs-export';
    const grid=el(resultHost,'div','','vs-block');
    function panel(title,rows,opened){
      const m=el(grid,'details');el(m,'summary',title);m.open=opened;
      const box=el(m,'div','','vs-table'),table=el(box,'table');
      const head=el(el(table,'thead'),'tr'),body=el(table,'tbody');
      for(const v of rows[0])el(head,'th',v);
      for(const row of rows.slice(1)){
        const tr=el(body,'tr');
        for(const v of row)el(tr,'td',typeof v==='number'?text(v,+digits.value):v);
      }
    }
    const publish=el(resultHost,'div','','vs-block');
    el(publish,'h3','Publish to the Workbench');
    el(publish,'p','Save the model and publish linked channels. Reports and formulas recompute from the spacecraft and model inputs. Body and panel vectors use TEME.','sd-source');
    const choose=el(publish,'div','','vs-inline');
    const group=select(choose,'Output group','group',groupLabels,preferences.group);
    btn(choose,'Plot pair',()=>{selected.clear();keyPairs().forEach(k=>selected.add(k));refresh();});
    btn(choose,'Check group',()=>{topic(group.value).forEach(k=>selected.add(k));refresh();});
    btn(choose,'Clear',()=>{selected.clear();refresh();});
    const checks=el(publish,'div','','vs-checks');
    const vectors=el(publish,'div','','vs-checks vs-vectors');
    const publishBar=el(publish,'div','','vs-inline');
    const count=el(publishBar,'span');
    const createReport=btn(publishBar,'Create report',guard(()=>commit({keys:[...selected],report:true})),'primary');
    const addFields=btn(publishBar,'Publish fields',guard(()=>commit({keys:[...selected]})));
    function refresh(){
      checks.replaceChildren();vectors.replaceChildren();
      const update=()=>{
        count.textContent=selected.size+' checked';
        createReport.disabled=addFields.disabled=!selected.size;
      };
      function toggle(parent,k,name){
        const line=el(parent,'label'),box=el(line,'input');box.type='checkbox';box.checked=selected.has(k);box.name='output';box.value=k;
        box.onchange=()=>{if(box.checked)selected.add(k);else selected.delete(k);update();};el(line,'span',name);
      }
      for(const k of topic(group.value))toggle(checks,k,systemsChoices[k]);
      for(const k of ['X','Y','Z','panel'])toggle(vectors,'axis:'+k,k==='panel'?'Panel normal':'Body +'+k);
      update();
    }
    let svg;
    function redraw(){
      Object.assign(preferences,{primary:left.value,secondary:right.value,group:group.value,scale:scale.value,showDots:dots.value});
      figure.replaceChildren();svg=chart(ctx,figure,data,preferences);
      grid.replaceChildren();
      if(b)el(grid,'p','Refined run uses '+fine.stepS+' s maximum integration and '+fine.orbitS+' s orbital sampling. Differences below show step sensitivity, not independent physical accuracy.','sd-source');
      panel(b?'Step comparison · '+settings.stepS+' s vs '+fine.stepS+' s':'Performance and limits',summaryRows(a,b),Boolean(b));
      panel('Integrated heat and electricity · Wh',energyRows(a,b),false);
      el(grid,'p','Positive thermal storage means warming. A positive battery input charges the battery. Flows are integrated over the run, including the shorter final step.','sd-source');
      refresh();
    }
    for(const input of [left,right,scale,dots,digits,group])input.onchange=redraw;
    redraw();
    el(resultHost,'p','Output series use linear interpolation except switched loads and flags, which hold the previous sample. Finite burn torque uses the supplied mount. All displays use modeled equipment and environment assumptions.','sd-source');
    display('results');
    note('Completed locally · '+a.steps.toLocaleString('en-US')+' steps · '+data.rows.length.toLocaleString('en-US')+' output epochs'+(dirty||!model?' · Unsaved model':''));
  }
  resultTab.disabled=!result;
  relevant();
  if(result)render(result,finer);
  else{
    display('run');
    note('Run previews this draft. Save model adds a reusable battery charge component and its settings to the scenario.');
  }
}
