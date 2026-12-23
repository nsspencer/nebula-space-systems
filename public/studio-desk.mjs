import {selectionInspector} from './studio-inspect.mjs';
import {combineLayers} from './studio-layer.mjs';
import {getCompute,labWorker} from './compute-settings.mjs';
import {instrumentLayer} from './studio-instrument-layer.mjs';
import {antennaLayer} from './rf-antenna-layer.mjs';
import {antennaSettings,resolvedProfile} from './rf-paths.mjs';
import {documents} from './studio-documents.mjs';
import {createManager} from './studio-manager.mjs';
import {timeline} from './studio-timeline.mjs';
import {objectBrowser} from './studio-browser.mjs';
import {commands} from './studio-actions.mjs';
import {reviewCommands} from './script-editor.mjs';
import {recordedEdit} from './script-program.mjs';
import {propertyEditor} from './studio-properties.mjs';
import {layout} from './studio-layout.mjs';
import {cameras} from './studio-camera.mjs';
import {captureWorkspace,restoreWorkspace} from './workspace-view.mjs';

export function createDesk(api){
  const {el,root,get,btn,say,pick,toggle}=api;
  const styles=document.createElement('link');styles.rel='stylesheet';styles.href='/studio-desk.css';document.head.append(styles);
  const multiple=new Set(),jobs=new Map(),windows=new Map();
  const contexts=new WeakMap();
  function currentContext(){
    const graph=api.graph;
    if(!graph)return null;
    if(!contexts.has(graph))contexts.set(graph,Symbol());
    return contexts.get(graph);
  }
  let serial=0,worker,documentLayer,orbitLayer,reportLayer,projectId,library=[];
  const messages=[];
  const minimized=el(root,'nav','','sd-minimized');
  // Equipment messages can change as a gimbal slews or a beam disappears.
  // Share one measured strip so simultaneous statuses and the anchored
  // annotation stacks never draw into the same space.
  const statusHost=el(root,'div','','sd-equipment-status');
  const statusSize=new ResizeObserver(([entry])=>{
    const h=Math.ceil(entry.contentRect.height);
    root.style.setProperty('--sd-equipment-height',h?(h+6)+'px':'0px');
  });
  statusSize.observe(statusHost);
  minimized.setAttribute('aria-label','Minimized tools');
  let beam,fields;
  const pins=new Map();
  function overlay(){
    const gear=combineLayers(beam,...pins.values());
    if(gear)gear.group.userData.viewerEquipment=true;
    api.layer(combineLayers(documentLayer,orbitLayer,gear,reportLayer,fields));
  }
  function clearPins(){for(const layer of pins.values())layer.dispose();pins.clear();}
  function pinDevices(p){
    clearPins();
    const view=p.workspace.views.find(v=>v.id===p.workspace.activeView);
    if(view.camera.view!=='globe')return;
    for(const s of view.display?.geometry??[]){
      if(!s.visible||s.ride?.only||s.kind!=='device'||pins.has(s.origin))continue;
      const n=api.graph.items.get(s.origin);
      if(n?.device&&(n.device.history||api.graph.items.get(n.id+'-axis')?.params?.mountModel==='joints'))
        pins.set(s.origin,instrumentLayer(ctx,n,s));
      else if(n?.op==='rfAntenna'){
        const enabled=s.effects?.length?t=>{
          const style=camera.equipmentStyle(s,t);
          if(style)layer.setOpacity(style.opacity/100);
          return !!style;
        }:s.when?t=>camera.field(s.when,'value',t)===true:null;
        const layer=antennaLayer(ctx,{...n,antenna:antennaSettings(n)},enabled);
        pins.set(s.origin,layer);
      }
    }
  }
  function instrument(id,refresh=false){
    let n=id&&api.graph?.items.get(id);
    if(n?.owner&&api.graph.items.get(n.owner)?.device?.history)n=api.graph.items.get(n.owner);
    if(n?.owner&&api.graph.items.get(n.owner)?.chain?.mode==='adaptive')n=api.graph.items.get(n.owner);
    const view=api.project?.workspace?.views?.find(v=>v.id===api.project.workspace.activeView);
    if(n&&view?.display?.geometry?.some(s=>s.kind==='device'&&!s.ride?.only&&s.origin===n.id))n=null;
    if(!beam&&!n?.device&&!n?.chain&&n?.op!=='rfAntenna'){if(refresh)overlay();return;}
    beam?.dispose();
    beam=n?.device||n?.chain?instrumentLayer(ctx,n):null;
    if(n?.op==='rfAntenna')beam=antennaLayer(ctx,{...n,antenna:antennaSettings(n)});
    if(n?.chain?.mode==='adaptive'){
      const rate=api.graph.objects.get(n.id+'-path1-hop1-rate');
      const profile=rate&&resolvedProfile(rate,id=>api.graph.objects.get(id));
      const layers=[beam];
      for(const [k,other] of [['txAntenna','station'],['rxAntenna','satellite']]){
        const ant=api.graph.objects.get(profile?.[k+'Id']);
        if(ant)layers.push(antennaLayer(ctx,{...ant,antenna:antennaSettings(ant),
          refs:{...ant.refs,target:rate.refs[other]},displayFrequencyMHz:profile.frequencyMHz}));
      }
      if(layers.length>1){
        const both=combineLayers(...layers);
        beam={...both,dispose(){both.dispose();for(const l of layers)l.dispose();}};
      }
    }
    overlay();
  }
  function compute(request,project=api.project){
    if(!worker){
      worker=labWorker();
      worker.onmessage=({data})=>{
        const job=jobs.get(data.serial);jobs.delete(data.serial);
        if(!job)return;
        if(data.error)job.reject(new Error(data.error));else job.resolve(data.result);
      };
      worker.onerror=()=>stopJobs('The analysis worker could not load.');
    }
    return new Promise((resolve,reject)=>{
      jobs.set(++serial,{resolve,reject});
      const workspace=request.mode==='actions'&&request.document?.commands?.some(c=>c?.action==='workspace'||c?.action==='configureWorkspace');
      try{
        worker.postMessage({serial,request,compute:getCompute(),project:workspace?project:{...project,workspace:{...project.workspace,desk:undefined}}});
      }catch(error){jobs.delete(serial);reject(error);}
    });
  }
  function stopJobs(message){
    worker?.terminate();worker=null;
    for(const j of jobs.values())j.reject(new Error(message));
    jobs.clear();
  }
  function raise(w){
    windows.delete(w.id);windows.set(w.id,w);
    w.shell.hidden=false;w.tab?.remove();w.tab=null;
    let z=20;for(const pane of windows.values())pane.shell.style.zIndex=++z;
  }
  function windowFor(id,title,size=''){
    const old=windows.get(id),opener=old?.opener??document.activeElement;
    old?.dispose?.();
    old?.tab?.remove();
    const shell=old?.shell??el(root,'section','','sd-pane '+size);
    shell.id='sd-'+id;shell.setAttribute('role','dialog');shell.setAttribute('aria-label',title);
    shell.replaceChildren();shell.tabIndex=-1;
    const head=el(shell,'div','','sd-head');
    el(head,'strong',title).title=title;
    const dock=btn(head,'Dock',()=>panels.setSide(w,shell.classList.contains('docked')?'float':'right'));
    dock.textContent=shell.classList.contains('docked')?'Float':'Dock';
    const placement=el(head,'select','','sd-placement');
    placement.setAttribute('aria-label','Position '+title);
    for(const [key,label] of Object.entries({float:'Floating',left:'Left',right:'Right',bottom:'Bottom',fill:'Maximize',tile:'Tile tools'}))
      placement.add(new Option(label,key));
    placement.value=shell.dataset.side||'float';
    placement.onchange=()=>{panels.setSide(w,placement.value);placement.value=shell.dataset.side;};
    if(!['guide','palette','help'].includes(id))btn(head,'?',()=>ctx.guide(id),'sd-context-help').setAttribute('aria-label','Help for '+title);
    function minimize(){
      if(windows.get(id)!==w||shell.hidden)return;
      panels.capture(w);shell.hidden=true;panels.flow();
      w.tab=btn(minimized,title,()=>{raise(w);panels.flow();shell.focus();});
      w.tab.focus();
    }
    btn(head,'−',minimize).setAttribute('aria-label','Minimize '+title);
    function close(){
      if(windows.get(id)!==w)return;
      w.dispose?.();
      panels.capture(w);windows.delete(id);shell.remove();w.tab?.remove();panels.flow();
      if(opener?.isConnected)opener.focus({preventScroll:true});
    }
    btn(head,'×',close).setAttribute('aria-label','Close '+title);
    const body=el(shell,'div','','sd-body');
    const notice=el(shell,'div','','sd-notice');notice.setAttribute('role','status');
    const w={id,shell,close,minimize,body,opener,notice,subject:api.selected,context:currentContext()};raise(w);shell.onpointerdown=()=>raise(w);
    shell.onfocusin=e=>{
      if(body.contains(e.target))w.lastFocus=e.target;
      if(!shell.hidden&&[...windows.values()].at(-1)!==w)raise(w);
    };
    if(!old)panels.align(w);
    if(shell.classList.contains('docked'))panels.flow();
    shell.onpointerup=()=>{if(shell.style.width&&!shell.classList.contains('docked'))ctx.mark();};
    let offset;
    head.onpointerdown=e=>{
      if(e.target.closest('button,select')||shell.classList.contains('docked'))return;
      const box=shell.getBoundingClientRect();
      offset=[e.clientX-box.left,e.clientY-box.top];head.setPointerCapture(e.pointerId);
    };
    head.onpointermove=e=>{
      if(!head.hasPointerCapture(e.pointerId))return;
      shell.style.left=Math.max(0,Math.min(innerWidth-shell.offsetWidth,e.clientX-offset[0]))+'px';
      shell.style.top=Math.max(0,Math.min(innerHeight-45,e.clientY-offset[1]))+'px';
    };
    head.onpointerup=e=>{if(head.hasPointerCapture(e.pointerId)&&shell.style.left)ctx.mark();};
    shell.focus({preventScroll:true});return w;
  }
  function notice(message,error=false){
    const pane=[...windows.values()].filter(w=>!w.shell.hidden).at(-1);
    if(pane)pane.notice.textContent=message;
    if(error){
      messages.unshift({message,id:api.selected,when:new Date().toISOString()});messages.length=Math.min(messages.length,100);
    }
  }
  function log(){
    const {body}=windowFor('messages','Messages');
    if(!messages.length)el(body,'p','No errors in this scenario.');
    for(const {message,when,id} of messages){
      const row=el(body,'div','','sd-message');
      el(row,'small',when);
      el(row,'p',message);
      if(api.graph.items.has(id))btn(row,api.graph.items.get(id).name+' · Properties…',()=>{pick(id);properties(id);});
    }
  }
  const ctx=Object.create(api);
  Object.assign(ctx,{compute,windowFor,notice,statusHost,
    reviewEdit(next,title){
      const edit=recordedEdit(ctx.snapshot(),next);
      if(!edit)throw Error('Change a setting before reviewing the script.');
      reviewCommands(ctx,{version:1,commands:[edit]},title);
    },
    resumeProperties(id,page,tool='properties'){
      const w=windows.get(tool);
      if(!w||!Object.hasOwn(w,'propertyId')||w.propertyId!==id||w.context!==currentContext())return false;
      raise(w);panels.flow();
      if(page&&w.showTarget)w.showTarget(page);
      else (w.lastFocus?.isConnected?w.lastFocus:w.shell).focus({preventScroll:true});
      return true;
    },
    studyOutputs:()=>[...windows.values()].flatMap(w=>typeof w.studyOutputs==='function'?w.studyOutputs():w.studyOutputs??[]),
    multiple:()=>[...multiple],
    openTools:()=>[...windows.values()].reverse().map(w=>({
      id:w.id,title:w.shell.getAttribute('aria-label'),minimized:w.shell.hidden,
      side:w.shell.dataset.side||'float',minimize:w.minimize,
      place:side=>panels.setSide(w,side),
      sameContext:w.subject===api.selected&&w.context===currentContext(),
      activate(target){
        if(windows.get(w.id)!==w)return;
        raise(w);panels.flow();
        (w.lastFocus?.isConnected?w.lastFocus:w.shell).focus({preventScroll:true});
        if(typeof target==='string'||Array.isArray(target))w.showTarget?.(target);
      }
    })),
    fieldLayer(l){fields=l;overlay();},
    reportLayer(l){reportLayer=l;overlay();},
    layer(l){documentLayer=l;overlay();},track(l){orbitLayer=l;overlay();},
    pin:id=>time.pin(id),diagram:id=>docs.diagram(id),manager:(...args)=>manager(...args)});
  Object.defineProperty(ctx,'styles',{get:()=>library});
  const docs=documents(ctx),time=timeline(ctx),manager=createManager(ctx);
  ctx.timelineData=()=>time.exportState();
  ctx.dataTools=async(source,ids)=>(await import('./studio-data-tools.mjs')).dataTools(ctx,source,ids);
  const properties=propertyEditor(ctx);
  Object.assign(ctx,{properties,docs,log});
  const panels=ctx.panels=layout(ctx,windows);
  const camera=ctx.camera=cameras(ctx);
  let tasks=[];
  ctx.taskWorkspaces={
    list:()=>tasks.map(({name,time,desk})=>({name,time,count:desk.open.length})),
    save(name){
      const entry=captureWorkspace(ctx.snapshot(),name,api.selected);
      tasks=[...tasks.filter(t=>t.name!==entry.name),entry];api.mark();
    },
    remove(name){tasks=tasks.filter(t=>t.name!==name);api.mark();},
    async restore(name){
      const next=restoreWorkspace(ctx.snapshot(),name);
      const selected=api.graph.items.has(next.selected)?next.selected:null;
      await api.commit(next.project,selected,{visual:true});
      const state=api.project.workspace.desk;
      docs.clear({keepSession:true});time.update(state);docs.restore(state);panels.restore(state.layout);camera.changed(state.cameras??{});
      api.seek(next.project.time);
      if(selected)api.pick(selected);
      api.mark();
    }
  };
  const actionsMenu=commands(ctx);
  Object.assign(ctx,actionsMenu);
  const tree=objectBrowser(ctx);
  function clear(){
    clearPins();instrument(null,true);
    projectId=null;multiple.clear();actionsMenu.reset();stopJobs('Scenario closed.');
    for(const w of [...windows.values()])w.close();
    messages.length=0;
    reportLayer=null;camera.clear();time.clear();docs.clear();
  }
  function changed(restoreDesk=false){
    const p=api.project,state=p.workspace.desk??{};
    if(p.id!==projectId){
      clear();projectId=p.id;
      import('./validation-desk.mjs').then(m=>m.resumeValidation(ctx)).catch(e=>ctx.say('Automatic validation unavailable. '+e.message,true));
      library=structuredClone(state.styles??[]);
      tasks=structuredClone(state.tasks??[]);
      time.update(state);docs.restore(state);panels.restore(state.layout);camera.changed(state.cameras??{});
    }else if(restoreDesk){
      library=structuredClone(state.styles??[]);
      tasks=structuredClone(state.tasks??[]);
      docs.clear({keepSession:true});time.update(state);docs.restore(state);
      panels.restore(state.layout);camera.changed(state.cameras??{});
    }else{
      docs.changed(api.graph);time.update();camera.changed();
    }
    if(restoreDesk||!api.selected||!multiple.has(api.selected))multiple.clear();
    else for(const id of multiple)if(!api.graph.items.has(id))multiple.delete(id);
    if(api.selected)multiple.add(api.selected);
    pinDevices(p);instrument(api.selected,true);
  }
  const {inspectorNavigation,actions}=selectionInspector(ctx,time);
  function esc(){
    const top=[...windows.values()].filter(w=>!w.shell.hidden).at(-1);
    if(!top)return false;
    top.close();return true;
  }
  function select(id,extend=false){
    // Resolve a contiguous or filtered selection in one inspector refresh.
    // The active object must also belong to the selection after a toggle.
    if(Array.isArray(extend)){
      multiple.clear();
      for(const key of extend)if(api.graph.items.has(key))multiple.add(key);
    }else{
      if(!extend)multiple.clear();else if(api.selected&&!multiple.size)multiple.add(api.selected);
      if(id){if(extend&&multiple.has(id))multiple.delete(id);else multiple.add(id);}
    }
    if(!multiple.has(id))id=multiple.has(api.selected)?api.selected:[...multiple].at(-1)??null;
    instrument(id);
    return id;
  }
  return {ctx,docs,manager,time,esc,changed,clear,inspectorNavigation,actions,notice,log,select,multiple,windowFor,properties,tree,...actionsMenu,
    save:()=>({...docs.save(),...time.save(),...(api.selected&&{selected:api.selected}),styles:library,layout:panels.save(),cameras:camera.save(),tasks}),
    sync(t){
      time.sync(t);docs.sync(t);
      for(const w of windows.values())if(!w.shell.hidden)w.sync?.(t);
    }};
}
