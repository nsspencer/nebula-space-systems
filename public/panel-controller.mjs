import {applyPanel,panelBox,panelActions,preference,fractions} from './panel-layout.mjs';
import {panelControls} from './panel-controls.mjs';

const viewport=()=>({width:innerWidth,height:innerHeight});
const rectangles=new Set(['float','move']);
const localKey='nebula:interface:v1:';
const naturalBox=node=>{
  const rect=node.getBoundingClientRect();
  return rect.width&&rect.height?{width:rect.width,height:rect.height}:null;
};
const visible=node=>!!node.getClientRects().length&&getComputedStyle(node).visibility==='visible';
const large=(width,height,minWidth=205,minHeight=140)=>({large:true,width,height,minWidth,minHeight});
const orbit=['earth','map','ride'];
const globe=['earth','map'],sky=['sky'],studio=['studio'];
const widgets=[
  ['home','Projects & back','.mission-home',orbit,'top-left'],
  ['clock','Clock & timeline','#timeline-toggle',orbit,'top'],
  ['playback','Playback & view controls','.orbit-view-controls',orbit,'top-right'],
  ['navigation','Navigation','.workspace-nav',orbit,'left'],
  ['earth','Earth controls','#globe-tools',globe,'right'],
  ['telemetry','Selection & status','.orbit-identity',orbit,'bottom-left'],
  ['legend','Orbit legend','#globe-legend',globe,'bottom-right'],
  ['readouts','Flight readouts','.orbit-readouts',['ride'],'bottom-right'],
  ['satellite','Satellite details','#satellite-panel',[...orbit,'sky'],'top-right',large(344,494,272,180)],
  ['ground-track','Ground track','#orbit-map',['ride'],'bottom-right',large(425,320)],
  ['access','Access analysis','#analysis-panel',globe,'left',large(335,470)],
  ['signals','Signal plots','#live-link',globe,'bottom',large(590,260)],
  ['sites','Site directory','#site-directory',globe,'top-left'],
  ['sky-navigation','Sky navigation','.sky-nav',sky,'top-left'],
  ['sky-clock','Sky clock','.header-clock',sky,'top'],
  ['observer','Observer','#location',sky,'top-right'],
  ['sky-details','Sky details','.sky-detail',sky,'right',large(285,300)],
  ['sky-display','Display controls','.colophon .controls',sky,'bottom-left'],
  ['source','Catalog status','.colophon .source',sky,'bottom-right'],
  ['live-time','Live timeline','#timeline',[...orbit,...sky],'bottom',large(825,136,260,104)]
];
const workbench=[
  ['objects','Object explorer','#st-tree',studio,'left',{...large(265,465,185),native:'tree'}],
  ['inspector','Properties','#st-inspect',studio,'right',{...large(310,465,230),native:'inspect'}],
  ['timeline','Timeline & playback','#studio > footer',studio,'bottom',large(780,143,268,78)],
  ['view-tabs','Viewer tabs','#st-tabs',studio,'top'],
  ['toolbar','Quick access toolbar','#studio > header',studio,'top'],
  ['menus','Menu bar','#studio .sd-menubar',studio,'top']
];

export function createPanelController(){
  const nodes=new Map(),shell=document.getElementById('orbit-view'),small=matchMedia('(max-width:850px)');
  let hooks,ui,scheduled=0,volatile=false;
  const mode=()=>document.body.classList.contains('studio-open')?'studio':shell.hidden?'sky':
    shell.classList.contains('world-map-mode')?'map':shell.classList.contains('globe-mode')?'earth':'ride';
  const key=()=>localKey+(small.matches?'compact':'wide');
  const profiles=new Map();
  function load(){
    if(profiles.has(key()))return profiles.get(key());
    let data;
    try{data=JSON.parse(localStorage.getItem(key()))}catch{}
    const map=new Map();
    for(const [id,s] of Object.entries(data??{})){
      if([...widgets,...workbench].some(([name])=>id==='panel:'+name))map.set(id,preference(s));
    }
    profiles.set(key(),map);
    return map;
  }
  const state=p=>load().get(p.id)??{};
  function save(){
    try{localStorage.setItem(key(),JSON.stringify(Object.fromEntries(load())));volatile=false}
    catch{volatile=true}
  }
  const active=p=>p.modes.includes(mode())&&!p.node.hidden;
  const sidebar=(p,s)=>p.native&&!small.matches&&!s.expanded&&['left','right'].includes(s.side);
  // The two Studio side docks exchange columns. A right-docked tree must
  // never cover the inspector or make the results area span the wrong gap.
  function syncSides(){
    if(!hooks)return;
    const sides=[nodes.get('panel:objects'),nodes.get('panel:inspector')].filter(Boolean);
    const swap=sides.some(p=>sidebar(p,state(p))&&state(p).side!==p.anchor);
    hooks.root.toggleAttribute('data-nss-swap',swap);
    for(const p of sides)document.getElementById('st-'+p.native+'-toggle').setAttribute('aria-expanded',
      String(!state(p).mode&&!nativeHidden(p)));
  }
  const observer=new MutationObserver(changes=>{
    if(changes.some(e=>e.target.getAttribute(e.attributeName)!==e.oldValue))queue();
  });
  function register(defs){
    for(const [name,title,selector,modes,anchor,extra] of defs){
      const node=document.querySelector(selector);
      if(!node)continue;
      const id='panel:'+name;
      const p={id,name,title,node,modes,anchor,...extra};
      nodes.set(id,p);
      node.dataset.nssPanel=name;
      observer.observe(node,{attributes:true,attributeOldValue:true,attributeFilter:['hidden']});
      apply(p);
    }
  }
  function lift(p){
    // Keep Studio's modal windows and the explicit user approval controls
    // above the floating panels. Avoid modifying the renderer or the DOM tree.
    for(const n of nodes.values())if(n!==p&&n.node.hasAttribute('data-nss-front'))n.node.removeAttribute('data-nss-front');
    p.node.toggleAttribute('data-nss-front',!!p.node.dataset.nssPlaced);
  }
  const measure=p=>{
    if(!state(p).side&&!state(p).expanded&&active(p)&&!p.node.dataset.nssPlaced){
      const box=naturalBox(p.node);
      if(box)p.natural=box;
    }
  };
  function apply(p){
    const s=state(p),el=p.node;
    if(s.mode)el.dataset.nssState=s.mode;else el.removeAttribute('data-nss-state');
    const docked=sidebar(p,s);
    el.toggleAttribute('data-nss-out',!!(s.mode||s.side&&!docked||s.expanded));
    if(docked||!s.side&&!s.expanded){
      el.removeAttribute('data-nss-placed');
      el.removeAttribute('data-nss-front');
      for(const k of ['x','y','w','h','scale'])el.style.removeProperty('--nss-'+k);
      return;
    }
    // A preference can load before the globe or Studio is opened. Measure
    // only a visible control, never the temporary fallback rectangle.
    if(!s.mode&&!s.rect&&!p.natural&&active(p)){
      el.removeAttribute('data-nss-placed');
      p.natural=naturalBox(el);
    }
    const b=panelBox(s,p,viewport(),p.natural);
    el.dataset.nssPlaced=s.expanded?'expanded':s.side;
    for(const [key,val] of Object.entries({x:b.left,y:b.top,w:b.width/b.scale,h:b.height/b.scale}))
      el.style.setProperty('--nss-'+key,val+'px');
    el.style.setProperty('--nss-scale',String(b.scale));
  }
  const nativeHidden=p=>p.native&&hooks?.root.classList.contains('hide-'+p.native);
  function item(p){
    const s=state(p),present=active(p)&&visible(p.node);
    const hidden=s.mode==='hidden'||(!s.mode&&!!nativeHidden(p));
    const rect=present?fractions(p.node.getBoundingClientRect(),viewport()):s.rect;
    const swapped=p.native&&hooks.root.hasAttribute('data-nss-swap');
    return {id:p.id,group:'panel',title:p.title,kind:p.modes.join('/'),visible:present,hidden,
      folded:s.mode==='minimized',expanded:!!s.expanded,floating:s.side==='float',side:s.side??(swapped?(p.anchor==='left'?'right':'left'):'default'),
      ...(rect?{rect}:{}),actions:panelActions.slice()};
  }
  function set(a,human=false){
    if(!a.id&&a.action==='reset'){
      load().clear();
      for(const p of nodes.values())apply(p);
      if(mode()==='studio'){hooks?.toggle('tree',!small.matches);hooks?.toggle('inspect',!small.matches)}
    }else{
      const p=nodes.get(a.id);
      if(!p)throw Error('Unknown interface panel.');
      measure(p);
      const box=rectangles.has(a.action)&&visible(p.node)?fractions(p.node.getBoundingClientRect(),viewport()):null;
      const next=applyPanel(state(p),a,box);
      if(p.native&&a.action==='dock'&&sidebar(p,next)){
        const other=nodes.get(p.name==='objects'?'panel:inspector':'panel:objects');
        if(other&&state(other).side===next.side){
          const partner={...state(other)};
          delete partner.side;
          load().set(other.id,partner);
          apply(other);
        }
      }
      if(Object.keys(next).length)load().set(p.id,next);else load().delete(p.id);
      if(!next.mode&&active(p)&&nativeHidden(p))hooks.toggle(p.native,true);
      apply(p);
      if(!next.mode)lift(p);
    }
    syncSides();save();
    ui?.sync();
    if(human)hooks?.changed();
  }
  function queue(){
    if(scheduled)return;
    scheduled=requestAnimationFrame(()=>{
      scheduled=0;
      for(const p of nodes.values()){
        if(p.node.dataset.nssPlaced&&!p.natural&&!state(p).rect&&!state(p).mode&&active(p))apply(p);
      }
      syncSides();ui?.sync();
    });
  }
  function reflow(){
    for(const p of nodes.values()){
      p.natural=null;
      apply(p);
    }
    queue();
  }
  observer.observe(document.body,{attributes:true,attributeOldValue:true,attributeFilter:['class']});
  observer.observe(shell,{attributes:true,attributeOldValue:true,attributeFilter:['class','hidden','data-phase']});
  register(widgets);
  small.addEventListener('change',reflow);
  window.addEventListener('resize',reflow);
  const panelFor=target=>nodes.get('panel:'+target.closest?.('[data-nss-panel]')?.dataset.nssPanel);
  document.addEventListener('pointerdown',e=>{
    const p=panelFor(e.target);
    if(p?.node.dataset.nssPlaced)lift(p);
  },true);
  const show=id=>{
    const p=nodes.get(id);
    if(p&&state(p).mode){set({action:'show',id});return true}
    return false;
  };
  // Native toggles stay a second way to recover a hidden inspector or clock.
  document.addEventListener('click',e=>{
    const target=e.target.closest?.('#st-tree-toggle,#st-inspect-toggle,[data-timeline],#orbit-map-toggle,#globe-analyze');
    if(!target)return;
    const id='panel:'+({'st-tree-toggle':'objects','st-inspect-toggle':'inspector','orbit-map-toggle':'ground-track','globe-analyze':'access'}[target.id]??'live-time');
    const p=nodes.get(id);
    if(!p||!state(p).mode)return;
    if(!p.node.hidden){e.stopImmediatePropagation();e.preventDefault()}
    set({id,action:'show'},true);
  },true);
  ui=panelControls({
    mode,small,shell,state,item,set:a=>set(a,true),active,measure,
    current:()=>[...nodes.values()].filter(active),
    tools:()=>mode()==='studio'?hooks?.recoverable()??[]:[],
    get volatile(){return volatile},
    preview(p,rect){
      const old=state(p);
      load().set(p.id,{side:'float',rect});
      apply(p);lift(p);
      load().set(p.id,old);
    },
    cancel:p=>apply(p)
  });
  ui.sync();
  return {
    attach(options){
      hooks=options;
      register(workbench);
      syncSides();
      observer.observe(hooks.root,{attributes:true,attributeOldValue:true,attributeFilter:['class','hidden']});
      queue();
    },
    list:()=>[...nodes.values()].map(item),open:()=>ui.toggle(),reset:()=>set({action:'reset'},true),
    show,arrange:a=>{if(ui.editing())throw Object.assign(Error('Finish arranging panels first.'),{code:'BUSY'});set(a)}
  };
}
