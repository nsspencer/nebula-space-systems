import {activeWindow,windowVisibility,markerSettings,graphicReferences} from './workspace-view.mjs';
import {quickAccess} from './studio-layout.mjs';
import {newId} from './scenario-contract.mjs';
import {geoKinds} from './geography.mjs';
import {insertGeography} from './geography-editor.mjs';
import {isEvent} from './lab-engine.mjs';
import {registry,quantityActions} from './studio-registry.mjs';
import {duplicateObject} from './object-edits.mjs';
import {importMeasurements} from './studio-properties.mjs';
import {openInspector} from './studio-inspect.mjs';
import {childEditor,deviceKinds} from './studio-devices.mjs';
import {propertyWorkspaceEdit} from './script-program.mjs';

export {quantityActions};

export function commands(ctx){
  const {root,el,btn,get,ui,pick,manager,properties,windowFor,run,docs}=ctx;
  const menu=el(root,'div','','sd-menubar');
  menu.setAttribute('role','menubar');
  menu.setAttribute('aria-label','Studio');
  const popup=el(root,'div','','sd-popup');popup.hidden=true;popup.setAttribute('role','menu');
  let opener;
  const targets=()=>ctx.multiple().length>1?ctx.multiple():ctx.selected?[ctx.selected]:[];
  const current=()=>ctx.graph.items.get(ctx.selected);
  const changed=[],undone=[];
  function reset(){changed.length=undone.length=0;dismiss();}
  async function change(next,id,label,options={}){
    const {restoreDesk=false,outputsOnly=false,graphics=false}=typeof options==='boolean'?{restoreDesk:options}:options;
    const before=structuredClone(ctx.snapshot());
    const workspace=graphics?propertyWorkspaceEdit(before.workspace,next.workspace,'@graphics'):options.workspace;
    const transaction={token:Symbol(),workspace,inverse:options.inverse};
    const scienceOnly=options.scienceOnly;
    await ctx.commit(next,id,{visual:true,restoreDesk,outputsOnly,scienceOnly,rideDisplay:options.rideDisplay,transaction});
    changed.push({before,next:structuredClone(ctx.snapshot()),id,label,restoreDesk,outputsOnly,scienceOnly,transaction});
    if(changed.length>16)changed.shift();undone.length=0;
    ctx.say(label+' · Undo with Ctrl+Z');
  }
  async function history(undo){
    const a=undo?changed:undone,b=undo?undone:changed,item=a.at(-1);
    if(!item)return;
    const present=ctx.snapshot(),source=undo?item.next:item.before,target=undo?item.before:item.next;
    // Restore changed fields only. Never revert intervening reports, layout or clock edits.
    function merge(prev,next,now){
      const same=(a,b)=>a===b||JSON.stringify(a)===JSON.stringify(b);
      if(same(prev,next))return now;
      if(same(prev,now)||same(next,now))return next;
      if([prev,next,now].every(a=>a&&typeof a==='object'&&!Array.isArray(a))){
        const result={...now};
        for(const k of new Set([...Object.keys(prev),...Object.keys(next)])){
          // Navigating to another object is not an edit to the mission.
          // Retain that choice, but still merge saved workspaces normally.
          if((prev===source.workspace.desk&&k==='selected'||prev===source&&k==='selectedId')&&now[k]!==prev[k])continue;
          const v=merge(prev[k],next[k],now[k]);
          if(v===undefined)delete result[k];else result[k]=v;
        }
        return result;
      }
      if([prev,next,now].every(Array.isArray)){
        const id=v=>Array.isArray(v)?v[0]:v?.templateId&&Array.isArray(v.overrides)?v.templateId+'\0'+v.id:v?.id;
        if([prev,next,now].every(a=>a.every(v=>id(v)!=null))){
          const src=new Map(prev.map(v=>[id(v),v])),dst=new Map(next.map(v=>[id(v),v]));
          const data=new Map(now.map(v=>[id(v),v]));
          for(const k of new Set([...src.keys(),...dst.keys()])){
            const val=merge(src.get(k),dst.get(k),data.get(k));
            if(val===undefined)data.delete(k);else data.set(k,val);
          }
          return [...data.values()];
        }
      }
      throw new Error('A later edit changed the same property. Restore that value before using Undo or Redo.');
    }
    const copy=structuredClone(merge(source,target,present));
    if(!copy.records.some(r=>r[0]===copy.selectedId))copy.selectedId=null;
    copy.time=Math.max(copy.start,Math.min(copy.end,present.time));
    const transaction={...item.transaction,undo};
    if(undo&&transaction.inverse)transaction.workspace=transaction.inverse;
    else if(undo&&transaction.workspace){
      const ws=propertyWorkspaceEdit(present.workspace,copy.workspace,'@graphics')??{};
      Object.assign(ws,propertyWorkspaceEdit(present.workspace,copy.workspace,'@scenario'));
      for(const {id,appendBlocks} of transaction.workspace.views??[])if(appendBlocks){
        const prior=copy.workspace.views.find(v=>v.id===id)?.display;
        const views=ws.views??=[];
        let v=views.find(v=>v.id===id);
        if(!v){v={id};views.push(v);}
        v.display=prior?{textVisible:prior.textVisible,blocks:prior.blocks}:null;
      }
      transaction.workspace=ws;
    }
    await ctx.commit(copy,copy.workspace.desk.selected??null,{visual:true,restoreDesk:item.restoreDesk,
      outputsOnly:item.outputsOnly,scienceOnly:item.scienceOnly,transaction});a.pop();b.push(item);
    ctx.say((undo?'Undid ':'Redid ')+item.label);
  }
  async function visibility(ids,status){
    const next=structuredClone(ctx.snapshot()),view=activeWindow(next);
    windowVisibility(view,[...ids].filter(id=>ctx.graph.items.get(id)?.record||ctx.graph.items.get(id)?.point),status);
    await change(next,ctx.selected,(status?'Show':'Hide')+' in '+view.name,{graphics:true});
  }
  function users(){
    const w=windowFor('users','Dependencies · '+current().name);
    const g=ctx.graph,index=registry(ctx.project,g),subject=ctx.selected;
    for(const [title,rows] of [['Inputs',index.links(subject)],['Used by',index.links(subject,true,true)]]){
      el(w.body,'h3',title);if(!rows.length)el(w.body,'p','None');
      for(const id of rows)btn(w.body,index.label(id),async()=>{
        if(g.items.has(id))return pick(id);
        const {openExplorer}=await import('./studio-explore.mjs');
        openExplorer(ctx,{id,page:'properties'});
      },'wide').disabled=!index.items.has(id);
    }
    btn(w.body,'Open diagram',()=>{w.close();docs.diagram(subject);},'primary');
  }
  function preview(host,impact){
    if(impact.affected.length){
      const list=el(host,'details');
      el(list,'summary','Downstream references · '+impact.affected.length);
      list.open=impact.affected.length<=8;
      for(const row of impact.affected)el(list,'div',row.label+' · '+row.kind);
    }
    if(impact.preserved.length)el(host,'p','Frozen reports retain their original samples · '+impact.preserved.map(s=>s.name).join(', '));
  }
  function duplicate(){
    const g=ctx.graph,n=current(),source=ctx.snapshot(),index=registry(source,g);
    const w=windowFor('duplicate','Duplicate · '+n.name,'wide');
    const suffix='copy-'+newId().slice(0,12);
    const newObject=n.record?'sat:'+String(3000000000+crypto.getRandomValues(new Uint32Array(1))[0]%1000000000):
      (n.point?'point:':n.definition?'coverage:':n.figure?'figure:'+n.coverageId+':':n.output?'output:':'')+suffix;
    el(w.body,'p','Existing references stay with the original. The copy keeps shared inputs and template inheritance.');
    const toggle=el(w.body,'label','','sd-check');
    const include=el(toggle,'input');include.type='checkbox';include.checked=true;
    el(toggle,'span',n.definition?'Copy saved coverage outputs':'Copy attached equipment and receiver studies');
    toggle.hidden=!n.record&&!n.point&&!n.definition;
    const status=el(w.body,'div');
    preview(w.body,index.impact(n.id));
    const options=()=>({id:n.id,newId:newObject,attached:include.checked});
    const bar=el(w.body,'div','','sd-actions');
    btn(bar,'Cancel',w.close);
    const apply=btn(bar,'Duplicate',async()=>{
      if(g!==ctx.graph)throw Error('Scenario changed. Review the copy again.');
      const next=structuredClone(ctx.snapshot());
      duplicateObject(next,index,options());
      await change(next,newObject,'Duplicate '+n.name);
      w.close();
      properties(newObject,'Basic');
    },'primary');
    function review(){
      status.replaceChildren();
      try{
        const {copies}=duplicateObject(source,index,options(),{preview:true});
        const list=el(status,'details');
        el(list,'summary','Objects in the copy · '+copies.length);
        for(const {from,to} of copies)el(list,'div',index.label(from)+' → '+to);
        apply.disabled=false;
      }catch(e){apply.disabled=true;el(status,'p',e.message,'sd-warning');}
    }
    include.onchange=review;review();
  }
  function remove(){
    const w=windowFor('delete','Delete selected objects');
    const g=ctx.graph,owned=new Set(targets()),uses=new Set();
    for(const view of ctx.project.workspace.views)for(const [id,b] of Object.entries(view.bindings??{})){
      if([b,...b.also??[]].some(s=>owned.has(s.id)||owned.has(s.when)||graphicReferences(s).some(ref=>owned.has(ref)))&&!owned.has(id))uses.add(id);
    }
    for(const view of ctx.project.workspace.views)for(const [id,b] of Object.entries(view.tracks??{}))
      if(owned.has(b.interval)&&!owned.has(id))uses.add(id);
    for(const n of g.items.values())if(n.figure&&owned.has('coverage:'+n.coverageId))owned.add(n.id);
    for(const n of g.objects.values())if(n.device&&owned.has(n.device.parent)||(n.op==='rfAntenna'||n.hardware)&&owned.has(n.refs.parent))owned.add(n.id);
    for(const n of g.objects.values())if(n.owner&&owned.has(n.owner))owned.add(n.id);
    for(const id of owned)for(const user of g.users.get(id)??[])if(!owned.has(user))uses.add(user);
    el(w.body,'h3','Remove from scenario');
    for(const id of owned)el(w.body,'div',g.items.get(id).name);
    const impact=registry(ctx.snapshot(),g).impact([...owned]);
    preview(w.body,impact);
    if(impact.affected.some(n=>n.domain||['@rfStudy','@rfOperations','@spectrum','@link'].includes(n.id)))
      el(w.body,'p','Review linked studies before deleting. Settings owned by removed objects may be dropped and other references may need reassignment.','sd-warning');
    const savedViews=(ctx.project.workspace.explorations??[]).filter(view=>[view.y,view.x,view.interval].some(id=>owned.has(id)));
    if(savedViews.length){
      el(w.body,'p','Remove or reassign the saved analyses that reference this quantity first.');
      for(const view of savedViews)btn(w.body,view.name,async()=>{
        w.close();(await import('./studio-explore.mjs')).openExplorer(ctx,{saved:view.id});
      });
      return;
    }
    if(uses.size){
      el(w.body,'p','Reassign or remove these references before deleting.');
      for(const id of uses)btn(w.body,g.items.get(id)?.name??('Data graphics · '+id),()=>{
        w.close();
        if(id.startsWith('@')||g.items.get(id)?.type==='group')ctx.command('graphics',id);else pick(id);
      },'wide');
    }
    const bar=el(w.body,'div','','sd-actions');
    btn(bar,'Cancel',w.close);
    btn(bar,'Delete',async()=>{
      if(g!==ctx.graph)throw new Error('Scenario changed. Review dependencies again.');
      const p=structuredClone(ctx.snapshot());
      for(const key of ['nodes','grids','reports','groups'])p.lab[key]=p.lab[key].filter(n=>!owned.has(n.id));
      p.records=p.records.filter(r=>!owned.has('sat:'+r[0]));
      p.targets=p.targets.filter(t=>!owned.has('point:'+t.id));
      p.targetIndex=Math.min(p.targetIndex,p.targets.length-1);
      if(owned.has('sat:'+p.selectedId))p.selectedId=null;
      const link=p.workspace.link;
      if(link&&(owned.has('point:'+link.pointId)||owned.has('sat:'+link.satelliteId)))delete p.workspace.link;
      for(const k of ['rfStudy','spectrum'])if(owned.has(p.workspace[k]?.id))delete p.workspace[k];
      p.workspace.outputs=p.workspace.outputs.filter(o=>!owned.has('output:'+o.id));
      if(p.coverageDefinitions){
        for(const d of p.coverageDefinitions)d.figures=d.figures.filter(f=>!owned.has('figure:'+d.id+':'+f.id));
        p.coverageDefinitions=p.coverageDefinitions.filter(d=>!owned.has('coverage:'+d.id));
        if(!p.coverageDefinitions.length){delete p.coverageDefinitions;delete p.activeCoverageId;delete p.study;}
        else if(owned.has('coverage:'+p.activeCoverageId)){p.activeCoverageId=p.coverageDefinitions[0].id;p.study=p.coverageDefinitions[0].settings;}
      }
      await change(p,null,'Delete selection');w.close();
    },'primary').disabled=!!uses.size;
  }
  function insert(initial='satellite'){
    const w=windowFor('insert','Insert object');
    const groups={
      'Space and ground':{satellite:'Satellite',constellation:'Constellation',point:'Ground location',group:'Group',...geoKinds},
      'Attached to an object':{...deviceKinds,antenna:'Antenna · pointing constraint',rfAntenna:'RF antenna'},
      'Connections and equipment':{rfEquipment:'RF equipment',rfLink:'RF link',chain:'Relay chain'},
      'Analysis':{component:'Analysis component',coverage:'Coverage Definition',output:'Report or graph'}
    };
    const kind=ctx.select(w.body,'Object class','class',Object.assign({},...Object.values(groups)),initial);
    for(const [name,classes] of Object.entries(groups)){
      const group=el(kind,'optgroup');group.label=name;
      for(const key of Object.keys(classes))group.append(kind.querySelector('option[value="'+key+'"]'));
    }
    kind.value=initial;
    const fields=el(w.body,'div');
    function draw(){
      fields.replaceChildren();
      const type=kind.value,child=Object.hasOwn(deviceKinds,type)||type==='rfAntenna';
      const parents=[...ctx.graph.objects.values()].filter(n=>n.record||n.point);
      const parent=ctx.select(fields,'Parent','parent',child?Object.fromEntries(parents.map(n=>[n.id,n.name])):
        {scenario:ctx.project.name},ctx.selected,child);
      if(child&&!parents.length){
        el(fields,'p','This object needs a parent. Create a satellite or ground location, then attach it here.');
        btn(fields,'Design spacecraft…',()=>{kind.value='satellite';draw();});
        btn(fields,'Add location…',()=>{kind.value='point';draw();});
      }
      parent.disabled=!child;
      const existing=parents.filter(n=>n.type===type);
      const methods=type==='satellite'?{circular:'Circular orbit',elliptical:'Altitude pair',keplerian:'Keplerian elements',cartesian:'Position and velocity',
        catalog:'Live catalog snapshot',tle:'TLE',omm:'OMM',ephemeris:'Ephemeris file'}:type==='point'?{location:'Coordinates or pick on Earth'}:
        type==='component'?{component:'Calculation builder',browser:'Browse data providers',import:'Import time series'}:
        type==='output'?{output:'Reports & Graphs',style:'Rebind a saved style'}:{properties:'Define properties'};
      if(existing.length)methods.existing='Copy an existing definition';
      const method=ctx.select(fields,'Method','method',methods);
      const copy=ctx.select(fields,'Copy from','copy',Object.fromEntries(existing.map(o=>[o.id,o.name])),ctx.selected,true);
      const path=el(fields,'p');
      const next=btn(fields,'Continue…',async()=>{
        const m=method.value;
        if(child&&!parent.value)throw new Error('Insert a parent object first.');
        w.close();
        if(type==='rfAntenna')return (await import('./rf-studio.mjs')).editRFAntenna(ctx,null,parent.value);
        if(type==='rfEquipment')return (await import('./rf-equipment-editor.mjs')).openEquipment(ctx);
        if(type==='rfLink')return (await import('./studio-chains.mjs')).chainEditor(ctx,null,true);
        if(type==='chain')return (await import('./studio-chains.mjs')).chainEditor(ctx);
        if(child)return childEditor(ctx,{parent:parent.value,kind:type});
        if(m==='existing'){pick(copy.value);return duplicate();}
        if(type==='satellite'){
          if(m==='catalog')return ui.catalog();
          await ui.vehicle();
          const source=document.querySelector('#vehicle-form [name=sourceType]');
          if(source&&source.value!==m){source.value=m;source.dispatchEvent(new Event('input',{bubbles:true}));}
          return;
        }
        if(type==='point')return ui.location(null,id=>properties('point:'+id,'Position'));
        if(Object.hasOwn(geoKinds,type))return insertGeography(ctx,type);
        if(type==='coverage')return ui.coverage();
        if(type==='constellation')return dictionary.constellation[1]();
        if(type==='group')return ctx.form('group');
        if(m==='component')return ctx.builder({subject:ctx.selected});
        if(m==='import')return importMeasurements(ctx);
        return manager(m==='style'?'styles':'reports');
      },'primary');
      function preview(){
        copy.parentNode.hidden=method.value!=='existing';
        const owner=ctx.graph.items.get(parent.value);
        next.disabled=child&&!owner;
        const label=kind.selectedOptions[0].textContent;
        path.textContent=[ctx.project.name,owner?.name,label].filter(Boolean).join(' / ')+
          '\nEpoch · '+new Date(ctx.project.epoch).toISOString()+
          (type==='satellite'?'\nTEME · km and km/s · UTC. Cartesian inputs also accept ECEF.':
          type==='point'?'\nWGS84 · degrees and meters.':child?'\nPointing angles in degrees. Ranges in km.':'');
      }
      method.onchange=parent.onchange=preview;preview();
    }
    kind.onchange=draw;draw();
  }
  function help(){
    const w=windowFor('help','Studio shortcuts');
    for(const [label,text] of [
      ['Search and customize','Ctrl+K finds commands, objects, calculations and open tools. Use the star beside a command to pin it. View → Customize toolbar changes order and spacing.'],
      ['Browse','Ctrl+F searches objects. Shift-click selects a range. Use Ctrl-click or Select to choose two endpoints for Access. Right-click an object for commands.'],
      ['Report','Choose a provider and add one or more columns. Use Set X for XY plots. Choose an interval list to limit sampling.'],
      ['Inspect','Double-click or Alt+Enter opens properties. F2 renames. F focuses the camera. Ctrl+G opens Reports & Graphs.'],
      ['Documents','Ctrl+Shift+Right switches documents. Drag a graph to zoom and double-click to fit. Tile opens another view alongside it.'],
      ['Time','Pin intervals from the tree. Click a bar to jump to entry. Right-click a bar to zoom. Ctrl+Z and Ctrl+Y undo and redo property changes.']]){
      el(w.body,'strong',label);el(w.body,'p',text);
    }
  }
  function sendQuantity(id,destination){
    const n=ctx.graph.items.get(id);
    if(!quantityActions(n).length)throw Error('Choose an existing scalar, vector, condition or interval.');
    return ctx.explore({id,page:'send',destination});
  }
  const dictionary={
    insertMenu:['Insert panel',ui.insert],analysisMenu:['Calculation library',ui.analysis],results:['Results',ui.results],
    customize:['Customize toolbar…',()=>shortcuts.edit()],
    panelLayout:['Panel layout…',()=>ctx.interfacePanels.open(),'Alt+Shift+L'],
    recovery:['Recover drafts…',()=>ctx.recovery.show()],
    formula:['Custom formula…',()=>ctx.builder({op:'calculate',subject:ctx.selected})],
    new:['New / Open…',ctx.newProject],save:['Save',()=>ctx.save(),'Ctrl+S'],copy:['Save a copy',()=>ctx.save(true)],
    file:['Scenario settings & export…',ui.scenario],live:['Return to Live',ctx.close],
    data:['Export data…',()=>ctx.dataTools(),'Ctrl+Shift+E'],
    explore:['Quantity explorer…',()=>ctx.explore(),'Ctrl+Shift+Q'],
    useQuantity:['Use quantity…',()=>sendQuantity(ctx.selected)],
    readout:['Add viewer readout…',()=>sendQuantity(ctx.selected,'annotation')],
    propertyData:['Export properties…',()=>ctx.dataTools(current()?'properties':'project',targets())],
    undo:['Undo',()=>history(true),'Ctrl+Z'],redo:['Redo',()=>history(false),'Ctrl+Y'],
    object:['Insert object…',()=>insert()],satellite:['Design spacecraft…',()=>insert()],catalog:['Catalog snapshot…',ui.catalog],
    constellation:['Constellation…',async()=> (await import('./constellation-panel.mjs')).openConstellation(ctx)],
    child:['Insert child…',()=>insert('sensor')],
    point:['Ground location…',()=>ui.location()],group:['Group…',()=>ctx.form('group')],definition:['Coverage Definition…',()=>ui.coverage()],
    browser:['Object Browser',()=>ctx.interfacePanels.show('panel:objects')||ctx.toggle('tree',root.classList.contains('hide-tree'))],
    inspector:['Inspector',()=>ctx.interfacePanels.show('panel:inspector')||ctx.toggle('inspect',root.classList.contains('hide-inspect'))],
    timeline:['Timeline',()=>ctx.interfacePanels.show('panel:timeline')||root.querySelector('#sd-toggle-time').click()],messages:['Messages',ctx.log],
    props:['Properties…',()=>properties(ctx.selected),'Alt+Enter'],scenario:['Scenario properties…',()=>properties(null)],
    rename:['Rename…',()=>properties(ctx.selected,'Basic'),'F2'],duplicate:['Duplicate…',duplicate],remove:['Delete…',remove,'Del'],
    users:['Show users…',users],focus:['Focus in window',()=>{pick(ctx.selected);get('focus')?.click();},'F'],
    show:['Show in this window',()=>visibility(targets(),true)],hide:['Hide in this window',()=>visibility(targets(),false)],
    access:['Access…',()=>manager('access')],fields:['Browse data…',()=>manager('reports',{owner:ctx.selected})],
    workbench:['Analysis Workbench…',()=>manager('workbench')],report:['Reports & Graphs…',()=>manager('reports',{reportId:ctx.selected}),'Ctrl+G'],
    designer:['Report Designer…',async()=> (await import('./report-designer.mjs')).openReportDesigner(ctx)],
    science:['Custom Analysis…',async()=> (await import('./science-editor.mjs')).openScience(ctx)],
    behavior:['Behavior Workbench…',async()=> (await import('./behavior-editor.mjs')).openBehavior(ctx)],
    specialist:['Study outputs…',async()=> (await import('./specialist-panel.mjs')).openSpecialists(ctx)],
    styles:['Report styles…',()=>manager('styles',{reportId:ctx.selected})],coverage:['Coverage',ui.coverageList],
    plot:['Run & plot',()=>run({id:ctx.selected})],pin:['Pin on timeline',()=>ctx.pin(ctx.selected)],
    create:['New calculation…',()=>ctx.builder({subject:ctx.selected})],
    import:['Import time series…',()=>importMeasurements(ctx)],
    study:['Parameter study…',ctx.trade],dependencies:['Dependencies',ctx.dependencies],
    estimation:['Orbit comparison & estimation…',async()=> (await import('./studio-estimation.mjs')).openEstimation(ctx,change)],
    lunar:['Lunar mission…',async()=> (await import('./lunar-panel.mjs')).openLunar(ctx,change)],
    schedule:['Resource schedule…',async()=> (await import('./studio-schedule.mjs')).openSchedule(ctx,change)],
    precision:['Accuracy & convergence…',async()=> (await import('./studio-precision.mjs')).openPrecision(ctx,change)],
    vehicleSystems:['Spacecraft systems…',async()=> (await import('./vehicle-systems.mjs')).openVehicleSystems(ctx)],
    engineering:['Mission engineering…',async()=> (await import('./engineering.mjs')).openEngineering(ctx)],
    pnt:['Positioning, navigation & timing…',async()=> (await import('./pnt.mjs')).openPnt(ctx)],
    radiation:['Radiation environment…',async()=> (await import('./radiation.mjs')).openRadiation(ctx)],
    validation:['Validation dashboard…',async()=> (await import('./validation-desk.mjs')).openValidation(ctx)],
    compute:['Computation & benchmarks…',async()=> (await import('./compute-panel.mjs')).openCompute(ctx)],
    inspectValue:['Inspect value…',()=>openInspector(ctx)],
    projects:['Project library…',async()=> (await import('./studio-library.mjs')).openLibrary(ctx,change)],
    chain:['Relay chain…',async()=> (await import('./studio-chains.mjs')).chainEditor(ctx)],
    rfAntenna:['RF antenna…',async()=> (await import('./rf-studio.mjs')).editRFAntenna(ctx)],
    rfEquipment:['RF equipment…',async()=> (await import('./rf-equipment-editor.mjs')).openEquipment(ctx)],
    rfOperations:['Receiver operations & uncertainty…',async()=> (await import('./rf-operations.mjs')).openRFOperations(ctx,current()?.chain?.mode==='adaptive'?ctx.selected+'-path1-hop1-rate':undefined)],
    rfLink:['RF link…',async()=> (await import('./studio-chains.mjs')).chainEditor(ctx,null,true)],
    rfSpectrum:['Spectrum analyzer…',async selectedPath=>{
      // Global commands restore the saved receiver, even when the object
      // browser restored a different selection. Object commands target it.
      const focus=(selectedPath||!ctx.project.workspace.spectrum)&&current()?.chain?.mode==='adaptive'?ctx.selected:undefined;
      return (await import('./rf-spectrum-panel.mjs')).openSpectrum(ctx,focus);
    }],
    rfStudy:['RF coverage & trades…',async()=> (await import('./rf-studio.mjs')).openRFStudy(ctx)],
    units:['Display units…',()=>properties(null,'Units')],library:['My tools…',()=>ctx.builder({library:true})],
    objectTemplates:['Object templates…',async()=> (await import('./object-template-panel.mjs')).openObjectTemplates(ctx)],
    graphics:['Graphics manager…',async target=> (await import('./studio-settings.mjs')).graphicsManager(ctx,change,target)],
    console:['Script console',ctx.consoleView],settings:['View settings…',ui.views],
    connectAI:['Connect AI…',ctx.showAutomation],
    globe:['New 3D Earth…',()=>{ui.views();get('add-globe').click();}],
    map:['New 2D map…',()=>{ui.views();get('add-map').click();}],
    next:['Next document',docs.next,'Ctrl+Shift+→'],tile:['Tile documents',()=>root.querySelector('.sd-tools button').click()],
    freeze:['Freeze report',docs.freeze],snapshots:['Frozen results…',docs.snapshots],
    overlay:['Overlay reports…',docs.compare],
    float:['Float / dock results',()=>{ctx.panels.float();ctx.mark();}],
    camera:['Camera & stored views…',ctx.camera.editor],compare:['Compare views…',ctx.camera.compare],
    monitors:['Separate windows…',()=>ctx.monitors()],
    tileTools:['Tile tools',()=>ctx.panels.tile()],
    workspaces:['Workspace layouts…',async()=> (await import('./studio-workspace.mjs')).workspaceTools(ctx,'layouts')],
    templates:['Scenario templates…',async()=> (await import('./studio-workspace.mjs')).workspaceTools(ctx,'templates')],
    palette:['Find a command or object…',async()=> (await import('./studio-guide.mjs')).palette(ctx),'Ctrl+K'],
    guide:['Studio guide…',()=>guide()],
    reset:['Reset layout',()=>{ctx.interfacePanels.reset();ctx.panels.reset();ctx.camera.reset();ctx.mark();}],
    shortcuts:['Help & shortcuts',help,'F1'],find:['Find object',()=>{ctx.toggle('tree',true);get('find').focus();},'Ctrl+F']
  };
  function objects(){
    const n=current();
    if(!n)return ['scenario','object','workbench','report','data'];
    return ['props','explore',...quantityActions(n),...(n.point||n.record?['child','pnt','rfAntenna','rfLink','focus','show','hide','graphics','access','fields']:[]),
      ...(n.chain?.mode==='adaptive'?['rfEquipment','rfSpectrum','rfStudy','rfOperations']:[]),
      ...(n.hardware?['rfLink','rfOperations','study']:[]),...(n.record?['engineering','vehicleSystems','radiation']:[]),
      ...(n.point&&(!n.point.geometry||n.point.geometry.kind==='route')?['engineering']:[]),
      ...(n.op||n.channels||n.output||n.type==='grid'?['plot']:[]),...(n.op?['inspectValue']:[]),...(isEvent(n)?['pin']:[]),
      'report','workbench','users','propertyData',...(n.type!=='body'?['rename','duplicate','remove']:[])];
  }
  function reason(key){
    if(['useQuantity','readout'].includes(key)&&!quantityActions(current()).includes(key))return 'Select a scalar, vector, condition or interval.';
    if(['rename','duplicate','remove','users'].includes(key)&&!current())return 'Select an object first.';
    if(['rename','duplicate','remove'].includes(key)&&targets().some(id=>ctx.graph.items.get(id)?.type==='body'))return 'Central bodies are read-only.';
    if(key==='focus'){
      const n=current();
      if(!(n?.record||n?.point))return 'Select a spacecraft or ground location.';
      if(!markerSettings(ctx.project,n.id).visible||!activeWindow(ctx.project).layers[n.record?'satellites':'locations'])
        return 'Show this object and its layer before focusing.';
    }
    if(['show','hide','fields'].includes(key)&&!current())return 'Select an object first.';
    if(key==='plot'&&!(current()?.op||current()?.channels||current()?.output||current()?.type==='grid'))return 'Select a calculation, graph or report first.';
    if(key==='pin'&&(!current()||!isEvent(current())))return 'Select a condition or interval.';
    if(key==='undo'&&!changed.length||key==='redo'&&!undone.length)return 'No property edits available.';
    if(key==='tile'&&root.querySelector('.sd-tools button').disabled)return 'Open two documents first.';
    if(key==='freeze'&&!docs.canFreeze)return 'Open a current report to freeze its samples.';
    if(key==='overlay'&&ctx.graph.lab.reports.length<2)return 'Create at least two reports before overlaying them.';
    if(key==='child'&&!ctx.project.records.length&&!ctx.project.targets.length)return 'Insert a parent spacecraft or location first.';
    if(key==='next'&&!docs.hasOpen)return 'Open a document first.';
    return '';
  }
  function dismiss(){
    opener?.removeAttribute('aria-expanded');
    popup.hidden=true;popup.replaceChildren();
  }
  const shortcuts=quickAccess(ctx,dictionary,execute);
  function execute(key,fromSelection=false){
    const why=reason(key);if(why)return ctx.say(why,true);
    if(key==='graphics'&&fromSelection===true){
      const ids=targets().filter(id=>ctx.graph.items.get(id)?.record||ctx.graph.items.get(id)?.point);
      fromSelection=ids.length>1?ids:ids[0];
    }
    dismiss();
    // Re-enter an open tool without replacing its draft or losing edits.
    const pane={graphics:'graphics',workbench:'workbench',behavior:'behavior',science:'science',designer:'designer',specialist:'specialist',report:'reports',access:'access',styles:'styles',
      customize:'customize',palette:'palette',compute:'compute',guide:'guide'}[key];
    const prior=pane&&ctx.openTools().find(t=>t.id===pane);
    if(prior&&(!['access','report','workbench','styles'].includes(key)||prior.minimized||prior.sameContext)){
      prior.activate(key==='graphics'?fromSelection:undefined);
      if(key==='palette')root.querySelector('#sd-palette input')?.select();
      return;
    }
    if(key==='graphics'&&(typeof fromSelection==='string'||Array.isArray(fromSelection)))return dictionary[key][1](fromSelection);
    if(key==='rfSpectrum')return dictionary[key][1](fromSelection===true);
    return dictionary[key][1]();
  }
  // One registry drives menubar, keyboard search and customizable shortcuts.
  // Keep domain-specific tools together and out of the generic build sequence.
  const menuSections={
    File:[['Scenario','new','save','copy','recovery','file'],['Library & sharing','templates','projects','data','live']],
    Edit:[['History','undo','redo'],['Selection','rename','duplicate','objectTemplates','remove'],['Find','find','palette']],
    View:[['Graphics','graphics','settings'],['Workspace','browser','inspector','timeline','messages','customize']],
    Insert:[['Objects','object','child','satellite','constellation','catalog','point','group'],['Relationships & equipment','chain','rfAntenna','rfEquipment','rfLink'],['Analysis','definition','create','formula']],
    Analysis:[['Create & inspect','workbench','behavior','science','analysisMenu','formula','explore','inspectValue','dependencies'],
      ['Access & coverage','access','coverage','study'],['Reports & graphs','report','designer','styles','overlay','specialist'],
      ['Mission analysis','engineering','pnt','vehicleSystems','radiation','estimation','lunar','schedule'],['Radio frequency','rfSpectrum','rfStudy','rfOperations'],
      ['Verification','precision','validation']],
    Selection:[],
    Utilities:[['Preferences','units','compute'],['Data & automation','connectAI','import','library','console']],
    Window:[['Viewers','globe','map','settings','camera','compare','monitors'],['Arrange','panelLayout','workspaces','tileTools','tile','float','next','reset'],['Results','freeze','snapshots']],
    Help:[['Studio','guide','palette','shortcuts']]
  };
  function show(sections,x,y,target,heading,wide=false,fromSelection=false){
    dismiss();
    opener=target;opener?.setAttribute('aria-expanded','true');
    popup.hidden=false;popup.scrollTop=0;
    popup.classList.toggle('sd-menu-wide',wide);
    popup.setAttribute('aria-label',heading);
    el(popup,'small',heading,'st-type');
    const content=el(popup,'div','','sd-menu-groups');
    const columns=wide?[el(content,'div'),el(content,'div')]:[content];
    for(const [index,[section,...keys]] of sections.entries()){
      if(!keys.length)continue;
      const group=el(columns[wide&&index>=Math.ceil(sections.length/2)?1:0],'div','','sd-command-group');
      group.setAttribute('role','group');
      if(section){group.setAttribute('aria-label',section);el(group,'small',section);}
      for(const key of keys){
        const tool=typeof key==='object'?key:null;
        const [label,,shortcut]=tool?[tool.title,null,tool.badge??(tool.minimized?'Minimized':'Open')]:dictionary[key];
        const why=tool?'':reason(key);
        const suffix=(key==='undo'?changed:key==='redo'?undone:null)?.at(-1)?.label;
        const b=btn(group,label+(suffix?' · '+suffix:''),()=>{
          if(!tool)return execute(key,fromSelection);
          dismiss();tool.activate();
        });
        b.title=why||label;b.disabled=!!why;b.setAttribute('role','menuitem');
        if(shortcut)el(b,'small',shortcut);
        if(why)b.setAttribute('aria-description',why);
      }
    }
    popup.style.left=Math.max(4,Math.min(x,innerWidth-popup.offsetWidth-6))+'px';
    popup.style.top=Math.max(4,Math.min(y,innerHeight-popup.offsetHeight-6))+'px';
    popup.querySelector('button:enabled')?.focus({preventScroll:true});
  }
  function contextMenu(x,y,target){
    const keys=objects();
    const section=(label,ids)=>[label,...keys.filter(k=>ids.includes(k))];
    show([section('Object',['scenario','object','props','focus','show','hide','graphics','child']),
      section('Analysis',['access','explore','useQuantity','readout','fields','workbench','report','plot','inspectValue','pin','study']),
      section('Specialized tools',['engineering','pnt','radiation','vehicleSystems','rfAntenna','rfLink','rfEquipment','rfSpectrum','rfStudy','rfOperations']),
      section('Manage',['users','propertyData','data','rename','duplicate','remove'])],
      x,y,target,targets().length>1?targets().length+' selected · Active '+current().name:current()?.name??ctx.project.name,keys.length>12,true);
  }
  let selection;
  const rail=el(menu,'div','','sd-menu-rail');
  const first=el(rail,'div'),second=el(rail,'div');
  for(const [name,groups] of Object.entries(menuSections)){
    const b=btn(selection||name==='Selection'?second:first,name,()=>{
      const box=b.getBoundingClientRect();
      if(!popup.hidden&&opener===b)return dismiss();
      if(name==='Selection')contextMenu(box.left,box.bottom,b);
      else{
        const sections=[...groups];
        if(name==='Window'){
          const {views,activeView}=ctx.project.workspace;
          sections.push(['Earth windows',...views.map(v=>({
            title:v.name,badge:v.id===activeView?'Current':v.camera.view==='map'?'2D':'3D',
            activate:()=>{
              ctx.docs.revealViewer();
              if(v.id!==activeView)ctx.ui.switchView(v.id).catch(e=>ctx.say(e.message,true));
            }
          }))],['Result tabs',...ctx.docs.windows().map(d=>({
            title:d.title,badge:d.hidden?'Hidden':d.folded?'Folded':d.active?'Current':d.secondary?'Tiled':d.kind,
            activate:()=>ctx.docs.windows({action:'activate',id:d.id})
          }))],['Open tools',...ctx.openTools()]);
        }
        show(sections,box.left,box.bottom,b,name+'　/　'+(current()?.name??ctx.project.name),['Analysis','Insert','Window'].includes(name));
      }
    });
    b.setAttribute('aria-haspopup','menu');b.setAttribute('role','menuitem');b.dataset.menu=name;
    if(name==='Selection')selection=b;
  }
  shortcuts.more.onclick=()=>{
    if(!popup.hidden&&opener===shortcuts.more)return dismiss();
    const b=shortcuts.more,box=b.getBoundingClientRect();
    show([['On the toolbar',...shortcuts.keys()],['Preferences','customize']],box.right-240,box.bottom,b,'Quick access',shortcuts.keys().length>10);
  };
  menu.addEventListener('pointerover',event=>{
    const b=event.target.closest('[data-menu]');
    if(event.pointerType==='mouse'&&!popup.hidden&&opener?.dataset.menu&&b&&b!==opener)b.click();
  });
  const guide=async topic=>(await import('./studio-guide.mjs')).guide(ctx,topic);
  function commandList(){
    const group=new Map();
    for(const [name,sections] of Object.entries(menuSections))
      for(const [, ...keys] of sections)for(const key of keys)if(!group.has(key))group.set(key,name);
    for(const key of ['insertMenu','results'])group.set(key,key==='results'?'Window':'Insert');
    for(const key of objects())if(!group.has(key))group.set(key,'Selection');
    return [...group].filter(([key])=>key!=='palette').map(([key,category])=>({
      key,category,label:dictionary[key][0],shortcut:dictionary[key][2],disabled:reason(key)}));
  }
  const flip=btn(menu,'›',()=>{
    dismiss();
    rail.scrollLeft=rail.scrollLeft>rail.clientWidth/2?0:rail.clientWidth;
  },'sd-menu-flip');
  function describeRail(){
    const back=rail.scrollLeft>rail.clientWidth/2;
    flip.textContent=back?'‹':'›';
    flip.title=back?'Previous menus':'More menus';
    flip.setAttribute('aria-label',flip.title);
  }
  rail.onscroll=describeRail;describeRail();
  btn(menu,'Search　Ctrl K',()=>execute('palette'),'sd-search-commands').setAttribute('aria-label','Find a command or object');
  const recording=btn(menu,'Recording',()=>execute('console'),'sd-recording');
  recording.id='sd-recording';recording.hidden=true;
  recording.title='Review or end the script recording';
  const scope=el(menu,'span');
  function updateMenu(){
    const n=current();
    const kind=n?.device?.kind??n?.type;
    selection.textContent=n?.chain?.mode==='adaptive'?'RF link':n?.op==='rfAntenna'?'RF antenna':n?.hardware?'RF equipment':n?.relationship?'Access':n?({point:'Location',satellite:'Satellite'}[kind]??kind[0].toUpperCase()+kind.slice(1)):'Scenario';
    scope.textContent=targets().length>1?targets().length+' selected':n?.name??ctx.project.name;
  }
  document.addEventListener('pointerdown',e=>{
    if(!popup.hidden&&!popup.contains(e.target)&&!menu.contains(e.target)&&!shortcuts.more.contains(e.target))dismiss();
  },true);
  function adjacent(b,step){
    const rows=[...menu.querySelectorAll('[data-menu]')];
    const next=rows[(rows.indexOf(b)+step+rows.length)%rows.length];
    next.focus();return next;
  }
  menu.onkeydown=e=>{
    if(!e.target.dataset.menu)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')adjacent(e.target,e.key==='ArrowRight'?1:-1);
    else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.target.click();
      if(e.key==='ArrowUp')[...popup.querySelectorAll('button:enabled')].at(-1)?.focus();
    }else return;
    e.preventDefault();
  };
  document.addEventListener('studio-context',({detail})=>{if(!root.hidden){pick(detail.id);contextMenu(detail.x,detail.y);}});
  document.addEventListener('keydown',e=>{
    if(root.hidden||root.classList.contains('starting')||document.querySelector('dialog[open],.picking'))return;
    if(!popup.hidden){
      const buttons=[...popup.querySelectorAll('button:enabled')],index=buttons.indexOf(document.activeElement);
      if(e.key==='Escape'){dismiss();opener?.focus();}
      else if(e.key==='Tab'){dismiss();opener?.focus();return;}
      else if(e.key==='Home'||e.key==='End')buttons.at(e.key==='Home'?0:-1)?.focus();
      else if((e.key==='ArrowRight'||e.key==='ArrowLeft')&&opener?.dataset.menu)
        adjacent(opener,e.key==='ArrowRight'?1:-1).click();
      else if(e.key==='ArrowDown'||e.key==='ArrowUp')buttons[(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
      else return;
      e.preventDefault();e.stopImmediatePropagation();return;
    }
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
      e.preventDefault();e.stopImmediatePropagation();Promise.resolve(execute('palette')).catch(err=>ctx.say(err.message,true));return;
    }
    if(e.target.closest('input,select,textarea,[contenteditable]'))return;
    // The document handler runs in capture. Delete on a tab must never
    // fall through to "Delete selected objects" in the mission tree.
    if(e.key==='Delete'&&e.target.closest('.sd-tablist'))return;
    const key=e.ctrlKey||e.metaKey?({s:'save',z:'undo',y:'redo',g:'report',f:'find',ArrowRight:e.shiftKey?'next':null,E:e.shiftKey?'data':null,e:e.shiftKey?'data':null,Q:e.shiftKey?'explore':null,q:e.shiftKey?'explore':null})[e.key]:
      ({F1:'shortcuts',F2:'rename',Delete:'remove',f:'focus',Enter:e.altKey?'props':null})[e.key];
    if(!key)return;
    e.preventDefault();e.stopImmediatePropagation();
    Promise.resolve().then(()=>execute(key)).catch(err=>ctx.say(err.message,true));
  },true);
  const explore=async options=>(await import('./studio-explore.mjs')).openExplorer(ctx,options);
  const quantityTools=n=>quantityActions(n).map(key=>[dictionary[key][0],()=>sendQuantity(n.id,key==='readout'?'annotation':undefined)]);
  return {contextMenu,command:execute,commandList,shortcuts,guide,updateMenu,visibility,change,reset,explore,quantityTools};
}
