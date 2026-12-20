import {budgetWorker} from './compute-settings.mjs';
import {operations,formulaFunctions,componentUnit,validateVariables} from './components.mjs';
import {carrierOptions} from './studio-link-budget.mjs';
import {checkFormula,compatibleUnits,conversionFactor} from './studio-units.mjs';
import {isEvent,buildGraph} from './lab-engine.mjs';
import {normalizeObserver} from './astro.mjs';
import {newId} from './scenario-contract.mjs';
import {kinds,mathPresets,asStep,draftFor,sources,wouldCycle,parents,upstreamPoints,addStep,materialize,finishDraft} from './calculation-draft.mjs';
import {showLibrary} from './calculation-library.mjs';
import {canBind,paramRef,paramUnit,nativeParameters} from './studio-data.mjs';
import {Vector3,Quaternion,Euler} from 'three';
import {sampleIndex} from './studio-time.mjs';

function el(parent,tag,text,cls) {
  const n=document.createElement(tag);
  if(text!=null)n.textContent=text;
  if(cls)n.className=cls;
  parent.append(n);
  return n;
}
function button(parent,text,fn,cls,title) {
  const n=el(parent,'button',text,cls);n.type='button';n.onclick=fn;
  if(title){n.title=title;n.setAttribute('aria-label',title);}
  return n;
}
function field(parent,label,type,name,value,attrs={}) {
  const row=el(parent,'label',label,'cb-field');
  const node=el(row,type==='select'?'select':'input');
  if(type!=='select')node.type=type;
  if(type==='number')node.step='any';
  node.name=name;node.value=value??'';
  Object.assign(node,attrs);
  return node;
}
function choose(parent,label,name,entries,value,change) {
  const n=field(parent,label,'select',name);
  for(const [id,title] of entries)n.add(new Option(title,id));
  n.value=value??'';n.onchange=()=>change(n.value);
  return n;
}
const signs={satellite:'◇',point:'⌖',body:'◯',scalar:'ƒ',condition:'≥',interval:'↔',vector:'↗'};
const accepts=(op,type)=>op.dynamicInputs?type==='scalar':op.slots.some(s=>s.types.includes(type));
const names=types=>types.map(t=>kinds[t].toLowerCase()).join(' or ');
const valueOf=n=>n.type==='number'?n.valueAsNumber:n.value;
const stamp=t=>new Date(t).toISOString().slice(5,19).replace('T',' ')+' UTC';

const sample=v=>v==null?'—':typeof v==='boolean'?(v?'True':'False'):Array.isArray(v)?
  v.map(x=>+x.toPrecision(4)).join('  '):Number(v.toPrecision(10)).toString();
const palette=['#72e2ec','#ffc480','#c8adff','#88e7ba','#f59891'];
const resultModes={plot:'Time plot',table:'Table',events:'Events',map:'Spatial map',values:'Calculations only'};
const html=`
  <header class="cb-bar">
    <svg aria-hidden="true"><use href="#field-mark"/></svg>
    <h2 id="cb-title">Calculation builder</h2><span id="cb-project"></span>
    <div class="cb-tools"><button id="cb-undo" title="Undo" aria-label="Undo">↶</button><button id="cb-redo" title="Redo" aria-label="Redo">↷</button></div>
    <button id="cb-library">My tools</button>
    <button id="cb-close" aria-label="Close builder">×</button>
  </header>
  <nav class="cb-mobile"><button data-page="browse">Library</button><button data-page="edit">Calculations</button><button data-page="result">Results</button></nav>
  <div id="cb-work">
    <section class="cb-browse">
      <div class="cb-tabs"><button id="cb-ops">Operations</button><button id="cb-objects">Scenario</button></div>
      <input type="search" id="cb-search" aria-label="Search library" placeholder="Search operations…">
      <select id="cb-group" aria-label="Operation group"></select>
      <div id="cb-filter"></div><div id="cb-items"></div>
    </section>
    <section class="cb-edit">
      <div class="cb-heading"><h3>Calculations</h3><small id="cb-count"></small><button id="cb-formula">ƒx  Formula</button><button id="cb-add">＋ Add</button></div>
      <div id="cb-steps"></div>
    </section>
    <section class="cb-result">
      <div class="cb-heading"><h3>Result</h3><button id="cb-channel">＋ Channel</button></div>
      <div id="cb-settings"></div>
    </section>
  </div>
  <div id="cb-shelf" hidden></div>
  <footer class="cb-bar">
    <div id="cb-status" role="status"></div>
    <button id="cb-save">Save as tool</button><button id="cb-apply" class="cb-primary">Create & plot</button>
  </footer>`;

export function openBuilder({project,graph,time,onApply,subject,edit,op,view,library,saveSource,duplicate,projects,recovery,recovered}) {
  const original=project;
  let d=draftFor(project,graph,{subject,edit,view});
  d.records=[];d.targets=[];
  // Keep a managed report's subrange, event selection and grouping if the
  // analyst opens it to change the calculations. Only edit the chosen fields.
  const originalReport=graph.items.get(edit)?.channels?graph.items.get(edit):null;
  const prior=originalReport?.selection;
  function syncObjects(){
    project={...original,records:original.records.concat(d.records),targets:original.targets.concat(d.targets),
      targetIndex:d.targets.length?Math.max(0,original.targetIndex):original.targetIndex};
    graph=buildGraph(project);
  }
  if(recovered){
    d=structuredClone(recovered.data.d);
    syncObjects();
  }
  if(duplicate) {
    const copy=asStep(graph.items.get(duplicate));
    copy.id='calc-'+newId().slice(0,12);
    copy.name=copy.name.slice(0,94)+' copy';
    d.steps=[copy];d.channels=[copy.id];d.mode='values';d.source=null;
  }
  function unitOf(n) {
    if(!n?.op)return '';
    try {return componentUnit(n.id,items);}catch{return '';}
  }
  let active=recovered?.data.active??d.steps.at(-1)?.id,items=sources(graph,d),tab='ops',into=null,using=null,channelMode=false;
  const dialog=el(document.body,'dialog');dialog.id='calc-builder';dialog.innerHTML=html;
  dialog.setAttribute('aria-labelledby','cb-title');
  const get=id=>dialog.querySelector('#cb-'+id);
  get('project').textContent=project.name;
  const settings=get('settings'),steps=get('steps'),search=get('search'),groupFilter=get('group');
  groupFilter.add(new Option('All operation groups',''));
  for(const group of new Set(['Math',...Object.values(operations).map(op=>op.group)]))groupFilter.add(new Option(group,group));
  groupFilter.onchange=catalog;
  const history=[],future=[];
  let timer,worker,serial=0,computing=false,ready,cache,chartTime=time,dirty=false,closing=false;
  let previewKey,lastPreview,fieldWorker;
  const checkpoint=recovery?.track('builder',()=> 'Calculation · '+(d.name||d.steps.at(-1)?.name||'New'),
    dialog,()=>({d,active,subject,edit}),recovered);
  dirty=!!recovered;
  function message(text,error=false) {
    get('status').textContent=text;get('status').classList.toggle('cb-error',error);
  }
  function page(key) {
    dialog.dataset.page=key;
    for(const btn of dialog.querySelectorAll('[data-page]'))btn.setAttribute('aria-pressed',String(btn.dataset.page===key));
  }
  for(const btn of dialog.querySelectorAll('.cb-mobile button'))btn.onclick=()=>page(btn.dataset.page);
  function saveHistory(){
    const {records,targets,...draft}=d;
    history.push({d:{...structuredClone(draft),records:records.slice(),targets:targets.slice()},active});
    if(history.length>50)history.shift();
    future.length=0;dirty=true;checkpoint?.touch();buttons();
  }
  function buttons(){
    get('undo').disabled=!history.length;
    get('redo').disabled=!future.length;
  }
  function restore(from,to) {
    if(!from.length)return;
    to.push({d,active});({d,active}=from.pop());
    dirty=history.length>0||!!recovered;
    if(dirty)checkpoint?.touch();else checkpoint?.clear();
    into=using=null;channelMode=false;syncObjects();refresh();
  }
  get('undo').onclick=()=>restore(history,future);
  get('redo').onclick=()=>restore(future,history);
  function bind(input,fn,again) {
    let fresh=true;
    input.addEventListener('focus',()=>fresh=true);
    input.oninput=()=>{
      if(fresh){saveHistory();fresh=false;}
      fn(valueOf(input));
      validate();
    };
    if(again)input.onchange=again;
    return input;
  }
  function close() {
    closing=true;
    clearTimeout(timer);worker?.terminate();fieldWorker?.terminate();
    dialog.close();dialog.remove();
  }
  function dismiss(){
    if(!get('shelf').hidden){back();return;}
    if(!dirty){close();return;}
    message('Discard changes to this analysis?');
    button(get('status'),'Keep editing',()=>validate(),'cb-flat');
    if(checkpoint)button(get('status'),'Keep draft & close',async()=>{
      checkpoint.touch();await recovery.flush();
      if(recovery.available)close();else message('Draft storage is unavailable. Keep editing or apply your changes.',true);
    },'cb-flat');
    button(get('status'),'Discard',()=>{checkpoint?.clear();close();},'cb-danger');
  }
  dialog.oncancel=e=>{e.preventDefault();dismiss();};
  get('close').onclick=dismiss;
  function browse(which,{target=null,context=null,channels=false}={}) {
    tab=which;into=target;using=context;channelMode=channels;
    search.value=groupFilter.value='';catalog();page('browse');search.focus();
  }
  get('ops').onclick=()=>browse('ops');
  get('objects').onclick=()=>browse('objects');
  get('channel').onclick=()=>browse('objects',{channels:true});
  get('add').onclick=()=>browse('ops');
  get('formula').onclick=()=>add('calculate');
  function resetFilter(){
    into=using=null;channelMode=false;tab='ops';search.value=groupFilter.value='';
  }
  function add(key,preset) {
    saveHistory();
    const next=addStep(graph,d,key,{preset,into,source:using??(into?d.source:active??d.source)});
    active=next.id;resetFilter();refresh(true);page('edit');
  }
  function toggleChannel(id) {
    saveHistory();
    if(d.channels.includes(id))d.channels=d.channels.filter(k=>k!==id);
    else d.channels.push(id);
    refresh();
  }
  function catalog(){
    const host=get('items'),filter=get('filter');
    const q=search.value.toLowerCase().trim().split(/\s+/);
    const match=s=>q.every(term=>s.toLowerCase().includes(term));
    get('ops').setAttribute('aria-pressed',String(tab==='ops'));
    get('objects').setAttribute('aria-pressed',String(tab!=='ops'));
    search.placeholder=tab==='ops'?'Search operations…':'Find a value or object…';
    groupFilter.hidden=tab!=='ops';
    host.replaceChildren();filter.replaceChildren();
    let count=0;
    const note=into?'Create '+names(into.types)+' for '+items.get(into.id)?.name:
      using?'Use '+items.get(using)?.name:channelMode?'Select result channels':'';
    if(note) {
      el(filter,'span',note);
      button(filter,'×',()=>browse(tab),'cb-flat','Clear filter');
    }
    if(into)button(host,'Use a saved tool…',()=>tools(),'cb-accent').id='cb-tool-input';
    function entry(parent,key,label,type,hint,fn) {
      const n=button(parent,'',fn,'cb-item');
      n.dataset.key=key;n.dataset.type=type;
      el(n,'i',signs[type]);el(n,'span',label);el(n,'small',hint);
      count++;return n;
    }
    if(tab==='objects') {
      if(projects&&!channelMode)button(host,'＋ Insert object',()=>insertObject(),'cb-accent').id='cb-insert';
      for(const [type,title] of Object.entries(kinds)) {
        const rows=[...items.values()].filter(n=>n.type===type&&(!channelMode||n.op)&&match(n.name+' '+title+' '+unitOf(n)));
        if(!rows.length)continue;
        el(host,'h4',title+' · '+rows.length);
        for(const n of rows) {
          const btn=entry(host,n.id,n.name,type,channelMode?d.channels.includes(n.id)?'✓':'+':n.op?unitOf(n):'→',()=>{
            if(channelMode) {toggleChannel(n.id);return;}
            d.source=n.id;
            if(n.op&&!d.channels.includes(n.id)&&!d.steps.length)toggleChannel(n.id);
            browse('ops',{context:n.id});renderSteps();
          });
          btn.title=channelMode?'Toggle '+n.name:'Find operations for '+n.name;
          btn.setAttribute('aria-pressed',String(channelMode?d.channels.includes(n.id):n.id===d.source));
        }
      }
    } else {
      const allowed=def=>(!into||into.types.includes(def.type))&&(!using||accepts(def,items.get(using)?.type));
      const groups=new Map();
      const group=name=>{
        if(!groups.has(name)){const box=el(host,'div');el(box,'h4',name);groups.set(name,box);}
        return groups.get(name);
      };
      if(allowed(operations.calculate)&&(!groupFilter.value||groupFilter.value==='Math')){
        if(match('custom formula expression math function scalar calculate'))entry(group('Math'),'calculate','Custom formula','scalar','ƒx',()=>add('calculate'));
        for(const [key,[label,expression]] of Object.entries(mathPresets))if(match(label+' math scalar '+expression))
          entry(group('Math'),key,label,'scalar',expression,()=>add('calculate',key));
      }
      for(const [key,def] of Object.entries(operations)){
        if(def.internal)continue;
        if(groupFilter.value&&def.group!==groupFilter.value)continue;
        if(['calculate','formula','expression'].includes(key)||!allowed(def))continue;
        const inputs=def.slots.map(s=>s.label).join(' · ');
        if(!match([key,def.label,def.group,def.type,def.unit,inputs,def.description].join(' ')))continue;
        const btn=entry(group(def.group),key,def.label,def.type,def.unit||kinds[def.type],()=>add(key));
        btn.title=def.description??(inputs?inputs+' → ':'')+kinds[def.type];
      }
    }
    if(!count)el(host,'p',channelMode?'Build a calculation to add a result channel.':'No matches. Try a different search or clear the input filter.');
  }
  search.oninput=catalog;
  search.onkeydown=e=>{if(e.key==='Enter')get('items').querySelector('[data-key]')?.click();};
  function insertObject(owner,slot) {
    const types=slot?.types??['point','satellite'];
    const host=get('shelf');host.replaceChildren();host.hidden=false;dialog.classList.add('cb-library-open');
    const body=el(host,'div',null,'cb-new-object');
    button(body,'← Back',back,'cb-flat');el(body,'h3',slot?'New input for '+slot.label:'Insert object');
    el(body,'p','New objects stay in this draft until you apply the analysis.');
    const status=el(body,'div',null,'cb-error');
    function stage(record,point) {
      if(!body.isConnected)return;
      const id=record?'sat:'+record[0]:'point:'+point.id;
      saveHistory();
      if(!graph.items.has(id)){
        if(record)d.records.push(record);else d.targets.push(point);
        syncObjects();
      }
      if(owner)owner.refs[slot.key]=id;
      d.source=id;
      back();
      if(owner)page('edit');else browse('ops',{context:id});
    }
    if(types.includes('point')){
      el(body,'h4','Ground location');
      const f=el(body,'form');f.id='cb-location';
      const name=field(f,'Name','text','label','Location '+(project.targets.length+1),{required:true,maxLength:60});
      const row=el(f,'div',null,'cb-fields');
      const lat=field(row,'Latitude · °','number','latitude','',{min:-90,max:90,required:true});
      const lon=field(row,'Longitude · °','number','longitude','',{min:-180,max:180,required:true});
      const height=field(f,'Height above ellipsoid · m','number','height',0,{min:-500,max:100000,required:true});
      el(f,'button','Add location','cb-primary').type='submit';
      f.onsubmit=e=>{
        e.preventDefault();
        try {stage(null,{id:newId(),...normalizeObserver({label:name.value,latitude:lat.valueAsNumber,longitude:lon.valueAsNumber,heightKm:height.valueAsNumber/1000})});}
        catch(error){status.textContent=error.message;}
      };
      name.focus();
    }
    if(types.includes('satellite')){
      el(body,'h4','Spacecraft');
      button(body,'Design spacecraft…',async()=>{
        try {await projects.vehicle(project,null,row=>{stage(row);document.getElementById('mission').close();});}
        catch(error){status.textContent=error.message;}
      },'cb-accent').id='cb-design';
      const search=field(body,'Or search the live catalog','search','catalog','',{placeholder:'Name or NORAD ID'});
      const list=el(body,'div');
      let ticket=0;
      search.oninput=async()=>{
        const version=++ticket;
        list.replaceChildren();
        if(!search.value.trim())return;
        try {
          const matches=await projects.find(search.value);
          if(version!==ticket||!body.isConnected)return;
          if(!matches.length)el(list,'p','No matching objects.');
          for(const item of matches)button(list,item.name+'  ·  '+item.id,async()=>{
            try {
              const row=await projects.latest(item.id);
              if(!row)throw new Error('Catalog snapshot unavailable.');
              stage(row);
            }catch(error){status.textContent=error.message;}
          },'cb-item cb-match');
        }catch(error){status.textContent=error.message;}
      };
      if(!types.includes('point'))search.focus();
    }
  }
  function slot(parent,n,slot,index) {
    const variable=index!=null;
    const current=variable?n.bindings[index][1]:n.refs[slot.key];
    const rows=[...items.values()].filter(q=>slot.types.includes(q.type)&&(!slot.sourceOp||q.op===slot.sourceOp)&&
      (!slot.installed||q.antenna?.installation)&&!wouldCycle(items,q.id,n.id));
    const options=[['','Choose '+names(slot.types)+'…'],...rows.map(q=>[q.id,q.name+(unitOf(q)?' · '+unitOf(q):'')])];
    const canAdd=!slot.sourceOp&&slot.types.some(type=>!['satellite','point','body'].includes(type));
    const input=choose(parent,slot.label,'ref-'+slot.key,options,current,v=>{
      saveHistory();
      if(variable)n.bindings[index][1]=v;else n.refs[slot.key]=v;
      refresh();
    });
    input.title='Accepts '+names(slot.types)+'. Results that depend on this calculation would create a cycle.';
    const hint=new Option('Only '+names(slot.types)+' · circular references excluded','');
    hint.disabled=true;
    input.add(hint);
    if(slot.sourceOp&&!rows.length)el(parent,'small',slot.sourceOp==='downlinkRate'?'Insert an RF link first.':
      slot.installed?'Insert an RF antenna on a spacecraft and enable Shared installation & oscillator.':'Create a nadir altimeter first.');
    if(canAdd)button(parent,'＋',()=>browse('ops',{target:{id:n.id,field:slot.key,index,types:slot.types}}),'cb-small','Create input for '+slot.label);
    else if(projects&&slot.types.some(t=>t==='point'||t==='satellite'))
      button(parent,'＋',()=>insertObject(n,slot),'cb-small','Insert object for '+slot.label);
  }
  function formula(parent,n) {
    const vars=el(parent,'div',null,'cb-vars');
    n.bindings.forEach(([name],index)=>{
      const row=el(vars,'div',null,'cb-var');
      const token=field(row,'Variable','text','var-'+index,name,{maxLength:32});
      bind(token,value=>{
        n.bindings[index][0]=value;
        tokens.querySelectorAll('.cb-token')[index].textContent=value;
        try {validateVariables(n.bindings.map(([v])=>v));validateVariables([name]);}catch{return;}
        if(value!==name){
          n.params.formula=n.params.formula.replace(new RegExp('\\b'+name+'\\b','g'),value);
          formula.value=n.params.formula;
          name=value;
        }
      });
      slot(row,n,{label:'Source',key:index,types:['scalar']},index);
      button(row,'−',()=>{saveHistory();n.bindings.splice(index,1);refresh();},'cb-small','Remove variable '+name);
    });
    button(vars,'＋ Variable',()=>{
      saveHistory();
      const used=new Set(n.bindings.map(([k])=>k));
      let v=[...'abcdefghijklmnopqrsuvwxyz'].find(x=>!used.has(x));
      for(let i=1;!v;i++)if(!used.has('x'+i))v='x'+i;
      n.bindings.push([v,'']);refresh();
    },'cb-flat');
    const fieldRow=el(parent,'label','Expression','cb-field');
    const formula=el(fieldRow,'textarea');formula.spellcheck=false;formula.name='formula';formula.rows=2;
    formula.value=n.params.formula;
    bind(formula,v=>n.params.formula=v);
    const tokens=el(parent,'div',null,'cb-tokens');
    function insert(text,after='') {
      const start=formula.selectionStart,end=formula.selectionEnd,selected=formula.value.slice(start,end);
      const paste=text+(after?selected+after:'');
      formula.focus();formula.setRangeText(paste,start,end,'end');
      formula.setSelectionRange(start+paste.length-after.length,start+paste.length-after.length);
      formula.dispatchEvent(new Event('input'));
    }
    for(const pair of n.bindings)button(tokens,pair[0],()=>insert(pair[0]),'cb-token');
    for(const symbol of ['+','−','×','÷','^','(',')','t','pi'])button(tokens,symbol,()=>insert(({'−':'-','×':'*','÷':'/'})[symbol]??symbol));
    const fn=el(tokens,'select');fn.setAttribute('aria-label','Insert function');
    fn.add(new Option('Functions…',''));
    for(const [name,arity] of Object.entries(formulaFunctions))fn.add(new Option(name+'('+['x','y','z'].slice(0,arity).join(', ')+')',name));
    fn.onchange=()=>{
      if(!fn.value)return;
      insert(fn.value+'(',', '.repeat(formulaFunctions[fn.value]-1)+')');fn.value='';
    };
    el(parent,'p','t is seconds from scenario start. Angles use degrees. Use if(test, yes, no) for a conditional.');
  }
  function explainDimensions(n,note){
    const checked=n.params.unitPolicy==='checked';
    note.classList.remove('cb-error');
    try{
      const refs=n.bindings?Object.fromEntries(n.bindings):n.refs;
      if(Object.values(refs).some(id=>!id)){note.textContent='Choose inputs to see physical units.';return;}
      const units=Object.fromEntries(Object.entries(refs).map(([key,id])=>[key,unitOf(items.get(id))]));
      if(n.op==='convertUnit'){
        const k=conversionFactor(units.value,n.params.unit);
        note.textContent='1 '+units.value+' = '+Number(k.toPrecision(9))+' '+n.params.unit;
        return;
      }
      const result=checkFormula(n.params.formula,units,n.params.unit??'');
      const inputs=Object.entries(units).map(([key,u])=>key+' ['+(u||'?')+']').join(' · ');
      note.textContent=checked?[inputs,'Checked result · '+result.unit+(result.inferredUnit!==result.unit?' from '+result.inferredUnit:''),'Inputs use SI units and degrees. Leave output blank to infer.'].filter(Boolean).join('   '):
        [inputs,'Manual calculation preserves raw numbers. Checked mode would use '+result.inferredUnit+' before output conversion.'].filter(Boolean).join('   ');
    }catch(e){
      note.classList.toggle('cb-error',checked||n.op==='convertUnit');
      note.textContent=(checked||n.op==='convertUnit'?'':'Manual units · ')+e.message;
    }
  }
  function config(parent,n) {
    const def=operations[n.op];
    const title=bind(field(parent,'Name','text','name',n.name,{maxLength:100}),v=>{
      n.name=v;
      parent.closest('article').querySelector('.cb-step-label').textContent=v;
      const use=steps.querySelector('.cb-tail .cb-flat');
      if(use)use.textContent='Use '+v+' →';
      const option=[...settings.querySelectorAll('[name=intervalId] option')].find(o=>o.value===n.id);
      if(option)option.textContent=v;
    });
    title.autocomplete='off';
    if(def.description)el(parent,'p',def.description);
    if(n.bindings)formula(parent,n);
    for(const spec of def.slots)slot(el(parent,'div',null,'cb-slot'),n,spec);
    const params=el(parent,'div',null,'cb-fields');
    for(const spec of def.params??[]){
      if(spec.key==='formula'&&n.bindings)continue;
      const value=n.params[spec.key]??spec.default;
      if(n.op==='rfCarrierValue'&&spec.key==='carrier'){
        const options=Object.entries(carrierOptions(items.get(n.refs.rate),items));
        choose(params,spec.label,spec.key,[['','Choose signal…'],...options],value,v=>{
          saveHistory();n.params.carrier=v;refresh();
        });
        if(n.refs.rate&&!options.length)el(params,'small','Add a uniquely named manual signal or an environment signal on this path.');
        continue;
      }
      if(n.op==='property'&&spec.key==='key'){
        const fields=nativeParameters(items.get(n.refs.object)??{});
        choose(params,'Property','key',[['','Select property…'],...fields.map(f=>[f.key,f.label])],value,
          v=>{saveHistory();n.params.key=v;refresh();});
        continue;
      }
      if(spec.key==='csv'){
        const source=el(params,'textarea');source.placeholder='UTC, value';source.value=value;
        bind(source,v=>n.params.csv=v);continue;
      }
      if(canBind(n,spec)){
        const key=paramRef(spec.key),unit=paramUnit(n,spec.key,id=>unitOf(items.get(id)));
        const candidates=[...items.values()].filter(q=>q.type==='scalar'&&!wouldCycle(items,q.id,n.id)&&(!unit||unitOf(q)===unit));
        if(candidates.length||n.refs[key]){
          choose(params,spec.label+' · input','link-'+spec.key,[['','Fixed value'],...candidates.map(q=>[q.id,q.name])],n.refs[key]??'',
            v=>{saveHistory();if(v)n.refs[key]=v;else delete n.refs[key];refresh(true);});
          if(n.refs[key])continue;
        }
      }
      if(n.op==='convertUnit'&&spec.key==='unit'){
        const dest=bind(field(params,spec.label,'text','unit',value,{maxLength:24}),v=>n.params.unit=v);
        const list=el(params,'datalist');list.id='cb-conversions';
        for(const u of compatibleUnits(unitOf(items.get(n.refs.value))))list.append(new Option(u,u));
        dest.setAttribute('list',list.id);
        continue;
      }
      if(spec.type==='select')choose(params,spec.label,spec.key,Object.entries(spec.options),value,v=>{saveHistory();n.params[spec.key]=v;refresh();});
      else bind(field(params,spec.label,spec.type,spec.key,value,{min:spec.min??'',max:spec.max??'',maxLength:spec.key==='unit'?24:spec.key==='profile'?8192:256}),
        v=>n.params[spec.key]=v);
    }
    if(n.op==='convertUnit'||def.params.some(f=>f.key==='unitPolicy')){
      const note=el(parent,'p');note.id='cb-dimensions';note.setAttribute('role','status');
      explainDimensions(n,note);
    }
    const actions=el(parent,'div',null,'cb-buttons');
    button(actions,'Use result →',()=>browse('ops',{context:n.id}),'cb-accent');
    button(actions,'Duplicate',()=>{
      saveHistory();const copy=structuredClone(n);copy.id='calc-'+newId().slice(0,12);
      copy.name=(copy.name.slice(0,94)+' copy');d.steps.push(copy);
      active=copy.id;d.channels.push(copy.id);refresh(true);
    },'cb-flat');
    if(!graph.items.has(n.id))button(actions,'Remove',()=>{
      saveHistory();d.steps=d.steps.filter(k=>k.id!==n.id);
      for(const k of d.steps) {
        for(const ref of Object.keys(k.refs))if(k.refs[ref]===n.id)k.refs[ref]='';
        for(const b of k.bindings??[])if(b[1]===n.id)b[1]='';
      }
      d.channels=d.channels.filter(id=>id!==n.id);
      if(d.intervalId===n.id)d.intervalId='';
      active=d.steps.at(-1)?.id;
      if(using===n.id||into?.id===n.id)resetFilter();
      refresh();
    },'cb-flat cb-danger');
    else el(parent,'p','Editing a scenario calculation updates every result that uses it.');
  }
  function renderSteps(scroll=false){
    const prev=steps.scrollTop;
    steps.replaceChildren();get('count').textContent=d.steps.length||'';
    const source=items.get(d.source);
    if(!d.steps.length) {
      const intro=el(steps,'div',null,'cb-intro');
      el(intro,'i',source?signs[source.type]:'ƒx');
      el(intro,'h3',source?'Start with '+source.name:'What would you like to measure?');
      el(intro,'p',source?'Choose an operation for this input, or change the source in Scenario.':
        'Choose an operation from the library or start with a scenario object. Every result can become an input to another calculation.');
      const buttons=el(intro,'div',null,'cb-buttons');
      button(buttons,source?'Compatible operations':'Choose an operation',()=>browse('ops',{context:source?.id}),'cb-accent');
      button(buttons,'Write a formula',()=>add('calculate'));
      const candidates=[...items.values()].filter(n=>n.id!==source?.id);
      candidates.sort((a,b)=>Number(a.type==='body')-Number(b.type==='body'));
      if(candidates.length){
        el(intro,'h4',source?'Other sources':'Start from a source');
        for(const n of candidates.slice(0,5)){
          const b=button(intro,'',()=>{d.source=n.id;browse('ops',{context:n.id});renderSteps();},'cb-item');
          el(b,'i',signs[n.type]);el(b,'span',n.name);el(b,'small',kinds[n.type]+' →');
        }
        if(candidates.length>5)button(intro,'Browse all sources →',()=>browse('objects'),'cb-flat');
      }
      return;
    }
    d.steps.forEach((n,index)=>{
      const card=el(steps,'article',null,'cb-step');
      const def=operations[n.op];
      card.dataset.op=n.op;card.dataset.active=String(n.id===active);
      const row=el(card,'div',null,'cb-step-row');
      const open=button(row,'',()=>{active=n.id===active?null:n.id;renderSteps(true);},'cb-open');
      open.setAttribute('aria-expanded',String(n.id===active));
      el(open,'i',String(index+1).padStart(2,'0'));
      const box=el(open,'span');
      el(box,'strong',n.name,'cb-step-label');
      const detail=n.id===active?def.label+' · '+kinds[def.type]:[def.label,...parents(n).map(id=>items.get(id)?.name??'…')].join(' · ');
      el(box,'small',detail).title=detail;
      const channel=button(row,d.channels.includes(n.id)?'✓ Output':'+ Output',()=>toggleChannel(n.id),'cb-output');
      channel.setAttribute('aria-pressed',String(d.channels.includes(n.id)));
      if(n.id===active)config(el(card,'div',null,'cb-properties'),n);
    });
    const addbar=el(steps,'div',null,'cb-buttons cb-tail');
    button(addbar,'＋ Add calculation',()=>browse('ops'));
    if(active)button(addbar,'Use '+items.get(active)?.name+' →',()=>browse('ops',{context:active}),'cb-flat');
    steps.scrollTop=prev;
    if(scroll)requestAnimationFrame(()=>{
      const card=steps.querySelector('[data-active=true]');
      if(card)steps.scrollTop=Math.max(0,card.offsetTop-24);
    });
  }
  function gridControls(host) {
    const n=items.get(d.channels[0]),grid=d.grid;
    const options=upstreamPoints(items,n?.id).map(p=>[p.id,p.name]);
    if(!options.length||(!isEvent(n)&&n.type!=='scalar')||d.channels.length!==1){
      el(host,'p','For a map, include one scalar, condition or interval that depends on a ground location. That location moves across the grid.');return;
    }
    if(!options.some(([id])=>id===grid.pointId))grid.pointId=options[0][0];
    choose(host,'Vary location','pointId',options,grid.pointId,v=>{saveHistory();grid.pointId=v;validate();});
    const stats={instant:'At cursor',...(isEvent(n)?{coverage:'Time covered · %',duration:'Duration · s',longestGap:'Longest gap · s',count:'Event count'}:{mean:'Time mean',min:'Minimum',max:'Maximum'})};
    if(!Object.hasOwn(stats,grid.stat))grid.stat='instant';
    choose(host,'Statistic','stat',Object.entries(stats),grid.stat,v=>{saveHistory();grid.stat=v;refresh();});
    const fields=el(host,'div',null,'cb-fields');
    for(const [k,label] of Object.entries({south:'South',north:'North',west:'West',east:'East',spacing:'Spacing'})){
      bind(field(fields,label+' · °','number',k,grid[k]),v=>grid[k]=v);
    }
    bind(field(host,'Heights · km, comma separated','text','heights',grid.heights.join(', ')),v=>grid.heights=v.split(',').map(x=>x.trim()?+x:NaN));
  }
  function renderSettings(){
    const scroll=settings.scrollTop;settings.replaceChildren();
    choose(settings,'Display as','mode',Object.entries(resultModes),d.mode,v=>{saveHistory();d.mode=v;refresh();});
    if(d.mode!=='values') {
      const first=items.get(d.channels[0]);
      const suffix=d.channels.length>1?' + '+(d.channels.length-1):'';
      bind(field(settings,'Result name','text','resultName',d.name,{maxLength:100,placeholder:first?first.name+suffix+(d.mode==='map'?' map':' report'):'Name your result'}),v=>d.name=v);
    }
    if(!d.channels.length)el(settings,'p','Include calculations with the Output button or choose existing channels.');
    else {
      const title=el(settings,'div',null,'cb-title');
      el(title,'h4','Channels · '+d.channels.length);
      for(const [index,id] of d.channels.entries()){
        const n=items.get(id);
        const row=el(settings,'div',null,'cb-channel');
        row.style.setProperty('--color',palette[index%palette.length]);
        const b=button(row,n.name,()=>{
          if(!d.steps.some(k=>k.id===id)){
            saveHistory();d.steps.unshift(asStep(n));
          }
          active=id;refresh(true);page('edit');
        },'cb-flat');
        b.title='Edit '+n.name;
        el(row,'small',unitOf(n)||kinds[n.type]);
        if(d.channels.length>1)button(row,'Only',()=>{
          saveHistory();d.channels=[id];refresh();
        },'cb-only','Only show '+n.name);
        if(d.channels.length>1)button(row,'↑',()=>{
          saveHistory();d.channels.splice(index,1);d.channels.splice(index-1,0,id);refresh();
        },'cb-flat cb-up','Move '+n.name+' up').disabled=!index;
        button(row,'×',()=>toggleChannel(id),'cb-flat cb-remove','Remove '+n.name+' from result');
      }
    }
    if(d.mode==='map')gridControls(settings);
    const report=['events','plot','table'].includes(d.mode);
    const events=[...items.values()].filter(isEvent);
    if(report&&events.length){
      const selection=choose(settings,'Time selection','intervalId',[
        ['',prior?.start!=null?'Entire report period':'Entire scenario'],
        ...events.map(n=>[n.id,n.name])],d.intervalId,v=>{
        saveHistory();d.intervalId=v;refresh();
      });
      if(prior?.edges)selection.options[0].disabled=true;
      if(d.intervalId&&!prior?.instants&&!prior?.edges&&!prior?.timeId&&!prior?.extrema)el(settings,'small','Includes the start and end of each interval.','cb-time-hint');
      if(prior?.instants||prior?.timeId||prior?.edges||prior?.extrema||prior?.groupId)
        el(settings,'small','Retains the sampling and grouping configured in Reports & Graphs.','cb-time-hint');
    }
    if(!['values','map'].includes(d.mode)||d.mode==='map'&&d.grid.stat!=='instant') {
      const wrap=el(settings,'div',null,'cb-cadence');
      bind(field(wrap,'Time step · s','number','stepSeconds',d.step,{min:.1,max:86400}),v=>d.step=v);
      if(report&&(d.intervalId||d.channels.some(id=>isEvent(items.get(id))))){
        bind(field(wrap,'Event search · s','number','eventStep',d.eventStep??'',{
          min:.1,max:86400,placeholder:'Match step'
        }),v=>d.eventStep=Number.isNaN(v)?undefined:v);
      }
      el(wrap,'small').id='cb-samples';
    }
    if(d.mode==='values')el(settings,'p','Adds the calculations to the scenario tree. You can plot or reuse them at any time.');
    el(settings,'div').id='cb-preview';
    dialog.querySelector('.cb-copy')?.remove();
    if(report&&originalReport){
      const choice=el(settings.parentNode,'label',null,'cb-copy');
      const box=el(choice,'input');box.type='checkbox';box.name='newReport';box.checked=!!d.newReport;
      const label=el(choice,'div','Create separate report');
      el(label,'small','Both reports use the same calculation inputs.');
      box.onchange=()=>{
        saveHistory();
        d.newReport=box.checked?'report-'+newId().slice(0,12):null;
        if(box.checked&&d.name===originalReport.name)d.name=originalReport.name.slice(0,93)+' copy';
        if(!box.checked&&d.name===originalReport.name.slice(0,93)+' copy')d.name=originalReport.name;
        refresh();
      };
    }
    settings.scrollTop=scroll;
    const change=!(report&&d.newReport)&&graph.items.has(d.mode==='map'?d.gridId:d.reportId);
    get('apply').textContent=d.mode==='values'?'Apply calculations':(change?'Update':'Create')+' & '+({plot:'plot',map:'map',events:'list events',table:'open table'})[d.mode];
  }

  // Ordinary scalar previews stay inexpensive. Event bars and time-limited
  // reports use the real schedule so short windows survive decimation.
  function vectorPreview(host,seq){
    const canvas=el(host,'canvas');canvas.width=560;canvas.height=340;
    canvas.style.cssText='height:auto;touch-action:none;cursor:grab';
    canvas.setAttribute('aria-label','3D direction in TEME · drag to rotate');
    const c=canvas.getContext('2d'),q=new Quaternion().setFromEuler(new Euler(-.55,.7,.15));
    let index=0;
    function draw(i){
      index=i;
      c.clearRect(0,0,560,340);c.save();c.translate(280,170);
      c.strokeStyle='#75cfff44';c.lineWidth=2;c.beginPath();c.arc(0,0,123,0,Math.PI*2);c.stroke();
      const axes=['X','Y','Z'].map((label,k)=>({label,v:new Vector3().setComponent(k,1),color:'#91abc2'}));
      if(seq[i]&&Math.hypot(...seq[i])>1e-12)axes.push({label:'',v:new Vector3(...seq[i]).normalize(),color:'#ffca83'});
      c.font='20px monospace';c.textAlign='center';
      for(const axis of axes)axis.v.applyQuaternion(q);
      for(const {v,label,color} of axes.sort((a,b)=>a.v.z-b.v.z)){
        const x=v.x*122,y=-v.y*122;
        c.strokeStyle=c.fillStyle=color;c.lineWidth=label?2:5;
        c.setLineDash(v.z<0?[7,7]:[]);c.beginPath();c.moveTo(0,0);c.lineTo(x,y);c.stroke();
        c.beginPath();c.arc(x,y,5,0,Math.PI*2);c.fill();
        c.fillText(label,x*1.16,y*1.16+6);
      }
      c.restore();
    }
    canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove=e=>{
      if(!canvas.hasPointerCapture(e.pointerId))return;
      q.premultiply(new Quaternion().setFromEuler(new Euler(e.movementY*.012,e.movementX*.012,0))).normalize();draw(index);
    };
    el(host,'small','TEME direction · drag to rotate · dashed behind plane');
    return draw;
  }
  function previewGrid(host){
    const slot=el(host,'div');
    button(slot,'Preview grid at cursor',()=>{
      if(!cache||!ready)return message('Complete the grid definition to preview.',true);
      fieldWorker?.terminate();
      const worker=fieldWorker=budgetWorker('/calculation-preview.mjs','Preview',{interactive:true});
      const stampAt=chartTime;
      slot.querySelector('button').disabled=true;
      worker.onmessage=({data})=>{
        worker.terminate();if(!slot.isConnected)return;
        slot.querySelector('button').disabled=false;
        slot.querySelectorAll('canvas,small').forEach(c=>c.remove());
        if(data.error){el(slot,'small',data.error,'cb-error');return;}
        const {values,w,h}=data;
        const nums=values.filter(Number.isFinite);
        if(!nums.length){el(slot,'small','No valid locations.');return;}
        const low=Math.min(...nums),high=Math.max(...nums);
        const c=el(slot,'canvas');c.width=2*w;c.height=2*h;c.style.cssText='height:auto;max-height:200px;image-rendering:pixelated';
        const ctx=c.getContext('2d');
        values.forEach((v,i)=>{
          if(v==null)return;
          const f=(v-low)/(high-low||1);
          ctx.fillStyle='hsl('+(211-172*f)+' 68% '+(28+42*f)+'%)';ctx.fillRect(i%w*2,Math.floor(i/w)*2,2,2);
        });
        el(slot,'small','Instant · '+stamp(stampAt)+' · first height · '+sample(low)+' to '+sample(high)+' '+unitOf(items.get(d.channels[0])));
      };
      worker.postMessage({project:{...project,workspace:{outputs:project.workspace?.outputs??[]},lab:cache.lab},grid:d.grid,time:stampAt,channels:d.channels});
    });
  }
  function showPreview(data,pass='') {
    const host=get('preview');host.replaceChildren();
    if(data.error){el(host,'p',data.error,'cb-error');return;}
    let {series,times,start=project.start,end=project.end,segments}=data;
    const top=el(host,'div',null,'cb-title');
    el(top,'h4','Preview');
    // A short contact can be less than one pixel on a day-long chart.
    // Inspect its local time axis without narrowing the saved report.
    if(d.intervalId&&segments?.length&&!data.events.some(Boolean)){
      const choices=[['','All passes']];
      for(let i=0;i<segments.length&&choices.length<=250;i++){
        if(i===0||segments[i]!==segments[i-1])
          choices.push([i,'Pass '+(segments[i]+1)+' · '+stamp(times[i])]);
      }
      choose(host,'Inspect pass','previewPass',choices,pass,v=>{
        showPreview(data,v);
        host.querySelector('[name=previewPass]').focus({preventScroll:true});
      });
      if(choices.length>250&&segments.at(-1)!==segments[choices.at(-1)[0]])
        el(host,'small','First 250 passes available here. Apply for the full list.');
      if(pass!==''){
        const first=+pass;
        let after=first+1;
        while(segments[after]===segments[first])after++;
        times=times.slice(first,after);
        series=series.map(s=>s.slice(first,after));
        segments=segments.slice(first,after);
        start=times[0];end=Math.max(start+1,times.at(-1));
      }
    }
    el(top,'small',data.count!=null?(d.mode==='events'?'Event boundaries':times.length+' plotted samples'):'Coarse · '+times.length+' samples');
    if(get('samples')&&data.count!=null)get('samples').textContent='Report · '+data.count.toLocaleString('en-US')+' samples';
    if(!times.length){
      el(host,'p','No qualifying samples. Review your selected time window or conditions.');return;
    }
    if(d.mode==='events'&&data.events?.some(e=>!e))el(host,'small','The event list includes only conditions and intervals.');
    const xAt=t=>(t-start)/Math.max(1,end-start)*620;
    const clock=el(host,'div',null,'cb-clock');
    const range=el(host,'input');range.type='range';range.min=0;range.max=times.length-1;
    range.setAttribute('aria-label','Preview time');
    const lines=[];
    if(d.mode==='map')previewGrid(host);
    for(const [index,seq] of series.entries()){
      const n=items.get(d.channels[index]);
      if(!n)continue;
      const header=el(host,'div',null,'cb-line');
      el(header,'span',n.name);const reading=el(header,'strong');
      const canvas=el(host,'canvas');canvas.width=620;canvas.height=104;
      const ctx=canvas.getContext('2d');
      const nums=seq.map(q=>q==null?null:Array.isArray(q)?Math.hypot(...q):+q);
      const valid=nums.filter(Number.isFinite);
      const min=Math.min(...valid),max=Math.max(...valid);
      const color=palette[index%palette.length];
      const trace=new Path2D();
      const event=data.events?.[index];
      if(event){
        const duration=event.yes.reduce((ms,r)=>ms+r.end-r.start,0)/1000;
        const count=event.yes.length;
        const detail=el(host,count?'details':'div',null,'cb-events');
        el(detail,count?'summary':'span',count+' event'+(count===1?'':'s')+' · '+(+duration.toFixed(3))+' s total');
        if(count){
          const span=el(detail,'select');span.setAttribute('aria-label','Inspect events for '+n.name);
          const endLabel=el(detail,'div');
          const inspect=i=>{
            const r=event.yes[i];
            endLabel.textContent='End '+stamp(r.end)+' · '+(r.end-r.start)/1000+' s';
          };
          const limit=Math.min(count,250);
          for(let i=0;i<limit;i++)span.add(new Option((i+1)+' · '+stamp(event.yes[i].start),i));
          if(limit<count)el(detail,'small','First '+limit+' shown. Apply for the full list.');
          inspect(0);
          span.onchange=()=>{inspect(+span.value);range.value=sampleIndex(times,event.yes[+span.value].start);draw();};
        }
      }
      let previous=null;
      nums.forEach((v,i)=>{
        if(v==null){previous=null;return;}
        const x=xAt(times[i]),y=valid.length&&min!==max?95-86*(v-min)/(max-min):52;
        if(previous==null||segments&&segments[i]!==segments[i-1]){trace.moveTo(x,y);trace.lineTo(x+.5,y);}
        else {if(isEvent(n))trace.lineTo(x,previous);trace.lineTo(x,y);}
        previous=y;
      });
      const unit=cache?.graph.unit(n.id)||'';
      if(n.type==='vector'){el(host,'small','Trace shows vector magnitude');lines.push(vectorPreview(host,seq));}
      lines.push(i=>{
        reading.textContent=event&&seq[i]!=null?seq[i]?'True':'False':sample(seq[i])+' '+unit;
        ctx.clearRect(0,0,620,104);
        if(event){
          for(const [rows,fill,h] of [[event.known,'#435765',6],[event.yes,color,48]]){
            ctx.fillStyle=fill;
            for(const r of rows)ctx.fillRect(xAt(r.start),52-h/2,Math.max(3,xAt(r.end)-xAt(r.start)),h);
          }
        }else{ctx.strokeStyle=color;ctx.lineWidth=3;ctx.stroke(trace);}
        ctx.fillStyle='#ffd29c';ctx.fillRect(Math.min(617,xAt(times[i])),0,3,104);
      });
      canvas.onpointermove=e=>{
        const rect=canvas.getBoundingClientRect();
        range.value=sampleIndex(times,start+(end-start)*(e.clientX-rect.left)/rect.width);draw();
      };
    }
    function draw(){
      const i=range.valueAsNumber;chartTime=times[i];clock.textContent=stamp(chartTime);
      for(const line of lines)line(i);
    }
    range.value=sampleIndex(times,chartTime);
    range.oninput=draw;draw();
  }
  function preview(token,key,report) {
    if(closing||!d.channels.length||!cache||serial!==token)return;
    if(computing){worker.terminate();worker=null;}
    if(!worker) {
      worker=budgetWorker('/calculation-preview.mjs','Preview',{interactive:true});
      worker.onmessage=({data})=>{
        computing=false;
        if(serial===data.serial&&!closing) {
          previewKey=worker.previewKey;lastPreview=data;showPreview(data);
        }
      };
      worker.onerror=()=>{computing=false;message('Preview unavailable. You can still run the full result.',true);};
    }
    computing=true;
    worker.previewKey=key;
    const {start,end,records,targets}=project;
    worker.postMessage({serial:token,project:{start,end,records,targets,workspace:{outputs:project.workspace?.outputs??[]},
      coverageDefinitions:project.coverageDefinitions,lab:report?ready.lab:cache.lab},channels:d.channels,reportId:report?.id});
  }
  function validate(){
    fieldWorker?.terminate();
    const note=get('dimensions');
    if(note&&items.get(active))explainDimensions(items.get(active),note);
    const token=++serial;
    clearTimeout(timer);ready=cache=null;
    get('apply').disabled=true;get('save').disabled=true;
    settings.querySelectorAll('.cb-channel').forEach((row,index)=>{
      const n=items.get(d.channels[index]);
      row.firstElementChild.textContent=n.name;
      row.firstElementChild.title='Edit '+n.name;
      for(const [selector,title] of [['.cb-only','Only show '+n.name],['.cb-up','Move '+n.name+' up'],['.cb-remove','Remove '+n.name+' from result']]){
        const action=row.querySelector(selector);
        if(action){action.title=title;action.setAttribute('aria-label',title);}
      }
      row.querySelector('small').textContent=unitOf(n)||kinds[n.type];
    });
    if(get('samples'))get('samples').textContent=d.intervalId?'Samples depend on selected times':
      d.step>0?(Math.ceil((project.end-project.start)/Math.round(d.step*1000))+1).toLocaleString('en-US')+' samples':'';
    const area=get('preview');area.replaceChildren();
    if(!d.steps.length&&!d.channels.length){message('Choose a source or operation to begin.');return;}
    try {
      cache=materialize(project,d);
      ready=finishDraft(project,d,cache);
      const output=ready.run&&d.mode!=='map'&&ready.lab.reports.find(r=>r.id===ready.id);
      if(output&&d.newReport){
        output.id=ready.id=d.newReport;
        ready.lab.reports=[...cache.lab.reports,output];
      }
      if(output&&d.newReport)buildGraph({...project,lab:ready.lab});
      if(d.channels.length) {
        get('save').disabled=false;
        const report=output&&(output.selection||d.channels.some(id=>isEvent(items.get(id))))?output:null;
        const key=JSON.stringify([d.channels,report&&[report.selection,report.stepSeconds],cache.lab.nodes.map(n=>[n.id,n.op,n.refs,n.params]),
          d.records.map(row=>row[0]),d.targets.map(p=>p.id)]);
        if(previewKey===key&&!lastPreview.error)showPreview(lastPreview);
        else {
          const start=report?.selection?.start??project.start,end=report?.selection?.end??project.end;
          const run=()=>{area.replaceChildren();el(area,'p','Sampling preview…');preview(token,key,report);};
          if(report&&((end-start)/1000/d.step*d.channels.length>80000||
            (project.end-project.start)/1000/(d.eventStep??d.step)>50000)){
            el(area,'p','Large time selection. Preview uses the full analysis cadence.');
            button(area,'Preview selected times',run,'cb-accent');
          }else{el(area,'p','Sampling preview…');timer=setTimeout(run,160);}
        }
      }
      get('apply').disabled=false;
      const count=(n,s)=>n+' '+s+(n===1?'':'s');
      const objects=d.records.length+d.targets.length;
      message('Ready  ·  '+(objects?count(objects,'new object')+'  ·  ':'')+count(d.steps.length,'calculation')+'  ·  '+count(d.channels.length,'channel'));
    } catch(error){ready=null;message(error.message,true);}
  }
  function refresh(scroll=false){
    items=sources(graph,d);
    if(using&&!items.has(using))resetFilter();
    buttons();catalog();renderSteps(scroll);renderSettings();validate();
  }
  function back(){
    dialog.classList.remove('cb-library-open');
    const shelf=get('shelf');shelf.hidden=true;shelf.replaceChildren();
    refresh();
  }
  function tools(source) {
    try {
      // An unfinished slot may itself be filled by a saved calculation.
      // Offer the valid scenario inputs while its owning node is incomplete.
      const current=cache?.graph??(source?materialize(project,d).graph:graph);
      const target=source?null:into;
      showLibrary(get('shelf'),{graph:current,source,selected:d.source,onBack:back,accept:target?.types,
        onSaved(tool){back();message('Saved “'+tool.name+'” in My tools.');},
        onUse({nodes,outputs,name,reports,chosen}){
          if(target){
            const index=d.steps.findIndex(n=>n.id===target.id);
            const owner=d.steps[index];
            const refs=new Map([...items,...nodes.map(n=>[n.id,n])]);
            if(wouldCycle(refs,chosen,target.id))throw new Error('This input would depend on itself. Choose a different source.');
            saveHistory();
            if(owner.bindings)owner.bindings[target.index][1]=chosen;
            else owner.refs[target.field]=chosen;
            d.steps.splice(index,0,...nodes.map(asStep));active=target.id;
          } else {
            saveHistory();
            if(!d.steps.length&&reports[0])d.step=reports[0].stepSeconds;
            d.steps.push(...nodes.map(asStep));active=outputs.at(-1);
            d.channels=outputs.slice();
            if(!d.name)d.name=reports?.[0]?.name??name??'';
            if(d.mode==='values')d.mode='plot';
          }
          resetFilter();back();page('edit');renderSteps(true);
        },
      });
      dialog.classList.add('cb-library-open');get('shelf').hidden=false;
    } catch(error){message(error.message,true);}
  }
  get('save').onclick=()=>tools(d.channels);
  get('library').onclick=()=>get('shelf').hidden?tools():back();
  get('apply').onclick=async()=>{
    if(!ready)return;
    get('apply').disabled=true;
    try {await onApply(ready,d.records.length||d.targets.length?project:null);checkpoint?.clear();close();}
    catch(error){message(error.message,true);get('apply').disabled=false;}
  };
  dialog.showModal();
  if(op)add(op);
  else {
    if(d.source&&items.has(d.source))using=d.source;
    refresh();page(edit||d.steps.length?'edit':'browse');
  }
  if(library||saveSource)tools(saveSource);
  else if(!edit&&!op)search.focus();
}
