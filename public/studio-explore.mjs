import {registry,objectKind,quantityDestinations} from './studio-registry.mjs';
import {componentFrames,frameReferenceIssue} from './component-catalog.mjs';
import {reportPager} from './studio-chart.mjs';
import {getCompute,labWorker} from './compute-settings.mjs';
import {analysisDraft,publishAnalysis,quantityProgram,quantityChanged,resumePublication,caption,sampleSource} from './studio-fields.mjs';
import {anchors} from './workspace-view.mjs';
import {copyCommands} from './script-editor.mjs';
import {charts,sampleSummary,analysisPlot} from './studio-views.mjs';
import {openExport} from './studio-export.mjs';
import {compatibleUnits} from './studio-units.mjs';
import {calculationDefaults} from './workspace-view.mjs';
import {isEvent} from './lab-engine.mjs';
import {captureRun,runExport,studyRun} from './run-manifest.mjs';

const iso=t=>new Date(t).toISOString().slice(0,-1);
const byId=entries=>Object.fromEntries(entries.map(n=>[n.id,n.label??n.name]));
const list=s=>s.split(/[\s,]+/).filter(Boolean).map(Number);
const numberText=v=>v==null?'—':String(v);
const fieldUnit=f=>isEvent(f.node)?'1':f.unit??'';
const display=f=>f.caption??f.node.name;
const titles={quantity:'Add to Workbench',report:'Open report',formula:'Create formula',threshold:'Create & pin event',map:'Create spatial map',
  graphics:'Apply to viewer',annotation:'Add readout',trade:'Open parameter study'};
export function openExplorer(ctx,options={}){
  const {el,btn,input,select,graph:g,project:p}=ctx,outputs=ctx.studyOutputs?.()??[],r=registry(p,g,outputs);
  const w=ctx.windowFor('explore','Quantity explorer','wide');
  const root=el(w.body,'div','','qe-layout');
  const oldViews=p.workspace.explorations??[],defaults=calculationDefaults(p);
  let object,partner,fields=[],y,x,saved='',generation=0,last,render,activeTab='plot';
  const status=(str='',bad=false)=>{w.notice.textContent=str;w.notice.classList.toggle('sd-warning',bad);};
  const guard=()=>{if(ctx.graph!==g)throw Error('Scenario changed. Refresh the object list before continuing.');};
  const bar=host=>el(host,'div','','qe-bar'),pair=host=>el(host,'div','','qe-pair');
  const note=(host,t)=>el(host,'p',t,'sd-source');
  const menu=(parent,label,id,opts,v)=>{const n=select(parent,label,id,opts,v);n.required=false;return n;};
  const sidebar=el(root,'aside','','qe-sidebar');
  const left=el(sidebar,'div','','qe-source');
  const main=el(root,'div','','qe-main');
  const top=bar(main);
  const store=menu(top,'Saved analyses','saved',{'':'New analysis',...byId(oldViews)},options.saved);
  const remove=btn(top,'Remove…',()=>{
    const v=oldViews.find(a=>a.id===saved);if(!v)return;
    const box=el(top,'div','','qe-confirm');
    remove.disabled=true;
    el(box,'span','Remove “'+v.name+'”? Quantities will stay in Workbench.');
    btn(box,'Cancel',()=>{box.remove();remove.disabled=false;});
    btn(box,'Remove view',async()=>{
      guard();const copy=structuredClone(ctx.snapshot());
      copy.workspace.explorations=copy.workspace.explorations.filter(a=>a.id!==v.id);
      await ctx.change(copy,ctx.selected,'Remove analysis view');openExplorer(ctx);
    });
  });
  btn(top,'Refresh',()=>openExplorer(ctx,{id:object,saved,scope:scope.value,revision:runs.value}));
  const pages=el(main,'div','','qe-pages');
  const content=el(main,'div','','qe-content');
  const pageButtons={};
  const refresh=()=>openExplorer(ctx,{id:object});
  function tab(id){
    content.oninput=null;
    activeTab=id;
    for(const [k,b] of Object.entries(pageButtons))b.setAttribute('aria-pressed',String(id===k));
    content.replaceChildren();content.scrollTop=0;
    if(id==='plot')analysis();
    if(id==='properties')details();
    if(id==='links')connections();
    if(id==='send')destinations();
  }
  for(const [key,title] of Object.entries({plot:'Analyze',send:'Use quantity',properties:'Properties',links:'Connections'})){
    const b=pageButtons[key]=btn(pages,title,()=>tab(key));b.dataset.page=key;
  }
  const filter=input(left,'Find objects','objects','','search',{required:false,placeholder:'Name, type or ID'});
  const allKinds=[...new Set(r.find().map(objectKind))].sort();
  const kind=menu(left,'Class','class',{'':'All classes',...Object.fromEntries(allKinds.map(v=>[v,v]))});
  const source=menu(left,'Object','object',{});
  const sub=el(left,'div','','qe-info');
  const others=[...g.objects.values()].filter(n=>!n.op).map(n=>({id:n.id,label:r.label(n.id)}));
  const other=menu(left,'Relative to','partner',{'':'No partner',...byId(others)});
  const scope=menu(left,'Quantity sources','providerScope',{related:'Selected object',catalog:'All available outputs',studies:'Open study results ('+outputs.length+')',all:'All calculations',published:'Published results'},options.scope??'related');
  left.prepend(scope.parentElement);
  const runs=menu(left,'Last completed runs','studyRevision',{'':'All open studies',...Object.fromEntries(
    outputs.map(f=>[f.study.metadata.revision,f.study.metadata.domain+' · '+f.study.metadata.revision.slice(0,8)]))},options.revision??'');
  const find=input(left,'Find quantities','fields','','search',{required:false,placeholder:'Name, group or unit'});
  const picker=menu(left,'Quantities','field',{});picker.size=8;
  const pager=el(left,'div');
  const related=el(left,'div','','qe-related');
  related.hidden=true;
  const explain=note(left,'');
  const actions=bar(sidebar);
  const setY=btn(actions,'Set Y',()=>assign(false),'primary'),setX=btn(actions,'Set X',()=>assign(true));
  const inventory=btn(actions,'Export catalog…',()=>{
    const entries=filtered().map(entry);
    const columns={key:'Key',name:'Name',owner:'Owner',group:'Group',type:'Type',operation:'Operation',unit:'Unit',
      domain:'Domain',source:'Source',behavior:'Behavior',revision:'Revision',frame:'Frame',interpolation:'Interpolation',
      outside:'Outside span',gapSeconds:'Gap limit s',start:'Start UTC',end:'End UTC',quantity:'Original quantity',referenceOrbit:'Reference orbit'};
    const run=studyRun(p,'catalog',object,{partner,scope:scope.value,query:find.value,entries},[partner,...entries.map(e=>e.owner)]);
    openExport({title:'Quantity catalog',filename:'quantity-catalog',metadata:{run},rows:[
      Object.values(columns),...entries.map(e=>Object.keys(columns).map(key=>
        key==='start'||key==='end'?iso(e[key])+'Z':e[key]??''))]});
  });
  const entries=new WeakMap();
  function entry(f){
    if(!entries.has(f)){
      const owner=f.owner??object;
      entries.set(f,{...r.fieldMetadata({...f,owner}),key:f.key,owner});
    }
    return entries.get(f);
  }
  function replace(select,entries,wanted){
    select.replaceChildren(...entries.map(([k,v])=>new Option(v,k)));
    if([...select.options].some(o=>o.value===wanted))select.value=wanted;
    select.disabled=!select.options.length;
  }
  function populateObjects(selected){
    const matches=r.find(filter.value,kind.value);
    replace(source,matches.map(n=>[n.id,r.label(n.id)]),selected);
    if(!matches.length){
      sub.textContent='No matches. Clear the filters to browse again.';
      fields=[];other.disabled=true;populateFields();
      for(const k of ['properties','links'])pageButtons[k].disabled=true;
      if(['properties','links'].includes(activeTab))tab('plot');
      return;
    }
    for(const k of ['properties','links'])pageButtons[k].disabled=false;
    selectObject(source.value);
  }
  function selectObject(id){
    object=id;
    if(!r.items.has(id))return;
    const browsing=scope.value==='studies';
    for(const panel of [filter.parentElement,kind.parentElement,source.parentElement,sub,pageButtons.properties,pageButtons.links])
      panel.hidden=browsing;
    if(browsing&&['properties','links'].includes(activeTab))tab('plot');
    runs.parentElement.hidden=!browsing;
    const n=r.items.get(id);sub.textContent=objectKind(n)+' · '+id;
    other.disabled=!['related','catalog'].includes(scope.value)||!g.objects.has(id)||!!n.op;
    if(other.value===id)other.value='';
    partner=other.disabled?'':other.value;
    if(scope.value==='related')fields=r.quantities(id,partner);
    else if(scope.value==='catalog')fields=r.available(id,partner);
    else if(browsing)fields=outputs.filter(f=>!runs.value||f.study.metadata.revision===runs.value);
    else {
      fields=[];
      for(const node of g.lab.nodes){
        if(scope.value==='published'&&!node.origin&&!node.external&&node.op!=='measurements')continue;
        fields.push({key:'component:'+node.id,caption:r.label(node.id),unit:g.unit(node.id),node:g.items.get(node.id),
          group:node.origin?.domain??(node.external?'External':objectKind(g.items.get(node.id))),
          description:[node.origin?.quantity,node.params.source,node.params.frame,node.params.interpolation,node.origin?.revision].filter(Boolean).join(' · ')});
      }
    }
    const study=scope.value==='related'&&n.type==='experiment'&&!fields.length;
    related.hidden=!study;
    for(const panel of [find.parentElement,picker.parentElement,explain,actions])panel.hidden=study;
    other.parentElement.hidden=study||browsing;
    if(study){
      related.replaceChildren();
      el(related,'h4','Referenced objects');
      const refs=r.links(id);
      if(!refs.length)note(related,'This configuration has no upstream objects.');
      for(const ref of refs)btn(related,r.label(ref),()=>jump(ref),'wide').disabled=!r.items.has(ref);
      if(activeTab==='plot'||activeTab==='send')tab('properties');
    }
    populateFields();
    if(activeTab==='properties'||activeTab==='links')tab(activeTab);
  }
  function filtered(){
    const query=find.value.toLowerCase().trim();
    if(!query)return fields;
    const search=query.split(/\s+/);
    return fields.filter(f=>{
      const basic=[display(f),f.group,f.unit,f.key,f.description].join(' ').toLowerCase();
      let more;
      return search.every(k=>basic.includes(k)||['catalog','studies'].includes(scope.value)&&
        (more??=Object.values(entry(f)).join(' ').toLowerCase()).includes(k));
    });
  }
  function populateFields(first=0){
    const matches=filtered();
    inventory.hidden=!['catalog','studies'].includes(scope.value);inventory.disabled=!matches.length;
    const size=250,groupMap=new Map(),prev=picker.value;
    reportPager(pager,'quantities',matches.length,size,first,populateFields);
    const page=matches.slice(first,first+size);
    picker.replaceChildren();
    for(const field of page){
      let group=groupMap.get(field.group);
      if(!group){group=el(picker,'optgroup');group.label=field.group;groupMap.set(field.group,group);}
      const title=display(field);
      const option=new Option(title+(field.unit&&!title.endsWith(' · '+field.unit)?' · '+field.unit:''),field.key);
      option.title=display(field)+' · '+field.description;group.append(option);
    }
    picker.value=page.some(f=>f.key===prev)?prev:page.find(f=>f.node.id===object)?.key??page[0]?.key??'';
    showField();
  }
  const picked=()=>fields.find(f=>f.key===picker.value);
  function showField(){
    const f=picked();
    setY.disabled=setX.disabled=!f;
    explain.textContent=f?f.group+' · '+f.description:scope.value==='studies'&&!outputs.length?
      'Run a study, leave its window open, then refresh this list.':'No matching quantities. Try another search or source.';
    if(f){
      const v=entry(f);
      if(f.study)explain.textContent+=' · Last completed run. Saving captures this quantity.';
      explain.textContent+=' · '+v.type+' · '+v.behavior+' · '+v.interpolation+' · '+v.revision+
        ' · '+iso(v.start)+' → '+iso(v.end)+' UTC'+(v.referenceOrbit?' · '+v.referenceOrbit:'');
    }
  }
  picker.onchange=showField;picker.ondblclick=()=>assign(false);
  source.onchange=()=>{find.value='';selectObject(source.value);};
  scope.onchange=runs.onchange=()=>{
    find.value='';
    if(!source.value){filter.value=kind.value='';populateObjects(object);}
    else selectObject(object);
  };
  filter.oninput=kind.onchange=()=>populateObjects(object);
  other.onchange=()=>selectObject(object);
  find.oninput=()=>populateFields();
  const config={name:'',kind:'line',sampling:'',start:p.start,end:p.end,step:defaults.stepSeconds,eventStep:defaults.eventStep,
    bins:20,digits:3,quantile:95,color:'#77dfd1',color2:'#ffbc73',join:false,width:2,radius:3,scale:'count',interval:''};
  const reset=structuredClone(config);
  function sampler(f){
    if(f?.study&&f.node.op==='measurements')return f.study.metadata;
    return sampleSource(f?.node,g.items)?.params;
  }
  function studySpan(){
    config.sampling=sampler(y)?.interpolation==='exact'?'y':sampler(x)?.interpolation==='exact'?'x':'';
    const samples=[y,x].filter(f=>f?.study&&f.node.op==='measurements').map(f=>f.study.metadata);
    if(!samples.length)return;
    const primary=samples.find(s=>s.interpolation==='exact')??samples[0];
    const start=Math.max(p.start,...samples.map(s=>s.start));
    const end=Math.min(p.end,...samples.map(s=>s.end));
    if(primary.gapSeconds>=.1&&primary.gapSeconds<=86400){
      config.step=primary.gapSeconds;
    }
    if(start<end){config.start=start;config.end=end;}
    else {config.start=p.start;config.end=p.end;}
  }
  function assign(secondary){
    if(!picked())return;
    if(secondary){
      x=picked();config.kind='scatter';config.xPart='magnitude';config.xUnit=fieldUnit(x);
      delete config.xFrame;delete config.xReference;
      config.left=config.right=undefined;
      if(!saved||config.sampling==='x')studySpan();
    }else{
      y=picked();config.part='magnitude';config.unit=fieldUnit(y);config.low=config.high=undefined;
      delete config.frame;delete config.reference;
      if(!saved)config.name=caption(display(y));
      studySpan();
    }
    clearPlot();tab('plot');
  }
  function jump(id){
    if(id.startsWith('@analysis:')){load(id.slice(10));return;}
    scope.value='related';filter.value=kind.value=find.value='';populateObjects(id);
  }
  async function editor(){
    guard();
    const n=r.items.get(object);
    if(object==='@scenario')return ctx.properties(null);
    if(n.type==='view'){
      if(object.startsWith('@comparison:')){
        const pane=ctx.monitorScenes?.panes[Number(object.slice(12))];
        if(!pane||pane.view.name!==n.effective.name||pane.view.camera.view!==n.effective.camera.view)
          throw Error('This comparison changed. Reopen the explorer or choose settings on the window.');
        ctx.monitorScenes.edit(pane);w.close();return;
      }
      await ctx.ui.editView(n.effective.id);ctx.toggle('inspect',true);w.close();return;
    }
    if(object==='@link'){
      ctx.signalView(p.records.find(rec=>rec[0]===p.workspace.link.satelliteId),true);
      ctx.toggle('inspect',true);w.close();return;
    }
    if(n.domain){
      if(n.owner&&g.items.has(n.owner))ctx.pick(n.owner);
      if(n.domain==='pnt'||n.domain==='clock'){
        const {openPnt}=await import('./pnt.mjs');
        return openPnt(ctx,null,n.domain==='pnt'?n.effective.id:undefined,n.domain==='clock'?n.effective.id:undefined);
      }
      return ctx.command(n.domain);
    }
    if(n.type==='experiment')return object.startsWith('@analysis:')?load(object.slice(10)):ctx.command(({spectrum:'rfSpectrum',rfStudy:'rfStudy',rfOperations:'rfOperations'})[object.slice(1)]);
    ctx.pick(object);
    if(['vehicleBus','vehicleValue','vehicleAxis'].includes(n.op))return ctx.command('vehicleSystems');
    return ctx.properties(object);
  }
  function details(){
    const d=r.describe(object);
    el(content,'h3',d.caption);
    const tools=bar(content);
    btn(tools,'Edit properties…',editor,'primary');
    btn(tools,'Export schema…',()=>openExport({title:d.caption,filename:'schema-'+d.id,rows:r.exportRows(d.id),
      metadata:{id:d.id,revision:d.revision,source:d.source,inputFrame:d.inputFrame,outputFrame:d.outputFrame,validity:d.validity,ports:d.ports,inputs:d.inputs,usedBy:d.users}}));
    if(g.items.has(object))btn(tools,'Locate in tree',()=>{ctx.pick(object);ctx.toggle('tree',true);});
    const data=el(content,'dl','','qe-meta');
    for(const [key,val] of Object.entries({Class:d.kind,Revision:d.revision,Owner:d.owner&&r.label(d.owner),Source:d.source,...(d.inputFrame?
      {'Input at epoch':d.inputFrame,'Propagated state':d.outputFrame}:{Frame:d.frame}),'Epoch · UTC':iso(d.epoch??p.start),
      'Study inputs':d.axes.join(', '),'Statistics':Object.values(d.outputStatistics??{}).join(', ')}))if(val){
      el(data,'dt',key);el(data,'dd',val);
    }
    note(content,iso(d.validity.start)+' to '+iso(d.validity.end)+' UTC · '+d.validity.context);
    if(d.provider){
      const v=d.provider;
      note(content,[v.domain,v.quantity,v.behavior,v.interpolation,v.referenceOrbit,v.revision].filter(Boolean).join(' · '));
      if(r.items.get(v.source))btn(tools,'Open source study',()=>jump(v.source));
    }
    if(d.pathLimits.length){
      const limits=el(content,'details');el(limits,'summary','Effective path limits');
      for(const row of d.pathLimits)note(limits,row.name+' · '+row.summary);
    }
    if(d.unresolved.length)el(content,'p','Unresolved inputs · '+d.unresolved.join(', '),'sd-warning');
    const q=input(content,'Filter settings','setting','','search',{required:false});
    const target=el(content,'div','','qe-table');
    const draw=()=>{
      const rows=d.properties.filter(f=>[f.path,f.label,f.unit,f.value,f.reference].join(' ').toLowerCase().includes(q.value.toLowerCase()));
      target.replaceChildren();
      const table=el(target,'table'),head=el(table,'tr');
      for(const k of ['Parameter','Applied value','Unit','Limits or connection'])el(head,'th',k);
      const batch=start=>{
        for(const f of rows.slice(start,start+100)){
          const tr=el(table,'tr');
          const key=el(tr,'td',f.label);el(key,'small',f.path);
          const value=numberText(f.value);
          el(tr,'td',value.length>175?value.slice(0,172)+'…':value);
          el(tr,'td',f.unit??'');
          const cell=el(tr,'td',f.driver?'Driven by '+r.label(f.driver):f.reason??f.reference??'');
          if(!cell.textContent&&(f.min!=null||f.max!=null))cell.textContent=(f.min??'−∞')+' … '+(f.max??'∞');
          const field=fields.find(a=>a.key==='input:'+f.path.replace(/^(settings|params)\./,'')||a.key==='property:'+f.path);
          if(field)btn(cell,'Use as Y',()=>{find.value='';populateFields();picker.value=field.key;assign(false);});
        }
        if(start+100<rows.length){
          const more=btn(target,'Next 100 settings',()=>{more.remove();batch(start+100);});
        }
      };
      batch(0);
    };
    q.oninput=draw;draw();
  }
  function connections(){
    const d=r.describe(object);
    el(content,'h3',d.caption);
    const tools=bar(content);
    const depth=menu(tools,'Trace','depth',{direct:'Direct connections',all:'All upstream and downstream'});
    if(g.items.has(object))btn(tools,'Dependency diagram',()=>ctx.docs.diagram(object));
    const body=el(content,'div','','qe-links');
    function draw(){
      body.replaceChildren();const data=[['From','From ID','To','To ID','Direction']];
      for(const reverse of [false,true]){
        const side=el(body,'div');
        el(side,'h4',reverse?'Used by':'Inputs');
        const ids=r.links(object,reverse,depth.value==='all');
        if(!ids.length)note(side,'None');
        for(const key of ids){
          const ports=d.ports.filter(o=>o.ref===key).map(o=>o.port);
          const name=r.label(key);
          const link=btn(side,name,()=>jump(key),'wide');
          link.disabled=!r.items.has(key);
          el(link,'small',ports.length?ports.join(', ')+' · '+key:key);
          data.push([d.caption,object,name,key,reverse?'Downstream':'Upstream']);
        }
      }
      exportBtn.disabled=data.length<2;exportBtn.onclick=()=>openExport({title:d.caption,filename:'connections',rows:data});
    }
    const exportBtn=btn(tools,'Export connections…',()=>{});depth.onchange=draw;draw();
  }
  let worker;
  function clearPlot(){
    generation++;last=null;render=null;worker?.terminate();worker=null;
    status();
  }
  const startState=()=>{
    const n=r.items.get(object);
    if(!n)return;
    y=(scope.value==='studies'?picked():undefined)??fields.find(f=>f.node.id===object)??fields.find(f=>n.channels?.includes(f.node.id))??
      fields.find(f=>f.key==='field:altitude')??fields[0];
    if(y){config.name=caption(display(y));config.unit=fieldUnit(y);config.part='magnitude';studySpan();}
  };
  const asField=id=>{
    const node=g.objects.get(id);return node&&{node,caption:r.label(id),key:'component:'+id,unit:g.unit(id)};
  };
  function load(id){
    clearPlot();
    const v=oldViews.find(o=>o.id===id);
    saved=store.value=v?.id??'';remove.disabled=!v;
    x=y=undefined;
    for(const k of Object.keys(config))delete config[k];
    Object.assign(config,reset);
    if(v){
      y=asField(v.y);x=v.x?asField(v.x):undefined;
      Object.assign(config,v);
      config.start??=p.start;config.end??=p.end;
    }else startState();
    tab('plot');
    if(v&&y)run();
  }
  store.onchange=()=>load(store.value);
  function named(host){
    const n=input(host,'Analysis name','name',config.name);
    n.maxLength=100;n.oninput=()=>config.name=n.value;
    return n.parentElement;
  }
  function describeSelected(host){
    const legend=el(host,'div','','qe-channels');
    for(const [f,role] of [[y,'Y'],[x,'X']])if(f){
      const row=el(legend,'div');el(row,'b',role);el(row,'span',display(f));
      if(f.node.type==='vector')vectorFields(row,role);
      const u=fieldUnit(f);
      if(u)bindMenu(row,'Unit',role==='Y'?'unit':'xUnit',Object.fromEntries([...new Set([u,...compatibleUnits(u)])].map(k=>[k,k])));
      if(role==='X')btn(row,'×',()=>{x=null;config.xUnit='';config.kind='line';clearPlot();tab('plot');}).title='Remove X';
    }
  }
  function vectorFields(row,role){
    const [part,frame,ref]=role==='Y'?['part','frame','reference']:['xPart','xFrame','xReference'];
    const coords=[...g.items.values()].filter(n=>n.record||n.point);
    const frames=Object.fromEntries(Object.keys(componentFrames).filter(key=>
      !frameReferenceIssue(key,g.items.get('earth'))||coords.some(n=>!frameReferenceIssue(key,n))).map(key=>[key,key]));
    config[frame]??='TEME';
    const axes=bindMenu(row,'Vector',part,{magnitude:'Magnitude',x:'X',y:'Y',z:'Z'},refresh);
    const basis=bindMenu(row,'Frame',frame,frames,refresh);
    const reference=menu(row,'Reference object',ref,{});
    reference.onchange=()=>{config[ref]=reference.value;invalidate();};
    function refresh(){
      const key=basis.value,relative=!!frameReferenceIssue(key,g.items.get('earth'));
      basis.parentElement.hidden=axes.value==='magnitude';
      reference.parentElement.hidden=basis.parentElement.hidden||!relative&&!['ITRF','ECEF'].includes(key);
      const available=reference.parentElement.hidden?[]:coords.filter(n=>!frameReferenceIssue(key,n)&&(relative||n.record));
      const choices={...(!relative&&{earth:'Earth · scenario'}),...byId(available)};
      reference.replaceChildren(...Object.entries(choices).map(([k,name])=>new Option(name,k)));
      const preferred=config[ref]??object;
      if(Object.hasOwn(choices,preferred))reference.value=preferred;
      config[ref]=reference.value;
      basis.title=componentFrames[key];
      const labels={RIC:['Radial','In-track','Cross-track'],VNB:['Velocity','Normal','Binormal'],
        ENU:['East','North','Up'],FRD:['Forward','Right','Down'],LVLH:['Along','−Normal','Nadir']}[key];
      for(const [i,k] of ['X','Y','Z'].entries())axes.options[i+1].text=labels?k+' · '+labels[i]:k;
    }
    refresh();
  }
  function invalidate(){
    clearPlot();
    const area=content.querySelector('.qe-preview');
    if(area){area.replaceChildren();note(area,'Settings changed. Choose Run to update the view.');}
    const stop=content.querySelector('[data-stop]');if(stop)stop.hidden=true;
  }
  function bindMenu(host,title,key,opts,callback){
    const n=menu(host,title,key,opts,config[key]);
    n.onchange=()=>{config[key]=n.value;invalidate();callback?.();};return n;
  }
  function bindInput(host,title,key,type='number',opts={}){
    const date=type==='datetime-local',v=config[key];
    const n=input(host,title,key,date?iso(v):v??'',type,opts);
    n.oninput=()=>{
      config[key]=type==='number'||date?(n.value===''?undefined:n.valueAsNumber):n.value;
      invalidate();
    };
    return n;
  }
  function prepare(yOnly=false){
    guard();
    if(!y)throw Error('Choose a quantity for Y.');
    if(!config.step||!config.eventStep||![config.start,config.end].every(Number.isSafeInteger))throw Error('Choose valid start, end and sample intervals.');
    const draft=analysisDraft(ctx.snapshot(),g);
    const prepared=draft.view({...config,id:saved,kind:yOnly?'line':config.kind,...yOnly&&{sampling:''}},y,yOnly?null:x);
    return {draft,prepared};
  }
  function problem(error){status(error.message,true);}
  function run(){
    try{
      clearPlot();const token=generation;
      const {prepared}=prepare();
      const frozen=[y,x].filter(f=>f?.study&&f.node.op==='measurements').map(f=>f.study.metadata);
      if(Math.max(config.start,...frozen.map(v=>v.start))>Math.min(config.end,...frozen.map(v=>v.end)))
        throw Error('The selected run, time interval and axes have no common samples. Check their UTC ranges or adjust the scenario interval.');
      const stop=content.querySelector('[data-stop]');
      if(stop)stop.hidden=false;
      status('Sampling locally…');
      worker=labWorker();
      const done=()=>{
        worker?.terminate();worker=null;
        if(stop)stop.hidden=true;
      };
      worker.onerror=()=>{if(generation===token){done();status('Analysis worker unavailable. Reopen the tool and retry.',true);}};
      worker.onmessage=({data})=>{
        if(generation!==token)return;
        done();
        try{
          guard();
          if(data.error)throw Error(data.error);
          const d=prepared.definition,m=sampleSummary(data.result,d);
          const run=captureRun(prepared.transient,prepared.graph,prepared.report.id,
            {kind:'exploration',sampleSeconds:d.step,eventStep:d.eventStep,selection:prepared.report.selection});
          last={m,d,run};status(m.eligible.length.toLocaleString()+' valid '+(d.kind==='scatter'?'pairs':'samples')+' / '+m.rows.length.toLocaleString()+' · rev '+run.revision);
          if(activeTab==='plot'){
            renderResult();
            // Reveal the complete graph without displacing the search list
            // or scrolling the rest of the scene. Narrow panes scroll as one.
            const chart=content.querySelector('.qe-preview svg');
            if(chart&&content.scrollHeight>content.clientHeight){
              const box=content.getBoundingClientRect(),bounds=chart.getBoundingClientRect();
              const bottom=content.querySelector('.qe-stats')?.getBoundingClientRect().bottom??bounds.bottom;
              content.scrollTop+=Math.min(bounds.top-box.top,Math.max(0,bottom-box.bottom+8));
            }
          }
        }catch(e){problem(e);}
      };
      const source=prepared.transient;
      worker.postMessage({compute:getCompute(),project:{...source,workspace:{...source.workspace,desk:undefined}},serial:token,request:{id:prepared.report.id}});
    }catch(e){problem(e);}
  }
  const onclose=new MutationObserver(()=>{
    if(!root.isConnected){clearPlot();onclose.disconnect();}
  });onclose.observe(ctx.root,{childList:true});onclose.observe(w.shell,{childList:true});
  function analysis(){
    render=null;
    if(!y){note(content,'Choose an object and select a quantity on the left. Use Set Y to begin.');return;}
    named(content);
    describeSelected(content);
    const toolbar=bar(content);
    bindMenu(toolbar,'Display','kind',charts,()=>tab('plot'));
    const times={'':'Fixed step'};
    if(sampler(y))times.y='Y sample times';
    if(sampler(x))times.x='X sample times';
    if(!Object.hasOwn(times,config.sampling))config.sampling='';
    if(times.y||times.x)bindMenu(toolbar,'Sample at','sampling',times,()=>tab('plot'));
    bindInput(toolbar,'Sample · s','step','number',{min:.1,max:86400}).disabled=!!config.sampling;
    const settings=el(content,'details');el(settings,'summary','Time, filters & style');
    const a=pair(settings);
    bindInput(a,'Start · UTC','start','datetime-local',{step:'.001'});
    bindInput(a,'End · UTC','end','datetime-local',{step:'.001'});
    const b=pair(settings);
    bindMenu(b,'Restrict to','interval',{'':'All times',...Object.fromEntries([...g.objects.values()].filter(isEvent).map(n=>[n.id,r.label(n.id)]))});
    bindInput(b,'Event search · s','eventStep','number',{min:.1,max:86400});
    const c=pair(settings);
    bindInput(c,'Main color','color','color');bindInput(c,'Cursor / high color','color2','color');
    bindInput(c,'Decimal places','digits','number',{min:0,max:12});
    bindInput(c,'Percentile','quantile','number',{min:0,max:100});
    bindInput(c,'Y lower · optional','low','number',{required:false});
    bindInput(c,'Y upper · optional','high','number',{required:false});
    if(config.kind==='scatter'){
      bindInput(c,'X lower · optional','left','number',{required:false});
      bindInput(c,'X upper · optional','right','number',{required:false});
      bindInput(c,'Point radius','radius','number',{min:.5,max:10});
    }
    if(config.kind==='line'){
      bindInput(c,'Line width','width','number',{min:.5,max:8});
      const box=input(c,'Connect gaps','join','','checkbox',{checked:config.join,required:false});
      box.onchange=()=>{config.join=box.checked;invalidate();};
    }
    if(config.kind==='histogram'){
      bindInput(toolbar,'Bins','bins','number',{min:1,max:300});
      bindMenu(toolbar,'Scale','scale',{count:'Count',percent:'Percent',density:'Density'});
    }
    if(config.kind==='scatter'&&!x)note(content,'Select another quantity and choose Set X. It can come from a different object.');
    const row=bar(content);
    btn(row,'Run',run,'primary').id='qe-run';
    const stop=btn(row,'Stop',()=>{clearPlot();status('Stopped.');stop.hidden=true;});
    stop.dataset.stop='1';stop.hidden=!worker;
    btn(row,saved?'Update view':'Save view',()=>publish('save')).id='qe-save';
    if(saved)btn(row,'Save as new',()=>publish('save',{},true));
    btn(row,'Open report',()=>publish('report'));
    const area=el(content,'div','','qe-preview');
    if(last)renderResult();else note(area,'Run a preview without modifying the scenario. Save view adds it to this project.');
  }
  function renderResult(){
    const host=content.querySelector('.qe-preview');host.replaceChildren();
    const {d,m}=last;
    if(!m.rows.length)note(host,'No timestamps match the selected interval.');
    const num=v=>Number.isFinite(v)?v.toFixed(d.digits):v??'—';
    const units=m.y.unit??'';
    if(!m.eligible.length)note(host,'No valid samples. Check data validity, interval gates and timestamps.');
    else if(!['stats','table'].includes(d.kind))render=analysisPlot(host,m,d,t=>ctx.seek(t));
    const table=rows=>{
      const container=el(host,'div','','qe-table');
      const grid=el(container,'table');
      for(const [i,row] of rows.entries()){
        const tr=el(grid,'tr');
        for(const value of row)el(tr,i?'td':'th',i?num(value):value);
      }
      return container;
    };
    if(d.kind==='table'){
      const page=bar(host);let first=1,pane;
      const prev=btn(page,'Previous',()=>{first-=50;draw();});
      const counter=el(page,'small');
      const next=btn(page,'Next',()=>{first+=50;draw();});
      function draw(){
        prev.disabled=first<=1;next.disabled=first+50>=m.raw.length;
        counter.textContent=first+'–'+Math.min(first+49,m.rows.length)+' / '+m.rows.length;
        pane?.remove();pane=table([m.raw[0],...m.raw.slice(first,first+50)]);
        for(const [i,tr] of [...pane.querySelectorAll('tr')].slice(1).entries()){
          tr.tabIndex=0;tr.onclick=()=>ctx.seek(m.rows[first-1+i][0]);tr.onkeydown=e=>{if(e.key==='Enter')tr.click();};
        }
      }
      draw();
    }else if(d.kind==='stats')table(m.statRows);
    else if(m.stats.count){
      const stats=el(host,'div','','qe-stats');
      for(const [title,v] of [['Min',m.stats.min],['Mean',m.stats.mean],['Max',m.stats.max],['P'+d.quantile,m.stats.percentile]]){
        const cell=el(stats,'div');el(cell,'small',title);el(cell,'strong',num(v));
      }
    }
    note(host,'Y · '+(units||'unitless')+' · '+m.stats.missing+' missing. Each valid sample has equal weight. '+
      (d.kind==='histogram'?'Bounds limit the displayed bins. Percentages use all valid Y samples.':
      d.kind==='scatter'?'Statistics include all valid Y samples. Select a point to seek.':d.kind==='line'?'Select the curve to seek.':''));
    const tools=bar(host);
    const src=menu(tools,'Export source','exportSource',{plot:'Current view',raw:'All samples',stats:'Sample statistics'});
    btn(tools,'Export…',()=>openExport({title:d.name,filename:d.name,rows:({plot:m.data,stats:m.statRows,raw:m.raw})[src.value],
      visual:src.value==='plot'?render?.svg:null,metadata:runExport(last.run,m.eligible.length?'current':'unavailable',
        {scenario:p.name,definition:d,selection:src.value})})).id='qe-export';
  }
  function destinations(){
    if(!y){note(content,'Select a quantity and choose Set Y to begin.');return;}
    const nameField=named(content);
    describeSelected(content);
    const routes=quantityDestinations(y.node);
    if(!routes){note(content,'Choose a scalar, vector, condition or interval as Y.');return;}
    const using=menu(content,'Destination','destination',routes,options.destination);
    const panel=el(content,'div','','qe-destination'),row=bar(content);
    let read,reviewed;
    const apply=btn(row,'Apply',()=>publish(using.value,read(),false,reviewed),'primary');apply.id='qe-apply';
    const preview=btn(row,'Show script',()=>{
      try{
        guard();
        if(!reviewed){
          const {draft,prepared}=prepare(using.value==='annotation');
          reviewed=publishAnalysis(draft,prepared,using.value,read());
        }
        const program=quantityProgram(g.lab,reviewed);
        if(!program.commands.length){status('This quantity is already in the Workbench. No project edit is needed.');return;}
        code.value=JSON.stringify(program,null,2);recipe.hidden=false;
        status();code.focus();code.select();
      }catch(e){resetPreview();problem(e);}
    });
    btn(row,'Calculation builder…',()=>ctx.builder({subject:object}));
    const recipe=el(content,'div','','qe-recipe');
    note(recipe,'Replay on the original project before applying these edits. Includes required data and definitions. Review before sharing. Opening results and pinning the timeline are separate actions.');
    const code=el(recipe,'textarea');code.readOnly=true;code.rows=6;code.setAttribute('aria-label','Project edits in JSON');
    btn(recipe,'Copy commands',()=>copyCommands(code,status));
    function resetPreview(){recipe.hidden=true;code.value='';reviewed=null;}
    content.oninput=event=>{if(!recipe.contains(event.target))resetPreview();};
    content.onchange=event=>{
      if(event.target.closest('.qe-channels')&&['map','trade'].includes(using.value))using.onchange();
    };
    function fieldsForDestination(){
      const key=using.value;
      nameField.hidden=key==='annotation';
      resetPreview();preview.hidden=key==='trade';
      panel.replaceChildren();apply.textContent=titles[key];apply.disabled=false;read=()=>({});
      const unit=config.unit||fieldUnit(y)||'1';
      const direction={gte:'At least',lte:'At most'};
      if(config.interval&&!['report','threshold'].includes(key))note(panel,'Only during '+r.label(config.interval)+'. Outside this interval values are excluded, including in derived quantities.');
      const coords=[...g.items.values()].filter(n=>n.record||n.point);
      if(key==='quantity')note(panel,'Keep the scalar as a reusable Workbench component. Vector components and event flags follow the source at every time.');
      if(key==='report')note(panel,'Creates a report using the current sample times, Y and optional X. A scatter view uses X as the horizontal axis.');
      if(key==='formula'){
        note(panel,'Use a for Y'+(x?', b for X':'')+' and t for elapsed seconds. Trigonometric angles use degrees. For additional variables choose Calculation builder.');
        const f=input(panel,'Expression','formula','a');
        const policy=menu(panel,'Unit policy','policy',{checked:'Validate dimensional consistency',manual:'Use raw values'});
        const u=input(panel,'Result unit','outputUnit',unit);
        read=()=>({formula:f.value,policy:policy.value,outputUnit:u.value});
      }
      if(key==='threshold'){
        const relation=menu(panel,'Condition','relation',{...direction,between:'Inside bounds'});
        const limit=input(panel,'Threshold · '+unit,'limit',0,'number');
        const upper=input(panel,'Upper bound · '+unit,'upper',1,'number');
        relation.onchange=()=>upper.parentElement.hidden=relation.value!=='between';relation.onchange();
        note(panel,'This creates an event across the scenario. If you selected a time filter, the event is intersected with that interval.');
        read=()=>({relation:relation.value,limit:limit.valueAsNumber,upper:upper.valueAsNumber});
      }
      if(key==='map'||key==='trade'){
        let prep;
        try{prep=prepare().prepared;}catch(e){apply.disabled=true;note(panel,e.message);return;}
        const graph=prep.graph,upstream=graph.walk(prep.definition.y);
        if(prep.definition.interval)for(const k of graph.walk(prep.definition.interval))upstream.add(k);
        if(key==='map'){
          const points=coords.filter(n=>n.point&&upstream.has(n.id));
          if(!points.length){
            note(panel,'Spatial analysis varies a ground point used by Y. Choose a relative quantity such as elevation, or use a calculation that depends on a location.');
            apply.disabled=true;return;
          }
          const target=menu(panel,'Vary this location','pointId',byId(points));
          const stat=menu(panel,'Reduction','stat',{instant:'Instantaneous at cursor',min:'Minimum',mean:'Mean',max:'Maximum'});
          const region=pair(panel),fields={};
          for(const k of ['south','north','west','east','spacing'])fields[k]=input(region,k[0].toUpperCase()+k.slice(1)+' · °',k,1,'number');
          const heights=input(region,'Altitudes · km','heights','0');
          target.onchange=()=>{
            const {latitude:a,longitude:b,heightKm:h}=graph.items.get(target.value).point;
            Object.entries({south:Math.max(-90,a-5),north:Math.min(90,a+5),west:(b+535)%360-180,east:(b+545)%360-180}).forEach(([k,v])=>fields[k].value=Number(v.toFixed(6)));
            heights.value=h??0;
          };
          target.onchange();
          note(panel,'Reductions use the full scenario with a '+config.step+' s sample step. Instantaneous maps follow the timeline.');
          read=()=>({pointId:target.value,stat:stat.value,heights:list(heights.value),...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.valueAsNumber]))});
        }else{
          const axes=r.study().inputs.filter(f=>!f.internal&&f.type==='number'&&upstream.has(f.node));
          if(!axes.length){apply.disabled=true;note(panel,'No editable upstream quantities. Choose a design with a numeric input to vary.');return;}
          const axis=menu(panel,'Input to vary','axis',Object.fromEntries(axes.map((f,i)=>[i,f.label])));
          const levels=input(panel,'Trial values · comma separated','levels','');
          axis.onchange=()=>{
            const a=axes[axis.value],v=a.value,step=a.integer?1:Math.abs(v)*.1||1;
            levels.value=[...new Set([v-step,v,v+step].filter(t=>t>=(a.min??-Infinity)&&t<=(a.max??Infinity)).map(t=>+t.toPrecision(10)))].join(', ');
          };
          axis.onchange();
          const pairRow=pair(panel);
          const stat=menu(pairRow,'Statistic','stat',{mean:'Time mean',min:'Minimum',max:'Maximum',rms:'RMS',initial:'Initial',final:'Final'});
          const dir=menu(pairRow,'Objective','direction',{max:'Maximize',min:'Minimize'});
          const relation=menu(pairRow,'Limit','relation',{'':'No limit',...direction});
          const limit=input(pairRow,'Limit · '+unit,'limit',0,'number');
          relation.onchange=()=>limit.parentElement.hidden=!relation.value;relation.onchange();
          note(panel,'This opens a full-scenario parameter study with these settings. Review the design bounds, add more measures or choose an optimizer there.');
          read=()=>({axis:axes[axis.value],levels:list(levels.value),stat:stat.value,direction:dir.value,relation:relation.value,limit:limit.valueAsNumber});
        }
      }
      if(key==='annotation'){
        const a=pair(panel);
        const viewer=menu(a,'Viewer','view',byId(p.workspace.views),p.workspace.activeView);
        const anchor=menu(a,'Position','anchor',anchors,'top-left');
        const label=input(a,'Caption','caption','','text',{placeholder:'Follow quantity name',required:false});
        const precision=input(a,'Decimal places','precision',2,'number',{min:0,max:15});
        precision.step=1;
        const ink=input(a,'Text color','ink','#e3f6ff','color');
        const unit=menu(a,'Units','showUnit',{yes:'Show',no:'Hide'});
        note(panel,'Shows Y at the viewer clock and enables on-screen text for this window. Edit the layout later in Graphics manager.');
        read=()=>({view:viewer.value,anchor:anchor.value,caption:label.value.trim(),ink:ink.value,precision:precision.valueAsNumber,unit:unit.value==='yes'});
      }
      if(key==='graphics'){
        if(!coords.length){apply.disabled=true;note(panel,'Add a spacecraft or location for a marker.');return;}
        const a=pair(panel);
        const viewer=menu(a,'Viewer','view',byId(p.workspace.views),p.workspace.activeView);
        const target=menu(a,'Marker','target',byId(coords),object);
        const effect=menu(a,'Effect','effect',{color:'Marker color',size:'Marker size',label:'Value label',visible:'Visibility',highlight:'Highlight'});
        const missing=menu(a,'Missing values','missing',{base:'Use inherited style',muted:'Muted gray',hide:'Hide'});
        const low=input(a,'Low · '+unit,'minValue',last?.m.stats.min??0,'number');
        const high=input(a,'High · '+unit,'maxValue',last?.m.stats.max??1,'number');
        const limit=input(a,'Threshold · '+unit,'limit',0,'number');
        const relation=menu(a,'Condition','relation',direction);
        const clock=menu(panel,'Evaluate at','time',{clock:'Scenario clock',epoch:'Epoch',start:'Start'});
        const c=pair(panel);
        bindInput(c,'Low color','color','color');bindInput(c,'High color','color2','color');
        effect.onchange=()=>{
          for(const n of [low,high])n.parentElement.hidden=!['size','color'].includes(effect.value);
          for(const n of [limit,relation])n.parentElement.hidden=!['visible','highlight'].includes(effect.value);
        };effect.onchange();
        read=()=>({target:target.value,view:viewer.value,effect:effect.value,missing:missing.value,
          low:low.parentElement.hidden?0:low.valueAsNumber,high:high.parentElement.hidden?1:high.valueAsNumber,
          limit:limit.valueAsNumber,relation:relation.value,time:clock.value});
      }
    }
    using.onchange=()=>{fieldsForDestination();preview.disabled=apply.disabled;};using.onchange();
  }
  async function publish(action,values={},fork=false,reviewed=null){
    try{
      guard();
      let next,prepared;
      if(reviewed)next=resumePublication(ctx.snapshot(),reviewed);
      else{
        const plan=prepare(action==='annotation');prepared=plan.prepared;
        if(fork)prepared.definition.id='view-'+crypto.getRandomValues(new Uint32Array(2)).join('-');
        next=publishAnalysis(plan.draft,prepared,action,values);
      }
      if(action==='save'||quantityChanged(g.lab,next))
        await ctx.change(next.project,next.id,action==='save'?'Save analysis view':titles[action],{workspace:next.workspaceEdit});
      else ctx.pick(next.id);
      if(action==='save')return openExplorer(ctx,{saved:prepared.definition.id});
      w.close();
      if(action==='map'||action==='report')await ctx.run({id:next.id});
      if(action==='trade')await ctx.trade(false,next.recipe);
      if(action==='threshold')ctx.pin(next.id);
      if(action==='formula'||action==='quantity')await ctx.run({id:next.id,stepSeconds:config.step});
    }catch(e){problem(e);}
  }
  let stale=false;
  w.sync=t=>{
    if(g!==ctx.graph){
      if(!stale){stale=true;clearPlot();status('Scenario changed. Refresh to use its applied properties.',true);}
    }else render?.sync?.(t);
  };
  populateObjects(options.id??ctx.selected??p.records.map(a=>'sat:'+a[0])[0]??'@scenario');
  load(options.saved??'');
  if(options.page==='send'&&y?.node.id===object)tab('send');
  else if(['properties','links'].includes(options.page))tab(options.page);
  else if(!related.hidden&&!options.saved)tab('properties');
  return w;
}
