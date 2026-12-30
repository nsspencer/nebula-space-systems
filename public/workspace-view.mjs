import {conversionFactor} from './unit-catalog.mjs';
import {cross as vectorCross,dot as vectorDot} from './component-math.mjs';
// The main WebGL renderer is shared by Studio, Live and Ride. Keep the
// hardware preference local, outside portable scenarios and undo history.
const earthMemoryKey='orbital-earth-memory';
export function earthMemoryPreference(host=globalThis){
  let saved='auto';
  try{if(host.localStorage?.getItem(earthMemoryKey)==='compact')saved='compact';}catch{}
  const override=new URLSearchParams(host.location?.search).get('earthMemory');
  return {saved,mode:['auto','compact'].includes(override)?override:saved};
}
export function saveEarthMemory(mode,host=globalThis){
  if(!['auto','compact'].includes(mode))throw Error('Choose auto or compact Earth memory.');
  host.localStorage.setItem(earthMemoryKey,mode);
  return earthMemoryPreference(host);
}
// Shared projection of saved views and defaults. No solver dependencies.
// Save view properties and output definitions. Recompute samples on demand.
export const viewDefaults = {
  trails:true,track:true,borders:true,clouds:true,shadows:true,lightning:false,
  stars:true,night:true,satellites:true,locations:true,labels:true,moon:true,grid:true,coasts:true,states:true,
};
export function supportsStudioLayer(projection,key){
  return !(projection==='map'?['stars','shadows','moon']:['night','grid','coasts','states']).includes(key);
}
export function layerEnabled(layers,key){
  return layers?.[key]??(['grid','coasts','states'].includes(key)?layers?.borders:undefined)??viewDefaults[key];
}
export const resultTypes = { curve:'Coverage over time',map:'Figure of merit map',table:'Results by location' };

export const inputFrames = Object.freeze({
  TEME:'TEME',GCRF:'GCRF',EME2000:'EME2000 · J2000',ECEF:'ECEF · orbit settings',ITRF:'ITRF · IAU 2006/2000A',
});
// Defaults seed new definitions. Never reinterpret an existing report's
// implicit search step or recalculate the state of an existing spacecraft.
export function calculationDefaults(project,data=project.workspace?.calculation??{}) {
  const duration=(project.end-project.start)/1000;
  // Limit automatic coarsening of the search lattice on multi-year studies.
  // A saved explicit cadence always wins, even on a much longer interval.
  const {stepSeconds=Math.min(86400,Math.max(30,Math.ceil(duration/30000))),
    eventStep=Math.min(180,Math.max(10,Math.ceil(duration/200000))),
    inputFrame='TEME'}=data;
  return {stepSeconds,eventStep,inputFrame,...(data.environmentId&&{environmentId:data.environmentId}),
    ...(data.boundaryTolerance!=null&&{boundaryTolerance:data.boundaryTolerance})};
}
export function environmentSeed(project){
  const id=project.workspace?.calculation?.environmentId;
  const row=id&&project.records.find(r=>r[0]===id&&r[16]?.propagator==='advanced');
  if(!row?.[16]?.forces)return;
  // Copy the physical environment and integration scheme. Mass, areas,
  // coefficients, recoil and initial uncertainty belong to each vehicle.
  const source=row[16].forces,forces={};
  for(const k of ['gravity','sun','moon','srp','drag','extrapolateDrag','solidTides','relativity',
    'inertialAxes','iau','densityScale','f107','f107a','ap','dut1Seconds','xpArcsec','ypArcsec','weather',
    'eop','rtol','maxStepSeconds','arcDays'])
    if(source[k]!==undefined)forces[k]=structuredClone(source[k]);
  return {name:row[1],forces};
}
export function reportTiming(project,report,byInterval=false) {
  const {stepSeconds,eventStep}=calculationDefaults(project);
  // Retain Studio's finer pass-report cadence until the user sets a preference.
  if(!report&&byInterval&&!project.workspace?.calculation)return {stepSeconds:5,eventStep};
  if(!report)return {stepSeconds,eventStep};
  return {stepSeconds:report.stepSeconds,eventStep:report.selection?.eventStep??(report.selection?10:report.stepSeconds)};
}
// Normalized projects are immutable. Build membership once per appearance revision,
// without copying a group's style into every spacecraft or every saved window.
const ruleIndex=new WeakMap();
function appearanceIndex(p,a){
  const groups=p.lab?.groups;
  let index=ruleIndex.get(a);
  if(index&&index.groups===groups)return index;
  const targets=new Map((groups??[]).map(g=>[g.id,g]));
  const styles=new Map(a.presets.map(s=>[s.id,s]));
  const members=new Map();
  for(const [ruleIndex,rule] of a.rules.entries()){
    const group=targets.get(rule.target),preset=styles.get(rule.preset);
    const label=group?.name??(rule.target==='@locations'?'Locations':'Spacecraft');
    const row={...rule,style:{...preset?.style,...rule.style},ruleIndex,linked:preset,overrides:rule.style,
      label,name:label+(preset?' / '+preset.name:'')};
    for(const id of group?.members??[rule.target]){
      if(!members.has(id))members.set(id,[]);
      members.get(id).push(row);
    }
  }
  index={members,groups};
  ruleIndex.set(a,index);
  return index;
}
// Project loading and portable graphics themes use the same validation rules.
function check(value,message){if(!value)throw Error(message);}
export function named(row,ids) {
  check(typeof row?.id==='string' && /^[\w-]{1,96}$/.test(row.id) && !ids.has(row.id),'Invalid or duplicate workspace ID.');
  ids.add(row.id);
  check(typeof row.name==='string' && row.name.trim() && !/[\x00-\x1f]/.test(row.name) && row.name.length<=100,'Enter a name up to 100 characters.');
  return {id:row.id,name:row.name.trim()};
}
export function markerStyle(entry){
  const out={};
  if(entry.color!=null){
    check(typeof entry.color==='string'&&/^#[a-f0-9]{6}$/i.test(entry.color),'Choose a valid marker color.');
    out.color=entry.color;
  }
  for(const key of ['visible','label'])if(entry[key]!=null){
    check(typeof entry[key]==='boolean','Invalid marker option.');
    out[key]=entry[key];
  }
  if(entry.size!=null){
    check(Number.isFinite(entry.size)&&entry.size>=1&&entry.size<=48,'Use a marker size from 1 to 48 px.');
    out.size=entry.size;
  }
  return out;
}
export function appearance(data){
  const ids=new Set();
  check(data&&Array.isArray(data.presets)&&Array.isArray(data.rules),'Choose a list of presets and rules.');
  const style=s=>{
    check(s&&typeof s==='object'&&!Array.isArray(s)&&Object.keys(s).every(k=>['color','size','label','visible'].includes(k)&&s[k]!=null),'Invalid graphics rule properties.');
    return markerStyle(s);
  };
  const presets=data.presets.map(p=>{
    const fields=style(p?.style);
    check(Object.keys(fields).length,'Choose at least one preset property.');
    return {...named(p,ids),style:fields};
  });
  const rules=data.rules.map(r=>{
    check(typeof r?.target==='string'&&r.target.length,'Choose a graphics target.');
    check(r.view===undefined||typeof r.view==='string'&&r.view.length&&r.projection===undefined,'Choose a window or a projection for each rule.');
    check(r.projection===undefined||['map','globe'].includes(r.projection),'Choose a graphics projection.');
    check(r.preset===undefined||ids.has(r.preset),'Unknown graphics preset.');
    const fields=r.style===undefined?{}:style(r.style);
    check(r.preset||Object.keys(fields).length,'Choose a preset or graphics properties.');
    return {target:r.target,...(r.view&&{view:r.view}),...(r.projection&&{projection:r.projection}),
      ...(r.preset&&{preset:r.preset}),...(Object.keys(fields).length&&{style:fields})};
  });
  return {presets,rules};
}
// A single pass over the original references permits A → B and B → A.
// The older single-member selector remains a compact form for one input.
export function remapGraphicInputs(map,ref,roles){
  const entries=Object.entries(map).map(([from,to])=>{
    const next=ref(from);
    // Moving an origin need not change the original calculation. Its
    // source slot must still exist after rebinding the driver and gate.
    const key=roles&&!roles.has(next)&&roles.has(from)?from:next;
    return [key,to==='@member'?to:ref(to)];
  });
  check(new Set(entries.map(([id])=>id)).size===entries.length,'Choose distinct input roles.');
  return Object.fromEntries(entries);
}
function normalizedInputs(map,primary){
  check(isDict(map),'Provide an input map keyed by spacecraft or location ID.');
  for(const [from,to] of Object.entries(map)){
    check(/^(sat|point):.+/.test(from)&&typeof to==='string'&&(to==='@member'||to.startsWith(from.split(':')[0]+':')&&to.length>from.indexOf(':')+1),
      'Map a spacecraft to a spacecraft or a location to a location.');
    check(from!==primary,'Choose only one replacement for '+from+'.');
  }
  return {...map};
}
const combinedInputs=new WeakMap();
export function graphicsRoles(spec,event=false){
  const primary=event?spec.highlightInput:spec.memberInput,map=event?spec.highlightMap:spec.inputMap;
  if(!map)return primary;
  if(!primary)return map;
  let cached=combinedInputs.get(map);
  if(cached?.primary!==primary){
    cached={primary,value:{...map,[primary]:'@member'}};
    combinedInputs.set(map,cached);
  }
  return cached.value;
}
export function graphicReferences(s){
  return [s.memberInput,s.highlightInput,...Object.entries(s.inputMap??{}).flat(),...Object.entries(s.highlightMap??{}).flat(),
    ...Object.entries(s.whenMap??{}).flat(),...Object.entries(s.conditionMap??{}).flat(),
    ...(s.effects??[]).flatMap(e=>[e.id,e.when,...Object.entries(e.inputMap??{}).flat(),...Object.entries(e.whenMap??{}).flat()])]
    .filter(id=>id&&id!=='@member');
}
export function markerBinding(s){
  return visualBinding(s,false);
}
export const geometryEffects=Object.freeze({color:'Line color',width:'Stroke width',opacity:'Opacity',length:'Guide length',
  turn:'Rotate in frame',turnSecondary:'Rotate second arm',aperture:'Cone half-angle',label:'Append value',highlight:'Highlight',visible:'Require event',pulse:'Pulse'});
export const guideRotationEffect=key=>key==='turn'||key==='turnSecondary';
export function equipmentParent(node){
  return node?.device?.parent??(node?.op==='rfAntenna'?node.refs?.parent:null);
}
export function supportsGeometryEffect(kind,key,node){
  if(kind==='device'&&node?.op==='rfAntenna')return ['visible','opacity','pulse'].includes(key);
  if(key==='turn')return rotatableGuide(kind);
  if(key==='turnSecondary')return kind==='angle';
  if(key==='aperture')return kind==='cone';
  return key!=='length'||!['distance','polyline','device'].includes(kind);
}
function visualBinding(s,geometry){
  const {id,effect,low=0,high=1,from='#62d8ed',to='#ff965a',time='clock',missing='base'}=s;
  check(typeof id==='string'&&id.length&&(geometry?Object.hasOwn(geometryEffects,effect):['color','size','opacity','angle','label','highlight','visible','pulse'].includes(effect))&&
    ['clock','epoch','start'].includes(time)&&['hide','base','muted'].includes(missing)&&
    [from,to].every(c=>typeof c==='string'&&/^#[a-f0-9]{6}$/i.test(c)),geometry?'Invalid geometry effect.':'Invalid marker binding.');
  if(['size','color','angle','opacity','width','length','turn','turnSecondary','aperture'].includes(effect))check(Number.isFinite(low)&&Number.isFinite(high)&&high>low,geometry?'Enter increasing geometry effect limits.':'Enter increasing marker limits.');
  const out={id,effect,low,high,from,to,time,missing};
  if(s.memberInput!=null){
    check(typeof s.memberInput==='string'&&/^(sat|point):.+/.test(s.memberInput),'Choose a valid member input.');
    out.memberInput=s.memberInput;
  }
  if(s.inputMap!==undefined)out.inputMap=normalizedInputs(s.inputMap,s.memberInput);
  if(s.when){
    check(typeof s.when==='string'&&(s.invert==null||typeof s.invert==='boolean'),'Choose a valid graphics condition.');
    out.when=s.when;if(s.invert)out.invert=true;
    if(s.whenMap!==undefined)out.whenMap=normalizedInputs(s.whenMap);
  }else check(!s.invert&&s.whenMap===undefined,'Choose a graphics condition before inverting it or replacing its inputs.');
  if(s.unit!=null){check(typeof s.unit==='string','Choose a display unit.');out.unit=s.unit;}
  if(s.ramp!=null){
    check(['linear','smooth','steps','threshold'].includes(s.ramp),'Invalid graphics interpolation.');
    out.ramp=s.ramp;
    if(s.ramp==='steps'){check(Number.isInteger(s.bands)&&s.bands>=2,'Choose two or more bands.');out.bands=s.bands;}
  }
  if(s.digits!=null){check(Number.isInteger(s.digits)&&s.digits>=1&&s.digits<=15,'Choose 1–15 significant figures.');out.digits=s.digits;}
  if(s.period!=null){check(Number.isFinite(s.period)&&s.period>0,'Enter a positive pulse period.');out.period=s.period;}
  for(const k of ['min','max'])if(s[k]!=null){
    const x=s[k];
    if(effect==='aperture')check(x>0&&x<180,'Use cone half-angles strictly between 0° and 180°.');
    if(effect==='width'||effect==='length')check(x>0,'Stroke width and guide length must be positive.');
    check(Number.isFinite(x)&&(effect!=='size'||x>=1&&x<=48)&&(effect!=='opacity'||x>=0&&x<=100),'Use marker sizes from 1–48 px and opacity from 0–100%.');
    out[k]=x;
  }
  return out;
}
const styleFields=['color','label','size','visible'];
// Per-window marker edits use whole entries, just like configureWorkspace.
// No modification of the originating project or the pane until validation.
export function windowMarkerEdits(view,patch,graph){
  const result={};
  for(const key of ['graphics','bindings']){
    if(!Object.hasOwn(patch,key))continue;
    const edits=patch[key];
    if(edits===null){result[key]={};continue;}
    check(isDict(edits),'Provide a map of '+key+' by target ID.');
    const copy=result[key]={...view[key]};
    for(const [id,value] of Object.entries(edits)){
      const n=graph.items.get(id);
      check(!Object.hasOwn(Object.prototype,id)&&(n?.record||n?.point||
        key==='bindings'&&(n?.type==='group'||Object.hasOwn(markerClasses,id))),'Unknown '+key+' target '+id+'.');
      if(value===null){delete copy[id];continue;}
      check(isDict(value),'Invalid '+key+' entry for '+id+'.');
      if(key==='graphics'){
        check(Object.keys(value).every(k=>styleFields.includes(k)&&value[k]!=null),'Invalid marker property for '+id+'.');
        copy[id]=markerStyle(value);
      }else{
        check(!Object.hasOwn(value,'also')||Array.isArray(value.also)&&value.also.every(s=>isDict(s)&&!Object.hasOwn(s,'also')),
          'Use a flat list of effects for '+id+'.');
        copy[id]={...markerBinding(value),...(value.also?.length&&{also:value.also.map(markerBinding)})};
      }
    }
  }
  return result;
}
export function markerSettings(project,id,view=activeWindow(project),level='window',record,sources,history) {
  const model=record===undefined?project.records.find(r=>'sat:'+r[0]===id)?.[16]:record?.[16];
  const w=project.workspace??{},kind=view.camera.view,style=w.graphics?.[id];
  const base={color:model?.color??(id.startsWith('point:')?'#ffcb8d':'#82e1fc'),visible:true,label:true,size:7};
  if(sources)for(const k of styleFields)sources[k]='Built-in / model';
  if(history)for(const k of styleFields)history[k]=[{scope:'model',value:base[k],source:'Built-in / model'}];
  apply(w.defaults?.[kind],'Scenario','scenario');
  if(level==='scenario')return base;
  function apply(patch,name,scope,rule){
    if(!patch)return;
    for(const k of styleFields)if(patch[k]!=null){
      base[k]=patch[k];
      if(!sources)continue;
      const suffix=rule?' · '+(rule.view?view.name??rule.view:scope):'';
      const direct=rule?.overrides?.[k]!=null;
      sources[k]=rule?(direct?rule.label:rule.name)+suffix:name;
      if(!history)continue;
      if(!rule){history[k].push({scope,value:patch[k],source:name});continue;}
      const meta={scope:'rule',target:rule.target,ruleIndex:rule.ruleIndex,
        ...(rule.view?{view:rule.view}:rule.projection?{projection:rule.projection}:{})};
      if(rule.linked?.style[k]!=null)history[k].push({...meta,source:rule.name+suffix,
        preset:rule.preset,value:rule.linked.style[k],overridden:direct});
      if(direct)history[k].push({...meta,source:sources[k],value:patch[k]});
    }
  }
  const members=w.appearance&&appearanceIndex(project,w.appearance).members;
  function rules(scope){
    const type=id.startsWith('point:')?'@locations':'@satellites';
    for(const key of [type,id])for(const r of members.get(key)??[]){
      if((r.view?'view:'+r.view:r.projection??'all')===scope)apply(r.style,null,scope,r);
    }
  }
  if(members){rules('all');rules(kind);}
  apply(style,'Object','object');
  if(level==='base')return base;
  apply(style?.[kind],'Object · '+kind,'projection');
  if(members&&(view.id||view.sourceView))rules('view:'+(view.id??view.sourceView));
  if(level==='window')apply(view.graphics?.[id],'Object · this window','window');
  return base;
}
// Only inspectors request this extra history. The rendering path and the
// diagnostic path use the same ordered assignments. A direct rule override
// replaces its linked value before comparing rules of the same priority.
export function markerInheritance(project,id,view=activeWindow(project),record){
  if(record===undefined){
    record=project.records.find(r=>'sat:'+r[0]===id)??null;
    check(record||project.targets.some(p=>'point:'+p.id===id),'Choose a scenario spacecraft or location.');
  }
  const sources={},chains={},conflicts=[];
  const style=markerSettings(project,id,view,'window',record,sources,chains);
  for(const [property,steps] of Object.entries(chains)){
    const levels=new Map();
    for(const step of steps){
      if(step.scope!=='rule'||step.overridden)continue;
      const tier=(step.view?'window':step.projection?'projection':'all')+
        (Object.hasOwn(markerClasses,step.target)?'Class':'Group');
      const group=levels.get(tier)??[];
      group.push(step);levels.set(tier,group);
    }
    for(const [tier,group] of levels){
      if(group.length<2||new Set(group.map(s=>String(s.value).toLowerCase())).size===1)continue;
      for(const s of group)s.competing=true;
      conflicts.push({property,tier,rules:group.map(s=>s.ruleIndex),winner:group.at(-1).ruleIndex,
        superseded:group.at(-1)!==steps.at(-1)});
    }
  }
  return {style,sources,chains,conflicts};
}
// Overrides can supersede a peer conflict but cannot create or remove one.
// Evaluate once per class and combination of matching rules, not per object.
export function markerConflictIds(project,view=activeWindow(project)){
  const ids=new Set(),appearance=project.workspace?.appearance;
  if(!appearance||appearance.rules.length<2)return ids;
  const {members}=appearanceIndex(project,appearance);
  const seen=new Map();
  function include(id,record){
    const category=record?'@satellites':'@locations';
    const rules=members.get(id);
    if((rules?.length??0)<2&&(members.get(category)?.length??0)<2)return;
    const key=category+':'+(rules?.map(r=>r.ruleIndex).join(',')??'');
    if(!seen.has(key))seen.set(key,markerInheritance(project,id,view,record).conflicts.length>0);
    if(seen.get(key))ids.add(id);
  }
  for(const row of project.records)include('sat:'+row[0],row);
  if(view.camera.view!=='sky')for(const point of project.targets)include('point:'+point.id,null);
  return ids;
}
// Stream complete competing assignments only on request. No per-frame
// materialization or retained references to objects in the project.
export function* markerConflicts(project,view=activeWindow(project),ids=markerConflictIds(project,view)){
  function* details(id,name,record){
    if(!ids.has(id))return;
    const {style,sources,chains,conflicts}=markerInheritance(project,id,view,record);
    for(const conflict of conflicts){
      const k=conflict.property;
      const candidates=chains[k].filter(s=>s.competing&&conflict.rules.includes(s.ruleIndex));
      yield {id,name,view:view.id??view.sourceView??null,windowName:view.name,projection:view.camera.view,
        ...conflict,candidates,staticValue:style[k],staticSource:sources[k]};
    }
  }
  for(const row of project.records)yield* details('sat:'+row[0],row[1],row);
  if(view.camera.view!=='sky')for(const point of project.targets)yield* details('point:'+point.id,point.label,null);
}
// Merge a partial ride edit without changing the orbit style. Full motion
// validation, including any supplied samples, belongs to workspace-model.
export function withRideMotion(track,record,motion){
  const next={interval:'',color:record[16]?.color??'#ffca7d',scale:1,roll:0,pitch:0,yaw:0,...track};
  if(motion.mode==='auto'&&Object.keys(motion).length===1)delete next.motion;
  else next.motion=motion;
  return next;
}
export function activeWindow(project) {
  return project?.workspace?.views.find(v=>v.id===project.workspace.activeView);
}
export function visibleRecords(project) {
  const records=project?.records??[];
  if(!project?.workspace)return records;
  if(!activeWindow(project).layers.satellites)return [];
  const view=activeWindow(project);
  return records.filter(r=>markerSettings(project,'sat:'+r[0],view,'window',r).visible);
}
// A group is bound once. Store only references to its effect stack for
// members, and reuse the result until the group list or bindings change.
const bindingIndex=new WeakMap();
const noEffects=Object.freeze([]);
export const markerClasses={'@satellites':'All spacecraft','@locations':'All locations'};
// Traverse explicit calculation inputs only. A saved time series or linked
// result belongs to the run that produced it and cannot change participants.
export function markerInputs(objects,...roots){
  const result=new Map(),seen=new Set();
  function visit(id){
    if(!id||seen.has(id))return;
    seen.add(id);
    const n=objects.get(id);
    if(n?.record||n?.point)result.set(id,n);
    else if(n?.op&&!n.live&&!n.specialist&&!n.sampleSource&&!n.linkReader)
      for(const key of Object.values(n.refs??{}))visit(key);
  }
  for(const root of roots)visit(root);
  return result;
}
export function markerBindings(project,view,id){
  const bindings=view?.bindings;
  if(!bindings)return noEffects;
  const groups=project?.lab?.groups;
  let index=bindingIndex.get(bindings);
  if(!index||index.groups!==groups){
    const shared=new Map();
    for(const g of groups??[]){
      const stack=bindings[g.id];if(!stack)continue;
      for(const member of g.members){
        if(!shared.has(member))shared.set(member,[]);
        shared.get(member).push(stack);
      }
    }
    index={groups,shared,cache:new Map()};
    bindingIndex.set(bindings,index);
  }
  if(index.cache.has(id))return index.cache.get(id);
  const kind=id.startsWith('point:')?'@locations':'@satellites';
  const shared=index.shared.get(id);
  if(!bindings[kind]&&!shared&&!bindings[id])return noEffects;
  const stacks=[];
  if(bindings[kind])stacks.push(bindings[kind]);
  if(shared)stacks.push(...shared);
  if(bindings[id])stacks.push(bindings[id]);
  index.cache.set(id,stacks);
  return stacks;
}
// Search, ride selection and the sky need the complete scenario catalog.
// Exclude bound heads only from the worker's orbit drawing pass.
export function viewerCatalog(project,records=visibleRecords(project)){
  const view=activeWindow(project),markerIds=[];
  if(view?.bindings)for(const row of records)if(markerBindings(project,view,'sat:'+row[0]).length)markerIds.push(row[0]);
  return {records,markerIds,isolated:!!project?.workspace};
}
// Bound markers are drawn by the selectable overlay, including visibility.
// Do not leave a second, static catalogue point behind them.
export function renderedRecords(project){
  const view=activeWindow(project);
  return visibleRecords(project).filter(r=>!markerBindings(project,view,'sat:'+r[0]).length);
}

export const cameraTurns={north:'Earth polar axis',up:'Camera up',right:'Camera right',roll:'Camera roll'};
// Keep zero-turn keys identical to older saved projects. Map turns are
// geographic. The ride rotation is relative to the vehicle's camera rig.
export function turnSettings(data,view){
  const {turns=0,turnAxis}=data;
  if(!Number.isSafeInteger(turns))throw Error('Enter a signed whole number of camera turns.');
  if(turnAxis!==undefined&&(typeof turnAxis!=='string'||!Object.hasOwn(cameraTurns,turnAxis)||view==='map'||turnAxis==='north'&&view!=='globe'))
    throw Error('Choose a rotation axis compatible with this camera.');
  if(!turns)return {};
  if(!['map','globe','ride'].includes(view))throw Error('Choose a start camera for a turn.');
  if(data.transition==='hold'||data.transition==='cut-in')throw Error('Choose a moving transition for camera turns.');
  return view==='map'?{turns}:{turns,turnAxis:turnAxis??(view==='globe'?'north':'up')};
}
// Compose a signed revolution with SLERP instead of changing its endpoints.
// North is world +Y. The other axes are local to the interpolated camera.
function spin([x,y,z,w],axis,phase){
  const h=Math.PI*(phase%2),s=Math.sin(h),c=Math.cos(h);
  if(axis==='north')return [c*x+s*z,c*y+s*w,c*z-s*x,c*w-s*y];
  if(axis==='right')return [c*x+s*w,c*y+s*z,c*z-s*y,c*w-s*x];
  if(axis==='roll')return [c*x+s*y,c*y-s*x,c*z+s*w,c*w-s*z];
  return [c*x-s*z,c*y+s*w,c*z+s*x,c*w-s*y];
}
// Interpolate in one camera reference frame. Quaternion signs are equivalent.
// Use the shorter arc plus any authored whole turns.
export function cameraAt(keys,time){
  if(!keys?.length||!Number.isFinite(time))return null;
  if(time<=keys[0].time)return keys[0].camera;
  if(time>=keys.at(-1).time)return keys.at(-1).camera;
  let lo=0,hi=keys.length-1;
  while(hi-lo>1){const i=Math.floor((lo+hi)/2);if(keys[i].time>time)hi=i;else lo=i;}
  const a=keys[lo].camera,b=keys[hi].camera;
  const f=(time-keys[lo].time)/(keys[hi].time-keys[lo].time);
  const {transition:mode,turns=0,turnAxis}=keys[lo];
  const u=mode==='linear'?f:mode==='hold'?0:mode==='cut-in'?1:mode==='ease-in'?f*f:mode==='ease-out'?1-(1-f)**2:f*f*(3-2*f);
  const mix=(x,y)=>x+(y-x)*u;
  if(a.view==='map'){
    const x=a.map,y=b.map,dx=y.x-x.x;
    // At antipodes either direction is equally short. Break the tie
    // symmetrically so reversing the shot retraces the same hemisphere.
    return {...a,map:{x:x.x+(dx-Math.sign(dx)*Math.round(Math.abs(dx))+turns)*u,y:mix(x.y,y.y),zoom:Math.exp(mix(Math.log(x.zoom),Math.log(y.zoom))),
      ...((u===0?x.framed:u===1?y.framed:x.framed||y.framed)&&{framed:true})}};
  }
  const q=a.rotation,r=b.rotation,d=q.reduce((sum,v,i)=>sum+v*r[i],0);
  const theta=Math.acos(Math.min(1,Math.abs(d)));
  const weight=t=>theta<1e-6?t:Math.sin(theta*t)/Math.sin(theta);
  const l=weight(1-u),h=weight(u)*(d<0?-1:1);
  const rotation=q.map((v,i)=>v*l+r[i]*h);
  return {...a,zoom:mix(a.zoom,b.zoom),rotation:turns?
    spin(rotation,turnAxis??(a.view==='globe'?'north':'up'),turns*u):rotation};
}

export function captureWorkspace(project,name,selected=null){
  const {tasks,styles,frozen,...desk}=project.workspace.desk??{};
  if(typeof name!=='string'||!name.trim()||name.length>80||/[\x00-\x1f]/.test(name))throw Error('Enter a task name up to 80 characters.');
  const view=activeWindow(project);
  if(!view)throw Error('Open a viewer before saving a workspace.');
  return structuredClone({name:name.trim(),time:project.time,selected,view,desk:{open:[],...desk}});
}
// Restore display state only. Keep the current mission definition and share
// its report snapshots. Recompute analyses from the current inputs on open.
export function restoreWorkspace(project,name){
  const w=project.workspace,task=w.desk?.tasks?.find(t=>t.name===name);
  if(!task)throw Error('No saved task named '+name+'.');
  const source=w.views.find(v=>v.id===task.view.id);
  if(!source)throw Error('The viewer for this workspace was removed. Save a new workspace from an existing viewer.');
  const workspace={...w,activeView:source.id,
    views:w.views.map(v=>v===source?{...structuredClone(task.view),name:v.name}:v),
    desk:{...structuredClone(task.desk),frozen:w.desk.frozen,styles:w.desk.styles,tasks:w.desk.tasks}};
  const time=Math.max(project.start,Math.min(project.end,task.time));
  return {project:{...project,workspace,time,camera:activeWindow({workspace}).camera},selected:task.selected};
}

// The script dispatcher runs this against a detached project. All edits go
// through normalizeWorkspace again before the transaction can be published.
export function workspaceInfo(p){
  const {activeView,views,outputs,graphics,defaults,appearance,units,desk={},timeScale,calculation}=p.workspace??{};
  const {tasks=[],frozen=[],styles=[],...layout}=desk;
  return structuredClone({time:p.time,activeView,views,outputs,graphics,defaults,appearance,units,timeScale,calculation,
    desk:layout,interpolatedCamera:cameraAt(desk.cameras?.keyframes,p.time),tasks:tasks.map(({name,time,view})=>({name,time,id:view.id})),
    frozen:frozen.map(({id,name,source})=>({id,name,source})),styles:styles.map(({id,name})=>({id,name}))});
}
// A graphics theme contains marker configuration only. No ephemerides,
// projects, results or executable provider definitions cross this boundary.
export const themeSections=Object.freeze({
  defaults:'Scenario defaults',rules:'Rules & linked presets',graphics:'Object overrides',effects:'Data effects'
});
const themeFormat='orbital-field-markers/1';
const isDict=v=>v&&typeof v==='object'&&!Array.isArray(v);
function parseTheme(data,sections){
  if(typeof data==='string')data=JSON.parse(data);
  check(data?.format===themeFormat&&typeof data.name==='string'&&data.name.trim()&&Array.isArray(data.views),'Choose a Nebula Space Systems marker theme.');
  checkParts(data.sections,Object.keys(themeSections));sections??=data.sections;
  checkParts(sections,data.sections);
  const theme={format:themeFormat,name:data.name.trim(),sections:[...sections],views:[]};
  function styles(source,projections=false){
    check(isDict(source),'Invalid marker styles.');
    const result={};
    for(const [id,s] of Object.entries(source)){
      check(/^(sat|point):.+/.test(id)&&isDict(s),'Choose a spacecraft or location for the override.');
      const out=markerStyle(s);
      if(projections)for(const k of ['globe','map'])if(s[k])out[k]=markerStyle(s[k]);
      if(Object.keys(out).length)result[id]=out;
    }
    return result;
  }
  if(sections.includes('defaults'))theme.defaults={map:markerStyle(data.defaults?.map??{}),globe:markerStyle(data.defaults?.globe??{})};
  if(sections.includes('graphics'))theme.graphics=styles(data.graphics??{},true);
  if(sections.includes('rules'))theme.appearance=appearance(data.appearance);
  const scoped=new Set(theme.appearance?.rules.map(r=>r.view).filter(Boolean));
  const ids=new Set();
  for(const v of data.views){
    const row=named(v,ids);
    check(['map','globe'].includes(v.projection),'Choose a valid source window.');
    row.projection=v.projection;
    if(sections.includes('graphics')&&v.graphics)row.graphics=styles(v.graphics);
    if(sections.includes('effects')&&v.bindings){
      check(isDict(v.bindings),'Choose marker effect stacks.');
      row.bindings={};
      for(const [target,b] of Object.entries(v.bindings)){
        check(target&&!Object.hasOwn(Object.prototype,target)&&isDict(b)&&
          (!Object.hasOwn(b,'also')||Array.isArray(b.also)&&b.also.every(s=>isDict(s)&&!Object.hasOwn(s,'also'))),'Invalid effect stack.');
        row.bindings[target]={...markerBinding(b),...(b.also?.length&&{also:b.also.map(markerBinding)})};
      }
    }
    if(scoped.delete(row.id)||Object.keys(row.graphics??{}).length||Object.keys(row.bindings??{}).length)theme.views.push(row);
  }
  check(!scoped.size,'A rule references a missing window.');
  const labels=[],units=[];
  for(const {id,role} of themeInputs(theme)){
    if(Object.hasOwn(data.labels??{},id)&&typeof data.labels[id]==='string')labels.push([id,data.labels[id]]);
    if(role==='scalar'&&Object.hasOwn(data.units??{},id)){
      check(typeof data.units[id]==='string','Invalid source units.');
      units.push([id,data.units[id]]);
    }
  }
  if(labels.length)theme.labels=Object.fromEntries(labels);
  if(units.length)theme.units=Object.fromEntries(units);
  return theme;
}
function themeInputs(theme){
  const refs=new Map();
  function input(id,role){
    if(!id)return;
    const kind=id.startsWith('sat:')?'vehicle':id.startsWith('point:')?'location':null;
    if(role==='target'&&Object.hasOwn(markerClasses,id))return;
    if(role==='target'||role==='member')role=kind??(role==='target'?'group':'object');
    if(!refs.has(id))refs.set(id,{id,name:theme.labels?.[id]??id,role});
    check(refs.get(id).role===role,'Inconsistent uses of '+id+'.');
  }
  for(const id of Object.keys(theme.graphics??{}))input(id,'member');
  for(const r of theme.appearance?.rules??[])if(!Object.hasOwn(markerClasses,r.target))input(r.target,'group');
  for(const v of theme.views){
    for(const id of Object.keys(v.graphics??{}))input(id,'member');
    for(const [target,b] of Object.entries(v.bindings??{})){
      input(target,'target');
      for(const s of [b,...b.also??[]]){
        if(!Object.hasOwn(markerQuantities,s.id))input(s.id,['highlight','visible','pulse'].includes(s.effect)?'event':'scalar');
        input(s.when,'event');
        for(const id of graphicReferences(s))input(id,'member');
      }
    }
  }
  return [...refs.values()];
}
function createTheme(project,name,{sections=Object.keys(themeSections),views,targets}={},graph){
  const w=project.workspace,allViews=new Set(w.views.map(v=>v.id)),selected=new Set(views??allViews);
  check([...selected].every(id=>allViews.has(id)),'Choose existing theme windows.');
  const ids=targets&&new Set(targets);
  const include=id=>!ids||ids.has(id);
  const subset=d=>Object.fromEntries(Object.entries(d??{}).filter(([id])=>include(id)));
  const rules=(w.appearance?.rules??[]).filter(r=>(!r.view||selected.has(r.view))&&include(r.target));
  const used=new Set(rules.map(r=>r.preset));
  const presets=(w.appearance?.presets??[]).filter(p=>!ids||used.has(p.id));
  const theme=parseTheme({format:themeFormat,name,sections,defaults:w.defaults,graphics:subset(w.graphics),
    appearance:{presets,rules},views:w.views.filter(v=>selected.has(v.id)).map(v=>({
      id:v.id,name:v.name,projection:v.camera.view,graphics:subset(v.graphics),bindings:subset(v.bindings)
    }))});
  const labels=[],units=[];
  for(const {id,role} of themeInputs(theme)){
    const title=graph?.items.get(id)?.name??graph?.objects.get(id)?.name;
    if(typeof title==='string')labels.push([id,title]);
    if(role==='scalar'&&graph?.unit)units.push([id,graph.unit(id)??'']);
  }
  if(labels.length)theme.labels=Object.fromEntries(labels);
  if(units.length)theme.units=Object.fromEntries(units);
  return theme;
}
export function acceptsThemeInput(role,n){
  return role==='location'?!!n?.point:role==='vehicle'?!!n?.record:role==='group'?n?.type==='group':
    !!n?.op&&(role==='event'?['condition','interval'].includes(n.type):role==='scalar'&&n.type==='scalar');
}
// Map every ID once before changing any configuration. The returned workspace
// shares unchanged analysis state. Explicit local IDs live in separate scopes.
function applyTheme(w,graph,{theme:source,sections,windows={},remap={},append=false}){
  const theme=parseTheme(source,sections);
  check(isDict(remap)&&isDict(windows)&&typeof append==='boolean','Check marker theme options.');
  const refs=themeInputs(theme),key=id=>Object.hasOwn(remap,id)?remap[id]:id,
    pane=id=>Object.hasOwn(windows,id)?windows[id]:id;
  for(const [rows,map,resolve] of [[refs,remap,key],[theme.views,windows,pane]]){
    const known=new Set(rows.map(r=>r.id));
    for(const id of Object.keys(map))check(known.has(id),'Unknown marker theme input '+id+'.');
    const unique=new Set();
    for(const {id,name,role} of rows){
      const next=resolve(id);
      check(typeof next==='string'&&!Object.hasOwn(Object.prototype,next)&&
        (role?acceptsThemeInput(role,graph.objects?.get(next)??graph.items.get(next)):w.views.some(v=>v.id===next)),
        'Choose a compatible '+(role??'window')+' for '+name+'.');
      check(!unique.has(next),'Two theme inputs map to '+next+'. Choose distinct destinations.');
      unique.add(next);
    }
  }
  const out={...w};
  if(theme.defaults){
    out.defaults={};
    for(const k of ['map','globe'])out.defaults[k]={...w.defaults?.[k],...theme.defaults[k]};
  }
  function mergeStyles(original,patch){
    const result={...original};
    for(const [id,style] of Object.entries(patch)){
      const target=key(id),before=result[target],after=result[target]={...before,...style};
      for(const k of ['globe','map'])if(style[k])after[k]={...before?.[k],...style[k]};
    }
    return result;
  }
  if(theme.graphics)out.graphics=mergeStyles(w.graphics,theme.graphics);
  if(theme.appearance){
    const presets=[...w.appearance?.presets??[]],presetIds=new Map(),known=new Map(presets.map(p=>[p.id,p]));
    for(const p of theme.appearance.presets){
      let id=p.id;
      const same=q=>q.name===p.name&&styleFields.every(k=>q.style[k]===p.style[k]);
      for(let i=2;known.has(id)&&!same(known.get(id));i++){
        const suffix='-'+i;id=p.id.slice(0,96-suffix.length)+suffix;
      }
      presetIds.set(p.id,id);
      if(!known.has(id)){const q={...p,id};presets.push(q);known.set(id,q);}
    }
    const incoming=theme.appearance.rules.map(r=>({...r,target:key(r.target),...(r.view&&{view:pane(r.view)}),
      ...(r.preset&&{preset:presetIds.get(r.preset)})}));
    const scope=r=>JSON.stringify([r.target,r.projection,r.view]);
    const replaced=new Set(incoming.map(scope));
    const rules=(w.appearance?.rules??[]).filter(r=>append||!replaced.has(scope(r)));
    out.appearance={presets,rules:[...rules,...incoming]};
  }
  const byId=new Map(theme.views.map(v=>[pane(v.id),v]));
  out.views=w.views.map(v=>{
    const patch=byId.get(v.id);if(!patch)return v;
    const next={...v};
    if(patch.graphics)next.graphics=mergeStyles(v.graphics,patch.graphics);
    if(patch.bindings){
      next.bindings={...v.bindings};
      for(const [target,b] of Object.entries(patch.bindings)){
        const id=key(target),prior=append&&next.bindings[id];
        const rows=[];
        if(prior){const {also=[],...first}=prior;rows.push(first,...also);}
        for(const {also:unused,...s} of [b,...b.also??[]]){
          const native=theme.units?.[s.id];
          s.id=key(s.id);
          if(native!==undefined){
            const dest=graph.unit(s.id)??'';
            if(native!==dest){
              conversionFactor(dest,native);
              if(!s.unit)s.unit=native;
            }
          }
          if(s.when)s.when=key(s.when);
          if(s.memberInput)s.memberInput=key(s.memberInput);
          if(s.inputMap)s.inputMap=remapGraphicInputs(s.inputMap,key);
          if(s.whenMap)s.whenMap=remapGraphicInputs(s.whenMap,key);
          rows.push(s);
        }
        const [first,...also]=rows;
        next.bindings[id]={...first,...(also.length&&{also})};
      }
    }
    return next;
  });
  return out;
}
export const graphicsThemes=Object.freeze({create:createTheme,parse:parseTheme,
  inputs:(source,sections)=>themeInputs(parseTheme(source,sections)),
  command:(theme,options={})=>({action:'configureWorkspace',spec:{markerTheme:{...options,theme:parseTheme(theme)}}})});
export {applyTheme as applyGraphicsTheme};

export function configureWorkspace(p,graph,spec,runtime={}){
  const w=p.workspace;
  const desk=w.desk??={open:[],lanes:[],visible:true};
  const check=(v,message)=>{if(!v)throw Error(message)};
  const key=(id,role)=>{
    const n=graph.items.get(id);
    check(n?.record||n?.point,'Choose an existing site or spacecraft for '+role+' ('+id+').');
  };
  const controls=(v)=>{
    for(const kind of ['tracks','graphics','bindings'])for(const [id,config] of Object.entries(v[kind]??{})){
      if(kind!=='bindings'||!Object.hasOwn(markerClasses,id)&&graph.items.get(id)?.type!=='group')key(id,kind);
      if(!config)continue;
      if(kind==='bindings')for(const row of [config,...config.also??[]]){
        check(Object.hasOwn(markerQuantities,row.id)||graph.items.get(row.id)?.op,'Choose an object attribute or Workbench quantity for '+id+'.');
        if(row.when)check(graph.items.get(row.when)?.op,'Choose a condition or interval for '+id+'.');
        if(row.memberInput)check(markerInputs(graph.items,row.id,row.whenMap?null:row.when).has(row.memberInput),'Choose a spacecraft or location input used by the effect.');
      }
      if(kind==='tracks'&&config.interval)check(graph.items.has(config.interval),'Choose an interval for the track.');
    }
    for(const layer of Object.keys(v.layers??{}))check(Object.hasOwn(viewDefaults,layer),'Unknown map layer '+layer+'.');
  };
  if(spec.time!=null){
    check(Number.isSafeInteger(spec.time)&&spec.time>=p.start&&spec.time<=p.end,'Set a time inside the scenario.');
    p.time=spec.time;
  }
  for(const id of spec.removeViews??[]){
    check(w.views.some(v=>v.id===id),'Unknown view '+id+'.');
    check(!desk.tasks?.some(t=>t.view.id===id),'Remove saved tasks using this view first.');
    w.views=w.views.filter(v=>v.id!==id);
    if(w.activeView===id)w.activeView=w.views[0]?.id;
  }
  if(spec.markerTheme)Object.assign(w,applyTheme(w,graph,spec.markerTheme));
  for(const edit of spec.views??[]){
    const prior=w.views.find(v=>v.id===edit.id);
    check(prior||edit.name&&edit.camera?.view,'New viewers require a name and a camera projection.');
    const v=prior??{id:edit.id};
    if(!prior)w.views.push(v);
    if(edit.name!=null)v.name=edit.name;
    if(edit.camera){
      const same=!edit.camera.view||edit.camera.view===v.camera?.view;
      v.camera={...(same?v.camera:{}),...edit.camera};
      if(!edit.camera.rotation&&(edit.camera.yaw!=null||edit.camera.pitch!=null))delete v.camera.rotation;
    }
    controls(edit);
    if(edit.displayPreset!==undefined){
      const {preset,...options}=edit.displayPreset;
      const projection=v.camera.view;
      const result=applyDisplayPreset(preset,v,options,{graph,projection,
        layerKeys:Object.keys(viewDefaults).filter(k=>supportsStudioLayer(projection,k))});
      v.display=result.display;v.layers=result.layers;
    }
    if(edit.layers)v.layers={...v.layers,...edit.layers};
    if(edit.display?.paths)for(const path of edit.display.paths){
      if(path.target&&path.target!=='@selected'&&!graph.items.get(path.target)?.record&&!p.lab?.groups?.some(g=>g.id===path.target))
        throw Error('Unknown orbit path target '+path.target+'.');
    }
    if(edit.display!==undefined){
      if(edit.display===null)delete v.display;
      else v.display=displaySettings({...v.display,...edit.display});
    }
    if(edit.appendBlocks!==undefined){
      check(Array.isArray(edit.appendBlocks)&&edit.appendBlocks.length,'Provide at least one readout to append.');
      v.display=displaySettings({...v.display,blocks:[...v.display?.blocks??[],...edit.appendBlocks]});
    }
    for(const key of ['graphics','tracks','bindings'])if(edit[key]!=null){
      v[key]??={};
      for(const [id,value] of Object.entries(edit[key])){
        if(value==null)delete v[key][id];
        else if(key==='tracks'&&value.motion){
          const record=graph.items.get(id)?.record;
          check(record,'Choose a spacecraft for ride motion.');
          v[key][id]=withRideMotion({...v[key][id],...value},record,value.motion);
        }
        else v[key][id]=value;
      }
    }
  }
  if(spec.activeView)w.activeView=spec.activeView;
  if(spec.appearance===null)delete w.appearance;
  else if(spec.appearance!==undefined){
    const targets=new Set(['@locations','@satellites',...(p.lab?.groups??[]).map(g=>g.id)]);
    for(const rule of spec.appearance.rules??[]){
      check(targets.has(rule.target),'Unknown graphics group '+rule.target+'.');
      check(rule.view==null||w.views.some(v=>v.id===rule.view),'Unknown graphics window '+rule.view+'.');
    }
    w.appearance=structuredClone(spec.appearance);
  }
  if(spec.graphics)for(const [id,value] of Object.entries(spec.graphics)){
    key(id,'graphics');
    if(value===null){delete w.graphics[id];continue;}
    check(isDict(value),'Choose an object marker style or null.');
    const next={...w.graphics[id]};
    for(const [k,v] of Object.entries(value)){
      const projection=k==='globe'||k==='map';
      check(projection||styleFields.includes(k),'Unknown marker property '+k+'.');
      if(v===null)delete next[k];
      else if(projection){
        check(isDict(v)&&Object.keys(v).every(field=>styleFields.includes(field)&&v[field]!=null),'Choose marker properties for '+k+'.');
        next[k]=markerStyle(v);
      }else Object.assign(next,markerStyle({[k]:v}));
    }
    if(Object.keys(next).length)w.graphics[id]=next;
    else delete w.graphics[id];
  }
  if(spec.lanes){
    for(const id of spec.lanes)check(graph.items.has(id),'Unknown timeline item '+id+'.');
    desk.lanes=spec.lanes;
  }
  for(const k of ['visible','layout','height','active','second','open'])if(Object.hasOwn(spec,k))desk[k]=spec[k];
  if(spec.cameras){
    const {tracking,scenes=[],books=[]}=spec.cameras;
    for(const t of [tracking,...books.map(b=>b.tracking)])if(t){
      if(t.from)key(t.from,'camera origin');
      if(t.to!=='earth')key(t.to,'camera target');
      check(t.from!==t.to,'Camera target must differ from the origin.');
    }
    for(const scene of scenes)controls(scene.view);
    desk.cameras={...desk.cameras,...spec.cameras};
  }
  for(const key of ['defaults','units','calculation','timeScale'])if(spec[key])w[key]=spec[key];
  if(spec.controls!==undefined){
    check(spec.task?.mode!=='restore','Restore a task before issuing new controls in a separate command.');
    applyControls(p,graph,spec.controls,runtime);
  }
  const view=activeWindow(p);
  check(view,'Choose a valid active view.');
  p.camera=view.camera;
  if(spec.task){
    const {mode,name,selected}=spec.task;
    if(mode==='restore'){
      const prior=restoreWorkspace(p,name);
      const id=prior.selected??prior.project.workspace.desk.selected;
      if(id&&graph.items.has(id)){
        prior.project.workspace.desk.selected=id;
        prior.project.selectedId=graph.items.get(id).record?.[0]??null;
      }
      return prior.project;
    }
    if(selected)check(graph.items.has(selected),'Unknown selection '+selected+'.');
    const tasks=desk.tasks??=[];
    const index=tasks.findIndex(t=>t.name===name);
    if(mode==='remove'){
      check(index>=0,'Unknown saved task '+name+'.');
      tasks.splice(index,1);
    }else{
      check(mode==='save','Choose a task operation.');
      // Explicit task focus belongs to the saved desktop and its live copy.
      // Make the first view identical to a restore and to a project round trip.
      if(selected){
        desk.selected=selected;
        p.selectedId=graph.items.get(selected).record?.[0]??null;
      }
      const task=captureWorkspace(p,name,selected??desk.selected);
      if(index<0)tasks.push(task);else tasks[index]=task;
    }
  }
  return p;
}

// Data-only transport shared by Studio snapshots, named workspaces and scripts.
// A play request is consumed when a person opens or applies the workspace.
export const playbackRates=Object.freeze([1,24,120,360]);
export function playbackSettings(value={}){
  const {stepSeconds=5,rate=120,transport}=value;
  if(!Number.isFinite(stepSeconds)||stepSeconds<.001||!Number.isSafeInteger(Math.round(1000*stepSeconds)))
    throw Error('Set the timeline step to at least one millisecond.');
  if(!Number.isFinite(rate)||rate<=0)throw Error('Choose a positive playback rate.');
  if(transport!==undefined&&!['pause','forward','reverse'].includes(transport))
    throw Error('Choose pause, forward or reverse playback.');
  return {rate,stepSeconds,...(transport&&{transport})};
}

export function windowVisibility(view,ids,visible){
  view.graphics??={};
  for(const id of ids)view.graphics[id]={...view.graphics[id],visible};
}
export function timelinePins(existing,ids,isEvent){
  if(!ids.length||ids.some(id=>!isEvent(id)))throw Error('Select an interval or condition.');
  return [...new Set([...existing,...ids])];
}

// Use exactly the UI's time-window behavior when seeking outside a zoomed lane.
export function seekRange(p,start,end,time){
  if(!(start>=p.start&&end<=p.end&&start<end))return {start:p.start,end:p.end};
  if(time>=start&&time<=end)return {start,end};
  const span=Math.min(p.end-p.start,Math.max(1000,end-start));
  start=Math.max(p.start,Math.min(Math.round(time-span/2),p.end-span));
  return {start,end:start+span};
}
function applyControls(p,graph,controls,{focusPose,checkOverlay,isEvent}){
  const w=p.workspace,desk=w.desk;
  const check=(ok,message)=>{if(!ok)throw Error(message)};
  check(Array.isArray(controls)&&controls.length,'Supply at least one workspace control.');
  const target=id=>{
    const n=graph.items.get(id);
    check(n?.record||n?.point,'Choose a spacecraft or location by stable ID. Invalid ID '+id+'.');
    return n;
  };
  const names={focus:['id','window','aspect'],show:['ids','window'],hide:['ids','window'],pin:['ids'],unpin:['ids'],
    seek:['time'],playback:['rate','transport','stepSeconds'],overlay:['key','reports'],closeOverlay:['key']};
  for(const [index,c] of controls.entries()){
    try{
      const action=c?.action;
      check(Object.hasOwn(names,action),'Unknown workspace control '+action+'.');
      for(const k of Object.keys(c))check(k==='action'||names[action].includes(k),'Unexpected '+k+' for '+action+'.');
      if(names[action].includes('ids')){
        check(Array.isArray(c.ids)&&c.ids.length&&new Set(c.ids).size===c.ids.length,'Supply distinct stable IDs.');
      }
      const view=c.window==null?activeWindow(p):w.views.find(v=>v.id===c.window);
      check(view,'Choose a valid window. Missing '+c.window+'.');
      if(action==='show'||action==='hide'){
        c.ids.forEach(target);
        windowVisibility(view,c.ids,action==='show');
      }else if(action==='focus'){
        const n=target(c.id),layer=n.record?'satellites':'locations';
        check(view.layers?.[layer]!==false&&markerSettings(p,c.id,view).visible,
          'Show '+c.id+' and enable the '+layer+' layer before focusing.');
        check(c.aspect==null||Number.isFinite(c.aspect)&&c.aspect>0,'Use a positive width / height ratio.');
        view.camera=focusPose(n,view.camera,p.time,c.aspect);
        w.activeView=view.id;
        desk.selected=c.id;
        p.selectedId=n.record?.[0]??null;
        // A manual focus releases any prior continuous tracking or keyframing.
        if(desk.cameras){desk.cameras.tracking=null;desk.cameras.animate=false;}
      }else if(action==='pin'){
        desk.lanes=timelinePins(desk.lanes??[],c.ids,id=>isEvent(graph.objects.get(id)));
        if(c.ids.length===1)desk.activeLane=c.ids[0];else delete desk.activeLane;
        desk.visible=true;
      }else if(action==='unpin'){
        const removed=new Set(c.ids);
        for(const id of removed)check(desk.lanes?.includes(id),'Lane '+id+' is not pinned.');
        desk.lanes=desk.lanes.filter(id=>!removed.has(id));
        if(removed.has(desk.tracking))delete desk.tracking;
        if(removed.has(desk.activeLane))delete desk.activeLane;
      }else if(action==='seek'){
        check(Number.isSafeInteger(c.time)&&c.time>=p.start&&c.time<=p.end,'Seek to a UTC millisecond inside the scenario.');
        p.time=c.time;
        if(desk.visible)Object.assign(desk,seekRange(p,desk.start,desk.end,p.time));
        desk.playback=playbackSettings({...desk.playback,transport:'pause'});
      }else if(action==='playback'){
        check(Object.keys(c).length>1,'Specify a rate, transport direction or step size.');
        desk.playback=playbackSettings({...desk.playback,...c});
        if(c.transport==='forward'&&p.time>=p.end)p.time=p.start;
        if(c.transport==='reverse'&&p.time<=p.start)p.time=p.end;
      }else{
        check(typeof c.key==='string'&&/^[\w:.-]{1,121}$/.test(c.key),'Choose a stable overlay key.');
        const open=desk.open??=[],i=open.findIndex(v=>v.key===c.key);
        check(i<0||open[i].overlayOf,'That key belongs to another document.');
        if(action==='closeOverlay'){
          check(i>=0,'No overlay is open with key '+c.key+'.');
          open.splice(i,1);
          if(desk.active===c.key)desk.active=desk.second??open.at(-1)?.key;
          if(desk.second===c.key||desk.second===desk.active)delete desk.second;
        }else{
          check(Array.isArray(c.reports)&&c.reports.length===2&&c.reports[0]!==c.reports[1],'Choose two different reports.');
          const definitions=c.reports.map(id=>graph.items.get(id));
          check(definitions.every(d=>d?.channels),'Choose two saved reports by stable ID.');
          checkOverlay(definitions,graph);
          const spec={key:c.key,id:c.reports[0],overlayOf:c.reports};
          if(i>=0)open[i]=spec;else open.push(spec);
          desk.active=c.key;
          if(desk.second===c.key)delete desk.second;
        }
      }
    }catch(error){throw Error('Workspace control '+(index+1)+' · '+error.message)}
  }
}

/** Window-local graphics. Distinguish a velocity glyph from sampled ephemeris. */
export const mapStrokes=Object.freeze({
  grid:'Coordinate grid',coasts:'Coastlines',borders:'Country borders',states:'US state lines'
});
export const mapStyleDefaults=Object.freeze({
  gridColor:'#bde3ff',gridWidth:.6,gridOpacity:21,
  coastsColor:'#b8edff',coastsWidth:.65,coastsOpacity:42,
  bordersColor:'#f6f6e4',bordersWidth:.8,bordersOpacity:68,
  statesColor:'#d9ecff',statesWidth:.55,statesOpacity:49,
  gridSpacing:30,gridLabels:false,gridLabelSize:10,gridLabelColor:'#d4e9fa',gridLabelOpacity:85
});
export const visualDefaults=Object.freeze({
  ...mapStyleDefaults,
  trailSeconds:32,trailPixels:50,trailOpacity:34,trailFade:2,markerScale:1,
  avoidLabels:true,labelGap:5,labelReach:90,
  maskColor:'#f3bc74',maskWidth:1,maskOpacity:100,
  pastMinutes:null,futureMinutes:null,pathWidth:1,pathOpacity:100,pastColor:null,futureColor:null,
  textVisible:true,legendVisible:true,legendAnchor:'top-left',legendWidth:420,legendBackground:93,legendInk:'#d5e9f8',
  avoidPanels:true,clearPanelCenter:true,panelGap:6,panelCenterReserve:0,blocks:Object.freeze([])
});

// At most six stacks. Preserve each anchor's horizontal alignment. Slide
// inward before shrinking, so that a tall crop can retain full-size type.
// A viewer-position export can supply the on-screen x/y as preferences.
export function fitDocks(stacks,{left=0,top=0,right,bottom},gap=6,clearCenter=true,reserve=0,controls=[]){
  if(!(right>left&&bottom>top)||!stacks.length)return [];
  if(!Number.isFinite(reserve)||reserve<0||reserve>=100)throw Error('Reserve at least 0 and less than 100 percent of the panel area.');
  const width=(right-left)*reserve/100,height=(bottom-top)*reserve/100;
  const center=reserve?{x:left+(right-left-width)/2,y:top+(bottom-top-height)/2,width,height}:null;
  const order=['top-left','top-right','top-center','bottom-left','bottom-right','bottom-center'];
  const sorted=stacks.slice().sort((a,b)=>order.indexOf(a.anchor)-order.indexOf(b.anchor));
  function arrange(scale){
    const placed=[],waiting=[],space=gap*scale;
    // Give every authored anchor first refusal before relocating conflicts.
    for(const queue of [sorted,waiting])for(const item of queue){
      const {anchor}=item,width=item.width*scale,height=item.height*scale;
      const end=anchor.startsWith('bottom');
      const dx=anchor.endsWith('right')?1:anchor.endsWith('center')?0.5:0;
      const x=Math.max(left,Math.min(right-width,item.x??left+(right-left-width)*dx));
      const preferred=Math.max(top,Math.min(bottom-height,item.y??(end?bottom-height:top)));
      const obstacles=placed.filter(o=>o.x<x+width+space&&x<o.x+o.width+space);
      if(center&&center.x<x+width+space&&x<center.x+center.width+space)obstacles.push(center);
      const slots=queue===sorted?[preferred]:[top,bottom-height,...obstacles.flatMap(o=>[o.y+o.height+space,o.y-height-space])];
      let y,score=Infinity;
      for(const v of slots){
        if(v<top-1e-6||v+height>bottom+1e-6||obstacles.some(o=>v<o.y+o.height+space-1e-6&&o.y<v+height+space-1e-6))continue;
        const distance=Math.abs(v-preferred);
        const rank=clearCenter?Math.min(v-top,bottom-height-v)+distance*.01:distance;
        if(rank<score){score=rank;y=v;}
      }
      if(y===undefined){
        if(queue===waiting)return;
        waiting.push(item);continue;
      }
      placed.push({item,x,y,width,height,scale});
    }
    return placed;
  }
  // Keep the regular dock solution for unobstructed anchors. Live controls
  // can change with selection and projection. Never push another dock into
  // the center reserve or hide an entire stack to accommodate them.
  function clearControls(layout){
    if(!controls.length)return layout;
    const box={left,top,right,bottom};
    for(const [i,p] of layout.entries()){
      const space=gap*p.scale;
      if(!controls.some(r=>p.x+p.width+space>r.x&&p.x<r.x+r.width+space&&
        p.y+p.height+space>r.y&&p.y<r.y+r.height+space))continue;
      const occupied=controls.concat(layout.filter(o=>o!==p));
      if(center)occupied.push(center);
      const order={};
      for(const factor of [1,.95,.9,.85,.8,.75]){
        const w=p.width*factor,h=p.height*factor;
        const slot=nearestCard({...p,width:w,height:h,x:p.x+(p.width-w)/2,y:p.y+(p.height-h)/2},
          box,occupied,1,space,order);
        if(slot){layout[i]={...slot,item:p.item,scale:p.scale*factor};break;}
      }
    }
    return layout;
  }
  let high=Math.min(1,(right-left)/Math.max(...sorted.map(s=>s.width)));
  const full=arrange(high);
  if(full)return clearControls(full);
  // Start with a known fit even for extremely tall tables or large gaps.
  const column=sorted.reduce((n,i)=>n+i.height+gap,0);
  let low=Math.min(high,(center?(bottom-top-height)/2:bottom-top)/column);
  let best=arrange(low);
  while(!best&&low>0){low/=2;best=arrange(low);}
  for(let i=0;i<18;i++){
    const mid=(low+high)/2,trial=arrange(mid);
    if(trial){best=trial;low=mid;}else high=mid;
  }
  return clearControls(best??[]);
}
// Find the closest legal top-left corner. Between two obstacle edges the
// allowed vertical ranges are constant. Test only those edges and the
// requested column, with a fast path for an unobstructed card.
function nearestCard(item,box,occupied,scale,gap,order){
  const width=item.width*scale,height=item.height*scale;
  const right=box.right-width,bottom=box.bottom-height;
  const px=Math.max(box.left,Math.min(right,item.x)),py=Math.max(box.top,Math.min(bottom,item.y));
  const rect=(x,y)=>({item,x,y,width,height,scale});
  const crosses=(x,r)=>x+width+gap>r.x+1e-6&&x<r.x+r.width+gap-1e-6;
  if(item.avoid===false||!occupied.some(r=>crosses(px,r)&&py+height+gap>r.y+1e-6&&py<r.y+r.height+gap-1e-6))return rect(px,py);
  const columns=new Set([px]);
  for(const r of occupied){
    const a=r.x-width-gap,b=r.x+r.width+gap;
    if(a>=box.left&&a<=right)columns.add(a);
    if(b>=box.left&&b<=right)columns.add(b);
  }
  let best,distance=Infinity;
  const sorted=order.sorted??=occupied.slice().sort((a,b)=>a.y-b.y);
  for(const x of columns){
    const dx=(x-px)**2;
    if(dx>=distance)continue;
    let start=box.top;
    function check(stop){
      if(stop<start-1e-6)return;
      const y=Math.max(start,Math.min(stop,py)),score=dx+(y-py)**2;
      if(score<distance){distance=score;best=rect(x,y);}
    }
    for(const r of sorted){
      if(!crosses(x,r))continue;
      check(Math.min(bottom,r.y-height-gap));
      start=Math.max(start,r.y+r.height+gap);
      if(start>bottom||start>py&&(start-py)**2+dx>=distance)break;
    }
    check(bottom);
  }
  return best;
}
export function fitReadouts(items,box,obstacles=[],gap=5,shrink=false){
  const occupied=obstacles.slice(),placed=new Map();
  for(const {anchor} of items)if(anchor)occupied.push({x:anchor.x-5,y:anchor.y-5,width:10,height:10});
  // Fixed cards always claim their space first. The stable sort preserves
  // authored order for ties, including during a reverse time seek.
  const priority=i=>i.avoid===false?Infinity:i.priority??0;
  const ordered=items.slice().sort((a,b)=>priority(b)-priority(a));
  const ranked=items.some(i=>i.avoid!==false&&i.priority);
  for(const item of ordered){
    const policy=item.avoid===false?'overlap':item.crowding??'overlap';
    const strict=policy!=='overlap',fit=policy==='shrink'||!strict&&shrink;
    const lower=policy==='shrink'?(item.minScale??70)/100:policy==='hide'?1:0;
    const upper=fit||strict?Math.min(1,(box.right-box.left)/item.width,(box.bottom-box.top)/item.height):1;
    const order={};
    const solve=k=>nearestCard(item,box,occupied,k,gap*k,order);
    let result=upper>=lower?solve(upper):null;
    if(!result&&fit&&upper>lower&&lower)result=solve(lower);
    if(fit&&upper>lower&&(!lower&&!result||result?.scale===lower)){
      let low=lower,high=upper;
      for(let i=0;i<12;i++){
        const k=(low+high)/2,trial=solve(k);
        if(trial){low=k;result=trial;}else high=k;
      }
    }
    if(!result&&strict){placed.set(item,{item,hidden:true});continue;}
    // Preserve the overlap fallback for projects without an overflow rule.
    result??=nearestCard(item,box,[],upper,0,{});
    // Placement and drawing use opposite orders. A lower-priority card
    // using the overlap fallback must not paint over a higher-priority one.
    if(ranked)result.z=items.length-placed.size;
    const {anchor}=item;
    if(anchor)result.leader={from:anchor,to:{
      x:Math.max(result.x,Math.min(anchor.x,result.x+result.width)),
      y:Math.max(result.y,Math.min(anchor.y,result.y+result.height))}};
    placed.set(item,result);
    occupied.push(result);
  }
  return items.map(i=>placed.get(i));
}
// Placement uses CSS pixels even when the rendering target is a scaled
// export. Index only occupied cells, so empty space costs nothing.
export function labelLayout(width,height,display={},inside){
  const avoid=display?.avoidLabels!==false,gap=display?.labelGap??5;
  const reach=display?.labelReach??visualDefaults.labelReach,panels=[];
  const cells=new Map(),stride=Math.ceil(width/64)+1;
  function visit(left,top,right,bottom,box){
    const x0=Math.floor(Math.max(0,left)/64),x1=Math.floor(Math.min(width,right)/64);
    const y0=Math.floor(Math.max(0,top)/24),y1=Math.floor(Math.min(height,bottom)/24);
    for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++){
      const key=j*stride+i,bucket=cells.get(key);
      if(box){
        if(bucket)bucket.push(box);else cells.set(key,[box]);
      }else if(bucket){
        for(const b of bucket)if(left<b.right&&right>b.left&&top<b.bottom&&bottom>b.top){
          if(!b.segment)return true;
          // The axis-aligned bounds already overlap. Test the remaining
          // separating axis, normal to the leader, against the label.
          const {nx,ny,offset,pad}=b.segment;
          const d=nx*(left+right)*.5+ny*(top+bottom)*.5-offset;
          if(Math.abs(d)<=pad+(Math.abs(nx)*(right-left)+Math.abs(ny)*(bottom-top))*.5)return true;
        }
      }
    }
    return false;
  }
  function reserve(x,y,w,h,pad=2){
    if(!avoid||!(w>0&&h>0))return;
    const left=x-pad,top=y-pad,right=x+w+pad,bottom=y+h+pad;
    visit(left,top,right,bottom,{left,top,right,bottom});
  }
  function panel(x,y,w,h){
    if(!avoid||!(w>0&&h>0))return;
    reserve(x,y,w,h,4);
    if(reach>0)panels.push({left:x,top:y,right:x+w,bottom:y+h});
  }
  function connector({from,to},pad=2){
    const dx=to.x-from.x,dy=to.y-from.y,length=Math.hypot(dx,dy);
    if(!avoid||!Number.isFinite(length)||length<.01)return;
    const nx=-dy/length,ny=dx/length;
    const segment={nx,ny,offset:nx*from.x+ny*from.y,pad:pad*(Math.abs(nx)+Math.abs(ny))};
    // Insert a long diagonal in short spans rather than filling its AABB.
    const count=Math.max(1,Math.ceil(Math.min(length,Math.hypot(width,height))/32));
    for(let i=0;i<count;i++){
      const x=from.x+dx*i/count,y=from.y+dy*i/count;
      const left=Math.min(x,x+dx/count)-pad,right=Math.max(x,x+dx/count)+pad;
      const top=Math.min(y,y+dy/count)-pad,bottom=Math.max(y,y+dy/count)+pad;
      visit(left,top,right,bottom,{left,right,top,bottom,segment});
    }
  }
  function place(x,y,r,w,h,preferred,leaders=true,curves){
    if(![x,y,r,w,h].every(Number.isFinite)||x<0||y<0||x>width||y>height)return;
    const d=r+gap;
    if(!avoid)return {left:x+d+w<=width||x-d-w<0?x+d:x-d-w,top:y-h/2};
    const nearby=leaders==='nearby'||leaders==='curve';
    function leaderTo(left,top){
      const dx=Math.max(left,Math.min(x,left+w))-x,dy=Math.max(top,Math.min(y,top+h))-y;
      const dist=Math.hypot(dx,dy);
      if(dist>reach||dist<=r+4)return;
      const ux=dx/dist,uy=dy/dist;
      if(nearby){
        for(let t=r+4;t<dist-2;t+=3){
          const px=x+t*ux,py=y+t*uy;
          if(visit(px-1.5,py-1.5,px+1.5,py+1.5))return;
        }
      }
      return {dist,leader:{x:ux*(r+1),y:uy*(r+1),dx:ux*(dist-r-4),dy:uy*(dist-r-4)}};
    }
    function reserveLine(a){
      const from={x:x+a.x,y:y+a.y};
      connector({from,to:{x:from.x+a.dx,y:from.y+a.dy}},1);
    }
    function slot(index){
      const side=index%2===0?1:-1;
      const level=index>>1;
      const left=level===3?x-w/2:side===1?x+d:x-d-w;
      const top=level===3?(side===1?y-d-h:y+d):y-h/2+(level===0?0:level===1?-h-4:h+4);
      if(left<2||top<2||left+w>width-2||top+h>height-2||inside&&!inside(left,top,w,h)||visit(left,top,left+w,top+h)||
        curves?.overlaps(left,top,left+w,top+h))return;
      // A diagonal label can appear closer to another event in the same
      // cluster. Connect it to the correct dot when the way is clear.
      const link=nearby&&reach&&level>0&&level<3&&leaderTo(left,top);
      if(link)reserveLine(link.leader);
      reserve(left,top,w,h,3);
      return link?{left,top,index,leader:link.leader}:{left,top,index};
    }
    if(preferred!=null){
      const previous=slot(preferred);
      if(previous)return previous;
    }
    for(let i=0;i<8;i++)if(i!==preferred){
      const pick=slot(i);
      if(pick)return pick;
    }
    // Catalog names can move beyond an obscuring panel. Explicit path
    // captions also get a short leader when nearby markers fill all slots.
    if(!leaders||leaders==='curve'||!reach||!nearby&&!panels.length)return;
    let best;
    for(const p of panels){
      if(x<p.left-r||x>p.right+r||y<p.top-r||y>p.bottom+r)continue;
      const pad=Math.max(10,gap);
      const cx=Math.max(2,Math.min(width-w-2,x-w/2)),cy=Math.max(2,Math.min(height-h-2,y-h/2));
      offer(cx,p.top-pad-h);offer(cx,p.bottom+pad);
      offer(p.left-pad-w,cy);offer(p.right+pad,cy);
    }
    function offer(left,top){
      if(left<2||top<2||left+w>width-2||top+h>height-2||inside&&!inside(left,top,w,h))return;
      if(visit(left,top,left+w,top+h))return;
      const link=leaderTo(left,top);
      if(link&&(!best||link.dist<best.dist))best={left,top,...link};
    }
    if(nearby)for(let i=1;i<=3&&!best;i++){
      const offset=Math.min(reach,d+i*(h+4));
      for(const sign of [-1,1]){
        const row=sign<0?y-offset-h:y+offset;
        offer(x-w/2,row);offer(x+d,row);offer(x-d-w,row);
        offer(x+offset,row);offer(x-offset-w,row);
        offer(sign<0?x-offset-w:x+offset,y-h/2);
      }
      if(offset===reach)break;
    }
    if(best&&nearby)reserveLine(best.leader);
    if(best)reserve(best.left,best.top,w,h,3);
    return best;
  }
  // Edge captions must stay on a particular meridian or parallel.
  function claim(x,y,w,h){
    if(x<0||y<0||x+w>width||y+h>height||inside&&!inside(x,y,w,h))return false;
    if(avoid&&visit(x,y,x+w,y+h))return false;
    reserve(x,y,w,h);
    return true;
  }
  return {reserve,panel,place,connector,claim,overlaps:(left,top,right,bottom)=>visit(left,top,right,bottom)};
}
export const anchors={'top-left':'Upper left','top-center':'Upper center','top-right':'Upper right',
  'bottom-left':'Lower left','bottom-center':'Lower center','bottom-right':'Lower right'};
export const captureDefaults=Object.freeze({format:'png',width:1920,height:1080,fps:24,step:5,duration:120,offset:0,quality:90,background:'scene',fit:'contain',annotations:true,panelPlacement:'auto',floatingPlacement:'auto',panelMargin:2});
export const shotTransitions={smooth:'Smooth',linear:'Linear','ease-in':'Ease in','ease-out':'Ease out',hold:'Hold until cut','cut-in':'Cut after first frame'};
export function shotPose(input){
  if(!input)return null;
  const {view,map,rotation,zoom,inertial=false}=input;
  if(view==='map'&&map&&[map.x,map.y,map.zoom].every(Number.isFinite)&&map.zoom>0&&
      (map.framed===undefined||typeof map.framed==='boolean'))
    return {view,map:{x:map.x,y:map.y,zoom:map.zoom,...(map.framed&&{framed:true})}};
  if(['globe','ride'].includes(view)&&Array.isArray(rotation)&&rotation.length===4&&rotation.every(Number.isFinite)&&
    Math.abs(Math.hypot(...rotation)-1)<1e-6&&typeof inertial==='boolean'&&Number.isFinite(zoom)&&
    (view==='ride'?zoom>=-.82&&zoom<=1.04:zoom>=-8.35&&zoom<=3.62))
    return {view,rotation:[...rotation],zoom,inertial};
  throw Error('Choose a complete map or 3D camera pose for the shot.');
}
export function shotSettings(data,index=0){
  const {name='',offset=0,duration=120,step=5,transition='smooth',from=null,to=null}=data;
  if(typeof name!=='string'||![offset,duration,step].every(Number.isFinite)||duration<0||!step||typeof transition!=='string'||!Object.hasOwn(shotTransitions,transition))
    throw Error('Check shot '+(index+1)+' timing and transition.');
  const shot={name:name.trim()||'Shot '+(index+1),offset,duration,step,transition,from:shotPose(from),to:shotPose(to)};
  if(shot.to&&(!shot.from||shot.from.view!==shot.to.view||shot.from.inertial!==shot.to.inertial))
    throw Error('Choose start and end cameras in the same projection and frame.');
  if(data.frameCount!==undefined){
    if(!Number.isSafeInteger(data.frameCount)||data.frameCount<2)throw Error('Choose at least two whole frames for custom shot timing.');
    shot.frameCount=data.frameCount;
  }
  Object.assign(shot,turnSettings(data,shot.from?.view));
  if(shot.turns&&!shot.frameCount&&Math.round(duration*1000)===0)
    throw Error('Use a frame count for camera turns at a fixed time.');
  return shot;
}
export function shotCamera(shot,fraction){
  if(!shot.to&&!shot.turns)return shot.from;
  return cameraAt([{time:0,camera:shot.from,transition:shot.transition,turns:shot.turns,turnAxis:shot.turnAxis},
    {time:1,camera:shot.to??shot.from}],fraction);
}
export function reverseShot(data){
  const shot=shotSettings(data);
  const reverse={'ease-in':'ease-out','ease-out':'ease-in',hold:'cut-in','cut-in':'hold'};
  // Offsets and durations are independently rounded on the scenario clock.
  const end=Math.round(shot.offset*1000)+Math.sign(shot.step)*Math.round(shot.duration*1000);
  const swap=shot.to&&(shot.frameCount||Math.round(shot.duration*1000)>0);
  return {...shot,offset:end/1000,step:-shot.step,transition:reverse[shot.transition]??shot.transition,
    ...(shot.turns&&{turns:-shot.turns}),
    from:swap?shot.to:shot.from,to:swap?shot.from:shot.to};
}
export function captureSettings(data){
  const {shots=[],...fields}=data??{};
  if(!Array.isArray(shots))throw Error('Expected a list of shots.');
  const p={...captureDefaults,...fields};
  for(const key in p)if(!Object.hasOwn(captureDefaults,key)||typeof p[key]!==typeof captureDefaults[key]||
    typeof p[key]==='number'&&!Number.isFinite(p[key]))throw Error('Invalid capture property '+key+'.');
  if(![p.width,p.height].every(x=>Number.isSafeInteger(x)&&x>0)||p.fps<=0||p.quality<=0||p.quality>100||
    !['png','webm'].includes(p.format)||!['scene','transparent'].includes(p.background)||!['contain','crop','map'].includes(p.fit))throw Error('Choose positive whole pixel dimensions, frame rate and image quality.');
  if(![p.panelPlacement,p.floatingPlacement].every(k=>['auto','frame','viewer'].includes(k))||p.panelMargin<0||p.panelMargin>=50)throw Error('Choose an annotation layout and a margin from 0 to less than 50 percent.');
  if(p.format==='webm'&&(p.background==='transparent'||p.step===0||p.duration<0||!Number.isSafeInteger(1+Math.floor(p.duration/Math.abs(p.step)))))throw Error('Use a scene background and nonzero time step for WebM movies.');
  if(shots.length)p.shots=shots.map(shotSettings);
  return p;
}
export function captureRequest(display,options={}){
  const {preset,...overrides}=options;
  const base=preset==null?display?.capture:display?.capturePresets?.find(row=>row.name===preset)?.settings;
  if(preset!=null&&!base)throw Error('Unknown export preset '+preset+'.');
  return captureSettings({...base,...overrides});
}
export const geometryKinds={axes:'Coordinate axes',vector:'Vector',distance:'Distance / access link',angle:'Angle',plane:'Plane',cone:'Guide cone',zone:'Attitude keep-in / keep-out',polyline:'Custom polyline',range:'Ground range rings / sector',device:'Sensor, antenna or chain'};
export const rangeDefaults=Object.freeze({startDeg:0,sweepDeg:360,edges:true,levels:Object.freeze([]),unit:'km',digits:1});
// Below pi times the polar radius, all azimuths have unambiguous shortest
// paths, even for a moving origin crossing the equator.
const maxGroundRange=Math.PI*6378.137*(1-1/298.257223563);
function checkRadius(km){
  check(Number.isFinite(km)&&km>0&&km<maxGroundRange,'Use a positive WGS84 ground radius below 19,970.326 km to avoid antipodal ambiguity.');
}
export const geometryFrames={RIC:'Radial / in-track / cross-track',LVLH:'LVLH · CCSDS',VNB:'Velocity / normal / binormal',body:'Realized spacecraft body',TEME:'TEME',GCRF:'GCRF',EME2000:'EME2000 · J2000',ECEF:'Earth fixed',ITRF:'ITRF',ENU:'Local east / north / up',FRD:'Platform forward / right / down'};
export const vectorChoices={'@velocity':'Inertial velocity','@acceleration':'Acceleration','@momentum':'Angular momentum','@sun':'Sun direction','@moon':'Moon direction','@nadir':'Geocentric nadir','@x':'Frame X','@y':'Frame Y','@z':'Frame Z'};
export const liveOrigins=Object.freeze({'@selected':'Selected spacecraft','@observer':'Current observer',earth:'Earth center'});
export const noradKey=id=>typeof id==='string'&&/^norad:[1-9][0-9]*$/.test(id)&&Number.isSafeInteger(Number(id.slice(6)));
export const liveVehicle=id=>id==='@selected'||noradKey(id);
export function catalogFilter(match){
  const keys=['query','orbit','type','owner','purpose'];
  check(match&&typeof match==='object'&&!Array.isArray(match)&&
    Object.entries(match).every(([k,v])=>keys.includes(k)&&typeof v==='string'),'Use text for the catalog search, orbit, type, owner and purpose.');
  const spec=Object.fromEntries(keys.map(k=>[k,(match[k]??'').trim()]));
  check(['','LEO','MEO','GEO','HEO','unknown'].includes(spec.orbit)&&
    ['','payload','rocket-body','debris','unknown'].includes(spec.type),'Choose a supported orbit class and object type.');
  return spec;
}
export function liveFleets(data=[]){
  check(Array.isArray(data),'Provide a list of catalog groups.');
  const names=new Set();
  return data.map(g=>{
    const name=typeof g?.name==='string'&&g.name.trim();
    const match=g?.match===undefined?null:catalogFilter(g.match);
    check(name&&!names.has(name)&&Array.isArray(g.members)&&(match||g.members.length),'Use distinct group names and at least one NORAD ID per fixed group.');
    names.add(name);
    const members=new Set();
    for(const id of g.members){
      check(['string','number'].includes(typeof id)&&noradKey('norad:'+id),'Use positive integer NORAD IDs in '+name+'.');
      members.add(String(id));
    }
    return {name,members:[...members],...(match&&{match})};
  });
}
// These refer to the current selection and observer, even if a guide is
// drawn at Earth center. Portable presets remap them as scalars and events.
export const liveDrivers=Object.freeze({
  '@live:elevation':{label:'Observer elevation',unit:'deg',low:0,high:90},
  '@live:azimuth':{label:'Observer azimuth',unit:'deg',low:0,high:360},
  '@live:range':{label:'Observer range',unit:'km',low:0,high:3000},
  '@live:delay':{label:'One-way light time',unit:'s',low:0,high:.01},
  '@live:rangeRate':{label:'Range rate',unit:'km/s',low:-7,high:7},
  '@live:sunlight':{label:'Sunlight fraction',unit:'',low:0,high:1},
  '@live:altitude':{label:'Geodetic altitude',unit:'km',low:0,high:1000},
  '@live:speed':{label:'Inertial speed',unit:'km/s',low:0,high:10},
  '@live:latitude':{label:'Latitude',unit:'deg',low:-90,high:90},
  '@live:longitude':{label:'Longitude',unit:'deg',low:-180,high:180},
  '@live:visible':{label:'Above geometric horizon',event:true},
  '@live:approaching':{label:'Approaching observer',event:true},
  '@live:sunlit':{label:'At least partly sunlit',event:true},
  '@live:eclipse':{label:'In full Earth shadow',event:true}
});
export function liveFrames(origin,projection){
  const frames=['TEME','ECEF','GCRF','EME2000'];
  if(liveVehicle(origin))frames.unshift('RIC','LVLH','VNB');
  if(origin==='@observer')frames.unshift('ENU');
  const options=Object.fromEntries(frames.map(k=>[k,geometryFrames[k]]));
  if(origin==='@selected'&&projection==='ride')options.model='Rendered spacecraft model';
  return options;
}
export function liveVectors(origin){
  const keys=['@sun','@moon','@x','@y','@z'];
  if(origin!=='earth')keys.unshift('@nadir');
  if(liveVehicle(origin))keys.unshift('@velocity','@acceleration','@momentum');
  return Object.fromEntries(keys.map(k=>[k,vectorChoices[k]]));
}
export function validateLiveGeometry(specs,projection){
  for(const g of specs??[]){
    if(g.when&&!liveDrivers[g.when]?.event||['device','zone'].includes(g.kind))
      throw Error('Use Studio for equipment, constraints and named conditions.');
    for(const s of g.effects??[]){
      const input=liveDrivers[s.id];
      if(!Object.hasOwn(liveDrivers,s.id)||!!input.event!==['visible','highlight','pulse'].includes(s.effect)||
        s.when&&!liveDrivers[s.when]?.event||s.time!=='clock'||s.inputMap||s.whenMap)
        throw Error('Choose a compatible Live quantity or event. Named calculations require Studio.');
      if(s.unit)conversionFactor(input.unit,s.unit);
    }
    if(!Object.hasOwn(liveOrigins,g.origin)&&!noradKey(g.origin))throw Error('Choose a Live origin or open the named object in Studio.');
    if(g.ride?.mode==='diagram'&&g.origin!=='@selected')throw Error('Center the ride diagram on the selected spacecraft.');
    if(g.kind==='distance'){
      if(g.origin===g.source||!Object.hasOwn(liveOrigins,g.source)&&!noradKey(g.source))throw Error('Choose two different Live link endpoints.');
      continue;
    }
    if(g.frame==='model'&&projection!=='ride')throw Error('Rendered model axes require a Live ride. Choose an orbital frame for other views.');
    if(!Object.hasOwn(liveFrames(g.origin,projection),g.frame))throw Error('Choose a frame available at this Live origin.');
    const vectors=liveVectors(g.origin);
    if(!['axes','polyline','range'].includes(g.kind)&&!Object.hasOwn(vectors,g.source)||
       g.kind==='angle'&&!Object.hasOwn(vectors,g.secondary))throw Error('Choose a direction available at this Live origin.');
  }
}
export const geometryDefaults=Object.freeze({kind:'axes',origin:'',frame:'RIC',source:'@velocity',secondary:'@nadir',vertices:Object.freeze([]),closed:false,caption:'',
  zoneId:'',alarmColor:'#ff765e',beamMode:'auto',statusTint:true,obstructions:true,when:'',km:1200,degrees:25,color:'#7fead4',width:1.6,opacity:90,visible:true,label:true});
// Ride geometry is opt-in. A diagram uses the current craft as its local
// origin, while scene geometry can also refer to distant objects.
export function geometryInView(spec,rideId,parent){
  if(!spec.visible)return false;
  if(!rideId)return !spec.ride?.only;
  if(!spec.ride)return false;
  if(spec.ride.mode==='scene')return true;
  return (spec.kind==='device'?parent:spec.origin)===rideId;
}
export function groundVertex(v){
  const radius=Math.hypot(v[0],v[1],v[2]/(1-1/298.257223563));
  if(!Number.isFinite(radius)||radius<1e-8)throw Error('A surface vertex needs a direction from Earth center.');
  return Math.abs(radius-6378.137)<1e-9?v:v.map(x=>6378.137*(x/radius));
}
// Pure edits on local offsets, independent of camera pose and simulation time.
// Keep untouched vertices intact when working with long outlines.
export function editVertices(shape,edits){
  if(shape?.kind!=='polyline'||!Array.isArray(shape.vertices)||!Array.isArray(edits))
    throw Error('Choose a custom polyline and an array of vertex edits.');
  const vertices=shape.vertices.slice();
  for(const {op,index,point} of edits){
    if(!['set','insert','remove'].includes(op))throw Error('Choose set, insert or remove.');
    if(!Number.isInteger(index)||index<0||index>vertices.length-(op==='insert'?0:1))
      throw Error('Choose a valid zero-based vertex index.');
    if(op==='remove')vertices.splice(index,1);
    else{
      if(!Array.isArray(point)||point.length!==3||!point.every(Number.isFinite))
        throw Error('Provide three finite offsets in km.');
      vertices.splice(index,op==='insert'?0:1,shape.surface?groundVertex(point.slice()):point.slice());
    }
  }
  if(vertices.length<(shape.closed?3:2))throw Error('Keep at least two points, or three for a closed outline.');
  return {...shape,vertices};
}
export const rotatableGuide=kind=>['axes','vector','angle','cone','plane'].includes(kind);
function guideTurn(kind,key,value){
  if(!rotatableGuide(kind)||key==='secondaryRotation'&&kind!=='angle')
    throw Error('Apply a local rotation to a vector, axes, angle, plane or cone. Only angles have a second rotation.');
  const {axis,degrees}=value??{};
  if(!Array.isArray(axis)||axis.length!==3||!axis.every(Number.isFinite)||!Number.isFinite(degrees)||
    Object.keys(value).some(k=>k!=='axis'&&k!=='degrees'))throw Error('Give a rotation axis with three finite components and an angle in degrees.');
  const size=Math.hypot(...axis);
  if(!Number.isFinite(size)||size<1e-14)throw Error('Choose a nonzero rotation axis.');
  return {axis:Math.abs(size-1)<1e-14?axis.slice():axis.map(x=>x/size),degrees:degrees%360};
}
// Pre-multiply an existing display offset by an active right-handed turn
// in the selected frame. Keep the source vector and its dependencies intact.
export function rotateGuide(data,axis,degrees,part='primary'){
  const shape=geometrySettings(data);
  if(!['primary','secondary'].includes(part))throw Error('Choose primary or secondary.');
  const key=part==='secondary'?'secondaryRotation':'rotation';
  const next=guideTurn(shape.kind,key,{axis,degrees});
  return applyGuideTurn(shape,key,next.axis,next.degrees);
}
// Per-sample path for normalized frame axes. Never overwrite an authored
// rotation or accumulate a previous clock sample into the next one.
export function applyGuideTurn(base,key,axis,angle){
  const degrees=angle%360;
  if(!degrees)return base;
  const next={axis,degrees},prior=base[key];
  if(!prior)return {...base,[key]:next};
  const shape={...base};
  const quaternion=r=>{
    const a=r.degrees*Math.PI/360;
    return [r.axis.map(x=>x*Math.sin(a)),Math.cos(a)];
  };
  const [v,w]=quaternion(next),[u,s]=quaternion(prior),c=vectorCross(v,u);
  const q=c.map((n,i)=>n+w*u[i]+s*v[i]),t=w*s-vectorDot(v,u),r=Math.hypot(...q);
  if(r<1e-14)delete shape[key];
  else shape[key]={axis:q.map(x=>(t<0?-x:x)/r),degrees:Math.atan2(r,Math.abs(t))*360/Math.PI};
  return shape;
}
export const routePalette=Object.freeze(['#61d9c3','#76b4ff','#ce99ff','#efb972','#fe8f99','#bee879']);
export function geometrySettings(data){
  const {effects,ride,surface,geodesic=false,measure='none',measureUnit='km',measureDigits=2,rotation,secondaryRotation,routeColors,routeLabels,range,...settings}=data??{};
  const g={...geometryDefaults,...settings};
  if(g.kind==='range'){
    check(g.origin!=='earth'&&(settings.frame===undefined||settings.frame==='ECEF'),'Ground rings need an object or observer and use Earth-fixed positions.');
    check(range===undefined||isDict(range)&&Object.keys(range).every(k=>Object.hasOwn(rangeDefaults,k)),'Check the ground ring properties.');
    const r={...rangeDefaults,...range};
    checkRadius(g.km);
    check(Number.isFinite(r.startDeg)&&Math.abs(r.startDeg)<=360&&Number.isFinite(r.sweepDeg)&&Math.abs(r.sweepDeg)<=360&&r.sweepDeg!==0&&typeof r.edges==='boolean',
      'Use a start bearing within ±360° and a nonzero signed sweep up to 360°.');
    check(Array.isArray(r.levels)&&Array.from(r.levels).every((x,i)=>Number.isFinite(x)&&x>(r.levels[i-1]??0)&&x<100),
      'Enter increasing inner ring percentages strictly between 0 and 100.');
    check(['km','m','nmi'].includes(r.unit)&&Number.isInteger(r.digits)&&r.digits>=0&&r.digits<=8,'Choose a range label unit and 0–8 decimals.');
    g.frame='ECEF';g.range={...r,levels:r.levels.slice()};
  }else check(range===undefined,'Range controls require ground rings or a sector.');
  if(routeColors!==undefined){
    check(g.kind==='device'&&Array.isArray(routeColors)&&routeColors.length>0&&
      Array.from(routeColors).every(c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c)),
      'Use a list of hex colors for the routes in a relay chain.');
    g.routeColors=routeColors.slice();
  }
  if(routeLabels!==undefined){
    check(g.kind==='device'&&typeof routeLabels==='boolean','Choose whether to label route numbers on a relay chain.');
    if(routeLabels)g.routeLabels=true;
  }
  if(settings.frame===undefined&&g.origin==='@observer'&&g.kind!=='range')g.frame='ENU';
  if(settings.frame===undefined&&g.origin==='earth')g.frame='ECEF';
  for(const key of Object.keys(settings))if(!Object.hasOwn(geometryDefaults,key)||typeof g[key]!==typeof geometryDefaults[key])
    throw Error('Check geometry property '+key+'.');
  for(const [key,r] of [['rotation',rotation],['secondaryRotation',secondaryRotation]])if(r!==undefined){
    const turn=guideTurn(g.kind,key,r);
    if(turn.degrees)g[key]=turn;
  }
  if(!Array.isArray(g.vertices)||g.vertices.some(v=>!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite))||
    g.kind==='polyline'&&g.vertices.length<(g.closed?3:2))throw Error('Use one X, Y, Z offset in km per line. Closed outlines need at least three points.');
  if(surface!==undefined&&typeof surface!=='boolean')throw Error('Choose whether the outline follows Earth.');
  if(typeof geodesic!=='boolean'||geodesic&&!surface)throw Error('Geodesics require a WGS84 surface outline.');
  if(!['none','length','area','both'].includes(measure)||!geodesic&&measure!=='none'||
    measure==='area'&&!g.closed||!['km','m','nmi'].includes(measureUnit)||
    !Number.isInteger(measureDigits)||measureDigits<0||measureDigits>8)
    throw Error('Check geodesic measurements, units and precision (0–8). Area requires a closed outline.');
  if(geodesic)Object.assign(g,{geodesic,measure,measureUnit,measureDigits});
  if(surface){
    if(g.kind!=='polyline'||g.origin!=='earth'||g.frame!=='ECEF')throw Error('A surface outline uses Earth center and the ECEF frame.');
    g.surface=true;g.vertices=g.vertices.map(groundVertex);
    for(let i=g.closed?0:1;i<g.vertices.length;i++){
      const a=g.vertices[i],b=g.vertices[(i+g.vertices.length-1)%g.vertices.length];
      if(Math.hypot(a[0]+b[0],a[1]+b[1],a[2]+b[2])<1e-6)
        throw Error('Add an intermediate point between antipodal surface vertices.');
    }
  }
  if(g.zoneId&&!/^[1-9][0-9]*$/.test(g.zoneId)||!/^#[0-9a-f]{6}$/i.test(g.alarmColor))throw Error('Choose a pointing constraint and an alarm color.');
  if(!['auto','footprint','volume'].includes(g.beamMode))throw Error('Select a supported instrument display mode.');
  if(!Object.hasOwn(geometryKinds,g.kind)||!g.origin||!g.frame||!g.source||!g.secondary||
    ![g.km,g.degrees,g.width,g.opacity].every(Number.isFinite)||g.km<=0||g.degrees<=0||g.degrees>=180||
    g.width<=0||g.opacity<0||g.opacity>100||!/^#[0-9a-f]{6}$/i.test(g.color))throw Error('Check the geometry origin, lengths, angle, opacity and color.');
  if(ride!==undefined){
    check(isDict(ride)&&['diagram','scene'].includes(ride.mode)&&Object.keys(ride).every(k=>['mode','only','spanKm','occlude'].includes(k))&&
      (ride.only===undefined||typeof ride.only==='boolean'),'Choose a ride projection and visibility.');
    check(ride.occlude===undefined||ride.mode==='scene'&&typeof ride.occlude==='boolean','Spacecraft occlusion requires actual positions and a boolean setting.');
    const spanKm=ride.spanKm??3600;
    check(ride.mode==='diagram'?Number.isFinite(spanKm)&&spanKm>0&&Number.isFinite(1/spanKm)&&ride.spanKm!==null:
      ride.spanKm===undefined,'Set a positive span in km for the ride diagram only.');
    g.ride={mode:ride.mode,...(ride.only&&{only:true}),...(ride.occlude&&{occlude:true}),...(ride.mode==='diagram'&&{spanKm})};
  }
  if(effects!==undefined){
    check(Array.isArray(effects),'Expected a list of geometry effects.');
    if(effects.length){
      g.effects=effects.map(s=>{
        check(s&&typeof s==='object'&&Object.keys(s).every(key=>['id','effect','time','when','invert','inputMap','whenMap','missing','low','high','from','to','unit','ramp','bands','min','max','period','digits','axis'].includes(key)),'Check geometry effect properties.');
        check(supportsGeometryEffect(g.kind,s.effect),s.effect==='length'?'Guide length cannot change equipment, a link or custom vertices.':'This effect does not apply to the selected geometry.');
        check(!s.unit||!['highlight','visible','pulse'].includes(s.effect),'Event effects cannot use scalar units.');
        const out=visualBinding(s,true);
        if(g.kind==='range'&&s.effect==='length'){
          if(out.min!=null)checkRadius(out.min);
          if(out.max!=null)checkRadius(out.max);
        }
        if(guideRotationEffect(s.effect)){
          const axis=s.axis===undefined?[0,0,1]:s.axis;
          out.axis=guideTurn(g.kind,s.effect==='turn'?'rotation':'secondaryRotation',{axis,degrees:0}).axis;
        }else check(s.axis===undefined,'Only rotation effects accept a frame axis.');
        return out;
      });
    }
  }
  return g;
}
// Native path quantities follow the specific target. Named Workbench
// quantities instead keep their own input objects even for a group path.
const orbitalQuantities=Object.freeze({
  '@altitude':{label:'Geodetic altitude',unit:'km',low:0,high:1000},
  '@speed':{label:'Inertial speed',unit:'km/s',low:0,high:10},
  '@latitude':{label:'Geodetic latitude',unit:'deg',low:-90,high:90},
  '@radial':{label:'Geocentric radial speed',unit:'km/s',low:-1,high:1}
});
export const pathQuantities=Object.freeze({...orbitalQuantities,
  '@sunlight':{label:'Visible solar disc',unit:'%',low:0,high:100},
  '@solarClearance':{label:'Sun center above Earth limb',unit:'deg',low:-10,high:10},
  '@elevation':{label:'Elevation above horizon',unit:'deg',low:0,high:90,sky:true},
  '@slantRange':{label:'Observer slant range',unit:'km',low:0,high:3000,sky:true},
  '@lightTime':{label:'One-way light time',unit:'ms',low:0,high:10,sky:true}
});
export const markerQuantities=Object.freeze({...orbitalQuantities,
  '@longitude':{label:'Longitude',unit:'deg',low:-180,high:180}
});
// Only seed a new selection. Authored limits, including reversed ramps,
// must survive loading, reopening an editor and changing the output style.
export function angularDomain(node){
  switch(node?.op){
    case 'latitude':case 'locationLatitude':case 'elevation':return {low:-90,high:90};
    case 'longitude':case 'locationLongitude':case 'signedAngle':return {low:-180,high:180};
    case 'azimuth':return {low:0,high:360};
    case 'angle':return {low:0,high:180};
  }
}
export function effectRange(key){
  if(guideRotationEffect(key))return [-45,45];
  if(key==='aperture')return [5,45];
  return key==='size'?[3,20]:key==='angle'?[0,360]:key==='width'?[1,5]:key==='length'?[100,1500]:[0,100];
}
export function markerOutput(spec,a){
  const [low,high]=effectRange(spec.effect);
  return (spec.min??low)*(1-a)+(spec.max??high)*a;
}
export function rampFraction(spec,value){
  const a=Math.min(1,Math.max(0,(value-spec.low)/(spec.high-spec.low)));
  switch(spec.ramp){
    case 'smooth':return a*a*(3-2*a);
    case 'threshold':return Number(a>=.5);
    case 'steps':return Math.min(spec.bands-1,Math.floor(a*spec.bands))/(spec.bands-1);
    default:return a;
  }
}
export function rampColor(from,to,a){
  if(a===0)return from;
  if(a===1)return to;
  return '#'+[1,3,5].map(i=>Math.round(parseInt(from.slice(i,i+2),16)*(1-a)+parseInt(to.slice(i,i+2),16)*a).toString(16).padStart(2,'0')).join('');
}
// Generate explicit edges for discrete scales, including an exact midpoint
// for thresholds. Sample subpixel bands instead of building unbounded CSS.
export function rampStops(spec,from=spec.from,to=spec.to){
  const n=spec.ramp==='steps'?spec.bands:spec.ramp==='threshold'?2:0;
  const stops=[];
  function add(x,a){
    const color=spec.effect==='opacity'?to+Math.round(255*((spec.min??0)*(1-a)+(spec.max??100)*a)/100).toString(16).padStart(2,'0'):rampColor(from,to,a);
    stops.push([x,color]);
  }
  if(n&&n<=128){
    for(let i=0;i<n;i++){add(i/n,i/(n-1));add((i+1)/n,i/(n-1));}
  }else{
    const samples=n?128:spec.ramp==='smooth'?16:1;
    for(let i=0;i<=samples;i++)add(i/samples,rampFraction({...spec,low:0,high:1},i/samples));
  }
  return stops;
}
export function readoutSources(block,sharedOnly=false){
  const p=block.panel;
  const ids=[sharedOnly&&block.whenMap?null:block.when,sharedOnly&&block.conditionMap?null:p?.condition];
  if(p?.source?.startsWith('value:'))ids.push(p.source.slice(6));
  if(!sharedOnly)for(const row of p?.series??[])if(row.source.startsWith('value:'))ids.push(row.source.slice(6));
  for(const m of block.text.matchAll(/\{(?:value|unit|title):([^{}|\n]+)(?:\|\d{1,2})?\}/g))ids.push(m[1]);
  return [...new Set(ids.filter(Boolean))];
}
export function readoutReferences(block){
  const refs=[block.panel?.object,block.subject].filter(id=>id&&id!=='@selected');
  for(const row of block.panel?.series??[]){
    if(row.subject&&row.subject!=='@selected')refs.push(row.subject);
    refs.push(...graphicReferences(row));
  }
  return [...new Set([...readoutSources(block),...graphicReferences(block),...refs])];
}
function readoutMember(block,recordId){
  const anchor=block.subject||block.panel?.object;
  return anchor&&anchor!=='@selected'?anchor:recordId!=null?'sat:'+recordId:null;
}
export function readoutLookup(block,context,lookup,cache,map=block.inputMap){
  const member=map&&Object.values(map).includes('@member')?readoutMember(block,context.record?.[0]):null;
  const identity=map?JSON.stringify([map,member]):context.readoutIdentity??'';
  const get=(id,key,time)=>{
    if(key==='value'&&time!==context.time)return lookup?.(id,key,time,map,member);
    const k=(key==='value'?identity:'')+key+':'+id;
    if(!cache.has(k))cache.set(k,lookup?.(id,key,time,map,member));
    return cache.get(k);
  };
  get.identity=identity;
  return get;
}
// Only capture decisions actually used for this paint. In particular, an
// invisible panel must not trigger another Workbench evaluation for its ink.
export function readoutTest(get,id,time){
  try{
    const v=get(id,'value',time);
    return typeof v==='boolean'?v:null;
  }catch{return null;}
}
export function readoutDiagnostic(b,index,textVisible,row,sample){
  const p=b.panel,member=readoutMember(b,row?.decisionRecord);
  const inputs=map=>Object.fromEntries(Object.entries(map??{}).map(([key,id])=>[key,id==='@member'?member:id]));
  const branch=(id,map,value)=>id?{id,shared:map===undefined,inputs:inputs(map??b.inputMap),
    state:value===undefined?'skipped':value===null?'unavailable':value?'true':'false'}:null;
  const visibility=branch(b.when,b.whenMap,row?.visibility);
  const accent=branch(p?.condition,b.conditionMap,row?.accent);
  const state=!textVisible?'layerOff':!b.visible?'disabled':!row?'empty':
    row.drag?'adjusting':visibility?.state==='unavailable'?'unavailable':
    visibility?.state==='false'?'outside':sample?.crowded?'crowded':
    !sample?.visible?'offscreen':sample.parked?'parked':'visible';
  const evaluated=row&&!row.drag&&(!visibility||visibility.state==='true');
  return {index,kind:p?.kind??'text',state,subject:b.subject??'@selected',attachment:p?.object??'',
    inputs:inputs(b.inputMap),visibility,accent,
    ink:evaluated?(row.accent===true?p.accent:b.ink):null,
    priority:evaluated?row.priority:null,visible:!!sample?.visible,
    text:sample?.text??null,scale:sample?.visible?sample.scale??1:null};
}
function checkLiveBlock(b){
  const p=b.panel;
  if(b.subject&&!liveVehicle(b.subject)||p?.object&&!liveVehicle(p.object))
    throw Error('Choose a pinned spacecraft or follow the selection for this readout.');
  if(b.inputMap||b.whenMap||b.conditionMap)throw Error('Workbench input substitutions require Studio.');
  for(const id of [b.when,p?.condition])if(id&&!liveDrivers[id]?.event)
    throw Error('Choose a Live event for visibility and accent conditions.');
  for(const id of readoutSources(b))if(!Object.hasOwn(liveDrivers,id))
    throw Error('Choose a Live value or open Studio to use Workbench fields.');
  if(!p||!['trend','gauge'].includes(p.kind))return;
  if(p.kind==='trend'&&p.sampling==='scenario')throw Error('Use a moving time window in Live. Entire scenario requires Studio.');
  if(p.series){
    for(const row of p.series)if(row.inputMap||row.subject&&!liveVehicle(row.subject))
      throw Error('Use a pinned spacecraft or the current selection for a Live plot line.');
    return checkTrendUnits(p,source=>{
      const d=liveDrivers[source.startsWith('value:')?source.slice(6):'@live:'+source];
      if(!d||d.event)throw Error('Choose a numeric Live quantity for each plot line.');
      return d.unit??'';
    });
  }
  const q=p.source.startsWith('value:')?liveDrivers[p.source.slice(6)]:liveDrivers['@live:'+p.source];
  if(!q||q.event)throw Error('Choose a numeric Live quantity for the readout.');
  if(p.unit)conversionFactor(q.unit,p.unit);
}
export const pathEventModes=Object.freeze({
  highlight:'Highlight during',highlightOutside:'Highlight outside',inside:'Show only during',outside:'Show only outside'
});
export const pathLighting=Object.freeze({all:'All lighting conditions',sunlight:'Full sunlight',lit:'Any sunlight',
  penumbra:'Partial shadow only',shadow:'Partial or full shadow',eclipse:'Full shadow only'});
export const pathDefaults=Object.freeze({
  target:'@selected',visible:true,frame:'viewer',units:'orbits',past:.5,future:.5,
  futureUnits:'',startUTC:'',endUTC:'',endpoints:false,
  stepSeconds:90,tolerance:.65,width:1.6,opacity:94,fade:50,dash:'future',
  dashPattern:'12 5 2 5',dashOffset:0,dashCap:'round',dashRate:0,dashEpoch:'',
  pastColor:'#70dbff',futureColor:'#ffc463',gradient:false,projections:false,
  head:'off',headColor:'#a9efff',headRadius:3.5,
  quantity:'',memberInput:'',unit:'',low:0,high:1,ramp:'linear',bands:5,missing:'base',
  nodes:false,apsides:false,maneuvers:true,maskCrossings:false,eventLabels:'type',eventColor:'#ffd69c',eventRadius:3,
  lightFilter:'all',penumbra:false,umbra:false,
  ticks:false,tickSeconds:60,tickEvery:5,tickEpoch:'',tickLabels:'utc',tickPrecision:'auto',tickColor:'#bcece7',tickRadius:2.5,tickMajorDrops:false,
  plane:false,dataStyle:false,highlight:'',highlightInput:'',eventMode:'highlight',highlightColor:'#ff739a'
});
// Keep the editor's planning units and the renderer's retention accounting
// together. These are charges against a cache, not JS heap measurements.
export const pathCapacity=Object.freeze({primary:24*1048576,comparison:4*1048576,
  orbit:8192,page:1024,vertex:896,skyVertex:1280});
export function pathCadence(period,spec){
  const step=Math.max(1,Math.floor(Math.min(spec.stepSeconds*1000,period/48)));
  const tick=spec.ticks?Math.round(spec.tickSeconds*1000):Infinity;
  return {step,tick,page:Math.min(step,tick)*16};
}
const elapsedMs=Object.freeze({seconds:1000,minutes:60000,hours:3600000,days:86400000});
const validSpan=mode=>mode==='orbits'||Object.hasOwn(elapsedMs,mode)||mode==='scenario'||mode==='utc';
// The active camera clock and the scenario extent are independent. Never
// substitute wall time or the master clock for a paused comparison.
export function pathTimes(spec,period,time,scenario){
  function boundary(mode,offset,side,utc){
    if(mode==='utc')return Date.parse(utc);
    if(mode==='scenario'){
      if(!Number.isFinite(scenario?.[side]))throw Error('Choose a Studio scenario with a '+side+' time.');
      return scenario[side];
    }
    if(!Number.isFinite(time))throw Error('Provide the viewer time in Unix milliseconds for a moving path boundary.');
    return time+offset*(mode==='orbits'?period:elapsedMs[mode]);
  }
  const start=boundary(spec.units,-spec.past,'start',spec.startUTC);
  const end=boundary(spec.futureUnits||spec.units,spec.future,'end',spec.endUTC);
  if(!(Math.abs(start)<=8.64e15&&Math.abs(end)<=8.64e15))throw Error('Path dates are outside the simulation clock.');
  return {start,end};
}
export function estimatePathWork(input,records,{sky=false,comparison=false,time,scenario}={}){
  const spec=pathSettings(input);
  if(!Array.isArray(records))throw Error('Provide an array of spacecraft records for this path.');
  const cacheBytes=comparison?pathCapacity.comparison:pathCapacity.primary;
  const vertex=sky?pathCapacity.skyVertex:pathCapacity.vertex;
  let intervals=0,ticks=0,pages=0,unknown=0,nominalBytes=0,recorded=0;
  for(const row of records){
    const rate=typeof row?.[3]==='string'?Number(row[4]?.slice?.(52,63)):row?.[3];
    if(!(rate>0&&Number.isFinite(rate))){unknown++;continue;}
    const period=86400000/rate;
    const future=spec.futureUnits||spec.units;
    const relative=![spec.units,future].some(s=>s==='utc'||s==='scenario');
    const {start,end}=pathTimes(spec,period,relative?0:time,scenario);
    const duration=Math.max(0,end-start);
    if(!duration||!spec.visible)continue;
    const {step,tick,page}=pathCadence(period,spec);
    const n=Math.ceil(duration/step),marks=Math.ceil(duration/tick),count=Math.ceil(duration/page);
    // Use mean cadence for irregular recordings. The actual sliding window
    // can intersect fewer or more knots, or wholly miss an ascent.
    const rows=row[16]?.samples;
    const knots=rows?.length>1?Math.ceil(Math.min(1,duration/(rows.at(-1)[0]-rows[0][0]))*(rows.length-1)):0;
    recorded+=knots;
    intervals+=n;ticks+=marks;pages+=count;
    // Each grid mark can add both a vertex and a time event. Page ends
    // overlap. Clock alignment and shared vertices change the exact count.
    nominalBytes+=pathCapacity.orbit+count*pathCapacity.page+(n+knots+2*marks+count)*vertex;
  }
  if(!Number.isSafeInteger(nominalBytes))throw Error('Path estimate exceeds numeric precision. Check duration and spacing.');
  return {members:records.length,unknown,intervals,recorded,ticks,pages,nominalBytes,cacheBytes,exceedsCache:nominalBytes>cacheBytes};
}

// Screen-space summaries. Both the script interface and the pointer handler
// read the last drawn frame, including events with suppressed captions.
export function pathEventSnapshot(paths,query={}){
  if(!query||typeof query!=='object'||Array.isArray(query)||Object.keys(query).some(k=>!['x','y','radius','includeStatus'].includes(k)))
    throw Error('Use canvas coordinates x and y, optional hit radius and includeStatus.');
  if(query.includeStatus!==undefined&&typeof query.includeStatus!=='boolean')throw TypeError('Choose true or false for includeStatus.');
  const {x,y,radius=10}=query,hit=x!==undefined||y!==undefined;
  if(!Number.isFinite(radius)||radius<0||hit&&(!Number.isFinite(x)||!Number.isFinite(y))||!hit&&'radius' in query)
    throw Error('Choose finite canvas coordinates and a nonnegative radius in CSS pixels.');
  const frame=paths.eventFrame,groups=[];
  if(frame)for(const e of paths.events.values()){
    const r=e.radius/frame.scale;
    const d=hit?Math.hypot(x-e.closest.x,y-e.closest.y):0;
    if(hit&&d>Math.max(r,radius))continue;
    groups.push({count:e.count,caption:e.text,color:e.color,radius:r,
      closest:{...e.closest},first:{...e.first},last:{...e.last},...(hit&&{distance:d})});
  }
  groups.sort((a,b)=>hit?a.distance-b.distance||a.closest.time-b.closest.time:a.closest.time-b.closest.time);
  return {time:frame?.time??null,partial:frame?.partial??!!paths.active,groups,...(query.includeStatus&&{status:paths.status()})};
}

// In display files the pattern is plain text so it round-trips through
// editors and presets. Also accept numeric arrays from scripts.
export function pathDashArray(value){
  const lengths=Array.isArray(value)?value:
    typeof value==='string'&&value.trim()?value.trim().split(/\s*,\s*|\s+/).map(Number):[];
  if(!lengths.length||lengths.length%2||
     !lengths.every(x=>Number.isFinite(x)&&Math.fround(x)>0)||
     !Number.isFinite(Math.fround(lengths.reduce((a,b)=>a+b,0))))
    throw Error('Enter pairs of positive dash and gap lengths in pixels, for example 12 5 2 5.');
  return lengths;
}
export function pathStroke(spec,scale=1,time){
  const parts=spec.dash==='solid'?[]:spec.dash==='custom'?pathDashArray(spec.dashPattern):
    spec.dash==='dotted'?[.4,4]:[6,5];
  const array=parts.map(n=>n*scale),cycle=array.reduce((a,b)=>a+b,0);
  const cap=spec.dashCap??'round';
  let offset=cycle?((spec.dashOffset??0)%(cycle/scale))*scale:0;
  if(cycle>=1&&spec.dashRate&&time!=null){
    // Positive Canvas offset moves toward earlier vertices. Subtract the
    // signed travel for forward motion. Reduce whole days separately to
    // preserve subsecond edits even with a distant animation epoch.
    const elapsed=time-(spec.dashEpoch?Date.parse(spec.dashEpoch):0);
    const days=Math.trunc(elapsed/86400000),seconds=elapsed%86400000/1000;
    const period=cycle/scale;
    const travel=days*(86400*spec.dashRate%period)+seconds*spec.dashRate;
    offset=(offset-travel%period*scale)%cycle;
  }
  // Resolve a subpixel cycle to its covered fraction. Expanding millions
  // of invisible dashes on a single chord can stall a Canvas renderer.
  if(cycle>0&&cycle<1){
    const extra=cap==='butt'?0:spec.width*scale;
    let gaps=0;
    for(let i=1;i<array.length;i+=2)gaps+=Math.max(0,array[i]-extra);
    return {array:[],cycle:0,offset:0,cap,coverage:1-gaps/cycle};
  }
  return {array,cycle,offset,cap,coverage:1};
}
export const pathEffects=Object.freeze({width:'Stroke width',opacity:'Opacity',color:'Stroke color',visible:'Require event'});
export function pathEffect(s){
  check(isDict(s)&&Object.hasOwn(pathEffects,s.effect)&&typeof s.id==='string'&&s.id.length,
    'Choose a path effect and its data source.');
  const event=s.effect==='visible',native=Object.hasOwn(pathQuantities,s.id)?pathQuantities[s.id]:null;
  const keys=['id','effect','inputMap','invert'];
  if(!event)keys.push('when','whenMap','unit','low','high','ramp','bands','missing',
    ...(s.effect==='color'?['from','to']:['min','max']));
  check(Object.keys(s).every(k=>keys.includes(k)),'Check the properties of the path effect.');
  check(!s.id.startsWith('@')||native&&!event,'Choose a supported path quantity or Workbench event.');
  check(s.invert===undefined||typeof s.invert==='boolean','Choose during or outside an event.');
  check(!s.inputMap||!native,'Built-in path quantities automatically follow the tracked vehicle.');
  const out={id:s.id,effect:s.effect};
  if(s.inputMap!==undefined)out.inputMap=normalizedInputs(s.inputMap);
  if(s.invert)out.invert=true;
  if(event)return out;
  if(s.when!==undefined)check(typeof s.when==='string'&&!s.when.startsWith('@'),'Choose a Workbench event for the path effect.');
  if(s.when)out.when=s.when;
  else check(!s.invert&&s.whenMap===undefined,'Choose an event before editing its inputs or direction.');
  if(s.whenMap!==undefined)out.whenMap=normalizedInputs(s.whenMap);
  const {unit='',ramp='linear',missing='base'}=s;
  const factor=unit&&native?conversionFactor(native.unit,unit):1;
  const {low=(native?.low??0)*factor,high=(native?.high??1)*factor}=s;
  check(typeof unit==='string'&&Number.isFinite(low)&&Number.isFinite(high)&&low<high,
    'Set increasing input limits for the path effect.');
  check(['linear','smooth','threshold','steps'].includes(ramp)&&['base','muted','hide'].includes(missing),
    'Choose interpolation and a missing value policy for the path effect.');
  Object.assign(out,{unit,low,high,ramp,missing});
  if(ramp==='steps'){
    out.bands=s.bands??5;
    check(Number.isSafeInteger(out.bands)&&out.bands>=2,'Choose at least two bands.');
  }
  if(s.effect==='color'){
    out.from=s.from??'#62d8ed';out.to=s.to??'#ff965a';
    check([out.from,out.to].every(c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c)),'Choose valid path effect colors.');
  }else{
    const [a,b]=effectRange(s.effect);
    out.min=s.min??a;out.max=s.max??b;
    check([out.min,out.max].every(x=>Number.isFinite(x)&&(s.effect==='width'?x>0:x>=0&&x<=100)),
      'Choose positive widths or opacity between 0 and 100%.');
  }
  return out;
}
export function pathSettings(row){
  if(!row||typeof row!=='object'||Array.isArray(row))throw Error('Invalid orbit path.');
  const d={...pathDefaults,...row};
  if(d.quantity==='@sunlight'||d.quantity==='@solarClearance'){
    const native=pathQuantities[d.quantity],factor=d.unit?conversionFactor(native.unit,d.unit):1;
    if(!Object.hasOwn(row,'low'))d.low=native.low*factor;
    if(!Object.hasOwn(row,'high'))d.high=native.high*factor;
  }
  d.dashPattern=pathDashArray(d.dashPattern).join(' ');
  for(const k of Object.keys(d)){
    if(k==='effects'){
      check(Array.isArray(d.effects),'Provide an ordered list of path effects.');
      if(d.effects.length)d.effects=d.effects.map(pathEffect);else delete d.effects;
      continue;
    }
    if(k==='inputMap'||k==='highlightMap'){
      const event=k==='highlightMap';
      check(event?d.highlight:d.quantity&&!d.quantity.startsWith('@'),'Choose a Workbench quantity or event before changing its inputs.');
      d[k]=normalizedInputs(d[k],event?d.highlightInput:d.memberInput);
      continue;
    }
    if(!Object.hasOwn(pathDefaults,k)||typeof d[k]!==typeof pathDefaults[k])throw Error('Invalid path property '+k+'.');
    if(typeof d[k]==='number'&&(!Number.isFinite(d[k])||d[k]<0&&!['low','high','dashOffset','dashRate'].includes(k)))throw Error('Invalid path '+k+'.');
  }
  if(!(d.low<d.high)||!Number.isSafeInteger(d.bands)||d.bands<2||!['linear','smooth','threshold','steps'].includes(d.ramp)||
    !['base','muted','hide'].includes(d.missing))throw Error('Check the path color range, interpolation and number of bands.');
  if(!Object.hasOwn(pathEventModes,d.eventMode)||(!d.highlight&&d.eventMode!=='highlight'))
    throw Error('Choose a path event and a valid event display mode.');
  if(!Object.hasOwn(pathLighting,d.lightFilter))throw Error('Choose a valid path lighting condition.');
  if(d.highlightInput&&(!d.highlightInput.startsWith('sat:')||!d.highlight))
    throw Error('An event input requires a Workbench highlight with a spacecraft input.');
  if(d.memberInput&&(!d.memberInput.startsWith('sat:')||!d.quantity||d.quantity.startsWith('@')))
    throw Error('A path member input requires a Workbench scalar with a spacecraft input.');
  if(d.quantity.startsWith('@')){
    const native=pathQuantities[d.quantity];
    if(!native)throw Error('Unknown path quantity '+d.quantity+'.');
    if(d.unit)conversionFactor(native.unit,d.unit);
  }
  const endMode=d.futureUnits||d.units;
  if(!d.target||!validSpan(d.units)||!validSpan(endMode)||!['viewer','ECI','ECEF','ground'].includes(d.frame)||
    !['solid','future','dashed','dotted','custom'].includes(d.dash)||!['butt','round','square'].includes(d.dashCap))
    throw Error('Check orbit path target, units, frame and dash style.');
  if((d.units==='utc')!==!!d.startUTC||(endMode==='utc')!==!!d.endUTC)
    throw Error('Provide a UTC time for each fixed path boundary and leave other dates blank.');
  if(d.opacity>100||d.fade>100||d.width<=0||d.stepSeconds<.001||!d.tolerance)throw Error('Choose positive width and tolerance, a step of at least 1 ms and percentages from 0 to 100.');
  if(![d.pastColor,d.futureColor,d.highlightColor,d.eventColor,d.headColor].every(c=>/^#[a-f0-9]{6}$/i.test(c)))throw Error('Choose valid path colors.');
  if(!['off','dot','name','id'].includes(d.head)||!d.headRadius)throw Error('Choose a current position marker and positive radius.');
  if(!['type','utc','relative','off'].includes(d.eventLabels)||!d.eventRadius)throw Error('Choose a valid event label and positive symbol radius.');
  const ms=Math.round(1000*d.tickSeconds);
  if(!Number.isSafeInteger(ms)||ms<1||ms/1000!==d.tickSeconds||!Number.isSafeInteger(d.tickEvery)||d.tickEvery<1)
    throw Error('Choose a positive time mark spacing in whole milliseconds and a whole number of marks per major division.');
  if(!['auto','0','1','2','3'].includes(d.tickPrecision))throw Error('Choose automatic precision or 0–3 decimal places for time marks.');
  if(!['utc','elapsed','clock','relative','off'].includes(d.tickLabels)||!d.tickRadius||!/^#[a-f0-9]{6}$/i.test(d.tickColor))
    throw Error('Choose a valid time label, color and positive radius.');
  if(!Number.isFinite(d.dashRate*86400))throw Error('Enter a finite dash travel per day.');
  for(const key of ['tickEpoch','dashEpoch','startUTC','endUTC'])if(d[key]){
    const t=Date.parse(d[key]);
    if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?Z$/.test(d[key])||
       !Number.isFinite(t)||new Date(t).toISOString().slice(0,16)!==d[key].slice(0,16)||d[key].startsWith('0000'))
      throw Error('Set the '+({tickEpoch:'time mark origin',dashEpoch:'dash origin',startUTC:'path start',endUTC:'path end'})[key]+' to a valid UTC date and time ending in Z.');
    d[key]=new Date(t).toISOString();
  }
  if(d.startUTC&&d.endUTC&&d.startUTC>=d.endUTC)throw Error('The fixed path end must follow its start.');
  if(!d.tickEpoch&&d.ticks&&['elapsed','clock'].includes(d.tickLabels))throw Error('Set the time mark origin to show elapsed time.');
  return d;
}
// Comparison clocks are derived from the master clock. Always use the
// last *drawn* time on pause, including when a pane missed refreshes.
export function comparisonClock(pane,master,project,rate=0){
  const offset=pane.offsetSeconds??0;
  const requested=pane.paused&&pane.lastEpoch!=null?pane.lastEpoch:Math.round(master+1000*offset);
  const time=Math.max(project.start,Math.min(project.end,requested));
  const clipped=time!==requested;
  return {time,rate:pane.paused||clipped?0:rate,clipped};
}
export const catalogColors=Object.freeze({LEO:'#64deff',MEO:'#ffc463',GEO:'#cfa3ff',HEO:'#ff7354'});
export const skyColors=Object.freeze(['sunlight','speed','rangeRate','owner','purpose','type','orbit']);
export const skySizes=Object.freeze(['standard','speed','range','elevation','equal']);
function fleetRules(list,groups){
  check(Array.isArray(list),'Provide an ordered list of group marker styles.');
  return list.map(s=>{
    check(s&&typeof s.target==='string'&&s.target.startsWith('fleet:')&&s.target.slice(6).trim()&&
      (!groups||groups.has(s.target)),'Choose a saved group for each marker style.');
    check(Object.keys(s).every(k=>['target','enabled','color','size','visible'].includes(k))&&
      (s.enabled===undefined||typeof s.enabled==='boolean')&&
      (s.color===undefined||typeof s.color==='string'&&/^#[0-9a-f]{6}$/i.test(s.color))&&
      (s.size===undefined||Number.isFinite(s.size)&&s.size>=.1)&&
      (s.visible===undefined||typeof s.visible==='boolean'),'Check group color, diameter and visibility.');
    check(s.color!==undefined||s.size!==undefined||s.visible!==undefined,'Choose a group marker property to override.');
    return {...s,enabled:s.enabled??true};
  });
}
// Resolve only when the display changes. Simple groups share a single
// style object across their members. Each overlap replaces only set fields.
function visitCatalogStyles(display,visit,only){
  const groups=new Map(display.fleets?.map(g=>['fleet:'+g.name,g.members]));
  for(const [index,rule] of (display.fleetStyles??[]).entries()){
    if(!rule.enabled)continue;
    const members=groups.get(rule.target);
    if(!members)continue;
    const {target,enabled,...style}=rule;
    if(only!==undefined){
      if(members.includes(only))visit(+only,style,target,index);
    }else for(const id of members)visit(+id,style,target,index);
  }
  if(only!==undefined){
    if(display.objects?.[only])visit(+only,display.objects[only],'norad:'+only);
  }else for(const [id,style] of Object.entries(display.objects??{}))visit(+id,style,'norad:'+id);
}
export function catalogStyleMap(display){
  if(!display.objects&&!display.fleetStyles?.length)return;
  const map=new Map();
  visitCatalogStyles(display,(id,style)=>{
    const previous=map.get(id);
    map.set(id,previous?{...previous,...style}:style);
  });
  return map.size?map:undefined;
}
export function explainCatalogMarker(display,id,orbit){
  id=String(id).replace(/^norad:/,'');
  check(noradKey('norad:'+id),'Choose a NORAD ID for a Live marker.');
  const band=Object.hasOwn(catalogColors,orbit)?orbit:null;
  const base=band&&display.catalog?.[band];
  const style={visible:true,color:base?.color??catalogColors[band]??null,size:null,scale:base?.scale??1};
  const sources={visible:'default',color:band??'default',size:band??'default'},steps=[];
  visitCatalogStyles(display,(_id,change,target,index)=>{
    steps.push({target,index,change:{...change}});
    Object.assign(style,change);
    for(const key of Object.keys(change))sources[key]=target;
  },id);
  if(style.size!=null)style.scale=1;
  const filter=display.fleetFilter||'',excluded=!!filter&&!display.fleets?.find(g=>'fleet:'+g.name===filter)?.members.includes(id);
  return {id:'norad:'+id,orbit:band,style,sources,steps,markerScale:display.markerScale??1,filter,excluded,visible:style.visible&&!excluded};
}
export function displaySettings(data={},live=false,projection){
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid window display settings.');
  const number=(v,min,max=Infinity)=>{
    if(!Number.isFinite(v)||v<min||v>max)throw Error('Display value must be '+(max===Infinity?'at least '+min:'between '+min+' and '+max)+'.');
    return v;
  };
  const color=c=>{
    if(typeof c!=='string'||!/^#[0-9a-f]{6}$/i.test(c))throw Error('Choose a six-digit display color.');
    return c;
  };
  const d={...visualDefaults,...data};
  if(live&&data.fleets!==undefined)d.fleets=liveFleets(data.fleets);
  if(live&&data.fleetFilter!==undefined){
    check(data.fleetFilter===''||d.fleets?.some(g=>'fleet:'+g.name===data.fleetFilter),'Choose a saved group to isolate in this Live view.');
  }
  if(live&&data.fleetStyles!==undefined){
    d.fleetStyles=fleetRules(data.fleetStyles,new Set(d.fleets?.map(g=>'fleet:'+g.name)));
  }
  if(live&&data.rideLighting!==undefined)check(typeof data.rideLighting==='boolean','Choose whether to color nearby markers by sunlight.');
  if(live&&data.skyAppearance!==undefined){
    const a=data.skyAppearance;
    check(skyColors.includes(a?.color)&&skySizes.includes(a?.size)&&Object.keys(a).every(k=>k==='color'||k==='size'),'Choose a supported sky color and size mode.');
    d.skyAppearance={color:a.color,size:a.size};
  }
  if(live&&data.objects!==undefined){
    if(!data.objects||typeof data.objects!=='object'||Array.isArray(data.objects))throw Error('Provide a dictionary of catalog IDs.');
    d.objects={};
    for(const [id,s] of Object.entries(data.objects)){
      if(!/^[1-9][0-9]*$/.test(id)||!Number.isSafeInteger(+id)||!s||typeof (s.visible??true)!=='boolean')throw Error('Invalid catalog marker override.');
      d.objects[id]={color:color(s.color??'#ffdc91'),size:number(s.size??8,.1),visible:s.visible??true};
    }
  }
  if(live&&data.catalog){
    d.catalog={};
    for(const key of Object.keys(catalogColors)){
      const row=data.catalog[key];
      d.catalog[key]={color:color(row?.color??catalogColors[key]),scale:number(row?.scale??1,.1,10)};
    }
  }
  if(data.capture!==undefined)d.capture=captureSettings(data.capture);
  if(data.capturePresets!==undefined){
    const names=new Set();
    if(!Array.isArray(data.capturePresets))throw Error('Expected a list of export presets.');
    d.capturePresets=data.capturePresets.map(row=>{
      const name=typeof row?.name==='string'?row.name.trim():'';
      if(!name||names.has(name)||!row.settings)throw Error('Give each export preset a unique name and settings.');
      names.add(name);
      return {name,settings:captureSettings(row.settings)};
    });
  }
  if(data.geometry!==undefined){
    if(!Array.isArray(data.geometry))throw Error('Expected a list of graphic primitives.');
    d.geometry=data.geometry.map(geometrySettings);
    if(live)validateLiveGeometry(d.geometry,projection);
  }
  if(data.paths!==undefined){
    if(!Array.isArray(data.paths))throw Error('Expected a list of orbit paths.');
    d.paths=data.paths.map(pathSettings);
    if((live||projection)&&projection!=='sky'&&d.paths.some(p=>pathQuantities[p.quantity]?.sky||p.effects?.some(s=>pathQuantities[s.id]?.sky)))
      throw Error('Observer path colors and effects require a sky view. Choose altitude, speed or another path quantity for Earth.');
    if(live){
      const groups=new Set(d.fleets?.map(g=>'fleet:'+g.name));
      if(d.paths.some(p=>p.units==='scenario'||p.futureUnits==='scenario'))throw Error('Scenario path boundaries require a Studio window. Choose UTC or a duration for Live.');
      for(const p of d.paths)if(!liveVehicle(p.target)&&!groups.has(p.target))
        throw Error('Choose a current satellite, NORAD ID or defined catalog group for the Live path.');
    }
    if(live&&d.paths.some(p=>p.quantity&&!Object.hasOwn(pathQuantities,p.quantity)))throw Error('Named path quantities require a Studio window.');
    if(live&&d.paths.some(p=>p.highlight))throw Error('Event highlights require a Studio window.');
    if(live&&d.paths.some(p=>p.effects?.some(s=>s.when||!Object.hasOwn(pathQuantities,s.id))))
      throw Error('Workbench path effects require a Studio window.');
  }
  for(const key of Object.keys(data))if(key!=='paths'&&key!=='capture'&&key!=='capturePresets'&&key!=='geometry'&&!(live&&['catalog','objects','fleets','fleetStyles','fleetFilter','rideLighting','skyAppearance'].includes(key))&&!Object.hasOwn(visualDefaults,key))throw Error('Unknown display property '+key+'.');
  number(d.trailSeconds,0);number(d.trailPixels,0);number(d.trailOpacity,0,100);
  number(d.trailFade,.1,10);number(d.markerScale,.1,10);
  number(d.labelGap,0);
  color(d.maskColor);number(d.maskOpacity,0,100);
  for(const key of Object.keys(mapStrokes)){
    color(d[key+'Color']);number(d[key+'Opacity'],0,100);number(d[key+'Width'],0);
  }
  number(d.gridSpacing,0,180);
  color(d.gridLabelColor);number(d.gridLabelOpacity,0,100);
  if(!number(d.gridLabelSize,0))throw Error('Choose a positive grid label size.');
  if(typeof d.gridLabels!=='boolean')throw Error('Choose whether to show grid coordinates.');
  if(!number(d.maskWidth,0))throw Error('Choose a positive elevation ring width.');
  number(d.labelReach,0);
  if(typeof d.avoidLabels!=='boolean')throw Error('Invalid label collision setting.');
  for(const v of [d.pastMinutes,d.futureMinutes])if(v!==null)number(v,0);
  number(d.pathWidth,.1,10);number(d.pathOpacity,0,100);
  for(const v of [d.pastColor,d.futureColor])if(v!==null)color(v);
  if(typeof d.legendVisible!=='boolean')throw Error('Invalid legend visibility.');
  if(typeof d.legendAnchor!=='string'||!Object.hasOwn(anchors,d.legendAnchor))throw Error('Choose a data legend position.');
  number(d.legendWidth,160);number(d.legendBackground,0,100);color(d.legendInk);
  if(typeof d.avoidPanels!=='boolean'||typeof d.clearPanelCenter!=='boolean')throw Error('Invalid docked panel collision setting.');
  number(d.panelGap,0);
  if(number(d.panelCenterReserve,0)>=100)throw Error('Reserve less than 100 percent of the panel area.');
  if(typeof d.textVisible!=='boolean'||!Array.isArray(d.blocks))throw Error('Invalid on-screen text settings.');
  d.blocks=d.blocks.map(({text,anchor='top-left',size=14,ink='#e3f6ff',background=55,precision=2,visible=true,when='',panel,inputMap,whenMap,conditionMap,subject})=>{
    check(whenMap===undefined||when,'Select a visibility condition before editing its inputs.');
    check(conditionMap===undefined||panel?.condition,'Select an accent condition before editing its inputs.');
    if(subject!==undefined&&(typeof subject!=='string'||!subject.trim()))throw Error('Choose a readout spacecraft.');
    if(typeof text!=='string'||typeof when!=='string'||typeof visible!=='boolean'||!Object.hasOwn(anchors,anchor)||!Number.isInteger(precision))throw Error('Invalid on-screen text block.');
    return {text,anchor,size:number(size,6,120),ink:color(ink),background:number(background,0,100),precision:number(precision,0,15),visible,...(subject&&{subject}),...(when&&{when}),...(panel&&{panel:panelSettings(panel)}),
      ...(inputMap!==undefined&&{inputMap:normalizedInputs(inputMap)}),
      ...(whenMap!==undefined&&{whenMap:normalizedInputs(whenMap)}),
      ...(conditionMap!==undefined&&{conditionMap:normalizedInputs(conditionMap)})};
  });
  if(live)for(const b of d.blocks)checkLiveBlock(b);
  return d;
}

// A portable preset only contains deliberately selected display fields.
// Never include the project, observer, camera, export jobs or machine settings.
export const displaySections=Object.freeze({
  motion:'Trails & markers',orbit:'Selected path',paths:'Propagated paths',cartography:'2D map lines',
  annotations:'Text, plots & images',geometry:'Vectors & geometry',catalog:'Live catalog styles',layers:'Layers'
});
const sectionFields={
  cartography:Object.keys(mapStyleDefaults),
  motion:['trailSeconds','trailPixels','trailOpacity','trailFade','markerScale','avoidLabels','labelGap','labelReach','maskColor','maskWidth','maskOpacity'],
  orbit:['pastMinutes','futureMinutes','pathWidth','pathOpacity','pastColor','futureColor'],
  annotations:['textVisible','legendVisible','legendAnchor','legendWidth','legendBackground','legendInk','avoidPanels','clearPanelCenter','panelGap','panelCenterReserve','blocks'],paths:['paths'],geometry:['geometry'],
  catalog:['catalog','objects','fleetStyles','fleetFilter','rideLighting','skyAppearance'],layers:[]
};
const presetFormat='orbital-field-display/1';
function checkParts(parts,allowed=Object.keys(displaySections)){
  if(!Array.isArray(parts)||!parts.length||parts.some(k=>typeof k!=='string'||!allowed.includes(k))||
    new Set(parts).size!==parts.length)throw Error('Choose one or more available display sections.');
}
function copyParts(d,parts){
  const fields=parts.flatMap(k=>sectionFields[k]);
  const values=Object.fromEntries(fields.map(k=>[k,d[k]??(['paths','geometry','fleetStyles'].includes(k)?[]:
    ['objects','catalog'].includes(k)?{}:visualDefaults[k])]));
  const {objects,catalog,fleetStyles,fleetFilter='',rideLighting,skyAppearance,...common}=values;
  const clean=displaySettings(common);
  if(catalog!==undefined){
    const live=displaySettings({objects,catalog,rideLighting,skyAppearance},true);
    clean.rideLighting=live.rideLighting;
    clean.skyAppearance=live.skyAppearance;
    clean.objects=live.objects;clean.catalog=live.catalog;
    clean.fleetStyles=fleetRules(fleetStyles);
    check(fleetFilter===''||typeof fleetFilter==='string'&&fleetFilter.startsWith('fleet:')&&fleetFilter.slice(6).trim(),'Invalid group filter.');
    clean.fleetFilter=fleetFilter;
  }
  return Object.fromEntries(fields.filter(k=>clean[k]!==undefined).map(k=>[k,clean[k]]));
}
// Derive typed references from the actual settings. Labels in a JSON file
// are hints only. Resolve every occurrence in a single pass (including swaps).
function visitDisplayIds(d,resolve,graph){
  let pathInput=true;
  const ref=(id,kind)=>id?resolve(id,kind,pathInput):id;
  for(const p of d.paths??[]){
    p.target=ref(p.target,'target');
    if(!Object.hasOwn(pathQuantities,p.quantity))p.quantity=ref(p.quantity,'scalar');
    p.highlight=ref(p.highlight,'event');
    p.memberInput=ref(p.memberInput,'vehicle');p.highlightInput=ref(p.highlightInput,'vehicle');
    for(const k of ['inputMap','highlightMap'])if(p[k])
      p[k]=remapGraphicInputs(p[k],id=>ref(id,id.startsWith('point:')?'location':'vehicle'));
    for(const s of p.effects??[]){
      if(!Object.hasOwn(pathQuantities,s.id))s.id=ref(s.id,s.effect==='visible'?'event':'scalar');
      if(s.when)s.when=ref(s.when,'event');
      for(const k of ['inputMap','whenMap'])if(s[k])
        s[k]=remapGraphicInputs(s[k],id=>ref(id,id.startsWith('point:')?'location':'vehicle'),
          graph&&markerInputs(graph.objects,k==='inputMap'?s.id:s.when));
    }
  }
  pathInput=false;
  if(d.fleetFilter)d.fleetFilter=ref(d.fleetFilter,'fleet');
  for(const rule of d.fleetStyles??[])rule.target=ref(rule.target,'fleet');
  for(const b of d.blocks??[]){
    if(b.subject)b.subject=ref(b.subject,'subject');
    if(b.when)b.when=ref(b.when,'event');
    b.text=b.text.replace(/\{(value|title|unit):([^{}|\n]+)(\|\d{1,2})?\}/g,
      (_,prefix,id,digits)=>'{'+prefix+':'+ref(id,'field')+(digits??'')+'}');
    const p=b.panel;
    if(p){
      p.object=ref(p.object,'attachment');p.condition=ref(p.condition,'event');
      if(p.source.startsWith('value:'))p.source='value:'+ref(p.source.slice(6),'scalar');
      for(const row of p.series??[]){
        if(row.subject)row.subject=ref(row.subject,'subject');
        if(row.source.startsWith('value:'))row.source='value:'+ref(row.source.slice(6),'scalar');
        if(row.inputMap)row.inputMap=remapGraphicInputs(row.inputMap,id=>ref(id,id.startsWith('point:')?'location':'vehicle'));
      }
    }
    const endpoint=id=>ref(id,id.startsWith('point:')?'location':'vehicle');
    if(b.inputMap)b.inputMap=remapGraphicInputs(b.inputMap,endpoint);
    if(b.whenMap)b.whenMap=remapGraphicInputs(b.whenMap,endpoint);
    if(b.conditionMap)b.conditionMap=remapGraphicInputs(b.conditionMap,endpoint);
  }
  for(const g of d.geometry??[]){
    g.origin=ref(g.origin,g.kind==='device'?'device':g.kind==='zone'?'vehicle':'origin');
    g.when=ref(g.when,'event');
    for(const s of g.effects??[]){
      s.id=ref(s.id,['visible','highlight','pulse'].includes(s.effect)?'event':'scalar');
      s.when=ref(s.when,'event');
      if(s.inputMap)s.inputMap=remapGraphicInputs(s.inputMap,id=>ref(id,id.startsWith('point:')?'location':'vehicle'),
        graph&&markerInputs(graph.objects,s.id,s.whenMap?null:s.when));
      if(s.whenMap)s.whenMap=remapGraphicInputs(s.whenMap,id=>ref(id,id.startsWith('point:')?'location':'vehicle'),
        graph&&markerInputs(graph.objects,s.when));
    }
    if(g.frame.startsWith('named:'))g.frame='named:'+ref(g.frame.slice(6),'frame');
    if(g.kind==='distance')g.source=ref(g.source,'origin');
    else if(['cone','plane','vector','angle'].includes(g.kind)&&!Object.hasOwn(vectorChoices,g.source))g.source=ref(g.source,'vector');
    if(g.kind==='angle'&&!Object.hasOwn(vectorChoices,g.secondary))g.secondary=ref(g.secondary,'vector');
  }
}
export function presetInputs(preset,sections=preset.sections){
  checkParts(sections,preset.sections);
  const refs=new Map();
  visitDisplayIds(copyParts(preset.display,sections),(id,role,pathInput)=>{
    if(!refs.has(id))refs.set(id,{id,name:preset.labels?.[id]??liveDrivers[id]?.label??id,roles:[],pathInput});
    if(pathInput)refs.get(id).pathInput=true;
    const {roles}=refs.get(id);
    if(!roles.includes(role))roles.push(role);
    return id;
  });
  return [...refs.values()];
}
export function acceptsPresetInput(roles,id,node,sky=false,liveGeometry=false){
  return roles.every(role=>{
    if(role==='fleet')return liveGeometry&&id.startsWith('fleet:');
    if(liveGeometry&&role==='origin')return Object.hasOwn(liveOrigins,id)||noradKey(id);
    if(liveGeometry&&role==='target'&&(noradKey(id)||id.startsWith('fleet:')))return true;
    if(liveGeometry&&Object.hasOwn(liveDrivers,id))return role==='field'||role===(liveDrivers[id].event?'event':'scalar');
    if(role==='subject')return id==='@selected'||(liveGeometry?noradKey(id):!!node?.record);
    if(role==='attachment'&&liveGeometry&&noradKey(id))return true;
    if(id==='@selected')return role==='target'||role==='attachment';
    if(!node)return false;
    if(role==='vehicle')return !!node.record;
    if(role==='location')return !!node.point;
    if(role==='target')return !!node.record||node.type==='group';
    if(role==='attachment')return !!node.record||!sky&&!!node.point;
    if(role==='origin')return !!node.record||!!node.point||id==='earth';
    if(role==='device')return !!node.device||!!node.chain||node.op==='rfAntenna';
    if(role==='frame')return node.op==='namedFrame';
    if(role==='event')return ['condition','interval'].includes(node.type);
    if(role==='field')return !!node.op&&['scalar','condition','interval','vector'].includes(node.type);
    return node.type===role;
  });
}
export function createDisplayPreset(name,view,sections,graph){
  checkParts(sections);
  if(typeof name!=='string'||!name.trim())throw Error('Name the display preset.');
  const preset={format:presetFormat,name:name.trim(),sections:[...sections],display:copyParts(view.display??{},sections)};
  if(sections.includes('paths')||sections.includes('catalog')){
    const keys=new Set([...(preset.display.paths??[]),...(preset.display.fleetStyles??[])].map(p=>p.target));
    if(preset.display.fleetFilter)keys.add(preset.display.fleetFilter);
    const fleets=liveFleets(view.display?.fleets??view.fleets).filter(g=>keys.has('fleet:'+g.name));
    if(fleets.length)preset.fleets=fleets;
  }
  if(sections.includes('layers')){
    preset.layers={};
    for(const [key,value] of Object.entries(view.layers??{})){
      if(!Object.hasOwn(viewDefaults,key)||typeof value!=='boolean')throw Error('Invalid preset layer '+key+'.');
      preset.layers[key]=value;
    }
  }
  const labels=[];
  for(const {id} of presetInputs(preset)){
    const label=graph?.items.get(id)?.name??graph?.objects.get(id)?.name;
    if(typeof label==='string')labels.push([id,label]);
  }
  if(labels.length)preset.labels=Object.fromEntries(labels);
  return structuredClone(preset);
}
export function parseDisplayPreset(data){
  if(typeof data==='string')data=JSON.parse(data);
  if(data?.format!==presetFormat||!data.display||typeof data.display!=='object'||Array.isArray(data.display))
    throw Error('Choose a Nebula Space Systems display preset JSON file.');
  checkParts(data.sections);
  const allowed=new Set(data.sections.flatMap(k=>sectionFields[k]));
  for(const k of Object.keys(data.display))if(!allowed.has(k))throw Error('Unexpected preset setting '+k+'.');
  const result=createDisplayPreset(data.name,data,data.sections);
  if(data.labels){
    const ids=new Set(presetInputs(result).map(row=>row.id));
    result.labels=Object.fromEntries(Object.entries(data.labels).filter(([id,name])=>ids.has(id)&&typeof name==='string'));
  }
  return result;
}
export function applyDisplayPreset(input,base={},options={},context={}){
  const preset=parseDisplayPreset(input);
  const {sections=preset.sections,remap={},append=false}=options;
  checkParts(sections,preset.sections);
  if(typeof append!=='boolean'||!remap||typeof remap!=='object'||Array.isArray(remap)||
    Object.keys(options).some(k=>!['sections','remap','append'].includes(k)))throw Error('Check the preset application options.');
  const {graph,projection,live=false}=context;
  const sky=projection==='sky',patch=copyParts(preset.display,sections);
  if(projection&&projection!=='map'&&sections.includes('cartography'))throw Error('Apply map line styles to a 2D Earth map.');
  const liveGeometry=live||context.liveGeometry;
  if(!liveGeometry&&sections.includes('catalog'))throw Error('Catalog styles need a Live viewer.');
  if(!sky)delete patch.skyAppearance;
  if(projection!=='ride')delete patch.rideLighting;
  if(patch.geometry?.length&&!graph&&(!liveGeometry||patch.geometry.some(g=>['zone','device'].includes(g.kind))))
    throw Error('Use Studio for equipment, constraints and Workbench effects.');
  if(patch.paths?.length&&(projection==='ride'||sky&&!graph&&!liveGeometry))throw Error('Choose a view that supports propagated paths.');
  if(!graph&&patch.blocks?.some(b=>b.panel?.kind==='trend'&&b.panel.sampling!=='playback'&&(!liveGeometry||b.panel.sampling==='scenario')))
    throw Error('Scenario-sampled plots require Studio.');
  const refs=presetInputs(preset,sections);
  for(const key of Object.keys(remap))if(!refs.some(row=>row.id===key))throw Error('Unknown preset input '+key+'.');
  for(const {id,name,roles,pathInput} of refs){
    const next=Object.hasOwn(remap,id)?remap[id]:id;
    if(typeof next!=='string'||pathInput&&liveGeometry&&Object.hasOwn(liveDrivers,next)||
      !acceptsPresetInput(roles,next,graph?.objects.get(next)??graph?.items.get(next),sky,liveGeometry))
      throw Error('Choose a compatible replacement for '+name+' ('+roles.join(', ')+').'+(liveGeometry?' Named project fields require Studio.':''));
  }
  visitDisplayIds(patch,id=>Object.hasOwn(remap,id)?remap[id]:id,graph);
  if(liveGeometry&&(patch.paths||patch.fleetStyles)&&preset.fleets){
    const next=new Map(liveFleets(base.display?.fleets).map(g=>[g.name,g]));
    const targets=new Set([...(patch.paths??[]),...(patch.fleetStyles??[])].map(p=>p.target));
    if(patch.fleetFilter)targets.add(patch.fleetFilter);
    for(const group of preset.fleets){
      const id='fleet:'+group.name;
      if(!targets.has(id))continue;
      const prior=next.get(group.name);
      if(prior&&(JSON.stringify(prior.match)!==JSON.stringify(group.match)||!group.match&&prior.members.join(',')!==group.members.join(',')))
        throw Error('Catalog group '+group.name+' already has different members or a different search. Rename it or remap the preset target.');
      next.set(group.name,prior??group);
    }
    patch.fleets=[...next.values()];
  }
  if(append){
    for(const key of ['blocks','geometry','paths','fleetStyles'])if(patch[key])patch[key]=[...base.display?.[key]??[],...patch[key]];
    if(patch.objects)patch.objects={...base.display?.objects,...patch.objects};
  }
  const layers={...base.layers};
  if(sections.includes('layers'))for(const [key,value] of Object.entries(preset.layers)){
    if(!context.layerKeys||context.layerKeys.includes(key))layers[key]=value;
  }
  const display=displaySettings({...base.display,...patch},!!liveGeometry,projection);
  return {display:structuredClone(display),layers};
}

// A separate same-origin library keeps images out of localStorage and out
// of project undo snapshots. Listing names never reads the image payloads.
async function displayLibrary(write,run){
  if(!globalThis.indexedDB)throw Error('Browser storage unavailable. Use a display preset file instead.');
  const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open('orbital-field-display-presets',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('presets');
    open.onsuccess=()=>resolve(open.result);
    open.onerror=()=>reject(open.error);
  });
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('presets',write?'readwrite':'readonly');
      const req=run(tx.objectStore('presets'));
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error?.name==='ConstraintError'?Error('That preset name is in use. Choose another name.'):tx.error);
    });
  }finally{db.close();}
}
export const displayLibraryApi=Object.freeze({
  list:()=>displayLibrary(false,s=>s.getAllKeys()),
  async get(name){
    const preset=await displayLibrary(false,s=>s.get(name));
    if(!preset)throw Error('This display preset is unavailable.');
    return parseDisplayPreset(preset);
  },
  async save(input){
    const preset=parseDisplayPreset(input);
    return displayLibrary(true,s=>s.add(preset,preset.name));
  },
  remove:name=>displayLibrary(true,s=>s.delete(name)),
  create:createDisplayPreset,parse:parseDisplayPreset,inputs:presetInputs,apply:applyDisplayPreset
});

// The x grid is tied to the scenario epoch, not the last rendered frame.
// Only visible columns are retained. Moving the window one step replaces
// one slot. A stationary export can resume the same sample grid over paints.
export const readoutUnits=Object.freeze({altitude:'km',speed:'km/s',latitude:'deg',longitude:'deg',
  azimuth:'deg',elevation:'deg',range:'km',rangeRate:'km/s'});
export function checkTrendUnits(p,native){
  const first=native(p.source),target=p.unit||first;
  for(const row of [p,...p.series??[]]){
    const unit=row===p?first:native(row.source);
    if(unit===target)continue;
    try{conversionFactor(unit,target);}
    catch{throw Error('Plot lines must share compatible units. Cannot show '+(unit||'unitless')+' on a '+(target||'unitless')+' axis.');}
  }
  return target;
}
export function trendReader(p,context,lookup,displayUnit){
  const named=p.source.startsWith('value:'),id=p.source.slice(6);
  const native=named?lookup?.(id,'unit'):readoutUnits[p.source];
  const unit=displayUnit??(p.unit||native||'');
  let factor=1;
  // A named channel can have an exact native label such as dB without
  // participating in the linear unit conversion catalog.
  if(unit!==(native??''))factor=conversionFactor(native??'',unit);
  const raw=time=>{
    try{
      const v=named?lookup?.(id,'value',time):
        p.kind==='trend'&&p.sampling!=='playback'&&context.sampleSelected?context.sampleSelected(p.source,time):
        time===context.time?context.focus?.[p.source]:undefined;
      return Number.isFinite(v)?v:NaN;
    }catch{return NaN;}
  };
  const period=['longitude','azimuth','value:@live:longitude','value:@live:azimuth'].includes(p.source)?360*factor:null;
  const convert=v=>v*factor;
  return {read:t=>convert(raw(t)),raw,convert,unit,period,identity:named?lookup?.identity:context.readoutIdentity};
}
function trendGrid(p,context,pixels){
  const time=Math.round(context.time),all=p.sampling==='scenario';
  // Live windows use the Unix epoch as their grid origin. A moving left
  // edge would invalidate the cache on every tick.
  const {start,end}=context.live?{start:0,end:Infinity}:context.project;
  const span=all?Math.max(1,end-start):Math.max(1,Math.round(1000*p.seconds));
  const right=all?end:time+Math.round(span*p.ahead/100),left=right-span;
  const step=Math.max(1,Math.ceil(span/Math.max(1,Math.floor(pixels))),Math.ceil(p.sampleSeconds*1000));
  return {start,end,time,span,left,right,step};
}
export function trendSampler(){
  let project,source,observer,subject,cadence,times,values,units,cursorTime,cursorValue,gridTurn=false;
  return function sample(p,context,pixels,read,permit=()=>true,includeCursor=false){
    const {start,end,time,span,left,right,step}=trendGrid(p,context,pixels);
    const slots=Math.ceil(span/step)+2;
    const id=p.source.startsWith('value:')?null:context.record?.[0];
    if(project!==context.project||subject!==id||observer!==context.observerId||source!==p.source||
      cadence!==step||times?.length!==slots||units!==p.unit){
      project=context.project;subject=id;observer=context.observerId;source=p.source;units=p.unit;cadence=step;
      times=new Float64Array(slots).fill(NaN);
      values=new Float64Array(slots);cursorTime=undefined;gridTurn=false;
    }
    const clock=context.time;
    const offGrid=clock!==end&&(clock-start)%step!==0;
    // A constantly moving playhead can otherwise use every grant on its
    // fractional time. Give a missing curve sample the next turn instead.
    const cursor=()=>{
      if(!includeCursor||!offGrid||cursorTime===clock||!permit())return;
      const v=read(clock);
      cursorTime=clock;cursorValue=Number.isFinite(v)?v:NaN;
      gridTurn=true;
    };
    let defer=gridTurn;
    if(!defer)cursor();
    const first=Math.max(context.live?-Infinity:0,Math.ceil((left-start)/step)),last=Math.floor((Math.min(right,end)-start)/step);
    const index=i=>i<0?(i%slots+slots)%slots:i%slots;
    const atEnd=end>=left&&end<=right&&(end-start)%step!==0;
    const count=Math.max(0,last-first+1)+(atEnd?1:0);
    let done=0,min=Infinity,max=-Infinity;
    // Visit columns nearest the time cursor first. Avoid duplicate evaluations
    // of cached or currently unavailable samples, including across rewinds.
    const center=Math.min(first+count-1,Math.max(first,Math.round((time-start)/step)));
    for(let d=0;d<count;d++){
      for(let side=d?0:1;side<=1;side++){
        const i=center+(side?d:-d);
        if(i<first||i>=first+count)continue;
        const slot=index(i),t=i>last?end:start+i*step;
        if(times[slot]!==t){
          if(!permit())continue;
          const v=read(t);
          times[slot]=t;values[slot]=Number.isFinite(v)?v:NaN;
          gridTurn=false;
          if(defer){defer=false;cursor();}
        }
        done++;
        const val=values[slot];
        if(Number.isFinite(val)){min=Math.min(min,val);max=Math.max(max,val);}
      }
    }
    if(defer)cursor();
    // Consume before the next sample call. The ring belongs to this grid.
    return {left,right,step,count,done,min,max,pending:done<count||includeCursor&&offGrid&&cursorTime!==clock,
      at(t){
        if(t===cursorTime)return cursorValue;
        if(t<left||t>right||!context.live&&t<start||t>end)return;
        const i=t===end?Math.ceil((end-start)/step):(t-start)/step;
        if(!Number.isInteger(i))return;
        const slot=index(i);
        if(times[slot]===t)return values[slot];
      },
      each(visit){
        for(let i=first;i<first+count;i++){
          const slot=index(i),t=i>last?end:start+i*step;
          visit(t,times[slot]===t?values[slot]:NaN);
        }
      }};
  };
}
// Each viewer shares samples across panels with the same source and time
// grid. Hold one generation of rings, never the queued DOM paint callbacks.
// Rotate the first grid after the last evaluation to avoid starvation.
export function trendSchedule(now=()=>performance.now(),budget=2){
  let previous=new Map(),nextKey;
  return function schedule(context,requests){
    if(!requests.length){previous.clear();nextKey=undefined;return false;}
    const groups=new Map();
    for(const task of requests){
      const {p,pixels}=task,grid=trendGrid(p,task.context??context,pixels);
      const key=JSON.stringify([p.source,task.reader.identity,grid.span,grid.step,p.sampling,p.sampling==='window'?p.ahead:0]);
      if(!groups.has(key))groups.set(key,{key,task,plots:[],sample:previous.get(key)??trendSampler()});
      groups.get(key).plots.push(task);
    }
    const work=[...groups.values()],first=Math.max(0,work.findIndex(g=>g.key===nextKey));
    previous=new Map();
    let deadline,exhausted=false,pending=false;
    for(let j=0;j<work.length;j++){
      const i=(first+j)%work.length;
      const {key,task,sample}=work[i];
      previous.set(key,sample);
      const permit=()=>{
        if(exhausted)return false;
        if(deadline==null)deadline=now()+budget;
        else if(now()>=deadline){exhausted=true;return false;}
        nextKey=work[(i+1)%work.length].key;
        return true;
      };
      const raw=task.reader.raw;
      // Grid cells hold provider units. Convert only when each panel draws.
      // The exact clock cursor remains independent of the chosen cadence.
      const samples=sample({...task.p,unit:''},task.context??context,task.pixels,raw,permit,true);
      work[i].samples=samples;
      pending||=samples.pending;
    }
    // A canvas draw or font measurement on one card must not spend the
    // sampling budget of another card that already has a complete curve.
    for(const {plots,samples} of work){
      const current=samples.at(context.time);
      for(const {reader,paint} of plots){
        const {convert}=reader;
        paint({...samples,min:convert(samples.min),max:convert(samples.max),
          at:t=>{const value=samples.at(t);return value===undefined?undefined:convert(value);},
          each:visit=>samples.each((t,v)=>visit(t,convert(v)))},convert(current));
      }
    }
    return pending;
  };
}
export const panelKinds={text:'Text',table:'Table · separate cells with |',gauge:'Gauge',trend:'Mini plot',legend:'Color legend',image:'Local image'};
export const panelDefaults=Object.freeze({kind:'text',free:false,x:5,y:5,width:220,object:'',leader:true,snap:true,avoid:true,
  offscreen:'hide',parkX:5,parkY:5,followHidden:false,
  priority:0,priorityBoost:0,crowding:'overlap',minScale:70,plotHeight:0,leaderPattern:'solid',leaderWidth:1,leaderOpacity:72,
  leaderInk:'text',leaderColor:'#90dfff',leaderTip:'none',tipDiameter:8,
  source:'altitude',low:0,high:1000,seconds:600,sampling:'playback',ahead:0,sampleSeconds:0,autoRange:false,unit:'',accent:'#ffbd74',condition:'',image:''});
export function panelSettings(settings){
  const {series,seriesName,...rest}=settings??{};
  const p={...panelDefaults,...rest};
  for(const key in p)if(!Object.hasOwn(panelDefaults,key)||typeof p[key]!==typeof panelDefaults[key]||
    typeof p[key]==='number'&&!Number.isFinite(p[key]))throw Error('Invalid readout property '+key+'.');
  if(!['overlap','hide','shrink'].includes(p.crowding)||p.minScale<=0||p.minScale>100||!Number.isFinite(p.priority+p.priorityBoost))
    throw Error('Choose a crowding rule, finite priorities and a minimum scale above 0% and up to 100%.');
  if(!['hide','park'].includes(p.offscreen)||p.parkX<0||p.parkX>100||p.parkY<0||p.parkY>100)
    throw Error('Choose Hide or Park and set both fallback coordinates between 0 and 100%.');
  if(p.plotHeight!==0&&p.plotHeight<(p.kind==='trend'?24:1))
    throw Error('Set plot height to 0 for automatic sizing, at least 24 px for a mini plot or at least 1 px for a bar.');
  if(!['solid','dashed','dotted'].includes(p.leaderPattern)||p.leaderWidth<=0||p.leaderOpacity<0||p.leaderOpacity>100||
    !['none','dot','ring'].includes(p.leaderTip)||p.tipDiameter<=0||
    !['text','accent','custom'].includes(p.leaderInk)||!/^#[0-9a-f]{6}$/i.test(p.leaderColor))
    throw Error('Check the leader line pattern, color, tip, positive diameter and width, and 0–100% opacity.');
  if(!['playback','window','scenario'].includes(p.sampling)||p.ahead<0||p.ahead>100||
      p.sampleSeconds<0||!Number.isSafeInteger(Math.round(p.sampleSeconds*1000))||
      p.sampling==='window'&&!Number.isSafeInteger(Math.round(p.seconds*1000)))
    throw Error('Choose a mini plot sampling mode, a valid time span and 0 to 100 percent ahead.');
  if((p.kind==='trend'&&p.sampling!=='playback'||p.unit)&&!p.source.startsWith('value:')){
    if(!Object.hasOwn(readoutUnits,p.source))throw Error('Choose a known plot value.');
    if(p.unit)conversionFactor(readoutUnits[p.source],p.unit);
  }
  if(!Object.hasOwn(panelKinds,p.kind)||p.width<36||p.seconds<=0||p.high<=p.low||
    !/^#[0-9a-f]{6}$/i.test(p.accent)||p.image&&!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(p.image))throw Error('Check readout size, range, duration, color and local image.');
  if(seriesName!==undefined){
    check(p.kind==='trend'&&typeof seriesName==='string','Choose a name for the primary mini plot line.');
    if(seriesName.trim())p.seriesName=seriesName.trim();
  }
  if(series!==undefined){
    check(p.kind==='trend'&&Array.isArray(series),'Additional lines require a mini plot.');
    if(series.length){
      const valid=source=>typeof source==='string'&&(Object.hasOwn(readoutUnits,source)||/^value:.+/.test(source));
      check(valid(p.source),'Choose a numeric source for the first plot line.');
      p.series=Array.from(series,row=>{
        check(isDict(row)&&Object.keys(row).every(k=>['source','subject','name','ink','pattern','inputMap'].includes(k)),'Check the plot line settings.');
        const {source,subject,name='',ink='#ffbd74',pattern='solid',inputMap}=row;
        check(valid(source)&&typeof name==='string'&&typeof ink==='string'&&/^#[\da-f]{6}$/i.test(ink)&&
          ['solid','dashed','dotted'].includes(pattern),'Choose a source, color and line pattern for each plot line.');
        check(subject===undefined||typeof subject==='string'&&subject.trim(),'Choose a plot spacecraft.');
        check(inputMap===undefined||source.startsWith('value:'),'Plot input substitutions require a Workbench value.');
        return {source,ink,pattern,...(name.trim()&&{name:name.trim()}),...(subject&&{subject}),
          ...(inputMap!==undefined&&{inputMap:normalizedInputs(inputMap)})};
      });
      if([p,...p.series].every(s=>Object.hasOwn(readoutUnits,s.source)))checkTrendUnits(p,key=>readoutUnits[key]);
    }
  }
  return p;
}
export const displayFields={
  utc:'Time · UTC',date:'Date · UTC',clock:'Clock · UTC',elapsed:'Seconds from epoch',rate:'Playback speed',
  scenario:'Scenario name',window:'Window name',frame:'Reference frame',count:'Displayed count',attachment:'Attachment status',
  name:'Selected name',id:'Selected ID',altitude:'Altitude · km',speed:'Inertial speed · km/s',
  latitude:'Latitude · °',longitude:'Longitude · °',x:'Fixed X · km',y:'Fixed Y · km',z:'Fixed Z · km',attitude:'Attitude mode'
};
export function formatDisplay(block,context,lookup){
  const {time,record,focus,project,view}=context;
  const iso=new Date(time).toISOString();
  const fields={utc:iso,date:iso.slice(0,10),clock:iso.slice(11,19),elapsed:project?(time-project.epoch)/1000:null,
    rate:context.rate,scenario:project?.name??'Live explorer',window:view?.name??context.projection,
    observer:context.observerName,minElevation:context.minElevation,attachment:context.attachment,
    frame:context.frame??(context.inertial?'ECI':'ECEF'),range:focus?.range,rangeRate:focus?.rangeRate,elevation:focus?.elevation,azimuth:focus?.azimuth,count:context.count,name:record?.[1],id:record?.[0],
    altitude:focus?.altitude,speed:focus?.speed,latitude:focus?.latitude,longitude:focus?.longitude,
    x:focus?.position?.x,y:focus?.position?.y,z:focus?.position?.z,attitude:focus?.guidance?.mode??focus?.guidance?.attitude};
  function fmt(v,p){
    if(typeof v==='number')return Number.isFinite(v)?v.toFixed(p):'—';
    if(typeof v==='boolean')return v?'True':'False';
    if(typeof v==='string')return v;
    if(Array.isArray(v)||ArrayBuffer.isView(v))return Array.from(v,x=>fmt(x,p)).join('  ');
    return '—';
  }
  // No script execution or HTML interpolation. Nodes bind by stable ID.
  return block.text.replace(/\{([^{}|\n]+)(?:\|(\d{1,2}))?\}/g,(_,key,digits)=>{
    const p=digits===undefined?block.precision:Math.min(15,+digits);
    if(key.startsWith('value:')||key.startsWith('unit:')||key.startsWith('title:')){
      const i=key.indexOf(':');
      try{return fmt(lookup?.(key.slice(i+1),key.slice(0,i),time),p);}catch{return '—';}
    }
    return Object.hasOwn(fields,key)?fmt(fields[key],key==='count'?0:p):'—';
  });
}
