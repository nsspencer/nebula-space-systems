// A read-only projection of the live dependency graph. Editors keep ownership
// of validation. Descriptors store identifiers and data, never evaluator closures.
import {readoutReferences,graphicReferences} from './workspace-view.mjs';
import {operations} from './component-catalog.mjs';
import {fieldsFor} from './studio-catalog.mjs';
import {paramUnit,paramRef,nativeParameters} from './studio-data.mjs';
import {propertyRows} from './studio-data-tools.mjs';
import {trajectoryBounds} from './trajectory.mjs';
import {buildGraph} from './lab-engine.mjs';
import {labTradeOptions} from './lab-trade.mjs';
import {linkField} from './studio-links.mjs';
import {makeNode} from './studio-script.mjs';
import {revisionKey,channelKey} from './run-manifest.mjs';
import {inspectPathLimits} from './station-horizon.mjs';
import {scheduleSource,scheduleRefs} from './schedule-state.mjs';

export const graphicPages=Object.freeze(['2D Graphics','3D Graphics']);
// The inspector and editor share the same routing decision. An adaptive
// link owns its generated channels, so those channels lead back to the link.
export function propertyTarget(n,graph){
  const id=n?.id;
  if(n?.relationship)return {tool:'access',id};
  if(n?.chain)return {tool:'chain',id};
  if(n?.op==='rfAntenna')return {tool:'antenna',id};
  if(n?.op==='vehicleBus')return {tool:'vehicle-systems',id};
  if(n?.hardware)return {tool:'rf-equipment',id};
  if(n?.owner&&graph.items.get(n.owner)?.chain?.mode==='adaptive')return {tool:'chain',id:n.owner};
  if(n?.device)return {tool:'device',id};
  if(n?.coverageId&&n.type==='grid')return {tool:'spatial',id};
  return {tool:'properties',id};
}
export function inspectorPages(n,graph){
  if(propertyTarget(n,graph).tool!=='properties')return [];
  const pages=['Basic'];
  if(n.figure)pages.push('Metric');
  if(n.record){
    const orbit=n.record[16];
    pages.push('Orbit','Propagator');
    if(orbit?.propagator==='advanced'&&!orbit.samples)pages.push('Force inputs');
    if(orbit?.kind==='ideal')pages.push('Mission sequence');
    pages.push('Attitude');
    if(orbit)pages.push('Pointing program','Attitude history');
  }
  if(n.point)pages.push('Environment','Position');
  if(n.record||n.point){
    pages.push('Constraints',...graphicPages);
    if(n.record)pages.push('Track & model');
    pages.push('Data graphics');
  }
  if(n.live||n.external||n.op)pages.push(n.external&&!n.live?'External provider':'Definition');
  return [...pages,'Data'];
}
const dedup=xs=>[...new Set(xs.filter(Boolean))];
// Components and event flags are projected to scalars by studio-fields. A
// definition, report or owner must first supply a concrete quantity.
const destinations=Object.freeze({quantity:'Reusable scalar',report:'Report or graph',formula:'Custom formula',
  threshold:'Event & timeline',map:'Spatial analysis',graphics:'Dynamic graphics',annotation:'Viewer readout',trade:'Objective & constraints'});
export function quantityDestinations(n){
  return n?.op&&['scalar','vector','condition','interval'].includes(n.type)?destinations:null;
}
export function quantityActions(n){
  return quantityDestinations(n)?['useQuantity','readout']:[];
}
const categories={grid:'Spatial analysis',group:'Group',body:'Celestial body',report:'Report',satellite:'Spacecraft',
  point:'Location',condition:'Condition',interval:'Interval',coverage:'Coverage definition',figure:'Figure of merit',
  output:'Coverage output',vector:'Vector',scalar:'Scalar',view:'Viewer',scenario:'Scenario',experiment:'Saved analysis'};
const studyNames={clock:'Clock profile',engineering:'Engineering mission',pnt:'Navigation study',radiation:'Radiation study',vehicleSystems:'Systems preferences'};
export function objectKind(n){
  if(n.domain==='resource-schedule')return 'Resource schedule';
  if(n.domain&&Object.hasOwn(studyNames,n.domain))return studyNames[n.domain];
  return n.hardware||n.op==='rfAntenna'||n.op==='vehicleBus'?operations[n.op].label:
    n.device?'Instrument · '+n.device.kind:n.relationship?'Access':n.chain?(n.chain.mode==='adaptive'?'RF link':'Chain'):
    n.figure?'Figure of merit':n.point?.geometry?.kind??categories[n.type]??n.type;
}
function validity(p,n,items){
  if(n.window)return n.window;
  if(n.record){
    const {analysisStart,end}=trajectoryBounds(n.record);
    return {start:Math.max(p.start,analysisStart),end:Math.min(p.end,end),context:'Trajectory availability in the scenario. The element epoch is separate.'};
  }
  if(n.op==='measurements'&&n.samples?.length)
    return {start:n.samples[0][0],end:n.samples.at(-1)[0],context:'Measurement span · '+n.params.interpolation+' · outside '+n.params.outside};
  const defined=n.definition??(n.coverageId&&items.get('coverage:'+n.coverageId)?.definition);
  const window=defined?.window??n.selection??(n.type==='experiment'?n.effective:null);
  if(window&&(Number.isFinite(window.start)||Number.isFinite(window.end)))
    return {start:window.start??p.start,end:window.end??p.end,context:'Configured window. Filters may exclude individual times.'};
  const bus=n.op==='vehicleBus'?n:n.refs?.bus?items.get(n.refs.bus):null;
  if(bus?.op==='vehicleBus'){
    const start=p.start+Math.round((bus.params.offsetS||0)*1000);
    return {start,end:bus.params.spanS?Math.min(p.end,start+Math.round(bus.params.spanS*1000)):p.end,context:'Spacecraft systems run'};
  }
  const obs=n.external??n.point?.environment;
  return {start:obs?.from??obs?.start??p.start,end:obs?.until??obs?.end??p.end,
    context:obs?'Declared validity':'Scenario bounds. Physical availability and gaps are evaluated at sample time.'};
}
const sourceOf=n=>n.external?[n.external.source,n.external.revision].filter(Boolean).join(' · '):
  n.sampleSource?'Saved samples from '+n.sampleSource:n.live?'Linked to '+n.live.source:
  n.op==='measurements'?n.params.source:n.record?n.record[16]?.provider??n.record[16]?.propagator??'SGP4 elements':
  n.point?.environment?.source??(n.op?operations[n.op].label:'Scenario settings');
function frameOf(n){
  if(n.frame)return {frame:n.frame,outputFrame:n.frame};
  // Cartesian design inputs retain the user's epoch axes. The propagated
  // states and vectors used in the calculation graph share a TEME basis.
  if(n.record)return {frame:'TEME',inputFrame:n.record[16]?.definition?.frame??'TEME',outputFrame:'TEME'};
  if(n.op==='centralOrbit')return {frame:'TEME',inputFrame:'EME2000',outputFrame:'TEME'};
  if(n.op==='fixedVector'||n.op==='axis')
    return {frame:'TEME',inputFrame:n.params?.frame??'RIC',outputFrame:'TEME'};
  const frame=n.external?.frame??n.params?.frame??(n.point?'WGS84 geodetic':
    n.type==='vector'?'TEME':['eopPosition','eopVelocity'].includes(n.op)?'ECEF':'');
  return {frame,outputFrame:frame};
}
export function registry(p,g=buildGraph(p),studyOutputs=[]){
  const items=new Map(g.items),w=p.workspace??{};
  const special=(id,name,type,effective,inputs=[])=>items.set(id,{name,id,type,effective,inputs:dedup(inputs)});
  const templateLinks=new Map(),templateBindings=new Map();
  for(const t of w.objectTemplates?.templates??[])special('@template:'+t.id,t.name,'template',t);
  for(const b of w.objectTemplates?.bindings??[]){
    const source='@template:'+b.templateId;
    const fields=items.get(source)?.effective.fields??[];
    const inherited=fields.map(f=>f.key).filter(key=>!b.overrides.includes(key));
    if(!templateBindings.has(b.id))templateBindings.set(b.id,[]);
    templateBindings.get(b.id).push({source,inherited,overrides:b.overrides});
    if(!inherited.length)continue;
    if(!templateLinks.has(b.id))templateLinks.set(b.id,[]);
    templateLinks.get(b.id).push(source);
  }
  special('@scenario',p.name,'scenario',{epoch:p.epoch,start:p.start,end:p.end,mask:p.mask,
    calculation:w.calculation,units:w.units,timeScale:w.timeScale??'UTC',limits:w.constraints,defaults:w.defaults,graphics:w.graphics,
    vehicleSystems:w.vehicleSystems,radiation:w.radiation,pnt:w.pnt,engineering:w.engineering});
  function viewerLinks(view){
    return [...(view.camera?.observer?[view.camera.observer]:[]),...Object.entries(view.bindings??{}).flatMap(([key,b])=>[key,...[b,...b.also??[]].flatMap(s=>[s.id,s.when,...graphicReferences(s)])].filter(id=>id&&!id.startsWith('@'))),
      ...(view.display?.geometry??[]).flatMap(s=>[s.origin,s.source,s.secondary,s.when,s.frame?.startsWith('named:')?s.frame.slice(6):null,
        ...(s.effects??[]).flatMap(b=>[b.id,b.when,...graphicReferences(b)])]).filter(id=>id&&!id.startsWith('@')),
      ...(view.display?.paths??[]).flatMap(p=>[p.target,p.highlight,p.quantity,...graphicReferences(p)]).filter(id=>id&&!id.startsWith('@')),
      ...(view.display?.blocks??[]).flatMap(readoutReferences),
      ...Object.entries(view.tracks??{}).flatMap(([key,v])=>[key,v.interval]),
      ...Object.keys(view.graphics??{})];
  }
  for(const view of w.views??[])special('@view:'+view.id,view.name,'view',view,viewerLinks(view));
  for(const [i,{view}] of (w.desk?.cameras?.scenes??[]).entries()){
    special('@comparison:'+i,view.name+' · comparison','view',view,viewerLinks(view));
  }
  for(const [k,name] of Object.entries({rfOperations:'Receiver operations',rfStudy:'RF study',spectrum:'Spectrum analyzer',link:'Live footprint'})){
    const s=w[k];if(!s)continue;
    special('@'+k,name,'experiment',s,[s.id,...(s.ids??[]),...(s.sources??[]),s.gate,s.satelliteId&&'sat:'+s.satelliteId,s.pointId&&'point:'+s.pointId]);
  }
  // Adapters name existing studies without copying their state into the lab graph.
  // Only data IDs cross this boundary, never functions or live result buffers.
  function studyObject(id,name,domain,value,owner,refs,offset=0,duration=0,frame=''){
    const start=p.start+Math.round(offset*1000),end=duration?start+Math.round(duration*1000):p.end;
    items.set(id,{id,name,type:'experiment',domain,effective:value,owner,frame,refs,
      inputs:dedup([owner,...Object.values(refs)]),window:{start,end,context:
        start<p.start||end>p.end?'Outside scenario bounds':'Configured study window'}});
  }
  for(const item of w.schedules??[])studyObject(scheduleSource(item.id),item.name,'resource-schedule',
    item.recipe,null,scheduleRefs(item.recipe),0,0,'Resource schedule · UTC');
  for(const clock of w.pnt?.clocks??[])
    studyObject('@clock:'+clock.id,clock.name,'clock',clock,null,{},0,0,'Clock reference');
  for(const s of w.pnt?.studies??[]){
    const refs={local:s.installationId||'@clock:'+s.local,reference:'@clock:'+s.reference};
    if(s.peer)refs.peer=s.peer;
    if(s.guide)refs.guide=s.guide;
    if(s.source==='scenario')s.transmitters.forEach((key,i)=>refs['transmitter '+(i+1)]=key);
    studyObject('@pnt:'+s.id,s.name,'pnt',s,s.receiver,refs,s.offsetS,s.durationS,'Receiver body / navigation');
  }
  for(const [key,s] of Object.entries(w.radiation??{})){
    const owner='sat:'+key,refs=Object.fromEntries(s.compare.map((v,i)=>['comparison '+(i+1),'sat:'+v]));
    studyObject('@radiation:'+key,'Radiation · '+(items.get(owner)?.name??key),'radiation',s,owner,refs,s.offset,s.duration);
  }
  for(const [key,s] of Object.entries(w.vehicleSystems??{})){
    const owner='sat:'+key;
    studyObject('@vehicleSystems:'+key,'Systems · '+(items.get(owner)?.name??key),'vehicleSystems',s,owner,{});
  }
  const mission=w.engineering;
  if(mission){
    const o=mission.operations,refs={};
    if(mission.installationId)refs.installation=mission.installationId;
    for(const role of ['beacons','stations'])for(const site of Array.isArray(o[role])?o[role]:[])
      if(site?.sourceId)refs[role+' · '+site.id]='point:'+site.sourceId;
    if(mission.fleet?.settings?.enabled&&Array.isArray(mission.fleet.members)){
      const members=mission.fleet.members.filter(m=>m?.enabled);
      const used=new Set([mission.spacecraft,...members.map(m=>m.spacecraft)]);
      for(const [i,m] of members.entries()){
        const id=m.spacecraft||p.records.find(r=>!used.has(r[0]))?.[0];
        if(id){refs['fleet '+(i+1)]='sat:'+id;used.add(id);}
      }
    }
    studyObject('@engineering','Mission engineering','engineering',mission,mission.spacecraft?'sat:'+mission.spacecraft:null,
      refs,o.timing?.offsetS,o.timing?.durationS);
  }
  for(const v of w.explorations??[])special('@analysis:'+v.id,v.name,'experiment',v,[v.y,v.x,v.interval]);
  const incoming=new Map(),outgoing=new Map(),names=new Map(),children=new Map();
  for(const n of items.values()){
    names.set(n.name,(names.get(n.name)??0)+1);
    const owner=n.owner??n.device?.parent??n.refs?.parent??n.refs?.device??n.refs?.bus??(n.op==='vehicleBus'?n.refs.satellite:null);
    if(owner&&owner!==n.id){
      if(!children.has(owner))children.set(owner,[]);
      children.get(owner).push(n.id);
    }
    const ids=dedup([...(g.inputs.get(n.id)??n.inputs??[]),owner===n.id?'':owner,...(templateLinks.get(n.id)??[]),n.specialist?.request.source]);
    incoming.set(n.id,ids);
    for(const id of ids){
      if(!outgoing.has(id))outgoing.set(id,[]);
      outgoing.get(id).push(n.id);
    }
  }
  function label(id){
    const n=items.get(id);
    return !n?'Unresolved · '+id:names.get(n.name)>1?n.name+' ['+id+']':n.name;
  }
  function closure(id,edges=incoming){
    const q=[id],found=new Set(q);
    for(const k of q)for(const dep of edges.get(k)??[])if(!found.has(dep)){found.add(dep);q.push(dep);}
    return q.slice(1);
  }
  function impact(ids,{scenarioInputs}={}){
    const roots=dedup(Array.isArray(ids)?ids:[ids]);
    for(const id of roots)if(!items.has(id))throw Error('Missing object '+id);
    const found=new Set(roots);
    // A requested whole-scenario impact includes every time-dependent
    // definition. An edit preview can narrow this to the changed settings.
    if(found.has('@scenario')){
      const affected=scenarioInputs??[...items.keys()].filter(id=>!['template','view'].includes(items.get(id).type));
      for(const id of affected)if(items.has(id))found.add(id);
    }
    for(const k of found)for(const id of outgoing.get(k)??[])found.add(id);
    const affected=[...found].slice(roots.length).map(id=>{
      const n=items.get(id);
      return {id,label:label(id),kind:objectKind(n),domain:n.domain,
        via:incoming.get(id).filter(input=>found.has(input)).concat(found.has('@scenario')&&!incoming.get(id).some(input=>found.has(input))?['@scenario']:[])};
    });
    // Frozen evidence is historical, never a live dependency or a deletion blocker.
    const preserved=(w.desk?.frozen??[]).filter(s=>found.has(s.source)||
      s.run?.dependencies?.some?.(entry=>found.has(entry.id))).map(({id,name,revision})=>({id,name,revision}));
    for(const n of g.lab.nodes){
      if(!n.origin||n.specialist)continue;
      const run=g.lab.publications[n.origin.revision];
      if(run.dependencies.some(dep=>found.has(dep.id)))preserved.push({id:n.id,name:n.name,
        revision:run.revision,source:run.source,modified:n.origin.fingerprint!==channelKey(n)});
    }
    return {roots,affected,preserved};
  }
  function revision(id){
    // Hash resolved member inputs. A renamed or partly overridden template
    // does not invalidate a calculation with unchanged physical inputs.
    const keys=[id,...closure(id).filter(k=>items.get(k)?.type!=='template')];
    return revisionKey(JSON.stringify([p.epoch,p.start,p.end,keys.map(k=>{
      const n=items.get(k);
      return [k,n?.effective??n??null,w.constraints?.[k]];
    })]));
  }
  let axes;
  const study=()=>axes??=labTradeOptions(g);
  const fieldMemo=new Map();
  const samples=new Map(),bounds=new Map();
  function providerBounds(id,n){
    if(bounds.has(id))return bounds.get(id);
    const measure=n.op==='measurements',external=n.external;
    if(measure){
      const csv=n.params.csv.trim();
      const time=line=>{
        const t=line?.split(/[,;\t]/)[0]?.trim().replace(' ','T').replace(/z$/i,'');
        return Date.parse(t+'Z');
      };
      const first=csv.replace(/^(time|timestamp|utc|epoch)\b[^\n]*\n\s*/i,'');
      samples.set(id,{start:time(first.slice(0,32)),end:time(csv.slice(csv.lastIndexOf('\n')+1))});
    }
    const span=samples.get(id)??validity(p,n,items);
    const limits={start:Math.max(external?.from??-Infinity,span.start),end:Math.min(external?.until??Infinity,span.end)};
    // A checked external formula or threshold is missing if any input is
    // missing. Intersect hard bounds only. A held series extends past its CSV.
    if(external)for(const ref of Object.values(n.refs??{})){
      const dep=items.get(ref);
      if(!dep?.external&&!(dep?.op==='measurements'&&dep.params.outside==='missing'))continue;
      const inner=providerBounds(ref,dep);
      limits.start=Math.max(limits.start,inner.start);
      limits.end=Math.min(limits.end,inner.end);
    }
    bounds.set(id,limits);
    return limits;
  }
  function provider(id){
    const n=items.get(id);
    if(!n?.op)throw Error('Choose a calculation output.');
    const origin=n.origin,frozen=origin&&g.lab.publications[origin.revision];
    const measure=n.op==='measurements',external=n.external;
    const behavior=n.specialist?'live study':origin&&origin.fingerprint!==channelKey(n)?'edited copy':
      measure?'frozen samples':origin&&(n.op==='constant'||origin.domain==='table')?'frozen value':origin?'copied model':'live';
    return {id,name:label(id),group:operations[n.op].group,unit:g.unit(id),type:n.type,operation:n.op,
      domain:origin?.domain??(external?'external':operations[n.op].group),
      source:origin?.source??external?.source??sourceOf(n),quantity:origin?.quantity,
      revision:origin?.revision??external?.revision??revision(id),behavior,
      ...(n.specialist&&{state:n.specialistState,reason:n.specialistReason,request:n.specialist.request}),
      referenceOrbit:frozen?.settings?.referenceOrbit,frame:n.params?.frame??frameOf(n).frame,
      ...providerBounds(id,n),
      interpolation:measure?n.params.interpolation:'evaluated',outside:measure?n.params.outside:'missing',
      gapSeconds:measure?n.params.gapSeconds:undefined};
  }
  function available(owner,partner){
    if(!items.has(owner)){
      const open=studyOutputs.filter(f=>f.owner===owner);
      if(open.length&&!partner)return open;
      throw Error('Select an object.');
    }
    if(partner&&!g.objects.has(partner))throw Error('Choose a valid partner.');
    const all=[],seen=new Set();
    function add(source,f){
      const id=f.node.id;
      const key=id?'component:'+id:f.key;
      if(seen.has(key))return;
      seen.add(key);
      all.push({...f,key,owner:source});
    }
    for(const f of quantities(owner,partner))add(owner,f);
    for(const node of g.lab.nodes){
      add(node.id,{key:'component:'+node.id,caption:label(node.id),unit:g.unit(node.id),node:g.items.get(node.id),
        group:node.origin?.domain??(node.external?'External':objectKind(g.items.get(node.id))),
        description:[node.origin?.quantity,node.params.source,node.params.frame,node.params.interpolation,node.origin?.revision].filter(Boolean).join(' · ')});
    }
    for(const n of items.values()){
      if(!['scenario','coverage','grid','report','figure','output'].includes(n.type)||n.id===owner)continue;
      for(const f of quantities(n.id))if(!f.node.id)add(n.id,f);
    }
    for(const f of studyOutputs)add(f.owner,f);
    return all;
  }
  function fieldMetadata(f){
    if(f.study)return f.study.metadata;
    if(f.node.id)return provider(f.node.id);
    const n=items.get(f.owner),span=validity(p,n,items),link=f.node.live,source=link?.source??f.owner;
    let start=span.start,end=span.end;
    const refs=Object.values(f.node.refs);
    for(const id of refs){
      const obj=items.get(id);
      if(obj){const s=validity(p,obj,items);start=Math.max(start,s.start);end=Math.min(end,s.end);}
    }
    return {id:f.key,name:f.caption??f.node.name,group:f.group,unit:f.unit,type:f.node.type,operation:f.node.op,
      domain:objectKind(n),source,revision:revisionKey(revision(source),JSON.stringify(f.node),...refs.map(revision)),
      behavior:'live',frame:frameOf(f.node).frame,start,end,interpolation:link?.stat==='samples'?'exact':
        link?.stat?'aggregate':'evaluated',outside:'missing'};
  }
  function catalog(query='',owner,partner){
    const terms=query.toLowerCase().split(/\s+/).filter(Boolean);
    const rows=[];
    for(const field of owner?available(owner,partner):[...g.lab.nodes,...studyOutputs]){
      const value=owner||field.study?{...fieldMetadata(field),key:field.key,owner:field.owner}:provider(field.id);
      if(terms.length){
        const text=Object.values(value).join(' ').toLowerCase();
        if(!terms.every(t=>text.includes(t)))continue;
      }
      rows.push(value);
    }
    return rows;
  }
  function describe(id){
    const n=items.get(id);
    if(!n)throw Error('Missing object '+id);
    const source=sourceOf(n),spec=operations[n.op],frames=frameOf(n);
    const schema=[...nativeParameters(n).map(f=>({...f,path:f.key})),...(spec?.params??[]).map(field=>{
      const driver=n.refs?.[paramRef(field.key)];
      return {path:field.key,label:field.label,type:field.type,options:field.options,driver,min:field.min,max:field.max,frame:frames.inputFrame,
        unit:paramUnit(n,field.key,g.unit),value:n.params?.[field.key]??n.downlink?.[field.key]??field.default};
    })];
    const params=new Map(schema.map(s=>[s.path,s]));
    const rows=propertyRows(g,[n]).slice(1).map(row=>{
      const path=row[3],direct=path.replace(/^(settings|params)\./,'');
      const f=params.get(direct);
      return {path,label:f?.title??f?.label??row[4],value:row[5],unit:f?.unit||row[6],reference:row[7]||undefined,
        ...(f&&{driver:f.driver,min:f.min,max:f.max,options:f.options,frame:f.frame,reason:f.inactive}),
        ...(n.record&&path.startsWith('model.definition.')&&{frame:frames.inputFrame})};
    });
    const paths=new Set(rows.map(r=>r.path.replace(/^(settings|params)\./,'')));
    for(const field of schema)if(!paths.has(field.path))rows.push(field);
    return {id,name:n.name,caption:label(id),kind:objectKind(n),type:n.type,operation:n.op,
      owner:n.owner??n.device?.parent??n.refs?.parent,domain:n.domain,
      revision:revision(id),unresolved:incoming.get(id).filter(k=>!items.has(k)),
      pathLimits:g.items.has(id)?inspectPathLimits(p,g,id):[],
      ...(n.op&&{provider:provider(id)}),
      unit:n.op?g.unit(n.id):n.figure?.unit??'',source,...frames,validity:validity(p,n,items),epoch:n.record?.[2]??p.epoch,
      inputs:incoming.get(id),users:outgoing.get(id)??[],children:children.get(id)??[],
      ...(templateBindings.has(id)&&{templates:templateBindings.get(id)}),
      ...(n.type==='template'&&{template:n.effective}),
      ports:Object.entries(n.refs??{}).map(([port,ref])=>({port,ref,name:label(ref),type:items.get(ref)?.type})),
      properties:rows,axes:study().inputs.filter(f=>f.node===id&&!f.internal).map(f=>f.key),
      outputStatistics:study().outputs.find(f=>f.node===id)?.stats};
  }
  function quantities(id,partner){
    const cacheKey=id+'|'+(partner??'');
    if(fieldMemo.has(cacheKey))return fieldMemo.get(cacheKey);
    const n=items.get(id);
    if(!n)throw Error('Select an object.');
    const providers=g.objects.has(id)?fieldsFor(g,id,partner,{components:false}):[];
    // Linked aggregates retain the authored source, interval and grid. Keep the
    // raw column available for studies that need an independently sampled series.
    function live(source,caption,unit,description,extra={}){
      const node=linkField('',caption,{source,...extra});
      providers.push({node,key:['linked',source,extra.column,extra.stat].filter(Boolean).join(':'),
        caption,group:'Linked results',unit,description});
    }
    if(id==='@scenario'){
      const node=makeNode('','elapsed',{name:'Elapsed scenario time'});
      providers.push({node,key:'elapsed',caption:node.name,group:'Scenario clock',unit:'s',description:'Elapsed seconds from the start of this scenario.'});
    }
    const result=n.output?items.get(n.figureId?'figure:'+n.coverageId+':'+n.figureId:'coverage:'+n.coverageId):n;
    if(result?.definition)live(result.id,label(result.id)+' · Instantaneous coverage','%',
      'Current percentage from the coverage series. Outside the definition window the value is missing.');
    if(result?.figure)live(result.id,label(result.id)+' · '+result.figure.statistic,result.figure.unit,
      'Summary across locations and the authored coverage window. Recomputed after edits and for each study case.');
    if(n.type==='grid'&&n.coverageId){
      const unit=({duration:'s',coverage:'%',longestGap:'s',count:'events'})[n.stat]??
        (['interval','condition'].includes(items.get(n.component)?.type)?'1':g.unit(n.component));
      live(id,label(id)+' · '+(n.space??'mean'),unit,'Spatial reduction over the configured sites using the grid’s time statistic.');
    }
    const seen=new Set(providers.map(f=>f.node.id).filter(Boolean));
    const append=(k,group)=>{
      const obj=g.objects.get(k);
      if(!obj?.op||seen.has(k))return;
      seen.add(k);
      providers.push({node:obj,key:'component:'+k,caption:label(k),group,unit:g.unit(k),
        description:[operations[obj.op].label,sourceOf(obj),obj.params?.formula].filter(Boolean).join(' · ')});
    };
    append(id,'Output');
    if(n.domain)for(const node of g.lab.nodes)if(node.origin?.source===id)append(node.id,'Published quantities');
    for(const k of n.channels??[])append(k,'Report columns');
    for(const k of n.channels??[]){
      const type=items.get(k)?.type;
      if(!['vector','scalar'].includes(type))continue;
      for(const stat of ['samples','mean','min','max','count']){
        live(id,label(k)+(type==='vector'?' · magnitude':'')+' · '+stat,stat==='count'?'1':g.unit(k),
          stat==='samples'?'Values only at the report’s original sample times. Match the time step or use the raw column.':
          'Statistic over finite values at the original report times. The value is constant within the report window.',{column:k,stat});
      }
    }
    for(const k of children.get(id)??[])append(k,'Owned quantities');
    for(const k of incoming.get(id)??[])append(k,'Inputs');
    for(const k of closure(id,outgoing))append(k,'Dependent quantities');
    for(const k of closure(id))append(k,'Upstream quantities');
    fieldMemo.set(cacheKey,providers);return providers;
  }
  function exportRows(id){
    const d=describe(id);
    return [['Object ID','Object','Class','Source','Frame','Parameter','Name','Value','Unit','Lower','Upper','Driven by','Linked object','Inactive reason','Input frame','Output frame'],
      ...d.properties.map(f=>[id,d.name,d.kind,d.source,f.frame??d.frame,f.path,f.label,f.value,f.unit,f.min,f.max,
        f.driver&&label(f.driver),f.reference,f.reason,d.inputFrame,d.outputFrame])];
  }
  return {items,graph:g,label,describe,quantities,study,exportRows,impact,revision,provider,catalog,available,fieldMetadata,
    children:id=>[...(children.get(id)??[])],
    links:(id,reverse=false,recursive=false)=>recursive?closure(id,reverse?outgoing:incoming):(reverse?outgoing:incoming).get(id)??[],
    find:(query='',kind='')=>{
      const terms=query.trim().toLowerCase().split(/\s+/);
      return [...items.values()].filter(n=>(!kind||objectKind(n)===kind)&&terms.every(t=>
        [n.id,n.name,n.type,n.op,objectKind(n),sourceOf(n)].join(' ').toLowerCase().includes(t)));
    }};
}
