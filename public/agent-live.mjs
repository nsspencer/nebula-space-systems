import {compareMissions} from './automation-review.mjs';
import {newId} from './scenarios.mjs';
import {validateLiveView} from './agent-camera.mjs';
import {tabActions} from './automation-tools.mjs';
import {panelActions} from './panel-layout.mjs';

const failure=(code,message)=>Object.assign(Error(message),{code});
function confirmChange(previous,next,signal,replace){
  signal.throwIfAborted();
  const dialog=document.createElement('dialog');
  dialog.className='ai-consent';
  dialog.innerHTML='<h2></h2><p></p><pre></pre><form method="dialog"><button value="cancel" autofocus>Decline</button> <button value="allow">Apply changes</button></form>';
  dialog.querySelector('h2').textContent=replace?'Replace the live mission?':'Review agent changes';
  dialog.querySelector('p').textContent=previous.name+' → '+next.name+(replace?' · The current mission will close. Save your work before allowing this.':'');
  const {changes}=compareMissions(previous,previous,next);
  const list=document.createElement('select'),details=dialog.querySelector('pre');
  // Keep the submitted controller source and trace receipt reviewable
  // without allocating a second, pretty-printed copy of every tick.
  const preview=(key,value)=>key==='pythonTrace'&&Array.isArray(value?.pages)?
    {...value,pages:value.pages.length+' saved pages',hashes:undefined}:value;
  list.setAttribute('aria-label','Proposed changes');
  let start=0;
  const show=()=>{
    const c=changes[Number(list.value)];
    details.textContent=c?'Current\n'+JSON.stringify(c.ours,preview,2)+'\nProposed\n'+JSON.stringify(c.theirs,preview,2):'Reset mission identity';
  };
  const fill=()=>{
    list.replaceChildren(...changes.slice(start,start+100).map((c,i)=>new Option((start+i+1)+' / '+changes.length+' · '+c.kind+' '+c.path,start+i)));
    show();
  };
  list.onchange=show;
  details.before(list);fill();
  if(changes.length>100){
    for(const step of [-100,100]){
      const page=document.createElement('button');
      page.textContent=step<0?'Previous changes':'Next changes';
      page.onclick=()=>{if(start+step>=0&&start+step<changes.length){start+=step;fill()}};
      details.before(page);
    }
  }
  document.body.append(dialog);
  return new Promise((resolve,reject)=>{
    const cancel=()=>dialog.close('cancel');
    dialog.onclose=()=>{
      signal.removeEventListener('abort',cancel);dialog.remove();
      if(dialog.returnValue==='allow')resolve();
      else reject(failure('DECLINED','Operator declined the proposed changes.'));
    };
    signal.addEventListener('abort',cancel,{once:true});dialog.showModal();
  });
}

export function cameraSpec(p,a){
  const view=a.window==='2d'?'map':'globe',prior=p.workspace.views.find(v=>a.viewId?v.id===a.viewId:v.camera.view===view);
  if(a.viewId&&!prior)throw failure('INVALID_ARGUMENT','Choose an existing workspace view ID.');
  const id=prior?.id??newId(),camera={view};
  const lat=a.latitudeDeg,lon=a.longitudeDeg;
  if((lat!=null)!==(lon!=null))throw Error('Supply latitudeDeg and longitudeDeg together.');
  if(view==='map'){
    camera.map={x:.5,y:.5,zoom:1,...prior?.camera.map,
      ...(lat!=null&&{x:lon/360+.5,y:.5-lat/180}),...(a.zoom!=null&&{zoom:a.zoom})};
  }else{
    if(lat!=null)Object.assign(camera,{yaw:lon*Math.PI/180,pitch:lat*Math.PI/180,inertial:false});
    if(a.zoom!=null)camera.zoom=-Math.log(a.zoom);
  }
  return {activeView:id,views:[{id,...(!prior&&{name:view==='map'?'2D map':'3D Earth'}),camera}],
    ...(a.objectId&&lat==null&&{controls:[{action:'focus',id:a.objectId,window:id}]})};
}

export function bindLive({host,mode,follow,review,signal}){
  // Only own this connection's presentations. Project views and the user's
  // documents outlive a session. Shared jobs can drive several independent tabs.
  const results=new Map(),charts=new Map();
  const read=()=>{
    const state=host.read();
    if(state.windows)state.windows=state.windows.map(w=>{
      if(w.group==='view')return {...w,actions:['activate']};
      if(w.group==='tool')return {...w,actions:[...panelActions]};
      if(w.group==='panel')return {...w,actions:panelActions.filter(action=>!w.actions||w.actions.includes(action))};
      const job=results.get(w.id);
      const actions=w.session&&!job?[]:tabActions.filter(a=>a!=='rename'||w.session);
      return {...w,actions,...(job&&{jobId:job.id})};
    });
    return state;
  };
  const remove=id=>{
    if(results.has(id))host.tabs({action:'close',id:id.slice(4)});
  };
  function refresh(current){
    for(const [id,job] of results)if(!current(job))remove(id);
  }
  const close=()=>refresh(()=>false);
  signal.addEventListener('abort',close,{once:true});
  const active=()=>mode==='live'&&follow();
  function windows(a,target){
    host.checkView();
    const bad=message=>{throw failure('INVALID_ARGUMENT',message)};
    if(target?.group==='view')return host.revealViewer();
    try{
      if(target?.group==='panel'||a.action==='reset'&&a.id===undefined){
        if(!host.panels)bad('Panel controls are unavailable in this workspace.');
        return host.panels(a);
      }
      if(target?.group==='tool'){
        const tool=host.tools().find(t=>'tool:'+t.id===a.id);
        if(!tool)bad('This tool has closed.');
        return tool.arrange(a);
      }
      if(target?.group!=='tab')bad('Choose a window in the current workspace.');
      if(target.session&&!results.has(target.id))bad('That result belongs to another session.');
      return host.tabs({...a,id:a.id.slice(4),otherId:a.otherId?.slice(4)});
    }catch(e){
      if(e.code==='BUSY')throw e;
      bad(e.message);
    }
  }
  return {mode,follow:active,read,refresh,windows,chart:id=>charts.get(id)?.(),
    async showEditor(target,guard){
      const ready=()=>{
        guard();signal.throwIfAborted();
        if(!active()||!host.showEditor)throw failure('VIEW_CONTROL','Enable Follow in a live Studio session to open the editor.');
        host.checkView();
      };
      ready();
      await host.showEditor(target,ready);
    },
    subscribe:listener=>host.subscribe(listener),
    async apply(next,{previous,guard,signal,workspace,selected,view,history,report,scienceOnly}){
      const current=host.snapshot(),replace=current&&current.id!==next.id;
      if(replace||review()&&!view)await confirmChange(previous,next,signal,replace);
      guard();
      if(workspace&&!active())throw failure('VIEW_CONTROL','The operator has retained control of the Studio layout.');
      const latest=host.snapshot();
      if(scienceOnly&&latest&&latest.id===next.id&&!replace){
        return host.apply({...latest,science:next.science},{guard,selection:host.read().selected,scienceOnly:true});
      }
      const restoreDesk=!!(report||history||active()&&(workspace||replace));
      if(latest&&!replace&&(!restoreDesk||report||!active())){
        if(!restoreDesk)next.workspace.desk=latest.workspace.desk;
        if(report||history&&!active()){
          const {styles,frozen}=next.workspace.desk??{};
          const desk={...latest.workspace.desk,styles,frozen};
          const available=new Set((frozen??[]).map(x=>x.id));
          desk.open=(desk.open??[]).filter(item=>!item.snapshot||available.has(item.snapshot));
          for(const key of ['active','second'])if(!desk.open.some(o=>o.key===desk[key]))delete desk[key];
          next.workspace.desk=desk;
        }
        const pane=next.workspace.views.find(v=>v.id===latest.workspace.activeView);
        if(pane){
          next.workspace.activeView=pane.id;
          pane.camera=latest.camera;
        }
        next.time=Math.min(next.end,Math.max(next.start,latest.time));
        next.selectedId=next.records.some(r=>r[0]===latest.selectedId)?latest.selectedId:null;
      }
      const updated=await host.apply(next,{guard,selection:active()&&selected?selected:host.read().selected,restoreDesk});
      return updated;
    },
    async view(a,{job,guard,page,publish,signal,chartData}){
      host.checkView();
      validateLiveView(a);
      let tabId;
      const target=()=>host.read().windows?.find(w=>w.group==='tab'&&w.id===a.tabId&&(!w.session||results.has(w.id)));
      if(a.tabId&&(!target()||a.placement!=='compare'&&!results.has(a.tabId)))
        throw failure('INVALID_ARGUMENT','Choose an existing session tab from of_live. Project tabs can be compared but cannot be replaced.');
      if(a.window==='dismiss'){
        guard();remove(a.tabId??host.read().windows?.find(w=>w.group==='tab'&&w.active)?.id);
        const {selected,time}=host.read();
        return {selected,time};
      }
      const p=host.snapshot();
      if(!p)throw Error('Create a mission first with of_new.');
      const at=a.timeSec==null?null:p.start+Math.round(1000*a.timeSec);
      if(at!=null&&at>p.end)throw Error('The requested time is outside the scenario.');
      if(a.window==='ride'){
        const record=p.records.find(r=>'sat:'+r[0]===a.objectId);
        if(!record)throw failure('INVALID_ARGUMENT','Choose a spacecraft in the current scenario.');
        const pane=p.workspace.views.find(v=>v.id===(a.viewId??p.workspace.activeView));
        if(!pane)throw failure('INVALID_ARGUMENT','Choose an existing viewer.');
        const spec={activeView:pane.id};
        if(at!=null)spec.time=at;
        if(a.motion)spec.views=[{id:pane.id,tracks:{[a.objectId]:{motion:a.motion}}}];
        const next=await host.configure(spec);
        next.selectedId=record[0];
        guard();await publish(next);
        signal.throwIfAborted();
        if(!active())throw failure('VIEW_CONTROL','Operator retains view control.');
        if(at!=null)host.seek(at);
        host.revealViewer();
        const rideMotion=await host.ride(record[0],signal,active);
        const {selected,time}=host.read();
        return {selected,time,rideMotion};
      }else if(['2d','3d'].includes(a.window)){
        const spec=cameraSpec(p,a);
        if(at!=null)spec.time=at;
        const next=await host.configure(spec);
        guard();await publish(next);
        host.revealViewer();
        if(at!=null)host.seek(at);
      }else{
        if(at!=null&&!['report','plot','table','dashboard'].includes(a.window))host.seek(at);
        if(a.window==='timeline')host.timeline();
        else if(['objects','properties'].includes(a.window))host.select(a.objectId,a.window==='properties');
        else if(a.window==='coverage'){
          const defId=(job?.input.id??a.objectId??'').replace(/^coverage:/,'');
          const output=p.workspace.outputs.find(o=>a.resultId?o.id===a.resultId.replace(/^output:/,''):o.coverageId===defId&&o.kind==='map');
          if(output&&defId&&output.coverageId!==defId)throw Error('This output belongs to another coverage definition.');
          if(output)await host.coverage(output.coverageId,output,signal);
          else if(!a.resultId&&defId){
            const d=p.coverageDefinitions.find(v=>v.id===defId);
            if(!d?.figures.length)throw Error('Choose a coverage definition with a figure of merit.');
            const layer={id:newId(),name:d.name+' · '+d.figures[0].name,kind:'map',coverageId:d.id,figureId:d.figures[0].id};
            p.workspace.outputs.push(layer);
            await publish(p);
            signal.throwIfAborted();
            await host.coverage(defId,layer,signal);
          }else throw Error('Select a coverage definition, map output or completed coverage job.');
        }else if(job){
          const {presentResult}=await import('./agent-result.mjs');
          guard();
          const shown=await presentResult({job,page,mode:a.window,options:a,at,seek:host.seek,clock:host.clock,guard,chartData,
            dismiss:()=>remove(tabId),arrange:action=>host.tabs({action,id:tabId.slice(4)})});
          try{
            guard();host.checkView();
            const prior=target();
            if(a.tabId&&!prior)throw failure('STALE','The target tab was closed during rendering.');
            const id=host.attachResult({id:'ai-'+newId(),title:shown.title,kind:a.window,element:shown.element,
              sync:shown.sync,visible:shown.visible,dispose(){results.delete(tabId);charts.delete(tabId);shown.close()}});
            tabId='tab:'+id;
            results.set(tabId,job);
            if(chartData)charts.set(tabId,shown.chart);
            if(a.placement==='compare')host.tabs({action:'compare',id,otherId:a.tabId.slice(4)});
            if(a.placement==='replace'){
              remove(a.tabId);
              host.tabs({action:'move',index:prior.index,id});
            }
            if(a.placement==='float')host.tabs({action:'float',id});
          }catch(e){if(tabId)remove(tabId);else shown.close();throw e}
          if(at!=null)host.seek(at);
        }else throw Error('Choose a completed jobId or a saved calculation resultId.');
      }
      const {selected,time}=host.read();return {selected,time,...(tabId&&{tabId})};
    },close
  };
}
