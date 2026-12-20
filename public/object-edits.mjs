// Shared by Studio and the command processor. Work only on detached snapshots.
// Ownership and data dependencies differ: a camera belongs to its platform,
// but a target, a link to a second platform or a report can be shared.
import {remapChain} from './chain-model.mjs';
import {markerInputs} from './workspace-view.mjs';
import {revisionKey} from './run-manifest.mjs';

const collections=['nodes','reports','groups','grids'];
const prefixFor=n=>n.record?'sat:':n.point?'point:':n.definition?'coverage:':
  n.figure?'figure:'+n.coverageId+':':n.output?'output:':
  n.id.startsWith('@')?n.id.split(':')[0]+':':'';
const check=(ok,message)=>{if(!ok)throw Error(message)};
const special=w=>({
  '@view:':w?.views,'@analysis:':w?.explorations,'@clock:':w?.pnt?.clocks,
  '@pnt:':w?.pnt?.studies,'@template:':w?.objectTemplates?.templates
});
const maxName=n=>n.figure?60:n.definition?72:n.point||n.record?80:n.id.startsWith('@')?60:100;
const copyName=n=>n.name.slice(0,maxName(n)-5)+' copy';

// Raw objects carry authored values. Reading through a calculated graph
// here could accidentally persist an inherited mask or a unit conversion.
export function subject(p,id){
  if(!id||id==='@scenario')return p;
  if(id.startsWith('sat:'))return p.records.find(r=>'sat:'+r[0]===id);
  if(id.startsWith('point:'))return p.targets.find((t,i)=>'point:'+(t.id??'target-'+i)===id);
  if(id.startsWith('coverage:'))return p.coverageDefinitions?.find(d=>'coverage:'+d.id===id);
  if(id.startsWith('figure:')){
    const [,parent,child]=id.split(':');
    const figure=p.coverageDefinitions?.find(d=>d.id===parent)?.figures.find(f=>f.id===child);
    if(figure)return figure;
  }
  if(id.startsWith('output:'))return p.workspace?.outputs?.find(o=>'output:'+o.id===id);
  if(id.startsWith('@')){
    const prefix=id.split(':')[0]+':';
    return special(p.workspace)[prefix]?.find(s=>prefix+s.id===id);
  }
  for(const key of collections){
    const node=p.lab?.[key]?.find(n=>n.id===id);
    if(node)return node;
  }
}

function label(value){
  check(typeof value==='string'&&value.trim()&&!/[\x00-\x1f]/.test(value),'Supply a nonempty display name without control characters.');
  return value.trim();
}
function retitle(child,before,after,parent){
  // Chain, device and access factories reserve different label widths.
  const width=parent.chain?41:parent.device?64:65;
  const prefix=before.slice(0,width);
  if(child.name.startsWith(prefix+' · ')){
    const suffix=child.name.slice(prefix.length);
    child.name=after.slice(0,Math.min(width,100-suffix.length))+suffix;
  }
}

export function renameObject(p,id,value){
  const target=subject(p,id);
  check(target,'Choose a named object. Central bodies and derived study labels are read-only.');
  const key=id?.startsWith('sat:')?1:id?.startsWith('point:')?'label':'name';
  const before=target[key],name=label(value);
  target[key]=name;
  // Update automatically named quantities without changing custom labels.
  if(target.device||target.chain||target.relationship)
    for(const node of p.lab.nodes)if(node.owner===id)retitle(node,before,name,target);
  return {action:'rename',id:id||'@scenario',before,name};
}

function localId(n,id){
  const prefix=prefixFor(n);
  check(typeof id==='string'&&id.startsWith(prefix)&&id.length>prefix.length,
    'Specify an unused newId'+(prefix?' starting with '+prefix:'')+'.');
  const bare=id.slice(prefix.length);
  check((n.record?/^3\d{9}$/:prefix?/^[\w-]{1,96}$/:/^[\w-][\w:.-]{0,120}$/).test(bare)&&
    !['__proto__','constructor','prototype'].includes(bare),'Invalid newId for '+n.id+'.'+
      (n.record?' Use sat:3 followed by nine digits.':' Choose a short unique ID without spaces.'));
  return bare;
}

function remapKeys(value,keys,ref){
  for(const k of keys)if(value?.[k])value[k]=ref(value[k]);
}
function rebindNode(node,ref){
  if(node.owner)node.owner=ref(node.owner);
  remapKeys(node.refs,Object.keys(node.refs??{}),ref);
  remapKeys(node,['limitOwner'],ref);
  remapKeys(node.device,['parent','target','availability','command','reference','history'],ref);
  if(node.chain)remapChain(node.chain,ref);
  if(node.relationship){
    remapKeys(node.relationship,['from','to','extra'],ref);
    node.relationship.gates=node.relationship.gates.map(ref);
  }
  remapKeys(node.downlink,['txAntennaId','rxAntennaId','rfSignalId','rfChannelId','rfEnvironmentId'],ref);
  remapKeys(node.live,['source','group','role'],ref);
}

// Map the complete set first so siblings can reference one another in any
// order. Derived IDs depend only on the author-specified root and source ID.
export function duplicateObject(p,index,{id,newId,name,attached=true},{preview=false}={}){
  const root=index.items.get(id),w=p.workspace;
  check(root&&subject(p,id)&&id!=='@scenario','Choose an authored object to duplicate.');
  check(!root.owner||id.startsWith('@pnt:'),'Duplicate the owner '+root.owner+' to copy its generated fields.');
  check(typeof attached==='boolean','Set attached to true or false.');
  const bare=localId(root,newId);
  const map=new Map(),dest=new Set(),pending=[];
  const add=(from,to)=>{
    if(map.has(from))return;
    check(!index.items.has(to)&&!dest.has(to),'Duplicate object ID '+to+'. Choose a different newId.');
    map.set(from,to);dest.add(to);pending.push(from);
  };
  add(id,newId);
  for(const key of pending){
    const target=map.get(key),n=index.items.get(key);
    for(const child of index.children(key)){
      const item=index.items.get(child);
      if(child.startsWith('@vehicleSystems:')||child.startsWith('@radiation:')){
        add(child,child.split(':')[0]+':'+bare);
      }else if(item.owner===key&&!child.startsWith('@')){
        check(child.startsWith(key+'-'),'The generated field '+child+' does not match its owner.');
        add(child,target+child.slice(key.length));
      }else if(attached&&(!child.startsWith('@')||child.startsWith('@pnt:'))){
        add(child,prefixFor(item)+'copy-'+revisionKey(newId,child));
      }
    }
    if(n.definition){
      for(const f of n.definition.figures)add('figure:'+n.definition.id+':'+f.id,'figure:'+bare+':'+f.id);
      if(attached)for(const o of w?.outputs??[])if(o.coverageId===n.definition.id)
        add('output:'+o.id,'output:copy-'+revisionKey(newId,o.id));
    }
  }
  const ref=k=>map.get(k)??k;
  const title=name===undefined?copyName(root):label(name);
  const result={action:'duplicate',id:newId,source:id,name:title,copies:Array.from(map,([from,to])=>({from,to}))};
  if(preview)return result;
  // The copy can still use a shared formula which names the original
  // endpoint. Only copied dependency edges get new IDs. Inspect those
  // edges before rewriting the role, including a shared driver and a
  // copied gate which may now require both the old and new input.
  let originals;
  const projected={get(id){
    originals??=new Map([...map].map(([from,to])=>[to,from]));
    if(!originals.has(id))return index.items.get(id);
    const node=index.items.get(originals.get(id));
    return node?.refs?{...node,refs:Object.fromEntries(Object.entries(node.refs).map(([k,v])=>[k,ref(v)]))}:node;
  }};
  function copyRoles(s,primary,extra,...roots){
    if(!s[primary]&&!s[extra])return;
    const available=markerInputs(projected,...roots);
    const roles=id=>map.has(id)&&available.has(ref(id))?available.has(id)?[id,ref(id)]:[ref(id)]:[id];
    const pairs=[];
    for(const [from,value] of Object.entries(s[extra]??{}))for(const key of roles(from))pairs.push([key,ref(value)]);
    if(s[primary]){
      const [first,other]=roles(s[primary]);s[primary]=first;
      if(other)pairs.push([other,'@member']);
    }
    if(pairs.length)s[extra]=Object.fromEntries(pairs);
  }
  const named=n=>n.id===id?title:copyName(n);
  const nodes=new Map();
  for(const k of collections)for(const obj of p.lab?.[k]??[])nodes.set(obj.id,[k,obj]);
  const extras=special(w);
  for(const key of pending){
    const n=index.items.get(key),to=map.get(key);
    if(n.figure&&key!==id)continue; // already embedded in the coverage definition
    const match=key.match(/^@(vehicleSystems|radiation):(.+)$/);
    if(match){
      const [,field,original]=match;
      w[field][bare]=structuredClone(w[field][original]);continue;
    }
    const destId=localId(n,to);
    if(n.record){
      const r=structuredClone(n.record);
      if(!r[16])r[16]={kind:typeof r[3]==='string'?'tle':'omm',timeScale:'UTC',frame:'TEME'};
      r[0]=destId;r[1]=title;p.records.push(r);
    }else if(n.point){
      p.targets.push({...structuredClone(n.point),id:destId,label:title});
    }else if(n.definition){
      p.coverageDefinitions.push({...structuredClone(n.definition),id:destId,name:title});
    }else if(n.figure){
      p.coverageDefinitions.find(d=>d.id===n.coverageId).figures.push({...structuredClone(n.figure),id:destId,name:title});
    }else if(n.output){
      const item={...structuredClone(n.output),id:destId,name:named(n)};
      item.coverageId=ref('coverage:'+item.coverageId).slice(9);
      w.outputs.push(item);
    }else if(key.startsWith('@')){
      const list=extras[prefixFor(n)];
      check(list,'This setting belongs to its scenario.');
      const item={...structuredClone(subject(p,key)),id:destId,name:named(n)};
      if(key.startsWith('@pnt:')){
        remapKeys(item,['receiver','peer','guide','installationId'],ref);
        if(item.transmitters)item.transmitters=item.transmitters.map(ref);
      }
      list.push(item);
    }else{
      const [bucket,obj]=nodes.get(key);
      const next={...structuredClone(obj),id:destId};
      if(obj.owner){
        const parent=index.items.get(obj.owner);
        retitle(next,parent.name,named(parent),parent);
      }else next.name=named(n);
      rebindNode(next,ref);
      p.lab[bucket].push(next);
    }
    if(w?.constraints?.[key])w.constraints[to]=structuredClone(w.constraints[key]);
    if(w?.graphics?.[key])w.graphics[to]=structuredClone(w.graphics[key]);
    for(const v of w?.views??[]){
      if(v.graphics?.[key])v.graphics[to]=structuredClone(v.graphics[key]);
      if(v.tracks?.[key]){
        const t=v.tracks[to]=structuredClone(v.tracks[key]);
        if(t.interval)t.interval=ref(t.interval);
      }
      if(v.bindings?.[key]){
        const b=v.bindings[to]=structuredClone(v.bindings[key]);
        for(const s of [b,...b.also??[]]){
          if(!s.id.startsWith('@'))s.id=ref(s.id);
          if(s.when)s.when=ref(s.when);
          copyRoles(s,'memberInput','inputMap',s.id,s.whenMap?null:s.when);
          copyRoles(s,'highlightInput','whenMap',s.when);
        }
      }
      if(v.display?.paths)for(const path of v.display.paths.slice())if(path.target===key){
        const copy={...structuredClone(path),target:to};
        for(const k of ['quantity','highlight'])if(copy[k])copy[k]=ref(copy[k]);
        copyRoles(copy,'memberInput','inputMap',copy.quantity);
        copyRoles(copy,'highlightInput','highlightMap',copy.highlight);
        for(const s of copy.effects??[]){
          if(!s.id.startsWith('@'))s.id=ref(s.id);
          if(s.when)s.when=ref(s.when);
          copyRoles(s,'memberInput','inputMap',s.id);
          copyRoles(s,'highlightInput','whenMap',s.when);
        }
        v.display.paths.push(copy);
      }
    }
    if(w?.appearance)for(const rule of w.appearance.rules.slice())if(rule.target===key)w.appearance.rules.push({...structuredClone(rule),target:to});
  }
  // A new member keeps inheritance and explicit overrides, independently
  // editable. Duplicating a template itself does not claim existing members.
  const bindings=w?.objectTemplates?.bindings;
  if(bindings)for(const b of bindings.slice())if(map.has(b.id))bindings.push({...structuredClone(b),id:ref(b.id)});
  return result;
}
