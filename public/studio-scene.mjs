import * as THREE from 'three';
import {flatEarth,mapWindow,moveMap,projectMap,paintTrack,comparisonLines,coordinatesEnabled} from './world-map.mjs';
import {groundTrack} from './ground-map.mjs';
import {satelliteRecord,celestialBodies} from './astro.mjs';
import * as astronomy from '/assets/astronomy.mjs';
import {comparisonSky} from './art.mjs';
import {comparisonChart,inspectPathEvent} from './workspace-markers.mjs';
import {pathEventSnapshot,applyDisplayPreset,windowMarkerEdits,markerConflicts,layerEnabled} from './workspace-view.mjs';
import {comparisonMarkers,explainMarker,explainGeometry,inspectionPrimitives} from './studio-settings.mjs';
import * as sat from '/assets/satellite.mjs';
import {globeRotation,orbitControl,MIN_GLOBE_ZOOM} from './orbit-camera.mjs';
import {earthBlocks,sampleOrbitTrace,createPathRenderer,paintGeometry,markerTrails,skyProjection} from './orbit-objects.mjs';
import {antennaLayer} from './rf-antenna-layer.mjs';
import {antennaSettings} from './rf-paths.mjs';
import {validateViewGraphics} from './lab-engine.mjs';
import {geometrySettings,pathCapacity} from './workspace-view.mjs';
import {locationAt} from './geography.mjs';
import {movieSource,sizeSurface,encodeViewer,presentationBudget,presentationPlan} from './display.mjs';
import {displayOverlay,displayEditor,compositeViewer,markerSymbol,captionSpace,paintCaptions,paintLabelLeader} from './workspace-markers.mjs';
import {captureRequest,shotCamera,shotPose,comparisonClock,markerSettings,activeWindow,visualDefaults,displaySettings,pathDefaults,viewDefaults} from './workspace-view.mjs';

let comparisons;
export function activeComparisons(){return comparisons?.deref();}

// Validate only the proposed layer. Other controls may be partially edited.
export function inspectStudioGuide(project,view,shape,time,field,graph,geometry,rideId=null,options={}){
  const sample=inspectStudioSample(project,view,shape,time,field,graph,geometry,rideId,options);
  if(options.history==null)return sample;
  return Promise.resolve(sample).then(result=>geometry.inspectHistory(result,options));
}
function inspectStudioSample(project,view,shape,time,field,graph,geometry,rideId,options){
  const draft=!!shape&&typeof shape==='object'&&!Array.isArray(shape);
  const source=draft?{id:view.id,name:view.name,camera:view.camera,display:{geometry:[geometrySettings(shape)]}}:view;
  if(draft)validateViewGraphics(source,graph);
  const result=explainGeometry(project,source,draft?0:shape,time,field,rideId);
  if(draft)Object.assign(result,{index:null,draft:true});
  const sky=view.camera?.view==='sky',spec=result.base;
  const unavailable=id=>{
    const place=graph.items.get(id)?.point;
    return place&&!locationAt(place,result.time);
  };
  if(sky){
    result.observer=view.camera.observer;
    if(unavailable(result.observer))result.diagnostic='The sky observer has no position at this time. Check its route and gaps.';
  }
  if(spec.kind==='device'){
    if(result.diagnostic)result.enabled=result.labelEnabled=false;
    return geometry.inspectEquipment(result,view,options);
  }else{
    if(!result.diagnostic&&(unavailable(spec.origin)||spec.kind==='distance'&&unavailable(spec.source)))
      result.diagnostic='A guide endpoint has no position at this time. Check its route and gaps.';
    const lines=result.enabled&&!result.diagnostic?
      geometry([spec],result.time,view.camera?.view==='map',rideId,sky):[];
    if(lines.error)throw lines.error;
    if(!lines.length&&result.enabled&&!result.diagnostic)
      result.diagnostic='No guide could be drawn. Check the direction, origin and reference frame at this time.';
    result.frame='ECEF';result.unit='km';result.primitives=structuredClone(inspectionPrimitives(lines));
  }
  if(result.diagnostic)result.enabled=result.labelEnabled=false;
  return result;
}

// These are independent cameras on the primary viewer's world. The GPU work
// is serialized. Render a maximum of one comparison per primary frame.
export function comparison(ctx,positions,appearance,compileTracks,field,geometry,plotPose){
  const {root,el,btn,mark}=ctx;
  const stack=el(root,'div','','sd-scenes');stack.hidden=true;
  const tree=ctx.get('tree');
  function sizePrimary(){
    if(!stack.isConnected||!stack.clientWidth)return;
    const center=(tree.getBoundingClientRect().right+stack.getBoundingClientRect().left)/2;
    document.documentElement.style.setProperty('--sd-primary-width',Math.min(innerWidth,center*2)+'px');
  }
  const resize=new ResizeObserver(sizePrimary);
  for(const node of [root,tree,stack])resize.observe(node);
  let panes=[],lastFrame=0,index=0,flat;
  let source,orbitRecord,path,trace;
  // Comparisons render serially. Reuse one independent mesh per antenna
  // across their clocks and dispose it when the last user closes.
  const hardware=new Map(),equipment=new THREE.Group();
  function releaseHardware(all=false){
    equipment.clear();
    for(const [id,layer] of hardware){
      if(!all&&panes.some(p=>p.view.camera.view==='globe'&&p.view.display?.geometry?.some(s=>s.visible&&!s.ride?.only&&s.kind==='device'&&s.origin===id)))continue;
      layer.dispose();hardware.delete(id);
    }
  }
  function gear(view,time){
    equipment.clear();
    for(const spec of view.display?.geometry??[]){
      if(spec.kind!=='device'||!spec.visible||spec.ride?.only)continue;
      const node=ctx.graph.items.get(spec.origin);
      if(node?.op!=='rfAntenna')continue;
      const style=spec.effects?.length?ctx.camera.equipmentStyle(spec,time):spec;
      if(!style||!spec.effects?.length&&spec.when&&field(spec.when,'value',Math.round(time))!==true)continue;
      if(!hardware.has(node.id))hardware.set(node.id,antennaLayer({graph:ctx.graph,project:ctx.project,say:ctx.notice},
        {...node,antenna:antennaSettings(node)}));
      const layer=hardware.get(node.id);
      // A single mesh can be reused by two panes at the same instant.
      // Apply the pane's alpha even when its pose sample is cached.
      layer.setOpacity(spec.effects?.length?style.opacity/100:1);
      layer.update(time);equipment.add(layer.group);
    }
    return equipment.children.length?equipment:null;
  }
  function clear(){
    releaseHardware(true);
    for(const p of panes)p.linework?.release();
    for(const p of panes){finishReadouts(p,Error('The comparison was closed.'));p.request?.reject(Error('The comparison was closed.'));p.closeEditor?.();p.text(null,{});p.paths.clear();p.canvas.width=p.canvas.height=1;p.screen?.close();}
    panes=[];stack.replaceChildren();stack.hidden=true;source=orbitRecord=path=trace=null;
    ctx.monitorController.list();
  }
  function drawPath(p,c,map,cam,time,pose,k,record){
    if(source!==record){
      source=record;orbitRecord=satelliteRecord(record,sat);path=trace=null;
    }
    const display=p.view.display;
    const style=p.tracks['sat:'+record[0]],color=style?.color??record[16]?.color;
    c.save();c.shadowBlur=0;
    if(map){
      path??=groundTrack(orbitRecord,sat);
      paintTrack(c,map,path,pose,time,color,style,display,k);
    }else{
      if(!trace||Math.abs(time-trace.epoch)>trace.period/9)trace=sampleOrbitTrace(orbitRecord,time,sat);
      if(trace){
        const {epoch,period,step,center}=trace;
        const inertial=p.view.camera.inertial;
        const xyz=inertial?trace.eci:trace.ecef,point=new THREE.Vector3(),north=new THREE.Vector3(0,1,0);
        const angle=inertial?-sat.gstime(time/86400000+2440587.5):0;
        c.lineWidth=1.35*k*(display?.pathWidth??1);c.globalAlpha=.9*(display?.pathOpacity??100)/100;c.beginPath();
        const back=Math.min(period/2,(display?.pastMinutes??Infinity)*60000);
        const ahead=Math.min(period/2,(display?.futureMinutes??Infinity)*60000);
        let future=false;
        c.strokeStyle=display?.pastColor??color??'#ffca7d';
        let drawing=false;
        for(let i=0;i<xyz.length/3;i++){
          const t=trace.times?.[i]??epoch+(i-center)*step;
          if(!future&&t>time){c.stroke();c.beginPath();drawing=false;future=true;c.strokeStyle=display?.futureColor??color??'#ffca7d';}
          if(t-time>ahead||time-t>back||style?.include&&!style.include(t)){drawing=false;continue;}
          point.fromArray(xyz,i*3);
          if(inertial)point.applyAxisAngle(north,angle);
          if(earthBlocks(cam.position,point)||Math.abs(point.project(cam).z)>1){drawing=false;continue;}
          const x=(1+point.x)*c.canvas.width/2,y=(1-point.y)*c.canvas.height/2;
          if(drawing)c.lineTo(x,y);else c.moveTo(x,y);
          drawing=true;
        }
        c.stroke();
      }
    }
    c.restore();
  }
  function close(p){
    p.linework?.release();
    finishReadouts(p,Error('The comparison was closed.'));
    p.request?.reject(Error('The comparison was closed.'));
    p.closeEditor?.();
    p.text(null,{});
    p.canvas.width=p.canvas.height=1;
    p.screen?.close();
    panes=panes.filter(v=>v!==p);releaseHardware();p.paths.clear();p.host.remove();stack.hidden=!stack.childElementCount;mark();
    ctx.monitorController.list();
  }
  function attach(p,screen){
    finishReadouts(p,Error('The comparison moved to another window.'));
    // Move the real canvas to preserve the camera, frame and paused image.
    p.screen=screen;
    (screen?.host??stack).append(p.host);
    p.detach.hidden=!!screen;
    stack.hidden=!stack.childElementCount;
    if(!screen)sizePrimary();
    p.dirty=true;
    if(!screen)p.transferEditor?.();
  }
  function poseFor(p){
    const camera=structuredClone(p.view.camera);
    if(camera.view==='map')camera.map??={x:.5,y:.5,zoom:1};
    else if(camera.view!=='sky')camera.rotation??=globeRotation(camera.yaw??0,camera.pitch??0).toArray();
    return camera;
  }
  function checkVisible(p,task='export'){
    if(!panes.includes(p)||document.hidden||p.canvas.ownerDocument.hidden||!p.canvas.clientWidth||!p.canvas.clientHeight||
      !ctx.flight()?.active||ctx.flight().riding)throw Error('Keep this comparison visible and the main Earth viewer open for '+task+'.');
  }
  function finishReadouts(p,error){
    if(!p.readoutWaiters?.size)return;
    for(const finish of p.readoutWaiters)finish(error);
  }
  // The clock and pose can be configured between frames. Resolve on the
  // actual interactive paint, never on an intermediate movie image.
  function renderedSnapshot(p,signal,read){
    signal?.throwIfAborted();
    checkVisible(p,'synchronized readouts');
    if(p.exporting)throw Error('Wait for the comparison export to finish.');
    if(p.renderedTime!=null&&!p.dirty&&!p.pendingLines&&p.lastWidth===p.canvas.clientWidth&&p.lastHeight===p.canvas.clientHeight&&
       p.renderedTime===comparisonClock(p,ctx.time(),ctx.project).time)return read();
    return new Promise((resolve,reject)=>{
      const project=ctx.project;
      function abort(){finish(signal.reason??new DOMException('Frame request canceled.','AbortError'));}
      function finish(error){
        if(!p.readoutWaiters.delete(finish))return;
        clearInterval(watch);signal?.removeEventListener('abort',abort);
        if(error)reject(error);
        else if(ctx.project!==project)reject(Error('The scenario changed before the comparison rendered.'));
        else try{resolve(read());}catch(e){reject(e);}
      }
      const watch=setInterval(()=>{
        try{checkVisible(p,'synchronized readouts');}catch(e){finish(e);}
      },500);
      (p.readoutWaiters??=new Set()).add(finish);
      signal?.addEventListener('abort',abort,{once:true});
      p.dirty=true;
    });
  }
  async function capturePane(p,settings,hooks={}){
    if(p.paths.canceled)throw Error('Resume paths before exporting this comparison.');
    checkVisible(p);
    const project=ctx.project,view={...p.view,layers:{...p.view.layers}},{canvas}=p;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    let start=comparisonClock(p,ctx.time(),project).time,initial=poseFor(p),checkpoint;
    if(hooks.recovery){
      const {camera,...style}=view;
      checkpoint=await movieSource(hooks,settings,start,project,{
        kind:'Comparison '+camera.view,width:w,height:h,camera:camera.view==='sky'?null:initial,
        context:{...style,sky:camera.view==='sky'?camera:null,selected:ctx.flight().record?.[0]}
      });
      settings=checkpoint.settings;start=checkpoint.startTime;initial=checkpoint.camera??initial;
      checkVisible(p);
    }
    const plan=presentationPlan(settings,Math.round(start),project);
    for(const {shot,name} of plan.clips)if(shot.from&&shot.from.view!==initial.view)
      throw Error(name+' needs a '+shot.from.view+' comparison.');
    const scale=(settings.fit==='crop'?Math.max:Math.min)(settings.width/w,settings.height/h);
    presentationBudget(settings,Math.ceil(w*scale),Math.ceil(h*scale));
    if(p.exporting)throw Error('This comparison is already exporting.');
    const stop=()=>p.request?.reject(new DOMException('Comparison capture canceled.','AbortError'));
    const origin=canvas.ownerDocument;
    const hidden=()=>{if(document.hidden||origin.hidden)stop();};
    hooks.signal?.addEventListener('abort',stop);
    document.addEventListener('visibilitychange',hidden);
    origin.addEventListener('visibilitychange',hidden);
    finishReadouts(p,Error('An export started before the comparison rendered.'));
    p.exporting=true;
    // A projection change can suspend all comparison frames. Check for
    // closure independently so the encoder never waits on a dead viewer.
    const watch=setInterval(()=>{
      if(!p.request)return;
      try{checkVisible(p);if(p.canvas.ownerDocument!==origin)stop();}
      catch(e){p.request.reject(e);}
    },500);
    try{
      // Reserve the pane before any asynchronous renderer work. A
      // second export or edit cannot take its place during warmup.
      const viewer=ctx.flight();
      if(viewer.readyForCapture){
        await viewer.readyForCapture(view.camera.view,hooks.signal);
        checkVisible(p);
        if(ctx.project!==project||view.camera.view!==p.view.camera.view)throw Error('The comparison changed while preparing the renderer.');
      }
      return await encodeViewer(settings,start,project,{...hooks,checkpoint,frameCamera:()=>structuredClone(view.camera)},(output,time,{clip,fraction})=>new Promise((resolve,reject)=>{
        checkVisible(p);
        view.camera=shotCamera(clip.shot,fraction)??initial;
        const map=view.camera.view==='map'&&settings.fit==='map'?mapWindow(w,h,view.camera.map):null;
        const factor=map?Math.min(settings.width/Math.min(w,map.width),settings.height/Math.min(h,map.width/2)):scale;
        presentationBudget(settings,Math.ceil(w*factor),Math.ceil(h*factor));
        p.request={view,output,time,settings,factor,project,origin,w,h,resolve,reject,report:!!hooks.onFrame&&settings.annotations};
      }));
    }finally{
      clearInterval(watch);
      hooks.signal?.removeEventListener('abort',stop);
      document.removeEventListener('visibilitychange',hidden);
      origin.removeEventListener('visibilitychange',hidden);
      p.request=null;p.exporting=false;p.paths.invalidate();p.drawn=false;p.dirty=true;
      // A detached, hidden or paused pane may not redraw after capture.
      // Drop an oversized capture buffer without waiting for another frame.
      if(canvas.width>Math.max(w*2,2560)||canvas.height>Math.max(h*2,1440))canvas.width=canvas.height=1;
    }
  }
  function sites(){
    return Object.fromEntries((ctx.project.targets??[]).map(t=>['point:'+t.id,t.label??t.name??t.id]));
  }
  function sitePicker(form,source){
    const locations=sites();
    if(!Object.keys(locations).length)return;
    const target=ctx.project.targets[ctx.project.targetIndex??0]??ctx.project.targets[0];
    const picker=ctx.select(form,'Sky observer','observer',locations,'point:'+target.id);
    source.onchange=()=>picker.parentElement.hidden=source.value!=='new-sky';
    source.onchange();
    return picker;
  }
  function layerNames(v){
    if(v.camera.view==='sky')return {satellites:'Spacecraft',labels:'Labels',trails:'Motion trails',track:'Sky paths',grid:'Azimuth and elevation',moon:'Sun and Moon'};
    return {satellites:'Spacecraft',locations:'Locations',labels:'Labels',trails:'Motion trails',track:'Orbit paths',clouds:'Clouds',
      ...(v.camera.view==='map'?{night:'Day and night',grid:'Latitude / longitude grid',coasts:'Coastlines',
        borders:'Country borders',states:'US state lines'}:{stars:'Stars',moon:'Moon',borders:'Borders'})};
  }
  function describe(p,index){
    return {index,name:p.view.name,time:comparisonClock(p,ctx.time(),ctx.project).time,
      renderedTime:p.renderedTime??null,detached:!!p.screen,
      mode:p.paused?'fixed':p.offsetSeconds?'offset':'linked',offsetSeconds:p.offsetSeconds,fps:p.rate,
      camera:poseFor(p),layers:Object.fromEntries(Object.keys(layerNames(p.view)).map(key=>[key,layerEnabled(p.view.layers,key)])),
      graphics:structuredClone(p.view.graphics??{}),bindings:structuredClone(p.view.bindings??{}),
      display:structuredClone(p.view.display??visualDefaults)};
  }
  // Shared commit for the dialog and graphics API. Validate before changing
  // the live clock, display or layer buttons. Keep the camera controller.
  function configure(p,patch){
    if(!p||!panes.includes(p))throw Error('Choose an open comparison.');
    if(p.exporting)throw Error('Wait for this comparison export to finish.');
    const {next,fps,offset,at,mode}=prepareSettings(p,patch);
    const v=p.view,sky=v.camera.view==='sky';
    const tracks=patch.display?compileTracks(next):p.tracks;
    if(sky||patch.camera)next.camera=Object.assign(v.camera,next.camera);
    Object.assign(v,next);
    finishReadouts(p,Error('Comparison settings changed before the requested frame rendered.'));
    Object.assign(p,{rate:fps,offsetSeconds:offset,paused:mode==='fixed',lastEpoch:at,renderedTime:null,dirty:true,drawn:false,pendingLines:null,
      measured:null,frames:0,since:0,missed:0,tracks});
    if(patch.display||patch.graphics!==undefined||patch.bindings!==undefined||sky){p.paths.clear();p.skyPaths=null;if(!sky)releaseHardware();}
    if(patch.camera)p.aim();
    p.sync();mark();
  }
  function prepareSettings(p,patch){
    if(!patch||typeof patch!=='object'||Array.isArray(patch))throw Error('Provide comparison settings.');
    for(const key of Object.keys(patch))if(!['mode','offsetSeconds','time','fps','name','layers','display','observer','minElevation','camera','graphics','bindings'].includes(key))
      throw Error('Unknown comparison setting '+key+'.');
    const v=p.view,allowed=layerNames(v),layers={...v.layers};
    // Older projects had one border switch. Resolve it once, before
    // changing any of the four independent comparison controls.
    if(v.camera.view==='map')for(const k of ['grid','coasts','states'])layers[k]??=layerEnabled(v.layers,k);
    for(const key of ['display','layers'])if(key in patch&&(!patch[key]||typeof patch[key]!=='object'||Array.isArray(patch[key])))
      throw Error('Invalid comparison '+key+'.');
    for(const [key,val] of Object.entries(patch.layers??{})){
      if(!Object.hasOwn(allowed,key)||typeof val!=='boolean')throw Error('Invalid comparison layer '+key+'.');
      layers[key]=val;
    }
    const {name=v.name,fps=p.rate,mode=p.paused?'fixed':p.offsetSeconds?'offset':'linked'}=patch;
    if(typeof name!=='string'||!name.trim()||name.trim().length>80||!Number.isFinite(fps)||fps<=0)
      throw Error('Enter a name up to 80 characters and a positive refresh ceiling.');
    if(!['linked','fixed','offset'].includes(mode))throw Error('Choose linked, offset or fixed time.');
    if('time' in patch&&mode!=='fixed'||'offsetSeconds' in patch&&mode==='linked')throw Error('Select the clock mode for the requested time.');
    const offset=mode==='linked'?0:'offsetSeconds' in patch?patch.offsetSeconds:p.offsetSeconds;
    if(!Number.isFinite(offset)||!Number.isSafeInteger(Math.round(1000*offset)))throw Error('Check the comparison offset.');
    const at=mode==='fixed'?('time' in patch?patch.time:comparisonClock(p,ctx.time(),ctx.project).time):null;
    if(mode==='fixed'&&(!Number.isSafeInteger(at)||at<ctx.project.start||at>ctx.project.end))
      throw Error('Choose a UTC instant within the scenario.');
    const display=patch.display?displaySettings({...v.display,...structuredClone(patch.display)}):v.display;
    const sky=v.camera.view==='sky';
    if(!sky&&('observer' in patch||'minElevation' in patch))throw Error('Observer settings require a sky window.');
    const {observer=v.camera.observer,minElevation=v.camera.minElevation}=patch;
    if(sky){
      if(typeof observer!=='string'||!Object.hasOwn(sites(),observer))throw Error('Choose an existing sky observer.');
      if(!Number.isFinite(minElevation)||minElevation<0||minElevation>90)throw Error('Choose a sky mask from 0 to 90 degrees.');
    }
    const next={...v,...windowMarkerEdits(v,patch,ctx.graph),display,layers,name:name.trim(),...(sky&&{camera:{view:'sky',observer,minElevation}})};
    if('camera' in patch){
      if(sky||patch.camera?.view!==v.camera.view)throw Error('Use a complete camera pose in the same Earth projection.');
      next.camera={...v.camera,...shotPose(patch.camera)};
    }
    if(sky&&observer!==v.camera.observer&&next.name===('Sky · '+sites()[v.camera.observer]).slice(0,80))next.name=('Sky · '+sites()[observer]).slice(0,80);
    validateViewGraphics(next,ctx.graph);
    return {next,fps,offset,at,mode};
  }
  function editPane(pane){
    const previous=pane.settingsForm?.deref();
    if(previous?.isConnected){
      const shell=previous.closest('section.sd-pane');
      if(shell){
        ctx.openTools().find(tool=>'sd-'+tool.id===shell.id)?.activate();
        return;
      }
      previous.ownerDocument.defaultView.focus();
      previous.querySelector('input')?.focus();return;
    }
    const title='Comparison settings',v=pane.view;
    let w;
    const release=()=>{pane.settingsForm=pane.transferEditor=pane.closeEditor=null;};
    const closeEditor=()=>{release();w.close();};
    const desktopEditor=()=>{
      // windowFor replaces any existing contents with the same ID, even
      // when minimized. Never overwrite another comparison's draft.
      const ids=new Set(ctx.openTools().map(tool=>tool.id));
      let id='compare-view';
      for(let i=2;ids.has(id);i++)id='compare-view-'+i;
      const editor=ctx.windowFor(id,title+' · '+v.name,'wide');
      editor.dispose=release;
      return editor;
    };
    if(pane.screen){
      // The controls and their callbacks stay in the original application.
      // Only the document hosting the settings changes.
      const dialog=el(pane.screen.root,'dialog','','sd-pane sm-settings');
      dialog.setAttribute('aria-label',title);
      const header=el(dialog,'div','','sd-head');
      el(header,'strong',title);
      btn(header,'×',closeEditor).setAttribute('aria-label','Close comparison settings');
      dialog.oncancel=e=>{e.preventDefault();closeEditor();};
      w={body:el(dialog,'div','','sd-body'),notice:el(dialog,'div','','sd-notice'),
        close(){dialog.close();dialog.remove();}};
      w.notice.setAttribute('role','status');
      dialog.showModal();
      pane.transferEditor=()=>{
        const old=w;
        w=desktopEditor();
        w.body.append(form);w.notice.textContent=old.notice.textContent;
        old.close();pane.transferEditor=null;
      };
    }else w=desktopEditor();
    pane.closeEditor=closeEditor;
    const form=el(w.body,'form');form.className='of-comparison-settings';if(typeof WeakRef==='function')pane.settingsForm=new WeakRef(form);
    const name=ctx.input(form,'Window name','name',v.name,'text',{maxLength:80});
    const sky=v.camera.view==='sky';
    const observer=sky&&ctx.select(form,'Observer','observer',sites(),v.camera.observer);
    const mask=sky&&ctx.input(form,'Minimum elevation · °','minElevation',v.camera.minElevation,'number',{min:0,max:90,step:'any'});
    if(sky)el(form,'small','North is up. The dashed circle marks the spacecraft elevation mask. Sky angles are geometric, without refraction.');
    const mode=ctx.select(form,'Time','mode',{linked:'Follow scenario',offset:'Relative to scenario',fixed:'Hold at UTC'},pane.paused?'fixed':pane.offsetSeconds?'offset':'linked');
    const shift=ctx.input(form,'Time offset · seconds','offsetSeconds',pane.offsetSeconds,'number');
    const sample=comparisonClock(pane,ctx.time(),ctx.project).time;
    const date=ctx.input(form,'Fixed time · UTC','utc',new Date(sample).toISOString().slice(0,-1),'datetime-local',{step:.001});
    const fps=ctx.input(form,'Refresh ceiling · fps','fps',pane.rate,'number');
    const help=el(form,'small');
    function update(){
      shift.disabled=shift.parentElement.hidden=mode.value!=='offset';
      date.disabled=date.parentElement.hidden=mode.value!=='fixed';
      help.textContent=mode.value==='fixed'?'Hold the clock while you move the camera. Resume returns to the linked clock.':
        mode.value==='offset'?'Negative offsets show earlier states. The clock stops at the scenario boundaries.':'Follow the main timeline, including reverse playback.';
    }
    mode.onchange=update;update();
    el(form,'h3','Display in this comparison');
    const layers=el(form,'details');layers.className='of-pane-layers';
    el(layers,'summary','Layers');
    const switches=Object.entries(layerNames(v)).map(([key,label])=>{
      const row=el(layers,'label'),box=el(row,'input');box.type='checkbox';box.name='layer-'+key;
      box.checked=layerEnabled(v.layers,key);el(row,'span',label);return [key,box];
    });
    const readLayers=()=>Object.fromEntries(switches.map(([key,n])=>[key,n.checked]));
    const markerArea=el(form,'details','','gm-comparison');
    el(markerArea,'summary','Objects & data effects');
    let markers;
    const clock=()=>{
      const fixed=mode.value==='fixed',at=fixed?Date.parse(date.value+'Z'):undefined;
      const offsetSeconds=mode.value==='offset'?shift.valueAsNumber:0;
      if((fixed&&!Number.isFinite(at))||!Number.isFinite(offsetSeconds))return sample;
      return comparisonClock({paused:fixed,lastEpoch:at,offsetSeconds},ctx.time(),ctx.project).time;
    };
    markerArea.ontoggle=()=>{
      if(!markerArea.open)return;
      if(!markers)markers=comparisonMarkers(ctx,markerArea,v,clock,readLayers);
      else markers.repaint(true);
    };
    layers.addEventListener('change',()=>markers?.repaint());
    for(const n of [mode,date,shift])n.addEventListener('change',()=>markers?.repaint(true));
    el(form,'small','Apply marker, layer, time and display changes before exporting this comparison.');
    const display=displayEditor(form,{graph:ctx.graph,data:v.display,comparison:true,sky,
      vertexScene:()=>!pane.exporting&&pane.vertexFrame,
      inspectReadouts:()=>pane.text.snapshot(true,null,true),
      inspectGuide:(shape,time,options)=>{
        if(!panes.includes(pane))throw Error('This comparison has closed.');
        if(time==null){
          if(mode.value==='offset'&&!Number.isSafeInteger(Math.round(shift.valueAsNumber*1000)))
            throw Error('Check the comparison offset.');
          // Relative times clamp like the viewer. A fixed instant outside
          // the scenario is invalid and must not preview a different time.
          time=mode.value==='fixed'?Date.parse(date.value+'Z'):clock();
        }
        const view=sky?{...v,camera:{...v.camera,observer:observer.value}}:v;
        return inspectStudioGuide(ctx.project,view,shape,time,field,ctx.graph,geometry,null,options);
      },
      guidePeriod:()=>ctx.project,viewerTime:clock,
      projection:()=>v.camera.view,layers:readLayers,
      setLayers:values=>{for(const [key,n] of switches)n.checked=values[key];markers?.repaint();},
      cameraChoices:sky?null:()=>panes.filter(x=>x.view.camera.view===v.camera.view).map(x=>({name:x===pane?'Current camera':x.view.name,camera:poseFor(x)})),
      capture:(settings,hooks)=>capturePane(pane,settings,hooks)});
    const actions=el(form,'div','','sd-actions');
    btn(actions,'Apply',()=>{
      try{
        if(!panes.includes(pane))throw Error('This comparison has closed.');
        if(!form.reportValidity())return;
        const fixed=mode.value==='fixed',at=fixed?Date.parse(date.value+'Z'):null;
        const offset=shift.valueAsNumber;
        configure(pane,{...(sky&&{observer:observer.value,minElevation:mask.valueAsNumber}),name:name.value,fps:fps.valueAsNumber,mode:mode.value,...(fixed&&{time:at}),
          ...(mode.value==='offset'&&{offsetSeconds:offset}),display:display.read(),
          layers:readLayers(),...markers?.read()});
        closeEditor();
      }catch(e){w.notice.textContent=e.message;}
    },'primary');
    btn(actions,'Cancel',closeEditor);
    form.onsubmit=e=>e.preventDefault();
  }
  function add(view,rate=8,paused=false,offsetSeconds=0,at){
    const camera=view.camera,map=camera.view==='map',sky=camera.view==='sky',orbit=orbitControl(),home=structuredClone(camera);
    orbit.aim(camera.rotation?new THREE.Quaternion().fromArray(camera.rotation):globeRotation(camera.yaw??0,camera.pitch??0),true);
    const firstDocked=stack.hidden;
    stack.hidden=false;
    const host=el(stack,'div','','sd-scene');
    const header=el(host,'div','','sd-scene-head');
    const title=el(header,'span',view.name);title.title=view.name;
    // Keep the text and accessible name on the same control when a dock
    // shrinks or moves between documents. CSS chooses the compact icon.
    function icon(button,name,d){
      const doc=button.ownerDocument,ns='http://www.w3.org/2000/svg';
      const svg=doc.createElementNS(ns,'svg'),path=doc.createElementNS(ns,'path');
      svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('aria-hidden','true');
      path.setAttribute('d',d);svg.append(path);
      button.setAttribute('aria-label',name);
      button.replaceChildren(name,svg);
    }
    const canvas=el(host,'canvas');
    canvas.tabIndex=0;canvas.setAttribute('aria-label','Comparison · '+view.name);
    const label=el(host,'small','Waiting for first frame');
    const pane={paths:createPathRenderer(sat,{cacheBytes:pathCapacity.comparison}),view,host,canvas,label,rate,paused,offsetSeconds,lastEpoch:at,text:displayOverlay(host,true),drawn:false,last:0,dirty:true,objects:[],tracks:compileTracks(view),
      missed:0,since:0,frames:0,measured:null};
    pane.togglePaths=()=>{
      if(pane.exporting)return;
      if(pane.paths.canceled)pane.paths.resume();else pane.paths.cancel();
      pane.dirty=true;
    };
    const progressButton=pane.progressButton=btn(host,'Cancel paths',pane.togglePaths,'of-comparison-progress');
    progressButton.hidden=true;
    pane.text.onLayout=()=>{pane.dirty=true;};
    pane.savePanel=(index,panel,source)=>{
      const data=view.display;
      if(pane.exporting||source!==data||!data?.blocks[index])return;
      view.display={...data,blocks:data.blocks.map((b,i)=>index===i?{...b,panel}:b)};
      const form=pane.settingsForm?.deref();
      if(form?.isConnected){
        const card=form.querySelectorAll('[name=blockText]')[index]?.closest('.of-block');
        if(card)for(const key of ['x','y','parkX','parkY','width','plotHeight']){
          const control=card.querySelector('[name="panel-'+key+'"]');
          if(control)control.value=panel[key];
        }
      }
      pane.dirty=true;mark();
      return view.display;
    };
    const track=btn(header,'Path',()=>{
      view.layers.track=!view.layers.track;track.setAttribute('aria-pressed',String(view.layers.track));
      pane.dirty=true;mark();
    });
    track.setAttribute('aria-pressed',String(view.layers.track));
    icon(track,'Path','M16 4C12 1 0 11 3 15S17 11 17 6 M14 4a2 2 0 1 0 4 0a2 2 0 1 0-4 0');
    track.title='Show orbit paths in this comparison';
    const buttons={track};
    for(const [key,name] of sky?[['labels','Labels'],['grid','Grid'],['moon','Sun / Moon']]:[['labels','Labels'],['clouds','Clouds'],map?['night','Day/night']:['borders','Borders']]){
      const b=btn(header,name,()=>{
        view.layers[key]=!view.layers[key];
        b.setAttribute('aria-pressed',String(view.layers[key]));pane.dirty=true;mark();
      },'sm-extra');
      buttons[key]=b;b.setAttribute('aria-pressed',String(!!view.layers[key]));
    }
    const frame=map||sky?null:btn(header,camera.inertial?'ECI':'ECEF',()=>{
      const angle=sat.gstime(comparisonClock(pane,ctx.time(),ctx.project).time/86400000+2440587.5);
      camera.inertial=!camera.inertial;orbit.rebase(camera.inertial?angle:-angle);
      camera.rotation=orbit.current.toArray();frame.textContent=camera.inertial?'ECI':'ECEF';
      pane.dirty=true;mark();
    },'sm-extra');
    if(frame)frame.title='Switch between Earth-fixed and inertial camera frames';
    pane.aim=()=>{
      orbit.aim(camera.rotation?new THREE.Quaternion().fromArray(camera.rotation):globeRotation(camera.yaw??0,camera.pitch??0),true);
      if(frame)frame.textContent=camera.inertial?'ECI':'ECEF';
    };
    if(!sky)btn(header,'Reset camera',()=>{
      for(const key of Object.keys(camera))delete camera[key];
      Object.assign(camera,structuredClone(home));
      pane.aim();
      pane.dirty=true;mark();
    },'sm-extra');
    const pause=btn(header,paused?'Resume':'Pause',()=>{
      if(!pane.paused)pane.lastEpoch??=comparisonClock(pane,ctx.time(),ctx.project).time;
      pane.paused=!pane.paused;updatePause();
      pane.dirty=true;mark();
    });
    function updatePause(){
      const label=pane.paused?'Resume':'Pause';
      if(pause.getAttribute('aria-label')===label)return;
      icon(pause,label,pane.paused?'M6 3L17 10L6 17Z':'M7 4V16M13 4V16');
      pause.title=pane.paused?'Resume linked time':'Pause this comparison';
    }
    updatePause();
    pane.sync=()=>{
      title.textContent=title.title=view.name;
      pane.screen?.rename(view.name);
      canvas.setAttribute('aria-label','Comparison · '+view.name);
      updatePause();
      for(const [key,b] of Object.entries(buttons))b.setAttribute('aria-pressed',String(view.layers[key]!==false));
    };
    const settings=btn(header,'⚙',()=>editPane(pane));
    settings.title=sky?'Sky settings · observer, elevation mask, paths, geometry and readouts':'Comparison settings · time, paths, geometry and readouts';
    settings.setAttribute('aria-label','Comparison settings');
    pane.detach=btn(header,'Detach',()=>ctx.monitorController.openScene(pane));
    icon(pane.detach,'Detach','M9 4H3V17H16V11M11 3H17V9M17 3L9 11');
    pane.detach.title='Move this comparison to a separate window';
    const closeButton=btn(header,'×',()=>close(pane));
    closeButton.setAttribute('aria-label','Close comparison');closeButton.title='Close comparison';
    panes.push(pane);
    let prev,moved=0;
    function move(x,y,dx,dy,zoom=0){
      if(map)camera.map=moveMap(mapWindow(canvas.clientWidth,canvas.clientHeight,camera.map),Math.exp(-zoom),x,y,dx,dy);
      else{
        const sensitivity=Math.min(1,Math.exp(camera.zoom))*2.4/canvas.clientHeight;
        orbit.drag(dx*sensitivity,dy*sensitivity);orbit.follow(1);
        camera.rotation=orbit.current.toArray();camera.zoom=Math.max(MIN_GLOBE_ZOOM,Math.min(3.62,camera.zoom+zoom));
      }
      pane.dirty=true;
    }
    if(!sky){
      canvas.onpointerdown=e=>{prev=e;moved=0;canvas.setPointerCapture(e.pointerId);};
      canvas.onpointermove=e=>{
        if(!prev||!canvas.hasPointerCapture(e.pointerId))return;
        moved+=Math.hypot(e.clientX-prev.clientX,e.clientY-prev.clientY);
        move(e.offsetX,e.offsetY,e.clientX-prev.clientX,e.clientY-prev.clientY);prev=e;
      };
      canvas.onpointerup=()=>{prev=null;mark();};
      canvas.onpointercancel=()=>{prev=null;};
      canvas.onwheel=e=>{e.preventDefault();move(e.offsetX,e.offsetY,0,0,Math.sign(e.deltaY)*.16);mark();};
      canvas.onkeydown=e=>{
        const delta={ArrowLeft:[32,0],ArrowRight:[-32,0],ArrowUp:[0,32],ArrowDown:[0,-32],
          '+':[0,0,-.16],'=':[0,0,-.16],'-':[0,0,.16]}[e.key];
        if(!delta||e.ctrlKey||e.metaKey||e.altKey)return;
        e.preventDefault();move(canvas.clientWidth/2,canvas.clientHeight/2,...delta);mark();
      };
    }
    canvas.onclick=e=>{
      if(moved>4)return;
      const k=Math.max(canvas.width/canvas.clientWidth,canvas.height/canvas.clientHeight);
      const px=canvas.width/2+(e.offsetX-canvas.clientWidth/2)*k,py=canvas.height/2+(e.offsetY-canvas.clientHeight/2)*k;
      let match,best=Infinity;
      const tolerance=e.pointerType==='touch'?18:10;
      for(const item of pane.objects){
        const distance=(item.x-px)**2+(item.y-py)**2;
        const reach=Math.max(tolerance*k,item.radius);
        if(distance<best&&distance<=reach*reach){best=distance;match=item;}
      }
      if((!match||e.shiftKey)&&!pane.exporting&&inspectPathEvent(canvas,pane.paths,
        {x:e.offsetX,y:e.offsetY,radius:tolerance},ctx.project,
        time=>configure(pane,{mode:'fixed',time}),true))return;
      if(match)ctx.pick(match.id);
    };
    ctx.monitorController.list();
    // A script can capture the primary immediately after opening a pane.
    // Commit the new dock width before the next ResizeObserver delivery.
    if(firstDocked)sizePrimary();
    return pane;
  }
  function sourceView(source,observer){
    if(source==='new-sky'){
      const locations=sites();
      observer??=Object.keys(locations)[0];
      if(!Object.hasOwn(locations,observer))throw Error('Add a location to use as the sky observer.');
      const v=structuredClone(activeWindow(ctx.project));
      v.sourceView=v.id;delete v.id;
      v.name=('Sky · '+locations[observer]).slice(0,80);
      v.camera={view:'sky',observer,minElevation:0};
      v.layers={...viewDefaults,...v.layers,grid:true,moon:true,locations:false};
      if(v.display){
        delete v.display.geometry;delete v.display.capture;delete v.display.capturePresets;
      }
      return v;
    }
    const saved=source.startsWith('saved:')&&ctx.snapshot().workspace.views.find(v=>v.id===source.slice(6));
    if(saved)return structuredClone(saved);
    if(source!=='new-map'&&source!=='new-globe')throw Error('Choose an existing saved view or an Earth projection.');
    const map=source==='new-map';
    return {name:map?'World map':'3D Earth',
      camera:{view:map?'map':'globe',zoom:0,yaw:Math.PI,pitch:.25,map:{x:.5,y:.5,zoom:1}},
      layers:structuredClone(activeWindow(ctx.project).layers)};
  }
  function addSource(source,fps,observer){
    const pane=add(sourceView(source,observer),fps);
    mark();return pane;
  }
  ctx.monitorScenes={add:addSource,close,attach,sitePicker,edit:editPane,get panes(){return panes;},
    describe:()=>panes.map(describe),
    async inspectGeometry(index,shape,time,options){
      const pane=Number.isInteger(index)&&panes[index];
      if(!pane)throw Error('Choose an open comparison by index.');
      const t=time??comparisonClock(pane,ctx.time(),ctx.project).time;
      const audit=await inspectStudioGuide(ctx.project,pane.view,shape,t,field,ctx.graph,geometry,null,options);
      return {...audit,comparison:index,view:pane.view.name};
    },
    markerConflicts(index){
      const pane=Number.isInteger(index)&&panes[index];
      if(!pane)throw Error('Choose an open comparison by index.');
      return Array.from(markerConflicts(ctx.project,pane.view));
    },
    inspectMarker(index,id,time){
      const pane=Number.isInteger(index)&&panes[index];
      if(!pane)throw Error('Choose an open comparison by index.');
      const t=time??comparisonClock(pane,ctx.time(),ctx.project).time;
      const audit=explainMarker(ctx.project,pane.view,id,t,field,ctx.camera.markerPose);
      return {...audit,comparison:index,view:pane.view.name};
    },
    open(options){
      if(!options||typeof options!=='object'||Array.isArray(options))throw Error('Provide a comparison source.');
      const {source,viewId,...patch}=options;
      if(!['map','globe','sky','saved'].includes(source))throw Error('Choose map, globe, sky or saved.');
      if(source==='saved'?typeof viewId!=='string'||!viewId:viewId!==undefined)throw Error('Specify viewId only for a saved comparison.');
      if(source==='sky'&&typeof patch.observer!=='string')throw Error('Specify a sky observer.');
      const view=sourceView(source==='saved'?'saved:'+viewId:'new-'+source,patch.observer);
      // Validate the complete request before allocating a canvas or marking
      // the project dirty. The initial pose becomes this window's home.
      const {next,fps,mode,offset,at}=prepareSettings({view,rate:8,offsetSeconds:0},patch);
      const pane=add(next,fps,mode==='fixed',offset,at);
      mark();return describe(pane,panes.indexOf(pane));
    },
    remove(index){
      const p=Number.isInteger(index)&&panes[index];
      if(!p)throw Error('Choose an open comparison by index.');
      if(p.exporting)throw Error('Wait for this comparison export to finish.');
      if(p.settingsForm?.deref()?.isConnected)throw Error('Apply or close the comparison settings draft first.');
      close(p);
    },
    style(index,patch){
      const p=Number.isInteger(index)&&panes[index];
      if(p?.settingsForm?.deref()?.isConnected)throw Error('Apply or close the comparison settings draft first.');
      configure(p,patch);return describe(p,index);
    },
    applyPreset(index,preset,options){
      const p=Number.isInteger(index)&&panes[index];
      if(!p)throw Error('Choose an open comparison by index.');
      const view=describe(p,index);
      const result=applyDisplayPreset(preset,view,options,{projection:view.camera.view,graph:ctx.graph,
        layerKeys:Object.keys(view.layers)});
      return this.style(index,result);
    },
    readouts(index,{waitForRender,diagnostics,signal,samples}={}){
      const p=Number.isInteger(index)&&panes[index];
      if(!p)throw Error('Choose an open comparison by index.');
      const read=()=>p.text.snapshot(diagnostics,null,samples);
      return waitForRender?renderedSnapshot(p,signal,read):read();
    },
    pathEvents(index,query,{waitForRender,signal}={}){
      const p=Number.isInteger(index)&&panes[index];
      if(!p)throw Error('Choose an open comparison by index.');
      if(p.exporting)throw Error('Wait for the comparison export to finish.');
      const read=()=>pathEventSnapshot(p.paths,query);
      return waitForRender?renderedSnapshot(p,signal,read):read();
    },
    pathRendering(index,action){
      const p=Number.isInteger(index)&&panes[index];
      if(!p)throw Error('Choose an open comparison by index.');
      if(action!=='status'&&p.exporting)throw Error('Wait for the comparison export to finish.');
      if(action==='cancel'&&p.paths.active||action==='resume'&&p.paths.canceled)p.togglePaths();
      return p.paths.status();
    },
    capture(index,options,hooks){
      const p=panes[index];
      if(!Number.isInteger(index)||!p)throw Error('Choose an open comparison by index.');
      return capturePane(p,captureRequest(p.view.display,options),hooks);
    }};
  if(typeof WeakRef==='function')comparisons=new WeakRef(ctx.monitorScenes);
  function editor(){
    const w=ctx.windowFor('compare','Compare views'),p=ctx.project;
    const source=ctx.select(w.body,'Start from','source',{'new-map':'World map','new-globe':'3D Earth',
      ...p.targets?.length&&{'new-sky':'Local sky'},
      ...Object.fromEntries(p.workspace.views.map(v=>[v.id,v.name+' · saved view']))});
    const observer=sitePicker(w.body,source);
    if(!observer)el(w.body,'small','Add a location or moving platform to enable Local sky.');
    const fps=ctx.select(w.body,'Refresh limit','fps',{2:'2 fps',8:'8 fps',15:'15 fps',24:'24 fps'},8);
    el(w.body,'p','Drag or scroll to move a comparison camera. Use its settings to offset the clock, hold a UTC instant or change display properties. Weather imagery is shared.');
    btn(w.body,'Add comparison',()=>{
      const key=source.value;
      addSource(['new-map','new-globe','new-sky'].includes(key)?key:'saved:'+key,+fps.value,observer?.value);w.close();
    },'primary');
    if(panes.length)btn(w.body,'Close comparisons',()=>{clear();mark();w.close();});
  }
  function skyDisplay(p,display=visualDefaults){
    if(display.paths?.length)return display;
    if(p.skyPaths?.source===display)return p.skyPaths;
    const path={...pathDefaults,past:display.pastMinutes??5,future:display.futureMinutes??5,units:'minutes',
      stepSeconds:12,width:pathDefaults.width*(display.pathWidth??1),opacity:display.pathOpacity??100,
      pastColor:display.pastColor??pathDefaults.pastColor,futureColor:display.futureColor??pathDefaults.futureColor};
    p.skyPaths={source:display,paths:[path]};
    return p.skyPaths;
  }
  function frame({scene,canvas:main,controls,time:clock,now,observer,rate}){
    if(!panes.length||document.hidden)return;
    if(ctx.monitorScenes.probe&&scene.graphicsSample)ctx.monitorScenes.probe(scene.graphicsSample());
    const slow=now-lastFrame>60;
    lastFrame=now;
    for(let j=0;j<panes.length;j++){
      index=(index+1)%panes.length;
      const p=panes[index],{canvas,request:job}=p;
      if(p.exporting&&!job)continue;
      try{
        const view=job?.view??p.view;
        if(job){
          checkVisible(p);
          if(p.pendingLines)continue;
          if(ctx.project!==job.project||canvas.ownerDocument!==job.origin||canvas.clientWidth!==job.w||canvas.clientHeight!==job.h)
            throw Error('The comparison changed during export.');
        }
        const sample=job?{time:job.time,rate:0}:comparisonClock(p,clock,ctx.project,rate),time=sample.time;
        if(p.screen?.popup.closed)p.screen.close(false);
        const dpr=canvas.ownerDocument.defaultView?.devicePixelRatio||1;
        if(canvas.clientWidth!==p.lastWidth||canvas.clientHeight!==p.lastHeight||p.lastDpr!==dpr)p.dirty=true;
        if(p.screen?.d.hidden||!canvas.clientHeight||!canvas.clientWidth||!job&&p.paused&&p.drawn&&!p.dirty){
          p.since=p.frames=0;continue;
        }
        if(!job&&!p.dirty&&now-p.last<1000/p.rate*(slow?2:1))continue;
        const local=view.camera.view==='sky';
        const k=job?job.factor:Math.min(local?Infinity:Math.min(main.width/canvas.clientWidth,main.height/canvas.clientHeight),
          Math.min(dpr,
            (p.screen?2560:900)/canvas.clientWidth,(p.screen?1440:560)/canvas.clientHeight));
        const pixels=job?Math.round:Math.floor;
        const w=pixels(canvas.clientWidth*k),h=pixels(canvas.clientHeight*k);
        if(!w||!h){if(job)throw Error('The comparison buffer is too small.');continue;}
        sizeSurface(canvas,w,h);
        const cssMap=job&&view.camera.view==='map'?mapWindow(job.w,job.h,view.camera.map):null;
        const map=cssMap?{w,h,left:cssMap.left*k,top:cssMap.top*k,width:cssMap.width*k}:
          view.camera.view==='map'?mapWindow(w,h,view.camera.map):null;
        if(map)flat??=flatEarth(scene,false);
        const chart=local&&comparisonChart(canvas,p.text.root,w,h,k,job);
        const sky=local?skyProjection(ctx.graph.objects.get(view.camera.observer)?.point,time,chart,view.camera.minElevation):null;
        const cam=local?null:scene.compare(canvas,view,map?flat:null,map,now,time,controls.layers,map?null:gear(view,time),job?.settings);
        if(!local&&!cam){if(job)throw Error('The shared render buffer is unavailable.');continue;}
        if(!job){
          p.lastEpoch=time;
          // The renderer shares one auxiliary camera across comparisons.
          // Keep each pane's last pose even when the pane is paused.
          const camera=!map&&!local?(p.vertexCamera??=new THREE.PerspectiveCamera()).copy(cam,false):null;
          // Do not retain caption reservations or append draft strokes to a
          // paused pane's annotation layout.
          p.vertexFrame={canvas,w,h,time,map,sky:sky&&{...sky},cam:camera,sat,refresh(){p.dirty=true;},
            geometry:specs=>geometry(specs,time,!!map,null,local)};
        }
        p.lastWidth=canvas.clientWidth;p.lastHeight=canvas.clientHeight;p.lastDpr=dpr;
        const c=canvas.getContext('2d');
        // Readouts need current marker positions before they can be laid
        // out. Collect chart obstacles here and reserve them after that pass.
        const skyBlocks=local&&view.display?.avoidLabels!==false?[]:null;
        // A range link seen end-on can be much wider than its spacecraft
        // symbol. Keep both its own name and nearby names clear of the rim.
        let rings,guides;
        if(skyBlocks)sky.reserveGuide=(path,pad)=>(guides??=[]).push({path,pad});
        const ringKey=(x,y)=>Math.round(y)*(w+1)+Math.round(x);
        if(skyBlocks)sky.reserveRing=(x,y,r)=>{
          rings??=new Map();
          const key=ringKey(x,y);
          rings.set(key,Math.max(r/k,rings.get(key)??0));
          skyBlocks.push([(x-r)/k,(y-r)/k,2*r/k,2*r/k]);
        };
        if(job?.settings.background==='transparent')c.clearRect(0,0,w,h);
        let lines;
        if(map){
          p.linework??=comparisonLines(scene.mapAssets);
          lines=p.linework.draw(c,map,view.layers,view.display,k,job);
          if(lines.pending&&p.pendingLines!==lines.pending){
            // Wake fixed-time panes on completion without spinning the GPU
            // while the local coastline or border file is still in flight.
            const pending=p.pendingLines=lines.pending;
            pending.then(()=>{if(p.pendingLines===pending){p.pendingLines=null;p.dirty=true;}});
          }
          if(job&&lines.pending)continue;
        }
        if(local){
          if(job&&!sky.observer)throw Error('No observer position at this instant.');
          const bodies=sky.observer&&view.layers.moon?celestialBodies(sky.observer,time,astronomy):[];
          comparisonSky(c,chart,{grid:view.layers.grid,transparent:job?.settings.background==='transparent',minElevation:sky.minElevation,bodies,display:view.display,
            pixelRatio:k,reserve:skyBlocks?((x,y,a,b)=>skyBlocks.push([(x-a)/k,(y-b)/k,2*a/k,2*b/k])):undefined});
        }
        c.font=Math.max(1,Math.round(10*k))+'px monospace';p.objects=[];
        const record=ctx.flight().record,selected='sat:'+record?.[0];
        const available=!local||!!sky.observer;
        const poses=available&&(local?view.layers.satellites||record:view.layers.locations||view.layers.satellites)?positions(time,undefined,local):new Map();
        const target=local&&poses.get(selected);
        const look=target&&sky.look(target.fixed,target.velocity);
        const draw=available&&view.layers.track&&view.layers.satellites;
        let refining=false,pathStatus='';
        if(!draw&&(p.paths.active||p.paths.canceled))p.paths.clear();
        const custom=draw&&p.paths.prepare(ctx.project,view,record,local?skyDisplay(p,view.display):view.display);
        if(job&&p.paths.canceled)throw Error('Resume paths before exporting this comparison.');
        const captions=[];
        if(draw&&p.paths.active){
          const progress=p.paths.render(c,{time,map,cam,sky,captions,k:1,eventScale:k,inertial:view.camera.inertial,track:id=>p.tracks['sat:'+id],band:p.tracks.band,appearance,field,source:p.tracks,still:sample.rate===0});
          if(job&&progress?.errors)throw Error('A requested comparison path is unavailable.');
          refining=progress?.done<progress?.total;
          if(progress?.waiting)pathStatus=' · Computing orbit events';
          else if(progress?.errors)pathStatus=' · '+progress.errors+' paths unavailable';
          else if(progress?.preview)pathStatus=' · Pause for full paths';
        }
        p.progressButton.hidden=!!job||!p.paths.canceled&&!refining;
        if(!p.progressButton.hidden)p.progressButton.textContent=p.paths.canceled?'Resume paths':'Cancel paths';
        if(!local&&record&&draw&&!custom&&poses.has(selected)&&
          markerSettings(ctx.project,selected,view,'window',record).visible)
          drawPath(job?{...p,view}:p,c,map,cam,time,poses.get(selected),k,record);
        const primitives=local&&!sky.observer||!job&&canvas.classList?.contains('of-edit-solo')?[]:
          geometry(view.display?.geometry,time,!!map,null,local);
        if(job&&primitives.error)throw primitives.error;
        refining||=!!primitives.pending;
        c.save();
        if(map){c.beginPath();c.rect((map.w-map.width)/2,map.top,map.width,map.width/2);c.clip();}
        if(local){
          c.beginPath();c.arc(chart.x,chart.y,chart.r*(1-sky.minElevation/90),0,2*Math.PI);c.clip();
        }
        paintGeometry(c,primitives,map,cam,1,time,sat,captions,k,null,sky);
        c.restore();
        const trails=view.layers.trails!==false&&view.layers.satellites?
          markerTrails(view.display,map,cam,w,h,view.camera.inertial,k,sky):null;
        if(local){
          c.save();c.beginPath();
          c.arc(chart.x,chart.y,chart.r*(1-sky.minElevation/90),0,2*Math.PI);c.clip();
        }
        // Keep only requested readout anchors. Several cards may share one
        // object, and the marker list can contain thousands of entries.
        let anchors;
        if(view.display?.textVisible)for(const block of view.display.blocks){
          const id=block.visible&&block.panel?.object;
          if(id)(anchors??=new Map()).set(id==='@selected'?selected:id,null);
        }
        function projected(pose,spot){
          if(local)return spot;
          if(map)return projectMap(map,pose);
          if(earthBlocks(cam.position,pose.xyz))return;
          const pos=pose.xyz.clone().project(cam);
          if(Math.abs(pos.z)<=1&&Math.abs(pos.x)<=1&&Math.abs(pos.y)<=1)return {x:(1+pos.x)*w/2,y:(1-pos.y)*h/2};
        }
        for(const [id,pose] of poses){
          const n=ctx.graph.objects.get(id);
          if(!n||local&&n.point||!view.layers[n.point?'locations':'satellites'])continue;
          const spot=local&&sky.pixel(id===selected?look:sky.look(pose.fixed));
          if(local&&!spot)continue;
          const style=appearance(id,markerSettings(ctx.project,id,view,'window',n.record??null),time,view);
          if(!style.visible||style.opacity===0)continue;
          const pixel=projected(pose,spot);
          if(!pixel)continue;
          if(anchors?.has(id))anchors.set(id,pixel);
          if(!n.point)trails?.draw(c,pose,pixel,style,time,id,ctx.camera?.markerPose);
          p.objects.push({id,x:pixel.x,y:pixel.y,style});
        }
        if(local)c.restore();
        {
          let hiddenAnchors,canvasBox;
          const projectPoint=(id,followHidden)=>{
            if(id==='@selected')id=selected;
            let pt=anchors?.get(id);
            if(!pt&&followHidden&&available&&(!local||!ctx.graph.objects.get(id)?.point)){
              if(hiddenAnchors?.has(id))pt=hiddenAnchors.get(id);
              else{
                const pose=poses.get(id)??positions(time,[id],local).get(id);
                if(pose)pt=projected(pose,local&&sky.pixel(sky.look(pose.fixed)));
                (hiddenAnchors??=new Map()).set(id,pt);
              }
            }
            if(!pt)return;
            canvasBox??=canvas.getBoundingClientRect();
            return {x:canvasBox.left+pt.x/k,y:canvasBox.top+pt.y/k};
          };
          // Export cameras are temporary. The legend and its current page
          // belong to the pane, whose bindings stay fixed during capture.
          const plotsPending=p.text(view.display??visualDefaults,{time,view:p.view,capturing:!!job,
            captureSurface:job&&{canvas,job,map:cssMap},
            readSubject:id=>plotPose?.subject?.(id,time,sky),
            sampleSelected:plotPose&&((key,t)=>{
              const pose=record&&plotPose(selected,t);
              if(!pose)return;
              if(Object.hasOwn(pose,key))return pose[key];
              return local?sky.look(pose.fixed,pose.velocity,t)?.[key]:undefined;
            }),savePanel:p.savePanel,showPaths:draw&&p.paths.active,projectPoint,project:ctx.project,record,rate:sample.rate,count:p.objects.length,
            inertial:!map&&!local&&view.camera.inertial,frame:local?'Topocentric':undefined,
            observerName:local?ctx.graph.objects.get(view.camera.observer)?.name:undefined,
            observerId:view.camera.observer,minElevation:view.camera.minElevation,
            focus:local?(look?{...look,speed:target.speed,altitude:target.altitude,latitude:target.latitude,longitude:target.longitude}:null):scene.focusAt(observer,time,controls)},field);
          if(plotsPending&&job?.settings.annotations!==false){
            refining=true;
            if(!pathStatus)pathStatus=' · Sampling plots';
          }
          if(local){
            const next=comparisonChart(canvas,p.text.root,w,h,k,job);
            if(next.x!==chart.x||next.y!==chart.y||next.r!==chart.r)refining=true;
          }
        }
        const coordinates=map&&coordinatesEnabled(view.layers,view.display,job);
        const labels=job?.settings.annotations!==false&&(coordinates||captions.length||p.paths.events.size||view.layers.labels&&p.objects.length)?
          captionSpace(canvas,p.text.root,view.display,null,job,cssMap??(map&&mapWindow(canvas.clientWidth,canvas.clientHeight,view.camera.map)),p.paths.events,k):null;
        const radiusScale=(view.display?.markerScale??1)/2;
        if(labels&&skyBlocks)for(const rect of skyBlocks)labels.reserve(...rect);
        if(labels&&guides)for(const {path,pad} of guides){
          let from;
          for(const p of path){
            const to={x:p.x/k,y:p.y/k};
            if(from)labels.connector({from,to},1+pad/k);
            from=to;
          }
        }
        let priority;
        c.save();c.shadowColor='#020914';c.shadowBlur=4*k;
        for(const pixel of p.objects){
          const {x,y,style}=pixel,r=style.size*radiusScale;
          pixel.radius=k*r;
          c.globalAlpha=style.opacity??1;c.fillStyle=style.color;
          markerSymbol(c,x,y,k*r,style.angle);c.fill();
          labels?.reserve(x/k-r,y/k-r,2*r,2*r,0);
          if(pixel.id===selected)priority=pixel;
        }
        if(labels&&view.layers.labels){
          c.textAlign='left';c.textBaseline='middle';
          const caption=({x,y,id,style})=>{
            if(!style.label)return;
            const text=ctx.graph.objects.get(id).name+(style.suffix??'');
            const radius=Math.max(style.size*radiusScale,rings?.get(ringKey(x,y))??0);
            const spot=labels.place(x/k,y/k,radius,c.measureText(text).width/k,13);
            if(!spot)return;
            c.globalAlpha=style.opacity??1;c.fillStyle=style.color;
            if(spot.leader)paintLabelLeader(c,x,y,spot.leader,k);
            c.fillText(text,spot.left*k,(spot.top+6.5)*k);
          };
          if(priority)caption(priority);
          for(const pixel of p.objects)if(pixel!==priority)caption(pixel);
        }
        c.restore();
        if(labels)paintCaptions(c,captions,labels,k,map,p.paths.events);
        if(coordinates)p.linework.captions(c,map,view.display,k,job,labels);
        for(const pixel of p.objects)pixel.style=null;
        if(job){
          if(!refining){
            const packed=compositeViewer(job.output,canvas,job.settings,job.factor,cssMap,job.settings.annotations,true);
            const report=job.report?p.text.snapshot(true,packed):null;
            p.request=null;job.resolve(report);
          }
          break;
        }
        if(!p.since||now-p.last>2500){p.since=now;p.frames=0;}
        else if(++p.frames&&now-p.since>=1000){
          p.measured=p.frames*1000/(now-p.since);
          p.missed+=Math.max(0,Math.round((now-p.since)*p.rate/1000)-p.frames);
          p.since=now;p.frames=0;
        }
        const timing=p.paused?'Paused':p.offsetSeconds?(p.offsetSeconds>0?'+':'')+p.offsetSeconds+' s':'';
        const site=local?(sky.observer?.label??ctx.graph.objects.get(view.camera.observer)?.name??'Observer')+' · '+(available?Number(sky.minElevation.toPrecision(12))+'°+':'Position unavailable')+' · ':'';
        if(lines?.error)pathStatus+=' · '+lines.error;
        if(lines?.pending)pathStatus+=' · Loading map lines';
        p.label.textContent=site+(timing?timing+' · ':'')+(sample.clipped?'At limit · ':'')+new Date(time).toISOString().slice(0,19).replace('T',' ')+' UTC · '+
          (p.measured==null?'≤ ':p.measured.toFixed(1)+' / ')+p.rate+' fps'+(p.missed?' · '+p.missed+' skipped':'')+pathStatus;
        p.label.title='Estimated missed refreshes against the requested rate since opening. Hidden and paused panes are excluded.';
        p.renderedTime=time;
        if(!lines?.pending)finishReadouts(p);
        p.screen?.frame();
        p.last=now;p.drawn=!refining;p.dirty=refining;
        break;
      }catch(e){
        if(!job){finishReadouts(p,e);throw e;}
        p.request=null;job.reject(e);break;
      }
    }
  }
  return {editor,clear,frame,refresh(){releaseHardware(true);for(const p of panes){p.tracks=compileTracks(p.view);p.drawn=false;p.dirty=true;}},
    save:()=>panes.map(({view,rate,paused,offsetSeconds,lastEpoch})=>({view,rate,paused,...(offsetSeconds&&{offsetSeconds}),...(paused&&lastEpoch!=null&&{time:lastEpoch})})),
    restore(data=[]){clear();for(const entry of data)add(structuredClone(entry.view),entry.rate,entry.paused,entry.offsetSeconds,entry.time);}};
}
