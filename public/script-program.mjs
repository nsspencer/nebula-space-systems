// Data-only functions compile to ordinary v1 commands. No JavaScript, text
// interpolation, global lookup, or executable plug-ins are involved.
import {snapshot,validateScenario} from './scenarios.mjs';
import {localSha256} from './local-sha256.mjs';

const check=(ok,message)=>{if(!ok)throw new Error(message);};
const plain=v=>v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const has=(o,k)=>Object.hasOwn(o,k);
function keys(o,allowed,label){
  check(plain(o),label+' must be a JSON object.');
  for(const k of Object.keys(o))check(allowed.includes(k),'Unknown '+label+' field '+k+'.');
}
function identifier(k){
  check(typeof k==='string'&&/^[a-zA-Z_][\w-]*$/.test(k)&&!['constructor','prototype','__proto__'].includes(k),
    'Use a simple function or parameter name in place of '+k+'.');
  return k;
}
function bind(value,args,where){
  if(Array.isArray(value))return value.map(v=>bind(v,args,where));
  if(!plain(value))return value;
  if(has(value,'$param')){
    keys(value,['$param'],'Parameter reference');
    const k=identifier(value.$param);
    check(has(args,k),where+' needs a value for '+k+'.');
    return args[k]; // actual arguments are always literal data
  }
  return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,bind(v,args,where)]));
}
const programFields=['version','commands','functions','args','request'];

// Bound the cost of generating a document, including deeply nested calls and
// repeated substitutions. An explicit allowance can be supplied by the host.
// Ordinary v1 documents bypass the function compiler entirely.
export function expandScript(document,{maxBytes}={}){
  if(!plain(document)||!has(document,'functions')&&!has(document,'args'))return document;
  const program=snapshot(document);
  keys(program,programFields,'Script');
  const {version,commands,functions={},args={}}=program;
  check(version===1&&Array.isArray(commands),'Use version 1 and a commands array.');
  check(plain(functions)&&plain(args),'Supply functions and args as JSON objects.');
  Object.keys(args).forEach(identifier);
  for(const [name,f] of Object.entries(functions)){
    identifier(name);
    keys(f,['params','commands'],'Function '+name);
    check(Array.isArray(f.params)&&new Set(f.params).size===f.params.length&&Array.isArray(f.commands),
      name+' requires a unique params list and a commands array.');
    f.params.forEach(identifier);
  }
  // Charge visits even for functions that emit nothing. Walk the call graph
  // iteratively. Re-entry into an active function always means recursion.
  const allowance=maxBytes??Math.floor((globalThis.navigator?.deviceMemory||2)*1024**3/32);
  check(Number.isSafeInteger(allowance)&&allowance>0,'Use a positive byte allowance.');
  const sizes=new WeakMap();
  let cost=0;
  function charge(bytes){
    cost+=bytes;
    check(cost<=allowance,'Expanded script exceeds its '+allowance+' byte memory estimate. Use smaller batches or increase maxBytes.');
  }
  // Account for reference fan-out before materializing any expanded trees.
  function size(v){
    if(!v||typeof v!=='object')return typeof v==='string'?16+2*v.length:16;
    if(!sizes.has(v)){
      let n=32;
      for(const [key,item] of Object.entries(v)){
        n+=16+2*key.length+size(item);
        if(n>allowance)break;
      }
      sizes.set(v,n);
    }
    return sizes.get(v);
  }
  const out={version,commands:[]};
  const stack=[{commands,args,i:0}],active=new Set();
  while(stack.length){
    const frame=stack.at(-1);
    if(frame.i===frame.commands.length){stack.pop();active.delete(frame.name);continue;}
    const row=frame.commands[frame.i++];
    const where=(frame.name??'Script')+' command '+frame.i;
    check(plain(row),where+' must be a JSON object.');
    const command=bind(row,frame.args,where);
    charge(size(command));
    if(!has(row,'call')){
      out.commands.push(command);
      continue;
    }
    keys(row,['call','with'],where);
    const name=identifier(row.call),supplied=command.with??{};
    check(has(functions,name),where+' calls unknown function '+name+'.');
    check(!active.has(name),'Recursive function call '+[...active,name].join(' → ')+'. Use finite calls.');
    const fn=functions[name];
    keys(supplied,fn.params,'Argument of '+name);
    for(const k of fn.params)check(has(supplied,k),where+' must pass '+k+' to '+name+'.');
    active.add(name);
    stack.push({name,commands:fn.commands,args:supplied,i:0});
  }
  if(has(program,'request')){
    out.request=bind(program.request,args,'Request');
    charge(size(out.request));
  }
  return snapshot(out);
}

// Mutation targets are stable, named scenario entities. Layout, local storage,
// selection, authentication, cached runs, camera poses and paths are excluded.
const groups=[
  ['scenario','field','root',['name','start','end','epoch','mask']],
  ['study','field','workspace',['calculation','link','spectrum','rfStudy','rfOperations','engineering','pnt','objectTemplates','schedules']],
  ['records','list','root'],['targets','list','root'],['coverageDefinitions','list','root'],
  ['nodes','list','lab'],['groups','list','lab'],['reports','list','lab'],['grids','list','lab'],
  ['outputs','list','workspace'],['explorations','list','workspace'],
  ['constraints','map','workspace'],['vehicleSystems','map','workspace'],['radiation','map','workspace'],
  ['catalogPins','map','root'],['publications','map','lab']
];
const groupById=new Map(groups.map(g=>[g[0],g]));
const parent=(p,key)=>key==='root'?p:p[key];
const rowId=(scope,v)=>scope==='records'?v?.[0]:v?.id;
const canonical=value=>JSON.stringify(value,(_,v)=>plain(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const sha=text=>localSha256(new TextEncoder().encode(text));
export function recordedDigest(v){return v==null?null:sha(canonical(v));}
function entries(p,[scope,type,base,fields]){
  const root=parent(p,base)??{};
  if(type==='list')return (root[scope]??[]).map(row=>[rowId(scope,row),row]);
  if(type==='map')return Object.entries(root[scope]??{});
  // Legacy JSON omits an epoch equal to the start until a workspace exists.
  return fields.filter(k=>root[k]!=null||k==='epoch').map(k=>[k,root[k]??p.start]);
}
// A running recorder must snapshot values across edits, including in-place
// changes. A synchronous preview can skip shared values by identity and
// serialize the remaining rows one at a time.
function index(p,freeze=true){
  const snapshot=new Map();
  for(const group of groups){
    const [scope]=group;
    let position=0;
    for(const [id,row] of entries(p,group)){
      check(typeof id==='string'&&id.length>0,'Recording requires a stable '+scope+' ID.');
      snapshot.set(scope+'\0'+id,{scope,id,position:position++,...(freeze?{text:canonical(row)}:{row})});
    }
  }
  return snapshot;
}
function difference(a,b){
  const serialized=entry=>Object.hasOwn(entry,'row')?canonical(entry.row):entry.text;
  // Compare relative order among survivors so deleting an early row does
  // not duplicate an entire constellation in the next command.
  const changes=[],survivors=new Map(),ordinal=new Map();
  for(const [k,{scope}] of a)if(b.has(k)&&groupById.get(scope)[1]==='list'){
    if(!survivors.has(scope))survivors.set(scope,[]);
    survivors.get(scope).push(k);
  }
  for(const [k,entry] of b){
    const {scope,id,position}=entry;
    const old=a.get(k);
    let moved=false;
    if(old&&groupById.get(scope)[1]==='list'){
      const rank=ordinal.get(scope)??0;
      moved=survivors.get(scope)[rank]!==k;
      ordinal.set(scope,rank+1);
    }
    if(!moved&&old&&Object.hasOwn(entry,'row')&&old.row===entry.row)continue;
    const text=serialized(entry),prior=old&&serialized(old);
    if(prior!==text||moved){
      const change={scope,id,before:old?sha(prior):null,after:JSON.parse(text)};
      if(groupById.get(scope)[1]==='list'&&(!old||moved))change.index=position;
      changes.push(change);
    }
  }
  for(const [k,entry] of a)if(!b.has(k))changes.push({scope:entry.scope,id:entry.id,before:sha(serialized(entry)),after:null});
  return changes.length?{action:'replayEdit',changes}:null;
}
export const recordedEdit=(before,after)=>difference(index(before,false),index(after,false));

// Property pages edit the authored layer. Never substitute the resolved
// style, or a later change to defaults would silently stop propagating.
export function propertyWorkspaceEdit(before,after,id){
  const spec={},views=[];
  const changed=(a,b)=>a!==b&&canonical(a)!==canonical(b);
  const all=id==='@graphics';
  const keys=(a,b)=>new Set([...Object.keys(a??{}),...Object.keys(b??{})]);
  if(!id||id==='@scenario'){
    for(const key of ['defaults','units','timeScale'])if(changed(before[key],after[key]))spec[key]=after[key]??(key==='timeScale'?'UTC':{});
  }else if(all||/^(sat|point):/.test(id)){
    if(all){
      if(changed(before.defaults,after.defaults))spec.defaults=after.defaults??{};
      const emptyLibrary={presets:[],rules:[]};
      if(changed(before.appearance??emptyLibrary,after.appearance??emptyLibrary))spec.appearance=after.appearance??null;
    }
    for(const target of all?keys(before.graphics,after.graphics):[id]){
      const from=before.graphics?.[target]??{},to=after.graphics?.[target]??{},style={};
      for(const key of keys(from,to))if(changed(from[key],to[key]))style[key]=to[key]??null;
      if(Object.keys(style).length)(spec.graphics??={})[target]=style;
    }
    const old=new Map((before.views??[]).map(v=>[v.id,v]));
    for(const v of after.views??[]){
      const prev=old.get(v.id);
      if(!prev)continue;
      const patch={id:v.id};
      for(const k of ['graphics','tracks','bindings']){
        for(const key of all?keys(prev[k],v[k]):[id])
          if(changed(prev[k]?.[key],v[k]?.[key]))(patch[k]??={})[key]=v[k]?.[key]??null;
      }
      if(all)for(const [key,value] of Object.entries(v.layers??{}))
        if(value!==prev.layers?.[key])(patch.layers??={})[key]=value;
      if(Object.keys(patch).length>1)views.push(patch);
    }
  }
  if(views.length)spec.views=views;
  return Object.keys(spec).length?spec:null;
}

export function propertyProgram(before,after,id){
  const commands=[],edit=recordedEdit(before,after);
  if(edit)commands.push(edit);
  const spec=propertyWorkspaceEdit(before.workspace,after.workspace,id);
  if(spec)commands.push({action:'configureWorkspace',spec});
  return {version:1,commands};
}

export function scriptRecording(){
  let session,base,commands=[],error='',steps=[];
  return {
    get active(){return !!base;},
    get count(){return commands.length;},
    get error(){return error;},
    start(p){
      const state=index(p);
      session=p.id;base=state;commands=[];steps=[];error='';
    },
    stop(){base=null;},
    workspace(spec){
      if(!base||!spec)return;
      try{commands.push({action:'configureWorkspace',spec:snapshot(spec)});}
      catch(e){this.stop();error=e.message;}
    },
    clear(){session=base=null;commands=[];steps=[];error='';},
    observe(p,transaction={}){
      // Called inside every Studio refresh. A recording fault must never
      // interrupt the application of the analyst's actual GUI edit.
      if(session!==p.id){if(session!=null)this.clear();return;}
      if(!base)return;
      try{
        const current=index(p),last=steps.at(-1),start=commands.length;
        // An immediate Undo removes the complete recorded gesture, including
        // any display command. Redo passes through the ordinary edit path.
        if(transaction.undo&&last&&last.token===transaction.token&&last.end===start){
          commands.length=last.start;steps.pop();base=current;return;
        }
        const edit=difference(base,current);
        const workspace=transaction.workspace;
        if(transaction.undo&&workspace)this.workspace(workspace);
        if(edit)commands.push(edit);
        if(!transaction.undo&&workspace)this.workspace(workspace);
        if(start!==commands.length){
          if(transaction.token&&!transaction.undo)steps.push({token:transaction.token,start,end:commands.length});
          else steps=[];
        }
        base=current;
      }catch(e){this.stop();error=e.message;}
    },
    document(){return {version:1,commands:snapshot(commands)};}
  };
}

function applyGroup(p,group,changes){
  const [scope,type,key,allowed]=group;
  const dest=parent(p,key),state=new Map(entries(p,group));
  for(const {id,before,after} of changes){
    check(!allowed||allowed.includes(id),'Unknown '+scope+' setting '+id+'.');
    check(recordedDigest(state.get(id))===before,
      'Conflict on '+scope+' / '+id+'. Inspect its current value or restore the recording baseline.');
    if(after==null){
      check(before!==null&&scope!=='scenario','Cannot remove '+scope+' / '+id+'.');
      state.delete(id);
    }else{
      if(type==='list')check(rowId(scope,after)===id,'Keep the recorded '+scope+' ID '+id+'.');
      if(scope!=='scenario')check(scope==='records'?Array.isArray(after):plain(after),'Supply the full '+scope+' object.');
      state.set(id,after);
    }
  }
  if(type==='field'){
    for(const {id} of changes){
      if(state.has(id))dest[id]=state.get(id);else delete dest[id];
    }
  }else if(type==='list'){
    if(scope==='coverageDefinitions'&&!state.size)delete dest[scope];
    else {
      const positions=new Array(state.size);
      for(const {id,index} of changes)if(index!=null){
        check(index<positions.length&&positions[index]===undefined,'Invalid or duplicate '+scope+' destination index.');
        positions[index]=state.get(id);state.delete(id);
      }
      const remaining=state.values();
      for(let i=0;i<positions.length;i++)positions[i]??=remaining.next().value;
      dest[scope]=positions;
    }
  }else if(state.size)dest[scope]=Object.fromEntries(state);
  else delete dest[scope];
}

// One recorded GUI transaction can contain mutually dependent changes. Check
// all preconditions first, then validate the whole detached revision as a unit.
export function applyRecorded(project,command){
  const c=snapshot(command);
  keys(c,['action','changes'],'Recorded edit');
  check(c.action==='replayEdit'&&Array.isArray(c.changes)&&c.changes.length,'Supply a recorded edit and its changes.');
  const grouped=new Map(),seen=new Set();
  for(const change of c.changes){
    keys(change,['scope','id','before','after','index'],'Change');
    const {scope,id,before}=change;
    check(groupById.has(scope)&&typeof id==='string'&&id&& !/[\x00-\x1f]/.test(id)&&
      !['__proto__','prototype','constructor'].includes(id),'Invalid edit scope or ID.');
    check(has(change,'after')&&(before===null||typeof before==='string'&&/^[a-f0-9]{64}$/.test(before)),
      'Each edit needs before (SHA-256 or null) and after (definition or null).');
    if(has(change,'index'))check(groupById.get(scope)[1]==='list'&&change.after!==null&&
      Number.isSafeInteger(change.index)&&change.index>=0,'Use an index only for an inserted or moved collection entry.');
    const k=scope+'\0'+id;
    check(!seen.has(k),'Duplicate change to '+scope+' / '+id+'.');seen.add(k);
    if(!grouped.has(scope))grouped.set(scope,[]);
    grouped.get(scope).push(change);
  }
  const p={...project,lab:{...project.lab},workspace:{...project.workspace}};
  for(const [scope,changes] of grouped)applyGroup(p,groupById.get(scope),changes);
  p.time=Math.max(p.start,Math.min(p.time,p.end));
  if(p.selectedId&&!p.records.some(r=>r[0]===p.selectedId))p.selectedId=null;
  const target=p.targets.findIndex(t=>t.id===project.targets[project.targetIndex]?.id);
  p.targetIndex=p.targets.length?Math.max(0,target):-1;
  if(!p.coverageDefinitions?.some(d=>d.id===p.activeCoverageId))p.activeCoverageId=p.coverageDefinitions?.[0]?.id;
  const next=validateScenario(p);
  for(const [scope,changes] of grouped){
    const actual=new Map(entries(next,groupById.get(scope)));
    for(const {id,after} of changes)check(actual.has(id)===(after!==null),'Missing or incompatible '+scope+' / '+id+'.');
  }
  return {project:next,selected:null,summary:{changes:c.changes.length,scopes:[...grouped.keys()]}};
}
