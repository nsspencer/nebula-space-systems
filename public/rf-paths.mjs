// The names satellite/station in rate.refs predate general RF links.
// They retain their wire order (transmitter then receiver), in either direction.
import {gimbalKeys} from './gimbal.mjs';
import {normalizeLink} from './studio-link-budget.mjs';
import {normalizeAntenna,modelFields} from './rf-antenna.mjs';
import {withEquipment,incidents} from './rf-equipment.mjs';
export {makeAntenna,antennaParameters} from './rf-equipment.mjs';
export function appliesToAntenna(node,key){
  if(gimbalKeys.includes(key))return node.antenna.mountModel==='joints';
  return ['frequencyMHz','tiltDeg','mountAzDeg','mountOffDeg','rollDeg',...modelFields[node.antenna.model]].includes(key);
}
export function antennaSettings(node){
  if(node?.op!=='rfAntenna'||!node.antenna)throw Error('Choose an RF antenna object.');
  return normalizeAntenna({...node.antenna,...node.params});
}
export function linkContext(from,to){
  if(!from||!to||from.id===to.id||!(from.record||to.record)||!(from.record||from.point)||!(to.record||to.point))
    throw Error('Choose two distinct radio endpoints including at least one spacecraft.');
  const uplink=!!from.point;
  const craft=uplink?to:from;
  return {record:craft.record,station:from.point??to.point??null,peer:from.record?to.record:undefined,uplink,
    ...(craft.orbit?{orbit:craft.orbit}:{})};
}
export function resolvedProfile(source,lookup,params=source.params){
  const profile={...source.downlink,...params};
  for(const [key,end] of [['txAntenna','satellite'],['rxAntenna','station']]){
    const ref=source.refs[key];
    if(!ref){
      if(profile[key+'Id'])throw Error('Select the linked RF antenna again.');
      continue;
    }
    const ant=lookup(ref);
    if(ant?.refs?.parent!==source.refs[end])throw Error('Choose an antenna mounted on the selected '+(end==='satellite'?'transmitter':'receiver')+'.');
    profile[key+'Id']=ref;
    profile[key]=antennaSettings(ant);
  }
  return normalizeLink(withEquipment(profile,source.refs,lookup));
}
// The Workbench supplies a site-specific lookup, while the spectrum and
// operations workers use a fully serializable snapshot of the same scene.
export function radioContext(source,get,profile,resolveId,depth=0){
  if(depth>5)throw Error('Check the sequence of RF relay hops.');
  const {satellite:from,station:to,rfChannel,rfEnvironment,upstream}=source.refs;
  const ctx=linkContext(get(from),get(to));
  if(rfChannel)ctx.receiverId=get(rfChannel).refs.device;
  if(rfEnvironment)ctx.interferers=incidents(source.refs,profile,get,linkContext,resolveId);
  if(upstream&&profile.electronics?.relay?.mode&&profile.electronics.relay.mode!=='none'){
    const prev=get(upstream);
    const earlier=resolvedProfile(prev,get);
    ctx.upstream={...radioContext(prev,get,earlier,resolveId,depth+1),profile:earlier};
  }
  return ctx;
}
export function rfPaths(project){
  const lookup=new Map((project.lab?.nodes??[]).map(n=>[n.id,n]));
  for(const record of project.records??[])lookup.set('sat:'+record[0],{id:'sat:'+record[0],record,name:record[1]});
  for(const [i,point] of (project.targets??[]).entries()){
    const id='point:'+(point.id??'target-'+i);
    lookup.set(id,{id,point,name:point.label});
  }
  const paths=[];
  for(const node of lookup.values())if(node.op==='downlinkRate'&&lookup.get(node.owner)?.chain?.mode==='adaptive'){
    const {satellite:from,station:to}=node.refs;
    const owner=lookup.get(node.owner),a=lookup.get(from),b=lookup.get(to);
    const get=id=>lookup.get(id),profile=resolvedProfile(node,get);
    const context=radioContext(node,get,profile,signalId=>project.lab.nodes.find(n=>n.op==='downlinkRate'&&
      n.refs.station===to&&n.refs.rfSignal===signalId)?.id);
    const index=owner.chain.paths.findIndex((_,i)=>node.id.startsWith(owner.id+'-path'+(i+1)+'-hop'));
    const route=index>=0?owner.id+'-path'+(index+1):null;
    const name=(owner?.name??node.name)+(index>=0&&owner.chain.paths.length>1?' · '+(index+1):'')+' · '+a.name+' → '+b.name;
    paths.push({id:node.id,name,from,to,owner:node.owner,route,...context,profile});
  }
  return paths;
}
export function pathFor(project,id){
  return rfPaths(project).find(p=>p.id===id||p.owner===id||p.route===id);
}
