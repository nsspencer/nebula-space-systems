// A display owns its DOM, zoom and cursor. The project owns source definitions.
// Background documents stay detached so a hidden map can't poll the worker.
import {displayResult,displayGraph,iso,exportView,figureImage} from './studio-plot.mjs';
import {coveragePanel} from './workspace-results.mjs';
import {creditLandImage} from './orbit-imagery.mjs';
import {findEntry} from './studio-browser.mjs';
import {newId,SCENARIO_PROVENANCE} from './scenarios.mjs';
import {download} from './studio-plot.mjs';
import {sampledField,liveField} from './studio-study.mjs';
import * as THREE from 'three';
import {earthField} from './studio-layer.mjs';
import {regionBounds} from './region-map.mjs';
import {overlayResults,mountAnalysisChart} from './studio-chart.mjs';
import {csvTable} from './figures.mjs';
import {reportSources,captureReport,reportEvidence} from './report-evidence.mjs';
import {monitorWindows} from './studio-monitor.mjs';
import {captureRun,runExport,savedRun} from './run-manifest.mjs';
import {reviewCommands} from './script-editor.mjs';
import {reportEstimate} from './studio-time.mjs';
import {resizeKeys,windowRect,verifyWindowRect} from './studio-layout.mjs';
export function documents(ctx){
  const {get,el,btn,seek,layer,pick,run}=ctx;
  const host=get('plot'),tabs=el(host,'nav','','sd-tabs'),stage=el(host,'div','','sd-stage');
  tabs.setAttribute('aria-label','Open documents');
  const docs=new Map();
  let active,second,scene,expanded=false,seq=0,frozen=[],panelSeq=0,dragging,resume,hidden=false,beforeExpand;
  const scrollTargets='.st-flow,.st-plot-body,.ai-result,.ai-result > div,.ai-result > figure';
  const monitors=ctx.monitorController=monitorWindows(ctx,{docs,active:()=>active,select,load,snapshot:id=>frozen.find(s=>s.id===id)});
  ctx.monitors=monitors.editor;
  const picker=btn(tabs,'Tabs',()=>pickTab(false),'sd-tab-picker');
  picker.title='Find an open tab by name, type or ID';
  picker.setAttribute('aria-haspopup','dialog');
  const controls=el(tabs,'div','','sd-tools');
  const tile=btn(controls,'Tile',()=>{
    if(second)return windows({action:'single'});
    if(docs.size>2)return pickTab(true);
    const other=[...docs.values()].find(d=>d!==active);
    if(other)windows({action:'compare',otherId:other.spec.key});
  });
  const float=btn(controls,'Float',()=>windows({action:'float'}),'sd-tab-float');
  float.title='Move the results panel freely over the workspace';
  const arrange=el(controls,'select','','sd-result-position');
  arrange.setAttribute('aria-label','Arrange results');
  arrange.title='Move, expand or hide the results window';
  for(const [key,name] of Object.entries({'':'Window',float:'Float',left:'Dock left',right:'Dock right',bottom:'Dock bottom',
      expand:'Expand',reduce:'Restore size',minimize:'Minimize',hide:'Hide',reset:'Reset position'}))
    arrange.add(new Option(name,key));
  arrange.onchange=()=>{
    const action=arrange.value;arrange.value='';
    if(action)windows(['left','right','bottom'].includes(action)?{action:'dock',side:action}:{action});
  };
  const another=btn(controls,'+ Table',()=>{
    const d=active;
    const duplicate=show({...d.spec,key:'copy-'+(++seq),view:'table',zoom:{}},d.raw);
    second=d;render();
    return duplicate;
  });
  const refresh=btn(controls,'Refresh',()=>load(active));
  const separate=btn(controls,'Separate',()=>monitors.openReport());
  separate.title='Open the active result, map or diagram on another screen';
  let auto=true;
  const automatic=btn(controls,'Auto',()=>{
    auto=!auto;
    automatic.setAttribute('aria-pressed',String(auto));
    render();
  });
  automatic.setAttribute('aria-pressed','true');
  automatic.title='Refresh visible Workbench reports and grids when their inputs change';
  function setHidden(on){
    if(hidden===on)return;
    hidden=on;
    ctx.rememberHidden(host,on?()=>{
      windows({action:'show'});
      active?.tab?.focus({preventScroll:true});
    }:null);
  }
  function syncSize(){
    const tall=!!active?.content.classList.contains('tall');
    if(tall&&host.classList.contains('sd-detached')){
      beforeExpand={rect:windowRect(host),side:host.dataset.resultSide};
      ctx.panels.float(false);
    }else if(!tall&&beforeExpand){
      if(active)ctx.panels.float(true,beforeExpand.rect,beforeExpand.side);
      beforeExpand=null;
    }
    host.classList.toggle('tall',expanded=tall&&!hidden);
    arrange.querySelector('[value=reduce]').disabled=!tall;
    arrange.querySelector('[value=expand]').disabled=tall;
  }
  function fold(on){
    host.classList.toggle('sd-folded',on);
    foldButton.textContent=on?'Restore':'Fold';
    if(on)active?.content.classList.remove('tall');
    sessionVisibility();
  }
  const foldButton=btn(controls,'Fold',()=>{fold(!host.classList.contains('sd-folded'));ctx.mark();},'sd-tab-restore');
  const close=btn(controls,'×',()=>drop(active));close.title='Close active document';close.setAttribute('aria-label',close.title);
  const strip=el(tabs,'div','','sd-tablist');strip.setAttribute('role','tablist');tabs.prepend(strip);
  strip.setAttribute('aria-label','Results');
  strip.setAttribute('aria-description','Arrow keys switch tabs. Shift-click to compare. Drag or use Alt and arrow keys to reorder. Delete closes a tab.');
  function kind(d){
    if(d.session)return d.session.kind;
    if(d.spec.diagram)return 'diagram';
    if(d.spec.overlayOf)return 'overlay';
    if(d.spec.view==='table')return 'table';
    return d.raw?.kind??(d.spec.id?.startsWith('output:')?'coverage':'result');
  }
  function pickTab(pair){
    const primary=active?.spec.key;
    const entries=[...docs.values()].filter(d=>!pair||d!==active).map(d=>({
      label:d.title+' · '+kind(d)+(d===second?' · Tiled':'')+(d.stale?' · '+d.status.textContent.split(/[·　]/)[0]:''),
      value:d.spec.key,selected:d===active
    }));
    findEntry(ctx,pair?'tab to compare with '+active.title:'open tab',entries,({value})=>{
      if(!docs.has(value)||pair&&!docs.has(primary))return ctx.say('The selected tab was closed.',true);
      windows(pair?{action:'compare',id:primary,otherId:value}:{action:'activate',id:value});
      active?.tab.focus({preventScroll:true});
    });
  }
  // Keep the selected result visible without moving the viewer or the page.
  // A simple re-render (such as a status update) should preserve manual scroll.
  let revealed;
  function revealActiveTab(){
    const tab=strip.querySelector('[aria-selected=true]');
    if(!tab||!strip.clientWidth)return;
    const frame=strip.getBoundingClientRect(),rect=tab.parentElement.getBoundingClientRect();
    if(rect.left<frame.left||rect.width>=frame.width)strip.scrollLeft+=rect.left-frame.left;
    else if(rect.right>frame.right)strip.scrollLeft+=rect.right-frame.right;
  }
  new ResizeObserver(revealActiveTab).observe(strip);
  // A floating handle or wrapped toolbar changes where the divider should start.
  new ResizeObserver(()=>{
    if(stage.offsetTop)host.style.setProperty('--sd-stage-offset',stage.offsetTop+'px');
  }).observe(stage);
  const resize=el(host,'div','','sd-resize');
  resize.title='Drag or use arrow keys to resize results. Double-click or press Enter to reset.';
  resize.tabIndex=0;resize.setAttribute('role','separator');resize.setAttribute('aria-label','Resize results');
  resize.setAttribute('aria-orientation','horizontal');
  const maxHeight=()=>Math.round(innerHeight*.72);
  const currentHeight=()=>Math.round(host.getBoundingClientRect().height);
  function describeHeight(){
    if(!host.clientHeight)return;
    resize.setAttribute('aria-valuemin',Math.min(190,maxHeight()));
    resize.setAttribute('aria-valuemax',maxHeight());
    resize.setAttribute('aria-valuenow',currentHeight());
    resize.setAttribute('aria-valuetext',currentHeight()+' pixels');
  }
  function height(value){
    const h=Math.min(maxHeight(),Math.max(190,Math.round(value)));
    document.documentElement.style.setProperty('--sd-height',h+'px');
  }
  const reset=()=>{document.documentElement.style.removeProperty('--sd-height');describeHeight();ctx.mark();};
  new ResizeObserver(describeHeight).observe(host);
  resize.onfocus=describeHeight;resize.ondblclick=reset;
  resizeKeys(resize,{arrows:['ArrowDown','ArrowUp'],min:190,max:maxHeight,position:currentHeight,reset,
    change:n=>{height(n);describeHeight();ctx.mark();}});
  resize.onpointerdown=e=>{resize.setPointerCapture(e.pointerId);};
  resize.onpointerup=()=>ctx.mark();
  resize.onpointermove=e=>{
    if(!resize.hasPointerCapture(e.pointerId)||expanded)return;
    height(host.getBoundingClientRect().bottom-e.clientY);
  };
  const fields=ctx.earthFields=fieldDesk(ctx,fold);
  function activateLayer(){
    const next=active?.stale?null:active?.layer;
    if(next===scene)return;
    scene=next;
    // The document retains ownership of the actual GPU resources until close.
    layer(next?{group:next.group,update:t=>next.update(t),dispose(){}}:null);
  }
  function reportState(d,message,stale=false){
    const changed=!!d.stale!==stale;d.stale=stale;
    if(changed)fields.status(d);d.status.textContent=message;
    const exportBar=d.content.querySelector('[data-export]');
    if(exportBar){
      const check=exportBar.querySelector('[data-resolution]');
      if(check)check.disabled=stale;
      const button=exportBar.querySelector('[data-run-export]');
      if(button)button.textContent=stale?'Export last run…':'Export…';
      const csv=exportBar.querySelector('[data-run-csv]');
      if(csv)csv.hidden=stale;
    }
    d.status.classList.toggle('sd-warning',stale);
    if(d.tab)caption(d);
    const state=message.split(/[·　]/)[0].trim().replace(/…$/,'');
    const button=ctx.get('list').querySelector('[data-key="'+CSS.escape(d.spec.id??'')+'"]');
    if(button&&!d.spec.snapshot)button.dataset.state=state;
    if(stale&&monitors.linked(d.spec.key))monitors.render();
  }
  function caption(d){
    const mode={table:'Table',passes:'Passes',groups:'Groups',events:'Events'}[d.spec.view];
    d.tab.replaceChildren();
    el(d.tab,'span',(d.stale?'• ':'')+d.title);
    if(mode)d.tab.append(' · '+mode);
    d.tab.title=d.tab.textContent+' · '+d.status.textContent+
      '\nDrag or Alt + ← / → to reorder · Shift-click to compare · Delete to close';
  }
  function changeView(d,view){
    d.spec.view=view;
    markSources(d,ctx.selected);
    if(!d.tab)return; // The initial selection precedes mounting the tab.
    caption(d);
    if(d===active)revealActiveTab();
  }
  function canRefresh(d){
    return d&&!d.spec.snapshot&&!d.spec.overlayOf&&['report','grid'].includes(d.raw?.kind)&&
      !ctx.graph.items.get(d.spec.id)?.output;
  }
  // Inactive documents stay detached. Coalesce edits, preserve the selected
  // tile and discard responses for a previous graph or a closed document.
  function scheduleRefresh(d){
    const eligible=()=>auto&&canRefresh(d)&&d.stale&&d.status.textContent.startsWith('Out of date')&&
      (d===active||d===second||monitors.linked(d.spec.key))&&docs.get(d.spec.key)===d;
    if(d.refreshing||!eligible())return;
    d.refreshing=setTimeout(async()=>{
      const graph=ctx.graph;
      try{
        if(!eligible())return;
        const item=graph.items.get(d.spec.id);
        if(!item)return;
        const request={...d.spec,time:ctx.time()};
        if(item.op&&d.raw.selection)request.selection=d.raw.selection;
        const result=await ctx.compute(request);
        if(!eligible()||ctx.graph!==graph)return;
        const prior=active,priorSecond=second,folded=host.classList.contains('sd-folded'),tall=d.content.classList.contains('tall');
        const replaced=show(d.spec,result);
        if(tall)replaced.content.classList.add('tall');
        if(prior!==d){
          active=prior;second=priorSecond===d?replaced:priorSecond;render();
        }
        if(folded)fold(true);
      }catch(error){
        if(eligible()&&ctx.graph===graph)reportState(d,'Failed · '+error.message,true);
      }finally{
        d.refreshing=null;
        if(eligible()&&ctx.graph!==graph)scheduleRefresh(d);
      }
    },220);
  }
  function tabKey(e,d){
    if(e.ctrlKey||e.metaKey||e.shiftKey||!['ArrowLeft','ArrowRight','Home','End','Delete'].includes(e.key))return;
    e.stopPropagation();e.preventDefault();
    const order=[...docs.values()],at=order.indexOf(d),n=order.length;
    if(at<0)return;
    if(e.key==='Delete')return drop(d);
    const next=e.key==='Home'?0:e.key==='End'?n-1:at+(e.key==='ArrowLeft'?-1:1);
    if(e.altKey)windows({action:'move',id:d.spec.key,index:Math.max(0,Math.min(n-1,next))});
    else select(order[(next+n)%n]);
  }
  function tabChip(d){
    const chip=el(strip,'div','','sd-tabchip');
    chip.setAttribute('role','presentation');
    chip.classList.toggle('is-active',d===active);
    chip.classList.toggle('is-tiled',d===second);
    const b=btn(chip,'',e=>{
      if(e.shiftKey&&d!==active)windows({action:'compare',otherId:d.spec.key});
      else select(d);
    });
    b.dataset.doc=d.spec.key;b.dataset.kind=kind(d);
    b.id=d.shell.id+'-tab';b.tabIndex=d===active?0:-1;
    b.setAttribute('role','tab');b.setAttribute('aria-selected',String(d===active));
    if(d===active||d===second)b.setAttribute('aria-controls',d.shell.id);
    b.setAttribute('aria-keyshortcuts','Delete Alt+ArrowLeft Alt+ArrowRight');
    b.onkeydown=e=>tabKey(e,d);
    b.onauxclick=e=>{if(e.button===1){e.preventDefault();drop(d);}};
    d.tab=b;caption(d);
    const x=el(chip,'span','×','sd-tab-close');
    x.setAttribute('role','button');x.tabIndex=-1;
    x.title='Close '+d.title;x.setAttribute('aria-label',x.title);
    x.onclick=()=>drop(d);
    x.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();drop(d);}};
    b.draggable=true;
    b.ondragstart=e=>{
      dragging=d;e.dataTransfer.effectAllowed='move';
      e.dataTransfer.setData('application/x-nebula-tab','move');
    };
    b.ondragend=()=>{dragging=null;strip.querySelector('.drop-target')?.classList.remove('drop-target');};
    chip.ondragover=e=>{
      if(!dragging||dragging===d)return;
      e.preventDefault();e.dataTransfer.dropEffect='move';chip.classList.add('drop-target');
    };
    chip.ondragleave=e=>{if(!chip.contains(e.relatedTarget))chip.classList.remove('drop-target');};
    chip.ondrop=e=>{
      if(!dragging)return;
      e.preventDefault();e.stopPropagation();
      const from=dragging;dragging=null;
      windows({action:'move',id:from.spec.key,index:[...docs.values()].indexOf(d)});
    };
  }
  function sessionVisibility(){
    const open=!host.hidden&&!host.classList.contains('sd-folded');
    for(const d of docs.values())if(d.session){
      const visible=open&&(d===active||d===second)&&stage.contains(d.shell);
      if(visible===d.showing)continue;
      d.showing=visible;d.session.visible?.(visible);
    }
  }
  function render(){
    const visible=[active,second].filter(Boolean);
    const scroll=strip.scrollLeft,focused=strip.contains(document.activeElement);
    dragging=null;
    strip.replaceChildren();
    for(const d of docs.values())tabChip(d);
    picker.textContent='Tabs '+docs.size+' ▾';
    picker.setAttribute('aria-label','Find open tab ('+docs.size+')');
    strip.scrollLeft=scroll;
    if(focused)active?.tab.focus({preventScroll:true});
    for(const child of [...stage.children])if(!visible.some(d=>d.shell===child)){
      for(const elem of child.querySelectorAll(scrollTargets))elem.savedScroll=[elem.scrollLeft,elem.scrollTop];
      child.remove();
    }
    for(const d of visible){
      if(!stage.contains(d.shell)){
        stage.append(d.shell);
        for(const elem of d.shell.querySelectorAll(scrollTargets))if(elem.savedScroll)elem.scrollTo(...elem.savedScroll);
      }
      d.shell.classList.toggle('sd-active',active===d);
      markSources(d,ctx.selected);
    }
    stage.classList.toggle('sd-split',!!second);
    tile.textContent=second?'Single':'Tile';tile.disabled=docs.size<2;
    tile.title=second?'Show only the active tab':'Choose a tab to compare side by side';
    another.hidden=active?.raw?.kind!=='report'||active.stale||!!active.spec.snapshot;
    separate.hidden=!active?.controller||!!active?.stale;
    refresh.hidden=!!active?.session;
    refresh.disabled=!active||!!active.session||!!active.spec.snapshot;
    monitors.render();
    const linked=[...docs.values()].filter(d=>visible.includes(d)||monitors.linked(d.spec.key));
    automatic.hidden=!linked.some(canRefresh);
    for(const d of linked)scheduleRefresh(d);
    if(!active)setHidden(false);
    syncSize();
    host.hidden=hidden||!active;activateLayer();
    sessionVisibility();
    if(revealed!==active){revealed=active;revealActiveTab();}
    if(active)sync(ctx.time());
  }
  function select(d){
    if(!d||docs.get(d.spec.key)!==d)return;
    if(second===d)second=active;
    setHidden(false);active=d;fold(false);render();
    if(d.cold)load(d);
  }
  function load(d){
    if(!d||d.session)return;
    if(d.spec.overlayOf)return overlay(d.spec).catch(e=>{reportState(d,'Failed · '+e.message,true);ctx.say(e.message,true);});
    if(d.spec.snapshot)return openFrozen(d.spec.snapshot,d.spec);
    if(d.spec.diagram)return diagram(d.spec.id);
    if(!ctx.graph.items.has(d.spec.id))return reportState(d,'Source has been removed',true);
    d.cold=false;
    reportState(d,'Computing…',true);activateLayer();
    return run({...d.spec,documentKey:d.spec.key});
  }
  function release(d){
    clearTimeout(d.refreshing);
    if(d.showing)d.session.visible?.(false);
    d.session?.dispose?.();
    fields.remove(d);
    d.observer.disconnect();
    d.controller?.dispose?.();d.controller=null;
    d.layer?.dispose();d.layer=null;
    d.shell.remove();d.raw=null;
  }
  function drop(d){
    if(!d||docs.get(d.spec.key)!==d)return;
    const list=[...docs.values()],index=list.indexOf(d);
    docs.delete(d.spec.key);
    if(second===d)second=null;
    if(active===d){active=second??list[index+1]??list[index-1];second=null;}
    release(d);render();
    if(active?.cold)load(active);
  }
  function slot(spec,title){
    const old=docs.get(spec.key);
    if(old?.session)throw Error('This result ID is already used by an open session tab.');
    if(!old)setHidden(false);
    if(old)release(old);
    const shell=document.createElement('div');shell.className='sd-document';
    shell.id='sd-result-'+(++panelSeq);shell.setAttribute('role','tabpanel');
    shell.setAttribute('aria-labelledby',shell.id+'-tab');
    const content=el(shell,'div','','sd-content'),status=el(shell,'div','','sd-docstatus');
    const d={shell,content,status,title,spec:{...spec,zoom:spec.zoom??old?.spec.zoom??{}}};
    shell.onpointerdown=()=>{if(active!==d)select(d);};
    const observer=new MutationObserver(()=>{
      if(d===active)syncSize();
    });
    observer.observe(content,{attributes:true,attributeFilter:['class']});
    d.observer=observer;old?.observer.disconnect();
    docs.set(spec.key,d);
    if(second===old&&old)second=active;
    else if(active!==old&&second)second=active;
    active=d;
    return d;
  }
  // Live views own their component and DOM. They have no report binding and
  // never enter a project, a restore request, a source refresh or a monitor.
  function attachResult({id,title,kind,element,sync,dispose,visible}){
    if(typeof id!=='string'||!id.trim()||typeof title!=='string'||!title.trim()||
      !['plot','table','report','dashboard'].includes(kind)||!(element instanceof HTMLElement))
      throw Error('A result needs an ID, title, display type and element.');
    let key=id,n=1;
    while(docs.has(key)||ctx.graph.items.has(key))key=id+'-'+(++n);
    const d=slot({key},title.trim());
    d.session={kind,sync,dispose,visible};d.showing=false;
    d.status.textContent='Session '+kind+' · Export to keep a copy';
    d.content.append(element);fold(false);render();
    return key;
  }
  function windowList(){
    const folded=host.classList.contains('sd-folded');
    const side=host.dataset.resultSide??(host.classList.contains('sd-detached')?'float':expanded?'fill':'bottom');
    const rect=!hidden&&docs.size&&windowRect(host);
    return [...docs.values()].map(d=>({
      id:d.spec.key,title:d.title,kind:kind(d),session:!!d.session,
      active:d===active,secondary:d===second,visible:!hidden&&!folded&&(d===active||d===second),
      stale:!!d.stale,folded,hidden,side,floating:side==='float',expanded:d.content.classList.contains('tall'),...(rect&&{rect})
    }));
  }
  function setOrder(list){
    // Keep the shared Map identity used by linked monitor windows.
    docs.clear();
    for(const doc of list)docs.set(doc.spec.key,doc);
  }
  // The same operations drive the strip, the tab picker and the agent tool.
  // These IDs address result displays only, never a tool window or editor.
  function windows({action='list',id,otherId,index,title,rect,side}={}){
    if(action==='list')return windowList();
    const d=id==null?active:docs.get(id);
    if(!d)throw Error('Result tab not found. List open tabs and use a current ID.');
    if(rect!==undefined){
      verifyWindowRect(rect);
      if(!['move','float'].includes(action)||index!==undefined)throw Error('Move the window with rect or reorder a tab with index.');
      action='float';
    }
    if(side!==undefined&&(action!=='dock'||!['bottom','left','right','fill'].includes(side)))
      throw Error('Dock results left, right, bottom or fill.');
    if(action==='dock'&&side==='fill')action='expand';
    switch(action){
      case 'activate':
      case 'show':select(d);break;
      case 'restore':
        if(!hidden&&!host.classList.contains('sd-folded'))d.content.classList.remove('tall');
        select(d);break;
      case 'hide':setHidden(true);render();break;
      case 'close':drop(d);break;
      case 'compare':{
        const other=docs.get(otherId);
        if(!other||other===d)throw Error('Choose a different open tab to compare.');
        setHidden(false);active=d;second=other;fold(false);render();
        if(d.cold)load(d);
        if(other.cold)hydrateSecondary(other);
        break;
      }
      case 'single':second=null;select(d);break;
      case 'expand':
      case 'reduce':
        d.content.classList.toggle('tall',action==='expand');
        select(d);break;
      case 'reset':
      case 'float':
      case 'dock':
        beforeExpand=null;
        d.content.classList.remove('tall');
        ctx.panels.float(action==='float'||side==='left'||side==='right',rect,side);
        if(action==='reset')document.documentElement.style.removeProperty('--sd-height');
        select(d);ctx.mark();break;
      case 'minimize':
      case 'fold':setHidden(false);fold(true);render();break;
      case 'move':{
        const list=[...docs.values()];
        if(!Number.isInteger(index)||index<0||index>=list.length)throw Error('Use a zero-based index in the open tab list.');
        const from=list.indexOf(d),changed=!d.session&&list.some((other,i)=>!other.session&&other!==d&&i>=Math.min(from,index)&&i<=Math.max(from,index));
        list.splice(from,1);list.splice(index,0,d);
        setOrder(list);
        render();revealActiveTab();if(changed)ctx.mark();
        break;
      }
      case 'rename':
        if(!d.session)throw Error('Rename the source definition to rename a project result.');
        if(typeof title!=='string'||!title.trim())throw Error('Provide a tab title.');
        d.title=title.trim();render();revealActiveTab();break;
      default:throw Error('Unknown result window action.');
    }
    return windowList();
  }
  function sourceNames(g,id){
    return [...g.walk(id)].map(k=>g.items.get(k)?.name).join(' / ');
  }
  function ready(d,g,text){
    fold(false);
    d.signature=d.run?.inputs??g.signature(d.spec.id,0);
    d.labels=sourceNames(g,d.spec.id);
    const component=g.items.get(d.spec.id);
    const path=component?.name??d.title;
    const captures=[...g.walk(d.spec.id)].map(k=>g.items.get(k)).filter(n=>n?.sampleSource);
    if(captures.length)text+=' · Snapshot input · Re-capture at source for new values';
    const source=d.run.revision;
    d.meta=text+'　·　rev '+source;
    reportState(d,d.meta);
    d.status.title=ctx.project.name+' / '+path+'　·　'+d.labels+'　·　'+d.status.textContent;
    render();
  }
  function capture(g,raw){return captureReport(ctx.project,g,raw)}
  function inspectSource(d,id){
    if(d.stale||!ctx.graph.items.has(id))return ctx.say('The source changed. Refresh this result before inspecting it.',true);
    pick(id);
  }
  function sources(d,top,ids){
    const button=btn(top,'Sources…',()=>{
      if(d.stale)return ctx.say('Refresh this result before inspecting its sources.',true);
      const choices=[];
      for(const id of new Set(typeof ids==='function'?ids():ids)){
        const node=ctx.graph.items.get(id);
        if(node)choices.push({label:node.name+' · '+(node.device?.kind||node.op||node.type||'Report'),value:id});
      }
      if(!choices.length)return ctx.say('This result has no editable project sources.',true);
      findEntry(ctx,'result source',choices,o=>inspectSource(d,o.value));
    });
    button.title='Inspect source definitions and calculations';
    const before=top.querySelector('[data-run-export]');
    if(before)top.insertBefore(button,before);
  }
  function markSources(d,id){
    if(d.spec.snapshot||d.session)return;
    for(const n of d.content.querySelectorAll('[data-source-id]'))
      n.classList.toggle('sd-source-selected',!d.stale&&n.dataset.sourceId===id);
  }
  function highlight(id){
    for(const d of [active,second]){
      if(!d||d.spec.snapshot)continue;
      d.controller?.highlight?.(id);
      markSources(d,id);
    }
  }
  function show(request,raw){
    const g=ctx.graph,item=g.items.get(raw.id);
    const key=request.documentKey??request.key??raw.id;
    const d=slot({id:raw.id,key,stepSeconds:item.op?raw.stepSeconds:undefined,view:request.view??item.view,zoom:request.zoom,
      ...(raw.block&&{block:{offset:raw.block.offset,count:raw.block.count}})},item.name);
    d.raw=raw;
    d.run=capture(g,raw);
    const assign=l=>{
      if(d.layer!==l)d.layer?.dispose();
      d.layer=l;
      if(d===active)activateLayer();
    };
    d.controller=displayResult(d.content,{project:ctx.project,graph:g,result:raw,seek,layer:assign,earth:(...args)=>fields.bind(d,...args),close:()=>drop(d),
      run:d.run,state:()=>d.stale?'stale':d.empty?'unavailable':'current',
      view:d.spec.view,zoomState:d.spec.zoom,onView:v=>changeView(d,v),
      inspect:id=>inspectSource(d,id),
      edit:()=>ctx.manager('reports',{reportId:item.id,focusStyle:true}),
      history:async (index,live=false)=>{
        if(d.stale)throw new Error('Refresh this map before sampling a new location.');
        if(live)return liveField(ctx,item,raw.sites[index]);
        const r=await ctx.compute({mode:'history',index,id:item.id});
        if(d.stale||!docs.has(d.spec.key))return;
        sampledField(ctx,item.name+' · '+r.site.label,r.unit,r.history,d.status.title,item.id);
      }});
    const sourcesBar=d.content.querySelector('[data-export=result]');
    if(sourcesBar)sources(d,sourcesBar,[raw.id,...(raw.series??[]).map(s=>s.id),item.component,raw.selection?.intervalId].filter(Boolean));
    if(raw.kind==='report'){
      const top=d.content.querySelector('[data-export=result]');
      btn(top,'Stream…',()=>run({...d.spec,stream:true})).title='Run in blocks, checkpoint and export the full report';
      if(raw.block){
        const {offset,count,total}=raw.block;
        el(top,'span',total?'Block · '+(offset+1)+'–'+Math.min(offset+count,total)+' of '+total:'No samples');
        const loadBlock=start=>run({...d.spec,block:{offset:start,count}});
        btn(top,'Earlier',()=>loadBlock(Math.max(0,offset-count))).disabled=offset<=0;
        btn(top,'Later',()=>loadBlock(offset+count)).disabled=offset+count>=total;
      }
      const check=btn(top,'Check steps…',async()=>{
        const {openPrecision}=await import('./studio-precision.mjs');
        if(!d.stale&&docs.get(d.spec.key)===d)openPrecision(ctx,ctx.change,{
          id:item.id,stepSeconds:raw.stepSeconds,eventStep:raw.eventStep??raw.stepSeconds});
      });
      check.dataset.resolution='';
      check.title='Compare sampling or event search steps at the displayed cadence';
    }
    const empty=raw.kind==='report'?(!raw.times.length||!raw.series.some(c=>c.values.some(v=>v!=null))):
      raw.kind==='grid'&&!raw.sites.some(v=>Number.isFinite(v.value));
    d.empty=empty;
    const units=raw.kind==='report'?[...new Set(raw.series.map(s=>item.chart?.columns?.[s.id]?.unit??s.unit).filter(Boolean))].join(' · '):raw.unit;
    const events=raw.kind==='report'&&(raw.selection?.intervalId||raw.series.some(s=>s.intervals));
    ready(d,g,(empty?'No valid samples':'Current')+(raw.block?' · Partial sample window':'')+'　·　'+(raw.domainName??item.name)+'　·　'+iso(raw.start)+' – '+iso(raw.end)+' UTC'+
      (raw.stepSeconds?' · Sample '+raw.stepSeconds+' s':'')+(events?' · Search '+(raw.eventStep??raw.stepSeconds)+' s':'')+(units?' · '+units:''));
    const providers=reportSources(g,raw.id);
    if(providers.length)d.status.title+='\n'+providers.map(s=>s.name+' · '+s.provider).join('\n');
    if(second?.cold)hydrateSecondary(second);
    return d;
  }
  async function hydrateSecondary(d){
    const prior=active;
    if(!d?.cold)return;
    const g=ctx.graph;
    if(d.spec.diagram||d.spec.snapshot||d.spec.overlayOf||g.items.get(d.spec.id)?.output){
      await load(d);if(active!==prior&&docs.has(prior.spec.key))select(prior);return;
    }
    d.cold=false;
    reportState(d,'Computing…',true);
    try{
      const r=await ctx.compute({...d.spec,time:ctx.time()});
      if(g!==ctx.graph||d!==second||prior!==active){d.cold=true;return;}
      show(d.spec,r);select(prior);
    }catch(error){reportState(d,'Failed · '+error.message,true);}
  }
  function compare(){
    const w=ctx.windowFor('overlay','Overlay reports');
    const list=Object.fromEntries(ctx.graph.lab.reports.map(n=>[n.id,n.name]));
    if(Object.keys(list).length<2){el(w.body,'p','Create two reports first. Use a saved style to generate a second binding.');return;}
    const a=ctx.select(w.body,'First report','first',list,active?.spec.id);
    const b=ctx.select(w.body,'Second report','second',list,Object.keys(list).find(id=>id!==a.value));
    el(w.body,'p','Use matching X and Y units. Each report keeps its own time selection. Each line stops at the end of its pass.');
    const key='overlay-'+newId().slice(0,12);
    const estimate=el(w.body,'p','','sd-source');
    const refresh=()=>{
      const estimates=[a,b].map(s=>reportEstimate(ctx.project,ctx.graph,{id:s.value}));
      const valid=estimates.every(Boolean)&&a.value!==b.value;
      open.disabled=review.disabled=!valid;
      estimate.textContent=valid?'Both full reports · about '+estimates.map(v=>v.count.toLocaleString()).join(' + ')+
        ' samples · '+(estimates.reduce((sum,v)=>sum+v.bytes,0)/1048576).toFixed(2)+' MiB before plotting. Open sample blocks are excluded.':
        'Choose two different saved reports.';
    };
    const open=btn(w.body,'Overlay',async()=>{
      open.disabled=a.disabled=b.disabled=review.disabled=true;
      try{
        await overlay({id:a.value,key,overlayOf:[a.value,b.value]},()=>w.body.isConnected);
        if(w.body.isConnected)w.close();
      }finally{a.disabled=b.disabled=false;refresh();}
    },'primary');
    const review=btn(w.body,'Show script',()=>reviewCommands(ctx,{version:1,commands:[{action:'configureWorkspace',
      spec:{controls:[{action:'overlay',key,reports:[a.value,b.value]}]}}]},'Overlay reports',
      'Open both saved reports in a comparison. Check validates the bindings. Studio computes the samples when the comparison opens.'));
    a.onchange=b.onchange=refresh;refresh();
  }
  async function overlay(spec,alive=()=>true){
    const g=ctx.graph;
    const inputs=[];
    for(const id of spec.overlayOf){
      const definition=g.items.get(id);
      if(!definition?.channels)throw new Error('One report has been removed.');
      const prior=[...docs.values()].find(d=>d.raw&&!d.raw.block&&!d.stale&&!d.spec.snapshot&&d.spec.id===id);
      const raw=prior?.raw??await ctx.compute({id});
      if(!alive())return;
      if(ctx.graph!==g)throw Error('The scenario changed. Open the comparison again.');
      inputs.push({definition,raw});
    }
    const data=overlayResults(inputs);
    const title=inputs.map(d=>d.definition.name).join(' / ');
    const d=slot(spec,title);
    const provenance=inputs.map(o=>{
      const {capturedUTC,...source}=capture(g,o.raw);
      return source;
    });
    d.run=captureRun(ctx.project,g,spec.id,{kind:'overlay',sources:provenance});
    const top=el(d.content,'div','','st-row st-plot-head');
    el(top,'strong',title);
    top.dataset.export='overlay';
    sources(d,top,inputs.flatMap(o=>[o.definition.id,...o.raw.series.map(s=>s.id)]));
    const table=()=>{
      const series=d.controller.visibleSeries??data.series;
      const header=['Time UTC','Source','Pass',...series.map(s=>s.name+' '+s.unit)];
      const sources=new Set(series.map(s=>s.sourceIndex));
      const indices=(d.controller.order??data.times.map((_,i)=>i)).filter(i=>sources.has(data.origins[i].k));
      const rows=[header,...indices.map(i=>[new Date(data.times[i]).toISOString(),inputs[data.origins[i].k].definition.name,data.origins[i].pass+1,...series.map(s=>s.values[i])])];
      return {rows,units:['','','',...series.map(s=>s.unit)]};
    };
    btn(top,'Export…',()=>{
      const dataset=table(),{rows}=dataset;
      const period=rows.length>1?rows[1][0]+' – '+rows.at(-1)[0]:'No samples in this range';
      return exportView({title,filename:'overlay',...dataset,visual:figureImage(d.content,title,period),
        metadata:runExport(d.run,d.stale?'stale':'current',{period})});
    }).dataset.runExport='';
    btn(top,'CSV',()=>download(csvTable(table().rows),'overlay-'+d.run.revision+'.csv','text/csv')).dataset.runCsv='';
    btn(top,'Expand',()=>d.content.classList.toggle('tall'));
    btn(top,'×',()=>drop(d)).setAttribute('aria-label','Close results');
    d.controller=mountAnalysisChart(el(d.content,'div','','st-plot-body'),data,{x:'@x',overlay:true},seek,d.spec.zoom);
    d.overlaySignatures=spec.overlayOf.map(id=>g.signature(id,0));
    d.overlayLabels=spec.overlayOf.map(id=>sourceNames(g,id));
    const counts=inputs.map(o=>o.raw.times.length.toLocaleString()).join(' + ')+' samples';
    ready(d,g,'Current · '+counts+' · '+title+' · '+iso(data.start)+' – '+iso(data.end)+' UTC · '+[...new Set(data.series.map(s=>s.unit).filter(Boolean))].join(' · '));
    ctx.say('Compared '+counts+' · '+title);
  }
  function freeze(){
    const d=active;
    if(!d?.raw||d.raw.kind!=='report'||d.stale||d.spec.snapshot)
      throw new Error('Open a current report before freezing its samples.');
    const snapshot=reportEvidence(ctx.project,ctx.graph,d.raw,{name:d.title,run:d.run,view:d.controller.view});
    frozen.push(snapshot);ctx.mark();openFrozen(snapshot.id);
  }
  function openFrozen(id,spec=docs.get(id)?.spec){
    const snap=frozen.find(r=>r.id===id);if(!snap)return;
    const raw=snap.raw,d=slot({key:id,id:snap.source,snapshot:id,view:spec?.view??snap.chartView,zoom:spec?.zoom},'❄ '+snap.name);
    const graph={items:new Map([[snap.source,snap.definition]]),objects:new Map()};
    d.run=savedRun(snap);
    d.raw=raw;
    d.controller=displayResult(d.content,{project:ctx.project,graph,result:raw,seek:t=>{
      if(t<ctx.project.start||t>ctx.project.end)return ctx.say('Frozen sample is outside the current scenario.',true);
      seek(t);
    },run:d.run,view:d.spec.view,onView:v=>changeView(d,v),layer:()=>{},frozen:true,zoomState:d.spec.zoom,close:()=>drop(d)});
    const older=snap.provenance?.analysis!==SCENARIO_PROVENANCE.analysis;
    reportState(d,'Frozen · '+(older?'Earlier model · Re-run the source for current results · ':'')+
      iso(snap.created)+' UTC　·　'+iso(raw.start)+' – '+iso(raw.end)+' UTC　·　rev '+snap.revision);
    d.status.title=d.status.textContent+'\n'+(snap.provenance?.solarModel??snap.provenance?.analysis??'Calculation model unrecorded');
    d.status.classList.toggle('sd-warning',older);
    render();
  }
  function snapshots(){
    const w=ctx.windowFor('snapshots','Frozen results');
    if(!frozen.length)el(w.body,'p','Use Window → Freeze report to keep an immutable copy of a computed report and its inputs.');
    for(const row of frozen){
      el(w.body,'strong',row.name);
      el(w.body,'p',iso(row.created)+' UTC · '+row.raw.times.length+' samples · '+row.frame+
        '\nEpoch '+iso(row.epoch)+' UTC · ref. '+row.revision+
        '\nSample '+row.raw.stepSeconds+' s · event search '+row.searchSeconds+' s · boundary bracket '+row.boundaryMs+' ms'+
        (row.provenance?.sources?'\n'+row.provenance.propagator:'')+
        '\n'+(row.provenance?.solarModel??row.provenance?.analysis??'Calculation model unrecorded'));
      const bar=el(w.body,'div','','sd-actions');
      btn(bar,'Open',()=>{openFrozen(row.id);w.close();});
      btn(bar,'Export inputs and samples',()=>download(JSON.stringify(row),row.id+'.json','application/json'));
      btn(bar,'Remove…',()=>{
        if(!confirm('Remove frozen samples for '+row.name+'?'))return;
        if(docs.has(row.id))drop(docs.get(row.id));
        frozen=frozen.filter(r=>r.id!==row.id);snapshots();ctx.mark();
      });
    }
  }
  function coverage(output,definition,result){
    const id='output:'+output.id,d=slot({id,key:id},output.name);
    d.run=captureRun(ctx.project,ctx.graph,id,{kind:'coverage',start:result.start,end:result.end});
    d.controller=coveragePanel(d.content,{output,definition,result,close:()=>drop(d),seek,el,btn,
      run:d.run,state:()=>d.stale?'stale':'current',
      publish:(...args)=>sampledField(ctx,...args,id,'hold'),
      earth:(...args)=>fields.bind(d,...args),stageLayer:(key,data)=>fields.stage(d,key,data)});
    const owner='coverage:'+definition.id;
    sources(d,d.content.querySelector('[data-export=coverage]'),()=>[
      owner,...definition.figures.filter(f=>!output.figureId||output.figureId===f.id).map(f=>'figure:'+definition.id+':'+f.id),
      ...ctx.graph.inputs.get(owner)??[],id
    ]);
    if(definition.settings.grid){
      const check=btn(d.content.querySelector('[data-export=coverage]'),'Check resolution…',async()=>{
        const {openPrecision}=await import('./studio-precision.mjs');
        if(!d.stale&&docs.get(d.spec.key)===d)openPrecision(ctx,ctx.change,{id:'coverage:'+definition.id});
      });
      check.dataset.resolution='';
    }
    const unit=output.kind==='curve'?'%':definition.figures.filter(f=>!output.figureId||f.id===output.figureId).map(f=>f.unit).join(', ');
    ready(d,ctx.graph,'Current　·　'+definition.name+'　·　'+iso(result.start)+' – '+iso(result.end)+' UTC · '+unit);
  }
  function diagram(id){
    const d=slot({id,key:'diagram',diagram:true},'Dependencies');
    d.controller=displayGraph(d.content,ctx.graph,id,pick,()=>drop(d));
    reportState(d,'Scenario dependencies　·　Inputs → consumers');render();
  }
  function sync(t){
    for(const d of docs.values()){
      if(d.session){if(d.showing)d.session.sync?.(t);continue;}
      if((!hidden&&(d===active||d===second)||fields.visible(d))&&!d.stale)d.controller?.sync?.(t);
    }
    monitors.sync(t);
  }
  function clear({keepSession=false}={}){
    if(!keepSession){setHidden(false);beforeExpand=null;}
    resume=keepSession?{
      order:[...docs.values()].flatMap((d,index)=>d.session?[{d,index}]:[]),
      ...(active?.session||second?.session?{active:active.spec.key,second:second?.spec.key}:{}),
      folded:host.classList.contains('sd-folded')
    }:null;
    monitors.clear();
    for(const d of docs.values()){
      if(keepSession&&d.session)continue;
      docs.delete(d.spec.key);release(d);
    }
    active=docs.get(resume?.active);second=docs.get(resume?.second);
    if(!active){active=second;second=null;}
    fold(!!resume?.folded);frozen=[];render();
    document.documentElement.style.removeProperty('--sd-height');
  }
  function changed(g){
    for(const d of docs.values()){
      if(d.session)continue;
      if(d.spec.diagram){
        d.controller?.dispose?.();d.content.replaceChildren();
        d.controller=displayGraph(d.content,g,ctx.selected,pick,()=>drop(d));continue;
      }
      if(d.cold||d.spec.snapshot)continue;
      const id=d.spec.id;
      if(d.spec.overlayOf&&d.spec.overlayOf.some((k,i)=>!g.items.has(k)||g.signature(k,0)!==d.overlaySignatures[i]||sourceNames(g,k)!==d.overlayLabels[i])){
        reportState(d,'Out of date · An overlaid report changed',true);continue;
      }
      if(!g.items.has(id))reportState(d,'Source removed　·　Previous result',true);
      else if(d.signature!==g.signature(id,0)||d.labels!==sourceNames(g,id))
        reportState(d,'Out of date　·　Refresh to use updated inputs　·　'+(d.meta??'').replace(/^Current.·./,''),true);
      else if(d.stale&&d.meta&&/^(Out of date|Source removed)/.test(d.status.textContent))reportState(d,d.meta);
    }
    render();
  }
  function save(){
    const open=[...docs.values()].filter(d=>!d.session).map(d=>d.spec);
    const primary=active?.session?second:active;
    return {frozen,open,active:primary&&!primary.session?primary.spec.key:open.at(-1)?.key,
      second:second!==primary&&!second?.session?second?.spec.key:undefined,
      height:parseInt(document.documentElement.style.getPropertyValue('--sd-height'))||null};
  }
  function restore(state){
    const prior=resume;resume=null;
    if(!state)return;
    frozen=state.frozen??[];
    if(state.height)document.documentElement.style.setProperty('--sd-height',state.height+'px');
    for(const spec of state.open??[]){
      const item=ctx.graph.items.get(spec.id);
      if(!item&&!spec.diagram&&!spec.snapshot)continue;
      const d=slot(structuredClone(spec),spec.diagram?'Dependencies':spec.snapshot?'❄ '+frozen.find(r=>r.id===spec.snapshot)?.name:item.name);d.cold=true;
      if(spec.key.startsWith('copy-'))seq=Math.max(seq,+spec.key.slice(5)||0);
      reportState(d,'Select to compute',true);
    }
    if(prior?.order.length){
      const list=[...docs.values()].filter(d=>!d.session);
      for(const {d,index} of prior.order)if(docs.get(d.spec.key)===d)list.splice(index,0,d);
      setOrder(list);
    }
    active=docs.get(prior?.active)??docs.get(prior?.second)??docs.get(state.active)??active??docs.values().next().value;
    second=docs.get(prior?.active?prior.second:state.second);
    if(active===second)second=null;
    render();
    if(active?.session){
      if(second?.cold)hydrateSecondary(second);
    }else if(active){
      const needsSecond=active.spec.diagram||active.spec.snapshot||active.spec.overlayOf||ctx.graph.items.get(active.spec.id)?.output;
      Promise.resolve(load(active)).then(()=>{if(needsSecond&&second?.cold)hydrateSecondary(second);});
    }
  }
  function next(){
    const list=[...docs.values()];
    if(list.length)select(list[(list.indexOf(active)+1)%list.length]);
  }
  function revealViewer(){
    if(!active||!host.classList.contains('tall')||host.classList.contains('sd-detached'))return;
    active.content.classList.remove('tall');
    fold(true);render();
  }
  return {show,diagram,coverage,sync,clear,changed,restore,save,next,render,freeze,snapshots,compare,windows,attachResult,
    revealViewer,
    untile(){setHidden(false);beforeExpand=null;second=null;fold(false);active?.content.classList.remove('tall');render();},
    get request(){return active&&!active.session&&!active.spec.overlayOf&&!active.spec.diagram&&!active.spec.snapshot?active.spec:null;},
    get hasOpen(){return !!active;},get needsRefresh(){return active?.stale;},
    get canFreeze(){return active?.raw?.kind==='report'&&!active.stale&&!active.spec.snapshot;},
    state(id){const d=docs.get(id);return d?.status.textContent.split(/[·　]/)[0].trim().replace(/…$/,'');},
    interrupted(key){const d=docs.get(key);if(d?.status.textContent.startsWith('Computing'))reportState(d,'Stopped · Refresh to compute',true);},
    failed(key,msg){
      const item=ctx.graph.items.get(key);
      const d=docs.get(key)??(item&&slot({id:key,key},item.name));
      if(d){
        reportState(d,'Failed　·　'+msg,true);
        if(!d.content.children.length){
          el(d.content,'p',msg);
          btn(d.content,'Review source properties…',()=>ctx.properties(d.spec.id));
        }
        render();
      }
    },
    close:()=>drop(active),highlight};
}

// Display state travels with the document's existing view settings. GPU
// resources and transient report results never enter the project file.
const palettes={
  Lagoon:['#192c54','#236485','#1ca8ae','#82e5b2','#fff2a1'],
  Viridis:['#440154','#3b528b','#21918c','#5ec962','#fde725'],
  Ember:['#241145','#782782','#d5486f','#fc8961','#ffedab'],
  Diverging:['#2459bc','#67c6f3','#faf3db','#f59856','#b82644'],
  Ice:['#10274f','#225895','#368cce','#77cdfa','#e1fcff']
};
function fieldDesk(ctx,fold){
  const {el,btn,root,mark}=ctx,entries=new Map();
  const box=el(root,'div','','ef-desk'),keys=el(box,'div','','ef-keys'),panel=el(box,'div','','ef-panel');
  let chosen,capture,stamp=true;
  box.hidden=true;
  const visible=e=>e.s.enabled&&!e.doc.stale;
  function limits(e){
    let {low,high}=e.data.scale;
    if(!(high>low)){const d=Math.max(.5,Math.abs(low)*.01);low-=d;high+=d;}
    return e.s.fixed?[e.s.min,e.s.max]:[low,high];
  }
  function colors(e){
    const {palette,reverse}=e.s;
    const ramp=palette==='Custom'?e.s.stops:palettes[palette]??e.data.scale.colors;
    return reverse?[...ramp].reverse():ramp;
  }
  function rebuild(e){
    e.gpu?.dispose();e.gpu=null;
    if(!visible(e))return;
    const {samples,read,step,points}=e.data;
    e.gpu=earthField(samples,read,step,points||e.s.mode==='points');
  }
  function ramp(e){
    const [a,b]=limits(e),c=colors(e),k=e.s.bands;
    const label=v=>e.data.scale.binary?e.data.scale.label(v):String(+v.toPrecision(6));
    if(!k)return {a:label(a),b:label(b),c};
    const stops=[];
    for(let j=0;j<k;j++){
      const p=j*4/(k-1),i=Math.min(3,Math.floor(p));
      const rgb=[1,3,5].map(q=>Math.round(parseInt(c[i].slice(q,q+2),16)*(1-p+i)+parseInt(c[i+1].slice(q,q+2),16)*(p-i)));
      const color='rgb('+rgb.join(',')+')';
      stops.push(color+' '+j/k*100+'%',color+' '+(j+1)/k*100+'%');
    }
    return {a:label(a),b:label(b),c:stops};
  }
  function title(e){return e.data.title+(e.data.unit&&!e.data.scale.binary?' · '+e.data.unit:'');}
  function key(e){
    if(!e.key)return;
    const {a,b,c}=ramp(e);
    e.bar.style.background='linear-gradient(90deg,'+c.join(',')+')';
    e.first.textContent=a;e.last.textContent=b;
    e.key.hidden=!visible(e)||!e.s.legend;
    e.toggle.setAttribute('aria-pressed',String(e.s.enabled));
    e.toggle.disabled=e.doc.stale;
    e.toggle.title=e.doc.stale?'Refresh this result first':'Show or hide this result on 2D and 3D Earth';
  }
  function refresh(){
    keys.replaceChildren();panel.replaceChildren();
    if(chosen&&!entries.has(chosen.doc))chosen=null;
    const list=[...entries.values()].filter(e=>e.added);
    box.hidden=!list.length;panel.hidden=!chosen;
    if(!list.length)return;
    const menu=btn(keys,'Layers  ·  '+list.filter(visible).length,()=>{chosen=chosen?null:list.at(-1);refresh();},'ef-menu');
    menu.setAttribute('aria-expanded',String(!!chosen));
    for(const e of list){
      e.key=btn(keys,'',()=>{chosen=e;refresh();},'ef-key');
      e.key.title=title(e)+' · Edit layer';
      el(e.key,'strong',title(e));
      e.bar=el(e.key,'i');
      const ends=el(e.key,'span');e.first=el(ends,'small');e.last=el(ends,'small');
      key(e);
    }
    if(!chosen)return;
    const top=el(panel,'div','','ef-line');
    el(top,'strong','Earth layers');
    btn(top,'Done',()=>{chosen=null;refresh();});
    const row=el(panel,'div','','ef-list');
    for(const e of list.slice().reverse()){
      const r=el(row,'div','','ef-line');
      const on=el(r,'input');on.type='checkbox';on.checked=e.s.enabled;on.disabled=!!e.doc.stale;
      on.setAttribute('aria-label','Show '+title(e));
      on.onchange=()=>enable(e,on.checked);
      const b=btn(r,title(e)+(e.doc.stale?' · Refresh needed':''),()=>{chosen=e;refresh();});
      b.title=b.textContent;b.setAttribute('aria-pressed',String(e===chosen));
      const up=btn(r,'↑',()=>{entries.delete(e.doc);entries.set(e.doc,e);refresh();});
      up.title='Bring to front';up.disabled=e===list.at(-1);
    }
    const e=chosen,{s,data}=e;
    const edit=el(panel,'div','','ef-edit');
    const change=(redraw=false)=>{if(redraw)rebuild(e);key(e);mark();};
    function control(label,tag='input',full=false){
      const field=el(edit,'label',label,full?'ef-wide':'');
      const input=el(field,tag);input.setAttribute('aria-label',label);return input;
    }
    function select(label,prop,options,callback){
      const field=control(label,'select');
      for(const [v,name] of Object.entries(options))field.add(new Option(name,v));
      field.value=String(s[prop]);
      field.onchange=()=>{s[prop]=prop==='bands'?+field.value:field.value;callback?.();change(prop==='mode');refresh();};
    }
    function check(label,prop){
      const field=control(label);field.type='checkbox';field.checked=s[prop];
      field.onchange=()=>{s[prop]=field.checked;change();refresh();};
    }
    function slider(label,prop,min,max,suffix){
      const field=control(label,'input',true);field.type='range';field.min=min;field.max=max;field.value=s[prop];
      const out=el(field.parentElement,'output',s[prop]+suffix);
      field.oninput=()=>{s[prop]=+field.value;out.textContent=s[prop]+suffix;change();};
    }
    slider('Opacity','opacity',0,100,'%');
    const categorical=data.scale.binary;
    select('Fill','mode',data.points?{points:'Markers'}:{cells:'Exact cells',...(!categorical&&{smooth:'Bilinear'}),points:'Markers'});
    select('Palette','palette',Object.fromEntries(['Source',...Object.keys(palettes),'Custom'].map(k=>[k,k])),()=>{
      if(s.palette==='Custom')s.stops??=[...data.scale.colors];
    });
    if(s.palette==='Custom'){
      const strip=el(edit,'div','','ef-stops ef-wide');
      s.stops.forEach((v,i)=>{
        const input=el(strip,'input');input.type='color';input.value=v;input.setAttribute('aria-label','Color stop '+(i+1));
        input.oninput=()=>{s.stops[i]=input.value;change();};
      });
    }
    if(!categorical){
      select('Color bands','bands',{0:'Continuous',3:'3 bands',5:'5 bands',7:'7 bands',10:'10 bands',12:'12 bands'});
      check('Reverse','reverse');
      const fields=['Minimum','Maximum'].map((name,i)=>{
        const f=control(name);f.type='number';f.step='any';f.value=limits(e)[i];return f;
      });
      const note=el(edit,'small','','ef-wide');
      function validate(){
        const [min,max]=fields.map(f=>f.valueAsNumber);
        if(!(Number.isFinite(max-min)&&max>min)){note.textContent='Maximum must exceed minimum.';return;}
        Object.assign(s,{min,max,fixed:true});note.textContent='Fixed limits';change();
      }
      for(const f of fields)f.onchange=validate;
      note.textContent=s.fixed?'Fixed limits':'Following source limits';
      btn(edit,'Reset limits',()=>{s.fixed=false;change();refresh();});
      check('Hide outside','clip');
    }
    if(data.points||s.mode==='points'||e.gpu&&!e.gpu.grid)slider('Point size','size',2,22,' px');
    else check('Cell edges','edges');
    check('Show legend','legend');
    if(data.scale.binary||e.gpu&&!e.gpu.grid&&s.mode!=='points'||s.mode==='smooth'){
      el(edit,'small',data.scale.binary?'Classified values · '+(data.description||'No interpolation'):
        !e.gpu?.grid?'Unaligned samples use markers.':'Display smoothing only · missing cells stay clear.','ef-wide');
    }
    const footer=el(panel,'div','','ef-line');
    btn(footer,'Fit layer',()=>{
      const bounds=regionBounds(data.points?{targets:data.samples}:{cells:data.samples});
      ctx.flight().fitEarthLayer(bounds);chosen=null;refresh();mark();
    }).disabled=e.doc.stale;
    btn(footer,'Expand',()=>{fold(true);chosen=null;refresh();mark();}).title='Fold the result and enlarge the Earth view';
    const save=btn(footer,'Export PNG',()=>{capture={stamp};},'primary');
    save.disabled=!list.some(visible)||!!ctx.flight()?.riding;
    save.title='Save the visible Earth and analysis layers without Studio controls';
    const label=el(panel,'label','Include title, UTC and color keys','ef-caption');
    const stampBox=el(label,'input');stampBox.type='checkbox';stampBox.checked=stamp;
    stampBox.onchange=()=>{stamp=stampBox.checked;};
  }
  function enable(e,on){
    if(e.external&&e.external.checked!==on){e.external.checked=on;e.external.dispatchEvent(new Event('change'));return;}
    if(on&&e.doc.content?.classList.contains('tall'))e.doc.content.querySelector('.st-plot-head button[data-earth-reduce]')?.click();
    e.s.enabled=on;e.added=true;rebuild(e);mark();refresh();
  }
  function bind(doc,host,data,enabled=false,external){
    const pref=doc.spec.zoom;
    const defaults={opacity:72,mode:data.points?'points':'cells',size:7,bands:data.scale.binary?2:0,
      palette:'Source',edges:false,reverse:false,legend:true,clip:false,enabled};
    const s=pref.earth={...defaults,...pref.earth};
    if(!['cells','smooth','points'].includes(s.mode))s.mode=defaults.mode;
    if(![0,2,3,5,7,10,12].includes(s.bands))s.bands=0;
    if(!(Number.isFinite(s.min)&&Number.isFinite(s.max)&&s.min<s.max))s.fixed=false;
    if(!(s.opacity>=0&&s.opacity<=100))s.opacity=72;
    if(!(s.size>=2&&s.size<=22))s.size=7;
    if(!Object.hasOwn(palettes,s.palette)&&!(s.palette==='Custom'&&Array.isArray(s.stops)&&s.stops.length===5&&s.stops.every(v=>/^#[a-f0-9]{6}$/i.test(v)))){s.palette='Source';delete s.stops;}
    if(data.points)s.mode='points';
    if(data.scale.binary){s.fixed=false;s.bands=2;if(s.mode==='smooth')s.mode='cells';}
    const e={doc,data,s,external,added:s.enabled};
    const toggle=e.toggle=external??btn(host,'2D / 3D layer',()=>enable(e,!s.enabled));
    toggle.setAttribute('aria-pressed',String(s.enabled));
    toggle.title='Show this result on your Earth view';
    btn(host,'Style…',()=>{chosen=e;enable(e,true);},'ef-style').title='Adjust Earth layer and export the current view';
    entries.set(doc,e);
    if(entries.size===1)ctx.fieldLayer(painter);
    rebuild(e);refresh();
    return {get enabled(){return visible(e);},setVisible(on){enable(e,on);},update(next,layout,reset=false){
      if(reset){
        s.fixed=false;s.bands=next.scale.binary?2:0;
        if(next.scale.binary&&s.mode==='smooth')s.mode='cells';
      }
      const prev=limits(e);e.data=next;
      if(layout){rebuild(e);if(chosen===e||reset)refresh();}
      else if(visible(e))e.gpu?.update(next.read);
      if(layout||prev.some((v,i)=>v!==limits(e)[i]))key(e);
    }};
  }
  function exportFrame(canvas,map,time,list,stamp){
    const out=document.createElement('canvas'),w=canvas.width,h=canvas.height;
    const u=Math.max(1,Math.min(2,w/1100)),pad=20*u;
    out.width=w;out.height=h+(stamp?Math.ceil((62+52*list.length)*u):0);
    const c=out.getContext('2d');c.fillStyle='#071421';c.fillRect(0,0,w,out.height);
    c.drawImage(canvas,0,0);
    if(stamp){
      c.textBaseline='middle';c.fillStyle='#ffdda1';c.font='bold '+15*u+'px sans-serif';
      c.fillText(ctx.project.name+'   /   '+(map?'2D Earth':'3D Earth'),pad,h+pad,w-2*pad);
      c.font=12*u+'px monospace';c.fillStyle='#b6cde0';
      c.fillText(new Date(time).toISOString()+'   UTC',pad,h+pad*2,w-2*pad);
      list.forEach((e,i)=>{
        const {a,b,c:stops}=ramp(e),bands=e.s.bands;
        const y=h+(85+52*i)*u,left=w*.56,right=w-pad;
        c.fillStyle='#e0edf8';c.font=14*u+'px sans-serif';
        c.fillText(title(e)+'  ·  '+(e.gpu.grid?e.s.mode:'markers'),pad,y-7*u,left-2*pad);
        c.fillStyle='#a3b9cd';c.font=11*u+'px monospace';
        c.fillText(e.data.time?.()??'',pad,y+10*u,left-2*pad);
        const gradient=c.createLinearGradient(left,0,right,0);
        stops.forEach((v,j)=>gradient.addColorStop(bands?Math.floor((j+1)/2)/bands:j/4,v.split(' ')[0]));
        c.fillStyle=gradient;c.fillRect(left,y-11*u,right-left,9*u);
        c.fillStyle='#cbdfea';c.fillText(a,left,y+9*u,(right-left)/2);
        c.textAlign='right';c.fillText(b,right,y+9*u,(right-left)/2);c.textAlign='left';
      });
    }
    // The 2D cartography canvas is painted synchronously after the Earth pass.
    queueMicrotask(()=>{
      if(map)for(const id of ['world-map-lines','world-map']){
        const ink=document.getElementById(id);
        if(ink&&!ink.hidden&&ink.width&&ink.height)c.drawImage(ink,0,0,w,h);
      }
      creditLandImage(out,canvas,h);
      out.toBlob(blob=>{
      if(!blob)return ctx.say('Could not encode the map.',true);
      const link=document.createElement('a');link.href=URL.createObjectURL(blob);
      link.download='Earth-'+(map?'2D':'3D')+'-'+new Date(time).toISOString().replaceAll(':','-')+'.png';
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      });
    });
  }
  const painter={group:new THREE.Group(),update(){},drawFields(renderer,camera,map,time,main){
    const was=renderer.autoClear;
    try{
      renderer.autoClear=false;
      for(const e of entries.values())if(e.gpu&&visible(e))e.gpu.draw(renderer,camera,map,e.s,colors(e),...limits(e));
      if(main&&capture){
        const {stamp}=capture;capture=null;
        try{exportFrame(renderer.domElement,map,time,[...entries.values()].filter(visible),stamp);}
        catch(err){ctx.say(err.message,true);}
      }
    }finally{renderer.autoClear=was;}
  }};
  function remove(doc){
    for(const child of doc.stageFields?.values()??[])remove(child);
    doc.stageFields?.clear();
    const e=entries.get(doc);if(!e)return;
    e.gpu?.dispose();entries.delete(doc);
    if(!entries.size){capture=null;ctx.fieldLayer(null);}
    refresh();
  }
  function stage(parent,key,data){
    const stages=parent.stageFields??=new Map();
    if(!stages.has(key)){
      const doc={spec:{zoom:{}},content:parent.content,get stale(){return parent.stale;}};
      stages.set(key,doc);
      bind(doc,document.createElement('div'),data);
    }
    chosen=entries.get(stages.get(key));enable(chosen,true);
  }
  return {bind,remove,stage,visible(doc){const e=entries.get(doc);return e&&visible(e);},
    status(doc){for(const child of [doc,...(doc.stageFields?.values()??[])]){const e=entries.get(child);if(e){rebuild(e);refresh();}}}};
}
