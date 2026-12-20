// Apply the same normalized definitions used by Studio. All writes are made on
// the detached project in applyActions and pass the complete graph validator.
import {newEngineering,checkEngineering} from './engineering-mission.mjs';
import {newStudy,clockLibrary,pntWorkspace,ready,interval} from './pnt-settings.mjs';
import {installationNode} from './rf-installation.mjs';
import {systemsParameters,systemsFields,normalizeVehicleSystems} from './vehicle-systems-model.mjs';
import {defaults as doseDefaults,normalizeRadiation,radiationInterval,shieldPlan,spectrum,solarFluence} from './radiation-settings.mjs';
import {makeNode} from './studio-script.mjs';

const plain=v=>v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const check=(ok,message)=>{if(!ok)throw Error(message)};
const keys=(o,allowed,label)=>{
  check(plain(o),'Supply an object for '+label+'.');
  for(const k of Object.keys(o))check(allowed.includes(k),'Unknown '+label+' property '+k+'.');
};
const ids={
  'spacecraft-systems':'^(?!(?:point|sat|coverage|output):)(?!(?:__proto__|constructor|prototype)$)[\\w-][\\w:.-]{0,120}$',
  engineering:'^@engineering$',pnt:'^@pnt:[A-Za-z0-9_-]{1,90}$',radiation:'^@radiation:[0-9]{1,10}$'
};
// Only plain records merge. Lists are ordered definitions and replace in full.
function overlay(base,patch){
  if(!plain(patch)||!plain(base))return patch;
  const result={...base};
  for(const [k,v] of Object.entries(patch))result[k]=overlay(base[k],v);
  return result;
}
function modeCheck(mode,prior,source){
  if(mode==='create')check(!prior,'Study '+source+' already exists. Choose update or replace explicitly.');
  else check(prior,'Study '+source+' does not exist yet. Choose create.');
}
const extraRadiation=['binding','electronReference','protonReference','spectrumReferenceSource','toleranceKm'];
const extraEngineering=['installationId','appliedDose'];
const extraPnt=['installationId','missingPeer','clocks'];
function record(p,key){
  check(typeof key==='string'&&p.records.some(r=>r[0]===key),'Unknown spacecraft '+key+'. Use the bare record ID.');
}
function applyDose(p,workspace,source,mode,spec){
  const key=source.slice('@radiation:'.length);
  record(p,key);
  const prior=workspace.radiation?.[key];
  modeCheck(mode,prior,source);
  keys(spec,[...Object.keys(doseDefaults),...extraRadiation],'radiation');
  const data=normalizeRadiation(mode==='update'?overlay(prior,spec):spec);
  for(const other of data.compare){
    check(other!==key,'Choose a different comparison spacecraft.');record(p,other);
  }
  if(data.model==='import'){
    check(!data.compare.length,'External fluence is bound to one mission.');
    check(data.source.trim(),'Identify the external model, version and statistic.');
    if(data.electron.trim())spectrum(data.electron,'Electron');
    if(data.proton.trim())spectrum(data.proton,'Proton');
    check(data.electron.trim()||data.proton.trim(),'Supply electron or proton mission fluence.');
  }
  shieldPlan(data);radiationInterval(p,data);solarFluence(data);
  workspace.radiation={...workspace.radiation,[key]:data};
  return 'sat:'+key;
}
function applyNavigation(p,g,workspace,source,mode,spec){
  const k=source.slice(5),bank=workspace.pnt??{version:1,studies:[],clocks:clockLibrary()};
  const prior=bank.studies.find(s=>s.id===k);
  modeCheck(mode,prior,source);
  const receiver=spec.receiver??(mode==='update'?prior.receiver:undefined);
  const owner=g.items.get(receiver);
  check(owner?.record||owner?.point,'Choose a receiver by spacecraft or location ID.');
  const initial=newStudy(p,receiver,k);
  keys(spec,[...Object.keys(initial),...extraPnt],'PNT');
  for(const key of ['gnss','limits'])if(Object.hasOwn(spec,key))keys(spec[key],Object.keys(initial[key]),'PNT '+key);
  const {clocks=[],...patch}=spec;
  check(Array.isArray(clocks),'Supply a list of clock profiles.');
  const profiles=new Map(bank.clocks.map(c=>[c.id,c])),edited=new Set();
  for(const c of clocks){
    check(c?.id&&!edited.has(c.id),'Choose a unique clock profile ID.');
    keys(c,Object.keys(clockLibrary()[0]),'clock');
    profiles.set(c.id,overlay(profiles.get(c.id),c));edited.add(c.id);
  }
  const next=overlay(mode==='update'?prior:initial,patch);
  check(next.id===k,'PNT study id must match '+source+'.');
  const normalized=pntWorkspace(p,{version:1,active:k,clocks:[...profiles.values()],
    studies:[...bank.studies.filter(s=>s.id!==k),next]});
  const saved=normalized.studies.find(row=>row.id===k);
  check(saved&&saved.guide===next.guide&&saved.peer===next.peer,'Check the PNT receiver, guide and peer IDs.');
  check(saved.transmitters.length===next.transmitters.length,'Choose distinct valid transmitters excluding the receiver.');
  if(saved.installationId)installationNode(p,saved.installationId,saved.receiver);
  ready(saved);interval(p,saved);
  workspace.pnt=normalized;
  return receiver;
}
function applyMission(p,workspace,source,mode,spec){
  const prior=workspace.engineering;
  modeCheck(mode,prior,source);
  const spacecraft=spec.spacecraft??(mode==='update'?prior.spacecraft:undefined);
  record(p,spacecraft);
  const initial=newEngineering(p,spacecraft);
  keys(spec,[...Object.keys(initial),...extraEngineering],'mission');
  if(spec.operations){
    keys(spec.operations,Object.keys({...initial.operations,...prior?.operations}),'mission operations');
    if(spec.operations.timing)keys(spec.operations.timing,[...Object.keys(initial.operations.timing),'recoveryPct'],'mission timing');
  }
  const data=overlay(mode==='update'?prior:initial,spec);
  checkEngineering(p,data);
  workspace.engineering=data;
  return 'sat:'+spacecraft;
}
function applyBus(p,g,source,mode,spec){
  const prior=g.items.get(source);
  modeCheck(mode,prior,source);
  check(!prior||prior.op==='vehicleBus','This ID belongs to another object kind.');
  keys(spec,['name','refs','params'],'systems model');
  if(Object.hasOwn(spec,'params'))keys(spec.params,systemsFields.map(f=>f.key),'systems parameter');
  if(Object.hasOwn(spec,'refs'))keys(spec.refs,['satellite','payloadGate','payloadSource'],'systems connection');
  const {name,refs,params}=overlay(mode==='update'?prior:{},spec);
  check(typeof name==='string'&&name.trim(),'Name the spacecraft systems model.');
  check(g.items.get(refs?.satellite)?.record,'Select the systems parent spacecraft by graph ID.');
  for(const key of ['payloadGate','payloadSource'])if(refs[key]===null)delete refs[key];
  check(plain(params??{}),'Supply numeric or enumerated systems parameters.');
  const values=systemsParameters(params??{});
  normalizeVehicleSystems(p,values);
  const node=makeNode(source,'vehicleBus',{name,refs,params:values});
  const i=p.lab.nodes.findIndex(n=>n.id===source);
  if(i<0)p.lab.nodes.push(node);
  else p.lab.nodes[i]=node;
  return source;
}
export function configureStudy(p,g,command){
  keys(command,['action','mode','domain','source','spec'],'configuration command');
  const {domain,source,spec,mode='create'}=command;
  check(Object.hasOwn(ids,domain)&&typeof source==='string'&&new RegExp(ids[domain]).test(source),
    'Use the source ID shown for this domain in the studyConfig catalog.');
  check(['create','update','replace'].includes(mode),'Choose create, update or replace.');
  check(plain(spec)&&Object.keys(spec).length,'Supply study settings under spec.');
  const workspace=p.workspace??={};
  const selected=domain==='radiation'?applyDose(p,workspace,source,mode,spec):
    domain==='pnt'?applyNavigation(p,g,workspace,source,mode,spec):
    domain==='engineering'?applyMission(p,workspace,source,mode,spec):applyBus(p,g,source,mode,spec);
  return {selected,response:{action:'configureStudy',mode,source,domain,request:{id:domain,source}}};
}

function shape(value){
  if(value==null)return {};
  if(Array.isArray(value))return {type:'array',...(value.length&&{items:shape(value[0])})};
  if(plain(value))return {type:'object',properties:Object.fromEntries(Object.entries(value).map(([k,v])=>[k,shape(v)]))};
  return {type:typeof value};
}
function makeRow(domain,source,spec,defaults,description,setup,extra=[]){
  const object=shape(defaults);
  for(const key of extra)object.properties[key]??={};
  object.additionalProperties=false;
  const inputSchema={type:'object',additionalProperties:false,required:['action','domain','source','spec'],properties:{
    action:{const:'configureStudy'},domain:{const:domain},source:{type:'string',pattern:ids[domain]},
    mode:{type:'string',enum:['create','update','replace'],default:'create'},spec:object
  }};
  return {domain,description,setup,example:{action:'configureStudy',domain,source,spec},request:{id:domain,source},inputSchema,defaults};
}
export function studyConfigCatalog(){
  const epoch=1797292800000,scenario={start:epoch,end:epoch+3600000,epoch},key='3000000701',sat='sat:'+key;
  const setup=[{action:'insert',kind:'vehicle',id:sat,spec:{kind:'ideal',name:'Observer',epoch,perigeeKm:475,inclination:52}}];
  const bus=makeRow('spacecraft-systems','bus',{name:'Observer bus',refs:{satellite:sat},params:{baseW:35,sampleS:30}},
    {name:'',refs:{satellite:sat},params:systemsParameters()},
    'Define a spacecraft bus. Set refs.payloadGate or refs.payloadSource to a Workbench ID. Null removes that optional connection.',setup);
  const {params,refs}=bus.inputSchema.properties.spec.properties;
  refs.properties.payloadGate=refs.properties.payloadSource={type:['string','null']};
  for(const f of systemsFields)Object.assign(params.properties[f.key],{description:f.label},
    f.type==='number'?{minimum:f.min,maximum:f.max}:{enum:Object.keys(f.options)});
  const clock={...newStudy(scenario,sat,'main'),clocks:clockLibrary()};
  return [bus,
    makeRow('pnt','@pnt:main',{receiver:sat,name:'Navigation',stepS:30,seed:12},clock,
      'Configure a receiver study. Clocks match by profile ID and can affect other receivers. Ground and orbital defaults differ.',setup,extraPnt),
    makeRow('radiation','@radiation:'+key,{model:'worst',depth:2.54,step:60},doseDefaults,
      'Study a saved spacecraft. Depth uses mm of aluminum and time uses seconds. Supply comparison records by bare ID.',setup,extraRadiation),
    makeRow('engineering','@engineering',{spacecraft:key,setup:{hardware:'reference'},operations:{timing:{durationS:600}}},
      newEngineering(scenario,key),'Create an integrated mission on a spacecraft. Select reference hardware explicitly or supply a validated custom model. The source is scenario-wide.',setup,extraEngineering)
  ].map(row=>structuredClone({...row,scenario}));
}
