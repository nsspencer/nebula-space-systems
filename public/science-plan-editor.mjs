// One local, non-executing review surface for both analyst and agent edits.
// The only write path is an explicit confirmation of a same-revision preview.
import {showEstimate} from './science-resources.mjs';

const pretty=value=>JSON.stringify(value,null,2);
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const text=value=>typeof value==='string'?value:JSON.stringify(value);
function parse(value,name){
  try{return JSON.parse(value)}catch(e){throw Object.assign(Error(name+' · '+e.message),{code:'JSON',path:name})}
}
function valueOf(definition,path){
  let value=definition;
  for(const key of path.split('.')){
    if(Array.isArray(value)&&!/^\d+$/.test(key))value=value.find(entry=>entry?.id===key);
    else if((Array.isArray(value)||object(value))&&Object.hasOwn(value,key))value=value[key];
    else return undefined;
  }
  return value;
}
function properties(d){
  const paths=[];
  for(const p of d?.parameters??[])paths.push('parameters.'+p.id+'.value');
  paths.push('name','description','failurePolicy','seed',d?.engine==='transform'?'spec':'source');
  for(const p of d?.inputs??[])paths.push('inputs.'+p.id);
  for(const p of d?.outputs??[])paths.push('outputs.'+p.id);
  for(const [i] of (d?.checks??[]).entries())paths.push('checks.'+i+'.expected');
  if(d?.defaults)paths.push('defaults');
  if(d?.engine==='python')paths.push('packages','vectorBatch');
  return paths.map(path=>[path,path]);
}
function propertyValue(type,value){
  if(type==='text')return value;
  const v=parse(value,'New value');
  if(type==='number'&&!Number.isFinite(v))throw Error('Enter a finite JSON number.');
  if(type==='boolean'&&typeof v!=='boolean')throw Error('Use true or false.');
  return v;
}
function showIssues(el,parent,issues){
  const list=el(parent,'ul','','sci-issues');
  for(const issue of issues){
    const li=el(list,'li');
    const path=Array.isArray(issue.path)?issue.path.join('.'):issue.path;
    el(li,'strong',[issue.code,path].filter(Boolean).join(' · ')||'Review required');
    el(li,'div',issue.message??String(issue));
    if(issue.hint)el(li,'small',issue.hint);
  }
}
function identifiers(el,panel,title,items){
  if(!items?.length)return;
  const box=el(panel,'details');box.open=items.length<=6;
  el(box,'summary',title+' · '+items.length.toLocaleString());
  const list=el(box,'ul');
  for(const entry of items)el(list,'li',text(entry));
}
function showPlan(el,host,plan){
  el(host,'strong',plan.valid?'Plan ready for review':'Plan needs changes',plan.valid?'sci-study-count':'sci-warn');
  if(plan.issues?.length)showIssues(el,host,plan.issues);
  if(plan.estimate)showEstimate(el,el(host,'div'),plan.estimate);
  const steps=el(host,'ol','','sci-steps');
  for(const step of plan.steps??[]){
    const row=el(steps,'li'),state=step.current?'Current result':'Needs calculation';
    el(row,'strong',[step.id,step.engine,state].filter(Boolean).join(' · '));
    if(step.reason||step.validation)el(row,'div',[step.validation,step.reason].filter(Boolean).join(' · '),'sci-note');
    if(step.requiresApproval)el(row,'div','Separate operator approval required before execution.','sci-warn');
    if(step.estimate){
      const details=el(row,'details');
      el(details,'summary','Step resources');
      details.ontoggle=()=>{
        if(!details.open)return;
        details.ontoggle=null;
        showEstimate(el,el(details,'div'),step.estimate);
      };
    }
  }
  identifiers(el,host,'Dependencies',plan.dependencies);
  identifiers(el,host,'Affected objects',plan.affected);
}

export function sciencePlanEditor(ui){
  const {ctx:{el,project},body,row,button,field,select,sessionCall,notice}=ui;
  const defs=project.science?.definitions??[];
  const state=ui.planState??={id:ui.executionId??defs[0]?.id??'',batch:'',parameters:'',study:'',scope:'saved',source:'single'};
  const definition=()=>defs.find(d=>d.id===state.id);
  if(state.owner!==ui.executionId&&!state.propertyDirty&&!state.batch){
    state.id=ui.executionId??defs[0]?.id??'';
    state.path=undefined;
  }
  state.owner=ui.executionId;
  let ticket=0,closed=false;
  const panel=el(body,'div','','sci-plan');
  el(panel,'h3','Review before running');
  el(panel,'p','Use saved definitions or preview proposed changes. The plan checks dependencies, budgets and approvals without running code. Unsaved Definition drafts stay separate.','sci-note');
  const analysis=row(panel);
  const source=select(analysis,'Saved analysis',[['','Staged analysis ID'],...defs.map(d=>[d.id,d.name+' · '+d.id])],
    definition()?state.id:'');
  const id=field(analysis,'Analysis ID',state.id);
  const scenario=row(panel);
  const scope=select(scenario,'Plan inputs',[['saved','Saved definitions'],['patch','Include property edit'],['batch','Include batch']],state.scope);
  const mode=select(scenario,'Plan for',[['single','Single run'],['default','Saved study'],['study','Custom study']],state.source);
  const extras=el(panel,'details');
  extras.open=!!state.parameters||state.source==='study';
  el(extras,'summary','Optional plan inputs');
  const multiline=(parent,label,value,rows=4)=>{
    el(parent,'small',label);
    const input=el(parent,'textarea');
    input.setAttribute('aria-label',label);input.value=value;input.rows=rows;input.spellcheck=false;
    return input;
  };
  const overrides=multiline(extras,'Parameter overrides',state.parameters,3);
  overrides.placeholder='{"gain": 2}';
  const study=multiline(extras,'Plan study JSON',state.study);
  study.placeholder='Choose Custom study, then paste a study specification here.';
  const single=row(panel);
  const patch=el(panel,'details');
  patch.open=true;
  el(patch,'summary','Edit a property');
  el(patch,'small','Choose a property or enter a path. Arrays accept an item ID or a zero-based index.');
  const inputs=el(patch,'div');
  const batch=el(panel,'details');
  el(batch,'summary','Batch changes');
  el(batch,'p','Review a JSON array of capture, define, patch, style, remove, link or detach operations. The batch succeeds or fails together. Omit commit and revision on each operation.','sci-note');
  const edits=multiline(batch,'Batch edits',state.batch,7);
  edits.placeholder='[{"mode":"patch","id":"analysis","changes":[{"op":"set","path":"name","value":"New name"}]}]';
  batch.open=!!state.batch;
  const batchTools=row(batch);
  const review=el(panel,'section','','sci-review');
  review.setAttribute('aria-live','polite');
  const reset=()=>{
    ticket++;review.replaceChildren();
    if(state.previewed)el(review,'small','Inputs changed. Preview again before committing.');
    state.previewed=false;
  };
  if(state.previewed){
    reset();
    el(review,'small','A previous preview is no longer available.');
  }
  function setPath(path){
    const current=valueOf(definition(),path);
    state.path=path;
    state.type=typeof current==='string'||current===undefined?'text':
      ['number','boolean'].includes(typeof current)?typeof current:'json';
    state.value=state.type==='text'?current??'':pretty(current);
    state.op='set';state.propertyDirty=false;
  }
  function editTarget(key){
    if(state.propertyDirty&&!confirm('Discard the pending property value and change the plan target?'))return false;
    reset();state.id=key;state.path=undefined;
    id.value=key;source.value=definition()?key:'';
    drawEdit();
    return true;
  }
  source.onchange=()=>{if(!editTarget(source.value))source.value=definition()?state.id:''};
  id.oninput=reset;
  id.onchange=()=>{if(!editTarget(id.value.trim()))id.value=state.id};
  for(const [input,key] of [[scope,'scope'],[mode,'source'],[overrides,'parameters'],[study,'study'],[edits,'batch']]){
    const apply=()=>{
      state[key]=input.value;
      if(input===mode&&state.source==='study')extras.open=true;
      if(input===scope&&state.scope==='batch')batch.open=true;
      reset();
    };
    if(input===scope||input===mode)input.onchange=apply;else input.oninput=apply;
  }
  function drawEdit(){
    inputs.replaceChildren();
    const d=definition(),paths=properties(d);
    if(!state.propertyDirty)setPath(state.path||paths[0][0]);
    const line=row(inputs),keys=new Set(paths.map(([path])=>path));
    const pick=select(line,'Property',[...paths,['','Custom path']],keys.has(state.path)?state.path:'');
    const op=select(line,'Edit operation',[['set','Set value'],['remove','Remove property']],state.op);
    const path=field(row(inputs),'Property path',state.path);
    const current=valueOf(d,state.path);
    const before=el(inputs,'div','','sci-original');
    const currentText=()=>{
      const value=valueOf(d,state.path);
      before.textContent=value===undefined?'No saved value at this path.':'Saved · '+text(value);
    };
    currentText();
    const type=select(row(inputs),'Value type',[['number','Number'],['boolean','Boolean'],['text','Text'],['json','JSON']],state.type);
    const value=multiline(inputs,'New value',state.value,typeof current==='string'&&current.includes('\n')?6:2);
    const enable=()=>{value.disabled=type.disabled=state.op==='remove'};
    const pending=()=>{state.propertyDirty=true;reset()};
    enable();
    pick.onchange=()=>{
      if(!pick.value){path.focus();return}
      setPath(pick.value);drawEdit();reset();
    };
    path.oninput=()=>{
      state.path=path.value.trim();pick.value=keys.has(state.path)?state.path:'';
      currentText();pending();
    };
    type.onchange=()=>{state.type=type.value;pending()};
    op.onchange=()=>{state.op=op.value;enable();pending()};
    value.oninput=()=>{state.value=value.value;pending()};
    const tools=row(inputs);
    button(tools,'Preview edit',()=>preview('patch'));
    button(tools,'Add to batch',()=>{
      const list=readBatch();
      list.push(readPatch());
      edits.value=state.batch=pretty(list);scope.value=state.scope='batch';
      batch.open=true;reset();notice('Edit added to the review queue. No changes applied.');
    });
    button(tools,'Reload property',()=>{setPath(state.path);drawEdit();reset()});
  }
  function readPatch(){
    const change={op:state.op,path:state.path};
    if(state.op==='set')change.value=propertyValue(state.type,state.value);
    return {mode:'patch',id:state.id,changes:[change]};
  }
  function readBatch(){
    const list=parse(state.batch.trim()||'[]','Batch edits');
    if(!Array.isArray(list)||!list.every(object))throw Error('Supply a JSON array of edit objects.');
    return list;
  }
  function request(kind){
    if(kind==='patch')return readPatch();
    if(kind==='batch')return {mode:kind,edits:readBatch()};
    const args={mode:'plan',id:state.id};
    if(state.scope==='patch')args.edits=[readPatch()];
    if(state.scope==='batch')args.edits=readBatch();
    if(state.parameters.trim())args.parameters=parse(state.parameters,'Parameter overrides');
    if(state.source==='default')args.useDefaultStudy=true;
    if(state.source==='study')args.study=parse(state.study,'Plan study JSON');
    return args;
  }
  async function preview(kind){
    const revision=ui.revision(),step=++ticket;
    const valid=()=>!closed&&step===ticket&&ui.revision()===revision;
    review.replaceChildren();
    el(review,'p','Checking inputs…');
    state.previewed=false;
    const problem=e=>{
      if(closed||step!==ticket)return;
      review.replaceChildren();
      showIssues(el,review,[e]);
      notice(e.message,true);
    };
    try{
      const args={...request(kind),revision};
      const reply=await sessionCall(args);
      if(!valid())return;
      review.replaceChildren();
      if(kind==='plan'){
        showPlan(el,review,reply.plan);
        notice(reply.plan.valid?'Plan checked. Nothing ran.':'Review the issues in the plan.',!reply.plan.valid);
      }else{
        const summary=reply.preview,items=summary.edits;
        if(summary.revision!==revision)throw Error('Preview revision changed. Review again.');
        const title=kind==='patch'?'edit':'batch';
        el(review,'strong','Review '+title+' · '+items.length+' operation'+(items.length===1?'':'s'));
        const list=el(review,'ol');
        for(const item of items){
          const entry=el(list,'li');
          el(entry,'strong',[item.mode,item.id].filter(Boolean).join(' · '));
          if(item.changed?.length)el(entry,'div',item.changed.join(', '));
        }
        identifiers(el,review,'Affected objects',summary.affected);
        const details=el(review,'details');
        el(details,'summary','Exact request · revision '+revision);
        el(details,'pre',pretty(args));
        state.previewed=true;
        const submit=button(review,'Commit '+title,async()=>{
          if(!valid())throw Error('This preview is out of date. Review again.');
          if(!confirm('Apply the reviewed '+title+' to the saved scenario? This is one undoable change. No calculations will run.'))return;
          if(!valid())throw Error('This preview is out of date. Review again.');
          submit.disabled=true;
          try{
            panel.inert=true;
            await sessionCall({...args,commit:true},'of_custom',true);
            if(closed)return;
            state.previewed=false;
            if(kind==='batch'){state.batch='';state.scope='saved'}
            state.path=undefined;state.propertyDirty=false;
            const conflict=ui.afterPlan(state.id);
            notice(conflict?'Change applied. Your Definition draft conflicts with the new version.':
              'Applied '+title+'. Undo is available.',conflict);
          }catch(e){problem(e)}
          finally{panel.inert=false}
        },'sci-primary');
        notice('Preview ready. Review the changes before committing.');
      }
      review.scrollIntoView?.({block:'nearest'});
    }catch(e){problem(e)}
  }
  drawEdit();
  button(single,'Preview plan',()=>preview('plan'),'sci-primary');
  button(batchTools,'Preview batch',()=>preview('batch'));
  button(batchTools,'Clear batch',()=>{
    if(state.batch.trim()&&!confirm('Clear the pending batch? Saved project data stays intact.'))return;
    edits.value=state.batch='';reset();
  });
  return ()=>{closed=true;ticket++};
}
