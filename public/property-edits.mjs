// Data-only property sheets. Read authored settings, never flatten a resolved
// child back into a parent. The caller owns the detached transaction and runs
// full scenario validation before returning the edited project.
import {nativeParameters,paramRef,paramUnit,canBind} from './studio-data.mjs';
import {subject} from './object-edits.mjs';
import {markerSettings} from './workspace-view.mjs';
import {operations} from './component-catalog.mjs';
import {revisionKey} from './run-manifest.mjs';
import {accessSpec} from './access-boundaries.mjs';
import {deviceOptions} from './studio-devices.mjs';
import {setEndpointLimits} from './studio-catalog.mjs';
import {chainDefaults} from './chain-model.mjs';
import {hardware,sourceKeys,linkedFields} from './rf-equipment.mjs';
import {gimbalKeys} from './gimbal.mjs';
import {antennaSettings} from './rf-paths.mjs';
import {normalizeSpectrum} from './rf-spectrum.mjs';
import {normalizeRFOperations,operationFields} from './rf-operations-model.mjs';
import {normalizeRFStudy} from './rf-study.mjs';
import {rfSpecialistPlan} from './specialist-rf-state.mjs';
import {describeProvider} from './analysis-providers.mjs';
import {clockLibrary,pntWorkspace} from './pnt-settings.mjs';
import {geoAnchor,normalizeGeometry} from './geography.mjs';

const plain=v=>v&&Object.getPrototypeOf(v)===Object.prototype;
const check=(ok,message)=>{if(!ok)throw Error(message);};
function only(obj,keys,where){
  check(plain(obj)&&Object.keys(obj).length,'Supply one or more '+where+' fields.');
  for(const k of Object.keys(obj))check(keys.includes(k),'Unknown or read-only '+where+' field '+k+'. Check inspect.editor for available controls.');
}
function safe(value){
  if(Array.isArray(value)){value.forEach(safe);return;}
  if(plain(value)){
    for(const [name,child] of Object.entries(value)){
      check(!['constructor','__proto__','prototype'].includes(name),'Reserved property name.');
      safe(child);
    }
    return;
  }
  check(value===null||['string','boolean'].includes(typeof value)||Number.isFinite(value),'Supply finite data values.');
}
const csv=s=>s.split(' ');
const styles=['visible','label','color','size'];
const projections=['map','globe'];
function graphics(p,n){
  const w=p.workspace??{};
  const scenario=n.id==='@scenario',view=(mode)=>({camera:{view:mode}});
  const base=mode=>scenario?{visible:true,label:true,color:'#82e1fc',size:7}:markerSettings(p,n.id,view(mode),'base');
  const levels=projections.map(projection=>{
    const inherited=base(projection);
    const local=(scenario?w.defaults:w.graphics?.[n.id])?.[projection]??null;
    return {scope:scenario?'scenario':'object',projection,inherited,local,effective:{...inherited,...local}};
  });
  if(!scenario)for(const v of w.views??[]){
    const projection=v.camera.view,local=v.graphics?.[n.id]??null;
    const inherited=markerSettings(p,n.id,v,'object');
    levels.push({scope:'window',projection,view:v.id,inherited,local,effective:{...inherited,...local}});
  }
  return levels;
}
export function editMarker(p,id,edit){
  only(edit,['scope','projection','view','style'],'graphics');
  const {scope,projection,view,style}=edit;
  const w=p.workspace??={};
  check(projections.includes(projection),'Use a map or globe projection.');
  check(id==='@scenario'?scope==='scenario':['window','object'].includes(scope),'Use the graphics scope shown by inspect.');
  check(scope==='window'?typeof view==='string':view===undefined,'Only window graphics take a view ID.');
  const v=scope==='window'?w.views?.find(v=>v.id===view):null;
  check(scope!=='window'||v?.camera.view===projection,'Choose an existing view with this projection.');
  const parent=v?(v.graphics??={}):scope==='scenario'?(w.defaults??={}):((w.graphics??={})[id]??={});
  const key=v?id:projection;
  if(style===null){delete parent[key];return;}
  only(style,styles,'marker');
  for(const [k,value] of Object.entries(style)){
    check(k==='color'?typeof value==='string'&&/^#[a-f\d]{6}$/i.test(value):
      k==='size'?Number.isFinite(value)&&value>=1&&value<=48:typeof value==='boolean','Invalid marker '+k+'.');
  }
  parent[key]={...parent[key],...style};
}

const rfSources={
  '@spectrum':['rf-spectrum',normalizeSpectrum,csv('id centerMHz spanMHz rbwKHz seconds rows scale top range units filter sources')],
  '@rfStudy':['rf-study',normalizeRFStudy,csv('id start end step draws seed signalSigma noiseSigma axis levels')],
  '@rfOperations':['rf-operations',normalizeRFOperations,[...Object.keys(operationFields),
    ...csv('ids start end pool gate legConstraints overloadScope axis levels oscillator observationMode')]]
};
const role=n=>n.op==='vehicleBus'?'spacecraft-systems':['engineering','radiation','pnt'].includes(n.domain)?n.domain:null;
const instrumentKeys=[...gimbalKeys,...csv('mountModel obstructions acceleration limitFrame parent target law pointingRules mask maxRangeKm availability command reference halfCone halfHeight frequencyMHz gainDb txPowerW noiseK beamwidthDeg maxLossDb tiltDeg clockDeg rollDeg gimbalDeg rateDegS stepSeconds shape pattern fieldProfile gainProfile horizon site attitude')];
const endpoints=n=>n.point||n.record;
function settingsKeys(n){
  if(Object.hasOwn(rfSources,n.id))return rfSources[n.id][2].filter(k=>k!=='id');
  if(role(n))return n.op==='vehicleBus'?['params','refs']:Object.keys(n.effective).filter(k=>k!=='id');
  if(n.domain==='clock')return Object.keys(clockLibrary()[0]).filter(k=>k!=='id');
  if(n.point)return ['timeZone','environment',...(n.point.geometry?['geometry']:[])];
  if(n.record?.[16])return ['attitude','model',...(n.record[16].kind==='ideal'&&!n.record[16].samples?
    ['propagator','forces','epoch','definition','sequence']:[])];
  if(n.relationship)return csv('from to mask maxRangeKm light extra seconds period');
  if(n.device)return instrumentKeys;
  if(n.chain)return Object.keys(chainDefaults).filter(k=>k!=='mode');
  if(n.hardware){
    const spec=hardware[n.op];
    return [...spec.fields,...spec.menus,...Object.keys(n.hardware),...(spec.modules.length?['electronics']:[])];
  }
  if(n.antenna)return Object.keys(antennaSettings(n));
  if(n.definition)return ['window','assetIds','targetIds','settings','figures'];
  if(n.type==='report')return csv('channels stepSeconds selection view chart');
  if(n.type==='group')return ['members'];
  if(n.type==='grid')return Object.keys(n).filter(k=>!['id','name','type'].includes(k));
  if(n.external)return csv('source revision frame from until unit').concat(n.op==='measurements'?
    ['samples','interpolation','gapSeconds']:n.op==='threshold'?['value','relation','threshold']:['formula','refs']);
  if(n.live?.group)return ['reduction'];
  return [];
}
function components(n){
  return n.op&&!n.owner&&!n.chain&&!n.relationship&&!n.device&&!n.live&&!n.external&&!n.origin&&
    !n.hardware&&!n.antenna&&!role(n)&&!operations[n.op]?.internal?operations[n.op]:null;
}
const restriction=n=>n.specialist?'Live study channel. Refresh or update its source.':
  n.origin?'Published evidence. Bind a new copy or create a derived calculation.':
  n.owner&&!n.domain?'Edit the owning object '+n.owner+'.':'Use the object-specific command or editor.';
function describe(p,g,n){
  const fields={},sections={},model=components(n);
  const generated=n.owner&&!n.domain;
  if(!generated&&!n.origin){
    if(endpoints(n)){
      const local=p.workspace?.constraints?.[n.id]??{};
      const limits=n.record?['maxRangeKm']:['mask','maxRangeKm',...(n.point.geometry?[]:['horizon'])];
      fields.native=nativeParameters(n).map(({key,readOnly,inactive,value,unit,min,max,frame})=>({
        key,readOnly:!!readOnly,reason:inactive,value,unit,min,max,frame}));
      sections.native=fields.native.filter(f=>!f.readOnly).map(f=>f.key);
      fields.limits={local,effective:{...(n.point&&{mask:0}),maxRangeKm:0,...local},units:{mask:'°',maxRangeKm:'km'}};
      sections.limits=limits;
    }
    if(endpoints(n)||n.id==='@scenario'){
      sections.graphics=styles;
      fields.graphics=graphics(p,n);
    }
    const keys=settingsKeys(n);
    if(keys.length)sections.settings=[...new Set(keys)];
    if(n.relationship)fields.settings=accessSpec(p,g,n.id);
    if(n.device)fields.settings=deviceOptions(g,n.id);
    if(n.chain?.mode==='adaptive'){
      sections.hops=['path','leg','profile','gate'];
      fields.hops=n.chain.paths.flatMap((route,path)=>route.legs.map((_,leg)=>{
        const rate=n.id+'-path'+(path+1)+'-hop'+(leg+1)+'-rate';
        return {path,leg,rate,inherited:linkedFields(g.items.get(rate)?.refs)};
      }));
    }
    if(model){
      sections.params=model.params.map(f=>f.key);
      sections.refs=[...new Set([...model.slots.map(s=>s.key),
        ...Object.keys(n.refs).filter(k=>!k.startsWith('parameter-'))])];
      sections.drivers=model.params.filter(f=>canBind(n,f)).map(f=>f.key);
      fields.drivers=sections.drivers.map(key=>({key,unit:paramUnit(n,key,g.unit),
        source:n.refs[paramRef(key)]??null,fixed:n.params[key]}));
    }
  }
  for(const [k,v] of Object.entries(sections))if(!v.length)delete sections[k];
  return {sections,fields};
}
export function propertySheet(p,g,n,objectRevision){
  if(n.id.startsWith('@schedule:'))return {id:n.id,revision:objectRevision,writable:false,sections:{},
    route:'of_schedule',reason:'Manage saved resource schedules through of_schedule.'};
  const {sections,fields}=describe(p,g,n);
  const writable=!!Object.keys(sections).length;
  const revision=revisionKey(objectRevision,JSON.stringify(fields));
  return {action:'editProperties',id:n.id,revision,writable,sections,...fields,
    ...(!writable&&{reason:restriction(n)}),...(n.owner&&{owner:n.owner}),
    ...(role(n)&&{domain:role(n)}),...(Object.hasOwn(rfSources,n.id)&&{domain:rfSources[n.id][0]})};
}

function applySettings(p,g,n,patch,hops,{write,library,configureStudy}){
  const id=n.id,raw=subject(p,id);
  const replace=(kind,spec)=>write(p,{action:'replace',kind,id,spec},library);
  if(Object.hasOwn(rfSources,id)){
    const [model,normalize]=rfSources[id],key=id.slice(1);
    p.workspace[key]=normalize({...n.effective,...patch});
    rfSpecialistPlan(p,g,{id:model,source:id});
    return;
  }
  if(role(n))return configureStudy(p,g,{action:'configureStudy',mode:'update',domain:role(n),source:id,spec:patch});
  if(n.domain==='clock'){
    const bank=p.workspace.pnt;
    p.workspace.pnt=pntWorkspace(p,{...bank,clocks:bank.clocks.map(c=>'@clock:'+c.id===id?{...c,...patch}:c)});
    return;
  }
  if(n.point){
    if('geometry' in patch){
      only(patch.geometry,['vertices','gaps','limits'],'location geometry');
      const geometry=normalizeGeometry({...raw.geometry,...patch.geometry});
      return Object.assign(raw,patch,geoAnchor(geometry),{geometry});
    }
    return Object.assign(raw,patch);
  }
  if(n.record){
    const model=raw[16],spec={...model,...patch,epoch:patch.epoch??raw[2],name:raw[1]};
    if(Object.keys(patch).every(k=>['attitude','model'].includes(k)))return Object.assign(model,patch);
    if('definition' in patch){
      only(patch.definition,Object.keys(model.definition),'orbit definition');
      check(!patch.definition.sourceType||patch.definition.sourceType===model.definition.sourceType,
        'Use replace to change the orbital input type.');
      spec.definition={...model.definition,...patch.definition};
    }
    if(spec.propagator!=='advanced'){
      check(!('forces' in patch),'Choose advanced propagation before editing force settings.');
      delete spec.forces;
    }else if('forces' in patch){
      check(plain(patch.forces)&&Object.keys(patch.forces).length,'Enter force model settings.');
      spec.forces={...model.forces,...patch.forces};
    }
    delete spec.provider;
    return replace('vehicle',spec);
  }
  if(n.relationship){
    const {from,to,mask,maxRangeKm,light,extra,seconds,period}=accessSpec(p,g,id);
    return replace('access',{name:n.name,from,to,mask,maxRangeKm,light,extra,seconds,period,...patch});
  }
  if(n.device){
    const {id:unused,...device}=deviceOptions(g,id);
    return replace('device',{...device,...patch});
  }
  if(n.chain){
    const chain=structuredClone(raw.chain);
    if(hops!==undefined){
      check(Array.isArray(hops)&&hops.length,'Supply one or more RF hop patches.');
      const seen=new Set();
      for(const hop of hops){
        only(hop,['path','leg','profile','gate'],'RF hop');
        const {path,leg,profile}=hop;
        check(Number.isSafeInteger(path)&&Number.isSafeInteger(leg)&&path>=0&&leg>=0,
          'Choose zero-based path and leg numbers from inspect.');
        const target=chain.paths[path]?.legs[leg],key=path+'/'+leg;
        check(target&&!seen.has(key),'Select a distinct existing RF hop.');
        seen.add(key);
        check('profile' in hop||'gate' in hop,'Supply a gate or profile patch for each hop.');
        if('gate' in hop)target.gate=hop.gate??'';
        if('profile' in hop){
          const rate=g.items.get(id+'-path'+(path+1)+'-hop'+(leg+1)+'-rate');
          const linked=linkedFields(rate.refs);
          only(profile,Object.keys(target.profile),'RF profile');
          for(const k of Object.keys(profile))check(!linked.includes(k),'Edit the linked equipment for '+k+'.');
          Object.assign(target.profile,profile);
        }
      }
    }
    return replace('chain',{name:n.name,...chain,...patch});
  }
  if(n.hardware){
    const {parent,device,mount}=n.refs;
    const sources=sourceKeys.map(k=>n.refs[k]).filter(Boolean);
    return replace('rfEquipment',{name:n.name,op:n.op,parent,device,mount,sources,profile:{...n.hardware,...n.params,...patch}});
  }
  if(n.antenna)return replace('rfAntenna',{name:n.name,parent:n.refs.parent,antenna:{...antennaSettings(n),...patch}});
  if(n.external){
    const {id:unused,...provider}=describeProvider(n);
    return replace('provider',{...provider,...patch});
  }
  if(n.live?.group){raw.live.reduction=patch.reduction;return;}
  if(n.definition){
    const {id:unused,...spec}=raw;
    if('settings' in patch){
      check(plain(patch.settings),'Supply coverage settings.');
      patch={...patch,settings:{...spec.settings,...patch.settings}};
    }
    return replace('coverage',{...spec,...patch});
  }
  if(['report','grid','group'].includes(n.type))return Object.assign(raw,patch);
  throw Error('This object has no editable settings.');
}
function applyComponent(p,g,n,{drivers={},params={},refs={}}){
  const raw=subject(p,n.id),model=components(n);
  for(const [key,value] of Object.entries(refs)){
    check(typeof value==='string'&&g.objects.has(value),'Select an existing object for '+key+'.');
    raw.refs[key]=value;
  }
  for(const [key,value] of Object.entries(drivers)){
    const ref=paramRef(key);
    if(value===null){delete raw.refs[ref];continue;}
    const unit=paramUnit(raw,key,g.unit);
    check(g.objects.get(value)?.type==='scalar'&&!g.walk(value).has(n.id),'Select an independent scalar for '+key+'.');
    check(!unit||g.unit(value)===unit,'Use a driver in '+unit+' for '+key+' or convert its units first.');
    raw.refs[ref]=value;
  }
  for(const [key,value] of Object.entries(params)){
    const field=model.params.find(f=>f.key===key);
    check(!raw.refs[paramRef(key)],'The '+key+' input is linked. Clear its driver with null before assigning a fixed value.');
    check(field.type==='number'?Number.isFinite(value)&&value>=(field.min??-Infinity)&&value<=(field.max??Infinity):
      field.options?Object.hasOwn(field.options,value):typeof value==='string','Invalid '+key+'. Inspect the field type, choices and bounds.');
    raw.params[key]=value;
  }
}
function applyLimits(p,n,patch){
  const values={...p.workspace?.constraints?.[n.id],...patch};
  if(values.horizon===null)delete values.horizon;
  if('mask' in values)check(Number.isFinite(values.mask)&&values.mask>=0&&values.mask<90,'Mask must be between 0 and 90 degrees, excluding 90.');
  if('maxRangeKm' in values)check(Number.isFinite(values.maxRangeKm)&&values.maxRangeKm>=0,'Use a nonnegative range limit in km.');
  if(patch.horizon)only(patch.horizon,['profile','site','builtUTC','liftDeg'],'horizon');
  return setEndpointLimits(p,n.id,values);
}
export function applyPropertyPatch(p,g,index,c,services){
  only(c,['action','id','expectedRevision','patch'],'command');
  const {id,patch}=c,n=index.items.get(id);
  check(n,'Missing object '+id+'.');
  const sheet=propertySheet(p,g,n,index.revision(id));
  check(sheet.writable,sheet.reason);
  check(c.expectedRevision===undefined||c.expectedRevision===sheet.revision,'Properties changed. Inspect '+id+' again before editing it.');
  safe(patch);
  only(patch,Object.keys(sheet.sections),'property section');
  for(const [key,values] of Object.entries(patch)){
    if(key!=='graphics'&&key!=='hops')only(values,sheet.sections[key],key);
  }
  if(patch.native){
    check(!patch.settings,'Use separate commands for native numeric fields and settings in the same transaction.');
    services.setInputs(p,n,patch.native,services.library);
  }
  if(patch.settings||patch.hops)applySettings(p,g,n,patch.settings??{},patch.hops,services);
  if(patch.params||patch.refs||patch.drivers)applyComponent(p,g,n,patch);
  if(patch.limits)applyLimits(p,n,patch.limits);
  if(patch.graphics){
    check(Array.isArray(patch.graphics)&&patch.graphics.length,'Choose a graphics override or reset.');
    for(const edit of patch.graphics)editMarker(p,id,edit);
  }
  return {action:'editProperties',id,previousRevision:sheet.revision,sections:Object.keys(patch)};
}
