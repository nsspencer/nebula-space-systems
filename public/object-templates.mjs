// A template changes the same typed, authored properties used by the native
// editors. No parallel runtime evaluator or arbitrary object-path assignment.
// Descriptors with write addresses are rebuilt from a trusted graph, never
// deserialized. A binding stores only explicitly overridden field names.
import {nativeParameters,paramRef,paramUnit} from './studio-data.mjs';
import {operations} from './component-catalog.mjs';
import {modelFields,normalizeAntenna} from './rf-antenna.mjs';

const check=(test,message)=>{if(!test)throw Error(message);};
const plain=o=>o&&Object.getPrototypeOf(o)===Object.prototype;
function only(o,keys){
  check(plain(o),'Expected a template object.');
  for(const key of Object.keys(o))check(keys.includes(key),'Unknown template property '+key+'.');
}
function distinct(ids,label,empty=false){
  check(Array.isArray(ids)&&(empty||ids.length)&&ids.every(s=>typeof s==='string'&&s.trim())&&new Set(ids).size===ids.length,
    'Supply '+(empty?'':'at least one ')+label+' as a list without duplicates.');
  return ids;
}
function templateKey(id){
  check(typeof id==='string'&&/^[A-Za-z][A-Za-z0-9_-]*$/.test(id),'Use a template ID starting with a letter, followed by letters, numbers, underscores or hyphens.');
  return id;
}
function templateName(name){
  check(typeof name==='string'&&name.trim(),'Name the template.');
  return name.trim();
}
export const emptyTemplates=()=>({version:1,templates:[],bindings:[]});
const paramKeys=['key','title','value','frame','unit','min','max','integer','exclusiveMax','exclusiveMin'];
const projectField=field=>Object.fromEntries(paramKeys.filter(key=>field[key]!=null).map(key=>[key,field[key]]));
function validValue(field,value){
  const {key,min,max,unit,exclusiveMin,exclusiveMax}=field;
  check(Number.isFinite(value)&&(!field.integer||Number.isInteger(value))&&
    (min==null||(exclusiveMin?value>min:value>=min))&&(max==null||(exclusiveMax?value<max:value<=max)),
    'Check '+key+' in '+(unit||'native units')+'. Expected '+(field.integer?'an integer':'a number')+
    (min!=null?' '+(exclusiveMin?'>': '≥')+' '+min:'')+(max!=null?' '+(exclusiveMax?'<':'≤')+' '+max:'')+'.');
}
function validateField(f){
  only(f,paramKeys);
  check(typeof f.key==='string'&&/^[A-Za-z][\w-]*$/.test(f.key)&&!['prototype','constructor','__proto__'].includes(f.key)&&
    typeof f.title==='string'&&typeof f.unit==='string'&&typeof f.frame==='string'&&
    ['min','max'].every(k=>!(k in f)||Number.isFinite(f[k]))&&
    ['integer','exclusiveMin','exclusiveMax'].every(k=>!(k in f)||typeof f[k]==='boolean'),'Invalid template field.');
  validValue(f,f.value);
}
function kindOf(n){
  if(!n||n.owner)return '';
  if(n.point)return 'point';
  if(n.record)return 'spacecraft';
  if(n.device)return 'device:'+n.device.kind;
  if(n.op==='rfAntenna')return 'antenna:'+n.antenna.model;
  if(n.op&&operations[n.op]&&!operations[n.op].internal&&!n.relationship&&!n.chain&&!n.external&&!n.origin)return 'component:'+n.op;
  return '';
}
const sameField=(a,b)=>a.key===b.key&&a.frame===b.frame&&a.unit===b.unit&&
  (a.key!=='anomaly'&&a.key!=='perigeeKm'||a.title===b.title);
export const compatibleTemplate=(t,o)=>o.kind===t.kind&&t.fields.every(f=>o.fields.some(k=>sameField(f,k)));

// Numeric fields are derived from exactly the same operations used by the
// property browser. For an instrument, only expose authored child parameters,
// never effective endpoint limits or the event's internal accumulator.
function descriptors(p,g,n,lookup){
  const fields=new Map();
  function add(f,address){
    if(!Number.isFinite(f.value)||f.readOnly)return;
    const field={...projectField(f),addresses:[address]};
    const prior=fields.get(f.key);
    if(prior){
      if(prior.value!==f.value||!sameField(field,prior))fields.delete(f.key);
      else prior.addresses.push(address);
    }else fields.set(f.key,field);
  }
  const kind=kindOf(n);
  if(!kind)return fields;
  if(n.point||n.record){
    for(const f of nativeParameters(n))add(f,'native');
    const limits=p.workspace?.constraints?.[n.id]??{};
    if(n.point)add({key:'mask',title:'Minimum elevation',unit:'°',value:limits.mask??0,min:0,max:90,exclusiveMax:true,frame:'Local horizon'},'limits');
    add({key:'maxRangeKm',title:'Maximum range',unit:'km',value:limits.maxRangeKm??0,min:0,frame:'Line of sight'},'limits');
    return fields;
  }
  function param(row,f,key=f.key,frame='Scalar',unit=paramUnit(row,f.key,g.unit),extra={}){
    if(row.refs?.[paramRef(f.key)]||f.type!=='number')return;
    add({...f,key,frame,unit,title:f.label.split(' · ')[0],value:row.params?.[f.key]??f.default,...extra},
      {id:row.id,key:f.key});
  }
  if(n.device){
    const channels={carrier:['frequencyMHz','MHz','Carrier frequency'],gain:['gainDb','dBi','Antenna gain'],
      power:['txPowerW','W','Transmit power'],noise:['noiseK','K','Noise temperature']};
    for(const suffix of ['visible','cone','axis','horizontal','setpoint','carrier','gain','power','noise']){
      const row=lookup.get(n.id+'-'+suffix);
      if(!row||row.owner!==n.id)continue;
      for(const f of operations[row.op].params??[]){
        if(f.type!=='number')continue;
        if(f.key==='value'&&channels[suffix]){
          const [key,unit,title]=channels[suffix];
          param(row,f,key,'Scalar',unit,{title,...(key!=='gainDb'?{min:0,exclusiveMin:true}:{})});
        }else if(f.key==='peakDbi')param(row,f,'gainDb','Scalar','dBi',{title:'Antenna gain'});
        else if(f.key==='mask')param(row,f,'mask','Local horizon','°',{max:90,exclusiveMax:true});
        else if(['tiltDeg','clockDeg','rollDeg','gimbalDeg','maxRangeKm','halfCone','halfHeight','beamwidthDeg','maxLossDb','rateDegS','stepSeconds'].includes(f.key)){
          if(row.params?.shape==='custom'&&['halfCone','halfHeight'].includes(f.key))continue;
          param(row,f,f.key,f.key==='maxRangeKm'?'Line of sight':'Instrument mount');
        }
      }
    }
    return fields;
  }
  const allowed=n.antenna?new Set(['frequencyMHz','tiltDeg','mountAzDeg','mountOffDeg','rollDeg',...modelFields[n.antenna.model]]):null;
  for(const f of operations[n.op].params??[]){
    if(allowed&&!allowed.has(f.key))continue;
    if(f.type==='number')param(n,f,f.key,n.params?.frame??(n.antenna?'Antenna mount':'Scalar'));
  }
  return fields;
}
export function templateInspector(p,g){
  const lookup=new Map(g.lab.nodes.map(n=>[n.id,n])),memo=new Map();
  function inspect(id){
    const n=g.items.get(id);
    check(n,'Unknown template member '+id+'.');
    if(!memo.has(id))memo.set(id,descriptors(p,g,n,lookup));
    const fields=memo.get(id);
    return {id,name:n.name,kind:kindOf(n),fields:[...fields.values()].map(projectField)};
  }
  return {inspect,fields(id){inspect(id);return memo.get(id);},
    candidates(kind){return [...g.items.values()].filter(n=>kind?kindOf(n)===kind:kindOf(n)).map(n=>inspect(n.id)).filter(o=>o.fields.length);}};
}
export function listTemplates(p,g,id){
  const state=p.workspace?.objectTemplates??emptyTemplates();
  return {action:'templates',...structuredClone(state),...(id!=null?{object:templateInspector(p,g).inspect(id)}:{})};
}

export function normalizeObjectTemplates(p,g,state){
  only(state,['version','templates','bindings']);
  check(state.version===1&&Array.isArray(state.templates)&&Array.isArray(state.bindings),'Expected object templates version 1.');
  const templates=new Map(),owners=new Map(),inspector=templateInspector(p,g);
  for(const t of state.templates){
    only(t,['id','name','kind','fields']);
    templateKey(t.id);templateName(t.name);
    check(!templates.has(t.id)&&typeof t.kind==='string'&&/^(point|spacecraft|(?:device|antenna|component):[\w-]+)$/.test(t.kind)&&
      Array.isArray(t.fields),'Invalid or duplicate template '+t.id+'.');
    t.fields.forEach(validateField);
    distinct(t.fields.map(f=>f.key),'field');
    templates.set(t.id,t);
  }
  for(const b of state.bindings){
    only(b,['id','templateId','overrides']);
    const t=templates.get(b.templateId);
    check(t,'Missing template '+b.templateId+'.');
    check(g.items.has(b.id),'Detach '+b.id+' from '+t.name+' before deleting this object.');
    const o=inspector.inspect(b.id);
    check(compatibleTemplate(t,o),'Detach '+b.id+' from '+t.name+' before changing its type, frame, unit or editable properties.');
    const fields=inspector.fields(b.id),overrides=new Set(distinct(b.overrides,'override',true));
    for(const key of overrides)check(t.fields.some(f=>f.key===key),'No field '+key+' in '+t.name+'.');
    if(!owners.has(b.id))owners.set(b.id,new Set());
    const keys=owners.get(b.id);
    for(const f of t.fields){
      check(!keys.has(f.key),b.id+' already has a template for '+f.key+'. Detach the other template first.');
      keys.add(f.key);
      // Ordinary property edits, script edits and imported revisions become
      // sticky overrides. Matching a default later does not silently rebind.
      if(fields.get(f.key).value!==f.value)overrides.add(f.key);
    }
    b.overrides=[...overrides];
  }
  return state;
}

const modes={create:['id','name','keys','ids'],assign:['ids'],update:['name','values'],
  override:['ids','values'],reset:['ids','keys'],detach:['ids'],remove:[]};
function assignments(values,t){
  check(plain(values)&&Object.keys(values).length,'Supply numeric values by template field.');
  for(const [key,value] of Object.entries(values)){
    const field=t.fields.find(f=>f.key===key);
    check(field,'No field '+key+' in '+t.name+'.');
    validValue(field,value);
  }
  return Object.keys(values);
}
function writeValues(p,g,inspector,index,id,values,{setInputs,setEndpointLimits,library}){
  const n=g.items.get(id),native={},limits={},fields=inspector.fields(id);
  const changed=[];
  for(const [key,value] of Object.entries(values)){
    const field=fields.get(key);
    check(field,'Cannot set '+key+' on '+id+'.');
    validValue(field,value);
    if(value===field.value)continue;
    changed.push(key);
    for(const address of field.addresses){
      if(address==='native')native[key]=value;
      else if(address==='limits')limits[key]=value;
      else index.get(address.id).params[address.key]=value;
    }
  }
  if(Object.keys(native).length)setInputs(p,n,native,library);
  if(Object.keys(limits).length)setEndpointLimits(p,id,{...p.workspace?.constraints?.[id],...limits});
  if(n.antenna&&changed.length){
    const row=index.get(id);
    row.antenna=normalizeAntenna({...row.antenna,...row.params});
  }
  return changed;
}

// Caller owns the detached transaction and validates/rebuilds the whole
// scenario before publishing. No operation ever changes the source project.
export function applyTemplate(p,g,c,services){
  const {mode,templateId}=c;
  check(typeof mode==='string'&&Object.hasOwn(modes,mode),'Choose a template operation.');
  only(c,['action','mode','templateId',...modes[mode]]);
  templateKey(templateId);
  const state=p.workspace?.objectTemplates??emptyTemplates();
  const inspector=templateInspector(p,g),index=new Map(p.lab.nodes.map(n=>[n.id,n]));
  let t=state.templates.find(v=>v.id===templateId);
  const changes=[];
  const members=()=>state.bindings.filter(b=>b.templateId===templateId);
  if(mode==='create'){
    check(!t,'Template '+templateId+' already exists.');
    const o=inspector.inspect(c.id),fields=inspector.fields(c.id);
    const selected=distinct(c.keys,'property').map(key=>{
      check(fields.has(key),'Choose an editable numeric property of '+c.id+' instead of '+key+'.');
      return projectField(fields.get(key));
    });
    t={id:templateId,name:templateName(c.name),kind:o.kind,fields:selected};
    state.templates.push(t);
  }else check(t,'Unknown template '+templateId+'.');
  if(mode==='remove'){
    check(!members().length,'Detach all members before removing '+t.name+'.');
    state.templates=state.templates.filter(v=>v!==t);
  }
  const ids=mode==='create'&&c.ids===undefined?[]:modes[mode].includes('ids')?distinct(c.ids,'member'):members().map(b=>b.id);
  let keys=t.fields.map(f=>f.key);
  if(mode==='update'){
    check(c.values!=null||c.name!=null,'Supply a new name or changed values.');
    if(c.name!=null)t.name=templateName(c.name);
    keys=c.values==null?[]:assignments(c.values,t);
    for(const f of t.fields)if(keys.includes(f.key))f.value=c.values[f.key];
  }
  if(mode==='override')keys=assignments(c.values,t);
  if(mode==='reset'&&c.keys!=null){
    for(const k of distinct(c.keys,'property'))check(keys.includes(k),'No field '+k+' in '+t.name+'.');
    keys=c.keys;
  }
  const existing=new Map(members().map(b=>[b.id,b]));
  for(const id of ids){
    let b=existing.get(id);
    if(mode==='create'||mode==='assign'){
      check(!b,id+' already belongs to '+t.name+'.');
      check(compatibleTemplate(t,inspector.inspect(id)),id+' needs matching editable properties, units and frames for '+t.name+'.');
      b={id,templateId,overrides:[]};
      state.bindings.push(b);
    }else check(b,id+' is not a member of '+t.name+'.');
    if(mode==='detach')continue;
    const values={};
    for(const key of keys){
      if(mode==='override'){
        if(!b.overrides.includes(key))b.overrides.push(key);
        values[key]=c.values[key];
      }else{
        if(mode==='reset')b.overrides=b.overrides.filter(k=>k!==key);
        if(!b.overrides.includes(key))values[key]=t.fields.find(f=>f.key===key).value;
      }
    }
    const fields=writeValues(p,g,inspector,index,id,values,services);
    if(fields.length)changes.push({id,fields});
  }
  if(mode==='detach'){
    const remove=new Set(ids);
    state.bindings=state.bindings.filter(b=>b.templateId!==templateId||!remove.has(b.id));
  }
  p.workspace??={};
  if(state.templates.length)p.workspace.objectTemplates=state;
  else delete p.workspace.objectTemplates;
  return {action:'template',mode,templateId,changes,members:members().map(b=>b.id)};
}
