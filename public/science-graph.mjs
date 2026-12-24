// Structural edges point from a dependency to its consumer. Native graph
// construction supplies IDs and selectors, never numerical results. No editor,
// worker, page decoding, Python or solver execution belongs in this module.
import {buildGraph} from './lab-engine.mjs';
import {nativeObjects} from './lab-model.mjs';
import {graphicReferences,readoutReferences} from './workspace-view.mjs';
import {scheduleRefs} from './schedule-state.mjs';
import {calculationKey,currentRuns,valuesFor} from './science-model.mjs';
import {scienceDigest} from './science-digest.mjs';
import {workbenchRequestKey,requestInputs} from './science-links.mjs';
import {freshness} from './science-environment.mjs';

const wb=id=>'wb:'+id,analysis=id=>'analysis:'+id,dataset=id=>'dataset:'+id;
const defs=p=>p.science?.definitions??[];
const present=x=>typeof x==='string'&&x.length;
const asArray=xs=>Array.isArray(xs)?xs:[];
const compact=obj=>Object.fromEntries(Object.entries(obj).filter(([,v])=>v!=null));
const gates=request=>['intervalId','timeId','peakId','groupId'].map(k=>request?.selection?.[k]).filter(present);

// A proposed edit may already be invalid. Keep names and structural edges
// available to diagnose cross-boundary cycles in that case. For a valid
// project the canonical Workbench inputs always take precedence.
function draftGraph(p,error){
  const all=nativeObjects({records:[],targets:[],...p}),lab=p.lab??{};
  const items=new Map(all.map(n=>[n.id,n])),inputs=new Map();
  for(const [key,type] of [['nodes','calculation'],['reports','report'],['groups','group'],['grids','grid']])
    for(const n of lab[key]??[])items.set(n.id,{type,...n});
  for(const definition of p.coverageDefinitions??[]){
    const id='coverage:'+definition.id;
    items.set(id,{id,name:definition.name,type:'coverage',definition});
    for(const f of definition.figures??[]){
      const key='figure:'+definition.id+':'+f.id;
      items.set(key,{id:key,name:f.name,type:'figure',coverageId:definition.id});
    }
  }
  for(const o of p.workspace?.outputs??[])items.set('output:'+o.id,{...o,id:'output:'+o.id,type:'output'});
  for(const n of items.values()){
    const s=n.selection??{},q=n.definition?.settings;
    const deps=[...Object.values(n.refs??{}),n.live?.source,n.live?.group,n.live?.role,n.sampleSource,
      ...asArray(n.channels),...asArray(n.members),s.intervalId,s.timeId,s.groupId,s.peakId,
      n.component,n.gate,n.pointId,n.coverageId&&'coverage:'+n.coverageId,n.assets!=='single'&&n.assetId,
      n.figureId&&'figure:'+n.coverageId+':'+n.figureId];
    if(q)deps.push(q.sensorId,...asArray(q.assets).map(a=>a.id),
      ...asArray(n.definition.targetIds).map(t=>'point:'+t));
    if(n.specialist)for(const d of lab.publications?.[n.origin?.revision]?.dependencies??[])
      if(items.has(d.id))deps.push(d.id);
    inputs.set(n.id,[...new Set(deps.filter(present))]);
  }
  return {items,inputs,lab,error};
}
function native(p,graph){
  if(graph)return graph;
  try{return buildGraph(p)}
  catch(e){return draftGraph(p,e.message)}
}

function topology(p,g,details){
  const before=new Map(),after=new Map(),edges=[];
  function add(id){
    if(!before.has(id)){before.set(id,new Set());after.set(id,new Set())}
    return id;
  }
  function edge(from,to,kind,extra){
    add(from);add(to);
    before.get(to).add(from);after.get(from).add(to);
    if(details)edges.push({from,to,kind,...extra});
  }
  for(const d of defs(p)){
    const id=add(analysis(d.id));
    for(const port of d.inputs??[]){
      const base={role:port.id};
      if(port.dataset)edge(dataset(port.dataset),id,'dataset',base);
      if(port.analysis)edge(analysis(port.analysis),id,'output',{...base,output:port.output});
      if(port.request){
        edge(wb(port.request.id),id,'request',{...base,mode:port.request.mode??'run'});
        for(const gate of gates(port.request))edge(wb(gate),id,'selection',base);
      }
    }
  }
  for(const [key,n] of g.items){
    const id=add(wb(key)),linked=n.scienceLink;
    if(linked)edge(analysis(linked.analysis),id,'live',{output:linked.output,column:linked.column});
    const refs=details?Object.entries(n.refs??{}):[];
    for(const dep of g.inputs.get(key)??[]){
      const named=refs.filter(([,value])=>value===dep);
      if(named.length)for(const [role] of named)edge(wb(dep),id,'reference',{role});
      else edge(wb(dep),id,'native');
    }
  }
  return {before,after,edges,edge,add};
}

// Iterative DFS avoids JS call-stack limits and emits closed cycle witnesses.
// No stored histories or displays participate in numerical cycle detection.
function witnesses({after}){
  const done=new Set(),indices=new Map(),stack=[],out=[];
  function push(id){
    indices.set(id,stack.length);
    stack.push({id,next:after.get(id).values()});
  }
  for(const root of after.keys()){
    if(done.has(root))continue;
    push(root);
    while(stack.length){
      const top=stack.at(-1),{value:id,done:finished}=top.next.next();
      if(finished){
        stack.pop();indices.delete(top.id);done.add(top.id);
      }else if(indices.has(id)){
        out.push([...stack.slice(indices.get(id)).map(n=>n.id),id]);
      }else if(!done.has(id))push(id);
    }
  }
  return out;
}
export function scienceCycles(project,graph){
  if(!graph&&!project.lab?.nodes?.some(n=>n.scienceLink)&&!defs(project).length)return [];
  return witnesses(topology(project,native(project,graph),false));
}
export function assertScienceGraph(project,options={}){
  const cycles=scienceCycles(project,options.graph??(options.items?options:undefined));
  if(cycles.length)throw Object.assign(Error('Circular scientific dependency · '+cycles[0].join(' → ')+
    '. Freeze a result or change its input.'),{code:'CYCLE',cycles});
}

// Return only producers reached through native dependencies. Their own
// custom inputs belong to the normal analysis traversal. Do not follow a
// publication's old provenance into a frozen source.
export function linkedRequests(project,request,graph){
  const g=native(project,graph),root=typeof request==='string'?request:request?.id;
  if(!g.items.has(root))return [];
  if(g.walk)return [...new Set([...requestInputs(g,typeof request==='string'?{id:request}:request)]
    .map(id=>g.items.get(id)?.scienceLink?.analysis).filter(present))];
  const links=new Set(),seen=new Set(),todo=[root,...gates(request)];
  while(todo.length){
    const key=todo.pop();
    if(seen.has(key))continue;
    seen.add(key);
    const link=g.items.get(key)?.scienceLink;
    if(link)links.add(link.analysis);
    for(const dep of g.inputs.get(key)??[])todo.push(dep);
  }
  return [...links];
}

function ordered({before,after}){
  const order=[],pending=new Map();
  for(const [id,deps] of before){
    pending.set(id,deps.size);
    if(!deps.size)order.push(id);
  }
  for(const id of order)for(const next of after.get(id)){
    const degree=pending.get(next)-1;
    pending.set(next,degree);
    if(degree===0)order.push(next);
  }
  return order;
}

function distances(id,map){
  const via=new Map([[id,null]]);
  for(const [k] of via)for(const next of map.get(k)??[]){
    if(!via.has(next))via.set(next,k);
  }
  return via;
}
function path(id,via){
  const keys=[];
  while(id){keys.push(id);id=via.get(id)}
  return keys;
}

function matched(model,keys,provided){
  if(provided)return provided;
  try{return currentRuns(model,keys)}
  catch{
    // One invalid edit should not obscure the state of unrelated branches.
    const runs=new Map();
    for(const d of model.definitions)try{
      const run=currentRuns(model,keys,d.id).get(d.id);
      if(run)runs.set(d.id,run);
    }catch{/* A missing input is represented explicitly below. */}
    return runs;
  }
}

function reasonFor(d,previous,keys,current,model,datasets){
  if(!previous)return {state:'uncomputed',reason:'No saved run for this analysis.'};
  const prior=previous.definition;
  const stale=(reason,cause)=>({state:'stale',reason,cause});
  if(prior.source!==d.source)return stale('Python source changed.');
  if(prior.seed!==d.seed)return stale('Random seed changed.');
  if(scienceDigest(prior.inputs)!==scienceDigest(d.inputs))return stale('Input bindings or projections changed.');
  if(scienceDigest(previous.parameters)!==scienceDigest(valuesFor(d)))return stale('Parameters differ from the saved run.');
  if(calculationKey(d)!==previous.key)return stale('Calculation definition or output contract changed.');
  if(keys.environmentKey&&keys.environmentKey(d)!==previous.environment.digest)return stale('Runtime or package lock changed.');
  for(const p of d.inputs){
    const old=previous.inputs.find(o=>o.id===p.id)?.binding;
    if(p.request){
      if(!old||old!==keys.requestKey(p.request))return stale('Workbench request changed at '+p.id+'.',wb(p.request.id));
    }else{
      const source=p.dataset?dataset(p.dataset):analysis(p.analysis);
      const digest=p.dataset?datasets.get(p.dataset)?.digest:
        current.get(p.analysis)?.outputs.find(o=>o.id===p.output)?.digest;
      const file=model.files[digest];
      if(!file||old!==(d.mode==='stream'?file.sha256:file.contentSha256))
        return stale('Data changed at input '+p.id+'.',source);
    }
  }
  return stale('Saved result no longer matches.');
}

function scientific(model,keys,current,reviews,put,edge){
  const datasets=new Map(model.datasets.map(d=>[d.id,d])),last=new Map();
  function references(d,target){
    for(const rule of d.rules??[]){
      const ref=rule.reference;
      if(!ref)continue;
      const file=model.files[ref.digest],id=ref.control?'control:'+ref.control:'reference:'+ref.digest;
      put(id,ref.control??file?.table.name??ref.citation,'reference',
        {state:'frozen',...(file&&{rows:file.total})});
      edge(id,target,'validation',{role:rule.id});
    }
  }
  for(const d of model.datasets){
    const file=model.files[d.digest];
    put(dataset(d.id),d.name,'dataset',file?{rows:file.total}:{state:'unavailable',reason:'Dataset snapshot is missing.'});
  }
  for(const r of model.runs){
    const id=(r.study?'study:':'run:')+r.id;
    put(id,r.definition.name+(r.study?' · '+r.study.mode:''),r.study?'study':'run',
      {state:'frozen',runId:r.id,analysis:r.analysis,engine:r.definition.engine});
    // Preserve historical lineage as evidence, with no edges from mutable
    // definitions into old runs. The same file can be reused in many cases.
    for(const port of r.inputs){
      const key='snapshot:'+port.digest,file=model.files[port.digest];
      put(key,file?.table?.name??port.id,'snapshot',file?{state:'frozen',rows:file.total}:
        {state:'unavailable',reason:'Historical input is missing.'});
      edge(key,id,'frozen',{role:port.id});
    }
    if(!r.study){last.set(r.analysis,r);references(r.definition,id)}
  }
  for(const d of model.definitions){
    const run=current.get(d.id),review=reviews?.get(d.id);
    const node=put(analysis(d.id),d.name,'analysis',{engine:d.engine});
    references(d,node.id);
    if(d.defaults?.study){
      put('plan:'+d.id,d.name+' · '+d.defaults.study.mode,'study',{analysis:d.id});
      edge(node.id,'plan:'+d.id,'study');
    }
    if(run){
      node.runId=run.id;
      if(review){
        node.validation=review.validation;
        if(review.blocked){
          node.blocked=true;
          node.reason=review.message||'An upstream check blocks reuse.';
        }
      }
    }else{
      try{Object.assign(node,reasonFor(d,last.get(d.id),keys,current,model,datasets))}
      catch(e){Object.assign(node,{state:'unavailable',reason:e.message})}
    }
  }
}

function workbench(g,put){
  for(const [id,n] of g.items){
    const link=n.scienceLink,operation=n.op;
    const frozen=n.origin&&!link&&!n.specialist&&!n.live&&!n.sampleSource;
    const state=n.scienceState??n.specialistState??(frozen?'frozen':'current');
    const node=put(wb(id),n.name,n.type??'calculation',compact({state,operation,
      unit:n.params?.unit??n.figure?.unit??n.linkUnit,frame:n.frame??n.params?.frame,
      reason:n.scienceReason||n.specialistReason||undefined,
      ...(operation==='expression'&&{formula:n.params?.formula}),
      ...(frozen&&{sourceRevision:n.origin.revision}),
      ...(link&&{link:{...link}})}));
    if(link&&!n.scienceState){
      node.state='unavailable';
      node.reason=g.error??'Live channel not verified by the Workbench.';
    }
  }
}

// Native studies are descriptors, not solver requests. Avoid constructing
// any solver inputs, trajectories or trial grids to populate this view.
function solvers(project,g,put,edge){
  const w=project.workspace??{},studies=new Map();
  const idFor=(domain,source)=>'solver:'+domain+':'+source;
  function register(domain,source,name,refs){
    const id=idFor(domain,source);
    put(id,name,'solver',{engine:domain});
    studies.set(id,true);
    for(const ref of new Set(refs.filter(present)))edge(wb(ref),id,'solver');
    return id;
  }
  for(const [id,n] of g.items)if(n.op==='vehicleBus')
    register('spacecraft-systems',id,n.name,[id]);
  for(const schedule of w.schedules??[]){
    const refs=Object.values(scheduleRefs(schedule.recipe));
    register('resource-schedule','@schedule:'+schedule.id,schedule.name,refs);
  }
  for(const c of w.pnt?.clocks??[])put('clock:'+c.id,c.name,'clock');
  for(const s of w.pnt?.studies??[]){
    const id=register('pnt','@pnt:'+s.id,s.name,[s.receiver,s.peer,s.guide,s.installationId,
      ...(s.source==='scenario'?s.transmitters??[]:[])]);
    for(const clock of new Set([s.local,s.reference].filter(present)))edge('clock:'+clock,id,'clock');
  }
  for(const [id,settings] of Object.entries(w.radiation??{}))
    register('radiation','@radiation:'+id,'Radiation · '+id,[id,...settings.compare??[]].map(k=>'sat:'+k));
  const m=w.engineering;
  if(m){
    const ops=m.operations??{},sites=[...ops.stations??[],...ops.beacons??[]];
    const ids=m.fleet?.settings?.enabled?project.records.map(r=>'sat:'+r[0]):['sat:'+m.spacecraft];
    const id=register('engineering','@engineering','Mission engineering',[...ids,m.installationId,
      ...sites.filter(s=>s.sourceId).map(s=>'point:'+s.sourceId)]);
    if(m.appliedDose)edge(idFor('radiation','@radiation:'+m.spacecraft),id,'dose');
  }
  if(w.spectrum)register('rf-spectrum','@spectrum','Receiver spectrum',[w.spectrum.id,...w.spectrum.sources??[]]);
  if(w.rfStudy)register('rf-study','@rfStudy','RF coverage and trades',[w.rfStudy.id]);
  if(w.rfOperations)for(const domain of ['rf-operations','rf-campaign'])
    register(domain,'@rfOperations',domain==='rf-operations'?'Receiver operations':'Paired receiver trials',w.rfOperations.ids??[]);
  for(const [key,n] of g.items)if(n.specialist){
    const {id,source}=n.specialist.request,ref=idFor(id,source);
    if(studies.has(ref))edge(ref,wb(key),'specialist',{output:n.specialist.quantity});
  }
}

function displays(p,g,put,edge){
  const w=p.workspace??{},desk=w.desk??{};
  function view(v,id){
    put(id,v.name,'display');
    const refs=new Set();
    function ref(k){if(present(k)&&g.items.has(k))refs.add(k)}
    function effect(e){
      ref(e.id);ref(e.when);
      graphicReferences(e).forEach(ref);
    }
    for(const [target,binding] of Object.entries(v.bindings??{})){
      ref(target);
      for(const s of [binding,...binding.also??[]])effect(s);
    }
    for(const b of v.display?.blocks??[])readoutReferences({text:'',...b}).forEach(ref);
    for(const path of v.display?.paths??[]){
      ref(path.target);ref(path.quantity);ref(path.highlight);
      graphicReferences(path).forEach(ref);
    }
    for(const shape of v.display?.geometry??[]){
      ref(shape.origin);ref(shape.source);ref(shape.secondary);
      if(shape.frame?.startsWith('named:'))ref(shape.frame.slice(6));
      graphicReferences(shape).forEach(ref);
    }
    for(const key of refs)edge(wb(key),id,'display');
  }
  for(const v of w.views??[])view(v,'display:'+v.id);
  for(const [index,scene] of (desk.cameras?.scenes??[]).entries())if(scene.view)view(scene.view,'scene:'+index);
  for(const [index,task] of (desk.tasks??[]).entries())if(task.view)view(task.view,'workspace:'+index);
  for(const s of desk.frozen??[])put('frozen:'+s.id,s.definition?.name??s.source,'snapshot',{state:'frozen'});
  for(const tab of desk.open??[]){
    const id='tab:'+tab.key;
    put(id,tab.name??tab.id??'Dependencies','display');
    if(tab.snapshot)edge('frozen:'+tab.snapshot,id,'frozen');
    else for(const key of tab.overlayOf??[tab.id])if(present(key))edge(wb(key),id,'display');
  }
  for(const key of desk.lanes??[]){
    put('timeline:'+key,key,'display');
    edge(wb(key),'timeline:'+key,'timeline');
  }
  for(const v of w.explorations??[]){
    const id='plot:'+v.id;
    put(id,v.name,'display');
    for(const role of ['x','y','interval'])if(v[role])edge(wb(v[role]),id,'display',{role});
  }
  for(const v of p.science?.views??[]){
    const id='view:'+v.id;
    put(id,v.settings?.title??v.id,'display');
    const [type,owner,output]=v.id.split('/');
    if(type==='output'&&owner&&output){
      if(owner==='dataset')edge(dataset(output),id,'display');
      else edge(analysis(owner),id,'display',{output});
    }
  }
}

function explain(graph,nodes,order,cycles,focus){
  const {before,after}=graph;
  const causes=new Map(),cyclic=new Set(cycles.flat()),blocked=new Map();
  for(const id of cyclic){
    const node=nodes.get(id);
    node.state='cycle';node.reason='Dependency cycle at '+node.name+'.';
  }
  // If Kahn's order could not visit a noncyclic consumer, it is downstream
  // from a cycle. Trace its shortest route to one of the cyclic entries.
  for(const id of cyclic)blocked.set(id,null);
  for(const [id] of blocked)for(const child of after.get(id)){
    if(blocked.has(child))continue;
    blocked.set(child,id);
    const node=nodes.get(child);
    node.state='stale';node.reason='Upstream dependency cycle.';
    causes.set(child,id);
  }
  const invalid=n=>n.blocked||!['current','frozen'].includes(n.state);
  for(const id of order){
    const node=nodes.get(id);
    if(node.state==='frozen')continue;
    const parent=[...before.get(id)].map(k=>nodes.get(k)).find(invalid);
    if(parent){
      if(node.state==='current')node.state='stale';
      if(!node.reason||node.state==='uncomputed')node.reason='Requires '+parent.name+' ('+parent.state+').';
      causes.set(id,parent.id);
    }else if(node.cause&&before.get(id).has(node.cause))causes.set(id,node.cause);
    delete node.cause;
  }
  const stale=[];
  for(const n of nodes.values())if(invalid(n))
    stale.push({id:n.id,state:n.state,reason:n.reason,path:path(n.id,causes).reverse()});
  const refresh=order.filter(id=>nodes.get(id).link&&invalid(nodes.get(id)));
  if(focus==null)return {stale,refresh,effects:[],affected:[],blockers:stale};
  if(!nodes.has(focus))throw Object.assign(Error('Unknown dependency focus '+focus+'.'),{code:'MISSING_INPUT'});
  const beforeFocus=distances(focus,before),afterFocus=distances(focus,after);
  const affected=order.filter(id=>id!==focus&&afterFocus.has(id));
  const effects=affected.map(id=>({id,path:path(id,afterFocus).reverse()}));
  const blockers=stale.filter(n=>beforeFocus.has(n.id)).map(n=>{
    const prefix=n.path.slice(0,-1);
    return {...n,path:[...prefix,...path(n.id,beforeFocus)]};
  });
  return {focus,stale,refresh,affected,effects,blockers};
}

export function scienceGraph(project,options={}){
  const g=native(project,options.graph);
  const graph=topology(project,g,true);
  const model=project.science??{files:{},datasets:[],definitions:[],runs:[],views:[]};
  const cache=new Map(),keys={...freshness(r=>workbenchRequestKey(project,g,r,cache)),...options.keys};
  if(options.requestKey)keys.requestKey=options.requestKey;
  if(options.environmentKey)keys.environmentKey=options.environmentKey;
  const nodes=new Map();
  function put(id,name,kind,extra={}){
    graph.add(id);
    const node={id,name:name||id,kind,state:'current',inputs:[],...extra};
    nodes.set(id,node);
    return node;
  }
  workbench(g,put);
  scientific(model,keys,matched(model,keys,options.current),options.reviews,put,graph.edge);
  solvers(project,g,put,graph.edge);
  displays(project,g,put,graph.edge);
  for(const id of graph.before.keys())if(!nodes.has(id))
    put(id,id,'missing',{state:'unavailable',reason:'Missing input '+id+'.'});
  for(const {from,to,kind,...binding} of graph.edges){
    const dep=nodes.get(from);
    nodes.get(to).inputs.push(compact({id:from,name:dep.name,kind,unit:dep.unit,frame:dep.frame,...binding}));
  }
  const order=ordered(graph),cycles=witnesses(graph);
  return {version:1,nodes:[...nodes.values()],edges:graph.edges,order,cycles,
    ...explain(graph,nodes,order,cycles,options.focus),...(g.error&&{warning:g.error})};
}
