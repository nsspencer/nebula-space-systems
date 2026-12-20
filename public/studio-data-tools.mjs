import {budgetWorker} from './compute-settings.mjs';
// Studio datasets. Source values remain typed until the export dialog formats them.
import {hardware} from './rf-equipment.mjs';
import {rfPaths} from './rf-paths.mjs';
import {radioFields,radioMenus,radioObservables} from './studio-link-budget.mjs';
import {downlinkReader} from './studio-link-pass.mjs';
import {operations} from './component-catalog.mjs';
import {nativeParameters,paramUnit} from './studio-data.mjs';
import {ECOM_TERMS} from './forces.mjs';
import {csvTable} from './figures.mjs';
import {metadataLine,runExport,studyRun} from './run-manifest.mjs';
import {calculationDefaults} from './workspace-view.mjs';

const iso=t=>new Date(t).toISOString();
const label=n=>hardware[n.op]?.label??(n.chain?'Link':n.op==='rfAntenna'?'RF antenna':n.device?.kind??n.type);
const words=key=>key.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
const scalar=v=>v==null||typeof v!=='object';
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const note='Exports include the data you select, which may contain location coordinates and instrument settings.';
export function objectRows(graph,items){
  return [['Name','Class','ID','Owner','Operation','Unit','Direct inputs','Direct users'],
    ...items.map(n=>[n.name,label(n),n.id,graph.items.get(n.owner??n.refs?.device??n.refs?.parent)?.name,
      n.op,n.op?graph.unit(n.id):n.unit,graph.inputs.get(n.id)?.size??graph.inputs.get(n.id)?.length??0,
      graph.users.get(n.id)?.length??0])];
}
export function properties(n){
  if(n.record){
    const r=n.record;
    return {catalogId:r[0],name:r[1],epoch:r[2],...(typeof r[3]==='string'?{line1:r[3],line2:r[4]}:{meanMotionRevDay:r[3],eccentricity:r[4],inclination:r[5],raan:r[6],argumentOfPerigee:r[7],meanAnomaly:r[8]}),
      model:r[16]??{},catalogFields:r.slice(9,16)};
  }
  if(n.point)return n.point;
  if(n.effective)return n.effective;
  // CSV is already the editable source. Avoid expanding its parsed copy into
  // 300,000 duplicate property rows for a full-size import.
  if(n.op==='measurements')return {params:n.params,connections:n.refs,sampleCount:n.samples?.length,sampleSource:n.sampleSource};
  if(n.hardware)return {...n.params,...n.hardware,connections:n.refs};
  if(n.antenna)return {...n.antenna,...n.params,connections:n.refs};
  if(n.chain)return n.chain;
  if(n.downlink)return {...n.downlink,...n.params,connections:n.refs};
  if(n.device)return {...n.device,settings:n.params,connections:n.refs};
  if(n.definition||n.figure||n.output)return n.definition??n.figure??n.output;
  const {id,name,type,owner,...other}=n;
  return other;
}
const unitFor=key=>({latitude:'deg',longitude:'deg',heightKm:'km',stepSeconds:'s',step:'s',delayS:'s',
  areaM2:'m²',massKg:'kg',meanMotionRevDay:'rev/day',meanAnomaly:'deg',argumentOfPerigee:'deg',inclination:'deg',raan:'deg'}[key]??radioFields[key]?.[1]??'');
function flatten(value,emit,path='',key='',depth=0){
  assert(depth<=64,'Select a smaller property branch.');
  if(scalar(value)){
    const time=Number.isSafeInteger(value)&&Math.abs(value)>1e10&&/^(epoch|start|end|time|epochMs)$/.test(key);
    emit(path,key,time?iso(value):value,time?'UTC':unitFor(key));
    return;
  }
  if(Array.isArray(value)||ArrayBuffer.isView(value)){
    if(!value.length)emit(path,key,'[]','');
    else for(let i=0;i<value.length;i++)flatten(value[i],emit,path+'['+i+']',key,depth+1);
  }else for(const [k,v] of Object.entries(value)){
    if(v===undefined||typeof v==='function')continue;
    flatten(v,emit,path?path+'.'+k:k,k,depth+1);
  }
}
// Native edit keys name individual axes, while the exported property tree
// keeps arrays, user-entered orbital definitions and force settings intact.
function propertyUnits(graph,n){
  const units=new Map();
  for(const f of operations[n.op]?.params??[]){
    if(f.type!=='number')continue;
    const unit=paramUnit(n,f.key,graph.unit);
    if(unit)for(const prefix of ['params.','settings.',''])units.set(prefix+f.key,unit);
  }
  if(!n.record)return units;
  const sequence=n.record[16]?.sequence?.segments;
  const index=new Map(sequence?.map((s,i)=>[String(s.uid),i]));
  for(const {key,unit} of nativeParameters(n)){
    let path='model.definition.'+key;
    if(key.startsWith('force_ecom_'))path='model.forces.ecom['+ECOM_TERMS.indexOf(key.slice(11))+']';
    else if(key.startsWith('force_'))path='model.forces.'+key.slice(6);
    else if(key.startsWith('seq')) {
      const [,id,field]=/^seq(\d*)_(\w+)$/.exec(key);
      path='model.sequence.'+(id?'segments['+index.get(id)+'].':'')+field;
    }
    units.set(path.replace(/(positionKm|velocityKmS|ricMps|direction)([012])$/,'$1[$2]'),unit);
  }
  return units;
}
// A paged read counts all matches but keeps values only for the requested
// rows. The shared wide layout also retains a small index of unique fields.
export function propertyRows(graph,items,{search='',compare=false,page}={}){
  const offset=page?.offset??0,end=offset+(page?.size??Infinity);
  const inRange=index=>index>=offset&&index<end;
  const rows=[['Object','Class','ID','Parameter','Property','Value','Unit','Referenced object']];
  const fields=new Map(),query=search.trim().toLowerCase().split(/\s+/);
  let count=0;
  items.forEach((n,i)=>{
    const units=propertyUnits(graph,n);
    flatten(properties(n),(path,key,value,unit)=>{
      unit=units.get(path)??unit;
      const title=radioFields[key]?.[0]??radioMenus[key]?.[0]??words(key);
      const target=typeof value==='string'&&graph.items.get(value)?.name||'';
      const terms=(path+' '+title+' '+unit+' '+target+' '+n.name).toLowerCase();
      if(!query.every(q=>terms.includes(q)))return;
      if(compare){
        // Two accumulators can share a property name but have different dimensions.
        const group=path+'\0'+unit;
        if(!fields.has(group))fields.set(group,inRange(fields.size)?[path,title,unit,...Array(items.length).fill(null)]:null);
        const entry=fields.get(group);
        if(entry)entry[3+i]=value;
      }else if(inRange(count++))rows.push([n.name,label(n),n.id,path,title,value,unit,target]);
    });
  });
  if(page)page.total=compare?fields.size:count;
  if(!compare)return rows;
  const names=new Set(),duplicates=new Set();
  for(const {name} of items){
    if(names.has(name))duplicates.add(name);
    names.add(name);
  }
  return [['Parameter','Property','Unit',...items.map(n=>duplicates.has(n.name)?n.name+' ('+n.id+')':n.name)],...Array.from(fields.values()).filter(Boolean)];
}
function matchingItems(items,scope,name=''){
  const q=name.trim().toLowerCase();
  return items.filter(n=>[n.name,n.id].join(' ').toLowerCase().includes(q)&&
    (scope==='all'||scope==='selected'||scope==='main'&&!n.owner||scope==='hardware'&&(n.hardware||n.op==='rfAntenna')||
     scope==='links'&&n.chain?.mode==='adaptive'||scope==='points'&&n.point||scope==='vehicles'&&n.record||
     scope==='results'&&['report','grid','output','figure'].includes(n.type)));
}
function scenarioEntry(p){
  const {id,name,start,end,epoch,mask,camera,workspace}=p;
  return {id,name,type:'Scenario',effective:{start,end,epoch,mask,camera,workspace}};
}
function effectiveEntry(path){
  return {name:path.name,id:path.id,type:'RF link',effective:path.profile};
}
function dependencyRows(g,entries,page){
  const rows=[['Object','ID','Input','Input ID']];
  let total=0;
  for(const n of entries)for(const id of g.inputs.get(n.id)??[]){
    if(!page||total>=page.offset&&total<page.offset+page.size)rows.push([n.name,n.id,g.items.get(id)?.name,id]);
    total++;
  }
  if(page)page.total=total;
  return rows;
}
// Export applied values from precisely one browser revision. ID order matters
// for comparisons. Never silently omit a requested object.
export function propertyPage(project,graph,selection={},offset=0,size=50){
  const {view='properties',ids,scope='all',name='',search='',layout='long'}=selection;
  const page={offset,size};
  if(view==='scenario')assert(!ids&&!name&&scope==='all','Scenario settings cannot be filtered by object.');
  if(view==='profiles')assert(scope==='all','Choose path IDs or a name to select effective RF profiles.');
  if(view==='objects'||view==='dependencies')assert(!search&&layout==='long','Use name to filter the object directory or dependency list.');
  if(view==='scenario')assert(layout==='long','Use the row layout for scenario settings.');
  const records=view==='profiles'?new Map(rfPaths(project).map(p=>[p.id,effectiveEntry(p)])):graph.items;
  if(ids)assert(new Set(ids).size===ids.length,'Each selected ID must be unique.');
  const items=ids?ids.map(id=>{
    const item=records.get(id);
    assert(item,'Unknown '+(view==='profiles'?'link':'object')+' ID '+id+'. Inspect the active scenario.');
    return item;
  }):[...records.values()];
  const selected=view==='scenario'?[scenarioEntry(project)]:matchingItems(items,scope,name);
  let rows;
  if(view==='objects'){
    page.total=selected.length;
    rows=objectRows(graph,selected.slice(offset,offset+size));
  }else if(view==='dependencies')rows=dependencyRows(graph,selected,page);
  else rows=propertyRows(graph,selected,{search,compare:layout==='wide',page});
  assert(offset<=page.total,'Offset exceeds property row count.');
  const end=offset+rows.length-1;
  return {rows,total:page.total,selected:selected.length,next:end<page.total?end:null};
}
export function timelineRows(lanes,graph,begin=-Infinity,stop=Infinity){
  const rows=[['Lane','ID','Event','Start UTC','End UTC','Duration (s)','Clipped','Search step (s)']];
  for(const {id,data,error,eventStep} of lanes){
    const name=graph.items.get(id)?.name??id;
    assert(data,error||'Wait for '+name+' to finish computing.');
    for(const [index,r] of data.yes.entries()){
      const a=Math.max(begin,r.start),b=Math.min(stop,r.end);
      if(b>a)rows.push([name,id,index+1,iso(a),iso(b),(b-a)/1000,a!==r.start||b!==r.end,eventStep]);
    }
  }
  return rows;
}
const obs=Object.keys(radioObservables);
const head=['UTC','Link','ID','Transmit UTC','Receive UTC','Range','Range rate','Elevation','Gross rate','Status',...obs.map(k=>radioObservables[k][0])];
const units=['','','','','','km','km/s','deg','Mbit/s','',...obs.map(k=>radioObservables[k][1])];
export function radioEstimate(n,start,end,step){
  assert([start,end,step].every(Number.isSafeInteger)&&step>=1&&end>=start,'Choose valid UTC times and a positive step of at least 1 ms.');
  const count=Math.floor((end-start)/step)+1;
  assert(Number.isSafeInteger(n)&&n>0,'Choose at least one RF path.');
  const rows=count*n;
  assert(Number.isSafeInteger(rows),'The number of rows exceeds exact integer precision.');
  // Approximate two copies while transferring typed rows into the formatter.
  return {count,rows,formatMiB:Math.ceil((head.length*20+512)*2*rows/1048576),csvMiB:Math.ceil((head.length*15+80)*rows/1048576)};
}
export function* radioSamples(paths,start,end,step,lib,progress=()=>{}){
  const {count,rows}=radioEstimate(paths.length,start,end,step);
  const readers=paths.map(p=>downlinkReader(p.profile,{...p,lib}));
  let emitted=0,last=0;
  for(let j=0;j<count;j++){
    const t=start+j*step;
    for(const [i,read] of readers.entries()){
      const p=paths[i],r=read(t);
      yield [iso(t),p.name,p.id,r&&iso(r.transmitTime),r&&iso(r.receiveTime),r?.rangeKm,r?.radialKmS,r?.elevation,r?.rateMbps,
        r?(r.reason??r.mode):'No state',...obs.map(k=>!r?null:k==='delayMs'?1000*r.delayS:r[k])];
      if(++emitted%64===0&&performance.now()-last>150){progress(emitted/rows);last=performance.now();}
    }
  }
  progress(1);
}
export function sampleRadio(...args){
  const rows=[head];
  for(const row of radioSamples(...args))rows.push(row);
  return rows;
}
export function* radioCSV(run,...args){
  yield metadataLine(runExport(run,'frozen',{format:'CSV',significantDigits:12}))+'\r\n'+
    csvTable([head.map((name,i)=>name+(units[i]?' ('+units[i]+')':''))]);
  let rows=[];
  for(const row of radioSamples(...args)){
    rows.push(row);
    if(rows.length===512){yield csvTable(rows);rows=[];}
  }
  if(rows.length)yield csvTable(rows);
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope&&new URL(import.meta.url).searchParams.has('history')){
  self.onmessage=async({data:{paths,start,end,step,run,stream,ack}})=>{
    if(ack)return;
    try{
      const lib=await import('/assets/satellite.mjs');
      const args=[paths,start,end,step,lib,progress=>self.postMessage({progress})];
      if(!stream){self.postMessage({rows:sampleRadio(...args)});return;}
      const parts=[];
      for(const chunk of radioCSV(run,...args)){
        if(stream==='disk'){
          // Wait for each write, keeping only one chunk in flight.
          const written=new Promise(resolve=>self.addEventListener('message',resolve,{once:true}));
          self.postMessage({chunk});await written;
        }else parts.push(new Blob([chunk]));
      }
      self.postMessage(stream==='disk'?{done:true}:{file:new Blob(parts,{type:'text/csv;charset=utf-8'})});
    }catch(e){self.postMessage({error:e.message});}
  };
}
export async function exportData(settings){
  const {openExport}=await import('./studio-export.mjs');
  return openExport(settings);
}
function visibleTables(root){
  return [...root.querySelectorAll('table')].filter(table=>table.getClientRects().length&&table.rows.length&&
    !table.closest('#sd-data-tools,#studio-export')).map((table,i)=>{
    const host=table.closest('[role=dialog]')??table.closest('section');
    const title=host?.getAttribute('aria-label')??host?.querySelector('h2,h3')?.textContent??'Table';
    const labels=[...table.rows[0].cells].map(c=>c.innerText.trim()).slice(0,3);
    return {table,title:(i+1)+' · '+title+' · '+labels.join(' / ').slice(0,70)};
  });
}
function currentRows(table){
  assert(table.isConnected,'That table closed. Choose another source.');
  const rows=[...table.rows].filter(r=>r.getClientRects().length).map(r=>
    [...r.cells].filter(c=>c.getClientRects().length).flatMap(c=>{
      const f=c.querySelector('input:not([type=hidden]),select,textarea');
      const value=f?.tagName==='SELECT'?f.selectedOptions[0]?.textContent:f?.type==='checkbox'?f.checked:f?.value??c.innerText.trim();
      return [value,...Array(Math.max(0,c.colSpan-1)).fill(null)];
    }));
  if(!table.rows[0].querySelector('th'))rows.unshift(Array.from({length:rows.reduce((n,r)=>Math.max(n,r.length),0)},(_,i)=>'Column '+(i+1)));
  return rows;
}

// File > Export data also works for a multi-selection in the Object Browser.
export function dataTools(ctx,source,selected){
  const {project:p,graph:g,el,input,select,btn}=ctx;
  const w=ctx.windowFor('data-tools','Export data','wide');
  const all=[...g.items.values()],ids=selected??ctx.multiple();
  const selectedItems=ids.map(id=>g.items.get(id)).filter(Boolean);
  const paths=rfPaths(p);
  const tables=visibleTables(ctx.root);
  const opts={objects:'Object directory',properties:'Object properties',project:'Scenario settings',dependencies:'Dependencies'};
  if(paths.length){opts.profiles='RF link settings';opts.history='RF time histories';}
  if(ctx.timelineData().lanes.length)opts.timeline='Pinned timeline events';
  if(tables.length)opts.table='Table on screen';
  const layout=el(w.body,'div','','dt-layout'),nav=el(layout,'div','','dt-nav'),main=el(layout,'div','','dt-content');
  nav.setAttribute('aria-label','Available datasets');
  const foot=el(w.shell,'div','','sd-actions dt-foot');
  const hint=el(foot,'span');
  let mode,read,job,writer;
  const stop=()=>{
    job?.terminate();job=null;go.disabled=false;cancel.hidden=true;
    writer?.abort().catch(()=>{});writer=null;
    for(const b of main.querySelectorAll('[data-history]'))b.disabled=false;
  };
  const cancel=btn(foot,'Stop',()=>{stop();w.notice.textContent='Sampling stopped.';});
  cancel.hidden=true;
  btn(foot,'Close',w.close);
  const go=btn(foot,'Format & export…',async()=>{
    try{
      w.notice.textContent='';
      assert(ctx.graph===g,'The scenario changed. Reopen Export data to use the latest settings.');
      const result=read();
      if(result)await show(result);
    }catch(e){stop();w.notice.textContent=e.message;}
  },'primary');go.id='dt-export';
  const observer=new MutationObserver(()=>{if(!w.shell.isConnected||!go.isConnected){stop();observer.disconnect();}});
  observer.observe(ctx.root,{childList:true});observer.observe(w.shell,{childList:true});
  async function show(data){
    assert(data.rows?.length>1||data.rows?.length===1&&data.details?.run,'No matching rows. Adjust the selection or filter.');
    return exportData({title:p.name+' · '+opts[mode],filename:p.name+'-'+mode,metadata:{scenario:p.name,epoch:iso(p.epoch??p.start),
      source:opts[mode],...data.details},...data});
  }
  function choose(key){
    stop();mode=key;main.replaceChildren();w.notice.textContent='';
    for(const b of nav.children)b.setAttribute('aria-pressed',String(b.dataset.source===mode));
    hint.textContent='';el(main,'h3',opts[mode]);
    const line=text=>el(main,'p',text,'sd-source');
    const count=n=>{hint.textContent=n.toLocaleString('en-US')+(n===1?' row':' rows');};
    if(mode==='timeline'){
      const data=ctx.timelineData();
      line('Start, stop and duration for each event. The visible range clips events to the timeline viewport.');
      const bounds=select(main,'Time range','range',{all:'Entire scenario',view:'Visible timeline'},'all');
      const lane=select(main,'Lane','lane',{all:'All pinned lanes',...Object.fromEntries(data.lanes.map(l=>[l.id,g.items.get(l.id)?.name]))});
      read=()=>{
        const lanes=data.lanes.filter(l=>lane.value==='all'||lane.value===l.id);
        const [start,end]=bounds.value==='view'?[data.start,data.end]:[p.start,p.end];
        const rows=timelineRows(lanes,g,start,end);
        const source=lanes.map(({id,sig,eventStep})=>({id,sig,eventStep}));
        const run=studyRun(p,'timeline','@timeline',{start,end,lanes:source},
          lanes.flatMap(l=>[...g.walk(l.id)]),{range:bounds.value,start,end});
        return {rows,details:runExport(run,'frozen')};
      };
      return;
    }
    if(mode==='table'){
      line('Only the rows and formatting currently on screen are captured. The original run identity is unavailable here. For full precision, input settings and all pages, use the export control in the result window.');
      const table=select(main,'Visible table','table',Object.fromEntries(tables.map((t,i)=>[i,t.title])));
      read=()=>{
        const {table:source,title}=tables[+table.value];
        return {rows:currentRows(source),title,details:{scenario:undefined,epoch:undefined,
          run:{source:'@screen:table',state:'unavailable',revision:'unknown',capturedUTC:new Date().toISOString(),
            settings:{title,scope:'Visible rounded cells only',reason:'The table may combine results from different runs.'}}}};
      };
      return;
    }
    if(mode==='profiles'||mode==='history'){
      const time=mode==='history';
      line(time?'Sample the full link budget in a browser worker. Each path uses its configured event clock. The status describes RF qualification, before channel allocation.':'Includes effective settings from each linked antenna, transmitter, signal, receiver, channel and RF environment.');
      if(!time)line('A linked antenna takes precedence over the built-in gain, pointing and polarization parameters. See txAntenna and rxAntenna for the mounted patterns.');
      const chooser=el(main,'div','','dt-list'),boxes=[];
      const bar=el(main,'div','','sd-actions');
      const field=(label,name,v)=>input(period,label,name,iso(v).slice(0,-1),'datetime-local',{step:'.001'});
      const period=el(main,'div','','dt-period');
      const data=time?[field('Start · UTC','start',p.start),field('End · UTC','end',p.end),input(period,'Step · s','step',calculationDefaults(p).stepSeconds,'number',{min:.001,step:.001})]:[];
      const range=()=>data.map((n,i)=>i<2?n.valueAsNumber:Math.round(n.valueAsNumber*1000));
      const selectedPaths=()=>paths.filter((path,i)=>boxes[i].checked);
      const update=()=>{
        if(job){stop();w.notice.textContent='Settings changed. Start sampling again.';}
        if(!time){hint.textContent=selectedPaths().length+' paths';return;}
        try{
          const {rows,formatMiB,csvMiB}=radioEstimate(selectedPaths().length,...range());
          count(rows);
          hint.textContent+=' · ~'+formatMiB+' MiB in formatter · ~'+csvMiB+' MiB CSV';
        }catch{hint.textContent='Review time or paths';}
      };
      for(const path of paths){
        const label=el(chooser,'label'),box=el(label,'input');
        box.type='checkbox';box.name='path';box.value=path.id;
        box.checked=true;box.onchange=update;boxes.push(box);el(label,'span',path.name);
      }
      for(const [caption,v] of [['Select all',true],['Clear',false]])btn(bar,caption,()=>{boxes.forEach(b=>b.checked=v);update();});
      if(time){
        period.oninput=update;
        for(const [caption,a,b] of [['At cursor',ctx.time(),ctx.time()],['Scenario',p.start,p.end]]){
          btn(bar,caption,()=>{const t=caption==='At cursor'?ctx.time():a;
            data[0].valueAsNumber=t;data[1].valueAsNumber=caption==='At cursor'?t:b;update();});
        }
        line('The end time is included when it falls on the selected step. Stream CSV uses 12 significant digits, UTC and source metadata. The browser retains the encoded download. Estimates depend on fields and values.');
        const streamButton=(caption,id,key)=>{
          const b=btn(bar,caption,()=>{
            try{read(key);}catch(e){stop();w.notice.textContent=e.message;}
          });
          b.dataset.history=key;b.id=id;
        };
        streamButton('Stream CSV','dt-stream','download');
        if(window.showSaveFilePicker){
          streamButton('Stream to disk…','dt-disk','disk');
          line('Stream to disk writes one batch at a time to your chosen file.');
        }
        read=stream=>{
          assert(ctx.graph===g,'Reopen Export data after changes to the scenario.');
          const subset=selectedPaths(),[start,end,step]=range();
          assert(subset.length>0,'Choose at least one RF path.');
          assert(data.every(n=>n.reportValidity())&&start>=p.start&&end<=p.end&&start<=end,'Choose valid times within the scenario.');
          const {rows,formatMiB,csvMiB}=radioEstimate(subset.length,start,end,step);
          const size=stream==='disk'?0:stream?csvMiB:formatMiB;
          if(size>=128&&!window.confirm(rows.toLocaleString('en-US')+' rows may use about '+size+' MiB or more. '+(stream?'':'Stream CSV uses less memory. ')+'Continue?'))return;
          const details={start:iso(start),end:iso(end),stepSeconds:step/1000,clocks:Object.fromEntries(subset.map(path=>[path.id,path.profile.clock]))};
          const input={paths:subset,start,end,step};
          const run=studyRun(p,'rf-history','@rf:history',input,subset.flatMap(path=>[...g.walk(path.id)]),details);
          const filename='radio-history-'+run.revision+'.csv';
          const token=job=budgetWorker('/studio-data-tools.mjs?history','Radio history',{
            workerMiB:48+size,control:data=>data.ack,final:data=>!data.chunk&&data.progress==null});
          for(const b of bar.querySelectorAll('[data-history]'))b.disabled=true;
          cancel.hidden=false;go.disabled=true;w.notice.textContent='Computing links locally…';
          token.onmessage=async({data})=>{
            if(token!==job)return;
            if(data.progress!=null){w.notice.textContent='Sampling RF paths · '+Math.round(data.progress*100)+'%';return;}
            try{
              assert(!data.error,data.error);assert(ctx.graph===g,'Reopen Export data after changes to the scenario.');
              if(data.chunk){
                await writer.write(data.chunk);
                if(job===token)token.postMessage({ack:true});
                return;
              }
              if(data.done){await writer.close();if(job!==token)return;writer=null;}
              if(data.file){
                const a=document.createElement('a'),url=URL.createObjectURL(data.file);
                a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
              }
              stop();
              w.notice.textContent=stream?'Exported '+rows.toLocaleString('en-US')+' rows · '+run.revision:'';
              if(!stream)await show({rows:data.rows,units,details:runExport(run,'frozen',details)});
            }catch(e){if(job===token||!job){stop();w.notice.textContent=e.message;}}
          };
          token.onerror=e=>{if(job===token){stop();w.notice.textContent=e.message||'The local history worker could not load.';}};
          const launch=()=>token.postMessage({...input,stream,run:stream?run:undefined});
          if(stream==='disk'){
            window.showSaveFilePicker({suggestedName:filename,types:[{description:'CSV',accept:{'text/csv':['.csv']}}]}).then(async handle=>{
              if(job!==token)return;
              const sink=await handle.createWritable();
              if(job!==token){await sink.abort();return;}
              writer=sink;launch();
            }).catch(e=>{if(job===token){stop();w.notice.textContent=e.name==='AbortError'?'Export cancelled.':e.message;}});
          }else launch();
        };
      }else{
        const search=input(main,'Filter properties','query','','search',{required:false});
        const arrangement=select(main,'Layout','layout',{wide:'One column per path',long:'One row per property'});
        read=()=>({rows:propertyRows(g,selectedPaths().map(effectiveEntry),
          {search:search.value,compare:arrangement.value==='wide'})});
      }
      update();return;
    }
    const scenario=mode==='project',props=scenario||mode==='properties';
    let items;
    if(scenario){
      line('Includes scenario timing, visualization and study settings. Use Scenario settings & export to save a project for reimport.');
      const entry=scenarioEntry({...ctx.snapshot(),id:p.id,name:p.name});
      items=()=>[entry];
    }else{
      const groups={...(selectedItems.length?{selected:'Browser selection ('+selectedItems.length+')'}:{}),all:'All items',
        main:'Top-level objects',hardware:'RF hardware and antennas',links:'RF links',points:'Locations',vehicles:'Spacecraft',results:'Reports, maps and outputs'};
      const scope=select(main,'Include','scope',groups,selectedItems.length&&props?'selected':'main');
      const name=input(main,'Find objects by name or ID','search','','search',{required:false});
      items=()=>{
        const k=scope.value;
        return matchingItems(k==='selected'?selectedItems:all,k,name.value);
      };
      function update(){const n=items().length;hint.textContent=n+' item'+(n===1?'':'s');}
      scope.onchange=name.oninput=update;update();
    }
    if(props){
      const query=input(main,'Filter properties by name or units','query','','search',{required:false});
      const compare=!scenario&&select(main,'Layout','layout',{long:'One row per property',wide:'Compare objects side by side'});
      read=()=>{
        const entries=items(),wide=compare?.value==='wide';
        if(wide&&entries.length>64&&!window.confirm('Create '+entries.length+' value columns? The row layout can be easier to read for large selections.'))return;
        return {rows:propertyRows(g,entries,{search:query.value,compare:wide})};
      };
      if(!scenario)line('Uses applied values. Choose RF link settings for effective values inherited from shared hardware.');
    }else if(mode==='dependencies'){
      line('Direct inputs for each included item, identified by stable object IDs.');
      read=()=>({rows:dependencyRows(g,items())});
    }else read=()=>({rows:objectRows(g,items())});
    line(note);
  }
  for(const [key,name] of Object.entries(opts)){const b=btn(nav,name,()=>choose(key));b.dataset.source=key;}
  choose(Object.hasOwn(opts,source)?source:selectedItems.length?'properties':'objects');
}
