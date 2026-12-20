import {budgetWorker} from './compute-settings.mjs';
import {normalizeSequence,usesExactIgnition,sequenceEstimate,segmentLabels,stopLabels,missionAttitudes,solarProfiles,solarReferences,burnReferences} from './mission-sequence.mjs';
import {missionSummary} from './trajectory.mjs';
import {createTargetEditor} from './mission-target-editor.mjs';
import {stopVariables} from './mission-targeting.mjs';
import {studyRun} from './run-manifest.mjs';

const editorDefaults=type=>{
  const row={type,name:segmentLabels[type]};
  if(type==='coast')Object.assign(row,{stop:'duration',seconds:1800});
  if(type==='transfer')Object.assign(row,{altitudeKm:900,targeting:'propagated'});
  if(type==='impulse')row.ricMps=[0,10,0];
  if(type==='finite')Object.assign(row,{seconds:60,thrustN:5,direction:[0,1,0]});
  return row;
};
function el(parent,tag,text,cls){
  const child=document.createElement(tag);
  if(text!=null)child.textContent=text;
  if(cls)child.className=cls;
  parent.append(child);
  return child;
}
function button(parent,label,handle){
  const b=el(parent,'button',label);
  b.type='button';b.onclick=handle;
  return b;
}

function download(file,body,mime) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([body],{type:mime}));
  link.download=file;link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}

function stamp(t){
  const ms=Math.floor(t),us=Math.round((t-ms)*1000);
  if(us===0||us===1000)return new Date(ms+us/1000).toISOString();
  return new Date(ms).toISOString().slice(0,-1)+String(us).padStart(3,'0')+'Z';
}
function segmentTable(rows){
  const keys=['index','type','start','end','massKg','propellantKg','deltaVMps','cumulativeDeltaVMps','perigeeKm','apogeeKm','targetKm','iterations','residualM','uid','attitude','occurrence','stopIndex','crossing','stopResidual'];
  if(rows.some(r=>r.thrustAxis))keys.push('thrustLeadSeconds','commandedIgnitionErrorDeg','realizedIgnitionErrorDeg','estimatedIgnitionErrorDeg');
  // User-defined labels live in the JSON file. Keep CSV machine-readable
  // with enumerated types and numeric columns only.
  const lines=rows.map(row=>{
    const end={...row,start:stamp(row.start),end:stamp(row.end)};
    return [...keys.map(k=>end[k]??''),
      ...['position','velocity'].flatMap(key=>['x','y','z'].map(axis=>row.state[key][axis])),
      ...(row.ric??['','',''])];
  });
  const header=keys.join(',')+',xKm,yKm,zKm,vxKmS,vyKmS,vzKmS,radialMps,inTrackMps,crossTrackMps';
  return [header.split(','),...lines];
}
function exportData(rows,run){
  const csv=segmentTable(rows).map(row=>row.join(',')).join('\r\n')+'\r\n';
  download('mission-segments-'+run.revision+'.csv',csv,'text/csv');
}

export function createSequenceEditor(host,{previous,previousForces,build,refresh,project,fillDefinition}) {
  host.innerHTML=`
    <div class="mission-row">
      <label><input type="checkbox" data-sequence>Mission sequence</label>
      <span class="sequence-badge">Coasts · maneuvers · orbit targets</span>
    </div>
    <div data-work hidden>
      <p class="mission-help">Start at the orbit epoch. Each segment continues from the previous state with the chosen propagation model. The spacecraft coasts after the final segment.</p>
      <div class="sequence-fields">
        <label>Initial mass · kg<input type="number" step="any" data-kg></label>
        <label>Propellant · kg<input type="number" step="any" data-fuel></label>
        <label>Specific impulse · s<input type="number" step="any" data-isp></label>
      </div>
      <label data-ignition-row hidden><input type="checkbox" data-exact-ignition checked> Integrate to coast endpoints before maneuvers</label>
      <p class="mission-help" data-mass-note hidden>Initial mass comes from Advanced forces. Use exact endpoints for long coasts after burns. Disable to replay interpolated starts. The uncertainty preview excludes the mission sequence.</p>
      <div class="sequence-actions">
        <select aria-label="New segment" data-new></select>
        <button type="button" data-add>+ Add segment</button>
        <button type="button" data-example>Append orbit raise</button>
      </div>
      <div class="sequence-panes">
        <div class="sequence-list" role="group" aria-label="Ordered segments"></div>
        <div class="sequence-detail"></div>
      </div>
      <div data-repeats></div>
      <div data-targeting></div>
      <div class="sequence-actions">
        <button type="button" data-preview class="mission-primary">Run sequence</button>
        <button type="button" data-stop-preview hidden>Cancel preview</button>
        <small data-plan-size></small>
        <button type="button" data-open>Import JSON</button>
        <input type="file" hidden accept=".json" data-file>
        <button type="button" data-save>Save JSON</button>
        <button type="button" data-table hidden>Export…</button>
        <button type="button" data-export hidden title="Plain states CSV. Use Export… to include the orbit, sequence and mass inputs.">Export states</button>
      </div>
      <div class="sequence-summary" role="status" aria-live="polite"></div>
      <div class="sequence-results"></div>
    </div>`;
  const q=sel=>host.querySelector(sel),enabled=q('[data-sequence]'),work=q('[data-work]'),initial=q('[data-kg]');
  const fuel=q('[data-fuel]'),isp=q('[data-isp]'),add=q('[data-new]'),picker=q('[data-file]');
  const list=q('.sequence-list'),detail=q('.sequence-detail'),status=q('.sequence-summary'),results=q('.sequence-results');
  let rows=[],repeats=[],index=0,computed=null,run,job,watch;
  const stop=q('[data-stop-preview]'),size=q('[data-plan-size]');
  function cancel(){
    job?.terminate();job=null;watch?.disconnect();watch=null;
    host.closest('dialog')?.removeEventListener('close',cancel);
    stop.hidden=true;q('[data-preview]').disabled=false;
  }
  stop.onclick=()=>{cancel();updateStatus('Preview cancelled. Your sequence is unchanged.');};
  function showCost(){
    size.textContent='';
    if(!rows.length)return;
    try{
      const cost=sequenceEstimate({segments:rows,repeats});
      size.textContent=cost.count.toLocaleString()+' executed · ~'+cost.historyMiB.toLocaleString()+' MiB history';
      size.title='Estimated retained states, maneuver arcs and nominal burn steps. Worker transfer, gravity and event searches can require more.';
    }catch(e){size.textContent=e.message;}
  }
  const target=createTargetEditor(q('[data-targeting]'),{previous:previous?.targeting,project,build,apply(record){
    fillDefinition(record[16].definition);
    fill(record[16].sequence);
    refresh();preview();
  }});
  for(const [key,label] of Object.entries(segmentLabels))add.add(new Option(label,key));
  const updateStatus=(text,error=false)=>{status.textContent=text;status.dataset.error=String(error);};
  function invalidate(){
    cancel();target.stale();
    computed=null;run=null;results.replaceChildren();q('[data-table]').hidden=q('[data-export]').hidden=true;
    updateStatus('Run to inspect segment times, orbit changes and fuel use.');
  }
  function drawList(){
    showCost();
    const lastById=new Map();
    for(const row of computed??[])lastById.set(row.uid,row);
    list.replaceChildren();
    for(const [i,row] of rows.entries()){
      const b=button(list,'',()=>{index=i;render();});
      b.setAttribute('aria-pressed',String(index===i));
      el(b,'span',String(i+1).padStart(2,'0')+'  '+row.name);
      const last=lastById.get(row.uid);
      const text=last?stamp(last.end).slice(5,19).replace('T',' ')+' UTC':
        row.type==='coast'?stopLabels[row.stop]:segmentLabels[row.type];
      el(b,'small',text+(row.attitude?' · '+missionAttitudes[row.attitude]:'')+(row.solarReference?' · '+solarReferences[row.solarReference]:''));
    }
    if(!rows.length)el(list,'p','Add a segment above.','mission-help');
  }
  // Structural edits and select changes do not all bubble a usable input
  // event. Refresh after the current editor action has rebuilt its controls.
  function changed(){invalidate();drawList();queueMicrotask(()=>{if(host.isConnected)refresh();});}
  function drawRepeats(){
    const host=q('[data-repeats]');host.replaceChildren();
    const actions=el(host,'div',null,'sequence-actions');
    button(actions,'+ Repeat block',()=>{
      repeats.push({first:rows[index].uid,last:rows.at(-1).uid,count:2});changed();drawRepeats();
    }).disabled=!rows.length;
    if(!repeats.length)return;
    el(actions,'small','Nested ranges repeat inside each outer pass.');
    for(const [i,block] of repeats.entries()){
      const box=el(host,'div',null,'sequence-fields repeat-block');
      for(const [key,title] of [['first','First segment'],['last','Last segment']]){
        const s=el(el(box,'label',title),'select');s.dataset[key]='';
        rows.forEach((row,i)=>s.add(new Option((i+1)+' · '+row.name,row.uid)));
        s.value=block[key];
        s.onchange=()=>{block[key]=Number(s.value);changed();};
      }
      const count=el(el(box,'label','Passes'),'input');count.type='number';count.value=block.count;
      count.min=2;count.dataset.count='';
      count.oninput=()=>{block.count=count.valueAsNumber;changed();};
      button(box,'Remove',()=>{repeats.splice(i,1);changed();drawRepeats();});
    }
  }
  function drawStops(item){
    item.stops??=[{formula:'altitudeKm',target:700,direction:'increasing'}];
    item.maxSeconds??=86400;item.stepSeconds??=30;
    const controls=el(detail,'div',null,'mission-dates');
    function number(host,title,name,source){
      const c=el(el(host,'label',title),'input');
      c.type='number';c.step='any';c.value=source[name];c.dataset[name]='';
      c.oninput=()=>{source[name]=c.valueAsNumber;changed();};
    }
    number(controls,'Search horizon · s','maxSeconds',item);
    number(controls,'Search step · s','stepSeconds',item);
    for(const [i,rule] of item.stops.entries()){
      const box=el(detail,'div',null,'stop-rule');
      const fn=el(el(box,'label','Expression '+(i+1)),'input');fn.value=rule.formula;
      fn.oninput=()=>{rule.formula=fn.value;changed();};
      const pair=el(box,'div',null,'mission-dates');
      number(pair,'Crossing value','target',rule);
      const direction=el(el(pair,'label','Direction'),'select');
      for(const key of ['either','increasing','decreasing'])direction.add(new Option(key,key));
      direction.value=rule.direction;direction.onchange=()=>{rule.direction=direction.value;changed();};
      button(box,'Remove stop',()=>{item.stops.splice(i,1);changed();edit();}).disabled=item.stops.length===1;
    }
    button(detail,'+ Stop',()=>{
      item.stops.push({formula:'t',target:1800,direction:'increasing'});changed();edit();
    });
    el(detail,'p','The first signed crossing wins. Use t in seconds since entry, or '+stopVariables.join(', ')+'. TEME, km, km/s and degrees. Use continuous expressions and a step shorter than the events.','mission-help');
  }
  function edit(){
    const item=rows[index];
    detail.replaceChildren();
    if(!item){
      el(detail,'p','Choose a segment type or append an example transfer to a 900 km orbit.','mission-help');
      return;
    }
    function field(parent,label,key,component=null){
      const field=el(el(parent,'label',label),'input');
      field.type=key==='name'?'text':'number';
      if(key==='name')field.maxLength=60;else field.step='any';
      const value=component==null?item[key]:item[key][component];
      field.value=Number.isNaN(value)?'':value;
      field.oninput=()=>{
        if(component!=null)item[key][component]=field.valueAsNumber;
        else item[key]=key==='name'?field.value:field.valueAsNumber;
        changed();
      };
    }
    const controls=el(detail,'div',null,'sequence-actions');
    el(controls,'strong',segmentLabels[item.type]);
    function move(to){
      rows.splice(index,1);rows.splice(to,0,item);index=to;changed();edit();drawRepeats();
    }
    const up=button(controls,'↑',()=>move(index-1));
    const down=button(controls,'↓',()=>move(index+1));
    up.setAttribute('aria-label','Move segment up');down.setAttribute('aria-label','Move segment down');
    up.disabled=!index;down.disabled=index===rows.length-1;
    button(controls,'Copy',()=>append([structuredClone(item)],index+1));
    button(controls,'Remove',()=>{
      if(repeats.some(r=>r.first===item.uid||r.last===item.uid))return updateStatus('Move or remove this segment’s repeat boundary first.',true);
      rows.splice(index,1);index=Math.max(0,Math.min(index,rows.length-1));changed();edit();drawRepeats();
    });
    field(detail,'Segment name','name');
    if(item.type==='coast'||item.type==='finite'){
      const attitude=el(el(detail,'label','Segment attitude'),'select');
      attitude.dataset.segmentAttitude='';
      for(const [key,label] of Object.entries(missionAttitudes))if(key!=='thrust'||item.type==='finite')attitude.add(new Option(label,key));
      attitude.value=item.attitude??'inherit';
      const sight=el(el(detail,'label','Sun reference'),'select');
      sight.dataset.segmentSolar='';
      for(const [key,label] of Object.entries({inherit:'Use spacecraft setting',...solarReferences}))sight.add(new Option(label,key));
      sight.value=item.solarReference??'inherit';
      const refreshSight=()=>{
        sight.parentElement.hidden=!!item.attitude&&!solarProfiles.has(item.attitude)&&item.thrustReference!=='sun';
      };
      refreshSight();
      sight.onchange=()=>{
        if(sight.value==='inherit')delete item.solarReference;else item.solarReference=sight.value;
        changed();
      };
      attitude.onchange=()=>{
        if(attitude.value==='inherit')delete item.attitude;else item.attitude=attitude.value;
        if(item.attitude==='thrust'){
          item.thrustAxis??=[1,0,0];item.thrustSecondary??=[0,0,1];
          item.thrustReference??='auto';item.thrustRoll??=0;item.thrustLeadSeconds??=0;
        }else{
          delete item.thrustReference;delete item.thrustSecondary;delete item.thrustRoll;delete item.thrustLeadSeconds;
        }
        refreshSight();
        if(sight.parentElement.hidden){delete item.solarReference;sight.value='inherit';}
        changed();edit();
      };
      if(item.type==='finite'){
        const aligned=item.attitude==='thrust';
        if(!aligned){
          const mount=el(el(detail,'label','Specify engine axis'),'input');
          mount.type='checkbox';mount.checked=!!item.thrustAxis;mount.dataset.burnMount='';
          mount.onchange=()=>{
            if(mount.checked)item.thrustAxis=[1,0,0];else delete item.thrustAxis;
            changed();edit();
          };
        }
        function bodyInputs(key,title){
          el(detail,'strong',title);
          const box=el(detail,'div',null,'sequence-fields');box.dataset[key]='';
          for(const [i,axis] of ['X','Y','Z'].entries())field(box,axis,key,i);
        }
        if(item.thrustAxis){
          bodyInputs('thrustAxis','Force on vehicle · body axes');
          if(aligned){
            bodyInputs('thrustSecondary','Body axis for roll reference');
            const clock=el(el(detail,'label','Clocking reference'),'select');
            clock.dataset.burnReference='';
            for(const [key,label] of Object.entries(burnReferences))clock.add(new Option(label,key));
            clock.value=item.thrustReference;
            clock.onchange=()=>{
              item.thrustReference=clock.value;refreshSight();
              if(sight.parentElement.hidden){delete item.solarReference;sight.value='inherit';}
              changed();
            };
            const roll=el(detail,'div');roll.dataset.burnRoll='';
            field(roll,'Roll about force · °','thrustRoll');
            item.thrustLeadSeconds??=0;
            field(detail,'Ignition lead · s','thrustLeadSeconds');
            el(detail,'p','Start pointing during the preceding coast. The bus aims for the ignition orientation and holds it inertially until thrust starts. Zero starts pointing at ignition.','mission-help');
          }
          el(detail,'p','Force points opposite the exhaust. The segment axis overrides the systems engine axis for mission thrust torque. Check Thrust pointing error during the burn. The orbit follows planned RIC thrust even when the bus lags.','mission-help');
        }else el(detail,'p','Choose Align engine with burn to steer the bus or specify the engine axis to check an independent attitude.','mission-help');
      }else el(detail,'p','Inertial hold freezes the local frame at entry. Automatic uses LVLH.','mission-help');
    }
    if(item.type==='coast'){
      const select=el(el(detail,'label','Stop at'),'select');
      select.dataset.stop='';
      for(const [key,label] of Object.entries(stopLabels))select.add(new Option(label,key));
      select.value=item.stop;
      select.onchange=()=>{item.stop=select.value;item.seconds??=1800;changed();edit();};
      if(item.stop==='duration')field(detail,'Duration · s','seconds');
      else if(item.stop==='custom')drawStops(item);
      else el(detail,'p','Find the next crossing after this segment starts. A circular orbit has no unique apogee or perigee.','mission-help');
    }
    if(item.type==='impulse'||item.type==='finite'){
      const finite=item.type==='finite';
      if(finite){
        const pair=el(detail,'div',null,'mission-dates');
        field(pair,'Thrust · N','thrustN');field(pair,'Burn duration · s','seconds');
      }
      el(detail,'p',finite?'Unitless direction in the moving orbital frame. Values are normalized.':'Velocity change in the local orbital frame, in m/s.','mission-help');
      const vector=el(detail,'div',null,'sequence-fields');
      ['Radial','In-track','Cross-track'].forEach((label,i)=>field(vector,label,finite?'direction':'ricMps',i));
    }
    if(item.type==='transfer'){
      field(detail,'Opposite apsis altitude · km','altitudeKm');
      const target=el(el(detail,'label','Target definition'),'select');
      target.add(new Option('Next propagated apsis','propagated'));
      target.add(new Option('Osculating ellipse at burn','osculating'));
      target.value=item.targeting??'osculating';
      target.onchange=()=>{item.targeting=target.value;changed();edit();};
      el(detail,'p',target.value==='propagated'?
        'Adjust the burn until the next apogee or perigee reaches this altitude under the selected forces. Add a coast to that event to arrive there.':
        'Target the instantaneous ellipse. The next actual altitude can differ under perturbations.','mission-help');
    }
    if(item.type==='circularize')el(detail,'p','Remove radial speed and match circular speed at the current radius, preserving the orbital plane.','mission-help');
  }
  function render(){drawList();edit();drawRepeats();}
  function append(items,at=rows.length){
    // Physical property links must follow a segment when it moves.
    const ids=new Set(rows.map(r=>r.uid));
    for(const item of items){
      do{item.uid=crypto.getRandomValues(new Uint32Array(1))[0];}while(!item.uid||ids.has(item.uid));
      ids.add(item.uid);
    }
    rows.splice(at,0,...items);index=at;changed();edit();drawRepeats();
    list.children[index]?.scrollIntoView({block:'nearest'});
  }
  const exact=q('[data-exact-ignition]');
  exact.onchange=changed;
  function fill(plan){
    exact.checked=plan===previous&&previousForces?usesExactIgnition(plan,previousForces):(plan.exactIgnition??true);
    repeats=structuredClone(plan.repeats??[]);target.reset(plan.targeting);
    rows=structuredClone(plan.segments);index=0;initial.value=plan.massKg;fuel.value=plan.propellantKg;isp.value=plan.ispSeconds;
    invalidate();render();
  }
  function read(executing=false){
    if(!enabled.checked)return undefined;
    const plan=normalizeSequence({massKg:initial.valueAsNumber,propellantKg:fuel.valueAsNumber,ispSeconds:isp.valueAsNumber,
      ...(initial.readOnly&&{exactIgnition:exact.checked}),segments:rows,repeats,targeting:target.read()});
    if(executing){
      const cost=sequenceEstimate(plan);
      if(cost.historyMiB>=128&&!confirm('This trajectory has '+cost.count.toLocaleString()+
        ' executed segments and an estimated '+cost.historyMiB.toLocaleString()+
        ' MiB of states per copy. Attaching it to the scenario can temporarily block the browser and exceed available memory. Continue?'))
        throw Error('Sequence unchanged. Use Run sequence for a cancellable preview.');
    }
    return plan;
  }
  function preview(){
    invalidate();drawList();
    try {
      const plan=read(),cost=sequenceEstimate(plan);
      if(cost.count<=128&&cost.poweredSeconds<=3600&&!plan.segments.some(s=>s.thrustAxis)){
        const record=build();
        return finish(record,missionSummary(record));
      }
      // Build the initial state only. The full burn history can take far
      // longer than rendering the editor. Run it once in a cancellable worker.
      const record=build(false);
      record[16].sequence=plan;
      stop.hidden=false;q('[data-preview]').disabled=true;
      updateStatus('Waiting for local compute capacity…');
      const worker=job=budgetWorker(new URL('./mission-target-editor.mjs',import.meta.url),'Sequence preview',
        {workerMiB:48+2*cost.historyMiB});
      worker.onmessage=({data})=>{
        if(worker!==job)return;
        if(data.progress!=null){updateStatus('Propagating · '+Math.floor(100*data.progress)+'%');return;}
        cancel();
        if(data.error)updateStatus(data.error,true);
        else finish(record,data.segments);
      };
      worker.onerror=e=>{if(worker===job){cancel();updateStatus(e.message||'Could not run sequence preview.',true);}};
      host.closest('dialog')?.addEventListener('close',cancel,{once:true});
      watch=new MutationObserver(()=>{if(!host.isConnected||!stop.isConnected)cancel();});
      watch.observe(document.body,{childList:true,subtree:true});
      worker.postMessage({record,sequencePreview:true});
    }catch(error){cancel();updateStatus(error.message,true);}
  }
  function finish(record,segments){
    try{
      computed=segments;
      const last=segments.at(-1);
      run={...studyRun(project,'sequence','@mission:preview',{record},['sat:'+record[0]],
        {epoch:record[2],lastEvent:last.end,frame:'TEME',propagator:record[16]?.propagator}),state:'frozen'};
      let summary='Total Δv '+last.cumulativeDeltaVMps.toFixed(3)+' m/s · '+last.propellantKg.toFixed(3)+' kg left';
      if(last.end>project.end||record[2]<project.start)summary+=' · Some segments are outside the displayed scenario.';
      updateStatus(summary);
      results.replaceChildren();drawList();
      function renderPage(first=0){
        results.replaceChildren();
        const size=100,end=Math.min(first+size,segments.length);
        if(segments.length>size){
          const pager=el(results,'div',null,'sequence-actions');
          button(pager,'Previous states',()=>renderPage(first-size)).disabled=!first;
          el(pager,'small',(first+1)+'–'+end+' of '+segments.length);
          button(pager,'Next states',()=>renderPage(end)).disabled=end===segments.length;
          const jump=el(pager,'input');jump.type='number';jump.min=1;jump.max=segments.length;jump.value=first+1;
          jump.setAttribute('aria-label','Go to executed segment');
          jump.oninput=e=>e.stopPropagation();
          jump.onchange=e=>{e.stopPropagation();if(jump.value&&jump.checkValidity())renderPage(Math.floor((jump.valueAsNumber-1)/size)*size);};
        }
        for(const row of segments.slice(first,end)){
          const line=button(results,'',()=>{index=rows.findIndex(s=>s.uid===row.uid);render();detail.scrollIntoView({block:'nearest'});});
          el(line,'span',row.index+' · '+row.name+' · '+stamp(row.end).replace('T',' '));
          if(row.thrustAxis){
            const degrees=x=>Number.isFinite(x)?x.toFixed(3)+'°':'unavailable';
            const info=el(line,'small','Ignition error · realized '+degrees(row.realizedIgnitionErrorDeg)+' · commanded '+degrees(row.commandedIgnitionErrorDeg));
            info.dataset.ignitionError='';
            if(row.ignitionNote)el(line,'small',row.ignitionNote);
          }
          if(row.passes?.length)el(line,'small','Pass '+row.passes.join(' / '));
          if(row.stopIndex)el(line,'small','Stop '+row.stopIndex+' · '+row.crossing+' · residual '+row.stopResidual.toExponential(3));
          el(line,'small','Δv '+row.deltaVMps.toFixed(3)+' m/s · '+row.propellantKg.toFixed(3)+' kg left · '+
            row.perigeeKm.toFixed(2)+' × '+row.apogeeKm.toFixed(2)+' km');
          if(row.iterations)el(line,'small',(row.achievedKm!=null?'Propagated apsis '+row.achievedKm.toFixed(3)+' km':'Osculating ellipse')+
            ' · '+row.iterations+' iterations · target residual '+row.residualM.toExponential(2)+' m');
        }
      }
      renderPage();
      q('[data-table]').hidden=q('[data-export]').hidden=false;
    }catch(error){invalidate();drawList();updateStatus(error.message,true);}
  }
  function sync(advanced){
    target.stale();
    work.hidden=!enabled.checked;
    if(advanced){
      const mass=host.closest('form').elements['force-massKg'];
      // The existing sequence owns wet mass when moving to Advanced.
      // Once there, the force model supplies subsequent mass edits.
      if(!initial.readOnly&&enabled.checked)mass.value=initial.value;
      initial.value=mass.value;
    }
    initial.readOnly=advanced;
    q('[data-mass-note]').hidden=!advanced;
    q('[data-ignition-row]').hidden=!advanced;
    if(computed||job){invalidate();drawList();}
  }
  q('[data-preview]').onclick=preview;
  q('[data-export]').onclick=()=>{if(computed)exportData(computed,run);};
  q('[data-table]').onclick=async()=>{
    if(!computed)return;
    const source={title:'Mission segment states',filename:'mission-segments',rows:segmentTable(computed),metadata:{run}};
    const {openExport}=await import('./studio-export.mjs');
    openExport(source);
  };
  q('[data-add]').onclick=()=>append([editorDefaults(add.value)]);
  q('[data-example]').onclick=()=>append([
    {...editorDefaults('transfer'),name:'Raise apogee'},
    {type:'coast',name:'Coast to apogee',stop:'apogee'},
    {...editorDefaults('circularize'),name:'Match circular speed'},
  ]);
  q('[data-save]').onclick=()=>{
    try{download('mission-sequence.json',JSON.stringify(read(),null,2),'application/json');}
    catch(error){updateStatus(error.message,true);}
  };
  q('[data-open]').onclick=()=>picker.click();
  picker.onchange=async()=>{
    try {
      const file=picker.files[0];
      if(!file)return;
      if(file.size>8*1024*1024&&!confirm('This sequence file is '+(file.size/1048576).toFixed(1)+
        ' MiB. Parsing it in the browser can require several times that memory. Continue importing?'))return;
      const plan=normalizeSequence(JSON.parse(await file.text()));
      if(initial.readOnly&&plan.massKg!==initial.valueAsNumber)throw Error('Set Advanced mass to '+plan.massKg+' kg before importing this sequence.');
      fill(plan);refresh();
    }catch(error){updateStatus(error.message,true);}
    finally{picker.value='';}
  };
  enabled.checked=!!previous;
  fill(previous??{massKg:100,propellantKg:20,ispSeconds:310,segments:[]});
  return {sync,read,previewPlan:()=>enabled.checked&&rows.length?read():undefined};
}
