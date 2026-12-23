import {exportScenario,importScenario,newId} from './scenarios.mjs';
import {layoutProgram,normalizeLayout} from './studio-layout.mjs';
import {reviewCommands} from './script-editor.mjs';

const nameOf=text=>{
  if(typeof text!=='string'||!text.trim()||text.trim().length>80||/[\x00-\x1f]/.test(text))throw Error('Enter a name of 1 to 80 characters.');
  return text.trim();
};
const labelFor=p=>p.records.length+' spacecraft · '+p.targets.length+' locations · '+(p.lab?.nodes.length||0)+' calculations · '+new Date(p.epoch).toISOString().slice(0,10);
const layoutText=l=>[l.tree!==false?'Objects':'',l.inspector!==false?'Inspector':'',l.timeline?'Timeline':'',l.resultSide?'Results docked '+l.resultSide:l.detached?'Floating results':'Docked results',(l.tools?.length||0)+' tool positions'].filter(Boolean).join(' · ');
export function templateFile(project){
  const content=exportScenario(project,{includePrivate:true});
  return content;
}
export function instantiate(content,name){
  const project=importScenario(content);
  project.name=nameOf(name);
  return project;
}
export function layoutFile(name,layout){
  return JSON.stringify({format:'orbital-field-layout',version:1,name:nameOf(name),layout:normalizeLayout(layout)},null,2);
}
export function readLayout(text){
  if(typeof text!=='string'||text.length>65536)throw Error('Choose a layout JSON file under 64 KB.');
  const data=JSON.parse(text);
  if(data?.format!=='orbital-field-layout'||data.version!==1||!data.layout||typeof data.layout!=='object'||Array.isArray(data.layout))
    throw Error('Choose a Nebula Space Systems layout file.');
  return {name:nameOf(data.name),layout:normalizeLayout(data.layout)};
}
// Keep only metadata in the directory. A large ephemeris is read on demand.
async function dbRun(write,callback){
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open('orbital-field-workspaces',1);
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('index',{keyPath:'id'});
      request.result.createObjectStore('values');
    };
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>resolve(request.result);
  });
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(['index','values'],write?'readwrite':'readonly');
      tx.onabort=()=>reject(tx.error??Error('Cannot access local storage.'));
      const req=callback(tx.objectStore('index'),tx.objectStore('values'));
      tx.oncomplete=()=>resolve(req?.result);
    });
  }finally{db.close();}
}
const records=async kind=>(await dbRun(false,index=>index.getAll())).filter(row=>row.kind===kind).sort((a,b)=>b.time-a.time);
const dataFor=id=>dbRun(false,(_,values)=>values.get(id));
async function insert(kind,name,content,detail){
  const entry={id:newId(),kind,name:nameOf(name),detail,time:Date.now()};
  await dbRun(true,(index,values)=>{index.add(entry);values.add(content,entry.id);});
  return entry;
}
const openCopy=async(ctx,value,name)=>ctx.openProject(instantiate(value,name),true);

export async function startTemplates(ctx,host){
  const {el,btn}=ctx;
  try{
    const list=await records('templates');
    if(!list.length||!host.isConnected)return;
    const panel=el(host,'details','','sw-recent');
    el(panel,'summary','My templates · '+list.length);
    el(panel,'p','Each opens an independent scenario. Manage templates under File.');
    for(const entry of list)btn(panel,entry.name,async()=>openCopy(ctx,await dataFor(entry.id),entry.name),'wide').title=entry.detail;
  }catch{el(host,'p','Template storage unavailable. You can import a scenario file.');}
}

export async function workspaceTools(ctx,kind){
  const {el,btn,input}=ctx,isLayout=kind==='layouts',word=isLayout?'layout':'template';
  const w=ctx.windowFor(isLayout?'workspaces':'templates',isLayout?'Workspace layouts':'Scenario templates','wide');
  const warn=(message,bad=false)=>{w.notice.textContent=message;w.notice.classList.toggle('sd-warning',bad);};
  const bar=host=>el(host,'div','','qe-bar');
  const lede=el(w.body,'div','','sw-start');
  el(lede,'p',isLayout?
    'Layouts stay in this browser and work across projects. They store panel sizes, tool positions, timeline visibility and results placement. Docked managers reopen automatically.':
    'Keep an editable starting point for future missions. A full copy contains your scenario, coordinates, objects, calculations, views and stored samples. Save and edit each new scenario independently.');
  const controls=bar(lede);
  const name=input(controls,isLayout?'Layout name':'Template name','name',isLayout?'My workspace':ctx.project.name,'text',{maxLength:80});
  const add=btn(controls,isLayout?'Save layout':'Save full template',async()=>{
    const title=nameOf(name.value);
    const value=isLayout?normalizeLayout(ctx.panels.profile()):templateFile(ctx.snapshot());
    await insert(kind,title,value,isLayout?layoutText(value):labelFor(ctx.project));
    query.value='';await refresh();warn('Saved “'+title+'” in this browser.');
  },'primary');
  name.onkeydown=e=>{if(e.key==='Enter')add.click();};
  const tools=bar(w.body);
  const file=el(tools,'input');file.type='file';file.hidden=true;file.accept='.json,application/json';
  btn(tools,isLayout?'Import layout…':'Import scenario as template…',()=>file.click());
  file.onchange=async()=>{
    try{
      const f=file.files[0];if(!f)return;
      if(isLayout&&f.size>65536)throw Error('Choose a layout under 64 KB.');
      const text=await f.text();
      if(isLayout){
        const {name,layout}=readLayout(text);
        await insert(kind,name,layout,layoutText(layout));
      }else{
        const p=importScenario(text);
        await insert(kind,p.name,templateFile(p),labelFor(p));
      }
      query.value='';await refresh();warn('Imported a separate '+word+'.');
    }catch(e){warn(e.message,true);}finally{file.value='';}
  };
  if(isLayout){
    btn(tools,'Show layout script',()=>reviewCommands(ctx,layoutProgram(ctx.panels.profile()),'Apply current panel layout'));
    btn(tools,'Tile open tools',()=>{w.close();ctx.panels.tile();});
    btn(tools,'Reset workspace',()=>{w.close();ctx.command('reset');});
    btn(tools,'Separate windows…',()=>ctx.command('monitors'));
    const tasks=ctx.taskWorkspaces,box=el(w.body,'section','','sw-start');
    el(box,'h3','Task workspaces in this scenario');
    el(box,'p','Save a task in this project to restore the clock, selection, cameras, layout, timeline, analyses and filters together. Results recompute from current inputs. Separate windows return docked.');
    const line=bar(box),title=input(line,'Task name','taskName','','text',{maxLength:80,placeholder:'Station review'});
    const list=el(box,'div','','sw-list');
    function renderTasks(){
      list.replaceChildren();
      for(const task of tasks.list()){
        const row=el(list,'article');el(row,'strong',task.name);
        el(row,'small',new Date(task.time).toISOString()+' · '+task.count+' documents');
        const actions=bar(row);
        btn(actions,'Open task',async()=>{await tasks.restore(task.name);w.close();});
        btn(actions,'Show script',()=>reviewCommands(ctx,{version:1,commands:[{action:'configureWorkspace',spec:{task:{mode:'restore',name:task.name}}}]},'Restore saved task · '+task.name));
        btn(actions,'Update task',()=>{tasks.save(task.name);renderTasks();warn('Updated '+task.name+'.');});
        btn(actions,'Remove task',()=>{tasks.remove(task.name);renderTasks();warn('Removed '+task.name+' from this workspace.');});
      }
    }
    btn(line,'Save task',()=>{
      const name=nameOf(title.value);
      if(tasks.list().some(t=>t.name===name))throw Error('Use Update task to replace a saved workspace.');
      tasks.save(name);renderTasks();title.value='';warn('Saved '+name+'. Save the scenario to keep this workspace.');
    });
    renderTasks();
  }else{
    btn(tools,'Project library…',()=>ctx.command('projects'));
    btn(tools,'Calculation tools…',()=>ctx.command('library'));
  }
  const query=input(w.body,'Find a '+word,'query','','search',{required:false});
  const list=el(w.body,'section','','sw-list');
  let all=[];
  function render(){
    list.replaceChildren();
    const q=query.value.trim().toLowerCase();
    for(const entry of all.filter(e=>(e.name+' '+e.detail).toLowerCase().includes(q))){
      const {id,name,detail,time}=entry;
      const row=el(list,'article'),title=el(row,'strong',name);
      title.title=name;
      el(row,'small',detail+' · '+new Date(time).toLocaleString());
      const options=bar(row),editor=el(row,'div');
      function edit(label,initial,action,callback){
        editor.replaceChildren();
        const field=input(editor,label,'entryName',initial,'text',{maxLength:80});
        const buttons=bar(editor);
        const yes=btn(buttons,action,()=>callback(nameOf(field.value)),'primary');
        btn(buttons,'Cancel',()=>editor.replaceChildren());
        field.onkeydown=e=>{if(e.key==='Enter')yes.click();};
        field.select();
      }
      if(isLayout)btn(options,'Apply',async()=>{
        const layout=await dataFor(id);
        if(!layout)throw Error('This layout is no longer available.');
        ctx.panels.restore(layout,true);ctx.mark();w.close();ctx.say('Applied '+name+' · Open another tool to use its saved position.');
      },'primary');
      else btn(options,'Use template…',()=>edit('New scenario name',name,'Create independent copy',async title=>{
        const value=await dataFor(id);
        if(!w.body.isConnected)return;
        await openCopy(ctx,value,title);
      }),'primary');
      if(isLayout)btn(options,'Show script',async()=>{
        const layout=await dataFor(id);
        if(!layout)throw Error('This layout is no longer available.');
        if(w.body.isConnected)reviewCommands(ctx,layoutProgram(layout),'Apply saved layout · '+name);
      });
      btn(options,'Rename…',()=>edit('New '+word+' name',name,'Rename',async title=>{
        await dbRun(true,(index,values)=>{
          const req=values.count(id);
          req.onsuccess=()=>{if(req.result)index.put({...entry,name:title});};
        });
        query.value='';await refresh();
      }));
      btn(options,isLayout?'Export JSON':'Export full JSON',async()=>{
        const value=await dataFor(id);
        if(!value)throw Error('This '+word+' is no longer available.');
        const content=isLayout?layoutFile(name,value):templateFile(instantiate(value,name));
        const {download}=await import('./studio-plot.mjs');
        download(content,name.replace(/[^a-z0-9_-]+/ig,'-')+'.'+word+'.json','application/json');
      });
      btn(options,'Delete…',()=>{
        editor.replaceChildren();
        el(editor,'p','Delete “'+name+'” from this browser? Existing projects will stay.');
        const buttons=bar(editor);
        btn(buttons,'Cancel',()=>editor.replaceChildren());
        btn(buttons,'Delete '+word,async()=>{
          await dbRun(true,(index,values)=>{index.delete(id);values.delete(id);});
          await refresh();warn('Deleted '+word+'.');
        });
      });
    }
    if(!list.childElementCount)el(list,'p',q?'No matches.':'No '+kind+' saved in this browser yet.');
  }
  async function refresh(){all=await records(kind);render();}
  query.oninput=render;
  el(w.body,'p',isLayout?'Only sizing and tool placement are exported. Narrow screens adapt to a single column.':
    'Full JSON includes private inputs. Review it before sharing. Use Project library for orbit-only revisions. Study result packages and separately stored jobs have their own exports.','sd-source');
  try{await refresh();}catch(e){warn('Browser storage is unavailable. '+e.message,true);add.disabled=true;}
}

// Recovery has its own database and never updates a saved scenario. A
// directory scan is small even when the underlying files contain a fleet.
// Editor writes leave the scenario snapshot untouched until the model changes.
const recoveryDB='orbital-field-recovery-v1',preference='orbital.recovery.enabled';
const stores=['directory','projects','editors'];
function openDrafts(){
  return new Promise((resolve,reject)=>{
    if(!globalThis.indexedDB)return reject(Error('Local storage is unavailable.'));
    const request=indexedDB.open(recoveryDB,1);
    request.onupgradeneeded=()=>{for(const s of stores)request.result.createObjectStore(s);};
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>resolve(request.result);
  });
}
function transaction(db,mode,run){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(stores,mode);
    tx.onabort=()=>reject(tx.error??Error('Storage interrupted.'));
    try{
      const result=run(...stores.map(s=>tx.objectStore(s)));
      tx.oncomplete=()=>resolve(result?.());
      // Start the commit now. A navigation can tear down the document
      // before IndexedDB's usual end-of-task automatic commit.
      if(mode==='readwrite')tx.commit?.();
    }catch(error){tx.abort();reject(error);}
  });
}
function removeDraft(db,key){
  return transaction(db,'readwrite',(...tables)=>{for(const table of tables)table.delete(key);});
}
function readDraft(db,key){
  return transaction(db,'readonly',(dir,projects,tools)=>{
    const p=projects.get(key),t=tools.get(key);
    return ()=>({project:p.result,tools:t.result??[]});
  });
}

// Capture input data only, never DOM, executable code or file handles.
// Names and occurrence numbers distinguish repeated rows and unnamed checks.
function controls(host){
  const seen=new Map(),map=new Map();
  for(const n of host.querySelectorAll('input,select,textarea')){
    if(['file','password','submit','button','search'].includes(n.type)||n.name==='movieRecovery'||n.closest?.('.of-presets'))continue;
    const key=n.tagName+'/'+n.type+'/'+(n.name||n.id||n.getAttribute('aria-label')||'');
    const i=seen.get(key)??0;seen.set(key,i+1);map.set(key+'/'+i,n);
  }
  return map;
}
export function readFields(host){
  return [...controls(host)].map(([key,n])=>[key,n.type==='checkbox'||n.type==='radio'?n.checked:
    n.multiple?Array.from(n.selectedOptions,o=>o.value):n.value]);
}
export function restoreFields(host,values){
  if(!values)return;
  let fields=controls(host);
  for(const [key,value] of values){
    let n=fields.get(key);
    if(!n||!host.contains(n)){fields=controls(host);n=fields.get(key);}
    if(!n)continue;
    if(n.type==='checkbox'||n.type==='radio'){
      if(n.checked===value)continue;
      n.checked=value;
    }else if(n.multiple){
      for(const o of n.options)o.selected=value.includes(o.value);
    }else{
      if(n.value===value)continue;
      if(n.tagName==='SELECT'&&![...n.options].some(o=>o.value===value&&!o.disabled))continue;
      n.value=value;
    }
    n.dispatchEvent(new Event('input',{bubbles:true}));
    n.dispatchEvent(new Event('change',{bubbles:true}));
  }
}

export function draftRecovery(ctx){
  const {el,btn,get}=ctx;
  let enabled=true,db,session,timer,request,latest=Promise.resolve(),warning='';
  // A reload in the same tab resumes the same recovery point. Independent
  // tabs open separate copies and never share a pending write queue.
  const lastKey='orbital.recovery.last';
  let resumeKey;
  try{resumeKey=sessionStorage.getItem(lastKey);sessionStorage.removeItem(lastKey);}catch{}
  try{enabled=localStorage.getItem(preference)!=='false';}catch{}
  const status=get('recovery');
  function message(label,detail=''){
    status.textContent=enabled?label:'Drafts off';
    status.title=detail||'Recover drafts and manage local autosave';
    status.classList.toggle('st-invalid',!!warning);
  }
  function failed(error){
    warning='Draft recovery failed. '+(error?.message||'Check browser storage.')+' Save or export your work.';
    message('Draft error',warning);
    ctx.say(warning,true);
  }
  function connect(){
    if(db)return Promise.resolve(db);
    if(!request)request=openDrafts().then(database=>{
      db=database;db.onversionchange=()=>{database.close();db=null;request=null;};
      db.onclose=()=>{db=null;request=null;};
      return db;
    },e=>{request=null;throw e;});
    return request;
  }
  function changed(){
    if(!enabled||!session)return;
    if(!timer)timer=setTimeout(flush,750);
    message('Saving draft…');
  }
  function model(){
    if(!session)return;
    session.dirty=true;session.model=true;changed();
  }
  function begin(p,dirty){
    if(session?.project!==p.id){
      session={key:newId(),project:p.id,tools:new Map(),pending:new Map(),dirty:false,model:false,stored:false};
      message('Drafts');
    }
    if(dirty)model();
  }
  function saved(p){
    if(!session)return;
    session.project=p.id;session.dirty=false;session.model=true;
    return flush();
  }
  function track(kind,title,host,read,prior){
    const current=session,key=prior?.key??newId();
    if(!current)return {touch(){},clear(){},detach(){}};
    function touch(){
      if(session!==current||!enabled)return;
      current.pending.set(key,()=>({key,kind,title:typeof title==='function'?title():title,data:read()}));
      changed();
    }
    function changedField(e){if(e.target.type!=='search')touch();}
    host.addEventListener('input',changedField);
    host.addEventListener('change',changedField);
    function clear(){
      current.pending.delete(key);
      if(current.tools.delete(key)){
        current.editors=true;
        if(session===current)changed();
      }
    }
    function detach(){
      host.removeEventListener('input',changedField);
      host.removeEventListener('change',changedField);
      if(current===session&&current.pending.has(key))flush();
    }
    return {touch,clear,detach};
  }
  function flush(){
    clearTimeout(timer);timer=null;
    const s=session;
    if(!enabled||!s||(!s.model&&!s.editors&&!s.pending.size))return latest;
    try{
      for(const [key,capture] of s.pending){s.tools.set(key,capture());s.editors=true;}
      s.pending.clear();
      const empty=!s.dirty&&!s.tools.size;
      if(empty&&!s.stored){s.model=s.editors=false;message('Drafts');return latest;}
      const project=empty?null:(s.model||!s.stored?ctx.snapshot():null);
      const tools=[...s.tools.values()];
      const row={key:s.key,name:ctx.project.name,selected:ctx.selected,updated:Date.now(),
        tools:tools.map(({key,kind,title})=>({key,kind,title}))};
      const writeEditors=s.editors||!s.stored;
      // With a warm connection the transaction starts synchronously, including
      // on pagehide. Do not queue this behind a slow read or a network call.
      const write=database=>empty?removeDraft(database,s.key):transaction(database,'readwrite',(dir,projects,editors)=>{
        if(project)projects.put(project,s.key);
        if(writeEditors)editors.put(tools,s.key);
        dir.put(row,s.key);
      });
      s.model=s.editors=false;s.stored=!empty;
      const pending=latest=(db?write(db):connect().then(write)).then(()=>{
        if(s===session&&pending===latest){
          warning='';
          if(!timer)message(empty?'Drafts':'Draft saved',empty?'':'Local recovery point · '+new Date(row.updated).toLocaleTimeString());
        }
      },error=>{
        if(s===session){s.model=s.editors=true;s.stored=true;}
        failed(error);
      });
      return pending;
    }catch(error){failed(error);return latest;}
  }
  function launch(host){
    const b=btn(host,'Recover drafts…',show,'wide st-draft-open');
    b.id='st-drafts';
    void directory().then(rows=>{
      if(rows.length)b.textContent='Recover drafts · '+rows.length;
    }).catch(()=>{b.title='Open recovery to check local storage';});
  }
  async function directory(){
    await flush();
    const rows=await transaction(await connect(),'readonly',dir=>{
      const r=dir.getAll();return ()=>r.result;
    });
    return rows.sort((a,b)=>b.updated-a.updated);
  }
  async function show(){
    const modal=el(document.body,'dialog','','st-recovery');modal.id='st-recovery-dialog';
    const header=el(modal,'header');
    el(header,'h2','Recover drafts');
    btn(header,'×',()=>modal.close()).setAttribute('aria-label','Close recovery');
    el(modal,'p','Autosave keeps working copies and supported editor inputs in this browser, including private locations. Saved scenarios stay separate.');
    const bar=el(modal,'div','','sr-backup');
    const label=el(bar,'label'),check=el(label,'input');check.type='checkbox';check.checked=enabled;
    label.append('Autosave in this browser');
    const save=btn(bar,'Save draft now',async()=>{model();await load();});
    const note=el(modal,'p');note.setAttribute('role','status');
    const list=el(modal,'div','','sr-versions');
    modal.onclose=()=>modal.remove();modal.showModal();
    check.onchange=async()=>{
      if(enabled)await flush();
      enabled=check.checked;
      try{localStorage.setItem(preference,String(enabled));}catch{}
      if(enabled&&session&&ctx.dirty)model();
      message('Drafts');await load();
    };
    async function load(){
      save.disabled=!ctx.active||!enabled;
      try{
        const rows=await directory();list.replaceChildren();
        note.textContent=warning||(!rows.length?'No recovery points yet.':enabled?
          'Open a working copy or choose an editor to resume. Changes in an editor still need to be applied.':'Autosave is paused. Existing drafts are kept.');
        for(const row of rows){
          const card=el(list,'article');
          const active=ctx.active&&row.key===session?.key;
          const resumeHere=enabled&&row.key===resumeKey;
          el(card,'strong',row.name+(active?' · Current':''));
          el(card,'small',new Date(row.updated).toLocaleString()+' · '+row.tools.length+' unfinished editor'+(row.tools.length===1?'':'s'));
          async function resume(key){
            try{
              if(!active){
                await flush();
                const data=await readDraft(db,row.key);
                if(!data.project)throw Error('That recovery point is no longer available.');
                await ctx.restore(data.project,row.selected);
                if(resumeHere){
                  session.key=row.key;session.stored=true;resumeKey=null;
                }
                session.tools=new Map(data.tools.map(t=>[t.key,t]));session.editors=true;
                model();
              }
              modal.close();
              if(key){
                const tool=session.tools.get(key);
                if(!tool)throw Error('This editor is no longer available.');
                await ctx.editor(tool);
              }
              ctx.say(active?'Draft reopened.':'Recovered as an independent copy. Save to keep it in the scenario library.');
            }catch(e){note.textContent=e.message;if(!modal.open)ctx.say(e.message,true);}
          }
          const actions=el(card,'div','','sr-backup');
          const exportButton=btn(actions,'Save private workflow',async()=>{
            try{
              await flush();
              const {project,tools}=await readDraft(db,row.key);
              if(!project)throw Error('Recovery point is no longer available.');
              // Never replay unfinished code or uncommitted form values. The
              // handoff has no path back to the operator's local draft store.
              const draft={version:1,updated:row.updated,selected:row.selected,
                editors:tools.map(({title,kind,data})=>({title,kind,data}))};
              const flow={version:1,name:'Recovery · '+row.name,parameters:{draft},
                steps:[{id:'check',tool:'of_status'},
                  {id:'mission',tool:'of_import',args:{revision:{$ref:'check.revision'},text:exportScenario(project,{includePrivate:true})}},
                  {id:'editors',tool:'of_draft',args:{draft:{$ref:'parameters.draft'}}}]};
              const a=document.createElement('a');
              a.href=URL.createObjectURL(new Blob([JSON.stringify(flow,null,2)],{type:'application/json'}));
              a.download='private-recovery.workflow.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
              note.textContent='Saved a private copy with unfinished editor inputs. Review before sharing. No editor changes were applied.';
            }catch(e){note.textContent=e.message}
          });
          exportButton.title='Includes project data, private locations and uncommitted editor text. Open in Run workflow to review.';
          btn(actions,active?'Return to scenario':resumeHere?'Resume draft':'Open as copy',()=>resume());
          const discard=btn(actions,'Discard…',()=>{
            discard.hidden=true;
            const cancel=btn(actions,'Cancel',()=>{confirm.remove();cancel.remove();discard.hidden=false;});
            const confirm=btn(actions,'Discard this draft',async()=>{
              try{
                if(row.key===session?.key){
                  clearTimeout(timer);timer=null;
                  session.tools.clear();session.pending.clear();session.model=session.editors=session.stored=false;
                  session.dirty=false;
                  message('Drafts');
                }
                await removeDraft(db,row.key);await load();
              }catch(e){note.textContent=e.message;}
            },'sr-discard');
            cancel.focus();
          });
          for(const tool of row.tools){
            const line=el(card,'div','','sr-tool');
            btn(line,tool.title,()=>resume(tool.key),'sr-continue');
            const remove=btn(line,'×',()=>{
              remove.hidden=true;
              const cancel=btn(line,'Cancel',()=>{confirm.remove();cancel.remove();remove.hidden=false;});
              const confirm=btn(line,'Discard editor',async()=>{
                try{
                  if(session?.key===row.key){
                    session.tools.delete(tool.key);session.pending.delete(tool.key);
                  }
                  const data=await readDraft(db,row.key);
                  if(!data.project)throw Error('The working copy has been removed.');
                  const tools=data.tools.filter(t=>t.key!==tool.key);
                  await transaction(db,'readwrite',(dir,projects,editors)=>{
                    dir.put({...row,tools:row.tools.filter(t=>t.key!==tool.key)},row.key);
                    editors.put(tools,row.key);
                  });
                  await load();
                }catch(e){note.textContent=e.message;}
              },'sr-discard');
              cancel.focus();
            });
            remove.title='Discard editor · '+tool.title;remove.setAttribute('aria-label',remove.title);
          }
        }
        const b=get('drafts');if(b)b.textContent=rows.length?'Recover drafts · '+rows.length:'Recover drafts…';
      }catch(e){note.textContent='Cannot open local recovery. '+e.message;}
    }
    await load();
  }
  status.onclick=show;
  message('Drafts');
  if(enabled)void connect().catch(failed);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush();});
  window.addEventListener('pagehide',e=>{
    flush();
    if(!e.persisted&&session?.stored)try{sessionStorage.setItem(lastKey,session.key);}catch{}
  });
  return {begin,model,saved,track,launch,show,flush,get available(){return enabled&&!warning;}};
}
