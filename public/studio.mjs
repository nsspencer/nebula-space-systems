import {scriptEditor,scriptRecording,expandScript,reviewCommands} from './script-editor.mjs';
import {newId,validateScenario,saveScenario,importScenario} from './scenarios.mjs';
import {liveContext} from './catalog-freeze.mjs';
import {reportEstimate} from './studio-time.mjs';
import {annualExamples} from './meridian-examples.mjs';
import {getCompute,labWorker} from './compute-settings.mjs';
import {buildGraph,isEvent} from './lab-engine.mjs';
import {operations,componentTemplates,instantiateTemplate} from './component-catalog.mjs';
import {makeNode,compileRecipe,commands,studioExample,atlanticExample} from './studio-script.mjs';
import {download,iso} from './studio-plot.mjs';
import {createDesk} from './studio-desk.mjs';
import {setPublisher} from './studio-export.mjs';
import {draftRecovery} from './studio-workspace.mjs';
import {objectMatches,findEntry} from './studio-browser.mjs';

import {workspaceUI} from './workspace-ui.mjs';
import {activeWindow,visibleRecords,calculationDefaults,reportTiming} from './workspace-view.mjs';
import {coverageInputs} from './definitions.mjs';
import {runCoverage,confirmCoverageRun,coverageProgress} from './coverage.mjs';
import {mountLink} from './link-panel.mjs';
import {openBuilder} from './calculation-builder.mjs';

const kinds={satellite:'Spacecraft',point:'Locations',body:'Celestial bodies',group:'Groups',coverage:'Coverage',output:'Coverage results',
  vector:'Vectors',scalar:'Scalars',condition:'Conditions',interval:'Intervals',report:'Reports',grid:'Spatial grids'};
const collections={report:'reports',grid:'grids',group:'groups'};
const shortKey=type=>type+'-'+newId().slice(0,8);
const mobile=()=>matchMedia('(max-width:850px)').matches;
const get=id=>document.getElementById('st-'+id);
function el(host,tag,text='',cls='') {
  const n=document.createElement(tag);
  if (text) n.textContent=text;
  if (cls) n.className=cls;
  host.append(n);
  return n;
}
function say(text,error=false) {
  if(error)get('status')?.dispatchEvent(new CustomEvent('studio-error',{detail:text}));
  if(get('launch-status'))get('launch-status').textContent=text;
  get('status').textContent=text;
  get('status').classList.toggle('error',error);
}
function handle(fn) {
  return async e=>{try {await fn(e);} catch(err){say(err.message,true);}};
}
function btn(host,text,fn,cls='') {
  const n=el(host,'button',text,cls);
  n.type='button';
  n.onclick=handle(fn);
  return n;
}
function input(host,label,name,value,type='text',options={}) {
  const row=el(host,'label',label,'field');
  const n=el(row,'input');
  Object.assign(n,{type,name,required:true,value,...options});
  if (type==='number') n.step='any';
  return n;
}
// Keep the native control and its change handlers. Large object pickers
// get a search dialog that only offers currently selectable options.
function findChoice(select,label) {
  const rows=Array.from(select.options).filter(o=>!o.disabled&&!o.hidden&&!o.closest('optgroup[disabled]'));
  findEntry({el,btn,input,root:select.closest('#studio')},label,rows,o=>{
    if(o.selected)return;
    select.selectedIndex=o.index;
    select.dispatchEvent(new Event('input',{bubbles:true}));
    select.dispatchEvent(new Event('change',{bubbles:true}));
  });
}
function select(host,label,name,options,value,searchable=false) {
  const entries=Object.entries(options),large=searchable&&entries.length>12;
  const row=el(host,large?'div':'label',large?'':label,'field');
  const heading=large?el(row,'div','','st-choice-heading'):null;
  const n=el(row,'select');
  if(large){
    if(entries.length>256){
      n.classList.add('ob-many');
      // Escape should dismiss a native picker, leaving its tool open.
      n.addEventListener('keydown',event=>{
        if(event.key==='Escape'&&CSS.supports('selector(select:open)')&&n.matches(':open'))event.stopPropagation();
      });
    }
    el(heading,'span',label);
    n.setAttribute('aria-label',label);
    const find=btn(heading,'Find…',()=>findChoice(n,label));
    find.setAttribute('aria-label','Search choices for '+label);
    find.setAttribute('aria-haspopup','dialog');
  }
  n.name=name; n.required=true;
  const choices=document.createDocumentFragment();
  for(const [key,title] of entries)choices.append(new Option(title,key));
  n.append(choices);
  if(value!=null && Object.hasOwn(options,value)) n.value=value;
  if (!n.options.length) n.add(new Option('No compatible inputs',''));
  return n;
}
const optionList=entries=>Object.fromEntries(entries.map(n=>[n.id,n.name]));
// Keep long groups and dependency lists searchable without allocating a
// control for every spacecraft. Bulk actions apply across matching pages.
function itemPages(host,label,items,draw,selection){
  const keys=items.map(n=>[n,[n.name,n.id,n.type,n.record?'spacecraft':''].join(' ').toLowerCase()]);
  const field=input(host,'Filter '+label.toLowerCase(),'filterItems','','search',{required:false});
  field.onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
  const summary=el(host,'small');summary.setAttribute('role','status');
  const actions=el(host,'div','','st-actions');
  const pageSize=40;
  let filtered=items,offset=0;
  if(selection){
    btn(actions,'Select matches',()=>{for(const n of filtered)selection.add(n.id);render();});
    btn(actions,'Clear matches',()=>{for(const n of filtered)selection.delete(n.id);render();});
  }
  const back=btn(actions,'Previous',()=>{offset-=pageSize;render();});
  const next=btn(actions,'Next',()=>{offset+=pageSize;render();});
  const rows=el(host,'div');
  rows.style.maxHeight='min(40dvh,400px)';rows.style.overflowY='auto';
  function count(){
    summary.textContent=(selection?selection.size+' selected · ':'')+(filtered.length?
      (offset+1)+'–'+Math.min(offset+pageSize,filtered.length)+' of '+filtered.length:'No matches');
  }
  function render(){
    count();
    back.disabled=!offset;next.disabled=offset+pageSize>=filtered.length;
    rows.replaceChildren();rows.scrollTop=0;
    draw(rows,filtered.slice(offset,offset+pageSize));
  }
  rows.addEventListener('change',count);
  field.oninput=()=>{
    const words=field.value.trim().toLowerCase().split(/\s+/);
    filtered=keys.filter(([,text])=>objectMatches(text,words)).map(([n])=>n);
    offset=0;render();
  };
  render();
}
function chooseMany(host,label,items,selected) {
  const valid=new Set(items.map(item=>item.id));
  const included=new Set(selected.filter(id=>valid.has(id)));
  function draw(target,values){
    const list=el(target,'fieldset');
    el(list,'legend',label);
    if(!items.length)el(list,'p','Create a component first.');
    for(const item of values){
      const row=el(list,'label');
      const box=el(row,'input');box.type='checkbox';box.checked=included.has(item.id);box.value=item.id;
      box.onchange=()=>{if(box.checked)included.add(item.id);else included.delete(item.id);};
      el(row,'span',item.name);el(row,'small',item.type);
    }
  }
  if(items.length>100)itemPages(host,label,items,draw,included);
  else draw(host,items);
  return ()=>[...included];
}
export function createStudio(api) {
  const {projects,flight,timeNow}=api;
  // Applying a view can take several frames with a large fleet. Its clock
  // resets during activation. Preserve transport edits made in that interval.
  let switchingView;
  const playbackRate=()=>switchingView?.rate??api.playbackRate();
  function setPlaybackRate(rate,at){
    if(!switchingView)return api.setPlaybackRate(rate,at);
    switchingView.rate=rate;
    if(at!=null)switchingView.at=at;
  }
  const root=el(document.body,'section');
  root.id='studio'; root.hidden=true;root.setAttribute('aria-label','Analysis workbench');
  root.innerHTML=`
    <header class="st-row">
      <button id="st-tree-toggle" title="Toggle object explorer" aria-label="Objects">☰</button>
      <button id="st-scenario" title="Manage scenario"><svg aria-hidden="true"><use href="#field-mark"/></svg><span></span></button>
      <button id="st-return" hidden>Return</button>
      <nav id="st-shortcuts" aria-label="Quick access">
      <button id="st-files">Scenario</button>
      <button id="st-insert">Insert</button>
      <button id="st-analysis" title="Build calculations and browse operations">Calculations</button>
      <button id="st-manager">Reports &amp; Graphs</button>
      <button id="st-module">Coverage</button>
      <button id="st-views" title="View settings for the active window">View settings</button>
      <button id="st-results">Results</button>
      <button id="st-graph">Dependencies</button>
      <button id="st-script">Console</button>
      </nav>
      <button id="st-more" aria-label="More toolbar commands" title="More toolbar commands" aria-haspopup="menu" hidden>››</button>
      <button id="st-custom" aria-label="Customize toolbar" title="Customize toolbar and interface">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 5h4m4 0h8M2 15h9m4 0h3"/><circle cx="8" cy="5" r="2"/><circle cx="13" cy="15" r="2"/></svg>
      </button>
      <button id="st-save" class="primary">Save</button>
      <button id="st-inspect-toggle" title="Open selected properties · Alt+Enter">Properties</button>
      <button id="st-close" title="Return to live exploration">↗ Live</button>
    </header>
    <section id="st-launch"></section>
    <nav id="st-tabs" aria-label="Viewer windows"></nav>
    <aside id="st-tree">
      <div class="st-row"><strong>Objects</strong><button id="st-new" class="primary">＋ Insert</button></div>
      <input id="st-find" type="search" placeholder="Filter objects…" aria-label="Filter scenario objects">
      <div id="st-list"></div>
    </aside>
    <aside id="st-inspect" aria-label="Inspector"></aside>
    <section id="st-plot" hidden></section>
    <footer>
      <div class="st-row"><button id="st-play">▶</button><select id="st-rate" aria-label="Playback rate"><option>1</option><option>24</option><option selected>120</option><option>360</option></select>
      <time id="st-clock"></time><input id="st-time" aria-label="Scenario time" type="range" step="1"></div>
      <div class="st-row"><span id="st-status" role="status"></span><button id="st-job" title="Open the local parameter study" hidden></button><button id="st-stop" hidden>Stop</button><button type="button" id="st-recovery" aria-label="Recover drafts"></button></div>
    </footer>`;
  const inspector=get('inspect'),tree=get('list');
  const trigger=document.getElementById('studio-open');
  let p,g,selected,worker,serial=0,panel,pending,dirty=false,paused=false,tick,recipe='',previous;
  const recorder=scriptRecording();
  function updateRecording(){
    get('script')?.toggleAttribute('data-recording',recorder.active);
    const button=root.querySelector('#sd-recording');
    if(button){
      button.hidden=!recorder.active;
      button.textContent='Recording · '+recorder.count;
    }
  }
  const recovery=draftRecovery({
    el,btn,get,say,snapshot,get project(){return p;},get selected(){return selected;},
    get dirty(){return dirty;},get active(){return !!p&&!root.hidden&&!root.classList.contains('starting');},
    async restore(project,id){
      const copy={...project,id:newId(),name:project.name.replace(/ \(recovered\)$/,'').slice(0,104)+' (recovered)'};
      delete copy.updatedAt;
      previous=null;get('return').hidden=true;get('find').value='';
      await commit(copy,id,{changed:true});
      toggle('tree',!mobile());toggle('inspect',true);
    },
    editor(tool){
      const {kind,data}=tool;
      switch(kind){
        case 'reports':case 'workbench':case 'access':return desk.manager(kind,{...data.options,recovered:tool});
        case 'builder':return builder({edit:data.edit,subject:data.subject,recovered:tool});
        case 'properties':return desk.properties(data.id,data.current,tool);
        case 'console':return consoleView(tool);
        case 'scenario':return ui.scenario(tool);
        case 'window':return ui.editView(data.id,tool);
        case 'output':{
          const prior=p.workspace.outputs.find(o=>o.id===data.id);
          if(data.id&&!prior)throw Error('The original result was removed.');
          if(!p.coverageDefinitions.some(d=>d.id===data.source))throw Error('The coverage definition was removed.');
          return ui.outputForm(data.kind,data.source,prior,data.figureId,tool);
        }
        case 'location':return ui.location(data.id?p.targets.find(t=>t.id===data.id):null,null,tool);
        case 'vehicle':return ui.vehicle(data.id?p.records.find(r=>r[0]===data.id):null,tool);
        case 'coverage':return ui.coverage(data.id,data.sensorId,tool);
        case 'device':return import('./studio-devices.mjs').then(m=>m.childEditor(desk.ctx,data.prior,tool));
        case 'study':return trade(false,null,tool);
        case 'engineering':return import('./engineering.mjs').then(m=>m.openEngineering(desk.ctx,tool));
        case 'pnt':return import('./pnt.mjs').then(m=>m.openPnt(desk.ctx,tool));
        case 'radiation':return import('./radiation.mjs').then(m=>m.openRadiation(desk.ctx,tool));
        default:throw Error('This draft uses an unsupported editor.');
      }
    }
  });
  let automation,liveListener,applyingAgent=false,editing;
  root.addEventListener('input',e=>{
    const form=e.target.closest('#st-inspect form');
    if(form&&editing!==form){editing=form;operatorChange('draft')}
  });
  const missionOpen=()=>p&&!root.classList.contains('starting');
  function operatorChange(kind,mission=false){
    if(liveListener&&!applyingAgent&&missionOpen())liveListener(kind,mission?snapshot():null);
  }
  const agentHost={
    subscribe(listener){liveListener=listener;return ()=>{if(liveListener===listener)liveListener=null}},
    read:()=>missionOpen()?{selected,time:time(),camera:flight().camera,layers:activeWindow(p).layers,windowId:p.workspace.activeView,
      ...(flight().rideMotion&&{rideMotion:flight().rideMotion}),
      windows:[
        ...api.panels.list(),
        ...p.workspace.views.map(v=>({id:'view:'+v.id,title:v.name,group:'view',kind:v.camera.view==='map'?'2d':'3d',
          active:v.id===p.workspace.activeView,visible:v.id===p.workspace.activeView&&!get('plot').matches('.tall:not(.sd-detached)')})),
        ...desk.docs.windows().map((d,index)=>({...d,id:'tab:'+d.id,group:'tab',index})),
        ...desk.ctx.openTools().map(t=>({id:'tool:'+t.id,group:'tool',kind:'tool',title:t.title,
          ...t.layout}))
      ]}:{windows:api.panels.list()},
    panels:args=>api.panels.arrange(args),
    attachResult:entry=>desk.docs.attachResult(entry),
    revealViewer:()=>desk.docs.revealViewer(),
    async ride(id,signal,following){
      const view=flight();
      if(view.record?.[0]!==id)throw Error('Select a visible vehicle in this view.');
      await view.rideSelected(true,()=>!signal.aborted&&following());
      await view.rideReady;
      signal.throwIfAborted();
      if(!following()||view.rideMotion?.objectId!=='sat:'+id)throw Error('Could not enter the ride at this time. Check visibility and trajectory availability.');
      return view.rideMotion;
    },
    tabs:args=>desk.docs.windows(args),
    tools:()=>desk.ctx.openTools(),
    async showEditor(target,guard){
      const {openScience}=await import('./science-editor.mjs');
      guard();
      return openScience(desk.ctx,target);
    },
    snapshot:()=>missionOpen()?snapshot():null,
    checkView(){
      if(editing?.isConnected||busy||pending||document.querySelector('dialog[open]:not(#of-pair)'))
        throw Object.assign(Error('Finish the current edit or analysis before changing the view.'),{code:'BUSY'});
    },
    async apply(next,{guard,selection,restoreDesk,scienceOnly}){
      if(busy||applyingAgent||pending||editing?.isConnected||document.querySelector('dialog[open]:not(#of-pair)'))
        throw Object.assign(Error('Studio is busy. Finish the open editor or analysis before committing.'),{code:'BUSY'});
      guard();
      const prior=p;
      if(!flight())await api.ensureViewer();
      guard();
      if(prior!==p||busy||applyingAgent)throw Object.assign(Error('Studio changed during the request.'),{code:'STALE'});
      applyingAgent=true;
      const inert=root.inert;
      root.inert=true;
      try{
        await commit(next,selection,{visual:missionOpen()&&prior.id===next.id,restoreDesk,scienceOnly,transaction:{label:'AI collaboration'}});
        if(!prior||prior.id!==next.id){toggle('tree',!mobile());toggle('inspect',true)}
        return snapshot();
      }finally{applyingAgent=false;root.inert=inert}
    },
    async configure(spec){
      const document={version:1,commands:[{action:'configureWorkspace',spec}]};
      return (await desk.ctx.compute({mode:'actions',document,studyOutputs:[]},snapshot())).project;
    },
    select(id,properties){
      if(editing?.isConnected)throw Object.assign(Error('Finish editing the open form first.'),{code:'BUSY'});
      if(id&&!g.items.has(id))throw Error('Unknown Studio object. Inspect the object list first.');
      desk.docs.revealViewer();
      if(id)pick(id);
      api.panels.show(properties?'panel:inspector':'panel:objects');
      toggle(properties?'inspect':'tree',true);
    },
    seek,clock:()=>time(),
    timeline(){api.panels.show('panel:timeline');desk.time.update({...desk.time.save(),visible:true})},
    coverage:coverageData
  };
  async function showAutomation(){
    const {createPairPanel}=await import('./automation-panel.mjs');
    automation??=createPairPanel({scenario:agentHost.snapshot,host:agentHost,openProject,
      openReport:async input=>(await import('./report-designer.mjs')).openReportDesigner(desk.ctx,input)});
    automation.display();
  }
  let workflow;
  async function showWorkflow(){
    const {createWorkflowPanel}=await import('./automation-workflow-panel.mjs');
    workflow??=createWorkflowPanel({scenario:()=>p&&!root.classList.contains('starting')?snapshot():null,openProject,
      openReport:async input=>(await import('./report-designer.mjs')).openReportDesigner(desk.ctx,input)});
    workflow.display();
  }
  const ui=workspaceUI({recovery,showAutomation,showWorkflow,
    time:()=>time(),
    get liveSelection(){return activeFeed?.selection;},
    el,btn,input,select,handle,get,head,inspector,say,projects,flight,mobile,toggle,seek,run,form,trade,consoleView,
    pick,inspect,snapshot,commit,openProject,demo,save,resume,newProject,signalView,builder,manager:(...args)=>desk.manager(...args),
    command:(key,target)=>desk.command(key,target),
    changeOutput:(project,id,label)=>desk.change(project,id,label,{outputsOnly:true}),
    changeView:(project,label,options)=>desk.change(project,selected,label,options),
    reviewView:(spec,title)=>reviewCommands(desk.ctx,{version:1,commands:[{action:'configureWorkspace',spec}]},title),
    get project(){return p;},get graph(){return g;},get selected(){return selected;},
  });
  let activeFeed,coverageJob,lastCoverage,busy=false;
  function setRoute(analysis) {
    const url=new URL(location.href);
    if(analysis)url.searchParams.set('mode','analysis');else url.searchParams.delete('mode');
    if(!analysis&&url.searchParams.get('tool')==='agent')url.searchParams.delete('tool');
    url.searchParams.delete('studio');
    history.replaceState(null,'',url);
  }
  function setupProject(project) {
    const targets=project.targets.map(t=>({...t,id:t.id??newId()}));
    const next=validateScenario({...project,targets,workspace:project.workspace??{}});
    next.camera=activeWindow(next).camera;
    return next;
  }
  async function activate(next,focus=false) {
    if(busy)throw new Error('Wait for the previous change to finish.');
    paused=busy=true;
    try {
      if(next&&!flight())await api.ensureViewer();
      await projects.activate(next,focus);
    }finally{paused=busy=false;}
  }
  async function commit(project,id=null,{visual=false,changed=true,focus=false,outputsOnly=false,scienceOnly=false,rideDisplay=false,restoreDesk=false,transaction}={}) {
    const next=setupProject(project);
    if(p&&p.id!==next.id)await recovery.flush();
    if(rideDisplay&&busy)throw new Error('Wait for the previous change to finish.');
    // A dataset edit still refreshes dependencies, undo and recovery below.
    // Reinstalling an unchanged mission also resets the camera and catalog.
    if(scienceOnly&&projects.active?.id===next.id&&visual&&!restoreDesk){
      if(busy)throw new Error('Wait for the previous change to finish.');
      projects.active.science=structuredClone(next.science);
    }else if(outputsOnly||rideDisplay)projects.active.workspace=structuredClone(next.workspace);
    else if(visual){
      if(busy)throw new Error('Wait for the previous change to finish.');
      const clock=switchingView={rate:playbackRate(),at:next.time};
      try{await activate(next,focus);}finally{switchingView=null;}
      if(clock.rate||clock.at!==next.time)setPlaybackRate(clock.rate,clock.at);
    }else await activate(next,focus);
    root.classList.remove('starting');
    get('launch').replaceChildren();
    refresh(next,id,changed,visual,restoreDesk,transaction);
    if(rideDisplay)flight().refreshRideGraphics();
    say(changed?'Updated · Save to keep changes in this browser.':'Scenario opened · UTC');
  }
  let packaged;
  async function openProject(project,changed=false,study) {
    if(p&&dirty&&project!==p)await saveScenario(p,{copy:!!p.updatedAt});
    previous=null;
    get('find').value='';
    get('return').hidden=true;
    await commit(project,null,{changed});
    packaged=study?{id:project.id,study,project,initial:true}:null;
    if(study)say('Study package opened · Analysis → Parameter study to inspect saved cases or run again.');
    toggle('tree',!mobile());
    toggle('inspect',true);
  }
  function newProject() {
    if(liveListener)automation?.disconnect();
    if(p&&!root.classList.contains('starting')) {
      recovery.flush();
      p=snapshot();cancel();closeSignal();desk.clear();setPlaybackRate(0,p.time);
    }
    root.classList.add('starting');
    get('scenario').querySelector('span').textContent='Analysis';
    ui.start();
    say(p&&dirty?'Opening another scenario keeps your unsaved changes in a separate local draft.':'');
  }
  async function resume() {
    if(!p)return newProject();
    await commit(p,selected,{changed:dirty});
    toggle('tree',!mobile());toggle('inspect',true);
  }
  async function save(copy=false) {
    if(!p||busy)return;
    const source=p;
    const saved=await saveScenario(snapshot(),{copy});
    if(source!==p||root.hidden)return;
    if(liveListener&&source.id!==saved.id)automation?.disconnect();
    p=saved;dirty=false;operatorChange('save',true);
    recovery.saved(saved);
    if(projects.active)Object.assign(projects.active,saved);
    get('scenario').querySelector('span').textContent=p.name;
    get('save').textContent='Save';
    g=buildGraph(saved);
    say('Saved '+saved.name+' in this browser.');
  }
  async function coverageData(id,output,owner) {
    const prior=p;
    owner?.throwIfAborted();
    if(owner&&pending)throw Object.assign(Error('A Studio calculation is running.'),{code:'BUSY'});
    const definition=p.coverageDefinitions.find(d=>d.id===id);
    const input=coverageInputs(p,id);
    const key=JSON.stringify([input,getCompute()]);
    const cached=lastCoverage?.key===key?lastCoverage.result:null;
    if(!cached&&!await confirmCoverageRun([input])){
      say('Coverage cancelled before starting.');
      if(owner)throw Object.assign(Error('Operator cancelled coverage.'),{code:'DECLINED'});
      return;
    }
    owner?.throwIfAborted();
    if(owner&&(prior!==p||pending))throw Object.assign(Error('Studio changed before coverage started.'),{code:'STALE'});
    cancel();
    const task=coverageJob=new AbortController();
    const abort=()=>task.abort();
    owner?.addEventListener('abort',abort,{once:true});
    pending={id:output?'output:'+output.id:'coverage:'+id};
    get('stop').hidden=false;
    try {
      const describe=coverageProgress();
      let last=0,stage='Preparing orbits';
      const result=cached??await runCoverage(input,{
        signal:task.signal,preview:false,onProgress:v=>{
          if(v===1)stage='Preparing results';
          if(!last||performance.now()-last>150||v===1)say(definition.name+' · '+stage+' · '+Math.floor(v*100)+'% overall');
        },
        onTile:event=>{
          last=performance.now();
          stage=event.completed===event.total&&input.sensitivity?'Testing resolution':describe(event);
          say(definition.name+' · '+stage);
        },
      });
      if(task.signal.aborted){if(owner)task.signal.throwIfAborted();return}
      lastCoverage={key,result};
      if(!output)return result;
      closeSignal();
      desk.docs.coverage(output,definition,result);
      if(mobile()){toggle('tree',false);toggle('inspect',false);}
      say('Mean coverage '+result.meanCoveragePct.toFixed(2)+'% of time · '+(result.cells.length?'Area-weighted':'Across targets')+' · '+iso(result.start)+' — '+iso(result.end)+' UTC'+
        (result.warnings?.length?' · '+result.warnings.join(' · '):''));
      sync();
    } catch(e) {
      if(!task.signal.aborted){if(output)desk.docs.failed('output:'+output.id,e.message);throw e;}
      if(owner)throw e;
    } finally {
      owner?.removeEventListener('abort',abort);
      if(coverageJob===task) {coverageJob=null;pending=null;get('stop').hidden=true;}
    }
  }
  const list=()=>[...g.objects.values()];
  const time=()=>Math.min(p.end,Math.max(p.start,Math.round(switchingView?.at??timeNow())));
  // 3D overlays wait for a globe tab. Plotting never changes the active window.
  const layer=l=>flight().setAnalysisLayer(l);
  function mark(){dirty=true;get('save').textContent='Save •';recovery.model();operatorChange('workspace',true)}
  const desk=createDesk({root,el,btn,input,select,get,say,pick,seek,layer,run,toggle,time,builder,mark,commit,ui,snapshot,form,flight,recovery,
    updateRecording,interfacePanels:api.panels,
    newProject,openProject,save,close,trade,consoleView,showAutomation,coverageData,demo,signalView,
    async designStudy(fields,controller){
      const ctx=desk.ctx,project=ctx.project;
      const {studySamples}=await import('./study-outputs.mjs');
      if(!fields.length)throw Error('Select one or more outputs.');
      const run=studySamples(fields[0]).run;
      if(fields.some(f=>studySamples(f).run.revision!==run.revision))throw Error('Add results from different runs as separate sources.');
      const [{sampleStudy},{openReportDesigner}]=await Promise.all([import('./automation-analysis.mjs'),import('./report-designer.mjs')]);
      const job={completed:0,chunks:[],controller};
      const {table,total}=await sampleStudy(job,fields,run);
      controller.signal.throwIfAborted();
      if(project!==ctx.project)throw Error('The project changed. Reopen the result in its original scenario.');
      openReportDesigner(ctx,{table,total,chunks:job.chunks});
    },
    dependencies(){
      cancel();closeSignal();
      if(mobile()){toggle('tree',false);toggle('inspect',false);}
      desk.docs.diagram(selected);
      say('Select a node to inspect its settings. Arrows point from inputs to results.');
    },
    setRate:setPlaybackRate,rate:playbackRate,insert:ui.insert,apply:(lab,id)=>editLab(lab,id,false),
    get project(){return p;},get graph(){return g;},get selected(){return selected;}});
  api.panels.attach({root,toggle,changed:()=>operatorChange('layout'),recoverable(){
    const items=desk.ctx.openTools().filter(t=>t.layout?.hidden||t.layout?.folded)
      .map(t=>({title:t.title,restore:()=>t.activate()}));
    const tab=desk.docs.windows().find(t=>t.active&&(t.hidden||t.folded));
    if(tab)items.push({title:'Results · '+tab.title,restore:()=>desk.docs.windows({action:'activate',id:tab.id})});
    return items;
  }});
  setPublisher(()=>{
    if(!p||root.hidden||root.classList.contains('starting'))return;
    const graph=g;
    return async (source,design)=>{
      if(design){
        const {designStudioTable}=await import('./report-designer.mjs');
        if(graph!==g||root.hidden)throw Error('The scenario changed. Reopen the source table.');
        return designStudioTable(desk.ctx,source,design);
      }
      const {openColumn}=await import('./result-channel.mjs');
      if(graph!==g||root.hidden)throw Error('The scenario changed. Reopen the source table.');
      openColumn(desk.ctx,source);
    };
  });
  get('status').addEventListener('studio-error',e=>desk.notice(e.detail,true));
  const footer=root.querySelector('footer');
  function measureFooter(){
    document.documentElement.style.setProperty('--sd-footer',footer.hasAttribute('data-nss-out')?'0px':(footer.clientHeight+20)+'px');
  }
  new ResizeObserver(measureFooter).observe(footer);
  new MutationObserver(measureFooter).observe(footer,{attributes:true,attributeFilter:['data-nss-out']});
  function seek(t){setPlaybackRate(0,t);sync();}
  function sync() {
    if(root.hidden||!p||root.classList.contains('starting'))return;
    if(get('end-ride'))get('end-ride').hidden=!flight().riding;
    if(get('ride-motion'))get('ride-motion').hidden=!flight().riding;
    if(!paused&&flight().inOrbit&&!flight().riding&&!flight().record) {
      if(panel?.signal)closeResult();
      const button=get('active-link');
      if(button&&!button.hidden)button.hidden=true;
    }
    const now=time();
    get('clock').textContent=iso(now)+' UTC';
    get('time').value=now;
    get('play').textContent=playbackRate()?'Ⅱ':'▶';
    get('play').title=playbackRate()?'Pause':'Play';
    get('play').setAttribute('aria-label',get('play').title);
    desk.sync(now);
  }
  function toggle(side,visible) {
    root.classList.toggle('hide-'+side,!visible);
    get(side+'-toggle').setAttribute('aria-expanded',String(visible));
    if(mobile() && visible) toggle(side==='tree'?'inspect':'tree',false);
  }
  let widePanels;
  matchMedia('(max-width:850px)').addEventListener('change',({matches})=>{
    if(root.hidden){widePanels=null;return;}
    const sides=['tree','inspect'];
    if(matches){
      widePanels=sides.map(side=>!root.classList.contains('hide-'+side));
      sides.forEach(side=>toggle(side,false));
    }else if(widePanels){
      sides.forEach((side,i)=>toggle(side,widePanels[i]));
      widePanels=null;
    }
  });
  function closeSignal(){
    if(!panel?.signal)return;
    panel.dispose();panel=null;
    get('plot').querySelector('.sd-signal')?.remove();
    desk.docs.render();
  }
  function closeResult() {
    if(!panel?.signal)return desk.docs.close();
    closeSignal();
    if(get('link-panel'))inspect();
  }
  function updateFootprint() {
    const link=p.workspace.link;
    const shown=link?.enabled&&link.satelliteId===flight().record?.[0];
    flight().setFootprint(shown?link:null);
    const button=get('active-link');
    if(button)button.hidden=!shown;
  }
  function signalView(record,restoring=false,receiver) {
    if(!record||!visibleRecords(p).some(r=>r[0]===record[0]))throw new Error('Show a spacecraft in this window first.');
    if(flight().riding)throw new Error('End the ride to view the footprint on Earth.');
    cancel();closeSignal();
    selected='sat:'+record[0];renderTree();
    flight().inspectRecord(record,!restoring);
    head('Footprint & signals','Instantaneous coverage');
    const host=el(inspector,'div');host.id='st-link-panel';
    get('plot').classList.remove('tall');get('plot').hidden=!p.targets.length;
    const chart=el(get('plot'),'div','','sd-signal');
    const saved=p.workspace.link;
    function remember(link) {
      if(JSON.stringify(p.workspace.link)===JSON.stringify(link))return;
      p.workspace.link=link;
      if(projects.active?.id===p.id)projects.active.workspace.link={...link};
      mark();
      get('active-link').hidden=!link.enabled;
    }
    const view=mountLink(host,{
      flight:flight(),record,timeNow,project:p,chartHost:chart,seek,save:remember,
      settings:saved?.satelliteId===record[0]?{...saved,pointId:receiver??saved.pointId,enabled:restoring?saved.enabled:true}:{mask:p.mask},
      addReceiver:()=>ui.location(null,id=>signalView(record,false,id)),
      close:()=>{remember({...p.workspace.link,enabled:false});updateFootprint();closeResult();},
      report:handle(async link=>{
        const id=shortKey('link'),target=p.targets.find(t=>t.id===link.pointId);
        const rows=instantiateTemplate('signals',{satellite:selected,point:'point:'+target.id},id,{frequencyMHz:link.frequencyMHz});
        const {stepSeconds,eventStep}=calculationDefaults(p);
        const name=(record[1]+' → '+target.label+' · '+link.frequencyMHz+' MHz').slice(0,100);
        mutate(lab=>{
          lab.nodes.push(...rows);
          lab.reports.push({id,name,channels:rows.map(r=>r.id),stepSeconds,selection:{eventStep}});
        },id,false);
        await run({id});
      }),
    });
    panel={signal:true,dispose:()=>view.destroy()};
    if(mobile())btn(inspector,'View Earth & plot',()=>toggle('inspect',false),'wide primary');
    say('Live geometry · Select a reading to color the footprint. Drag the plot to seek.');
  }
  function cancel() {
    if(pending) {
      desk.docs.interrupted(pending.documentKey??pending.id);
      coverageJob?.abort();coverageJob=null;
      worker?.terminate();worker=null;pending=null;
      ++serial;get('stop').hidden=true;say('Calculation stopped.');
    }
  }
  function finish({data}) {
    if (data.serial!==serial || root.hidden) return;
    const request=pending;
    pending=null;
    get('stop').hidden=true;
    if(data.error) {desk.docs.failed(request.documentKey??request.id,data.error);return say(data.error,true);}
    const r=data.result;
    if(r.kind==='value') {
      const msg=iso(r.time)+'   '+JSON.stringify(r.value)+' '+r.unit;
      if(get('log')) get('log').textContent+='\n'+msg;
      say(msg);
      return;
    }
    closeSignal();
    desk.docs.show(request,r);
    if(mobile()) {toggle('tree',false);toggle('inspect',false);}
    const cache=r.stats.calculated+' computed · '+r.stats.reused+' reused';
    const range=r.kind==='report'?r.times.length+' samples · '+r.stepSeconds+' s':r.sites.length+' sites';
    say(range+' · '+cache+(r.series?.some(c=>c.type==='vector')?' · Arrows scaled for display':''));
    sync();
  }
  async function run(request) {
    cancel();
    const item=g.items.get(request.id);
    if(item?.output)return coverageData(item.output.coverageId,item.output);
    if(item?.op&&!request.mode){
      const {stepSeconds,eventStep}=calculationDefaults(p);
      request={...request,stepSeconds:request.stepSeconds??stepSeconds,
        selection:request.selection??(isEvent(item)?{eventStep}:undefined)};
    }
    const estimate=reportEstimate(p,g,request);
    if(estimate&&!request.full&&(!request.block&&(estimate.count>200001||estimate.bytes>128*1024**2)||request.stream)){
      const graph=g;
      const {streamReport}=await import('./report-stream.mjs');
      if(graph===g)streamReport(desk.ctx,request,estimate);
      return;
    }
    if(!projects.active) {
      paused=true;
      try {await projects.activate(p);} finally {paused=false;}
    }
    if(!worker) {
      worker=labWorker();
      worker.onmessage=handle(finish);
      worker.onerror=()=>{cancel();say('Worker failed to load. Reopen Studio or refresh.',true);};
    }
    pending=request;
    say('Computing '+g.items.get(request.id).name+'…');
    get('stop').hidden=false;
    worker.postMessage({compute:getCompute(),project:{...p,workspace:{...p.workspace,desk:undefined}},request:{...request,time:request.time??time()},serial:++serial});
  }
  function refresh(project,selection=null,changed=false,visual=false,restoreDesk=false,transaction) {
    const next=validateScenario(project);
    const graph=buildGraph(next);
    if(!applyingAgent&&liveListener&&p?.id!==next.id)automation?.disconnect();
    cancel();
    if(!visual)closeSignal();
    if(p?.id!==next.id||restoreDesk)selection??=next.workspace?.desk?.selected;
    if(p?.id!==next.id)recipe='';
    p=next;g=graph;p.lab=graph.lab;
    recorder.observe(p,transaction);
    updateRecording();
    recovery.begin(p,changed);
    displayStudy();
    selected=g.items.has(selection)?selection:null;
    dirty=changed;
    get('scenario').querySelector('span').textContent=p.name;
    get('save').textContent=dirty?'Save •':'Save';
    get('time').min=p.start;get('time').max=p.end;
    desk.changed(restoreDesk);
    renderTree();
    ui.tabs();
    updateFootprint();
    const record=flight().record;
    if(visual&&panel?.signal&&record&&record[0]===p.workspace.link?.satelliteId)signalView(record,true);
    else inspect();
    sync();
    operatorChange('edit',true);
  }
  function editLab(lab,id,rerun=true) {
    // When the edit requests a new result, skip refreshing the previous one.
    // Its coverage confirmation can otherwise resume later and cancel the new job.
    const prior=rerun&&desk.docs.request&&{...desk.docs.request};
    refresh({...p,lab},id,true);
    if(projects.active?.id===p.id) projects.active.lab=structuredClone(p.lab);
    say('Updated. Save to keep changes in this browser.');
    if(prior&&g.items.has(prior.id)) {
      const source=g.items.get(prior.id);
      if(!source.op) delete prior.stepSeconds;
      if(source.channels&&!source.chart&&prior.key===source.id)prior.view=source.view;
      void handle(()=>run(prior))();
    }
  }
  function mutate(fn,id,rerun=true) {
    const lab=structuredClone(p.lab);
    fn(lab);
    editLab(lab,id,rerun);
  }
  function builder(options={}) {
    const project=p;
    const subject=options.edit?null:options.subject??selected;
    openBuilder({project,graph:g,time:time(),subject,projects,recovery,...options,onApply:async (result,withObjects)=>{
      if(p!==project)throw new Error('The active scenario changed. Reopen the builder.');
      if(withObjects) {
        const {records,targets,targetIndex}=withObjects;
        closeSignal();
        await commit({...snapshot(),records,targets,targetIndex,lab:result.lab},result.id,{visual:true});
      } else {
        refresh({...p,lab:result.lab},result.id,true);
        if(projects.active?.id===p.id)projects.active.lab=structuredClone(p.lab);
      }
      say('Calculations applied. Save to keep the scenario in this browser.');
      if(result.run)await run({id:result.id,view:result.view});
    }});
  }
  function snapshot() {
    const camera=flight().camera;
    const selectedId=flight().record?.[0];
    const workspace=structuredClone(p.workspace);
    workspace.desk=desk.save();
    const view=activeWindow({workspace});
    if(camera.view===view.camera.view)view.camera=camera;
    return {...p,time:time(),workspace,camera:view.camera,selectedId:p.records.some(r=>r[0]===selectedId)?selectedId:null};
  }
  const studies=new Map();
  function displayStudy(){
    const label=studies.get(p?.id);
    const button=get('job');
    button.hidden=!label;
    button.textContent=label??'';
  }
  function badge(id,label){
    if(label)studies.set(id,label);
    else studies.delete(id);
    if(id===p?.id)displayStudy();
  }
  get('job').onclick=handle(()=>trade(true));
  async function trade(reconnect=false,recipe,recovered) {
    if(!document.querySelector('link[href="/lab-trade.css"]')) {
      const style=document.createElement('link');
      style.rel='stylesheet'; style.href='/lab-trade.css'; document.head.append(style);
    }
    const {openLabTrade}=await import('./lab-trade-panel.mjs');
    const addField=lab=>{
      editLab(lab,selected,false);
      return {project:snapshot(),graph:g};
    };
    await openLabTrade({project:snapshot(),graph:g,selected,addField,badge,recipe,recovery,recovered,packaged:packaged?.id===p.id?packaged:null,reconnect:reconnect===true,activate:async project=>{
      const old={project:snapshot(),active:!!projects.active,selected,dirty,exampleId:project.id};
      await commit(project,null,{focus:true});
      previous=old;
      get('return').hidden=false;
    }});
  }
  function pick(id,extend=false,keepTree=false) {
    id=desk.select(id,extend);
    selected=id;
    const record=g.items.get(id)?.record;
    if(record&&!flight().riding&&visibleRecords(p).includes(record))flight().inspectRecord(record,false);
    updateFootprint();
    toggle('inspect',true);
    if(!keepTree)desk.tree.render({reveal:true});
    inspect();
    desk.docs.highlight(id);
    operatorChange('selection');
  }
  function renderTree(){desk.tree.render();}
  function head(title,eyebrow) {
    closeSignal();
    toggle('inspect',true);
    inspector.replaceChildren();inspector.scrollTop=0;
    const row=el(inspector,'div','','st-row');
    el(row,'small',eyebrow,'st-type');
    btn(row,'×',()=>toggle('inspect',false)).setAttribute('aria-label','Hide properties');
    el(inspector,'h2',title);
  }
  function links(title,ids=[]) {
    if(!ids.length)return;
    const section=el(inspector,'details','','st-links');
    const label=el(section,'summary',title,'st-type');
    el(label,'span',String(ids.length));
    let loaded=false;
    function draw(){
      if(loaded||!section.open||!section.isConnected)return;
      loaded=true;
      if(ids.length>100){
        itemPages(section,title,ids.map(id=>g.items.get(id)),(target,rows)=>{
          for(const n of rows)btn(target,n.name,()=>pick(n.id));
        });
      }else for(const id of ids)btn(section,g.items.get(id).name,()=>pick(id));
    }
    section.ontoggle=draw;
    section.open=ids.length<=3||title==='Members';
    draw();
  }
  function connections(n) {
    const {parent,children}=desk.tree.related(n);
    if(parent)links('Parent',[parent]);
    links('Children',children);
    const attached=new Set(children);
    if(parent)attached.add(parent);
    const related=edges=>attached.size?edges?.filter(id=>!attached.has(id)):edges;
    links(n.type==='group'?'Members':'Inputs',related(g.inputs.get(n.id)));
    links('Used by',related(g.users.get(n.id)));
  }
  function inspect() {
    const n=g.items.get(selected);
    if(!n)return ui.home();
    head(n.name,n.chain?(n.chain.mode==='adaptive'?'RF link':'Relay chain'):n.figure?'Figure of merit':n.relationship?'Access relationship':n.device?n.device.kind:n.op?operations[n.op].label:kinds[n.type]);
    desk.inspectorNavigation(inspector,n);
    const actions=()=>desk.actions(inspector,n);
    if(n.record||n.point)ui.properties(n,actions);
    else actions();
    if(n.record||n.point||n.figure||n.hardware||n.op==='rfAntenna'){
      return connections(n);
    }
    if(n.op||n.type==='body')el(inspector,'code',n.id);
    if(n.op||n.type==='report'||n.type==='grid') {
      btn(inspector,'Open in builder',()=>n.coverageId?desk.properties(n.id):builder({edit:n.id}),'wide').id='st-edit-builder';
      const bar=el(inspector,'div','','st-row st-run');
      const step=n.op?input(bar,'Step · s','stepSeconds',calculationDefaults(p).stepSeconds,'number',{min:0.1,max:86400}):null;
      const b=btn(bar,n.type==='grid'?'Compute map':'Run & plot',()=>run({id:n.id,stepSeconds:step?.valueAsNumber}),'primary');
      b.id='st-run';
      if(n.type!=='grid')btn(inspector,'Parameter study  ↗',trade,'wide').id='st-trade';
      if(n.op) {
        if(n.type==='vector')el(inspector,'p','TEME · XYZ. Arrows follow the sampled direction on the 3D globe.');
        const unit=g.unit(n.id);
        if(unit)el(inspector,'p','Output in '+unit);
      }
    }
    if(n.definition)ui.coverageProperties(n);
    else if(n.output)ui.outputProperties(n);
    else if(n.type==='body') btn(inspector,'Use in calculation',()=>builder({subject:n.id}),'wide primary');
    else {
      const properties=el(inspector,'dl');
      const add=(title,value)=>{el(properties,'dt',title);el(properties,'dd',String(value));};
      for(const field of operations[n.op]?.params??[]) {
        if(field.key==='csv')continue;
        const v=n.params[field.key]??field.default;
        add(field.label,field.options?.[v]??v);
      }
      if(n.stepSeconds)add('Sampling',n.stepSeconds+' s');
      if(n.heights){add('Heights · km',n.heights.join(', '));add('Statistic',n.stat);}
      const bar=el(inspector,'div','','st-actions');
      const kind=n.op?'node':n.type;
      if(n.op||n.channels)btn(inspector,'Save as tool',()=>builder({edit:n.id,saveSource:n.id}),'wide');
      if(n.op)btn(inspector,'Use in calculation →',()=>builder({subject:n.id}),'wide');
      btn(bar,'Edit',()=>n.device||n.chain||n.relationship||n.live||n.coverageId||n.op==='measurements'?desk.properties(n.id,'Definition'):
        n.chart?desk.manager('reports',{reportId:n.id}):n.op==='calculate'?builder({edit:n.id}):form(kind,n));
      btn(bar,'Duplicate',()=>n.device||n.chain||n.relationship||n.live||n.chart||n.coverageId?desk.command('duplicate'):
        n.op==='calculate'?builder({duplicate:n.id}):form(kind,{...n,id:null,name:n.name+' copy'}));
      if(n.op) btn(bar,'Add to report',()=>builder({subject:n.id,view:'plot'}));
      if(n.type==='scalar'||isEvent(n)) btn(bar,'Map signal',()=>builder({subject:n.id,view:'map'}));
      btn(bar,'Remove',()=>desk.command('remove'));
    }
    connections(n);
  }
  function form(kind,n,subject,initialOp) {
    const template=kind==='template';
    head((n?.id?'Edit ':'New ')+({node:'component',template:'analysis',report:'report',group:'group',grid:'spatial grid'})[kind],'Properties');
    const host=el(inspector,'form');host.id='st-form';
    const name=input(host,'Name','label',n?.name??'','text',{maxLength:100});
    const items=list();
    const id=n?.id??shortKey(kind);
    const selection=subject??g.items.get(selected);
    let build;
    if (kind==='node'||template) {
      const defs=template?componentTemplates:operations;
      const op=select(host,template?'Template':'Calculation','op',{},'');
      op.replaceChildren();
      const groups={};
      for(const [key,d] of Object.entries(defs)) {
        if(d.dynamicInputs)continue;
        if(d.group&&!groups[d.group]) {const group=el(op,'optgroup');group.label=d.group;groups[d.group]=group;}
        (groups[d.group]??op).append(new Option(d.label,key));
      }
      op.value=n?.op??initialOp??(template?'pass':p.records.length?'altitude':'range');
      const fields=el(host,'div');
      let lastName='';
      function setup() {
        fields.replaceChildren();
        const schema=defs[op.value];
        if(!name.value||name.value===lastName)name.value=schema.label;
        lastName=schema.label;
        const previous=n?.op===op.value?n:null;
        const slots={},params={};
        if(schema.description)el(fields,'p',schema.description);
        const excluded=n?.id?g.walk(n.id,g.users):new Set();
        const choices=new Set();
        for(const slot of schema.slots) {
          const rows=items.filter(k=>slot.types.includes(k.type)&&(!slot.sourceOp||k.op===slot.sourceOp)&&
            (!slot.installed||k.antenna?.installation)&&!excluded.has(k.id)).sort((a,b)=>Number(a.type==='body')-Number(b.type==='body'));
          const preferred=rows.find(x=>x.id===selection?.id&&!choices.has(x.id))??rows.find(x=>!choices.has(x.id));
          const field=select(fields,slot.label,'ref-'+slot.key,optionList(rows),previous?.refs[slot.key]??preferred?.id,true);
          slots[slot.key]=field;choices.add(field.value);
          if(!rows.length) el(fields,'p','First add a '+slot.types.join(' or ')+'.');
        }
        for(const field of schema.params??[]) {
          const val=previous?.params[field.key]??field.default;
          params[field.key]=field.type==='select'?select(fields,field.label,field.key,field.options,val):
            input(fields,field.label,field.key,val,field.type,{min:field.min??'',max:field.max??'',required:field.key!=='unit'});
        }
        build=()=>{
          const values=inputs=>Object.fromEntries(Object.entries(inputs).map(([key,control])=>[key,control.type==='number'?control.valueAsNumber:control.value]));
          if (template) {
            const rows=instantiateTemplate(op.value,values(slots),id,values(params));
            const channels=rows.filter(row=>row.type!=='vector').map(row=>row.id);
            const {stepSeconds,eventStep}=calculationDefaults(p);
            return {rows,item:{id,name:name.value,channels,stepSeconds,selection:{eventStep},compact:true}};
          }
          return {item:makeNode(id,op.value,{name:name.value,refs:values(slots),params:values(params)})};
        };
      }
      op.onchange=setup;setup();
    } else if(kind==='grid') {
      const rows=items.filter(q=>(isEvent(q)||q.type==='scalar')&&[...g.walk(q.id)].some(k=>g.items.get(k).point));
      const signal=select(host,'Signal','component',optionList(rows),n?.component??selection?.id,true);
      const choices=el(host,'div');
      let point,stat;
      const update=()=>{
        choices.replaceChildren();
        const node=g.items.get(signal.value);
        if(!node) {el(choices,'p','First create a scalar or condition that uses a location.');return;}
        point=select(choices,'Vary location','pointId',optionList(items.filter(k=>k.point&&g.walk(node.id).has(k.id))),n?.pointId);
        stat=select(choices,'Map statistic','stat',{instant:'At cursor',...(isEvent(node)?
          {coverage:'Time covered · %',duration:'Duration · s',longestGap:'Longest gap · s',count:'Event count'}:
          {mean:'Time mean',max:'Maximum',min:'Minimum'})},n?.stat);
      };
      signal.onchange=update;update();
      const controls={};
      const pair=el(host,'div','','st-actions');
      for(const [key,value] of Object.entries({south:-60,north:60,west:-180,east:180,spacing:1,stepSeconds:120})) {
        controls[key]=input(pair,({stepSeconds:'Step · s',spacing:'Spacing · °'})[key]??key+' · °',key,n?.[key]??value,'number');
      }
      const heights=input(host,'Heights · km, comma separated','heights',n?.heights.join(', ')??'0, 10');
      const scale=el(host,'div','','st-actions');
      const low=input(scale,'Color floor','low',n?.colorRange?.[0]??'','number',{required:false});
      const high=input(scale,'Color ceiling','high',n?.colorRange?.[1]??'','number',{required:false});
      el(host,'p','Leave both color limits empty for automatic scaling. Display limits do not change the samples.');
      build=()=>({item:{id,name:name.value,component:signal.value,pointId:point.value,stat:stat.value,
        ...(low.value||high.value?{colorRange:[low.valueAsNumber,high.valueAsNumber]}:{}),
        heights:heights.value.split(',').map(s=>s.trim()?+s:NaN),...Object.fromEntries(Object.entries(controls).map(([key,c])=>[key,c.valueAsNumber]))}});
    } else {
      const report=kind==='report';
      const timing=reportTiming(p,n?.channels?n:null);
      const step=report?input(host,'Step · seconds','stepSeconds',timing.stepSeconds,'number',{min:.1,max:86400}):null;
      const search=report?input(host,'Event search · s','eventStep',timing.eventStep,'number',{min:.1,max:86400}):null;
      const initial=!report&&desk.multiple.size>1?[...desk.multiple]:[selection?.id];
      const checked=chooseMany(host,report?'Channels':'Members',items.filter(k=>!report||k.op),n?.channels??n?.members??initial);
      build=()=>({item:{id,name:name.value,...(report?{channels:checked(),stepSeconds:step.valueAsNumber,
        selection:{...n?.selection,eventStep:search.valueAsNumber}}:{members:checked()})}});
    }
    const row=el(host,'div','','st-row');
    const save=el(row,'button',n?.id?'Apply changes':'Create','primary');
    save.type='submit';
    btn(row,'Cancel',inspect);
    host.onsubmit=handle(async event=>{
      event.preventDefault();
      const {rows,item}=build();
      mutate(lab=>{
        if(rows)lab.nodes.push(...rows);
        const bucket=lab[template?'reports':collections[kind]??'nodes'];
        const index=bucket.findIndex(k=>k.id===id);
        if(index<0)bucket.push(item);else bucket[index]={...bucket[index],...item};
      },id,!template);
      if(template)await run({id});
    });
  }
  function consoleView(recovered) {
    head('Console','Data scripts');
    el(inspector,'p','Run a text recipe or JSON object commands. Use list for IDs and ops for calculations. Review files before running them.');
    const source=el(inspector,'textarea');source.id='st-source';source.spellcheck=false;source.setAttribute('aria-label','Recipe');
    source.value=recovered?.data?.text??(recipe||'list');
    const draft=recovery.track('console','Script console',source,()=>({text:source.value}),recovered);
    source.oninput=()=>recipe=source.value;
    const bar=el(inspector,'div','','st-actions');
    const log=el(inspector,'pre','','');log.id='st-log';
    log.textContent=commands;
    scriptEditor({source,bar,log,recorder,project:()=>p,graph:()=>g,selected:()=>selected,ctx:desk.ctx,snapshot,write:text=>{recipe=source.value=text;draft.touch();}});
    async function execute(){
      if(runScript.disabled)return;
      runScript.disabled=true;
      runScript.textContent='Running…';
      log.setAttribute('aria-busy','true');
      log.textContent='Running in this browser. Leaving the console before the edit is ready cancels it.';
      try{await executeProgram();}
      catch(error){log.textContent=error.message;throw error;}
      finally{
        log.removeAttribute('aria-busy');
        runScript.disabled=false;
        runScript.textContent='Run script';
      }
    }
    async function executeProgram() {
      recipe=source.value;
      const submitted=recipe;
      if(recipe.trimStart().startsWith('{')){
        const before=p;
        const document=expandScript(JSON.parse(recipe));
        say('Checking object commands…');
        const outputs=Array.isArray(document?.commands)&&document.commands.some(c=>
          c?.action==='providers'||c?.action==='bindQuantity'&&String(c.key).startsWith('study:'))?desk.ctx.studyOutputs():[];
        const studyOutputs=outputs.length?(await import('./study-outputs.mjs')).packStudyFields(outputs,document):[];
        const result=await desk.ctx.compute({mode:'actions',document,studyOutputs},snapshot());
        const {request,answer}=result;
        if(!source.isConnected)throw Error('Console closed before the commands finished. No changes applied.');
        if(source.value!==submitted)throw Error('The script changed during execution. Review the new version before running it.');
        if(before!==p)throw Error('The scenario changed. Run the commands again.');
        if(result.changed){
          // Preserve current panel state unless this script deliberately
          // supplied a new layout, selection or timeline in its transaction.
          const restoreDesk=document.commands.some(c=>c.action==='configureWorkspace');
          if(!restoreDesk)result.project.workspace.desk=desk.save();
          await desk.ctx.change(result.project,result.selected,'Object commands',{restoreDesk});
          consoleView();
        }else say('Object commands complete.');
        const values=JSON.stringify(answer?[...result.responses,answer]:result.responses,null,2);
        get('log').textContent=values.length>100000?values.slice(0,100000)+'\n… Preview shortened.':values;
        if(request&&!answer)await run(request);
        return;
      }
      const result=compileRecipe(p,recipe);
      if(result.changed) {
        editLab(result.project.lab,result.selected,!result.request);
        consoleView();
      }
      get('log').textContent=result.output;
      if(result.request)await run(result.request);
    }
    const runScript=btn(bar,'Run script',execute,'primary');
    runScript.id='st-execute';
    btn(bar,'Connect AI',showAutomation).id='st-automation';
    btn(bar,'Workflow',showWorkflow).id='st-workflow';
    btn(bar,'Custom analysis',()=>desk.command('science')).id='st-science';
    source.onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)) {e.preventDefault();handle(execute)();}};
    btn(bar,'Save script',()=>download(source.value,source.value.trimStart().startsWith('{')?'object-commands.json':'orbital-recipe.txt'));
    btn(bar,'Load script',()=>{
      const file=document.createElement('input');
      file.type='file';file.accept='.txt,.of,.json';
      file.onchange=handle(async()=>{
        const f=file.files[0];if(!f)return;
        recipe=source.value=await f.text();draft.touch();
      });
      file.click();
    });
    btn(bar,'Example',()=>{
      draft.touch();
      const key=shortKey('range');
      const refs={from:p.records.length?'sat:'+p.records[0][0]:'earth',to:'moon'};
      recipe=source.value='add '+key+' range '+JSON.stringify({name:'Moon range',refs})+'\nrun '+key+' 60';
    });
    btn(bar,'Object example',()=>{
      draft.touch();
      const id=shortKey('samples'),adjusted=id+'-corrected';
      const {start:from,end:until}=p;
      const metadata={source:'Synthetic example',revision:'1',frame:'Scalar',from,until};
      recipe=source.value=JSON.stringify({version:1,commands:[
        {action:'insert',kind:'provider',id,spec:{...metadata,kind:'series',name:'Measured power',unit:'W',samples:[[from,40],[until,80]]}},
        {action:'insert',kind:'provider',id:adjusted,spec:{...metadata,kind:'formula',name:'Usable power',unit:'W',refs:{power:id},formula:'0.9 * power'}}
      ],request:{id:adjusted,mode:'at',time:Math.floor((from+until)/2)}},null,2);
    }).id='st-object-example';
    const tools=el(inspector,'details');
    el(tools,'summary','Generate commands & register providers');
    tools.ontoggle=async()=>{
      if(!tools.open||tools.dataset.loaded)return;
      tools.dataset.loaded='1';
      try{
        const {extensionPanel}=await import('./extension-panel.mjs');
        if(!tools.isConnected)return;
        extensionPanel({host:tools,el,btn,input,select,p,g,selected,compute:desk.ctx.compute,
          installStudy:async(document,study)=>{
            if(!source.isConnected)throw Error('Reopen the Console and check this package again.');
            recipe=source.value=JSON.stringify(document,null,2);draft.touch();
            await execute();
            await trade(false,study);
          },write:(document,summary)=>{
          recipe=source.value=JSON.stringify(document,null,2);draft.touch();
          log.textContent=summary??'Review the generated inputs before running or sharing this script.';
          source.focus({preventScroll:true});source.setSelectionRange(0,0);source.scrollTop=0;
          source.scrollIntoView({block:'start'});
        }});
      }catch(e){tools.dataset.loaded='';say(e.message,true)}
    };
    const current=g.items.get(selected);
    if(current?.record){
      const section=el(inspector,'details');
      el(section,'summary','Orbit export · '+current.name);
      const designator=input(section,'Object ID','designator','','text',{placeholder:'International designator'});
      const cadence=input(section,'Maximum step · s','cadence',60,'number',{min:.001});
      btn(section,'Export OEM',async()=>{
        const objectId=designator.value.trim();
        if(!objectId)throw Error('Enter the object ID for the ephemeris metadata.');
        const file=await desk.ctx.compute({mode:'oem',id:current.id,options:{objectId,stepSeconds:cadence.valueAsNumber}});
        download(file,current.record[0]+'.oem');
      });
    }
  }
  async function demo(mode,result) {
    if(previous && p?.id===previous.exampleId) {
      const saved=previous;
      if(dirty)await saveScenario(snapshot(),{copy:!!p.updatedAt});
      previous=null;get('return').hidden=true;
      await commit(saved.project,saved.selected,{changed:saved.dirty});
      return;
    }
    let example,initial;
    const rf=['aster-rf','sable','sable-selected','sable-system','kestrel'].includes(mode);
    const radiation=mode==='radiation'||mode==='polar-reference';
    const campaign=mode==='meridian-planning'||Object.hasOwn(annualExamples,mode);
    const engineering=campaign||['integrated','meridian-flight','meridian-network'].includes(mode);
    if(mode==='device-test'){
      const {largeFleet}=await import('./fleet-fixture.mjs');
      example=largeFleet(await import('/assets/satellite.mjs'));
      initial='sat:'+example.selectedId;
    }else if(campaign){
      const res=await fetch('/'+mode+'.json');
      if(!res.ok)throw Error('Meridian campaign unavailable.');
      example=importScenario(await res.text());initial='sat:'+example.selectedId;
    }else if(engineering){
      example=(await import('./engineering.mjs')).integratedExample(mode);
      initial='sat:'+example.selectedId;
    }else if(mode==='pnt'||mode==='meridian'){
      example=(await import('./pnt-example.mjs')).pntExample(mode==='meridian');
      initial=mode==='meridian'?'sat:'+example.selectedId:'point:station';
    }else if(rf||mode==='systems'||radiation){
      const res=await fetch('/'+mode+'.json');
      if(!res.ok)throw new Error('Example unavailable.');
      example=importScenario(await res.text(),{onStudy:(study,project)=>{packaged={id:project.id,study,project,initial:true};}});
      initial=radiation?'sat:'+example.selectedId:mode==='systems'?example.lab.nodes.find(n=>n.op==='vehicleBus')?.id:
        example.lab.nodes.find(n=>n.id===example.workspace.spectrum?.id)?.owner;
    }else if(['tidewatch','tidewatch-selected','tidewatch-advanced','tidewatch-fleet','tidewatch-fleet-study'].includes(mode)){
      const res=await fetch('/'+mode+'.json');
      if(!res.ok)throw new Error('Tidewatch example unavailable.');
      example=importScenario(await res.text(),{onStudy:(study,project)=>{packaged={id:project.id,study,project,initial:true};}});
      initial='output:'+example.workspace.outputs.find(o=>o.kind==='map').id;
    }else{
      example=mode==='atlantic'?await atlanticExample():await studioExample();
      initial=mode==='atlantic'?'service-report':'survey';
    }
    previous=p?{project:snapshot(),selected,dirty,exampleId:example.id}:null;
    await commit(example,initial,{focus:true,changed:false});
    get('return').hidden=!previous;
    toggle('tree',!mobile());
    if(mode==='device-test')return (await import('./compute-panel.mjs')).openCompute(desk.ctx,'mixed');
    if(engineering)return desk.command('engineering');
    if(mode==='systems')return desk.command('vehicleSystems');
    if(mode==='pnt'||mode==='meridian')return desk.command('pnt');
    if(radiation)return desk.command('radiation');
    if(mode==='kestrel'&&result==='array')return trade();
    if(mode==='kestrel'&&result==='channels'){
      const {openRFOperations}=await import('./rf-operations.mjs');
      return openRFOperations(desk.ctx,undefined,{paired:true});
    }
    if(mode==='kestrel'&&['quality','coverage'].includes(result)){
      const item=(result==='coverage'?example.lab.grids:example.lab.reports)[0];
      return run({id:item.id});
    }
    if(rf){
      await desk.command(['sable-system','kestrel'].includes(mode)?'rfOperations':'rfSpectrum');
      if(mode==='kestrel')say('Kestrel · Run paired study for channel capacity. Analysis → Parameter study opens the saved array comparison.');
      if(mode==='sable-system')say('Shared receiver · Run operations or compare 1, 2 and 3 channels with Run paired study.');
      if(mode==='sable')say('Three simulated beacons · Analysis → Parameter study to compare 20 array designs.');
    }else await run({id:initial});
  }
  async function close() {
    if(busy||root.hidden)return;
    recovery.flush();
    if(p&&!root.classList.contains('starting')) p=snapshot();
    automation?.disconnect();workflow?.disconnect();
    cancel();closeSignal();if(flight())desk.clear();worker?.terminate();worker=null;lastCoverage=null;
    flight()?.setFootprint(null);
    clearInterval(tick);
    if(projects.active) {
      await activate(null);
      if(activeFeed) {
        const record=activeFeed.id?await projects.latest(activeFeed.id):null;
        await flight().restore(record,activeFeed.camera,activeFeed.mask);
      }
    }
    activeFeed=null;
    root.hidden=true;
    document.body.classList.remove('studio-open');
    trigger.setAttribute('aria-expanded','false');
    setRoute(false);
    trigger.focus({preventScroll:true});
  }
  async function reload() {
    if(root.hidden||paused)return;
    if(!projects.active)return close();
    const next=projects.current();
    if(!next.workspace)return commit(next);
    refresh(next,p?.id===next.id?selected:null);
    say('Scenario opened.');
  }
  document.addEventListener('scenariochange',handle(reload));
  document.addEventListener('keydown',handle(async e=>{
    if(root.hidden||e.key!=='Escape'||document.querySelector('dialog[open],.picking'))return;
    e.preventDefault();
    if(desk.esc())return;
    if(!get('plot').hidden)return closeResult();
    if(root.classList.contains('starting')&&p)return resume();
    if(!root.classList.contains('starting')&&!root.classList.contains('hide-inspect'))return toggle('inspect',false);
    await close();
  }));
  get('tree-toggle').onclick=()=>toggle('tree',root.classList.contains('hide-tree'));
  get('stop').onclick=cancel;
  get('scenario').onclick=()=>{if(!root.classList.contains('starting'))ui.scenario();};
  get('return').onclick=handle(demo);
  const toolbar={'inspect-toggle':'props',close:'live',custom:'customize',analysis:'analysisMenu',manager:'report',module:'coverage',
    views:'settings',results:'results',insert:'insertMenu',new:'insertMenu',files:'file',script:'console',graph:'dependencies',save:'save'};
  for(const [id,key] of Object.entries(toolbar))get(id).onclick=handle(()=>desk.command(key));
  get('time').oninput=e=>seek(+e.target.value);
  get('time').onchange=()=>operatorChange('seek');
  get('rate').onchange=()=>{if(playbackRate())setPlaybackRate(Math.sign(playbackRate())*Number(get('rate').value),time());mark();};
  get('play').onclick=()=>{setPlaybackRate(playbackRate()?0:+get('rate').value,time()>=p.end?p.start:time());sync();};
  get('find').oninput=renderTree;
  // Export completion must publish the restored epoch before a download
  // or script inspects the timeline. Normal playback remains throttled.
  document.addEventListener('studio-clock-restored',sync);
  document.addEventListener('studio-object',e=>{
    if(!root.hidden&&!root.classList.contains('starting')&&g.items.has(e.detail))pick(e.detail);
  });
  document.addEventListener('studio-pick',e=>{
    if(root.hidden||paused||root.classList.contains('starting')||document.querySelector('dialog[open]'))return;
    const id='sat:'+e.detail[0];
    if(g.items.has(id))pick(id);
  });
  return {
    async open(example=false,agent=false) {
      if(!root.hidden)return;
      if(!projects.active){
        const selection=projects.liveSelection?.();
        if(selection?.record&&!selection.record[16])selection.context=liveContext({...selection,weather:flight()?.weather,lightning:flight()?.flashes});
        activeFeed={camera:flight()?.camera??{view:'sky'},id:selection?.record?.[0],mask:+document.getElementById('analysis-mask').value,
          selection:selection?.context?structuredClone(selection):null};
      }
      root.hidden=false;
      document.body.classList.add('studio-open');
      trigger.setAttribute('aria-expanded','true');
      setRoute(true);
      clearInterval(tick);tick=setInterval(sync,150);
      if(projects.active)await openProject(projects.current());
      else if(!p)newProject();
      else await resume();
      if(agent)await showAutomation();
      if(example)await demo(example,new URL(location.href).searchParams.get('result'));
      const tool=new URL(location.href).searchParams.get('tool');
      if(p&&example&&['guide','explore','validation','compute','workspaces','templates','monitors'].includes(tool))await desk.command(tool);
      if(p&&example&&new URL(location.href).searchParams.get('builder')==='1')builder({subject:null});
    },
  };
}
