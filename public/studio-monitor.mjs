import {displayResult} from './studio-plot.mjs';

// A child is a same-origin blank document, not another running app. Its
// canvas or report retains the opener's callbacks, data and clock. This works
// on HTTP LANs without desktop placement permissions, ports or global channels.
function openSurface(ctx,title,kind,closing){
  let popup;
  try{
    popup=window.open('','_blank','popup,width=1080,height=720,resizable=yes,scrollbars=yes');
    if(!popup||popup.closed)return null;
    const {el,btn}=ctx,d=popup.document;
    popup.opener=null;
    d.documentElement.lang=document.documentElement.lang||'en';
    d.title=title+' · Nebula Space Systems';
    // Apply the opener's already-loaded presentation rules before measuring
    // the first frame. about:blank has no useful URL for relative font paths.
    const base=d.createElement('base');base.href=location.href;d.head.append(base);
    for(const font of document.fonts)if(font.status==='loaded')d.fonts.add(font);
    for(const sheet of ['style','workspace','studio','studio-desk','studio-monitor']){
      const url=new URL('/'+sheet+'.css',location.href).href;
      const loaded=[...document.styleSheets].find(s=>s.href===url);
      if(loaded?.cssRules.length){
        const style=d.createElement('style');
        style.textContent=[...loaded.cssRules].filter(r=>r.type!==CSSRule.FONT_FACE_RULE).map(r=>r.cssText).join('\n');
        d.head.append(style);
      }else{
        const link=d.createElement('link');
        link.rel='stylesheet';link.href=url;d.head.append(link);
      }
    }
    const root=el(d.body,'div','','sm-monitor');root.id='studio';
    const bar=el(root,'div','','sm-bar');
    el(bar,'strong',kind);
    const label=el(bar,'span',ctx.project.name,'sm-name');label.title=ctx.project.name;
    const clock=el(bar,'time');
    const focus=btn(bar,'Studio',()=>window.focus());
    focus.title='Bring the main Studio window forward';
    const warning=el(root,'div','','sm-warning');
    warning.setAttribute('role','status');warning.hidden=true;
    const host=el(root,'div','','sm-screen');
    const returnToStudio=()=>closing(false);
    popup.addEventListener('pagehide',returnToStudio,{once:true});
    return {popup,d,root,bar,clock,host,label,warning,title,kind,
      dispose(){
        try{
          popup.removeEventListener('pagehide',returnToStudio);
          if(!popup.closed&&popup.document===d)popup.close();
        }catch{/* The user navigated away. Do not close a different origin. */}
      }};
  }catch{
    try{popup?.close();}catch{/* Popup policy denied access. */}
    return null;
  }
}

export function monitorWindows(ctx,{docs,active,select,load,snapshot}){
  const {btn,el}=ctx,windows=new Set(),reports=new Set();
  let panel;
  function feedback(text){
    if(panel?.shell.isConnected)panel.notice.textContent=text;
    ctx.say(text);
  }
  function blocked(){
    feedback('Your browser blocked a separate window. The view is open in Studio. Allow pop-ups for this site and try again.');
  }
  function create(title,kind){
    let surface;
    const close=(closeWindow=true)=>{
      if(!windows.delete(surface))return;
      reports.delete(surface);
      try{surface.release?.();}
      finally{if(closeWindow)surface.dispose();list();}
    };
    surface=openSurface(ctx,title,kind,close);
    if(!surface)return null;
    windows.add(surface);surface.close=close;
    surface.focus=()=>{if(surface.popup.closed)close(false);else surface.popup.focus();};
    syncOne(surface,ctx.time());return surface;
  }
  function syncOne(s,t){
    if(s.popup.closed){s.close(false);return;}
    // The pane publishes the epoch it actually drew. Reusing Studio's
    // clock here would make a paused or time-shifted view appear live.
    if(s.pane){
      if(s.pane.renderedTime==null)return;
      t=s.pane.renderedTime;
    }
    const key=s.pane?Math.trunc(t):Math.floor(t/1000);
    if(s.second!==key&&Number.isFinite(t)){
      s.second=key;
      const iso=new Date(t).toISOString();
      const label=iso.slice(0,10)+' '+iso.slice(11,19)+' UTC';
      if(s.clock.textContent!==label)s.clock.textContent=label;
      s.clock.dateTime=iso;
    }
    if(!s.stale&&s.controller&&s.synced!==t){
      s.synced=t;s.controller.sync?.(t);
    }
  }
  function pauseNotice(s){
    s.warning.hidden=!document.hidden;
    s.warning.textContent=document.hidden?'Main Studio tab is hidden. Restore it to resume rendering and clock updates.':'';
  }
  document.addEventListener('visibilitychange',()=>{for(const s of windows)pauseNotice(s);});
  // On navigation the opener no longer owns a live rendering context.
  window.addEventListener('pagehide',clear);
  function clear(){
    panel=null;
    for(const s of [...windows])s.close();
  }
  function openScene(p){
    if(p.screen){p.screen.focus();return true;}
    const s=create(p.view.name,p.view.camera.view==='sky'?'Local sky':p.view.camera.view==='map'?'2D map':'3D globe');
    if(!s){blocked();return false;}
    s.pane=p;
    s.clock.title='Time shown in this comparison';
    s.clock.textContent='Waiting for frame';s.second=null;
    s.frame=()=>syncOne(s,p.renderedTime);
    s.rename=name=>{
      s.title=name;s.d.title=name+' · Nebula Space Systems';list();
    };
    s.release=()=>ctx.monitorScenes.attach(p,null);
    try{
      ctx.monitorScenes.attach(p,s);
      btn(s.bar,'Dock',()=>s.close());
      pauseNotice(s);list();return true;
    }catch(e){s.close();throw e;}
  }
  function refresh(s){
    const d=docs.get(s.key);
    if(s.adopt){
      if(!d){s.close();return;}
      if(d!==s.source){
        s.source=d;
        s.shell.replaceChildren(d.content);
        const dock=el(d.shell,'div','','sd-content');
        d.shell.insertBefore(dock,d.status);s.dock=dock;
        btn(dock,'Focus separate window',s.focus);
        btn(dock,'Dock here',()=>s.close());
        s.controller=d.controller;s.synced=undefined;
      }
      s.stale=d.stale;s.status.textContent=d.status.textContent;
      s.status.classList.toggle('sd-warning',!!d.stale);
      s.refresh.disabled=d.status.textContent.startsWith('Computing');
      syncOne(s,ctx.time());
      return;
    }
    if(!d||d.raw?.kind!=='report'){s.close();return;}
    s.stale=d.stale;
    s.status.textContent=d.status.textContent;
    s.status.title=d.status.title||d.status.textContent;
    s.status.classList.toggle('sd-warning',!!s.stale||d.status.classList.contains('sd-warning'));
    s.refresh.disabled=!!d.spec.snapshot||d.status.textContent.startsWith('Computing');
    if(s.stale){
      s.content.inert=true;return;
    }
    s.content.inert=false;
    if(d.raw!==s.raw){
      s.controller?.dispose();
      s.raw=d.raw;
      const frozen=d.spec.snapshot&&snapshot(d.spec.snapshot);
      const graph=frozen?{items:new Map([[frozen.source,frozen.definition]]),objects:new Map()}:ctx.graph;
      s.title=d.title;s.d.title=d.title+' · Nebula Space Systems';
      const seek=t=>{
        if(t<ctx.project.start||t>ctx.project.end)return feedback('This sample falls outside the current scenario.');
        ctx.seek(t);
      };
      s.controller=displayResult(s.content,{project:ctx.project,graph,result:s.raw,run:d.run,
        state:()=>frozen?'frozen':d.stale?'stale':d.empty?'unavailable':'current',
        seek,layer:()=>{},view:s.mode,onView:mode=>{s.mode=mode;},close:()=>s.close(),
        zoomState:s.zoom,frozen:!!frozen,separate:true});
      s.synced=undefined;
    }
    syncOne(s,ctx.time());
  }
  function openReport(d=active(),mode){
    if(!d||docs.get(d.spec.key)!==d||!d.controller||d.stale)
      throw Error('Open a current analysis result first.');
    const adopt=d.raw?.kind!=='report';
    const existing=adopt&&[...reports].find(s=>s.key===d.spec.key);
    if(existing){existing.focus();return true;}
    const s=create(d.title,d.spec.diagram?'Diagram':d.raw?.kind==='grid'?'Field map':adopt?'Analysis':'Report');
    if(!s){select(d);blocked();return false;}
    reports.add(s);s.key=d.spec.key;s.mode=mode??d.spec.view;s.zoom=structuredClone(d.spec.zoom??{});
    s.adopt=adopt;
    s.release=()=>{
      if(!adopt)return s.controller?.dispose();
      if(s.source&&docs.get(s.key)===s.source)s.dock.replaceWith(s.source.content);
    };
    try{
      s.refresh=btn(s.bar,'Refresh',()=>{const src=docs.get(s.key);if(src&&!src.spec.snapshot)return load(src);});
      s.refresh.hidden=!!d.spec.snapshot;
      btn(s.bar,'Show source',()=>{select(docs.get(s.key));window.focus();});
      if(adopt)btn(s.bar,'Dock',()=>s.close());
      const shell=el(s.host,'div','','sd-document');
      if(adopt){
        s.shell=el(shell,'div','','sm-adopt');
        s.shell.style.display='contents';
      }else s.content=el(shell,'div','','sd-content');
      s.status=el(shell,'div','','sd-docstatus');
      pauseNotice(s);refresh(s);list();return true;
    }catch(e){s.close();throw e;}
  }
  function list(){
    if(!panel?.shell.isConnected)return;
    const host=panel.list;
    host.replaceChildren();
    const row=title=>{
      const bar=el(host,'div','','sm-row');el(bar,'span',title).title=title;return bar;
    };
    const docked=ctx.monitorScenes.panes.filter(p=>!p.screen);
    if(docked.length){
      el(host,'h3','Docked comparisons');
      for(const p of docked){
        const bar=row(p.view.name);
        btn(bar,'Detach',()=>openScene(p));btn(bar,'Close',()=>ctx.monitorScenes.close(p));
      }
    }
    if(windows.size){
      el(host,'h3','Separate windows');
      for(const s of windows){
        const bar=row(s.kind+' · '+s.title);
        btn(bar,'Focus',s.focus);
        if(s.pane)btn(bar,'Dock',()=>s.close());
        btn(bar,'Close',()=>s.pane?ctx.monitorScenes.close(s.pane):s.close());
      }
      btn(host,'Bring all back',()=>{for(const s of [...windows])s.close();});
    }
    const count=ctx.monitorScenes.panes.length;
    panel.hint.textContent=count>=2?count+' secondary cameras share the frame budget. Lower the refresh rate or pause a view if frames are skipped.':'';
  }
  function reportList(){
    if(!panel?.shell.isConnected)return;
    const options=[...docs.values()].filter(d=>d.controller&&!d.stale)
      .map(d=>[d.spec.key,d.title+' · '+(d.spec.view??(d.spec.diagram?'diagram':d.raw?.kind??'analysis'))]);
    const signature=JSON.stringify(options);
    if(panel.signature===signature)return;
    panel.signature=signature;
    const prior=panel.options.querySelector('select')?.value;
    panel.options.replaceChildren();
    if(!options.length){
      el(panel.options,'p','Open a result, map or diagram, then use Separate in the results toolbar.');return;
    }
    const report=ctx.select(panel.options,'Open result','report',Object.fromEntries(options),prior??active()?.spec.key);
    const bar=el(panel.options,'div','','sm-action');
    report.onchange=()=>{
      bar.replaceChildren();
      const d=docs.get(report.value);
      if(d?.raw?.kind==='report'){
        for(const mode of ['plot','table',...(d.raw.series.some(c=>c.intervals)?['events']:[])])
          btn(bar,'Open '+mode,()=>openReport(docs.get(report.value),mode));
      }else btn(bar,'Open result window',()=>openReport(docs.get(report.value)));
    };
    report.onchange();
    el(panel.options,'p','Select a sample or event to seek. Maps and diagrams move to the new window. Closing the source closes linked windows.');
  }
  function editor(){
    const w=panel=ctx.windowFor('monitors','Separate windows'),form=w.body;
    el(form,'h3','Independent view');
    const choices={'new-globe':'3D Earth','new-map':'2D world map',
      ...ctx.project.targets?.length&&{'new-sky':'Local sky'},
      ...Object.fromEntries(ctx.project.workspace.views.map(v=>['saved:'+v.id,'Copy · '+v.name]))};
    const source=ctx.select(form,'Start from','source',choices);
    const observer=ctx.monitorScenes.sitePicker(form,source);
    const fps=ctx.select(form,'Frame limit','fps',{2:'2 fps',8:'8 fps',15:'15 fps',24:'24 fps'},15);
    w.launch=btn(form,'Open viewer window',()=>{
      const pane=ctx.monitorScenes.add(source.value,+fps.value,observer?.value);
      if(openScene(pane))w.notice.textContent='Drag the new window to another screen. Its camera moves independently.';
    },'primary');
    w.hint=el(form,'div','','sm-callout');
    el(form,'p','Comparisons share the GPU and imagery. Use the gear in each window to follow Studio, offset its clock or hold a UTC instant. Drag to turn or pan, scroll to zoom and click an object to select it across windows.');
    el(form,'h3','Linked result');
    w.options=el(form,'div');reportList();
    w.list=el(form,'div','','sm-list');list();
    el(form,'p','Keep Studio visible. Closing a detached view with the browser returns it to Studio. Window locations are controlled by your browser.');
  }
  return {editor,openScene,openReport,clear,list,
    linked:key=>[...reports].some(s=>s.key===key),
    render(){for(const s of reports)refresh(s);reportList();},
    sync(t){for(const s of windows)syncOne(s,t);}
  };
}
