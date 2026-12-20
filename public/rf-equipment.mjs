// RF hardware is part of the Workbench graph. Profiles retain their standalone
// fallback so that detached links and old packages have no implicit coupling.
import {normalizeLink,radioObservables} from './studio-link-budget.mjs';
import {normalizeAntenna,antennaFields} from './rf-antenna.mjs';

export const antennaParameters=Object.keys(antennaFields).filter(k=>!['spanDb','scaleKm'].includes(k));
export function makeAntenna(id,{parent,name,antenna}){
  const settings=normalizeAntenna(antenna);
  const params=Object.fromEntries(antennaParameters.filter(k=>Object.hasOwn(settings,k)).map(k=>[k,settings[k]]));
  return {id,name:name.trim(),type:'scalar',op:'rfAntenna',refs:{parent},params,antenna:settings};
}
export function clearLinkedMounts(profile,refs){
  for(const [part,key] of [['rfSignal','txAntenna'],['rfChannel','rxAntenna']]){
    if(!refs[part])continue;
    delete profile[key];delete profile[key+'Id'];delete refs[key];
  }
}

const part=(label,axis,unit,fields,menus='',modules=[],parent=null)=>({
  label,axis,unit,fields:fields.split(' '),menus:menus?menus.split(' '):[],modules,parent
});
export const hardware={
  rfTransmitter:part('RF transmitter','txPowerW','W','txPowerW txLossDb txGainDb txSatDbw txGainDbi txTilt txOffset txRoll','transmitter txPol txLaw'),
  rfSignal:part('Emitted signal','frequencyMHz','MHz','frequencyMHz signalWidthMHz symbolsMbaud rolloff','waveform',['source'],'rfTransmitter'),
  rfFrontEnd:part('RF front end','noiseFigureDb','dB','noiseFigureDb noiseK feederK rxLossDb gainDb rxGainDbi rxTilt rxOffset rxRoll','noiseModel rxPol rxLaw',['receiver']),
  rfReceiver:part('RF receiver','sensitivityDbw','dBW','sensitivityDbw overloadDbw','',[],'rfFrontEnd'),
  rfChannel:part('Receiver channel','rxMHz','MHz','rxMHz bandwidthMHz minSnrDb implementationDb','',['filter','quality'],'rfReceiver'),
  rfEnvironment:part('RF environment','interferenceDbw','dBW','interferenceDbw rainRate rainHeightKm zenithDb','')
};
export const assignmentKeys=['rfSignal','rfChannel','rfEnvironment'];
export const sourceKeys=Array.from({length:32},(_,i)=>'source'+i);
export const hardwareParts={rfSignal:['rfSignal','rfTransmitter'],rfChannel:['rfChannel','rfReceiver','rfFrontEnd'],rfEnvironment:['rfEnvironment']};
export function linkedFields(refs){
  return assignmentKeys.filter(key=>refs?.[key]).flatMap(key=>hardwareParts[key])
    .flatMap(op=>[...hardware[op].fields,...hardware[op].menus]);
}
export function inputOwner(rate,field,objects){
  for(const key of assignmentKeys){
    let id=rate.refs[key];
    for(const op of hardwareParts[key]){
      if(!id)break;
      const n=objects.get(id);
      if(hardware[op].fields.includes(field))return n;
      id=n.refs.device;
    }
  }
  return rate;
}
const ensure=(v,m)=>{if(!v)throw Error(m);};
export function deviceAt(id,op,get,parent){
  const n=get(id);
  ensure(n?.op===op,'Select a valid '+hardware[op].label+'.');
  if(parent)ensure(n.refs.parent===parent,n.name+' is mounted on a different endpoint.');
  return n;
}
export function hardwareNode(id,name,op,refs,raw){
  const spec=hardware[op],p=normalizeLink(raw),data={};
  for(const k of spec.menus)data[k]=p[k];
  if(op==='rfTransmitter')data.txPattern=p.txPattern;
  if(op==='rfFrontEnd')data.rxPattern=p.rxPattern;
  if(op==='rfSignal'){
    data.start=p.start;data.end=p.end;data.service=p.service;
  }
  if(op==='rfEnvironment'){
    for(const key of ['atmosphere','environment','rfEnvironment'])if(p[key]!=null)data[key]=p[key];
  }
  for(const key of spec.modules)if(p.electronics?.[key]) (data.electronics??={})[key]=p.electronics[key];
  const params=Object.fromEntries(spec.fields.map(k=>[k,p[k]]));
  return {id,name:name.trim(),op,type:'scalar',refs:{...refs},params,hardware:data};
}
export function validateHardware(node,get){
  const {refs,op}=node,spec=hardware[op];
  const data=node.hardware??{};
  if(op==='rfEnvironment'){
    const sources=Object.values(refs);
    ensure(new Set(sources).size===sources.length,'Choose each emitted signal only once.');
    for(const id of sources)deviceAt(id,'rfSignal',get);
  }else{
    const parent=get(refs.parent);
    ensure(parent&&(parent.record||parent.point),'Choose a platform for '+node.name+'.');
    if(spec.parent)deviceAt(refs.device,spec.parent,get,refs.parent);
    if(refs.mount){
      const mount=get(refs.mount);
      ensure(mount?.op==='rfAntenna'&&mount.refs.parent===refs.parent,'Use an RF antenna on the same platform.');
    }
  }
  normalizeLink({...data,...node.params});
}
function overlay(p,n,get){
  const spec=hardware[n.op],data=n.hardware??{};
  for(const key of spec.fields)p[key]=n.params[key];
  for(const key of spec.menus)p[key]=data[key];
  if(n.op==='rfSignal'){
    p.emissionMode=data.service;
    for(const key of ['start','end'])p[key]=data[key]??null;
  }
  if(n.op==='rfEnvironment')for(const key of ['atmosphere','environment','rfEnvironment'])p[key]=data[key];
  if(n.op==='rfTransmitter'||n.op==='rfFrontEnd'){
    const side=n.op==='rfTransmitter'?'tx':'rx';
    p[side+'Pattern']=data[side+'Pattern']??[];
    delete p[side+'Antenna'];delete p[side+'AntennaId'];
  }
  for(const key of spec.modules){
    if(data.electronics?.[key])p.electronics={...p.electronics,[key]:data.electronics[key]};
    else if(p.electronics){p.electronics={...p.electronics};delete p.electronics[key];}
  }
  if(n.refs.mount){
    const k=n.op==='rfTransmitter'?'txAntenna':'rxAntenna',ant=get(n.refs.mount);
    p[k+'Id']=ant.id;p[k]=normalizeAntenna({...ant.antenna,...ant.params});
  }
}
export function withEquipment(profile,refs,get){
  const p={...profile};
  for(const key of assignmentKeys){
    const id=refs[key];
    if(!id){
      ensure(!p[key+'Id'],'Reattach the '+hardware[key].label+' to this link.');
      continue;
    }
    p[key+'Id']=id;
    let current=id;
    for(const op of hardwareParts[key]){
      const n=deviceAt(current,op,get,key==='rfEnvironment'?null:key==='rfSignal'?refs.satellite:refs.station);
      overlay(p,n,get);
      current=n.refs.device;
    }
  }
  return p;
}
export function selectedRefs(p){
  return Object.fromEntries(assignmentKeys.filter(k=>p[k+'Id']).map(k=>[k,p[k+'Id']]));
}
export function shareEquipment(project,paths,{name,interference=true,makeId}){
  ensure(paths.length>=1&&paths.length<=sourceKeys.length,'Select 1 to 32 paths.');
  const primary=paths[0];
  ensure(paths.every(p=>p.to===primary.to),'Select paths ending at one receiver platform.');
  ensure(paths.every(p=>!Object.keys(selectedRefs(p.profile)).length),'Detach linked equipment before regrouping these paths.');
  ensure(name.trim().length&&name.length<=48,'Enter a system name up to 48 characters.');
  const lab=structuredClone(project.lab),lookup=new Map(lab.nodes.map(n=>[n.id,n]));
  const add=(label,op,refs,p)=>{
    const id=makeId();
    lab.nodes.push(hardwareNode(id,label.slice(0,100),op,refs,p));
    return id;
  };
  const parent=(id,profile,key,label)=>{
    let mount=profile[key+'Id'];
    if(!mount&&profile[key]){
      mount=makeId();
      lab.nodes.push(makeAntenna(mount,{parent:id,name:(label+' · Antenna').slice(0,100),antenna:profile[key]}));
    }
    return mount?{parent:id,mount}:{parent:id};
  };
  const main=primary.profile;
  const front=add(name+' · Front end','rfFrontEnd',parent(primary.to,main,'rxAntenna',name),main);
  const rx=add(name+' · Receiver','rfReceiver',{parent:primary.to,device:front},main);
  const signals=paths.map((path,i)=>{
    const p=path.profile;
    const prefix=(path.station&&path.uplink?path.station.label:lookup.get(path.owner).name).slice(0,40);
    const label=name+' · '+prefix+' '+(i+1);
    const tx=add(label+' TX','rfTransmitter',parent(path.from,p,'txAntenna',label),p);
    const signal=add(label+' signal','rfSignal',{parent:path.from,device:tx},p);
    const channel=add(label+' channel','rfChannel',{parent:path.to,device:rx},p);
    return {signal,channel};
  });
  const env=interference?add(name+' · Environment','rfEnvironment',
    Object.fromEntries(signals.map(({signal},i)=>[sourceKeys[i],signal])),main):null;
  for(const [i,path] of paths.entries()){
    const source=lookup.get(path.id),chain=lookup.get(path.owner).chain;
    const hit=path.id.match(/-path(\d+)-hop(\d+)-rate$/);
    const leg=chain.paths[Number(hit[1])-1].legs[Number(hit[2])-1];
    const refs={rfSignal:signals[i].signal,rfChannel:signals[i].channel};
    if(env)refs.rfEnvironment=env;
    Object.assign(source.refs,refs);
    clearLinkedMounts(source.downlink,source.refs);
    clearLinkedMounts(leg.profile,source.refs);
    for(const [key,id] of Object.entries(refs)){
      source.downlink[key+'Id']=id;
      leg.profile[key+'Id']=id;
    }
    // Archived links may predate a new report quantity. Add only missing
    // fields, preserving all existing IDs, report styles and constraints.
    for(const [quantity,[label]] of Object.entries(radioObservables)){
      const id=source.id.slice(0,-4)+quantity;
      if(!lookup.has(id))lab.nodes.push({id,type:'scalar',op:'downlinkValue',name:(lookup.get(path.owner).name.slice(0,48)+' · '+label).slice(0,100),
        refs:{rate:source.id},params:{},quantity,owner:path.owner});
    }
  }
  return {lab,id:rx};
}
// Use the receiving hardware and the physical environment of this channel,
// never the filter or receiving gain of an unrelated transmitter's saved link.
export function incidents(refs,profile,get,contextFor,resolveId){
  if(!refs.rfEnvironment)return [];
  const env=deviceAt(refs.rfEnvironment,'rfEnvironment',get);
  const result=[];
  for(const signalId of Object.values(env.refs)){
    if(signalId===refs.rfSignal)continue;
    const signal=deviceAt(signalId,'rfSignal',get),from=signal.refs.parent;
    if(from===refs.station)continue;
    const a=get(from),b=get(refs.station);
    if(!a.record&&!b.record)continue;
    const transmitter=deviceAt(signal.refs.device,'rfTransmitter',get,from);
    const q={...profile,rfSignalId:signalId,service:signal.hardware.service??profile.service,
      signals:[],txPattern:[],txAntenna:undefined,txAntennaId:undefined,clock:'receive'};
    overlay(q,transmitter,get);overlay(q,signal,get);
    result.push({...contextFor(a,b),id:resolveId?.(signalId)??'incident:'+signalId,
      signalId,name:signal.name,profile:normalizeLink(q)});
  }
  return result;
}
