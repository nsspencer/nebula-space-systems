import {compareMissions,compareBranches,sameMission,equal} from './automation-review.mjs';
import {branchInfo,listBranches,readBranch} from './automation-recovery.mjs';

export function optionText(row){
  return (row.version?'Version':'Branch')+' · '+row.label+' · '+row.name+' · '+new Date(row.saved).toLocaleString()+' · '+row.id.slice(0,6);
}
function element(tag,text){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  return node;
}
function summary(x){
  if(x===undefined)return 'Absent';
  if(Array.isArray(x))return x.length+' items';
  if(x&&typeof x==='object')return Object.keys(x).length+' properties';
  return JSON.stringify(x);
}
function difference(path,ours,theirs){
  const row=element('div');
  row.className='pair-delta';
  row.append(element('span',path||'Value'),element('del',summary(ours)),element('ins',summary(theirs)));
  return row;
}
// Drill down lazily. Very large numeric series stay in the browser and
// are rendered one page at a time, including within a single property.
function detail(box,a,b,path=''){
  if(Object.is(a,b))return;
  if(a&&typeof a==='object'||b&&typeof b==='object'){
    const left=a&&typeof a==='object'?a:{},right=b&&typeof b==='object'?b:{};
    const numeric=Array.isArray(left)&&Array.isArray(right);
    const keys=numeric?null:[...new Set([...Object.keys(left),...Object.keys(right)])];
    const count=keys?.length??Math.max(left.length,right.length);
    let at=0;
    const more=element('button','More fields');
    function chunk(){
      more.remove();
      const stop=Math.min(at+100,count);
      for(;at<stop;at++){
        const key=keys?.[at]??at;
        const x=Object.hasOwn(left,key)?left[key]:undefined,y=Object.hasOwn(right,key)?right[key]:undefined;
        if(equal(x,y))continue;
        const name=(path?path+'.':'')+key;
        if(x&&typeof x==='object'||y&&typeof y==='object'){
          const folder=element('details');
          folder.append(element('summary',name+' · '+summary(x)+' → '+summary(y)));
          folder.ontoggle=()=>{if(folder.open&&folder.childElementCount===1)detail(folder,x,y,name)};
          box.append(folder);
        }else box.append(difference(name,x,y));
      }
      if(at<count){
        more.textContent='Next fields · '+at+' / '+count;
        more.onclick=chunk;
        box.append(more);
      }else if(box.childElementCount<2)box.append(element('small','No field differences'));
    }
    chunk();
  }else box.append(difference(path,a,b));
}

export function reviewPane({box,session,branch,studio,openCopy,write,initialStudio,collaborate,message}){
  const q=s=>box.querySelector(s);
  let linked=initialStudio?{id:initialStudio.id,base:branch.base}:null,disposed=false;
  let seq=0;
  const action=fn=>async()=>{
    try{await fn()}catch(error){if(!disposed)message(error.message)}
  };
  function renderTargets(){
    const current=studio();
    const linkedNow=current&&linked?.id===current.id;
    q('[data-review-copy]').textContent=linkedNow?'Review into Studio copy':'Review into new copy';
    q('[data-review-send]').hidden=!linkedNow||!write;
    q('[data-merge]').hidden=!write||!collaborate;
  }
  function reset(){
    seq++;
    q('[data-review-diff]').replaceChildren();
    box.classList.remove('reviewing');
  }
  function linkedCopy(project,base){
    linked={id:project.id,base};
    reset();
  }
  async function refreshPeers(){
    if(!write||!collaborate)return;
    const list=q('[data-peer]');
    const rows=(await listBranches()).filter(row=>row.id!==branch.id&&row.family===branch.family);
    if(disposed)return;
    const selected=list.value;
    list.replaceChildren(...rows.map(row=>new Option(optionText(row),row.id)));
    if(rows.some(row=>row.id===selected))list.value=selected;
    else if(selected)reset();
    if(!rows.length)list.add(new Option('No other local branches in this family',''));
    q('[data-merge-compare]').disabled=!rows.length;
  }
  async function review(mode){
    reset();
    const ticket=seq,peerId=q('[data-peer]').value;
    const peer=mode==='peer'?await readBranch(peerId):null;
    if(ticket!==seq)return;
    const {revision}=session.inspectLocal(false),snapshot=session.snapshot();
    const view=peer?null:structuredClone(studio());
    const shared=view&&view.id===linked?.id;
    if(mode==='send'&&!shared)throw Error('Return to the linked Studio project to share changes.');
    const base=shared?linked.base:branch.base;
    const toStudio=mode==='copy';
    const target=toStudio?(shared?view:base):snapshot;
    const incoming=toStudio?snapshot:peer?.project??view;
    const {changes,apply}=peer?compareBranches(branch,target,peer):compareMissions(base,target,incoming);
    const list=q('[data-review-diff]');
    box.classList.add('reviewing');
    list.append(element('h3',toStudio?'Agent branch → new Studio copy':(peer?peer.context.branch:'Open Studio mission')+' → active agent branch'));
    if(peer?.version)list.append(element('p','Restoring a frozen version. Selected edits replace current values with the saved values.'));
    const close=element('button','Close comparison');close.onclick=reset;
    if(!changes.length){
      list.append(element('p','No incoming differences.'),close);
      return;
    }
    const chosen=new Set(),rows=element('div'),summaryLine=element('p');
    const approve=element('button',toStudio?'Open reviewed copy':'Share selected changes with agent');
    approve.className='accept';
    const select=element('button','Select nonconflicting'),clear=element('button','Clear'),bar=element('div');
    bar.className='pair-actions';
    bar.append(select,clear,close);
    list.append(summaryLine,bar,rows,element('p',toStudio?'Excluded edits remain on the agent branch. The existing mission stays separate.':
      'This sends the selected values, including private data, to the paired agent workspace. Unchecked edits stay out.'),approve);
    const conflicts=changes.filter(c=>c.conflict).length;
    function update(){
      summaryLine.textContent=chosen.size+' of '+changes.length+' selected · '+conflicts+' conflicts. Checking a conflict replaces your value.';
      approve.disabled=!chosen.size;
    }
    let page=0;
    function render(){
      rows.replaceChildren();
      for(const c of changes.slice(page,page+30)){
        const line=element('div'),entry=element('label'),check=element('input');
        line.className='pair-change';
        check.type='checkbox';check.checked=chosen.has(c.index);
        check.onchange=()=>{if(check.checked)chosen.add(c.index);else chosen.delete(c.index);update()};
        entry.append(check,' '+c.kind+' '+c.path);
        if(c.conflict){line.classList.add('conflict');entry.append(element('strong',' · Conflict'))}
        const toggle=element('button','Inspect values'),content=element('div');
        toggle.onclick=()=>{
          const opening=content.childElementCount===0;
          content.replaceChildren();
          toggle.textContent=opening?'Hide values':'Inspect values';
          if(opening){
            if(c.conflict){content.append(element('small','Base → current'));detail(content,c.before,c.ours)}
            content.append(element('small','Current → incoming'));
            detail(content,c.ours,c.theirs);
          }
        };
        line.append(entry,toggle,content);rows.append(line);
      }
      if(changes.length>30){
        const back=element('button','Previous'),next=element('button','Next');
        back.disabled=page===0;next.disabled=page+30>=changes.length;
        back.onclick=()=>{page-=30;render()};next.onclick=()=>{page+=30;render()};
        rows.append(back,' '+(page+1)+'–'+Math.min(page+30,changes.length)+' ',next);
      }
      update();
    }
    select.onclick=()=>{for(const c of changes)if(!c.conflict)chosen.add(c.index);render()};
    clear.onclick=()=>{chosen.clear();render()};
    approve.onclick=action(async()=>{
      approve.disabled=true;
      try{
        const current=peer?await branchInfo(peer.id):null;
        if(ticket!==seq)return;
        if(peer&&q('[data-peer]').value!==peerId)throw Error('The selected branch changed. Refresh the comparison.');
        if(peer&&current?.serial!==peer.serial)throw Error('The incoming branch changed. Refresh the comparison.');
        if(session.inspectLocal(false).revision!==revision)throw Error('The agent branch changed. Refresh the comparison.');
        if(shared){
          const p=studio();
          if(view.id!==p?.id||!sameMission(view,p))throw Error('Studio changed. Pause playback and refresh the comparison.');
        }
        const project=apply(chosen);
        if(toStudio)await openCopy(project);
        else{
          session.applyLocal(project,revision);
          message('Applied '+chosen.size+' change'+(chosen.size===1?'':'s')+' to the agent branch. Other edits were excluded.');
        }
        reset();
      }finally{update()}
    });
    render();
    list.scrollIntoView({block:'nearest'});
  }
  q('[data-review-copy]').onclick=action(()=>review('copy'));
  q('[data-review-send]').onclick=action(()=>review('send'));
  q('[data-merge-compare]').onclick=action(()=>review('peer'));
  q('[data-peer]').onchange=reset;
  q('[data-refresh-peers]').onclick=action(refreshPeers);
  function refresh(){
    renderTargets();
    action(refreshPeers)();
  }
  refresh();
  return {linkedCopy,refresh,dispose(){
    disposed=true;reset();linked=null;
    q('[data-peer]').onchange=null;q('[data-peer]').replaceChildren();
    for(const key of ['review-copy','review-send','merge-compare','refresh-peers'])q('[data-'+key+']').onclick=null;
  }};
}
