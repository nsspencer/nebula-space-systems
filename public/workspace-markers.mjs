import {sizeSurface,presentationPlan,presentationFrame,savedMovies,saveMovie,removeMovie,presentationBudget} from './display.mjs';
import {plotCSV} from './figures.mjs';
import {creditLandImage} from './orbit-imagery.mjs';
import {trendReader,trendSchedule,readoutUnits,markerBindings,markerInputs,markerOutput,rampFraction,rampColor,shotTransitions,cameraTurns,pathEventModes,earthMemoryPreference,saveEarthMemory} from './workspace-view.mjs';
import {locationAt,volumeAt} from './geography.mjs';
import {geographicLayer} from './geography-layer.mjs';
import {surfaceVertex,surfaceCoordinates,surfaceMidpoint,measureSurface,surfacePath,surveyText,surveyCSV,rangeCSV} from './surface-geodesy.mjs';
import {compatibleUnits,conversionFactor} from './unit-catalog.mjs';
import {pathQuantities,rampStops,anchors,captureSettings,captureDefaults,panelKinds,panelDefaults,geometryDefaults,geometryKinds,geometryFrames,vectorChoices,pathDefaults,catalogColors,displayFields,displaySettings,formatDisplay,visualDefaults,activeWindow,visibleRecords,markerSettings} from './workspace-view.mjs';
import * as satellite from '/assets/satellite.mjs';
import {labelLayout,fitDocks,fitReadouts,reverseShot,shotSettings,pathEventSnapshot,estimatePathWork,pathStroke,pathDashArray,pathEffects,pathLighting} from './workspace-view.mjs';
import {displaySections,displayLibraryApi,acceptsPresetInput,readoutSources,readoutLookup,readoutTest,readoutDiagnostic,explainCatalogMarker,mapStrokes,mapStyleDefaults} from './workspace-view.mjs';
import {graphicInputEditor,graphicConditionEditor} from './studio-settings.mjs';
import {geometryEffects,effectRange,equipmentParent,supportsGeometryEffect,geometryInView,editVertices,geometrySettings,rotatableGuide,angularDomain,guideRotationEffect,rangeDefaults} from './workspace-view.mjs';
import {liveOrigins,liveFrames,liveVectors,liveDrivers,liveFleets,noradKey,routePalette} from './workspace-view.mjs';
import {membershipChange} from './orbit-catalog.mjs';
import {EARTH_RADIUS_KM} from './orbit-camera.mjs';

const symbolNames={AN:'Ascending node',DN:'Descending node',Ap:'Apoapsis',Pe:'Periapsis',Rise:'Rise',Set:'Set',
  Start:'Path start',End:'Path end',
  'Shadow in':'Start of partial shadow','Shadow out':'Return to full sunlight',
  'Umbra in':'Start of full shadow','Umbra out':'End of full shadow'};
const eventDate=t=>new Date(Math.round(t)).toISOString().replace('T',' ').replace('Z',' UTC');
const eventAngle=x=>(Math.abs(x)<.00005?0:x).toFixed(4)+'°';
const solarPercent=x=>x>0&&x<.001?'<0.001%':x<100&&x>99.999?'>99.999%':x.toFixed(3)+'%';
const eventElement=(parent,tag,text)=>{
  const n=parent.ownerDocument.createElement(tag);
  if(text!=null)n.textContent=text;
  parent.append(n);return n;
};
export function inspectPathEvent(canvas,paths,query,project,seek,comparison=false){
  if(!paths.events.size)return false;
  const snapshot=pathEventSnapshot(paths,query),{groups,time,partial}=snapshot;
  if(!groups.length)return false;
  const doc=canvas.ownerDocument,win=doc.defaultView;
  const pop=eventElement(canvas.parentElement,'section');
  pop.className='of-event-inspector';pop.popover='auto';
  pop.setAttribute('role','dialog');pop.setAttribute('aria-label','Path event details');
  pop.ontoggle=e=>{if(e.newState==='closed')pop.remove();};
  const close=()=>{pop.hidePopover();pop.remove();};
  pop.onkeydown=e=>{
    e.stopPropagation();
    if(e.key==='Escape'){
      e.preventDefault();close();canvas.focus({preventScroll:true});
    }
  };
  const button=(host,text,fn)=>{
    const b=eventElement(host,'button',text);b.type='button';b.onclick=fn;return b;
  };
  const head=eventElement(pop,'header'),title=eventElement(head,'strong');
  button(head,'×',close).setAttribute('aria-label','Close event details');
  const nearby=groups.length>1?eventElement(pop,'select'):null;
  if(nearby){
    nearby.setAttribute('aria-label','Nearby path events');
    for(const {closest:e,count} of groups){
      const iso=new Date(Math.round(e.time)).toISOString();
      const utc=iso.slice(0,10)===new Date(time).toISOString().slice(0,10)?iso.slice(11):iso.replace('T',' ');
      const label=e.major?'Major mark':symbolNames[e.label]??e.label;
      eventElement(nearby,'option',label+' · '+utc+' · '+e.name+(count>1?' ×'+count:''));
    }
    nearby.onchange=()=>{index=nearby.selectedIndex;show();};
  }
  const body=eventElement(pop,'div');
  body.setAttribute('aria-live','polite');
  let index=0;
  const nav=eventElement(pop,'footer');
  const prev=button(nav,'Previous',()=>{index--;show();});
  const next=button(nav,'Next',()=>{index++;show();});
  button(nav,'Save JSON',()=>{
    const a=eventElement(pop,'a'),url=URL.createObjectURL(new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json'}));
    a.download='Nebula-Space-Systems-path-events.json';a.href=url;a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  function show(){
    const group=groups[index],item=group.closest;
    if(nearby)nearby.selectedIndex=index;
    pop.style.setProperty('--event-ink',group.color);
    title.textContent='Path event'+(groups.length>1?'  ·  '+(index+1)+' / '+groups.length:'')+(partial?'  ·  Partial view':'');
    prev.hidden=next.hidden=groups.length===1;prev.disabled=index===0;next.disabled=index===groups.length-1;
    body.replaceChildren();
    eventElement(body,'h3',symbolNames[item.label]??item.label);
    eventElement(body,'p',item.name+'  ·  '+item.frame.toUpperCase());
    const delta=(item.time-time)/1000;
    eventElement(body,'time',eventDate(item.time));
    eventElement(body,'small',(delta>0?'+':'')+delta.toFixed(3)+' s from viewer time');
    const details=eventElement(body,'dl');
    for(const [key,value] of [...('tickIndex' in item?[['Grid index',item.tickIndex+(item.major?' · major':'')]]:[]),
      ['Altitude',item.altitudeKm.toFixed(2)+' km'],
      ...('sunlightPercent' in item?[['Visible Sun',solarPercent(item.sunlightPercent)],
        ['Sun above limb',eventAngle(item.solarClearanceDeg)]]:[]),
      ['Latitude',eventAngle(item.latitude)],['Longitude',eventAngle(item.longitude)],
      ...('rangeKm' in item?[['Azimuth',item.azimuth.toFixed(3)+'°'],['Elevation',item.elevation.toFixed(3)+'°'],
        ['Range',item.rangeKm.toFixed(2)+' km']]:[])]){
      eventElement(details,'dt',key);eventElement(details,'dd',value);
    }
    if(group.count>1)eventElement(body,'small',group.count+' overlapping symbols · Showing nearest in time');
    function jump(label,event){
      const t=event.label==='Rise'?Math.ceil(event.time):event.label==='Set'?Math.floor(event.time):Math.round(event.time);
      const b=button(body,label,()=>{
        try{seek(t);close();}catch(e){status.textContent=e.message;}
      });
      if(project&&(t<project.start||t>project.end)){
        b.disabled=true;b.textContent+=' · Outside scenario';
      }
    }
    jump(comparison?'Pause this window at event':'Pause at event',item);
    for(const [label,event] of [['First',group.first],['Last',group.last]]){
      if(event.time===item.time)continue;
      const caption=label+' · '+eventDate(event.time);
      if(event.member!==item.member||event.label!==item.label)eventElement(body,'small',event.name+' · '+event.label);
      jump(caption,event);
    }
    const status=eventElement(body,'small');status.setAttribute('role','status');
    const bounds=canvas.getBoundingClientRect(),width=pop.offsetWidth,height=pop.offsetHeight;
    const x=bounds.left+query.x,y=bounds.top+query.y;
    pop.style.left=Math.max(8,Math.min(win.innerWidth-width-8,x+width+20>win.innerWidth?x-width-16:x+16))+'px';
    const top=Math.max(8,Math.min(bounds.top+8,win.innerHeight-height-8));
    pop.style.top=Math.max(top,Math.min(win.innerHeight-height-8,y-height/2))+'px';
  }
  // The Earth controls pick on pointerup. Wait until the initiating click
  // has finished the browser's automatic light-dismiss step.
  win.setTimeout(()=>{
    if(!pop.isConnected||canvas.ownerDocument!==doc||!canvas.clientWidth){pop.remove();return;}
    pop.showPopover();show();head.querySelector('button').focus({preventScroll:true});
  },0);
  return true;
}

export function markerSymbol(c,x,y,radius,angle){
  c.beginPath();
  if(angle==null)c.arc(x,y,radius,0,Math.PI*2);
  else{
    c.save();c.translate(x,y);c.rotate(angle*Math.PI/180);
    c.moveTo(0,-radius);c.lineTo(radius,radius);c.lineTo(0,radius/2);c.lineTo(-radius,radius);c.closePath();c.restore();
  }
}
// The compositor and label allocator must agree about where a dock ends
// up when the output crops a viewer or removes map margins.
function printArea(frame,output,scale,map,{fit,panelPlacement='auto',floatingPlacement='auto',panelMargin=2}){
  const cx=frame.width/2;
  const cy=map&&fit==='map'?(Math.max(0,map.top)+Math.min(map.h,map.top+map.width/2))/2:frame.height/2;
  const redock=panelPlacement==='frame'||panelPlacement==='auto'&&(fit==='crop'||!!map&&fit==='map');
  const inset=Math.min(output.width,output.height)*panelMargin/(100*scale);
  const margin=panelPlacement==='frame'?inset:10;
  const refit=floatingPlacement==='frame'||floatingPlacement==='auto'&&redock;
  return {cx,cy,redock,margin,refit,floatMargin:floatingPlacement==='frame'?inset:margin,left:cx-output.width/(2*scale),top:cy-output.height/(2*scale),
    right:cx+output.width/(2*scale),bottom:cy+output.height/(2*scale)};
}
// Keep measurements local to this HUD, including after detaching a pane.
const dockState=new WeakMap();
const floatingState=new WeakMap();
const skyFields={elevation:'Elevation · °',azimuth:'Azimuth · °',range:'Range · km',rangeRate:'Range rate · km/s'};
function measureDocks(state){
  const items=[];
  for(const stack of state.stacks){
    const r=stack.getBoundingClientRect(),k=stack.dockScale??1;
    if(!r.width||!r.height)continue;
    // Undo the last paint transform. Round to layout units to avoid drift.
    items.push({stack,anchor:stack.className,r,width:Math.round(64*r.width/k)/64,height:Math.round(64*r.height/k)/64});
  }
  return items;
}
function controlBoxes(nodes,frame){
  const boxes=[];
  for(const node of nodes??[]){
    const r=node.getBoundingClientRect();
    if(!r.width||!r.height||r.bottom<=frame.top||r.top>=frame.bottom||r.left>=frame.right||r.right<=frame.left)continue;
    boxes.push({x:r.left-frame.left,y:r.top-frame.top,width:r.width,height:r.height});
  }
  return boxes;
}
function placeDocks(root){
  const state=dockState.get(root);
  if(!state||root.hidden||!root.getBoundingClientRect)return;
  const frame=root.getBoundingClientRect(),{width:right,height:bottom}=frame;
  if(!right||!bottom)return;
  const items=measureDocks(state);
  const controls=controlBoxes(state.controls,frame);
  const key=[right,bottom,...items.flatMap(i=>[i.anchor,i.width,i.height]),...controls.flatMap(r=>[r.x,r.y,r.width,r.height])].join('/');
  if(key===state.key)return;
  state.key=key;
  for(const {item:{stack},x,y,scale} of fitDocks(items,{right,bottom},state.gap,state.clearCenter,state.reserve,controls)){
    stack.dockScale=scale;
    stack.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
  }
  return true;
}
function insetBox(bounds,margin){
  const m=Math.min(margin,(bounds.right-bounds.left)*.49,(bounds.bottom-bounds.top)*.49);
  return {left:bounds.left+m,right:bounds.right-m,top:bounds.top+m,bottom:bounds.bottom-m};
}
function printDocks(root,frame,bounds){
  const state=dockState.get(root);
  if(!state||!bounds)return;
  const box=insetBox(bounds,bounds.margin);
  const items=measureDocks(state);
  if(!bounds.redock){
    for(const i of items){
      i.x=i.r.left-frame.left;i.y=i.r.top-frame.top;
      i.width=i.r.width;i.height=i.r.height;
    }
    // The on-screen solution already includes the scaled gap. Preserve
    // it exactly when all four edges are inside the printable area.
    if(items.every(i=>i.x>=box.left&&i.y>=box.top&&i.x+i.width<=box.right&&i.y+i.height<=box.bottom))return;
  }
  const result=new Map();
  for(const p of fitDocks(items,box,state.gap,state.clearCenter,state.reserve)){
    const {stack,r}=p.item;
    const scale=p.width/r.width;
    result.set(stack,{dx:p.x-scale*(r.left-frame.left),dy:p.y-scale*(r.top-frame.top),scale});
  }
  return result;
}
// Work entirely in CSS coordinates relative to the source canvas. Both
// the marker label pass and the final compositor need this same placement.
function printPanels(root,frame,bounds){
  const docks=printDocks(root,frame,bounds),floating=floatingState.get(root);
  if(!bounds?.refit||!floating)return docks;
  const result=docks??new Map(),items=[],occupied=[];
  const box=insetBox(bounds,bounds.floatMargin);
  for(const stack of root.children){
    if(stack.tagName!=='DIV'||stack.hidden)continue;
    const r=stack.getBoundingClientRect();
    if(!r.width||!r.height)continue;
    const x=r.left-frame.left,y=r.top-frame.top;
    const row=floating.rows.get(stack);
    if(!row){
      const {dx,dy,scale=1}=dockShift(stack,frame,bounds,docks);
      occupied.push({x:x*scale+dx,y:y*scale+dy,width:r.width*scale,height:r.height*scale});
      continue;
    }
    const p=row.block.panel;
    const anchor=row.pos&&{x:row.pos.x-frame.left,y:row.pos.y-frame.top};
    if(p.object&&!row.parked&&(!anchor||anchor.x<bounds.left||anchor.x>bounds.right||anchor.y<bounds.top||anchor.y>bounds.bottom)){
      result.set(stack,{hidden:true});result.set(row.line,{hidden:true});continue;
    }
    // A card suppressed on screen can become visible in a different crop.
    // Undo the viewer's temporary shrink before fitting the export.
    const viewerScale=stack.dockScale??1;
    items.push({row,anchor,avoid:p.avoid,priority:row.priority,crowding:p.crowding,minScale:p.minScale,
      width:r.width/viewerScale,height:r.height/viewerScale,sourceX:x,sourceY:y,viewerScale,
      x:(anchor?.x??box.left)+(row.parked?p.parkX:p.x)*(box.right-box.left)/100,
      y:(anchor?.y??box.top)+(row.parked?p.parkY:p.y)*(box.bottom-box.top)/100});
  }
  for(const {item,x,y,scale:size,leader,hidden,z=0} of fitReadouts(items,box,occupied,floating.gap,true)){
    if(hidden){
      result.set(item.row.stack,{hidden:true});result.set(item.row.line,{hidden:true});continue;
    }
    const scale=size/item.viewerScale;
    result.set(item.row.stack,{dx:x-scale*item.sourceX,dy:y-scale*item.sourceY,scale,z});
    // A refit may remove a leader that was needed in the interactive view.
    result.set(item.row.line,leader&&item.row.block.panel.leader&&item.row.line.ink?.opacity?leader:{hidden:true});
  }
  return result;
}
function dockShift(stack,frame,bounds,packed){
  if(packed?.has(stack))return packed.get(stack);
  if(!bounds||stack.classList.contains('of-floating'))return {dx:0,dy:0};
  const r=stack.getBoundingClientRect(),x=r.left-frame.left,y=r.top-frame.top;
  if(bounds.redock){
    // Anchor to the page edge, not the inset of the Studio toolbars.
    const [edge,align]=stack.className.split('-');
    const mx=Math.max(0,Math.min(bounds.margin,(bounds.right-bounds.left-r.width)/2));
    const my=Math.max(0,Math.min(bounds.margin,(bounds.bottom-bounds.top-r.height)/2));
    const left=align==='center'?bounds.cx-r.width/2:align==='right'?bounds.right-mx-r.width:bounds.left+mx;
    const top=edge==='bottom'?bounds.bottom-my-r.height:bounds.top+my;
    return {dx:left-x,dy:top-y};
  }
  return {dx:Math.max(bounds.left+10,Math.min(bounds.right-10-r.width,x))-x,
          dy:Math.max(bounds.top+10,Math.min(bounds.bottom-10-r.height,y))-y};
}
// Fit the compass as one square including cardinal labels. Only docked
// plots participate. Following a projected anchor would create feedback.
export function comparisonChart(canvas,root,w,h,k,job){
  const size=Math.min(w,h);
  const normal={x:w/2,y:h/2,r:size*.39,scale:Math.min(k,size/355)};
  const state=dockState.get(root);
  if(!state?.skyPlots||!state.clearCenter||root.hidden||job?.settings.annotations===false)return normal;
  const cached=state.compass;
  const page=job?[job.output.width,job.output.height,job.settings.fit,job.settings.panelPlacement,job.settings.panelMargin].join('/'):null;
  if(cached&&cached.key===state.key&&cached.w===w&&cached.h===h&&cached.k===k&&cached.page===page)return cached.chart;
  const frame=canvas.getBoundingClientRect();
  const bounds=job&&printArea(frame,job.output,job.factor,null,job.settings);
  const packed=bounds&&printDocks(root,frame,bounds),occupied=[];
  const box={left:Math.max(0,bounds?.left??0),top:Math.max(0,bounds?.top??0),
    right:Math.min(frame.width,bounds?.right??Infinity),bottom:Math.min(frame.height,bounds?.bottom??Infinity)};
  for(const stack of state.stacks){
    const r=stack.getBoundingClientRect();
    if(!r.width||!r.height)continue;
    const {dx,dy,scale=1}=dockShift(stack,frame,bounds,packed);
    occupied.push({x:(r.left-frame.left)*scale+dx,y:(r.top-frame.top)*scale+dy,width:r.width*scale,height:r.height*scale});
  }
  const side=Math.min(box.right-box.left,box.bottom-box.top);
  if(!occupied.length||!(side>0))return normal;
  const centered=size=>({x:(box.left+box.right-size)/2,y:(box.top+box.bottom-size)/2,
    width:size,height:size,crowding:'shrink',minScale:48});
  let [slot]=fitReadouts([centered(side)],box,occupied,state.gap);
  if(slot.hidden)return normal;
  if(slot.scale<1){
    // Scale about the compass center, not the original square's corner.
    const [aligned]=fitReadouts([{...centered(slot.width),crowding:'hide'}],box,occupied,state.gap*slot.scale);
    if(!aligned.hidden)slot=aligned;
  }
  const ratio=slot.width*k;
  const chart={x:(slot.x+slot.width/2)*k,y:(slot.y+slot.height/2)*k,
    r:ratio*.39,scale:Math.min(k,ratio/355)};
  state.compass={key:state.key,w,h,k,page,chart};
  return chart;
}
function readoutLeader(line,area,frame,packed){
  const moved=packed?.get(line);
  if(moved)return moved.hidden?null:moved;
  if(line.hidden)return null;
  const x=area.left-frame.left+parseFloat(line.style.left),y=area.top-frame.top+parseFloat(line.style.top);
  const angle=parseFloat(line.style.transform.slice(7)),length=parseFloat(line.style.width);
  return {from:{x,y},to:{x:x+length*Math.cos(angle),y:y+length*Math.sin(angle)}};
}
// Read all UI obstacles before writing any marker transforms. The canvas,
// the HUD, and a detached comparison may have different viewport origins.
export function captionSpace(surface,overlay,display,studio,job,map,events,eventScale=1,inside){
  const frame=surface.getBoundingClientRect();
  const layout=labelLayout(frame.width,frame.height,display,inside);
  const bounds=job&&printArea(frame,job.output,job.fit?job.fit(map):job.factor,map,job.settings);
  if(bounds){
    layout.reserve(0,0,bounds.left,frame.height);
    layout.reserve(bounds.right,0,frame.width-bounds.right,frame.height);
    layout.reserve(0,0,frame.width,bounds.top);
    layout.reserve(0,bounds.bottom,frame.width,frame.height-bounds.bottom);
  }
  let packed;
  function block(node,dock){
    if(node.hidden||(packed?.has(node)?packed.get(node).hidden:node.crowded))return;
    const r=node.getBoundingClientRect();
    const {dx,dy,scale=1}=dockShift(node,frame,dock&&bounds,packed);
    if(dock)layout.panel((r.left-frame.left)*scale+dx,(r.top-frame.top)*scale+dy,r.width*scale,r.height*scale);
    else layout.reserve(r.left-frame.left+dx,r.top-frame.top+dy,r.width,r.height,4);
  }
  if(display?.avoidLabels!==false){
    if(map){
      const pad=(map.w-map.width)/2;
      layout.reserve(0,0,pad,frame.height,0);
      layout.reserve(frame.width-pad,0,pad,frame.height,0);
      layout.reserve(0,0,frame.width,map.top,0);
      const bottom=map.top+map.width/2;
      layout.reserve(0,bottom,frame.width,frame.height-bottom,0);
    }
    if(events)for(const {x,y,radius:r} of events.values())
      layout.reserve((x-r)/eventScale,(y-r)/eventScale,2*r/eventScale,2*r/eventScale,1);
    if(overlay&&!overlay.hidden&&job?.settings.annotations!==false){
      packed=printPanels(overlay,frame,bounds);
      let area;
      for(const item of overlay.children){
        if(item.tagName==='DIV')block(item,true);
        else if(item.tagName==='I'&&(!item.hidden||packed?.has(item))){
          const line=readoutLeader(item,area??=overlay.getBoundingClientRect(),frame,packed);
          if(line){
            layout.connector(line,Math.max(2,(item.ink?.width??1)/2+1));
            const r=item.ink?.radius;
            if(r)layout.reserve(line.from.x-r,line.from.y-r,2*r,2*r,1);
          }
        }
      }
    }
    if(studio&&!job)for(const item of studio.children){
      if(item.matches('aside,header,footer,#st-plot,.sd-equipment-status,.sd-cam-status,.sd-scenes,#st-tabs'))block(item);
    }
  }
  return layout;
}
// Draw instrument and link labels after assigning marker names. Geometry
// itself remains visible even when all nearby label slots are occupied.
export function paintCaptions(c,captions,layout,k=1,map=null,events){
  if(!captions.length&&!events?.size)return;
  c.save();
  if(map){
    c.beginPath();c.rect((map.w-map.width)/2,map.top,map.width,map.width/2);c.clip();
  }
  c.font=11*k+'px monospace';c.textAlign='left';c.textBaseline='middle';
  c.strokeStyle='#061422';c.lineWidth=3*k;c.lineJoin='round';
  // Keep distance labels clear of the curves first. The separate grid
  // lets dense views fall back without displacing unrelated annotations.
  let curves;
  for(const row of captions)if(row.candidates?.length){
    curves??=labelLayout(c.canvas.width/k,c.canvas.height/k);
    let prev;
    for(const sample of row.candidates){
      const p={x:sample.x/k,y:sample.y/k};
      if(prev&&Math.hypot(p.x-prev.x,p.y-prev.y)<24)curves.connector({from:prev,to:p},2);
      else curves.reserve(p.x-1,p.y-1,2,2,1);
      prev=p;
    }
  }
  function paint({x,y,text,color,opacity,radius,along,preferred,candidates}){
    if(!text)return;
    const w=c.measureText(text).width/k;
    // On an extended curve prefer a second local position to a distant
    // callout. Still connect diagonal slots to the correct distance ring.
    const leaders=radius?'nearby':candidates?'curve':false;
    const endpointX=x,endpointY=y;
    let slot;
    for(let pass=candidates?.length?0:1;pass<=1&&!slot;pass++){
      const obstacles=pass?undefined:curves;
      x=endpointX;y=endpointY;
      slot=layout.place(x/k,y/k,radius?radius/k+1:2,w,15,preferred,leaders,obstacles);
      if(!slot&&candidates)for(let i=candidates.length-1;i>=0&&!slot;i--){
        ({x,y}=candidates[i]);
        slot=layout.place(x/k,y/k,2,w,15,preferred,leaders,obstacles);
      }
    }
    // Camera turns can put the endpoint behind the timeline or inspector.
    // Walk the visible segment toward its origin before dropping the label.
    if(!slot&&along){
      const dx=along.x-x,dy=along.y-y;
      const steps=Math.ceil(Math.hypot(dx,dy)/(12*k));
      for(let i=1;i<steps&&!slot;i++)slot=layout.place((x+dx*i/steps)/k,(y+dy*i/steps)/k,3,w,15,undefined,false);
    }
    if(!slot)return;
    const tx=slot.left*k,ty=(slot.top+7.5)*k;
    c.globalAlpha=opacity;c.fillStyle=color;
    if(slot.leader)paintLabelLeader(c,x,y,slot.leader,k);
    c.strokeText(text,tx,ty);c.fillText(text,tx,ty);
  }
  // A dense time grid must not displace a maneuver or crossing label.
  if(events)for(const mark of events.values())if(mark.closest?.tickIndex===undefined)paint(mark);
  for(const label of captions)paint(label);
  if(events)for(const mark of events.values())if(mark.closest?.major)paint(mark);
  c.restore();
}
export function paintLabelLeader(c,x,y,line,k=1){
  c.save();c.strokeStyle=c.fillStyle;c.globalAlpha*=.8;c.lineWidth=k;
  const a=x+k*line.x,b=y+k*line.y;
  c.beginPath();c.moveTo(a,b);c.lineTo(a+k*line.dx,b+k*line.dy);c.stroke();c.restore();
}
function setCaption(button,text,pt,r,spot){
  let caption=button.firstElementChild;
  if(!caption){
    caption=document.createElement('span');
    button.append(caption);
  }
  if(caption.textContent!==text)caption.textContent=text;
  caption.hidden=!spot;
  if(spot?.leader){
    const line=button.labelLeader=spot.leader;
    button.classList.add('of-callout');
    button.style.setProperty('--callout-length',Math.hypot(line.dx,line.dy)+'px');
    button.style.setProperty('--callout-pose','translate('+(r+line.x)+'px,'+(10+line.y)+'px) rotate('+Math.atan2(line.dy,line.dx)+'rad)');
  }else if(button.labelLeader){
    button.labelLeader=null;button.classList.remove('of-callout');
    button.style.removeProperty('--callout-length');button.style.removeProperty('--callout-pose');
  }
  if(spot)caption.style.transform='translate('+(spot.left-pt.x+r)+'px,'+(spot.top-pt.y+10)+'px)';
}
// Use exactly the rendered batch (including interpolated, filtered and
// focus-only frames) for captions and transparent Studio image exports.
function visitMarkers(styles,flat,world,scene,visit,subset){
  const xyz={x:0,y:0,z:0};
  scene.visitHeads((id,x,y,z)=>{
    const row=styles.get(id);
    if(!row)return;
    let pt;
    if(flat){
      // visitHeads returns kilometres. The shader uses Earth radii, so
      // the WGS84 correction here needs the equatorial radius in km.
      const r2=x*x+y*y;
      let h=z;
      for(let j=0;j<2;j++)h=z+EARTH_RADIUS_KM*.00669438*h/Math.sqrt(r2+.99330562*h*h);
      pt=world.project({latitude:Math.atan2(h,Math.sqrt(r2))*180/Math.PI,longitude:Math.atan2(y,x)*180/Math.PI});
    }else{
      xyz.x=x;xyz.y=y;xyz.z=z;
      pt=scene.projectSatellite(xyz);
    }
    if(pt)visit(row,pt);
  },subset);
}

// Thousands of full text labels cannot be read simultaneously. Keep every
// unbound point pickable in the GPU layer and allocate HTML only to labels
// that fit. Prioritize the selection and keep existing labels across turns.
function denseLabels(layer,styles){
  const pool=[],active=new Map(),candidates=[];
  const large=[],wanted=new Set();
  for(const row of styles.values())if(row.size*row.scale>=16)large.push(row.id);
  let width=0,height=0;
  const size=new ResizeObserver(([e])=>{width=e.contentRect.width;height=e.contentRect.height;});
  size.observe(layer);
  function button(){
    const b=document.createElement('button');
    b.type='button';
    b.onclick=()=>document.dispatchEvent(new CustomEvent('studio-object',{detail:b.dataset.id}));
    b.oncontextmenu=e=>{
      e.preventDefault();
      document.dispatchEvent(new CustomEvent('studio-context',{detail:{id:b.dataset.id,x:e.clientX,y:e.clientY}}));
    };
    b.style.whiteSpace='nowrap';
    layer.append(b);return b;
  }
  let tick=0,nextScan=0;
  function draw(flat,world,scene,focus,dynamic,ride,layout,measure){
    if(!width||!height)return;
    tick++;
    candidates.length=0;
    const selected=Number(focus?.id),now=performance.now(),scan=now>=nextScan;
    if(scan)nextScan=now+150;
    const show=(row,pt)=>{
      const text=(row.id===selected?row.name:row.short)+(row.suffix??'');
      const r=row.size*row.scale/2;
      const spot=layout.place(pt.x,pt.y,r,measure(text),15,row.slot);
      if(!spot)return;
      row.slot=spot.index;
      if(!row.marker){
        row.marker=pool.pop()??button();
        row.marker.dataset.id='sat:'+row.id;
        row.marker.style.setProperty('--ink',row.color);
        row.marker.style.setProperty('--marker-size',row.size*row.scale+'px');
        row.marker.title=row.name;
        row.marker.setAttribute('aria-label',row.name);
        row.marker.hidden=false;
        active.set(row.id,row);
      }
      row.marker.classList.add('caption-only');
      if(row.dynamic){
        row.marker.style.setProperty('--ink',row.color);
        row.marker.style.setProperty('--marker-size',row.size*row.scale+'px');
        row.marker.style.opacity=row.opacity;
      }else row.marker.style.opacity='';
      setCaption(row.marker,text,pt,r,spot);
      row.marker.style.transform='translate('+pt.x+'px,'+pt.y+'px)';
      row.tick=tick;
    };
    const retained=[];
    let priority;
    // Reserve every head when assigning fresh labels. Between scans,
    // project only large symbols and retained or selected labels.
    if(!scan){
      wanted.clear();
      for(const id of large)wanted.add(id);
      for(const id of active.keys())if(styles.has(id))wanted.add(id);
      if(styles.has(selected))wanted.add(selected);
    }
    if(!ride&&styles.size)visitMarkers(styles,flat,world,scene,(row,pt)=>{
        const d=row.size*row.scale;
        layout.reserve(pt.x-d/2,pt.y-d/2,d,d,0);
        if(!row.label)return;
        if(row.id===selected)priority={row,pt};
        else if(row.marker)retained.push({row,pt});
        else if(scan)candidates.push({row,pt});
      },scan?undefined:wanted);
    if(priority)show(priority.row,priority.pt);
    const picked=dynamic.find(row=>row.id===selected);
    if(picked?.pt&&picked.label)show(picked,picked.pt);
    for(const row of dynamic){
      if(!row.pt||!row.label||row===picked)continue;
      if(row.marker)show(row,row.pt);
      else if(scan)candidates.push({row,pt:row.pt});
    }
    for(const {row,pt} of retained)show(row,pt);
    for(const [id,row] of active){
      if(row.tick===tick)continue;
      active.delete(id);row.marker.hidden=true;pool.push(row.marker);row.marker=null;
    }
    // Synthetic fleets commonly arrive in shell/plane order. A stable hash
    // gives each shell a chance to be labelled without random flicker.
    candidates.sort((a,b)=>a.row.priority-b.row.priority);
    for(const {row,pt} of candidates)show(row,pt);
  }
  return {draw,dispose:()=>size.disconnect()};
}

// Reuse the renderer's camera, including its current free-orbit roll. No
// second scene or second timebase is needed for selectable object annotations.
export function workspaceMarkers(host,overlay) {
  const layer=document.createElement('div');
  layer.className='workspace-markers';
  host.append(layer);
  let rows=[],features,dense,dynamic=[],heads,headContext,hasTrails=false;
  let display,metrics,styles,staticCaptions;
  function measure(text){
    if(!metrics){
      metrics=document.createElement('canvas').getContext('2d');
      metrics.font='11px Plex, monospace';
    }
    // Most fleet captions use a monospaced ASCII alphabet. Measure a
    // single glyph per frame, without caching time-varying suffixes.
    if(/^[ -~]+$/.test(text))return Math.ceil(text.length*(advance??=metrics.measureText('0').width));
    return Math.ceil(metrics.measureText(text).width);
  }
  let advance;
  function hitAt(x,y,tolerance){
    if(layer.hidden||heads?.hidden)return;
    let best=Infinity,hit;
    for(const row of dynamic){
      if(!row.pt)continue;
      const d=Math.hypot(row.pt.x-x,row.pt.y-y);
      if(d<best&&d<=Math.max(tolerance,row.size*row.scale/2)){best=d;hit=row;}
    }
    return hit?.key;
  }
  function pick(x,y,tolerance){
    const key=hitAt(x,y,tolerance);
    if(!key)return false;
    document.dispatchEvent(new CustomEvent('studio-object',{detail:key}));
    return true;
  }
  function paintFleet(time,flat,world,scene,appearance,markerPose,ratio,ride,trails){
    if(!heads)return;
    const w=layer.clientWidth,h=layer.clientHeight;
    heads.hidden=!w||!h||!markerPose;
    if(heads.hidden)return;
    const width=Math.round(w*ratio),height=Math.round(h*ratio),c=headContext;
    sizeSurface(heads,width,height);
    c.setTransform(ratio,0,0,ratio,0,0);c.clearRect(0,0,w,h);
    c.lineWidth=1;c.strokeStyle='#ffffffaa';
    for(const row of dynamic){
      row.pt=null;
      if(ride&&String(row.id)===String(ride))continue;
      const pose=markerPose(row.key,time);
      if(!pose)continue;
      const pt=flat?world.project(pose):scene.projectSatellite(pose.fixed);
      if(!pt||pt.x<0||pt.y<0||pt.x>w||pt.y>h)continue;
      const style=appearance?.(row.key,row.base,time)??row.base;
      if(!style.visible||style.opacity===0)continue;
      row.color=style.color;row.size=style.size;row.opacity=style.opacity??1;row.pt=pt;
      row.suffix=style.suffix??'';
      row.angle=style.angle;
      trails?.draw(c,pose,pt,style,time,row.key,markerPose);
    }
    // Draw all heads over the trails, including at crossings.
    for(const row of dynamic){
      if(!row.pt)continue;
      c.globalAlpha=row.opacity;c.fillStyle=row.color;
      const radius=row.size*row.scale/2;
      markerSymbol(c,row.pt.x,row.pt.y,radius,row.angle);
      c.fill();c.stroke();
    }
    c.globalAlpha=1;
  }
  function load(project) {
    dense?.dispose();dense=null;
    if(heads)heads.width=heads.height=1;
    rows=[];dynamic=[];hasTrails=false;heads=headContext=null;layer.replaceChildren();features=null;
    styles=new Map();staticCaptions=false;
    const layers=activeWindow(project)?.layers;
    display=activeWindow(project)?.display;
    const markerScale=display?.markerScale??1;
    if(!layers)return;
    const records=visibleRecords(project);
    const pooled=records.length>192;
    function add(id,name,point,record) {
      const style=markerSettings(project,id,activeWindow(project),'window',record??null);
      if(style?.visible===false)return;
      const label=layers.labels&&style?.label!==false;
      const binding=markerBindings(project,activeWindow(project),id).length>0;
      if(record&&binding)hasTrails=true;
      if(pooled&&record&&binding){
        const key=Number(record[0]),short=name.length>32?name.slice(0,14)+'…'+name.slice(-15):name;
        dynamic.push({key:id,base:style,scale:markerScale,id:key,label,name,short,priority:Math.imul(key,2654435761),dynamic:true});
        return;
      }
      if(record&&!binding){
        const short=name.length>32?name.slice(0,14)+'…'+name.slice(-15):name;
        const key=Number(record[0]);
        styles.set(key,{...style,scale:markerScale,id:key,label,name,short,priority:Math.imul(key,2654435761)});
        if(pooled||!label)return;
        staticCaptions=true;
      }
      const marker=document.createElement('button');
      const head=record&&!binding?styles.get(Number(record[0])):null;
      if(head)marker.classList.add('caption-only');
      marker.hidden=true;
      marker.textContent='';
      marker.dataset.id=id;
      marker.type='button';marker.title=name;
      marker.setAttribute('aria-label',name);
      marker.style.setProperty('--ink',style?.color??record?.[16]?.color??(record?'#82e1fc':'#ffcb8d'));
      marker.style.setProperty('--marker-size',style.size*markerScale+'px');
      marker.onclick=()=>document.dispatchEvent(new CustomEvent('studio-object',{detail:id}));
      marker.oncontextmenu=e=>{
        e.preventDefault();
        document.dispatchEvent(new CustomEvent('studio-context',{detail:{id,x:e.clientX,y:e.clientY}}));
      };
      layer.append(marker);
      rows.push({marker,point,style,id,name,label,binding,markerScale,head});
    }
    if(layers.locations)for(const point of project.targets)add('point:'+point.id,point.label,point);
    for(const row of records)add('sat:'+row[0],row[1],null,row);
    if(dynamic.length){
      heads=document.createElement('canvas');heads.className='of-fleet';
      heads.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
      headContext=heads.getContext('2d');layer.prepend(heads);
    }
    if(pooled&&layers.labels)dense=denseLabels(layer,styles);
    features=geographicLayer(layer,rows,satellite);
    return styles;
  }
  function paint(time,globe,flat,world,scene,appearance,focus,markerPose,ratio=1,ride=null,trails,pathContext,job,events) {
    if(!rows.length&&!dense&&!heads)return;
    layer.hidden=!globe&&!ride;
    if(layer.hidden)return;
    paintFleet(time,flat,world,scene,appearance,markerPose,ratio,ride,trails);
    const captions=dense||events?.size||rows.some(row=>row.label);
    const layout=captions?captionSpace(layer,overlay?.root,display,document.getElementById('studio'),job,flat?world.pathMap:null,events):null;
    advance=undefined;
    const pending=[];
    if(layout)for(const row of dynamic)if(row.pt){
      const r=row.size*row.scale/2;
      layout.reserve(row.pt.x-r,row.pt.y-r,r*2,r*2,0);
    }
    // Project on every camera frame. The footprint and its selected marker
    // must use the very same state, even during accelerated playback or seeks.
    const selected=focus && 'sat:'+focus.id;
    if(!ride&&!dense&&styles.size&&(staticCaptions||layout)){
      for(const head of styles.values())head.pt=null;
      visitMarkers(styles,flat,world,scene,(row,pt)=>{
        row.pt=pt;
        const d=row.size*row.scale;
        if(!row.label)layout?.reserve(pt.x-d/2,pt.y-d/2,d,d,0);
      });
    }
    for(const row of rows) {
      if(ride&&(!row.binding||row.id==='sat:'+ride)){row.marker.hidden=true;row.suppressed=true;continue;}
      row.suppressed=false;
      const style=appearance&&row.binding?appearance(row.id,row.style,time):row.style;
      if(appearance&&row.binding){
        row.suppressed=!style.visible||style.opacity===0;
        if(row.suppressed){row.marker.hidden=true;continue;}
        row.marker.style.opacity=style.opacity??1;
        row.marker.classList.toggle('directional',style.angle!=null);
        if(style.angle!=null)row.marker.style.setProperty('--heading',style.angle+'deg');
        row.marker.style.setProperty('--ink',style.color);
        row.marker.style.setProperty('--marker-size',style.size*row.markerScale+'px');
      }
      const pose=row.binding&&row.id.startsWith('sat:')?markerPose?.(row.id,time):null;
      if(!row.head&&row.id===selected) {
        row.xyz=focus.position;
        row.point=focus;
      } else if(row.binding&&row.id.startsWith('sat:')){
        row.xyz=pose?.fixed;row.point=pose;
      }
      const point=row.point&&locationAt(row.point,time);
      const inactive=row.point?.geometry?.kind==='volume'&&!volumeAt(row.point.geometry,time);
      if(point&&row.point.geometry?.kind==='route'){
        row.xyz=satellite.geodeticToEcf({latitude:point.latitude*Math.PI/180,longitude:point.longitude*Math.PI/180,height:point.heightKm});
      }
      const pt=row.head?row.head.pt:(!point||inactive)?null:flat?world.project(point):row.xyz?scene.projectSatellite(row.xyz):scene.projectEarth(point);
      row.marker.hidden=!pt;
      if(pt&&pose&&pathContext)trails?.draw(pathContext,pose,pt,style,time,row.id,markerPose);
      if(pt){
        row.marker.style.transform='translate('+pt.x+'px,'+pt.y+'px)';
        if(layout){
          const r=style.size*row.markerScale/2;
          layout.reserve(pt.x-r,pt.y-r,2*r,2*r,0);
          if(row.label){
            const entry={row,pt,r,text:row.name+(style.suffix??'')};
            if(row.id===selected)pending.unshift(entry);else pending.push(entry);
          }
        }
      }
    }
    for(const {row,pt,r,text} of pending){
      const spot=layout.place(pt.x,pt.y,r,measure(text),15,row.slot);
      row.slot=spot?.index;
      setCaption(row.marker,text,pt,r,spot);
    }
    dense?.draw(flat,world,scene,focus,dynamic,ride,layout,measure);
    features?.(time,flat,world,scene);
    return layout;
  }
  function transparent(c,flat,world,scene){
    if(!styles?.size)return;
    c.save();
    visitMarkers(styles,flat,world,scene,(row,pt)=>{
      const r=row.size*row.scale/2;
      c.fillStyle=row.color;
      markerSymbol(c,pt.x,pt.y,r);c.fill();
      const rim=Math.min(.85,r*.28);
      c.strokeStyle='#ffffffb0';c.lineWidth=rim;
      markerSymbol(c,pt.x,pt.y,r-rim/2);c.stroke();
    });
    c.restore();
  }
  return {load,paint,pick,hitAt,transparent,get pooled(){return !!dynamic.length;},get hasTrails(){return hasTrails;}};
}

// Build the library only when opened. The editor owns a draft while Studio
// decides when to commit. Live applies to the current projection immediately.
function presetEditor({panel,options,field,make,action,read,load,notify}){
  const lib=displayLibraryApi,graph=options.graph;
  const projection=()=>options.projection?.()??(options.sky?'sky':'globe');
  const label=options.change?'Apply to view':'Load into draft';
  const list=field(panel,'Source','displayPreset','select');
  const fileKey=' '; // Library names are trimmed and nonempty.
  const file=make(panel,'input');file.type='file';file.accept='.json,application/json';file.hidden=true;
  const source=make(panel,'div',null,'of-preset-row');
  action(source,'Open JSON',()=>file.click());
  const remove=action(source,'Delete saved',async()=>{
    const key=list.value;if(!key||key===fileKey||!panel.ownerDocument.defaultView.confirm('Delete “'+key+'” from this browser?'))return;
    try{await lib.remove(key);await refresh('');render(null);say('Removed '+key+'.');}
    catch(e){fail(e);}
  });
  const name=field(panel,'Name','displayPresetName','text','',{placeholder:'New preset'});
  const summary=make(panel,'small');
  const parts=make(panel,'div',null,'of-preset-parts');
  const refs=make(panel,'div',null,'of-preset-refs');
  const append=field(panel,'Append paths, geometry and panels','displayPresetAppend','checkbox',false);
  const actions=make(panel,'div',null,'of-preset-row');
  const apply=action(actions,label,()=>use(false)),undo=action(actions,'Undo load',()=>use(true));
  undo.hidden=true;
  const keep=make(panel,'div',null,'of-preset-row');
  action(keep,'Save preset',()=>save(false));
  action(keep,'Export JSON',()=>save(true));
  const status=make(panel,'small');status.setAttribute('role','status');
  make(panel,'small','Stored in this browser. A file can include object names, text and local images. Review it before sharing.');
  let selected=null,previous,serial=0,openedFile,shownView,refreshId=0;
  const choices=new Map(),replacements=new Map();
  function say(text,error=false){status.textContent=text;status.classList.toggle('of-warning',error);}
  function fail(error){say(error.message||String(error),true);}
  function snapshot(){return {display:read(),layers:options.layers?.()??{}};}
  function selectedParts(){return [...choices].filter(([,n])=>n.checked).map(([id])=>id);}
  async function refresh(key){
    const id=++refreshId;
    const names=await lib.list();
    if(id!==refreshId)return;
    list.replaceChildren(new Option('Current controls',''),...names.map(n=>new Option(n,n)));
    if(openedFile)list.add(new Option('File · '+openedFile.name,fileKey));
    if(openedFile&&key===fileKey)list.value=fileKey;
    else list.value=names.includes(key)?key:'';
  }
  function updateInputs(){
    const values=new Map([...replacements].map(([id,control])=>[id,control()]));
    refs.replaceChildren();replacements.clear();
    const sections=selectedParts();
    apply.disabled=!sections.length;
    if(!selected||!sections.length)return;
    const pending=lib.inputs(selected,sections);
    const localPins=new Set();
    if(!graph&&pending.length&&(options.live||options.liveGeometry)){
      const display=read();
      for(const group of display.fleets??[])localPins.add('fleet:'+group.name);
      for(const path of display.paths??[])if(noradKey(path.target))localPins.add(path.target);
      for(const b of display.blocks??[])for(const id of [b.subject,b.panel?.object,...(b.panel?.series??[]).map(s=>s.subject)])if(noradKey(id))localPins.add(id);
      for(const guide of display.geometry??[]){
        if(noradKey(guide.origin))localPins.add(guide.origin);
        if(noradKey(guide.source))localPins.add(guide.source);
      }
    }
    if(pending.length)make(refs,'small','Check the object and data sources before loading.');
    for(const row of pending){
      const current=values.get(row.id)??row.id;
      const compatible=(id,node)=>acceptsPresetInput(row.roles,id,node,!!options.sky,
        (options.live||options.liveGeometry)&&(!Object.hasOwn(liveDrivers,id)||!row.pathInput));
      const items=graph?.items,objects=graph?.objects;
      const lookup=id=>objects?.get(id)??items?.get(id);
      const title=row.id==='@selected'?'Follow selection':row.name;
      const tag=make(refs,'label',title),key='preset-source-'+row.id;
      tag.title=row.id+' · '+row.roles.join(', ');
      const candidates=function*(){
        if(compatible('@selected'))yield ['@selected','Follow selection'];
        if(!graph){
          const pinned=new Set([row.id,...localPins,...(selected?.fleets??[]).map(g=>'fleet:'+g.name)]);
          const record=options.selection?.();
          if(record)pinned.add('norad:'+record[0]);
          for(const id of pinned)if((noradKey(id)||id.startsWith('fleet:'))&&compatible(id))
            yield [id,id.startsWith('fleet:')?'Group · '+id.slice(6):'NORAD '+id.slice(6)];
        }
        if(!graph)for(const [id,title] of Object.entries(liveOrigins))if(id!=='@selected'&&compatible(id))yield [id,title];
        if(!graph)for(const [id,driver] of Object.entries(liveDrivers))if(compatible(id))yield [id,driver.label];
        if(graph)for(const [id,n] of items)if(compatible(id,lookup(id)))yield [id,n.name??id];
      };
      // Keep large catalogs out of the DOM. Exact object IDs always work.
      if(items?.size>150){
        const input=make(tag,'input');input.type='search';input.name=key;input.placeholder='Name or ID';
        const matches=make(refs,'select');matches.setAttribute('aria-label','Matches for '+title);
        function search(){
          const term=input.value.trim().toLowerCase();
          matches.replaceChildren(new Option('Choose a match',''));
          for(const [id,text] of candidates()){
            if(!(text+' '+id).toLowerCase().includes(term))continue;
            matches.add(new Option(text+' · '+id,id));
            if(matches.length>30)break;
          }
          matches.hidden=matches.length===1;
        }
        input.value=compatible(current,lookup(current))?current:'';
        input.oninput=search;input.onfocus=search;matches.hidden=true;
        matches.onchange=()=>{if(matches.value){input.value=matches.value;matches.hidden=true;}};
        replacements.set(row.id,()=>input.value.trim());
      }else{
        const entry=make(tag,'select');entry.name=key;entry.add(new Option('Choose replacement',''));
        for(const [id,text] of candidates())entry.add(new Option(text,id));
        entry.value=current;
        replacements.set(row.id,()=>entry.value);
      }
    }
  }
  function render(preset){
    selected=preset;
    name.value=preset?.name??'';
    remove.hidden=!list.value||list.value===fileKey||!preset;
    append.parentElement.hidden=apply.hidden=!preset;
    append.checked=false;
    const view=projection(),ride=view==='ride',sky=view==='sky';
    shownView=view;
    const supported={motion:true,orbit:!ride,paths:!ride&&(!sky||!!graph||options.liveGeometry),cartography:view==='map',
      annotations:true,geometry:!!graph||options.live||options.liveGeometry,catalog:!!options.live,layers:!!options.layers};
    parts.replaceChildren();choices.clear();replacements.clear();
    const skipped=[];
    for(const key of preset?.sections??Object.keys(displaySections)){
      if(!supported[key]){if(preset)skipped.push(displaySections[key]);continue;}
      const count={annotations:'blockText',geometry:'geo-kind',paths:'path-target'}[key];
      const size=preset?({annotations:preset.display.blocks,paths:preset.display.paths,geometry:preset.display.geometry})[key]?.length:
        count?panel.parentNode.querySelectorAll('[name="'+count+'"]').length:undefined;
      const box=field(parts,displaySections[key]+(size!=null?' ('+size+')':''),'preset-'+key,'checkbox',!!preset||size!==0);
      choices.set(key,box);box.onchange=updateInputs;
    }
    summary.textContent=(preset?'Load checked sections. To save edits or replacements, load them first and choose Current controls.':'Choose sections to save or export.')+
      (skipped.length?' Unavailable here · '+skipped.join(', '):'');
    updateInputs();say('');
  }
  async function use(revert){
    try{
      const view=projection(),before=snapshot();
      let next;
      if(revert){
        if(!previous||previous.view!==view)throw Error('Return to the original projection to undo this load.');
        next=previous.state;
      }else{
        const remap=Object.fromEntries([...replacements].map(([key,value])=>[key,value()]));
        const context={projection:view,live:options.live,liveGeometry:options.liveGeometry,graph,layerKeys:Object.keys(before.layers)};
        next=lib.apply(selected,before,{sections:selectedParts(),append:append.checked,remap},context);
        if(graph){
          const {validateViewGraphics}=await import('./lab-engine.mjs');
          validateViewGraphics({name:'Display preset',display:next.display,camera:{view}},graph);
        }
      }
      if(!panel.isConnected||projection()!==view)return;
      load(next.display,view==='ride');
      if(options.change)options.change(next.display);
      options.setLayers?.(next.layers);
      if(!options.change)notify();
      previous=revert?null:{view,state:before};undo.hidden=!previous;
      say(revert?'Restored the previous settings.':options.change?'Applied to this view.':'Draft updated. Apply the window settings to keep these changes.');
    }catch(e){fail(e);}
  }
  async function save(download){
    try{
      const sections=selectedParts();
      const p=selected?lib.parse({...selected,name:name.value,sections,display:lib.create(name.value,selected,sections).display}):
        lib.create(name.value,snapshot(),sections,graph);
      if(download){
        const url=URL.createObjectURL(new Blob([JSON.stringify(p,null,2)],{type:'application/json'}));
        const link=make(panel,'a');link.href=url;link.download=p.name.replace(/[^a-zA-Z0-9_. -]/g,'-')+'.display.json';
        link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
        say('Exported '+p.name+'.');return;
      }
      await lib.save(p);openedFile=null;await refresh(p.name);render(p);say('Saved '+p.name+' in this browser.');
    }catch(e){fail(e);}
  }
  list.onchange=async()=>{
    ++refreshId;
    const token=++serial,key=list.value;
    try{const p=key===fileKey?openedFile:key?await lib.get(key):null;if(token===serial)render(p);}
    catch(e){if(token===serial){list.value='';render(null);fail(e);}}
  };
  file.onchange=async()=>{
    const token=++serial,entry=file.files?.[0];if(!entry)return;
    try{
      const p=lib.parse(await entry.text());
      if(token!==serial)return;
      if(openedFile)list.options[list.options.length-1].remove();
      openedFile=p;list.add(new Option('File · '+p.name,fileKey,false,true));
      render(p);say('Opened '+p.name+'. Load the sections or save a local copy.');
    }catch(e){fail(e);}finally{file.value='';}
  };
  panel.oninput=e=>e.stopPropagation();
  panel.onchange=e=>e.stopPropagation();
  panel.onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT')e.preventDefault();};
  panel.ontoggle=async()=>{
    if(!panel.open)return;
    const key=list.value;
    try{await refresh(key);if(!list.value){const title=selected?'':name.value;render(null);name.value=title;}}
    catch(e){if(!selected)render(null);fail(e);}
  };
  render(null);
  refresh('').catch(fail);
  return ()=>{
    if(shownView===projection())return;
    previous=null;undo.hidden=true;
    render(selected);
  };
}

// Search on demand. Read only label text and selected choices, never all
// options in each spacecraft / data provider list.
function settingFinder(root,make){
  const area=make(root,'div',null,'of-finder'),input=make(area,'input'),hits=make(area,'div');
  input.type='search';input.placeholder='Find a graphics setting…';input.autocomplete='off';
  input.setAttribute('aria-label','Find a graphics setting');
  hits.setAttribute('aria-live','polite');
  const clear=()=>{input.value='';hits.replaceChildren();};
  function reveal(control){
    clear();
    if(!root.contains(control))return;
    for(let n=control;n!==root;n=n.parentElement)if(n.tagName==='DETAILS')n.open=true;
    control.focus({preventScroll:true});
    control.scrollIntoView({block:'center',inline:'nearest'});
  }
  function search(){
    hits.replaceChildren();
    const words=input.value.trim().toLowerCase().split(/\s+/);
    if(!words[0])return;
    const found=[],blocks=new Map();
    for(const n of root.querySelectorAll('details > summary,label > input,label > textarea,label > select,details button')){
      if(n.disabled||n.closest('[hidden]')||n.type==='hidden'||n.closest('.of-presets')&&n.tagName!=='SUMMARY')continue;
      const heading=n.tagName==='SUMMARY';
      const label=n.closest('label')?.firstChild?.textContent??(heading||n.tagName==='BUTTON'?n.textContent:'');
      if(!label)continue;
      const sections=[];
      for(let p=n.parentElement;p!==root;p=p.parentElement){
        if(p.tagName==='DETAILS'&&(!heading||p!==n.parentElement))sections.unshift(p.firstElementChild.textContent);
        if(p.classList.contains('of-block')){
          if(!blocks.has(p)){
            const target=p.querySelector('select:is([name=path-target],[name=geo-origin],[name=panel-object])');
            const detail=target?.selectedOptions[0]?.text??p.querySelector('[name=blockText]')?.value.slice(0,36);
            const index=Array.prototype.indexOf.call(p.parentNode.children,p);
            blocks.set(p,detail?'#'+(index+1)+' '+detail:'');
          }
          if(blocks.get(p))sections.unshift(blocks.get(p));
        }
      }
      const title=sections.join(' / '),key=[label,n.name,n.selectedOptions?.[0]?.text].join(' ').toLowerCase();
      if(!words.every(w=>(key+' '+title.toLowerCase()).includes(w)))continue;
      found.push({n,title,label,score:words.filter(w=>key.includes(w)).length});
    }
    found.sort((a,b)=>b.score-a.score);
    if(!found.length)make(hits,'small','No matching controls in this view. Add a path, panel or geometry to search its settings.');
    let start=0;
    function more(){
      for(const {n,title,label} of found.slice(start,start+12)){
        const result=make(hits,'button');result.type='button';
        if(title)make(result,'small',title);
        make(result,'span',label);
        result.onclick=()=>reveal(n);
      }
      start+=12;
      if(start<found.length){
        const next=make(hits,'button','More results ('+(found.length-start)+')');next.type='button';
        next.onclick=()=>{const last=next.previousElementSibling;next.remove();more();last.nextElementSibling.focus();};
      }
    }
    more();
  }
  area.oninput=e=>{e.stopPropagation();search();};
  area.onchange=e=>e.stopPropagation();
  area.onkeydown=e=>{
    if(e.key==='Escape'&&input.value){e.preventDefault();e.stopPropagation();clear();input.focus();}
    if(e.target!==input)return;
    if(e.key==='Enter'||e.key==='ArrowDown'){
      e.preventDefault();e.stopPropagation();
      const first=hits.querySelector('button');
      if(e.key==='Enter')first?.click();else first?.focus();
    }
  };
  return clear;
}

// Shared by the live Layers popover and Studio's persistent window properties.
// The editor owns only its form fields. Saving and draft recovery belong to the host.
async function editInScene(button,source,shape,accept){
  const {vertexSurface}=await import('./orbit-objects.mjs');
  const initial=source();
  if(!initial?.canvas?.clientWidth)throw Error('Wait for a visible scene before editing.');
  const guide=rotatableGuide(shape.kind),cone=shape.kind==='cone',driven=shape.effects?.some(e=>e.effect==='length');
  const first=vertexSurface(initial,shape);
  if(!guide&&!shape.vertices.length)shape={...shape,vertices:first.seed()};
  if(shape.vertices.some(v=>v.length!==3||!v.every(Number.isFinite)))
    throw Error('Enter three numbers per line, or clear the field to start a new outline.');
  shape=geometrySettings(shape);
  const canvas=initial.canvas,doc=canvas.ownerDocument,win=doc.defaultView;
  const panel=button.closest('[popover],dialog,.sd-pane');
  const pop=panel?.matches(':popover-open');
  const scroll=panel?.scrollTop;
  const add=(host,tag,text)=>{
    const node=doc.createElement(tag);host.append(node);
    if(text)node.textContent=text;
    return node;
  };
  const dialog=add(doc.body,'dialog');
  dialog.className='of-vertices';dialog.setAttribute('aria-label',guide?'Edit guide in scene':'Edit outline in scene');
  const surface=add(dialog,'canvas'),c=surface.getContext('2d');
  surface.tabIndex=0;surface.setAttribute('aria-label','Vertex handles. Drag a point or use arrows to move the selected point.');
  const bar=add(dialog,'div'),title=add(bar,'div'),heading=add(title,'strong'),mode=add(title,'span');
  const tools=add(bar,'div'),fields=add(bar,'div'),footer=add(bar,'div');
  const status=add(footer,'span');status.setAttribute('role','status');
  let id=0,drag,frame,projection,scene,handles=[],guideHandles=[],dirty=true,last,closed=false;
  const history=[],future=[];
  function command(parent,text,fn,label){
    const n=add(parent,'button',text);n.type='button';n.onclick=fn;
    if(label){n.title=label;n.setAttribute('aria-label',label);}
    return n;
  }
  const solo=command(title,'Solo draft',()=>{
    solo.setAttribute('aria-pressed',canvas.classList.toggle('of-edit-solo'));
    initial.refresh?.();
  },'Solo draft');
  solo.title='Temporarily hide the saved guide strokes in this view.';
  solo.setAttribute('aria-pressed','true');
  let manualDock=false;
  command(title,'⇅',()=>{manualDock=true;bar.classList.toggle('above');},'Move toolbar to opposite edge');
  const count=()=>guide?guideHandles.length:shape.vertices.length;
  const prev=command(tools,'‹',()=>select(id-1),guide?'Previous handle':'Previous vertex');
  const nextHandle=command(tools,'›',()=>select(id+1),guide?'Next handle':'Next vertex');
  if(!guide)command(tools,'+ Insert',()=>{
    const list=shape.vertices,p=list[id],q=list[id+1]??(shape.closed?list[0]:null);
    const point=q&&shape.geodesic?surfaceMidpoint(p,q):p.map((x,i)=>q?(x+q[i])/2:x+(x-list[id-1][i])/2);
    apply({op:'insert',index:id+1,point},id+1);
  },'Insert vertex after selection');
  const remove=!guide&&command(tools,'Delete',()=>apply({op:'remove',index:id},Math.min(id,shape.vertices.length-2)),'Delete vertex');
  const locked=()=>lock.getAttribute('aria-pressed')==='true';
  const lock=guide&&command(tools,'',()=>{
    lock.setAttribute('aria-pressed',!locked());
    if(shape.kind==='plane'&&locked())id=0;
    sync();
  },'Keep length while aiming');
  if(guide){
    lock.setAttribute('aria-pressed',!!driven);
    command(tools,'Reset aim',()=>{
      const {rotation,secondaryRotation,...base}=shape;
      apply(base);
    });
  }
  const undo=command(tools,'Undo',()=>restore(history,future)),redo=command(tools,'Redo',()=>restore(future,history));
  const inputs=guide?['km',...(cone?['degrees']:[])].map(key=>{
    const label=key==='degrees'?'Half-angle · °':shape.kind==='plane'?'Radius · km':'Length · km';
    const n=add(add(fields,'label',label),'input');
    n.setAttribute('aria-label',label);
    n.type='number';n.step='any';n.required=true;n.min=.001;
    if(key==='degrees')n.max=179.999;
    n.onchange=()=>n.validity.valid?apply({...shape,[key]:n.valueAsNumber}):sync();
    return n;
  }):(shape.geodesic?['Latitude','Longitude','Snap']:['X','Y','Z','Snap']).map((key,j)=>{
    const n=add(add(fields,'label',key),'input');
    n.type='number';n.step='any';n.setAttribute('aria-label',key+(shape.geodesic?' in degrees':' in km'));
    if(key==='Snap'){n.min=0;n.placeholder='Off';n.title=shape.geodesic?'Latitude and longitude grid in degrees.':'Grid spacing in local km for dragging and arrow keys. Leave blank to turn off.';}
    else{
      n.required=true;
      if(shape.geodesic){n.max=j?180:90;n.min=-n.max;}
      n.onchange=()=>{
        if(!n.validity.valid){sync();status.textContent='Enter a valid coordinate.';return;}
        const p=shape.geodesic?surfaceCoordinates(shape.vertices[id]):shape.vertices[id].slice();p[j]=n.valueAsNumber;
        apply({op:'set',index:id,point:shape.geodesic?surfaceVertex(...p):p});
      };
    }
    return n;
  });
  if(guide){
    const help=add(bar,'small');
    bar.insertBefore(help,footer);
    help.textContent=(driven?'A data effect controls the rendered length. ':'')+
      (shape.effects?.some(s=>guideRotationEffect(s.effect)||s.effect==='aperture')?'Angle effects resume after editing. ':'')+
      'Mint shows the draft. The source stays linked. '+(cone?'Drag a rim dot to change the half-angle.':shape.kind==='plane'?'With free length, drag a rim dot to resize the plane.':'Drag the tip to aim.');
  }
  command(footer,'Cancel',()=>finish(false));
  const use=command(footer,guide?'Use guide':'Use points',()=>finish(true));
  // Retain the changed point only, even for a long outline.
  function inverse(edit){
    if(guide)return shape;
    const {op,index}=edit;
    return op==='insert'?{op:'remove',index}:{op:op==='remove'?'insert':'set',index,point:shape.vertices[index]};
  }
  function select(index){
    if(count())id=(index+count())%count();
    sync();
  }
  function sync(){
    if(guide){
      lock.textContent=locked()?'Length locked':'Free length';
      inputs[0].readOnly=locked();
      inputs[0].value=shape.km;
      if(cone)inputs[1].value=shape.degrees;
    }else{
      const coords=shape.geodesic?surfaceCoordinates(shape.vertices[id]):shape.vertices[id];
      if(!shape.geodesic)heading.textContent='Point '+(id+1)+' / '+shape.vertices.length+' · '+shape.frame+' · km';
      coords.forEach((x,i)=>{inputs[i].value=shape.geodesic?Number(x.toFixed(10)):x;inputs[i].title=x+(shape.geodesic?'°':' km');});
      remove.disabled=shape.vertices.length<=(shape.closed?3:2);
    }
    undo.disabled=!history.length;redo.disabled=!future.length;dirty=true;
  }
  function restore(from,to){
    if(!from.length||drag)return;
    const entry=from.pop();
    to.push({edit:inverse(entry.edit),id});
    shape=guide?entry.edit:editVertices(shape,[entry.edit]);select(entry.id);
  }
  function apply(edit,next=id){
    if(drag)return;
    let changed;
    try{changed=geometrySettings(guide?edit:editVertices(shape,[edit]));}
    catch(error){status.textContent=error.message;return;}
    history.push({edit:inverse(edit),id});future.length=0;shape=changed;select(next);
  }
  function finish(save){
    if(closed)return;
    closed=true;win.cancelAnimationFrame(frame);
    surface.width=surface.height=1;
    canvas.classList.remove('of-edit-source','of-edit-solo');
    initial.refresh?.();
    dialog.close();dialog.remove();
    if(button.isConnected&&pop&&!panel.matches(':popover-open'))panel.showPopover();
    panel?.classList.remove('of-edit-hidden');
    if(!button.isConnected)return;
    if(panel)panel.scrollTop=scroll;
    button.focus({preventScroll:true});
    if(save)accept(shape);
  }
  function render(){
    if(!button.isConnected||!canvas.isConnected||canvas.ownerDocument!==doc||!canvas.clientWidth){finish(false);return;}
    frame=win.requestAnimationFrame(render);
    try{
      const next=source();
      if(!next||next.canvas!==canvas)throw Error('Scene unavailable. Wait for the frame or cancel.');
      const rect=canvas.getBoundingClientRect(),w=Math.round(rect.width),h=Math.round(rect.height);
      if(!w||!h)throw Error('Show the viewer before editing.');
      const key=[next.time,rect.left,rect.top,w,h,next.w,next.h,next.map?.left,next.map?.top,next.map?.width,
        ...next.cam?.matrixWorld.elements??[],...next.cam?.projectionMatrix.elements??[]].join('/');
      if(!dirty&&key===last)return;
      if(w!==surface.width||h!==surface.height){surface.width=w;surface.height=h;}
      surface.style.left=rect.left+'px';surface.style.top=rect.top+'px';
      surface.style.width=w+'px';surface.style.height=h+'px';
      if(key!==last){scene=next;projection=vertexSurface(scene,shape);}
      const sx=w/scene.w,sy=h/scene.h;
      c.clearRect(0,0,w,h);
      c.save();
      try{
        c.scale(sx,sy);
        if(guide){
          const preview=projection.guides(shape);
          guideHandles=locked()&&shape.kind==='plane'?preview.handles.slice(0,1):preview.handles;
          if(id>=guideHandles.length)id=0;
          preview.paint(c,1/sx);
          const active=guideHandles[id];
          const turn=active.part==='secondary'?shape.secondaryRotation:shape.rotation;
          heading.textContent=active.name+' · '+shape.frame+(turn?' · '+Number(turn.degrees.toFixed(3))+'° offset':'');
          prev.disabled=nextHandle.disabled=guideHandles.length===1;
        }else{
          projection.draw(c,shape.vertices,shape.closed,1/sx);
          if(shape.geodesic){
            // Share the sampled route with the preview. Pointer events can
            // arrive many times before the next display frame.
            const {report}=surfacePath(shape.vertices,shape.closed);
            heading.textContent='Point '+(id+1)+' / '+shape.vertices.length+' · '+surveyText(report,{...shape,measure:'both'});
          }
        }
      }
      finally{c.restore();}
      handles=(guide?guideHandles.map(p=>p.vertex):shape.vertices).map(v=>{
        const p=projection.pixel(v);
        return p&&{x:p.x*sx,y:p.y*sy};
      });
      function handle(p,active){
        if(!p)return;
        c.beginPath();c.arc(p.x,p.y,active?8:5,0,2*Math.PI);
        c.fillStyle=active?'#ffc36f':'#9bffeb';c.fill();c.strokeStyle='#08162a';c.lineWidth=2;c.stroke();
        if(active){
          const label=guide?guideHandles[id].name:String(id+1);
          c.font='bold 12px monospace';c.strokeText(label,p.x+11,p.y-9);c.fillText(label,p.x+11,p.y-9);
        }
      }
      handles.forEach((p,i)=>{if(i!==id)handle(p,false);});handle(handles[id],true);
      mode.textContent=shape.geodesic?'WGS84 · degrees':projection.mode;
      status.textContent=!handles[id]?(guide?'Off screen · Try a shorter length':shape.geodesic?'Off screen · Edit coordinates':'Point out of view · Edit XYZ'):
        guide&&guideHandles[id].fraction<1?'Handle at '+Number((guideHandles[id].fraction*100).toPrecision(3))+'% of shaft':'Drag or use arrows · Shift ×10';
      if(!manualDock&&dirty&&!drag&&handles[id]){
        const {x,y}=handles[id],dock=bar.getBoundingClientRect();
        const px=rect.left+x,py=rect.top+y;
        if(px>=dock.left-20&&px<=dock.right+20&&py>=dock.top-20&&py<=dock.bottom+20)
          bar.classList.toggle('above',py>win.innerHeight/2);
      }
      use.disabled=false;last=key;dirty=false;
    }catch(error){
      last=null;handles=[];use.disabled=true;
      c.clearRect(0,0,surface.width,surface.height);status.textContent=error.message;
    }
  }
  function moved(p,x,y){
    if(guide)return projection.move(drag?.shape??shape,drag?.handles??guideHandles,id,x*scene.w/surface.width,y*scene.h/surface.height,locked());
    const q=projection.drag(p,x*scene.w/surface.width,y*scene.h/surface.height);
    const step=inputs.at(-1).valueAsNumber;
    if(!q||!(step>0))return q;
    if(shape.geodesic){
      const [lat,lon]=surfaceCoordinates(q).map(n=>Math.round(n/step)*step);
      if(!Number.isFinite(lat+lon))return;
      return surfaceVertex(Math.min(90,Math.max(-90,lat)),Math.min(180,Math.max(-180,lon)));
    }
    const snapped=q.map(n=>Math.round(n/step)*step);
    if(!snapped.every(Number.isFinite)||shape.surface&&Math.hypot(...snapped)<1e-8)return;
    return snapped;
  }
  surface.onpointerdown=e=>{
    if(drag||e.button!==0)return;
    let found=-1,best=18;
    handles.forEach((p,i)=>{
      if(!p)return;
      const d=Math.hypot(e.offsetX-p.x,e.offsetY-p.y);
      if(d<best||d===best&&i===id){found=i;best=d;}
    });
    if(found<0)return;
    select(found);surface.focus();surface.setPointerCapture(e.pointerId);
    drag={shape,id,handles:guideHandles,pointer:e.pointerId,x:e.clientX,y:e.clientY,start:handles[id]};
  };
  surface.onpointermove=e=>{
    if(drag?.pointer!==e.pointerId||!handles.length)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!dx&&!dy)shape=drag.shape;
    else{
      const point=moved(guide?drag.handles[id].vertex:drag.shape.vertices[id],drag.start.x+dx,drag.start.y+dy);
      if(!point)return;
      shape=guide?point:editVertices(drag.shape,[{op:'set',index:id,point}]);
    }
    sync();
  };
  surface.onlostpointercapture=surface.onpointercancel=e=>{
    if(drag?.pointer===e.pointerId){shape=drag.shape;drag=null;sync();}
  };
  surface.onpointerup=e=>{
    if(drag?.pointer!==e.pointerId)return;
    if(shape!==drag.shape){
      try{shape=geometrySettings(shape);}
      catch(error){shape=drag.shape;drag=null;sync();status.textContent=error.message;return;}
      history.push({edit:guide?drag.shape:{op:'set',index:id,point:drag.shape.vertices[id]},id});future.length=0;
    }
    drag=null;sync();
  };
  dialog.onkeydown=e=>{
    e.stopPropagation();
    if(drag||e.target.tagName==='INPUT')return;
    const dir={ArrowRight:[1,0],ArrowLeft:[-1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
      e.preventDefault();(e.shiftKey?redo:undo).click();
    }else if(dir&&handles[id]){
      e.preventDefault();
      const a=handles[id],step=e.shiftKey?10:1;
      const point=moved(guide?guideHandles[id].vertex:shape.vertices[id],a.x+dir[0]*step,a.y+dir[1]*step);
      if(point)apply(guide?point:{op:'set',index:id,point});
    }else if(!guide&&e.key==='Delete')remove.click();
  };
  dialog.oncancel=e=>{e.preventDefault();finish(false);};
  dialog.onclose=()=>finish(false);
  panel?.classList.add('of-edit-hidden');
  dialog.showModal();canvas.classList.add('of-edit-source','of-edit-solo');initial.refresh?.();sync();render();
}
// The report lives outside the settings form. Its controls neither edit the
// window nor advance the mission clock. Only the latest sample is retained.
function inspectGuideDialog(button,read,options,edit){
  const num=n=>Number.isFinite(n)?String(Number(n.toPrecision(7))):'Unavailable';
  const utc=t=>new Date(t).toISOString().slice(0,-1);
  const fmt=(key,v)=>{
    if(key==='rotation'||key==='secondaryRotation')
      return v?num(v.degrees)+'° about ['+v.axis.map(num).join(', ')+']':'No offset';
    if(key==='visible')return v?'On':'Off';
    if(key==='color')return v??'Axis colors';
    if(key==='suffix')return v?.replace(/^ · /,'')||'None';
    return num(v)+({width:' px',km:' km',opacity:'%',degrees:'°'}[key]??'');
  };
  const names={color:'Color',width:'Stroke',km:'Length',opacity:'Opacity',degrees:'Half-angle',
    visible:'Draw',rotation:'Rotation',secondaryRotation:'Second arm',suffix:'Label'};
  function reason(a){
    if(!a.base.visible)return 'Draw is off';
    if(!a.layer)return a.rideId?'Guide excluded from this ride':'Guide excluded from this view';
    if(!a.gate)return a.gateAvailable?'Show when is false':'Show when is unavailable';
    if(!a.style.visible)return 'Hidden by an effect';
    if(!a.style.opacity)return 'Zero opacity';
    if(a.equipment&&a.enabled)return 'Style enabled';
    return a.enabled?'Enabled before projection':'No geometry at this time';
  }
  const doc=button.ownerDocument,win=doc.defaultView;
  const panel=button.closest('[popover]'),restore=panel?.matches(':popover-open');
  const scroll=panel?.scrollTop;
  const add=(parent,tag,text,cls)=>{
    const el=doc.createElement(tag);
    if(cls)el.className=cls;
    if(text!=null)el.textContent=text;
    parent.append(el);return el;
  };
  const action=(parent,label,fn)=>{
    const b=add(parent,'button',label);b.type='button';b.onclick=fn;return b;
  };
  const label=id=>options.graph?.items.get(id)?.name||options.graph?.objects.get(id)?.name||
    liveDrivers[id]?.label||liveOrigins[id]||id;
  const dialog=add(doc.body,'dialog',null,'of-inspect-guide');
  dialog.setAttribute('aria-label','Guide inspector');
  const head=add(dialog,'header');
  add(head,'strong','Guide inspector');
  function save(text,type,name){
    const url=win.URL.createObjectURL(new win.Blob([text],{type}));
    const link=doc.createElement('a');link.href=url;link.download=name;
    link.click();win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);
  }
  const download=action(head,'Export JSON',()=>{
    if(report)save(JSON.stringify(report,null,2),'application/json','Guide-'+report.base.kind+'-'+report.time+'.json');
  });
  const cancel=action(head,'Cancel check',()=>sample(date.valueAsNumber));cancel.hidden=true;
  action(head,'Close',()=>dialog.close());
  const clock=add(dialog,'div',null,'of-guide-clock');
  const date=add(add(clock,'label','Preview at UTC'),'input');
  date.type='datetime-local';date.step='.001';
  const viewer=action(clock,'Use viewer time',()=>sample());
  const period=options.guidePeriod?.();
  let slider;
  if(period){
    date.min=utc(period.start);date.max=utc(period.end);
    slider=add(clock,'input');slider.type='range';slider.min=period.start;slider.max=period.end;slider.step='1';
    slider.setAttribute('aria-label','Guide preview time');
    slider.oninput=()=>queue(slider.valueAsNumber);
    const shortcuts=add(clock,'div');
    for(const k of ['start','epoch','end'])if(Number.isFinite(period[k])&&period[k]>=period.start&&period[k]<=period.end)
      action(shortcuts,k[0].toUpperCase()+k.slice(1),()=>sample(period[k]));
  }
  const status=add(dialog,'p');status.setAttribute('role','status');
  const strip=add(dialog,'div',null,'of-guide-history');strip.hidden=true;
  const body=add(dialog,'section');
  let report,sequence=0,frame,focusStep,controller,extentDeg,timeline;
  function hideHistory(){
    timeline=null;strip.hidden=true;strip.replaceChildren();
  }
  function showHistory({history:h,historyToken:token,base}){
    hideHistory();
    const rows=h.segments,gate=h.source==='gate',duration=h.end-h.start;
    const head=add(strip,'div');
    const seconds=ms=>num(ms/1000)+' s';
    const title=gate?'Show when':'Service';
    add(head,'strong',title+' · '+seconds(h.activeMs)+' active'+(h.handovers?' · '+h.handovers+' handover'+(h.handovers===1?'':'s'):''));
    action(head,'Export windows',()=>{
      const lines=['start_utc,end_exclusive_utc,duration_s,state,route,handover'];
      for(const r of rows)lines.push([utc(r.start)+'Z',utc(r.end)+'Z',(r.end-r.start)/1000,r.state,
        r.path==null?'':r.path+1,r.handover??''].join(','));
      save(lines.join('\r\n'),'text/csv','Windows-'+h.source+'-'+h.start+'.csv');
    });
    action(head,'Hide',()=>{hideHistory();viewer.focus();});
    const bar=add(strip,'div',null,'of-history-bar');
    const chart=add(bar,'canvas'),cursor=add(bar,'i');
    chart.width=1600;chart.height=32;chart.tabIndex=0;chart.setAttribute('role','slider');
    chart.setAttribute('aria-label',title+' timeline. Use left and right arrows to jump to boundaries.');
    chart.setAttribute('aria-valuemin',h.start);chart.setAttribute('aria-valuemax',h.end);
    const colors=gate?routePalette:base.routeColors??routePalette;
    const c=chart.getContext('2d'),fraction=t=>(t-h.start)/duration;
    for(const r of rows){
      c.fillStyle=r.state==='active'?colors[(r.path??0)%colors.length]:r.state==='unknown'?'#806446':'#263c51';
      const x=Math.round(chart.width*fraction(r.start));
      c.fillRect(x,0,Math.max(1,Math.round(chart.width*fraction(r.end))-x),chart.height);
    }
    const controls=add(strip,'div'),prev=action(controls,'‹',()=>jump(-1)),next=action(controls,'›',()=>jump(1));
    prev.setAttribute('aria-label','Previous boundary');next.setAttribute('aria-label','Next boundary');
    const readout=add(controls,'output');
    const legend=add(strip,'div',null,'of-history-key');
    const keys=new Map();
    for(const r of rows)keys.set(r.state==='active'?(r.path==null?'Active':'Route '+(r.path+1)):
      r.state==='unknown'?'Unknown':'Inactive',r.state==='active'?colors[(r.path??0)%colors.length]:r.state==='unknown'?'#c49a6b':'#7091aa');
    for(const [name,color] of keys)add(legend,'span',name).style.setProperty('--ink',color);
    add(legend,'small',num(h.stepSeconds)+' s event step · end excluded');
    let clock=h.start,current=0;
    function indexAt(t){
      let lo=0,hi=rows.length;
      while(lo<hi){const mid=Math.floor((lo+hi)/2);if(rows[mid].end<=t)lo=mid+1;else hi=mid;}
      return lo;
    }
    function describe(t){
      const r=rows[indexAt(t)];
      if(!r||t<h.start)return 'Outside the interval';
      const name=r.path!=null?'Route '+(r.path+1)+(r.handover?' · handover':''):
        r.state==='active'?'Active':r.state==='inactive'?'Inactive':'Unknown';
      const start=utc(r.start),end=utc(r.end);
      return name+' · '+start.slice(11)+' – '+(start.slice(0,10)===end.slice(0,10)?end.slice(11):end)+' UTC';
    }
    function update(t){
      current=indexAt(t);clock=t;
      prev.disabled=t<=h.start;next.disabled=t>=h.end;
      cursor.style.left=100*Math.max(0,Math.min(1,fraction(t)))+'%';
      chart.setAttribute('aria-valuenow',t);chart.setAttribute('aria-valuetext',utc(t)+' UTC · '+describe(t));
      readout.textContent=describe(t);
    }
    function jump(direction){
      const r=rows[current];
      const t=direction>0?r?.end??h.end:r&&clock>r.start?r.start:rows[current-1]?.start??h.start;
      if(t!==clock)sample(t);
    }
    const hit=e=>{
      const rect=chart.getBoundingClientRect();
      return Math.max(h.start,Math.min(h.end-1,h.start+Math.round((e.clientX-rect.left)/rect.width*duration)));
    };
    chart.onpointermove=e=>{readout.textContent=describe(hit(e));};
    chart.onpointerleave=()=>{readout.textContent=describe(clock);};
    chart.onclick=e=>sample(hit(e));
    chart.onkeydown=e=>{
      if(e.key==='ArrowLeft'||e.key==='ArrowRight')jump(e.key==='ArrowLeft'?-1:1);
      else if(e.key==='Home'||e.key==='End')sample(e.key==='Home'?h.start:h.end);
      else return;
      e.preventDefault();
    };
    timeline={token,source:h.source,update};strip.hidden=false;
  }
  function plotCuts(parent,a,info){
    const {samples,extentDeg:span}=info.cuts;
    const chart=add(parent,'canvas');chart.width=1060;chart.height=300;
    chart.setAttribute('aria-label','Antenna gain cuts in dBi. Arrow keys select a direction.');chart.tabIndex=0;
    const output=add(parent,'output');
    const c=chart.getContext('2d');c.scale(2,2);
    const peak=Math.ceil(Math.max(...samples.flatMap(row=>row.slice(1)))/5)*5;
    const low=peak-60,x=i=>51+462*i/(samples.length-1),y=v=>12+109*(peak-Math.max(low,v))/60;
    let current=180;
    function paintAt(i){
      current=Math.max(0,Math.min(samples.length-1,i));
      c.fillStyle='#061321';c.fillRect(0,0,530,150);c.font='11px monospace';
      c.fillStyle='#a7bfd2';c.strokeStyle='#22394d';c.lineWidth=1;c.textAlign='right';
      for(let n=0;n<=4;n++){
        const v=peak-15*n;
        c.fillText(v,40,y(v)+4);c.beginPath();c.moveTo(51,y(v));c.lineTo(513,y(v));c.stroke();
      }
      c.textAlign='center';
      for(const j of [0,90,180,270,360]){
        c.fillText(Number(samples[j][0].toPrecision(3))+'°',Math.min(x(j),508),140);
      }
      for(const j of [1,2]){
        c.strokeStyle=j===1?'#65e5ec':'#ffbb6d';c.lineWidth=j===1?2.5:1.5;c.setLineDash(j===1?[]:[4,4]);
        c.beginPath();samples.forEach((row,k)=>c.lineTo(x(k),y(row[j])));c.stroke();
      }
      c.setLineDash([]);c.strokeStyle='#eef8ff77';c.beginPath();c.moveTo(x(current),9);c.lineTo(x(current),122);c.stroke();
      const [angle,u,v]=samples[current];
      output.textContent=num(angle)+'° · XZ '+u.toFixed(2)+' dBi · YZ '+v.toFixed(2)+' dBi';
    }
    paintAt(current);
    chart.onpointermove=e=>paintAt(Math.round((e.offsetX*530/chart.clientWidth-51)*360/462));
    chart.onkeydown=e=>{
      const step={ArrowLeft:-1,ArrowRight:1,Home:-360,End:360}[e.key];
      if(step){e.preventDefault();paintAt(current+step*(e.shiftKey?10:1));}
    };
    add(parent,'small','XZ solid · YZ dashed · 60 dB display range. CSV preserves all sampled gains.');
    const controls=add(parent,'div');
    const limit=add(add(controls,'label','Sweep ±° '),'input');
    limit.type='number';limit.step='any';limit.max=180;limit.value=num(span);
    action(controls,'Update cuts',()=>{
      const v=limit.valueAsNumber;
      if(!(v>0&&v<=180)){output.textContent='Choose a positive half-span up to 180°.';return;}
      extentDeg=v;sample(a.time);
    });
    action(controls,'Export CSV',()=>save('utc,frequency_MHz,angle_deg,xz_dBi,yz_dBi\r\n'+
      samples.map(r=>[utc(a.time)+'Z',info.frequencyMHz,...r].join(',')).join('\r\n'),'text/csv','Gain-'+a.time+'.csv'));
  }
  function equipment(parent,a){
    const info=a.equipment,service=info.service;
    const card=add(parent,'article',null,'of-equipment-info');
    const title=add(card,'div');
    add(title,'strong',info.kind==='chain'?'Relay chain · '+info.mode:info.cuts?'Antenna · '+info.model:'Pointing · '+info.law);
    const yes=value=>value==null?'Unknown':value?'Yes':'No';
    const values=add(card,'dl');
    const pair=(key,value)=>{add(values,'dt',key);add(values,'dd',value);};
    if(info.cuts){
      pair('Frequency',num(info.frequencyMHz)+' MHz');
      pair('Boresight gain',num(info.boresightDbi)+' dBi');
      pair('Display',info.projection==='pattern'?(info.showPattern?'3D pattern':'Pattern off'):
        !info.orbital?'No ground projection':info.showContours?'Projected contours':'Contours off');
      if(info.showContours)pair('Contour loss',info.contoursDb.join(', ')+' dB');
      if(info.detail?.length)add(card,'small',info.detail.join(' · '));
      plotCuts(card,a,info);
    }else if(info.routes){
      info.routes.forEach((path,i)=>{
        const available=path.hops.some(h=>h.available===false)?false:path.hops.every(h=>h.available)?true:null;
        pair('Route '+(i+1),path.active?'In service':'All hops available · '+yes(available));
        if(a.base.routeColors)values.lastChild.style.setProperty('--ink',a.base.routeColors[i%a.base.routeColors.length]);
        for(const h of path.hops){
          pair('Line of sight',label(h.from)+' → '+label(h.to)+' · '+yes(h.geometry));
          if(h.gate)pair('Constraint',label(h.gate)+' · '+yes(h.gateOpen));
          if('tuned' in h)pair('Radio pair','Tx '+yes(h.transmitting)+' · Rx '+yes(h.receiving)+' · Tuned '+yes(h.tuned));
          if('quality' in h)pair('RF threshold',yes(h.quality)+(Number.isFinite(h.marginDb)?' · '+num(h.marginDb)+' dB margin':''));
        }
        if(Number.isFinite(path.delayMs))pair('Light time',num(path.delayMs)+' ms');
        if(Number.isFinite(path.marginDb))pair('Weakest margin',num(path.marginDb)+' dB');
      });
    }else if(info.positionAvailable){
      pair('Target',label(info.target));
      pair('Field',info.shape+(info.halfConeDeg==null?'':' · '+num(info.halfConeDeg)+'°'+(info.halfHeightDeg==null?'':' × '+num(info.halfHeightDeg)+'°')+' half-angle'));
      pair('Target offset',Number.isFinite(info.targetOffsetDeg)?num(info.targetOffsetDeg)+'°':'Unknown');
      pair('Inside field',yes(info.inside));pair('Line of sight',yes(info.lineOfSight));
      pair('Pointed and visible',yes(info.pointing));
      pair('Mount',info.blocked?'Blocked or unsettled':info.phase??'Clear');
      if(!info.supported)add(card,'small','This projection has no surface outline for a ground instrument.','warning');
      else if(info.ground)pair('Ground arcs',(info.curves.footprint??0)+(info.curves.limit??0));
    }
    if(info.positionAvailable===false)add(card,'small',info.error??'Position or pointing is unavailable at this time.','warning');
    if(info.interceptKm)pair('Axis hits Earth',num(Math.hypot(...info.interceptKm.map((v,i)=>v-info.originKm[i])))+' km along ray');
    if(service){
      const names={unchecked:'Not calculated',pending:'Calculating',active:'In service',inactive:'Out of service',unknown:'Outside known intervals',failed:'Failed'};
      pair('Qualified service',names[service.state]);
      if(service.window)add(card,'small',utc(service.window.start)+' to '+utc(service.window.end)+' UTC · end excluded');
      if(service.error)add(card,'small',service.error,'warning');
      if(service.count==null){
        add(card,'small','About '+service.samples.toLocaleString()+' time samples per path at '+num(service.stepSeconds)+' s spacing, plus event refinement. Minimum service '+num(service.minimumSeconds)+' s.');
        action(card,service.state==='pending'?'Wait for service':'Check service',()=>sample(a.time,'service'));
      }else{
        add(card,'small',service.count+' service window'+(service.count===1?'':'s')+' · minimum '+num(service.minimumSeconds)+' s · '+num(service.stepSeconds)+' s event step');
        action(card,'Service timeline',()=>sample(a.time,'service'));
      }
    }
  }
  let currentLeg=1,surveyOpen=false;
  function surveyDetails(result,g,report){
    const size=8,count=report.legs.length;
    add(result,'small','WGS84 · '+surveyText(report,{...g,measure:'both'}));
    const legs=add(result,'details',null,'of-survey-legs');
    add(legs,'summary','Survey legs · '+count);
    legs.open=surveyOpen;legs.ontoggle=()=>{if(legs.isConnected)surveyOpen=legs.open;};
    const tools=add(legs,'div'),select=add(add(tools,'label','Leg '),'input');
    select.type='number';select.min=1;select.max=count;select.step=1;
    select.setAttribute('aria-label','Survey leg');
    const previous=action(tools,'Previous',()=>show(currentLeg-1));
    const next=action(tools,'Next',()=>show(currentLeg+1));
    action(tools,'Export CSV',()=>save(surveyCSV(report),'text/csv;charset=utf-8','WGS84-survey.csv'));
    const table=add(add(legs,'div',null,'of-survey-table'),'table');
    const head=add(add(table,'thead'),'tr'),body=add(table,'tbody');
    for(const label of ['Points','Length · '+g.measureUnit,'Initial bearing','Final bearing'])add(head,'th',label);
    const detail=add(legs,'small');detail.setAttribute('aria-live','polite');
    const bearing=angle=>angle==null?'—':(Number(angle.toFixed(4))%360).toFixed(4)+'°';
    const coords=i=>report.coordinates[i].map(n=>n.toFixed(6)+'°').join(', ');
    let page=-1;
    function show(n){
      if(!Number.isInteger(n)||n<1||n>count)return;
      currentLeg=n;
      if(select.valueAsNumber!==n)select.value=n;
      previous.disabled=n===1;next.disabled=n===count;
      const first=Math.floor((n-1)/size)*size;
      if(first!==page){
        body.replaceChildren();page=first;
        report.legs.slice(first,first+size).forEach((leg,index)=>{
          const row=add(body,'tr');
          const go=action(add(row,'td'),(leg.from+1)+' → '+(leg.to+1),()=>show(first+index+1));
          go.title=coords(leg.from)+' → '+coords(leg.to);
          add(row,'td',surveyText({lengthKm:leg.distanceKm},{...g,measure:'length'}).split(' ')[0]);
          add(row,'td',bearing(leg.initialBearingDeg));add(row,'td',bearing(leg.finalBearingDeg));
        });
      }
      [...body.rows].forEach((row,i)=>row.querySelector('button').setAttribute('aria-pressed',i===n-1-first));
      const leg=report.legs[n-1];
      detail.textContent='Point '+(leg.from+1)+' → '+(leg.to+1)+' · '+coords(leg.from)+' → '+coords(leg.to);
    }
    select.oninput=()=>show(select.valueAsNumber);
    select.onchange=()=>show(currentLeg);
    show(Math.min(count,currentLeg));
  }
  function paint(a){
    const g=a.base,s=a.style;
    if(a.history)showHistory(a);
    if(timeline&&a.historyToken!==timeline.token)hideHistory();
    timeline?.update(a.time);
    date.value=utc(a.time);
    if(slider){slider.value=a.time;slider.setAttribute('aria-valuetext',utc(a.time)+' UTC');}
    date.disabled=!!(a.frame&&g.frame==='model');
    status.className=a.enabled?'':'warning';
    status.textContent=reason(a)+' · '+utc(a.time).replace('T',' ')+' UTC';
    const result=doc.createDocumentFragment();
    add(result,'h3',geometryKinds[g.kind]+' · '+label(g.origin)+(g.kind==='distance'?' → '+label(g.source):''));
    if(a.survey)surveyDetails(result,g,a.survey);
    if(g.kind==='range'&&a.primitives?.[0]?.center){
      const [lat,lon]=a.primitives[0].center;
      add(result,'p','WGS84 center · '+lat.toFixed(6)+'°, '+lon.toFixed(6)+'°');
      add(result,'small','Radii · '+a.primitives.filter(p=>p.radiusKm!=null).map(p=>num(p.radiusKm)).join(', ')+' km');
      add(result,'small','From '+g.range.startDeg+'° · '+Math.abs(g.range.sweepDeg)+'° '+(g.range.sweepDeg>0?'clockwise':'counterclockwise'));
      action(result,'Export range CSV',()=>save(rangeCSV(a),'text/csv;charset=utf-8','Ground-range-'+a.time+'.csv'));
    }
    const fields=add(result,'dl');
    function field(key,value){
      add(fields,'dt',names[key]);
      const el=add(fields,'dd',fmt(key,value));
      if(key==='color'&&value)el.style.setProperty('--ink',value);
    }
    if(!['distance','polyline','device'].includes(g.kind))field('km',s.km);
    if(g.kind==='cone')field('degrees',s.degrees);
    for(const key of ['rotation','secondaryRotation'])if(s[key]||g[key]||a.contributors[key]){
      field(key,s[key]);fields.lastChild.append(' · '+g.frame);
    }
    if(!a.equipment?.cuts&&(g.kind!=='axes'||g.effects?.length))field('color',a.equipment?.tint??s.color);
    field('width',s.width);field('opacity',s.opacity);
    if(s.suffix)field('suffix',s.suffix+(a.labelEnabled?'':' · hidden'));
    if(g.when){
      add(result,'small','Show when · '+label(g.when)+' · '+(!a.gateAvailable?'unavailable':String(a.gate)));
      if(period&&options.graph)action(result,'Condition timeline',()=>sample(a.time,'gate'));
    }
    if(a.recordId)add(result,'small','Live data source · NORAD '+a.recordId);
    if(a.observer)add(result,'small','Sky observer · '+label(a.observer));
    if(a.equipment)equipment(result,a);
    if(a.primitives?.length)add(result,'small',a.primitives.length+' ECEF '+(a.primitives.length===1?'stroke':'strokes')+' · coordinates in km in the JSON export');
    if(a.diagnostic)add(result,'small',a.diagnostic,'warning');
    add(result,'small','Camera clipping, occlusion and physical availability can still affect visibility.'+
      (date.disabled?' Model axes require the displayed ride frame.':''));
    add(result,'h3',a.steps.length?'Effects in order':'No data effects');
    for(const [i,row] of a.steps.entries()){
      const card=add(result,'article'),line=add(card,'div');
      add(line,'strong',(i+1)+' · '+geometryEffects[row.effect]);
      action(line,'Edit',()=>{focusStep=i;dialog.close();});
      const missing={hide:'Hide geometry',base:'Keep previous style',muted:'Muted gray'};
      const info=row.status==='outside gate'?'Skipped by condition':row.status==='unavailable'?'Unavailable · '+missing[row.fallback]:
        (typeof row.value==='boolean'?String(row.value):num(row.value)+(row.unit?' '+row.unit:''))+
        (row.status==='unchanged'?' · unchanged':'');
      add(card,'p',label(row.driver)+' · '+info);
      if(row.when)add(card,'small',(row.invert?'Outside ':'During ')+label(row.when)+' · '+(row.gate==null?'unavailable':String(row.gate)));
      if(row.time!==a.time)add(card,'small','Sampled at '+utc(row.time)+' UTC');
      for(const [from,to] of Object.entries(row.inputs??{}))add(card,'small',label(from)+' → '+label(to));
      if(row.whenInputs)add(card,'small','Condition · '+(Object.entries(row.whenInputs).map(([a,z])=>label(a)+' → '+label(z)).join(', ')||'Original inputs'));
      if(row.axis)add(card,'small','Turn '+num(row.outputDegrees)+'° about ['+row.axis.map(num).join(', ')+'] · '+g.frame);
      for(const key of row.writes){
        const replaced=!a.contributors[key]?.includes(i);
        if(row.axis&&!replaced&&row.outputDegrees===row.output[key]?.degrees&&
          row.output[key].axis.every((x,j)=>x===row.axis[j]))continue;
        add(card,'span',names[key]+' · '+fmt(key,row.output[key])+(replaced?' · replaced by #'+(a.sources[key]+1):''),replaced?'replaced':'');
      }
      if(row.error)add(card,'small',row.error,'warning');
    }
    body.replaceChildren(result);
  }
  function clear(){
    sequence++;report=null;download.disabled=true;
    controller?.abort();controller=null;cancel.hidden=true;
    if(frame!=null)win.cancelAnimationFrame(frame);
  }
  function queue(t){
    clear();date.value=utc(t);
    frame=win.requestAnimationFrame(()=>sample(t));
  }
  async function sample(time,history){
    clear();
    const seq=sequence;
    try{
      if(time!==undefined&&!Number.isFinite(time))throw Error('Enter a complete UTC date and time.');
      if(history){
        hideHistory();
        controller=new AbortController();cancel.hidden=false;
        status.textContent='Checking '+(history==='gate'?'condition':'service')+' windows in the browser…';
        body.replaceChildren();
      }
      const a=await options.inspectGuide(read(),time,{history:history??timeline?.source,
        historyToken:timeline?.token,signal:controller?.signal,extentDeg});
      if(seq!==sequence||!dialog.open)return;
      paint(a);
      const {history:series,historyToken,...snapshot}=a;
      report=snapshot;download.disabled=false;
    }catch(error){
      if(seq!==sequence)return;
      hideHistory();body.replaceChildren();status.className='warning';status.textContent=error.message;
    }finally{if(seq===sequence){cancel.hidden=true;controller=null;}}
  }
  date.oninput=()=>sample(date.valueAsNumber);
  dialog.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'&&e.target===date)sample(date.valueAsNumber);};
  dialog.onclose=()=>{
    clear();dialog.remove();
    if(!button.isConnected)return;
    if(restore&&!panel.matches(':popover-open')){
      // Returning to Live must keep the same fields, including invalid drafts.
      panel.classList.add('of-edit-hidden');
      try{panel.showPopover();}finally{panel.classList.remove('of-edit-hidden');}
      panel.scrollTop=scroll;
    }
    if(focusStep!=null)edit(focusStep);
    else button.focus({preventScroll:true});
  };
  dialog.showModal();viewer.focus({preventScroll:true});sample();
}

function inspectReadoutsDialog(button,options,frame){
  const doc=button.ownerDocument,win=doc.defaultView;
  const panel=button.closest('[popover]'),restore=panel?.matches(':popover-open'),scroll=panel?.scrollTop;
  const add=(parent,tag,text)=>{
    const n=doc.createElement(tag);if(text!=null)n.textContent=text;parent.append(n);return n;
  };
  const label=id=>options.graph?.items.get(id)?.name||options.graph?.objects.get(id)?.name||
    liveDrivers[id]?.label||id||'No selection';
  const dialog=add(doc.body,'dialog');dialog.className='of-inspect-guide of-inspect-readouts';
  dialog.setAttribute('aria-label','Readout inspector');
  const head=add(dialog,'header');
  add(head,'strong','Readout inspector');
  const refresh=add(head,'button','Refresh'),save=add(head,'button','Export JSON');
  if(frame)refresh.remove();
  add(head,'button','Close').onclick=()=>dialog.close();
  const status=add(dialog,'p');status.setAttribute('role','status');
  const search=add(dialog,'div');search.className='of-guide-clock';
  const query=add(search,'input');query.type='search';query.placeholder='Find text, source or state';
  query.setAttribute('aria-label','Filter readouts');
  const toggle=add(search,'button','Hidden only');toggle.setAttribute('aria-pressed','false');
  const body=add(dialog,'section');
  const states={visible:'Visible',parked:'Parked at screen edge',adjusting:'Being moved',
    layerOff:'Show text is off',disabled:'Panel switched off',empty:'Empty text',
    unavailable:'Visibility unavailable',outside:'Visibility condition false',
    offscreen:'Attachment out of view',crowded:'Hidden to avoid overlap'};
  const roles=map=>Object.entries(map).map(([a,b])=>label(a)+' → '+label(b)).join(', ');
  const branch=test=>label(test.id)+' · '+test.state+' · '+(test.shared?'shared inputs':
    roles(test.inputs)||'original inputs');
  let report;
  function render(){
    body.replaceChildren();
    const needle=query.value.trim().toLowerCase();
    for(const d of report.diagnostics){
      if(d.visible&&toggle.getAttribute('aria-pressed')==='true')continue;
      const title='Panel '+(d.index+1)+' · '+(panelKinds[d.kind]??d.kind);
      const lines=[['Subject',d.subject==='@selected'?'Selection':label(d.subject)]];
      if(d.attachment)lines.push(['Attached to',label(d.attachment)]);
      if(Object.keys(d.inputs).length)lines.push(['Inputs',roles(d.inputs)]);
      if(d.visibility)lines.push(['Visibility',branch(d.visibility)]);
      if(d.accent)lines.push(['Accent',branch(d.accent)]);
      if(d.ink)lines.push(['Ink',d.ink],['Priority',d.priority]);
      const series=report.blocks.find(b=>b.index===d.index)?.series;
      for(const s of series??[])lines.push([s.name,(s.value??'—')+' '+s.unit+' · '+s.samples+' samples'+(s.pending?' · drawing':'')]);
      if(d.scale<1&&d.scale!=null)lines.push(['Scale',Math.round(100*d.scale)+'%']);
      if(needle&&![title,states[d.state],d.text,...lines.flat(),JSON.stringify(d)].join(' ').toLowerCase().includes(needle))continue;
      const card=add(body,'article'),row=add(card,'div');
      add(row,'strong',title);add(row,'span',states[d.state]).className=d.visible?'':'warning';
      if(d.text)add(card,'p',d.text);
      if(series?.length&&series.every(s=>s.data)){
        const csv=add(card,'button','Export plot CSV');csv.type='button';
        csv.disabled=series.some(s=>s.pending);
        if(csv.disabled)csv.title='Refresh once sampling has finished.';
        csv.onclick=()=>{
          const url=win.URL.createObjectURL(new win.Blob([plotCSV(report,d.index)],{type:'text/csv;charset=utf-8'}));
          const a=doc.createElement('a');a.href=url;a.download='Plot-'+(d.index+1)+'-'+report.time+'.csv';a.click();
          win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);
        };
      }
      const table=add(card,'dl');
      for(const [key,value] of lines){
        add(table,'dt',key);const dd=add(table,'dd',value);
        if(key==='Ink')dd.style.setProperty('--ink',value);
      }
    }
    if(!body.childElementCount)add(body,'h3',report.diagnostics.length?'No matching panels':'No panels in this frame');
  }
  refresh.onclick=()=>{
    report=frame?.readouts??options.inspectReadouts();
    const count=report.diagnostics.filter(d=>d.visible).length;
    status.textContent=(frame?'Frame '+(frame.index+1)+' · '+frame.width+' × '+frame.height+' · ':'')+
      (Number.isFinite(report.time)?new Date(report.time).toISOString().replace('T',' ').replace('Z',' UTC'):'No frame')+
      ' · '+count+' of '+report.diagnostics.length+' visible';
    render();
  };
  save.onclick=()=>{
    const url=win.URL.createObjectURL(new win.Blob([JSON.stringify(frame??report,null,2)],{type:'application/json'}));
    const a=doc.createElement('a');a.href=url;a.download='Readouts-'+report.time+'.json';a.click();
    win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);
  };
  query.oninput=render;
  toggle.onclick=()=>{toggle.setAttribute('aria-pressed',String(toggle.getAttribute('aria-pressed')!=='true'));render();};
  dialog.onkeydown=e=>e.stopPropagation();
  dialog.onclose=()=>{
    dialog.remove();
    if(!button.isConnected)return;
    if(restore&&!panel.matches(':popover-open')){
      panel.classList.add('of-edit-hidden');
      try{panel.showPopover();}finally{panel.classList.remove('of-edit-hidden');}
      panel.scrollTop=scroll;
    }
    button.focus({preventScroll:true});
  };
  refresh.onclick();dialog.showModal();refresh.focus({preventScroll:true});
}

export function displayEditor(host,options={}){
  const root=document.createElement('div');root.className='of-display';host.append(root);
  const make=(parent,tag,text,cls)=>{
    const n=document.createElement(tag);
    if(text)n.textContent=text;if(cls)n.className=cls;parent.append(n);return n;
  };
  const group=name=>{
    const area=make(root,'details');make(area,'summary',name);return area;
  };
  function field(area,title,name,type,value,attrs={}){
    const label=make(area,'label',title);
    const n=make(label,['select','textarea'].includes(type)?type:'input');
    if(n.tagName==='INPUT')n.type=type;
    n.name=name;
    if(type==='number')Object.assign(n,{step:'any',min:0,required:true});
    Object.assign(n,attrs);
    if(type==='checkbox')n.checked=value;
    else if(type!=='select')n.value=value??'';
    return n;
  }
  const clearSearch=settingFinder(root,make);
  let refreshProjection=()=>{};
  const presets=group('Display presets');
  presets.className='of-presets';
  presets.ontoggle=()=>{if(presets.open)refreshProjection=presetEditor({panel:presets,options,field,make,action,read,load,notify});};
  const motion=group('Motion trails & markers'),orbit=group('Selected path'),text=group('On-screen text');
  if(!options.sky&&!options.comparison&&options.capture){
    const area=group('Texture quality · this browser');
    const mode=field(area,'Texture memory','earthMemory','select');
    for(const [key,label] of [['auto','Automatic'],['compact','Reduced memory']])mode.add(new Option(label,key));
    mode.value=earthMemoryPreference().saved;
    const save=make(area,'button','Save browser setting');save.type='button';
    const help=make(area,'small','Reduced memory uses smaller Earth and spacecraft textures and caches fewer tiles and vehicles. Save your scenario and reload for changes to take effect.');
    help.setAttribute('role','status');
    mode.addEventListener('input',e=>e.stopPropagation());
    save.onclick=()=>{
      try{
        const {saved,mode:requested}=saveEarthMemory(mode.value);
        help.textContent=saved!==requested?'Saved. Remove the earthMemory URL override to use this preference.':
          'Saved for Live and Studio. Save your scenario, then reload to apply.';
      }catch{help.textContent='Browser storage unavailable. Open the viewer with ?earthMemory='+mode.value+' instead.';}
    };
  }
  const catalog={};
  let individual={},loadIndividual,lighting;
  if(options.live){
    const area=group('Catalog styles');
    if(options.sky)make(area,'small','Orbit colors apply when Color by is set to Orbit class. Size multipliers apply in every mode. Group and individual rules take priority.');
    const rideArea=make(area,'div');
    lighting=field(rideArea,'Color by sunlight','ride-lighting','checkbox',true);
    make(rideArea,'small','Clear to use orbit colors for nearby satellites. Overrides apply in either mode. These rules leave the spacecraft model unchanged.');
    for(const [key,color] of Object.entries(catalogColors)){
      const pair=make(area,'div',null,'of-pair');
      catalog[key]={color:field(pair,key,key+'Color','color',color),scale:field(pair,'Size · ×',key+'Scale','number',1,{min:.1,max:10})};
    }
    if(options.selection){
      const editId=field(area,'Edit NORAD ID','catalog-id','search','',{placeholder:'Type an ID or use the selection'});
      const savedIds=field(area,'Existing overrides','catalog-saved','select');
      const current=make(area,'small');
      const on=field(area,'Override selected marker','catalogOverride','checkbox',false);
      const detail=make(area,'div');
      const visible=field(detail,'Show marker','catalogVisible','checkbox',true);
      const color=field(detail,'Marker color','catalogColor','color','#ffdc91');
      const size=field(detail,'Diameter · px','catalogSize','number',8,{min:.1});
      let id,record;
      function choices(){
        const keys=Object.keys(individual);
        savedIds.parentNode.hidden=!keys.length;
        savedIds.replaceChildren(new Option('Current selection',''),...keys.map(key=>new Option('NORAD '+key,key)));
        savedIds.value=individual[editId.value.trim()]?editId.value.trim():'';
      }
      loadIndividual=d=>{
        individual={...d?.objects};
        record=options.projection?.()==='ride'?null:options.selection();
        editId.value='';
        choices();selectMarker();
      };
      function selectMarker(){
        const requested=editId.value.trim()||record?.[0];
        id=noradKey('norad:'+requested)?String(requested):null;
        const spec=individual[id];
        current.textContent=id?(id===String(record?.[0])?record[1]+'  ·  '+id:'NORAD '+id):
          editId.value.trim()?'Enter a positive integer ID.':'Select a satellite or type its ID.';
        on.disabled=!id;on.checked=!!spec;detail.hidden=!spec;
        visible.checked=spec?.visible??true;color.value=spec?.color??'#ffdc91';size.value=spec?.size??8;
      }
      editId.oninput=e=>{e.stopPropagation();selectMarker();savedIds.value=individual[id]?id:'';};
      editId.onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
      savedIds.oninput=e=>{e.stopPropagation();editId.value=savedIds.value;selectMarker();};
      for(const n of [on,visible,color,size])n.addEventListener('input',()=>{
        detail.hidden=!on.checked;
        if(!id)return;
        if(!on.checked)delete individual[id];
        else individual[id]={size:size.valueAsNumber,color:color.value,visible:visible.checked};
        if(n===on)choices();
      });
    }
    const reset=make(area,'button','Reset catalog styles');reset.type='button';
    reset.onclick=()=>{loadCatalog();loadFleetStyles?.({});notify();};
    make(area,'small','Changes apply to this projection. Reset clears class colors, group rules, isolation and individual overrides.');
  }
  function loadCatalog(d){
    if(lighting){
      lighting.parentNode.parentNode.hidden=options.projection?.()!=='ride';
      lighting.checked=d?.rideLighting!==false;
    }
    loadIndividual?.(d);
    for(const [key,{color,scale}] of Object.entries(catalog)){
      color.value=d?.catalog?.[key]?.color??catalogColors[key];scale.value=d?.catalog?.[key]?.scale??1;
    }
  }
  const inputs={};
  const num=(area,key,label,attrs)=>inputs[key]=field(area,label,key,'number',visualDefaults[key],attrs);
  let cartography;
  if(!options.sky&&options.projection){
    cartography=group('2D map lines');
    make(cartography,'small','Use Layers to switch each line set on or off. Widths are in screen pixels and scale with the exported image.');
    for(const [key,label] of Object.entries(mapStrokes)){
      const box=make(cartography,'div',null,'of-block');
      inputs[key+'Color']=field(box,label,key+'Color','color',mapStyleDefaults[key+'Color']);
      const pair=make(box,'div',null,'of-pair');
      num(pair,key+'Width','Width · px');num(pair,key+'Opacity','Opacity · %',{max:100});
      if(key==='grid'){
        num(box,'gridSpacing','Spacing · degrees',{max:180});
        inputs.gridLabels=field(box,'Label coordinates','gridLabels','checkbox',false);
        const labelOptions=make(box,'div');
        inputs.gridLabelColor=field(labelOptions,'Label color','gridLabelColor','color',mapStyleDefaults.gridLabelColor);
        const tools=make(labelOptions,'div',null,'of-pair');
        num(tools,'gridLabelSize','Label size · px',{min:.01});
        num(tools,'gridLabelOpacity','Label opacity · %',{max:100});
        inputs.gridLabels.onchange=()=>{labelOptions.hidden=!inputs.gridLabels.checked;};
        make(box,'small','Set spacing to 0 for automatic intervals as you zoom. Dense grids skip lines and labels that would merge.');
      }
    }
    const reset=make(cartography,'button','Reset map lines');reset.type='button';
    reset.onclick=()=>{
      for(const [k,v] of Object.entries(mapStyleDefaults)){
        if(typeof v==='boolean')inputs[k].checked=v;else inputs[k].value=v;
      }
      inputs.gridLabels.onchange();
      notify();
    };
  }
  function syncProjection(){
    if(cartography)cartography.hidden=options.projection()!=='map';
    refreshProjection();
  }
  num(motion,'trailSeconds','Tail length · s');
  num(motion,'trailPixels','Screen limit · px');
  num(motion,'trailOpacity','Opacity · %',{max:100});
  num(motion,'trailFade','Fade exponent',{min:.1,max:10});
  num(motion,'markerScale','Marker scale · ×',{min:.1,max:10});
  if(options.sky){
    inputs.maskColor=field(motion,'Elevation ring','maskColor','color','#f3bc74');
    num(motion,'maskWidth','Ring width · ×',{min:.01});
    num(motion,'maskOpacity','Ring opacity · %',{max:100});
    make(motion,'small','The dashed ring marks a positive elevation limit. Set opacity to zero to hide the ring and keep the limit.');
  }
  if(options.graph||options.comparison||options.live||options.liveGeometry){
    inputs.avoidLabels=field(motion,'Avoid label overlaps','avoidLabels','checkbox',true);
    num(motion,'labelGap','Label gap · px',{min:0});
    num(motion,'labelReach','Callout reach · px',{min:0});
    make(motion,'small','Crowded path labels can move to a nearby space with a leader line. Set reach to zero to disable leaders. Names without room are hidden.');
  }
  const hint=make(motion,'small','2D trails follow past ground positions. Globe trails show current velocity. Increase the screen limit for longer trails or the fade exponent for a shorter bright section.');
  const defaultHint=hint.textContent;
  num(orbit,'pastMinutes','Past · min',{required:false,placeholder:'Auto'});
  num(orbit,'futureMinutes','Future · min',{required:false,placeholder:'Auto'});
  make(orbit,'small',options.sky?'With no custom paths, show the selection for five minutes each way by default. Zero hides a direction.':'Zero hides a direction. Blank uses the available trace, up to one orbit each way in ECEF or half in ECI and on the map.');
  num(orbit,'pathWidth','Line width · ×',{min:.1,max:10});
  num(orbit,'pathOpacity','Path opacity · %',{max:100});
  const colors={};
  for(const [key,label,color] of [['pastColor','Past','#70dbff'],['futureColor','Future','#ffca7d']]){
    const row=make(orbit,'div',null,'of-pair');
    const on=field(row,label+' override',key+'Enabled','checkbox',false);
    const n=field(row,'Color',key,'color',color);
    n.oninput=()=>{on.checked=true;};
    colors[key]={on,n,color};
  }
  if(!options.sky||options.comparison||options.liveGeometry){
    inputs.legendVisible=field(text,'Show data legends','legendVisible','checkbox',true);
    const legendStyle=make(text,'details');
    make(legendStyle,'summary','Legend position and style');
    const anchor=inputs.legendAnchor=field(legendStyle,'Legend position','legendAnchor','select');
    for(const [key,name] of Object.entries(anchors))anchor.append(new Option(name,key));
    num(legendStyle,'legendWidth','Legend width · px',{min:160});
    num(legendStyle,'legendBackground','Background · %',{max:100});
    inputs.legendInk=field(legendStyle,'Legend text','legendInk','color',visualDefaults.legendInk);
    make(legendStyle,'small','The legend shares space with text at this edge. Narrow windows fit the width and page long lists.');
  }
  inputs.textVisible=field(text,'Show text','textVisible','checkbox',true);
  inputs.avoidPanels=field(text,'Prevent docked panel overlap','avoidPanels','checkbox',true);
  inputs.clearPanelCenter=field(text,'Keep center clear','clearPanelCenter','checkbox',true);
  num(text,'panelCenterReserve','Reserve center · %',{min:0,max:100});
  num(text,'panelGap','Panel gap · px',{min:0});
  make(text,'small','Keep center clear favors the opposite edge when panels overlap. Reserve center leaves a gap even for a single panel. Try 25% to protect the middle quarter of each dimension. Docked panels can shrink to fit. Both options require overlap prevention. Floating panels have separate controls.');
  if(options.inspectReadouts){
    const inspect=make(text,'button','Inspect readouts…');inspect.type='button';
    inspect.title='Check visibility, color and inputs on the last rendered frame';
    inspect.onclick=()=>inspectReadoutsDialog(inspect,options);
    make(text,'small','Inspect the last rendered frame. Apply changes first to check new settings.');
  }
  const list=make(text,'div');
  const action=(parent,label,fn)=>{
    const b=make(parent,'button',label);b.type='button';b.onclick=fn;return b;
  };
  function notify(){root.dispatchEvent(new Event('input',{bubbles:true}));}
  const captureFields={};
  let collection=[],readShots=()=>[],loadOutput;
  if(options.capture){
    const pane=group('Presentation & export');
    const control=(key,title,type,attrs)=>captureFields[key]=field(pane,title,'output-'+key,type,captureDefaults[key],attrs);
    function selectSetting(key,label,values){
      const n=control(key,label,'select');
      for(const [id,title] of Object.entries(values))n.add(new Option(title,id));
      return n;
    }
    const format=selectSetting('format','Format',{png:'PNG still',webm:'WebM movie'});
    const presets=field(pane,'Dimensions','output-preset','select','');
    const sizes={'':'Custom','1920x1080':'HD · 16:9','3840x2160':'4K · 16:9','1600x1200':'4:3','1080x1080':'Square','1080x1920':'Portrait'};
    for(const [key,label] of Object.entries(sizes))presets.add(new Option(label,key));
    const width=control('width','Width · px','number',{step:1,min:1});
    const height=control('height','Height · px','number',{step:1,min:1});
    selectSetting('fit','Framing',{contain:'Fit with margins',crop:'Fill and crop',...(!options.sky||!options.comparison)&&{map:options.sky?'Fit sky circle':'Fit map extent · 2D'}});
    const background=selectSetting('background','Background',{scene:'Full scene',transparent:'Transparent overlays'});
    control('annotations','Include labels & text','checkbox');
    const placement=selectSetting('panelPlacement','Docked readouts',{auto:'Automatic',viewer:'Keep viewer positions',frame:'Anchor to output edges'});
    const freePlacement=selectSetting('floatingPlacement','Floating readouts',{auto:'Follow docked layout',viewer:'Keep viewer positions',frame:'Fit to output frame'});
    const inset=control('panelMargin','Edge margin · %','number',{min:0,step:'any'});
    const placementNote=make(pane,'small','Frame fitting uses percentages of the inset output. Attached cards follow their objects and disappear outside a crop. Keep viewer positions to allow clipping. The margin uses the shorter output dimension.');
    control('offset','Start offset · s','number',{min:''});
    control('duration','Simulation span · s','number');
    control('step','Seconds per frame','number',{min:''});
    control('fps','Playback · fps','number',{min:.001});
    control('quality','Quality · %','number',{min:1,max:100});
    const library=make(pane,'div',null,'of-block');
    const savedList=field(library,'Saved exports','saved-export','select','');
    const saveName=field(library,'Preset name','export-name','text','',{placeholder:'e.g. Orbit review'});
    function listPresets(value=''){
      savedList.replaceChildren();
      savedList.add(new Option('Choose a preset',''));
      for(const {name} of collection)savedList.add(new Option(name,name));
      savedList.value=saveName.value=value;
      loadPreset.disabled=removePreset.disabled=!value;
    }
    savedList.onchange=()=>{saveName.value=savedList.value;loadPreset.disabled=removePreset.disabled=!savedList.value;};
    const loadPreset=action(library,'Load',()=>{
      const row=collection.find(x=>x.name===savedList.value);
      if(row){loadCapture(row.settings);notify();}
    });
    action(library,'Save as new',()=>{
      const name=saveName.value.trim();
      if(!name||collection.some(x=>x.name===name)){status.textContent='Enter a new, unique preset name.';saveName.focus();return;}
      try{
        const settings=captureSettings(readCapture());
        presentationPlan(settings);
        collection.push({name,settings});listPresets(name);notify();
        status.textContent='Saved '+name+(options.change?'.':'. Apply view to keep this preset.');
      }catch(e){status.textContent=e.message;}
    });
    const removePreset=action(library,'Remove',()=>{
      collection=collection.filter(r=>r.name!==savedList.value);listPresets();estimate();notify();
    });
    const timeline=make(pane,'div');
    const clips=make(timeline,'div');
    function changed(){estimate();notify();}
    function addShot(row,after){
      const card=make(clips,'div',null,'of-block of-shot');
      if(after?.nextElementSibling&&after.nextElementSibling!==card)clips.insertBefore(card,after.nextElementSibling);
      const title=field(card,'Shot','shot-name','text',row.name);
      const start=field(card,'Start offset · s','shot-offset','number',row.offset,{min:''});
      const timing=field(card,'Time progression','shot-timing','select','');
      for(const [id,label] of Object.entries({step:'Seconds per frame',frames:'Exact frame count',freeze:'Freeze simulation time'}))
        timing.add(new Option(label,id));
      timing.value=row.frameCount?(row.duration?'frames':'freeze'):'step';
      const span=field(card,'Span · s','shot-duration','number',timing.value==='freeze'?120:row.duration);
      const stride=field(card,'Seconds per frame','shot-step','number',row.step,{min:''});
      const direction=field(card,'Time direction','shot-direction','select','');
      direction.add(new Option('Forward','1'));direction.add(new Option('Reverse','-1'));
      direction.value=row.step<0?'-1':'1';
      const frames=field(card,'Frames','shot-frameCount','number',row.frameCount??Math.max(2,Math.round((captureFields.fps.valueAsNumber||24)*6)),{min:2,step:1});
      const leg=make(card,'small');
      function timingControls(){
        const frozen=timing.value==='freeze',counted=timing.value!=='step';
        span.disabled=span.parentElement.hidden=frozen;
        stride.disabled=stride.parentElement.hidden=counted;
        direction.disabled=direction.parentElement.hidden=frozen||!counted;
        frames.disabled=frames.parentElement.hidden=!counted;
      }
      timing.oninput=timingControls;timingControls();
      stride.oninput=()=>{direction.value=stride.valueAsNumber<0?'-1':'1';};
      direction.oninput=()=>{stride.value=+direction.value*(Math.abs(stride.valueAsNumber)||1);};
      let from=structuredClone(row.from??null),to=structuredClone(row.to??null),transition;
      let turns,axis;
      if(options.cameraChoices){
        const source=field(card,'Camera from','shot-from','select','');
        const dest=field(card,'Camera to','shot-to','select','');
        const editors=make(card,'div');
        transition=field(card,'Transition','shot-transition','select','');
        for(const [k,v] of Object.entries(shotTransitions))transition.add(new Option(v,k));
        transition.value=row.transition??'smooth';
        turns=field(card,'Extra turns','shot-turns','number',row.turns??0,{step:1,min:''});
        axis=field(card,'Rotation axis','shot-turnAxis','select','');
        const spinNote=make(card,'small');
        function spinControls(){
          turns.parentElement.hidden=!from;
          const cut=transition.value==='hold'||transition.value==='cut-in';
          turns.disabled=!from||cut;
          const moving=from&&turns.valueAsNumber;
          for(const opt of transition.options)if(opt.value==='hold'||opt.value==='cut-in')opt.disabled=!!moving;
          axis.disabled=axis.parentElement.hidden=!moving||from.view==='map';
          transition.parentNode.hidden=!from||!to&&!moving&&!cut;
          spinNote.hidden=!from;
          spinNote.textContent=cut?'Choose a moving transition to add turns.':from?.view==='map'?'Whole turns around the map. Positive pans east, negative pans west.':
            'Add whole revolutions to the shortest move. Reverse the sign to change direction.';
          if(from)dest.options[0].text=moving?'Return to start pose':'Hold start pose';
        }
        transition.oninput=turns.oninput=spinControls;
        function poseEditor(pose,key,label){
          const panel=make(editors,'details');
          make(panel,'summary',label);
          const number=(title,id,value,update,attrs={})=>{
            const n=field(panel,title,'shot-'+key+'-'+id,'number',value,{min:'',...attrs});
            n.oninput=()=>update(n.valueAsNumber);
            return n;
          };
          if(pose.view==='map'){
            const m=pose.map;
            number('Longitude · °','lon',m.x*360-180,x=>m.x=(x+180)/360);
            number('Latitude · °','lat',90-m.y*180,y=>m.y=(90-y)/180,{min:-90,max:90});
            number('Zoom · ×','zoom',m.zoom,z=>m.zoom=z);
            make(panel,'small','East and north are positive. The map wraps longitude and keeps the poles inside the map edges.');
          }else{
            const ride=pose.view==='ride';
            number('Camera zoom','zoom',pose.zoom,z=>pose.zoom=z,{min:ride?-.82:-8.35,max:ride?1.04:3.62});
            const axes=['X','Y','Z','W'];
            const inputs=axes.map((axis,i)=>number('Quaternion '+axis,'q'+i,pose.rotation[i],x=>pose.rotation[i]=x));
            action(panel,'Normalize rotation',()=>{
              const norm=Math.hypot(...pose.rotation);
              if(!norm||!Number.isFinite(norm)){status.textContent='Enter four finite components with nonzero length.';return;}
              inputs.forEach((input,i)=>{input.value=pose.rotation[i]/=norm;});
              changed();
            });
          }
        }
        function refresh(){
          editors.replaceChildren();
          for(const [menu,pose,empty] of [[source,from,'Follow viewer'],[dest,to,'Hold start pose']]){
            menu.replaceChildren();menu.add(new Option(empty,''));
            if(pose)menu.add(new Option('Stored '+(pose.view==='map'?'map':pose.view==='ride'?'ride':pose.inertial?'ECI':'ECEF')+' pose','saved'));
            menu.value=pose?'saved':'';
          }
          dest.parentNode.hidden=!from;
          const previous=axis.disabled?row.turnAxis:axis.value||row.turnAxis;
          axis.replaceChildren();
          for(const [value,label] of Object.entries(cameraTurns))
            if(value!=='north'||from?.view==='globe')axis.add(new Option(label,value));
          axis.value=[...axis.options].some(o=>o.value===previous)?previous:axis.options[0].value;
          spinControls();
          if(from)poseEditor(from,'from','Edit start pose');
          if(to)poseEditor(to,'to','Edit end pose');
        }
        for(const menu of [source,dest]){
          let choices=[];
          const populate=()=>{
            choices=options.cameraChoices().filter(x=>menu===source||from&&x.camera.view===from.view&&
              (from.view==='map'||x.camera.inertial===from.inertial));
            while(menu.options.length&&menu.options[menu.options.length-1].value.startsWith('use-'))menu.remove(menu.options.length-1);
            choices.forEach((x,i)=>menu.add(new Option(x.name,'use-'+i)));
          };
          menu.onfocus=menu.onpointerdown=populate;
          menu.oninput=()=>{
            if(menu.value==='saved')return;
            const snapshot=menu.value?structuredClone(choices[Number(menu.value.slice(4))].camera):null;
            if(menu===source){
              from=snapshot;
              if(!from||from.view!==to?.view||from.view!=='map'&&from.inertial!==to?.inertial)to=null;
            }else to=snapshot;
            refresh();
          };
        }
        refresh();
      }
      card.read=()=>({name:title.value,offset:start.valueAsNumber,duration:timing.value==='freeze'?0:span.valueAsNumber,
        step:timing.value==='step'?stride.valueAsNumber:+direction.value*(Math.abs(stride.valueAsNumber)||1),
        ...(!frames.disabled&&{frameCount:frames.valueAsNumber}),from,to,transition:transition?.value??'smooth',
        ...(from&&turns&&{turns:turns.valueAsNumber,...(!axis.disabled&&{turnAxis:axis.value})})});
      card.summary=(clip,fps)=>{
        if(!clip){leg.textContent='';return;}
        const {count,first,last,shot}=clip;
        const slope=shot.transition==='linear'?1:shot.transition==='smooth'?1.5:2;
        const spacing=shot.frameCount?1/(count-1):Math.min(1,Math.abs(shot.step)*1000/Math.abs(last-first));
        const alias=shot.turns&&Math.abs(shot.turns)*spacing*slope>=.5;
        leg.textContent=count.toLocaleString()+' frames · '+(count/fps).toFixed(2)+' s playback'+
          (count>1&&first===last?' · Clock held':'')+
          (alias?' · Add frames to avoid a turn looking reversed or stationary.':'');
      };
      function copy(reverse){
        try{
          const value=reverse?reverseShot(card.read()):shotSettings(card.read());
          value.name+=reverse?' · Return':' · Copy';
          const input=addShot(value,card);
          changed();input.focus();input.select();
        }catch(e){status.textContent=e.message;}
      }
      action(card,'Duplicate',()=>copy(false));
      action(card,'Add return shot',()=>copy(true));
      const inspect=end=>{
        if(!previewPlan||controller)return;
        const clip=previewPlan.clips[Array.from(clips.children).indexOf(card)];
        if(!clip)return;
        preview.open=true;
        selectFrame(clip.index+(end?clip.count:1));
        preview.scrollIntoView({block:'nearest'});
        previewFrame();
      };
      action(card,'Preview start',()=>inspect(false));
      action(card,'Preview end',()=>inspect(true));
      action(card,'Move up',()=>{if(card.previousElementSibling){clips.insertBefore(card,card.previousElementSibling);changed();}});
      action(card,'Move down',()=>{if(card.nextElementSibling){clips.insertBefore(card.nextElementSibling,card);changed();}});
      action(card,'Remove shot',()=>{card.remove();changed();});
      return title;
    }
    action(timeline,'+ Add shot',()=>{
      try{
        const d=captureSettings(readCapture()),last=d.shots?.at(-1)??d;
        const offset=clips.childElementCount?reverseShot(last).offset:last.offset;
        addShot({name:'Shot '+(clips.childElementCount+1),offset,duration:last.duration,step:last.step,
          frameCount:last.frameCount,from:last.to??last.from});
        changed();
      }catch(e){status.textContent=e.message;}
    });
    make(timeline,'small','Offsets start at the viewer clock. Negative steps rewind. Each shot includes both endpoints. Freeze time to move the camera without advancing the scene.'+
      (options.cameraChoices?' Follow viewer uses active tracking or keyframes. Choosing a pose copies it into this shot.':''));
    readShots=()=>Array.from(clips.children,c=>c.read());
    function loadCapture(data){
      const settings={...captureDefaults,...data};
      for(const [k,n] of Object.entries(captureFields))if(n.type==='checkbox')n.checked=settings[k];else n.value=settings[k];
      clips.replaceChildren();
      for(const shot of settings.shots??[])addShot(shot);
      estimate();
    }
    const direct=field(pane,'Save directly to disk','fileStream','checkbox',false);
    direct.parentElement.hidden=!window.showSaveFilePicker;
    direct.disabled=!window.showSaveFilePicker;
    const keep=field(pane,'Keep a recovery copy in this browser','movieRecovery','checkbox',false);
    // Recovery includes private pixels. Never enable it from a saved draft.
    keep.autocomplete='off';
    keep.disabled=!globalThis.indexedDB;
    const status=make(pane,'small');status.setAttribute('role','status');
    // The scrubber is transient UI. Its position never becomes a capture
    // property, a playback seek, or a saved project edit.
    const preview=make(pane,'details',null,'of-block of-preview');
    make(preview,'summary','Frame preview');
    const thumbnail=make(preview,'canvas');
    thumbnail.hidden=true;thumbnail.width=thumbnail.height=1;
    thumbnail.setAttribute('aria-label','Rendered frame');
    const position=make(preview,'input');
    Object.assign(position,{type:'range',min:'1',max:'1',step:'1',value:'1'});
    position.setAttribute('aria-label','Preview frame slider');
    const bar=make(preview,'div',null,'of-preview-bar');
    const back=action(bar,'−1',()=>stepPreview(-1));
    back.setAttribute('aria-label','Previous frame');
    const jump=make(bar,'input');
    Object.assign(jump,{type:'text',inputMode:'numeric',value:'1'});
    jump.setAttribute('aria-label','Frame number');
    const next=action(bar,'+1',()=>stepPreview(1));
    next.setAttribute('aria-label','Next frame');
    const render=action(bar,'Preview frame',()=>previewing?controller.abort():previewFrame());
    const description=make(preview,'small');
    description.setAttribute('aria-live','polite');
    const saveFrame=action(preview,'Save frame PNG',()=>previewFrame(true));
    let frameReport;
    const inspectFrame=action(preview,'Inspect frame readouts…',()=>inspectReadoutsDialog(inspectFrame,options,frameReport));
    inspectFrame.hidden=true;
    make(preview,'small','Release the slider to preview. PNG uses the full output size. Pause the viewer for a repeatable start time.');
    let previewPlan,previewing=false,previewVersion=0;
    function discardPreview(){
      previewVersion++;
      frameReport=null;inspectFrame.hidden=true;
      thumbnail.hidden=true;
      sizeSurface(thumbnail,1,1);
    }
    preview.ontoggle=()=>{
      if(!preview.open){
        if(previewing)controller?.abort();
        discardPreview();
      }else if(!previewing&&previewPlan&&thumbnail.hidden)selectFrame(Number(jump.value));
    };
    function selectFrame(number){
      if(!previewPlan)return;
      const {frames}=previewPlan;
      const i=Math.max(1,Math.min(frames,Number.isSafeInteger(number)?number:1));
      position.value=jump.value=String(i);
      back.disabled=i===1;next.disabled=i===frames;
      const {clip,time}=presentationFrame(previewPlan,i);
      description.textContent=clip.name+' · '+i+' / '+frames+' · '+(time>0?'+':'')+time/1000+' s';
      previewVersion++;
      // Keep the slider under the pointer while replacing a rendered frame.
      thumbnail.style.visibility='hidden';
      frameReport=null;inspectFrame.hidden=true;
    }
    function configurePreview(plan){
      previewPlan=plan;
      position.hidden=jump.hidden=next.hidden=back.hidden=!plan||plan.frames===1;
      render.disabled=!previewing&&!plan;
      saveFrame.hidden=format.value!=='webm';
      saveFrame.disabled=previewing||!plan;
      if(!plan){
        discardPreview();description.textContent='Check the camera and timing settings first.';
        return;
      }
      position.max=String(plan.frames);
      selectFrame(Number(jump.value));
    }
    function stepPreview(delta){
      if(!previewPlan||controller)return;
      selectFrame(Number(position.value)+delta);previewFrame();
    }
    preview.oninput=preview.onchange=e=>e.stopPropagation();
    position.oninput=()=>selectFrame(Number(position.value));
    position.onchange=()=>previewFrame();
    jump.onkeydown=e=>{
      if(e.key==='Enter'){e.preventDefault();previewFrame();}
    };
    async function previewFrame(fullSize=false){
      if(!previewPlan||controller)return;
      const i=Number(jump.value);
      if(!Number.isSafeInteger(i)||i<1||i>previewPlan.frames){
        description.textContent='Choose a frame from 1 to '+previewPlan.frames+'.';return;
      }
      if(!fullSize||i!==Number(position.value))selectFrame(i);
      const version=previewVersion;
      previewing=true;
      controller=new AbortController();
      const {signal}=controller;
      const cancel=e=>{if(e.key==='Escape'){e.stopPropagation();e.preventDefault();controller?.abort();}};
      const surface=preview.ownerDocument.defaultView;
      surface.addEventListener('keydown',cancel,true);
      render.textContent='Cancel preview';
      launch.disabled=position.disabled=jump.disabled=back.disabled=next.disabled=saveFrame.disabled=true;
      choose(true);
      try{
        const data=captureSettings(readCapture());
        const scale=fullSize?1:Math.min(1,640/Math.max(data.width,data.height));
        data.width=Math.max(1,Math.round(data.width*scale));
        data.height=Math.max(1,Math.round(data.height*scale));
        let sampled;
        const png=await options.capture(data,{previewFrame:i,signal,onFrame:frame=>{sampled=frame;},progress:(_,count,time,name,phase)=>{
          if(version===previewVersion)description.textContent=phase+' · '+name+' · '+i+' / '+count+'\n'+new Date(time).toISOString().slice(0,-1).replace('T',' ')+' UTC';
        }});
        if(!preview.isConnected||version!==previewVersion||signal.aborted)return;
        frameReport=sampled;
        inspectFrame.hidden=!frameReport?.readouts;
        if(fullSize){
          download(png,'Nebula-Space-Systems-frame-'+i+'.png');
          description.textContent='Saved frame '+i+' · '+data.width+' × '+data.height;
          return;
        }
        const bitmap=await createImageBitmap(png);
        try{
          if(!preview.isConnected||version!==previewVersion||signal.aborted)return;
          sizeSurface(thumbnail,bitmap.width,bitmap.height);
          thumbnail.getContext('2d').drawImage(bitmap,0,0);
          thumbnail.style.visibility='visible';
          thumbnail.hidden=false;
        }finally{bitmap.close();}
      }catch(e){
        if(version===previewVersion)description.textContent=e.name==='AbortError'?'Preview canceled.':e.message;
      }finally{
        surface.removeEventListener('keydown',cancel,true);
        previewing=false;controller=null;render.textContent='Preview frame';
        launch.disabled=position.disabled=jump.disabled=false;
        render.disabled=saveFrame.disabled=!previewPlan;
        back.disabled=position.value==='1';next.disabled=position.value===position.max;
        choose(true);
      }
    }
    function estimate(){
      const d=readCapture(),movie=format.value==='webm';
      placement.parentNode.hidden=freePlacement.parentNode.hidden=placementNote.hidden=!d.annotations;
      inset.parentNode.hidden=!d.annotations||d.panelPlacement!=='frame'&&d.floatingPlacement!=='frame';
      timeline.hidden=!movie;
      keep.parentElement.hidden=!movie||keep.disabled;
      for(const key of ['fps','quality'])captureFields[key].parentNode.hidden=!movie;
      for(const key of ['offset','step','duration']){
        const input=captureFields[key];
        input.parentNode.hidden=movie?!!clips.childElementCount:key!=='offset';
      }
      if(movie)background.value='scene';
      background.disabled=movie;
      presets.value=Object.hasOwn(sizes,d.width+'x'+d.height)?d.width+'x'+d.height:'';
      let frames,budget;
      try{
        const plan=presentationPlan(captureSettings({...d,background:background.value}));
        frames=plan.frames;configurePreview(plan);
        budget=presentationBudget(d);
      }
      catch(e){if(!frames){configurePreview(null);for(const card of clips.children)card.summary(null);}status.textContent=e.message;return;}
      if(movie)Array.from(clips.children).forEach((card,i)=>card.summary(previewPlan.clips[i],d.fps));
      status.textContent=(movie?frames.toLocaleString()+' frames · '+(frames/d.fps).toFixed(2)+' s · ':'')+
        (budget.estimated/1048576).toFixed(1)+' MiB estimated for output and encoding, plus viewer buffers. '+
        (movie&&keep.checked?'Recovery stores each compressed frame locally. '+(direct.checked?'':'Download afterwards with Save frames. '):'')+
        (movie&&!keep.checked?(direct.checked?'Writes frames to the chosen file without retaining the movie. ':direct.disabled?'For long captures, use localhost in a browser with direct file access. ':'Choose direct save for long captures. '):'')+
        (options.comparison?'Uses this comparison clock. ':'')+'Apply pending view changes first.';
    }
    pane.addEventListener('input',estimate);
    presets.onchange=()=>{
      if(!presets.value)return;
      [width.value,height.value]=presets.value.split('x');estimate();notify();
    };
    loadOutput=d=>{
      collection=structuredClone(d.capturePresets??[]);
      listPresets();loadCapture(d.capture);
    };
    let controller,jobs=[],lastJob;
    const copies=make(pane,'details',null,'of-block');
    make(copies,'summary','Movie recovery');
    make(copies,'small','Copies include the rendered imagery and readouts. They stay in this browser at this address until you remove them or storage is cleared. Save important results to a file.');
    const pick=field(copies,'Recovery copy','recovery-id','select','');
    const progress=make(copies,'progress');
    progress.setAttribute('aria-label','Stored movie frames');
    progress.style.width='100%';
    const info=make(copies,'small');
    const storedSize=bytes=>bytes<1048576?Math.ceil(bytes/1024)+' KiB':(bytes/1048576).toFixed(1)+' MiB';
    const space=make(copies,'small');
    async function showSpace(){
      if(!globalThis.navigator?.storage?.estimate)return;
      try{
        const {usage,quota}=await navigator.storage.estimate();
        if(Number.isFinite(quota-usage))space.textContent='About '+Math.max(0,(quota-usage)/1048576).toFixed(0)+' MiB available to this site. Storage is shared with projects and results.';
      }catch{}
    }
    const range=make(copies,'div',null,'of-pair');
    const first=field(range,'First frame','firstFrame','number',1,{step:1,required:false});
    const last=field(range,'Last frame','lastFrame','number',1,{step:1,required:false});
    const current=()=>jobs.find(r=>r.id===pick.value);
    const refresh=action(copies,'Refresh copies',()=>reload());
    const resume=action(copies,'Resume',()=>run('resume'));
    const save=action(copies,'Save frames',()=>run('save'));
    const remove=action(copies,'Delete copy',async()=>{
      const row=current();if(!row||controller)return;
      if(!(pane.ownerDocument?.defaultView??window).confirm('Delete the recovery copy of '+row.name+' with '+row.count+' saved frames?'))return;
      try{await removeMovie(row.id);await reload();}
      catch(e){status.textContent=e.message;}
    });
    make(copies,'small','Resume uses the saved timeline and settings. Restore the original viewer, inputs and size. Live weather and catalogs may change. Trend traces rebuild from resumed samples. Save frames works without the original viewer.');
    function choose(preserve=false){
      const row=current();
      resume.disabled=!!controller||!row||row.count===row.total;
      save.disabled=!!controller||!row?.count;
      remove.disabled=!!controller||!row;
      refresh.disabled=pick.disabled=!!controller;
      range.hidden=first.disabled=last.disabled=!row?.count;
      progress.hidden=!row;
      if(!row){info.textContent='No saved movies here.';return;}
      progress.max=row.total;progress.value=row.count;
      if(preserve!==true){first.value=1;last.value=row.count;}
      info.textContent=row.name+' · '+row.count+' of '+row.total+' frames · '+storedSize(row.bytes)+' · '+row.kind+
        ' · viewer '+row.width+' × '+row.height+' · output '+row.outputWidth+' × '+row.outputHeight+' · '+row.fps+' fps · clock '+new Date(row.startTime).toISOString();
    }
    let generation=0;
    async function reload(prefer=pick.value){
      const serial=++generation;
      try{
        const list=await savedMovies();
        if(serial!==generation)return;
        jobs=list;pick.replaceChildren();showSpace();
        for(const row of jobs)pick.add(new Option(row.name+' · '+row.kind+' · '+row.count+'/'+row.total+' · '+new Date(row.updated).toLocaleString(),row.id));
        pick.value=jobs.some(r=>r.id===prefer)?prefer:jobs[0]?.id??'';
        choose();
      }catch(e){info.textContent=e.message;}
    }
    pick.onchange=choose;
    copies.ontoggle=()=>{if(copies.open&&!controller)reload();};
    copies.hidden=!globalThis.indexedDB;
    choose();
    function download(blob,name){
      const a=make(pane,'a');a.href=URL.createObjectURL(blob);a.download=name;a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    }
    const launch=action(pane,'Export viewer',()=>controller?controller.abort():run('new'));
    async function run(mode){
      if(controller)return;
      const row=current(),fresh=mode==='new',saveOnly=mode==='save';
      if(!fresh&&!row)return;
      const recovery=fresh?format.value==='webm'&&keep.checked&&!keep.disabled:row.id;
      const bounds={first:first.valueAsNumber,last:last.valueAsNumber};
      if(saveOnly&&(!Number.isSafeInteger(bounds.first)||!Number.isSafeInteger(bounds.last)||bounds.first<1||bounds.first>bounds.last||bounds.last>row.count)){
        status.textContent='Choose a completed frame range between 1 and '+row.count+'.';
        return;
      }
      let writable;
      const surface=pane.ownerDocument?.defaultView??window;
      const escape=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();controller?.abort();}};
      try{
        const d=captureSettings(fresh?readCapture():{format:'webm'});
        controller=new AbortController();launch.textContent='Cancel export';
        resume.disabled=save.disabled=remove.disabled=refresh.disabled=pick.disabled=true;
        lastJob=fresh?null:row.id;
        const name='Nebula-Space-Systems.'+d.format;
        surface.addEventListener('keydown',escape,true);
        if(direct.checked&&!direct.disabled){
          const handle=await surface.showSaveFilePicker({suggestedName:name});
          writable=await handle.createWritable();
        }
        const signal=controller.signal;
        if(signal.aborted)throw new DOMException('Presentation canceled.','AbortError');
        const result=saveOnly?await saveMovie(row.id,{...bounds,signal,writable,progress:(i,n)=>{
          status.textContent='Saving '+Math.min(n,i+1)+' / '+n;
        }}):await options.capture(d,{signal,writable,recovery,status:text=>status.textContent=text,
          onCheckpoint:job=>{
            lastJob=job.id;
            progress.hidden=false;progress.max=job.total;progress.value=job.count;
            if(job.count&&(job.count===1||job.count===job.total||job.count%10===0))
              info.textContent=job.count+' of '+job.total+' frames stored · '+storedSize(job.bytes)+' · about '+storedSize(job.bytes*job.total/job.count)+' projected from completed frames.';
          },
          progress:(i,n,t,title,phase)=>{
            status.textContent=(title?title+' · ':'')+(phase??'Rendering')+' '+Math.min(n,i+1)+' / '+n+' · '+new Date(t).toISOString();
          }});
        if(result instanceof Blob)download(result,name);
        status.textContent=result?.id?'All '+result.count+' frames are in Movie recovery. Choose Save frames to download.':
          'Export complete.'+(recovery&&!saveOnly?' A recovery copy is available.':'');
      }catch(error){
        if(writable)try{await writable.abort();}catch{}
        status.textContent=(error.name==='AbortError'?'Export canceled.':error.message)+(lastJob&&!saveOnly?' See Movie recovery for saved frames.':'');
      }finally{
        surface.removeEventListener('keydown',escape,true);
        controller=null;launch.textContent='Export viewer';
        if(recovery&&lastJob){copies.open=true;await reload(lastJob);}
        else choose();
      }
    }
  }
  function readCapture(){
    const d=Object.fromEntries(Object.entries(captureFields).map(([k,n])=>[k,n.type==='number'?n.valueAsNumber:n.type==='checkbox'?n.checked:n.value]));
    const shots=readShots();
    if(shots.length)d.shots=shots;
    return d;
  }
  const liveGeo=options.live||options.liveGeometry;
  const pinArea=liveGeo&&group('Pinned spacecraft');
  let fleets=[],pinChoices={},loadPins,loadFleetStyles,readFleetStyles,addFleetStyle,fleetFilter,updateGroups,catalogUpdated;
  function pinLabel(id){
    const key=id.slice(6);
    const label=options.pins?.rows.get(key)?.[1];
    return (label?label+' · ':'')+'NORAD '+key;
  }
  function targetsFor(d){
    const choices={};
    const row=options.selection?.();
    if(row&&noradKey('norad:'+row[0]))choices['norad:'+row[0]]='Pin '+row[1]+' · '+row[0];
    const include=id=>{if(noradKey(id))choices[id]??=pinLabel(id);};
    for(const p of d.paths??[])include(p.target);
    for(const b of d.blocks??[]){include(b.subject);include(b.panel?.object);for(const s of b.panel?.series??[])include(s.subject);}
    for(const g of d.geometry??[]){include(g.origin);include(g.source);}
    return choices;
  }
  if(pinArea){
    const sky=!!options.sky;
    const tip=make(pinArea,'small','Pins keep their NORAD IDs as you change selection. Search or paste IDs below.');
    const work=make(pinArea,'div',null,'of-pin-edit');
    work.oninput=e=>e.stopPropagation();
    const search=field(work,'Find in catalog','pin-search','search','',{placeholder:'Name or NORAD ID'});
    const orbit=field(work,'Orbit class','pin-orbit','select');
    const type=field(work,'Object type','pin-type','select');
    orbit.add(new Option('Any orbit',''));
    for(const key of [...Object.keys(catalogColors),'unknown'])orbit.add(new Option(key,key));
    for(const [key,title] of Object.entries({'':'Any type',payload:'Payload','rocket-body':'Rocket body',debris:'Debris',unknown:'Unknown'}))type.add(new Option(title,key));
    const owner=field(work,'Owner','pin-owner','select'),purpose=field(work,'Purpose','pin-purpose','select');
    function facets(match={}){
      for(const [n,k,all] of [[owner,'owner','Any owner'],[purpose,'purpose','Any purpose']]){
        const selected=match[k]??n.value;
        n.replaceChildren(new Option(all,''),...(options.groupFacets?.(k)??[]).map(([id,title])=>new Option(title,id)));
        n.value=selected;
        if(selected&&!n.value)n.add(new Option(selected+' · unavailable',selected,true,true));
      }
    }
    const filters=()=>({query:search.value.trim(),orbit:orbit.value,type:type.value,owner:owner.value,purpose:purpose.value});
    const matches=field(work,'Matches','pin-matches','select');
    const pager=make(work,'div',null,'of-pair');
    const prev=action(pager,'Previous',()=>lookup(page-1)),next=action(pager,'Next',()=>lookup(page+1));
    const found=make(work,'small');
    let page=0,sequence=0,timer;
    async function lookup(n){
      if(!options.findObjects)return;
      const request=++sequence;
      includeMatch.disabled=all.disabled=true;
      try{
        const result=await options.findObjects({...filters(),page:n});
        if(sequence!==request)return;
        page=result.page;
        matches.replaceChildren(...result.items.map(({name,id})=>new Option(name+' · '+id,id)));
        const end=result.first+result.items.length;
        found.textContent=end?(result.first+1)+'–'+end+' of '+result.total.toLocaleString():'No matches';
        prev.disabled=!page;next.disabled=end>=result.total;
        pager.hidden=result.total<=result.items.length;
        includeMatch.disabled=all.disabled=!end;
        all.textContent='Add all '+result.total.toLocaleString()+' matches';
      }catch(e){if(request===sequence)found.textContent=e.message;}
    }
    search.oninput=()=>{invalidatePreview();sequence++;clearTimeout(timer);includeMatch.disabled=all.disabled=true;timer=setTimeout(()=>lookup(0),170);};
    orbit.oninput=type.oninput=owner.oninput=purpose.oninput=()=>{invalidatePreview();clearTimeout(timer);lookup(0);};
    search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();clearTimeout(timer);lookup(0);}};
    const buttons=make(work,'div',null,'of-pair');
    const includeMatch=action(buttons,'Add match',()=>include(matches.value));
    const current=action(buttons,'Add selection',()=>include(options.selection?.()?.[0]));
    const all=action(work,'Add all matches',async()=>{
      const request=sequence,prior=members.value;
      all.disabled=true;
      try{
        const ids=await options.findObjects({...filters(),idsOnly:true});
        if(request!==sequence||follow.checked)return;
        if(prior!==members.value){feedback.textContent='List changed during search. Try again.';return;}
        members.value=[...new Set([...prior.split(/[\s,;]+/).filter(Boolean),...ids])].join(', ');
        summary();
      }catch(e){if(request===sequence)feedback.textContent=e.message;}
      finally{if(request===sequence)all.disabled=false;}
    });
    all.disabled=true;
    all.title='Add all matching IDs across all pages once. Saved lists keep this membership until edited.';
    const members=field(work,'NORAD IDs','pin-ids','textarea','',{rows:3,placeholder:'25544, 20580'});
    const count=make(work,'small');
    const controls=make(work,'div');
    const saved=field(controls,'Saved groups','pin-groups','select');
    const name=field(controls,'Group name','pin-name','text','',{placeholder:'New group'});
    const follow=field(controls,'Follow catalog','pin-auto','checkbox',false);
    const hint=make(controls,'small');
    let reviewed=null,reviewId=0;
    const preview=action(controls,'Preview membership',async()=>{
      const ticket=++reviewId;
      const prior=fleets.find(g=>g.name===saved.value)?.members??[];
      preview.disabled=true;
      try{
        const result=await options.groups.preview(filters());
        if(ticket!==reviewId)return;
        reviewed=result;
        members.value=result.members.join(', ');
        summary();
        const delta=membershipChange(prior,result.members);
        detail(report,'Preview',result.members.length,delta);
      }catch(e){if(ticket===reviewId)feedback.textContent=e.message;}
      finally{if(ticket===reviewId)preview.disabled=false;}
    });
    const report=make(controls,'div');report.setAttribute('role','status');
    const automatic=make(controls,'div');automatic.setAttribute('role','status');
    function detail(parent,title,n,delta){
      const {added,removed}=delta;
      const line=make(parent,'details');
      make(line,'summary',title+' · '+n.toLocaleString()+' members · +'+added.length+' / −'+removed.length);
      line.ontoggle=()=>{
        if(!line.open||line.childElementCount>1)return;
        for(const [label,items] of [['Added',added],['Removed',removed]])if(items.length){
          const list=field(line,label+' IDs','group-delta','textarea',items.join(', '),{rows:2,readOnly:true});
          list.setAttribute('aria-label',label+' IDs');
        }
        if(!added.length&&!removed.length)make(line,'small','No membership changes.');
      };
    }
    function invalidatePreview(){
      reviewId++;reviewed=null;preview.disabled=false;
      if(follow.checked)summary();
    }
    follow.oninput=()=>{invalidatePreview();summary();};
    options.groups?.watch(state=>{
      automatic.replaceChildren();
      if(!state.automatic)return;
      if(state.error){
        make(automatic,'small',state.error,'of-warning');
        const retry=action(automatic,'Retry group update',async()=>{
          retry.disabled=true;
          try{await options.groups.refresh();}
          catch(e){if(retry.isConnected)feedback.textContent=e.message;}
          finally{retry.disabled=false;}
        });
        return;
      }
      if(state.pending){make(automatic,'small','Updating catalog groups…');return;}
      make(automatic,'small','Following '+state.automatic+' saved '+(state.automatic===1?'search':'searches')+' · catalog '+state.version);
      for(const c of state.changes)detail(automatic,c.name,c.total,c);
    });
    const manage=make(controls,'div',null,'of-pair');
    const feedback=make(work,'small');feedback.setAttribute('role','status');
    const run=fn=>()=>{try{feedback.textContent='';fn();}catch(e){feedback.textContent=e.message;}};
    const ids=()=>follow.checked?reviewed?.members??[]:
      liveFleets([{name:'Pins',members:members.value.trim().split(/[\s,;]+/).filter(Boolean)}])[0].members;
    function include(id){
      if(!id)return;
      members.value=[...new Set([...members.value.split(/[\s,;]+/).filter(Boolean),id])].join(', ');
      summary();
    }
    function summary(){
      feedback.textContent='';
      report.replaceChildren();
      const auto=follow.checked;
      members.readOnly=auto;
      buttons.hidden=auto;all.hidden=auto||controls.hidden;
      preview.hidden=!auto;
      hint.textContent=auto?'The filters above replace this group’s list on every catalog update. Preview before saving. Uncheck to freeze the current IDs.':'Fixed list. Enable Follow catalog to save a search instead.';
      let n=0;
      try{if(members.value.trim())n=ids().length;}catch(e){feedback.textContent=e.message;}
      count.textContent=auto&&!reviewed?'Preview the current filters to update the list.':n?n.toLocaleString()+' unique ID'+(n===1?'':'s'):auto?'No current matches. This group will follow future updates.':'Choose a spacecraft or paste a list.';
      const usable=auto?!!reviewed:n>0;
      pinText.disabled=axes.disabled=n!==1;link.disabled=n!==1&&n!==2;editPath.disabled=!usable;
      link.textContent=n===2?'Link pair':'Link to observer';
      save.disabled=!usable;if(styleGroup)styleGroup.disabled=!usable;
    }
    function repopulate(key=''){
      saved.replaceChildren(new Option('New list',''),...fleets.map(g=>new Option(g.name+' · '+g.members.length+(g.match?' · Auto':''),g.name)));
      saved.value=key;remove.disabled=!saved.value;
    }
    function commit(group,extra){
      if(root.querySelector(':invalid'))throw Error('Finish the highlighted settings before editing pins.');
      const d=read();
      if(group){
        d.fleets=[...fleets.filter(g=>g.name!==group.name),group];
      }
      if(extra?.target)d.paths=[...d.paths??[],extra];
      else if(extra?.text!=null){d.textVisible=true;d.blocks=[...d.blocks??[],extra];}
      else if(extra)d.geometry=[...d.geometry??[],extra];
      apply(d,group?.name);
    }
    function apply(d,key){
      const next=displaySettings(d,liveGeo,sky?'sky':options.projection?.());
      options.change(next);
      load(next,options.projection?.()==='ride');
      repopulate(key);if(key)saved.oninput();feedback.textContent='Saved in this view.';
    }
    const groupSpec=()=>{
      const title=name.value.trim();
      if(!title)throw Error('Name the group so you can reuse it.');
      if(title!==saved.value&&fleets.some(g=>g.name===title))throw Error('Choose the existing group to update its members.');
      if(follow.checked&&!reviewed)throw Error('Preview the membership first.');
      return {name:title,members:ids(),...(follow.checked&&{match:reviewed.match})};
    };
    const save=action(manage,'Save group',run(()=>commit(groupSpec())));
    const styleGroup=options.live&&action(controls,'Style group',run(()=>{
      const group=groupSpec();
      commit(group);
      addFleetStyle('fleet:'+group.name);
    }));
    const remove=action(manage,'Remove group',run(()=>{
      const d=read();
      if(d.paths?.some(p=>p.target==='fleet:'+saved.value))throw Error('Change or remove paths using this group first.');
      if(d.fleetStyles?.some(p=>p.target==='fleet:'+saved.value))throw Error('Change or remove the group marker rules first.');
      if(d.fleetFilter==='fleet:'+saved.value)throw Error('Show all groups under Group markers before removing this group.');
      d.fleets=fleets.filter(g=>g.name!==saved.value);apply(d);name.value='';members.value='';summary();
    }));
    saved.oninput=()=>{
      const g=fleets.find(g=>g.name===saved.value);
      reviewId++;preview.disabled=false;follow.checked=!!g?.match;
      reviewed=g?.match?g:null;
      if(g?.match){
        const q=g.match;search.value=q.query;orbit.value=q.orbit;type.value=q.type;facets(q);
        clearTimeout(timer);lookup(0);
      }
      name.value=g?.name??'';members.value=g?.members.join(', ')??'';remove.disabled=!g;summary();
    };
    const actions=make(work,'div',null,'of-pair');
    const editPath=action(actions,'Pin path',run(()=>{
      const group=follow.checked||ids().length>1?groupSpec():null;
      commit(group,{target:group?'fleet:'+group.name:'norad:'+ids()[0],head:'name'});
      pathSection.open=true;cards.lastElementChild.querySelector('[name=path-target]').focus();
    }));
    const axes=action(actions,'Pin axes',run(()=>{
      commit(null,{kind:'axes',origin:'norad:'+ids()[0]});
      geoArea.open=true;shapes.lastElementChild.querySelector('[name=geo-frame]').focus();
    }));
    editPath.classList.add('of-pin-path');
    const pinText=action(work,'Pin readout',run(()=>{
      commit(null,{subject:'norad:'+ids()[0],text:'{name}  ·  #{id}\n{altitude|1} km  ·  {speed|2} km/s'});
      text.open=true;list.lastElementChild.querySelector('[name=blockText]').focus();
    }));
    pinText.title='Use one ID to show its data even when the selection changes.';
    const links=make(work,'div',null,'of-pair');
    const link=action(links,'Link to observer',run(()=>{
      const [a,b]=ids();
      commit(null,{kind:'distance',origin:'norad:'+a,source:b?'norad:'+b:'@observer'});
      geoArea.open=true;shapes.lastElementChild.querySelector('[name=geo-color]').focus();
    }));
    action(links,'Clear list',()=>{saved.value='';saved.oninput();});
    axes.title='Use one ID for spacecraft axes.';
    link.title='Use one ID to connect to the observer or two IDs to connect spacecraft.';
    members.oninput=summary;
    const status=make(pinArea,'small');status.setAttribute('role','status');
    const retry=action(pinArea,'Retry catalog',()=>options.pins.refresh());
    const cancel=action(pinArea,'Cancel lookup',()=>options.pins.cancel());
    retry.hidden=cancel.hidden=true;
    options.pins?.watch(s=>{
      const warning=s.error||s.missing.length&&('Unavailable · '+s.missing.slice(0,6).join(', ')+(s.missing.length>6?' …':''))||'';
      pinArea.querySelector('summary').textContent='Pinned spacecraft'+(s.total?' · '+s.loaded+'/'+s.total:'')+(warning?' · Check pins':'');
      status.textContent=warning||(s.pending?'Loading '+s.processed+' of '+s.total:s.total?'Catalog elements loaded.':'');
      retry.hidden=s.pending||!warning;cancel.hidden=!s.pending;
    });
    pinArea.ontoggle=()=>{
      if(!pinArea.open)return;
      facets();
      current.disabled=!options.selection?.();
      lookup(0);
    };
    loadPins=(d,ride)=>{
      reviewId++;reviewed=null;follow.checked=false;preview.disabled=false;
      fleets=d.fleets??[];pinChoices=targetsFor(d);
      editPath.hidden=ride;
      tip.textContent='Pins keep their NORAD IDs as you change selection. '+(ride?'Style a group of nearby satellites, enter one ID for axes or two for a link.':'Paste several IDs and name a group to plot all their paths.');
      repopulate();name.value=members.value='';current.disabled=!options.selection?.();summary();
    };
    catalogUpdated=()=>{
      // A catalog replacement invalidates unsaved previews. Leave filters
      // and typed group names intact. Saved searches are updated separately.
      if(follow.checked){
        const g=fleets.find(g=>g.name===saved.value);
        if(g?.match&&reviewed&&JSON.stringify(g.match)===JSON.stringify(reviewed.match)){
          reviewId++;preview.disabled=false;
        }else invalidatePreview();
      }
      if(pinArea.open){
        clearTimeout(timer);facets();lookup(page);
      }
    };
    updateGroups=next=>{
      const selected=saved.value;
      fleets=next;repopulate(selected);facets();
      if(selected&&follow.checked&&reviewed){
        const g=fleets.find(g=>g.name===selected);
        if(g?.match&&JSON.stringify(reviewed.match)===JSON.stringify(g.match)){
          reviewed=g;members.value=g.members.join(', ');summary();
        }else invalidatePreview();
      }
      for(const select of root.querySelectorAll('[name=fleet-target],[name=fleet-filter],[name=fleet-add-target],[name=path-target]')){
        for(const option of select.options){
          if(!option.value.startsWith('fleet:'))continue;
          const g=fleets.find(group=>group.name===option.value.slice(6));
          if(g)option.textContent=select.name==='path-target'?'Group · '+g.name+' ('+g.members.length+')':g.name+' · '+g.members.length.toLocaleString();
        }
      }
      for(const n of cards.children)n.estimateWork?.();
      root.querySelector('[name=fleet-inspect]')?.dispatchEvent(new Event('input'));
    };
  }
  if(options.live){
    const area=group('Group markers');
    const head=area.querySelector('summary');
    fleetFilter=field(area,'Isolate','fleet-filter','select');
    fleetFilter.title='Limit catalog markers and their trails to members of a saved group. Orbit class filters still apply.';
    fleetFilter.oninput=()=>tidy();
    make(area,'small','Later rules win for each property. Individual marker overrides win last. Paths and readouts stay independent.');
    const cards=make(area,'div'),pick=field(area,'Saved group','fleet-add-target','select');
    const append=action(area,'＋ Add group rule',()=>addFleetStyle(pick.value));
    const newGroup=action(area,'Find or create a group',()=>{
      pinArea.open=true;pinArea.querySelector('[name=pin-search]').focus();
    });
    const inspect=field(area,'Inspect NORAD ID','fleet-inspect','search','',{placeholder:'e.g. 25544'});
    const report=make(area,'small');report.setAttribute('role','status');
    inspect.oninput=e=>{e.stopPropagation();preview();};
    inspect.onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
    function preview(){
      const id=inspect.value.trim();
      if(!noradKey('norad:'+id)){report.textContent=id?'Use a positive integer ID.':'Enter an ID to see which rules win.';return;}
      const {sources,style,steps,excluded}=explainCatalogMarker({fleets,objects:individual,fleetStyles:readFleetStyles(),fleetFilter:fleetFilter.value},id);
      const source=k=>sources[k]?.startsWith('fleet:')?sources[k].slice(6):sources[k]?.startsWith('norad:')?'individual':
        options.sky?'sky settings':options.projection?.()==='ride'&&lighting.checked&&k==='color'?'sunlight':'orbit class';
      report.textContent=(steps.length?steps.length+' matching override'+(steps.length===1?'':'s'):'No matching overrides')+
        ' · '+(excluded?'Outside isolated group':(style.visible?'Shown':'Hidden')+(sources.visible!=='default'?' by '+source('visible'):''))+
        ' · Color '+(style.color?style.color+' from ':'')+source('color')+
        ' · Size '+(style.size!=null?style.size+' px from ':'')+source('size');
    }
    function tidy(){
      const count=cards.childElementCount;
      head.textContent='Group markers'+(count?' · '+count:'')+(fleetFilter.value?' · Only '+fleetFilter.value.slice(6):'');
      for(const [i,n] of Array.from(cards.children).entries()){
        n.up.disabled=i===0;n.down.disabled=i===count-1;
        n.order.textContent='Rule '+(i+1);
      }
      preview();
    }
    function create(rule){
      const card=make(cards,'div',null,'of-block');
      card.order=make(card,'small');
      const target=field(card,'Group','fleet-target','select');
      for(const item of pick.options)target.add(new Option(item.textContent,item.value));
      target.value=rule.target;
      const enabled=field(card,'Apply rule','fleet-enabled','checkbox',rule.enabled!==false);
      const visible=field(card,'Visibility','fleet-visible','select');
      for(const [v,k] of [['','Inherit'],['true','Show'],['false','Hide']])visible.add(new Option(k,v));
      visible.value=rule.visible===undefined?'':String(rule.visible);
      const tint=field(card,'Override color','fleet-tint','checkbox',!!rule.color);
      const color=field(card,'Color','fleet-color','color',rule.color??'#ffb35c');
      const resize=field(card,'Override diameter','fleet-resize','checkbox',rule.size!=null);
      const size=field(card,'Diameter · px','fleet-size','number',rule.size??8,{min:.1});
      const message=make(card,'small');
      function refresh(){
        color.parentNode.hidden=!tint.checked;
        size.parentNode.hidden=size.disabled=!resize.checked;
        message.textContent=!tint.checked&&!resize.checked&&!visible.value?'No changes. Set a property or remove this rule.':'';
      }
      card.oninput=refresh;refresh();
      card.read=()=>({target:target.value,enabled:enabled.checked,
        ...(visible.value&&{visible:visible.value==='true'}),...(tint.checked&&{color:color.value}),...(resize.checked&&{size:size.valueAsNumber})});
      card.up=action(card,'Move up',()=>{cards.insertBefore(card,card.previousElementSibling);tidy();notify();});
      card.down=action(card,'Move down',()=>{cards.insertBefore(card.nextElementSibling,card);tidy();notify();});
      action(card,'Remove rule',()=>{card.remove();tidy();notify();});
      return target;
    }
    readFleetStyles=()=>Array.from(cards.children,c=>c.read()).filter(s=>s.color||s.size!=null||s.visible!==undefined);
    addFleetStyle=target=>{
      area.open=true;
      const rule=create({target,color:'#ffb35c'});
      tidy();notify();rule.focus();
    };
    pick.oninput=e=>e.stopPropagation();
    root.addEventListener('input',()=>{if(area.open)preview();});
    area.ontoggle=()=>{if(area.open)preview();};
    loadFleetStyles=(d,ride)=>{
      fleetFilter.title=ride?'Limit nearby catalog markers and their trails. The spacecraft model remains visible.':'Limit catalog markers and their trails to members of a saved group. Other filters still apply.';
      pick.replaceChildren(...fleets.map(g=>new Option(g.name+' · '+g.members.length.toLocaleString(),'fleet:'+g.name)));
      fleetFilter.replaceChildren(new Option('All groups',''),...Array.from(pick.options,o=>new Option(o.textContent,o.value)));
      fleetFilter.value=d.fleetFilter??'';
      fleetFilter.parentNode.hidden=!fleets.length;
      pick.parentNode.hidden=append.hidden=!fleets.length;
      newGroup.textContent=fleets.length?'Find or create a group':'Create a group in Pinned spacecraft';
      cards.replaceChildren();for(const rule of d.fleetStyles??[])create(rule);
      inspect.value=options.selection?.()?.[0]??'';tidy();
    };
  }
  const geoArea=(options.graph||liveGeo)&&group('Vectors & geometry');
  if(liveGeo)make(geoArea,'small','Choose a pinned origin or follow the current selection. '+(options.sky?
    'A link to you appears as a ring above the elevation mask.':'Use Display presets to share guides across views.'));
  else if(geoArea&&options.sky)make(geoArea,'small','Geometry follows the sky observer and elevation mask. Links to the observer appear as rings. A new sky pane starts without Earth layers. Load saved geometry from Display presets.');
  const shapes=geoArea&&make(geoArea,'div');
  function addGeometry(data){
    const spec={...geometryDefaults,...data},graph=options.graph;
    const box=make(shapes,'div',null,'of-block'),controls={};
    const objects={},devices={},protectedObjects={},vectors={...vectorChoices},frames={...geometryFrames},conditions={'':'Always'};
    if(liveGeo){
      Object.assign(objects,liveOrigins,pinChoices,targetsFor({geometry:[spec]}));
    }
    if(liveGeo)for(const [id,d] of Object.entries(liveDrivers))if(d.event)conditions[id]=d.label;
    if(liveGeo&&options.projection?.()==='ride')Object.assign(frames,liveFrames('@selected','ride'));
    for(const n of graph?.items.values()??[]){
      if(n.record||n.point||n.id==='earth')objects[n.id]=n.name;
      if(n.device||n.chain||n.op==='rfAntenna')devices[n.id]=n.name;
      if(n.record?.[16]?.attitudeProgram?.schedule?.slew?.zones?.length)protectedObjects[n.id]=n.name;
      if(n.type==='vector')vectors[n.id]=n.name;
      if(n.op==='namedFrame')frames['named:'+n.id]=n.name;
      if(n.type==='condition'||n.type==='interval')conditions[n.id]=n.name;
    }
    function control(key,label,type,attrs){
      return controls[key]=field(box,label,'geo-'+key,type,spec[key],attrs);
    }
    function choices(n,values,value){
      n.replaceChildren(...Object.entries(values).map(([id,title])=>new Option(title,id)));
      if(Object.hasOwn(values,value))n.value=value;
    }
    function pick(key,label,values){
      const n=control(key,label,'select');
      choices(n,values,spec[key]);return n;
    }
    control('visible','Draw','checkbox');
    const kinds={...geometryKinds};
    if(liveGeo){delete kinds.device;delete kinds.zone;kinds.distance='Distance link';}
    const kind=pick('kind','Geometry',kinds);
    const mode=pick('beamMode','3D sensor display',{auto:'Volume and footprint',footprint:'Surface footprint only',volume:'Beam volume only'});
    const tint=control('statusTint','Color by pointing status','checkbox');
    const obstructions=control('obstructions','Outline obstructions','checkbox');
    const origin=pick('origin','Origin',{}),frame=pick('frame','Frame',frames);
    const routeLabels=field(box,'Include route number in labels','geo-routeLabels','checkbox',spec.routeLabels);
    const routeTint=field(box,'Color by active route','geo-routeTint','checkbox',!!spec.routeColors);
    const palette=make(box,'div',null,'of-route-palette');
    let paletteId,stops=[];
    function updateRoutes(chain){
      routeTint.parentElement.hidden=routeLabels.parentElement.hidden=!chain;
      palette.hidden=!chain||!routeTint.checked;
      if(!chain||paletteId===origin.value)return;
      paletteId=origin.value;
      palette.replaceChildren();
      const colors=spec.routeColors??routePalette;
      stops=chain.paths.map((path,i)=>{
        const n=field(palette,'Route '+(i+1),'geo-routeColor','color',colors[i%colors.length]);
        n.title=path.nodes.map(id=>objects[id]??id).join(' → ');
        return n;
      });
      make(palette,'small','Priority order. A color effect can override these colors.');
    }
    routeTint.oninput=()=>updateRoutes(graph?.items.get(origin.value)?.chain);
    const guard=pick('zoneId','Constraint',{}),alarm=control('alarmColor','At or below reserve','color');
    const source=pick('source','Direction',{}),second=pick('secondary','Second direction',vectors);
    const when=pick('when','Show when',conditions);
    const km=control('km','Guide length · km','number',{min:.001});
    const rangeBox=make(box,'div'),range={...rangeDefaults,...spec.range};
    const bearing=field(rangeBox,'Start bearing · °','geo-bearing','number',range.startDeg,{min:-360,max:360});
    const sweep=field(rangeBox,'Signed sweep · °','geo-sweep','number',range.sweepDeg,{min:-360,max:360});
    const edges=field(rangeBox,'Draw sector sides','geo-edges','checkbox',range.edges);
    const levels=field(rangeBox,'Inner rings · %','geo-levels','text',range.levels.join(', '),{placeholder:'25, 50, 75'});
    const ringUnit=field(rangeBox,'Label units','geo-ringUnit','select');
    choices(ringUnit,{km:'Kilometres',m:'Metres',nmi:'Nautical miles'},range.unit);
    const ringDigits=field(rangeBox,'Decimal places','geo-ringDigits','number',range.digits,{step:1,max:8});
    function updateRange(){
      rangeBox.hidden=kind.value!=='range';
      for(const n of [bearing,sweep,levels,ringUnit,ringDigits])n.disabled=rangeBox.hidden;
      edges.parentElement.hidden=Math.abs(sweep.valueAsNumber)===360;
    }
    sweep.oninput=updateRange;
    make(rangeBox,'small','True north is 0°. Positive sweeps turn clockwise. Leave inner rings blank for just the outer radius.');
    const surface=field(box,'Follow WGS84 surface','geo-surface','checkbox',spec.surface??(!data&&!options.sky));
    surface.title='Project Earth-centered ECEF coordinates onto the ellipsoid and trace arcs along it.';
    const geodesic=field(box,'Shortest geodesics · WGS84','geo-geodesic','checkbox',spec.geodesic);
    const coordinates=field(box,'Coordinate entry','geo-coordinates','select');
    choices(coordinates,{degrees:'Latitude, longitude · °',xyz:'ECEF X, Y, Z · km'},'degrees');
    const vertices=control('vertices','X, Y, Z offsets · km per line','textarea',{rows:5,placeholder:'0, 0, 0\n200, 100, 0\n200, -100, 0'});
    vertices.value=spec.vertices.map(v=>v.join(', ')).join('\n');
    const closed=control('closed','Close outline','checkbox');
    const measure=field(box,'Show on outline','geo-measure','select');
    choices(measure,{none:'Caption only',length:'Length / perimeter',area:'Area',both:'Length and area if closed'},spec.measure??'both');
    const measureUnit=field(box,'Survey units','geo-measureUnit','select');
    choices(measureUnit,{km:'Kilometers',m:'Meters',nmi:'Nautical miles'},spec.measureUnit??'km');
    const measureDigits=field(box,'Decimal places','geo-measureDigits','number',spec.measureDigits??2,{step:1,max:8});
    const survey=make(box,'small',null,'of-survey');
    survey.setAttribute('role','status');
    const downloadSurvey=action(box,'Export survey CSV',()=>{
      try{
        const csv=surveyCSV(measureSurface(geometrySettings(box.read())));
        const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
        Object.assign(document.createElement('a'),{href:url,download:'WGS84-survey.csv'}).click();
        setTimeout(()=>URL.revokeObjectURL(url),5000);
      }catch(error){survey.textContent=error.message;}
    });
    let degreesInput=false,storedPoints,storedText;
    function putVertices(points){
      storedPoints=points;
      storedText=vertices.value=points.map(v=>degreesInput?surfaceCoordinates(v).map(n=>Number(n.toFixed(12))).join(', '):v.join(', ')).join('\n');
      vertices.parentElement.firstChild.textContent=degreesInput?'Latitude, longitude · degrees per line':'X, Y, Z offsets · km per line';
      vertices.placeholder=degreesInput?'38.9, -77.1\n45.5, -73.6':'0, 0, 0\n200, 100, 0\n200, -100, 0';
    }
    function readVertices(){
      if(storedPoints&&storedText===vertices.value)return storedPoints;
      return vertices.value.trim().split(/\r?\n/).filter(line=>line.trim()).map((line,i)=>{
        const row=line.trim().split(/\s*,\s*|\s+/).map(s=>s===''?NaN:Number(s));
        if(row.length!==(degreesInput?2:3)||!row.every(Number.isFinite))
          throw Error('Point '+(i+1)+' needs '+(degreesInput?'latitude and longitude in degrees.':'X, Y and Z in km.'));
        return degreesInput?surfaceVertex(...row):row;
      });
    }
    function surveyMode(){
      return !surface.parentElement.hidden&&surface.checked&&geodesic.checked;
    }
    function refreshSurvey(){
      const active=surveyMode();
      geodesic.parentElement.hidden=surface.parentElement.hidden||!surface.checked;
      for(const n of [coordinates,measure,measureUnit,measureDigits])n.parentElement.hidden=!active;
      survey.hidden=downloadSurvey.hidden=!active;
      measureDigits.disabled=!active;
      vertices.disabled=kind.value!=='polyline';
      // Keep unfinished coordinates for the next edit without validating
      // or converting them while another guide type is selected.
      if(vertices.disabled)return;
      vertices.setCustomValidity('');
      const latLon=active&&coordinates.value==='degrees';
      if(latLon!==degreesInput){
        try{
          const points=readVertices();
          if(latLon)points.forEach(surfaceCoordinates);
          degreesInput=latLon;putVertices(points);
          vertices.setCustomValidity('');
        }catch(error){
          coordinates.value=degreesInput?'degrees':'xyz';
          vertices.setCustomValidity(error.message);
          survey.textContent=error.message;downloadSurvey.disabled=true;
          return;
        }
      }
      if(!active)return;
      measure.querySelector('option[value="area"]').disabled=!closed.checked;
      if(!closed.checked&&measure.value==='area')measure.value='both';
      downloadSurvey.disabled=true;
      try{
        const points=readVertices();
        if(points.length<(closed.checked?3:2)){
          survey.textContent='Enter '+(closed.checked?'three':'two')+' or more points, or start in the scene.';return;
        }
        const settings=geometrySettings({kind:'polyline',origin:'earth',frame:'ECEF',surface:true,geodesic:true,
          vertices:points,closed:closed.checked,measureUnit:measureUnit.value,measureDigits:measureDigits.valueAsNumber});
        const report=measureSurface(settings);
        survey.textContent=(report.closed?'Perimeter and area · ':'Length · ')+surveyText(report,{...settings,measure:'both'});
        downloadSurvey.disabled=false;
      }catch(error){survey.textContent=error.message;}
    }
    const draw=action(box,'Edit points in scene…',async()=>{
      try{
        problem.textContent='';
        await editInScene(draw,options.vertexScene,box.read(),result=>{
          if(result.kind==='polyline'){putVertices(result.vertices);refreshSurvey();}
          else{
            km.value=result.km;
            if(result.kind==='cone')degrees.value=result.degrees;
            rotation.set(result.rotation);
            if(result.kind==='angle')secondaryRotation.set(result.secondaryRotation);
          }
          box.dispatchEvent(new Event('input',{bubbles:true}));
        });
      }catch(error){problem.textContent=error.message;}
    });
    const problem=make(box,'small');problem.setAttribute('role','alert');
    const caption=control('caption','Caption','text');
    const degrees=control('degrees','Half-angle · °','number',{min:.001,max:179.999});
    function offsetFields(key,title){
      const area=make(box,'details'),summary=make(area,'summary',title);
      make(area,'small','Right-handed rotation about a local axis. The source continues to update. Only the drawing changes.');
      const turn=field(area,'Rotation · °','geo-'+key+'-degrees','number',0,{min:''});
      const axis=['X','Y','Z'].map((a,i)=>field(area,'Axis '+a,'geo-'+key+'-'+a,'number',i===2?1:0,{min:''}));
      function refresh(){
        const value=turn.valueAsNumber;
        summary.textContent=title+(value?' · '+Number(value.toFixed(4))+'°':'');
      }
      function set(value){
        turn.value=value?.degrees??0;
        axis.forEach((n,i)=>n.value=value?.axis[i]??(i===2?1:0));
        refresh();
      }
      action(area,'Reset rotation',()=>{set();notify();});
      set(spec[key]);turn.oninput=refresh;
      return {show(visible){
        area.hidden=!visible;
        for(const n of [turn,...axis])n.disabled=!visible;
      },set,read(d){
        if(!area.hidden&&turn.valueAsNumber!==0)d[key]={axis:axis.map(n=>n.valueAsNumber),degrees:turn.valueAsNumber};
      }};
    }
    const rotation=offsetFields('rotation','Rotation in frame');
    const secondaryRotation=offsetFields('secondaryRotation','Second arm rotation');
    const color=control('color','Line color','color');
    const width=control('width','Stroke · px','number',{min:.01});
    const opacity=control('opacity','Opacity · %','number',{max:100});
    const label=control('label','Show labels','checkbox');
    const note=make(box,'small');
    const ride=field(box,'Ride-along','geo-ride','select');
    choices(ride,{'':'Off',scene:'Actual positions',diagram:'Centered diagram'},spec.ride?.mode??'');
    const span=field(box,'Diagram span · km','geo-span','number',spec.ride?.spanKm??3600,{min:0});
    const depth=field(box,'Hide behind spacecraft','geo-occlude','checkbox',spec.ride?.occlude??false);
    depth.title='Compare strokes and arrows with the rendered model. Captions stay readable above the scene.';
    const only=field(box,'Only in ride','geo-only','checkbox',spec.ride?.only??false);
    const rideHint=make(box,'small');
    const liveRide=liveGeo&&options.projection?.()==='ride';
    if(liveRide)choices(ride,{scene:'Actual positions',diagram:'Centered diagram'},spec.ride?.mode??'scene');
    function updateRide(){
      depth.parentElement.hidden=true;
      if(liveGeo&&!liveRide){
        ride.parentElement.hidden=span.parentElement.hidden=rideHint.hidden=true;
        only.parentElement.hidden=!spec.ride?.only;
        only.parentElement.firstChild.textContent='Hide outside ride';
        return;
      }
      const n=liveRide?(origin.value==='@selected'?{record:true,name:'the selected satellite'}:null):graph.items.get(origin.value);
      const vehicle=kind.value==='device'?graph.items.get(equipmentParent(n)):n;
      if(liveRide&&!vehicle)ride.value='scene';
      const diagram=ride.value==='diagram';
      depth.parentElement.hidden=!!options.comparison||ride.value!=='scene';
      for(const option of ride.options)if(option.value==='diagram')option.disabled=!diagram&&!vehicle?.record;
      span.disabled=span.parentElement.hidden=!diagram;
      rideHint.hidden=!ride.value;
      only.parentElement.hidden=liveRide||!ride.value;
      rideHint.textContent=diagram?!vehicle?.record?'Choose a spacecraft or spaceborne instrument for this diagram.':
        'While riding '+vehicle.name+', the shorter edge spans this many km. The diagram rotates with the camera and stays centered at any zoom.':
        'Earth blocks distant geometry. Hide behind spacecraft clips strokes against the rendered model. Labels stay on top.';
      if(n?.op==='rfAntenna')rideHint.textContent+=' Enable antenna contours to show their Earth intersection.';
    }
    ride.oninput=updateRide;
    if(options.comparison){
      ride.parentElement.hidden=true;
      rideHint.textContent='';rideHint.hidden=span.parentElement.hidden=true;
      only.parentElement.hidden=!spec.ride;
      only.parentElement.firstChild.textContent='Exclude from this comparison';
    }
    const effects=make(box,'details',null,'of-guide-effects'),summary=make(effects,'summary');
    make(effects,'small',liveGeo?'Values use the spacecraft at the origin, then the other endpoint or current selection, relative to your observer. Negative range rate means approaching.':
      'Effects run from top to bottom. Rotations compose in order. Later size and color values replace earlier ones. All required events must pass. Gates follow the viewer clock.');
    const stack=make(effects,'div');
    function refreshEffects(){
      const rows=Array.from(stack.children);
      summary.textContent='Data effects'+(rows.length?' · '+rows.length:'');
      effects.hidden=false;
      rows.forEach((row,i)=>row.refresh(i,rows.length));
    }
    function addEffect(data={}){
      const row=make(stack,'div',null,'of-block'),nodes={};
      const add=(key,title,type,value,attrs)=>nodes[key]=field(row,title,'geo-effect-'+key,type,data[key]??value,attrs);
      const select=(key,title,values,value)=>{
        const n=add(key,title,'select');
        choices(n,values,data[key]??value);return n;
      };
      const equipment=()=>kind.value==='device'&&graph.items.get(origin.value);
      const effect=select('effect','Effect',geometryEffects,equipment()?.op==='rfAntenna'?'opacity':'color');
      const driver=add('id','Workbench value','select');
      const unit=add('unit','Display units','select');
      const low=add('low','Input low','number',0,{min:''}),high=add('high','Input high','number',1,{min:''});
      const ramp=select('ramp','Interpolation',{linear:'Linear',smooth:'Smooth',steps:'Discrete bands',threshold:'Split at midpoint'},'linear');
      add('bands','Bands','number',5,{min:2,step:1});
      add('from','Low color','color','#62d8ed');add('to','High color','color','#ff965a');
      const [a,b]=effectRange(effect.value);
      const min=add('min','Output low','number',a),max=add('max','Output high','number',b);
      const match=action(row,'Match input angles',()=>{
        const values=matchedBounds();
        if(!values)return;
        [min.value,max.value]=values;
        ramp.value='linear';refreshEffects();notify();
      });
      const basicAxes={X:[1,0,0],Y:[0,1,0],Z:[0,0,1]};
      const axis=data.axis??basicAxes.Z;
      const which=Object.keys(basicAxes).find(k=>basicAxes[k].every((x,i)=>x===axis[i]))??'custom';
      const direction=select('direction','About axis',{X:'Frame X',Y:'Frame Y',Z:'Frame Z',custom:'Custom XYZ'},which);
      const components=['X','Y','Z'].map((k,i)=>add('axis'+k,'Axis '+k,'number',axis[i],{min:''}));
      add('digits','Significant figures','number',5,{min:1,max:15,step:1});
      add('period','Pulse period · s','number',2);
      if(!liveGeo)select('time','Sample at',{clock:'Viewer clock',epoch:'Scenario epoch',start:'Scenario start'},'clock');
      const gate=select('when','Apply when',conditions,'');
      add('invert','Outside condition','checkbox',false);
      select('missing','Missing value',{base:'Keep previous style',muted:'Muted gray',hide:'Hide geometry'},'base');
      const accepts=n=>n.type===graph.objects.get(kind.value==='device'?equipmentParent(equipment()):origin.value)?.type;
      const inputs=liveGeo?null:graphicInputEditor(row,graph.objects,data.inputMap,'Calculation inputs','geo-input',
        accepts,'Origin or instrument parent',(id,to)=>{
          let count=0;
          for(const other of stack.children)if(other!==row&&other.assign(id,to))count++;
          return count;
        });
      row.assign=(id,to)=>inputs?.assign(id,to);
      const condition=liveGeo?null:graphicConditionEditor(row,graph.objects,data.whenMap,'Condition','geo-gate',accepts,
        'Origin or instrument parent',inputs.read,refreshEffects);
      const tip=make(row,'small');
      let native='',previous='',angular=false;
      function matchedBounds(){
        if(!angular)return;
        const scale=conversionFactor(unit.value||native,'deg');
        const a=low.valueAsNumber*scale,b=high.valueAsNumber*scale;
        if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a||effect.value==='aperture'&&!(a>0&&b<180))return;
        return [a,b];
      }
      function syncMatch(){
        const cone=effect.value==='aperture';
        match.hidden=!angular||!(cone||guideRotationEffect(effect.value));
        if(match.hidden)return;
        match.disabled=!matchedBounds();
        match.title=match.disabled?(cone?'Set increasing input bounds strictly between 0° and 180°.':'Set increasing input bounds.'):
          'Copy these limits to the outputs in degrees and switch to linear interpolation. Values outside the limits still clamp.';
      }
      const event=()=>['visible','highlight','pulse'].includes(effect.value);
      function show(key,on){
        const n=nodes[key];n.disabled=n.parentElement.hidden=!on;
      }
      function scales(target){
        native=driver.value&&!event()?(liveGeo?liveDrivers[driver.value].unit:graph.unit(driver.value))??'':'';
        const opts={'':'Native · '+(native||'unitless')};
        const compatible=native?compatibleUnits(native):[];
        angular=compatible.includes('deg');
        for(const u of compatible)if(u&&u!==native)opts[u]=u;
        if(target===native&&native)opts[native]=native;
        choices(unit,opts,target);
        previous=unit.value||native;
        show('unit',!event()&&unit.options.length>1);
      }
      function drivers(target){
        const values={};
        if(liveGeo)for(const [id,d] of Object.entries(liveDrivers))if(!!d.event===event())values[id]=d.label;
        for(const n of graph?.objects.values()??[])if(n.op&&(event()?['condition','interval'].includes(n.type):n.type==='scalar'))
          values[n.id]=n.name||n.id;
        choices(driver,values,target);
        driver.parentElement.firstChild.textContent=(liveGeo?'Live':'Workbench')+(event()?' event':' value');
        if(target!==driver.value)domain();
      }
      function domain(){
        if(event())return;
        const d=liveGeo?liveDrivers[driver.value]:angularDomain(graph.objects.get(driver.value));
        if(!d)return;
        low.value=d.low;high.value=d.high;
      }
      row.refresh=(index,count)=>{
        const key=effect.value,scale=!event()&&key!=='label',turn=guideRotationEffect(key);
        const range=turn||['width','length','opacity','aperture'].includes(key);
        syncMatch();
        show('direction',turn);
        for(const k of ['axisX','axisY','axisZ'])show(k,turn&&direction.value==='custom');
        for(const name of ['low','high','ramp'])show(name,scale);
        show('bands',scale&&ramp.value==='steps');
        show('from',key==='color');show('to',key==='color'||key==='highlight');
        nodes.to.parentElement.firstChild.textContent=key==='highlight'?'Highlight color':'High color';
        show('min',range);show('max',range);
        if(range){
          const suffix={width:'px',opacity:'%',length:'km'}[key]??'°';
          min.parentElement.firstChild.textContent='At low · '+suffix;
          max.parentElement.firstChild.textContent='At high · '+suffix;
          for(const n of [min,max]){
            n.min=turn?'':0;
            n.max=key==='opacity'?100:key==='aperture'?180:'';
          }
        }
        show('period',key==='pulse');show('digits',key==='label');show('invert',!!gate.value);
        const separate=condition?.update(gate.value);
        inputs?.update(markerInputs(graph.objects,driver.value,separate?null:gate.value),'',[condition.detached()]);
        const device=equipment(),rf=device?.op==='rfAntenna';
        const lengthOption=Array.from(effect.options).find(o=>o.value==='length');
        if(lengthOption)lengthOption.text=kind.value==='range'?'Outer radius':'Guide length';
        for(const o of effect.options)o.disabled=o.value!==key&&!supportsGeometryEffect(kind.value,o.value,device);
        for(const o of nodes.missing.options)if(o.value==='muted')o.disabled=rf&&nodes.missing.value!=='muted';
        tip.textContent=!supportsGeometryEffect(kind.value,key,device)||rf&&nodes.missing.value==='muted'?
          (rf?'Choose visibility, opacity or pulse with keep or hide fallback.':'Choose a different effect for this kind of geometry.'):
          !driver.value?'Create a Workbench '+(event()?'condition or interval':'scalar')+' first.':
          key==='label'&&!label.checked?'Enable Show labels above to display the value.':
          key==='length'&&kind.value==='range'?'Changes the outer ground radius in km. Inner rings follow proportionally.':
          key==='length'?'Changes guide scale only. Physical pointing and range are preserved.':
          turn?'Right-handed degrees in '+frame.value+'. Applied after the fixed offset and earlier turns. Only the guide rotates.':
          key==='aperture'?'Replaces the displayed half-angle. Both outputs must be above 0° and below 180°.':
          key==='visible'?'Hidden when this event is false.':'';
        up.disabled=index===0;down.disabled=index===count-1;
      };
      effect.oninput=()=>{
        drivers(driver.value);scales(unit.value);
        [min.value,max.value]=effectRange(effect.value);
        refreshEffects();
      };
      unit.oninput=()=>{
        const next=unit.value||native;
        if(next&&previous)for(const n of [low,high])if(Number.isFinite(n.valueAsNumber))
          n.value=Number((n.valueAsNumber*conversionFactor(previous,next)).toPrecision(12));
        previous=next;syncMatch();
      };
      low.oninput=high.oninput=syncMatch;
      driver.oninput=()=>{domain();scales('');refreshEffects();};
      ramp.oninput=gate.oninput=direction.oninput=refreshEffects;
      row.read=()=>{
        const d={};
        for(const [key,n] of Object.entries(nodes))if(!n.disabled&&key!=='direction'&&!key.startsWith('axis'))
          d[key]=n.type==='checkbox'?n.checked:n.type==='number'?n.valueAsNumber:n.value;
        if(guideRotationEffect(d.effect))d.axis=basicAxes[direction.value]?.slice()??components.map(n=>n.valueAsNumber);
        const map=inputs?.read();if(map)d.inputMap=map;
        const whenMap=condition?.read();if(whenMap)d.whenMap=whenMap;
        return d;
      };
      const move=before=>{stack.insertBefore(row,before);refreshEffects();notify();};
      const up=action(row,'Move up',()=>move(row.previousElementSibling));
      const down=action(row,'Move down',()=>move(row.nextElementSibling.nextElementSibling));
      action(row,'Duplicate effect',()=>{const copy=addEffect(row.read());stack.insertBefore(copy,row.nextElementSibling);refreshEffects();notify();});
      action(row,'Remove effect',()=>{row.remove();refreshEffects();notify();});
      drivers(data.id);scales(data.unit);
      return row;
    }
    action(effects,'＋ Add effect',()=>{const row=addEffect();refreshEffects();row.querySelector('select').focus();notify();});
    for(const entry of spec.effects??[])addEffect(entry);
    label.oninput=refreshEffects;
    function update(){
      const k=kind.value,device=k==='device',link=k==='distance',axes=k==='axes';
      const zone=k==='zone';
      const ring=k==='range';
      const centers=ring?Object.fromEntries(Object.entries(objects).filter(([id])=>id!=='earth')):objects;
      choices(origin,device?devices:zone?protectedObjects:centers,origin.value||spec.origin||Object.keys(objects).find(id=>id.startsWith('sat:')));
      updateRange();
      if(liveGeo){
        choices(frame,liveFrames(origin.value,options.projection?.()),frame.value||spec.frame);
        choices(second,liveVectors(origin.value),second.value||spec.secondary);
      }
      guard.parentElement.hidden=alarm.parentElement.hidden=!zone;
      if(zone){
        const zones=graph.items.get(origin.value)?.record?.[16]?.attitudeProgram?.schedule?.slew?.zones??[];
        const options={'':'All constraints'};
        for(const [i,z] of zones.entries())options[z.uid??i+1]=(z.name||z.source)+(z.mode==='contain'?' · Keep in':' · Keep out');
        choices(guard,options,origin.value===spec.origin?spec.zoneId:'');
      }
      origin.parentElement.firstChild.textContent=device?'Equipment':link?'From':ring?'Center object':'Origin';
      const targets=liveGeo?Object.fromEntries(Object.entries(objects).filter(([id])=>id!==origin.value)):objects;
      choices(source,link?targets:liveGeo?liveVectors(origin.value):vectors,source.value||spec.source);
      source.parentElement.firstChild.textContent=link?'To':k==='plane'?'Normal':'Direction';
      const selected=device&&graph.items.get(origin.value),sensor=selected?.device;
      updateRoutes(selected?.chain);
      const rf=selected?.op==='rfAntenna';
      for(const n of [mode,tint,obstructions])n.parentElement.hidden=!sensor;
      color.parentElement.hidden=rf||axes;
      width.parentElement.firstChild.textContent=rf?'Map stroke · px':'Stroke · px';
      opacity.parentElement.firstChild.textContent=rf?'Map opacity · %':'Opacity · %';
      label.parentElement.firstChild.textContent=rf?'Label map contours':'Show labels';
      frame.parentElement.hidden=device||link||zone||ring;
      second.parentElement.hidden=k!=='angle';
      const custom=k==='polyline';
      surface.parentElement.hidden=!custom||origin.value!=='earth'||frame.value!=='ECEF';
      refreshSurvey();
      const orient=rotatableGuide(k);
      rotation.show(orient);secondaryRotation.show(k==='angle');
      draw.textContent=orient?'Edit guide in scene…':'Edit points in scene…';
      draw.hidden=problem.hidden=!(custom||orient)||!options.vertexScene;
      for(const n of [vertices,closed])n.parentElement.hidden=!custom;
      caption.parentElement.hidden=!custom&&!device&&!zone&&!ring;
      source.parentElement.hidden=device||axes||custom||zone||ring;
      km.parentElement.hidden=device&&!sensor||link||custom||sensor&&mode.value==='footprint';
      km.parentElement.firstChild.textContent=ring?'Outer radius · km':sensor?'Unbounded ray guide · km':'Guide length · km';
      degrees.parentElement.hidden=k!=='cone';
      if(!options.comparison)updateRide();
      refreshEffects();
      note.textContent=ring?(origin.options.length?'WGS84 surface distance from the point below the object. This guide does not imply line of sight or coverage.':'Insert a location or spacecraft for the center.'):
        liveRide&&frame.value==='model'&&!link?'Follows the rendered model, including mount orientation and simulated attitude changes. These axes are illustrative.':
        zone?(origin.options.length?'The arrow follows the realized body axis. Signed clearance includes the angular reserve. Change the limits in the spacecraft slew plan.':'Define a keep-in or keep-out constraint in the spacecraft slew plan first.'):
        sensor?'Maps show the Earth intersection of spaceborne beams. Range and minimum elevation clip the footprint. A guide length applies only to rays without a range limit or Earth hit. Red indicates a blockage or unsettled pointing, amber means the target is outside the field.':
        rf?'Edit the antenna to set gain, contour levels and mount. Visibility, pulse and opacity effects apply to both the 3D pattern and map contours. Gain colors are preserved.':
        selected?.chain?'Shows the active route during qualified service. The map shows ground projections.':
        custom&&surveyMode()?'Shortest WGS84 legs. Closed areas use the smaller signed region in absolute value. Elevation and terrain are excluded. Enable labels to show measurements.':
        custom&&!surface.parentElement.hidden&&surface.checked?'Points project radially onto WGS84. Turn this off for free-space segments.':
        custom?'Offsets follow the selected frame, relative to the origin. Select Earth and ECEF for absolute Earth-fixed positions.':device?'Insert a sensor, antenna or chain first.':
        link?liveGeo?'Shows geometric range. The Earth can block the line. A range alone does not imply access.':'Use an access condition to restrict the line to valid contacts.':
        'Guide length sets display scale. Axis colors are X coral, Y green, Z blue. The map shows the ground projection.';
    }
    kind.oninput=update;
    frame.oninput=surface.oninput=geodesic.oninput=update;
    for(const input of [vertices,closed,coordinates,measure,measureUnit,measureDigits])input.oninput=refreshSurvey;
    mode.oninput=()=>{update();};
    origin.oninput=()=>{if(liveGeo||['device','zone','polyline'].includes(kind.value))update();else{refreshEffects();if(!options.comparison)updateRide();}};
    update();
    if(options.inspectGuide){
      const inspect=action(box,'Inspect effects…',()=>inspectGuideDialog(inspect,box.read,options,i=>{
        const entry=stack.children[i];
        if(!entry)return;
        effects.open=true;
        const field=entry.querySelector('[name=geo-effect-effect]');
        field?.focus({preventScroll:true});entry.scrollIntoView({block:'center'});
      }));
    }
    action(box,'Remove geometry',()=>{box.remove();notify();});
    box.read=()=>{
      const d={...geometryDefaults};
      rotation.read(d);secondaryRotation.read(d);
      if(!palette.hidden)d.routeColors=stops.map(n=>n.value);
      if(!routeLabels.parentElement.hidden&&routeLabels.checked)d.routeLabels=true;
      if(!surface.parentElement.hidden&&surface.checked)d.surface=true;
      if(surveyMode())Object.assign(d,{geodesic:true,measure:measure.value,measureUnit:measureUnit.value,measureDigits:measureDigits.valueAsNumber});
      if(ride.value)d.ride={mode:ride.value,...(only.checked&&{only:true}),...(ride.value==='diagram'&&{spanKm:span.valueAsNumber}),
        ...(ride.value==='scene'&&depth.checked&&{occlude:true})};
      if(stack.children.length)d.effects=Array.from(stack.children,row=>row.read());
      for(const [key,n] of Object.entries(controls))if(!n.parentElement.hidden)d[key]=n.type==='checkbox'?n.checked:n.type==='number'?n.valueAsNumber:n.value;
      if(kind.value==='polyline')d.vertices=readVertices();
      if(kind.value==='range'){
        d.frame='ECEF';
        d.range={startDeg:bearing.valueAsNumber,sweepDeg:sweep.valueAsNumber,edges:edges.checked,
          levels:levels.value.trim()?levels.value.trim().split(/[,\s]+/).map(Number):[],unit:ringUnit.value,digits:ringDigits.valueAsNumber};
      }
      return d;
    };
    return box;
  }
  if(geoArea)action(geoArea,'＋ Add geometry',()=>{addGeometry(liveGeo&&options.sky?{origin:'@selected',kind:'distance',source:'@observer'}:undefined).querySelector('select').focus();notify();});
  const pathSection=group('Propagated paths'),cards=make(pathSection,'div');
  make(pathSection,'small',options.sky?
    'Paths follow the observer at each sample. Rise and set mark geometric crossings of the elevation limit. Gaps in a route leave a break in the path.':
    'Pin several orbits or ground tracks. Named paths replace the default trace for the same object. The map always shows Earth-fixed ground tracks.');
  function pathEffectEditor(box,saved,quantities){
    const group=make(box,'details',null,'of-guide-effects of-path-effects'),title=make(group,'summary');
    make(group,'small','Style each segment at its own time. The last matching value wins for each property. All required events must pass.');
    const stack=make(group,'div'),graph=options.graph,events={};
    for(const n of graph?.items.values()??[])if(['condition','interval'].includes(n.type))events[n.id]=n.name;
    const sources={...quantities};delete sources[''];
    const kinds={...pathEffects};
    if(!Object.keys(events).length)delete kinds.visible;
    function refresh(){
      const rows=[...stack.children];
      title.textContent='Along-track effects'+(rows.length?' · '+rows.length:'');
      rows.forEach((row,i)=>row.order(i,rows.length));
    }
    function add(data={}){
      const row=make(stack,'div',null,'of-block'),nodes={};
      const fieldOf=(key,label,type,initial,attrs)=>nodes[key]=field(row,label,'path-effect-'+key,type,data[key]??initial,attrs);
      function populate(n,values,wanted){
        n.replaceChildren();
        for(const [key,name] of Object.entries(values))n.add(new Option(name,key));
        if(wanted!=null&&!Object.hasOwn(values,wanted))n.add(new Option('Missing · '+wanted,wanted));
        n.value=wanted??Object.keys(values)[0];
        return n;
      }
      const select=(key,label,values)=>populate(fieldOf(key,label,'select'),values,data[key]);
      const effect=select('effect','Change',kinds);
      const driver=fieldOf('id','Source','select');
      const accepts=n=>!!n.record;
      const inputs=graph&&graphicInputEditor(row,graph.objects,data.inputMap,'Source inputs','path-effect-input',accepts,'Each tracked spacecraft');
      const unit=fieldOf('unit','Input units','select');
      const low=fieldOf('low','Input low','number',0,{min:''}),high=fieldOf('high','Input high','number',1,{min:''});
      const ramp=select('ramp','Interpolation',{linear:'Linear',smooth:'Smooth',steps:'Discrete bands',threshold:'Split at midpoint'});
      fieldOf('bands','Bands','number',5,{min:2,step:1});
      fieldOf('from','Low color','color','#62d8ed');fieldOf('to','High color','color','#ff965a');
      const [a,b]=effectRange(effect.value);
      const min=fieldOf('min','Output low','number',a),max=fieldOf('max','Output high','number',b);
      const preview=make(row,'div',null,'of-path-swatch');
      preview.setAttribute('aria-hidden','true');
      const hint=make(row,'small');
      select('missing','Missing value',{base:'Keep previous style',muted:'Muted gray',hide:'Skip segment'});
      const when=select('when','Apply during',{'':'Always',...events});
      const gates=graph&&graphicInputEditor(row,graph.objects,data.whenMap,'Event inputs','path-effect-event',accepts,'Each tracked spacecraft');
      fieldOf('invert','Outside event','checkbox',false);
      function show(keys,enabled){
        for(const key of keys)nodes[key].disabled=nodes[key].parentElement.hidden=!enabled;
      }
      let native='',previous='';
      function scale(reset){
        const q=pathQuantities[driver.value];
        native=q?.unit??graph?.unit(driver.value)??'';
        const units={'':'Native'+(native?' · '+native:'')};
        if(native)for(const u of compatibleUnits(native))if(u&&u!==native)units[u]=u;
        populate(unit,units,reset?'':data.unit??'');
        previous=unit.value||native;
        if(reset){
          const bounds=q??angularDomain(graph?.objects.get(driver.value));
          low.value=bounds?.low??0;high.value=bounds?.high??1;
        }
      }
      const visible=()=>effect.value==='visible';
      function swatch(){
        if(visible())return;
        const spec={low:0,high:1,ramp:ramp.value,bands:+nodes.bands.value||2};
        const color=effect.value==='color',width=effect.value==='width',start=+min.value,end=+max.value;
        preview.replaceChildren();
        for(let i=0;i<=30;i++){
          const f=rampFraction(spec,i/30),value=(1-f)*start+f*end;
          const bar=make(preview,'i');
          if(color)bar.style.background=rampColor(nodes.from.value,nodes.to.value,f);
          else if(width)bar.style.height=100*value/Math.max(start,end,1e-6)+'%';
          else bar.style.opacity=value/100;
        }
      }
      function update(){
        const event=visible(),color=effect.value==='color',width=effect.value==='width';
        show(['unit'],!event&&unit.options.length>1);
        show(['low','high','missing','ramp'],!event);
        show(['bands'],!event&&ramp.value==='steps');
        show(['from','to'],color);show(['min','max'],width||effect.value==='opacity');
        show(['when'],!event&&!!Object.keys(events).length);
        show(['invert'],event||!!when.value);
        for(const [n,label] of [[min,'Low'],[max,'High']]){
          n.parentElement.firstChild.data=label+' output · '+(width?'px':'%');
          n.max=width?'':100;n.min=width?.01:0;
        }
        preview.hidden=event;
        inputs?.update(markerInputs(graph.objects,driver.value));
        gates?.update(markerInputs(graph.objects,event?'':when.value));
        hint.textContent=event?'Unknown event times stay hidden, including in outside mode.':
          (width?'Widths use screen pixels. ':color?'Event highlights take priority. ':'Percent of base opacity before fading. ')+
          'Reduce Max step for finer changes.';
        swatch();
      }
      effect.oninput=()=>{
        const values=visible()?events:sources;
        if(!Object.hasOwn(values,driver.value)){
          populate(driver,values);scale(true);
        }
        [min.value,max.value]=effectRange(effect.value);
        update();
      };
      driver.oninput=()=>{scale(true);update();};
      unit.oninput=()=>{
        const next=unit.value||native;
        if(previous&&next)for(const n of [low,high])if(Number.isFinite(n.valueAsNumber))
          n.value=Number((n.valueAsNumber*conversionFactor(previous,next)).toPrecision(12));
        previous=next;
      };
      ramp.oninput=when.oninput=update;
      for(const n of [min,max,nodes.from,nodes.to,nodes.bands])n.oninput=swatch;
      row.read=()=>{
        const out={};
        for(const [k,n] of Object.entries(nodes))if(!n.disabled)
          out[k]=n.type==='checkbox'?n.checked:n.type==='number'?n.valueAsNumber:n.value;
        const map=inputs?.read(),gate=gates?.read();
        if(map)out.inputMap=map;
        if(out.when&&gate)out.whenMap=gate;
        return out;
      };
      const move=before=>{stack.insertBefore(row,before);refresh();notify();};
      const up=action(row,'Move up',()=>move(row.previousElementSibling));
      const down=action(row,'Move down',()=>move(row.nextElementSibling.nextElementSibling));
      action(row,'Duplicate effect',()=>{const next=add(row.read());stack.insertBefore(next,row.nextElementSibling);refresh();notify();});
      action(row,'Remove effect',()=>{row.remove();refresh();notify();});
      row.order=(i,n)=>{up.disabled=!i;down.disabled=i===n-1;};
      populate(driver,visible()?events:sources,data.id);scale(!data.id);update();
      return row;
    }
    for(const s of saved??[])add(s);
    action(group,'＋ Add path effect',()=>{const row=add();refresh();row.querySelector('select').focus();notify();});
    refresh();
    return ()=>Array.from(stack.children,n=>n.read());
  }
  function addPath(data){
    const d={...pathDefaults,...data};
    const box=make(cards,'div',null,'of-block');
    const controls={};
    function option(header,key,values,host=box){
      const n=controls[key]=field(host,header,'path-'+key,'select','');
      for(const [value,name] of Object.entries(values))n.add(new Option(name,value));
      if(!Object.hasOwn(values,d[key]))n.add(new Option('Missing · '+d[key],d[key]));
      n.value=d[key];return n;
    }
    const targets={'@selected':'Follow selection'};
    if(liveGeo){
      Object.assign(targets,pinChoices,targetsFor({paths:[d]}));
      for(const g of fleets)targets['fleet:'+g.name]='Group · '+g.name+' ('+g.members.length+')';
    }
    if(options.graph)for(const t of options.graph.items.values())if(t.record||t.type==='group')targets[t.id]=(t.type==='group'?'Group · ':'')+t.name;
    const pair=()=>make(box,'div',null,'of-pair');
    function bind(host,key,label,type,attrs={}){
      return controls[key]=field(host,label,'path-'+key,type,d[key],attrs);
    }
    const row=pair();
    bind(row,'visible','Draw','checkbox');action(row,'Remove',()=>{box.remove();notify();});
    option('Track','target',targets);
    const head=option('Current position','head',{off:'Off',dot:'Dot',name:'Dot and name',id:'Dot and ID'});
    const headStyle=pair();
    bind(headStyle,'headRadius','Radius · px','number',{min:.01});
    bind(headStyle,'headColor','Dot color','color');
    head.onchange=()=>{headStyle.hidden=head.value==='off';};head.onchange();
    if(!options.sky)option('3D path','frame',{viewer:'Viewer frame',ECI:'Inertial · ECI',ECEF:'Earth fixed · ECEF',ground:'Ground track'});
    const spans=make(box,'div',null,'of-path-edges');
    const leftRow=make(spans,'div'),rightRow=make(spans,'div');
    const modes={orbits:'Revolutions',seconds:'Seconds',minutes:'Minutes',hours:'Hours',days:'Days',utc:'Fixed UTC'};
    const period=options.guidePeriod?.();
    const startMode=option('Start','units',{...modes,...(period&&{scenario:'Scenario start'})},leftRow);
    const endMode=option('End','futureUnits',{'':'Match start mode',...modes,...(period&&{scenario:'Scenario end'})},rightRow);
    const past=bind(leftRow,'past','Past','number'),future=bind(rightRow,'future','Future','number');
    const pathClock=()=>options.viewerTime?.()??period?.time??Date.now();
    function dateField(key,label){
      const row=make(key==='startUTC'?leftRow:rightRow,'div');
      const n=bind(row,key,label,'datetime-local',{min:'0001-01-01T00:00',max:'9999-12-31T23:59:59.999',step:.001});
      n.value=d[key]?.slice(0,-1)??'';
      action(row,'Use viewer time',()=>{
        n.value=new Date(Math.round(pathClock())).toISOString().slice(0,-1);
        n.dispatchEvent(new Event('input',{bubbles:true}));
      });
      return n;
    }
    const begin=dateField('startUTC','Start · UTC'),finish=dateField('endUTC','End · UTC');
    const spanHint=make(box,'small');
    function showSpan(){
      const left=startMode.value,right=endMode.value||left;
      const set=(input,utc,mode)=>{
        input.disabled=input.parentNode.hidden=mode==='utc'||mode==='scenario';
        utc.disabled=utc.parentNode.parentNode.hidden=mode!=='utc';
        utc.required=!utc.disabled;
      };
      set(past,begin,left);set(future,finish,right);
      endMode.options[0].textContent='Same · '+(left==='scenario'?'Scenario end':modes[left]);
      leftRow.className=past.disabled?'absolute':'';rightRow.className=future.disabled?'absolute':'';
      const fixed=mode=>mode==='utc'||mode==='scenario';
      spanHint.textContent=(fixed(left)&&fixed(right)?'This interval stays fixed as you move the clock.':
        fixed(left)||fixed(right)?'One edge follows the clock. No arc is drawn when the end precedes the start.':
        'Past and future follow this viewer’s clock.')+
        (left==='orbits'||right==='orbits'?' Each spacecraft uses its nominal orbital period.':'');
    }
    startMode.addEventListener('input',showSpan);endMode.addEventListener('input',showSpan);showSpan();
    function readSpan(){
      return {units:startMode.value,futureUnits:endMode.value,
        startUTC:!begin.disabled&&begin.value?begin.value+'Z':'',endUTC:!finish.disabled&&finish.value?finish.value+'Z':''};
    }
    bind(box,'stepSeconds','Max step · s','number',{min:.001});
    bind(box,'tolerance','Error target · px','number',{min:.001});
    const estimate=make(box,'small',null,'of-path-estimate');
    estimate.setAttribute('role','status');
    estimate.title='Nominal work before curvature refinement, visibility gates and trajectory bounds. All paths in this view share the cache.';
    function estimateWork(){
      if(!controls.visible.checked){estimate.textContent='Path hidden.';return;}
      const target=controls.target.value,items=options.graph?.items;
      const item=items?.get(target)??fleets.find(g=>'fleet:'+g.name===target);
      const selected=options.selection?.();
      const record=id=>{
        if(id==='@selected')return selected??items?.get('sat:'+options.guidePeriod?.()?.selectedId)?.record;
        if(items)return items.get(id)?.record;
        const key=String(id).replace(/^norad:/,'');
        return options.pins?.rows.get(key)??(String(selected?.[0])===key?selected:null);
      };
      const rows=item?.members?item.members.filter(id=>!items||items.get(id)?.record).map(record):[record(target)];
      if(!rows.length){estimate.textContent='No spacecraft in this group.';return;}
      const spec={...readSpan(),past:+controls.past.value,future:+controls.future.value,
        stepSeconds:+controls.stepSeconds.value,ticks:!!controls.ticks?.checked};
      if(spec.ticks)spec.tickSeconds=+controls.tickSeconds.value;
      try{
        const q=estimatePathWork(spec,rows,{sky:options.sky,comparison:options.comparison,time:pathClock(),scenario:options.guidePeriod?.()});
        if(q.unknown===q.members){
          estimate.textContent=target==='@selected'?'Select a spacecraft to estimate the path.':
            q.members.toLocaleString()+' spacecraft · Load orbital elements to estimate work.';
          return;
        }
        if(!q.intervals){
          estimate.textContent='Empty interval at this viewer time. Set an end after the start.';
          return;
        }
        const bytes=q.nominalBytes<1048576?Math.ceil(q.nominalBytes/1024)+' KiB':(q.nominalBytes/1048576).toFixed(1)+' MiB';
        estimate.textContent=(q.members-q.unknown).toLocaleString()+' spacecraft · ~'+q.intervals.toLocaleString()+' steps'+
          (q.recorded?' + ~'+q.recorded.toLocaleString()+' recorded intervals':'')+
          (spec.ticks?' + ~'+q.ticks.toLocaleString()+' marks':'')+' · ~'+q.pages.toLocaleString()+' pages · '+bytes+' before refinement.'+
          (q.exceedsCache?' Above the '+q.cacheBytes/1048576+' MiB viewer cache. Pause for full detail.':'')+
          (q.unknown?' Missing elements for '+q.unknown.toLocaleString()+'.':'');
      }catch(e){estimate.textContent=e.message;}
    }
    box.estimateWork=estimateWork;
    const updateEstimate=action(box,'Refresh estimate',estimateWork);
    const hybrid=()=>{updateEstimate.hidden=past.disabled===future.disabled;};
    hybrid();startMode.addEventListener('input',hybrid);endMode.addEventListener('input',hybrid);
    box.addEventListener('input',e=>{
      if(/^path-(visible|target|units|futureUnits|startUTC|endUTC|stepSeconds|past|future)$/.test(e.target.name))estimateWork();
    });
    estimateWork();
    const quantities={'':'Past and future'};
    for(const [id,q] of Object.entries(pathQuantities))if(!q.sky||options.sky)quantities[id]=q.label;
    for(const n of options.graph?.objects.values()??[])if(n.op&&n.type==='scalar')quantities[n.id]='Workbench · '+n.name;
    function replaceChoices(select,driver){
      const original=select.value;
      select.replaceChildren(new Option('Keep named inputs',''));
      for(const [key,n] of markerInputs(options.graph.objects,driver))if(n.record)
        select.add(new Option(n.name,key));
      select.value=Array.from(select.options).some(o=>o.value===original)?original:'';
      select.parentNode.hidden=select.options.length<2;
    }
    const quantity=option('Color along path','quantity',quantities);
    const role=options.graph?option('Replace with tracked vehicle','memberInput',{'':'Keep named inputs'}):null;
    const pathInputs=options.graph&&graphicInputEditor(box,options.graph.objects,d.inputMap,'Path color inputs','path-input',n=>!!n.record);
    let eventInputs;
    const unit=option('Display unit','unit',{'':'Native'});
    const range=pair(),low=bind(range,'low','Minimum','number',{min:''}),high=bind(range,'high','Maximum','number',{min:''});
    const inks=pair(),from=bind(inks,'pastColor','Past','color'),to=bind(inks,'futureColor','Future','color');
    const ramp=option('Interpolation','ramp',{linear:'Linear',smooth:'Smooth',steps:'Discrete bands',threshold:'Split at midpoint'});
    const bands=bind(box,'bands','Number of bands','number',{min:2,step:1});
    const missing=option('Missing value','missing',{base:'Use time colors',muted:'Muted gray',hide:'Skip segment'});
    const guide=make(box,'small');
    let native,previous;
    function showScale(reset){
      const id=quantity.value,q=pathQuantities[id];
      native=q?.unit??(id?options.graph?.unit(id):'')??'';
      unit.replaceChildren(new Option('Native · '+(native||'unitless'),''));
      if(native)for(const name of compatibleUnits(native))if(name&&name!==native)unit.add(new Option(name,name));
      if(!reset&&d.unit){
        if(!Array.from(unit.options).some(o=>o.value===d.unit))unit.add(new Option(d.unit,d.unit));
        unit.value=d.unit;
      }
      previous=unit.value||native;
      if(reset){
        const bounds=q??angularDomain(options.graph?.objects.get(id));
        low.value=bounds?.low??0;high.value=bounds?.high??1;
      }
      unit.parentNode.hidden=!id||unit.options.length<2;
      range.hidden=low.disabled=high.disabled=ramp.parentNode.hidden=missing.parentNode.hidden=guide.hidden=!id;
      bands.parentNode.hidden=bands.disabled=!id||ramp.value!=='steps';
      controls.gradient.parentNode.hidden=!!id;
      from.parentNode.firstChild.data=id?'Low color':'Past';
      to.parentNode.firstChild.data=id?'High color':'Future';
      if(role){
        replaceChoices(role,id);
        role.onchange=()=>{
          pathInputs.update(markerInputs(options.graph.objects,id),role.value);
          guide.textContent=q?'Sampled separately on each trajectory.':role.value?
          'Recalculate the scalar for each vehicle at each sample. Set the event input separately below.':
          'Choose a tracked input or customize the inputs for this path color.';};
        role.onchange();
      }else guide.textContent='Sampled separately on each trajectory.';
    }
    quantity.oninput=()=>showScale(true);
    ramp.oninput=()=>{bands.parentNode.hidden=bands.disabled=ramp.value!=='steps';if(bands.disabled&&(!Number.isSafeInteger(bands.valueAsNumber)||bands.valueAsNumber<2))bands.value=5;};
    unit.oninput=()=>{
      const next=unit.value||native,ratio=conversionFactor(previous,next);
      for(const input of [low,high])if(Number.isFinite(input.valueAsNumber))input.value=Number((input.valueAsNumber*ratio).toPrecision(12));
      previous=next;
    };
    if(options.graph){
      const events={'':'None'};
      for(const obj of options.graph.items.values())if(['condition','interval'].includes(obj.type))events[obj.id]=obj.name;
      bind(box,'dataStyle','Follow marker data effects','checkbox');
      const event=option('Path event','highlight',events);
      const mode=option('Event display','eventMode',pathEventModes);
      const eventRole=option('Replace event input','highlightInput',{'':'Keep named inputs'});
      eventInputs=graphicInputEditor(box,options.graph.objects,d.highlightMap,'Path event inputs','event-input',n=>!!n.record);
      const color=bind(box,'highlightColor','Event color','color');
      const help=make(box,'small');
      eventRole.onchange=()=>{
        eventInputs.update(markerInputs(options.graph.objects,event.value),eventRole.value);
        help.hidden=!event.value;
        color.parentNode.hidden=!event.value||!mode.value.startsWith('highlight');
        help.textContent=(eventRole.value?
          'Each path uses its own event windows.':
          'Choose an event input to calculate separate windows for each path.')+
          (mode.value==='outside'||mode.value==='highlightOutside'?' Outside includes only times known to be false.':'');
      };
      mode.onchange=eventRole.onchange;
      event.onchange=()=>{
        mode.parentNode.hidden=!event.value;
        if(!event.value)mode.value='highlight';
        replaceChoices(eventRole,event.value);eventRole.onchange();
      };
      event.onchange();
    }
    const readEffects=pathEffectEditor(box,d.effects,quantities);
    const stroke=option('Stroke','dash',{solid:'Solid',future:'Dash future',dashed:'Dashed',dotted:'Dotted',custom:'Custom pattern'});
    const pattern=bind(box,'dashPattern','Dash & gap · px','text',{placeholder:'12 5 2 5'});
    const patternHelp=make(box,'small','Alternate dash and gap lengths in pixels. Repeat pairs for a longer pattern.');
    const offset=bind(box,'dashOffset','Offset · px','number',{min:''});
    const rate=bind(box,'dashRate','Dash travel · px/s','number',{min:'',step:'any'});
    const travel=make(box,'div',null,'of-dash-travel');
    const startPhase=bind(travel,'dashEpoch','Offset origin · UTC','datetime-local',{min:'0001-01-01T00:00',max:'9999-12-31T23:59:59.999',step:.001});
    startPhase.value=d.dashEpoch?.slice(0,-1)??'';
    if(options.guidePeriod?.())action(travel,'Use scenario epoch',()=>{
      startPhase.value=new Date(options.guidePeriod().epoch).toISOString().slice(0,-1);
      startPhase.dispatchEvent(new Event('input',{bubbles:true}));
    });
    make(travel,'small','Positive moves toward later times. Blank origin uses 1970-01-01 UTC. Travel follows simulation seconds.');
    const cap=option('Line ends','dashCap',{round:'Round',butt:'Flat',square:'Square'});
    bind(box,'width','Width · px','number',{min:.01});
    bind(box,'opacity','Opacity · %','number',{max:100});
    const sample=document.createElementNS('http://www.w3.org/2000/svg','svg');
    sample.setAttribute('class','of-path-stroke');
    sample.setAttribute('role','img');
    const sampleLine=document.createElementNS(sample.namespaceURI,'line');
    for(const [key,value] of Object.entries({x1:0,x2:'100%',y1:'50%',y2:'50%'}))sampleLine.setAttribute(key,value);
    sample.append(sampleLine);box.append(sample);
    const phasePreview=make(box,'label',null,'of-dash-preview');
    const phaseText=make(phasePreview,'span'),scrub=make(phasePreview,'input');
    Object.assign(scrub,{type:'range',min:'-1',max:'1',step:'.001',value:'0'});
    scrub.setAttribute('aria-label','Preview dash motion in simulation seconds');
    scrub.addEventListener('input',e=>{e.stopPropagation();showStroke();});
    const strokeMessage=make(box,'small');
    strokeMessage.setAttribute('role','status');
    function showStroke(){
      const dash=stroke.value,width=+controls.width.value;
      const custom=dash==='custom';
      pattern.parentElement.hidden=patternHelp.hidden=pattern.disabled=!custom;
      offset.parentElement.hidden=offset.disabled=dash==='solid';
      rate.parentElement.hidden=rate.disabled=dash==='solid';
      travel.hidden=startPhase.disabled=phasePreview.hidden=dash==='solid'||!+rate.value;
      phaseText.textContent='Preview · '+Number(scrub.value).toFixed(3)+' s from origin';
      pattern.setCustomValidity('');
      try{
        const pen=pathStroke({dash,dashPattern:pattern.value,dashOffset:+offset.value,dashCap:cap.value,width,
          dashRate:+rate.value},1,1000*+scrub.value);
        const dashed=pen.array.length>0;
        sample.setAttribute('aria-label',dash==='future'?'Future stroke preview':'Stroke preview');
        sampleLine.setAttribute('stroke',to.value);
        sampleLine.setAttribute('stroke-width',width);
        sampleLine.setAttribute('stroke-linecap',pen.cap);
        sampleLine.setAttribute('stroke-dasharray',dashed?pen.array.join(' '):'none');
        sampleLine.setAttribute('stroke-dashoffset',pen.offset);
        sampleLine.setAttribute('opacity',+controls.opacity.value/100*pen.coverage);
        sample.style.display='';
        strokeMessage.textContent=dashed&&pen.cap!=='butt'&&pen.array.some((n,i)=>i%2&&n<=width)?
          'Line ends fill short gaps. Choose Flat or increase the spacing.':
          !dashed&&dash!=='solid'?'Subpixel cycles blend into a continuous line.':'';
      }catch(error){
        pattern.setCustomValidity(error.message);
        sample.style.display='none';strokeMessage.textContent=error.message;
      }
      strokeMessage.hidden=!strokeMessage.textContent;
    }
    for(const n of [stroke,pattern,offset,rate,cap,controls.width,controls.opacity,to])n.addEventListener('input',showStroke);
    showStroke();
    bind(box,'fade','Fade to ends · %','number',{max:100});
    for(const [key,label] of Object.entries({gradient:'Blend past to future',nodes:'Equator crossings',apsides:'Apsides',maneuvers:'Maneuvers',projections:'Drop lines · 3D',plane:'Orbital plane · 3D'}))if(!options.sky||!['plane','projections'].includes(key))bind(box,key,label,'checkbox');
    option('Show path during','lightFilter',pathLighting);
    bind(box,'penumbra','Partial shadow boundaries','checkbox');
    bind(box,'umbra','Full shadow boundaries','checkbox');
    make(box,'small','Use Visible solar disc under Color along path for the transition. Boundary dots remain at both ends of a filtered arc.');
    if(options.sky)bind(box,'maskCrossings','Rise and set at elevation limit','checkbox');
    bind(box,'endpoints','Mark path start and end','checkbox');
    const eventLabels=option('Event labels','eventLabels',{type:'Event name',utc:'Name and UTC',relative:'Name and time from now',off:'Symbols only'});
    const symbols=pair();
    bind(symbols,'eventRadius','Radius · px','number',{min:.01});
    bind(symbols,'eventColor','Event color','color');
    const events=[controls.endpoints,controls.nodes,controls.apsides,controls.maneuvers,controls.maskCrossings,controls.penumbra,controls.umbra].filter(Boolean);
    const hint=make(box,'small','Select an event dot to inspect its time and position. Shift-click prioritizes dots over spacecraft.');
    const showSymbols=()=>{hint.hidden=symbols.hidden=eventLabels.parentNode.hidden=!events.some(n=>n.checked);};
    for(const n of events)n.addEventListener('change',showSymbols);
    showSymbols();
    const ticks=bind(box,'ticks','Time marks','checkbox');
    const grid=make(box,'div',null,'of-time-marks');
    const division=make(grid,'div',null,'of-pair');
    bind(division,'tickSeconds','Spacing · s','number',{min:.001,step:.001});
    bind(division,'tickEvery','Major every','number',{min:1,step:1});
    const labels=option('Major labels','tickLabels',{utc:'UTC',relative:'Seconds from viewer',elapsed:'Seconds from origin',clock:'Elapsed · H:MM:SS',off:'Dots only'},grid);
    const precision=bind(grid,'tickPrecision','Label precision','select');
    precision.add(new Option('Automatic','auto'));
    ['Whole seconds','Tenths','Hundredths','Milliseconds'].forEach((label,i)=>precision.add(new Option(label,String(i))));
    precision.value=d.tickPrecision;
    const origin=bind(grid,'tickEpoch','Origin date · UTC','date',{min:'0001-01-01',max:'9999-12-31'});
    const clock=field(grid,'Origin time · UTC','path-tickClock','time','',{step:.001});
    const setOrigin=t=>{
      const iso=new Date(t).toISOString();
      origin.value=iso.slice(0,10);clock.value=iso.slice(11,-1);
    };
    if(d.tickEpoch)setOrigin(d.tickEpoch);
    if(options.guidePeriod?.())action(grid,'Use scenario epoch',()=>{
      setOrigin(options.guidePeriod().epoch);
      origin.dispatchEvent(new Event('input',{bubbles:true}));
    });
    action(grid,'Clear origin',()=>{
      origin.value=clock.value='';
      origin.dispatchEvent(new Event('input',{bubbles:true}));
    });
    const ink=make(grid,'div',null,'of-pair');
    bind(ink,'tickRadius','Major radius · px','number',{min:.01});
    bind(ink,'tickColor','Mark color','color');
    const drops=options.sky?null:bind(grid,'tickMajorDrops','Drop lines at major marks only','checkbox');
    const detail=make(grid,'small');
    const showGrid=()=>{
      grid.hidden=!ticks.checked;
      for(const k of ['tickSeconds','tickEvery','tickEpoch','tickLabels','tickRadius','tickColor'])controls[k].disabled=grid.hidden;
      clock.disabled=grid.hidden;
      precision.parentElement.hidden=labels.value==='off';
      if(drops)drops.parentElement.hidden=!controls.projections.checked;
      origin.required=ticks.checked&&(['elapsed','clock'].includes(labels.value)||!!clock.value);
      const seconds=+controls.tickSeconds.value*+controls.tickEvery.value;
      detail.textContent=(Number.isFinite(seconds)&&seconds>0?'Major mark every '+Number(seconds.toFixed(3)).toLocaleString()+' s. ':'')+
        (origin.value?'Blank time means midnight. ':origin.required?'Choose an origin date. ':'Blank origin aligns to 1970-01-01 UTC. ')+
        'Shift-click a dot to inspect it.'+(options.sky?'':' 3D drop lines follow the marks.');
      estimateWork();
    };
    for(const n of [ticks,labels,origin,clock,controls.tickSeconds,controls.tickEvery])n.addEventListener('input',showGrid);
    controls.projections?.addEventListener('input',showGrid);
    showGrid();
    showScale(false);
    box.read=()=>{
      const spec=Object.fromEntries(Object.entries(controls).map(([key,n])=>[key,n.type==='checkbox'?n.checked:n.type==='number'?n.disabled&&!Number.isFinite(n.valueAsNumber)?pathDefaults[key]:n.valueAsNumber:n.value]));
      if(pattern.disabled){
        try{pathDashArray(spec.dashPattern);}catch{spec.dashPattern=pathDefaults.dashPattern;}
      }
      if(spec.ticks&&clock.value&&!origin.value)throw Error('Choose a date for the time mark origin.');
      spec.tickEpoch=origin.value?new Date(origin.value+'T'+(clock.value||'00:00')+'Z').toISOString():'';
      spec.dashEpoch=startPhase.value?startPhase.value+'Z':'';
      Object.assign(spec,readSpan());
      if(!spec.ticks)for(const k of ['tickSeconds','tickEvery','tickRadius'])
        if(controls[k].validity?.valid===false)spec[k]=pathDefaults[k];
      const inputs=pathInputs?.read(),events=eventInputs?.read();
      const effects=readEffects();if(effects.length)spec.effects=effects;
      if(inputs)spec.inputMap=inputs;
      if(events)spec.highlightMap=events;
      return spec;
    };
    return box;
  }
  action(pathSection,'＋ Add path',()=>{addPath().querySelector('select').focus();notify();});
  function add(b){
    const box=make(list,'div',null,'of-block');
    const row=make(box,'div',null,'of-pair');
    const visible=field(row,'Visible','blockVisible','checkbox',b.visible);
    action(row,'Remove',()=>{box.remove();notify();});
    const subject=field(box,'Data from','blockSubject','select','');
    subject.add(new Option('Follow selection','@selected'));
    if(liveGeo)for(const [id,label] of Object.entries(pinChoices))subject.add(new Option(label,id));
    else for(const n of options.graph?.objects.values()??[])if(n.record)subject.add(new Option(n.name,n.id));
    subject.value=b.subject??'@selected';
    if(!subject.value&&b.subject)subject.add(new Option('Missing · '+b.subject,b.subject,true,true));
    subject.title='Supplies spacecraft fields and samples. Use Attach to under Layout & content to position this panel independently.';
    const template=field(box,'Text','blockText','textarea',b.text,{rows:3,spellcheck:false});
    const picker=field(box,'Insert','token','select','');
    picker.append(new Option('Choose a value…',''));
    const base=make(picker,'optgroup');base.label='Time, view & selection';
    for(const [k,label] of Object.entries({...displayFields,...(options.sky||liveGeo)&&{observer:'Observer',...skyFields},...options.sky&&{minElevation:'Elevation mask · °'}})){
      if(options.sky&&['x','y','z','attitude'].includes(k)||liveGeo&&k==='attitude')continue;
      if(!options.graph&&['scenario','elapsed'].includes(k))continue;
      base.append(new Option(label.replace(/^Selected /,'Spacecraft '),'{'+k+'}'));
    }
    let when;
    if(liveGeo){
      when=field(box,'Show when','blockWhen','select','');
      when.add(new Option('Always',''));
      const fields=make(picker,'optgroup');fields.label='Live measurements & events';
      for(const [id,q] of Object.entries(liveDrivers)){
        if(q.event)when.add(new Option(q.label,id));
        if(!Object.hasOwn(readoutUnits,id.slice(6)))fields.append(new Option(q.label,'{value:'+id+'}'+(q.unit?' {unit:'+id+'}':'')));
      }
      when.value=b.when??'';
    }else if(options.graph){
      when=field(box,'Show when','blockWhen','select','');
      when.append(new Option('Always',''));
      const fields=make(picker,'optgroup');fields.label='Workbench';
      for(const n of options.graph.objects.values()){
        if(!n.op||!['scalar','vector','condition','interval'].includes(n.type))continue;
        if(n.type==='condition'||n.type==='interval')when.append(new Option(n.name,n.id));
        const unit=options.graph.unit(n.id);
        fields.append(new Option(n.name+(unit?' · '+unit:''),'{value:'+n.id+'}'+(unit?' {unit:'+n.id+'}':'')));
      }
      if(b.when){
        if(!Array.from(when.options,o=>o.value).includes(b.when))when.append(new Option('Unavailable · '+b.when,b.when));
        when.value=b.when;
      }
    }
    picker.onchange=()=>{
      if(!picker.value)return;
      template.setRangeText(picker.value,template.selectionStart,template.selectionEnd,'end');
      picker.value='';template.focus();notify();
    };
    const anchor=field(box,'Position','blockAnchor','select','');
    for(const [key,name] of Object.entries(anchors))anchor.append(new Option(name,key));
    anchor.value=b.anchor;
    const size=field(box,'Font · px','blockSize','number',b.size,{min:6,max:120});
    const precision=field(box,'Decimals','blockPrecision','number',b.precision,{max:15,step:1});
    const ink=field(box,'Text color','blockInk','color',b.ink);
    const background=field(box,'Backdrop · %','blockBackground','number',b.background,{max:100});
    const more=make(box,'details');make(more,'summary','Layout & content');
    const panel={...panelDefaults,...b.panel},items={};
    const addSetting=(key,label,type,attrs)=>items[key]=field(more,label,'panel-'+key,type,panel[key],attrs);
    function choices(key,label,values){
      const n=addSetting(key,label,'select');
      for(const [k,name] of Object.entries(values))n.add(new Option(name,k));
      if(!Object.hasOwn(values,panel[key]))n.add(new Option('Missing · '+panel[key],panel[key]));
      n.value=panel[key];return n;
    }
    const kind=choices('kind','Content',panelKinds);
    const free=addSetting('free','Drag & resize','checkbox');
    const objects={'':'Screen','@selected':'Selected object'},sources={altitude:'Altitude · km',speed:'Inertial speed · km/s',latitude:'Latitude · °',longitude:'Longitude · °'},conditions={'':'No condition'};
    if(options.sky||liveGeo)Object.assign(sources,skyFields);
    if(liveGeo){
      Object.assign(objects,pinChoices);
      for(const [id,q] of Object.entries(liveDrivers)){
        if(q.event)conditions[id]=q.label;
        else if(!Object.hasOwn(sources,id.slice(6))||panel.source==='value:'+id||panel.series?.some(row=>row.source==='value:'+id))sources['value:'+id]=q.label;
      }
    }
    for(const n of options.graph?.objects.values()??[]){
      if(n.point&&!options.sky||n.record)objects[n.id]=n.name;
      if(n.type==='scalar')sources['value:'+n.id]=n.name;
      if(n.type==='condition'||n.type==='interval')conditions[n.id]=n.name;
    }
    const attached=choices('object','Attach to',objects);
    choices('offscreen','When out of view',{hide:'Hide card',park:'Park on screen'});
    addSetting('parkX','Park horizontal · %','number',{min:0,max:100,required:true});
    addSetting('parkY','Park vertical · %','number',{min:0,max:100,required:true});
    addSetting('followHidden','Follow hidden markers in comparisons','checkbox',{title:'Use the projected position even if the marker or its layer is hidden. Horizon and sky mask still apply.'});
    addSetting('x','Horizontal · %','number',{min:'',required:true});
    addSetting('y','Vertical · %','number',{min:'',required:true});
    addSetting('width','Width · px','number',{min:36});
    addSetting('plotHeight','Plot height · px (0 auto)','number',{min:0});
    addSetting('leader','Leader line','checkbox');addSetting('snap','Snap to grid','checkbox');addSetting('avoid','Avoid overlap','checkbox');
    addSetting('priority','Placement priority','number',{min:'',title:'Higher values claim space first. Ties follow the order of the cards.'});
    choices('crowding','If space runs out',{overlap:'Allow overlap',hide:'Hide until space opens',shrink:'Shrink, then hide'});
    addSetting('minScale','Minimum scale · %','number',{min:0,max:100});
    choices('leaderPattern','Line pattern',{solid:'Solid',dashed:'Dashed',dotted:'Dotted'});
    choices('leaderInk','Line color',{text:'Follow text',accent:'Accent',custom:'Custom'});
    choices('leaderTip','At object',{none:'Line only',dot:'Dot',ring:'Open ring'});
    addSetting('tipDiameter','Diameter · px','number',{min:0.01});
    addSetting('leaderColor','Custom line color','color');
    addSetting('leaderWidth','Line width · px','number',{min:0});
    addSetting('leaderOpacity','Line opacity · %','number',{min:0,max:100});
    const plotSource=choices('source','Value',sources);
    const plotUnit=choices('unit','Display units',{'':'Native'});
    const comparisonLines=make(more,'div');
    const primary=field(comparisonLines,'First line label','panel-seriesName','text',panel.seriesName??'',{placeholder:'Automatic'});
    const seriesList=make(comparisonLines,'div',null,'of-series-list');
    const palette=['#65deef','#ffbc69','#bc9cff','#96eda7','#ff91ad'];
    const traceRows=[];
    const nativeUnit=source=>readoutUnits[source]??liveDrivers[source.slice(6)]?.unit??(source.startsWith('value:')&&options.graph?.objects.has(source.slice(6))?
      options.graph.unit(source.slice(6)):'')??'';
    const dimensions=new Map();
    function compatible(source){
      if(!dimensions.has(source))dimensions.set(source,nativeUnit(source));
      const from=dimensions.get(source),to=originalUnit;
      if(from===to)return true;
      try{conversionFactor(from,to);return true;}catch{return false;}
    }
    function refreshLines(){
      primary.parentNode.hidden=!traceRows.length&&!primary.value;
      lineNote.hidden=!traceRows.length;
      traceRows.forEach((line,i)=>line.refresh(i));
    }
    function addTrace(row={}){
      const el=make(seriesList,'div');
      const title=make(el,'strong');
      const name=field(el,'Line label','series-name','text',row.name??'',{placeholder:'Automatic'});
      const source=field(el,'Value','series-source','select');
      const target=field(el,'Data from','series-subject','select');
      const catalogId=liveGeo&&field(el,'NORAD ID','series-norad','text','',{inputMode:'numeric',placeholder:'e.g. 20580'});
      function showCatalog(){
        if(catalogId)catalogId.disabled=catalogId.parentNode.hidden=kind.value!=='trend'||target.value!=='manual';
      }
      // Share the panel’s endpoint list. Long lists populate only on demand.
      const filter=subject.options.length>100?field(el,'Find spacecraft','series-filter','search','',{placeholder:'Name or ID'}):null;
      let chosen=row.subject??'';
      function fillTargets(){
        const q=filter?.value.trim().toLowerCase();
        target.replaceChildren(new Option('Same as panel',''));
        for(const item of subject.options){
          if(q&&!((item.text+' '+item.value).toLowerCase().includes(q)||item.value===chosen))continue;
          target.add(new Option(item.text,item.value));
        }
        if(liveGeo)target.add(new Option('Enter NORAD ID…','manual'));
        if(chosen&&![...target.options].some(o=>o.value===chosen))target.add(new Option('Missing · '+chosen,chosen));
        target.value=chosen;
      }
      if(filter){
        target.add(new Option(chosen?[...subject.options].find(o=>o.value===chosen)?.text??chosen:'Same as panel',chosen));
        target.onfocus=target.onpointerdown=filter.oninput=fillTargets;
      }else fillTargets();
      const color=field(el,'Line color','series-ink','color',row.ink??palette[traceRows.length%palette.length]);
      const pattern=field(el,'Line pattern','series-pattern','select');
      for(const [id,text] of Object.entries({solid:'Solid',dashed:'Dashed',dotted:'Dotted'}))pattern.add(new Option(text,id));
      pattern.value=row.pattern??'solid';
      const inputs=options.graph&&graphicInputEditor(el,options.graph.objects,row.inputMap,'Line inputs','series-input',
        n=>target.value?!!n.record:subject.value==='@selected'&&attached.value&&attached.value!=='@selected'?
          options.graph.objects.get(attached.value)?.type===n.type:!!n.record,'Data source of this line');
      const warning=make(el,'small');
      let previous;
      const sync=()=>{
        const available=Object.hasOwn(sources,source.value)&&compatible(source.value);
        warning.hidden=available;
        warning.textContent=available?'':'Choose a value compatible with '+(originalUnit||'a unitless axis')+'.';
        if(inputs)inputs.update(markerInputs(options.graph.objects,source.value.startsWith('value:')?source.value.slice(6):null));
      };
      color.oninput=()=>el.style.setProperty('--series-color',color.value);color.oninput();
      source.oninput=sync;
      target.oninput=()=>{chosen=target.value;showCatalog();sync();};
      const move=delta=>{
        const i=traceRows.indexOf(line);
        traceRows.splice(i,1);traceRows.splice(i+delta,0,line);
        seriesList.insertBefore(el,traceRows[i+delta+1]?.el??null);refreshLines();notify();
      };
      const up=action(el,'Move line up',()=>move(-1)),down=action(el,'Move line down',()=>move(1));
      action(el,'Remove line',()=>{traceRows.splice(traceRows.indexOf(line),1);el.remove();layout();notify();});
      const line={el,refresh(index){
        showCatalog();
        title.textContent='Line '+(index+2);up.disabled=index===0;down.disabled=index===traceRows.length-1;
        if(previous!==plotSource.value){
          const saved=previous===undefined?row.source??plotSource.value:source.value;
          previous=plotSource.value;source.replaceChildren();
          for(const [id,text] of Object.entries(sources))if(compatible(id))source.add(new Option(text,id));
          if(![...source.options].some(o=>o.value===saved))source.add(new Option('Check · '+(sources[saved]??saved),saved));
          source.value=saved;
        }
        sync();
      },read(){
        const inputMap=inputs?.read();
        const id=target.value==='manual'?'norad:'+catalogId.value.trim():target.value;
        if(target.value==='manual'&&!noradKey(id))throw Error('Enter the NORAD catalog number for '+title.textContent+'.');
        return {source:source.value,ink:color.value,pattern:pattern.value,...(name.value.trim()&&{name:name.value.trim()}),
          ...(id&&{subject:id}),...(inputMap&&{inputMap})};
      }};
      traceRows.push(line);return name;
    }
    action(comparisonLines,'＋ Add plot line',()=>{
      const name=addTrace();layout();name.focus();notify();
    });
    const lineNote=make(comparisonLines,'small','All lines share the first value’s axis and time range.'+
      (liveGeo?' Pin by NORAD ID to keep a line when the selection changes.':' Each Workbench line has its own inputs.'));
    const sampling=(options.graph||liveGeo)&&choices('sampling','Time range',{
      window:'Moving time window',...options.graph&&{scenario:'Entire scenario'},playback:'Displayed frames only'
    });
    if(sampling){
      addSetting('ahead','Window ahead · %','number',{min:0,max:100});
      addSetting('sampleSeconds','Minimum sample spacing · s','number',{min:0});
      addSetting('autoRange','Fit vertical scale to data','checkbox');
    }
    addSetting('low','Minimum','number',{min:''});addSetting('high','Maximum','number',{min:''});
    addSetting('seconds','History · s','number',{min:.001});
    addSetting('accent','Accent','color');
    if(options.graph||liveGeo)choices('condition','Use accent when',conditions);
    addSetting('priorityBoost','Priority change when active','number',{min:'',title:'Added to placement priority when the accent condition is true.'});
    const file=field(more,'Image','panelFile','file','',{accept:'image/png,image/jpeg,image/webp'});
    const data=items.image=make(more,'input');data.type='hidden';data.name='panel-image';data.value=panel.image;
    const imageStatus=make(file.parentNode,'small');
    imageStatus.setAttribute('role','status');
    let reading;
    file.onchange=()=>{
      const selected=file.files?.[0];if(!selected)return;
      const previous=reading,reader=reading=new FileReader();
      previous?.abort();
      imageStatus.textContent='Reading image…';
      const failed=()=>{
        if(reading!==reader)return;
        reading=null;file.value='';
        imageStatus.textContent='Cannot read this image. Choose a valid PNG, JPEG or WebP.'+(data.value?' Previous image retained.':'');
      };
      reader.onerror=failed;
      reader.onload=async()=>{
        if(!/^data:image\/(png|jpeg|webp);base64,/i.test(reader.result))return failed();
        const preview=new Image();
        preview.src=reader.result;
        try{await preview.decode();}catch{return failed();}
        if(reading!==reader||!file.isConnected)return;
        reading=null;
        imageStatus.textContent=preview.naturalWidth+' × '+preview.naturalHeight+' px';
        data.value=reader.result;notify();
      };
      reader.readAsDataURL(selected);
    };
    const tip=make(more,'small');
    let originalUnit='',lastUnit='';
    function plotUnits(unit){
      const source=plotSource.value;
      originalUnit=nativeUnit(source);
      const units=originalUnit?compatibleUnits(originalUnit).filter(u=>u&&u!==originalUnit):[];
      if(unit&&units.indexOf(unit)===-1)units.push(unit);
      plotUnit.replaceChildren(new Option('Native · '+(originalUnit||'unitless'),''));
      for(const u of units)plotUnit.add(new Option(u,u));
      plotUnit.value=unit;lastUnit=unit||originalUnit;
    }
    plotUnits(panel.unit);
    for(const row of panel.series??[])addTrace(row);
    subject.addEventListener('change',refreshLines);
    plotSource.onchange=()=>{
      const q=liveGeo?liveDrivers[plotSource.value.startsWith('value:')?plotSource.value.slice(6):'@live:'+plotSource.value]:
        plotSource.value.startsWith('value:')&&angularDomain(options.graph?.objects.get(plotSource.value.slice(6)));
      if(q){items.low.value=q.low;items.high.value=q.high;}
      plotUnits('');layout();
    };
    plotUnit.onchange=()=>{
      const next=plotUnit.value||originalUnit;
      try{
        const f=next===lastUnit?1:conversionFactor(lastUnit,next);
        for(const n of [items.low,items.high])if(Number.isFinite(n.valueAsNumber))n.value=Number((n.valueAsNumber*f).toPrecision(12));
        lastUnit=next;
      }catch{plotUnit.value=lastUnit===originalUnit?'':lastUnit;}
    };
    function layout(){
      const floating=free.checked||attached.value;
      anchor.parentNode.hidden=!!floating;
      for(const k of ['x','y','snap','avoid'])items[k].parentNode.hidden=!floating;
      const packed=floating&&items.avoid.checked,leader=attached.value&&items.leader.checked;
      items.priority.parentNode.hidden=items.crowding.parentNode.hidden=!packed;
      items.priorityBoost.parentNode.hidden=!packed||!items.condition?.value;
      items.minScale.parentNode.hidden=!packed||items.crowding.value!=='shrink';
      items.leader.parentNode.hidden=!attached.value;
      items.offscreen.parentNode.hidden=!attached.value;
      items.followHidden.parentNode.hidden=!attached.value||!options.graph;
      items.parkX.parentNode.hidden=items.parkY.parentNode.hidden=!attached.value||items.offscreen.value!=='park';
      for(const k of ['leaderPattern','leaderInk','leaderWidth','leaderOpacity','leaderTip'])items[k].parentNode.hidden=!leader;
      items.tipDiameter.parentNode.hidden=!leader||items.leaderTip.value==='none';
      items.leaderColor.parentNode.hidden=!leader||items.leaderInk.value!=='custom';
      items.width.parentNode.hidden=!floating&&['text','table'].includes(kind.value);
      items.plotHeight.parentNode.hidden=!['gauge','trend','legend'].includes(kind.value);
      const trend=kind.value==='trend',scheduled=trend&&sampling&&sampling.value!=='playback';
      const fit=scheduled||trend&&traceRows.length&&sampling;
      comparisonLines.hidden=!trend;
      if(trend)refreshLines();
      for(const k of ['low','high']){
        const hidden=!['gauge','trend','legend'].includes(kind.value)||!!(fit&&items.autoRange.checked);
        items[k].parentNode.hidden=hidden;
        if(hidden&&!Number.isFinite(items[k].valueAsNumber))items[k].value=panelDefaults[k];
      }
      items.source.parentNode.hidden=!['gauge','trend'].includes(kind.value);
      plotUnit.parentNode.hidden=items.source.parentNode.hidden||plotUnit.options.length<2;
      items.seconds.parentNode.hidden=!trend||sampling?.value==='scenario';
      items.seconds.parentNode.firstChild.data=scheduled?'Window duration · s':'History · s';
      if(sampling){
        sampling.parentNode.hidden=!trend;
        items.ahead.parentNode.hidden=!scheduled||sampling.value!=='window';
        items.sampleSeconds.parentNode.hidden=!scheduled;
        items.autoRange.parentNode.hidden=!fit;
      }
      file.parentNode.hidden=kind.value!=='image';
      tip.textContent=kind.value==='table'?'Use | between columns and a newline for each row.':scheduled?(sampling.value==='window'?'Set 0% ahead for history, 50% to center the clock or 100% for a forecast. ':'')+
        (liveGeo?'Samples use the current orbital elements. ':'The cursor follows scenario time. ')+'Zero spacing samples by plot width. Gaps are unavailable data.':
        trend?'The mini plot records displayed samples. Rewinding clears its history.':
        floating?'Coordinates are relative to the usable window or attached object.':'';
      if(free.checked)tip.textContent+=' Drag to move or press Escape to cancel. Arrow keys move, Shift + arrows resize, and Alt adjusts by one pixel.';
      if(attached.value&&items.offscreen.value==='park')tip.textContent+=' When the attachment leaves view, the card moves to its screen position without a line. Insert {attachment} to show the change.';
      if(!items.plotHeight.parentNode.hidden)tip.textContent+=' Height excludes title and footer.'+
        (kind.value==='trend'?' Use at least 24 px for a custom plot.':'');
      if(packed)tip.textContent+=' Higher priorities claim space first. Equal priorities follow card order. Fixed cards go first.';
    }
    for(const n of [free,attached,sampling,items.autoRange,items.avoid,items.leader,items.leaderInk,items.leaderTip,items.crowding,items.condition,items.offscreen])if(n)n.onchange=layout;
    let firstTrend=panel.kind!=='trend';
    kind.onchange=()=>{
      if(kind.value==='trend'&&items.plotHeight.valueAsNumber<24)items.plotHeight.value=0;
      if(kind.value==='trend'&&firstTrend&&sampling){
        firstTrend=false;sampling.value='window';items.autoRange.checked=true;
      }
      layout();
    };
    layout();
    function readPanel(){
      if(kind.value==='image'&&reading)throw Error('Wait for the image to finish loading before applying this view.');
      const s=Object.fromEntries(Object.entries(items).map(([k,n])=>[k,n.type==='number'?n.valueAsNumber:n.type==='checkbox'?n.checked:n.value]));
      if(s.kind!=='image')s.image='';
      if(items.plotHeight.parentNode.hidden)s.plotHeight=0;
      if(!['trend','gauge'].includes(s.kind))s.unit='';
      if(s.kind==='trend'){
        if(traceRows.length)s.series=traceRows.map(line=>line.read());
        if(primary.value.trim())s.seriesName=primary.value.trim();
      }
      if(s.kind!=='trend'){
        delete s.sampling;delete s.autoRange;delete s.ahead;delete s.sampleSeconds;
      }
      if(s.autoRange&&(s.sampling!=='playback'||s.series)&&!(s.low<s.high)){s.low=0;s.high=1;}
      return Object.keys(s).some(k=>s[k]!==panelDefaults[k])?{panel:s}:{};
    }
    let inputs,visibilityInputs,accentInputs;
    if(options.graph){
      const g=options.graph;
      const accepts=n=>{
        const id=subject.value==='@selected'?attached.value:subject.value;
        return id&&id!=='@selected'?g.objects.get(id)?.type===n.type:!!n.record;
      };
      inputs=graphicInputEditor(box,g.objects,b.inputMap,'Readout inputs','block-input',accepts,'Data source, attachment or selection');
      visibilityInputs=graphicConditionEditor(box,g.objects,b.whenMap,'Visibility','block-visibility',accepts,'Data source, attachment or selection',inputs.read,refresh);
      accentInputs=graphicConditionEditor(box,g.objects,b.conditionMap,'Accent','block-accent',accepts,'Data source, attachment or selection',inputs.read,refresh);
      function refresh(){
        const visible=visibilityInputs.update(when.value),accent=accentInputs.update(items.condition.value);
        const sources=readoutSources({text:template.value,when:visible?'':when.value,panel:{source:plotSource.value,condition:accent?'':items.condition.value}});
        inputs.update(markerInputs(g.objects,...sources),'',[visibilityInputs.detached(),accentInputs.detached()]);
      };
      for(const n of [when,subject,attached,plotSource,items.condition,picker])n.addEventListener('change',refresh);
      template.addEventListener('input',refresh);
      refresh();
    }
    box.read=()=>{
      const inputMap=inputs?.read(),whenMap=visibilityInputs?.read(),conditionMap=accentInputs?.read();
      return {...readPanel(),...(subject.value!=='@selected'&&{subject:subject.value}),visible:visible.checked,when:when?.value??'',text:template.value,anchor:anchor.value,size:+size.value,
        ...(whenMap&&{whenMap}),...(conditionMap&&{conditionMap}),
        precision:+precision.value,ink:ink.value,background:+background.value,...(inputMap&&{inputMap})};
    };
    return template;
  }
  action(text,'＋ Add text',()=>{
    const block=displaySettings({blocks:[{text:list.childElementCount?'':options.sky?'{name}  ·  {elevation|1}°\n{clock} UTC':'{name}  ·  {altitude} km\n{clock} UTC'}]}).blocks[0];
    const n=add(block);n.focus();n.select();notify();
  });
  make(text,'small','Mix plain text with values. Use {speed|3} for three decimals. A dash means unavailable.'+
    (options.graph?' Create custom quantities in Workbench to add them here.':''));
  function load(data,ride=false){
    orbit.hidden=inputs.trailPixels.parentNode.hidden=ride||!!options.sky&&!options.comparison;
    pathSection.hidden=ride||!!options.sky&&!options.comparison&&!liveGeo;
    if(options.sky&&!options.comparison){
      inputs.futureMinutes.parentNode.firstChild.textContent='Selected forecast · min';
      motion.append(inputs.futureMinutes.parentNode);
    }
    hint.textContent=options.sky&&!options.comparison?'Tail length uses propagated history. Leave the forecast blank for 200 seconds.':ride?'Ride trails use propagated positions. Higher fade values shorten the bright section.':defaultHint;
    const d=data??visualDefaults;
    loadPins?.(d,ride);
    loadCatalog(d);
    loadFleetStyles?.(d,ride);
    if(options.capture)loadOutput(d);
    cards.replaceChildren();for(const p of d.paths??[])addPath(p);
    if(shapes){shapes.replaceChildren();for(const s of d.geometry??[])addGeometry(s);}
    for(const [k,n] of Object.entries(inputs)){
      if(n.type==='checkbox')n.checked=d[k]??visualDefaults[k];else n.value=d[k]??visualDefaults[k]??'';
    }
    inputs.gridLabels?.onchange();
    for(const [k,{on,n,color}] of Object.entries(colors)){on.checked=!!d[k];n.value=d[k]??color;}
    list.replaceChildren();for(const b of d.blocks)add(b);
    clearSearch();syncProjection();
  }
  function read(){
    const d={};
    for(const [k,n] of Object.entries(inputs))d[k]=n.type==='checkbox'?n.checked:n.type==='color'||n.tagName==='SELECT'?n.value:n.value===''?null:n.valueAsNumber;
    for(const [k,{on,n}] of Object.entries(colors))d[k]=on.checked?n.value:null;
    d.blocks=Array.from(list.children,b=>b.read());
    if(options.capture){
      if(collection.length)d.capturePresets=collection;
      const capture=readCapture();
      if(Object.keys(capture).some(k=>capture[k]!==captureDefaults[k]))d.capture=capture;
    }
    if(shapes&&(shapes.childElementCount||options.comparison&&options.data?.geometry?.length))d.geometry=Array.from(shapes.children,b=>b.read());
    if(cards.childElementCount||options.comparison&&options.data?.paths?.length)d.paths=Array.from(cards.children,b=>b.read());
    if(options.live&&Object.keys(individual).length)d.objects={...individual};
    const rules=readFleetStyles?.();
    if(rules?.length)d.fleetStyles=rules;
    if(fleetFilter?.value)d.fleetFilter=fleetFilter.value;
    if(liveGeo&&fleets.length)d.fleets=fleets;
    if(lighting&&options.projection?.()==='ride')d.rideLighting=lighting.checked;
    if(options.skyAppearance)d.skyAppearance=options.skyAppearance();
    if(options.live)d.catalog=Object.fromEntries(Object.entries(catalog).map(([k,v])=>[k,{color:v.color.value,scale:v.scale.valueAsNumber}]));
    const clean=displaySettings(d,liveGeo,options.sky?'sky':options.projection?.());
    return clean;
  }
  load(options.geometryDraft?{...options.data,geometry:options.geometryDraft}:options.data);
  if(options.capture&&options.outputDraft)loadOutput(options.outputDraft);
  if(options.count!=null){
    while(list.childElementCount>options.count)list.lastChild.remove();
    while(list.childElementCount<options.count)add(displaySettings({blocks:[{text:''}]}).blocks[0]);
  }
  if(options.change)root.addEventListener('input',()=>{
    if(!root.querySelector(':invalid')){
      try{options.change(read());}
      catch(err){root.dataset.error=err.message;return;}
      delete root.dataset.error;
    }
  });
  if(options.pathCount!=null){
    while(cards.childElementCount>options.pathCount)cards.lastChild.remove();
    while(cards.childElementCount<options.pathCount)addPath();
  }
  if(shapes&&options.shapeCount!=null){
    while(shapes.childElementCount>options.shapeCount)shapes.lastChild.remove();
    while(shapes.childElementCount<options.shapeCount)addGeometry();
  }
  return {read,load,refreshSelection:loadIndividual,updateGroups,catalogUpdated,refreshProjection:syncProjection,outputDraft:()=>({capturePresets:structuredClone(collection),capture:readCapture()}),count:()=>list.childElementCount,pathCount:()=>cards.childElementCount,shapeCount:()=>shapes?.childElementCount??0,
    geometryDraft:()=>shapes?Array.from(shapes.children,b=>b.read()):[]};
}

// Paint deterministic scenario plots directly into the panel canvas. Never
// infer motion from playback order. A missing sample breaks the curve.
export function paintScenarioTrend(c,w,h,b,samples,current,time,reader,lines){
  const {left,right}=samples,p=b.panel,base=h-18;
  const traces=lines??[{reader,samples,current,ink:b.ink}];
  let min=Infinity,max=-Infinity,pending=false,done=0,count=0;
  for(const line of traces){
    min=Math.min(min,line.samples.min);max=Math.max(max,line.samples.max);
    if(Number.isFinite(line.current)){min=Math.min(min,line.current);max=Math.max(max,line.current);}
    pending||=line.samples.pending;done+=line.samples.done;count+=line.samples.count;
  }
  let low=p.low,high=p.high;
  if(p.autoRange){
    if(min<=max){
      const pad=(max-min)*.08||Math.max(.01,Math.abs(min)*.01);
      low=min-pad;high=max+pad;
    }
  }
  const x=t=>2+(w-4)*(t-left)/(right-left);
  const y=v=>base-(base-3)*Math.max(0,Math.min(1,(v-low)/(high-low)));
  c.lineWidth=.7;c.strokeStyle='#c3d9eb33';c.beginPath();
  for(const v of [low,(low+high)/2,high]){c.moveTo(0,y(v));c.lineTo(w,y(v));}
  c.stroke();
  for(const line of traces){
    c.lineWidth=1.5;c.strokeStyle=c.fillStyle=line.ink;c.lineJoin='round';c.beginPath();
    if(lines)c.setLineDash(line.pattern==='dashed'?[6,3]:line.pattern==='dotted'?[1.5,3]:[]);
    let prev=NaN,px,py,streak=0;
    const finish=()=>{if(streak===1)c.fillRect(px-1,py-1,2,2);streak=0;};
    line.samples.each((t,v)=>{
      if(!Number.isFinite(v)){finish();return;}
      if(line.reader.period&&Math.abs(v-prev)>line.reader.period/2)finish();
      px=x(t);py=y(v);
      if(streak)c.lineTo(px,py);else c.moveTo(px,py);
      streak++;prev=v;
    });
    finish();c.stroke();
  }
  if(lines)c.setLineDash([]);
  const at=x(Math.max(Math.min(left,right),Math.min(Math.max(left,right),time)));
  c.lineWidth=1;c.strokeStyle=p.accent;
  c.beginPath();c.moveTo(at,1);c.lineTo(at,base+2);c.stroke();
  for(const line of traces)if(Number.isFinite(line.current)){
    c.fillStyle=lines?line.ink:p.accent;c.beginPath();c.arc(at,y(line.current),2.4,0,Math.PI*2);c.fill();
  }
  if(w>=114){
    const stamp=t=>{
      if(Math.abs(t)>8.64e15)return '';
      const iso=new Date(t).toISOString();
      return Math.abs(right-left)>=86400000?iso.slice(5,16).replace('T',' '):iso.slice(11,Math.abs(right-left)<10000?23:19);
    };
    c.font='9px monospace';c.fillStyle='#ccdeef';c.textBaseline='bottom';
    c.textAlign='left';c.fillText(stamp(left),2,h-1,w*.47);
    c.textAlign='right';c.fillText(stamp(right),w-2,h-1,w*.47);
  }
  const number=n=>n.toFixed(b.precision);
  const range=pending?done===count?'Updating cursor':'Sampling '+done+'/'+count:
    min===Infinity?'No samples':number(low)+' … '+number(high);
  if(lines)return range+(reader.unit?' '+reader.unit:'');
  return (Number.isFinite(current)?number(current):'—')+(reader.unit?' '+reader.unit:'')+' · '+range;
}
// Replay the current chart in the output coordinate system. Reuse its
// samples and cursor. Never advance a playback history a second time.
const exportPlots=new WeakMap();
function drawReadoutPlot(c,graph,w,h,b,capturing,content){
  function paint(ctx){
    ctx.fillStyle='#ffffff24';ctx.fillRect(0,0,w,h);
    const ramp=ctx.createLinearGradient(0,0,w,0);
    ramp.addColorStop(0,b.ink);ramp.addColorStop(1,b.panel.accent);
    ctx.fillStyle=ramp;
    return content(ctx);
  }
  if(capturing)exportPlots.set(graph,{paint,w,h});
  return paint(c);
}
// All playback lines observe the same frames. A selection change clears
// just the affected history so independent pinned traces stay in place.
function playbackTrace(state,reader,t,span,pixels,direction,reversed){
  if(reader.identity!==state.identity){state.data=[];state.identity=reader.identity;}
  let data=state.data;
  const current=reader.read(t);
  if(reversed)data=state.data=data.slice(-1);
  if(data.at(-1)?.t===t)data.pop();
  data.push({t,current});
  let skip=0;
  while(skip<data.length&&Math.abs(data[skip].t-t)>span)skip++;
  if(skip)data.splice(0,skip);
  if(data.length>4*pixels){
    const bins=new Map();
    for(const item of data)bins.set(Math.floor((t-item.t)/span*(2*pixels)),item);
    data=state.data=[...bins.values()];
  }
  let min=Infinity,max=-Infinity;
  for(const row of data)if(Number.isFinite(row.current)){min=Math.min(min,row.current);max=Math.max(max,row.current);}
  return {current,samples:{left:t-(direction||1)*span,right:t,step:0,count:data.length,done:data.length,min,max,
    each(visit){for(const row of data)visit(row.t,row.current);}}};
}
function readoutContent(n,b){
  const p=b.panel;
  if(!p||p.kind==='text')return text=>{if(n.textContent!==text)n.textContent=text;};
  const top=document.createElement('div');n.append(top);
  if(p.kind==='table'){
    const table=document.createElement('table');n.append(table);
    let last;
    return text=>{
      if(last===text)return;
      last=text;table.replaceChildren();
      for(const line of text.split('\n')){
        const r=table.insertRow();
        for(const item of line.split(/\t|\|/))r.insertCell().textContent=item.trim();
      }
    };
  }
  n.style.width=p.width+'px';n.style.boxSizing='border-box';n.style.maxWidth='100%';
  if(p.kind==='image'){
    if(p.image){
      const img=document.createElement('img');img.src=p.image;img.alt=b.text;img.draggable=false;img.style.width='100%';n.append(img);
    }
    return text=>{top.textContent=text;};
  }
  const graph=document.createElement('canvas');n.append(graph);graph.style.cssText='display:block;width:100%;margin:5px 0';
  const footer=document.createElement('small');n.append(footer);
  let data=[],direction=0,subject,station,identity,previousTime;
  const sampled=p.kind==='trend'&&!!p.sampling&&p.sampling!=='playback';
  const keys=p.series&&[p,...p.series].map(()=>{
    const line=document.createElement('div'),name=document.createElement('span'),value=document.createElement('span');
    line.className='of-plot-line';line.append(name,value);n.append(line);
    return {line,name,value,data:[]};
  });
  return (text,context,get,plots,layout=p,resolveLine)=>{
    const t=context.time;
    top.textContent=text;
    // Hidden or not-yet-laid-out cards have no displayable pixels.
    // Never size a backing texture from an unconstrained saved width.
    const extent=n.ownerDocument.defaultView?.innerWidth||n.clientWidth||36;
    const w=Math.max(36,Math.round(Math.min(p.free?extent:p.width,n.clientWidth||36,extent)));
    const natural=p.kind==='trend'?sampled||keys?76:52:8;
    const h=Math.min(Math.round(layout.plotHeight||natural),Math.max(natural,n.ownerDocument.defaultView?.innerHeight||natural));
    const ratio=n.ownerDocument.defaultView?.devicePixelRatio||1;
    const width=Math.round(w*ratio),height=Math.round(h*ratio);
    exportPlots.delete(graph);
    sizeSurface(graph,width,height);
    graph.style.height=h+'px';
    const c=graph.getContext('2d');if(!c)return;
    c.setTransform(ratio,0,0,ratio,0,0);c.clearRect(0,0,w,h);
    n.plotSeries=null;
    let reader;
    try{reader=trendReader(p,context,get);}
    catch{footer.textContent='Check plot source and units.';return;}
    const fraction=v=>Math.max(0,Math.min(1,(v-p.low)/(p.high-p.low)));
    const paint=content=>drawReadoutPlot(c,graph,w,h,b,context.capturing,content);
    if(p.kind==='legend'){
      paint(ctx=>ctx.fillRect(0,0,w,h));footer.textContent=p.low+'   →   '+p.high;return;
    }
    if(keys){
      const traces=[];
      for(const [i,row] of [p,...p.series].entries()){
        const {data:ctx,get:lookup}=i?resolveLine(row):{data:context,get};
        const source=row.source,named=source.startsWith('value:'),subject=i&&row.subject||b.subject||'@selected';
        const settings=i?{...p,source}:p;
        let read;
        try{read=i?trendReader(settings,ctx,lookup,reader.unit):reader;}
        catch{footer.textContent='Check plot line '+(i+1)+' and its units.';return;}
        // A native follow-selection source needs an identity just as a
        // pinned one does, including when a comparison changes observer.
        if(!named&&!ctx.live)read.identity=JSON.stringify([ctx.record?.[0],ctx.observerId]);
        const title=named?lookup?.(source.slice(6),'title')||source.slice(6):
          ((displayFields[source]??skyFields[source])?.split(' · ')[0]??source);
        const label=ctx.record?.[1]||(noradKey(subject)?'NORAD '+subject.slice(6):'');
        const prefix=(!named||ctx.live)&&label?label+' · ':'';
        const name=(i?row.name:p.seriesName)||prefix+title;
        const ink=i?row.ink:b.ink,pattern=i?row.pattern:'solid';
        traces.push({source,name,subject,ink,pattern,reader:read,context:ctx,settings});
      }
      let remaining=traces.length;
      function ready(){
        if(--remaining)return;
        const first=traces[0];
        footer.textContent=paint(ctx=>paintScenarioTrend(ctx,w,h,b,first.samples,first.current,t,reader,traces));
        graph.title=sampled?'UTC · grid interval '+first.samples.step/1000+' s · '+first.samples.count+' samples per line':'Displayed frames · UTC';
        n.plotSeries=traces.map(({source,name,subject,ink,pattern,current,samples,context:ctx},i)=>{
          const key=keys[i],available=Number.isFinite(current);
          const title=(pattern==='dotted'?'··· ':pattern==='dashed'?'╌╌ ':'━━ ')+name;
          const value=available?current.toFixed(b.precision):'—';
          if(key.title!==title||key.ink!==ink){
            key.line.style.color=key.ink=ink;key.name.textContent=key.title=title;
          }
          if(key.last!==value)key.value.textContent=key.last=value;
          return {name,subject,source,pattern,ink,recordId:ctx.record?.[0]??null,each:samples.each,
            inputs:(i?p.series[i-1]:b).inputMap,value:available?current:null,unit:reader.unit,
            pending:!!samples.pending,samples:samples.count,stepMs:samples.step||null};
        });
      }
      // The axis belongs to the whole plot, even when just the first line
      // switches subjects in the middle of reverse playback.
      const change=previousTime===undefined?0:Math.sign(t-previousTime);
      const reversed=change&&direction&&change!==direction;
      previousTime=t;
      if(change)direction=change;
      for(const [i,line] of traces.entries()){
        if(sampled)plots.push({p:line.settings,context:line.context,pixels:w,reader:line.reader,
          paint(samples,current){line.samples=samples;line.current=current;ready();}});
        else{Object.assign(line,playbackTrace(keys[i],line.reader,t,p.seconds*1000,w,direction,reversed));ready();}
      }
      return;
    }
    const single=(current,samples,each,stepMs,pending=false)=>{
      n.plotSeries=[{name:p.seriesName||p.source,subject:b.subject??'@selected',source:p.source,recordId:context.record?.[0]??null,
        ink:b.ink,pattern:'solid',inputs:b.inputMap,value:Number.isFinite(current)?current:null,unit:reader.unit,samples,stepMs,pending,each}];
    };
    if(sampled){
      if(!context.project&&!context.live||!context.sampleSelected&&!p.source.startsWith('value:')){
        footer.textContent='Open a Studio scenario for sampled plots.';return;
      }
      plots.push({p,context,pixels:w,reader,paint(samples,current){
        single(current,samples.count,samples.each,samples.step,samples.pending);
        footer.textContent=paint(ctx=>paintScenarioTrend(ctx,w,h,b,samples,current,t,reader));
        graph.title='UTC · grid interval '+samples.step/1000+' s · '+samples.count+' samples';
      }});
      return;
    }
    const val=reader.read(t);
    footer.textContent=Number.isFinite(val)?val.toFixed(b.precision)+(reader.unit?' '+reader.unit:''):'—';
    if(p.kind==='gauge'){paint(ctx=>{if(Number.isFinite(val))ctx.fillRect(0,0,w*fraction(val),h);});return;}
    if(identity!==reader.identity||!p.source.startsWith('value:')&&(subject!==context.record?.[0]||station!==context.observerId)){
      identity=reader.identity;
      subject=context.record?.[0];station=context.observerId;data=[];direction=0;
    }
    const span=p.seconds*1000;
    const change=data.length?Math.sign(t-data.at(-1).t):0;
    if(change&&direction&&change!==direction)data=data.slice(-1);
    if(change)direction=change;
    if(t===data.at(-1)?.t)data.pop();
    data.push({t,val});
    let skip=0;
    while(skip<data.length&&Math.abs(data[skip].t-t)>span)skip++;
    if(skip)data.splice(0,skip);
    if(data.length>4*w){
      const bins=new Map();
      for(const item of data)bins.set(Math.floor((t-item.t)/span*(2*w)),item);
      data=[...bins.values()];
    }
    single(val,data.length,visit=>{for(const row of data)visit(row.t,row.val);},null);
    paint(ctx=>{
      ctx.beginPath();ctx.strokeStyle=b.ink;ctx.lineWidth=1.5;
      let drawing=false;
      for(const {t:x,val:y} of data){
        if(!Number.isFinite(y)){drawing=false;continue;}
        const px=w*(1-Math.abs(t-x)/span),py=1+(h-2)*(1-fraction(y));
        if(drawing)ctx.lineTo(px,py);else ctx.moveTo(px,py);
        drawing=true;
      }
      ctx.stroke();
    });
  };
}
const confine=(x,max)=>Math.max(0,Math.min(x,max));
function leaderInk(card){
  const {line,n,block:{panel:p}}=card;
  const color=p.leaderInk==='custom'?p.leaderColor:p.leaderInk==='accent'?p.accent:n.style.color;
  const width=p.leaderWidth??1,opacity=(p.leaderOpacity??72)/100,pattern=p.leaderPattern??'solid';
  const tip=p.leaderTip??'none',radius=tip==='none'?0:p.tipDiameter/2;
  const ring=tip==='ring'?Math.min(width,radius/2):0;
  const old=line.ink;
  if(old&&old.color===color&&old.width===width&&old.opacity===opacity&&old.pattern===pattern&&old.radius===radius&&old.ring===ring)return;
  const dash=pattern==='dotted'?[0,3*width]:pattern==='dashed'?[4*width,3*width]:[];
  line.ink={color,width,opacity,pattern,dash,radius,ring};
  const background=pattern==='dotted'?
    'radial-gradient(circle '+width/2+'px at '+width/2+'px center,'+color+' 85%,transparent 100%) 0 0 / '+3*width+'px 100% repeat-x':
    pattern==='dashed'?'repeating-linear-gradient(90deg,'+color+' 0 '+dash[0]+'px,transparent '+dash[0]+'px '+(dash[0]+dash[1])+'px)':color;
  Object.assign(line.style,{height:width+'px',marginTop:(-width/2)+'px',opacity,background,
    paddingLeft:radius+'px',backgroundOrigin:'content-box',backgroundClip:'content-box',boxSizing:'border-box',color});
  line.dataset.tip=tip;
  line.style.setProperty('--of-tip-size',2*radius+'px');
  line.style.setProperty('--of-tip-ring',ring+'px');
}
function showLeader(card,ox,oy,dx,dy){
  const {line}=card;
  if(!line.ink?.opacity){line.hidden=true;return;}
  line.hidden=false;
  Object.assign(line.style,{left:ox+'px',top:oy+'px',width:Math.hypot(dx,dy)+'px',transform:'rotate('+Math.atan2(dy,dx)+'rad)'});
}
function arrangeReadout(root,node,card,save){
  const grip=document.createElement('span');grip.className='of-grip';
  grip.title='Resize';node.append(grip);
  const plot=['gauge','trend','legend'].includes(card.block.panel.kind)?card.n.querySelector('canvas'):null;
  const minimum=card.block.panel.kind==='trend'?24:1;
  if(plot){grip.style.cursor='nwse-resize';grip.title='Resize card width and plot height';}
  node.classList.add('editable');
  node.tabIndex=0;node.setAttribute('aria-label','Move or resize '+card.block.text);
  node.setAttribute('aria-description','Arrow keys move. Shift and arrows resize. Alt makes one-pixel adjustments. Escape cancels a drag.');
  function finish(x,y,width,resize,plotHeight){
    const r=card.rect;if(!r)return;
    const p=card.block.panel;
    const percent=(n,total)=>Math.round(n*10000/Math.max(1,total))/100;
    const patch=resize?{...p,width:Math.round(width),...(plotHeight!=null&&{plotHeight:Math.round(plotHeight)})}:
      card.parked?{...p,parkX:confine(percent(x,r.w),100),parkY:confine(percent(y,r.h),100)}:
      {...p,x:percent(x-r.ox,r.w),y:percent(y-r.oy,r.h)};
    if(save(patch))Object.assign(r,{x,y,width});
  }
  node.onkeydown=e=>{
    if(card.drag){
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();card.cancelDrag();}
      return;
    }
    const dx=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'),dy=Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp');
    const r=card.rect;if(!r||(!dx&&!dy))return;
    e.stopPropagation();e.preventDefault();
    const step=e.altKey?1:8;
    if(e.shiftKey&&dy&&plot)finish(r.x,r.y,r.width,true,Math.max(minimum,(card.block.panel.plotHeight||plot.offsetHeight)+dy*step));
    else if(e.shiftKey)finish(r.x,r.y,Math.max(36,r.width+(dx-dy)*step),true);
    else finish(r.x+dx*step,r.y+dy*step,r.width);
  };
  node.onpointerdown=e=>{
    if(!card.rect||e.button!==0||card.drag)return;
    e.stopPropagation();e.preventDefault();node.focus({preventScroll:true});node.setPointerCapture(e.pointerId);
    const r=card.rect,resize=e.target===grip;
    const snap=x=>card.block.panel.snap&&!e.altKey?Math.round(x/8)*8:x;
    let {x,y,width}=r;
    const startHeight=plot?.offsetHeight;
    let plotHeight=startHeight;
    function leader(){
      if(card.block.panel.object&&card.block.panel.leader&&card.pos){
        showLeader(card,r.ox,r.oy,x+confine(r.ox-x,width*r.scale)-r.ox,y+confine(r.oy-y,node.offsetHeight*r.scale)-r.oy);
      }
    }
    card.drag=pos=>{
      if(card.block.panel.object){
        card.pos=pos;
        if(!pos){card.line.hidden=true;return;}
        const bounds=root.getBoundingClientRect();
        r.ox=pos.x-bounds.left;r.oy=pos.y-bounds.top;
        leader();
      }
    };
    card.cancelDrag=()=>end(true);
    node.onpointermove=ev=>{
      if(ev.pointerId!==e.pointerId)return;
      const dx=ev.clientX-e.clientX,dy=ev.clientY-e.clientY;
      if(resize){
        width=dx?Math.max(36,Math.min((r.w-x)/r.scale,snap(r.width+dx/r.scale))):r.width;
        if(plot){
          plotHeight=dy?Math.max(minimum,Math.min(r.h/r.scale,snap(startHeight+dy/r.scale))):startHeight;
          plot.style.height=plotHeight+'px';
        }
      }
      else{x=confine(snap(r.x+dx),r.w-width*r.scale);y=confine(snap(r.y+dy),r.h-node.offsetHeight*r.scale);}
      Object.assign(node.style,{left:x+'px',top:y+'px',width:width+'px'});
      leader();
    };
    function end(cancel){
      card.drag=card.cancelDrag=null;node.onpointermove=node.onpointerup=node.onpointercancel=node.onlostpointercapture=null;
      if(node.hasPointerCapture(e.pointerId))node.releasePointerCapture(e.pointerId);
      if(!cancel&&(x!==r.x||y!==r.y||width!==r.width||plotHeight!==startHeight))
        finish(x,y,width,resize,plotHeight!==startHeight?plotHeight:null);
      else if(cancel){
        ({x,y,width}=r);
        if(plot)plot.style.height=startHeight+'px';
        Object.assign(node.style,{left:x+'px',top:y+'px',width:width+'px'});leader();
      }
    }
    node.onpointerup=()=>end(false);node.onpointercancel=node.onlostpointercapture=()=>end(true);
  };
}
// The DOM and the image compositor consume identical scale stops. Keep
// legends in the same dock as readouts to avoid covering adjacent panels.
function dataLegends(settings,context,lookup){
  if(settings.legendVisible===false)return;
  function bounds(a,b){
    // Keep close thresholds distinguishable after changing units.
    const x=Number(a.toPrecision(5)),y=Number(b.toPrecision(5));
    return x===y&&a!==b?a+' – '+b:x+' – '+y;
  }
  const list=document.createElement('div');
  list.className='sd-bindings';
  list.style.width='min('+(settings.legendWidth??420)+'px,100cqw)';
  list.style.backgroundColor='rgba(8,21,39,'+(settings.legendBackground??93)/100+')';
  list.style.color=settings.legendInk??visualDefaults.legendInk;
  const title=id=>lookup?.(id,'title')||liveDrivers[id]?.label||liveOrigins[id]||
    (noradKey(id)?'NORAD '+id.slice(6):id?.startsWith('fleet:')?id.slice(6):id);
  function item(name,spec,unit,action){
    const tag=document.createElement(action?'button':'div');
    if(action){tag.type='button';tag.onclick=action;}
    tag.textContent=name;list.append(tag);
    if(!spec)return tag;
    tag.title='Missing values · '+spec.missing;
    const turn=guideRotationEffect(spec.effect);
    if(turn||['size','opacity','angle','width','length','aperture'].includes(spec.effect)){
      const key=document.createElement('canvas');
      key.width=180;key.height=36;
      const c=key.getContext('2d');
      if(c){
        c.scale(2,2);c.fillStyle='#c4e9ff';
        const first=markerOutput(spec,0),last=markerOutput(spec,1);
        for(let i=0;i<5;i++){
          const input=spec.low+(spec.high-spec.low)*i/4;
          const out=markerOutput(spec,rampFraction(spec,input));
          const radius=spec.effect==='size'?7*out/Math.max(first,last):6;
          c.globalAlpha=spec.effect==='opacity'?out/100:1;
          if(spec.effect==='width'||spec.effect==='length'){
            const span=13*out/Math.max(first,last);
            if(spec.effect==='width')c.fillRect(2+i*18,9-span/2,14,span);
            else c.fillRect(8+i*18,16-span,2,span);
          }else if(spec.effect==='aperture'){
            const x=9+i*18,a=out*Math.PI/180;
            c.beginPath();c.moveTo(x,9);c.arc(x,9,7,-Math.PI/2-a,-Math.PI/2+a);c.closePath();c.fill();
          }else{
            markerSymbol(c,9+i*18,9,radius,turn?-out:spec.effect==='angle'?out:null);
            c.fill();
          }
        }
        const suffix={size:'px',opacity:'%',width:'px',length:'km'}[spec.effect]??'°';
        tag.append(key,bounds(spec.low,spec.high)+(unit?' '+unit:'')+' → '+bounds(first,last)+' '+suffix);
        key.setAttribute('aria-hidden','true');
      }
      return tag;
    }
    if(spec.effect&&spec.effect!=='color')return tag;
    const bar=document.createElement('i');
    bar.stops=rampStops(spec,spec.from??spec.pastColor,spec.to??spec.futureColor);
    bar.style.background='linear-gradient(90deg,'+bar.stops.map(([x,c])=>c+' '+100*x+'%').join(',')+')';
    tag.append(bar,spec.low+' – '+spec.high+(unit?' '+unit:''));
    return tag;
  }
  function* entries(){
    const bindings=context.view?.bindings;
    for(const id in bindings){
      const b=bindings[id];
      yield {id,s:b};
      for(const s of b.also??[])yield {id,s};
    }
    for(const g of settings.geometry??[]){
      const ride=context.projection==='Ride'?'sat:'+context.record?.[0]:null;
      if(context.view?geometryInView(g,ride,g.kind==='device'&&lookup?.(g.origin,'member')):g.visible&&(ride||!g.ride?.only))
        for(const s of g.effects??[])if(s.effect!=='label'||g.label)yield {id:g.origin,s,g};
    }
    if(context.showPaths)for(const p of settings.paths??[]){
      if(!p.visible)continue;
      if(p.quantity)yield {p};
      else if(p.lightFilter&&p.lightFilter!=='all'&&!p.effects?.length&&!p.highlight)yield {p,lighting:true};
      for(const effect of p.effects??[])yield {p,effect};
      if(p.highlight)yield {p,event:true};
    }
  }
  // Keep a small batch of nodes and a numeric start offset per visited
  // page. Long names wrap at different points in each viewer.
  const pageSize=12,offsets=[0];
  let lastWidth=0,lastHeight=0;
  const roles=(id,map)=>(id?' · each replaces '+title(id):'')+Object.entries(map??{}).map(([from,to])=>
    ' · '+title(from)+' → '+(to==='@member'?'each':title(to))).join('');
  function page(index){
    const start=offsets[index];
    list.replaceChildren();list.scrollTop=0;
    let i=0,more=false;
    for(const {id,s,p,event,lighting,g,effect:channel} of entries()){
      if(i++<start)continue;
      if(i>start+pageSize){more=true;break;}
      if(s){
        const owner=g?(g.kind==='distance'?title(id)+' → '+title(g.source):title(id)+' · '+(g.caption||geometryKinds[g.kind])):title(id);
        const member=g?.kind==='device'?lookup?.(id,'member'):id;
        const mapping=g&&s.inputMap?Object.fromEntries(Object.entries(s.inputMap).map(([k,v])=>[k,v==='@member'?member:v]).filter(([k,v])=>k!==v)):s.inputMap;
        const effect=guideRotationEffect(s.effect)?geometryEffects[s.effect]+' · '+g.frame+' ['+s.axis.map(x=>Number(x.toPrecision(3))).join(', ')+']':
          s.effect==='aperture'?geometryEffects[s.effect]:g?.kind==='range'&&s.effect==='length'?'Outer radius':s.effect;
        const name=[owner,title(s.id),effect,...(g&&s.time==='clock'?[]:[s.time])].join(' · ')+roles(s.memberInput,mapping)+(s.when?' · '+(s.invert?'outside ':'during ')+title(s.when)+
          (s.whenMap?roles('',s.whenMap)||' · original inputs':''):'');
        item(name,s,s.unit||liveDrivers[s.id]?.unit||lookup?.(s.id,'unit'),!g&&context.editBinding&&(()=>context.editBinding(id)));
        continue;
      }
      const name=(p.target==='@selected'?'Selection':title(p.target))+
        (p.lightFilter&&p.lightFilter!=='all'?' · '+pathLighting[p.lightFilter]:'');
      if(lighting){
        const tag=item(name),bar=document.createElement('i');
        bar.stops=[[0,p.pastColor],[1,p.futureColor]];
        bar.style.background='linear-gradient(90deg,'+p.pastColor+','+p.futureColor+')';
        tag.prepend(bar);continue;
      }
      if(channel){
        const q=pathQuantities[channel.id];
        const event=channel.effect==='visible';
        const label=name+' · '+(event?channel.invert?'Outside':'During':pathEffects[channel.effect])+
          ' · '+(q?.label??title(channel.id))+roles('',channel.inputMap)+
          (channel.when?' · '+(channel.invert?'outside ':'during ')+title(channel.when)+roles('',channel.whenMap):'');
        item(label,event?null:channel,channel.unit||q?.unit||lookup?.(channel.id,'unit'));
        continue;
      }
      const q=pathQuantities[p.quantity];
      if(!event)item(name+' · '+(q?.label??title(p.quantity))+roles(p.memberInput,p.inputMap),p,p.unit||q?.unit||lookup?.(p.quantity,'unit'));
      else{
        const tag=item(name+' · '+(pathEventModes[p.eventMode]??'Highlight during')+' '+title(p.highlight)+roles(p.highlightInput,p.highlightMap));
        if(p.eventMode==='inside'||p.eventMode==='outside')continue;
        const swatch=document.createElement('i');
        swatch.stops=[[0,p.highlightColor],[1,p.highlightColor]];
        swatch.style.background=p.highlightColor;tag.prepend(swatch);
      }
    }
    let count=list.childElementCount;
    if(index||more||list.clientHeight&&list.scrollHeight>list.clientHeight+1){
      const nav=document.createElement('nav');
      nav.setAttribute('aria-label','Legend pages');
      const turn=(name,step,enabled)=>{
        const btn=document.createElement('button');btn.type='button';btn.textContent=name;
        btn.disabled=!enabled;btn.onclick=()=>{
          if(step>0)offsets[index+1]=start+count;
          page(index+step);
          list.onLayout?.();
          const controls=list.querySelector?.('nav');
          if(controls){
            const next=step>0?controls.lastElementChild:controls.firstElementChild;
            (next.disabled?controls.querySelector('button:enabled'):next)?.focus({preventScroll:true});
          }
        };
        nav.append(btn);return btn;
      };
      turn('Previous',-1,index>0);nav.append('Page '+(index+1));
      const next=turn('Next',1,more);
      list.prepend(nav);
      if(list.clientHeight&&list.scrollHeight>list.clientHeight+1){
        const css=getComputedStyle(list);
        const edge=list.getBoundingClientRect().bottom-(parseFloat(css.paddingBottom)+parseFloat(css.rowGap))*(list.parentNode.dockScale??1)-nav.getBoundingClientRect().height;
        // Preserve a single oversized entry as a scrollable page. The
        // common case fits entire rows with no clipping in exports.
        while(count>1&&list.children[count].getBoundingClientRect().bottom>edge+.5)count--;
        if(list.childElementCount>count+1){
          next.disabled=false;
          while(list.childElementCount>count+1)list.lastElementChild.remove();
        }
      }
    }
  }
  page(0);
  if(!list.childElementCount)return;
  if(typeof ResizeObserver==='function'&&list.ownerDocument?.defaultView){
    list.fit=()=>{
      if(!list.isConnected)return;
      const w=list.offsetWidth;
      if(!w)return;
      const h=parseFloat(getComputedStyle(list).maxHeight);
      if(w===lastWidth&&h===lastHeight)return;
      lastWidth=w;lastHeight=h;
      offsets.length=1;page(0);
    };
    const observer=new ResizeObserver(list.fit);
    list.watch=host=>{observer.observe(list);observer.observe(host);};
    list.stop=()=>observer.disconnect();
  }
  return list;
}
export function displayOverlay(parent,comparison=false){
  const controls=parent.id==='orbit-window'?parent.closest('#orbit-view')?.querySelectorAll(
    '.workspace-nav,#globe-tools,.orbit-identity,#globe-legend,#orbit-map,.orbit-top'):null;
  const root=document.createElement('div');
  root.className='of-readouts';root.hidden=true;parent.append(root);
  let current,rows=[],latest,view,bindings,showPaths,legend,rideTarget,expanded=false;
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>{
    if(placeDocks(root))paint.onLayout?.();
  }):null;
  const schedule=trendSchedule();
  const paint=(settings,context,lookup)=>{
    latest=context;
    if(!settings){
      root.hidden=true;
      if(current){observer?.disconnect();dockState.delete(root);floatingState.delete(root);legend?.stop?.();schedule(context,[]);rows=[];root.replaceChildren();current=view=bindings=legend=latest=undefined;}
      return;
    }
    const host=!comparison&&context.view&&document.getElementById('studio')||parent;
    if(root.parentElement!==host)host.append(root);
    const riding=context.projection==='Ride'?context.record?.[0]:null;
    const rebuild=current!==settings||view!==context.view||bindings!==context.view?.bindings||showPaths!==context.showPaths||rideTarget!==riding;
    rideTarget=riding;
    if(rebuild){
      schedule(context,[]);
      current=settings;view=context.view;bindings=view?.bindings;showPaths=context.showPaths;
      observer?.disconnect();dockState.delete(root);floatingState.delete(root);
      root.className=settings.avoidPanels===false?'of-readouts':'of-readouts of-pack';
      legend?.stop?.();
      root.replaceChildren();rows=[];
      const groups=new Map();
      legend=dataLegends(settings,context,lookup);
      if(legend){
        legend.onLayout=paint.onLayout;
        const anchor=settings.legendAnchor??'top-left';
        const stack=document.createElement('div');stack.className=anchor;stack.append(legend);root.append(stack);groups.set(anchor,stack);
        legend.watch?.(root);
        // A pane can move between a narrow comparison and a detached window.
        // CSS chooses the layout. Keep disclosure local to this viewer.
        const toggle=document.createElement('button');
        toggle.type='button';toggle.className='of-legend-toggle';
        const disclose=()=>{
          toggle.setAttribute('aria-expanded',String(expanded));
          toggle.textContent=expanded?'Hide legend':'Show legend';
        };
        toggle.onclick=()=>{expanded=!expanded;disclose();paint.onLayout?.();};
        disclose();stack.append(toggle);
      }
      if(settings.textVisible)for(const [index,b] of settings.blocks.entries()){
        if(!b.visible||!b.text&&(!b.panel||b.panel.kind==='text'))continue;
        const p=b.panel,floating=p&&(p.free||p.object);
        const key=floating?'object-'+index:b.anchor;
        if(!groups.has(key)){
          const stack=document.createElement('div');stack.className=floating?'of-floating':b.anchor;root.append(stack);groups.set(key,stack);
        }
        const stack=groups.get(key);
        const n=document.createElement('div');stack.append(n);
        Object.assign(n.style,{fontSize:b.size+'px',color:b.ink,background:'rgba(3,12,23,'+b.background/100+')'});
        const row={index,block:b,n,stack,floating,write:readoutContent(n,b)};
        if(floating){
          row.line=document.createElement('i');row.line.className='of-leader';root.prepend(row.line);
          if(p.free&&(!comparison||context.savePanel))arrangeReadout(root,stack,row,patch=>{
            // The host commits this one layout edit by identity. Preserve
            // focus, sampled curves and playback histories across nudges.
            const next=latest.savePanel?.(index,patch,current);
            if(next?.blocks[index]?.panel!==patch)return false;
            current=next;row.block=next.blocks[index];
            return true;
          });
        }
        rows.push(row);
      }
      // Editable floating cards also carry the "editable" class. Use the
      // authored group key, never a string comparison of the class list.
      const stacks=Array.from(groups).filter(([key])=>Object.hasOwn(anchors,key)).map(([,s])=>s);
      const floating=rows.filter(r=>r.floating);
      if(floating.length)floatingState.set(root,{rows:new Map(floating.map(r=>[r.stack,r])),gap:settings.panelGap});
      if(stacks.length&&settings.avoidPanels!==false){
        dockState.set(root,{stacks,gap:settings.panelGap,clearCenter:settings.clearPanelCenter,reserve:settings.panelCenterReserve,
          skyPlots:comparison&&rows.some(row=>!row.floating&&row.block.panel?.kind==='trend'),
          controls:context.live?controls:null});
        observer?.observe(root);
        if(context.live)for(const node of controls??[])observer?.observe(node);
        for(const stack of stacks)observer?.observe(stack);
      }
    }
    root.hidden=!rows.length&&!legend;
    // A snapshot may be composed before the first ResizeObserver callback.
    if(rebuild||context.capturing)legend?.fit?.();
    if(!rows.length){placeDocks(root);return;}
    const cache=new Map();
    const shared=readoutLookup({},context,lookup,cache);
    const plots=[];
    const occupied=[];
    let bounds;
    const floatingRows=[];
    let waitingForImage=false;
    // Determine attachment visibility before measuring or sampling the card.
    // With a refitted crop, a projected object may be outside the final image.
    let clip;
    function project(p){
      if(!p?.object)return null;
      const point=context.projectPoint?.(p.object,p.followHidden);
      if(!point||!Number.isFinite(point.x)||!Number.isFinite(point.y))return null;
      if(!context.captureSurface)return point;
      if(clip===undefined){
        const {canvas,job,map}=context.captureSurface,frame=canvas.getBoundingClientRect();
        const area=printArea(frame,job.output,job.fit?job.fit(map):job.factor,map,job.settings);
        clip=area.refit?{x:frame.left,y:frame.top,area}:null;
      }
      if(clip){
        const x=point.x-clip.x,y=point.y-clip.y,{left,right,top,bottom}=clip.area;
        if(x<left||x>right||y<top||y>bottom)return null;
      }
      return point;
    }
    for(const row of rows){
      const {block:b,n,stack,line}=row,p=b.panel;
      const selected=!b.subject||b.subject==='@selected';
      const scoped=context.live||!selected?context.readSubject?.(b.subject??'@selected'):null;
      const data=scoped?{...context,...scoped}:p?.object?{...context}:context;
      if(scoped&&selected){
        data.record??=context.record;
        data.focus={...scoped.focus,...context.focus};
      }
      const get=scoped||b.inputMap?readoutLookup(b,data,scoped?.lookup??lookup,cache):shared;
      const pos=project(p);
      // A drag begun relative to a marker cannot be committed as a screen
      // coordinate (or vice versa) after an occultation or a camera cut.
      if(row.drag&&p.object&&!!row.pos!==!!pos)row.cancelDrag();
      if(row.drag){
        row.drag(pos);
        const r=row.stack.getBoundingClientRect();bounds??=root.getBoundingClientRect();
        occupied.push({x:r.left-bounds.left,y:r.top-bounds.top,width:r.width,height:r.height});
        continue;
      }
      if(line)line.hidden=true;
      row.decisionRecord=data.record?.[0]??null;
      row.visibility=row.accent=undefined;
      if(b.when){
        const visibility=b.whenMap?readoutLookup(b,data,scoped?.lookup??lookup,cache,b.whenMap):get;
        row.visibility=readoutTest(visibility,b.when,context.time);
        n.hidden=row.visibility!==true;
      }else n.hidden=false;
      if(n.hidden){if(row.floating)stack.hidden=true;continue;}
      row.priority=p?.priority??0;
      if(p?.condition){
        const accent=b.conditionMap?readoutLookup(b,data,scoped?.lookup??lookup,cache,b.conditionMap):get;
        row.accent=readoutTest(accent,p.condition,context.time);
        const on=row.accent===true;
        n.style.color=on?p.accent:b.ink;
        if(on)row.priority+=p.priorityBoost??0;
      }
      if(row.floating){
        row.pos=pos;
        row.parked=!!p.object&&!pos&&p.offscreen==='park';
        stack.hidden=!!p.object&&!pos&&!row.parked;
        if(stack.hidden){row.rect=null;continue;}
        if(p.object)data.attachment=pos?'In view':'Out of view';
        if(pos&&p.leader)leaderInk(row);
        bounds??=root.getBoundingClientRect();
        const width=Math.min(bounds.width,p.width);stack.style.width=width+'px';
        n.style.width='100%';n.style.boxSizing='border-box';
        floatingRows.push({row,pos,width});
      }
      row.recordId=data.record?.[0]??null;
      // Use the same frame barrier as sampled plots. The intrinsic height
      // must be known before we pack a freshly restored image or its leader.
      if(context.capturing&&p?.kind==='image'&&p.image&&!n.querySelector('img').complete)waitingForImage=true;
      row.caption=formatDisplay(b,data,get);
      row.write(row.caption,data,get,plots,p,p?.series&&((line)=>{
        const subject=line.subject??b.subject??'@selected';
        const scope=context.live||subject!=='@selected'?context.readSubject?.(subject):null;
        const ctx=scope?{...context,...scope}:context;
        const conf={subject:line.subject??b.subject,panel:p,inputMap:line.inputMap};
        return {data:ctx,get:readoutLookup(conf,ctx,scope?.lookup??lookup,cache)};
      }));
    }
    const pending=schedule(context,plots)||waitingForImage;
    placeDocks(root);
    if(floatingRows.some(({row})=>row.block.panel.avoid)){
      bounds=root.getBoundingClientRect();
      if(context.live)occupied.push(...controlBoxes(controls,bounds));
      for(const stack of root.children){
        if(stack.tagName!=='DIV'||stack.classList.contains('of-floating'))continue;
        const r=stack.getBoundingClientRect();
        if(r.width&&r.height)occupied.push({x:r.left-bounds.left,y:r.top-bounds.top,width:r.width,height:r.height});
      }
    }
    // Plot priority can change without changing layout priority. Measure
    // the finalized chart and caption heights before positioning leaders.
    if(!floatingRows.length)return pending;
    const cards=floatingRows.map(({row,pos,width})=>{
      const {stack,block:{panel:p}}=row;
      const w=bounds.width,h=bounds.height;
      const ox=pos?pos.x-bounds.left:0,oy=pos?pos.y-bounds.top:0;
      return {row,ox,oy,width,height:stack.offsetHeight,anchor:pos&&{x:ox,y:oy},avoid:p.avoid,
        priority:row.priority,crowding:p.crowding,minScale:p.minScale,
        x:ox+(row.parked?p.parkX:p.x)*w/100,y:oy+(row.parked?p.parkY:p.y)*h/100};
    });
    const {width:w,height:h}=bounds;
    for(const {item:{row,ox,oy,width},x,y,scale,leader,hidden=false,z=0} of fitReadouts(cards,{left:0,top:0,right:w,bottom:h},occupied,settings.panelGap)){
      const {stack,block:{panel:p}}=row;
      if(stack.readoutOrder!==z){
        stack.readoutOrder=z;stack.style.zIndex=z?String(z):'';
      }
      if(stack.crowded!==hidden){
        stack.crowded=hidden;stack.inert=hidden;stack.style.visibility=hidden?'hidden':'';
      }
      if(hidden){row.rect=null;continue;}
      if(stack.dockScale!==scale){
        stack.dockScale=scale;stack.style.transform=scale===1?'':'scale('+scale+')';
      }
      row.rect={x,y,w,h,width,scale,ox,oy};
      stack.style.left=x+'px';stack.style.top=y+'px';
      if(leader&&p.leader){
        const dx=leader.to.x-ox,dy=leader.to.y-oy;
        showLeader(row,ox,oy,dx,dy);
      }
    }
    return pending;
  };
  paint.root=root;
  // A primary viewer can update its settings and worker buffers independently.
  // Only its animation loop can declare an interactive frame ready.
  const waiting=new Set();
  paint.waiting=()=>waiting.size>0;
  paint.wait=(diagnostics,signal,available,read=()=>paint.snapshot(diagnostics))=>new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    function check(){
      if(doc.hidden||!root.isConnected||!available())throw Error('Keep the viewer visible and unchanged while waiting for readouts.');
    }
    const doc=root.ownerDocument;
    check();
    function abort(){finish(signal.reason??new DOMException('Canceled','AbortError'));}
    function verify(){try{check();}catch(e){finish(e);}}
    function finish(error){
      if(!waiting.delete(finish))return;
      clearInterval(timer);doc.removeEventListener('visibilitychange',verify);
      signal?.removeEventListener('abort',abort);
      if(error)return reject(error);
      try{check();resolve(read());}catch(e){reject(e);}
    }
    const timer=setInterval(verify,500);
    waiting.add(finish);doc.addEventListener('visibilitychange',verify);
    signal?.addEventListener('abort',abort,{once:true});
  });
  paint.present=error=>{for(const finish of waiting)finish(error);};
  const snapshot=(packed,samples)=>({time:latest?.time??null,blocks:rows.map(({index,block,n,stack,recordId,caption,parked})=>{
    const placement=packed?.get(stack);
    const crowded=!root.hidden&&!n.hidden&&!stack.hidden&&!!(placement?placement.hidden:stack.crowded);
    const scale=(stack.dockScale??1)*(placement?.scale??1);
    const visible=!root.hidden&&!n.hidden&&!stack.hidden&&!crowded;
    return {index,subject:block.subject??'@selected',attachment:block.panel?.object??'',visible,
      ...(visible&&parked&&{parked:true}),
      ...(crowded&&{crowded:true}),...(visible&&scale<1&&{scale}),
      ...(visible&&n.plotSeries&&(samples||block.panel?.series)&&{series:n.plotSeries.map(({each,inputs,...item})=>{
        if(inputs)item.inputs={...inputs};
        if(samples){
          item.data=[];
          each((time,value)=>item.data.push([time,Number.isFinite(value)?value:null]));
        }
        return item;
      })}),
      recordId:visible?recordId:null,text:visible?caption:null,footer:visible?n.querySelector('small')?.textContent??null:null};
  })});
  paint.snapshot=(diagnostics=false,packed,samples=false)=>{
    const result=snapshot(packed,samples);
    if(diagnostics){
      const rendered=new Map(rows.map((row,i)=>[row.index,i]));
      result.diagnostics=(current?.blocks??[]).map((b,index)=>{
        const i=rendered.get(index);
        return readoutDiagnostic(b,index,current.textVisible,rows[i],result.blocks[i]);
      });
    }
    return result;
  };
  return paint;
}

// Composite at the end of the renderer's own frame, while the WebGL drawing
// buffer is still valid. No screen sharing, foreignObject or server upload.
export function compositeViewer(output,canvas,settings,scale,map,annotations,comparison=false,transparentHeads){
  const result=composeLayers(output,canvas,settings,scale,map,annotations,comparison,transparentHeads);
  if(settings.background==='scene'||comparison)creditLandImage(output,canvas);
  return result;
}
function composeLayers(output,canvas,settings,scale,map,annotations,comparison,transparentHeads){
  const c=output.getContext('2d'),frame=canvas.getBoundingClientRect();
  if(!c)throw Error('Could not allocate the output canvas.');
  c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,output.width,output.height);
  if(settings.background==='scene'){c.fillStyle='#01030a';c.fillRect(0,0,output.width,output.height);}
  const bounds=printArea(frame,output,scale,map,settings);
  const {cx,cy}=bounds;
  c.translate(output.width/2-cx*scale,output.height/2-cy*scale);c.scale(scale,scale);
  function layer(n){
    if(!n||n.hidden||!n.clientWidth||!n.width||!n.height)return;
    const r=n.getBoundingClientRect(),plot=exportPlots.get(n);
    if(!plot){c.drawImage(n,r.left-frame.left,r.top-frame.top,r.width,r.height);return;}
    exportPlots.delete(n);
    c.save();c.translate(r.left-frame.left,r.top-frame.top);
    c.scale(r.width/plot.w,r.height/plot.h);
    c.beginPath();c.rect(0,0,plot.w,plot.h);c.clip();
    plot.paint(c);
    c.restore();
  }
  if(canvas.id==='sky'){
    for(const n of canvas.parentNode.querySelectorAll('.sky-layer'))layer(n);
    layer(canvas);
  }else if(settings.background==='scene'||comparison)layer(canvas);
  if(map&&!comparison){
    const lines=document.getElementById('world-map-lines');
    if(settings.background==='transparent'||lines?.style?.visibility!=='hidden')layer(lines);
    layer(document.getElementById('world-map'));
  }
  // Ground geometry belongs with the path layer in both clean and labeled exports.
  layer(canvas.parentElement.querySelector('.of-paths'));
  if(settings.background==='transparent')transparentHeads?.(c);
  const hostLayer=canvas.parentElement;
  layer(hostLayer.querySelector('.workspace-markers:not([hidden]) > canvas:not(.of-fleet)'));
  layer(hostLayer.querySelector('.workspace-markers:not([hidden]) > .of-fleet'));
  c.textBaseline='middle';
  if(annotations&&canvas.id==='orbit-canvas'){
    for(const mark of canvas.parentElement.querySelectorAll('#target-pin:not([hidden]),#globe-reticle:not([hidden]),#site-pins:not([hidden]) .site-pin:not([hidden])')){
      const rect=mark.getBoundingClientRect();
      if(!rect.width||!rect.height)continue;
      const x=rect.left-frame.left+rect.width/2,y=rect.top-frame.top+rect.height/2;
      const css=getComputedStyle(mark);
      if(css.visibility==='hidden')continue;
      c.save();c.globalAlpha=Number(css.opacity);
      if(mark.classList.contains('site-pin')){
        const pseudo=getComputedStyle(mark,'::before');
        c.save();c.translate(x,y);c.lineWidth=1;c.fillStyle=pseudo.backgroundColor;c.strokeStyle=pseudo.borderTopColor;
        c.beginPath();
        if(mark.dataset.count)c.arc(0,0,11,0,Math.PI*2);
        else{c.rotate(Math.PI/4);c.rect(-4.5,-4.5,9,9);}
        c.fill();c.stroke();
        if(mark.dataset.count){
          c.font=pseudo.fontWeight+' '+pseudo.fontSize+' '+pseudo.fontFamily;
          c.fillStyle=pseudo.color;c.textAlign='center';c.fillText(mark.dataset.count,0,0);
        }
        c.restore();
        const label=mark.querySelector('span'),r=label?.getBoundingClientRect();
        if(r?.width){
          const s=getComputedStyle(label);
          c.fillStyle=s.backgroundColor;c.beginPath();c.roundRect(r.left-frame.left,r.top-frame.top,r.width,r.height,4);c.fill();
          c.font=s.fontWeight+' '+s.fontSize+' '+s.fontFamily;c.fillStyle=s.color;
          c.fillText(label.textContent,r.left-frame.left+parseFloat(s.paddingLeft),r.top-frame.top+r.height/2);
        }
      }else{
        const stroke=parseFloat(css.borderTopWidth)||1,radius=(rect.width-stroke)/2;
        if(mark.id==='target-pin'){
          c.fillStyle='#ffbd6b42';c.beginPath();c.arc(x,y,radius+9,0,Math.PI*2);c.fill();
          c.fillStyle='#ffca80';c.beginPath();c.arc(x,y,radius+3,0,Math.PI*2);c.fill();
        }
        c.beginPath();c.arc(x,y,radius,0,Math.PI*2);c.fillStyle=css.backgroundColor;c.fill();
        c.strokeStyle=css.borderTopColor;c.lineWidth=stroke;c.stroke();
      }
      c.restore();
    }
  }
  for(const m of canvas.parentElement.querySelectorAll('.workspace-markers button:not([hidden])')){
    const rect=m.getBoundingClientRect();if(!rect.width)continue;
    const css=getComputedStyle(m),radius=parseFloat(css.getPropertyValue('--marker-size'))/2||3.5;
    const x=rect.x-frame.x+radius,y=rect.y-frame.y+rect.height/2;
    c.save();c.fillStyle=css.color;c.globalAlpha=Number(css.opacity);c.strokeStyle='#061324';c.lineWidth=2;
    markerSymbol(c,x,y,radius,m.classList.contains('directional')?parseFloat(css.getPropertyValue('--heading')):null);
    if(!m.classList.contains('caption-only')){c.stroke();c.fill();}
    const caption=m.firstElementChild;
    if(!annotations||!caption||caption.hidden){c.restore();continue;}
    if(m.labelLeader)paintLabelLeader(c,x,y,m.labelLeader);
    c.font=css.fontWeight+' '+css.fontSize+' '+css.fontFamily;
    const box=caption.getBoundingClientRect();
    c.textAlign='left';
    const tx=box.left-frame.left,ty=box.top-frame.top+box.height/2;
    c.strokeText(caption.textContent,tx,ty);c.fillText(caption.textContent,tx,ty);c.restore();
  }
  if(!annotations)return;
  const hud=(!comparison&&canvas.id!=='sky'&&document.querySelector('#studio > .of-readouts:not([hidden])')||null)??canvas.parentElement.querySelector('.of-readouts:not([hidden])');
  if(!hud||!hud.offsetWidth)return;
  const area=hud.getBoundingClientRect();
  const packed=printPanels(hud,frame,bounds);
  for(const n of hud.querySelectorAll('.of-leader')){
    const leader=readoutLeader(n,area,frame,packed);
    if(!leader)continue;
    const ink=n.ink??{color:n.style.background,width:1,opacity:1,dash:[]};
    c.save();c.strokeStyle=ink.color;c.lineWidth=ink.width;c.globalAlpha*=ink.opacity;
    const {from,to}=leader,dx=to.x-from.x,dy=to.y-from.y;
    c.translate(from.x,from.y);c.rotate(Math.atan2(dy,dx));
    const radius=ink.radius??0,length=Math.hypot(dx,dy)-radius;
    if(radius){
      c.beginPath();c.arc(0,0,radius-ink.ring/2,0,2*Math.PI);
      if(ink.ring){c.lineWidth=ink.ring;c.stroke();c.lineWidth=ink.width;}
      else{c.fillStyle=ink.color;c.fill();}
      c.translate(radius,0);
    }
    if(length<=0){c.restore();continue;}
    if(!ink.dash.length){
      c.fillStyle=ink.color;c.fillRect(0,-ink.width/2,length,ink.width);
      c.restore();continue;
    }
    const dotted=ink.pattern==='dotted';
    c.lineCap=dotted?'round':'butt';c.setLineDash(ink.dash);
    c.beginPath();c.moveTo(dotted?Math.min(length,ink.width/2):0,0);c.lineTo(length,0);c.stroke();
    c.restore();
  }
  const cards=Array.from(hud.querySelectorAll(':scope > div > div'));
  const order=card=>packed?.get(card.parentNode)?.z??card.parentNode.readoutOrder??0;
  if(cards.some(order))cards.sort((a,b)=>order(a)-order(b));
  for(const card of cards){
    if(packed?.has(card.parentNode)?packed.get(card.parentNode).hidden:card.parentNode.crowded)continue;
    const r=card.getBoundingClientRect();if(!r.width||!r.height)continue;
    c.save();
    const {dx,dy,scale:zoom=1}=dockShift(card.parentNode,frame,bounds,packed);
    c.translate(dx,dy);c.scale(zoom,zoom);
    const screenScale=card.parentNode.dockScale??1;
    const style=getComputedStyle(card);
    const legend=card.classList.contains('sd-bindings'),nav=legend&&card.querySelector?.(':scope > nav');
    const height=nav?Math.min(r.height,nav.getBoundingClientRect().top-r.top+parseFloat(style.paddingBottom)*screenScale):r.height;
    c.fillStyle=style.backgroundColor;
    c.beginPath();c.roundRect(r.x-frame.x,r.y-frame.y,r.width,height,5*screenScale);c.fill();
    if(legend){
      c.beginPath();c.rect(r.x-frame.x,r.y-frame.y,r.width,height);c.clip();
      for(const bar of card.querySelectorAll('i')){
        const box=bar.getBoundingClientRect(),x=box.left-frame.left,y=box.top-frame.top;
        const gradient=c.createLinearGradient(x,y,x+box.width,y);
        for(const [a,color] of bar.stops)gradient.addColorStop(a,color);
        c.fillStyle=gradient;
        if(bar.style.clipPath){
          c.beginPath();c.moveTo(x,y+box.height*.45);c.lineTo(x+box.width,y);c.lineTo(x+box.width,y+box.height);c.lineTo(x,y+box.height*.55);c.fill();
        }else c.fillRect(x,y,box.width,box.height);
      }
    }
    for(const media of card.querySelectorAll('canvas,img')){
      if(media.tagName==='IMG'&&(!media.complete||!media.naturalWidth)){
        c.restore();
        throw Error('A readout image could not be loaded. Replace it or turn off annotations before exporting.');
      }
      layer(media);
    }
    // Use the authored font metrics at every scale. Asking the browser for
    // a tiny font and then enlarging it again changes the glyph advances.
    if(screenScale!==1)c.scale(screenScale,screenScale);
    const doc=card.ownerDocument??document;
    const walker=doc.createTreeWalker(card,NodeFilter.SHOW_TEXT);
    for(let node=walker.nextNode();node;node=walker.nextNode()){
      if(card.classList.contains('sd-bindings')&&node.parentNode.closest('nav'))continue;
      const css=getComputedStyle(node.parentNode);c.font=css.fontWeight+' '+css.fontSize+' '+css.fontFamily;c.fillStyle=css.color;
      const range=doc.createRange();
      // Keep browser wrapping and shaped text runs, including table cells.
      let begin=0,rect;
      function flush(end){if(rect)c.fillText(node.data.slice(begin,end),(rect.left-frame.left)/screenScale,(rect.top+rect.height/2-frame.top)/screenScale);}
      for(let i=0;i<node.length;i++){
        range.setStart(node,i);range.setEnd(node,i+1);
        const b=range.getBoundingClientRect();
        if(!rect||b.top!==rect.top||node.data[i]==='\n'){flush(i);begin=i;rect=b;}
        if(node.data[i]==='\n'){rect=null;begin=i+1;}
      }
      flush(node.length);
    }
    c.restore();
  }
  return packed;
}
