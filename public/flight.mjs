import {bodyProfiles} from './mission-sequence.mjs';
import {DISCONNECTED} from './site-mode.mjs';
import {movieSource,sizeSurface,encodeViewer,presentationBudget,presentationPlan,catalogCaption} from './display.mjs';
import {createPathRenderer,paintGeometry,markerTrails} from './orbit-objects.mjs';
import {inspectPathEvent} from './workspace-markers.mjs';
import {liveGeometryRenderer,explainLiveGeometry} from './studio-settings.mjs';
import {pathEventSnapshot,applyDisplayPreset,markerConflicts} from './workspace-view.mjs';
import { createOrbitScene } from './orbit-scene.mjs';
import {motionEditor} from './ride-motion-editor.mjs';
import {displayEditor,displayOverlay,workspaceMarkers,compositeViewer,captionSpace,paintCaptions} from './workspace-markers.mjs';
import {activeWindow,captureSettings,shotCamera,renderedRecords,catalogColors,displaySettings,visualDefaults,explainCatalogMarker,noradKey} from './workspace-view.mjs';
import { Quaternion, Vector3 } from 'three';
import { EARTH_RADIUS_KM, MIN_GLOBE_ZOOM, globeRotation, orbitControl, globeDistance, orbitFitFraction, CAMERA_FOV, glide, advanceFlight, studioFramePacer } from './orbit-camera.mjs';
import {editPlaybackRate} from './timeline.mjs';
import { globeBuffer,catalogPins,fleetTracker } from './orbit-catalog.mjs';
import { createWorldMap, mapWindow, coverageFootprint } from './world-map.mjs';
import { footprintFrame, footprintSettings } from './ground-footprint.mjs';
import { createAnalysisPanel } from './analysis-panel.mjs';
import { trajectoryBounds, trajectoryProvider } from './trajectory.mjs';
import { createGroundMap } from './ground-map.mjs';
import { cloudReadout } from './orbit-imagery.mjs';
import * as satellite from '/assets/satellite.mjs';

const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
const degrees = (value, plus, minus) => `${Math.abs(value).toFixed(1)}° ${value < 0 ? minus : plus}`;
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const boardingMs = 1620;
const timestamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });

export async function createFlight({ timeNow, isLive, scenarioWindow, selectionChanged, onReport, openLocation, enterSky, playbackRate, setPlaybackRate, limitPlayback, loadObjects, loadRecord, loadStatus, loadPins, queryGroups,groupFacets,catalogUpdates,findObjects, showTrails, zoomChart, wakeSky, onError,satellitePanel, deferEarth=false }) {
  const get = id => document.getElementById(id);
  const shell = get('orbit-view');
  const windowLayer = get('orbit-window');
  const canvas = get('orbit-canvas');
  const back = get('orbit-back');
  const reset = get('orbit-reset');
  const speed = get('orbit-speed-mode');
  const clean = get('orbit-clean');
  const reticle = get('globe-reticle');
  const targetCard = get('ride-target'), targetName=get('ride-target-name');
  const targetInfo = get('ride-target-info'), targetFly=get('ride-target-fly');
  let rideTarget=null;
  const fly = get('globe-fly');
  const wide = get('globe-wide');
  const search = get('globe-search');
  const query = get('globe-query');
  const results = get('globe-results');
  const bandButtons = [...get('globe-bands').querySelectorAll('button')];
  const bandNames = ['All orbits', 'Low Earth orbit', 'Medium Earth orbit', 'Geosynchronous', 'High or elliptical'];
  const rideLabel = canvas.getAttribute('aria-label');
  let globe = false, globeHome, globeView, selectedRecord, selectionVersion = 0;
  const screenText=displayOverlay(windowLayer);
  let plotsPending=false,lastPanelTime,previousDisplay;
  let tap = null;
  const sources = get('orbit-sources');
  for (const trigger of [get('orbit-info'), get('orbit-attitude-button')]) {
    trigger.addEventListener('click', () => requestAnimationFrame(() => {
      if (!sources.matches(':popover-open')) return;
      sources.scrollTop = trigger.id === 'orbit-info' ? get('orbit-weather-title').offsetTop - sources.querySelector('header').offsetHeight - 6 : 0;
    }));
  }
  const ground = document.querySelector('.plate');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const scene = await createOrbitScene(canvas,{defer:deferEarth});
  const hintRide = () => { if (globe && selectedRecord && !fly.hidden) scene.prefetchModel(selectedRecord); };
  fly.addEventListener('pointerenter',hintRide);
  fly.addEventListener('focus',hintRide);
  let studioView;
  const paths=createPathRenderer(satellite);
  const liveGeometry=liveGeometryRenderer(satellite);
  const pins=catalogPins(loadPins,()=>{lastUpdate=-Infinity;nextRender=0;});
  const pathCanvas=document.createElement('canvas');
  pathCanvas.className='of-paths';pathCanvas.hidden=true;
  pathCanvas.setAttribute('aria-hidden','true');
  const pathProgress=document.createElement('button');
  pathProgress.className='of-path-progress';pathProgress.type='button';pathProgress.hidden=true;
  pathProgress.onclick=()=>{
    if(paths.canceled){
      paths.resume();pathProgress.hidden=true;lastUpdate=-Infinity;nextRender=0;return;
    }
    if(captureJob){captureJob.reject(new DOMException('Path rendering canceled.','AbortError'));captureJob=null;}
    paths.cancel();pathCanvas.hidden=true;pathProgress.textContent='Resume paths';
  };
  windowLayer.append(pathCanvas,pathProgress);
  function readoutPosition(id,time,state,readSubject){
    let point;
    if(id==='@selected')point=globe?state.mark:scene.projectSatellite(state.position);
    else if(!studioView){
      const p=readSubject?.(id)?.focus;
      if(p?.position)point=isFlat()?world.project(p):scene.projectSatellite(p.position);
    }else{
      const pose=studioView?.pointAt(id,time);
      if(pose)point=isFlat()?world.project(pose):scene.projectSatellite({
        x:pose.xyz.x*EARTH_RADIUS_KM,y:-pose.xyz.z*EARTH_RADIUS_KM,z:pose.xyz.y*EARTH_RADIUS_KM});
    }
    if(!point)return;
    const box=canvas.getBoundingClientRect();
    return {x:box.left+point.x,y:box.top+point.y};
  }
  function savePanel(index,panel,source){
    const view=activeWindow(scenarioWindow()),settings=controls.display;
    if(exporting||source!==settings||!settings?.blocks[index])return;
    const data={...settings,blocks:settings.blocks.map((b,i)=>i===index?{...b,panel}:b)};
    if(view){
      view.display=controls.display=data;studioView?.mark?.();
      const card=document.querySelectorAll('#st-window [name=blockText]')[index]?.closest('.of-block');
      if(card)for(const key of ['x','y','parkX','parkY','width','plotHeight'])card.querySelector('[name="panel-'+key+'"]').value=panel[key]??0;
    }else{saveDisplay(data);editor.load(data,!globe);}
    lastUpdate=-Infinity;
    return data;
  }
  let geometryPending=false,geometryError,depthBatch;
  function paintPaths(time,enabled,withTrails,captions,ridePosition){
    depthBatch=null;
    const specs=!captureJob&&canvas.classList.contains('of-edit-solo')?null:controls.display?.geometry;
    const pose=ridePosition&&specs?.length&&!studioView&&scene.ridePose();
    const shapes=(globe||ridePosition)&&controls.instruments&&specs?.length&&
      (scenarioWindow()?studioView?.geometry?.(specs,time,isFlat(),ridePosition?'sat:'+satelliteId:null):
        liveGeometry(specs,selectedRecord,observer,time,layerView(),pose,null,pins.rows));
    geometryPending=!!shapes?.pending;geometryError=shapes?.error;
    if(!enabled&&(paths.active||paths.canceled))paths.clear();
    pathCanvas.hidden=!withTrails&&(!enabled||!paths.active)&&!shapes?.length;
    if(pathCanvas.hidden){
      if(pathCanvas.width>1)pathCanvas.width=pathCanvas.height=1;
      pathProgress.hidden=!paths.canceled;return;
    }
    const k=Math.max(captureJob?.factor??0,window.devicePixelRatio||1);
    const w=Math.round(canvas.clientWidth*k),h=Math.round(canvas.clientHeight*k);
    sizeSurface(pathCanvas,w,h);
    const c=pathCanvas.getContext('2d'),map=isFlat()?world.pathMap:null;
    c.setTransform(k,0,0,k,0,0);c.clearRect(0,0,w/k,h/k);
    c.save();
    if(map){c.beginPath();c.rect((map.w-map.width)/2,map.top,map.width,map.width/2);c.clip();}
    const stats=enabled&&paths.active&&paths.render(c,{time,map,captions,cam:scene.pathCamera,k,inertial:controls.inertial,track:studioView?.track,band:studioView?.band,appearance:studioView?.appearance,field:studioView?.field,still:!!captureJob||playbackRate()===0,source:studioView});
    const center=pose?{x:pose.position[0],y:pose.position[1],z:pose.position[2]}:ridePosition;
    if(center&&shapes?.some(s=>s.occlude))depthBatch=scene.rideDepth(w/k,h/k);
    paintGeometry(c,shapes,map,scene.pathCamera,k,time,satellite,captions,1,center,null,depthBatch);
    depthBatch?.draw();
    c.restore();
    if(paths.canceled){pathProgress.hidden=false;return c;}
    pathProgress.hidden=!stats||stats.done===stats.total&&!stats.errors;
    if(stats?.waiting)pathProgress.textContent='Computing orbit events · '+stats.processed+' / '+stats.targets+' objects · Cancel';
    else if(stats?.preview)pathProgress.textContent='Partial paths · Pause for full detail · Cancel';
    else if(!pathProgress.hidden)pathProgress.textContent='Paths · '+(stats.targets>1?stats.processed+' / '+stats.targets+' objects · '+stats.done+' pages':stats.done+' / '+stats.total+' pages')+(stats.errors?' · '+stats.errors+' unavailable':'')+' · Cancel';
    return c;
  }
  const markers=workspaceMarkers(windowLayer,screenText);
  scene.setCustomRecords(renderedRecords(scenarioWindow()),markers.load(scenarioWindow()));
  const map = createGroundMap(scene, satellite, flightButton);
  let openMapOnArrival = new URLSearchParams(location.search).get('map') === '1';
  const attitude = get('attitude-control');
  const lightning = get('lightning-visible');
  const aurora=get('aurora-activity');
  const shadows = get('cloud-shadows');
  const cloudMode = get('orbit-cloud-mode');
  cloudMode.addEventListener('change', () => {
    scene.setCloudMode(cloudMode.value);
    lastUpdate = -Infinity;
  });
  const moving = get('camera-motion');
  const frameRate = get('orbit-fps');
  const smoothing = get('orbit-aa');
  smoothing.checked = !matchMedia('(max-width: 760px)').matches;
  let nextRender = 0;
  const deferIdleFrame=studioFramePacer();
  let interactiveUntil = 0;
  let lastCap = 0;
  const attitudes = {
    auto: ['Auto'],
    lvlh: ['LVLH', 'The body stays aligned with the local horizon as it orbits.'],
    solar: ['Sun', 'The body turns to maintain a constant angle to the Sun.'],
    inertial: ['Inertial', 'The body holds its orientation relative to the stars.'],
  };
  for(const [key,label] of Object.entries(bodyProfiles)){
    if(Object.hasOwn(attitudes,key))continue;
    attitude.add(new Option(label,key));
    attitudes[key]=[label.split(' · ')[0],label+'.'];
  }
  let rideStatus,rideReady,rideVersion=0,lastMotionLabel;
  const motionPanel=get('ride-motion');
  const motionControls=motionEditor(motionPanel,timeNow,async spec=>{
    if(globe||!selectedRecord)throw Error('Choose a spacecraft to ride.');
    const id=selectedRecord[0],version=rideVersion;
    if(scenarioWindow()?.workspace)await studioView.saveMotion(id,spec);
    else{
      const key='nebula-motion:'+id;
      if(spec.mode==='auto')localStorage.removeItem(key);
      else localStorage.setItem(key,JSON.stringify(spec));
    }
    if(version!==rideVersion||globe)return;
    attitude.value='auto';
    loadMotion();
    applyFlightSettings();
    lastUpdate=-Infinity;
  });
  function loadMotion(reload=true){
    if(globe||!selectedRecord)return;
    const studio=!!scenarioWindow()?.workspace,id=selectedRecord[0];
    let spec;
    if(studio)spec=activeWindow(scenarioWindow())?.tracks?.['sat:'+id]?.motion;
    else try{spec=JSON.parse(localStorage.getItem('nebula-motion:'+id))??undefined}catch{}
    let model;
    try{model=scene.setRideMotion(selectedRecord,rideStatus,spec,timeNow());}
    catch{model=scene.setRideMotion(selectedRecord,rideStatus,undefined,timeNow());}
    if(reload)motionControls.load(model,studio);
    lastMotionLabel=null;
    showMotion();
  }
  function checkStatus(record){
    const version=++rideVersion;
    rideReady=null;
    if(record[16]||!loadStatus)return;
    rideReady=loadStatus(record[0]).then(status=>{
      if(version!==rideVersion||globe||selectedRecord!==record||status===rideStatus)return;
      rideStatus=status;
      loadMotion(!motionPanel.open);
      lastUpdate=-Infinity;
    }).catch(()=>{ /* Keep catalog type and known identity when offline. */ });
  }
  function showMotion(guidance){
    const motion=scene.rideMotion;
    if(globe||!motion||attitude.value!=='auto')return;
    const source=motion.source;
    const name=source==='estimated'?'Tumble · est.':source==='custom'?'Tumble · custom':
      source==='measured'?'Measured':source==='outside arc'?'Outside arc':
      guidance?'Auto · '+(guidance.mode??attitudes[guidance.attitude]?.[0]??'Program'):'Auto';
    if(name===lastMotionLabel)return;
    lastMotionLabel=name;
    get('orbit-attitude-mode').textContent=name;
    get('attitude-note').textContent=source==='estimated'?motion.info().title+' · Estimated free rotation. The catalog has no measured attitude.':
      source==='custom'?'Simulated rigid-body rotation. Solar joints stay fixed.':
      source==='measured'?'Using supplied attitude samples. Solar joints stay fixed.':
      (source==='outside arc'?'Outside measured coverage. ':'')+scene.autoNote+' Attitude is simulated.';
  }
  function applyFlightSettings() {
    const [name, note] = attitudes[attitude.value];
    get('orbit-attitude-mode').textContent = name;
    const tracking = scene.hasArrays ? ' The wings track the Sun independently.' : '';
    get('attitude-note').textContent = (note ? note + tracking : scene.autoNote) + ' Attitude is simulated.';
    scene.setAttitude(attitude.value);
    lastMotionLabel=null;showMotion();
    scene.setAurora(+aurora.value);
    const layers=activeWindow(scenarioWindow())?.layers ?? (globe ? liveLayers.globe : undefined);
    scene.setLightning(layers?layers.lightning:lightning.checked);
    scene.setCloudShadows(layers?layers.clouds&&layers.shadows:shadows.checked);
    moving.disabled = reducedMotion.matches;
    moving.parentElement.hidden = reducedMotion.matches;
    scene.setCameraMotion(moving.checked);
    scene.setSmoothing(smoothing.checked);
    nextRender = 0;
  }
  try {
    const settings = JSON.parse(localStorage.getItem('orbital-flight') || '{}');
    if (Object.hasOwn(attitudes, settings.mode)) attitude.value = settings.mode;
    if (Array.from(frameRate.options).some(option => option.value === settings.fps)) frameRate.value = settings.fps;
    moving.checked = settings.camera !== false;
    if (typeof settings.smoothing === 'boolean') smoothing.checked = settings.smoothing;
    lightning.checked = settings.lightning !== false;
    if([...aurora.options].some(o=>o.value===settings.aurora))aurora.value=settings.aurora;
    shadows.checked = settings.cloudShadows !== false;
  } catch { /* Initial defaults remain usable without persistent storage. */ }
  // These are local display preferences. Scenario windows always supply their own layers.
  const commonLayers = { trails:showTrails(), satellites:true, track:true, borders:true, clouds:true, lightning:true };
  const layerDefaults = {
    globe: { ...commonLayers, stars:true, shadows:true, moon:true },
    map: { ...commonLayers, night:true,grid:true,states:true,coasts:true },
    ride:{trails:showTrails(),satellites:true,borders:true,clouds:true,stars:true,moon:true},
  };
  const liveLayers = { globe:{...layerDefaults.globe}, map:{...layerDefaults.map}, ride:{...layerDefaults.ride} };
  try {
    const stored = JSON.parse(localStorage.getItem('orbital-live-layers'));
    for (const [view, layers] of Object.entries(liveLayers)) {
      for (const key of Object.keys(layers)) {
        if (typeof stored?.[view]?.[key] === 'boolean') layers[key] = stored[view][key];
        else if(['grid','coasts','states'].includes(key)&&stored?.[view]?.borders===false)layers[key]=false;
      }
    }
  } catch { /* Storage may be disabled. */ }
  // Keep the original weather settings authoritative for ride and globe views.
  liveLayers.globe.lightning = lightning.checked;
  liveLayers.globe.shadows = shadows.checked;
  for (const control of [attitude, frameRate, smoothing, lightning, moving, shadows, aurora]) control.addEventListener('change', () => {
    liveLayers.globe.lightning = lightning.checked;
    liveLayers.globe.shadows = shadows.checked;
    applyFlightSettings();
    try {
      localStorage.setItem('orbital-flight', JSON.stringify({ mode: attitude.value, fps: frameRate.value,
        camera: moving.checked, smoothing: smoothing.checked, lightning: lightning.checked, cloudShadows: shadows.checked, aurora:aurora.value }));
    } catch { /* The selection is still active for this session. */ }
  });
  reducedMotion.addEventListener('change', applyFlightSettings);
  applyFlightSettings();
  let observer;
  const activeAt = (record, time) => {
    if (!record?.[16]) return true;
    const { start, end } = trajectoryBounds(record);
    return time >= start && time <= end;
  };
  const isDeparture = (record, time) => record?.[16]?.illustrative && time < record[16].insertion;
  const canRide = (record, time) => activeAt(record, time) && !isDeparture(record, time);
  const projectSource = spec => spec.kind==='ideal' ? trajectoryProvider(spec).split(' · ')[0] + ' orbit' :
    ({ephemeris: 'TEME ephemeris', tle: 'TLE', omm: 'OMM'})[spec.kind];
  function identity(record) {
    return record[16] ? 'PROJECT · ' + projectSource(record[16]) : 'NORAD ' + record[0];
  }
  // A project window can fall partly or wholly outside a recorded arc.
  // Only offer events the project clock can actually reach.
  function trajectoryActions(record, time, available) {
    const spec = record?.[16];
    const { start, end } = trajectoryBounds(record);
    const project = scenarioWindow();
    const first = Math.max(start, project?.start ?? -Infinity);
    const last = Math.min(end, project?.end ?? Infinity);
    function event(id, label, at) {
      const button = get(id);
      const show = !!spec && Number.isFinite(at) && at >= first && at <= last;
      if (button.hidden === show) button.hidden = !show;
      if (!show) return;
      if (button.textContent !== label) button.textContent = label;
      if (button.dataset.at !== String(at)) {
        button.dataset.at = at;
        button.title = timestamp.format(new Date(at)).replace(',', '') + ' UTC';
      }
    }
    event('departure', spec?.illustrative ? 'Play departure' : 'Play ascent',
      spec?.samples && start < spec.insertion ? start : null);
    event('insertion', 'Insertion', spec?.insertion);
    const epoch = record?.[2];
    if (spec && !available && first <= last && (time < first || time > last)) {
      const boundary = time < first ? first : last;
      event('trajectory-epoch', time < first ? 'Go to start' : 'Go to end',
        boundary === spec.insertion ? null : boundary);
    } else event('trajectory-epoch', 'Epoch', spec?.insertion == null ? epoch : null);
    for (const id of ['globe-center', 'globe-fit']) get(id).hidden = !available;
    const specPath=selectedPathDisplay();
    get('globe-path-key').hidden = !record || !available || controls.layers?.track === false || specPath.pathOpacity===0 || (specPath.pastMinutes===0&&specPath.futureMinutes===0);
    fly.hidden = !available || !!isDeparture(record, time);
    return first <= last;
  }
  let world, picking, resumeAnalysis = false, pinnedElevation = null;
  let signalSettings = null, signalFrame = null, signalState = null, signalTime = null;
  function setFootprint(options) {
    signalSettings = options ? footprintSettings(options) : null;
    signalFrame = footprintFrame(signalState,signalSettings);
    nextRender = 0;
    lastUpdate = -Infinity;
  }
  function clearFootprint() {
    followFootprint(false);
    signalSettings = signalFrame = signalState = signalTime = null;
  }
  const coverage = get('coverage-dismiss');
  coverage.addEventListener('click', () => { pinnedElevation = null; coverage.hidden = true; });
  const pin = get('target-pin');
  const banner = get('pick-banner');
  const analysis = createAnalysisPanel({
    timeNow, window: scenarioWindow, onReport, observer: () => observer, record: () => selectedRecord,
    preview: time => {
      setPlaybackRate(0, time);
      if (globe && selectedRecord) {
        controls.sidereal = rotationAt(time);
        aimAt(selectedRecord);
      }
      if (matchMedia('(max-width: 820px), (max-height: 560px)').matches) analysis.show(false);
    },
    showCoverage: elevation => {
      showWorld(true);
      if (!selectedRecord || !isFlat()) return;
      pinnedElevation = elevation;
      analysis.show(false);
      world.centerSatellite(selectedRecord, timeNow(), false, elevation);
    },
    changeTarget: () => openLocation('target'), find: openSearch,
    choose: id => { showWorld(); void selectGlobe(id, true); },
  });
  const isFlat = () => !!world?.visible;
  let satelliteId;
  let restoreFocus;
  let center;
  let motion;
  let pendingSwap, dissolve, preload;
  let progress = 0;
  let frame = 0;
  if(deferEarth){
    canvas.setAttribute('aria-busy','true');
    scene.ready.then(()=>{
      canvas.removeAttribute('aria-busy');
      if(!frame&&!shell.hidden&&!document.hidden)frame=requestAnimationFrame(animate);
    },error=>{
      canvas.removeAttribute('aria-busy');
      onError(error.message || 'Unable to load the Earth view.');
    });
  }
  const pointers = new Map();
  const orbit = orbitControl();
  const controls = { orbit: orbit.current, yaw: 0, pitch: 0, zoom: 0, manual: false, band: 0, selected: false, instruments: true };
  const eyeAxis = () => new Vector3(0,0,1).applyQuaternion(orbit.current);
  function cameraAngles(rotation=orbit.current) {
    if (!globe) return {yaw:controls.yaw,pitch:controls.pitch};
    const {x,y,z} = new Vector3(0,0,1).applyQuaternion(rotation);
    return {yaw:Math.atan2(-z,x),pitch:Math.atan2(y,Math.hypot(x,z))};
  }
  const frameAngle = () => controls.inertial ? controls.sidereal : 0;
  const centerFootprint = point => orbit.aimSubpoint(point, frameAngle());
  function followFootprint(enabled) {
    const follow = Boolean(enabled && globe && selectedRecord && !controls.sites?.selected);
    if (follow === Boolean(controls.followFootprint)) return;
    controls.followFootprint = follow ? centerFootprint : null;
    if (follow) {
      cloudLink = false;
      controls.manual = true;
      reset.hidden = false;
    }
    nextRender = 0;
  }
  const rotationAt = time => satellite.gstime(time / 86400000 + 2440587.5);
  function selectedPathDisplay(){
    const d=controls.display??visualDefaults;
    if(!d.paths?.length||!selectedRecord)return d;
    const key='sat:'+selectedRecord[0];
    const path=d.paths.find(p=>p.visible&&(p.target==='@selected'||p.target===key||p.target==='norad:'+selectedRecord[0]||
      (scenarioWindow()??pins.project)?.lab?.groups?.find(g=>g.id===p.target)?.members.includes(key)));
    if(!path)return d;
    const end=path.futureUnits||path.units;
    const duration=(mode,n)=>mode==='scenario'||mode==='utc'?null:n;
    const label=(mode,n,side,utc)=>{
      if(mode==='scenario')return side?'Scenario end':'Scenario start';
      if(mode==='utc')return (side?'To ':'From ')+utc.slice(5,19).replace('T',' ')+'Z';
      return (side?'Ahead':'Past')+' ≤ '+n+' '+({seconds:'s',minutes:'min',hours:'h',days:'d',orbits:'rev'})[mode];
    };
    return {pastColor:path.pastColor,futureColor:path.futureColor,pastMinutes:duration(path.units,path.past),
      futureMinutes:duration(end,path.future),pathOpacity:path.opacity,
      leftLabel:label(path.units,path.past,false,path.startUTC),rightLabel:label(end,path.future,true,path.endUTC)};
  }
  function frameHint() {
    const hiddenCatalog = controls.layers?.satellites === false;
    const d=selectedPathDisplay();
    const showTrack = controls.selected && controls.layers?.track !== false && d.pathOpacity>0 && (d.pastMinutes!==0||d.futureMinutes!==0);
    const key=get('globe-path-key');
    key.style.setProperty('--past-color',d.pastColor??(isFlat()?'#9bdbff':'#70dbff'));
    key.style.setProperty('--satellite-color',d.futureColor??selectedRecord?.[16]?.color??'#ffc463');
    key.children[0].hidden=d.pastMinutes===0;
    key.children[1].hidden=d.futureMinutes===0;
    key.children[0].textContent=d.leftLabel??(d.pastMinutes==null?'Past':'Past ≤ '+d.pastMinutes+' min');
    key.children[1].textContent=d.rightLabel??(d.futureMinutes==null?'Ahead':'Ahead ≤ '+d.futureMinutes+' min');
    get('globe-span').hidden=!!d.leftLabel||d.pastMinutes!=null&&d.futureMinutes!=null;
    const prompt = hiddenCatalog ? 'Satellites hidden in Layers' : 'Select a dot';
    get('globe-path-key').hidden = !showTrack;
    if (isFlat()) {
      get('globe-hint').textContent = showTrack ? 'Ground track · Earth fixed' : 'Drag to pan · ' + prompt;
      get('globe-span').textContent = selectedRecord?.[16]?.kind === 'ephemeris' ? 'Available arc' : '±½ orbit';
      return;
    }
    const lock = controls.inertial ? 'Stars fixed · Earth rotates' : 'Ground fixed · Stars rotate';
    get('globe-hint').textContent = controls.sites?.selected ? 'Drag to orbit site · Scroll or pinch to zoom' : lock + (controls.selected && !hiddenCatalog ? '' : ' · ' + prompt);
    get('globe-span').textContent = selectedRecord?.[16]?.kind === 'ephemeris' ? 'Available arc'
      : controls.inertial ? '±½ orbit' : '±1 orbit';
  }
  function selectFrame(inertial) {
    // Rebase both ends of an in-progress drag or camera move. The image at
    // the instant of switching stays put, then evolves in the new frame.
    if (globe && controls.inertial !== inertial) {
      const turn = inertial ? controls.sidereal : -controls.sidereal;
      orbit.rebase(turn);
      interactiveUntil = performance.now() + 450;
      lastUpdate = -Infinity;
    }
    controls.inertial = inertial;
    get('globe-ecef').setAttribute('aria-pressed', String(!inertial));
    get('globe-eci').setAttribute('aria-pressed', String(inertial));
    frameHint();
  }
  let lastControlTime = 0, directUntil = 0;
  // Land on an exact pose once the remaining step is subpixel, even at
  // the closest lens setting. This also lets the renderer reuse its view.
  const approach = (value, target, follow) =>
    follow === 1 || Math.abs(target - value) < 1e-9 ? target : value + (target - value) * follow;
  let targetZoom = 0;
  let lastUpdate = -Infinity;
  let requestedAt = -Infinity;
  let retryAt = 0;
  let requestedTime;
  let requestedView;
  let buffered;
  let busy = false;
  let flightVersion = 0;
  let zooming = false;
  const initial = new URLSearchParams(location.search);
  let earthLink = initial.get('view') !== 'sky' && !initial.has('fly') && !initial.has('wall');
  let cloudLink = earthLink && !initial.has('sat') && !initial.has('site') && initial.get('clouds');
  const linkedFrame = earthLink && initial.get('frame')?.toLowerCase();
  if (linkedFrame === 'eci' || linkedFrame === 'ecef') selectFrame(linkedFrame === 'eci');
  else {
    try { selectFrame(localStorage.getItem('orbital-frame') === 'eci'); }
    catch { selectFrame(false); }
  }

  function setZoom(value) {
    if (zooming === value) return;
    zooming = value;
    zoomChart(value);
  }

  function cancelApproach(){
    if(!controls.approach)return;
    controls.approach.fade.cancel();
    controls.approach=null;
    scene.cancelModel();
  }

  function steer(horizontal, vertical, zoom = 0) {
    if (shell.dataset.phase !== 'orbit') return;
    cancelApproach();
    if ((horizontal || vertical) && !tap) followFootprint(false);
    cloudLink = false;
    interactiveUntil = performance.now() + 850;
    if (isFlat()) {
      if (zoom) world.zoom(Math.exp(-zoom));
      else world.pan(-horizontal * 480, -vertical * 480);
      return;
    }
    if (globe && controls.sites?.steer(horizontal,vertical,zoom)) return;
    if (globe && zoom<0 && controls.zoom < MIN_GLOBE_ZOOM + 0.20 && controls.sites?.zoomNearest()) return;
    directUntil = pointers.size || Math.abs(zoom) <= 0.5 ? performance.now() + 650 : 0;
    const sensitivity = globe ? clamp(Math.exp(controls.zoom) * 0.77, 0.00019, 1.0) : 1;
    if(horizontal||vertical||zoom)studioView?.release();
    orbit.drag(horizontal * sensitivity, vertical * sensitivity);
    targetZoom = globe ? clamp(targetZoom + zoom, MIN_GLOBE_ZOOM, 3.62) : clamp(targetZoom + zoom, -0.82, 1.04);
    if (globe) wideStatus();
    controls.manual = true;
    reset.hidden = false;
  }

  function resetView() {
    followFootprint(false);
    if (isFlat()) { world.reset(); return; }
    directUntil = 0;
    if (globe && controls.sites?.selected) selectRecord(null);
    cloudLink = false;
    interactiveUntil = performance.now() + 1050;
    if (globe) orbit.aim(globeRotation(globeHome.yaw + frameAngle(), globeHome.pitch));
    else orbit.reset();
    targetZoom = 0;
    if (globe) wideStatus();
    controls.manual = false;
    reset.hidden = true;
  }
  moving.addEventListener('change', () => { if (moving.checked) resetView(); });

  function playbackStatus() {
    const rate = playbackRate();
    const live = isLive();
    get('orbit-mode').textContent = rate === 0 ? 'PREVIEW · PAUSED' : globe
      ? (!isFlat() && controls.inertial ? 'ECI' : 'ECEF') + ' · ' + (live ? (DISCONNECTED?'OFFLINE':'LIVE') : rate + '×')
      : live ? (DISCONNECTED?'OFFLINE':'LIVE ORBIT') : rate + '× TIME-LAPSE';
    get('orbit-mode').dataset.state = live ? 'live' : 'replay';
    get('globe-live').setAttribute('aria-pressed', String(live));
    get('globe-fast').setAttribute('aria-pressed', String(rate === 360));
    speed.setAttribute('aria-pressed', String(rate === 24));
    const label = !globe && !live ? 'Return to live' : '24× time-lapse';
    speed.querySelector('span').textContent = globe ? '24×' : label;
    speed.setAttribute('aria-label', label);
  }

  function resetSampling(earth) {
    flightVersion++;
    retryAt = 0;
    requestedView = null;
    requestedAt = lastUpdate = -Infinity;
    buffered = earth && playbackRate() > 1 ? globeBuffer(timeNow(), playbackRate()) : null;
    limitPlayback(buffered?.through);
  }

  function changeSpeed(rate) {
    if (rate === playbackRate() && (rate !== 1 || isLive())) return;
    setPlaybackRate(rate);
  }

  function clearView(value) {
    if(value)satellitePanel?.hide();
    if (value && get('site-browser').matches(':popover-open')) get('site-browser').hidePopover();
    if (search.matches(':popover-open')) search.hidePopover();
    if (sources.matches(':popover-open')) sources.hidePopover();
    if (value) {
      dismissRideTarget();
      map.show(false);
      analysis.show(false);
      stopPicking();
      get('world-layers').hidePopover();
    }
    shell.classList.toggle('clear-view', value);
    controls.instruments = !value;
    if (value) reticle.hidden = true;
    clean.setAttribute('aria-pressed', String(value));
    clean.setAttribute('aria-label', (value ? 'Show' : 'Hide') + (globe ? ' instruments' : ' instruments and orbit trails'));
    clean.title = value ? 'Show instruments (H)' : 'Clear view (H)';
    scene.setOverlays(!value);
    if (!value) scene.setViewLayers(controls.layers);
  }

  function toggleMap() {
    if (globe || shell.dataset.phase !== 'orbit') return;
    if (shell.classList.contains('clear-view')) clearView(false);
    map.show(!map.visible);
    lastUpdate = -Infinity;
  }

  let previousWeather;
  let previousMinute;
  let previousRate;
  function updateCloudReadout() {
    const data = scene.weather;
    const shadowLink = cloudLink === 'shadows';
    if (globe && shell.dataset.phase === 'orbit' &&
        (shadowLink ? data.status !== 'checking' : cloudLink === '1' && data.motion)) {
      cloudLink = false;
      findClouds(shadowLink);
    }
    const now = performance.now();
    const minute = Math.floor((data.serverTime + now - data.receivedAt) / 60000) || 0;
    const rate = playbackRate();
    if (data === previousWeather && minute === previousMinute && previousRate === rate) return;
    previousWeather = data;
    previousMinute = minute;
    previousRate = rate;
    cloudMode.querySelector('[value=estimate]').textContent = rate > 1 ? 'Follow time-lapse' : 'Estimate now';
    cloudMode.disabled = !data.motion;
    get('globe-clouds').hidden = !data.motion || data.cloudMode === 'observed';
    const { status, label, note, short } = cloudReadout(data, now, rate);
    const weather = get('orbit-weather');
    const weatherLabel = !DISCONNECTED && rate === 0 ? 'Latest weather · No forecast' : label;
    if (weather.textContent !== weatherLabel) weather.textContent = weatherLabel;
    weather.dataset.status = status;
    get('orbit-observations').textContent = note;
    get('map-cloud-age').textContent = short;
    get('map-clouds').title = label + '\n' + note;
    get('orbit-weather-credit').hidden = !data.revision;
  }

  function readouts(state, time) {
    const date = new Date(time);
    satellitePanel?.orbit(time,globe?state.focus:state);
    if(selectedRecord&&!selectedRecord[16]){
      const label=get('orbit-norad'),source=catalogCaption(selectedRecord,time,globe);
      if(label.textContent!==source)label.textContent=source;
    }
    const altitude = globe ? state.focus?.altitude : state.altitude;
    const footprint = controls.coverageElevation;
    const showPinned = isFlat() && !analysis.visible && !signalSettings && footprint != null && Number.isFinite(altitude);
    if (analysis.visible && (footprint == null || !Number.isFinite(altitude))) get('coverage-size').textContent = '—';
    if (coverage.hidden === showPinned) coverage.hidden = !showPinned;
    if (footprint != null && Number.isFinite(altitude)) {
      const { radiusKm, areaKm2, fraction } = coverageFootprint(altitude, footprint);
      const size = number.format(radiusKm) + ' km radius · ' + (fraction * 100).toFixed(2) + '% of Earth';
      if (showPinned) coverage.textContent = footprint + '° · ' + size + '  ×';
      if (analysis.visible) {
        get('coverage-size').textContent = size;
        get('coverage-size').title = number.format(areaKm2) + ' km² of spherical surface at the scene time';
      }
    }
    if (globe) {
      const spec = selectedRecord?.[16];
      const overlaps = !spec || trajectoryActions(selectedRecord, time, !!state.focus);
      const name = controls.sites?.selected?.name ?? selectedRecord?.[1] ?? (state.count == null ? 'Loading orbits…' : number.format(state.count) + (state.count === 1 ? ' object' : ' objects'));
      if (get('orbit-name').textContent !== name) get('orbit-name').textContent = name;
      if (spec && !state.focus) {
        get('globe-telemetry').textContent = !overlaps ? 'No trajectory in this scenario window'
          : activeAt(selectedRecord, time) ? 'Position unavailable' : 'Outside trajectory interval';
      } else if (isDeparture(selectedRecord, time)) {
        get('globe-telemetry').textContent = 'Illustrative departure · No orbital analysis';
      } else if (spec?.samples && time < spec.insertion) {
        get('globe-telemetry').textContent = 'Recorded ascent · ' + number.format(state.focus.altitude) + ' km';
      } else if (state.focus && controls.instruments) {
        const speed = state.focus.frameSpeed;
        const value = speed < 0.1 ? (speed * 1000).toFixed(1) + ' m/s' : speed.toFixed(2) + ' km/s';
        get('globe-telemetry').textContent = number.format(state.focus.altitude) + ' km · ' + value + (!isFlat() && controls.inertial ? ' ECI' : ' ECEF');
      }
    } else {
      showMotion(state.guidance);
      if (selectedRecord?.[16]?.samples) {
        const source = time < selectedRecord[16].insertion ? 'PROJECT · Recorded ascent' : identity(selectedRecord);
        if (get('orbit-norad').textContent !== source) get('orbit-norad').textContent = source;
      }
      get('orbit-altitude').textContent = `${state.altitude.toFixed(1)} km`;
      get('orbit-velocity').textContent = `${state.speed.toFixed(2)} km/s`;
      get('orbit-ground-track').textContent = `${degrees(state.latitude, 'N', 'S')} · ${degrees(state.longitude, 'E', 'W')}`;
    }
    get('orbit-time').textContent = `${timestamp.format(date).replace(',', '')} UTC`;
    get('orbit-time').dateTime = date.toISOString();
    updateCloudReadout();
    const flashes = scene.lightning;
    const available = flashes.state === 'live' || flashes.state === 'partial';
    const source = flashes.east && flashes.west ? 'GOES East + West' : flashes.east ? 'GOES East only' : 'GOES West only';
    const short = available ? (flashes.state === 'partial' ? 'Partial · ' : '') + flashes.delay + ' s delay'
      : ({ off: 'Off', checking: 'Checking', unavailable: 'No feed' })[flashes.state];
    get('orbit-lightning').textContent = short;
    get('orbit-lightning').dataset.status = flashes.state;
    get('lightning-note').textContent = available
      ? source + ' · ' + new Date(flashes.observed).toISOString().slice(11, 19) + ' UTC · ' + flashes.delay + ' s delay'
      : ({ off: 'Flashes are hidden.', checking: 'Checking NOAA observations…', unavailable: DISCONNECTED?'Lightning is unavailable offline.':'No current observations. Retrying automatically.' })[flashes.state];
    playbackStatus();
  }

  function compose(phase) {
    const departing = phase === 'departing';
    const orbiting = phase === 'orbit';
    if (phase === 'boarding' || phase === 'pullback') {
      windowLayer.style.opacity = '1';
      shell.style.setProperty('--orbit-hud', phase === 'boarding' ? glide(progress,.66,.97) : 1-glide(progress,0,.22));
      return;
    }
    const focus = departing ? glide(progress,0,.5) : 0;
    const opacity = orbiting ? 1 : departing ? (globe?glide(progress,0,.58):glide(progress,.19,.52)) : 1-glide(progress,.55,.94);
    setZoom(!globe && departing && opacity < 1 && !reducedMotion.matches);
    if (!globe && departing && opacity < 1) {
      const x = center.x * window.innerWidth;
      const y = center.y * window.innerHeight;
      ground.style.transformOrigin = `${x}px ${y + window.scrollY}px`;
      ground.style.transform = `translate(${(window.innerWidth * 0.5 - x) * focus}px, ${(window.innerHeight * 0.5 - y) * focus}px) scale(${Math.pow(4.2,focus)})`;
    } else if (ground.style.transform) {
      ground.style.transform = '';
      ground.style.transformOrigin = '';
    }
    windowLayer.style.opacity = String(opacity);
    shell.style.setProperty('--orbit-hud', departing ? glide(progress,.60,.97) : orbiting ? 1 : 1-glide(progress,0,.20));
  }

  function currentCamera(inertial=!!controls.inertial){
    const rotation=globe&&inertial!==!!controls.inertial?orbit.rebased(inertial?controls.sidereal:-controls.sidereal):orbit.current;
    return {view:layerView(),...cameraAngles(rotation),rotation:rotation.toArray(),zoom:controls.zoom,band:controls.band,
      inertial,...(world?.pose?{map:world.pose}:{})};
  }
  function cameraChoices(){
    return [{name:'Current camera',camera:currentCamera()},...(studioView?.cameraChoices?.()??[])].filter(({camera:c})=>
      c.view===layerView()&&(c.view==='map'?c.map:c.rotation));
  }
  function applyCameraKey(camera){
    if(camera.view==='map'){world?.restore(camera.map);return;}
    if(controls.inertial!==camera.inertial)selectFrame(camera.inertial);
    orbit.aim(new Quaternion().fromArray(camera.rotation),true);
    controls.targetZoom=controls.zoom=targetZoom=camera.zoom;
    controls.manual=true;
  }
  let captureJob,mapOutput,exporting=false;
  // Share the live renderer's warmup with exports. Canceling a capture
  // releases the waiter immediately without stopping the visible globe.
  async function readyForCapture(view,signal){
    signal?.throwIfAborted();
    const wait=view==='globe'||view==='ride'?scene.fullQuality():scene.ready;
    if(!signal)return wait;
    let stop;
    const canceled=new Promise((_,reject)=>{
      stop=()=>reject(signal.reason);
      signal.addEventListener('abort',stop,{once:true});
    });
    try{await Promise.race([wait,canceled]);}
    finally{signal.removeEventListener('abort',stop);}
  }
  function exportPresentation(options,hooks={}){
    return catalogUpdates.hold(async()=>{
      if(!scenarioWindow())await groups.ready();
      return exportFrames(options,hooks);
    });
  }
  async function exportFrames(options,hooks){
    if(paths.canceled)throw Error('Resume paths before exporting this view.');
    const {signal}=hooks;
    if(exporting||motion||shell.hidden)throw Error('Open the viewer and wait for the transition to finish.');
    const riding=!globe,source=riding&&selectedRecord;
    const project=scenarioWindow(),restoreTime=timeNow(),rate=playbackRate(),live=isLive(),map=isFlat();
    const initial=currentCamera(),manual=controls.manual,following=controls.followFootprint;
    const view=activeWindow(project),windowId=view?.id;
    // Captures must never bake in preview shading.
    await readyForCapture(initial.view,signal);
    const verifyPins=!project&&pins.status().total?await pins.ready(signal):null;
    if(map&&controls.instruments)await world.readyLines(controls.layers,controls.display,signal);
    if(exporting||motion||shell.hidden||project!==scenarioWindow()||initial.view!==layerView())throw Error('The source changed while loading catalog pins.');
    const w=canvas.clientWidth,h=canvas.clientHeight;
    let settings=captureSettings(options),startTime=restoreTime,checkpoint;
    if(hooks.recovery){
      const driver=studioView?.cameraDriver?.();
      const dynamic=driver||following||riding&&!manual;
      checkpoint=await movieSource(hooks,settings,startTime,project,{
        kind:(view?'Studio ':'Live ')+initial.view,width:w,height:h,camera:dynamic?null:initial,
        context:{windowId,driver,follow:!!following,selected:selectedRecord?.[0],layers:controls.layers,
          catalogVersion:!project&&groups.status().automatic?groups.status().version:undefined,
          display:controls.display,pinned:verifyPins?pins.project?.records:undefined,graphics:view?.graphics,bindings:view?.bindings,tracks:view?.tracks,
          observer:[observer?.latitude,observer?.longitude,observer?.heightKm],band:initial.band}
      });
      ({settings,startTime}=checkpoint);
      if(exporting||motion||shell.hidden||project!==scenarioWindow()||initial.view!==layerView())throw Error('The source changed while opening the movie.');
    }
    const {width,height}=settings;
    const sameSource=()=>riding!==globe&&(!riding||source===selectedRecord)&&map===isFlat()&&
      project?.id===scenarioWindow()?.id&&windowId===activeWindow(scenarioWindow())?.id;
    const plan=presentationPlan(settings,Math.round(startTime),project);
    for(const {shot,name} of plan.clips){
      if(shot.from&&shot.from.view!==initial.view)throw Error(name+' needs the '+shot.from.view+' view.');
    }
    let posed=false;
    function restoreCamera(){
      if(!posed)return;
      applyCameraKey(initial);controls.manual=manual;controls.followFootprint=following;posed=false;
    }
    const fitMap=map&&settings.fit==='map';
    const fit=extent=>Math.min(width/Math.min(extent.w,extent.width),height/Math.min(extent.h,extent.width/2));
    // Reserve once at the widest map extent. Animate crop bounds without
    // reallocating the WebGL drawing buffer on every frame of a zoom.
    const factor=fitMap?fit(settings.format==='webm'?mapWindow(w,h):world.pathMap):
      (settings.fit==='crop'?Math.max:Math.min)(width/w,height/h);
    const ratio=Math.max(1,factor,window.devicePixelRatio||1);
    presentationBudget(settings,Math.ceil(w*ratio),Math.ceil(h*ratio));
    dismissRideTarget();
    controls.capturing=exporting=true;
    // Hold the map raster scale between movie frames while encoding.
    mapOutput=map?{factor,settings}:null;
    const aborted=()=>new DOMException('Presentation canceled.','AbortError');
    const cancel=()=>{captureJob?.reject(aborted());captureJob=null;};
    let resized=false;
    const checkSource=()=>sameSource()&&!motion&&!shell.hidden&&canvas.clientWidth===w&&canvas.clientHeight===h;
    signal?.addEventListener('abort',cancel);
    try{
      return await encodeViewer(settings,startTime,project,{...hooks,checkpoint,frameCamera:()=>currentCamera()},async(output,time,{clip,fraction})=>{
        verifyPins?.();
        if(!checkSource())throw Error('The source viewer changed during capture.');
        if(!resized){resized=true;scene.captureResolution(Math.max(1,factor));}
        const camera=shotCamera(clip.shot,fraction)??checkpoint?.camera;
        if(camera){posed=true;controls.followFootprint=null;}
        else restoreCamera();
        setPlaybackRate(0,time);
        const report=await new Promise((resolve,reject)=>{
          captureJob={time,output,settings,factor,camera,checkSource,fit:fitMap?fit:null,resolve,reject,report:!!hooks.onFrame&&settings.annotations};
          lastUpdate=requestedAt=-Infinity;nextRender=0;
        });
        verifyPins?.();
        return report;
      });
    }finally{
      signal?.removeEventListener('abort',cancel);
      captureJob=mapOutput=null;controls.capturing=exporting=false;
      if(sameSource()&&!shell.hidden)restoreCamera();
      paths.invalidate();
      pathCanvas.width=pathCanvas.height=1;
      if(resized)scene.captureResolution(null);
      if(project?.id===scenarioWindow()?.id){
        setPlaybackRate(rate,live?undefined:restoreTime);
        if(project)document.dispatchEvent(new Event('studio-clock-restored'));
      }
    }
  }
  function presentFrame(time){
    if(!captureJob)return;
    if(paths.canceled){captureJob.reject(Error('Resume paths before exporting this view.'));captureJob=null;return;}
    if(!captureJob.checkSource()){captureJob.reject(Error('The source viewer changed during capture.'));captureJob=null;return;}
    if(geometryError){captureJob.reject(geometryError);captureJob=null;return;}
    if(geometryPending)return;
    if(Math.abs(time-captureJob.time)>1||!pathProgress.hidden&&pathProgress.textContent.includes('unavailable')){
      captureJob.reject(Error('The clock changed or a requested path was unavailable.'));captureJob=null;return;
    }
    if((globe||controls.instruments)&&(busy||!requestedView||requestedTime!==captureJob.time)||!pathProgress.hidden)return;
    const job=captureJob;
    captureJob=null;
    try{
      const projection=isFlat()?world.pathMap:null;
      if(depthBatch&&job.settings.background==='transparent')depthBatch.transparent(pathCanvas.getContext('2d'));
      const packed=compositeViewer(job.output,canvas,job.settings,job.fit?job.fit(projection):job.factor,projection,job.settings.annotations,false,
        globe&&controls.instruments?c=>markers.transparent(c,!!projection,world,scene):undefined);
      job.resolve(job.report?screenText.snapshot(true,packed):null);
    }catch(e){job.reject(e);}
  }
  function sampleCatalog(now, time, trails) {
    if ((!globe && !controls.instruments) || busy || now < retryAt) return;
    const mapTrailSeconds = globe && isFlat() && trails && controls.layers?.satellites !== false && controls.display.trailPixels > 0 &&
      controls.display.trailOpacity > 0 ? controls.display.trailSeconds : 0;
    if (globe && requestedView && requestedView.mapTrailSeconds !== mapTrailSeconds) resetSampling(true);
    if (buffered) {
      // Fill ahead one worker job at a time. A delayed reply is still the
      // correct endpoint because its epoch belongs to the simulation clock.
      time = buffered.next;
      if (time == null) return;
    } else if (now - requestedAt < 400) return;
    const view = scene.view();
    if (!view) return;
    if(!globe)view.trailSeconds=controls.display.trailSeconds;
    else view.mapTrailSeconds=mapTrailSeconds;
    const turned = !globe && requestedView && view.forward.reduce((sum, value, i) => sum + value * requestedView.forward[i], 0) < 0.954;
    const moved = !globe && requestedView && Math.hypot(...view.position.map((value, i) => value - requestedView.position[i])) > 0.044;
    if (!buffered && requestedView && !turned && !moved && Math.abs(time - requestedTime) < 7200) return;
    requestedAt = now;
    requestedTime = time;
    requestedView = view;
    const version = flightVersion;
    busy = true;
    loadObjects({ time, satelliteId, view, trails }).then(snapshot => {
      if (version !== flightVersion || shell.hidden) return;
      if (buffered) {
        buffered.push(snapshot);
        limitPlayback(buffered.through);
      } else scene.setObjects(snapshot);
    }).catch(error => {
      if (version !== flightVersion) return;
      requestedView = null;
      if(captureJob){captureJob.reject(error);captureJob=null;}
      retryAt = performance.now() + 500;
      console.warn('Orbital catalog frame unavailable', error);
    }).finally(() => { busy = false; });
  }

  function finish() {
    dismissRideTarget();
    satellitePanel?.select('orbit',null);
    scene.cancelModel();
    pendingSwap?.(false);pendingSwap=null;
    dissolve?.cancel();preload?.cancel();
    controls.trip=controls.approach=null;
    if(screenText.waiting())screenText.present(Error('The viewer closed before readouts rendered.'));
    paths.clear();pathCanvas.width=pathCanvas.height=1;
    captureJob?.reject(Error('Viewer closed during capture.'));captureJob=null;
    stopPicking();
    analysis.show(false);
    world?.show(false);
    pin.hidden = true;
    hideSites();
    cloudLink = false;
    resetSampling(false);
    map.show(false);
    scene.end();
    pointers.clear();
    cancelAnimationFrame(frame);
    frame = 0;
    motion = null;
    satelliteId = null;
    clearFootprint();
    selectionVersion++;
    globeView = null;
    reticle.hidden = true;
    clearView(false);
    shell.hidden = true;
    delete shell.dataset.phase;
    wakeSky();
    ground.inert = false;
    ground.style.transform = ground.style.transformOrigin = '';
    setZoom(false);
    if (restoreFocus?.isConnected && !restoreFocus.hidden) restoreFocus.focus({ preventScroll: true });
  }

  function animate(now) {
    frame = 0;
    if (document.hidden || !scene.drawable) return;
    const transitioning = Boolean(motion);
    const active = transitioning || controls.approach || playbackRate() > 1 || now < interactiveUntil;
    const cap = frameRate.value === 'auto' ? (active ? 60 : 30) : Number(frameRate.value);
    if (cap !== lastCap) {
      nextRender = 0;
      lastCap = cap;
    }
    const interval = cap ? 1000 / cap : 0;
    const idle=studioView&&globe&&!isFlat()&&!playbackRate()&&!active&&!pointers.size&&
      !captureJob&&!pendingSwap&&!screenText.waiting()&&frameRate.value==='auto'&&
      nextRender!==0&&signalTime===timeNow();
    const due=!interval||now+0.4>=nextRender;
    if (deferIdleFrame(now,idle,due) || !due) {
      frame = requestAnimationFrame(animate);
      return;
    }
    // Accumulate the intended deadlines so a 60 fps cap works on a 144 Hz
    // display. Drop missed frames after a stall instead of catching up.
    nextRender = interval && now - nextRender < interval ? nextRender + interval : now + interval;
    if(controls.approach) {
      // If the network is slow, settle gently into the approach while we
      // wait. Resume at the last rendered point, never jump to catch up.
      const prep=controls.approach;
      const t=Math.max(0,now-prep.at)/boardingMs;
      prep.progress=t<.14?t:.14+.10*(1-Math.exp(-10*(t-.14)));
    }
    if (motion) {
      progress = advanceFlight(motion,now,reducedMotion.matches);
      if (progress === 1) {
        if (shell.dataset.phase === 'returning') { finish(); return; }
        const lift = shell.dataset.phase === 'pullback' ? controls.trip : null;
        shell.dataset.phase = 'orbit';
        motion = null;
        controls.trip = null;
        if (lift) launchEarth(observer,null,lift.flat,null,false,true);
        if (!globe && openMapOnArrival) {
          openMapOnArrival = false;
          toggleMap();
        }
        if (!document.querySelector('dialog[open], :popover-open')) {
          const focus = isFlat() ? get('world-map') : globe || !controls.instruments ? canvas : back;
          focus.focus({ preventScroll: true });
        }
      }
    }
    const dt = clamp(now - lastControlTime, 0, 150);
    lastControlTime = now;
    // Follow fingers closely and ease wheel steps over a few frames.
    // Keep the cinematic response for searches, resets and wide-view cuts.
    const lag = pointers.size ? 24 : now < directUntil ? 48 : 110;
    const follow = reducedMotion.matches ? 1 : 1 - Math.exp(-dt / lag);
    orbit.follow(follow);
    if (!globe && !controls.manual) {
      // Older ride bookmarks carry yaw and pitch relative to the chase shot.
      controls.yaw = approach(controls.yaw, 0, follow);
      controls.pitch = approach(controls.pitch, 0, follow);
    }
    controls.zoom = approach(controls.zoom, targetZoom, follow);
    controls.targetZoom = targetZoom;
    controls.steering = pointers.size > 0 || now < directUntil;
    // Studio's timeline and linked panes use integer milliseconds. Sample
    // the entire moving frame at that instant without rounding the master
    // clock or a paused sub-millisecond event selected by the analyst.
    const instant=timeNow();
    const time=studioView&&playbackRate()?Math.round(instant):instant;
    if (!globe && !canRide(selectedRecord, time)) {
      // Time may advance past a short file during the sky-to-orbit
      // transition or jump back into an illustrative departure.
      if (shell.dataset.phase === 'returning') { finish(); return; }
      if (motion) {
        motion = null;
        controls.trip = null;
        shell.dataset.phase = 'orbit';
        ground.style.transform = ground.style.transformOrigin = '';
        setZoom(false);
      }
      const current = selectedRecord;
      launchEarth(observer, null, !!globeView?.flat);
      if (current !== selectedRecord) selectRecord(current);
    }
    if (globe) controls.sidereal = rotationAt(time);
    try {
      const phase = shell.dataset.phase;
      const trails = controls.layers?.trails ?? showTrails();
      controls.stationPose=null;
      controls.orbitStyle=studioView?.track(selectedRecord?.[0]??satelliteId);
      if(studioView&&globe&&phase==='orbit'&&scenarioWindow()?.workspace){
        try{
          controls.stationPose=studioView.frame({scene,canvas,time,now,observer,rate:playbackRate(),world:isFlat()?world:null,controls,orbit});
        }catch(error){
          studioView.error(error);studioView=null;
        }
      }
      if(captureJob?.camera&&captureJob.checkSource()){
        controls.stationPose=null;
        applyCameraKey(captureJob.camera);
      }
      const intervalData = buffered?.advance(time);
      if (intervalData) scene.setObjects(intervalData);
      const inOrbit = time >= (selectedRecord?.[16]?.insertion ?? -Infinity);
      controls.coverageElevation = !inOrbit ? null : analysis.visible ? analysis.elevation : pinnedElevation;
      controls.footprint = inOrbit ? signalSettings : null;
      const drawPaths=globe&&controls.instruments&&controls.layers?.track!==false&&controls.layers?.satellites!==false;
      const pathProject=scenarioWindow();
      controls.customTrace=drawPaths&&paths.prepare(pathProject??pins.project,activeWindow(pathProject),selectedRecord,controls.display);
      const state = isFlat()
        ? world.render(observer, time, controls, now, trails, playbackRate() > 1,mapOutput)
        : scene.render(observer, time, phase, progress, controls, now, trails, interval, playbackRate() > 1);
      if (!state) throw new Error('The orbital elements could not place this satellite above Earth.');
      signalFrame = state.footprint;
      signalState = inOrbit ? (globe ? state.focus : state) : null;
      signalTime = time;
      sampleCatalog(now, time, trails);
      const streaks=trails&&controls.instruments&&markers.hasTrails&&(globe||phase==='orbit')?
        markerTrails(controls.display,isFlat()?world.pathMap:null,scene.pathCamera,canvas.clientWidth,canvas.clientHeight,globe&&controls.inertial):null;
      const captions=[];
      const pathContext=paintPaths(time,drawPaths,streaks&&!markers.pooled,captions,!globe&&phase==='orbit'?state.position:null);
      if (globe) {
        const projected = controls.instruments && (analysis.visible || picking || (isFlat() && pinnedElevation != null)
          || (signalFrame && !scenarioWindow()?.workspace))
          ? (isFlat() ? world.project(observer) : scene.projectEarth(observer)) : null;
        if (projected) pin.style.transform = 'translate(' + projected.x + 'px,' + projected.y + 'px)';
        if (pin.hidden === !!projected) pin.hidden = !projected;
        reticle.hidden = !state.mark;
        if (state.mark) reticle.style.transform = 'translate(' + state.mark.x + 'px,' + state.mark.y + 'px)';
      } else if (rideTarget) {
        const {id,bound}=rideTarget;
        const position=bound&&studioView?.markerPose?.('sat:'+id,time)?.fixed;
        const mark=bound?(position&&scene.projectSatellite(position)):scene.projectRide(id);
        reticle.hidden=!mark;
        if(mark)reticle.style.transform='translate('+mark.x+'px,'+mark.y+'px)';
        if(rideTarget.record&&!rideTarget.loading)updateTargetStatus(time);
      }
      // Keep panel decisions on the same frame as their markers, including
      // single-millisecond seeks. Leave routine HUD statistics throttled.
      const display=controls.instruments?controls.display:null;
      const changed=time!==lastPanelTime;
      if(plotsPending||captureJob||screenText.waiting()||previousDisplay!==display||now-lastUpdate>=160||
        changed&&!playbackRate()||display?.textVisible&&display.blocks.some(b=>b.visible&&
          (b.panel?.object||changed&&(b.when||b.panel?.condition)))){
        const project=scenarioWindow();
        const readSubject=studioView?id=>studioView.plotPose?.subject?.(id,time):
          liveGeometry.readouts(selectedRecord,observer,time,pins.rows);
        plotsPending=screenText(display,{time,project,capturing:!!captureJob,
          captureSurface:captureJob&&{canvas,job:captureJob,map:isFlat()?world.pathMap:null},
          readSubject,live:!studioView,observerName:observer?.label,
          sampleSelected:studioView?.plotPose&&((key,t)=>selectedRecord?studioView.plotPose('sat:'+selectedRecord[0],t)?.[key]:undefined),view:activeWindow(project),showPaths:drawPaths&&paths.active,editBinding:studioView?.editBinding,projection:isFlat()?'2D map':globe?'3D globe':'Ride',
          focus:globe?state.focus:state,record:selectedRecord,inertial:globe&&!isFlat()&&controls.inertial,count:state.count,rate:playbackRate(),
          projectPoint:id=>readoutPosition(id,time,state,readSubject),savePanel},studioView?.field);
        lastPanelTime=time;previousDisplay=display;
      }
      const layout=markers.paint(time,globe&&controls.instruments,isFlat(),world,scene,studioView?.appearance,state.focus,studioView?.markerPose,
        Math.max(captureJob?.factor??0,window.devicePixelRatio||1),
        !globe&&controls.instruments&&phase==='orbit'&&studioView?satelliteId:null,streaks,pathContext,captureJob,paths.events);
      const coordinates=isFlat()&&world.hasCoordinates;
      if((coordinates||pathContext&&(captions.length||paths.events.size))&&captureJob?.settings.annotations!==false){
        const space=layout??captionSpace(canvas,screenText.root,controls.display,get('studio'),captureJob,isFlat()?world.pathMap:null,paths.events);
        if(pathContext)paintCaptions(pathContext,captions,space,1,isFlat()?world.pathMap:null,paths.events);
        if(coordinates)world.captions(controls.display,space);
      }
      if (now - lastUpdate >= 160) {
        readouts(state, time);
        if (map.visible) map.paint(state, time, observer);
        lastUpdate = now;
      }
      if (map.visible) map.drawFlashes(now);
      if(captureJob&&(!plotsPending||!captureJob.settings.annotations))presentFrame(time);
      if (transitioning) compose(phase);
      if (phase==='pullback'&&controls.trip?.flat&&progress>=.89&&!controls.trip.captured) {
        controls.trip.captured=true;
        holdProjection();
      }
      if(pendingSwap){
        const swap=pendingSwap;pendingSwap=null;
        swap(true);
      }
      if(screenText.waiting())screenText.present();
    } catch (error) {
      finish();
      console.error('Orbital view could not render', error);
      onError(error.message || 'The orbital view could not render.');
      return;
    }
    frame = requestAnimationFrame(animate);
  }

  function transition(phase,trip=null) {
    controls.trip=trip;
    shell.classList.toggle('initial-globe',phase==='departing'&&globe&&earthLink);
    const duration=phase==='boarding'?boardingMs:phase==='pullback'?1370:
      phase==='returning'?(globe?1110:1460):globe?(trip?.station?1160:740):1580;
    motion = { duration: reducedMotion.matches ? 0 : duration, headStart:trip?.progress??0 };
    nextRender=0;
    progress = 0;
    shell.dataset.phase = phase;
    if(phase==='boarding')shell.style.setProperty('--orbit-hud',0);
    if (phase === 'returning') {
      windowLayer.style.opacity = '1';
      wakeSky();
    }
    if (!frame) frame = requestAnimationFrame(animate);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      deferIdleFrame(0,false);
      cancelAnimationFrame(frame);
      frame = 0;
    } else if (!shell.hidden && !frame) {
      nextRender = 0;
      frame = requestAnimationFrame(animate);
    }
  });

  function wideStatus() {
    const far = targetZoom >= 1.45;
    if (wide.getAttribute('aria-pressed') === String(far)) return;
    wide.setAttribute('aria-pressed', String(far));
    wide.querySelector('span').textContent = far ? 'Near Earth' : 'Wide view';
    wide.title = far ? 'Frame Earth and low orbits' : 'Frame the geosynchronous belt';
  }

  function setMode(earth) {
    dismissRideTarget();
    satellitePanel?.closeView('sky');
    if (!earth) followFootprint(false);
    analysis.show(false);
    stopPicking();
    pin.hidden = coverage.hidden = true;
    if (!earth) hideSites();
    selectionVersion++;
    pointers.clear();
    tap = null;
    map.show(false);
    globe = earth;
    resetSampling(earth);
    get('globe-live').hidden = get('globe-fast').hidden = !earth;
    playbackStatus();
    shell.classList.toggle('globe-mode', earth);
    get('globe-tools').hidden = get('globe-legend').hidden = !earth;
    get('globe-selection').hidden = reticle.hidden = true;
    canvas.setAttribute('aria-label', earth
      ? 'Drag or use arrows to rotate Earth. Scroll, pinch or use plus and minus to zoom. Tap an object to select it.' : rideLabel);
    if (!earth) setProjection(false);
    scene.begin(earth,!shell.hidden);
    applyFlightSettings();
  }

  function selectRecord(record) {
    controls.sites?.clear();
    if (selectedRecord?.[0] !== record?.[0]) {
      scene.cancelModel();
      pinnedElevation = null;
      clearFootprint();
    }
    coverage.hidden = true;
    selectedRecord = record;
    satellitePanel?.select('orbit',record);
    selectionChanged();
    if (analysis.visible) analysis.update();
    satelliteId = record?.[0] ?? null;
    controls.selected = Boolean(record);
    if (record) scene.setRecord(record);
    get('globe-selection').hidden = !record;
    get('orbit-norad').textContent = record ? identity(record) + (record[14] && record[14] !== 'unknown' ? ' · ' + record[14] : '') : bandNames[controls.band];
    const spec = record?.[16];
    get('globe-reticle').style.borderColor = spec?.color || '';
    get('globe-path-key').style.setProperty('--satellite-color', spec?.color || '#ffc463');
    get('globe-telemetry').textContent = '';
    frameHint();
    const time = timeNow();
    trajectoryActions(record, time, activeAt(record, time));
    fly.disabled = false;
    fly.textContent = 'Fly alongside ↗';
    if(record&&!fly.hidden&&globe)scene.prefetchModel(record);
    lastUpdate = -Infinity;
  }

  function aimAt(record, fit = false) {
    if (!activeAt(record, timeNow())) return true;
    if (!fit && controls.followFootprint && selectedRecord?.[0] === record[0]) return true;
    if (fit) followFootprint(false);
    let fill,framing;
    const box=fit&&canvas.getBoundingClientRect();
    let docks=[];
    if (fit && activeWindow(scenarioWindow())) {
      const panels = document.querySelectorAll('#studio>header,#studio>footer,#st-tabs,#st-tree,#st-inspect,#st-plot'+
        (isFlat()?',#studio .sd-cam-status span:not(:empty),#studio .sd-equipment-status>*:not([hidden])':''));
      docks=Array.from(panels,n=>n.getBoundingClientRect());
      fill = orbitFitFraction(box,docks);
    }
    if(isFlat()){
      if(fit)framing={box,panels:docks,display:controls.display,style:controls.orbitStyle,
        custom:record===selectedRecord&&controls.customTrace,bounds:paths.mapBounds(record[0])};
      const result=world.centerSatellite(record,timeNow(),fit,null,framing);
      nextRender=0;lastUpdate=-Infinity;
      return result;
    }
    const point = scene.locate(record, observer, timeNow(), fit, fill);
    if (!point) {
      get('globe-hint').textContent = 'No position available for this object.';
      return false;
    }
    aimCamera(point);
    return true;
  }

  function findClouds(showShadows = false) {
    const point = scene.locateClouds(timeNow(),showShadows);
    if (!point) {
      get('orbit-observations').textContent = showShadows ? 'No suitable sunlit cloud edge in this scan.' : 'No sunlit cloud motion is available from the current scans.';
      return;
    }
    if (!activeWindow(scenarioWindow()) && (!liveLayers.globe.clouds || (showShadows && !shadows.checked))) {
      liveLayers.globe.clouds = true;
      if (showShadows) liveLayers.globe.shadows = true;
      saveLayers();
    }
    if (sources.matches(':popover-open')) sources.hidePopover();
    if (controls.sites?.selected) selectRecord(null);
    selectFrame(false);
    aimCamera(point);
    canvas.focus({ preventScroll: true });
  }

  function aimCamera(point) {
    followFootprint(false);
    directUntil = 0;
    cloudLink = false;
    // Take the shorter arc around Earth, then release the camera to its frame.
    orbit.aim(globeRotation(point.yaw + frameAngle(), point.pitch));
    targetZoom = clamp(point.zoom, MIN_GLOBE_ZOOM, 3.62);
    controls.manual = true;
    interactiveUntil = performance.now() + 1050;
    reset.hidden = false;
    wideStatus();
  }

  const sitesButton = get('globe-sites');
  let siteLayer, siteRequest = 0;
  function centerSite(site) {
    if (isFlat()) setProjection(false);
    analysis.show(false);
    // Point along the position vector, not the geodetic surface normal.
    const {x,y,z} = site.point;
    selectFrame(false);
    const yaw = Math.atan2(-z, x), pitch = Math.atan2(y, Math.hypot(x,z));
    // Preserve the current magnification on a wheel/pinch approach. Otherwise
    // the globe pulls back to regional scale before diving toward the site.
    const near = eyeAxis().dot(site.point) > .98 * site.point.length();
    aimCamera({yaw,pitch,zoom:near ? Math.min(-1.52,controls.zoom) : -1.52});
    interactiveUntil = performance.now() + 3200;
  }
  function hideSites() {
    siteRequest++;
    if (controls.sites?.selected) selectRecord(null);
    controls.sites?.hide();
    controls.sites = null;
    sitesButton.setAttribute('aria-pressed', 'false');
    sitesButton.title = 'Show launch sites';
  }
  async function showSites(id, browse = false) {
    followFootprint(false);
    const request = ++siteRequest;
    sitesButton.setAttribute('aria-pressed', 'true');
    sitesButton.title = 'Hide launch sites';
    try {
      siteLayer ??= import('./spaceports.mjs').then(module =>
        module.createSpaceports(() => selectGlobe(null), centerSite));
      const layer = await siteLayer;
      if (request !== siteRequest || !globe) return;
      controls.sites = layer;
      layer.show(id);
      if (browse) get('site-browser').showPopover();
    } catch (error) {
      siteLayer = null;
      if (request !== siteRequest) return;
      hideSites();
      get('globe-hint').textContent = 'Launch sites unavailable. Try Sites again.';
      console.error(error);
    }
  }
  flightButton(sitesButton, () => {
    showWorld();
    analysis.show(false);
    if (sitesButton.getAttribute('aria-pressed') === 'true') hideSites();
    else void showSites(null, true);
  });
  flightButton(get('site-sky'), () => {
    const site = controls.sites?.selected;
    if (!site) return;
    const [longitude, latitude] = site.coordinates;
    openLocation('sky', { label: site.name, longitude, latitude });
  });

  async function selectGlobe(id, locate = false, fit = false) {
    const version = ++selectionVersion;
    // Replace the selection in one step so open inspectors follow it.
    if (!id) { selectRecord(null); return; }
    try {
      const record = await loadRecord(id);
      if (version !== selectionVersion) return;
      if (!record) throw new Error('This object left the catalog.');
      if (locate) {
        if (!aimAt(record, fit)) return;
        setBand(0);
      }
      selectRecord(record);
      if(document.body.classList.contains('studio-open'))document.dispatchEvent(new CustomEvent('studio-pick',{detail:record}));
    } catch (error) {
      if (version === selectionVersion) get('globe-hint').textContent = error.message;
    }
  }

  // Preview a destination independently of the spacecraft being ridden.
  // Its telemetry, model, ground track and return view remain authoritative
  // until the new model and its trajectory are both ready.
  function dismissRideTarget() {
    if(!rideTarget)return;
    satellitePanel?.select('target',null);
    rideTarget=null;
    scene.cancelModel();
    if(targetCard.contains(document.activeElement))canvas.focus({preventScroll:true});
    targetCard.hidden=reticle.hidden=true;
    reticle.style.borderColor='';
  }

  function updateTargetStatus(time) {
    const {record}=rideTarget;
    const ready=canRide(record,time);
    if(ready===rideTarget.ready)return;
    rideTarget.ready=ready;
    targetFly.disabled=!ready;
    const band=record[14]&&record[14]!=='unknown'?' · '+record[14]:'';
    targetInfo.textContent=ready?identity(record)+band:'Outside orbital trajectory';
    if(ready)scene.prefetchModel(record);
  }

  async function selectRideTarget(id,bound=false) {
    if(globe||exporting||!controls.instruments||shell.dataset.phase!=='orbit')return;
    dismissRideTarget();
    if(!id||String(id)===String(satelliteId))return;
    const target=rideTarget={id,bound};
    targetCard.hidden=false;
    targetName.textContent='Satellite '+id;
    targetInfo.textContent='Reading trajectory…';
    targetFly.disabled=true;
    targetFly.textContent='Fly alongside ↗';
    try {
      const record=await loadRecord(id);
      if(rideTarget!==target)return;
      if(!record||String(record[0])!==String(id))throw Error('This satellite left the catalog.');
      target.record=record;
      satellitePanel?.select('target',record);
      targetName.textContent=record[1];
      reticle.style.borderColor=record[16]?.color||'';
      updateTargetStatus(timeNow());
    } catch(error) {
      if(rideTarget===target)targetInfo.textContent=error.message;
    }
  }

  async function flyToRideTarget() {
    const target=rideTarget,record=target?.record;
    if(!record||targetFly.disabled||exporting||globe||shell.dataset.phase!=='orbit')return;
    updateTargetStatus(timeNow());
    if(!target.ready)return;
    target.loading=targetFly.disabled=true;
    targetFly.textContent='Loading…';
    try {
      const label=await scene.prepareModel(record,async()=>{
        // Freeze the last complete source frame immediately before the swap.
        // A canceled load, seek past the end of an ephemeris or changed
        // selection must never replace the visible craft.
        if(target!==rideTarget||!(await outgoingFrame())||target!==rideTarget)
          throw new DOMException('Transfer canceled','AbortError');
        if(!canRide(record,timeNow()))throw Error('Outside orbital trajectory');
      });
      if(target!==rideTarget)return;
      const start=currentPose(),manual=controls.manual&&currentCamera();
      openMapOnArrival=map.visible;
      startRide(record,label);
      if(manual){
        applyCameraKey(manual);
        controls.yaw=manual.yaw;
        controls.pitch=manual.pitch;
        reset.hidden=false;
      }
      transition('boarding',{start});
      if(studioView)document.dispatchEvent(new CustomEvent('studio-pick',{detail:record}));
    } catch(error) {
      if(target!==rideTarget)return;
      target.loading=false;
      target.ready=undefined;
      targetFly.textContent='Fly alongside ↗';
      updateTargetStatus(timeNow());
      if(error.name!=='AbortError')targetInfo.textContent=error.message;
    }
  }

  const findButton=get('globe-find'),orbitFilter=get('globe-search-orbit'),typeFilter=get('globe-search-type');
  const countLabel=get('globe-search-count'),prevPage=get('globe-search-prev'),nextPage=get('globe-search-next');
  const recent=[];
  let searchVersion=0,searchPage=0,highlight=-1,pickOnArrival=false;
  findButton.setAttribute('aria-controls',search.id);
  findButton.setAttribute('aria-haspopup','dialog');
  findButton.setAttribute('aria-expanded','false');
  findButton.setAttribute('aria-keyshortcuts','/');
  function openSearch() {
    // Keep the current camera, ride and selection intact until a result is chosen.
    if(search.matches(':popover-open'))return;
    query.value=orbitFilter.value=typeFilter.value='';
    search.showPopover({source:findButton});
    query.focus();
    find();
  }
  findButton.addEventListener('click',openSearch);
  function highlightResult(index){
    const list=results.children;
    if(list[highlight])list[highlight].setAttribute('aria-selected','false');
    highlight=index;
    if(!list[index]){query.removeAttribute('aria-activedescendant');return;}
    const button=list[index];
    button.setAttribute('aria-selected','true');
    query.setAttribute('aria-activedescendant',button.id);
    button.scrollIntoView({block:'nearest'});
  }
  async function find(page=0){
    const version=++searchVersion;
    pickOnArrival=false;
    results.replaceChildren();
    highlightResult(-1);
    results.setAttribute('aria-busy','true');
    prevPage.disabled=nextPage.disabled=true;
    countLabel.textContent='Searching…';
    try{
      const data=await findObjects({query:query.value,orbit:orbitFilter.value,type:typeFilter.value,page,recent});
      if(version!==searchVersion||!search.matches(':popover-open'))return;
      const {items,total,first}=data;
      searchPage=data.page;
      countLabel.textContent=total?(first+1)+'–'+(first+items.length)+' of '+number.format(total):'0 matches';
      prevPage.disabled=first===0;
      nextPage.disabled=first+items.length>=total;
      if(!total)results.textContent='No matching objects. Change the search or reset filters.';
      for(const [i,match] of items.entries()){
        const button=document.createElement('button');
        button.type='button';
        button.id='globe-match-'+i;
        button.tabIndex=-1;
        button.setAttribute('role','option');
        button.setAttribute('aria-selected','false');
        button.setAttribute('aria-posinset',String(first+i+1));
        button.setAttribute('aria-setsize',String(total));
        const label=document.createElement('b'),detail=document.createElement('span');
        label.textContent=match.name;
        const spec=scenarioWindow()?.records.find(row=>row[0]===match.id)?.[16];
        detail.textContent=spec?'Project · '+projectSource(spec):match.id+' · '+match.orbit;
        button.append(label,detail);
        button.addEventListener('click',()=>{
          recent.splice(0,recent.length,...[match.id,...recent.filter(id=>id!==match.id)].slice(0,6));
          search.hidePopover();
          const analyzing=analysis.visible;
          showWorld();
          if(analyzing&&!analysis.visible)analysis.show(true);
          (isFlat()?get('world-map'):canvas).focus({preventScroll:true});
          selectGlobe(match.id,true);
        });
        results.append(button);
      }
      results.scrollTop=0;
      if(pickOnArrival)results.querySelector('button')?.click();
    }catch{
      if(version===searchVersion){
        countLabel.textContent='Search unavailable';
        results.textContent='Check the catalog connection and try again.';
      }
    }finally{
      if(version===searchVersion)results.setAttribute('aria-busy','false');
    }
  }
  // A phone keyboard can cover the lower results without resizing the layout viewport.
  function fitSearch() {
    const viewport = window.visualViewport;
    const covered = viewport && viewport.scale === 1 && viewport.height < innerHeight - 100;
    search.classList.toggle('keyboard-open', !!covered);
    if (covered) {
      search.style.setProperty('--available-height', viewport.height + 'px');
      search.style.setProperty('--keyboard-top', viewport.offsetTop + 'px');
    }
  }
  search.addEventListener('toggle',()=>{
    const visible=search.matches(':popover-open');
    findButton.setAttribute('aria-expanded',String(visible));
    query.setAttribute('aria-expanded',String(visible));
    if (visible) {
      window.visualViewport?.addEventListener('resize', fitSearch);
      window.visualViewport?.addEventListener('scroll', fitSearch);
      fitSearch();
    } else {
      window.visualViewport?.removeEventListener('resize', fitSearch);
      window.visualViewport?.removeEventListener('scroll', fitSearch);
      searchVersion++;
      pickOnArrival=false;
    }
  });
  function goPage(page){
    query.focus({preventScroll:true});
    find(page);
  }
  prevPage.onclick=()=>goPage(searchPage-1);
  nextPage.onclick=()=>goPage(searchPage+1);
  get('globe-search-reset').onclick=()=>{
    query.value=orbitFilter.value=typeFilter.value='';
    goPage(0);
  };
  for(const filter of [orbitFilter,typeFilter])filter.addEventListener('change',()=>find());
  query.addEventListener('input',()=>find());
  query.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Enter'){
      event.preventDefault();
      if(results.getAttribute('aria-busy')==='true')pickOnArrival=true;
      else results.children[Math.max(0,highlight)]?.click();
    }else if(['ArrowDown','ArrowUp'].includes(event.key)){
      event.preventDefault();
      const n=results.children.length;
      if(n)highlightResult(event.key==='ArrowDown'?(highlight+1)%n:highlight<=0?n-1:highlight-1);
    }else if(event.key==='PageDown'&&!nextPage.disabled){
      event.preventDefault();goPage(searchPage+1);
    }else if(event.key==='PageUp'&&!prevPage.disabled){
      event.preventDefault();goPage(searchPage-1);
    }else if(event.key==='Escape'){
      event.preventDefault();
      event.stopPropagation();
      search.hidePopover();
      findButton.focus({preventScroll:true});
    }
  });

  function setBand(band) {
    controls.band = band;
    for (const button of bandButtons) button.setAttribute('aria-pressed', String(Number(button.dataset.band) === band));
  }

  function chooseBand(band) {
    setBand(band);
    selectGlobe(null);
    if (isFlat()) return;
    steer(0, 0, (band < 2 ? 0 : band === 2 ? 1.73 : 2.15) - targetZoom);
  }

  const currentPose=()=>{
    const c=scene.pathCamera;
    return {position:c.position.clone(),rotation:c.quaternion.clone(),fov:c.fov};
  };
  function stationPoint(){
    const v=satellite.geodeticToEcf({latitude:observer.latitude*Math.PI/180,longitude:observer.longitude*Math.PI/180,height:observer.heightKm??0});
    return new Vector3(v.x,v.z,-v.y).multiplyScalar(1/EARTH_RADIUS_KM);
  }

  // Flat and perspective projections have no common camera transform. Keep
  // one bounded colour frame, sampled immediately after drawing (WebGL may
  // discard the back buffer on presentation). No additional renderer.
  function holdProjection(){
    dissolve?.cancel();
    if(reducedMotion.matches||!canvas.width||!canvas.height)return;
    const image=document.createElement('canvas');
    const k=Math.min(1,Math.sqrt(600000/(canvas.width*canvas.height)));
    image.width=Math.max(1,Math.round(canvas.width*k));
    image.height=Math.max(1,Math.round(canvas.height*k));
    const context=image.getContext('2d');
    if(!context)return;
    context.drawImage(canvas,0,0,image.width,image.height);
    image.className='orbit-outgoing';
    image.setAttribute('aria-hidden','true');
    windowLayer.append(image);
    const animation=image.animate([{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(1.065)'}],
      {duration:420,easing:'cubic-bezier(.32,0,.18,1)',fill:'forwards'});
    dissolve=animation;
    animation.onfinish=animation.oncancel=()=>{
      image.remove();image.width=image.height=1;
      if(dissolve===animation)dissolve=null;
    };
  }
  function outgoingFrame(){
    if(reducedMotion.matches||document.hidden)return Promise.resolve(true);
    pendingSwap?.(false);
    nextRender=0;
    return new Promise(resolve=>{
      pendingSwap=ok=>{if(ok)holdProjection();resolve(ok)};
    });
  }

  function leaveRide(flat){
    dismissRideTarget();
    if(!canRide(selectedRecord,timeNow()) || reducedMotion.matches){
      launchEarth(observer,null,flat);
      return;
    }
    const home=globeView ?? scene.locate(selectedRecord,observer,timeNow()) ?? globeHome;
    const orbit=home.rotation ?? globeRotation(home.yaw+frameAngle(),home.pitch);
    map.show(false);analysis.show(false);
    transition('pullback',{flat,home:{orbit,zoom:home.zoom,inertial:controls.inertial}});
  }

  function switchScene(arrived=false) {
    windowLayer.style.opacity='1';
    shell.style.setProperty('--orbit-hud',1);
    shell.dataset.phase='orbit';
    if(arrived&&!reducedMotion.matches)get('orbit-view').querySelector('.orbit-hud').animate(
      [{opacity:0},{opacity:1}],{duration:230,easing:'ease-out'});
    canvas.focus({preventScroll:true});
    interactiveUntil = performance.now()+650;
    clearView(false);
  }

  const layerPanel = get('world-layers');
  const layerOptions = layerPanel.querySelectorAll(':scope > label > input');
  const layerView = () => !globe?'ride':isFlat() ? 'map' : 'globe';
  const rideDefaults={...visualDefaults,trailSeconds:90,trailOpacity:24,trailFade:3};
  const liveGraphics={map:visualDefaults,globe:visualDefaults,ride:rideDefaults};
  for(const key of Object.keys(liveGraphics)){
    try{liveGraphics[key]=displaySettings({...liveGraphics[key],...JSON.parse(localStorage.getItem('orbital-display-'+key)??'{}')},true,key);}catch{}
  }
  function catalogLegend(d){
    Object.keys(catalogColors).forEach((key,i)=>{
      get('globe-bands').querySelector('[data-band="'+(i+1)+'"]').style.setProperty('--dot',d.catalog?.[key]?.color??catalogColors[key]);
    });
  }
  const groups=fleetTracker(queryGroups,(changes,key,force)=>{
    if(scenarioWindow()||key!==layerView())return;
    const fleets=controls.display.fleets.map(g=>changes.get(g.name)??g);
    saveDisplay({...controls.display,fleets},force);
    editor.updateGroups(fleets);
  },catalogUpdates);
  function saveDisplay(settings,replaceElements=false){
    if(exporting)throw Error('Wait for the export to finish.');
    catalogLegend(settings);
    const key=layerView();
    if(!globe&&controls.display?.trailSeconds!==settings.trailSeconds)resetSampling(false);
    if(controls.display?.paths!==settings.paths)paths.invalidate();
    liveGraphics[key]=controls.display=settings;
    syncPins(replaceElements);
    try{localStorage.setItem('orbital-display-'+key,JSON.stringify(settings));}catch{}
    lastUpdate=-Infinity;nextRender=0;frameHint();
  }
  function setLiveLayers(layers){
    if(scenarioWindow()||shell.hidden)throw Error('Open the Live viewer before editing its layers.');
    Object.assign(liveLayers[layerView()],layers);saveLayers();
  }
  function syncPins(replaceElements=false){
    const d=controls.display;
    groups.sync(scenarioWindow()?null:d,layerView());
    pins.sync(scenarioWindow()?null:controls.layers?.track===false||controls.layers?.satellites===false?{...d,paths:[]}:d,replaceElements);
  }
  function vertexScene(){
    if(shell.hidden||exporting||motion||!Number.isFinite(signalTime))return;
    const time=signalTime,flat=isFlat(),pose=!globe&&!studioView&&scene.ridePose();
    const center=pose?{x:pose.position[0],y:pose.position[1],z:pose.position[2]}:!globe?signalState?.position:null;
    if(!globe&&!center)return;
    return {canvas,w:canvas.clientWidth,h:canvas.clientHeight,time,center,sat:satellite,
      refresh(){lastUpdate=-Infinity;nextRender=0;frameHint();},
      map:flat?world.pathMap:null,cam:scene.pathCamera,
      geometry:specs=>scenarioWindow()?studioView?.geometry?.(specs,time,flat,globe?null:'sat:'+satelliteId):
        liveGeometry(specs,selectedRecord,observer,time,layerView(),pose,null,pins.rows)};
  }
  function inspectLiveGuide(index,time){
    const pose=globe?null:scene.ridePose();
    return explainLiveGeometry(liveGeometry,controls.display?.geometry,selectedRecord,observer,layerView(),index,time??pose?.time??timeNow(),pose,pins.rows);
  }
  const editor=displayEditor(get('live-graphics'),{vertexScene,inspectReadouts:()=>screenText.snapshot(true,null,true),inspectGuide:inspectLiveGuide,change:saveDisplay,live:true,pins,groups,groupFacets,findObjects:q=>findObjects(q,true),capture:exportPresentation,cameraChoices,selection:()=>selectedRecord,
    projection:layerView,viewerTime:timeNow,layers:()=>({...liveLayers[layerView()]}),setLayers:setLiveLayers});
  function syncLayers() {
    const view=activeWindow(scenarioWindow());
    const scenarioLayers = view?.layers;
    const display=view?(view.display??visualDefaults):liveGraphics[layerView()];
    if(controls.display?.paths!==display.paths)paths.invalidate();
    controls.display=display;
    catalogLegend(controls.display);
    if(!view)editor.load(controls.display,!globe);
    lastUpdate=-Infinity;
    const layers = controls.layers = scenarioLayers ?? liveLayers[layerView()];
    if(layers.satellites===false)dismissRideTarget();
    syncPins();
    scene.setViewLayers(layers);
    if (!controls.instruments) scene.setOverlays(false);
    if (globe && !isFlat()) {
      scene.setCloudShadows(layers.clouds && layers.shadows);
      scene.setLightning(layers.lightning);
    }
    get('layer-title').textContent = !globe?'Ride graphics':isFlat() ? 'Map layers' : 'Globe layers';
    get('ride-graphics').hidden=globe||!!scenarioLayers;
    for (const option of layerOptions) {
      const key = option.name;
      option.parentElement.hidden = !Object.hasOwn(layerDefaults[layerView()], key);
      option.checked = layers?.[key] ?? true;
      option.disabled = key === 'shadows' && !layers?.clouds;
      if (isFlat()) world.setLayer(key, option.checked);
    }
    get('map-options').hidden = !!scenarioLayers;
    get('globe-trails').disabled = layers?.satellites === false;
    get('globe-trails').setAttribute('aria-pressed',String(layers?.trails??true));
    get('globe-bands').hidden = layers?.satellites === false;
    frameHint();
    nextRender = 0;
  }
  function saveLayers() {
    const layers = liveLayers.globe;
    if (layers.lightning !== lightning.checked || layers.shadows !== shadows.checked) {
      lightning.checked = layers.lightning;
      shadows.checked = layers.shadows;
      lightning.dispatchEvent(new Event('change'));
    }
    try { localStorage.setItem('orbital-live-layers', JSON.stringify(liveLayers)); } catch { /* Session only. */ }
    syncLayers();
  }
  layerPanel.addEventListener('beforetoggle', event => {
    // Returning from a modal point editor must preserve the open form's
    // draft, including other layers that are still incomplete.
    if (event.newState === 'open'&&!layerPanel.classList.contains('of-edit-hidden')) syncLayers();
  });
  for (const option of layerOptions) option.addEventListener('change', () => {
    liveLayers[layerView()][option.name] = option.checked;
    saveLayers();
  });
  get('reset-layers').addEventListener('click', () => {
    Object.assign(liveLayers[layerView()], layerDefaults[layerView()]);
    saveDisplay({...globe?visualDefaults:rideDefaults,blocks:liveGraphics[layerView()].blocks});
    saveLayers();
  });
  get('layer-weather').addEventListener('click', () => {
    layerPanel.hidePopover();
    get('orbit-info').click();
  });

  // A projection change keeps the globe catalog, interpolation buffer, clock,
  // selected orbit and the independent 2D and 3D camera poses alive.
  function setProjection(flat) {
    if(flat!==isFlat())cancelApproach();
    pointers.clear();
    tap = null;
    if (flat && !world) {
      world = createWorldMap({ scene, satellite, host: windowLayer, studio:()=>!!studioView,
          select: id => selectGlobe(id), pickMarker:markers.pick, pickEvent, locate: completePick, onPan: () => {followFootprint(false);studioView?.release();} });
    }
    if (flat && controls.sites?.selected) selectRecord(null);
    get('world-layers').hidePopover();
    shell.classList.toggle('world-map-mode', flat);
    canvas.tabIndex = flat ? -1 : 0;
    canvas.setAttribute('aria-hidden', String(flat));
    world?.show(flat);
    get('orbit-earth').setAttribute('aria-pressed', String(globe && !flat));
    get('world-view').setAttribute('aria-pressed', String(flat));
    get('globe-fit').textContent = flat ? 'Fit track' : 'Fit orbit';
    get('globe-fit').title = flat ? 'Show the full ground track' : 'View the orbit from above its plane';
    lastUpdate = -Infinity;
    interactiveUntil = performance.now() + 500;
    playbackStatus();
    syncLayers();
  }

  function frameMapSelection() {
    // Fitting 360° across a phone leaves a narrow letterbox. Start with a
    // regional frame there and keep the full track one tap away.
    world.centerSatellite(selectedRecord, timeNow(), window.innerWidth >= window.innerHeight);
  }

  async function switchWorld(flat){
    if(shell.dataset.phase!=='orbit'||exporting)return;
    if(!globe)return leaveRide(flat);
    if(flat===isFlat())return;
    const version=selectionVersion;
    if(await outgoingFrame()&&version===selectionVersion&&shell.dataset.phase==='orbit')showWorld(flat);
  }
  function showWorld(flat = isFlat()) {
    if (shell.dataset.phase !== 'orbit') return;
    if (!globe) { launchEarth(observer, null, flat); return; }
    if (flat === isFlat()) return;
    setProjection(flat);
    if (controls.followFootprint) return;
    if (selectedRecord && flat) frameMapSelection();
    if (selectedRecord && !flat) aimAt(selectedRecord);
  }

  function pickLocation(callback) {
    followFootprint(false);
    if (!globe) showWorld();
    if (controls.sites?.selected) hideSites();
    resumeAnalysis = analysis.visible;
    analysis.show(false);
    picking = callback;
    shell.classList.add('picking');
    banner.hidden = false;
    banner.querySelector('span').textContent = isFlat() ? 'Select a point on the map' : 'Select a point on Earth';
    world?.pickLocation(true);
  }

  function stopPicking() {
    if (!picking) return;
    picking = null;
    shell.classList.remove('picking');
    banner.hidden = true;
    world?.pickLocation(false);
  }

  function completePick(point) {
    const callback = picking;
    if (!callback) return;
    stopPicking();
    if (resumeAnalysis) analysis.show(true);
    callback(point);
  }
  get('cancel-pick').addEventListener('click', () => completePick(null));

  function launchEarth(location, trigger, flat = false, selectedId, analyze = false, arrived = false) {
    directUntil = 0;
    const fromGround = shell.hidden;
    if (!fromGround && (globe || shell.dataset.phase !== 'orbit')) return;
    observer = location;
    if (fromGround) {
      restoreFocus = trigger;
      globeView = null;
    }
    setMode(true);
    setProjection(flat);
    get('orbit-model').textContent = 'Earth view · Catalog orbits use SGP4. Projects also support two-body, J2, J2 + J3, advanced numerical propagation and recorded TEME samples. Point sizes are exaggerated. ECEF holds the ground still. ECI holds the stars still while Earth turns. Blue shows past motion. Gold or the project color shows future motion. At 360×, an hour passes in ten seconds.';
    globeHome = scene.globeStart(observer, timeNow());
    const moonLink = earthLink && !initial.has('sat') && !initial.has('site') && !cloudLink && initial.get('moon');
    let current = null;
    if (cloudLink === 'local') {
      // Aim at the configured observer without putting coordinates in a URL.
      const yaw = observer.longitude * Math.PI / 180;
      const site = satellite.geodeticToEcf({ longitude: yaw, latitude: observer.latitude * Math.PI / 180,
        height: observer.heightKm ?? 0 });
      current = { yaw, pitch: Math.atan2(site.z, Math.hypot(site.x, site.y)), zoom: -4.2 };
      cloudLink = false;
    } else if (moonLink === '1' || moonLink === 'close') {
      current = scene.locateMoon(timeNow(), moonLink === 'close');
    } else if (!fromGround && selectedRecord && !globeView) {
      current = scene.locate(selectedRecord, observer, timeNow());
    }
    const opening = current ?? globeHome;
    controls.band = globeView?.band ?? 0;
    controls.zoom = globeView?.zoom ?? opening.zoom;
    controls.sidereal = rotationAt(timeNow());
    orbit.aim(globeView?.rotation ?? globeRotation(opening.yaw + frameAngle(), opening.pitch), true);
    targetZoom = controls.zoom;
    wideStatus();
    reset.hidden = !globeView && !current;
    setBand(controls.band);
    selectRecord(globeView || current ? selectedRecord : null);
    if (fromGround) {
      shell.style.setProperty('--orbit-hud', 0);
      windowLayer.style.opacity = '0';
      shell.hidden = false;
      ground.inert = true;
      clearView(document.body.classList.contains('wall'));
      if(arrived){
        // Studio opens directly at its saved pose. Avoid taking focus
        // from a form or waiting for a flight from an invisible sky.
        progress=1;
        shell.dataset.phase='orbit';
        windowLayer.style.opacity='1';
        shell.style.setProperty('--orbit-hud',1);
        nextRender=0;
        if(!frame&&scene.drawable)frame=requestAnimationFrame(animate);
      }else transition('departing',!earthLink&&!flat?{station:stationPoint()}:null);
      if (selectedId) {
        void selectGlobe(selectedId, true);
        if (analyze) analysis.show(true);
      }
      if (earthLink) {
        earthLink = false;
        const id = initial.get('sat');
        if (/^\d{1,9}$/.test(id)) void selectGlobe(id, true, !flat);
        if (initial.get('sites') === '1' || initial.has('site')) void showSites(id ? null : initial.get('site'));
        const rate = Number(initial.get('rate'));
        if (Number.isFinite(rate)&&rate>0) changeSpeed(rate);
        if (initial.get('analysis') === '1') analysis.show(true);
      }
    } else {
      switchScene(arrived);
      if (flat && selectedRecord && !globeView?.flat) frameMapSelection();
    }
  }

  function startRide(record, label) {
    if (selectedRecord?.[0] !== record[0]) clearFootprint();
    scene.setRecord(record);
    setMode(false);
    back.querySelector('span').textContent = !globeView ? 'Sky map' : globeView.flat ? '2D map' : '3D Earth';
    selectedRecord = record;
    satelliteId = record[0];
    rideStatus=undefined;
    motionPanel.open=false;
    loadMotion();
    checkStatus(record);
    satellitePanel?.select('orbit',record);
    lastUpdate=-Infinity;
    selectionChanged();
    controls.yaw = controls.pitch = controls.zoom = 0;
    orbit.reset(true);
    resetView();
    get('orbit-name').textContent = record[1];
    get('orbit-norad').textContent = identity(record);
    if (record[16] || scenarioWindow()?.workspace || scene.rideMotion?.spec.mode!=='auto') {
      attitude.dataset.previous ??= attitude.value;
      attitude.value = 'auto';
    } else if (attitude.dataset.previous) {
      attitude.value = attitude.dataset.previous;
      delete attitude.dataset.previous;
    }
    applyFlightSettings();
    get('orbit-model').textContent = label;
  }

  async function prepareRide(record,source,instant){
    // A small, reversible camera push gives immediate feedback on a cold
    // transfer. Never count network or shader time against the actual flight.
    const push=!instant&&!reducedMotion.matches&&source.animate(
      [{transform:'scale(1)'},{transform:'scale(1.055)'}],
      {duration:780,delay:65,easing:'cubic-bezier(.22,.5,.32,1)',fill:'forwards'});
    if(push){preload?.cancel();preload=push}
    try{return await scene.prepareModel(record)}
    finally{
      if(push&&preload===push){
        const scale=getComputedStyle(source).transform;
        push.cancel();
        preload=scale==='none'?null:source.animate([{transform:scale},{transform:'scale(1)'}],{duration:260,easing:'ease-out'});
      }
    }
  }

  async function rideSelected(instant=false,allowed=()=>true) {
    instant=instant===true;
    if (!globe || !selectedRecord || fly.disabled || shell.dataset.phase!=='orbit') return;
    if (!canRide(selectedRecord, timeNow())) return;
    const version = selectionVersion, record = selectedRecord;
    fly.disabled = true;
    fly.textContent = 'Loading…';
    const prep=!instant&&!reducedMotion.matches&&!isFlat()&&!controls.sites?.selected?
      {start:currentPose(),progress:0,at:performance.now(),
       fade:shell.querySelector('.orbit-hud').animate([{opacity:1},{opacity:.18}],
         {duration:145,easing:'ease-out',fill:'forwards'})}:null;
    controls.approach=prep;
    try {
      const [label] = await Promise.all([prepareRide(record,windowLayer,instant||!!prep),prep?.fade.finished]);
      if(prep&&controls.approach!==prep)throw new DOMException('Approach canceled','AbortError');
      if(controls.approach===prep)controls.approach=null;
      if (version !== selectionVersion || record!==selectedRecord || shell.dataset.phase !== 'orbit') return;
      if(!allowed()){fly.disabled=false;fly.textContent='Fly alongside ↗';return;}
      const flat=isFlat();
      if(flat&&!instant&&!(await outgoingFrame()))return;
      if (version !== selectionVersion || record!==selectedRecord || shell.dataset.phase !== 'orbit') return;
      if (!canRide(selectedRecord, timeNow())) {
        fly.disabled = false;
        fly.textContent = 'Fly alongside ↗';
        lastUpdate = -Infinity;
        return;
      }
      globeView = { flat, rotation: orbit.current.clone(), zoom: controls.zoom, band: controls.band };
      const start=flat?null:currentPose();
      const point=flat&&(scene.locate(selectedRecord,observer,timeNow())??globeHome);
      const home=flat?{orbit:globeRotation(point.yaw,point.pitch),zoom:point.zoom}:null;
      startRide(selectedRecord, label);
      if(instant)switchScene();
      else {
        clearView(false);
        transition('boarding',prep??{start,home});
      }
    } catch (error) {
      if (version !== selectionVersion) return;
      fly.disabled = false;
      fly.textContent = 'Fly alongside ↗';
      if(error.name!=='AbortError')get('globe-hint').textContent = error.message;
    }finally{
      prep?.fade.cancel();
      if(controls.approach===prep)controls.approach=null;
    }
  }

  async function launch(record, location, marker, trigger, stillSelected) {
    if (!record || !shell.hidden) return;
    if (!canRide(record, timeNow())) return launchEarth(location, trigger, false, record[0]);
    let label;
    try{label=await prepareRide(record,ground,false)}
    catch(error){if(error.name==='AbortError')return;throw error}
    if (!stillSelected() || !shell.hidden) return;
    if (!canRide(record, timeNow())) return launchEarth(location, trigger, false, record[0]);
    pinnedElevation = globeView = selectedRecord = null;
    startRide(record, label);
    observer = location;
    restoreFocus = trigger ?? document.activeElement;
    const target = marker();
    center = target ? { x: clamp(target.x / window.innerWidth, 0, 1), y: clamp(target.y / window.innerHeight, 0, 1) } : { x: 0.5, y: 0.5 };
    progress = 0;
    shell.style.setProperty('--orbit-hud', 0);
    windowLayer.style.opacity = '0';
    shell.hidden = false;
    ground.inert = true;
    clearView(document.body.classList.contains('wall'));
    transition('departing');
  }

  function returnToGround() {
    if (shell.hidden || shell.dataset.phase === 'returning') return;
    dismissRideTarget();
    scene.cancelModel();preload?.cancel();
    selectionVersion++;
    map.show(false);
    analysis.show(false);
    enterSky(satelliteId);
    if (!scene.drawable || (shell.dataset.phase === 'departing' && progress < 0.52)) finish();
    else transition('returning',globe&&!isFlat()?{station:stationPoint(),start:currentPose()}:null);
  }

  // A fast drag can suppress the next synthetic click on mobile browsers.
  // Accept a tap that finishes on the button and cancel the duplicate click.
  function flightButton(button, action) {
    button.addEventListener('click', action);
    button.addEventListener('touchend', event => {
      if (event.touches.length || event.changedTouches.length !== 1) return;
      const { clientX, clientY } = event.changedTouches[0];
      if (!button.contains(document.elementFromPoint(clientX, clientY))) return;
      event.preventDefault();
      action();
    }, { passive: false });
  }
  function returnFromRide() {
    if (globeView) void switchWorld(globeView.flat);
    else returnToGround();
  }
  flightButton(back, returnFromRide);
  flightButton(reset, resetView);
  flightButton(get('orbit-earth'), () => switchWorld(false));
  flightButton(get('world-view'), () => switchWorld(true));
  flightButton(get('view-sky'), () => openLocation('sky'));
  flightButton(fly, rideSelected);
  flightButton(targetFly,flyToRideTarget);
  flightButton(get('ride-target-close'),dismissRideTarget);
  function jumpTo(time, play = false) {
    if (!selectedRecord || !Number.isFinite(time)) return;
    setPlaybackRate(play ? Math.abs(playbackRate())||24 : 0, time);
    if (globe) {
      controls.sidereal = rotationAt(timeNow());
      aimAt(selectedRecord);
    }
  }
  for (const id of ['departure', 'insertion', 'trajectory-epoch']) {
    const button = get(id);
    flightButton(button, () => { if (!button.hidden) jumpTo(Number(button.dataset.at), id === 'departure'); });
  }
  flightButton(get('globe-center'), () => selectedRecord && aimAt(selectedRecord));
  for(const [name,sign] of [['north',1],['south',-1]]){
    flightButton(get('globe-'+name+'-lights'),()=>{
      if(!+aurora.value){aurora.value='0.45';aurora.dispatchEvent(new Event('change'));}
      if(sources.matches(':popover-open'))sources.hidePopover();
      if(controls.sites?.selected)selectRecord(null);
      selectFrame(false);
      const target=scene.locateAurora(timeNow(),sign,+aurora.value);
      aimCamera(target);
      if(target.sun>-.14)get('globe-hint').textContent=target.sun>0?
        'Polar daylight · Try the opposite hemisphere':'Twilight · Aurora visibility is reduced';
      canvas.focus({preventScroll:true});
    });
  }
  flightButton(get('globe-clouds'), () => findClouds());
  flightButton(get('globe-shadows'), () => findClouds(true));
  function fitSelected(){
    if(!globe||!selectedRecord||exporting||!activeAt(selectedRecord,timeNow()))return false;
    if(isFlat()&&controls.customTrace&&!paths.mapBounds(selectedRecord[0])){
      const message=paths.status().partial?'Pause and let the selected track finish drawing before fitting it.':'No visible segments to fit. Check path visibility and event windows.';
      get('globe-hint').textContent=message;
      studioView?.notice?.(message);
      return false;
    }
    studioView?.release();
    return aimAt(selectedRecord,true);
  }
  flightButton(get('globe-fit'),fitSelected);
  flightButton(get('globe-dismiss'), () => selectGlobe(null));
  flightButton(get('globe-in'), () => steer(0, 0, -0.35));
  flightButton(get('globe-out'), () => steer(0, 0, 0.35));
  for (const name of ['ecef', 'eci']) flightButton(get('globe-' + name), () => {
    if (name==='eci' && controls.sites?.selected) selectRecord(null);
    selectFrame(name === 'eci');
    try { localStorage.setItem('orbital-frame', name); } catch { /* Session only. */ }
  });
  flightButton(wide, () => {
    if (controls.sites?.selected) selectRecord(null);
    steer(0, 0, (targetZoom >= 1.45 ? 0 : 2.15) - targetZoom);
  });
  flightButton(get('globe-trails'), () => {
    const view=activeWindow(scenarioWindow());
    if(view){
      view.layers.trails=!view.layers.trails;
      studioView?.mark?.();syncLayers();
    }else{
      const current=liveLayers[layerView()];
      current.trails=!current.trails;saveLayers();
    }
  });
  for (const button of bandButtons) flightButton(button, () => chooseBand(Number(button.dataset.band)));
  flightButton(get('orbit-map-toggle'), toggleMap);
  clean.addEventListener('click', () => clearView(!shell.classList.contains('clear-view')));
  speed.addEventListener('click', () => changeSpeed(!globe && !isLive() ? 1 : 24));
  flightButton(get('globe-live'), () => changeSpeed(1));
  flightButton(get('globe-fast'), () => changeSpeed(360));
  flightButton(get('orbit-custom-rate'),()=>editPlaybackRate(playbackRate(),n=>setPlaybackRate(n,n?timeNow():Math.round(timeNow())),{allowPause:true}));

  // Consume Escape before Studio's inspector and the Live navigation keys.
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||!rideTarget||document.querySelector('dialog[open], :popover-open'))return;
    event.preventDefault();
    event.stopImmediatePropagation();
    dismissRideTarget();
  },true);
  document.addEventListener('keydown', event => {
    if (document.body.classList.contains('studio-open')) return;
    if (shell.hidden || document.querySelector('dialog[open], :popover-open')) return;
    if (event.key !== 'Escape' && event.target.matches('select,input,textarea')) return;
    if (picking && event.key === 'Escape') { event.preventDefault(); completePick(null); return; }
    if (picking && !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','-','='].includes(event.key)) return;
    if(controls.instruments&&!event.altKey&&!event.shiftKey&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){
      event.preventDefault();if(!event.repeat)openSearch();return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (controls.instruments && event.key === '/') { event.preventDefault(); openSearch(); return; }
    if (globe && controls.instruments && event.key.toLowerCase() === 'l' && !get('map-options').hidden && !event.repeat) {
      event.preventDefault();
      get('map-options').click();
      return;
    }
    const step = { ArrowLeft: [-0.14, 0], ArrowRight: [0.14, 0], ArrowUp: [0, -0.14], ArrowDown: [0, 0.14] }[event.key];
    if (step) { event.preventDefault(); steer(...step); }
    if (globe && ['+', '=', '-'].includes(event.key)) { event.preventDefault(); steer(0, 0, event.key === '-' ? 0.21 : -0.21); }
    if (event.key.toLowerCase() === 'g' && !event.repeat) void switchWorld(false);
    if (event.key.toLowerCase() === 'r') resetView();
    if (event.key.toLowerCase() === 'h' && !event.repeat) clean.click();
    if (event.key.toLowerCase() === 'm' && !event.repeat) globe?void switchWorld(true):toggleMap();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (event.repeat) return;
      if (analysis.visible) analysis.show(false);
      else if (map.visible) map.show(false);
      else if (globe && (selectedRecord || controls.sites?.selected) && controls.instruments) selectGlobe(null);
      else if (!controls.instruments) clearView(false);
      else if (!globe) returnFromRide();
      else if (controls.sites) hideSites();
      else if (isFlat()) void switchWorld(false);
    }
  });

  canvas.addEventListener('pointerdown', event => {
    if (shell.dataset.phase !== 'orbit' || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (pointers.size >= 2) return;
    tap = !pointers.size ? { x: event.clientX, y: event.clientY } : null;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    const drag = pointers.get(event.pointerId);
    if (!drag) return;
    if (tap && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 5) tap = null;
    if (pointers.size === 2) {
      const other = Array.from(pointers.values()).find(value => value !== drag);
      const distance = (x, y) => Math.max(8, Math.hypot(x - other.x, y - other.y));
      steer(0, 0, Math.log(distance(drag.x, drag.y) / distance(event.clientX, event.clientY)));
    } else {
      const scale = Math.PI / Math.max(310, Math.min(canvas.clientWidth * 0.62, canvas.clientHeight * 0.82));
      steer((event.clientX - drag.x) * scale, (event.clientY - drag.y) * scale);
    }
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  function pickEvent(surface,x,y,radius){
    if(captureJob||pathCanvas.hidden)return false;
    return inspectPathEvent(surface,paths,{x,y,radius},scenarioWindow(),t=>{
      if(captureJob)throw Error('Wait for the export to finish.');
      setPlaybackRate(0,t);
    });
  }
  // Unlabeled and pooled heads have no HTML button. Give them the same
  // object menu as captions, including when a name has been crowded out.
  windowLayer.addEventListener('contextmenu',e=>{
    if(!studioView||!globe||!controls.instruments||picking||captureJob||controls.sites?.selected)return;
    const flat=isFlat(),surface=flat?get('world-map'):canvas;
    if(e.target!==surface)return;
    const bounds=surface.getBoundingClientRect(),x=e.clientX-bounds.left,y=e.clientY-bounds.top;
    const radius=e.pointerType==='touch'?18:flat?9:10;
    let id=markers.hitAt(x,y,radius);
    if(!id&&controls.layers?.satellites!==false){
      const key=flat?scene.pickMap(world.pathMap,x,y,radius):scene.pick(x,y,radius);
      if(key)id='sat:'+key;
    }
    if(!id)return;
    e.preventDefault();
    document.dispatchEvent(new CustomEvent('studio-context',{detail:{id,x:e.clientX,y:e.clientY}}));
  });
  // A caption button can cover its own apsis above either Earth canvas.
  windowLayer.addEventListener('click',e=>{
    const marker=e.target.closest('.workspace-markers button[data-id^="sat:"]');
    if(!globe&&marker){
      selectRideTarget(marker.dataset.id.slice(4),true);
      return;
    }
    if(!e.shiftKey||!e.target.closest('.workspace-markers button')||picking||!globe)return;
    const surface=isFlat()?get('world-map'):canvas;
    const bounds=surface.getBoundingClientRect();
    if(pickEvent(surface,e.clientX-bounds.left,e.clientY-bounds.top,10)){
      e.stopPropagation();e.preventDefault();
    }
  },true);
  canvas.addEventListener('pointerup', event => {
    if (tap && controls.instruments && !controls.sites?.selected && pointers.has(event.pointerId) &&
        Math.hypot(event.clientX-tap.x,event.clientY-tap.y)<=5) {
      const box = canvas.getBoundingClientRect();
      const x = event.clientX - box.left, y = event.clientY - box.top;
      const distance=event.pointerType==='touch'?18:10;
      if (!globe) {
        if(!exporting&&controls.layers?.satellites!==false){
          const bound=markers.hitAt(x,y,distance);
          selectRideTarget(bound?bound.slice(4):scene.pickRide(x,y,distance),!!bound);
        }
      } else if (picking) {
        const point = scene.pickEarth(x, y);
        if (point) completePick(point);
        else banner.querySelector('span').textContent = 'Choose a point on Earth’s surface';
      } else {
        if(!(event.shiftKey&&pickEvent(canvas,x,y,distance))&&!markers.pick(x,y,distance)){
          const id=scene.pick(x,y,distance);
          if(id||!pickEvent(canvas,x,y,distance))selectGlobe(id);
        }
      }
    }
    tap = null;
    pointers.delete(event.pointerId);
  });
  canvas.addEventListener('lostpointercapture', event => { if(pointers.delete(event.pointerId))tap=null; });
  windowLayer.addEventListener('wheel', event => {
    if (shell.dataset.phase !== 'orbit' || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
    steer(0, 0, clamp(pixels * 0.0012, -0.25, 0.25));
  }, { passive: false });

  return {
    launch, launchEarth, pickLocation, showSky: returnToGround,
    setFootprint, followFootprint,
    get followingFootprint() { return Boolean(controls.followFootprint); },
    get footprint() { return signalFrame; },
    get footprintState() { return signalState; },
    get footprintTime() { return signalTime; },
    setAnalysisLayer:scene.setAnalysisLayer,
    setStudioView(view){
      // The new event provider can be installed before the next animation
      // frame. Never report the previous provider's windows as complete.
      if(studioView!==view)paths.invalidate();
      studioView=view;controls.stationPose=null;
      (view?.statusHost??windowLayer).prepend(pathProgress);
    },
    get weather(){return scene.weather;},
    get flashes(){return scene.lightning;},
    showWorld,resetView,selectFrame,rideSelected,exportPresentation,readyForCapture,
    fitSelected,
    vertexScene,
    get graphics(){return structuredClone(controls.display??visualDefaults);},
    get graphicsLayers(){return {...controls.layers};},
    get livePins(){return pins;},
    get liveGroups(){return groups;},
    refreshRideGraphics(){
      if(!globe){
        loadMotion();
        syncLayers();
        scene.setCloudShadows(controls.layers.clouds&&controls.layers.shadows);
        scene.setLightning(controls.layers.lightning);
      }
    },
    async inspectGeometry(index,{view,time,...options}={}){
      const project=scenarioWindow();
      if(!project){
        if(view!==undefined)throw Error('Open Studio to inspect a named view.');
        return inspectLiveGuide(index,time);
      }
      if(!studioView)throw Error('Open an analysis scenario to inspect geometry.');
      const v=view===undefined?activeWindow(project):project.workspace.views.find(v=>v.id===view);
      if(!v)throw Error('Choose a saved Studio window.');
      return studioView.inspectGuide(v,index,time??timeNow(),view===undefined&&!globe?'sat:'+satelliteId:null,options);
    },
    markerConflicts(view){
      const project=scenarioWindow();
      if(!project||!studioView)throw Error('Open a Studio scenario to review marker conflicts.');
      const v=view===undefined?activeWindow(project):project.workspace.views.find(v=>v.id===view);
      if(!v)throw Error('Choose a saved Studio window.');
      return Array.from(markerConflicts(project,v));
    },
    async inspectMarker(id,{view,time}={}){
      const project=scenarioWindow();
      if(!project&&!shell.hidden){
        if(view!==undefined||time!==undefined)throw Error('Live catalog styles use the current view. Omit view and time.');
        const key=String(id).replace(/^norad:/,'');
        if(!noradKey('norad:'+key))throw Error('Choose a NORAD ID for a Live marker.');
        const projection=layerView(),display=controls.display;
        const {items}=await findObjects({query:key},true);
        const row=items.find(item=>item.id===key);
        const info=explainCatalogMarker(display,key,row?.orbit);
        if(!globe){
          info.rideSubject=key===String(selectedRecord?.[0]);
          info.lighting=display.rideLighting!==false&&!info.sources.color?.includes(':');
          if(info.lighting){info.style.color=null;info.sources.color='sunlight';}
          if(info.rideSubject)info.visible=false;
        }
        return {...info,projection,inCatalog:!!row,name:row?.name??null};
      }
      const {explainMarker}=await import('./studio-settings.mjs');
      if(!project||!studioView)throw Error('Open an analysis scenario to inspect its markers.');
      const v=view===undefined?activeWindow(project):project.workspace.views.find(v=>v.id===view);
      if(!v)throw Error('Choose a saved Studio window.');
      return explainMarker(project,v,id,time??timeNow(),studioView.field,studioView.markerPose);
    },
    applyPreset(preset,options){
      if(scenarioWindow()||shell.hidden)throw Error('Use configureWorkspace with displayPreset for a Studio view.');
      if(exporting)throw Error('Wait for the export to finish.');
      const projection=layerView(),layers=liveLayers[projection];
      const result=applyDisplayPreset(preset,{display:controls.display,layers},options,
        {live:true,projection,layerKeys:Object.keys(layers)});
      saveDisplay(result.display);setLiveLayers(result.layers);
    },
    readouts(diagnostics,waitForRender=false,signal,samples=false){
      const read=()=>screenText.snapshot(diagnostics,null,samples);
      if(!waitForRender)return read();
      const project=scenarioWindow(),source=studioView;
      return screenText.wait(diagnostics,signal,()=>!exporting&&!shell.hidden&&source===studioView&&scenarioWindow()===project,read);
    },
    pathEvents(query,waitForRender=false,signal){
      if(exporting)throw Error('Wait for the export to finish.');
      const read=()=>pathEventSnapshot(paths,query);
      if(!waitForRender)return read();
      const project=scenarioWindow(),source=studioView;
      return screenText.wait(false,signal,()=>!exporting&&!shell.hidden&&source===studioView&&scenarioWindow()===project,read);
    },
    pathRendering(action){
      if(action!=='status'&&exporting)throw Error('Wait for the export to finish.');
      if(action==='cancel'&&paths.active||action==='resume'&&paths.canceled)pathProgress.onclick();
      return paths.status();
    },
    styleLive(patch){
      if(scenarioWindow()||shell.hidden)throw Error('Open the Live viewer. Use configureWorkspace for a scenario.');
      const settings=displaySettings({...controls.display,...patch},true,layerView());
      if(!globe&&settings.paths?.length)throw Error('Open the globe or map for orbit paths.');
      saveDisplay(settings);editor.load(settings,!globe);
    },
    get riding(){return !globe;},
    get rideReady(){return rideReady;},
    get rideMotion(){
      if(globe||!scene.rideMotion)return null;
      const state=scene.rideMotion.info();
      if(attitude.value!=='auto'){state.source='view override';state.quaternion=null}
      return {objectId:'sat:'+satelliteId,viewOverride:attitude.value,...state};
    },
    focusLocation(point) {
      followFootprint(false);
      if(isFlat())world.center(point,4);
      else aimCamera({yaw:point.longitude*Math.PI/180,pitch:point.latitude*Math.PI/180,zoom:-1.25});
    },
    inspectRecord(record,center=true) {
      selectRecord(record);
      if (record&&center) aimAt(record);
    },
    get record() { return selectedRecord; },
    get site() { return controls.sites?.selected; },
    get camera() {return currentCamera();},
    cameraInFrame:inertial=>currentCamera(inertial),
    cameraChoices,
    clockChanged() {
      if (shell.hidden) return;
      resetSampling(globe);
      playbackStatus();
      nextRender = 0;
    },
    fitEarthLayer({longitude,latitude,width,height}){
      if(!globe)throw Error('Open the Earth view to fit a layer.');
      studioView?.release();followFootprint(false);hideSites();
      const w=canvas.clientWidth,h=canvas.clientHeight,aspect=w/h;
      if(isFlat()){
        const zoom=.80*360*Math.min(w/Math.max(1,width),h/Math.max(1,height))/Math.min(w,2*h);
        world.restore({x:(longitude+180)/360,y:(90-latitude)/180,zoom:clamp(zoom,1,81920/Math.min(w,2*h))});
      }else{
        const angle=Math.max(1,height,width/aspect)*Math.PI/360;
        const range=Math.sin(Math.min(1.3,angle))/(.76*Math.tan(CAMERA_FOV*Math.PI/360));
        const zoom=Math.min(0,Math.log(range/(globeDistance(aspect)-1)));
        aimCamera({yaw:longitude*Math.PI/180,pitch:latitude*Math.PI/180,zoom:width>160||height>120?0:zoom});
      }
      nextRender=0;
    },
    applyCameraKey,
    async restore(record, camera, mask) {
      const project=scenarioWindow();
      scene.setCustomRecords(renderedRecords(project),markers.load(project));
      if (shell.hidden) return;
      analysis.show(false);
      analysis.setElevation(mask);
      if (!globe) launchEarth(observer);
      hideSites();
      setProjection(camera?.view === 'map' || (!camera && isFlat()));
      controls.sidereal = rotationAt(timeNow());
      selectRecord(record);
      setBand(camera?.band ?? 0);
      // Studio re-applies saved poses during edits, including repeated changes
      // to the same ride. Do not animate intermediate restore transactions.
      if (camera?.view === 'ride' && record) await rideSelected(true);
      if (camera && camera.view !== 'sky' && (camera.view !== 'ride' || !globe)) {
        selectFrame(camera.inertial);
        controls.yaw = camera.yaw;
        controls.pitch = camera.pitch;
        if (camera.rotation) orbit.aim(new Quaternion().fromArray(camera.rotation), true);
        else if (globe) orbit.aim(globeRotation(camera.yaw, camera.pitch), true);
        else orbit.reset(true);
        controls.zoom = targetZoom = camera.zoom;
        controls.manual = true;
        if (camera.map && world) world.restore(camera.map);
        reset.hidden = false;
        wideStatus();
      } else if (record) aimAt(record);
      if (camera?.view === 'sky') returnToGround();
      lastUpdate = -Infinity;
    },
    get flat() { return isFlat(); },
    get satelliteId() { return satelliteId; },
    get inOrbit() { return shell.dataset.phase === 'orbit'; },
    get hidesGround() {
      return shell.dataset.phase === 'orbit' || shell.dataset.phase === 'boarding' ||
        shell.dataset.phase === 'pullback' || (shell.dataset.phase === 'departing' && progress > .59);
    },
    get active() { return !shell.hidden; },
    refreshCatalog() {
      dismissRideTarget();
      if(!scenarioWindow()){
        editor.catalogUpdated();
        if(controls.display?.fleets?.some(g=>g.match))groups.sync(controls.display,layerView(),true);
        else pins.refresh();
      }
      resetSampling(globe && !shell.hidden);
    },
    updateRecord(record) {
      if (!satelliteId || record?.[0] !== satelliteId) return;
      if (selectedRecord?.[0] === satelliteId) {
        selectedRecord = record;
        satellitePanel?.select('orbit',record);
        lastUpdate=-Infinity;
        selectionChanged();
        if (analysis.visible) analysis.update();
      }
      scene.setRecord(record);
      if(!globe){loadMotion(!motionPanel.open);checkStatus(record);}
      requestedView = null;
    },
  };
}

