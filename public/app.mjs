import { createTimeline } from './timeline.mjs';
import { createPanelController } from './panel-controller.mjs';
import { createSatellitePanel } from './satellite-panel.mjs';
import { configureTiles } from './earth-tiles.mjs';
import {staticSite,DISCONNECTED} from './site-mode.mjs';
import {plotCSV} from './figures.mjs';
import {annualExamples} from './meridian-examples.mjs';
import { trajectoryBounds } from './trajectory.mjs';
import { createAtlas } from './art.mjs';
import {graphicsThemes,pathEventSnapshot,editVertices,rotateGuide,estimatePathWork} from './workspace-view.mjs';
import {surfaceVertex,surfaceCoordinates,measureSurface,surveyCSV,rangeCSV} from './surface-geodesy.mjs';
import { displaySettings, captureRequest, captureSettings,earthMemoryPreference,saveEarthMemory,displayLibraryApi,applyDisplayPreset } from './workspace-view.mjs';
import { movieSource,savedMovies,saveMovie,removeMovie,encodeViewer,presentationBudget,presentationPlan } from './display.mjs';
import { normalizeObserver, skyInterval, project as skyXY } from './astro.mjs';
import { decodeSky } from './sky-packet.mjs';
import {catalogPins,catalogGate,fleetTracker} from './orbit-catalog.mjs';
import {catalogFilter,explainCatalogMarker,noradKey} from './workspace-view.mjs';
import {skyMarkerPlan,skyMarkerAllowed,skyMarkerColor,skyMarkerRadius} from './display.mjs';
import { colorLegend, DEFAULT_APPEARANCE, DEFAULT_FILTERS, isFiltered, matchesQuery, ORBITS, ownerName, SIZE_LEGENDS, TYPES, validAppearance } from './display.mjs';

const el = id => document.getElementById(id);
const interfacePanels = createPanelController();
const canvas = el('sky');
const art = createAtlas(canvas);
const film = new URLSearchParams(location.search).has('film');
const worker = new Worker('/worker.mjs', { type: 'module' });
const queued = new Map();
const prettyTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
const compactDate = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
const wholeNumber = new Intl.NumberFormat('en-US');
const distance = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const speed = 24;
let id = 0;
let observer, defaultObserver, localClock;
const observerKey = 'orbital-field-observer';
let metadata, versionedCatalog = false;
let view;
let chosen;
let suggested;
let previousFrame = -Infinity;
let skyTimer = 0, skyFrameId = 0, skyReady = false;
const samples = [];
const skyDictionary = [];
let spareBuffers;
let sampleRevision = 0;
let interpolate;
function invalidateSky() {
  sampleRevision++;
  samples.length = 0;
  interpolate = null;
  previousFrame = -Infinity;
  wakeSky();
}
let pending = false;
let refresh = null;
let lap;
let cursorTimer;
let legendSignature;
let flight;
let flightLoading, timeline, projects, skyRecord, personalObserver;
const scenarioWindow = () => projects?.active ?? null;
const isLive = () => !lap;
const playbackRate = () => lap?.rate ?? 1;
const satellitePanel=createSatellitePanel({
  panels:interfacePanels,owners:()=>metadata?.owners??{},timeNow,isLive,rate:playbackRate,
  lookup:satelliteId=>talk('satellite-info',{satelliteId})
});
const currentRecord = () => flight?.active ? flight.record : skyRecord;
const elevation = () => Number(el('analysis-mask').value);
const selectionChanged = () => queueMicrotask(() => {
  timeline?.update();
  el('analysis-link').hidden=!flight?.record;
  if(initialLink&&flight?.record&&flight.active&&!flight.riding) {
    liveSettings=initialLink;initialLink=null;void showLiveLink(true);
  }
  if(liveLink&&(!flight?.active||flight.riding||liveSelection!==flight.record)) {
    cancelAnimationFrame(linkRefresh);
    linkRefresh=requestAnimationFrame(()=>{
      if(!liveLink)return;
      if(!flight?.active||flight.riding||!flight.record)closeLiveLink();
      else if(liveSelection!==flight.record)void showLiveLink();
    });
  }
});
const storedView = film ? {} : (savedValue('orbital-field-view') ?? {});
let filters = cleanFilters(storedView.filters);
const skyDefaults={trailSeconds:90,trailOpacity:100,trailFade:1.7};
let skyDisplay=displaySettings(skyDefaults),skyEditor,skyReadouts,skyTelemetry,skyPlotFrame,skyModule,skyExporting=false;
try{if(!film&&storedView.sky){
  const stored=displaySettings(storedView.sky,true,'sky');
  skyDisplay=stored;
}}catch{}
let markers=skyMarkerPlan(skyDisplay);
if(markers.mask)worker.postMessage({type:'sky-markers',mask:markers.mask});
skyDisplay.skyAppearance=validAppearance(film?DEFAULT_APPEARANCE:skyDisplay.skyAppearance??storedView.appearance);
let appearance = {...skyDisplay,markers,minElevation:filters.elevation,...skyDisplay.skyAppearance};
function updateSkyMarkers(data){
  const previous=markers.mask;
  markers=skyMarkerPlan(data);
  const mask=markers.mask;
  function same(a,b){
    if(a===b)return true;
    if(!a||!b||a.size!==b.size)return false;
    for(const id of a)if(!b.has(id))return false;
    return true;
  }
  if(same(previous?.only,mask?.only)&&same(previous?.hidden,mask?.hidden))return false;
  worker.postMessage({type:'sky-markers',mask});
  // Exclude removed members from the current hit list while a fresh sample
  // and automatic selection are in flight. Keep the interpolation pools intact.
  if(mask&&view){
    const allowed=p=>skyMarkerAllowed(p.id,mask);
    view={...view,visible:view.visible.filter(allowed),paths:view.paths.filter(p=>allowed(p.target)),
      featured:view.featured&&allowed(view.featured)?view.featured:undefined};
    if(suggested&&!skyMarkerAllowed(suggested,mask))suggested=undefined;
  }
  return true;
}
function skyTiming(){
  return {trailSeconds:skyDisplay.trailSeconds,futureSeconds:skyDisplay.futureMinutes==null?200:skyDisplay.futureMinutes*60,
    guide:skyDisplay.textVisible&&skyDisplay.blocks.some(b=>b.visible&&(!b.subject||b.subject==='@selected'||
      b.panel?.series?.some(line=>line.subject==='@selected')))||
      !!skyDisplay.paths?.some(p=>p.visible&&p.target==='@selected')||
      !!skyDisplay.geometry?.some(g=>g.visible&&(g.origin==='@selected'||g.source==='@selected'||g.when||g.effects?.length))};
}
function paintReadouts(result){
  if(!skyReadouts||!result)return;
  const point=result.featured;
  const readSubject=skyTelemetry(skyGuideRecord(result),observer,result.time,skyPins.rows);
  const pending=skyReadouts(skyDisplay,{time:result.time,project:scenarioWindow(),frame:'Topocentric',projection:'Sky',capturing:skyExporting,
    readSubject,live:true,captureSurface:skyJob&&{canvas,job:skyJob,map:null},
    observerName:observer?.label,observerId:observer,minElevation:filters.elevation,
    showPaths:!!skyDisplay.paths?.length&&!skyPaths?.canceled,
    focus:point,record:point&&[point.id,point.name],count:result.visible.length,rate:playbackRate(),
    projectPoint(id){
      if(id==='@selected')return art.screenPoint(point);
      const p=readSubject(id).focus;
      if(!p||!Number.isFinite(p.elevation)||p.elevation<filters.elevation)return;
      const [x,y]=skyXY((p.azimuth??0)*Math.PI/180,p.elevation*Math.PI/180);
      return art.screenPoint({x,y});
    },savePanel(index,panel,source){
      if(skyExporting||source!==skyDisplay)return;
      const blocks=skyDisplay.blocks.map((block,i)=>i===index?{...block,panel}:block);
      skyDisplay={...skyDisplay,blocks};setAppearance(appearance);skyEditor.load(skyDisplay);
      queueMicrotask(()=>paintReadouts(view));
      return skyDisplay;
    }});
  cancelAnimationFrame(skyPlotFrame);
  if(pending&&!skyExporting)skyPlotFrame=requestAnimationFrame(()=>{
    if(!document.hidden&&!flight?.active&&!skyExporting)paintReadouts(view);
  });
  return pending;
}
function styleSky(data,replaceElements=false){
  if(skyExporting)throw Error('Finish or cancel the sky export before changing its graphics.');
  const prior=skyTiming().guide;
  const resample=updateSkyMarkers(data)||skyDisplay.trailSeconds!==data.trailSeconds||skyDisplay.futureMinutes!==data.futureMinutes;
  if(!data.paths?.length){skyPaths?.clear();if(skyProgress)skyProgress.hidden=true;}
  else if(data.paths!==skyDisplay.paths)skyPaths?.invalidate();
  skyDisplay=data;skyPins.sync(data,replaceElements);skyGroups.sync(data,'sky');setAppearance(data.skyAppearance??appearance);paintReadouts(view);
  if(resample||prior!==skyTiming().guide)invalidateSky();
}
const loadPins=ids=>talk('live-records',{ids});
const catalogUpdates=catalogGate(async version=>{
  if(version===metadata?.version){
    if(metadata.cached){ metadata.cached=false; describeCatalog(); }
    return;
  }
  await loadCatalog();
  if(metadata.version<version)await loadCatalog();
  if(metadata.version<version)throw Error('The latest announced revision is not available yet.');
},error=>{
  const warning='Catalog update failed. Using the last available catalog. '+error.message;
  skyGroups.source(warning);flight?.liveGroups?.source(warning);
  if(!metadata?.total)tell(error.message);
});
const queryGroups=queries=>talk('catalog-groups',{queries});
function groupFacets(key){
  return (metadata?.facets?.[key]??[]).map(value=>[value,facetLabel(key,value)]).sort((a,b)=>a[1].localeCompare(b[1]));
}
const skyGroups=fleetTracker(queryGroups,(changes,_view,force)=>{
  const fleets=skyDisplay.fleets.map(g=>changes.get(g.name)??g);
  styleSky({...skyDisplay,fleets},force);
  skyEditor?.updateGroups(fleets);
},catalogUpdates);
const skyPins=catalogPins(loadPins,()=>{if(!flight?.active&&view&&!skyExporting){paintReadouts(view);art.render(view,appearance);}});
let skyGuides,skyJob,skyPaths,skyProgress,skyRefine;
function skyPathAction(action){
  if(action!=='status'){
    if(skyExporting)throw Error('Finish or cancel the sky export first.');
    if(action==='pause')setPlaybackRate(0,view.time);
    else if(action==='cancel')skyPaths.cancel();
    else skyPaths.resume();
    art.render(view,appearance);paintReadouts(view);
  }
  return skyPaths.status();
}
function updateSkyProgress(stats){
  if(skyJob)return;
  cancelAnimationFrame(skyRefine);
  const button=skyProgress;
  button.hidden=false;
  if(skyPaths.canceled){button.textContent='Resume sky paths';button.onclick=()=>skyPathAction('resume');}
  else if(stats?.preview){
    button.textContent='Partial paths · Pause for detail';button.onclick=()=>skyPathAction('pause');
  }else if(stats?.errors||stats&&stats.done<stats.total){
    button.textContent=(stats.errors?stats.errors+' paths unavailable':'Sky paths · '+stats.done+' / '+stats.total+' pages')+' · Cancel';
    button.onclick=()=>skyPathAction('cancel');
    if(stats.done<stats.total&&playbackRate()===0)skyRefine=requestAnimationFrame(()=>{
      if(!document.hidden&&!flight?.active&&!skyExporting)art.render(view,appearance);
    });
  }else button.hidden=true;
}
function skyGuideRecord(frame){
  const id=frame?.featured?.id;
  if(!id)return null;
  if(frame.guideRecord?.[0]===id)return frame.guideRecord;
  return skyRecord?.[0]===id&&!skyRecord[16]?skyRecord:null;
}
async function ensureSkyGraphics(){
  const [markers,{skyProjection,paintGeometry,createPathRenderer},{liveGeometryRenderer,explainLiveGeometry},lib]=await Promise.all([
    import('./workspace-markers.mjs'),import('./orbit-objects.mjs'),import('./studio-settings.mjs'),import('/assets/satellite.mjs')]);
  skyModule??=markers;
  if(!skyEditor){
    const render=liveGeometryRenderer(lib);
    skyTelemetry=render.readouts;
    skyPaths=createPathRenderer(lib);
    skyProgress=document.createElement('button');
    skyProgress.type='button';skyProgress.className='of-path-progress';skyProgress.hidden=true;
    canvas.parentElement.append(skyProgress);
    // Worker frames contain structured clones. Keep one stable row until the
    // catalog elements change so a new sample does not evict every path page.
    let priorRow,rowKey,tracked;
    skyGuides=(index,time)=>explainLiveGeometry(render,skyDisplay.geometry,skyGuideRecord(view),observer,'sky',index,time,null,skyPins.rows);
    art.setGuides((c,chart,frame,featuredLabel,bodies)=>{
      if(!observer)return;
      const lines=skyDisplay.geometry?.length&&(skyJob||!canvas.classList.contains('of-edit-solo'))?
        render(skyDisplay.geometry,skyGuideRecord(frame),observer,frame.time,'sky',null,null,skyPins.rows):[];
      const sky=skyProjection(observer,frame.time,chart,filters.elevation);
      const captions=[];
      if(skyDisplay.paths?.length){
        const selected=skyDisplay.paths.some(p=>p.visible&&p.target==='@selected')?
          (frame.guideRecord??skyGuideRecord(frame)):null;
        if(priorRow!==selected){
          priorRow=selected;
          const key=JSON.stringify(selected);
          if(rowKey!==key){tracked=selected;rowKey=key;}
        }
        if(!skyPaths.canceled)skyPaths.prepare(skyPins.project,null,tracked,skyDisplay);
        const stats=skyPaths.active&&skyPaths.render(c,{time:frame.time,sky,captions,k:chart.pixelRatio,
          still:!!skyJob||playbackRate()===0,budget:skyJob?12:5});
        if(skyJob)skyJob.paths=stats;
        updateSkyProgress(stats);
      }
      c.save();
      c.beginPath();c.arc(chart.x,chart.y,chart.r*(1-filters.elevation/90),0,2*Math.PI);c.clip();
      paintGeometry(c,lines,null,null,1,frame.time,lib,captions,1,null,sky);
      c.restore();
      if((captions.length||skyPaths.events.size)&&skyJob?.settings.annotations!==false){
        const inside=(x,y,w,h)=>Math.hypot(Math.abs(x+w/2-chart.x)+w/2,Math.abs(y+h/2-chart.y)+h/2)<=chart.r-2;
        const layout=markers.captionSpace(canvas,skyReadouts.root,skyDisplay,null,skyJob,null,skyPaths.events,1,inside);
        for(const rect of bodies)layout.reserve(...rect);
        const p=frame.featured;
        for(const {x,y,radius:r} of captions)if(r)layout.reserve(x-r,y-r,2*r,2*r,1);
        if(p&&featuredLabel){
          const {left,top,width,height,from,bend,to}=featuredLabel;
          layout.reserve(left,top,width,height);
          layout.connector({from,to:bend});layout.connector({from:bend,to});
          const r=featuredLabel.radius;
          layout.reserve(from.x-r,from.y-r,2*r,2*r);
        }
        const labels=p?captions.filter(label=>label.nameOf!==p.id):captions;
        markers.paintCaptions(c,labels,layout,1,null,skyPaths.events);
      }
    });
    skyReadouts=skyModule.displayOverlay(canvas.parentElement);
    skyEditor=skyModule.displayEditor(el('sky-graphics'),{data:skyDisplay,sky:true,live:true,liveGeometry:true,skyAppearance:()=>validAppearance(appearance),pins:skyPins,groups:skyGroups,groupFacets,
      viewerTime:()=>view?.time??timeNow(),inspectReadouts:()=>skyReadouts.snapshot(true,null,true),
      inspectGuide:(shape,time)=>skyGuides(shape,time??view?.time??timeNow()),
      vertexScene:()=>{
        const chart=art.chart,time=view?.time;
        if(!chart||!observer||!Number.isFinite(time)||skyExporting||flight?.active)return;
        return {canvas,w:chart.width,h:chart.height,time,sat:lib,sky:skyProjection(observer,time,chart,filters.elevation),
          refresh(){if(view&&!skyExporting&&!flight?.active)art.render(view,appearance);},
          geometry:specs=>render(specs,skyGuideRecord(view),observer,time,'sky',null,null,skyPins.rows)};
      },
      selection:()=>skyGuideRecord(view)??(view?.featured?[view.featured.id,view.featured.name]:null),
      findObjects:filters=>talk('catalog-page',{filters,live:true}),change:styleSky,capture:captureSky});
    skyPins.sync(skyDisplay);
    skyGroups.sync(skyDisplay,'sky');
    paintReadouts(view);
  }
}
function captureSky(options,hooks={}){
  return catalogUpdates.hold(()=>captureSkyFrames(options,hooks));
}
async function captureSkyFrames(options,hooks){
  if(!view||flight?.active||skyExporting)throw Error('Wait for the sky view to be ready.');
  await ensureSkyGraphics();
  if(skyPaths.canceled)throw Error('Resume sky paths before exporting.');
  await skyGroups.ready();
  const verifyPins=skyPins.status().total?await skyPins.ready(hooks.signal):null;
  if(flight?.active||skyExporting)throw Error('The sky changed while loading pinned spacecraft.');
  const project=scenarioWindow();
  let settings=captureSettings(options),startTime=Math.round(timeNow()),checkpoint;
  if(hooks.recovery){
    checkpoint=await movieSource(hooks,settings,startTime,project,{
      kind:'Sky',width:canvas.clientWidth,height:canvas.clientHeight,
      context:{display:skyDisplay,filters,selected:chosen||suggested,trails:pressed('trails'),
        catalogVersion:skyGroups.status().automatic?skyGroups.status().version:undefined,
        ...(verifyPins&&{pinned:skyPins.project?.records}),
        observer:[observer.latitude,observer.longitude,observer.heightKm,observer.label]}
    });
    ({settings,startTime}=checkpoint);
    if(flight?.active||skyExporting||project!==scenarioWindow())throw Error('The sky changed while opening the movie.');
  }
  if(presentationPlan(settings,startTime,project).clips.some(c=>c.shot.from))throw Error('Sky movies use the sky camera. Remove map or 3D poses first.');
  const k=settings.fit==='map'?Math.min(settings.width,settings.height)/Math.min(canvas.clientWidth,canvas.clientHeight):
    (settings.fit==='crop'?Math.max:Math.min)(settings.width/canvas.clientWidth,settings.height/canvas.clientHeight);
  const query={...skyTiming(),trails:pressed('trails'),filters:{...filters,query:filters.query.toLowerCase()},chosen:chosen||suggested};
  const ratio=Math.max(k,devicePixelRatio);
  presentationBudget(settings,Math.ceil(canvas.clientWidth*ratio),Math.ceil(canvas.clientHeight*ratio));
  skyExporting=true;
  let resized=false;
  try{
    return await encodeViewer(settings,startTime,project,{...hooks,checkpoint,
      frameCamera:()=>({view:'sky',minElevation:query.filters.elevation})},async(output,time)=>{
      if(!resized){resized=true;art.captureResolution(Math.max(k,devicePixelRatio));}
      const frame=await talk('frame',{time,observer,options:query});
      if(flight?.active||project!==scenarioWindow())throw Error('The viewer changed during export.');
      verifyPins?.();
      skyJob={output,settings,factor:k};
      let plotsPending;
      do{
        if(hooks.signal?.aborted)throw new DOMException('Canceled','AbortError');
        if(project!==scenarioWindow()||flight?.active)throw Error('The sky view changed during export.');
        verifyPins?.();
        plotsPending=settings.annotations!==false&&paintReadouts(frame);
        art.render(frame,appearance);
        if(skyJob.paths?.errors)throw Error('A requested sky path is unavailable.');
        if(!plotsPending&&(!skyJob.paths||skyJob.paths.done===skyJob.paths.total))break;
        await new Promise(resolve=>setTimeout(resolve,0));
      }while(true);
      const packed=skyModule.compositeViewer(output,canvas,settings,k,null,settings.annotations);
      if(hooks.onFrame&&settings.annotations)return skyReadouts.snapshot(true,packed);
    });
  }finally{
    skyJob=null;skyExporting=false;if(resized)art.captureResolution(0);art.render(view,appearance);paintReadouts(view);wakeSky();
  }
}

function talk(type, data = {}) {
  return new Promise((resolve, reject) => {
    id += 1;
    queued.set(id, { resolve, reject });
    worker.postMessage({ id, type, ...data }, data.spare || []);
  });
}

worker.onmessage = ({ data }) => {
  const caller = queued.get(data.id);
  if (!caller) return;
  queued.delete(data.id);
  if (data.error) caller.reject(new Error(data.error));
  else if (data.result?.knots) {
    // Apply dictionary additions even if the user changed filters while
    // this request was in flight. The next sample will refer to these IDs.
    caller.resolve(decodeSky(data.result, skyDictionary));
  } else caller.resolve(data.result);
};

worker.onerror = event => {
  const error = new Error(event.message || 'Sky calculations could not start');
  for (const caller of queued.values()) caller.reject(error);
  queued.clear();
};

function write(id, text) {
  if (el(id).textContent !== text) el(id).textContent = text;
}

function tell(text) {
  const message = el('map-message');
  message.hidden = !text;
  if (text) write('map-message', text);
}

function displayLocation() {
  write('place', observer.label);
  el('workspace-location').querySelector('span').textContent = observer.label;
  el('workspace-location').title = 'Observer · ' + observer.label;
  // Keep all orbital and sky calculations on the shared UTC timeline. Only
  // describe a point's civil time when its time zone is actually known.
  localClock = observer.timeZone && new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium', timeStyle: 'medium', timeZone: observer.timeZone,
  });
  el('clock').removeAttribute('title');
  const coordinate = (value, positive, negative) => `${Math.abs(value).toFixed(2)}° ${value < 0 ? negative : positive}`;
  write('chart-coordinates', `${coordinate(observer.latitude, 'N', 'S')}  ·  ${coordinate(observer.longitude, 'E', 'W')}`);
}

function savedValue(key) {
  try { return JSON.parse(localStorage.getItem(key)); }
  catch { return null; }
}

function getSavedObserver() {
  const saved = savedValue(observerKey);
  if (!saved) return null;
  try { return normalizeObserver(saved); }
  catch { return null; }
}

function getObserver() {
  return observer && { ...observer };
}

function setObserver(point, restoring = false) {
  const next = normalizeObserver(point);
  const moved = !observer || ['latitude', 'longitude', 'heightKm'].some(key => next[key] !== observer[key]);
  // Flight and the ground track retain this object between camera changes.
  observer ??= {};
  delete observer.timeZone;
  Object.assign(observer, next);
  if (!restoring && projects?.active) projects.rememberTarget(getObserver());
  if (!film && !restoring && !projects?.active) {
    try {
      if (point === defaultObserver) localStorage.removeItem(observerKey);
      else localStorage.setItem(observerKey, JSON.stringify(next));
    } catch { /* Use the location for this session. */ }
  }
  if (moved) {
    skyPaths?.invalidate();
    select(null);
    view = undefined;
    art.render(view, appearance);
    el('selection').hidden = true;
    write('count', '—');
    tell(null);
  }
  displayLocation();
  if (locationDialog.open) locationDialog.close();
  document.dispatchEvent(new CustomEvent('observerchange', { detail: getObserver() }));
  return getObserver();
}

function resetObserver() {
  return setObserver(defaultObserver);
}

function cleanFilters(value) {
  const next = { ...DEFAULT_FILTERS };
  for (const key of ['query', 'type', 'orbit', 'owner', 'purpose']) {
    if (typeof value?.[key] === 'string') next[key] = value[key].trim().slice(0, 60);
  }
  if (['sunlit', 'shadow'].includes(value?.light)) next.light = value.light;
  next.elevation = Math.min(90, Math.max(0, Number(value?.elevation) || 0));
  return next;
}

function saveDisplay() {
  if (film) return;
  try { localStorage.setItem('orbital-field-view', JSON.stringify({ filters, appearance:validAppearance(appearance),sky:skyDisplay })); }
  catch { /* Keep this view for the current session. */ }
}

function facetLabel(key, value) {
  if (key === 'type') return TYPES[value] ?? value;
  if (key === 'orbit') return ORBITS[value] ?? value;
  if (key === 'owner') return ownerName(value, metadata?.owners ?? {});
  return value === 'unknown' ? 'Unknown' : value;
}

function updateFacetOptions() {
  const form = el('filter-form');
  for (const [field, all] of [['type', 'All types'], ['orbit', 'All orbits'], ['owner', 'All owners'], ['purpose', 'All purposes']]) {
    const select = form.elements[field];
    const choice = filters[field];
    const values = new Set(metadata?.facets?.[field] ?? []);
    if (choice) values.add(choice);
    const options = [...values].map(value => [value, facetLabel(field, value)]).sort((a, b) => {
      if (a[0] === 'unknown') return 1;
      if (b[0] === 'unknown') return -1;
      return a[1].localeCompare(b[1]);
    });
    select.replaceChildren(new Option(all, ''), ...options.map(([value, label]) => new Option(label, value)));
    select.value = choice;
  }
}

function updateFilterControls(syncForm = false) {
  const active = Object.entries(DEFAULT_FILTERS).filter(([key, value]) => filters[key] !== value).length;
  write('filter-label', active ? `Filters · ${active}` : 'Filters');
  el('open-filters').classList.toggle('has-setting', active > 0);
  setPressed('filter', filters.light === 'sunlit');
  write('minimum-elevation', `${filters.elevation}°`);
  if (filters.light === 'sunlit' && active === 1) write('tally-label', 'Sunlit above horizon');
  else write('tally-label', active ? 'Shown above horizon' : 'Above horizon');
  if (syncForm) {
    const form = el('filter-form');
    for (const [key, value] of Object.entries(filters)) form.elements[key].value = value;
  }
}

function setFilters(next, syncForm = false,keepSelection=false) {
  const mask=filters.elevation;
  filters = cleanFilters(next);
  appearance.minElevation=filters.elevation;
  el('sky-mask-elevation').value=filters.elevation;
  if(mask!==filters.elevation)skyPaths?.invalidate();
  updateFilterControls(syncForm);
  if(keepSelection)invalidateSky();
  else select(null);
  saveDisplay();
}

const colorHelp = {
  orbit:'Set colors and size multipliers for each orbit class in Catalog styles.',
  sunlight: 'Gold marks sunlit objects. Blue marks objects in Earth’s shadow.',
  speed: 'Speed in the observer’s Earth-fixed frame, in kilometers per second.',
  rangeRate: 'Change in distance from you. Negative approaches and positive recedes.',
  owner: 'Country or organization listed in CelesTrak SATCAT.',
  purpose: 'GCAT’s primary mission category, or the purpose you filter for.',
  type: 'Payload, rocket body, debris, or unknown as recorded in the catalog.',
};
const sizeHelp = { speed: 'Faster objects are larger.', range: 'Closer objects are larger.', elevation: 'Objects higher in the sky are larger.' };

function updateAppearanceControls() {
  const form = el('appearance-form');
  form.elements.color.value = appearance.color;
  form.elements.size.value = appearance.size;
  write('color-help', colorHelp[appearance.color]);
  write('size-help', sizeHelp[appearance.size] ?? '');
  el('size-help').hidden = !sizeHelp[appearance.size];
  el('open-appearance').classList.toggle('has-setting', appearance.color !== DEFAULT_APPEARANCE.color || appearance.size !== DEFAULT_APPEARANCE.size);
}

function setAppearance(next) {
  skyDisplay.skyAppearance=validAppearance(next);
  appearance = {...skyDisplay,markers,minElevation:filters.elevation,...skyDisplay.skyAppearance};
  updateAppearanceControls();
  art.render(view, appearance);
  updateLegend(view);
  saveDisplay();
}

function swatch(color) {
  return `rgb(${color.join(' ')})`;
}

function updateLegend(frame) {
  const legend = colorLegend(appearance.color, frame?.visible ?? [], metadata?.owners ?? {}, pressed('trails'),skyDisplay.trailSeconds,markers);
  const scope=skyDisplay.fleetFilter?.slice(6);
  const overrides=markers.styles?.size;
  const size = SIZE_LEGENDS[appearance.size];
  const signature = JSON.stringify([legend, size, scope, overrides]);
  if (signature === legendSignature) return;
  legendSignature = signature;
  const items = el('legend-items');
  items.replaceChildren();
  el('legend-title').hidden = !legend.title;
  if (legend.title) write('legend-title', legend.title);
  if (legend.ramp) {
    const ramp = document.createElement('div');
    ramp.className = 'legend-ramp';
    ramp.style.background = `linear-gradient(90deg, ${[legend.ramp.low, legend.ramp.middle, legend.ramp.high].map(swatch).join(', ')})`;
    const marks = document.createElement('div');
    marks.className = 'legend-marks';
    for (const mark of legend.marks) {
      const label = document.createElement('span');
      label.textContent = mark;
      marks.append(label);
    }
    items.append(ramp, marks);
  } else {
    for (const [label, color] of legend.items) {
      const row = document.createElement('span');
      const dot = document.createElement('i');
      const name = document.createElement('span');
      dot.setAttribute('aria-hidden', 'true');
      if (color) dot.style.color = swatch(color);
      else dot.className = 'trail';
      name.className = 'legend-name';
      name.textContent = name.title = label;
      row.append(dot, name);
      items.append(row);
    }
    if (legend.hiddenGroups) {
      const extra = document.createElement('small');
      extra.textContent = `+ ${legend.hiddenGroups} more`;
      items.append(extra);
    }
  }
  if(scope||overrides){
    const extra=document.createElement('small');
    extra.textContent=[scope?'Only '+scope:null,overrides?'Marker overrides active':null].filter(Boolean).join(' · ');
    items.append(extra);
  }
  const sizeKey = el('size-key');
  sizeKey.hidden = !size;
  if (size) write('size-key', `${size.label} size · ${size.low} → ${size.high}`);
}

function describeCatalog() {
  const full = metadata.sources.find(source => source.key === 'full' && source.count);
  const active = metadata.sources.find(source => source.key === 'active' && source.count);
  const push = metadata.sources.find(source => source.key === 'push' && source.count);
  const date = source => source?.publishedAt && compactDate.format(new Date(source.publishedAt)) + (source.cached ? ' (cached)' : '');
  const when = [active && `Active ${date(active)}`, full && `Full sky ${date(full)}`, push && `Push ${date(push)}`].filter(Boolean);
  const names = [active && 'CELESTRAK', full && 'SPACE-TRACK', push && 'PUSH'].filter(Boolean);
  write('feed-label', names.join(' / ') || 'ORBITAL ELEMENTS');
  write('feed-detail', (metadata.cached ? 'Cached · ' : '') + (when.join(' · ') || 'Waiting for catalog'));
  const errors = metadata.sources.map(source => source.error).filter(Boolean);
  document.querySelector('.source').title = [(full?.label||'Space-Track')+'. Dates are UTC.', ...errors].join(' ');
  if (errors.length && !staticSite) el('feed-detail').textContent += ' · Cached';
  if (metadata.rejectedPushes) el('feed-detail').textContent += ' · Skipped pushes ' + metadata.rejectedPushes;
}

async function loadCatalog() {
  if (!refresh) {
    refresh = talk('catalog',{versioned:versionedCatalog,first:!metadata && !film}).then(async result => {
      if (result.unchanged) return;
      invalidateSky();
      skyDictionary.length = 0;
      canvas.dataset.propagator = result.propagator;
      metadata = result;
      describeCatalog();
      updateFacetOptions();
      if (result.total||scenarioWindow()?.workspace) tell(null);
      else tell('Waiting for orbital elements from the data providers.');
      skyGroups.source();flight?.liveGroups?.source();
      flight?.refreshCatalog();
      if(skyEditor){
        skyEditor.catalogUpdated();
        if(skyDisplay.fleets?.some(g=>g.match))skyGroups.sync(skyDisplay,'sky',true);
        else skyPins.refresh();
      }
      if (flight?.satelliteId) {
        await talk('ride-elements', { satelliteId: flight.satelliteId }).then(record => flight.updateRecord(record)).catch(() => {});
      }
      if(chosen)void refreshSkySelection();
    }).finally(() => { refresh = null; });
  }
  await refresh;
}

function pressed(id) {
  return el(id).getAttribute('aria-pressed') === 'true';
}

function setPressed(id, value) {
  el(id).setAttribute('aria-pressed', String(value));
}

function mode(name, state) {
  write('mode', name);
  el('mode').dataset.state = state;
}

function updateView(result) {
  view = result;
  satellitePanel.sky(result.time);
  suggested = chosen ? undefined : result.featured?.id;
  art.render(result, appearance);
  paintReadouts(result);
  if(skyReadouts?.waiting())skyReadouts.present();
  const landmarks = result.bodies.map(body => {
    const elevation = `${Math.abs(body.elevation).toFixed(1)}° ${body.elevation < 0 ? 'below the horizon' : 'elevation'}`;
    return `${body.name} at ${body.azimuth.toFixed(1)}° azimuth and ${elevation}.`;
  }).join(' ');
  const description = `Sky map with the horizon at the edge, north at top, and east at right. ${landmarks}`;
  if (canvas.getAttribute('aria-label') !== description) canvas.setAttribute('aria-label', description);
  updateLegend(result);
  const time = new Date(result.time);
  write('clock', `${prettyTime.format(time).replace(',', '')} UTC`);
  if (localClock) el('clock').title = `${localClock.format(time)} · ${observer.timeZone}`;
  el('clock').dateTime = time.toISOString();
  const filtered = isFiltered(filters)||!!markers.mask;
  write('count', result.total ? wholeNumber.format(result.visible.length) : '—');
  const tally = filtered ? `${wholeNumber.format(result.points.length)} above horizon` : `${wholeNumber.format(result.total)} objects in catalog`;
  write('total', result.total ? tally : 'Waiting for elements');
  if (el('filters-dialog').open) write('filters-result', `${wholeNumber.format(result.visible.length)} of ${wholeNumber.format(result.points.length)} above the horizon`);
  if (result.total) tell(filtered && !result.visible.length ? markers.mask?'No markers visible. Check sky filters and group visibility.':'No objects match these filters above the horizon.' : null);
  const point = result.featured;
  el('selection').hidden = !point;
  skyActions(result.time);
  const spec = projectRecord(point?.id ?? chosen)?.[16];
  const departing = spec?.insertion > result.time;
  const source = spec && (departing ? (spec.illustrative ? 'Illustrative departure' : 'Recorded ascent') : 'Project · ' + spec.kind);
  const details = el('selected-attributes');
  details.hidden = true;
  if (point) {
    write('selected-id', source || `NORAD ${point.id}${point.old ? ' · OLDER ELEMENTS' : ''}`);
    write('selected-name', point.name);
    write('selected-position', `${point.elevation.toFixed(1)}° EL · ${distance.format(point.range)} KM`);
    if (!(departing && spec.illustrative) && (chosen || filtered || appearance.color !== 'sunlight' || appearance.size !== 'standard')) {
      const about = [facetLabel('owner', point.owner), point.purposes.join(' / ') || 'Unknown purpose', point.orbit];
      const radial = `${point.rangeRate >= 0 ? '+' : '−'}${Math.abs(point.rangeRate).toFixed(2)}`;
      write('selected-attributes', `${about.join(' · ')}\n${point.speed.toFixed(2)} km/s relative · ${radial} km/s range rate`);
      details.hidden = false;
    }
  } else if (chosen && result.total) {
    el('selection').hidden = false;
    write('selected-id', source || `NORAD ${chosen}`);
    write('selected-name', skyRecord?.[1] || projectRecord(chosen)?.[1] || 'Outside the current view');
    write('selected-position', result.points.some(item => item.id === chosen)
      ? 'Hidden by sky filters' : spec ? 'Outside the current view' : 'Below the horizon');
  }
}

async function calculate(time, chooseAutomatically = false) {
  const revision = sampleRevision;
  const options = { ...skyTiming(),trails: pressed('trails'), filters: { ...filters, query: filters.query.toLowerCase() }, chosen: chosen || suggested };
  let result = await talk('frame', { time, observer, options });
  if (revision !== sampleRevision) return;
  if (chooseAutomatically && !chosen && suggested && (!result.featured || result.featured.elevation < 5)) {
    suggested = undefined;
    result = await talk('frame', { time, observer, options: { ...options, chosen: undefined } });
    if (revision !== sampleRevision) return;
  }
  updateView(result);
  return { total: result.total, above: result.points.length, featured: result.featured?.name, time };
}

function timeNow(real = performance.now()) {
  if (!lap) return Date.now();
  const time = Math.min(lap.limit, lap.start + (real - lap.real) * lap.rate);
  const project = scenarioWindow();
  if (!project || (time < project.end && (time > project.start || lap.rate>=0))) return time;
  const boundary=lap.rate<0?project.start:project.end;
  if (lap.rate && !lap.stopping) {
    const current = lap;
    current.stopping = true;
    queueMicrotask(() => { if (lap === current) setPlaybackRate(0, boundary); });
  }
  return boundary;
}

// Keep Earth, camera, selected object and background catalog on one clock.
// Re-anchor before extending the limit so a stall never causes a catch-up jump.
function limitPlayback(limit = Infinity) {
  if (!lap) return;
  const real = performance.now();
  lap.start = timeNow(real);
  lap.real = real;
  lap.limit = limit;
}

// The chart draws at 10 or 25 Hz. Sleep between draws and stop completely
// when the orbital scene or another tab covers it.
function wakeSky() {
  clearTimeout(skyTimer);
  if (!skyReady || document.hidden || flight?.inOrbit || skyFrameId) return;
  skyFrameId = requestAnimationFrame(tick);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(skyTimer);
    cancelAnimationFrame(skyFrameId);
    skyFrameId = 0;
  } else wakeSky();
});

function tick(at) {
  skyFrameId = 0;
  if (skyExporting || document.hidden || flight?.inOrbit) return;
  if (refresh || !metadata || flight?.hidesGround) {
    skyTimer = setTimeout(wakeSky, 80);
    return;
  }
  const stopped=lap?.rate===0;
  const period = stopped ? 500 : lap ? 40 : 100;
  const time = timeNow();
  // A paused event needs its exact epoch, even on the first paint after a
  // location change. During reverse playback prefetch in descending order.
  const direction=lap?.rate<0?-1:1;
  const step = lap ? 4000*direction : 1000;
  const start = stopped?time:Math.floor(time / step) * step;
  if (samples.length && (direction*(start-samples[0].time)<0 ||
      direction*(start-samples.at(-1).time-step)>0)) invalidateSky();
  while (samples.length > 1 && direction*(start-samples[1].time)>=0) {
    spareBuffers = samples.shift().buffers;
    interpolate = null;
  }
  // Look one interval ahead. The worker can be busy while we keep drawing
  // from the last two valid samples, including during 24× playback.
  if (!pending && (!samples.length || !stopped&&direction*(start+2*step-samples.at(-1).time)>0)) {
    const revision = sampleRevision;
    const when = samples.length ? samples.at(-1).time + step : start;
    const options = { ...skyTiming(),trails: pressed('trails'), filters: { ...filters, query: filters.query.toLowerCase() }, chosen: chosen || suggested,
      margin: lap ? 1.5 : 0.5, automatic: !chosen };
    pending = true;
    const spare = spareBuffers;
    spareBuffers = undefined;
    talk('frame', { time: when, observer, options, packed: true, spare }).then(result => {
      if (sampleRevision !== revision) return;
      samples.push(result);
      if (samples.length <= 2) {
        interpolate = null;
        previousFrame = -Infinity;
        wakeSky();
      }
    }).catch(error => {
      if(revision===sampleRevision){
        if(skyReadouts?.waiting())skyReadouts.present(error);
        tell(error.message);
      }
    }).finally(() => {
      pending = false;
      if (revision !== sampleRevision) wakeSky();
    });
  }
  if (samples.length && at - previousFrame >= period - 0.5) {
    previousFrame = at - previousFrame >= 2 * period ? at : previousFrame + period;
    interpolate ??= skyInterval(samples[0], samples[1] ?? samples[0], { ...filters,markerMask:markers.mask,query: filters.query.toLowerCase() }, chosen);
    updateView(interpolate(time));
  }
  const wait = samples.length ? previousFrame + period - performance.now() - 8 : period;
  if (wait > 1) skyTimer = setTimeout(wakeSky, wait);
  else wakeSky();
}

function projectRecord(id) {
  return id && scenarioWindow()?.records.find(row => row[0] === id);
}
function skyActions(time) {
  el('sky-analysis').hidden = film || !chosen;
  el('sky-dismiss').hidden = film || !chosen;
  const row = projectRecord(chosen);
  const bounds = row?.[16] && trajectoryBounds(row);
  el('fly-alongside').hidden = film || !chosen || !!bounds &&
    (time < bounds.start || time > bounds.end || row[16].illustrative && time < bounds.analysisStart);
}

let skyRequest=0;
async function refreshSkySelection(){
  const satelliteId=chosen,request=++skyRequest;
  const record=await talk('ride-elements',{satelliteId}).catch(()=>null);
  if(chosen!==satelliteId||request!==skyRequest)return;
  skyRecord=record??projectRecord(satelliteId)??null;
  satellitePanel.select('sky',film?null:skyRecord);
  selectionChanged();
}
function select(point) {
  chosen = point?.id;
  skyRecord = null;
  if(chosen)void refreshSkySelection();
  else {
    satellitePanel.select('sky',null);
    selectionChanged();
  }
  suggested = undefined;
  invalidateSky();
  skyActions(timeNow());
  el('fly-error').hidden = true;
}

function showFlightError(message) {
  const reported = /webgl|graphics context/i.test(message) ? 'This browser needs WebGL 2 for the 3D viewer.' : message;
  if (el('selection').hidden) { tell(reported); return; }
  write('fly-error', reported);
  el('fly-error').hidden = false;
}

const shortcuts = document.querySelectorAll('[data-flight]');
const shortcutNote = el('shortcut-note').textContent;
const earthButton = el('open-earth');
// Warm only the module graph on deliberate sky-view intent. WebGL and
// high-resolution assets remain lazy until the user actually launches.
function hintFlight(){
  if(flightLoading||navigator.connection?.saveData||/2g/.test(navigator.connection?.effectiveType))return;
  void import('/flight.mjs').catch(()=>{});
}
for(const button of [earthButton,el('open-world'),el('fly-alongside'),...shortcuts]){
  button.addEventListener('pointerenter',hintFlight,{once:true});
  button.addEventListener('focus',hintFlight,{once:true});
}
function loadFlight(deferEarth=false) {
  flightLoading ??= import('/flight.mjs').then(module => module.createFlight({
    deferEarth,
    timeNow, openLocation, enterSky: id => select(id ? { id } : null), playbackRate, isLive, scenarioWindow, selectionChanged, setPlaybackRate, limitPlayback, wakeSky, onError: showFlightError,satellitePanel,
    loadObjects: options => talk('orbit-frame', options), showTrails: () => pressed('trails'),
    loadRecord: satelliteId => talk('ride-elements', { satelliteId }),loadPins,queryGroups,groupFacets,catalogUpdates,
    loadStatus:async satelliteId=>(await talk('satellite-info',{satelliteId}))?.status,
    findObjects: (filters,live=false) => talk('catalog-page', { filters,live }),
    zoomChart: value => { art.setFlightZoom(value); art.render(view, appearance); },
  })).catch(error => { flightLoading = null; throw error; });
  return flightLoading;
}

// Explicit browser opt-in for local presentation automation. This bridge has
// no file-system or network access. Studio writes still use project commands.
if(new URLSearchParams(location.search).has('graphicsApi'))window.orbitalGraphics=Object.freeze({
  earthMemory:()=>({...earthMemoryPreference(),active:document.querySelector('canvas[data-earth-memory]')?.dataset.earthMemory??null}),
  saveEarthMemory:mode=>saveEarthMemory(mode),
  status:()=>flight?.active?{time:timeNow(),camera:flight.camera,display:flight.graphics,layers:flight.graphicsLayers}:{time:timeNow(),camera:{view:'sky',minElevation:filters.elevation},appearance:validAppearance(appearance),display:structuredClone(skyDisplay)},
  savedMovies,saveMovie,removeMovie,
  fitSelected(){
    if(!flight?.active||!flight.fitSelected())throw Error('Select an active spacecraft on the globe or map before fitting its trajectory.');
    return flight.camera;
  },
  displayPresets:displayLibraryApi,graphicsThemes,estimatePathWork,editVertices,rotateGuide,surfaceVertex,surfaceCoordinates,measureSurface,surveyCSV,rangeCSV,
  async livePins(action='status'){
    if(flight?.active&&scenarioWindow())throw Error('Open a Live view to inspect catalog pins.');
    if(!flight?.active)await ensureSkyGraphics();
    const pins=flight?.active?flight.livePins:skyPins;
    if(action==='ready'){
      await (flight?.active?flight.liveGroups:skyGroups).ready();
      await pins.ready();
    }
    else if(action==='retry')await pins.refresh();
    else if(action==='cancel')pins.cancel();
    else if(action!=='status')throw Error('Choose status, ready, cancel or retry.');
    return pins.status();
  },
  async captureMarkerTheme(name,options){
    const {buildGraph}=await import('./lab-engine.mjs');
    const project=scenarioWindow();
    if(!project)throw Error('Open an analysis scenario first.');
    return graphicsThemes.create(project,name,options,buildGraph(project));
  },
  async inspectGeometry(index,options){
    if(!flight?.active){
      if(options?.view!==undefined||options?.comparison!==undefined)throw Error('Open Studio to inspect a saved view or comparison.');
      await ensureSkyGraphics();
      return skyGuides(index,options?.time??view?.time??timeNow());
    }
    if(options?.comparison!==undefined){
      if(options.view!==undefined)throw Error('Choose a saved window or a comparison.');
      const api=(await import('./studio-scene.mjs')).activeComparisons();
      if(!api)throw Error('Open a Studio comparison first.');
      return api.inspectGeometry(options.comparison,index,options.time,options);
    }
    return flight.inspectGeometry(index,options);
  },
  async catalogIds(filters={}){
    return talk('catalog-page',{live:true,filters:{...catalogFilter(filters),idsOnly:true}});
  },
  async liveGroups(action='status',match={}){
    if(flight?.active&&scenarioWindow())throw Error('Open a Live viewer to inspect catalog groups.');
    if(!flight?.active)await ensureSkyGraphics();
    const groups=flight?.active?flight.liveGroups:skyGroups;
    if(action==='preview')return groups.preview(match);
    if(action==='ready')await groups.ready();
    else if(action==='refresh'){
      if(catalogUpdates.busy)throw Error('Wait for the export to finish.');
      await groups.refresh();
    }else if(action!=='status')throw Error('Choose status, preview, ready or refresh.');
    return structuredClone({...groups.status(),deferred:catalogUpdates.deferred});
  },
  async markerConflicts({view,comparison}={}){
    if(comparison!==undefined){
      if(view!==undefined)throw Error('Choose a saved window or a comparison.');
      const api=(await import('./studio-scene.mjs')).activeComparisons();
      if(!api)throw Error('Open a Studio comparison first.');
      return api.markerConflicts(comparison);
    }
    if(!flight?.active)throw Error('Open a Studio scenario to review marker conflicts.');
    return flight.markerConflicts(view);
  },
  async inspectMarker(id,options){
    if(!flight?.active){
      if(options?.view!==undefined||options?.time!==undefined||options?.comparison!==undefined)throw Error('Sky marker inspection uses the displayed frame. Omit view, comparison and time.');
      const key=String(id).replace(/^norad:/,'');
      if(!noradKey('norad:'+key))throw Error('Choose a NORAD ID for a Live marker.');
      const row=await talk('live-elements',{satelliteId:key});
      const point=view?.points.find(p=>p.id===key);
      const info=explainCatalogMarker(skyDisplay,key,row?.[14]??point?.orbit);
      const drawn=!!point&&view.visible.includes(point);
      const rgb=point&&skyMarkerColor(point,appearance);
      if(appearance.color!=='orbit'&&!info.sources.color.includes(':')){
        info.sources.color=appearance.color;
        info.style.color=null;
      }
      return {...info,projection:'sky',inCatalog:!!row,name:row?.[1]??null,drawn,time:view?.time,
        appearance:validAppearance(appearance),featured:drawn&&point===view.featured,
        rendered:drawn?{color:'#'+rgb.map(x=>Math.round(x).toString(16).padStart(2,'0')).join(''),
          diameter:2*skyMarkerRadius(point,appearance,art.scale()),x:point.x,y:point.y}:null};
    }
    if(options?.comparison!==undefined){
      if(options.view!==undefined)throw Error('Choose a saved window or a comparison.');
      const api=(await import('./studio-scene.mjs')).activeComparisons();
      if(!api)throw Error('Open a Studio comparison first.');
      return api.inspectMarker(options.comparison,id,options.time);
    }
    return flight.inspectMarker(id,options);
  },
  async applyDisplayPreset(preset,{comparison,...options}={}){
    if(comparison!==undefined){
      const api=(await import('./studio-scene.mjs')).activeComparisons();
      if(!api||!scenarioWindow())throw Error('Open a Studio comparison first.');
      return api.applyPreset(comparison,preset,options);
    }
    if(flight?.active)return flight.applyPreset(preset,options);
    await ensureSkyGraphics();
    const {display}=applyDisplayPreset(preset,{display:skyDisplay},options,{projection:'sky',liveGeometry:true,layerKeys:[]});
    styleSky(display);skyEditor.load(display);
  },
  plotCSV,
  async readouts({comparison,waitForRender=false,diagnostics=false,samples=false,signal}={}){
    if(typeof samples!=='boolean')throw TypeError('Choose true or false for plot samples.');
    if(typeof diagnostics!=='boolean')throw TypeError('Choose true or false for diagnostics.');
    if(typeof waitForRender!=='boolean')throw TypeError('Choose true or false for waitForRender.');
    signal?.throwIfAborted();
    if(comparison===undefined){
      if(flight?.active)return flight.readouts(diagnostics,waitForRender,signal,samples);
      await ensureSkyGraphics();
      const read=()=>skyReadouts.snapshot(diagnostics,null,samples);
      if(!waitForRender)return read();
      const project=scenarioWindow();
      wakeSky();
      return skyReadouts.wait(diagnostics,signal,()=>skyReady&&!skyExporting&&!flight?.active&&scenarioWindow()===project,read);
    }
    const api=(await import('./studio-scene.mjs')).activeComparisons();
    if(!api||!scenarioWindow())throw Error('Open a Studio comparison first.');
    return api.readouts(comparison,{waitForRender,diagnostics,signal,samples});
  },
  async pathEvents({comparison,waitForRender=false,signal,...query}={}){
    if(typeof waitForRender!=='boolean')throw TypeError('Choose true or false for waitForRender.');
    signal?.throwIfAborted();
    if(!flight?.active&&comparison===undefined){
      await ensureSkyGraphics();
      const read=()=>pathEventSnapshot(skyPaths,query);
      if(!waitForRender)return read();
      const project=scenarioWindow();
      wakeSky();
      return skyReadouts.wait(false,signal,()=>skyReady&&!skyExporting&&!flight?.active&&scenarioWindow()===project,read);
    }
    if(!flight?.active)throw Error('Open the Earth viewer first.');
    if(comparison===undefined)return flight.pathEvents(query,waitForRender,signal);
    const api=(await import('./studio-scene.mjs')).activeComparisons();
    if(!api||!scenarioWindow())throw Error('Open a Studio comparison first.');
    return api.pathEvents(comparison,query,{waitForRender,signal});
  },
  async pathRendering({comparison,action='status'}={}){
    if(!['status','cancel','resume'].includes(action))throw Error('Choose status, cancel or resume.');
    if(!flight?.active&&comparison===undefined){
      await ensureSkyGraphics();return skyPathAction(action);
    }
    if(!flight?.active)throw Error('Open the Earth viewer first.');
    if(comparison===undefined)return flight.pathRendering(action);
    const api=(await import('./studio-scene.mjs')).activeComparisons();
    if(!api||!scenarioWindow())throw Error('Open a Studio comparison first.');
    return api.pathRendering(comparison,action);
  },
  async comparisons(){
    if(!flight?.active||!scenarioWindow())return [];
    return (await import('./studio-scene.mjs')).activeComparisons()?.describe()??[];
  },
  async openComparison(options){
    if(!flight?.active||!scenarioWindow())throw Error('Open an analysis scenario in the Earth viewer first.');
    const api=(await import('./studio-scene.mjs')).activeComparisons();
    if(!api)throw Error('Open Studio first.');
    return api.open(options);
  },
  async openSkyComparison(observer,fps=8){
    if(typeof observer!=='string'||!observer.startsWith('point:')||!Number.isFinite(fps)||fps<=0)throw Error('Provide a point ID and a positive refresh ceiling.');
    return window.orbitalGraphics.openComparison({source:'sky',observer,fps});
  },
  async closeComparison(index){
    if(!flight?.active||!scenarioWindow())throw Error('Open a Studio comparison first.');
    const api=(await import('./studio-scene.mjs')).activeComparisons();
    if(!api)throw Error('No open comparisons.');
    return api.remove(index);
  },
  async styleComparison(index,patch){
    if(!flight?.active||!scenarioWindow())throw Error('Open a Studio comparison first.');
    const api=(await import('./studio-scene.mjs')).activeComparisons();
    if(!api)throw Error('No open comparisons.');
    return api.style(index,patch);
  },
  async captureComparison(index,options={},hooks={}){
    if(!flight?.active||!scenarioWindow())throw Error('Open a Studio comparison first.');
    const api=(await import('./studio-scene.mjs')).activeComparisons();
    if(!api)throw Error('No open comparisons.');
    return api.capture(index,options,hooks);
  },
  async styleSky(patch){
    await ensureSkyGraphics();
    const {minElevation=filters.elevation,color,size,...graphics}=patch;
    const modes={...(graphics.skyAppearance===undefined?skyDisplay.skyAppearance:graphics.skyAppearance)};
    if(color!==undefined)modes.color=color;
    if(size!==undefined)modes.size=size;
    const d=displaySettings({...skyDisplay,...graphics,skyAppearance:modes},true,'sky');
    if(!Number.isFinite(minElevation)||minElevation<0||minElevation>90)throw Error('Choose a sky mask from 0 to 90 degrees.');
    if(skyExporting)throw Error('Finish or cancel the sky export first.');
    if(minElevation!==filters.elevation)setFilters({...filters,elevation:minElevation},true,true);
    styleSky(d);skyEditor.load(d);
  },
  styleLive(patch){if(!flight?.active)throw Error('Open the viewer first.');flight.styleLive(patch);},
  capture(options={},hooks={}){
    if(!flight?.active)return captureSky(captureRequest(skyDisplay,options),hooks);
    return flight.exportPresentation(captureRequest(flight.graphics,options),hooks);
  }
});
async function openEarth(flat = false, analyze = false, studioEntry = false) {
  if (film || flight?.active || earthButton.disabled || el('fly-alongside').disabled) return;
  for (const dialog of [filterDialog, appearanceDialog]) if (dialog.open) dialog.close();
  earthButton.disabled = el('open-world').disabled = true;
  const label = earthButton.querySelector('span');
  label.textContent = 'Loading…';
  try {
    flight = await loadFlight(studioEntry);
    flight.launchEarth(observer, flat ? el('open-world') : earthButton, flat, chosen, analyze,studioEntry);
    if(!skyPaths?.canceled)skyPaths?.clear();
  } catch (error) {
    showFlightError(error.message);
  } finally {
    earthButton.disabled = el('open-world').disabled = false;
    label.textContent = '3D Earth';
  }
}
earthButton.addEventListener('click', () => openEarth());
el('open-world').addEventListener('click', () => openEarth(true));
el('sky-analysis').addEventListener('click', () => openEarth(false, true));
el('sky-dismiss').addEventListener('click', () => {
  select(null);
  el('browse-objects').focus({ preventScroll: true });
});

let liveLink,liveSelection,liveSettings,linkRefresh,linkRequest=0,initialLink;
function closeLiveLink() {
  linkRequest++;
  const host=el('live-link');
  if(!liveLink&&host.hidden)return;
  liveLink?.destroy();liveLink=null;liveSelection=null;
  flight?.setFootprint(null);
  host.hidden=true;
  el('globe-link').setAttribute('aria-expanded','false');
}
async function showLiveLink(center=false) {
  const request=++linkRequest;
  try {
    const {mountLink}=await import('./link-panel.mjs');
    if(request!==linkRequest||!flight?.active||flight.riding||!flight.record||document.body.classList.contains('studio-open'))return;
    if(!el('analysis-panel').hidden)el('analysis-close').click();
    if(!el('coverage-dismiss').hidden)el('coverage-dismiss').click();
    const opening=!liveLink;
    liveLink?.destroy();liveLink=null;
    const host=el('live-link');
    host.hidden=false;
    liveSelection=flight.record;
    if(center)flight.inspectRecord(liveSelection);
    liveLink=mountLink(host,{flight,record:liveSelection,point:getObserver(),timeNow,
      settings:{mask:elevation(),...liveSettings,...(opening?{enabled:true}:{})},save:settings=>{liveSettings=settings;},
      close:closeLiveLink,changeReceiver:()=>openLocation('target'),seek:t=>setPlaybackRate(0,t)});
    el('globe-link').setAttribute('aria-expanded','true');
  } catch(err) {closeLiveLink();showFlightError(err.message);}
}
for(const id of ['globe-link','analysis-link'])el(id).addEventListener('click',()=>liveLink?closeLiveLink():showLiveLink(true));
for(const id of ['globe-analyze','analysis-toggle','globe-sites','orbit-back','view-sky','studio-open'])el(id).addEventListener('click',closeLiveLink);
document.addEventListener('observerchange',()=>{if(liveLink)void showLiveLink();});
document.addEventListener('keydown',event=>{
  if(liveLink&&event.key==='Escape'&&!document.querySelector('dialog[open],:popover-open,.picking')) {
    event.preventDefault();event.stopPropagation();closeLiveLink();
  }
},true);

async function flyAlongside(shortcutId, title) {
  const satelliteId = shortcutId ?? chosen;
  const shortcut = shortcutId != null;
  if (!satelliteId || film || flight?.active || el('fly-alongside').disabled || earthButton.disabled) return;
  const dialog = el('objects-dialog');
  let cancelled = false;
  const cancel = () => { cancelled = true; };
  const stillSelected = () => shortcut ? !cancelled && dialog.open : satelliteId === chosen;
  if (shortcut) {
    dialog.addEventListener('close', cancel);
    write('shortcut-note', 'Preparing flight to ' + (title || 'NORAD ' + satelliteId) + '…');
  }
  for (const item of shortcuts) item.disabled = true;
  const button = el('fly-alongside');
  button.disabled = true;
  el('fly-error').hidden = true;
  write('fly-label', 'Preparing flight…');
  try {
    const recordPromise = talk('ride-elements', { satelliteId });
    const [viewer, record] = await Promise.all([loadFlight(), recordPromise]);
    if (!stillSelected()) return;
    if (!record) throw new Error('Orbital elements are unavailable for this satellite.');
    flight = viewer;
    const marker = () => {
      const point = view?.visible.find(point => point.id === satelliteId);
      return point ? art.screenPoint(point) : null;
    };
    await viewer.launch(record, observer, marker, shortcut ? el('browse-objects') : button, stillSelected);
    if (shortcut && viewer.active) dialog.close();
  } catch (error) {
    if (shortcut && stillSelected()) write('shortcut-note', error.message);
    else if (!shortcut && stillSelected()) showFlightError(error.message);
  } finally {
    dialog.removeEventListener('close', cancel);
    for (const item of shortcuts) item.disabled = false;
    write('fly-label', 'Fly alongside');
    button.disabled = false;
  }
}

function populateResults() {
  const query = el('find-object').value.trim().toLowerCase();
  const results = (view?.visible ?? []).filter(point => matchesQuery(point, query))
    .sort((a, b) => b.elevation - a.elevation).slice(0, 80);
  const list = el('object-list');
  list.replaceChildren();
  if (!results.length) {
    const row = document.createElement('li');
    row.textContent = 'No matching objects above the horizon.';
    list.append(row);
  }
  for (const point of results) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const details = document.createElement('small');
    button.type = 'button';
    button.textContent = `${point.name}  `;
    details.textContent = `#${point.id} · ${point.elevation.toFixed(1)}°`;
    button.append(details);
    button.addEventListener('click', () => { select(point); el('objects-dialog').close(); });
    row.append(button);
    list.append(row);
  }
}

const locationDialog = el('location-dialog');
const locationForm = el('location-form');
const filterDialog = el('filters-dialog');
const appearanceDialog = el('appearance-dialog');

function openViewDialog(dialog) {
  for (const other of [filterDialog, appearanceDialog]) {
    if (other.open) other.close();
  }
  if (matchMedia('(min-width: 1000px)').matches) dialog.show();
  else dialog.showModal();
}

el('open-filters').addEventListener('click', () => {
  updateFilterControls(true);
  if (view) write('filters-result', `${wholeNumber.format(view.visible.length)} of ${wholeNumber.format(view.points.length)} above the horizon`);
  openViewDialog(filterDialog);
});
el('filter-form').addEventListener('input', event => {
  const slider=event.target.id==='elevation-filter';
  if(slider)event.target.value=Math.round(event.target.valueAsNumber*2)/2;
  setFilters(Object.fromEntries(new FormData(event.currentTarget)),false,slider);
});
el('filter-form').addEventListener('submit', event => { event.preventDefault(); filterDialog.close(); });
el('reset-filters').addEventListener('click', () => setFilters(DEFAULT_FILTERS, true));

el('open-appearance').addEventListener('click', () => {
  el('sky-mask-elevation').value=filters.elevation;
  skyEditor?.refreshSelection?.(skyDisplay);
  updateAppearanceControls();
  openViewDialog(appearanceDialog);
  void ensureSkyGraphics();
});
el('sky-mask-elevation').addEventListener('change',event=>{
  if(event.target.validity.valid)setFilters({...filters,elevation:event.target.valueAsNumber},true,true);
});
el('appearance-form').addEventListener('change',event=>{
  if(event.target.matches('select[name=color],select[name=size]'))setAppearance(Object.fromEntries(new FormData(event.currentTarget)));
});
el('appearance-form').addEventListener('submit', event => { event.preventDefault(); appearanceDialog.close(); });
el('reset-appearance').addEventListener('click', () => {
  styleSky(displaySettings({...skyDefaults,blocks:skyDisplay.blocks}));skyEditor?.load(skyDisplay);setAppearance(DEFAULT_APPEARANCE);
});
if(skyDisplay.blocks.length||skyDisplay.geometry?.length||skyDisplay.paths?.length||skyDisplay.fleets?.some(g=>g.match))void ensureSkyGraphics();

let locationIntent;
function fillLocation(point) {
  for (const key of ['label', 'latitude', 'longitude']) locationForm.elements[key].value = point[key];
  locationRequest++;
  write('location-error', '');
}
function openLocation(intent = 'observer', point = observer) {
  locationIntent = intent;
  const sky = intent === 'sky', target = intent === 'target';
  write('location-title', sky ? 'View the sky' : target ? 'Access target' : 'Observer location');
  write('location-context', sky ? 'SKY MAP' : target ? 'ORBIT ANALYSIS' : 'OBSERVER');
  write('apply-location', sky ? 'Open sky map →' : target ? 'Use target' : 'Apply');
  write('pick-location', flight?.flat ? 'Pick on map' : 'Pick on globe');
  el('geolocate').hidden = DISCONNECTED || !navigator.geolocation || !window.isSecureContext;
  locationDialog.querySelector('.location-note').textContent = projects?.active
    ? 'Changes apply to this scenario. Save the scenario to keep them.'
    : 'This browser remembers your observer for the sky map and access calculations.';
  fillLocation(point);
  locationDialog.showModal();
  el('apply-location').focus({ preventScroll: true });
}
el('location').addEventListener('click', () => openLocation());
el('workspace-location').addEventListener('click', () => openLocation());
el('use-home').addEventListener('click', () => fillLocation(defaultObserver));
el('pick-location').addEventListener('click', async () => {
  const draft = readLocation();
  locationDialog.close();
  if (!flight?.active) {
    locationIntent = 'sky';
    await openEarth();
  }
  if (!flight?.active) { openLocation(locationIntent, draft); return; }
  flight.pickLocation(point => openLocation(locationIntent, point ? {
    label: 'Selected point', latitude: point.latitude.toFixed(5), longitude: point.longitude.toFixed(5),
  } : draft));
});
el('cancel-location').addEventListener('click', () => locationDialog.close());
locationForm.addEventListener('submit', event => {
  event.preventDefault();
  try {
    const point = readLocation();
    if (['label','latitude','longitude'].every(key => point[key] === defaultObserver[key])) resetObserver();
    else setObserver(point);
    if (locationIntent === 'sky') flight?.showSky();
  } catch (error) { write('location-error', error.message); }
});
let deviceLocation, locationRequest = 0;

function readLocation() {
  const fields = locationForm.elements;
  const latitude = fields.latitude.valueAsNumber;
  const longitude = fields.longitude.valueAsNumber;
  // Renaming a point keeps its known altitude and time zone. New coordinates
  // have neither until supplied by the device or a configured site.
  const source = [deviceLocation, observer, defaultObserver].find(point =>
    point && point.latitude === latitude && point.longitude === longitude);
  return { label: fields.label.value, latitude, longitude, heightKm: source?.heightKm, timeZone: source?.timeZone };
}

locationDialog.addEventListener('close', () => {
  locationRequest++;
  deviceLocation = undefined;
});
locationForm.addEventListener('input', event => {
  if (event.target.name !== 'label') locationRequest++;
  write('location-error', '');
});
el('geolocate').addEventListener('click', () => {
  if (DISCONNECTED || !navigator.geolocation) { write('location-error', 'Location access is unavailable in this browser.'); return; }
  const request = ++locationRequest;
  const current = () => locationDialog.open && request === locationRequest;
  write('location-error', 'Waiting for the device location…');
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (!current()) return;
    const fields = locationForm.elements;
    fields.latitude.value = coords.latitude.toFixed(5);
    fields.longitude.value = coords.longitude.toFixed(5);
    if (!fields.label.value.trim() || fields.label.value === observer?.label) fields.label.value = 'My location';
    deviceLocation = {
      latitude: fields.latitude.valueAsNumber, longitude: fields.longitude.valueAsNumber,
      heightKm: Number.isFinite(coords.altitude) ? coords.altitude / 1000 : 0,
      timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    write('location-error', 'Location found. Check the coordinates before continuing.');
  }, error => {
    if (current()) write('location-error', error.message);
  }, { enableHighAccuracy: true, timeout: 14000 });
});

el('browse-objects').addEventListener('click', () => {
  write('shortcut-note', shortcutNote);
  populateResults();
  el('objects-dialog').showModal();
});
for (const item of shortcuts) item.addEventListener('click', () => flyAlongside(item.dataset.flight,item.textContent));
el('find-object').addEventListener('input', populateResults);
el('close-objects').addEventListener('click', () => el('objects-dialog').close());
canvas.addEventListener('click',event=>{
  if(skyExporting)return;
  const x=event.offsetX,y=event.offsetY,point=art.hit(view,x,y);
  if((!point||event.shiftKey)&&skyPaths?.events.size&&skyModule.inspectPathEvent(
    canvas,skyPaths,{x,y},scenarioWindow(),t=>setPlaybackRate(0,t)))return;
  select(point);
});
canvas.addEventListener('pointermove',event=>{
  const x=event.offsetX,y=event.offsetY;
  let hit=art.hit(view,x,y);
  if(!hit&&skyPaths)for(const p of skyPaths.events.values()){
    if(Math.hypot(x-p.x,y-p.y)<=Math.max(10,p.radius)){hit=true;break;}
  }
  canvas.style.cursor=hit?'crosshair':'default';
});
document.addEventListener('keydown', event => {
  if(!flight?.active&&skyReady&&!event.repeat&&!event.altKey&&!event.shiftKey&&
    !document.body.classList.contains('studio-open')&&!document.querySelector('dialog[open], :popover-open')&&
    !event.target.closest?.('input,select,textarea,[contenteditable]')&&
    ((event.ctrlKey||event.metaKey)?event.key.toLowerCase()==='k':event.key==='/')){
    event.preventDefault();
    el('browse-objects').click();el('find-object').focus();return;
  }
  if (event.key !== 'Escape' || flight?.active || el('mission').open) return;
  const tool = [filterDialog, appearanceDialog].find(dialog => dialog.open);
  if (tool) { event.preventDefault(); tool.close(); }
  else if (!locationDialog.open && !el('objects-dialog').open) select(null);
});

el('filter').addEventListener('click', () => {
  setFilters({ ...filters, light: filters.light === 'sunlit' ? 'all' : 'sunlit' }, true);
});
el('trails').addEventListener('click', () => { setPressed('trails', !pressed('trails')); invalidateSky(); });
el('fly-alongside').addEventListener('click', () => flyAlongside());
function toggleTimeLapse() {
  setPlaybackRate(lap ? 1 : speed);
}
function setPlaybackRate(rate, at) {
  const live = rate === 1 && at == null;
  const project = scenarioWindow();
  let start = at ?? timeNow();
  if (project && !live) {
    if (at == null && (start < project.start || start >= project.end)) start = project.start;
    start = Math.max(project.start, Math.min(start, project.end));
  }
  skyPaths?.invalidate();
  invalidateSky();
  lap = live ? null : { start, real: performance.now(), rate, limit: Infinity };
  flight?.clockChanged();
  timeline?.sync();
  setPressed('play', !!lap);
  write('play-label', lap ? 'Return to live' : 'Time-lapse');
  mode(rate === 0 ? 'PREVIEW' : lap ? `${rate}× TIME-LAPSE` : DISCONNECTED?'OFFLINE SKY':'LIVE SKY', lap ? 'replay' : 'live');
}
el('play').addEventListener('click', toggleTimeLapse);

function revealControls() {
  if (!pressed('wall')) return;
  document.body.classList.add('reveal');
  clearTimeout(cursorTimer);
  cursorTimer = setTimeout(() => document.body.classList.remove('reveal'), 2400);
}

function wallState(value) {
  setPressed('wall', value);
  document.body.classList.toggle('wall', value);
  if (value) revealControls();
}

el('wall').addEventListener('click', async () => {
  if (pressed('wall')) {
    wallState(false);
    if (document.fullscreenElement) await document.exitFullscreen();
  } else {
    wallState(true);
    el('wall').blur();
    try { await document.documentElement.requestFullscreen(); } catch { /* Wall layout still works in a window. */ }
  }
});
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) wallState(false); });
document.addEventListener('pointermove', revealControls);
document.addEventListener('keydown', revealControls);
new ResizeObserver(() => art.render(view, appearance)).observe(canvas);

import {visibleRecords,viewerCatalog} from './workspace-view.mjs';
async function applyScenario(project, focus) {
  closeLiveLink();
  const records = visibleRecords(project);
  const camera = project?.camera;
  const record = records.find(row => row[0] === project?.selectedId) ?? null;
  const info = await talk('scenario',viewerCatalog(project,records));
  invalidateSky();
  skyDictionary.length = 0;
  metadata = info;
  updateFacetOptions();
  describeCatalog();
  if (!personalObserver) personalObserver = getObserver();
  const fallback=project?.workspace?{label:'Earth',latitude:0,longitude:0}:personalObserver;
  setObserver(project?.targets[project.targetIndex] ?? fallback, true);
  if (!project) personalObserver = null;
  setPlaybackRate(project ? 0 : 1, project?.time);
  const mask = project?.mask ?? 0;
  if (!Array.from(el('analysis-mask').options).some(o => +o.value === mask)) el('analysis-mask').add(new Option(mask + '°', mask));
  el('analysis-mask').value = String(mask);
  select(null);
  if (!flight?.active && camera?.view !== 'sky' && project) await openEarth(camera?.view === 'map',false,!!project.workspace);
  if (flight?.active) {
    while (flight.active && !flight.inOrbit) await new Promise(requestAnimationFrame);
    await flight.restore(record, focus ? null : camera, mask);
  } else {
    await flight?.restore(record, camera, mask);
    if (record) select({ id: record[0] });
  }
  // Analysis owns its own transport. Stop the live access timeline when hidden.
  timeline.show(!!project&&!project.workspace);
}

function initializeProjects() {
  let studio, loading;
  function ensureProjects() {
    return loading ??= import('./mission.mjs').then(({createMissions}) => {
      projects = createMissions(api);
      return projects;
    }).catch(error=>{loading=null;throw error;});
  }
  const startStudio=async (example=false,agent=false) => {
    try {
      const [,module] = await Promise.all([ensureProjects(),import('./studio.mjs')]);
      studio ??= module.createStudio({
        projects, timeNow, setPlaybackRate, playbackRate, flight:()=>flight,panels:interfacePanels,
        ensureViewer:async()=>{flight??=await loadFlight(true);},
      });
      await studio.open(example,agent);
    } catch (error) { showFlightError(error.message); }
  };
  el('studio-open').addEventListener('click',()=>startStudio());
  for (const trigger of document.querySelectorAll('[data-projects],#analysis-coverage,#site-mission')) {
    trigger.addEventListener('click',async () => {
      try { await (await ensureProjects()).open(trigger.id); }
      catch(error) { showFlightError(error.message); }
    });
  }
  document.addEventListener('scenariochange',()=>{
    if(projects?.active?.workspace&&!document.body.classList.contains('studio-open'))void startStudio();
  });
  timeline = createTimeline({
    timeNow, playbackRate, isLive, setPlaybackRate, observer: getObserver,
    record: currentRecord, window: scenarioWindow, elevation,
  });
  const api = {
    timeNow, observer:getObserver, record:currentRecord, elevation, site:() => flight?.site,
    camera: () => flight?.active ? flight.camera : { view:'sky' },
    find: query => talk('globe-find', {query,live:true}),
    elements: satelliteId => talk('ride-elements', {satelliteId}),
    latest: satelliteId => talk('live-elements', {satelliteId}),
    proposal: satelliteId => talk('catalog-proposal', {satelliteId}),
    liveWeather:()=>({weather:flight?.weather,lightning:flight?.flashes,displayTime:timeNow(),rate:playbackRate()}),
    liveSelection:()=>({record:currentRecord(),metadata:{version:metadata?.version,sources:metadata?.sources,offline:metadata?.offline},
      displayTime:timeNow(),rate:playbackRate()}),
    apply:applyScenario,
    pick:async callback => {
      timeline.show(false);
      if (!flight?.active) await openEarth();
      if (!flight?.active) return callback(null);
      flight.pickLocation(callback);
    },
  };
  return startStudio;
}

async function boot() {
  if (film) document.body.classList.add('film');
  mode(film ? 'TIME-LAPSE' : 'LOADING', film ? 'replay' : 'loading');
  const route = new URLSearchParams(location.search);
  const agent = !film && route.get('mode')==='analysis' && route.get('tool')==='agent' &&
    !route.has('studio') && !route.has('fly') && !route.has('wall');
  const showWorld = !film && !agent && !route.has('fly') && !route.has('wall') && route.get('view') !== 'sky';
  const direct = showWorld && (route.get('mode')==='analysis'||route.get('studio')==='1') &&
    !route.has('sat') && !route.has('site') && (!route.has('studio')||route.get('studio')==='1');
  // Start module discovery during configuration. Pairing by itself should
  // never pay for WebGL or initiate a single imagery request.
  if (agent||direct) {
    void import('./mission.mjs').catch(()=>{});
    void import('./studio.mjs').catch(()=>{});
  }
  if(showWorld){
    void import('/flight.mjs').catch(()=>{});
    // Only hint the day raster when we know which one will be used
    // before querying the GPU's texture limit. Fetch once, decode once.
    if(earthMemoryPreference().mode==='compact'||matchMedia('(max-width: 760px)').matches||(navigator.deviceMemory??8)<8){
      const link=document.createElement('link');
      link.rel='preload';link.as='fetch';link.crossOrigin='anonymous';
      link.href='/orbit-assets/earth-day-mobile.jpg';
      document.head.append(link);
    }
    for(const file of ['earth-city-lights-mobile.jpg','earth-ocean.jpg']){
      const link=document.createElement('link');
      link.rel='preload'; link.as='image'; link.crossOrigin='anonymous';
      link.href='/orbit-assets/'+file;
      document.head.append(link);
    }
  }
  const config = await fetch(staticSite ? '/feeds/config.json' : '/api/config').then(response => response.json());
  configureTiles(config.imagery,config.tileRows);
  versionedCatalog = config.versionedCatalog === true;
  defaultObserver = normalizeObserver(config.observer);
  observer = (!film && getSavedObserver()) || { ...defaultObserver };
  displayLocation();
  updateFilterControls();
  updateAppearanceControls();
  updateLegend();
  if (showWorld) void loadFlight(direct).catch(() => {});
  const fonts=document.fonts.ready.then(()=>art.redrawBase());
  await Promise.all([showWorld||agent?null:fonts,loadCatalog()]);
  const metric=route.get('footprint');
  if(route.has('sat')&&!route.has('studio')&&route.get('mode')!=='analysis'&&['outline','doppler','delay','dopplerFactor'].includes(metric)) {
    const frequency=Number(route.get('mhz'));
    initialLink={metric,chart:metric==='outline'?'delay':metric,
      frequencyMHz:frequency>=.000001&&frequency<=1e9?frequency:2200};
  }
  if (film) {
    window.orbitalFilm = { renderAt: time => calculate(time, true), label: observer.label };
  } else {
    const startStudio=initializeProjects();
    if (staticSite&&!DISCONNECTED) {
      // The initial paint may use a cached snapshot. Refresh via the same gate
      // as the live host so an export never switches catalogs mid-frame.
      const check = () => { if (!document.hidden && !refresh) catalogUpdates.offer(0); };
      setTimeout(check,1500);
      setInterval(check,300000);
      document.addEventListener('visibilitychange',check);
    } else if(!DISCONNECTED) {
      const updates = new EventSource('/api/updates');
      updates.addEventListener('catalog',event=>catalogUpdates.offer(Number(event.data)));
    }
    if (versionedCatalog) {
      // Recover from a missed event or a failed snapshot without reloading.
      setInterval(async () => {
        if (document.hidden || refresh) return;
        try {
          const response = await fetch('/api/catalog/head',{cache:'no-store',signal:AbortSignal.timeout(10000)});
          if (response.ok) catalogUpdates.offer((await response.json()).version);
        } catch { /* Keep the last usable revision through outages. */ }
      }, 60000 + Math.random()*15000);
    }
    mode(DISCONNECTED?'OFFLINE SKY':'LIVE SKY', 'live');
    earthButton.disabled = el('open-world').disabled = false;
    const requested = route.get('fly');
    const shortcut = Array.from(shortcuts).find(item => item.dataset.flight === requested);
    if (agent) {
      await startStudio(false,true);
    } else if (showWorld) {
      await openEarth(['2d', 'map'].includes(route.get('view')),false,direct);
      const mode=route.get('studio');
      const example=['device-test','integrated','meridian-flight','meridian-network',...Object.keys(annualExamples),'meridian-planning','pnt','meridian','radiation','polar-reference','systems','kestrel','sable','sable-selected','sable-system','aster-rf','atlantic','tidewatch','tidewatch-selected','tidewatch-advanced','tidewatch-fleet','tidewatch-fleet-study'].includes(mode)?mode:mode==='aurora';
      if(direct) await startStudio();
      else if((route.get('mode')==='analysis'||mode==='1'||example)&&flight?.active) {
        while(flight.active&&!flight.inOrbit) await new Promise(requestAnimationFrame);
        if(flight.active) await startStudio(example);
      }
    } else if (/^[1-9]\d{0,8}$/.test(requested) && metadata?.total && !document.querySelector('dialog[open]')) {
      await calculate(timeNow(), true);
      el('browse-objects').click();
      // The sky already has the exact departure frame. Do not buffer more
      // sky samples while the Earth and spacecraft are being initialized.
      document.body.classList.remove('starting');
      await flyAlongside(requested,shortcut?.textContent);
    }
    if (route.has('wall')) wallState(true);
    skyReady = true;
    wakeSky();
  }
}

boot().catch(error => tell(error.message)).finally(() => document.body.classList.remove('starting'));
