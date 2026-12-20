import { newId } from './scenario-contract.mjs';
import {pathLimits,coverageAssetLimits} from './station-horizon.mjs';
import { deliveryEditor } from './delivery-editor.mjs';
import { METRICS,STATISTICS } from './figures.mjs';
import { coverageDefinition,coverageInputs,coverageFleet,PARAMETERS,tradeMetrics } from './definitions.mjs';
import {coverageExperiment} from './trades.mjs';
import { validateCoverage,coverageEstimate } from './coverage.mjs';
import { objectMatches } from './studio-browser.mjs';

const get=key=>document.getElementById('study-'+key);
const incompatibleAxis=k=>['halfCone','fleetSize','planes','perPlane','phase'].includes(k)||k==='requiredCount'&&get('sensor')?.value!=='@assets';
const field=id=>document.querySelector('#mission-'+id);
const options=(node,entries,value)=> {
  node.replaceChildren(...Object.entries(entries).map(([key,title])=>new Option(title,key)));
  if(value!=null)node.value=value;
};
const make=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
function figureRow(host,figure={}) {
  const editor=document.createElement('div');
  editor.className='def-figure';
  editor.dataset.id=figure.id??newId();
  editor.innerHTML=`<div class="figure-bar">
      <input name="name" aria-label="Figure name" maxlength="60">
      <button type="button" title="Make primary" aria-label="Make primary figure">↑</button>
      <button type="button" title="Remove" aria-label="Remove figure">×</button></div>
    <div class="figure-fields">
      <label>Metric<select name="metric"></select></label>
      <label>Statistic<select name="statistic"></select></label>
      <label>Map colors<select name="palette"></select></label>
    </div>
    <div class="figure-expression" hidden>
      <label>Formula<textarea rows="2" name="expression" placeholder="contactS / 60 - longestGapS / 3600" maxlength="256"></textarea></label>
      <label>Unit label<input name="unit" maxlength="16"></label>
      <details><summary>Variables and functions</summary><p class="mission-help"></p></details>
    </div>
    <div class="figure-fields">
      <label>Requirement<select name="relation"><option value="none">None</option><option value="gte">At least ≥</option><option value="lte">At most ≤</option></select></label>
      <label hidden><span>Threshold</span><input name="threshold" type="number" step="any"></label>
    </div>`;
  const f=key=>editor.querySelector('[name="'+key+'"]');
  const expression=editor.querySelector('.figure-expression');
  expression.querySelector('p').textContent=Object.keys(METRICS).filter(k=>k!=='custom').join(', ')+'. Use + − * /, parentheses, min, max, abs, sqrt, log and exp. Times are seconds.';
  options(f('metric'),Object.fromEntries(Object.entries(METRICS).map(([k,[label]])=>[k,label])),figure.metric);
  options(f('statistic'),STATISTICS,figure.statistic);
  options(f('palette'),{auto:'Zero-based scale',fit:'Fit observed values',requirement:'Meets threshold'},figure.palette??'auto');
  let initial=METRICS[f('metric').value][0];
  f('name').value=figure.name??initial;
  f('relation').value=figure.threshold==null?'none':figure.relation;
  f('threshold').value=figure.threshold??'';
  f('expression').value=figure.expression??'';
  f('unit').value=figure.metric==='custom'?figure.unit:'';
  function update() {
    const [name,unit]=METRICS[f('metric').value];
    if(f('name').value===initial||!f('name').value) f('name').value=name;
    initial=name;
    expression.hidden=f('metric').value!=='custom';
    f('threshold').parentElement.hidden=f('relation').value==='none';
    f('palette').querySelector('[value=requirement]').disabled=f('relation').value==='none';
    if(f('relation').value==='none'&&f('palette').value==='requirement')f('palette').value='auto';
    f('threshold').previousElementSibling.textContent='Threshold · '+(unit||f('unit').value||'value');
  }
  f('metric').onchange=f('relation').onchange=f('unit').oninput=update;
  editor.querySelector('button').onclick=()=>host.prepend(editor);
  editor.querySelectorAll('button')[1].onclick=()=>{if(host.childElementCount>1)editor.remove();};
  editor.readFigure=()=>({id:editor.dataset.id,name:f('name').value,metric:f('metric').value,statistic:f('statistic').value,
    relation:f('relation').value==='lte'?'lte':'gte',threshold:f('relation').value==='none'?null:f('threshold').valueAsNumber,
    expression:f('expression').value,unit:f('unit').value,
    ...(f('palette').value!=='auto'||figure.palette?{palette:f('palette').value}:{})});
  update();
  host.append(editor);
}

function tradeEditor(figures,summary){
  const host=get('trade-options'), run=get('trade'), note=get('trade-note');
  const editor=make('div');
  editor.className='design-editor';
  editor.innerHTML='<div class="trade-method"><label>Experiment<select id="study-method"><option value="grid">Full grid</option><option value="latin">Latin hypercube</option><option value="monte-carlo">Monte Carlo</option></select></label>'+
    '<button type="button" id="study-example">Try a shell study</button></div>'+
    '<div class="trade-fields" id="study-random"><label>Cases<input id="study-samples" type="number" min="2"></label><label>Seed<input id="study-seed" type="number" min="0" max="4294967295"></label></div>'+
    '<label class="trade-check"><input id="study-shell" type="checkbox">Build a circular constellation</label>'+
    '<div id="study-shell-fields" class="trade-fields"></div>'+
    '<p id="study-shell-note" class="mission-help">Replaces the selection for each case. Planes span 360°. Phase offsets the next plane’s mean anomaly. A varied parameter overrides its starting value.</p>'+
    '<div class="trade-method"><strong>Parameters</strong><button type="button" id="study-add-axis">＋ Parameter</button></div>'+
    '<div id="study-dimensions"></div><p class="mission-help" id="study-range"></p>'+
    '<button type="button" id="study-opt-toggle" aria-controls="study-optimization">Objectives and constraints</button><section id="study-optimization">'+
    '<div class="trade-method"><strong>Optimize</strong><button type="button" id="study-add-objective">＋ Objective</button></div>'+
    '<div id="study-objectives"></div><p class="mission-help">Rank feasible designs by Pareto front, then by these objectives in order.</p>'+
    '<div class="trade-method"><strong>Feasibility</strong><button type="button" id="study-add-limit">＋ Constraint</button></div>'+
    '<div id="study-limits"></div></section>';
  run.before(editor);
  get('parameter').parentElement.remove();
  get('values').parentElement.remove();
  const method=get('method'),shell=get('shell'),axes=get('dimensions'),obj=get('objectives'),limits=get('limits');
  const defaults={planes:2,perPlane:3,phase:0,altitudeKm:550,inclination:53,propagator:'two-body'};
  const examples={propagator:'two-body, j2, j3, advanced',altitudeKm:'500, 600, 700',mask:'0, 5, 10',inclination:'50, 65, 80',
    fleetSize:'1, 2, 3',requiredCount:'1, 2',spacing:'5, 10, 20',stepSeconds:'15, 30, 60',planes:'1, 2, 3',perPlane:'2, 4',phase:'0, 30, 60',halfCone:'45, 60, 75'};
  for(const key of Object.keys(defaults)){
    const label=make('label',PARAMETERS[key]),input=make(key==='propagator'?'select':'input');
    if(key==='propagator')options(input,{'two-body':'Two-body',j2:'J2',j3:'J2 + J3',advanced:'Advanced'});
    else {input.type='number';input.step=['planes','perPlane'].includes(key)?'1':'any';}
    input.id='study-shell-'+key;
    label.append(input);get('shell-fields').append(label);
  }
  const readFigures=()=>[...figures.children].map(row=>row.readFigure());
  function removeButton(row){
    const drop=make('button','×');
    drop.type='button';drop.setAttribute('aria-label','Remove '+row.dataset.type);
    drop.onclick=()=>{row.remove();update();};
    return drop;
  }
  function axis({parameter,values,min,max}){
    const row=make('div'),key=make('select'),input=make('input');
    row.className='trade-axis';row.dataset.type='parameter';
    key.setAttribute('aria-label','Trade parameter');input.setAttribute('aria-label','Trade values');
    options(key,PARAMETERS,parameter);
    key.onchange=()=>{input.value='';update();};
    input.maxLength=1400;
    input.value=values?.join(', ')??(min==null?'':min+'..'+max);
    row.append(key,input,removeButton(row));axes.append(row);
    row.read=()=>{
      const parameter=key.value,text=input.value.trim();
      if(!text)throw Error('Enter values for '+PARAMETERS[parameter]+'.');
      if(text.includes('..')){
        const parts=text.split('..').map(s=>s.trim()?Number(s):NaN);
        if(parts.length!==2||method.value==='grid')throw Error('Choose sampling for ranges. Full grids use comma-separated values.');
        return {parameter,min:parts[0],max:parts[1]};
      }
      return {parameter,values:text.split(/[,\s]+/).map(v=>parameter==='propagator'?v.toLowerCase():v?Number(v):NaN)};
    };
  }
  function criterion(rule,limit=false){
    const row=make('div'),key=make('select'),direction=make('select');
    row.className='trade-rule'+(limit?' trade-limit':'');
    row.dataset.type=limit?'constraint':'objective';
    key.setAttribute('aria-label',row.dataset.type+' metric');
    direction.setAttribute('aria-label',row.dataset.type+' direction');
    options(key,tradeMetrics(readFigures()),rule.metric);
    options(direction,limit?{lte:'≤',gte:'≥'}:{max:'Maximize',min:'Minimize'},rule.direction??rule.relation);
    row.append(key,direction);
    const threshold=make('input');
    if(limit){threshold.type='number';threshold.step='any';threshold.value=rule.threshold??'';threshold.setAttribute('aria-label','Limit');row.append(threshold);}
    row.append(removeButton(row));(limit?limits:obj).append(row);
    row.read=()=>limit?{metric:key.value,relation:direction.value,threshold:threshold.valueAsNumber}:{metric:key.value,direction:direction.value};
  }
  function read(){
    if(axes.childElementCount===1&&!get('values').value.trim())return null;
    const rows=node=>[...node.children].map(row=>row.read());
    const dimensions=rows(axes),objectives=rows(obj),constraints=rows(limits);
    if(method.value==='grid'&&dimensions.length===1&&!shell.checked&&!constraints.length&&objectives.length===1&&
      objectives[0].metric==='meanCoveragePct'&&objectives[0].direction==='max')return dimensions[0];
    const sweep={method:method.value,dimensions,objectives,constraints,
      samples:get('samples').valueAsNumber,seed:get('seed').valueAsNumber};
    if(shell.checked)sweep.constellation=Object.fromEntries(Object.keys(defaults).map(k=>[k,
      k==='propagator'?get('shell-'+k).value:get('shell-'+k).valueAsNumber]));
    return sweep;
  }
  function update(){
    const linked=!!get('sensor')?.value;
    get('example').disabled=shell.disabled=linked;
    get('example').title=shell.title=linked?'Choose an independent cone to generate a constellation.':'';
    const grid=method.value==='grid';
    get('random').hidden=grid;
    get('shell-fields').hidden=get('shell-note').hidden=!shell.checked;
    get('range').textContent=grid?'List values separated by commas. Every combination is tested.':
      'Use 500..700 for a uniform range or 500, 600, 700 for discrete choices. Counts use whole numbers. '+
      (method.value==='latin'?'Each axis is stratified.':'Independent draws with replacement.');
    [...axes.children].forEach((row,i)=>{
      const key=row.querySelector('select'),input=row.querySelector('input');
      for(const option of key.options)option.disabled=linked&&incompatibleAxis(option.value);
      key.id=i===0?'study-parameter':'';input.id=i===0?'study-values':'';
      input.placeholder=examples[key.value];
      row.querySelector('button').disabled=axes.childElementCount===1;
    });
    for(const row of obj.children)row.querySelector('button').disabled=obj.childElementCount===1;
    get('add-axis').disabled=axes.childElementCount>=Object.keys(PARAMETERS).length||linked&&
      !Object.keys(PARAMETERS).some(k=>!incompatibleAxis(k)&&![...axes.querySelectorAll('select')].some(el=>el.value===k));
    get('add-objective').disabled=obj.childElementCount>=(obj.querySelector('select')?.options.length??Infinity);
    get('add-limit').disabled=false;
    try{
      const raw=read();
      const plan=raw&&coverageDefinition({sweep:raw,figures:readFigures()}).sweep;
      const count=plan?.samples??plan?.values?.length;
      const varied=plan?.dimensions??(plan?[plan]:[]);
      note.textContent=(count?count+' cases · ':'')+(!shell.checked&&varied.some(d=>['altitudeKm','inclination','propagator'].includes(d.parameter))?
        'Varies all selected designed orbits without ascent data. Altitude needs circular orbits.':
        plan?'~'+Math.ceil(coverageExperiment(plan).estimate.summaryMiB).toLocaleString()+' MiB for summaries. For batch pause and recovery, open this sweep in Parameter study.':'Evaluated on this device.');
    }catch(error){note.textContent=error.message;}
    summary();
  }
  function show(sweep){
    method.value=sweep?.method??'grid';
    get('samples').value=sweep?.method&&sweep.method!=='grid'?sweep.samples:24;
    get('seed').value=sweep?.seed??42;
    shell.checked=!!sweep?.constellation;
    for(const [key,value] of Object.entries(defaults))get('shell-'+key).value=sweep?.constellation?.[key]??value;
    axes.replaceChildren();obj.replaceChildren();limits.replaceChildren();
    for(const d of sweep?.dimensions??[sweep??{parameter:get('sensor')?.value?'mask':'halfCone'}])axis(d);
    for(const rule of sweep?.objectives??[{metric:'meanCoveragePct',direction:'max'}])criterion(rule);
    for(const rule of sweep?.constraints??[])criterion(rule,true);
    setExpanded(!!sweep?.dimensions);
    update();
  }
  function setExpanded(value){
    get('optimization').hidden=!value;
    get('opt-toggle').setAttribute('aria-expanded',String(value));
  }
  get('opt-toggle').onclick=()=>setExpanded(get('optimization').hidden);
  get('add-axis').onclick=()=>{
    const chosen=[...axes.querySelectorAll('select')].map(n=>n.value);
    const next=Object.keys(PARAMETERS).find(k=>!chosen.includes(k)&&(!get('sensor')?.value||!incompatibleAxis(k)));
    if(!next)return;
    axis({parameter:next});
    update();axes.lastElementChild.querySelector('select').focus();
  };
  get('add-objective').onclick=()=>{criterion({metric:'spacecraft',direction:'min'});update();};
  get('add-limit').onclick=()=>{criterion({metric:'spacecraft',relation:'lte',threshold:12},true);update();};
  get('example').onclick=()=>show({method:'grid',constellation:defaults,dimensions:[{parameter:'planes',values:[1,2,3]},
    {parameter:'perPlane',values:[2,4]}],objectives:[{metric:'meanCoveragePct',direction:'max'},{metric:'spacecraft',direction:'min'}],
    constraints:[{metric:'spacecraft',relation:'lte',threshold:10}]});
  editor.addEventListener('input',update);
  editor.addEventListener('focusin',event=>{
    if(!event.target.matches('.trade-rule select:first-child'))return;
    const key=event.target;
    options(key,tradeMetrics(readFigures()),key.value);
  });
  return {show,read,update};
}

function assetPicker(sensor,project,changed){
  const host=make('div'),list=make('div'),pick=make('select'),add=make('button','Add');
  const countBy=make('select'),countLabel=make('label','Count distinct'),info=make('p');
  const bar=make('div');
  host.id='study-combined';list.id='study-members';pick.id='study-member';add.id='study-member-add';
  countBy.id='study-count-by';info.id='study-member-status';info.setAttribute('role','status');
  info.className='mission-help';bar.className='member-bar';
  pick.setAttribute('aria-label','Coverage asset to add');
  options(countBy,{spacecraft:'Spacecraft',sensor:'Sensors'});
  countLabel.append(countBy);add.type='button';bar.append(pick,add);
  host.append(bar,list,countLabel,info);
  let selections=[],choices=new Map(),chains=[];
  const active=()=>sensor.value==='@assets';
  function plan(){return coverageFleet(project(),sensor.readAssets());}
  function status(){
    host.hidden=!active();
    get('assets').parentElement.hidden=active();
    const required=get('required');
    required.removeAttribute('max');
    required.parentElement.title=active()?'Minimum simultaneous contributors after grouping':'Minimum simultaneous spacecraft needed to count a contact';
    if(!active())return;
    try{
      const fleet=plan(),n=+required.value;
      required.max=String(fleet.capacity);
      if(!Number.isInteger(n)||n<1||n>fleet.capacity)throw Error('Set Required count between 1 and '+fleet.capacity+'.');
      info.dataset.error='false';
      const cones=fleet.members.some(m=>!m.sensorId);
      info.textContent=n+' of '+fleet.capacity+' simultaneous · '+fleet.requirements.length+' required selections. '+
        'A required group needs one member in contact. '+
        (cones?'Pointing and cone below apply to independent spacecraft and chain endpoints. ':'')+
        (countBy.value==='spacecraft'?'Cameras on the same spacecraft count once.':'Each camera, independent cone or chain counts once.');
      return fleet;
    }catch(e){
      info.dataset.error='true';
      info.textContent=selections.length?e.message:'Add a camera, spacecraft, group or relay chain to begin.';
    }
    return null;
  }
  function draw(){
    const p=project();
    choices=new Map();
    chains=(p.lab?.nodes??[]).filter(n=>n.chain);
    pick.replaceChildren();
    const categories=new Map();
    const names=new Map(p.records.map(r=>[r[0],r[1]]));
    const included=new Set(selections.map(s=>s.id));
    function offer(category,id,name,group=false){
      let fleet;
      if(id.startsWith('sat:')&&names.has(id.slice(4)))fleet={members:[{id,recordId:id.slice(4),name}]};
      else try{fleet=coverageFleet(p,{assets:[{id}]});}catch{return;}
      const key=fleet.members[0].recordId,bus=names.get(key);
      const caption=group?name+' · '+fleet.members.length+' members':id.startsWith('sat:')?name:name+' · '+bus;
      choices.set(id,{caption,group,parent:'sat:'+key,members:fleet.members});
      if(!categories.has(category)){
        const opt=make('optgroup');opt.label=category;categories.set(category,opt);
      }
      if(!included.has(id))categories.get(category).append(new Option(caption,id));
    }
    for(const n of p.lab?.nodes??[])if(n.device?.kind==='sensor')offer('Mounted sensors',n.id,n.name);
    for(const g of p.lab?.groups??[])offer('Groups',g.id,g.name,true);
    for(const n of chains)offer('Relay chains',n.id,n.name);
    for(const r of p.records)offer('Independent cones','sat:'+r[0],r[1]);
    for(const item of categories.values())if(item.children.length)pick.append(item);
    add.disabled=pick.disabled=!pick.options.length;
    list.replaceChildren();
    for(const selection of selections){
      const {id}=selection,entry=choices.get(id),caption=entry?.caption??'Missing asset · '+id;
      const row=make('div'),line=make('div'),title=make('span',caption),remove=make('button','×');
      row.className='member';row.dataset.id=id;line.className='member-bar';
      const check=(text,key)=>{
        const label=make('label',text),box=make('input');
        box.type='checkbox';box.checked=!!selection[key];box.dataset.key=key;
        box.setAttribute('aria-label',text+' · '+caption);
        box.onchange=()=>{selection[key]=box.checked;changed();};
        label.prepend(box);return label;
      };
      remove.type='button';remove.setAttribute('aria-label','Remove '+caption);
      remove.onclick=()=>{selections=selections.filter(s=>s!==selection);draw();changed();pick.focus({preventScroll:true});};
      line.append(title,check('Required','required'),remove);row.append(line);
      if(entry?.group){
        row.append(check('Count group as one','grouped'),make('small',entry.members.slice(0,5).map(m=>m.name).join(' · ')+
          (entry.members.length>5?' and '+(entry.members.length-5).toLocaleString()+' more':'')));
      }else if(chains.some(n=>n.id===id)){
        row.append(make('small','The endpoint must see the location while the full chain is available.'));
      }else if(entry){
        const gates=chains.filter(n=>{
          const keys=n.chain.paths[0].nodes;return [keys[0],keys.at(-1)].includes(entry.parent);
        });
        if(gates.length||selection.chainId){
          const gate=make('select');
          gate.setAttribute('aria-label','Require simultaneous relay service for '+caption);
          gate.add(new Option('No relay required',''));
          for(const n of gates)gate.add(new Option('Require · '+n.name,n.id));
          gate.value=selection.chainId??'';
          gate.onchange=()=>{selection.chainId=gate.value||undefined;changed();};
          row.append(gate);
        }
      }
      list.append(row);
    }
  }
  sensor.readAssets=()=>({assets:selections.map(s=>({...s})),countBy:countBy.value});
  add.onclick=()=>{if(pick.value){selections.push({id:pick.value});draw();changed();list.scrollTop=list.scrollHeight;}};
  countBy.onchange=changed;
  get('required').addEventListener('input',changed);
  return {host,status,active,draw,
    load(settings){selections=(settings.assets??[]).map(s=>({...s}));countBy.value=settings.countBy??'spacecraft';if(active())draw();},
    enter(from){if(!selections.length&&from)selections.push({id:from});draw();}
  };
}

export function coverageEditor(controls,say) {
  const list=get('definitions'),figures=get('figures');
  const delivery=deliveryEditor(figures,figureRow,say);
  const region=make('select');
  region.id='study-region';
  const regionLabel=make('label','Boundary source');
  regionLabel.append(region);
  get('ring').before(regionLabel);
  function loadRegion(id){
    const areas=draft.targets.filter(t=>t.geometry?.kind==='area');
    regionLabel.hidden=!areas.length||get('area').value!=='polygon';
    region.replaceChildren(new Option('Manual coordinates',''),...areas.map(p=>new Option(p.label,p.id)));
    region.value=id??'';
    const source=areas.find(p=>p.id===region.value);
    if(source)get('polygon').value=source.geometry.vertices.map(([x,y])=>x+', '+y).join('\n');
    get('polygon').readOnly=!!source;
  }
  region.onchange=()=>{loadRegion(region.value);summary();};
  get('area').addEventListener('change',()=>loadRegion(region.value));
  let definitions,current,draft;
  const safe=fn=>()=>{
    try { say('');fn(); }
    catch(error){list.value=current.id;say(error.message);}
  };
  const entries=key=>key==='assets'?draft.records.map(row=>[row[0],row[1]]):draft.targets.map(t=>[t.id,t.label]);
  const sensor=make('select'),label=make('label','Coverage assets'),hint=make('p');
  const picker=assetPicker(sensor,()=>draft,summary);
  sensor.id='study-sensor';hint.id='study-sensor-help';hint.className='mission-help';
  sensor.setAttribute('aria-describedby',hint.id);
  label.append(sensor);
  get('area').closest('.study-fields').before(label,picker.host,hint);
  let previousAssets,previousCount,paused,priorSensor;
  const lookup=id=>draft.lab?.nodes?.find(n=>n.id===id);
  function sensorOptions(id=''){
    const labels={'':'Independent cone and pointing'};
    for(const n of draft.lab?.nodes??[]){
      if(n.device?.kind!=='sensor')continue;
      const parent=draft.records.find(r=>'sat:'+r[0]===n.device.parent);
      if(parent)labels[n.id]=n.name+' · '+parent[1];
    }
    labels['@assets']='Combine sensors, spacecraft, groups or chains…';
    options(sensor,labels,id);
    label.hidden=!draft.records.length;
    if(id&&!sensor.value)throw new Error('Choose another sensor before removing the parent spacecraft.');
  }
  function syncSensor(resetSweep=false){
    const n=lookup(sensor.value),linked=!!n;
    if(scopes.assets?.bar)scopes.assets.bar.hidden=linked;
    for(const input of [get('all-assets'),...get('assets').querySelectorAll('input')])input.disabled=linked||picker.active();
    get('required').disabled=linked;
    priorSensor=n?.id;
    for(const key of ['attitude','cone'])get(key).parentElement.hidden=linked;
    hint.hidden=!linked;
    if(linked){
      get('required').value='1';
      const d=n.device,cone=lookup(n.id+'-cone')?.params??{},shape=cone.shape??'circle';
      const dims=shape==='custom'?'radial profile':shape==='circle'?'±'+cone.halfCone+'° cone':
        shape+' · ±'+cone.halfCone+'° on X, ±'+cone.halfHeight+'° on Y';
      const mount=lookup(n.id+'-horizontal')?.params??{};
      const aligned=d.law==='nadir'&&!d.command&&!d.reference&&!mount.tiltDeg&&!mount.rollDeg&&!mount.gimbalDeg&&lookup(n.id+'-axis')?.op!=='mountMotion';
      const axes=aligned&&['rectangle','ellipse'].includes(shape)?' X is along track, Y is cross track.':'';
      hint.textContent=(d.command?lookup(d.command)?.name??'Commanded':d.law==='target'?'Tracks its named target':d.law)+' · '+dims+'.'+axes+
        ' Uses this sensor’s spacecraft, mount, range and availability. The elevation floor and light filters also apply.'+
        (resetSweep?' The prior sweep was cleared because it replaces the mounted instrument.':'');
    }
  }
  const scopes={};
  const checked=key=>get('all-'+key).checked?null:scopes[key].selected();
  const selection=key=>key==='assets'&&picker.active()?null:checked(key);
  const selectedWindow=()=>get('window').checked?null:{start:Date.parse(get('start').value+'Z'),end:Date.parse(get('end').value+'Z')};
  const timing=make('div'),note=make('span'),refine=make('button','Use refined events');
  timing.id='study-timing';timing.className='mission-row';
  note.id='study-timing-note';note.setAttribute('role','status');
  refine.id='study-refine';refine.type='button';
  get('mode').setAttribute('aria-describedby',note.id);
  timing.append(note,refine);
  const large=make('label','Omit empty sensor histories'),check=make('input');
  check.type='checkbox';check.id='study-streamed';large.prepend(check);
  large.title='Save memory by omitting assets that never see a cell from its detailed history. All selected assets still count in the calculation.';
  const presets=make('div'),estimate=make('div'),counts=make('strong'),cost=make('span'),advice=make('span');
  presets.id='study-resolutions';
  estimate.id='study-estimate';estimate.setAttribute('role','status');estimate.append(counts,cost,advice);
  presets.append(make('span','Grid presets'));
  for(const size of [5,2,1,.5,.25,.1]){
    const button=make('button',size+'°');button.type='button';
    button.title='About '+(111.2*size).toFixed(1)+' km at the equator';
    button.onclick=()=>{
      get('spacing').value=size;
      get('spacing').dispatchEvent(new Event('input',{bubbles:true}));
    };
    presets.append(button);
  }
  function budget(n){
    estimate.dataset.large='false';cost.textContent=advice.textContent='';
    if(get('area').value==='points')return;
    for(const b of presets.querySelectorAll('button'))b.setAttribute('aria-pressed',parseFloat(b.textContent)===get('spacing').valueAsNumber);
    try{
      const settings=controls.read();
      const range=selectedWindow()??{start:Date.parse(field('start').value+'Z'),end:Date.parse(field('end').value+'Z')};
      const e=coverageEstimate({...settings,...range,assetCount:n,delivery:document.getElementById('delivery-enable').checked});
      if(!e){counts.textContent=!n?'Select assets to estimate this run.':range.end<=range.start?'Check the study dates.':'No cell centers in the region. Try a finer grid.';return;}
      const size=settings.grid.spacing;
      counts.textContent=e.count.toLocaleString()+' cells · ≈ '+(111.2*size).toLocaleString(undefined,{maximumFractionDigits:1})+' km at the equator';
      cost.textContent='Est. memory '+e.memoryLabel+' · '+e.checks.toLocaleString()+' nominal checks';
      estimate.dataset.large=String(e.large);
      advice.textContent=(e.large?'Large run. You can proceed or change the grid. ':'')+
        (e.windows>1&&e.count>1?e.windows+' time blocks per full orbit history. Completed blocks can be reused. ':'')+
        (settings.sensitivity?'Includes two resolution checks. ':'')+'Memory varies with contact density.';
    }catch(error){counts.textContent=error.message;}
  }
  const cache=make('div'),clearTiles=make('button','Clear saved grid work');
  cache.className='mission-row';clearTiles.type='button';clearTiles.id='study-clear-tiles';
  clearTiles.onclick=async()=>{
    try{
      const {clearCoverageTiles}=await import('./coverage-stream.mjs');
      await clearCoverageTiles();say('Cleared local grid checkpoints. Saved reports are unchanged.');
    }catch{say('Local checkpoint storage is unavailable in this browser.');}
  };
  cache.append(large,clearTiles);
  get('grid').querySelector('.study-fields').after(presets,estimate);
  get('grid').append(timing,cache);
  for(const id of ['spacing','step','mode','sense','start','end','polygon'])get(id).addEventListener('input',summary);
  for(const key of ['start','end'])field(key).addEventListener('input',()=>{if(draft)summary();});
  document.getElementById('delivery-enable').addEventListener('change',summary);
  document.getElementById('study-delivery').addEventListener('input',()=>{if(draft)summary();});
  get('mask').addEventListener('input',()=>{if(draft)summary();});
  function timingHelp(){
    refine.hidden=get('mode').value==='refined';
    timing.dataset.mode=get('mode').value;
    note.textContent=refine.hidden?'Refined events resolve entry and exit to 1 ms within 10 s search brackets.':
      'Sampling can miss short contacts and overstate the longest gap. Use refined events for overlaps and revisit times.';
  }
  // Opening an existing study must never alter its timing. When adding a
  // timing requirement, prefer event searches unless the analyst chose a step.
  let timingChosen;
  for(const id of ['mode','step'])get(id).addEventListener('change',()=>{timingChosen=true;});
  function preferEvents(){
    if(timingChosen||get('area').value==='points'||get('mode').value==='refined')return;
    get('mode').value='refined';
    timingHelp();
    summary();
    say('Switched to refined events to resolve short passes and overlaps. Choose Sampled under Grid timing for a faster estimate.');
  }
  get('required').addEventListener('input',()=>{
    if(get('required').valueAsNumber>1&&get('required').validity.valid)preferEvents();
  });
  figures.addEventListener('change',event=>{
    if(event.target.name==='metric'&&['longestGapS','meanRevisitS','p95RevisitS','firstAccessS','passes','maxSimultaneous','shortestPassS'].includes(event.target.value))preferEvents();
  });
  for(const id of ['mode','area','spacing','step','polygon','sense','start','end','window']){
    get(id).addEventListener('change',timingHelp);
  }
  refine.onclick=()=>{
    // Run the solver's input checks only on request, before changing the draft.
    try{
      const settings=controls.read();
      settings.grid.mode='refined';
      const project={...draft,start:Date.parse(field('start').value+'Z'),end:Date.parse(field('end').value+'Z')};
      validateCoverage(coverageInputs(project,{settings,assetIds:selection('assets'),targetIds:selection('targets'),window:selectedWindow()}));
    }catch(error){
      note.textContent=error.message;
      return;
    }
    get('mode').value='refined';
    get('mode').dispatchEvent(new Event('change',{bubbles:true}));
    summary();
    get('mode').focus({preventScroll:true});
  };
  function summary(){
    const fleet=picker.status();
    const n=picker.active()?new Set(fleet?.members.map(m=>m.recordId)).size:selection('assets')?.length??draft.records.length;
    const m=selection('targets')?.length??draft.targets.length;
    if(picker.active())for(const key of ['attitude','cone'])get(key).parentElement.hidden=!fleet?.members.some(m=>!m.sensorId);
    const ids=selection('targets'), inherited=get('stations').value==='inherit';
    delivery.limits(inherited);
    const help=get('station-help'),limited=[],moving=[];
    for(const p of draft.targets){
      if(ids&&!ids.includes(p.id))continue;
      if(p.geometry)moving.push(p.label);
      const limits=draft.workspace?.constraints?.['point:'+p.id];
      if(!limits||!(limits.mask||limits.maxRangeKm||limits.horizon))continue;
      limited.push(p.label+' · '+pathLimits(draft,['point:'+p.id],{mask:get('mask').value,inherit:inherited,point:p}).summary);
    }
    const selectedIds=picker.active()?fleet?.members.map(m=>m.recordId):selection('assets');
    const selected=selectedIds&&new Set(selectedIds);
    const assets=coverageAssetLimits(draft,fleet?.members??(sensor.value&&sensor.value!=='@assets'?[{sensorId:sensor.value}]:[]),get('mask').valueAsNumber);
    const ignored=draft.records.filter(r=>(!selected||selected.has(r[0]))&&draft.workspace?.constraints?.['sat:'+r[0]]?.maxRangeKm);
    help.hidden=!inherited&&!limited.length&&!moving.length&&!ignored.length&&!assets.length;
    const intro=!inherited?(limited.length?'This study ignores saved station limits on '+limited.length+' selected '+(limited.length===1?'target.':'targets.'):''):
      !m?'No named targets selected. Station limits do not affect grid cells.':
      !limited.length?'No saved limits on selected targets. Set them in station properties under Constraints.':
      'Named targets and delivery terminals use the higher elevation floor, station range and horizon. Grid cells use the study floor.';
    help.textContent=[intro,...limited,...assets,moving.length?'Fixed terrain profiles unsupported on '+moving.length+' moving or extended locations.':'',
      ignored.length?'Spacecraft endpoint range ignored for direct coverage rays and delivery contacts. Device range and relay gates apply separately. '+
        ignored.map(r=>r[1]+' · '+draft.workspace.constraints['sat:'+r[0]].maxRangeKm+' km').join(' / '):''].filter(Boolean).join(' ');
    help.style.maxHeight='9em';help.style.overflow='auto';
    get('scope').textContent=n+' spacecraft · '+m+(m===1?' target':' targets')+' · '+(get('window').checked?'Scenario UTC':'Custom UTC')+'   ⌄';
    const empty=!m&&get('area').value==='points';
    controls.update();
    large.hidden=!picker.active();
    budget(fleet?.members.length??n);
    get('run').disabled=!n||empty;
    get('trade').disabled=empty||!n&&!get('shell').checked;
    get('run').title=empty?'Choose a grid or add a target.':n?'Calculate this definition':'Add a spacecraft or choose an asset.';
    if(empty)get('tip').textContent='No targets selected. Choose a polygon or global grid under Study area, or select ground points in the scope above.';
  }
  function choices(key,values) {
    const all=get('all-'+key), host=get(key);
    const rows=entries(key),included=new Set(values??rows.map(([id])=>id));
    scopes[key]?.bar?.remove();
    const scope=scopes[key]={selected:()=>rows.filter(([id])=>included.has(id)).map(([id])=>id)};
    all.checked=values===null;
    const paged=rows.length>120,pageSize=paged?40:rows.length;
    let filtered=rows,offset=0;
    function render(){
      host.replaceChildren();host.scrollTop=0;
      for(const [id,name] of filtered.slice(offset,offset+pageSize)){
        const label=make('label',name),box=document.createElement('input');
        box.type='checkbox';box.value=id;box.checked=included.has(id);
        box.onchange=()=>{
          all.checked=false;
          if(box.checked)included.add(id);else included.delete(id);
          summary();
        };
        label.prepend(box);host.append(label);
      }
      scope.status?.();
    }
    function select(items,on){
      for(const [id] of items)if(on)included.add(id);else included.delete(id);
      render();summary();
    }
    all.onchange=()=>select(rows,all.checked);
    if(paged){
      const bar=scope.bar=make('section'),filter=make('input'),status=make('small');
      bar.className='scope-filter';
      filter.type='search';filter.placeholder=key==='assets'?'Filter spacecraft':'Filter targets';
      filter.setAttribute('aria-label',filter.placeholder);
      filter.onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
      status.setAttribute('role','status');
      bar.append(filter,status);host.before(bar);
      const button=(name,onclick)=>{
        const b=make('button',name);b.type='button';b.onclick=onclick;bar.append(b);return b;
      };
      const selectAll=button('Select matches',()=>{all.checked=false;select(filtered,true);});
      const clear=button('Clear matches',()=>{all.checked=false;select(filtered,false);});
      const prev=button('Previous',()=>{offset-=pageSize;render();});
      const next=button('Next',()=>{offset+=pageSize;render();});
      scope.status=()=>{
        status.textContent=filtered.length?(offset+1)+'–'+Math.min(offset+pageSize,filtered.length)+' of '+filtered.length:'No matches';
        selectAll.disabled=clear.disabled=!filtered.length;
        prev.disabled=!offset;next.disabled=offset+pageSize>=filtered.length;
      };
      const keys=rows.map(([id,name])=>(name+' '+id).toLowerCase());
      filter.oninput=()=>{
        const terms=filter.value.toLowerCase().trim().split(/\s+/);
        filtered=rows.filter((row,i)=>objectMatches(keys[i],terms));offset=0;render();
      };
    }
    render();
  }
  const trade=tradeEditor(figures,summary);
  sensor.onchange=()=>{
    const n=lookup(sensor.value);
    let reset=false;
    if(n||picker.active()){
      if(picker.active())picker.enter(priorSensor);
      if(previousAssets===undefined){previousAssets=checked('assets');previousCount=get('required').value;}
      if(n)choices('assets',[n.device.parent.slice(4)]);
      if(!draft.targets.length&&get('area').value==='points'){
        get('area').value='polygon';
        get('spacing').value='1';
        get('mode').value='refined';
        get('area').dispatchEvent(new Event('change',{bubbles:true}));
      }
      if(get('shell').checked||[...get('dimensions').querySelectorAll('select')].some(k=>incompatibleAxis(k.value))){
        try{paused=trade.read();}catch{paused=null;}
        reset=!!paused;
        trade.show(null);
      }
    }else{
      if(previousAssets!==undefined)choices('assets',previousAssets);
      get('required').value=previousCount??1;
      previousAssets=undefined;
      if(paused&&!get('values').value.trim())trade.show(paused);
      paused=null;
    }
    syncSensor(reset);trade.update();
  };
  get('stations').addEventListener('change',summary);
  get('area').addEventListener('change',summary);
  get('window').onchange=()=>{get('interval').hidden=get('window').checked;summary();};
  function show(row){
    current=row;
    timingChosen=false;
    list.replaceChildren(...definitions.map(d=>new Option(d.name,d.id)));
    list.value=row.id;
    get('remove').disabled=definitions.length<=1;
    get('name').value=row.name;
    previousAssets=previousCount=paused=undefined;
    sensorOptions(row.settings.assets?'@assets':row.settings.sensorId);
    picker.load(row.settings);
    controls.load(row.settings);
    check.dataset.saved=String(!!row.settings.grid?.streamed);
    loadRegion(row.settings.grid?.regionId);
    delivery.show(draft,row.settings.delivery);
    timingHelp();
    choices('assets',row.assetIds);
    choices('targets',row.targetIds);
    syncSensor();
    get('window').checked=!row.window;
    get('interval').hidden=!row.window;
    for(const key of ['start','end'])get(key).value=row.window?new Date(row.window[key]).toISOString().slice(0,-1):field(key).value;
    figures.replaceChildren();
    for(const figure of row.figures)figureRow(figures,figure);
    trade.show(row.sweep);
    summary();
  }
  function capture(){
    const sweep=trade.read();
    const window=selectedWindow();
    const row=coverageDefinition({id:current.id,name:get('name').value,settings:{...controls.read(),...delivery.read()},assetIds:selection('assets'),
      targetIds:selection('targets'),window,sweep,figures:[...figures.children].map(el=>el.readFigure())});
    definitions[definitions.indexOf(current)]=row;
    current=row;
    return current;
  }
  get('name').oninput=()=>{list.selectedOptions[0].textContent=get('name').value;};
  list.onchange=safe(()=>{const next=definitions.find(row=>row.id===list.value);capture();show(next);});
  get('add-figure').onclick=safe(()=>{
    figureRow(figures,{metric:'longestGapS',statistic:'max'});
    preferEvents();
    figures.lastElementChild.scrollIntoView({block:'nearest'});
  });
  for(const key of ['copy','new'])get(key).onclick=safe(()=>{
    capture();
    const copy=key==='copy';
    const name=copy?current.name.slice(0,64)+' · copy':'Coverage '+(definitions.length+1);
    const row=coverageDefinition({...(copy?current:{settings:{mask:+field('elevation').value}}),id:newId(),name});
    definitions.push(row);show(row);get('name').select();
  });
  get('remove').onclick=safe(()=>{
    if(definitions.length<=1)return;
    definitions.splice(definitions.indexOf(current),1);
    show(definitions[0]);say('Definition removed from this draft. Save the scenario to keep changes.');
  });
  return {
    load(project) {
      draft=project;
      for(const target of draft.targets)target.id??=newId();
      definitions=project.coverageDefinitions?.map(coverageDefinition)??[coverageDefinition({
        id:newId(),settings:{...project.study,mask:project.mask}})];
      show(definitions.find(row=>row.id===draft.activeCoverageId)??definitions[0]);
    },
    scope(project) {
      draft=project;
      for(const target of draft.targets)target.id??=newId();
      loadRegion(region.value);
      delivery.scope(project);
      for(const [key,property] of [['assets','assetIds'],['targets','targetIds']]){
        const ids=new Set(entries(key).map(row=>row[0]));
        for(const def of definitions)if(def[property])def[property]=def[property].filter(id=>ids.has(id));
        choices(key,selection(key));
      }
      sensorOptions(sensor.value);if(picker.active())picker.draw();syncSensor();
      summary();
    },
    read() {
      const def=capture();
      return {coverageDefinitions:definitions,activeCoverageId:def.id,study:def.settings};
    },
  };
}
