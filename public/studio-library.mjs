// A revision remains a standard Studio import. The extra metadata describes
// the frozen file and is not copied into the next editable project.
import {exportScenario,importScenario,newId} from './scenarios.mjs';

const suffix='.ofstudio.json';
const check=(condition,message)=>{if(!condition)throw new Error(message)};
const utc=t=>new Date(t).toISOString();
const size=text=>new TextEncoder().encode(text).byteLength;
const revisionId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
const validLabel=value=>typeof value==='string'&&value.length<=100&&!/[\x00-\x1f]/.test(value);
const shortSlug=v=>v.normalize('NFKD').replace(/[^A-Za-z0-9]+/g,'-').slice(0,42).replace(/^-+|-+$/g,'')||'Scenario';
async function digest(data){
  const bytes=new TextEncoder().encode(JSON.stringify(data));
  if(!globalThis.crypto?.subtle){
    const {incrementalSha256}=await import('./local-sha256.mjs');
    return incrementalSha256().update(bytes).digest();
  }
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('');
}
function fileName(project,meta){
  const timestamp=utc(meta.createdAt).replace(/[-:.]/g,'');
  return timestamp+'-'+shortSlug(project.name)+'-'+meta.scope+'-'+meta.id+suffix;
}
export async function makeLibraryRevision(project,{includePrivate=false,label='',parent=null}={}){
  check(validLabel(label)&&(parent===null||revisionId(parent)),'Use a version label of up to 100 characters.');
  const data=JSON.parse(exportScenario(project,{includePrivate}));
  const meta={version:1,id:newId(),createdAt:Date.now(),label:label.trim(),scope:includePrivate===true?'full':'orbit',parent};
  const content={...data,revision:meta};
  meta.sha256=await digest(content);
  const json=JSON.stringify(content);
  return {json,filename:fileName(data.project,meta),meta,project:data.project};
}
export async function inspectLibraryRevision(json){
  check(typeof json==='string','Choose a Studio project.');
  const project=importScenario(json); // Validate the complete envelope, allocate a fresh ID.
  const data=JSON.parse(json),meta=data.revision;
  if(!meta)return {project,meta:null,integrity:'Standard scenario · no revision hash'};
  check(meta.version===1&&revisionId(meta.id)&&(meta.parent===null||revisionId(meta.parent))&&
    ['orbit','full'].includes(meta.scope)&&validLabel(meta.label)&&
    Number.isSafeInteger(meta.createdAt)&&Number.isFinite(new Date(meta.createdAt).getTime()),
    'Unsupported or invalid project version information.');
  if(meta.scope==='orbit'){
    const p=data.project;
    check(p.targets.length===0&&!p.workspace&&!p.lab&&!p.study&&!p.coverageDefinitions&&!p.reports&&!p.runs&&!p.science&&!p.camera&&
      p.records.every(r=>!r[16]?.samples&&r[16]?.insertion==null&&!r[16]?.exchange&&!r[16]?.positionFit),
      'This file contains data outside the advertised orbit-only scope.');
  }
  let integrity='No integrity hash';
  if(meta.sha256!=null){
    check(typeof meta.sha256==='string'&&/^[a-f0-9]{64}$/.test(meta.sha256),'Invalid SHA-256 checksum.');
    const {sha256,...withoutHash}=meta;
    const actual=await digest({...data,revision:withoutHash});
    check(sha256===actual,'This revision has changed. Its SHA-256 checksum does not match.');
    integrity='SHA-256 verified';
  }
  return {project,meta,integrity};
}
export async function listLibraryFiles(directory){
  const files=[];
  for await(const [name,handle] of directory.entries()){
    if(handle.kind!=='file'||!name.toLowerCase().endsWith(suffix))continue;
    files.push({name,read:()=>handle.getFile()});
  }
  return files.sort((a,b)=>b.name.localeCompare(a.name));
}
export async function writeLibraryRevision(directory,revision){
  // Request write access on this user action only. A new random ID is
  // generated for each preview. Never truncate an existing named revision.
  const {filename,json,project,meta}=revision;
  check(revisionId(meta?.id)&&['full','orbit'].includes(meta.scope)&&filename===fileName(project,meta),
    'Create a fresh revision before saving.');
  if(directory.requestPermission){
    check(await directory.requestPermission({mode:'readwrite'})==='granted','Folder write permission was not granted. Download a copy instead.');
  }
  let exists=false;
  try{await directory.getFileHandle(filename);exists=true}
  catch(e){if(e.name!=='NotFoundError')throw e}
  check(!exists,'This revision already exists. Preview a new version to save another copy.');
  const handle=await directory.getFileHandle(filename,{create:true});
  const writable=await handle.createWritable({mode:'exclusive',keepExistingData:true});
  try{
    check((await handle.getFile()).size===0,'The new version name is occupied. No existing content was replaced.');
    await writable.write(json);
    await writable.close();
  }catch(e){
    try{await writable.abort()}catch{}
    throw e;
  }
  const saved=await handle.getFile();
  check(saved.size===size(json)&&await saved.text()===json,'The saved revision could not be verified. Keep a separate download.');
}

export async function openLibrary(ctx){
  const {download}=await import('./studio-plot.mjs');
  const {el,btn,input}=ctx;
  const w=ctx.windowFor('project-library','Project library','wide'),host=w.body;
  const canPick=window.isSecureContext&&typeof window.showDirectoryPicker==='function';
  let folder=null,files=[],pending=null,parent=null,serial=0,previewSerial=0;
  // Keep the last imported revision only on this desk, and only when
  // making a new version from the same local project.
  if(ctx.lastLibraryRevision?.project===ctx.project.id)parent=ctx.lastLibraryRevision.id;
  const scope=el(host,'div','','sd-actions');
  const inspector=el(scope,'a','Inspect file read-only ↗');
  Object.assign(inspector,{href:'/inspect',target:'_blank',rel:'noopener'});inspector.style.color='#83dcd7';
  const target=el(host,'div','','sd-source');
  const browse=btn(scope,'Choose folder…',async()=>{
    try{
      const handle=await window.showDirectoryPicker({id:'orbital-field-projects',mode:'read'});
      if(!host.isConnected)return;
      folder=handle;refreshTarget();await refresh();
    }catch(e){if(e.name!=='AbortError')throw e}
  });
  browse.hidden=!canPick;
  const refreshBtn=btn(scope,'Refresh',refresh);
  const disconnect=btn(scope,'Disconnect',()=>{folder=null;files=[];refreshTarget();list()});
  const picker=el(scope,'input');picker.type='file';picker.multiple=true;picker.accept='.json,application/json';picker.hidden=true;
  btn(scope,'Choose project files…',()=>picker.click());
  picker.onchange=()=>{
    const chosen=[...picker.files];picker.value='';if(!chosen.length)return;
    folder=null;files=chosen.map(f=>({name:f.name,read:async()=>f}));
    refreshTarget();list();
  };
  el(host,'p',canPick?
    'Use a local or shared folder available to this browser. The list shows version files in that folder only. Opening a version creates a new local copy.':
    'This browser or connection cannot select folders. Download versions and open project files here. Compatible browsers on localhost or HTTPS also support folder access.','sd-source');
  const entries=el(host,'div','','sd-fields');
  entries.style.cssText='max-height:150px;min-height:0;overflow:auto';
  const detail=el(host,'div','','sd-summary');
  const editor=el(host,'div');
  el(editor,'h3','Create a version · '+ctx.project.name);
  if(parent)el(editor,'p','Based on revision '+parent.slice(0,10),'sd-source');
  const name=input(editor,'Version label (optional)','versionLabel','','text',{required:false,maxLength:100,placeholder:'e.g. April coverage baseline'});
  const label=el(editor,'label','','sd-actions');
  const privacy=el(label,'input');privacy.type='checkbox';privacy.name='includePrivate';privacy.style.appearance='auto';
  el(label,'span','Include private data and full scenario');
  const notice=el(editor,'p','','sd-source');
  const row=el(host,'div','','sd-actions');
  const preview=el(host,'div','','sd-summary');
  btn(row,'Preview new version',async()=>{
    reset();
    const seq=previewSerial;
    const revision=await makeLibraryRevision(ctx.snapshot(),{includePrivate:privacy.checked,label:name.value,parent});
    if(seq!==previewSerial||!host.isConnected)return;
    pending=revision;
    describe(preview,revision);
    el(preview,'div',revision.filename+' · '+(size(revision.json)/1024).toFixed(1)+' KiB · Frozen at preview time');
    const actions=el(preview,'div','','sd-actions');
    btn(actions,'Download version',()=>download(revision.json,revision.filename,'application/json'),'primary');
    if(folder){
      const selected=folder;
      btn(actions,'Save new version in '+selected.name,async()=>{
        check(pending===revision&&folder===selected,'The destination changed. Preview again.');
        preview.inert=true;
        try{
          await writeLibraryRevision(selected,revision);
          if(folder===selected&&pending===revision){
            reset();await refresh();
            w.notice.textContent='Saved and verified '+revision.filename;
          }
        }finally{preview.inert=false}
      });
    }
    preview.scrollIntoView({block:'nearest'});
  },'primary');
  function describe(node,{project:p,meta,integrity}){
    const description=meta?meta.scope==='full'?'Full scenario · may contain private data':'Orbit-only version':'Standard scenario · may contain private data';
    el(node,'strong',p.name+' · '+description);
    if(meta)el(node,'div',(meta.label?meta.label+' · ':'')+utc(meta.createdAt)+' · '+meta.id.slice(0,10)+(meta.parent?' · from '+meta.parent.slice(0,10):''));
    el(node,'div',utc(p.start)+' — '+utc(p.end));
    el(node,'div',p.records.length+' spacecraft · '+p.targets.length+' locations · '+(p.lab?.nodes?.length??0)+' components · '+
      (p.lab?.reports?.length??0)+' report definitions · '+(p.coverageDefinitions?.length??0)+' coverage definitions');
    el(node,'div','Schema '+(meta?.version??'—')+' · '+(integrity??'SHA-256 included'));
  }
  function reset(){
    previewSerial++;pending=null;preview.replaceChildren();
    notice.className=privacy.checked?'sd-warning':'sd-source';
    notice.textContent=privacy.checked?
      'The file may include private locations, observations, trajectories, analyses, frozen outputs and workspace settings. Anyone with the file can read them.':
      'Orbit-only keeps scenario and spacecraft names, orbit inputs and force settings. It omits locations, sampled trajectories, analysis definitions and views. Version labels and filenames are visible.';
    w.notice.textContent='Nothing is saved to a folder automatically.';
  }
  function refreshTarget(){
    refreshBtn.hidden=disconnect.hidden=!folder;
    target.textContent=folder?'Selected folder · '+folder.name:'Portable files · No folder connected';
    reset();
  }
  function list(){
    serial++;entries.replaceChildren();detail.replaceChildren();
    if(!files.length)el(entries,'p',folder?'No .ofstudio.json revisions here yet.':'Select project files to inspect or open a copy.','sd-source');
    for(const item of files){
      const b=btn(entries,item.name,async()=>{
        const seq=++serial;
        detail.replaceChildren();
        for(const entry of entries.querySelectorAll('button'))entry.setAttribute('aria-pressed',String(b===entry));
        const file=await item.read();
        const copy=await inspectLibraryRevision(await file.text());
        if(seq!==serial||!host.isConnected)return;
        describe(detail,copy);
        btn(detail,'Open as new local project',async()=>{
          if(seq!==serial)return;
          await ctx.openProject(copy.project,true);
          ctx.lastLibraryRevision=copy.meta?{project:copy.project.id,id:copy.meta.id}:null;
        },'primary');
      });
      b.title=item.name;
    }
  }
  async function refresh(){
    const handle=folder;
    if(!handle)return;
    const seq=++serial;
    entries.replaceChildren();detail.replaceChildren();
    const found=await listLibraryFiles(handle);
    if(seq!==serial||handle!==folder)return;
    files=found;list();
  }
  editor.oninput=reset;refreshTarget();list();
}
