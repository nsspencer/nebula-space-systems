import {createScenario,listScenarios,openScenario,importScenario,exportScenario,newId} from './scenarios.mjs';
import {bodyProfiles} from './attitude-history.mjs';
import {downloadJSON} from './mission.mjs';
import {layerEnabled,supportsStudioLayer,activeWindow,resultTypes,visibleRecords,markerSettings} from './workspace-view.mjs';
import {iso} from './studio-plot.mjs';
import {operations} from './component-catalog.mjs';
import {trajectoryBounds} from './trajectory.mjs';
import {coverageEstimate} from './coverage.mjs';
import {readFields,restoreFields} from './studio-workspace.mjs';
import {displayEditor} from './workspace-markers.mjs';
import {catalogProposal,pinProposal,liveContext,describeCapture} from './catalog-freeze.mjs';

const utc=t=>new Date(t).toISOString().slice(0,-1);
const timeOf=field=>Date.parse(field.value+'Z');
const titleList=items=>Object.fromEntries(items.map(o=>[o.id,o.name]));
export function workspaceUI(ctx) {
  const {el,btn,handle,select,input,get,head,inspector:host,say,projects,flight,commit,snapshot,pick,form,trade,mobile,toggle}=ctx;
  const project=()=>ctx.project;
  const subtitle=(text,parent=host)=>el(parent,'h3',text,'st-type');
  const action=(label,fn,id,primary=false,parent=host)=>{
    const button=btn(parent,label,fn,'wide'+(primary?' primary':''));
    if(id)button.id='st-'+id;
    return button;
  };
  const bar=parent=>el(parent,'div','','st-actions');
  function submit(parent,label,apply,cancel=ctx.inspect,alternate) {
    const row=bar(parent);
    el(row,'button',label,'primary').type='submit';
    if(alternate){
      const b=btn(row,alternate,()=>{if(parent.reportValidity())return apply(false);});
      b.title='Save the result definition in this project without computing it. Use Open result when ready.';
    }
    if(cancel)btn(row,'Cancel',cancel);
    parent.onsubmit=handle(e=>{e.preventDefault();return apply();});
  }
  function dates(parent,p) {
    const name=input(parent,'Scenario name','name',p.name,'text',{maxLength:80});
    const epoch=input(parent,'Epoch · UTC','epoch',utc(p.epoch),'datetime-local',{step:.001});
    const start=input(parent,'Start · UTC','start',utc(p.start),'datetime-local',{step:.001});
    const end=input(parent,'Stop · UTC','end',utc(p.end),'datetime-local',{step:.001});
    const span=el(parent,'div','','st-span');
    const duration=el(span,'output');
    const choices=[1,6,12,24,48,168,336,720,2160,8760].map(hours=>{
      const b=btn(span,hours>=168?(hours/24)+' d':hours+' h',()=>{
        end.value=utc(timeOf(start)+hours*3600000);
        end.dispatchEvent(new Event('input',{bubbles:true}));
      });
      b.title='Set stop to '+hours+' hours after start';
      return {hours,b};
    });
    function describe(){
      const ms=timeOf(end)-timeOf(start);
      const valid=Number.isSafeInteger(ms)&&ms>=60000;
      for(const {hours,b} of choices){
        b.disabled=!Number.isFinite(new Date(timeOf(start)+hours*3600000).getTime());
        b.setAttribute('aria-pressed',String(ms===hours*3600000));
      }
      const parts=[ms>=86400000&&Math.floor(ms/86400000)+' d',ms%86400000>=3600000&&Math.floor(ms/3600000%24)+' h',
        ms%3600000>=60000&&Math.floor(ms/60000%60)+' min',ms%60000!==0&&ms%60000/1000+' s'];
      duration.textContent=valid?'Duration · '+parts.filter(Boolean).join(' ')+
        (ms>604800000?' · Check orbit validity and pinned data dates for the full period.':''):
        'Choose a stop time at least one minute after the start.';
      duration.classList.toggle('st-invalid',!valid);
      end.setCustomValidity(valid?'':duration.textContent);
    }
    start.oninput=end.oninput=describe;
    describe();
    let last=p.epoch;
    epoch.onchange=()=>{
      const next=timeOf(epoch);
      if(!Number.isFinite(next))return;
      if(timeOf(start)===last&&Number.isFinite(timeOf(end))) {
        end.value=utc(timeOf(end)+next-last);
        start.value=utc(next);
      }
      last=next;
      describe();
    };
    return ()=>({name:name.value,epoch:timeOf(epoch),start:timeOf(start),end:timeOf(end),extended:timeOf(end)-timeOf(start)>604800000});
  }
  async function library(parent) {
    subtitle('Saved in this browser',parent);
    const filter=el(parent,'input');
    filter.hidden=true;filter.type='search';filter.placeholder='Find saved scenarios';
    filter.setAttribute('aria-label',filter.placeholder);
    const rows=el(parent,'div','','st-files');
    try {
      const saved=await listScenarios();
      if(!saved.length)el(rows,'p','No saved scenarios here yet.');
      for(const row of saved) {
        const open=action(row.name,async()=>ctx.openProject(await openScenario(row.id)),null,false,rows);
        el(open,'small','Saved '+iso(row.updatedAt).slice(0,16)+' UTC');
        open.title=row.name+' · Starts '+iso(row.start)+' UTC';
      }
      if(saved.length>4){
        filter.hidden=false;
        const empty=el(rows,'p','No matching scenarios.');empty.hidden=true;
        filter.oninput=()=>{
          const term=filter.value.trim().toLowerCase();
          for(const b of rows.querySelectorAll('button'))b.hidden=!b.title.toLowerCase().includes(term);
          empty.hidden=!!rows.querySelector('button:not([hidden])');
        };
      }
    } catch(err) {el(rows,'p',err.message);}
    function chooseProject(){
      const file=el(parent,'input');file.hidden=true;file.type='file';file.accept='.ofp,.json,application/json';
      file.oncancel=()=>file.remove();
      file.onchange=handle(async()=>{
        const data=file.files[0];file.remove();
        if(!data)return;
        if(/\.ofp$/i.test(data.name)||await data.slice(0,4).text()==='OFP1'){
          return (await import('./portable-dialog.mjs')).portableDialog(ctx,{file:data});
        }
        let study;
        const project=importScenario(await data.text(),{onStudy:s=>study=s});
        await ctx.openProject(project,true,study);
      });
      file.click();
    }
    action('Import scenario JSON…',chooseProject,'import',false,parent);
    action('Open portable project…',chooseProject,'open-portable',false,parent);
  }
  function start() {
    const launch=get('launch');
    launch.replaceChildren();
    const jump=el(launch,'nav','','st-jump');
    const main=el(launch,'div','','st-new');
    el(main,'small','Nebula Space Systems   /   Analysis','st-type');
    el(main,'h2','New scenario');
    const form=el(main,'form');form.id='st-create';
    const t=Math.floor(Date.now()/60000)*60000;
    const read=dates(form,{name:'Untitled scenario',epoch:t,start:t,end:t+86400000});
    el(form,'p','New spacecraft use this epoch by default. Changing it moves the analysis period while the start matches the epoch.');
    submit(form,'Create scenario',async()=>{
      const fields=read();
      await ctx.openProject(createScenario({...fields,time:fields.start,workspace:{}}),true);
    },null);
    if(ctx.liveSelection){
      const live=ctx.liveSelection;
      const review=el(main,'div');
      const show=action('Review live selection · '+live.record[1],()=>{
        if(!form.reportValidity())return;
        const fields=read(),copy=createScenario({...fields,time:fields.start,workspace:{}});
        review.replaceChildren();
        preview(review,catalogProposal(copy,live),async proposal=>{
          await ctx.openProject(pinProposal(copy,proposal),true);pick('sat:'+live.record[0]);
        },()=>review.replaceChildren(),true);
      },'preview-live',false,main);
      main.insertBefore(show,review);
      form.addEventListener('input',()=>review.replaceChildren());
    }
    const side=el(launch,'div','','st-open');
    btn(main,'Connect AI',ctx.showAutomation).id='st-start-automation';
    btn(main,'Run workflow',ctx.showWorkflow).id='st-workflow-start';
    // The disconnected packager strips external hrefs from the shell.
    const repository=document.querySelector('.mission-home .repo-link[href]');
    if(repository)main.append(repository.cloneNode(true));
    jump.setAttribute('aria-label','Scenario options');
    for(const [label,section] of [['New scenario',main],['Open & examples',side]]){
      section.tabIndex=-1;
      btn(jump,label,()=>{section.focus({preventScroll:true});section.scrollIntoView({block:'start'});});
    }
    if(project())action('Resume '+project().name,ctx.resume,null,true,side);
    ctx.recovery.launch(side);
    void library(el(side,'div'));
    const templates=el(side,'div');
    import('./studio-workspace.mjs').then(m=>m.startTemplates(ctx,templates)).catch(()=>{});
    subtitle('Example scenarios',side);
    const search=el(side,'input');search.type='search';
    search.placeholder='Find an example by topic';search.setAttribute('aria-label',search.placeholder);
    const list=el(side,'div','','st-examples');
    for(const [id,key,label,summary] of [
      ['demo','aurora','Explore Aurora','Constellation, coverage and reports'],
      ['tidewatch','tidewatch','Explore Tidewatch','Imaging mission with two maneuvers'],
      ['fleet-study','tidewatch-fleet-study','Tidewatch fleet study','Trade studies with cameras and ground stations'],
      ['systems','systems','Spacecraft systems','Pointing, power, temperature and fuel'],
      ['meridian-year-demo','meridian-year','Meridian annual mission','365 days of weather, maneuver control, lifetime and verification'],
      ['meridian-planning-demo','meridian-planning','Meridian service trade','Compare ground stations, array commands and outages over 30 days'],
      ['meridian-flight-demo','meridian-flight','Meridian flight dynamics','Three-axis attitude, coupled forces and GNSS faults'],
      ['meridian-network-demo','meridian-network','Meridian ground network','Two spacecraft competing for shared stations'],
      ['integrated-demo','integrated','Mission engineering','Meridian · spacecraft, clocks, payload, delivery and verification'],
      ['pnt-demo','pnt','Navigation and timing','GNSS fixes, clock holdover and time transfer'],
      ['meridian-demo','meridian','Meridian antenna trade','GNSS reception, body attitude and structural shadows'],
      ['radiation-demo','radiation','Radiation environment','Seven orbits, shielding and design life'],
      ['sable','sable','Sable RF survey','Antenna design and receiver performance'],
      ['sable-system','sable-system','Sable shared receiver','Compare signals on one receiver'],
      ['kestrel','kestrel','Kestrel calibration','Compare 12 antenna designs'],
      ['rf-lab','aster-rf','Aster RF laboratory','Antenna patterns, spectrum and uncertainty']
    ]){
      const b=action(label+'  ↗',()=>ctx.demo(key),id,false,list);
      b.setAttribute('aria-label',b.textContent);b.title=summary;
      el(b,'small',summary);
    }
    const empty=el(list,'p','No examples match. Try another topic.');empty.hidden=true;
    search.oninput=()=>{
      const terms=search.value.trim().toLowerCase().split(/\s+/);
      for(const b of list.querySelectorAll('button'))b.hidden=!terms.every(term=>b.textContent.toLowerCase().includes(term));
      empty.hidden=!!list.querySelector('button:not([hidden])');
    };
    const status=el(side,'p');status.id='st-launch-status';status.setAttribute('role','alert');
    if(!mobile())form.elements.namedItem('name').select();
  }
  function scenario(recovered) {
    const p=project();
    head('Scenario properties','Scenario');
    const f=el(host,'form');f.id='st-dates';
    const read=dates(f,p);
    const mask=input(f,'Default minimum elevation · °','mask',p.mask,'number',{min:0,max:89.999});
    restoreFields(f,recovered?.data?.values);
    const draft=ctx.recovery.track('scenario','Scenario properties',f,()=>({values:readFields(f)}),recovered);
    submit(f,'Apply changes',async()=>{
      const next=snapshot(),dates=read();
      await commit({...next,...dates,mask:mask.valueAsNumber,time:next.time<dates.start||next.time>dates.end?dates.start:next.time});
      draft.clear();
    },()=>{draft.clear();ctx.inspect();});
    action('Go to epoch',()=>ctx.seek(p.epoch)).disabled=p.epoch<p.start||p.epoch>p.end;
    subtitle('Files');
    action('New or open scenario…',ctx.newProject,'library');
    action('Save a copy',()=>ctx.save(true),'copy');
    const privacy=el(host,'fieldset');
    const full=checkbox(privacy,'Include locations, study data and views',false);
    action('Preview portable project…',async()=>(await import('./portable-dialog.mjs')).portableDialog(ctx,{full:full.checked}),'portable');
    action('Export scenario JSON ↓',()=>downloadJSON(exportScenario(snapshot(),{includePrivate:full.checked}),p.name),'export');
    el(host,'p','Both formats default to orbits only. Names remain visible. Include study data to retain pointing programs and linked hardware. Choose a portable project for large studies and checkpoints.');
    if(p.science){
      el(host,'p','Including study data also shares all Custom Analysis source, parameters, input snapshots and run history.');
      if(p.science.runs.some(r=>r.outputs.length))
        action('Share selected results…',async()=>(await import('./portable-dialog.mjs')).portableDialog(ctx,{resultsOnly:true}),'portable-results');
    }
  }
  function home() {
    const p=project();
    head(p.name,'Analysis scenario');
    el(host,'p','Epoch   '+iso(p.epoch)+' UTC\n'+p.records.length+' spacecraft  ·  '+p.targets.length+' locations');
    action('Insert object…',insert,'insert-object',true);
    action('Build analysis',()=>ctx.builder(),'build-home');
    action('Scenario properties',()=>ctx.command('scenario'));
    subtitle('Workspace');
    action('Analysis tools',analysis);
    action('Viewer windows',views);
    action('Plots & results',results);
    action('New or open scenario…',ctx.newProject);
  }
  function insert() {
    head('Insert','Scenario objects');
    action('Choose class and method…',()=>ctx.command('object'),'class-picker',true);
    action('Insert child…',()=>ctx.command('child'),'child-picker');
    subtitle('Spacecraft');
    action('Design spacecraft…',()=>vehicle(),'vehicle');
    action('From live catalog…',catalog,'catalog');
    if(ctx.liveSelection)action('Review live selection · '+ctx.liveSelection.record[1],()=>reviewCatalog(null,ctx.liveSelection),'preview-selection');
    subtitle('Ground & collections');
    action('Location',()=>location(),'location');
    action('Group',()=>form('group'));
    subtitle('Analysis');
    action('Coverage definition',()=>coverage(),'add-coverage');
    action('Calculation',()=>ctx.builder(),'build-insert');
    action('Custom formula',()=>ctx.builder({op:'calculate'}));
    action('Analysis template  ↗',()=>form('template'));
    subtitle('Visualization');
    action('Viewer window',()=>viewForm());
    action('Plot or results table',results);
  }
  function analysis() {
    head('Calculations','Analysis');
    action('Analysis Workbench',()=>ctx.command('workbench'),'workbench',true);
    const tools=el(host,'div','','st-calc-actions');
    action('Build analysis',()=>ctx.builder(),'build',false,tools);
    action('Custom formula',()=>ctx.builder({op:'calculate'}),'formula',false,tools);
    action('My tools',()=>ctx.builder({library:true}),'tools',false,tools);
    action('Dependencies',()=>ctx.command('dependencies'),null,false,tools);
    subtitle('Operation library');
    const search=input(host,'Find an operation','operationSearch','','search',{placeholder:'Name, group or unit',required:false});
    const type=select(host,'Output type','operationType',{all:'All outputs',scalar:'Scalar',vector:'Vector',condition:'Condition',interval:'Interval'},'all');
    const info=el(host,'small','','st-op-count');info.setAttribute('role','status');
    const list=el(host,'div','','st-operations');
    const groups=new Map();
    for(const [op,def] of Object.entries(operations)) {
      if(def.internal||['formula','expression'].includes(op))continue;
      if(!groups.has(def.group))groups.set(def.group,[]);
      groups.get(def.group).push({op,...def,words:[op,def.group,def.label,def.unit,def.description,def.type].join(' ').toLowerCase()});
    }
    const rows=[...groups].sort(([a],[b])=>a.localeCompare(b));
    const expanded=new Set();
    function filter(){
      const terms=search.value.toLowerCase().trim().split(/\s+/);
      const searching=!!terms[0]||type.value!=='all';
      list.replaceChildren();let count=0;
      const term=terms.join(' ');
      const rank=d=>d.label.toLowerCase()===term||d.op.toLowerCase()===term?2:d.label.toLowerCase().startsWith(term)?1:0;
      const groups=rows.map(([group,items])=>{
        const matches=items.filter(d=>(type.value==='all'||d.type===type.value)&&terms.every(t=>d.words.includes(t)));
        if(term)matches.sort((a,b)=>rank(b)-rank(a));
        return [group,matches,matches.length?rank(matches[0]):-1];
      });
      if(term)groups.sort((a,b)=>b[2]-a[2]);
      for(const [group,matches] of groups){
        if(!matches.length)continue;
        const details=el(list,'details','','st-category');
        details.open=searching||expanded.has(group);
        details.ontoggle=()=>{if(!searching&&details.isConnected)details.open?expanded.add(group):expanded.delete(group);};
        el(details,'summary',group+' · '+matches.length);
        count+=matches.length;
        for(const d of matches){
          const b=action(d.label,()=>ctx.builder({op:d.op}),null,false,details);
          b.title=d.description||d.label;
          el(b,'small',[d.type,d.unit].filter(Boolean).join(' · '));
          b.setAttribute('aria-label',d.label);
        }
      }
      info.textContent=count?count+' operation'+(count===1?'':'s'):'No matches. Try All outputs or build a custom formula.';
      list.scrollTop=0;
    }
    search.oninput=type.onchange=filter;
    search.onkeydown=e=>{
      if(e.key==='Enter'&&search.value.trim()){e.preventDefault();list.querySelector('details[open] button')?.click();}
    };
    filter();
    subtitle('Analysis tools');
    action('Access…',()=>ctx.command('access'),'access');
    action('Reports & Graphs…',()=>ctx.command('report'),'report-manager');
    action('Coverage definitions',coverageList,'coverage');
    action('Parameter study',trade,'trade');
    action('Script console',ctx.consoleView);
    const examples=el(host,'details','','st-category');
    el(examples,'summary','Examples and templates');
    action('Analysis template  ↗',()=>form('template'),null,false,examples);
    action('Ground footprint',signalMenu,'signal-tools',false,examples);
  }
  async function pin(row,replace=false) {
    if(!row)throw new Error('This orbit is no longer available.');
    const next=snapshot();
    const index=next.records.findIndex(r=>r[0]===row[0]);
    if(index>=0&&!replace)return pick('sat:'+row[0]);
    next.records=next.records.slice();
    next.records[index<0?next.records.length:index]=row;
    next.selectedId=row[0];
    const bounds=trajectoryBounds(row);
    if(row[16]&&(next.time<bounds.start||next.time>bounds.end))next.time=Math.max(next.start,bounds.start);
    await commit(next,'sat:'+row[0]);
    if(!replace)flight().inspectRecord(row);
  }
  async function vehicle(record,recovered) {
    let draft;
    await projects.vehicle(snapshot(),record,async row=>{await pin(row,!!record);draft?.clear();});
    const form=document.getElementById('vehicle-form');
    if(!form)return;
    restoreFields(form,recovered?.data?.values);
    draft=ctx.recovery.track('vehicle',()=> 'Spacecraft · '+form.elements.vehicleName.value,form,
      ()=>({id:record?.[0],values:readFields(form)}),recovered);
    form.closest('dialog').addEventListener('close',draft.detach,{once:true});
  }
  function preview(parent,proposal,apply,cancel,create=false){
    const {state,evidence:r,record,comparisons}=proposal;
    const box=el(parent,'section','','st-freeze');
    el(box,'strong',record[1]+' · '+state);
    el(box,'p','NORAD '+record[0]+' · SGP4 · '+(typeof record[3]==='string'?'TLE':'OMM'));
    if(r.previous)el(box,'p','Pinned '+new Date(r.previous.epoch).toISOString()+' · '+r.previous.revision);
    for(const line of describeCapture(r))el(box,'div',line);
    subtitle('Propagation from element epoch',box);
    for(const c of comparisons){
      el(box,'div',iso(c.time)+' UTC · '+(c.elapsedS>=0?'+':'')+(c.elapsedS/3600).toFixed(2)+' h');
      if(r.previous)el(box,'div',c.delta?'Change in TEME · '+c.delta.km.toFixed(3)+' km · '+c.delta.mps.toFixed(3)+' m/s':'State comparison unavailable');
    }
    if(state==='older')el(box,'p','This feed is older than your pinned orbit. Replacing it rolls the orbit back.','sd-warning');
    el(box,'p','Pinning saves these orbital elements and observation details. Cloud images and lightning remain live display layers. No weather forecast is implied.');
    if(state!=='unchanged')action(create?'Create & pin selection':r.previous?'Replace pinned orbit':'Pin to scenario',()=>apply(proposal),'confirm-pin',true,box);
    else el(box,'p','The pinned orbit already matches. Nothing has changed.');
    action('Export proposal JSON',()=>downloadJSON(JSON.stringify(proposal,null,2),'catalog-'+record[0]),'export-proposal',false,box);
    action('Cancel',cancel,'cancel-pin',false,box);
    box.scrollIntoView({block:'nearest'});
  }
  async function reviewCatalog(id,selection){
    const original=project(),live=selection??await projects.proposal(id);
    if(!live.record)throw Error('No current elements available. Saved elements remain unchanged.');
    const data=live.context?live:{...live,context:liveContext({weather:flight().weather,lightning:flight().flashes,displayTime:ctx.time()})};
    const {record}=data,old=original.records.find(r=>r[0]===record[0]);
    const library=old?await import('/assets/satellite.mjs'):null;
    if(project()!==original)throw Error('Scenario changed. Review the selection again.');
    head(old?'Review refresh':'Review selection','Live catalog');
    const next=snapshot();
    preview(host,catalogProposal(next,data,library),async proposal=>{
      if(project().start!==next.start||project().end!==next.end)throw Error('Scenario period changed. Review the selection again.');
      await commit(pinProposal(snapshot(),proposal),'sat:'+record[0]);
      if(!old)flight().inspectRecord(record);
    },old?ctx.inspect:catalog);
    host.scrollTop=0;
  }
  function catalog() {
    head('Catalog','Insert spacecraft');
    const filter=input(host,'Satellite name or NORAD ID','query','','search');
    filter.id='st-search';
    el(host,'p','Insert a snapshot of the current elements. Later catalog updates stay in Live.');
    const rows=el(host,'div');
    let request=0;
    filter.oninput=handle(async()=>{
      const key=++request;
      const items=await projects.find(filter.value);
      if(key!==request||!filter.isConnected)return;
      rows.replaceChildren();
      if(!items.length)el(rows,'p','No matching spacecraft.');
      for(const item of items) {
        const b=action(item.name,()=>reviewCatalog(item.id),null,false,rows);
        el(b,'small','NORAD '+item.id+'  ·  '+item.orbit);
      }
    });
    filter.focus();filter.oninput();
  }
  function location(point,onInsert,recovered) {
    head(point?'Location properties':'New location','Ground');
    const f=el(host,'form');f.id='st-location-form';
    const name=input(f,'Name','label',point?.label??'Location '+(project().targets.length+1),'text',{maxLength:60});
    const lat=input(f,'Latitude · °','latitude',point?.latitude??'','number',{min:-90,max:90});
    const lon=input(f,'Longitude · °','longitude',point?.longitude??'','number',{min:-180,max:180});
    const h=input(f,'Height above ellipsoid · m','height',(point?.heightKm??0)*1000,'number',{min:-500,max:100000});
    restoreFields(f,recovered?.data?.values);
    const draft=ctx.recovery.track('location',()=> 'Location · '+name.value,f,
      ()=>({id:point?.id,values:readFields(f)}),recovered);
    action('Pick on Earth',()=>projects.pick(p=>{
      if(p) { lat.value=p.latitude.toFixed(6);lon.value=p.longitude.toFixed(6);draft.touch(); }
    }),'pick-location',false,f);
    submit(f,point?'Apply changes':'Insert location',async()=>{
      const next=snapshot(),id=point?.id??newId();
      next.targets=next.targets.slice();
      next.targetIndex=point?next.targets.findIndex(t=>t.id===id):next.targets.length;
      const target={id,label:name.value,latitude:+lat.value,longitude:+lon.value,heightKm:+h.value/1000};
      next.targets[next.targetIndex]=target;
      await commit(next,'point:'+id);
      draft.clear();
      if(onInsert)onInsert(id);else flight().focusLocation(target);
    },()=>{draft.clear();ctx.inspect();});
  }
  function checkbox(parent,label,checked) {
    const field=el(parent,'label');
    const c=el(field,'input');c.type='checkbox';c.checked=checked;
    el(field,'span',label);
    return c;
  }
  function graphics(n) {
    const f=el(host,'form');f.id='st-graphics';
    const current=project(),view=activeWindow(current);
    const style=markerSettings(current,n.id,view,'base',n.record??null);
    subtitle('Graphics',f);
    el(f,'small','Object defaults across windows. Only edited properties change. Projection and window overrides can take priority.');
    const options=el(f,'fieldset');
    const visible=checkbox(options,'Visible',style.visible);
    const label=checkbox(options,'Show name',style.label);
    const color=input(f,'Marker color','color',style.color,'color');
    submit(f,'Apply graphics',async()=>{
      const next=snapshot();
      const delta={};
      if(visible.checked!==style.visible)delta.visible=visible.checked;
      if(label.checked!==style.label)delta.label=label.checked;
      if(color.value.toLowerCase()!==style.color.toLowerCase())delta.color=color.value;
      if(!Object.keys(delta).length)return;
      next.workspace.graphics[n.id]={...next.workspace.graphics[n.id],...delta};
      await commit(next,n.id,{visual:true});
    },null);
    btn(f,'Inspect style history…',()=>ctx.command('graphics',n.id));
  }
  function remove(n) {
    const label=({point:'location',satellite:'spacecraft',coverage:'definition',output:'result'})[n.type];
    action('Remove '+label,()=>ctx.command('remove'));
  }
  function properties(n,afterSummary) {
    const r=n.record;
    const info=el(host,'dl');
    function pair(k,v){el(info,'dt',k);el(info,'dd',String(v));}
    if(r) {
      pair(r[16]?'Source':'NORAD',r[16]?.kind??r[0]);
      pair('Propagation',r[16]?.provider??'SGP4');
      if(typeof r[3]==='number') {
        pair('Mean motion',r[3].toFixed(5)+' rev/d');
        pair('Inclination',r[5].toFixed(3)+'°');
        pair('Eccentricity',r[4].toFixed(6));
      }
      if(r[16]){pair('Model',r[16].model??'Auto');pair('Attitude',bodyProfiles[r[16].attitude]??'Automatic');}
      el(host,'p','Elements   '+iso(r[2])+' UTC');
      afterSummary?.();
      if(r[16])action('Edit spacecraft…',()=>vehicle(r),'edit-vehicle');
      else {
        if(r[13])pair('Operator',r[13]);
        if(r[14])pair('Orbit',r[14]);
        if(r[15]?.length)pair('Purpose',r[15].join(', '));
        action('Design editable copy…',()=>{
          const copy=r.slice(0,16);
          copy[0]=undefined;
          copy[1]=(r[1]+' copy').slice(0,80);
          copy.push({kind:typeof r[3]==='string'?'tle':'omm',model:'auto',attitude:'auto'});
          return projects.vehicle(snapshot(),copy,row=>pin(row));
        },'clone-vehicle',true);
        const receipt=project().catalogPins?.[r[0]];
        if(receipt){
          const details=el(host,'details','','st-freeze');
          el(details,'summary','Pinned · '+iso(receipt.observed)+' UTC');
          for(const line of describeCapture(receipt))el(details,'div',line);
          if(receipt.previous)el(details,'div','Previous orbit · '+receipt.previous.revision);
          action('Export capture JSON',()=>downloadJSON(JSON.stringify({record:r,evidence:receipt},null,2),'capture-'+r[0]),'export-capture',false,details);
        }else el(host,'p','Legacy pin · capture time and weather unknown.');
        action('Review catalog refresh…',()=>reviewCatalog(r[0]),'review-refresh');
      }
    } else {
      pair('Latitude',n.point.latitude.toFixed(5)+'°'); pair('Longitude',n.point.longitude.toFixed(5)+'°');
      pair('Height',+(n.point.heightKm*1000).toFixed(3)+' m');
      afterSummary?.();
      action('Edit location',()=>location(n.point),'edit-location',true);
    }
    const visible=markerSettings(project(),n.id).visible&&activeWindow(project()).layers[r?'satellites':'locations'];
    if(!visible)el(host,'p','Hidden in this window. Check graphics and window layers.');
    const controls=bar(host);
    controls.classList.add('sd-object-controls');
    action('Focus in window',()=>{
      if(r)flight().inspectRecord(r);else flight().focusLocation(n.point);
      if(mobile())toggle('inspect',false);
    },'focus',false,controls).disabled=!visible;
    action('Use in calculation →',()=>ctx.builder({subject:n.id}),'use-input',false,controls);
    if(r)action('Ground footprint',()=>ctx.signalView(r),'signals',false,controls).disabled=!visible;
    if(r)action('Fly alongside  ↗',async()=>{
      flight().inspectRecord(r);
      await flight().rideSelected();
      if(flight().camera.view!=='ride')throw new Error('Ride unavailable at this time. Check the trajectory window.');
      if(mobile())toggle('inspect',false);
    },'ride',false,controls).disabled=!visible;
    graphics(n);
    remove(n);
  }
  function coverage(id,sensorId,recovered) {
    let draft;
    const read=projects.coverage(snapshot(),id,async next=>{
      await commit(next,'coverage:'+next.activeCoverageId);draft?.clear();
    },sensorId,recovered?.data?.definition);
    const form=document.getElementById('mission-study-options');
    if(!form)return;
    restoreFields(form,recovered?.data?.values);
    const capture=()=>{
      // Save the repeatable figures, constraints and sweep as a definition.
      // Invalid intermediate fields still have a raw recovery path.
      try{return {id,sensorId,definition:read()};}
      catch{return {id,sensorId,values:readFields(form)};}
    };
    draft=ctx.recovery.track('coverage',()=> 'Coverage · '+document.getElementById('study-name').value,form,capture,recovered);
    function action(e){if(e.target.closest('button'))draft.touch();}
    form.addEventListener('click',action);
    form.closest('dialog').addEventListener('close',()=>{
      form.removeEventListener('click',action);draft.detach();
    },{once:true});
  }
  function signalMenu() {
    head('Footprint & signals','Live geometry');
    const rows=visibleRecords(project());
    if(!rows.length) {
      el(host,'p','Insert a spacecraft or make one visible in this window.');
      action('Insert…',insert);action('Window properties',views);return;
    }
    const choose=select(host,'Spacecraft','source',Object.fromEntries(rows.map(r=>[r[0],r[1]])),flight().record?.[0],true);
    el(host,'p','Show the instantaneous ground footprint and choose a receiver to plot one-way delay or Doppler.');
    action('Show footprint',()=>ctx.signalView(rows.find(r=>r[0]===choose.value)),'show-signal',true);
  }
  function coverageList() {
    head('Coverage','Analysis');
    action('＋ Coverage definition',()=>coverage(),'insert-coverage',true);
    action('Ground footprint',signalMenu,'signal-coverage');
    el(host,'p','Choose assets, locations or a grid, constraints and figures of merit for each definition.');
    for(const d of project().coverageDefinitions??[])action(d.name,()=>pick('coverage:'+d.id));
    if(project().coverageDefinitions?.length)action('Insert plot or table',()=>outputForm());
  }
  function coverageProperties(n) {
    const d=n.definition,p=project(),s=d.settings;
    const assets=s.assets?new Set(n.members.map(m=>m.recordId)).size:d.assetIds?.length??p.records.length;
    const targets=d.targetIds?.length??p.targets.length;
    const region=s.grid?(s.grid.polygon?'Polygon':'Global')+' · '+s.grid.spacing+'° grid · '+
      (s.grid.mode==='refined'?'refined':s.stepSeconds+' s samples'):'Named targets · refined';
    el(host,'p',assets+' spacecraft · '+targets+(targets===1?' target':' targets')+'\n'+region+
      '\n'+s.mask+'° elevation · '+(s.assets?s.requiredCount+' of '+n.capacity+' contributors by '+s.countBy+'\n'+n.members.map(m=>m.name).join(' · '):
        s.sensorId?ctx.graph.items.get(s.sensorId)?.name:s.attitude==='track'?'tracking':s.attitude+' '+s.halfCone+'° half-cone')+
      (d.window?'\n'+iso(d.window.start)+' – '+iso(d.window.end)+' UTC':'\nScenario period'));
    if(s.grid){
      const cost=coverageEstimate({...s,start:d.window?.start??p.start,end:d.window?.end??p.end,assetCount:s.assets?n.members.length:assets});
      if(cost)el(host,'p',cost.count.toLocaleString()+' cells · '+cost.checks.toLocaleString()+' nominal checks\nEst. memory '+cost.memoryLabel,cost.large?'sd-warning':'');
    }
    if((n.capacity??assets)<s.requiredCount||(!targets&&!s.grid)){
      el(host,'p',(n.capacity??assets)<s.requiredCount?'Select at least '+s.requiredCount+' contributors or adjust Required count.':
        'Select a location or choose a grid before running coverage.');
    }
    action('Edit definition…',()=>coverage(d.id),'edit-coverage',true);
    action('Run coverage & trades…',()=>projects.openStudy(snapshot(),d.id),'study');
    action('Parameter study…',()=>trade(),'coverage-parameters');
    subtitle('Figures of merit');
    for(const f of d.figures)action(f.name+' · '+f.statistic,()=>pick('figure:'+d.id+':'+f.id));
    const existing=p.workspace.outputs.filter(o=>o.coverageId===d.id);
    if(existing.length){
      subtitle('Open result');
      for(const o of existing)action(o.name,()=>{pick('output:'+o.id);return ctx.run({id:'output:'+o.id});});
    }
    subtitle('Insert result');
    for(const [kind,label] of Object.entries(resultTypes))action(label,()=>outputForm(kind,d.id),'output-'+kind);
    remove(n);
  }
  function results() {
    head('Plots & results','Results');
    action('Reports & Graphs…',()=>ctx.manager('reports',{reportId:ctx.selected}),'report-manager');
    action('Report styles…',()=>ctx.manager('styles',{reportId:ctx.selected}),'styles');
    action('Build result',()=>ctx.builder(),'build-result',true);
    const items=[...ctx.graph.items.values()].filter(n=>['report','grid','output'].includes(n.type));
    if(items.length) {
      subtitle('Open result');
      for(const n of items)action(n.name,()=>{pick(n.id);return ctx.run({id:n.id});});
    }
    subtitle('Insert');
    action('Time plot',()=>ctx.builder({view:'plot'}),'report');
    action('Data table',()=>ctx.builder({view:'table'}),'table');
    action('Event intervals',()=>ctx.builder({view:'events'}),'events');
    action('Spatial map',()=>ctx.builder({view:'map'}),'grid');
    action('Coverage plot, map or table',()=>outputForm(),'new-output');
    el(host,'p','Reports include plots, tables and event intervals. Select any calculation in the tree to plot it directly.');
  }
  function outputForm(kind='curve',source,prior,figureId,recovered) {
    const defs=project().coverageDefinitions??[];
    head(prior?'Result properties':'Insert coverage result','Results');
    if(!defs.length) {
      el(host,'p','Create a coverage definition to supply the data for this result.');
      action('＋ Coverage definition',()=>coverage(),null,true);return;
    }
    const f=el(host,'form');f.id='st-output-form';
    const def=select(f,'Coverage definition','source',titleList(defs),source,true);
    const type=select(f,'Display','kind',resultTypes,kind);
    const slot=el(f,'div');
    const name=input(f,'Name','name',prior?.name??'','text',{maxLength:100});
    let figure,last='';
    function rename(){
      const d=defs.find(d=>d.id===def.value);
      const label=figure?figure.selectedOptions[0].textContent+' map':resultTypes[type.value];
      const base=(label+' · '+d.name).slice(0,100);
      const used=new Set(project().workspace.outputs.filter(o=>o.id!==prior?.id).map(o=>o.name));
      let auto=base;
      for(let i=2;used.has(auto);i++)auto=base.slice(0,94)+' ('+i+')';
      if(!name.value.trim()||name.value===last)name.value=auto;
      last=auto;
    }
    const update=()=>{
      const d=defs.find(d=>d.id===def.value);
      slot.replaceChildren();
      figure=type.value==='map'?select(slot,'Figure of merit','figure',titleList(d.figures),figureId,true):null;
      if(figure)figure.onchange=()=>{figureId=figure.value;rename();};
      rename();
    };
    def.onchange=type.onchange=update;update();
    restoreFields(f,recovered?.data?.values);
    const draft=ctx.recovery.track('output',()=> 'Coverage result · '+name.value,f,
      ()=>({id:prior?.id,kind:type.value,source:def.value,figureId:figure?.value,values:readFields(f)}),recovered);
    submit(f,prior?'Apply & open':'Insert & open',async(open=true)=>{
      const next=snapshot(),id=prior?.id??newId();
      const output={id,kind:type.value,coverageId:def.value,name:name.value,figureId:figure?.value};
      const rows=next.workspace.outputs;
      if(prior)rows[rows.findIndex(o=>o.id===id)]=output;else rows.push(output);
      await ctx.changeOutput(next,'output:'+id,prior?'Edit coverage result':'Insert coverage result');
      draft.clear();
      if(open)await ctx.run({id:'output:'+id});
    },()=>{draft.clear();ctx.inspect();},prior?'Apply only':'Insert only');
  }
  function outputProperties(n) {
    const d=project().coverageDefinitions.find(d=>d.id===n.coverageId);
    const f=d.figures.find(f=>f.id===n.figureId);
    el(host,'p',resultTypes[n.kind]+(f?' · '+f.name+' '+f.unit:''));
    if(f&&d.settings.grid?.polygon)el(host,'p','The gold outline marks the region. A cell counts in full when its center falls inside.');
    action('Open result',()=>ctx.run({id:n.id}),'run',true);
    action('Edit result…',()=>outputForm(n.kind,n.coverageId,n.output,n.figureId));
    subtitle('From this definition');
    for(const [kind,label] of Object.entries(resultTypes)){
      if(kind===n.kind&&kind!=='map')continue;
      const siblings=project().workspace.outputs.filter(o=>o.id!==n.output.id&&o.coverageId===d.id&&o.kind===kind);
      for(const o of siblings)action(o.name,()=>{pick('output:'+o.id);return ctx.run({id:'output:'+o.id});});
      if(!siblings.length&&kind!=='map')action('＋ '+label,()=>outputForm(kind,d.id));
      if(kind==='map'){
        const pending=d.figures.filter(figure=>figure.id!==n.figureId&&!siblings.some(o=>o.figureId===figure.id));
        if(pending.length)action('＋ '+(pending.length===1?pending[0].name+' map':label),()=>outputForm(kind,d.id,null,pending[0].id));
      }
    }
    subtitle('Manage');
    remove(n);
  }
  function tabs() {
    const p=project(),row=get('tabs');
    row.replaceChildren();
    for(const v of p.workspace.views) {
      const active=v.id===p.workspace.activeView;
      const b=btn(row,v.name,()=>active&&flight().camera.view!=='ride'?viewForm(v):switchView(v.id));
      b.title=active?'Edit window properties or leave ride':'Switch window';
      b.setAttribute('aria-pressed',String(active));
      b.dataset.view=v.id;
    }
    btn(row,'＋',()=>viewForm()).setAttribute('aria-label','Add viewer window');
    const settings=btn(row,'View settings',views);
    settings.id='st-view-settings';settings.title='View settings for the active window';
    btn(row,'Camera…',()=>ctx.command('camera')).id='st-camera';
    btn(row,'Compare…',()=>ctx.command('compare')).id='st-compare';
    const signal=btn(row,'Footprint',()=>ctx.signalView(flight().record));
    signal.id='st-active-link';signal.hidden=true;
    const back=btn(row,'End ride',()=>switchView(p.workspace.activeView));back.id='st-end-ride';back.hidden=!flight().riding;
    const rotation=btn(row,'Object rotation…',()=>{
      document.getElementById('ride-motion').open=true;
      document.getElementById('orbit-sources').scrollTop=0;
    });
    rotation.id='st-ride-motion';rotation.hidden=back.hidden;
    rotation.setAttribute('popovertarget','orbit-sources');
    row.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  async function switchView(id) {
    const next=snapshot();
    next.workspace.activeView=id;
    await commit(next,ctx.selected,{visual:true});
    if(mobile()) {toggle('inspect',false);toggle('tree',false);}
  }
  function views() {viewForm(activeWindow(project()));}
  async function editView(id,recovered) {
    if(!id&&recovered)return viewForm(null,recovered.data.mode,recovered);
    if(!project().workspace.views.some(v=>v.id===id))throw Error('The selected window is no longer available.');
    if(activeWindow(project()).id!==id)await switchView(id);
    viewForm(activeWindow(project()),null,recovered);
  }
  function viewForm(v,initial,recovered) {
    const p=snapshot(),current=activeWindow(p);
    if(v)v=p.workspace.views.find(w=>w.id===v.id);
    head(v?'View settings':'New window',v?'Window · '+v.name:'Visualization');
    if(v) {
      const row=bar(host);
      btn(row,'Graphics manager…',()=>ctx.command('graphics'));
      if(flight().record&&!flight().riding)btn(row,v.camera.view==='map'?'Fit track':'Fit orbit',()=>flight().fitSelected()).id='st-fit-selected';
      btn(row,'＋ 3D Earth',()=>viewForm(null,'globe')).id='st-add-globe';
      btn(row,'＋ 2D map',()=>viewForm(null,'map')).id='st-add-map';
    }
    const f=el(host,'form');f.id='st-window';
    const mode=select(f,'Projection','view',{globe:'3D Earth',map:'2D map'},v?.camera.view??initial??'map');
    const title=t=>(t==='map'?'2D map':'3D Earth')+' '+(p.workspace.views.length+1);
    const name=input(f,'Window name','name',v?.name??title(mode.value),'text',{maxLength:80});
    const frame=select(f,'Reference frame','frame',{ecef:'Earth fixed · ECEF',eci:'Inertial · ECI'},v?.camera.inertial?'eci':'ecef');
    const display=displayEditor(f,{projection:()=>mode.value,
      vertexScene:()=>flight().vertexScene(),
      inspectReadouts:v?()=>flight().readouts(true,false,undefined,true):null,
      guidePeriod:project,viewerTime:()=>ctx.time(),
      inspectGuide:(shape,time,options)=>flight().inspectGeometry(shape,{...options,time,...(!v&&{view:current.id})}),
      geometryDraft:recovered?.data?.geometryDraft,
      layers:()=>Object.fromEntries(Object.entries(fields).filter(([,n])=>!n.parentNode.hidden).map(([key,n])=>[key,n.checked])),
      setLayers:values=>{for(const [key,n] of Object.entries(fields))if(Object.hasOwn(values,key))n.checked=values[key];},
      outputDraft:recovered?.data?.outputDraft,cameraChoices:()=>flight().cameraChoices(),capture:(...args)=>flight().exportPresentation(...args),data:(v??current).display,graph:ctx.graph,shapeCount:recovered?.data?.shapes,pathCount:recovered?.data?.paths,count:recovered?.data?.blocks});
    const layers=el(f,'fieldset');el(layers,'legend','Layers');
    const fields={};
    for(const [key,label] of Object.entries({satellites:'Spacecraft',locations:'Locations',labels:'Object names',track:'Selected orbit / track',trails:'Trails',borders:'Borders',grid:'Latitude / longitude grid',coasts:'Coastlines',states:'US state lines',moon:'Moon',stars:'Stars',night:'Day and night',clouds:'Current cloud layer',shadows:'Cloud shadows',lightning:'Live lightning'}))
      fields[key]=checkbox(layers,label,layerEnabled((v??current).layers,key));
    const update=()=>{
      const flat=mode.value==='map';
      if(!v)name.value=title(mode.value);
      frame.parentNode.hidden=flat;
      for(const [key,n] of Object.entries(fields))n.parentNode.hidden=!supportsStudioLayer(mode.value,key);
      display.refreshProjection();
    };
    mode.onchange=update;update();
    restoreFields(f,recovered?.data?.values);
    const draft=ctx.recovery.track('window',()=> 'Window · '+name.value,f,
      ()=>({id:v?.id,mode:mode.value,blocks:display.count(),paths:display.pathCount(),shapes:display.shapeCount(),geometryDraft:display.geometryDraft(),outputDraft:display.outputDraft(),values:readFields(f)}),recovered);
    el(f,'p','Weather is a current visual overlay. It does not reconstruct historical conditions or affect geometric analysis.');
    const id=v?.id??newId();
    function proposal(){
      const next=snapshot();
      const old=activeWindow(next);
      if(old.id!==current.id)throw Error('The active view changed. Reopen View settings before applying this draft.');
      const inverse=v?{activeView:id,views:[{id,name:old.name,camera:old.camera,display:old.display??null,layers:old.layers}]}:
        {activeView:old.id,removeViews:[id]};
      const camera={...old.camera,view:mode.value,inertial:mode.value==='globe'&&frame.value==='eci'};
      if(camera.view==='map'&&old.camera.view!=='map')camera.map={x:.5,y:.5,zoom:1};
      const rideDisplay=!!v&&flight().riding&&old.id===v.id&&camera.view===old.camera.view&&camera.inertial===!!old.camera.inertial;
      if(camera.inertial!==old.camera.inertial && camera.view==='globe') {
        Object.assign(camera,flight().cameraInFrame(camera.inertial),{view:'globe'});
      }
      const view={id,name:name.value,camera,display:display.read(),layers:Object.fromEntries(Object.entries(fields).map(([k,c])=>[k,c.checked]))};
      if(v)Object.assign(old,view);else next.workspace.views.push(view);
      next.workspace.activeView=id;
      return {next,options:{rideDisplay,workspace:{activeView:id,views:[view]},inverse}};
    }
    submit(f,v?'Apply view':'Add window',async()=>{
      const {next,options}=proposal();
      await ctx.changeView(next,(v?'Updated ':'Added ')+name.value,options);
      draft.clear();
      views();
    },()=>{draft.clear();ctx.inspect();});
    btn(f.lastElementChild,'Show script',()=>{
      if(f.reportValidity())ctx.reviewView(proposal().options.workspace,'View settings · '+name.value);
    });
    if(v) {
      action('Reset camera',()=>flight().resetView());
      if(p.workspace.views.length>1)action('Close this window',async()=>{
        const next=snapshot();
        const tasks=next.workspace.desk.tasks?.filter(t=>t.view.id===v.id)??[];
        if(tasks.length)throw Error('This view is used by saved tasks. Update or remove them in Workspace layouts first · '+tasks.map(t=>t.name).join(', '));
        next.workspace.views=next.workspace.views.filter(w=>w.id!==v.id);
        next.workspace.activeView=next.workspace.views[0].id;
        await ctx.changeView(next,'Closed '+v.name,{workspace:{activeView:next.workspace.activeView,removeViews:[v.id]},
          inverse:{activeView:v.id,views:[v]}});
        draft.clear();views();
      },'remove-view');
    }
  }
  return {start,scenario,home,insert,analysis,coverageList,results,properties,coverageProperties,outputProperties,tabs,views,switchView,editView,location,vehicle,catalog,coverage,outputForm};
}
