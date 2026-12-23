import {validRect} from './panel-layout.mjs';
// Transfer only placement and sizing. Tool inputs, datasets and jobs stay in the scenario.
const placements=['float','left','right','bottom','fill','tile'];
// MCP and pointer controls share the same viewport-relative geometry. Hide
// unmeasurable rectangles rather than reporting a misleading zero-sized box.
export function windowRect(node,width=innerWidth,height=innerHeight){
  const r=node.getBoundingClientRect();
  if(!r.width||!r.height||!width||!height)return;
  const fraction=n=>Math.max(0,Math.min(1,n));
  const x=fraction(r.left/width),y=fraction(r.top/height);
  const w=fraction((r.left+r.width)/width)-x,h=fraction((r.top+r.height)/height)-y;
  if(w>0&&h>0)return [x,y,w,h];
}
export function verifyWindowRect(rect){
  if(!validRect(rect))
    throw Error('Use [x, y, width, height] fractions inside the viewport.');
  return rect;
}
export function resizeKeys(handle,{arrows,min,max,position,change,reset,step=10}){
  handle.onkeydown=e=>{
    if(!arrows.includes(e.key)&&!['Home','End','Enter'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    if(e.key==='Enter')return reset();
    change(e.key==='Home'?min:e.key==='End'?max():position()+(e.key===arrows[1]?step:-step));
  };
}
export function normalizeLayout(data={}){
  const reject=()=>{throw Error('Invalid workspace layout.');};
  const {pinned=[],tools=[],box}=data;
  const id=s=>typeof s==='string'&&/^[a-zA-Z0-9_.:-]{1,140}$/.test(s);
  const rect=b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[2]>0&&b[3]>0;
  if(!Array.isArray(pinned)||pinned.length>64||!pinned.every(id)||(box!=null&&!rect(box))||
     !Array.isArray(tools)||tools.length>64)reject();
  const next={pinned:[...pinned]},used=new Set();
  if(box)next.box=[...box];
  for(const key of ['left','right','split','lanes','height']){
    if(data[key]!=null&&!Number.isFinite(data[key]))reject();
    if(Number.isFinite(data[key]))next[key]=data[key];
  }
  for(const key of ['tree','inspector','detached','timeline'])if(typeof data[key]==='boolean')next[key]=data[key];
  if(data.detached&&['left','right'].includes(data.resultSide))next.resultSide=data.resultSide;
  next.tools=tools.map(t=>{
    if(!t||!id(t.id)||used.has(t.id)||!placements.includes(t.side)||
       (t.rect!=null&&(!rect(t.rect)||t.rect.some(x=>x<0||x>1))))reject();
    used.add(t.id);
    return {id:t.id,side:t.side,...(t.rect&&{rect:[...t.rect]})};
  });
  return next;
}

// A portable layout can be applied independently of the mission and its windows.
export function layoutProgram(profile){
  const {timeline,height,...layout}=normalizeLayout(profile);
  const spec={layout,height:height??null};
  if(typeof timeline==='boolean')spec.visible=timeline;
  return {version:1,commands:[{action:'configureWorkspace',spec}]};
}

// Sizing lives on the desk, independent of scenario data and graphics.
export function layout(ctx,windows){
  const {root,get,el,mark,docs}=ctx;
  const viewport=()=>innerWidth>850;
  const plot=get('plot'),stage=plot.querySelector('.sd-stage'),tree=get('tree'),info=get('inspect');
  let state={};
  const saved=new Map();
  const portable=new Set(['workbench','reports','access','styles']);
  const ignore=id=>['workspaces','templates','palette','guide'].includes(id);
  const clamp=(x,min,max)=>Math.min(max,Math.max(min,x));
  function boxFor(x,y,w,h,results=false){
    const top=viewport()?31:6;
    w=clamp(w,results?310:285,innerWidth-14);h=clamp(h,results?230:190,innerHeight-top-6);
    return {left:clamp(x,6,innerWidth-w-6)+'px',top:clamp(y,top,innerHeight-h-5)+'px',width:w+'px',height:h+'px'};
  }
  const fromRect=(rect,results=false)=>boxFor(...rect.map((n,i)=>n*(i%2?innerHeight:innerWidth)),results);
  function move(node,x,y){
    node.style.left=clamp(x,4,innerWidth-node.offsetWidth-4)+'px';
    node.style.top=clamp(y,4,innerHeight-node.offsetHeight-4)+'px';
  }
  function moveKeys(handle,node,detach,toggle){
    handle.tabIndex=0;
    handle.onkeydown=e=>{
      if(e.target!==handle||e.altKey||e.ctrlKey||e.metaKey)return;
      const n=e.shiftKey?40:10;
      const delta={ArrowLeft:[-n,0],ArrowRight:[n,0],ArrowUp:[0,-n],ArrowDown:[0,n]}[e.key];
      if(!delta&&!(toggle&&e.key==='Enter'))return;
      e.preventDefault();e.stopPropagation();
      if(!delta)return toggle();
      detach();move(node,node.offsetLeft+delta[0],node.offsetTop+delta[1]);mark();
    };
  }
  function capture(w){
    const {shell,id}=w;
    if(!viewport()||ignore(id)||shell.hidden)return;
    const side=shell.dataset.side||'float';
    if(side==='float'&&!shell.style.width&&!shell.style.left&&!shell.style.height){saved.delete(id);return;}
    const b=shell.getBoundingClientRect();
    const rect=[b.left/innerWidth,b.top/innerHeight,b.width/innerWidth,b.height/innerHeight].map(v=>clamp(v,0,1));
    if(b.width&&b.height)saved.set(id,{id,side,...(side==='float'&&{rect})});
  }
  function place(w,side='float',rect){
    const {shell}=w;
    for(const k of ['left','top','width','height'])shell.style.removeProperty(k);
    shell.dataset.side=side;
    shell.classList.toggle('docked',side!=='float');
    shell.querySelector('.sd-head button').textContent=side==='float'?'Dock':'Float';
    const choice=shell.querySelector('.sd-placement');
    if(choice){
      choice.value=side;
      choice.querySelector('[value=reduce]').disabled=side!=='fill';
    }
    shell.classList.toggle('sd-placed',side==='float'&&!!rect);
    if(side==='float'&&rect)Object.assign(shell.style,fromRect(rect));
  }
  function flow(){
    if(!viewport()){
      for(const {shell} of windows.values())if(shell.dataset.side!=='float'){
        for(const k of ['left','top','width','height'])shell.style.removeProperty(k);
      }
      return;
    }
    const groups=new Map();
    for(const w of windows.values()){
      const s=w.shell.dataset.side;
      if(!s||s==='float'||w.shell.hidden)continue;
      if(!groups.has(s))groups.set(s,[]);
      groups.get(s).push(w);
    }
    const region=(s,x,y,width,height)=>{
      const group=groups.get(s)??[];
      if(!group.length)return;
      const columns=s==='bottom'?group.length:s==='tile'?Math.ceil(Math.sqrt(group.length*width/height*.68)):1;
      const required=Math.ceil(group.length/Math.max(1,Math.floor(height/196)));
      const cols=Math.min(Math.max(columns,required),group.length,Math.max(1,Math.floor(width/290)));
      const count=Math.ceil(group.length/cols),cw=width/cols,ch=height/count;
      // Use stable creation order. Raising a pane must never swap its seat.
      group.sort((a,b)=>a.shell.compareDocumentPosition(b.shell)&4?-1:1);
      group.forEach(({shell},i)=>Object.assign(shell.style,boxFor(x+i%cols*cw,y+Math.floor(i/cols)*ch,cw-6,ch-6)));
    };
    const top=86,width=innerWidth-10,height=innerHeight-top-47,bottom=groups.has('bottom')?Math.max(195,Math.floor(height*.38)):0;
    const sides=Number(groups.has('left'))+Number(groups.has('right'));
    const side=Math.min(510,Math.round(width*(sides===2 ? .45 : .48)));
    const center=width-side*sides;
    if(groups.has('tile')&&(center<290||Math.floor(center/290)*Math.floor((height-bottom)/196)<groups.get('tile').length)){
      // A previously tiled pane has been moved into a narrow dock. Keep the
      // rest accessible by arranging the non-maximized panes together.
      groups.set('tile',['left','right','bottom','tile'].flatMap(k=>groups.get(k)??[]));
      for(const k of ['left','right','bottom'])groups.delete(k);
      region('tile',7,top,width,height);
    }else region('tile',7+(groups.has('left')?side:0),top,center,height-bottom);
    region('left',7,top,side,height-bottom);region('right',7+width-side,top,side,height-bottom);
    region('bottom',7,top+height-bottom,width,bottom);
    for(const {shell} of groups.get('fill')??[])Object.assign(shell.style,boxFor(7,top,width-6,height-6));
  }
  function setSide(w,side,rect){
    if(side==='tile')return tile();
    if(!placements.includes(side))throw Error('Choose a tool position.');
    if(side==='fill'&&w.shell.dataset.side!=='fill')
      w.beforeFill={side:w.shell.dataset.side??'float',rect:windowRect(w.shell)};
    else if(side!=='fill')delete w.beforeFill;
    if(!ignore(w.id))saved.delete(w.id);
    place(w,side,rect);flow();mark();
  }
  function reduce(w){
    if(w.shell.dataset.side!=='fill')return;
    const {side='float',rect}=w.beforeFill??{};
    if(side==='tile'){place(w,side);flow();mark();return;}
    setSide(w,side,rect);
  }
  function tile(){
    if(!viewport())return ctx.say('Tile tools is available on wider displays.');
    const open=[...windows.values()].filter(w=>!ignore(w.id)&&!w.shell.hidden);
    if(!open.length)return ctx.say('Open tools first.');
    if(open.length>Math.floor((innerWidth-10)/290)*Math.floor((innerHeight-133)/196))
      return ctx.say('Minimize some tools to leave room for readable panels.',true);
    for(const w of open)place(w,'tile');
    flow();mark();
  }
  function align(w){
    const t=saved.get(w.id);
    place(w,t?.side,t?.rect);
  }
  let frame;
  window.addEventListener('resize',()=>{
    cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
      if(root.hidden)return;
      if(state.resultSide)float(true,null,state.resultSide);
      else if(state.detached&&plot.clientWidth&&!plot.classList.contains('sd-folded')){
        const b=plot.getBoundingClientRect();
        Object.assign(plot.style,boxFor(b.x,b.y,b.width,b.height,true));
      }
      for(const w of windows.values()){
        const b=w.shell.getBoundingClientRect();
        if(w.shell.dataset.side==='float'&&!w.shell.hidden&&(w.shell.style.left||w.shell.style.width))
          Object.assign(w.shell.style,boxFor(b.x,b.y,b.width,b.height));
      }
      flow();
    });
  });
  const dims={
    left:{min:185,max:480,css:'--sd-tree',host:tree,edge:'right',value:x=>(root.hasAttribute('data-nss-swap')?innerWidth-x:x)-15},
    right:{min:230,max:550,css:'--sd-info',host:info,edge:'left',value:x=>(root.hasAttribute('data-nss-swap')?x:innerWidth-x)-15},
    split:{min:18,max:82,css:'--sd-tile',host:stage,edge:'middle',value:x=>100*(x-stage.getBoundingClientRect().left)/stage.clientWidth},
    lanes:{min:35,max:350,css:'--sd-lanes',host:root.querySelector('.sd-timepane'),edge:'top',value:(_,y)=>innerHeight-y-43}
  };
  function maximum(key){
    const d=dims[key];
    return key==='left'||key==='right'?Math.max(d.min,Math.round(Math.min(innerWidth*.33,d.max))):d.max;
  }
  function position(key){
    const d=dims[key];
    return Math.min(maximum(key),Math.max(d.min,state[key]??(key==='split'?50:key==='lanes'?d.host.clientHeight:d.host.clientWidth)));
  }
  function describe(key){
    const d=dims[key],n=position(key);
    d.handle.setAttribute('aria-valuenow',n);
    d.handle.setAttribute('aria-valuetext',n+(key==='split'?'%':' pixels'));
    d.handle.setAttribute('aria-valuemax',maximum(key));
  }
  function resize(key,value){
    const d=dims[key],max=maximum(key);
    const n=Math.round(Math.max(d.min,Math.min(max,value)));
    state[key]=n;root.style.setProperty(d.css,n+(key==='split'?'%':'px'));
    describe(key);
  }
  for(const [key,d] of Object.entries(dims)){
    const handle=el(key==='split'?plot:key==='right'?root:d.host,'div','','sd-grip '+d.edge);
    d.handle=handle;
    handle.setAttribute('role','separator');handle.tabIndex=0;
    handle.setAttribute('aria-label','Resize '+({left:'object browser',right:'inspector',split:'documents',lanes:'timeline'})[key]);
    handle.setAttribute('aria-orientation',key==='lanes'?'horizontal':'vertical');
    handle.setAttribute('aria-valuemin',d.min);
    handle.title='Drag or use arrow keys to resize. Home and End set the limits. Double-click or press Enter to reset.';
    handle.onfocus=()=>describe(key);
    new ResizeObserver(()=>describe(key)).observe(d.host);
    handle.onpointerdown=e=>{handle.setPointerCapture(e.pointerId);};
    handle.onpointermove=e=>{if(handle.hasPointerCapture(e.pointerId))resize(key,d.value(e.clientX,e.clientY));};
    handle.onpointerup=mark;
    const resetSize=()=>{root.style.removeProperty(d.css);delete state[key];describe(key);mark();};
    handle.ondblclick=resetSize;
    resizeKeys(handle,{arrows:key==='lanes'?['ArrowDown','ArrowUp']:key==='right'?['ArrowRight','ArrowLeft']:['ArrowLeft','ArrowRight'],
      min:d.min,max:()=>maximum(key),position:()=>position(key),step:key==='split'?3:10,
      change:n=>{resize(key,n);mark();},reset:resetSize});
    if(key==='left'||key==='right')handle.addEventListener('keydown',e=>{
      if(!root.hasAttribute('data-nss-swap')||!['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();e.stopImmediatePropagation();
      resize(key,position(key)+(e.key==='ArrowRight'?-1:1)*(key==='left'?10:-10));mark();
    },true);
  }
  function float(detached=!plot.classList.contains('sd-detached'),rect,side){
    plot.classList.toggle('sd-detached',detached);
    state.detached=detached;
    delete state.resultSide;
    delete plot.dataset.resultSide;
    if(detached&&['left','right'].includes(side)){
      state.resultSide=plot.dataset.resultSide=side;
      const width=Math.min(innerWidth-12,Math.max(325,innerWidth*.44));
      const top=viewport()?86:54;
      Object.assign(plot.style,boxFor(side==='left'?7:innerWidth-width-7,top,width,innerHeight-top-48,true));
    }else if(detached&&rect)Object.assign(plot.style,fromRect(rect,true));
    if(!detached)for(const name of ['width','height','left','top'])plot.style.removeProperty(name);
  }
  const handle=el(plot,'div','Results　·　Drag to move','sd-float-handle');plot.prepend(handle);
  handle.title='Drag or move with arrow keys. Hold Shift for larger steps.';
  moveKeys(handle,plot,()=>{if(state.resultSide)float(true);});
  ctx.btn(handle,'Dock',()=>{float(false);mark();});
  let drag;
  handle.onpointerdown=e=>{
    if(e.target.closest('button'))return;
    const r=plot.getBoundingClientRect();drag=[e.clientX-r.left,e.clientY-r.top];handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove=e=>{
    if(!handle.hasPointerCapture(e.pointerId))return;
    if(state.resultSide)float(true);
    move(plot,e.clientX-drag[0],e.clientY-drag[1]);
  };
  handle.onpointerup=mark;
  function reset(){
    float(false);state={};
    for(const d of Object.values(dims))root.style.removeProperty(d.css);
    document.documentElement.style.removeProperty('--sd-height');
    saved.clear();
    for(const w of windows.values())place(w);
    ctx.toggle('tree',viewport());ctx.toggle('inspect',viewport());
    docs.untile();
  }
  function save(){
    for(const w of windows.values())capture(w);
    const pinned=[...windows.values()].filter(w=>portable.has(w.id)&&w.shell.classList.contains('docked')&&!w.shell.hidden).map(w=>w.id);
    const r=plot.getBoundingClientRect();
    // Fold and hide keep the full floating size available for a saved layout.
    const visible=r.width&&!plot.classList.contains('sd-folded');
    const box=visible?[r.left,r.top,r.width,r.height]:['left','top','width','height'].map(k=>parseFloat(plot.style[k]));
    return {...state,pinned,tools:[...saved.values()].slice(-64),tree:!root.classList.contains('hide-tree'),inspector:!root.classList.contains('hide-inspect'),
      ...(state.detached&&box.every(Number.isFinite)&&box[2]>0&&box[3]>0?{box}:{})};
  }
  function restore(data,profile=false){
    float(false);state={};saved.clear();
    if(data)data=normalizeLayout(data);
    for(const t of data?.tools??[])saved.set(t.id,t);
    for(const w of windows.values())align(w);
    if(profile){
      if(data.height)document.documentElement.style.setProperty('--sd-height',clamp(data.height,180,innerHeight*.85)+'px');
      else document.documentElement.style.removeProperty('--sd-height');
      const toggle=root.querySelector('#sd-toggle-time');
      if(typeof data.timeline==='boolean'&&toggle&&(toggle.getAttribute('aria-pressed')==='true')!==data.timeline)toggle.click();
    }
    for(const [key,d] of Object.entries(dims)){
      root.style.removeProperty(d.css);
      if(Number.isFinite(data?.[key]))resize(key,data[key]);
    }
    if(!data)return;
    if(data.detached){
      float(true,null,data.resultSide);
      if(!data.resultSide&&data.box?.length===4&&data.box.every(Number.isFinite)){
        const [x,y,w,h]=data.box;
        Object.assign(plot.style,boxFor(x,y,w,h,true));
      }
    }
    if(viewport())queueMicrotask(()=>{
      if(root.hidden)return;
      ctx.toggle('tree',data.tree!==false);ctx.toggle('inspect',data.inspector!==false);
      for(const id of data.pinned??[])if(portable.has(id)){
        if(!windows.has(id))ctx.manager(id);
        if(!saved.has(id)&&windows.has(id))place(windows.get(id),'right');
      }
      flow();
    });
  }
  return {float,reset,save,restore,capture,setSide,align,flow,tile,move,moveKeys,reduce,
    profile:()=>({...save(),height:docs.save().height,timeline:root.querySelector('#sd-toggle-time')?.getAttribute('aria-pressed')==='true'})};
}

// Browser preferences travel across projects without changing the analysis.
const quickDefaults={file:'files',insertMenu:'insert',analysisMenu:'analysis',report:'manager',
  coverage:'module',settings:'views',results:'results',dependencies:'graph',console:'script'};
const layoutKey='orbital.studio.shortcuts.v1';
export function quickAccess(ctx,dictionary,execute){
  const {get,btn,el,root}=ctx;
  const strip=get('shortcuts'),more=get('more'),defaults=Object.keys(quickDefaults);
  const nodes=new Map(defaults.map(key=>[key,get(quickDefaults[key])]));
  const eligible=key=>Object.hasOwn(dictionary,key)&&!['save','props','live','customize','remove','reset'].includes(key);
  const caption=key=>nodes.get(key)?.textContent||dictionary[key][0].replace(/…$/,'');
  const normalize=keys=>Array.isArray(keys)?[...new Set(keys.filter(k=>typeof k==='string'&&eligible(k)))]:defaults.slice();
  let prefs;
  try{prefs=JSON.parse(localStorage.getItem(layoutKey));}catch{}
  let keys=normalize(prefs?.keys),compact=prefs?.compact===true;
  function persist(){
    try{localStorage.setItem(layoutKey,JSON.stringify({keys,compact}));}
    catch{ctx.say('Toolbar changed for this session. Browser storage is unavailable.',true);}
  }
  function sync(){
    if(!strip.isConnected||!strip.clientWidth){root.classList.remove('sd-view-shortcut-visible');return;}
    more.hidden=strip.scrollWidth<=strip.clientWidth+1;
    // Keep clipped labels out of the visible row, preserving native scroll
    // and keyboard access. The overflow menu also lists every shortcut.
    const bounds=strip.getBoundingClientRect();
    let left=0,right=0,settingsVisible=false;
    for(const b of strip.children){
      if(b.hidden)continue;
      const rect=b.getBoundingClientRect();
      if(rect.width>bounds.width)continue;
      if(b===nodes.get('settings'))settingsVisible=rect.width>0&&rect.left>=bounds.left-1&&rect.right<=bounds.right+1;
      if(rect.left<bounds.left-1&&rect.right>bounds.left)left=rect.right-bounds.left;
      if(rect.right>bounds.right+1&&rect.left<bounds.right)right=bounds.right-rect.left;
    }
    root.classList.toggle('sd-view-shortcut-visible',settingsVisible);
    strip.style.clipPath=left||right?'inset(0 '+right+'px 0 '+left+'px)':'';
  }
  function draw(){
    root.classList.toggle('sd-compact',compact);
    // Retain the original buttons, listeners and stable IDs. Hidden buttons
    // remain addressable by the existing workspace command handlers.
    for(const b of nodes.values())b.hidden=true;
    for(const key of keys){
      let node=nodes.get(key);
      if(!node){
        node=btn(strip,caption(key),()=>execute(key));
        nodes.set(key,node);
      }
      node.hidden=false;
      node.dataset.command=key;
      node.title=dictionary[key][0]+(dictionary[key][2]?' · '+dictionary[key][2]:'');
      strip.append(node);
    }
    strip.hidden=keys.length===0;more.hidden=true;
    strip.scrollLeft=0;sync();
  }
  new ResizeObserver(sync).observe(strip);
  strip.addEventListener('scroll',sync,{passive:true});
  document.fonts?.ready.then(sync);
  draw();
  function toggle(key,fromEditor=false){
    if(!eligible(key))return;
    keys=keys.includes(key)?keys.filter(k=>k!==key):[...keys,key];
    persist();draw();
    if(!fromEditor)root.querySelector('#sd-customize .sd-body')?.dispatchEvent(new Event('shortcutschange'));
  }
  function edit(){
    const w=ctx.windowFor('customize','Customize toolbar','wide');
    const row=el(w.body,'div','','sd-custom-controls');
    const mode=ctx.select(row,'Toolbar spacing','density',{normal:'Standard',compact:'Compact'},compact?'compact':'normal');
    const search=ctx.input(row,'Find a command','filter','','search',{required:false,placeholder:'Name or menu…'});
    const area=el(w.body,'div','','sd-custom-body');
    const left=el(area,'section'),right=el(area,'section');
    const title=el(left,'strong','On the toolbar');
    const active=el(left,'div');
    el(right,'strong','Available commands');
    const other=el(right,'div');
    const bar=el(w.body,'div','','sd-custom-actions');
    const message=el(bar,'small','Saved in this browser. Changes apply immediately.');
    function item(host,key){
      const line=el(host,'div','','sd-custom-item');
      const label=el(line,'span',caption(key));
      label.title=dictionary[key][0];
      return line;
    }
    function render(focus){
      mode.value=compact?'compact':'normal';
      title.textContent='On the toolbar · '+keys.length;
      active.replaceChildren();other.replaceChildren();
      if(!keys.length)el(active,'p','Add commands from the list or use the star in Search.');
      const buttons=[];
      for(const [i,key] of keys.entries()){
        const line=item(active,key);
        const move=delta=>{
          const to=i+delta;
          [keys[i],keys[to]]=[keys[to],keys[i]];
          draw();persist();render(to);
        };
        const up=btn(line,'↑',()=>move(-1)),down=btn(line,'↓',()=>move(1));
        up.disabled=!i;down.disabled=i===keys.length-1;
        const remove=btn(line,'×',()=>{toggle(key,true);render(Math.min(i,keys.length-1));});
        for(const [node,label] of [[up,'Move earlier'],[down,'Move later'],[remove,'Remove']]){
          node.title=label+' · '+caption(key);node.setAttribute('aria-label',node.title);
        }
        buttons.push(line);
      }
      const query=search.value.toLowerCase().trim().split(/\s+/);
      const entries=ctx.commandList().filter(c=>eligible(c.key)&&!keys.includes(c.key))
        .sort((a,b)=>a.category.localeCompare(b.category)||a.label.localeCompare(b.label));
      let group;
      for(const {key,category,label} of entries){
        if(!query.every(s=>(category+' '+label+' '+caption(key)).toLowerCase().includes(s)))continue;
        if(category!==group){group=category;el(other,'small',group,'st-type');}
        const add=btn(item(other,key),'+ Add',()=>{toggle(key,true);render(keys.length-1);});
        add.setAttribute('aria-label','Add '+caption(key));
      }
      if(!group)el(other,'p','No available commands match.');
      const target=buttons[focus];
      if(target){
        target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});
        message.textContent=caption(keys[focus])+' · position '+(focus+1)+' of '+keys.length;
      }else if(focus!==undefined)search.focus();
    }
    // An open editor may sit behind Search while a star is toggled.
    w.body.addEventListener('shortcutschange',()=>render());
    search.oninput=()=>render();
    mode.onchange=()=>{compact=mode.value==='compact';persist();draw();};
    btn(bar,'Restore defaults',()=>{keys=defaults.slice();compact=false;search.value='';persist();draw();render();message.textContent='Default toolbar restored.';});
    btn(bar,'Done',w.close,'primary');
    render();search.focus();
  }
  return {edit,toggle,eligible,has:key=>keys.includes(key),keys:()=>keys.slice(),more};
}
