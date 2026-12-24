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
import {layout,windowRect,verifyWindowRect} from './studio-layout.mjs';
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
  // Hidden windows keep their live controls and any unsaved form state. A
  // single recovery button avoids leaving one title chip per hidden window.
  const hidden=new Map();
  let reveal;
  function rememberHidden(key,show){
    if(show)hidden.set(key,show);else hidden.delete(key);
    if(!hidden.size){reveal?.remove();reveal=null;return;}
    reveal??=btn(minimized,'',()=>{for(const restore of [...hidden.values()])restore();},'sd-reveal-hidden');
    reveal.textContent='Show hidden ('+hidden.size+')';
    reveal.title='Show hidden results and tools';
  }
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
    if(hidden.has(w.shell))rememberHidden(w.shell);
    w.shell.hidden=false;w.tab?.remove();w.tab=null;
    let z=20;for(const pane of windows.values())pane.shell.style.zIndex=++z;
  }
  function windowFor(id,title,size=''){
    const old=windows.get(id),opener=old?.opener??document.activeElement;
    old?.dispose?.();
    old?.tab?.remove();
    if(old)rememberHidden(old.shell);
    const shell=old?.shell??el(root,'section','','sd-pane '+size);
    shell.id='sd-'+id;shell.setAttribute('role','dialog');shell.setAttribute('aria-label',title);
    shell.replaceChildren();shell.tabIndex=-1;
    const head=el(shell,'div','','sd-head');
    const label=el(head,'strong',title);
    label.title=title+' · Drag or use arrow keys to move. Double-click or press Enter to maximize or restore.';
    const dock=btn(head,'Dock',()=>panels.setSide(w,shell.classList.contains('docked')?'float':'right'));
    dock.textContent=shell.classList.contains('docked')?'Float':'Dock';
    const placement=el(head,'select','','sd-placement');
    placement.setAttribute('aria-label','Position '+title);
    for(const [key,label] of Object.entries({float:'Floating',left:'Left',right:'Right',bottom:'Bottom',fill:'Maximize',reduce:'Restore size',tile:'Tile tools',hide:'Hide',reset:'Reset position'}))
      placement.add(new Option(label,key));
    placement.title='Position, maximize or hide this window';
    placement.value=shell.dataset.side||'float';
    placement.querySelector('[value=reduce]').disabled=placement.value!=='fill';
    placement.onchange=()=>{
      const value=placement.value;
      if(value==='tile')panels.tile();
      else if(['left','right','bottom','fill'].includes(value))arrange({action:'dock',side:value});
      else arrange({action:value});
      placement.value=shell.dataset.side;
    };
    if(!['guide','palette','help'].includes(id))btn(head,'?',()=>ctx.guide(id),'sd-context-help').setAttribute('aria-label','Help for '+title);
    function minimize(){
      if(windows.get(id)!==w||w.tab)return;
      rememberHidden(shell);
      panels.capture(w);shell.hidden=true;panels.flow();
      w.tab=btn(minimized,title,()=>activate());
      w.tab.focus();
    }
    function activate(target){
      if(windows.get(id)!==w)return;
      raise(w);panels.flow();
      if(shell.dataset.side==='float'&&shell.style.left)panels.move(shell,shell.offsetLeft,shell.offsetTop);
      (w.lastFocus?.isConnected?w.lastFocus:shell).focus({preventScroll:true});
      if(typeof target==='string'||Array.isArray(target)||id==='science'&&typeof target?.tab==='string')
        w.showTarget?.(target);
    }
    function arrange({action,rect,side}){
      if(windows.get(id)!==w)throw Error('This tool has closed.');
      if(action==='hide'){
        panels.capture(w);w.tab?.remove();w.tab=null;shell.hidden=true;panels.flow();
        rememberHidden(shell,activate);reveal.focus();
        return;
      }
      if(action==='minimize'||action==='fold')return minimize();
      if(action==='move'||rect!==undefined)verifyWindowRect(rect);
      const wasHidden=shell.hidden;
      if(action==='dock'&&!['left','right','bottom','fill'].includes(side??'right'))
        throw Error('Dock a tool left, right, bottom or fill.');
      if(!['activate','restore','show','float','move','reset','dock','expand','reduce'].includes(action))
        throw Error('Choose a tool action. Close editors in Studio.');
      activate();
      if(action==='move'||action==='float')panels.setSide(w,'float',rect);
      else if(action==='reset')panels.setSide(w,'float');
      else if(action==='dock'||action==='expand')panels.setSide(w,action==='expand'?'fill':side??'right');
      else if(action==='reduce'||(action==='restore'&&!wasHidden))panels.reduce(w);
    }
    btn(head,'−',minimize).setAttribute('aria-label','Minimize '+title);
    function close(){
      if(windows.get(id)!==w)return;
      w.dispose?.();
      panels.capture(w);windows.delete(id);shell.remove();w.tab?.remove();rememberHidden(shell);panels.flow();
      if(opener?.isConnected)opener.focus({preventScroll:true});
    }
    btn(head,'×',close).setAttribute('aria-label','Close '+title);
    const body=el(shell,'div','','sd-body');
    const notice=el(shell,'div','','sd-notice');notice.setAttribute('role','status');
    const w={id,shell,close,minimize,activate,arrange,body,opener,notice,subject:api.selected,context:currentContext()};raise(w);shell.onpointerdown=()=>raise(w);
    shell.onfocusin=e=>{
      if(body.contains(e.target))w.lastFocus=e.target;
      if(!shell.hidden&&[...windows.values()].at(-1)!==w)raise(w);
    };
    if(!old)panels.align(w);
    if(shell.classList.contains('docked'))panels.flow();
    shell.onpointerup=()=>{if(shell.style.width&&!shell.classList.contains('docked'))ctx.mark();};
    function unpin(){
      if(shell.dataset.side==='float'&&shell.classList.contains('sd-placed'))return;
      panels.setSide(w,'float',windowRect(shell));
    }
    const toggleFill=()=>arrange({action:shell.dataset.side==='fill'?'reduce':'expand'});
    head.ondblclick=e=>{if(!e.target.closest('button,select'))toggleFill();};
    panels.moveKeys(label,shell,unpin,toggleFill);
    let offset;
    head.onpointerdown=e=>{
      if(e.button!==0||e.target.closest('button,select'))return;
      const box=shell.getBoundingClientRect();
      offset=[e.clientX-box.left,e.clientY-box.top,e.clientX,e.clientY];head.setPointerCapture(e.pointerId);
    };
    head.onpointermove=e=>{
      if(!head.hasPointerCapture(e.pointerId))return;
      if(Math.hypot(e.clientX-offset[2],e.clientY-offset[3])<4&&!offset.moved)return;
      unpin();offset.moved=true;
      panels.move(shell,e.clientX-offset[0],e.clientY-offset[1]);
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
  Object.assign(ctx,{compute,windowFor,notice,statusHost,rememberHidden,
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
      badge:hidden.has(w.shell)?'Hidden':undefined,
      side:w.shell.dataset.side||'float',minimize:w.minimize,
      get layout(){
        const side=w.shell.dataset.side||'float';
        const rect=!w.shell.hidden&&windowRect(w.shell);
        return {side,visible:!w.shell.hidden,hidden:hidden.has(w.shell),folded:!!w.tab,expanded:side==='fill',
          floating:side==='float',...(rect&&{rect})};
      },
      place:side=>panels.setSide(w,side),
      sameContext:w.subject===api.selected&&w.context===currentContext(),
      activate:w.activate,arrange:w.arrange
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
    windows.get('science')?.projectChanged?.();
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
