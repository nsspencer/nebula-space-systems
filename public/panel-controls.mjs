import {anchors,fractions,panelBox} from './panel-layout.mjs';

const icons={
  panels:'M3 4h18v16H3z M3 9h18 M10 9v11',
  hide:'M2 12S6 5 12 5s10 7 10 7-4 7-10 7S2 12 2 12 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  show:'M3 3l18 18 M9 5.5L12 5c6 0 10 7 10 7l-3 4 M15 18l-3 1C6 19 2 12 2 12l3-4',
  minimize:'M5 17h14',restore:'M5 19L19 5m-9 0h9v9',expand:'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
  reduce:'M4 10h6V4m4 0v6h6m0 4h-6v6m-4 0v-6H4',close:'M5 5l14 14M19 5L5 19',
  reset:'M4 5v6h6 M4 11a8 8 0 1 1 2 7',
  arrange:'M3 12h18m-4-4 4 4-4 4M7 8l-4 4 4 4M12 3v18M8 7l4-4 4 4m-8 10 4 4 4-4',
  down:'M6 9l6 6 6-6',resize:'M7 20L20 7m-5 13 5-5'
};
function element(parent,tag,cls,text){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text)el.textContent=text;
  parent.append(el);
  return el;
}
function button(parent,label,symbol,click,caption){
  const b=element(parent,'button');
  b.type='button';b.title=label;b.setAttribute('aria-label',label);
  if(symbol)b.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[symbol]+'"/></svg>';
  if(caption)element(b,'span','',caption);
  b.onclick=click;
  return b;
}
const size=()=>({width:innerWidth,height:innerHeight});
export function panelControls(api){
  const strip=element(document.body,'div');strip.id='nss-panelbar';
  const open=button(strip,'Panel layout (Alt+Shift+L)','panels',toggle,'Panels');
  open.id='nss-layout-open';open.setAttribute('aria-keyshortcuts','Alt+Shift+L');
  open.setAttribute('aria-haspopup','dialog');open.setAttribute('aria-controls','nss-layout');
  const shelf=element(strip,'nav');shelf.id='nss-shelf';shelf.setAttribute('aria-label','Minimized panels');
  const menu=element(document.body,'section');menu.id='nss-layout';menu.setAttribute('popover','auto');
  menu.setAttribute('role','dialog');menu.setAttribute('aria-label','Panel layout');
  const head=element(menu,'header'),context=element(head,'div');
  const tag=element(context,'small');
  element(context,'h2','','Panel layout');
  const close=button(head,'Close panel layout','close',()=>menu.hidePopover());close.id='nss-layout-close';
  const list=element(menu,'div','nss-rows');
  const foot=element(menu,'footer');
  const arrange=button(foot,'Move or resize panels','arrange',edit,'Arrange on screen');
  arrange.className='nss-start';
  const reset=button(foot,'Reset all panels','reset',()=>api.set({action:'reset'}),'Reset all');
  reset.id='nss-reset';
  const note=element(menu,'p','nss-note');
  const overlay=element(document.body,'div');overlay.id='nss-arrange';overlay.hidden=true;
  const bar=element(overlay,'div','nss-editbar');
  element(bar,'span','','Drag panels or resize from a corner');
  button(bar,'Return to panel layout','panels',()=>{stop();toggle()});
  button(bar,'Finish arranging',null,()=>stop(),'Done').className='nss-start';
  let expanded,drag,mode,signature;
  function toggle(){
    if(!overlay.hidden)stop();
    if(menu.matches(':popover-open'))menu.hidePopover();
    else{draw();menu.showPopover({source:open});close.focus({preventScroll:true})}
  }
  menu.addEventListener('toggle',()=>open.setAttribute('aria-expanded',menu.matches(':popover-open')?'true':'false'));
  document.addEventListener('keydown',e=>{
    if(e.altKey&&e.shiftKey&&e.key.toLowerCase()==='l'&&!e.repeat&&!document.querySelector('dialog[open]')){
      e.preventDefault();e.stopImmediatePropagation();toggle();
    }else if(e.key==='Escape'&&(menu.matches(':popover-open')||!overlay.hidden)){
      e.preventDefault();e.stopImmediatePropagation();
      if(!overlay.hidden)stop();else menu.hidePopover();
      open.focus({preventScroll:true});
    }
  },true);
  function tool(parent,p,action,symbol=action,caption){
    const title=action[0].toUpperCase()+action.slice(1)+' '+p.title;
    const b=button(parent,title,symbol,()=>api.set({id:p.id,action}),caption);
    b.dataset.panelAction=action;
    return b;
  }
  function draw(){
    const top=list.scrollTop;
    const focus=document.activeElement;
    const active=focus.closest?.('[data-panel-id]')?.dataset.panelId;
    const index=active?[...focus.closest('[data-panel-id]').querySelectorAll('button')].indexOf(focus):-1;
    list.replaceChildren();
    tag.textContent=({studio:'Analysis Studio',map:'2D map',earth:'3D Earth',ride:'Fly alongside',sky:'Sky map'})[api.mode()];
    const panels=api.current();
    for(const p of panels){
      const w=api.item(p);
      const group=element(list,'div','nss-item');group.dataset.panelId=p.id;
      const row=element(group,'div','nss-row');
      const title=button(row,'Position '+p.title,'down',()=>{expanded=expanded===p.id?null:p.id;draw()},p.title);
      title.className='nss-name';title.setAttribute('aria-expanded',String(expanded===p.id));
      if(w.hidden||w.folded)group.classList.add('nss-muted');
      const state=w.hidden?'Hidden':w.folded?'Minimized':w.expanded?'Expanded':w.floating?'Floating':w.side==='default'?'':w.side.replace('-',' ');
      if(state)element(title.lastElementChild,'small','',state);
      tool(row,p,w.hidden?'show':'hide');
      tool(row,p,w.folded?'restore':'minimize');
      tool(row,p,w.expanded?'reduce':'expand');
      if(p.id===expanded){
        const opts=element(group,'div','nss-positions');
        const grid=element(opts,'div','nss-grid');
        grid.setAttribute('role','group');grid.setAttribute('aria-label','Dock position');
        for(const side of anchors){
          const b=button(grid,'Dock '+p.title+' '+side,null,()=>api.set({id:p.id,action:'dock',side}));
          b.dataset.side=side;b.setAttribute('aria-pressed',String(side===w.side&&!w.expanded));
        }
        const cmd=element(opts,'div');
        element(cmd,'small','','Dock or move');
        button(cmd,'Move '+p.title,'arrange',()=>{api.set({id:p.id,action:'float'});edit(p)},'Move freely');
        tool(cmd,p,'reset','reset','Reset panel');
      }
    }
    const recover=api.tools();
    if(recover.length){
      element(list,'small','nss-heading','Tools & results');
      for(const entry of recover)button(list,'Restore '+entry.title,'restore',()=>{entry.restore();draw()},entry.title).className='nss-reopen';
    }
    note.textContent=api.volatile?'Browser storage unavailable. Changes last for this session.':
      'Select a panel name to dock it. Saved on this device.';
    list.scrollTop=top;
    if(index>=0)list.querySelector('[data-panel-id="'+active+'"]')?.querySelectorAll('button')[index]?.focus({preventScroll:true});
  }
  function sync(){
    const next=api.mode(),start=document.querySelector('#studio.starting:not([hidden])');
    const inactive=!!start||document.body.matches('.wall,.starting')||api.shell.matches('.picking,.clear-view')&&!api.shell.hidden||next!=='studio'&&!api.shell.hidden&&api.shell.dataset.phase!=='orbit';
    if(mode!==next||inactive){
      if(menu.matches(':popover-open'))menu.hidePopover();
      if(!overlay.hidden)stop();
      mode=next;expanded=null;
    }
    // The entry point moves out of a customized toolbar so hiding the toolbar
    // can never also hide the way back.
    const host=next==='studio'?document.getElementById('st-custom'):next==='sky'?document.getElementById('open-world'):document.getElementById('orbit-clean');
    const placed=api.current().some(p=>p.node.hasAttribute('data-nss-placed')&&!api.state(p).mode);
    const inline=(next==='studio'||!api.small.matches)&&host&&!host.closest('[data-nss-out]')&&!inactive&&!placed;
    if(inline&&open.nextElementSibling!==host)host.before(open);
    else if(!inline&&open.parentNode!==strip)strip.prepend(open);
    strip.dataset.context=next;
    open.hidden=strip.hidden=inactive||!overlay.hidden;
    const items=api.current().filter(p=>api.state(p).mode==='minimized');
    const key=items.map(p=>p.id).join(';');
    if(key!==signature){
      signature=key;
      shelf.replaceChildren();
      for(const p of items){
        const b=button(shelf,'Restore '+p.title,'restore',()=>api.set({id:p.id,action:'restore'}),p.title);
        b.dataset.restorePanel=p.id;
      }
    }
    if(menu.matches(':popover-open'))draw();
    if(!overlay.hidden&&!drag)handles();
  }
  function edit(target){
    if(menu.matches(':popover-open'))menu.hidePopover();
    overlay.hidden=false;
    open.hidden=strip.hidden=true;
    handles(target);
  }
  function stop(){
    if(drag)api.cancel(drag.p);
    drag=null;overlay.hidden=true;
    overlay.querySelectorAll('.nss-handle').forEach(el=>el.remove());
    open.hidden=strip.hidden=false;
  }
  function handles(target){
    overlay.querySelectorAll('.nss-handle').forEach(el=>el.remove());
    for(const p of api.current()){
      if(!api.item(p).visible)continue;
      const handle=element(overlay,'div','nss-handle');
      handle.dataset.panelId=p.id;
      const move=button(handle,'Move '+p.title+' with arrow keys','arrange',null,p.title);
      move.className='nss-move';
      const resize=button(handle,'Resize '+p.title+' with arrow keys','resize');
      resize.className='nss-size';
      function track(b){
        handle.style.left=b.left+'px';handle.style.top=b.top+'px';
        handle.style.width=b.width+'px';handle.style.height=b.height+'px';
        handle.classList.toggle('nss-slim',b.width<145);
      }
      track(p.node.getBoundingClientRect());
      if(p===target)move.focus({preventScroll:true});
      function adjust(box,dx,dy,sizing){
        const next=sizing?{...box,width:Math.min(innerWidth-box.left-8,Math.max(p.minWidth??54,box.width+dx)),
          height:Math.min(innerHeight-box.top-8,Math.max(p.minHeight??38,box.height+dy))}:
          {...box,left:box.left+dx,top:box.top+dy};
        const rect=fractions(next,size());
        return fractions(panelBox({side:'float',rect},p,size()),size());
      }
      handle.onpointerdown=e=>{
        if(e.button!==0||drag)return;
        e.preventDefault();
        api.measure(p);
        drag={p,x:e.clientX,y:e.clientY,id:e.pointerId,box:p.node.getBoundingClientRect().toJSON(),sizing:resize.contains(e.target)};
        handle.setPointerCapture(e.pointerId);
        handle.classList.add('nss-drag');
      };
      handle.onpointermove=e=>{
        if(drag?.p!==p||drag.id!==e.pointerId)return;
        drag.rect=adjust(drag.box,e.clientX-drag.x,e.clientY-drag.y,drag.sizing);
        api.preview(p,drag.rect);
        track(p.node.getBoundingClientRect());
      };
      handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=e=>{
        if(drag?.p!==p||drag.id!==e.pointerId)return;
        const rect=drag.rect;drag=null;
        if(e.type==='pointerup'&&rect)api.set({action:'move',id:p.id,rect});
        else{api.cancel(p);handles()}
      };
      handle.onkeydown=e=>{
        const dir={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
        if(!dir)return;
        e.preventDefault();e.stopPropagation();
        const step=e.shiftKey?24:6,sizing=e.target===resize;
        const rect=adjust(p.node.getBoundingClientRect().toJSON(),dir[0]*step,dir[1]*step,sizing);
        api.set({action:'move',id:p.id,rect});
        overlay.querySelector('[data-panel-id="'+p.id+'"] '+(sizing?'.nss-size':'.nss-move'))?.focus({preventScroll:true});
      };
    }
  }
  return {sync,toggle,editing:()=>!overlay.hidden};
}
