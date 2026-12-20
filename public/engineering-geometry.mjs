// An orthographic engineering view of the actual installation, at metric scale.
// Geometry is shared with mass properties, generation and GNSS / radio blockage.
import {panelBlocks,vehicleProperties} from './engineering-vehicle.mjs';
import {navigationAntennas} from './engineering-signals.mjs';
import {antennaPlacement} from './pnt-hardware.mjs';
import {installationClearance} from './engineering-qualification.mjs';
import {RAD,add,scale,dot,clamp,compose,resolve} from './component-math.mjs';
import {quaternionAxes} from './attitude-history.mjs';
import {rotationZYX,trackerDirection} from './engineering-attitude.mjs';

const memory=new WeakMap();
const colors={ink:'#d3e8f6',muted:'#849eb1',gold:'#fbc876',teal:'#70dec8',blue:'#77c9ff',red:'#ff8c78'};
const iso=[-26,33];
const views={'3D':iso,Top:[0,90],Front:[90,0],Side:[0,0]};
const point=o=>[o.xM,o.yM,o.zM];
const fmt=(v,n=1)=>Number(v).toFixed(n);
function make(parent,tag,css='',value){
  const child=document.createElement(tag);
  child.style.cssText=css;
  if(value!=null)child.textContent=value;
  parent.appendChild(child);return child;
}
function mark(parent,tag,attrs,value){
  const child=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))child.setAttribute(k,v);
  if(value!=null)child.textContent=value;
  parent.appendChild(child);return child;
}
function bodyMounts(nav,panel){
  return navigationAntennas(nav).map(o=>{
    const az=o.pattern.mountAzDeg*RAD,tilt=o.pattern.mountOffDeg*RAD;
    const ray=[Math.sin(tilt)*Math.cos(az),Math.sin(tilt)*Math.sin(az),Math.cos(tilt)];
    const center=antennaPlacement(o).offsetM;
    return {...o,ray,center,blocked:panelBlocks(panel,center,ray)};
  });
}
function camera(geometry,vehicle,mounts,ui,width,height,axes){
  const {widthM,depthM,heightM}=geometry;
  const hull=Array.from({length:8},(_,i)=>[(i&1 ? .5 : -.5)*widthM,(i&2 ? .5 : -.5)*depthM,(i&4 ? .5 : -.5)*heightM]);
  const p=vehicle.panel;
  const wing=(t,v)=>add(add(p.hingeM,scale(p.along,t*p.lengthM)),[0,v*p.widthM,0]);
  const cells=[wing(0,-.5),wing(1,-.5),wing(1,.5),wing(0,.5)];
  const yaw=ui.yaw*RAD,elev=ui.elev*RAD;
  const cx=Math.cos(yaw),sx=Math.sin(yaw),cz=Math.cos(elev),sz=Math.sin(elev);
  const rotated=v=>ui.local?compose(axes,v):v;
  const project=v=>{
    const [x,y,z]=rotated(v);
    return [x*cx+y*sx,x*sx*sz-y*cx*sz-z*cz,x*sx*cz-y*cx*cz+z*sz];
  };
  const box=[...hull,vehicle.centerM,...mounts.map(m=>m.center),...(ui.bus?[]:cells)].map(project);
  const axis=k=>{
    const lo=Math.min(...box.map(p=>p[k])),hi=Math.max(...box.map(p=>p[k]));
    return {mid:(lo+hi)/2,span:Math.max(hi-lo,.001)};
  };
  const X=axis(0),Y=axis(1),zoom=Math.min((width-104)/X.span,(height-74)/Y.span);
  function screen(pos){
    const [x,y,d]=project(pos);
    return [(x-X.mid)*zoom+width/2,(y-Y.mid)*zoom+height/2,d];
  }
  return {screen,project,zoom,hull,cells,wing};
}
function draw(svg,c,nav,sample,ui,caption,readout,q){
  const {teal,ink,gold,muted,blue,red}=colors;
  const panelDeg=ui.previewDeg??sample.startPanelDeg??sample.panelDeg??c.panel.initialDeg;
  const pitch=sample.startPitchDeg??sample.pitchDeg??c.attitude.initialPitchDeg;
  const roll=sample.startRollDeg??(c.dynamics?.threeAxis?c.dynamics.initialRollDeg:0);
  const yaw=sample.startYawDeg??(c.dynamics?.threeAxis?c.dynamics.initialYawDeg:0);
  const axes=quaternionAxes(Number.isFinite(sample.startLocalQw)?
    [sample.startLocalQx,sample.startLocalQy,sample.startLocalQz,sample.startLocalQw]:rotationZYX(roll,pitch,yaw));
  const vehicle=vehicleProperties(c,{...sample,panelDeg,pitchDeg:pitch}),panel=vehicle.panel,mounts=bodyMounts(nav,panel);
  const clearance=q?installationClearance(c,q,panelDeg):[];
  const minMm=Math.min(...clearance.map(x=>x.marginMm)),conflict=minMm<=1e-9||vehicle.panelConflict;
  const powerFor=id=>sample.deviceW?.[id]??sample['deviceW_'+id];
  const selected=c.components.find(o=>o.id===ui.focus);
  const w=Math.max(290,svg.clientWidth||640),h=Math.max(230,svg.clientHeight||300);
  svg.setAttribute('viewBox','0 0 '+w+' '+h);
  const {screen,project,zoom,hull,cells,wing}=camera(c.geometry,vehicle,mounts,ui,w,h,axes);
  const surface=document.createDocumentFragment();
  const label=(x,y,value,fill=muted,extra={})=>mark(surface,'text',{x,y,fill,'font-size':10,...extra},value);
  const circle=([cx,cy],r,fill,extra={})=>mark(surface,'circle',{cx,cy,r,fill,...extra});
  function line([x1,y1],[x2,y2],stroke,width=1,more={}){
    return mark(surface,'line',{x1,y1,x2,y2,stroke,'stroke-width':width,'stroke-linecap':'round',...more});
  }
  const polygon=(v,fill,stroke,more={})=>mark(surface,'polygon',{
    points:v.map(p=>screen(p).slice(0,2).join(',')).join(' '),fill,stroke,'stroke-linejoin':'round',...more
  });
  // Dimensioned view scale, plus a quiet datum grid behind the hull.
  const ideal=50/zoom,base=10**Math.floor(Math.log10(ideal));
  const spacing=base*[1,2,5,10].find(n=>base*n>=ideal*.76);
  const step=zoom*spacing;
  for(let x=w/2%step;x<=w;x+=step)line([x,0],[x,h],'#123045',.55);
  for(let y=h/2%step;y<=h;y+=step)line([0,y],[w,y],'#123045',.55);
  const faces=[[0,2,3,1],[4,5,7,6],[0,1,5,4],[2,6,7,3],[0,4,6,2],[1,3,7,5]];
  const fills=['#1b3244','#527488','#2e536c','#1d3d51','#416483','#2e4c65'];
  const buckets=faces.map((ids,i)=>{
    const pts=ids.map(k=>hull[k]);
    return {pts,paint:()=>polygon(pts,fills[i],'#6095b3',{
      'fill-opacity':ui.parts ? .30 : .93,'stroke-width':.85,'stroke-opacity':.9
    })};
  });
  const edge=conflict?red:teal;
  for(const box of clearance.slice(1)){
    const corners=Array.from({length:8},(_,i)=>box.center.map((x,j)=>x+((i>>j)&1?1:-1)*box.half[j]));
    for(const ids of faces){
      const pts=ids.map(k=>corners[k]),stroke=box.marginMm<=1e-9?red:gold;
      buckets.push({pts,paint:()=>polygon(pts,stroke,stroke,{'fill-opacity':.08,'stroke-width':.8})});
    }
  }
  if(panel.lengthM)buckets.push({pts:cells,paint:()=>{
    polygon(cells,'#123b62',edge,{'stroke-width':1.6});
    const cols=12,rows=5;
    for(let i=1;i<cols;i++)line(screen(wing(i/cols,-.5)),screen(wing(i/cols,.5)),'#4380a8',.8);
    for(let j=1;j<rows;j++)line(screen(wing(0,j/rows-.5)),screen(wing(1,j/rows-.5)),'#4380a8',.8);
    for(const k of [.25,.5,.75])line(screen(wing(k,-.5)),screen(wing(k,.5)),'#77badb',1.1);
    line(screen(wing(0,-.5)),screen(wing(0,.5)),gold,2.8);
  }});
  function depth(face){return face.pts.reduce((s,v)=>s+project(v)[2],0)/face.pts.length;}
  for(const item of buckets.sort((a,b)=>depth(a)-depth(b)))item.paint();
  line(screen([c.geometry.widthM/2,0,c.geometry.heightM/2]),screen(panel.hingeM),gold,2);
  const [mx,my]=screen(vehicle.centerM);
  circle([mx,my],7,'#0b2438',{stroke:ink,'stroke-width':1.2});
  line([mx-10,my],[mx+10,my],ink);
  line([mx,my-10],[mx,my+10],ink);
  for(const m of mounts){
    const v=screen(m.center),ray=project(m.ray),target=[v[0]+23*ray[0],v[1]+23*ray[1]];
    const color=m.blocked?red:gold;
    line(v,target,color,1.75);
    circle(target,2.3,color);
    mark(circle(v,4.2,'#0a1727',{stroke:color,'stroke-width':2}),'title',{},m.name+' GNSS · '+(m.blocked?'Panel on axis':'Clear of panel on axis'));
  }
  const mount=o=>o.type==='panel'?wing(.5,0):point(o);
  if(ui.parts)for(const o of c.components){
    const v=screen(mount(o)),active=powerFor(o.id);
    const dot=circle(v,3.8,active===0?'#416078':blue,{stroke:'#0e2536','stroke-width':1,'data-part':o.id,cursor:'pointer'});
    mark(dot,'title',{},[o.id,o.partNumber,o.revision&&'Rev '+o.revision,o.massKg+' kg'].filter(Boolean).join(' · '));
  }
  const picked=selected?screen(mount(selected)):[mx,my];
  const [x,y]=picked;
  const right=x<w*.52;
  const endX=clamp(x+(right?45:-45),50,w-50),endY=clamp(y-30,38,h-35);
  line(picked,[endX,endY],teal,1.2);
  circle(picked,6.5,'none',{stroke:teal,'stroke-width':2});
  const text=(selected?.id??'Center of mass').slice(0,24);
  const half=Math.min(text.length*3.4+8,w/2-4),headingX=clamp(endX+(right?half:-half),half+2,w-half-2);
  mark(surface,'rect',{x:headingX-half,y:endY-10,width:2*half,height:18,fill:'#091e2b',rx:3});
  label(headingX,endY+3,text,teal,{'font-size':11,'text-anchor':'middle'});
  // Screen-space triad and scale, independent of camera foreshortening.
  const basePt=[39,h-39];
  for(const [i,shade] of [red,teal,blue].entries()){
    const d=project([0,1,2].map(k=>+(i===k)));
    line(basePt,[basePt[0]+22*d[0],basePt[1]+22*d[1]],shade,1.6);
    label(basePt[0]+30*d[0],basePt[1]+30*d[1]+3,'XYZ'[i],shade,{'text-anchor':'middle'});
  }
  if(Number.isFinite(sample.sunAngleDeg)&&sample.sunlightPct>0){
    const a=sample.sunAngleDeg*RAD,k=sample.sunProjection??1;
    const sun=project(resolve(axes,[k*Math.sin(a),sample.sunCross??0,k*Math.cos(a)]));
    const end=[basePt[0]+33*sun[0],basePt[1]+33*sun[1]];
    line(basePt,end,gold,1.5,{'stroke-dasharray':'3 3'});
    mark(circle(end,3.5,gold),'title',{},'Direction to Sun');
  }
  if(c.dynamics?.threeAxis){
    const v=project(trackerDirection(c.dynamics)),end=[basePt[0]+29*v[0],basePt[1]+29*v[1]];
    line(basePt,end,'#c6a6ff',1.2,{'stroke-dasharray':'2 3'});
    mark(circle(end,4,'none',{stroke:'#c6a6ff','stroke-width':1.5}),'title',{},'Star tracker boresight');
  }
  const far=w-13;
  line([far-step,h-14],[far,h-14],muted);
  for(const k of [0,step])line([far-k,h-11],[far-k,h-17],muted);
  label(far-step/2,h-20,spacing>=1?+fmt(spacing,2)+' m':+fmt(spacing*100,2)+' cm',ink,{'text-anchor':'middle'});
  label(11,16,ui.local?'LVLH':'BODY',muted,{'letter-spacing':1});
  label(w-11,16,'Hinge '+fmt(panelDeg)+'°  ·  '+(c.dynamics?.threeAxis?
    'R/P/Y '+[roll,pitch,yaw].map(x=>fmt(x,w<440?0:1)).join('/'):'Pitch '+fmt(pitch))+'°',ink,{'text-anchor':'end'});
  svg.replaceChildren(surface);
  const blocked=mounts.filter(m=>m.blocked).length;
  caption.textContent=conflict?'Panel overlaps clearance envelope':blocked?blocked+' GNSS boresight'+(blocked===1?'':'s')+' behind panel':
    mounts.length+' GNSS mount'+(mounts.length===1?'':'s')+' · clear of panel on axis';
  if(Number.isFinite(minMm))caption.textContent+=' · '+fmt(minMm,2)+' mm clearance margin';
  caption.style.color=conflict||blocked?red:gold;
  const v=selected?mount(selected):vehicle.centerM,watts=selected?powerFor(selected.id):null;
  const temp=selected?(sample.nodeK?.[selected.node]??sample['nodeK_'+selected.node]):null;
  readout.textContent=[selected?.id??'Center of mass',selected?.partNumber,selected?.revision&&'Rev '+selected.revision,
    fmt(selected?.massKg??vehicle.massKg,3)+' kg',
    'XYZ ('+v.map(x=>fmt(x,3)).join(', ')+') m',ui.previewDeg==null&&Number.isFinite(watts)?fmt(watts,2)+' W':'',
    ui.previewDeg==null&&Number.isFinite(temp)?fmt(temp,1)+' K':''].filter(Boolean).join(' · ');
}

export function showGeometry(host,vehicleConfig,signalsConfig,sample={},{qualification:q,harnessKg=0}={}){
  const c=structuredClone(vehicleConfig),nav=signalsConfig.navigation;
  const bus=c.components.find(o=>o.type==='bus');
  if(bus)bus.massKg+=harnessKg;
  // Reassembly makes a fresh vehicle object each time the timeline changes.
  const ui=memory.get(nav)??{yaw:iso[0],elev:iso[1],local:true,bus:false,parts:true,focus:''};
  ui.previewDeg=null;
  memory.set(nav,ui);host.replaceChildren();
  const root=make(host,'div','border:1px solid #29475d;border-radius:6px;background:#081724;overflow:hidden;min-width:0');
  const bar=make(root,'div','display:flex;flex-wrap:wrap;align-items:center;gap:5px;padding:7px');
  const controls=[];
  function button(text,title,action,pressed){
    const b=make(bar,'button','font-size:11px;padding:4px 8px;min-height:26px',text);
    b.type='button';b.title=title;
    b.onclick=()=>{action();render();};
    controls.push(()=>{b.setAttribute('aria-pressed',String(pressed()));b.style.color=pressed()?colors.teal:colors.ink;});
  }
  for(const [name,[yaw,elev]] of Object.entries(views))button(name,'Look from '+name,()=>{
    ui.yaw=yaw;ui.elev=elev;
  },()=>ui.yaw===yaw&&ui.elev===elev);
  button('LVLH','Toggle body and local orbital reference',()=>ui.local=!ui.local,()=>ui.local);
  button('Parts','Show component locations',()=>ui.parts=!ui.parts,()=>ui.parts);
  button('Bus detail','Fit the bus instead of the full array',()=>ui.bus=!ui.bus,()=>ui.bus);
  const chooser=make(bar,'select','flex:1;min-width:100px;max-width:200px;font-size:11px');
  chooser.setAttribute('aria-label','Inspect part location');
  chooser.add(new Option('Center of mass',''));
  for(const part of c.components)chooser.add(new Option(part.id,part.id));
  chooser.value=ui.focus;
  chooser.onchange=()=>{ui.focus=chooser.value;render();};
  const svg=mark(root,'svg',{role:'img','aria-label':'Installed spacecraft. Drag or use arrow keys to rotate. Home restores 3D orientation.',
    tabindex:0,style:'display:block;width:100%;height:clamp(245px,32vh,375px);max-width:none;cursor:grab;touch-action:none;user-select:none;background:#071624;font-family:monospace'});
  if(q?.sweep){
    const bar=make(root,'label','display:flex;align-items:center;gap:9px;padding:7px 10px 0;color:'+colors.muted+';font-size:11px');
    make(bar,'span','','Sweep hinge');
    const slider=make(bar,'input','width:30%;max-width:none;min-width:30px;flex:1;accent-color:'+colors.teal);
    slider.type='range';slider.min=Math.min(q.sweep.startDeg,q.sweep.stopDeg);slider.max=Math.max(q.sweep.startDeg,q.sweep.stopDeg);
    slider.step='.25';slider.setAttribute('aria-label','Preview deployment angle');
    const reset=make(bar,'button','padding:3px 6px;min-height:22px;font-size:11px','Restore');
    reset.type='button';
    slider.oninput=()=>{ui.previewDeg=slider.valueAsNumber;reset.disabled=false;render();};
    const restore=()=>{
      ui.previewDeg=null;reset.disabled=true;
      slider.value=sample?.startPanelDeg??sample?.panelDeg??c.panel.initialDeg;
    };
    reset.onclick=()=>{restore();render();};restore();
  }
  const foot=make(root,'div','padding:7px 10px;font-size:11px;line-height:1.6;overflow-wrap:anywhere');
  const readout=make(foot,'div','color:'+colors.teal);
  const caption=make(foot,'span');
  make(foot,'span','color:'+colors.muted,' · Drag to rotate · Select a component');
  function render(){
    for(const update of controls)update();
    try{draw(svg,c,nav,sample??{},ui,caption,readout,q);}
    catch{svg.replaceChildren();readout.textContent='Check the installed hardware and antenna layout to display the spacecraft.';}
  }
  let drag=null;
  svg.onpointerdown=e=>{
    if(e.button!==0)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,yaw:ui.yaw,elev:ui.elev,part:e.target.getAttribute('data-part')};
    svg.setPointerCapture(e.pointerId);svg.style.cursor='grabbing';
  };
  svg.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    ui.yaw=drag.yaw-(e.clientX-drag.x)*.55;ui.elev=drag.elev+(e.clientY-drag.y)*.55;render();
  };
  svg.onpointerup=e=>{
    if(drag?.id===e.pointerId&&drag.part&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5){
      ui.focus=chooser.value=drag.part;render();
    }
    drag=null;svg.style.cursor='grab';
  };
  svg.onlostpointercapture=()=>{drag=null;svg.style.cursor='grab';};
  svg.onkeydown=e=>{
    if(e.key==='Home'){ui.yaw=iso[0];ui.elev=iso[1];}
    else if(e.key==='ArrowLeft')ui.yaw+=8;
    else if(e.key==='ArrowRight')ui.yaw-=8;
    else if(e.key==='ArrowUp')ui.elev+=8;
    else if(e.key==='ArrowDown')ui.elev-=8;
    else return;
    e.preventDefault();e.stopPropagation();render();
  };
  render();
  // No global listeners or observers survive a replaced editor.
  if(typeof ResizeObserver!=='undefined'){
    const measure=new ResizeObserver(()=>{if(svg.isConnected)render();else measure.disconnect();});
    measure.observe(svg);
  }
}
