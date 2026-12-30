import {named,markerStyle,appearance,markerBinding,turnSettings} from './workspace-view.mjs';
import {validateMotion} from './ride-motion.mjs';
import {normalizeLink} from './link-geometry.mjs';
import {normalizeSpectrum} from './rf-spectrum.mjs';
import {normalizeRFStudy} from './rf-study.mjs';
import {normalizeRFOperations} from './rf-operations-model.mjs';
import {normalizeSchedules} from './schedule-state.mjs';
import {normalizeSystemsWorkspace} from './systems-schema.mjs';
import {pntWorkspace} from './pnt-settings.mjs';
import {engineeringWorkspace} from './engineering-settings.mjs';
import {radiationWorkspace} from './radiation-settings.mjs';
import {stationHorizon} from './station-horizon.mjs';
import {normalizeExplorations} from './studio-views.mjs';
import {normalizeLayout} from './studio-layout.mjs';
import {displaySettings,viewDefaults,resultTypes,inputFrames,calculationDefaults,environmentSeed,reportTiming,markerSettings,activeWindow,visibleRecords,renderedRecords,playbackSettings} from './workspace-view.mjs';
export {viewDefaults,resultTypes,inputFrames,calculationDefaults,environmentSeed,reportTiming,markerSettings,activeWindow,visibleRecords,renderedRecords};
function calculationSettings(project,data) {
  check(data&&typeof data==='object'&&!Array.isArray(data),'Invalid calculation defaults.');
  const {stepSeconds,eventStep,inputFrame}=calculationDefaults(project,data);
  check([stepSeconds,eventStep].every(n=>Number.isFinite(n)&&n>=.1&&n<=86400),
    'Use a sample and event search step between 0.1 and 86400 seconds.');
  check(typeof inputFrame==='string'&&Object.hasOwn(inputFrames,inputFrame),'Choose a supported Cartesian input frame.');
  const t=data.boundaryTolerance;
  check(t==null||Number.isFinite(t)&&t>=.001&&t<=86400,'Use an event convergence tolerance from 0.001 to 86,400 seconds.');
  const id=data.environmentId;
  return {stepSeconds:Math.round(stepSeconds*1000)/1000,eventStep:Math.round(eventStep*1000)/1000,inputFrame,
    ...(t!=null&&{boundaryTolerance:Math.round(t*1000)/1000}),
    ...(id&&project.records.some(r=>r[0]===id&&r[16]?.propagator==='advanced')&&{environmentId:id})};
}

function check(value,message) { if(!value) throw new Error(message); }
function flags(value,defaults) {
  const result={};
  for(const [key,fallback] of Object.entries(defaults)) {
    // Leave new switches implicit on old files so a read/save round trip
    // retains their original serialized form and revision fingerprint.
    if(['grid','coasts','states','moon'].includes(key)&&value?.[key]===undefined)continue;
    const v=value?.[key]??fallback;
    check(typeof v==='boolean','Invalid display setting.');
    result[key]=v;
  }
  return result;
}
// Normalize after the Workbench graph so deleted groups never attach to future objects.
export function pruneAppearance(p){
  const w=p.workspace,a=w?.appearance;
  if(w?.views.some(v=>v.display?.paths)){
    const available=new Set(['@selected',...p.records.map(r=>'sat:'+r[0]),...(p.lab?.groups??[]).map(g=>g.id)]);
    for(const v of w.views)if(v.display?.paths)v.display.paths=v.display.paths.filter(s=>available.has(s.target));
  }
  const targets=new Set(['@locations','@satellites',...(p.lab?.groups??[]).map(g=>g.id)]);
  if(w){
    const allowed=new Set([...targets,...p.records.map(r=>'sat:'+r[0]),...p.targets.map(t=>'point:'+t.id)]);
    function prune(view){
      for(const id in view?.bindings)if(!allowed.has(id))delete view.bindings[id];
    }
    for(const view of w.views)prune(view);
    for(const scene of w.desk?.cameras?.scenes??[])prune(scene.view);
    for(const task of w.desk?.tasks??[])prune(task.view);
  }
  if(!a)return;
  a.rules=a.rules.filter(r=>targets.has(r.target)&&(!r.view||w.views.some(v=>v.id===r.view)));
  if(!a.rules.length&&!a.presets.length)delete w.appearance;
}
function viewSettings(view,v,keys){
  if(v.display!==undefined)view.display=displaySettings(v.display);
  if(v.tracks){
    view.tracks={};
    for(const id of keys)if(v.tracks[id]){
      const {interval,color,scale,roll,pitch,yaw}=v.tracks[id];
      check(typeof interval==='string'&&/^#[a-f0-9]{6}$/i.test(color)&&Number.isFinite(scale)&&scale>=.25&&scale<=2&&
        [roll,pitch,yaw].every(v=>Number.isFinite(v)&&Math.abs(v)<=360),'Check the selected orbit and model offsets.');
      view.tracks[id]={interval,color,scale,roll,pitch,yaw};
      const motion=v.tracks[id].motion;
      if(motion!==undefined){
        check(id.startsWith('sat:'),'Ride motion requires a spacecraft.');
        validateMotion(motion);
        if(motion.mode!=='auto')view.tracks[id].motion=structuredClone(motion);
      }
    }
  }
  if(v.bindings){
    view.bindings={};
    check(typeof v.bindings==='object'&&!Array.isArray(v.bindings),'Use graphics bindings keyed by object, group or class.');
    for(const [id,b] of Object.entries(v.bindings)){
      check(b&&typeof b==='object'&&!Object.hasOwn(Object.prototype,id),'Invalid graphics binding target.');
      check(!Object.hasOwn(b,'also')||Array.isArray(b.also),'Expected a list of additional marker effects.');
      view.bindings[id]={...markerBinding(b),...(b.also?.length&&{also:b.also.map(markerBinding)})};
    }
  }
  if(v.graphics)view.graphics=Object.fromEntries(keys.filter(id=>v.graphics[id]).map(id=>[id,markerStyle(v.graphics[id])]));
}
export function normalizeWorkspace(project,data,cameraPose) {
  check(data&&typeof data==='object'&&!Array.isArray(data),'Invalid analysis workspace.');
  const ids=new Set();
  const initial=project.camera?.view==='map'?'map':'globe';
  const defaultCamera=project.camera?.view===initial?project.camera:{view:initial,zoom:0.12,pitch:0.25};
  const {views=[{id:'main',name:initial==='map'?'2D map':'3D Earth',camera:defaultCamera}],outputs=[],graphics={}}=data;
  check(Array.isArray(views)&&views.length,'Keep at least one viewer window.');
  check(Array.isArray(outputs),'Invalid coverage outputs.');
  check(graphics&&typeof graphics==='object'&&!Array.isArray(graphics),'Invalid object graphics.');
  const keys=[...project.records.map(r=>'sat:'+r[0]),...project.targets.map(t=>'point:'+t.id)];
  const windows=views.map(v=>{
    const camera=cameraPose(v.camera);
    check(['map','globe'].includes(camera?.view),'Choose a 2D map or 3D Earth window.');
    const view={...named(v,ids),camera,layers:flags(v.layers,viewDefaults)};
    viewSettings(view,v,keys);
    return view;
  });
  const activeView=data.activeView??windows[0].id;
  check(ids.has(activeView),'Choose an existing viewer window.');
  const results=outputs.map(o=>{
    const d=project.coverageDefinitions?.find(d=>d.id===o.coverageId);
    check(d && Object.hasOwn(resultTypes,o.kind),'Choose an existing coverage definition and output type.');
    const result={...named(o,ids),coverageId:d.id,kind:o.kind};
    if(o.kind==='map') {
      check(d.figures.some(f=>f.id===o.figureId),'A map uses this figure. Edit or remove the map first.');
      result.figureId=o.figureId;
    }
    return result;
  });
  const styles={};
  for(const id of keys) {
    const style=graphics[id];
    if(!style) continue;
    styles[id]=markerStyle(style);
    for(const kind of ['globe','map'])if(style[kind])styles[id][kind]=markerStyle(style[kind]);
  }
  const workspace={views:windows,activeView,outputs:results,graphics:styles};
  if(data.appearance!==undefined)workspace.appearance=appearance(data.appearance);
  if(data.timeScale!==undefined){
    check(['UTC','GPS','TAI','TT'].includes(data.timeScale),'Invalid scenario input time scale.');
    workspace.timeScale=data.timeScale;
  }
  if(data.calculation!==undefined)workspace.calculation=calculationSettings(project,data.calculation);
  if(data.constraints){
    workspace.constraints={};
    for(const id of keys)if(data.constraints[id]){
      const {mask=0,maxRangeKm=0}=data.constraints[id];
      check(Number.isFinite(mask)&&mask>=0&&mask<90&&Number.isFinite(maxRangeKm)&&maxRangeKm>=0,'Invalid access constraint.');
      workspace.constraints[id]={mask,maxRangeKm};
      if(data.constraints[id].horizon){
        const point=project.targets.find(t=>'point:'+t.id===id);
        workspace.constraints[id].horizon=stationHorizon(point,data.constraints[id].horizon).settings;
      }
    }
  }
  if(data.defaults)workspace.defaults={map:markerStyle(data.defaults.map??{}),globe:markerStyle(data.defaults.globe??{})};
  if(data.units){
    const {distance='km',angle='°',speed='km/s'}=data.units;
    check(['km','m','mi'].includes(distance)&&['°','rad'].includes(angle)&&['km/s','m/s','km/h'].includes(speed),'Invalid display units.');
    workspace.units={distance,angle,speed};
  }
  if(data.desk!=null)workspace.desk=normalizeDesk(data.desk,cameraPose,keys);
  if(data.link!=null)workspace.link=normalizeLink(data.link,project);
  if(data.spectrum!=null)workspace.spectrum=normalizeSpectrum(data.spectrum);
  if(data.rfStudy!=null)workspace.rfStudy=normalizeRFStudy(data.rfStudy);
  if(data.rfOperations!=null)workspace.rfOperations=normalizeRFOperations(data.rfOperations);
  if(data.schedules!=null)workspace.schedules=normalizeSchedules(project,data.schedules);
  if(data.vehicleSystems!=null)workspace.vehicleSystems=normalizeSystemsWorkspace(project,data.vehicleSystems);
  if(data.pnt!=null)workspace.pnt=pntWorkspace(project,data.pnt);
  if(data.engineering!=null)workspace.engineering=engineeringWorkspace(data.engineering);
  if(data.radiation!=null)workspace.radiation=radiationWorkspace(project,data.radiation);
  if(data.explorations!=null)workspace.explorations=normalizeExplorations(data.explorations);
  return workspace;
}
function normalizeDesk(d,cameraPose,keys){
  const {open=[],lanes=[],styles=[],frozen=[],height,active,second,visible}=d;
  const id=x=>typeof x==='string'&&/^[\w:.-]{1,121}$/.test(x);
  check(Array.isArray(open)&&open.every(t=>id(t.key)&&(id(t.id)||t.diagram===true)),
    'Invalid workspace documents.');
  check(Array.isArray(lanes)&&lanes.every(id),'Invalid timeline lanes.');
  check(Array.isArray(styles)&&styles.every(s=>id(s.id)&&typeof s.name==='string'&&s.version===1),
    'Invalid report styles.');
  check(Array.isArray(frozen)&&frozen.every(s=>
    id(s.id)&&id(s.source)&&Number.isSafeInteger(s.created)&&Number.isSafeInteger(s.epoch)&&s.raw?.kind==='report'&&
    s.definition?.id===s.source&&s.raw.id===s.source&&Array.isArray(s.raw.times)&&Array.isArray(s.raw.series)&&
    s.raw.series.every(c=>Array.isArray(c.values)&&c.values.length===s.raw.times.length)&&
    s.raw.passes?.every(x=>Number.isInteger(x.first)&&Number.isInteger(x.after)&&x.first>=0&&x.after<=s.raw.times.length)),
  'Invalid frozen report.');
  const docs=open.map(t=>{
    const bounds=t.zoom?.bounds;
    const zoom=Array.isArray(bounds)&&bounds.length===2&&bounds.every(Number.isFinite)&&bounds[0]<bounds[1]?{bounds}:{};
    if(t.zoom?.fullPeriod===true)zoom.fullPeriod=true;
    if(Number.isSafeInteger(t.zoom?.firstLane)&&t.zoom.firstLane>=0)zoom.firstLane=t.zoom.firstLane;
    if(Array.isArray(t.zoom?.hidden))zoom.hidden=[...new Set(t.zoom.hidden.filter(v=>typeof v==='string'))];
    if(t.zoom?.map){
      const {cell,camera,height,places,edges}=t.zoom.map;
      const m=zoom.map={};
      if([cell?.latitude,cell?.longitude].every(Number.isFinite))m.cell={latitude:cell.latitude,longitude:cell.longitude};
      if([camera?.lon,camera?.lat,camera?.k].every(Number.isFinite)&&camera.k>0)m.camera={lon:camera.lon,lat:camera.lat,k:camera.k};
      if(Number.isFinite(height))m.height=height;
      if(typeof places==='boolean')m.places=places;
      if(typeof edges==='boolean')m.edges=edges;
    }
    for(const key of ['events','table']){
      const state=t.zoom?.[key];
      if(!state)continue;
      const f=zoom[key]={};
      for(const k of ['column','label','value','op'])if(typeof state[k]==='string')f[k]=state[k];
      if(typeof state.follow==='boolean')f.follow=state.follow;
      if(Number.isInteger(state.page))f.page=state.page;
    }
    return {id:t.id,key:t.key,diagram:t.diagram===true,zoom,
      ...(Number.isSafeInteger(t.block?.offset)&&t.block.offset>=0&&Number.isSafeInteger(t.block?.count)&&t.block.count>0&&{block:{offset:t.block.offset,count:t.block.count}}),
      ...(Array.isArray(t.overlayOf)&&t.overlayOf.length===2&&t.overlayOf.every(id)?{overlayOf:t.overlayOf}:{}),
      ...(t.snapshot&&frozen.some(s=>s.id===t.snapshot)?{snapshot:t.snapshot}:{}),
      ...(typeof t.view==='string'?{view:t.view}:{}),...(Number.isFinite(t.stepSeconds)?{stepSeconds:t.stepSeconds}:{})};
  });
  const result={open:docs,lanes,styles,frozen,visible:visible!==false};
  if(id(d.selected))result.selected=d.selected;
  if(id(d.activeLane)&&lanes.includes(d.activeLane))result.activeLane=d.activeLane;
  if(d.playback!=null)result.playback=playbackSettings(d.playback);
  if(d.cameras){
    const {books=[],scenes=[],tracking,keyframes=[],animate=false}=d.cameras;
    check(Array.isArray(books)&&Array.isArray(scenes)&&Array.isArray(keyframes),'Invalid camera layout.');
    let previous=-Infinity,first;
    const frames=keyframes.map(k=>{
      const camera=cameraPose(k.camera);
      first??=camera;
      check(Number.isSafeInteger(k.time)&&k.time>previous&&Number.isFinite(new Date(k.time).getTime())&&
        camera&&first.view===camera.view&&
        (camera.view==='map'?camera.map:camera.view==='globe'&&camera.rotation&&camera.inertial===first.inertial),
        'Use increasing camera times in one projection and frame.');
      previous=k.time;
      check(k.transition===undefined||['smooth','linear','hold','ease-in','ease-out'].includes(k.transition),'Choose a known camera transition.');
      return {time:k.time,camera,...turnSettings(k,camera.view),...(k.transition&&{transition:k.transition})};
    });
    const path=v=>v&&(!v.from||keys.includes(v.from))&&(v.to==='earth'||keys.includes(v.to))?
      {from:v.from,to:v.to,up:v.up==='local'?'local':'north'}:null;
    result.cameras={tracking:path(tracking),...(frames.length?{keyframes:frames,animate:animate===true&&frames.length>=2}:{}),books:books.map(b=>{
      const camera=cameraPose(b.camera);
      check(typeof b.name==='string'&&b.name.length<=64&&['globe','map'].includes(camera?.view),'Invalid stored view.');
      return {name:b.name,camera,tracking:path(b.tracking)};
    }),scenes:scenes.map(({view,rate,paused,offsetSeconds=0,time})=>{
      let camera=cameraPose(view.camera);
      check(Number.isFinite(rate)&&rate>0&&typeof view.name==='string'&&['globe','map','sky'].includes(camera?.view),'Invalid comparison.');
      if(camera.view==='sky'){
        const {observer,minElevation=0}=view.camera;
        check(typeof observer==='string'&&observer.startsWith('point:')&&keys.includes(observer),'Choose an existing sky observer.');
        check(Number.isFinite(minElevation)&&minElevation>=0&&minElevation<=90,'Choose a sky mask from 0 to 90 degrees.');
        camera={view:'sky',observer,minElevation};
      }
      check(Number.isFinite(offsetSeconds)&&Number.isSafeInteger(Math.round(offsetSeconds*1000)),'Enter a finite comparison offset in seconds.');
      check(time==null||Number.isSafeInteger(time)&&Number.isFinite(new Date(time).getTime()),'Enter a valid comparison UTC instant.');
      const sourceView=view.id??view.sourceView;
      const copy={name:view.name,camera,layers:flags(view.layers,viewDefaults),...(typeof sourceView==='string'&&{sourceView})};
      viewSettings(copy,view,keys);
      return {rate,paused:!!paused,view:copy,...(offsetSeconds&&{offsetSeconds}),...(paused&&time!=null&&{time})};
    })};
  }
  if(d.layout){
    result.layout=normalizeLayout(d.layout);
  }
  if(d.tasks?.length){
    check(Array.isArray(d.tasks),'Invalid task workspaces.');
    const names=new Set();
    result.tasks=d.tasks.map(({name,time,selected,view,desk})=>{
      check(typeof name==='string'&&name.trim()&&name.length<=80&&!names.has(name)&&Number.isSafeInteger(time)&&
        id(view?.id)&&desk&&!desk.tasks,'Invalid saved task workspace.');
      names.add(name);
      const camera=cameraPose(view.camera);
      check(['map','globe'].includes(camera?.view),'Choose an Earth viewer for this task.');
      const copy={id:view.id,camera,layers:flags(view.layers,viewDefaults)};
      viewSettings(copy,view,keys);
      // Saved workspaces only reference the project's frozen samples and styles.
      const settings=normalizeDesk({...desk,tasks:null,frozen,styles:[]},cameraPose,keys);
      delete settings.frozen;delete settings.styles;
      return {name,time,selected:id(selected)?selected:null,view:copy,desk:settings};
    });
  }
  if(id(active))result.active=active;
  if(id(second))result.second=second;
  if(id(d.tracking))result.tracking=d.tracking;
  if(Number.isFinite(height))result.height=Math.max(180,Math.min(1800,height));
  if([d.start,d.end].every(Number.isSafeInteger)&&d.start<d.end){result.start=d.start;result.end=d.end;}
  return result;
}
