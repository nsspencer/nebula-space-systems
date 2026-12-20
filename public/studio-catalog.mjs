// Providers, saved calculations and access share the same typed components.
// Only materialize a provider when a consumer needs it.
import {makeNode} from './studio-script.mjs';
import {buildGraph,isEvent} from './lab-engine.mjs';
import {graphicReferences} from './workspace-view.mjs';
import {operations} from './component-catalog.mjs';
import {componentUnit,validateComponent} from './components.mjs';
import {publishChannel,channelKey} from './run-manifest.mjs';
import {newId} from './scenario-contract.mjs';
import {nativeParameters,paramUnit,paramRef} from './studio-data.mjs';
import {remapChain} from './chain-model.mjs';
import {accessSpec} from './access-boundaries.mjs';
const key=prefix=>prefix+'-'+newId().slice(0,12);
const named=(s)=>s.trim().slice(0,100);
// The report editor and a timeline pin can materialize the same draft
// provider in different orders. Match actual bindings, including optional
// parameter links, rather than names or the editor's original graph.
// An immutable snapshot of old provider bindings is insufficient in a wide
// report. Newly materialized dependencies must also be reusable by later
// columns. The index is transient and belongs to one append-only edit.
export function providerIndex(lab){
  const groups=new Map(),byId=new Map();
  const key=n=>n.op+' '+JSON.stringify(Object.entries(n.refs).sort(([a],[b])=>a<b?-1:a>b?1:0));
  function record(n){
    byId.set(n.id,n);
    if(!n.provider)return;
    const k=key(n);
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(n);
  }
  for(const n of lab.nodes)record(n);
  return {record,byId,matching:n=>groups.get(key(n))??[]};
}
export function existingProvider(lab,node,index){
  const op=operations[node.op];
  return (index?index.matching(node):lab.nodes).find(n=>n.provider&&n.op===node.op&&
    (!node.live||JSON.stringify(node.live)===JSON.stringify(n.live))&&
    Object.keys(n.refs).length===Object.keys(node.refs).length&&
    Object.keys(node.refs).every(k=>n.refs[k]===node.refs[k])&&
    op.params.every(f=>(n.params[f.key]??f.default)===(node.params[f.key]??f.default)));
}
const explanations={
  cloudPct:'Dated cloud observation at this location. Time outside its validity is missing. Current globe imagery cannot supply historical observations.',
  terrainKm:'Supplied terrain height over the WGS84 ellipsoid, valid only during the source interval.',
  regionMargin:'Positive inside an area or volume. A line has negative distance to the nearest segment. The horizontal metric uses a local plane.',
  inRegion:'Tests a geodetic point or spacecraft subpoint against an area or corridor. A volume also enforces its time-dependent altitude interval.',
  rangeRate:'Positive when separating, negative when approaching. Relative velocity projected along the separation vector.',
  range:'Straight-line separation between the two positions.',
  elevation:'Angle above the local horizontal at the station. Negative below the horizon.',
  azimuth:'Clockwise from true north at the station.',
  altitude:'Height above the WGS84 reference ellipsoid.',
  missionMass:'Total wet mass including remaining propellant. Impulses apply at their boundary.',
  missionFuel:'Propellant left after any maneuvers. Finite burns consume it continuously.',
  missionDeltaV:'Accumulated magnitude of the velocity changes, including integrated thrust during finite burns.',
  missionSegment:'One-based sequence order. Zero before the epoch. The final coast follows the last numbered segment.',
  missionThrust:'Instantaneous engine thrust in newtons. Impulses have zero duration and add only to cumulative Δv.',
  velocity:'Inertial velocity in TEME, resolved into X, Y and Z.',
  position:'Earth-centered position in TEME, resolved into X, Y and Z.',
  illumination:'Fraction of the Sun’s apparent disc visible at the spacecraft.',
  sunlit:'True when the entire solar disc is visible.',
  eclipse:'True in full Earth shadow.',
  access:'Geometric visibility with elevation and distance limits. Terrain and refraction are excluded.',
};
const composite=spec=>spec.dynamicInputs||spec.slots.some(slot=>slot.types.some(type=>['scalar','condition','interval','vector'].includes(type)))||spec.slots.length>2;
export function fieldsFor(graph,owner,partner,{configurable=false,components=true,only,index}={}) {
  const a=graph.objects.get(owner),b=graph.objects.get(partner);
  const fields=[];
  if(a?.op){
    // An input is a live dependency. A copied constant would go stale on edits or case changes.
    for(const f of operations[a.op].params.filter(f=>f.type==='number')){
      const id=a.refs?.[paramRef(f.key)],unit=paramUnit(a,f.key,graph.unit);
      const name=named(a.name+' · '+f.label);
      const node=makeNode('','modelInput',{name,params:{key:f.key},refs:{producer:owner}});
      fields.push({key:'input:'+f.key,caption:name,group:'Component inputs',node:existingProvider(graph.lab,node)??node,unit,
        description:id?'Driven by '+graph.items.get(id).name:'Configured input · '+(a.params[f.key]??a.downlink?.[f.key]??f.default)+' '+unit});
    }
  }
  for(const field of !only||only.startsWith('property:')?nativeParameters(a??{}):[]){
    if(only&&only!=='property:'+field.key)continue;
    const refs={object:a.id};
    const prior=graph.lab.nodes.find(n=>n.op==='property'&&n.refs.object===a.id&&n.params.key===field.key);
    const limits=field.min==null&&field.max==null?'Finite values':(field.min??'−∞')+' … '+(field.max??'∞')+' '+field.unit;
    fields.push({key:'property:'+field.key,group:field.force?'Force inputs':'Physical inputs',unit:field.unit,property:field,node:prior??
      makeNode('','property',{name:named(field.label),params:{key:field.key},refs}),
      description:['Configured value · '+field.value+' '+field.unit,'Frame · '+field.frame,'Limits · '+limits,
        field.constraint,field.inactive?'Inactive · '+field.inactive:'Editable in Properties'].filter(Boolean).join('　')});
  }
  const operation=only?.startsWith('field:')?only.split(':')[1]:null;
  for(const [op,spec] of operation?[[operation,operations[operation]]]:Object.entries(operations)){
    if(!spec)continue;
    if(spec.internal||op==='property')continue;
    if(composite(spec)){
      if(configurable)fields.push({key:'configure:'+op,group:'Build · '+spec.group,unit:spec.unit,configure:true,
        node:makeNode('',op),description:spec.description??spec.slots.map(s=>s.label+' · '+s.types.join(' or ')).join('　')});
      continue;
    }
    if(spec.group==='Mission sequence'){
      const plan=a?.record?.[16]?.sequence;
      if(!plan)continue;
      // Keep an explicitly requested field resolvable for saved charts.
      if(!only&&op==='missionThrustDirection'&&!plan.segments.some(s=>s.type==='finite'))continue;
      if(!only&&(op==='missionThrustError'||op==='missionEngineDirection')&&!plan.segments.some(s=>s.thrustAxis))continue;
    }
    if(!a||a.op||!spec.slots.length)continue;
    const [first,second]=spec.slots;
    let from=a,to=b;
    if(second){
      if(!b||b.op||b===a)continue;
      if(!first.types.includes(a.type)||!second.types.includes(b.type)){from=b;to=a;}
      if(!second.types.includes(to.type))continue;
    }
    if(!first.types.includes(from.type))continue;
    const refs={[first.key]:from.id};
    if(second)refs[second.key]=to.id;
    if(op==='missionWindow'){
      const segments=a.record[16].sequence.segments;
      segments.forEach((s,i)=>{
        if(s.type!=='finite'&&s.type!=='coast')return;
        const uid=s.uid??i+1;
        const suffix=segments.some(other=>other!==s&&other.name===s.name)?' #'+uid:'';
        const node=makeNode('',op,{name:s.name+suffix+' · window',refs,params:{uid}});
        const kind=s.type==='finite'?'Finite burn':'Coast';
        fields.push({key:'field:missionWindow:'+uid,group:'Mission windows',unit:'',node:existingProvider(graph.lab,node)??node,
          description:kind+' · '+s.name+' · segment '+(i+1)+' · ID '+uid+'. Exact start included, stop excluded. Pin this interval to make it available in report time selections.'});
      });
      continue;
    }
    const params=op==='axis'||op==='fixedVector'?{frame:from.type==='point'?'ENU':from.type==='body'?'TEME':'RIC'}:{};
    const node=makeNode('',op,{refs,params});
    // Some same-unit quantities have several useful projections. Keep the
    // original key for the default so existing saved charts still resolve.
    const axis=spec.expandField&&spec.params.find(p=>p.key===spec.expandField);
    const variants=axis?Object.entries(axis.options):[[null,null]];
    for(const [value,label] of variants){
      const extra=axis&&value!==axis.default;
      const key='field:'+op+(extra?':'+value:'');
      if(only&&key!==only)continue;
      const choice=extra?makeNode('',op,{name:named(spec.label+' · '+label),refs:{...refs},params:{...params,[axis.key]:value}}):node;
      const prior=existingProvider(graph.lab,choice,index);
      fields.push({key,group:second?'Relative · '+spec.group:spec.group,unit:spec.unit,node:prior??choice,
        description:explanations[op]??spec.description??spec.label+' from '+Object.values(refs).map(id=>graph.items.get(id).name).join(' → ')});
    }
  }
  if(!components)return fields;
  for(const n of graph.objects.values())if(n.op&&(!n.provider||composite(operations[n.op]))) {
    const deps=graph.walk(n.id);
    if(n.external){
      const {source,revision,frame,from,until}=n.external;
      fields.push({key:'component:'+n.id,group:'External providers',node:n,unit:graph.unit(n.id),
        description:[source,revision,frame,new Date(from).toISOString()+' – '+new Date(until).toISOString(),n.params.formula].filter(Boolean).join(' · ')});
      continue;
    }
    fields.push({key:'component:'+n.id,group:deps.has(owner)?'On selection':'Other scenario components',
      node:n,unit:graph.unit(n.id),description:operations[n.op].label+' · '+(n.params.formula??explanations[n.op]??operations[n.op].description??n.name)});
  }
  return fields;
}

// Include as-yet unsaved native providers in each typed slot. Creating a
// preview, cancelling it, or changing its arguments leaves the project clean.
export function providerInputs(graph,fields){
  const choices=new Map();
  for(const n of graph.objects.values())choices.set(n.id,{key:n.id,node:n,unit:n.op?graph.unit(n.id):''});
  for(const f of fields)if(!f.configure&&!f.node.id)choices.set(f.key,f);
  return choices;
}
export function configureProvider(graph,template,inputs,params={}){
  if(!template.configure)throw Error('Choose a configurable calculation.');
  const op=template.node.op,spec=operations[op],refs={},pending=[],identity=[];
  const objects=new Map(graph.objects),lab={nodes:graph.lab.nodes.slice()};
  const slots=spec.dynamicInputs?Object.keys(inputs).map(key=>({key,label:key,types:['scalar']})):spec.slots;
  for(const slot of slots){
    const input=inputs[slot.key];
    if(!input||!slot.types.includes(input.node.type))throw Error('Choose '+slot.types.join(' or ')+' for '+slot.label+'.');
    const id=materialize(lab,input,graph);
    refs[slot.key]=id;
    identity.push([slot.key,input.node.id||[input.node.op,input.node.refs,input.node.params]]);
  }
  // Another draft column may depend on its own unsaved providers. Keep
  // every new node, in dependency order, without editing the scenario.
  for(const n of lab.nodes)if(!objects.has(n.id)){
    objects.set(n.id,n);pending.push(n);
  }
  const draft=makeNode('',op,{refs,params});
  validateComponent(draft,objects);
  const existing=existingProvider(graph.lab,draft);
  objects.set('',draft);
  const unit=componentUnit('',objects)??'';
  const caption=named([draft.name,...Object.values(refs).map(id=>objects.get(id).name)].join(' · '));
  return {...template,configure:false,configured:true,node:existing??draft,pending,caption,unit,
    bindingKey:template.key+'@'+JSON.stringify([identity,draft.params])};
}

// Enumerate every consumer, including several independently created property
// nodes that refer to the same underlying value and viewer-only bindings.
export function providerUsers(graph,field,workspace){
  const roots=field.property?graph.lab.nodes.filter(n=>n.op==='property'&&n.refs.object===field.property.node&&
    n.params.key===field.property.key).map(n=>n.id):field.node.id?[field.node.id]:[];
  const ids=new Set();
  for(const root of roots)graph.walk(root,graph.users,ids);
  const labels=new Set([...ids].filter(k=>!roots.includes(k)).map(k=>graph.items.get(k)?.name).filter(Boolean));
  for(const view of workspace?.views??[]){
    if(Object.values(view.bindings??{}).some(b=>[b,...b.also??[]].some(x=>ids.has(x.id)||ids.has(x.when)||graphicReferences(x).some(id=>ids.has(id))))||
       view.display?.paths?.some(p=>[p.quantity,p.highlight,...graphicReferences(p)].some(id=>ids.has(id)))||
       Object.values(view.tracks??{}).some(t=>ids.has(t.interval)))
      labels.add(view.name+' (graphics)');
  }
  return [...labels];
}
export function materialize(lab,field,graph,index) {
  if(field.configure)throw Error('Set the inputs before adding this calculation.');
  if(field.study){
    const {metadata,payload,resolve}=field.study;
    const {params,run}=payload??resolve();
    if(run.revision!==metadata.revision||run.source!==metadata.source)throw Error('Study revision changed. Refresh the catalog.');
    const node=makeNode(key('study'),field.node.op,{name:field.node.name,params});
    const match=lab.nodes.find(n=>n.origin?.revision===run.revision&&n.origin.quantity===metadata.quantity&&
      n.origin.fingerprint===channelKey(node)&&n.origin.fingerprint===channelKey(n));
    if(match)return match.id;
    publishChannel(lab,node,run,metadata.quantity);
    index?.record(node);
    return node.id;
  }
  if(field.node.id)return field.node.id;
  const node=structuredClone(field.node);
  const rebound=new Map();
  const resolve=refs=>{
    for(const [k,id] of Object.entries(refs))if(rebound.has(id))refs[k]=rebound.get(id);
  };
  for(const input of field.pending??[]){
    const dependency=structuredClone(input);
    resolve(dependency.refs);
    const existing=existingProvider(lab,dependency,index);
    if(!existing){lab.nodes.push(dependency);index?.record(dependency);}
    else rebound.set(input.id,existing.id);
  }
  resolve(node.refs);
  const existing=existingProvider(lab,node,index);
  if(existing)return existing.id;
  const owners=Object.values(node.refs).map(id=>(graph.items.get(id)??(index?index.byId.get(id):lab.nodes.find(n=>n.id===id)))?.name);
  node.id=key('field');node.provider=true;
  node.name=named(field.caption??(node.op==='property'?node.name:node.name+' · '+owners.join(' → ')));
  lab.nodes.push(node);
  index?.record(node);
  return node.id;
}

// Normal graph nodes, including intermediate gates, remain usable in formulas,
// studies and grids. Apply the duration test *after* intersecting all conditions.
export function defineAccess(project,options,insertId) {
  const graph=buildGraph(project), lab=structuredClone(graph.lab);
  const {from,to,name,mask=0,maxRangeKm=0,light='any',extra='',seconds=0,period}=options;
  const pair=[from,to].map(id=>graph.objects.get(id));
  if(!pair.every(o=>o?.record||o?.point)||from===to)throw new Error('Choose two different endpoints.');
  const satellite=pair.find(n=>n.record)?.id,point=pair.find(n=>n.point)?.id;
  if(!satellite)throw new Error('Choose at least one spacecraft.');
  if(!['any','sunlit','eclipse','penumbra'].includes(light))throw new Error('Invalid illumination condition.');
  if(!Number.isFinite(mask)||mask<0||mask>=90)throw new Error('Choose a minimum elevation from 0 to less than 90 degrees.');
  if(!name?.trim())throw new Error('Name this relationship.');
  const id=options.id??insertId??key('access'),base=named(name).slice(0,65);
  if(insertId&&(options.id||graph.items.has(insertId)))throw Error('Choose a new access ID.');
  const before=lab.nodes.find(n=>n.id===id);
  if(options.id&&!before?.relationship)throw new Error('Choose an existing access relationship.');
  const members=[];
  function part(suffix,op,label,refs,params) {
    const component=makeNode(id+'-'+suffix,op,{refs,params,name:base+' · '+label});
    component.owner=id;members.push(component);return component.id;
  }
  const geometry=part('geometry','access','Line of sight',{from,to},{mask:0,maxRangeKm});
  let gate=geometry;
  const gates=[gate];
  function add(suffix,source){
    gates.push(source);
    gate=part('and-'+suffix,'and','Intersect '+suffix,{a:gate,b:source});
  }
  for(const [i,key] of [from,to].entries()){
    const fixed=project.workspace?.constraints?.[key];
    if(fixed&&(fixed.mask||fixed.maxRangeKm||fixed.horizon)){
      add('endpoint'+i,part('endpoint'+i,'access',pair[i].name.slice(0,30)+' constraints',{from,to},
        {mask:fixed.mask??0,maxRangeKm:fixed.maxRangeKm??0}));
      members.find(n=>n.id===id+'-endpoint'+i).limitOwner=key;
    }
  }
  if(point) {
    const angle=part('elevation','elevation','Elevation',{from:point,to:satellite});
    const limit=part('limit','constant','Minimum elevation',{}, {value:mask,unit:'°'});
    add('elevation',part('mask','compare','Above mask',{a:angle,b:limit}));
  }
  if(light!=='any')add('lighting',part('light',light,operations[light].label,{satellite}));
  if(extra){
    if(!isEvent(graph.objects.get(extra))||graph.walk(extra).has(id))throw new Error('Choose an independent condition or interval.');
    add('condition',extra);
  }
  if(period){
    if(!Number.isSafeInteger(period.start)||!Number.isSafeInteger(period.end)||period.start<project.start||
      period.end>project.end||period.start>=period.end)throw new Error('Choose a valid access period within the scenario.');
    add('period',part('period','window','Analysis period',{}, {startSeconds:(period.start-project.start)/1000,endSeconds:(period.end-project.start)/1000}));
  }
  const relationship=makeNode(id,'minDuration',{refs:{source:gate},params:{seconds},name:named(name)});
  relationship.relationship={from,to,light,extra,gates,period:!!period};
  // Validation also rejects deletion of an intermediate still referenced by an external user.
  lab.nodes=lab.nodes.filter(n=>n.id!==id&&n.owner!==id);
  lab.nodes.push(...members,relationship);
  buildGraph({...project,lab});
  return {lab,id};
}
export function readAccess(project,id){
  return accessSpec(project,buildGraph(project),id);
}
// Apply to a working copy. Rebuild managed gates in the same transaction.
export function setEndpointLimits(next,id,values){
  const endpoint=buildGraph(next).objects.get(id);
  if(!endpoint?.point&&!endpoint?.record)throw Error('Choose a station or spacecraft.');
  if(endpoint.record&&(values.mask||values.horizon))throw Error('Set elevation and horizon on a location.');
  next.workspace??={};
  next.workspace.constraints??={};
  next.workspace.constraints[id]=structuredClone(values);
  for(const row of next.lab?.nodes??[]){
    if(row.relationship&&[row.relationship.from,row.relationship.to].includes(id))
      next.lab=defineAccess(next,readAccess(next,row.id)).lab;
  }
}

// A style carries a portable calculation template and object roles. A generated
// report binds its own copies so editing a second pair cannot change the first.
export function reportStyle(project,reportId,name) {
  const g=buildGraph(project),report=g.lab.reports.find(r=>r.id===reportId);
  if(!report||!name?.trim())throw new Error('Choose a report and give its style a name.');
  const deps=g.walk(reportId);
  // Keep an attached object editable when the report only uses one of its outputs.
  const children=new Map();
  for(const node of g.lab.nodes)if(node.owner){
    if(!children.has(node.owner))children.set(node.owner,[]);
    children.get(node.owner).push(node.id);
  }
  for(const id of deps){
    const n=g.objects.get(id);
    if(n?.owner)deps.add(n.owner);
    for(const k of children.get(id)??[])deps.add(k);
    for(const k of g.inputs.get(id)??[])deps.add(k);
  }
  const roles=[...g.objects.values()].filter(n=>deps.has(n.id)&&!n.op&&n.type!=='body')
    .map(({id,name,type})=>({id,name,type}));
  const nodes=g.lab.nodes.filter(n=>deps.has(n.id));
  const selection=report.selection&&structuredClone(report.selection);
  if(selection){
    for(const k of ['start','end'])if(selection[k]!=null)selection[k]-=project.start;
    if(selection.instants)selection.instants=selection.instants.map(t=>t-project.start);
  }
  return structuredClone({version:1,id:key('style'),name:named(name),roles,nodes,report:{...report,selection}});
}
export function bindStyle(project,style,bindings,name) {
  if(style?.version!==1||!Array.isArray(style.nodes)||!Array.isArray(style.roles))throw new Error('Unsupported report style.');
  const g=buildGraph(project),lab=structuredClone(g.lab),id=key('report');
  const map=new Map(),names=new Map();
  for(const role of style.roles){
    const obj=g.objects.get(bindings[role.id]);
    if(!obj||obj.type!==role.type)throw new Error('Bind a compatible object for '+role.name+'.');
    map.set(role.id,obj.id);names.set(role.name,obj.name);
  }
  for(const node of style.nodes)map.set(node.id,key('component'));
  for(const node of style.nodes)if(node.owner&&map.has(node.owner)&&node.id.startsWith(node.owner+'-'))
    map.set(node.id,map.get(node.owner)+node.id.slice(node.owner.length));
  const ref=k=>map.get(k)??k;
  const label=s=>named([...names].reduce((v,[a,b])=>v.replaceAll(a,()=>b),s));
  for(const source of style.nodes){
    const n=structuredClone(source);
    // Portable sampled fields retain their physical samples and provenance
    // but cannot claim to be generated by a different spatial definition.
    delete n.sampleSource;
    if(n.live?.group){n.live.source=ref(n.live.source);n.live.role=ref(n.live.role);}
    n.name=label(n.name);n.id=ref(n.id);
    for(const k of Object.keys(n.refs))n.refs[k]=ref(n.refs[k]);
    if(n.owner&&map.has(n.owner))n.owner=ref(n.owner);
    else delete n.owner;
    if(n.device)for(const k of ['parent','target','availability','command','reference'])n.device[k]=ref(n.device[k]);
    if(n.chain)remapChain(n.chain,ref);
    if(n.op==='downlinkRate')for(const k of ['txAntenna','rxAntenna','rfSignal','rfChannel','rfEnvironment'])if(n.refs[k])n.downlink[k+'Id']=n.refs[k];
    if(n.relationship){
      for(const k of ['from','to','extra'])n.relationship[k]=ref(n.relationship[k]);
      n.relationship.gates=n.relationship.gates.map(ref);
    }
    lab.nodes.push(n);
  }
  const r=structuredClone(style.report);
  r.id=id;r.name=named(name||label(style.name));r.channels=r.channels.map(ref);
  if(r.chart){
    if(r.chart.x)r.chart.x=ref(r.chart.x);
    if(r.chart.columns)r.chart.columns=Object.fromEntries(Object.entries(r.chart.columns).map(([k,v])=>[ref(k),v]));
  }
  if(r.selection){
    for(const k of ['intervalId','timeId','peakId','groupId'])if(r.selection[k])r.selection[k]=ref(r.selection[k]);
    for(const k of ['start','end'])if(r.selection[k]!=null)r.selection[k]+=project.start;
    if(r.selection.instants)r.selection.instants=r.selection.instants.map(t=>t+project.start);
  }
  lab.reports.push(r);
  buildGraph({...project,lab});
  return {id,lab};
}
