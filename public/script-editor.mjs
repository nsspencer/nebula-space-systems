import {expandScript} from './script-program.mjs';
import {labWorker,getCompute} from './compute-settings.mjs';
import {compileRecipe} from './studio-script.mjs';
export {expandScript,scriptRecording} from './script-program.mjs';

const stringify=value=>JSON.stringify(value,null,2);
const safeArray=value=>Array.isArray(value)?value:[];
const example=()=>({
  version:1,
  args:{site:'point:example-ridge',lat:37.5,lon:-111},
  functions:{
    station:{params:['key','north','east'],commands:[
      {action:'insert',kind:'point',id:{$param:'key'},spec:{label:'Example ridge',latitude:{$param:'north'},longitude:{$param:'east'},heightKm:1.2}}
    ]}
  },
  commands:[
    {call:'station',with:{key:{$param:'site'},north:{$param:'lat'},east:{$param:'lon'}}},
    {action:'describe',id:{$param:'site'}}
  ]
});

function node(parent,tag,text,cls){
  const e=document.createElement(tag);
  if(text)e.textContent=text;
  if(cls)e.className=cls;
  if(parent)parent.append(e);
  return e;
}
function button(parent,label,action,tip){
  const b=node(parent,'button',label);b.type='button';
  if(tip)b.title=tip;
  b.addEventListener('click',action);
  return b;
}

export async function copyCommands(field,status){
  field.focus();field.select();
  try{await navigator.clipboard.writeText(field.value);status('Copied project commands.');}
  catch{status('Commands selected. Press Ctrl+C or use Copy.');}
}

// Reusable, read-only preview. The editor and recovery draft stay mounted.
export function reviewCommands(ctx,program,title,detail){
  const dialog=node(ctx.root,'dialog','','se-preview');
  dialog.setAttribute('aria-label','Review script');
  node(dialog,'h3',title);
  node(dialog,'p',detail??'Review before sharing. This script can contain private values. Replay it against the project before this edit.');
  const field=node(dialog,'textarea');field.readOnly=true;field.spellcheck=false;
  field.setAttribute('aria-label','Project edits in JSON');
  field.value=stringify(program);
  const row=node(dialog,'div','','sd-actions');
  const feedback=node(dialog,'p');feedback.setAttribute('role','status');
  const status=text=>feedback.textContent=text;
  status('Preview only. Check runs on a temporary project copy.');
  button(row,'Copy commands',()=>copyCommands(field,status));
  const check=button(row,'Check',async()=>{
    check.disabled=true;
    status('Checking commands against a temporary project copy…');
    const baseline=ctx.graph;
    try{
      const {validate}=await catalog();
      const issue=validate(program)[0];
      if(issue)throw Error(issue.path+' · '+issue.message);
      await ctx.compute({mode:'actions',document:program},ctx.snapshot());
      if(baseline!==ctx.graph)throw Error('The project changed. Reopen the preview before applying.');
      status('Checked '+program.commands.length+' command'+(program.commands.length===1?'':'s')+(program.request?' and request':'')+'. No changes applied.');
    }catch(e){status(e.message);}
    finally{check.disabled=false;}
  });
  button(row,'Save script',()=>{
    const link=node(dialog,'a');
    link.download='orbital-edits.json';
    const url=URL.createObjectURL(new Blob([field.value],{type:'application/json'}));
    link.href=url;link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  });
  button(row,'Close',()=>dialog.close()).className='primary';
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();field.focus();field.setSelectionRange(0,0);field.scrollTop=0;field.scrollLeft=0;
}

function locatedError(source,error){
  const at=/position (\d+)/.exec(error.message);
  if(!(error instanceof SyntaxError&&at))return error.message;
  const offset=Number(at[1]),prefix=source.value.slice(0,offset);
  source.setSelectionRange(offset,offset+1);source.focus();
  return 'Line '+prefix.split('\n').length+', column '+(offset-prefix.lastIndexOf('\n'))+' · '+error.message;
}
function textSlot(source){
  const at=source.selectionStart,prev=source.value.slice(0,at);
  // Suggest only in plain JSON string values, never inside arbitrary text.
  const match=/"([a-zA-Z0-9_]+)"\s*:\s*"([^"\\\r\n]*)$/.exec(prev);
  if(!match)return;
  const end=at+source.value.slice(at).search(/["\\\r\n]/);
  const value=match[2];
  return {key:match[1],value,from:at-value.length,to:end>=at?end:at};
}

// Keep preview jobs on their own budgeted worker. Stop never terminates a
// neighboring report or an unrelated command on the shared desk worker.
function preview(project,doc,studyOutputs,progress){
  const worker=labWorker();
  let cancel;
  const result=new Promise((resolve,reject)=>{
    cancel=()=>reject(Error('Preview stopped. No edits applied.'));
    worker.onmessage=({data})=>{
      if('progress' in data){progress(data.progress);return;}
      if(data.error)reject(Error(data.error));else resolve(data.result);
    };
    worker.onerror=e=>reject(Error(e.message||'Could not start preview.'));
    worker.postMessage({serial:1,compute:getCompute(),project:{...project,workspace:{...project.workspace,desk:undefined}},
      request:{mode:'actions',document:doc,studyOutputs,progress:true}});
  }).finally(()=>worker.terminate());
  return {cancel,result};
}

let catalogPromise;
async function catalog(){
  if(!catalogPromise)catalogPromise=import('./command-catalog.mjs').then(m=>({...m.commandCatalog(),validate:m.validateCommands}));
  try{return await catalogPromise;}catch(e){catalogPromise=null;throw e;}
}

export function scriptEditor({source,bar,log,recorder,project,graph,selected,ctx,snapshot,write}){
  const inspect=source.parentElement,tools=node(null,'div','','se-tools');
  log.setAttribute('aria-label','Script output');
  source.before(tools);
  const head=node(tools,'div','','se-line');
  const detail=node(tools,'details','','se-library');
  node(detail,'summary','Commands & functions');
  const recorderBox=node(tools,'div','','se-records');
  const status=node(null,'div','','se-status');
  status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const suggestions=node(null,'div','','se-complete');
  suggestions.hidden=true;source.after(suggestions,status);
  const feedback=(text,error=false)=>{status.textContent=text;status.classList.toggle('se-error',error);};
  const report=e=>feedback(locatedError(source,e),true);
  const handle=fn=>async e=>{try{await fn(e);}catch(err){report(err);}};
  const expand=button(head,'Expand',()=>{
    const wide=tools.classList.toggle('se-wide');
    expand.textContent=wide?'Shrink':'Expand';
    expand.setAttribute('aria-pressed',String(wide));
    if(wide)inspect.scrollTop=0;
    source.focus({preventScroll:true});
  },'Change the editor size');
  const check=button(head,'Check',handle(()=>debug(false)),'Evaluate on a detached scenario. No changes saved.');
  const step=button(head,'Step',handle(()=>debug(true)),'Preview the next expanded command without applying it');
  const reset=button(head,'Reset',()=>{clear();feedback('Debugger reset. No edits applied.');},'Discard the debug session');
  reset.hidden=true;
  const record=button(head,'Record',handle(()=>{
    if(recorder.active){recorder.stop();feedback('Recording stopped. Review your edits below.');}
    else{
      if(recorder.count&&!confirm('Discard the previous recording and start again?'))return;
      recorder.start(project());
      feedback('Recording analysis edits, Properties, Graphics manager and Use quantity effects. Select Recording to review.');
    }
    showRecording();
  }),'Record analysis edits made in this scenario');
  let previous;
  const use=button(recorderBox,'Use edits',handle(()=>{
    const doc=recorder.document();
    if(previous===undefined&&source.value.trim()&&!['list','ops'].includes(source.value.trim())){
      previous=source.value;restore.hidden=false;
    }
    replace(doc);
    feedback('Loaded a standalone replay. Use the original starting scenario. Review private values before sharing.');
  }),'Open the recorded edits as a standalone script');
  const addEdits=button(recorderBox,'Append edits',handle(()=>{
    append(recorder.document().commands);
    feedback('Appended edits to this script. Check for duplicated objects before running.');
  }),'Add the recorded transactions after the commands already in the editor');
  const restore=button(recorderBox,'Previous script',()=>{
    if(previous===undefined)return;
    clear();
    const current=source.value;
    write(previous);previous=current;cursor();
    feedback('Switched scripts. Select Previous script to switch back.');
  },'Switch between these two drafts while the Console stays open');
  restore.hidden=true;
  const discard=button(recorderBox,'Discard',()=>{recorder.clear();showRecording();feedback('Recording discarded.');});
  const recordingInfo=node(recorderBox,'p');
  function showRecording(){
    const active=recorder.active,n=recorder.count;
    record.setAttribute('aria-pressed',String(active));
    record.textContent=active?'End':'Record';
    record.title=active?'Stop recording':'Record analysis edits made in this scenario';
    ctx.updateRecording();
    recorderBox.hidden=!n&&!active&&!recorder.error;
    use.hidden=addEdits.hidden=discard.hidden=active||!n;
    recordingInfo.textContent=(recorder.error?recorder.error+' ':'')+(active?'Recording · ':'')+n+
      (n===1?' edit':' edits')+' · Analysis inputs, property edits, marker graphics and quantity effects. May contain private data. Kept in memory until discarded or switching scenarios.';
  }
  showRecording();

  let session,job,revision=0,choices=[],highlight=0,lazy;
  function clear(){
    job?.cancel();job=null;session=null;revision++;
    step.textContent='Step';reset.hidden=true;
    check.disabled=step.disabled=false;reset.textContent='Reset';
    hide();
  }
  const watch=new MutationObserver(()=>{
    if(!source.isConnected){clear();clearTimeout(lazy);watch.disconnect();}
  });
  watch.observe(inspect,{childList:true});
  const cursor=()=>{
    if(session||job)return;
    const prefix=source.value.slice(0,source.selectionStart);
    feedback('Ln '+prefix.split('\n').length+' · Col '+(source.selectionStart-prefix.lastIndexOf('\n'))+' · Ctrl+Space to complete');
  };
  cursor();
  function replace(doc){
    clear();
    write(stringify(doc));source.setSelectionRange(0,0);source.scrollTop=0;
    cursor();
  }
  function append(commands){
    let target={version:1,commands:[]};
    if(source.value.trim()&&!['list','ops'].includes(source.value.trim())){
      if(!source.value.trimStart().startsWith('{'))throw Error('Save the text recipe and clear the editor before adding JSON commands.');
      target=JSON.parse(source.value);
      if(target.version!==1||!Array.isArray(target.commands))throw Error('Use a version 1 commands array or clear the editor first.');
    }
    replace({...target,commands:target.commands.concat(commands)});
    source.scrollTop=source.scrollHeight;
    source.focus({preventScroll:true});
  }
  function showLog(value){
    const text=stringify(value);
    log.textContent=text.length>100000?text.slice(0,100000)+'\n… Preview shortened.':text;
  }
  async function debug(single){
    if(job)return;
    detail.open=false;
    const script=source.value,baseline=project();
    if(!script.trimStart().startsWith('{')){
      clear();
      if(single)throw Error('Step through a JSON command script. For text recipes use Check.');
      const result=compileRecipe(baseline,script);
      log.textContent=result.output;
      feedback('Recipe checked · No changes applied.');
      return;
    }
    if(!single||session?.text!==script||session?.baseline!==baseline||session?.done)clear();
    const stamp=revision;
    const live=()=>revision===stamp&&source.value===script&&source.isConnected&&project()===baseline;
    check.disabled=step.disabled=true;reset.hidden=false;reset.textContent='Stop';
    try{
      if(!session){
        const program=expandScript(JSON.parse(script));
        const {validate}=await catalog();
        if(!live())return;
        const issues=validate(program);
        if(issues.length){
          const problem=issues[0];
          showLog(issues);
          feedback(problem.path+' · '+problem.message+' '+(problem.hint??''),true);return;
        }
        session={baseline,text:script,program,project:snapshot(),i:0};
      }
      const {program,i}=session,n=program.commands.length;
      const final=!single||i>=n;
      const doc=final?(single?{version:1,commands:[],request:program.request}:program):
        {version:1,commands:[program.commands[i]]};
      const label=single?(final?'Request':'Step '+(i+1)+' / '+n+' · '+doc.commands[0].action):'Check';
      const needs=doc.commands.some(c=>c.action==='providers'||c.action==='bindQuantity'&&String(c.key).startsWith('study:'));
      const outputs=needs?ctx.studyOutputs():[];
      const studies=outputs.length?(await import('./study-outputs.mjs')).packStudyFields(outputs,doc):[];
      if(!live())return;
      feedback(label+' · Working locally…');
      job=preview(session.project,doc,studies,v=>{
        if(live()&&Number.isFinite(v))feedback(label+' · '+Math.round(100*v)+'%');
      });
      const result=await job.result;
      if(!live())return;
      const done=final||i+1===n&&!program.request;
      session={...session,project:result.project,i:i+1,done};
      const next=done?null:i+1<n?program.commands[i+1]:program.request;
      const response={...(single&&{preview:label}),responses:result.responses,answer:result.answer,
        ...(result.request&&!result.answer&&{request:result.request,note:'Run script to compute the full report or map.'}),
        ...(next&&{next})};
      showLog(response);
      feedback(label+' · '+(done?'Ready':'Next · '+(next.action??'request'))+' · No edits applied.');
      step.textContent=done?'Restart':'Next';
    }catch(e){
      if(live()){
        const message=single&&session?'Step '+(session.i+1)+' · '+e.message:locatedError(source,e);
        feedback(message,true);log.textContent=message;
      }
    }finally{
      if(revision===stamp){
        job=null;
        if(!live())clear();
        check.disabled=step.disabled=false;reset.textContent='Reset';reset.hidden=!session;
      }
    }
  }

  detail.ontoggle=handle(async()=>{
    if(!detail.open||detail.dataset.ready)return;
    const data=await catalog();
    if(!source.isConnected||detail.dataset.ready)return;
    detail.dataset.ready='1';
    const nav=node(detail,'div','','se-line');
    button(nav,'Function example',()=>{
      if(source.value.trim()&&!['list','ops'].includes(source.value.trim())&&!confirm('Replace the current editor contents with a function example?'))return;
      detail.open=false;replace(example());
      feedback('Change args to reuse the station function. Step previews the expanded commands.');
    });
    button(nav,'Expand calls',handle(()=>{
      detail.open=false;replace(expandScript(JSON.parse(source.value)));
      feedback('Calls expanded. Save the original function definitions separately if you need them.');
    }),'Convert the editor to plain commands');
    node(detail,'p','Named functions take JSON arguments. Use {"$param":"name"} for a value. Ctrl+Space completes action, kind, call and object ID strings.');
    const find=node(detail,'input');find.type='search';find.placeholder='Find a command…';find.setAttribute('aria-label','Search command catalog');
    const list=node(detail,'select');list.setAttribute('aria-label','Command examples');list.size=4;
    const summary=node(detail,'p');
    const all=data.commands.map(c=>({...c,key:c.action})).concat(safeArray(data.kinds).map(k=>({...k,key:'insert · '+k.kind})));
    let matches=[];
    const current=()=>matches[list.selectedIndex];
    const row=node(detail,'div','','se-line');
    const useExample=button(row,'Add example',handle(()=>{
      const entry=current();
      if(!entry?.example)throw Error('No example for this command.');
      append([...(entry.setup??[]),entry.example]);detail.open=false;
      feedback('Added '+entry.key+' with prerequisites. Review IDs and dates before running.');
    }));
    const view=button(row,'Schema',()=>{showLog(current().inputSchema);log.scrollIntoView({block:'nearest'});});
    const selection=button(row,'Describe selected',handle(()=>append([{action:'describe',id:selected()}])));
    selection.hidden=!graph()?.items.has(selected());
    list.onchange=()=>{
      const c=current();summary.textContent=c?.description??'No match. Try the operation name.';
      useExample.disabled=!c?.example;view.disabled=!c?.inputSchema;
    };
    find.oninput=()=>{
      const term=find.value.trim().toLowerCase();
      matches=all.filter(c=>(c.key+' '+c.description).toLowerCase().includes(term));
      list.replaceChildren(...matches.map(c=>new Option(c.key,c.key)));
      list.selectedIndex=matches.length?0:-1;list.onchange();
    };
    find.oninput();
  });

  function hide(){
    suggestions.hidden=true;suggestions.replaceChildren();choices=[];highlight=0;
    source.removeAttribute('aria-activedescendant');
  }
  function focusChoice(){
    [...suggestions.children].forEach((el,i)=>el.setAttribute('aria-selected',String(i===highlight)));
    const choice=suggestions.children[highlight];
    if(choice){
      source.setAttribute('aria-activedescendant',choice.id);
      choice.scrollIntoView({block:'nearest'});
    }
  }
  function accept(index){
    const slot=textSlot(source),value=choices[index]?.key;
    if(!slot||value==null)return hide();
    source.setRangeText(JSON.stringify(value).slice(1,-1),slot.from,slot.to,'end');
    source.dispatchEvent(new Event('input',{bubbles:true}));
    clearTimeout(lazy);hide();source.focus({preventScroll:true});
  }
  async function complete(explicit){
    const last=revision,slot=textSlot(source);
    hide();
    if(!slot){if(explicit)feedback('Place the caret inside an action, kind, call or object ID string.');return;}
    const {key,value}=slot;
    if(!explicit&&!value.length)return;
    const data=await catalog();
    if(last!==revision||!source.isConnected||document.activeElement!==source)return;
    const query=value.toLowerCase();
    const options=[];
    function add(key,label){
      if(typeof key!=='string'||!key)return;
      if(!key.toLowerCase().includes(query)&&!String(label).toLowerCase().includes(query))return;
      options.push({key,label});
    }
    if(key==='action')for(const c of data.commands)add(c.action,c.description);
    else if(key==='kind')for(const k of safeArray(data.kinds))add(k.kind,k.description);
    else if(key==='call'){
      try{for(const name of Object.keys(JSON.parse(source.value).functions??{}))add(name,'Defined function');}catch{}
    }else if(['id','from','to','target','parent','owner','partner'].includes(key)){
      for(const item of graph().items.values())add(item.id,item.name);
      try{
        for(const c of JSON.parse(source.value).commands??[])if(c.action==='insert'&&!graph().items.has(c.id))add(c.id,'In this script');
      }catch{}
    }
    options.sort((a,b)=>Number(b.key.toLowerCase().startsWith(query))-Number(a.key.toLowerCase().startsWith(query)));
    choices=options.slice(0,12);
    if(!explicit&&choices[0]?.key===value)choices=[];
    if(!choices.length){if(explicit)feedback('No matching command, object or function.');return;}
    suggestions.setAttribute('role','listbox');suggestions.id='se-picks';
    source.setAttribute('aria-controls',suggestions.id);
    source.setAttribute('aria-autocomplete','list');
    suggestions.hidden=false;
    choices.forEach((item,i)=>{
      const b=button(suggestions,item.key,()=>accept(i),item.label);
      b.id='se-pick-'+i;b.setAttribute('role','option');b.tabIndex=-1;
      node(b,'span',item.label);b.onmousedown=e=>e.preventDefault();
    });
    focusChoice();
  }
  source.addEventListener('input',()=>{
    clear();cursor();
    clearTimeout(lazy);
    if(source.value.trimStart().startsWith('{'))lazy=setTimeout(()=>complete(false).catch(report),135);
  });
  source.addEventListener('keydown',e=>{
    const command=e.ctrlKey||e.metaKey;
    if(command&&e.code==='Space'){
      e.preventDefault();clearTimeout(lazy);complete(true).catch(report);return;
    }
    if(command&&e.key==='Enter'){clear();return;}
    if(!choices.length)return;
    if(e.key==='Escape'){hide();e.preventDefault();e.stopPropagation();return;}
    if(e.key==='Enter'||e.key==='Tab'&&!e.shiftKey){e.preventDefault();accept(highlight);return;}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();highlight=(highlight+(e.key==='ArrowDown'?1:-1)+choices.length)%choices.length;focusChoice();return;
    }
    hide();
  },true);
  source.addEventListener('blur',()=>{clearTimeout(lazy);hide();});
  source.addEventListener('click',()=>{hide();cursor();});
  bar.addEventListener('click',clear,true);
}
