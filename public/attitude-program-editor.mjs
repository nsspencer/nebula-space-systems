import {yawFields,yawDefaults} from './gnss-yaw.mjs';
import {systemsCost,designDefaults,engineeringDefaults,dragClocks} from './systems-schema.mjs';
import {scheduleEditor} from './attitude-schedule-editor.mjs';
import {solarProfiles,solarReferences,protectionProfiles,protectionSources,profileKinds,axesNames,lights,directions,validateProgram} from './attitude-program.mjs';
import {busHistory} from './astro.mjs';
import {aemAttitudeCsv,orbitFileLines} from './orbit-exchange.mjs';
import {parseAttitude,profileOffsets} from './attitude-history.mjs';
const sightOptions={inherit:'Use spacecraft setting',...solarReferences};
const axes=Object.fromEntries(axesNames.map(v=>[v,v]));
function yawControls(host,make,kind,initial){
  let last;
  const drafts=new Map();
  const controls=Object.entries(yawFields).map(([key,[label,unit]])=>[key,make(host,key,label+' · '+unit,0)]);
  return ()=>{
    if(last===kind.value)return;
    if(last)drafts.set(last,Object.fromEntries(controls.map(([key,input])=>[key,input.value])));
    const values=yawDefaults[kind.value]??{},draft=last?drafts.get(kind.value):initial;
    host.hidden=!Object.keys(values).length;
    for(const [key,input] of controls){
      input.disabled=input.parentElement.hidden=!Object.hasOwn(values,key);
      input.value=input.disabled?'':draft?.[key]??values[key];
    }
    last=kind.value;
  };
}
const triple=s=>s.trim().split(/[ ,]+/).map(Number);
export function programEditor(ctx,f,custom,lib,owner){
  const {el,input,select,btn,project}=ctx,p=custom.attitudeProgram??{};
  const frames={...axes},vectors={...directions};
  for(const [id,node] of ctx.graph.objects)if(node.type==='vector'){
    const key='workbench:'+id,title='Workbench · '+node.name;
    vectors[key]=title;
    if(node.op==='namedFrame')frames[key]=title;
  }
  const targets={sun:'Sun',moon:'Moon'};
  for(const [i,site] of project.targets.entries())targets['point:'+(site.id??'target-'+i)]=site.label;
  for(const rec of project.records)if('sat:'+rec[0]!==owner)targets['sat:'+rec[0]]=rec[1]+' · '+rec[0];
  const notify=()=>f.dispatchEvent(new Event('input',{bubbles:true}));
  const origin=input(f,'Program epoch · UTC','programEpoch',new Date(p.epoch??project.start).toISOString().slice(0,-1),'datetime-local',{step:.001});
  const rows=[];
  let nextRule=p.nextRule??1;
  for(const [i,r] of (p.rules??[]).entries())nextRule=Math.max(nextRule,(r.uid??i+1)+1);
  const planner=scheduleEditor(ctx,f,p,origin,owner,rows);
  el(f,'p','Rules override mission and body pointing. In instant mode the highest priority wins. Ties use the first rule. Blank times leave that side open.');
  const count=el(f,'input');Object.assign(count,{type:'hidden',name:'ruleCount',value:0});
  const track=el(f,'div'),cards=el(f,'div');
  function draw(){
    track.replaceChildren();
    if(!rows.length||planner.enabled())return;
    const span=(project.end-project.start)/1000,offset=(Date.parse(origin.value+'Z')-project.start)/1000;
    el(track,'small','Scenario start → end · scheduled windows before illumination checks');
    for(const row of rows){
      const r=row.read(),left=Math.max(0,offset+(r.start??-Infinity)),right=Math.min(span,offset+(r.stop??Infinity));
      const line=btn(track,(r.name||profileKinds[r.kind])+(right>left?'':' · outside scenario'),()=>{row.card.open=true;row.card.scrollIntoView({block:'nearest'});});
      line.style.cssText='width:100%;text-align:left;margin:2px 0;overflow:hidden;text-overflow:ellipsis';
      if(right>left)line.style.background='linear-gradient(to right,transparent '+left/span*100+'%,#216569 '+left/span*100+'% '+right/span*100+'%,transparent '+right/span*100+'%)';
    }
  }
  function add(r={},loading=false){
    const card=el(cards,'details'),title=el(card,'summary');
    const id=el(card,'input');
    const saved=p.rules?.[rows.length]===r;
    Object.assign(id,{type:'hidden',name:'program_uid',value:r.uid??(saved?rows.length+1:nextRule++)});
    const pair=()=>el(card,'div','','sd-pair');
    const values={},show=new Map(),controls={};
    function field(host,key,label,initial,type='number',required=true){
      const n=input(host,label,'program_'+key,r[key]??initial,type,{required});
      controls[key]=n;
      values[key]=()=>type==='number'?(n.value===''?undefined:n.valueAsNumber):n.value;
      return n;
    }
    function pick(host,key,label,choices,initial){
      const n=select(host,label,'program_'+key,choices,r[key]??initial,true);
      controls[key]=n;
      values[key]=()=>n.value;
      return n;
    }
    function vec(host,key,label,start){
      const n=field(host,key,label,start,'text');
      values[key]=()=>triple(n.value);
      return n;
    }
    const head=pair(),name=field(head,'name','Rule name','','text',false);
    field(head,'priority','Priority',0);
    const times=pair();
    field(times,'start','Start · s','','number',false);field(times,'stop','End · s','','number',false);
    const modes=pair(),kind=pick(modes,'kind','Profile',profileKinds,'fixed');
    pick(modes,'light','Lighting',lights,'any');
    const target=pair();
    let targetPicker;
    function ensureTarget(){
      if(targetPicker)return;
      targetPicker=select(target,'Point at','program_target',targets,r.target??'sun',true);
      controls.target=targetPicker;values.target=()=>targetPicker.value;
      pick(target,'access','Eligibility',{visible:'Clear line of sight',always:'Even when occulted'},'visible');
      field(target,'mask','Site elevation mask · °',0);
    }
    const base=pair(),frame=pick(base,'frame','Reference frame',frames,'GCRF');
    const roll=field(base,'roll','Roll / phase · °',0);
    const offset=field(base,'profileOffset','Profile offset · °',0);
    const representation=select(base,'Orientation','program_representation',{axes:'Use frame axes',angles:'Yaw, pitch, bank · 3-2-1',q:'Quaternion · scalar last'},
      r.quaternion?'q':r.yawDeg!=null||r.pitchDeg!=null||r.bankDeg!=null?'angles':'axes');
    const euler=pair();
    for(const [key,label] of [['yawDeg','Yaw'],['pitchDeg','Pitch'],['bankDeg','Bank']])field(euler,key,label+' · °',0);
    const q=vec(card,'quaternion','Unit quaternion · X, Y, Z, W','0,0,0,1');
    show.set(representation.parentElement,()=>kind.value==='fixed');
    show.set(euler,()=>kind.value==='fixed'&&representation.value==='angles');
    show.set(q.parentElement,()=>kind.value==='fixed'&&representation.value==='q');
    const yaw=yawControls(pair(),field,kind,r);
    const sight=pick(base,'solarReference','Sun reference',sightOptions,'inherit');
    values.solarReference=()=>sight.value==='inherit'?undefined:sight.value;
    const hint=el(card,'small');
    show.set(offset.parentElement,()=>Object.hasOwn(profileOffsets,kind.value));
    const bodies=pair();
    vec(bodies,'body','Body alignment · XYZ','0,0,1');vec(bodies,'secondary','Body constraint · XYZ','1,0,0');
    const align=pair(),z=pick(align,'align','Align to',vectors,'axis'),x=pick(align,'constrain','Constrain to',vectors,r.kind==='target'?'normal':'axis');
    const coords=pair(),d=vec(coords,'direction','Alignment vector','0,0,1'),ref=vec(coords,'reference','Constraint vector','1,0,0');
    const ra=pair();
    field(ra,'ra','RA · °',0);field(ra,'dec','Declination · °',0);
    const spin=pair();
    field(spin,'spin','Spin · °/s',0);
    const coning=pair();
    field(coning,'precession','Precession · °/s',0);field(coning,'precessionPhase','Precession phase · °',0);
    field(coning,'cone','Cone half-angle · °',0);
    show.set(frame.parentElement,()=>['align','target','fixed','radec','inertialNadir','spin'].includes(kind.value));
    show.set(sight.parentElement,()=>solarProfiles.has(kind.value)||
      ['spin','align','target'].includes(kind.value)&&(
        kind.value==='target'&&targetPicker?.value==='sun'||['sun','antisun'].includes(x.value)||
        kind.value!=='target'&&['sun','antisun'].includes(z.value)));
    show.set(target,()=>kind.value==='target');
    show.set(z.parentElement,()=>['align','spin'].includes(kind.value));
    show.set(x.parentElement,()=>['align','spin','target'].includes(kind.value));show.set(ra,()=>['radec','inertialNadir'].includes(kind.value));
    show.set(spin,()=>['spin','spinSun','spinNadir'].includes(kind.value));
    show.set(coning,()=>kind.value==='spin');
    show.set(d.parentElement,()=>['spin','align'].includes(kind.value)&&z.value==='axis');
    show.set(ref.parentElement,()=>['spin','target','align'].includes(kind.value)&&x.value==='axis');
    const schedule=planner.controls(card,r,controls);
    const row={card,...schedule,read:()=>({uid:Number(id.value),...Object.fromEntries(Object.entries(values).filter(([key])=>!controls[key].disabled)
      .map(([k,get])=>[k,get()]).filter(([,v])=>v!==undefined)),...schedule.read()})};
    function update(){
      if(kind.value==='target')ensureTarget();
      yaw();
      const mode=kind.value,def=profileOffsets[mode];
      if(def)offset.parentElement.firstChild.data=def[2]+' · °';
      roll.parentElement.firstChild.data=mode.startsWith('spin')?'Spin phase · °':'Roll about Z · °';
      d.parentElement.firstChild.data=mode==='spin'?'Precession axis · XYZ':'Alignment vector';
      ref.parentElement.firstChild.data=mode==='spin'?'Zero phase · XYZ':'Constraint vector';
      for(const option of frame.options)option.disabled=mode==='inertialNadir'&&!['GCRF','J2000','EME2000'].includes(option.value);
      if(frame.selectedOptions[0]?.disabled)frame.value='GCRF';
      const tips={
        minDrag:'The narrowest box and panel cross section faces the Earth-relative flow. Choose the geometry and clocking under Engineering pointing. Body overrides apply after the optimization.',
        maxPower:'Point the panel toward the Sun, then turn the radiator away from Earth where possible. Use Engineering pointing to choose the geometry.',
        thermalSafe:'Turn the +Z radiator toward deep space within the solar exclusion and minimum panel incidence. A conflicting power request gives way to the radiator exclusion.',
        xpop:'X follows the orbit normal opposite the Sun. Its sign switches at zero beta. Use bus limits to model the turn.',
        xpopHold:'Freeze XPOP in GCRF at the window start or program epoch. Each repeat takes a new reference.',
        fixed:'Rotate profile axes into the selected frame. Apply Z roll last, before remapping the body axes.',
        sunLimb:'Z follows the projected surface normal at the WGS84 tangent nearest the Sun.',
        sunPlane:'Z follows orbit normal × Sun. The direction is undefined at solar beta ±90°.',
        groundNadir:'X follows Earth-relative motion, including radial speed. Avoid stationary orbits.',
        groundRadial:'X follows Earth-relative motion, including radial speed. Avoid stationary orbits.',
        ecf:'X follows the ground track. At zero speed, the solver uses the orbital tangent.',
        spinSun:'Zero phase puts X toward ecliptic north. Spin is relative to this moving frame.',
        spinNadir:'Zero phase puts Y opposite orbit normal. Spin is relative to LVLH.',
        spin:'Align to the precession axis. Constrain to the zero-phase reference. Spin is relative to this pair, even when they move. Parallel directions give no solution.',
        inertialNadir:'RA and declination fix Z. X follows the projected nadir.',
        gpsNominal:'Nominal +X toward the Sun. No special eclipse or noon turns.',
        reverseYaw:'Nominal −X toward the Sun. No special eclipse or noon turns.',
        galileoIOV:'The auxiliary Sun keeps the entry-side sign through noon or midnight. Width and beta set the two projection thresholds.',
        galileoFOC:'A cosine turn starts on inward crossing below the beta limit. Width sets the collinearity angle.',
        gpsIIALinear:'Linear positive-rate midnight turn. Bias selects the noon turn direction. Width sets the shadow angle.',
        gpsIIFLinear:'Linear yaw across the shadow angle. Bias selects the noon turn direction.',
        gpsIIA:'The biased yaw reverses into eclipse and recovers on the quicker of the two calculated routes.',
        gpsIIF:'Bias sets the noon direction threshold. Inside the beta limit, yaw spans the eclipse along the short arc.',
        gpsIIR:'Both noon and midnight turns hold the specified rate until nominal yaw is regained.',
        qzss:'Below 20° absolute solar beta, −Y follows orbit normal. Otherwise −X faces the Sun.'};
      hint.textContent=[tips[mode],def&&'Apply the signed profile offset first, then right-handed Z roll.'].filter(Boolean).join(' ');
      hint.hidden=!hint.textContent;
      title.textContent=(name.value||profileKinds[kind.value])+' · '+lights[values.light()];
      for(const [node,visible] of show){
        node.hidden=!visible();
        for(const n of node.querySelectorAll('input,select'))n.disabled=node.hidden;
      }
      schedule.refreshPlan();
      if(!loading)draw();
    }
    rows.push(row);count.value=rows.length;
    btn(card,'Remove rule',()=>{rows.splice(rows.indexOf(row),1);card.remove();count.value=rows.length;draw();notify();});
    card.oninput=card.onchange=update;update();loading=false;
    return card;
  }
  for(const r of p.rules??[])add(r,true);
  draw();
  count.onchange=()=>{
    const n=Number(count.value);
    while(rows.length<n)add({},true);
    while(rows.length>n)rows.pop().card.remove();
    draw();
  };
  origin.oninput=draw;
  f.elements.planMode.addEventListener('input',draw);
  btn(f,'Add pointing rule',()=>{const card=add();card.open=true;notify();card.scrollIntoView({block:'nearest'});});
  const engineering=engineeringEditor(ctx,f,p,owner);
  const dynamics=protectionEditor(ctx,f,p.dynamics,owner,notify);
  engineering.attach(f.elements.controlModel);
  const bias=input(f,'Estimate bias · XYZ rotations in degrees','programBias',p.bias?.join(', ')??'','text',{required:false,placeholder:'0, 0, 0'});
  const files=el(f,'details');
  el(files,'summary','External command, realized and estimated histories');
  el(files,'p','Import a single CCSDS AEM arc or CSV with UTC or elapsed seconds, qx, qy, qz, qw. Rotations map body to TEME. Command data overrides rules within its arc. Realized and estimated data are unavailable outside their supplied arcs. Estimate data overrides fixed bias.');
  const sources={};
  for(const [key,label] of Object.entries({commandCsv:'Command',actualCsv:'Realized',estimateCsv:'Estimate'})){
    const box=el(files,'label',label+' · CSV','field'),text=el(box,'textarea');
    text.name=key;text.rows=3;text.value=p[key]??'';sources[key]=text;
    const upload=el(files,'input');upload.type='file';upload.accept='.aem,.kvn,.csv,.txt';upload.setAttribute('aria-label','Import '+label);
    const info=el(files,'small');
    upload.onchange=async()=>{
      const file=upload.files[0];if(!file)return;
      try{
        const raw=await file.text(),csv=raw.includes('CCSDS_AEM_VERS')?aemAttitudeCsv(raw,lib,custom.forces):raw;
        const {rows}=parseAttitude(csv);
        text.value=csv;info.textContent=rows.length+' samples · '+file.name;notify();
      }catch(e){info.textContent=e.message;}finally{upload.value='';}
    };
  }
  function read(){
    const data={version:1,epoch:Date.parse(origin.value+'Z'),rules:rows.map(row=>row.read())};
    data.nextRule=data.rules.reduce((n,r)=>Math.max(n,r.uid+1),nextRule);
    if(planner.enabled())data.schedule=planner.read();
    if(dynamics.enabled())data.dynamics=dynamics.read();
    const design=engineering.read();
    if(design)data.engineering=design;
    if(bias.value.trim())data.bias=triple(bias.value);
    for(const [k,n] of Object.entries(sources))if(n.value.trim())data[k]=n.value.trim();
    if(!rows.length&&!data.engineering&&!data.dynamics&&!data.bias&&!data.actualCsv&&!data.estimateCsv&&!data.commandCsv)return undefined;
    return validateProgram(data);
  }
  planner.connect(read);
  return read;
}

export function historyPanel(ctx,f,record,lib){
  const {project,el,input,btn,select}=ctx;
  el(f,'p','Export one continuous arc from the saved spacecraft. Apply your edits first. Each quaternion rotates body axes into TEME. Choose a step short enough to resolve slews and spin.');
  const pair=()=>el(f,'div','','sd-pair'),top=pair(),time=pair(),opts=pair();
  const source=select(top,'History','busSeries',{commanded:'Commanded',realized:'Realized',estimated:'Estimated'},'realized');
  const format=select(top,'Format','busFormat',{csv:'CSV · scalar last',aem:'CCSDS AEM'},'csv');
  const date=(key,name,t)=>input(time,name+' · UTC',key,new Date(t).toISOString().slice(0,-1),'datetime-local',{step:.001});
  const begin=date('arcStart','Start',project.start),stop=date('arcEnd','End',project.end);
  const interval=input(opts,'Sample step · s','arcStep',10,'number',{min:.001});
  const objectId=input(opts,'AEM object ID','arcId',record[0]);
  const info=el(f,'p');
  const config=()=>({start:Date.parse(begin.value+'Z'),end:Date.parse(stop.value+'Z'),history:source.value,stepMs:Math.round(interval.valueAsNumber*1000)});
  const estimate=()=>{
    const {start,end,stepMs}=config(),n=1+Math.ceil((end-start)/stepMs);
    info.textContent=end>start&&stepMs>0?n.toLocaleString()+' rows · about '+(n*110/1048576).toFixed(1)+' MiB before browser overhead':'Check time range and sample step.';
    objectId.disabled=format.value!=='aem';
  };
  f.addEventListener('input',estimate);estimate();
  let cancel;
  const save=btn(f,'Export history',async()=>{
    const options=config(),ext=format.value;
    cancel=false;save.disabled=true;abort.hidden=false;
    try{
      const r=ctx.project.records.find(r=>r[0]===record[0]);
      if(!r)throw Error('Reopen spacecraft properties.');
      const rows=busHistory(r,lib,options);
      function* csv(){
        yield 'utc,qx,qy,qz,qw';
        for(const [t,...q] of rows)yield [new Date(t).toISOString(),...q].join(',');
      }
      const stream=ext==='csv'?csv():orbitFileLines([{...options,type:'AEM',frame:'TEME',name:r[1],objectId:objectId.value,rows}],
        {comments:['Spacecraft '+r[0]+' '+options.history+' attitude','Step in ms '+options.stepMs]});
      const chunks=[];let part=[],clock=performance.now(),count=0;
      for(const row of stream){
        part.push(row+'\n');count++;
        if(part.length>=2048){chunks.push(part.join(''));part=[];}
        if(performance.now()-clock>25){
          info.textContent='Writing line '+count.toLocaleString();
          await new Promise(resolve=>setTimeout(resolve,0));
          if(cancel||!f.isConnected){info.textContent='Export cancelled';return;}
          clock=performance.now();
        }
      }
      chunks.push(part.join(''));
      const blob=new Blob(chunks,{type:ext==='csv'?'text/csv':'text/plain'});
      const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);a.download=r[0]+'-'+options.history+'.'+ext;
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      info.textContent=a.download+' · '+blob.size.toLocaleString()+' bytes';
    }catch(error){info.textContent=error.message;}
    finally{abort.hidden=true;save.disabled=false;}
  });
  const abort=btn(f,'Cancel export',()=>{cancel=true;});abort.hidden=true;
}

function engineeringEditor(ctx,f,p,owner){
  const {el,input,select,graph}=ctx,box=el(f,'details'),saved=p.engineering??{};
  const title=el(box,'summary','Engineering pointing');
  const models={'':'Use controller geometry or standard bus'};
  for(const [id,n] of graph.objects)if(n.op==='vehicleBus'&&n.refs.satellite===owner)models[id]=n.name;
  const model=select(box,'Systems geometry','engineeringModel',models,saved.modelId??'',true);
  model.required=false;
  const info=el(box,'p');
  const drag=select(box,'Minimum drag clocking','dragClock',dragClocks,saved.dragClock??engineeringDefaults.dragClock,true);
  const row=el(box,'div','','sd-pair');
  const panel=input(row,'Panel cosine floor · %','minPanelPct',saved.minPanelPct??engineeringDefaults.minPanelPct,'number',{min:0,max:100,step:'any'});
  const keep=input(row,'Radiator exclusion · °','radiatorKeepOut',saved.radiatorKeepOut??engineeringDefaults.radiatorKeepOut,'number',{min:90,max:180,step:'any'});
  el(box,'p','Thermal safe minimizes the radiator’s view of Earth. It keeps +Z away from the Sun, then meets the panel cosine floor when feasible. Zero disables the floor. The floor applies to incidence geometry, including in eclipse.');
  el(box,'p','Choose Analysis → Spacecraft systems to save a geometry. Pointing uses the design hinge angle. For hinge motion, temperatures and generated watts, run the systems model with Mission bus as the reference.');
  function attach(control){
    function show(){
      const id=model.value||control.value,c=graph.objects.get(id)?.params??designDefaults;
      title.textContent='Engineering pointing · '+(models[id]||'Standard bus');
      const drive=c.drive==='ideal'?'ideal Sun tracker':(c.drive==='fixed'?'fixed':'design hinge')+' '+c.hinge0+'°';
      info.textContent=[c.sizeX,c.sizeY,c.sizeZ].join(' × ')+' m  ·  '+c.panelArea+' m² array  ·  '+drive+'  ·  radiator on +Z';
      if(!c.panelArea)info.textContent+=' · No panel power';
      else if(c.drive!=='ideal'&&panel.valueAsNumber>0&&keep.valueAsNumber>180-Math.abs(c.hinge0)+180/Math.PI*Math.acos(panel.valueAsNumber/100)+1e-9)
        info.textContent+=' · Panel floor infeasible. Radiator exclusion takes priority.';
      if(control.value&&model.value&&control.value!==model.value)
        info.textContent='Choose the controller geometry or use the same model for geometry and dynamics.';
    }
    for(const field of [control,model,panel,keep])field.addEventListener('input',show);
    control.addEventListener('change',show);model.addEventListener('change',show);show();
  }
  function read(){
    const e={minPanelPct:panel.valueAsNumber,radiatorKeepOut:keep.valueAsNumber,dragClock:drag.value};
    if(model.value)e.modelId=model.value;
    if(p.engineering||e.modelId||Object.keys(e).some(k=>e[k]!==engineeringDefaults[k]))return e;
  }
  return {read,attach};
}
function protectionEditor(ctx,f,saved,owner,notify){
  const {el,input,select,btn,graph,project}=ctx;
  const models={'':'Kinematic or recorded attitude'},conditions={};
  for(const [id,n] of graph.objects){
    if(n.op==='vehicleBus'&&n.refs.satellite===owner&&['mission','tumble'].includes(n.params.law))models[id]=n.name;
    if(['condition','interval'].includes(n.type))conditions[id]=n.name;
  }
  const box=el(f,'details');
  el(box,'summary','Closed-loop dynamics & protection');
  const model=select(box,'Realized attitude source','controlModel',models,saved?.modelId??'',true);
  model.required=false;
  el(box,'p','To add a model, open Analysis → Spacecraft systems for this spacecraft. In Attitude choose Mission bus for closed-loop tracking or Tumble to release from the initial mission pose. Save the model.');
  const settings=el(box,'div'),info=el(settings,'p');
  el(settings,'p','In closed loop the wheel controller follows your commands. Bus motion limits shape the reference. Protection overrides scheduled and imported commands. Higher priority wins, then list order. Any active rule can switch off the payload.');
  const count=el(settings,'input');Object.assign(count,{type:'hidden',name:'protectionCount',value:0});
  const list=el(settings,'div'),rows=[];
  let nextGuard=saved?.nextGuard??1;
  for(const [i,r] of (saved?.guards??[]).entries())nextGuard=Math.max(nextGuard,(r.uid??i+1)+1);
  function add(r={}){
    const card=el(list,'details'),title=el(card,'summary');
    const pair=()=>el(card,'div','','sd-pair');
    const fields={},name=k=>'protection_'+k;
    const uid=el(card,'input');
    Object.assign(uid,{type:'hidden',name:'protection_uid',value:r.uid??(saved?.guards?.[rows.length]===r?rows.length+1:nextGuard++)});
    const edit=(host,k,label,value,type='number',opts={})=>fields[k]=input(host,label,name(k),r[k]??value,type,opts);
    const pick=(host,k,label,options,value)=>fields[k]=select(host,label,name(k),options,r[k]??value,true);
    const top=pair();
    edit(top,'name','Rule name','Protection '+(rows.length+1),'text',{required:false});
    edit(top,'priority','Priority',0);
    const source=pick(card,'source','Monitor',protectionSources,'charge');
    const comparison=pair();
    pick(comparison,'relation','Enter when',{below:'At or below',above:'At or above'},'below');
    edit(comparison,'threshold','Threshold',25);
    edit(card,'deadband','Release band',5,'number',{min:0});
    pick(card,'conditionId','Fault condition or interval',conditions,undefined);
    const behavior=pair();
    pick(behavior,'failSafe','Missing input',{on:'Treat as fault',off:'Treat as clear'},'on').value=r.failSafe===false?'off':'on';
    pick(behavior,'shed','Payload',{on:'Switch off',off:'Keep planned load'},'on').value=r.shed===false?'off':r.shed===true||!Object.keys(r).length?'on':'off';
    const timers=pair();
    edit(timers,'delay','Trip delay · s',0,'number',{min:0});
    edit(timers,'recovery','Recovery delay · s',0,'number',{min:0});
    const action=pair();
    pick(action,'profile','Safe pointing',protectionProfiles,'antisolar');
    edit(action,'roll','Roll · °',0);
    pick(action,'solarReference','Sun reference',sightOptions,'inherit');
    const yaw=yawControls(pair(),edit,fields.profile,r);
    const offset=edit(action,'profileOffset','Profile offset · °',0);
    const body=pair();
    edit(body,'body','Body alignment · XYZ','0,0,1','text');
    edit(body,'secondary','Body constraint · XYZ','1,0,0','text');
    const message=el(card,'p');
    function update(){
      yaw();
      const fault=source.value==='condition',def=profileOffsets[fields.profile.value];
      if(def)offset.parentElement.firstChild.data=def[2]+' · °';
      title.textContent=(fields.name.value||'Protection')+' · '+protectionSources[source.value];
      for(const [k,n] of Object.entries(fields)){
        const hide=k==='solarReference'?!solarProfiles.has(fields.profile.value):Object.hasOwn(yawFields,k)?!Object.hasOwn(yawDefaults[fields.profile.value]??{},k):k==='profileOffset'?!def:k==='conditionId'?!fault:['relation','threshold','deadband'].includes(k)&&fault;
        n.disabled=!model.value||hide;n.parentElement.hidden=hide;
      }
      const below=fields.relation.value==='below',v=fields.threshold.valueAsNumber+(below?1:-1)*(fields.deadband.valueAsNumber||0);
      const unit=protectionSources[source.value].split(' · ')[1];
      message.textContent=fault?(Object.keys(conditions).length?'The rule trips when the condition is true.':'Add an independent Workbench condition or interval first.'):
        Number.isFinite(v)?'Clear '+(below?'above ':'below ')+Number(v.toPrecision(12))+' '+unit+'. Both delays require continuous evidence.':'Enter a threshold.';
    }
    const row={card,update,read:()=>({uid:Number(uid.value),...Object.fromEntries(Object.entries(fields).filter(([,n])=>!n.disabled).map(([k,n])=>[k,
      n.type==='number'?n.valueAsNumber:['shed','failSafe'].includes(k)?n.value==='on':['body','secondary'].includes(k)?triple(n.value):n.value]))})};
    btn(card,'Remove protection rule',()=>{rows.splice(rows.indexOf(row),1);card.remove();count.value=rows.length;notify();});
    card.onchange=card.oninput=update;
    rows.push(row);count.value=rows.length;update();return card;
  }
  function update(){
    settings.hidden=!model.value;
    for(const row of rows)row.update();
    if(model.value){
      const p=graph.objects.get(model.value).params;
      const start=project.start+Math.round(p.offsetS*1000),end=Math.min(project.end,p.spanS?start+Math.round(1000*p.spanS):project.end);
      const {steps,historyMiB}=systemsCost({...p,start,end},true);
      info.textContent=(p.law==='tumble'?'Uncontrolled tumble · wheel commands are off. Protection can shed loads but cannot steer. ':'Dynamics · ')+new Date(start).toISOString()+' → '+new Date(end).toISOString()+' · ~'+steps.toLocaleString()+' steps, '+historyMiB.toFixed(1)+' MiB for motion. Rate changes and events may increase these estimates. Realized attitude is unavailable outside this window.';
    }
  }
  for(const r of saved?.guards??[])add(r);
  count.onchange=()=>{const n=Number(count.value);while(rows.length<n)add();while(rows.length>n)rows.pop().card.remove();update();};
  btn(settings,'Add protection rule',()=>{const card=add();card.open=true;notify();card.scrollIntoView({block:'nearest'});});
  model.oninput=model.onchange=update;update();
  return {enabled:()=>!!model.value,read:()=>({modelId:model.value,nextGuard,guards:rows.map(row=>row.read())})};
}
