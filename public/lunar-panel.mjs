import {studyFields,offerStudyFields} from './study-outputs.mjs';
import {studyRun,runExport} from './run-manifest.mjs';
import {budgetWorker} from './compute-settings.mjs';
import {runTask} from './worker-protocol.mjs';
import {lunarOrbitFields,lunarStationFields,lunarRecipe,lunarEvents,lunarFields} from './lunar-schema.mjs';
import {lunarEstimate} from './lunar-study.mjs';
import {download} from './studio-plot.mjs';
import {csvTable} from './figures.mjs';
import {newId} from './scenario-contract.mjs';

const iso=t=>new Date(t).toISOString(),labels=columns=>Object.fromEntries(Object.entries(columns).map(([k,[name]])=>[k,name]));
const earthFields=[
  ['semiMajorAxisKm','Semimajor axis · km',42164.17,6378.137],
  ['eccentricity','Eccentricity',0,0,1],['inclination','Inclination · °',0,0,180],
  ['raan','Ascending node · °',0],['argument','Argument of perigee · °',0],['anomaly','Mean anomaly · °',0]
];
function fields(ctx,host,list,prefix=''){
  const grid=ctx.el(host,'div','','sd-pair'),controls={};
  grid.style.gridTemplateColumns='repeat(auto-fit,minmax(min(165px,100%),1fr))';
  for(const [key,label,value,min,max] of list)
    controls[key]=ctx.input(grid,label,prefix+key,value,'number',{...(min==null?{}:{min}),...(max==null?{}:{max})});
  return controls;
}
const values=controls=>Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.valueAsNumber]));
const set=(controls,params)=>Object.entries(controls).forEach(([k,v])=>v.value=params[k]);
function eventRows(result){
  const rows=[];
  for(const [kind,edges] of Object.entries(result.events)){
    let start=result.initial[kind]?result.start:null;
    for(const [s,on] of edges){
      const t=result.start+Math.round(s*1000);
      if(on)start=t;
      else{rows.push([kind,start,t]);start=null;}
    }
    if(start!=null&&start<result.end)rows.push([kind,start,result.end]);
  }
  return rows.sort((a,b)=>a[1]-b[1]);
}
export function openLunar(ctx,change){
  const {el,input,select,btn}=ctx,w=ctx.windowFor('lunar','Lunar mission','wide'),host=w.body;
  const scenario=ctx.project,graph=ctx.graph,epoch=scenario.epoch??scenario.start;
  const details=el(host,'details');details.open=true;
  el(details,'summary','Orbit, surface station and relay');
  const form=el(details,'form');
  form.onsubmit=e=>{e.preventDefault();preview()};
  const header=el(form,'div','','sd-pair');
  const name=input(header,'Mission name','name','Moon','text',{maxLength:64});
  const existing=graph.lab.nodes.filter(n=>n.op==='lunarValue'&&n.id.endsWith('-altitudeKm')&&
    graph.objects.has(n.id.replace(/-altitudeKm$/,'-stationElevationDeg'))&&graph.objects.has(n.id.replace(/-altitudeKm$/,'-relayRangeKm')));
  const source=select(header,'Start from','source',{new:'New design',...Object.fromEntries(existing.map(n=>
    [n.id,graph.objects.get(n.refs.orbiter).name]))},'new',true);
  const box=(parent,title)=>{
    const field=el(parent,'fieldset');el(field,'legend',title);return field;
  };
  const orb=box(form,'Moon orbiter · GCRF two-body');
  const orbit=fields(ctx,orb,lunarOrbitFields);
  el(orb,'p','Epoch '+iso(epoch)+' · use TT seconds for the offset. Periapsis must exceed 1,737.4 km.','sd-source');
  const site=box(form,'IAU Moon station · spherical surface');
  const station=fields(ctx,site,[...lunarStationFields,['mask','Elevation mask · °',0,0,90]]);
  const link=box(form,'Earth relay');
  const relay=select(link,'Spacecraft','relay',{new:'Create a two-body relay',...Object.fromEntries(scenario.records.map(r=>['sat:'+r[0],r[1]]))},
    ctx.selected?.startsWith('sat:')?ctx.selected:scenario.records.length?'sat:'+scenario.records[0][0]:'new',true);
  const fresh=el(link,'div'),relayName=input(fresh,'Relay name','relayName','Earth relay','text',{maxLength:64});
  const earth=fields(ctx,fresh,earthFields,'relay_');
  el(fresh,'p','TEME elements at scenario start '+iso(scenario.start),'sd-source');
  const sample=box(form,'Preview interval and report spacing'),times=el(sample,'div','','sd-pair');
  const date=(label,key,t)=>input(times,label,key,iso(t).slice(0,-1),'datetime-local',{step:'.001'});
  const from=date('Preview from · UTC','from',scenario.start),until=date('Preview to · UTC','until',scenario.end);
  const settings=fields(ctx,sample,[['stepSeconds','Report and preview step · s',30,.1,86400],['searchSeconds','Contact search · s',15,.1,86400]]);
  el(sample,'p','A short contact can fall between search times. Halve the search step to check convergence. Workbench reports follow the scenario interval.','sd-source');
  const controls=el(host,'div','','sd-actions'),compute=btn(controls,'Preview',preview,'primary');
  host.prepend(controls);
  const stop=btn(controls,'Stop',()=>job?.abort());stop.hidden=true;
  const insert=btn(controls,'Insert into Workbench',install);
  const script=btn(controls,'Commands JSON',()=>{
    try{download(JSON.stringify(lunarRecipe(read()),null,2),'lunar-commands.json','application/json')}catch(e){warn(e)}
  });
  const resources=el(host,'p','','sd-source'),output=el(host,'div');
  let job,cleanup;
  const missionId='moon-'+newId(),newRelayId='sat:3'+String(crypto.getRandomValues(new Uint32Array(1))[0]%1e9).padStart(9,'0');
  function warn(e){w.notice.textContent=e.message}
  function loadProfile(){
    const n=graph.objects.get(source.value);
    if(!n){
      set(orbit,Object.fromEntries(lunarOrbitFields.map(([k,,v])=>[k,v])));
      set(station,{...Object.fromEntries(lunarStationFields.map(([k,,v])=>[k,v])),mask:0});
      set(settings,{stepSeconds:30,searchSeconds:15});
      name.value='Moon';sync();return;
    }
    const root=n.id.slice(0,-'-altitudeKm'.length),node=k=>graph.items.get(root+'-'+k);
    set(orbit,graph.objects.get(n.refs.orbiter).params);
    set(station,{...graph.objects.get(node('stationElevationDeg').refs.station).params,mask:node('station')?.params?.threshold??0});
    name.value=graph.objects.get(n.refs.orbiter).name.replace(/ · Orbiter$/,'');
    relay.value=node('relayRangeKm').refs.relay;settings.stepSeconds.value=node('report')?.stepSeconds??30;
    settings.searchSeconds.value=node('report')?.selection?.eventStep??15;
    sync();w.notice.textContent='Loaded the saved elements. Insert creates a separate variant. For linked parameters edit the original in Workbench.';
  }
  source.onchange=loadProfile;
  function read(){
    if(!form.checkValidity()){details.open=true;form.reportValidity();throw Error('Check the highlighted value.')}
    if(ctx.project!==scenario)throw Error('The scenario changed. Reopen Lunar mission to refresh its inputs.');
    const {mask,...position}=values(station),start=from.valueAsNumber,end=until.valueAsNumber;
    if(start<scenario.start||end>scenario.end)throw Error('Choose a preview interval inside the scenario.');
    const current=relay.value==='new'?null:graph.items.get(relay.value).record;
    const relayCommand=current?null:{action:'insert',kind:'vehicle',id:newRelayId,spec:{
      kind:'ideal',epoch:scenario.start,name:relayName.value.trim(),propagator:'two-body',
      definition:{sourceType:'keplerian',anomalyType:'mean',...values(earth)}}};
    return {name:name.value.trim(),id:missionId,orbit:values(orbit),station:position,
      mask,start,end,epoch,...values(settings),relay:current,relayCommand,relayId:current?relay.value:newRelayId};
  }
  function sync(){
    cleanup?.();cleanup=null;output.replaceChildren();w.notice.textContent='';
    fresh.hidden=relay.value!=='new';
    for(const f of fresh.querySelectorAll('input'))f.disabled=fresh.hidden;
    try{
      const size=lunarEstimate({start:from.valueAsNumber,end:until.valueAsNumber,...values(settings)});
      resources.textContent=size.rows.toLocaleString()+' samples · '+size.brackets.toLocaleString()+' search steps · about '+Math.ceil(size.workingMiB)+' MiB working memory';
    }catch(e){resources.textContent=e.message}
  }
  function busy(on){
    form.inert=on;compute.disabled=insert.disabled=script.disabled=on;
    stop.hidden=!job;controls.setAttribute('aria-busy',String(on));
  }
  async function preview(){
    try{
      sync();const cfg=read(),size=lunarEstimate(cfg);
      job=new AbortController();busy(true);
      w.notice.textContent='Waiting for a local worker…';
      const worker=budgetWorker('/lunar-worker.mjs','Lunar analysis',{workerMiB:Math.ceil(size.workingMiB)});
      const result=await runTask(worker,'analyze',cfg,{signal:job.signal,progress:x=>w.notice.textContent='Computing '+x+'%'});
      if(!host.isConnected)return;
      details.open=false;host.scrollTop=0;
      const manifest=studyRun(scenario,'lunar','@lunar:'+cfg.relayId,cfg,cfg.relay?[cfg.relayId]:[],
        {referenceOrbit:'IAU Moon · '+cfg.name,stepSeconds:cfg.stepSeconds});
      const columns=Object.fromEntries(Object.entries(lunarFields).map(([k,[label,unit]])=>
        [k,[label,unit,k==='longitudeDeg'?'nearest':'linear',s=>s[1][k]]]));
      offerStudyFields(ctx,w,studyFields(manifest,[{id:'track',title:cfg.name,rows:result.samples,
        gapSeconds:Math.round(cfg.stepSeconds*1000)/1000,time:s=>s[0],columns,frame:'IAU Moon'}]),controls);
      cleanup=render(ctx,output,result,manifest);
      w.notice.textContent='Preview only · insert to save the objects, conditions and report.';
    }catch(e){details.open=true;warn(e)}
    finally{job=null;busy(false)}
  }
  async function install(){
    try{
      const document=lunarRecipe(read());
      busy(true);w.notice.textContent='Checking Workbench dependencies…';
      const result=await ctx.compute({mode:'actions',document},ctx.snapshot());
      if(!host.isConnected||ctx.project!==scenario)throw Error('The scenario changed. Reopen Lunar mission.');
      result.project.workspace.desk=ctx.snapshot().workspace.desk;
      await change(result.project,missionId+'-report','Insert lunar mission');
      w.close();
    }catch(e){details.open=true;warn(e)}
    finally{busy(false)}
  }
  form.addEventListener('input',sync);relay.onchange=sync;
  w.dispose=()=>{job?.abort();cleanup?.()};
  sync();
}

function render(ctx,host,result,manifest){
  const {el,btn,select}=ctx,{samples,station,mask}=result;
  const title=el(host,'div','','sd-actions');
  el(title,'strong',result.name+' · IAU Moon');
  el(title,'span','Track in sunlight','sd-source').style.color='#7ce9da';
  el(title,'span','In shadow','sd-source').style.color='#ffb665';
  el(title,'span','◆ Station','sd-source');
  const canvas=el(host,'canvas');
  canvas.style.cssText='display:block;width:100%;aspect-ratio:2;background:#07111d;border-radius:5px';
  canvas.setAttribute('aria-label','Lunar ground track. Use the time slider to move the orbiter.');
  const slider=el(host,'input');
  Object.assign(slider,{type:'range',min:0,max:samples.length-1,value:0});
  slider.style.cssText='display:block;width:100%;accent-color:#7ce9da';
  slider.setAttribute('aria-label','Lunar sample');
  const row=el(host,'div','','sd-actions'),stamp=el(row,'strong');
  btn(row,'Go to time',()=>ctx.seek(samples[+slider.value][0]));
  const quantity=select(row,'Readout','quantity',labels(lunarFields),'altitudeKm');
  const value=el(row,'span'),info=el(host,'p','','sd-source');
  const rows=eventRows(result),tools=el(host,'div','','sd-actions');
  const filter=select(tools,'Contact type','contact',{all:'All intervals',...labels(lunarEvents)},'all');
  const selected=()=>rows.filter(([k])=>filter.value==='all'||filter.value===k);
  const exportName=label=>'lunar-'+label+'-frozen-'+manifest.revision;
  const contactRows=()=>[['Condition','From UTC','Through UTC','Duration (s)','run_revision','state'],
    ...selected().map(([k,a,b])=>[lunarEvents[k][0],iso(a),iso(b),(b-a)/1000,manifest.revision,'frozen'])];
  btn(tools,'Contacts CSV',()=>download(csvTable(contactRows()),exportName('contacts')+'.csv','text/csv'));
  btn(tools,'Samples CSV',()=>{
    const fields=Object.keys(lunarFields);
    download(csvTable([['UTC',...fields.map(k=>lunarFields[k].join(' · ')),'run_revision','state'],
      ...samples.map(([t,r])=>[iso(t),...fields.map(k=>r[k]),manifest.revision,'frozen'])]),exportName('samples')+'.csv','text/csv');
  });
  btn(tools,'Results JSON',()=>download(JSON.stringify({...result,...runExport(manifest,'frozen')}),exportName('results')+'.json','application/json'));
  btn(tools,'Export samples…',async()=>{
    const {openExport}=await import('./studio-export.mjs');
    const fields=Object.keys(lunarFields);
    openExport({title:'Lunar samples',filename:exportName('samples'),metadata:runExport(manifest,'frozen'),
      rows:{header:['UTC',...fields.map(k=>lunarFields[k].join(' · '))],count:samples.length,
        rowAt:i=>[iso(samples[i][0]),...fields.map(k=>samples[i][1][k])]}});
  });
  const table=el(host,'div');table.style.cssText='overflow:auto;max-height:200px';
  const page=el(host,'div','','sd-actions');
  function show(offset=0){
    page.replaceChildren();table.replaceChildren();
    const list=selected(),chunk=list.slice(offset,offset+40);
    const grid=el(table,'table');grid.style.cssText='width:100%;text-align:left;font-variant-numeric:tabular-nums';
    const head=el(grid,'tr');
    for(const text of ['Condition','From UTC','Through UTC','Seconds'])el(head,'th',text);
    for(const [k,a,b] of chunk){
      const line=el(grid,'tr');
      btn(el(line,'td'),lunarEvents[k][0],()=>{slider.value=Math.min(samples.length-1,Math.round((a-result.start)/(result.stepSeconds*1000)));draw();ctx.seek(a)});
      for(const text of [iso(a),iso(b),((b-a)/1000).toFixed(3)])el(line,'td',text);
    }
    el(page,'span',list.length?(offset+1)+'–'+(offset+chunk.length)+' of '+list.length+' intervals':'No intervals');
    if(offset)btn(page,'Previous',()=>show(offset-40));
    if(offset+40<list.length)btn(page,'Next',()=>show(offset+40));
    table.scrollTop=0;
  }
  filter.onchange=()=>show();show();
  el(host,'p','Geometric line of sight and same-time vacuum delay. Spherical limbs, no terrain. The orbit uses lunar point-mass gravity. The Moon image is a static LROC mosaic.','sd-source');
  const texture=new Image(),base=document.createElement('canvas');
  function point(r){return [(r.longitudeDeg+180)*base.width/360,(90-r.latitudeDeg)*base.height/180]}
  function map(){
    base.width=canvas.width=Math.max(480,Math.round(canvas.clientWidth*(window.devicePixelRatio||1)));
    base.height=canvas.height=Math.round(base.width/2);
    const g=base.getContext('2d'),w=base.width,h=base.height,d=w/800;
    g.fillStyle='#07121f';g.fillRect(0,0,w,h);
    if(texture.naturalWidth){g.globalAlpha=.51;g.drawImage(texture,0,0,w,h);g.globalAlpha=1;}
    g.lineWidth=d*.6;g.strokeStyle='#d4eeff3d';
    for(let i=1;i<12;i++){g.beginPath();g.moveTo(i*w/12,0);g.lineTo(i*w/12,h);g.stroke();}
    for(let i=1;i<6;i++){g.beginPath();g.moveTo(0,i*h/6);g.lineTo(w,i*h/6);g.stroke();}
    g.lineWidth=1.55*d;
    let [x,y]=point(samples[0][1]);
    for(const [,r] of samples){
      const [u,v]=point(r),shift=Math.abs(u-x)>w/2?Math.sign(x-u)*w:0;
      g.beginPath();g.moveTo(x,y);g.lineTo(u+shift,v);
      if(shift){g.moveTo(x-shift,y);g.lineTo(u,v);}
      g.strokeStyle=r.sunlight<.999?'#ffb665':'#7ce9da';g.stroke();x=u;y=v;
    }
    g.translate(...point(station));g.rotate(Math.PI/4);g.lineWidth=2*d;
    g.fillStyle='white';g.strokeStyle='#07121f';g.fillRect(-5*d,-5*d,10*d,10*d);g.strokeRect(-5*d,-5*d,10*d,10*d);
    draw();
  }
  function draw(){
    const [t,r]=samples[+slider.value],g=canvas.getContext('2d');
    g.drawImage(base,0,0);g.beginPath();g.arc(...point(r),canvas.width/130,0,2*Math.PI);
    g.fillStyle=r.sunlight<.999?'#ffb665':'#7ce9da';g.fill();g.strokeStyle='white';g.lineWidth=canvas.width/400;g.stroke();
    const k=quantity.value;
    stamp.textContent=iso(t);value.textContent=r[k].toFixed(4)+' '+lunarFields[k][1];
    info.textContent='Station '+(r.stationElevationDeg>=mask?'in view':'below mask')+' · '+r.stationElevationDeg.toFixed(2)+'° elevation · Relay '+
      (r.sight?'visible':'blocked')+' · '+r.relayRangeKm.toFixed(1)+' km · '+(r.sunlight*100).toFixed(1)+'% of Sun visible';
  }
  quantity.onchange=slider.oninput=draw;
  texture.onload=map;texture.src='/orbit-assets/moon-lroc.jpg';
  const resize=new ResizeObserver(map);resize.observe(canvas);map();
  return ()=>{resize.disconnect();texture.onload=null};
}
