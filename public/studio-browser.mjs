import {markerSettings,activeWindow} from './workspace-view.mjs';
import {hardware} from './rf-equipment.mjs';
import {operations} from './components.mjs';

// Search large lists without mounting thousands of temporary option elements.
export function findEntry({el,btn,input,root:studio},label,entries,choose) {
  const modal=el(studio,'dialog','','st-choices');
  modal.setAttribute('aria-label','Find '+label);
  const head=el(modal,'div','','st-row');
  el(head,'strong','Find · '+label);
  const close=btn(head,'×',()=>modal.close());close.setAttribute('aria-label','Cancel');
  const search=input(modal,'Search by name or ID','match','','search',{required:false,autocomplete:'off'});
  const count=el(modal,'small');count.setAttribute('role','status');
  const list=el(modal,'div','','st-choice-list');
  const pages=el(modal,'div','','st-row');
  const choices=entries.map(o=>({o,key:(o.label+' '+o.value).toLowerCase()}));
  const size=50;
  let offset=0,matches=[],buttons=[],cursor=0;
  function highlight(){
    for(const [i,b] of buttons.entries())b.setAttribute('aria-current',String(i===cursor));
    buttons[cursor]?.scrollIntoView({block:'nearest'});
  }
  function page(start,last=false){
    offset=start;
    const slice=matches.slice(start,start+size);
    count.textContent=matches.length?(start+1)+'–'+(start+slice.length)+' of '+matches.length:'No matches. Try fewer words.';
    list.replaceChildren();pages.replaceChildren();
    buttons=slice.map(({o})=>{
      const b=btn(list,'',()=>{
        modal.close();
        return choose(o);
      });
      el(b,'span',o.label);
      el(b,'small',(o.selected?'✓  ':'')+o.value);
      return b;
    });
    if(matches.length>size){
      btn(pages,'Previous',()=>{page(start-size,true);search.focus();}).disabled=!start;
      btn(pages,'Next',()=>{page(start+size);search.focus();}).disabled=start+size>=matches.length;
    }
    cursor=last?buttons.length-1:0;
    list.scrollTop=0;highlight();
  }
  search.oninput=()=>{
    const term=search.value.trim().toLowerCase(),words=term.split(/\s+/);
    matches=choices.filter(c=>objectMatches(c.key,words));
    const exact=matches.findIndex(({o})=>o.label.toLowerCase()===term||o.value.toLowerCase()===term);
    if(exact>0)matches.unshift(...matches.splice(exact,1));
    page(0);
  };
  search.onkeydown=e=>{
    if(!buttons.length||!['Enter','ArrowUp','ArrowDown','PageUp','PageDown'].includes(e.key))return;
    e.preventDefault();
    if(e.key==='Enter')return buttons[cursor].click();
    const direction=e.key.endsWith('Up')?-1:1;
    const next=cursor+direction;
    if(e.key.startsWith('Page')||next<0||next>=buttons.length){
      const start=offset+size*direction;
      if(start>=0&&start<matches.length)page(start,direction<0);
    }else{cursor=next;highlight();}
  };
  modal.onclose=()=>modal.remove();
  search.oninput();modal.showModal();search.focus();
}

const radioIcons={rfFrontEnd:'◈',rfReceiver:'RX',rfTransmitter:'TX',rfSignal:'∿',rfChannel:'CH',rfEnvironment:'◎'};
const icons={satellite:'◇',point:'⌖',body:'◉',group:'▤',coverage:'▧',output:'▥',scalar:'ƒ',vector:'↗',interval:'↔',condition:'?',grid:'▦',report:'≋'};
const names={satellite:'Spacecraft',point:'Locations',body:'Celestial bodies',group:'Groups',sensor:'Sensors',
  antenna:'Antennas',transmitter:'Transmitters',receiver:'Receivers',hardware:'RF equipment',relationship:'Access relationships',
  chain:'Chains',coverage:'Coverage',output:'Coverage results',figure:'Figures of merit',vector:'Vectors',scalar:'Scalars',
  condition:'Conditions',interval:'Intervals',report:'Reports',grid:'Spatial grids'};
const tabs=['All','Objects','Components','Outputs'];
const prefs='orbital.studio.browser.v1';
const byName=new Intl.Collator(undefined,{sensitivity:'base',numeric:true});
// Short numeric terms represent whole plane or member numbers. Keep
// substring search for catalog IDs, object types and descriptive names.
export function objectMatches(text,words){
  return words.every((word,i)=>{
    if(!/^\d{1,3}$/.test(word))return text.includes(word);
    // Treat "plane 3" as a pair when labels contain several numbered fields.
    // A slot numbered 3 should not match a different orbital plane.
    if(i&&/^[a-z]+$/.test(words[i-1])){
      const key=words[i-1]+' ',j=text.indexOf(key);
      if(j>=0){
        const n=parseInt(text.slice(j+key.length),10);
        if(Number.isFinite(n))return n===Number(word);
      }
    }
    return text.match(/\d+/g)?.some(number=>Number(number)===Number(word));
  });
}
function category(n){
  if(n.hardware||n.op==='rfAntenna'||n.chain||n.relationship||n.device||n.record||n.point||n.definition||n.figure||n.type==='group'||n.type==='body')return 'Objects';
  return n.op?'Components':'Outputs';
}
function kind(n){
  if(n.hardware)return 'hardware';
  if(n.op==='rfAntenna')return 'antenna';
  if(n.device)return n.device.kind;
  if(n.relationship)return 'relationship';
  if(n.chain)return 'chain';
  return n.type;
}
function parentId(n){
  if(n.device)return n.device.parent;
  if(n.op==='rfAntenna'||n.hardware)return n.refs.device??n.refs.parent;
  if(n.figure||n.type==='grid'&&n.coverageId)return 'coverage:'+n.coverageId;
  return n.owner;
}
// Index searchable labels and ownership once per graph. A flat search result
// should contain one row per hit, including fields owned by a mounted device.
function browserIndex(graph){
  return [...graph.items.values()].map(node=>{
    const type=kind(node),parent=parentId(node),owner=graph.items.get(parent)?.name;
    const label=node.hardware?hardware[node.op].label:names[type]??type;
    const query=[node.name,node.id,type,label,node.op,operations[node.op]?.label,node.record?.[16]?.propagator,
      node.point?.geometry?.kind,node.point?'station ground':null,owner].filter(Boolean).join(' ').toLowerCase();
    return {node,parent,owner,label,type,tab:category(node),query};
  });
}

// Large trees use the same hierarchy and row controls as small ones, but
// keep selection, navigation and folder state in data. Recycling DOM rows
// must never shrink a Shift range or limit Select All to the viewport.
function windowTree({host,items,rows,el,btn,row,link,remember,fold,selected,scroll,showOwner}){
  const folders=[],all=new Map(),painted=new Map(),panel=document.createElement('div');
  panel.className='ob-window';
  panel.setAttribute('role','list');
  panel.setAttribute('aria-label','Scenario objects');
  const small=matchMedia('(max-width:850px)');
  let compact,lines,ids,chosen=new Set(),first,last;
  function index(children,group,depth){
    for(const item of children){
      item.parent=group;item.depth=depth;
      if(item.entry)all.set(item.entry.node.id,item);
      if(item.key)folders.push(item);
      if(item.children)index(item.children,item.key?item:group,depth+1);
    }
  }
  index(items,null,0);
  function openFor(id){
    for(let group=all.get(id)?.parent;group;group=group.parent){
      if(!group.open){group.open=true;remember(group);}
    }
  }
  if(selected)openFor(selected);
  function measure(top){
    compact=!small.matches;
    lines=[];ids=[];let offset=0;
    function walk(nodes){
      for(const item of nodes){
        if(item.key||item.entry||item.ref){
          item.index=lines.length;item.y=offset;
          item.height=item.key?(compact?31:39):item.ref?(compact?29:37):
            (compact?42:48)+(showOwner&&item.entry.owner?14:0);
          offset+=item.height;lines.push(item);
          if(item.entry)ids.push(item.entry.node.id);
        }
        if(item.children&&(!item.key||item.open))walk(item.children);
      }
    }
    walk(items);
    const closed=!folders.some(f=>f.open);
    fold.disabled=!folders.length;
    fold.textContent=closed?'＋':'−';
    fold.title=closed?'Expand all folders':'Collapse all folders';
    fold.setAttribute('aria-label',fold.title);
    first=last=-1;
    rows.clear();painted.clear();
    panel.replaceChildren();panel.style.height=offset+'px';
    if(!panel.isConnected)host.replaceChildren(panel);
    host.scrollTop=top;paint();
  }
  function toggle(group){
    group.open=!group.open;remember(group);
    measure(host.scrollTop);focus(group);
  }
  function make(item){
    const wrap=document.createElement('div');
    wrap.setAttribute('role','listitem');
    wrap.setAttribute('aria-posinset',item.index+1);
    wrap.setAttribute('aria-setsize',lines.length);
    wrap.dataset.index=item.index;
    wrap.style.top=item.y+'px';wrap.style.height=item.height+'px';
    if(item.depth)wrap.style.paddingLeft=Math.min(item.depth*11,55)+'px';
    if(item.entry){
      row(wrap,item.entry,true);
      const id=item.entry.node.id;
      rows.get(id).setAttribute('aria-pressed',String(chosen.has(id)));
    }else if(item.ref)link(wrap,item.ref);
    else{
      const b=btn(wrap,item.title,()=>toggle(item),'ob-folder');
      b.setAttribute('aria-expanded',String(item.open));el(b,'small',String(item.size));
    }
    return wrap;
  }
  function lower(y){
    let a=0,b=lines.length;
    while(a<b){
      const mid=(a+b)>>1;
      if(lines[mid].y+lines[mid].height<=y)a=mid+1;else b=mid;
    }
    return a;
  }
  function paint(){
    const height=host.clientHeight||400,top=host.scrollTop,extra=Math.max(300,height*.65);
    if(compact===small.matches)return measure(top);
    const from=lower(top-extra),to=Math.min(lines.length,lower(top+height+extra)+1);
    if(from===first&&to===last)return;
    first=from;last=to;
    for(const [i,node] of painted){
      // Keep a keyboard user's focus if they scroll temporarily away.
      if((i<from||i>=to)&&!node.contains(document.activeElement)){
        if(lines[i].entry)rows.delete(lines[i].entry.node.id);
        node.remove();painted.delete(i);
      }
    }
    // Insert only new rows in document order, retaining buttons under the
    // pointer while the viewport scrolls by a few pixels.
    let next=panel.lastElementChild;
    if(next&&Number(next.dataset.index)<to)next=null;
    for(let i=to-1;i>=from;i--){
      let node=painted.get(i);
      if(!node){
        node=make(lines[i]);painted.set(i,node);panel.insertBefore(node,next);
      }
      next=node;
    }
  }
  function reveal(item){
    if(!item)return;
    if(lines[item.index]!==item){
      openFor(item.entry.node.id);
      measure(host.scrollTop);
    }
    const top=host.scrollTop,height=host.clientHeight;
    if(item.y<top)host.scrollTop=item.y;
    else if(item.y+item.height>top+height)host.scrollTop=item.y+item.height-height;
    paint();
    return painted.get(item.index)?.querySelector('button');
  }
  function focus(item){reveal(item)?.focus({preventScroll:true});}
  function navigate(e,b){
    const item=lines[Number(b.closest('[data-index]')?.dataset.index)];
    if(!item)return false;
    const i=item.index;
    switch(e.key){
      case 'ArrowRight':
        if(!item.key)return false;
        if(!item.open)toggle(item);else focus(lines[i+1]);
        break;
      case 'ArrowLeft':{
        const group=item.key&&item.open?item:item.parent;
        if(group)toggle(group);
        break;
      }
      case 'ArrowUp':focus(lines[i-1]);break;
      case 'ArrowDown':focus(lines[i+1]);break;
      case 'Home':focus(lines[0]);break;
      case 'End':focus(lines.at(-1));break;
      case 'PageUp':case 'PageDown':{
        const y=item.y+(e.key==='PageUp'?-1:1)*host.clientHeight;
        focus(lines[Math.min(lower(y),lines.length-1)]);break;
      }
      default:return false;
    }
    return true;
  }
  measure(scroll);
  return {all,paint,navigate,visible:()=>ids,setSelection:selection=>{chosen=selection;},
    revealKey:id=>reveal(all.get(id)),
    fold(){
      const open=!folders.some(f=>f.open);
      for(const group of folders){group.open=open;remember(group);}
      measure(host.scrollTop);
    }
  };
}

export function objectBrowser(ctx){
  const {get,btn,el,pick,contextMenu}=ctx;
  const host=get('list'),field=get('find'),top=get('tree');
  const bar=top.firstElementChild,heading=bar.querySelector('strong');
  top.setAttribute('aria-label','Object browser');
  const tabsBar=el(top,'nav','','sd-categories');field.before(tabsBar);
  tabsBar.setAttribute('aria-label','Object categories');
  const search=el(top,'div','','ob-search');field.before(search);search.append(field);
  field.placeholder='Search names or types';
  field.title='Filter by name, identifier or type. Enter selects the first match. Esc clears the filter.';
  const header=el(top,'div','','sd-root');host.before(header);
  const choices=el(top,'div','','ob-selection');header.after(choices);
  const count=el(choices,'span');
  count.setAttribute('role','status');
  const grouped=btn(bar,'By type',()=>{byType=!byType;save();render();});
  grouped.title='Group by object type instead of parent';
  bar.insertBefore(grouped,get('new'));
  let tab='All',byType=false,sorted=false,selecting=false;
  try{
    const settings=JSON.parse(localStorage.getItem(prefs));
    byType=settings?.byType===true;sorted=settings?.sorted===true;
  }catch{}
  function save(){
    try{localStorage.setItem(prefs,JSON.stringify({byType,sorted}));}catch{}
  }
  const collapsed=new Set(),expanded=new Set();
  let index,graph,scenario,active,anchor,virtual,rows=new Map(),priorFilter='';
  const children=new Map();
  function indexGraph(g){
    if(graph===g)return;
    index=browserIndex(g);graph=g;
    children.clear();
    for(const {parent,node} of index){
      if(!parent||!g.items.has(parent))continue;
      if(!children.has(parent))children.set(parent,[]);
      children.get(parent).push(node.id);
    }
  }
  function related(node){
    indexGraph(ctx.graph);
    const parent=parentId(node);
    return {parent:ctx.graph.items.has(parent)?parent:null,children:children.get(node.id)??[]};
  }
  host.addEventListener('scroll',()=>virtual?.paint(),{passive:true});
  new ResizeObserver(()=>virtual?.paint()).observe(host);
  const select=btn(search,'Select',()=>{
    selecting=!selecting;anchor=null;updateSelection();
  });
  select.title='Select several objects. You can also use Ctrl or Shift with a click.';
  const all=btn(choices,'All shown',()=>selectShown());
  all.title='Replace the selection with all visible rows';
  const clear=btn(choices,'Clear',()=>{anchor=null;choose(null,[],true);});
  clear.title='Clear selection';
  const actions=btn(choices,'Actions',()=>{
    const r=actions.getBoundingClientRect();contextMenu(r.left,r.bottom,actions);
  });
  actions.setAttribute('aria-haspopup','menu');
  const root=btn(header,'',()=>{selecting=false;anchor=null;pick(null);});
  root.ondblclick=()=>ctx.properties(null);
  root.oncontextmenu=e=>{e.preventDefault();pick(null);contextMenu(e.clientX,e.clientY,root);};
  const sort=btn(header,'A–Z',()=>{sorted=!sorted;save();render();},'ob-control');
  sort.setAttribute('aria-label','Sort objects by name');
  const fold=btn(header,'',()=>{
    if(virtual)return virtual.fold();
    const open=![...host.querySelectorAll('details')].some(node=>node.open);
    for(const group of host.querySelectorAll('details'))group.open=open;
    updateFold();
  },'ob-control');
  function updateFold(){
    const closed=!host.querySelector('details[open]');
    fold.textContent=closed?'＋':'−';
    fold.title=closed?'Expand all folders':'Collapse all folders';
    fold.setAttribute('aria-label',fold.title);
    fold.disabled=!host.querySelector('details');
  }
  for(const t of tabs)btn(tabsBar,t,()=>{tab=t;host.scrollTop=0;render();});

  const visibleIds=()=>virtual?virtual.visible():[...rows].filter(([,b])=>!b.closest('details:not([open])')).map(([id])=>id);
  const revealKey=id=>virtual?virtual.revealKey(id):rows.get(id);
  function choose(id,extend,stay){
    pick(id,extend,true);
    if(stay)ctx.toggle('tree',true);
    updateSelection();
  }
  function selectShown(){
    const ids=visibleIds();
    if(!ids.length)return;
    selecting=true;anchor=ids[0];
    choose(ids.includes(ctx.selected)?ctx.selected:ids[0],ids,true);
  }
  function chooseRow(e,b){
    const id=b.dataset.key,add=e.ctrlKey||e.metaKey;
    let extend=selecting||add;
    if(e.shiftKey){
      const ids=visibleIds(),a=ids.indexOf(anchor??ctx.selected),z=ids.indexOf(id);
      if(a>=0&&z>=0){
        const range=ids.slice(Math.min(a,z),Math.max(a,z)+1);
        extend=add?[...ctx.multiple(),...range]:range;
        anchor=ids[a];
      }
    }else anchor=id;
    choose(id,extend,selecting||!!extend);
    if(e.detail===0)b.focus({preventScroll:true});
  }
  function focusRow(b){
    b?.focus({preventScroll:true});
    b?.scrollIntoView({block:'nearest'});
  }
  function resetFilter(){
    field.value='';render();field.focus();
  }
  field.addEventListener('keydown',e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'&&field.value)resetFilter();
    else if(e.key==='ArrowDown'||e.key==='Enter'){
      const first=revealKey(visibleIds()[0]);
      if(!first)return;
      if(e.key==='Enter')chooseRow(e,first);
      focusRow(first);
    }else return;
    e.preventDefault();e.stopPropagation();
  });
  host.addEventListener('keydown',e=>{
    const b=e.target.closest('button[data-key],summary,.ob-folder,.sd-ref');
    if(!b)return;
    const group=b.closest('details');
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a')selectShown();
    else if(e.key==='Escape'&&selecting){selecting=false;anchor=null;updateSelection();}
    else if(e.key==='Escape'&&field.value)resetFilter();
    else if(virtual){
      if(!virtual.navigate(e,b))return;
    }else if(e.key==='ArrowLeft'&&group){
      const current=b.matches('summary')&&!group.open?group.parentElement.closest('details'):group;
      if(current){current.open=false;focusRow(current.querySelector('summary'));}
    }else if(e.key==='ArrowRight'&&b.matches('summary')&&!group.open)group.open=true;
    else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)||e.key==='ArrowRight'&&b.matches('summary')){
      const items=[...host.querySelectorAll('summary,button[data-key]')].filter(el=>
        !(el.matches('summary')?el.parentElement.parentElement:el).closest('details:not([open])'));
      focusRow(e.key==='Home'?items[0]:e.key==='End'?items.at(-1):items[items.indexOf(b)+(e.key==='ArrowUp'?-1:1)]);
    }else return;
    e.preventDefault();e.stopPropagation();
  });

  function render(options={}){
    const p=ctx.project,g=ctx.graph;
    if(!g)return;
    const changed=scenario!==p.id;
    if(changed){
      scenario=p.id;tab='All';field.value='';selecting=false;anchor=null;
      collapsed.clear();expanded.clear();
    }
    indexGraph(g);
    let filter=field.value.trim().toLowerCase();
    const previous=document.activeElement?.dataset?.key,scroll=host.scrollTop;
    const reveal=(options.reveal||ctx.selected!==active)&&ctx.selected!=null;
    const words=filter.split(/\s+/);
    // "Plane 1" must not match Plane 10 or the digit 1 buried in a catalog ID.
    const matches=n=>!filter||objectMatches(n.query,words);
    let nodes=index.filter(n=>(tab==='All'||tab===n.tab)&&matches(n));
    // An external selection (for example "Locate in tree") may be outside
    // the current category. Changing the filter itself must never reset it.
    if(reveal&&!nodes.some(n=>n.node.id===ctx.selected)){
      tab='All';filter=field.value='';nodes=index.slice();
    }
    if(sorted)nodes.sort((a,b)=>byName.compare(a.node.name,b.node.name));
    grouped.setAttribute('aria-pressed',String(byType));
    sort.setAttribute('aria-pressed',String(sorted));
    sort.title=sorted?'Restore scenario order':'Sort objects by name';
    for(const btn of tabsBar.children)btn.setAttribute('aria-pressed',String(btn.textContent===tab));
    root.textContent=p.name;root.title='Scenario properties · '+p.name;
    const tree=[];let total=0;
    virtual=null;rows=new Map();
    const view=activeWindow(p);
    function folder(parent,title,key,size,open=true){
      const children=[];
      parent.push({title,key,size,open:!!filter||expanded.has(key)||open&&!collapsed.has(key),children});
      total++;return children;
    }
    function remember(group){
      if(filter)return;
      if(group.open){collapsed.delete(group.key);expanded.add(group.key);}
      else{collapsed.add(group.key);expanded.delete(group.key);}
    }
    function reference(parent,id){
      if(g.items.has(id)){parent.push({ref:id});total++;}
    }
    function link(parent,id){
      const n=g.items.get(id);if(!n)return;
      const a=btn(parent,'↳ '+n.name,()=>{
        active=null;pick(id);
        const b=revealKey(id);
        if(b&&top.getClientRects().length)focusRow(b);
      },'sd-ref');
      a.title='Go to '+n.name;
    }
    function row(parent,entry,windowed=false){
      const n=entry.node;
      const html=el(parent,'div','','sd-object');
      if(entry.science){
        const button=btn(html,n.name,async()=> (await import('./science-editor.mjs')).openScience(ctx,entry.science));
        button.dataset.science=entry.science;
        button.title='Custom Analysis · '+entry.science;
        rows.set(n.id,button);
        return;
      }
      const color=n.record||n.point?markerSettings(p,n.id,view,'window',n.record??null):null;
      const b=btn(html,n.name,e=>{if(e.detail<=1)chooseRow(e,b);});
      if(windowed&&n.name.includes(' · ')){
        // Keep short label/value pairs together in narrow tree panels.
        b.replaceChildren();
        for(const [i,part] of n.name.split(' · ').entries()){
          if(i)b.append(' · ');
          if(part.length<=12)el(b,'span',part,'ob-part');else b.append(part);
        }
      }
      b.dataset.key=n.id;
      rows.set(n.id,b);
      const state=ctx.docs.state(n.id);
      if(state)b.dataset.state=state;
      b.setAttribute('aria-label',n.name);
      b.dataset.icon=n.hardware?radioIcons[n.op]:n.figure?'▧':n.op==='rfAntenna'?'◉':n.device?'◬':n.chain?'⇢':n.relationship?'⇄':icons[n.type]??'·';
      if(n.hardware)b.dataset.rf=n.op;
      if(color)b.style.setProperty('--accent',color.color);
      b.title=[n.name,entry.label,entry.owner,n.id,state].filter(Boolean).join(' · ');
      if((byType||filter)&&entry.owner)el(b,'small',entry.owner,'ob-parent');
      b.ondblclick=()=>{if(!selecting)ctx.properties(n.id);};
      const menu=(x,y)=>{
        if(ctx.selected!==n.id&&!ctx.multiple().includes(n.id))choose(n.id,false,true);
        contextMenu(x,y,b);
      };
      b.oncontextmenu=e=>{e.preventDefault();menu(e.clientX,e.clientY);};
      b.onkeydown=e=>{
        if(e.key==='F10'&&e.shiftKey||e.key==='ContextMenu'){
          e.preventDefault();const box=b.getBoundingClientRect();menu(box.left+10,box.bottom);
        }
      };
      if(color){
        const visible=btn(html,'',()=>ctx.visibility([n.id],!color.visible),'sd-eye');
        visible.title=(color.visible?'Hide ':'Show ')+n.name+' in this window';
        visible.setAttribute('aria-label',visible.title);
        visible.dataset.visible=String(color.visible);
        visible.innerHTML='<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M2 12Q12 -2 22 12Q12 26 2 12Z"/><circle cx="12" cy="12" r="3"/>'+
          (color.visible?'':'<path d="M3 3L21 21"/>')+'</svg>';
      }
    }
    // Group by semantic object kind rather than the value a device happens
    // to calculate. An instrument, for example, is not a generic condition.
    const folders=new Map(),nested=new Map(),ids=new Set(nodes.map(n=>n.node.id));
    const add=(map,k,entry)=>{
      if(!map.has(k))map.set(k,[]);
      map.get(k).push(entry);
    };
    for(const entry of nodes){
      if(!byType&&!filter&&ids.has(entry.parent))add(nested,entry.parent,entry);
      else add(folders,byType?entry.type:entry.tab,entry);
    }
    function branch(parent,entry){
      parent.push({entry});total++;
      if(byType||filter)return;
      const n=entry.node,children=nested.get(n.id)??[];
      if(n.device||n.chain||n.relationship){
        const refs=[...new Set(n.chain?n.chain.paths.flatMap(p=>p.nodes):n.device?[n.device.target]:[n.relationship.from,n.relationship.to])].filter(id=>g.items.has(id));
        if(children.length||refs.length){
          const section=folder(parent,n.chain?'Routes & links':'Constraints & inputs','owner:'+n.id,children.length+refs.length,false);
          for(const id of refs)reference(section,id);
          for(const child of children)branch(section,child);
        }
      }else if(children.length||n.definition){
        const section=[];parent.push({children:section});
        for(const child of children)branch(section,child);
        if(n.definition)for(const id of g.users.get(n.id)??[]){
          const child=g.items.get(id);
          if(child?.type!=='grid'&&!child?.figure)reference(section,id);
        }
      }
      const members=n.definition?.settings.assets?.map(a=>a.id)??(n.type==='group'?n.members:null);
      if(members?.length){
        const section=folder(parent,n.definition?'Coverage assets':'Members','members:'+n.id,members.length,false);
        for(const id of members)reference(section,id);
      }
    }
    const order=byType?[...new Set([...Object.keys(names),...folders.keys()])]:tabs.slice(1);
    for(const type of order){
      const items=folders.get(type);if(!items?.length)continue;
      const section=folder(tree,names[type]??type,type,items.length,type!=='body');
      const parts=[];
      for(const entry of items){
        if(!byType&&!filter&&entry.node.provider)parts.push(entry);
        else branch(section,entry);
      }
      if(parts.length){
        const providers=folder(section,'Data providers','providers',parts.length,false);
        for(const entry of parts)branch(providers,entry);
      }
    }
    const science=['All','Outputs'].includes(tab)?(p.science?.definitions??[]).filter(d=>matches({query:('custom analysis '+d.engine+' '+d.id+' '+d.name).toLowerCase()})):[];
    if(science.length){
      const section=folder(tree,'Custom Analysis','custom-analyses',science.length);
      for(const d of science){
        section.push({entry:{science:d.id,node:{id:'@science/'+d.id,name:d.name}}});
        total++;
      }
    }
    const offset=changed||filter!==priorFilter?0:scroll;
    priorFilter=filter;
    // Native details work well for small scenarios and specific matches.
    // Also count references so large groups do not recreate thousands of links.
    if(total>256){
      virtual=windowTree({host,items:tree,el,btn,rows,row,link,remember,fold,
        selected:reveal||changed?ctx.selected:null,scroll:offset,showOwner:byType||!!filter});
      updateSelection();
      if(reveal&&!changed)virtual.revealKey(ctx.selected);
      if(previous&&rows.has(previous))rows.get(previous).focus({preventScroll:true});
      return;
    }
    function materialize(parent,children){
      for(const item of children){
        if(item.entry)row(parent,item.entry);
        else if(item.ref)link(parent,item.ref);
        else if(!item.key)materialize(el(parent,'div','','sd-children'),item.children);
        else{
          const group=el(parent,'details');group.open=item.open;
          group.ontoggle=()=>{
            if(!group.isConnected)return;
            item.open=group.open;remember(item);updateFold();
          };
          const label=el(group,'summary',item.title);
          el(label,'small',String(item.size));
          materialize(group,item.children);
        }
      }
    }
    const fragment=document.createDocumentFragment();
    materialize(fragment,tree);
    if(!folders.size&&!science.length){
      el(fragment,'p',filter?'No matches in '+tab+'.':'No '+tab.toLowerCase()+' yet.','ob-empty');
      if(filter&&tab!=='All'&&index.some(matches))
        btn(fragment,'Search all categories',()=>{tab='All';render();});
      else if(filter)btn(fragment,'Clear filter',resetFilter);
    }
    host.replaceChildren(fragment);
    const b=rows.get(ctx.selected);
    if(b&&(reveal||changed)){
      for(let folder=b.closest('details');folder;folder=folder.parentElement.closest('details'))folder.open=true;
    }
    updateSelection();updateFold();
    host.scrollTop=offset;
    if(reveal&&!changed&&b)b.scrollIntoView({block:'nearest'});
    if(previous&&rows.has(previous))rows.get(previous).focus({preventScroll:true});
  }
  function updateSelection(){
    active=ctx.selected;
    const chosen=new Set(ctx.multiple());
    if(active)chosen.add(active);
    const filtered=virtual?.all??rows;
    virtual?.setSelection(chosen);
    let matches=0;
    for(const id of chosen)if(filtered.has(id))matches++;
    for(const [id,b] of rows){
      const value=String(chosen.has(id));
      if(b.getAttribute('aria-pressed')!==value)b.setAttribute('aria-pressed',value);
    }
    heading.textContent=chosen.size>1?chosen.size+' selected':'Browser';
    const searching=!!field.value.trim();
    select.textContent=selecting?'Done':'Select';
    select.setAttribute('aria-pressed',String(selecting));
    host.classList.toggle('ob-selecting',selecting);
    choices.hidden=!searching&&!selecting&&chosen.size<2;
    const outside=chosen.size-matches;
    count.textContent=searching?filtered.size+(filtered.size===1?' match':' matches'):chosen.size+' selected';
    if(outside&&(selecting||chosen.size>1))count.textContent+=' · '+outside+' outside filter';
    all.hidden=!filtered.size;
    clear.hidden=!selecting&&chosen.size<2;
    clear.disabled=!chosen.size;
    actions.hidden=!chosen.size||(!selecting&&chosen.size<2);
    ctx.updateMenu();
  }
  return {render,updateSelection,related};
}
