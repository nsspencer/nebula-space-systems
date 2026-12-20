import {isEvent} from './lab-engine.mjs';
import {intervalTrack} from './studio-layer.mjs';
import {iso} from './studio-plot.mjs';
import {calculationDefaults,timelinePins,seekRange,playbackSettings} from './workspace-view.mjs';
import {nextBoundary,nextIntervalIndex,intervalStrip,rateChoices} from './timeline.mjs';
import {reviewCommands} from './script-editor.mjs';

export function timeline(ctx){
  const {root,get,btn,el,seek,mark,say,pick}=ctx,footer=root.querySelector('footer');
  const lanes=new Map();
  const pane=el(footer,'div','','sd-timepane');
  footer.insertBefore(pane,footer.lastElementChild);
  const bar=el(pane,'div','','st-row sd-timebar');
  const body=el(pane,'div','','sd-lanes');
  const controls=get('play').parentNode;
  const clock=get('clock');
  clock.tabIndex=0;clock.setAttribute('role','button');
  clock.title='Jump to a UTC date and time';
  clock.setAttribute('aria-expanded','false');
  const jumpForm=el(footer,'form','','st-row sd-jump');
  footer.insertBefore(jumpForm,pane);
  jumpForm.hidden=true;
  const utc=ms=>new Date(ms).toISOString().slice(0,-1);
  const jumpTime=el(jumpForm,'input');
  jumpTime.type='datetime-local';jumpTime.step='.001';jumpTime.required=true;
  jumpTime.setAttribute('aria-label','Jump to UTC');
  const closeJump=()=>{
    jumpForm.hidden=true;clock.setAttribute('aria-expanded','false');
    clock.focus();
  };
  clock.onclick=()=>{
    if(!jumpForm.hidden)return closeJump();
    const p=ctx.project;
    jumpTime.min=utc(p.start);jumpTime.max=utc(p.end);
    jumpTime.value=utc(ctx.time());
    jumpForm.hidden=false;clock.setAttribute('aria-expanded','true');
    jumpTime.focus();
  };
  clock.onkeydown=e=>{
    if(e.key==='Enter'||e.key===' '){e.stopPropagation();e.preventDefault();clock.click();}
  };
  jumpForm.onkeydown=e=>{
    if(e.key==='Escape'){e.stopPropagation();e.preventDefault();closeJump();}
  };
  el(jumpForm,'button','Go to UTC').type='submit';
  btn(jumpForm,'Cancel',closeJump);
  jumpForm.onsubmit=e=>{
    e.preventDefault();
    const t=Date.parse(jumpTime.value+'Z');
    seek(t);closeJump();
    if(visible&&(t<start||t>end)){
      const span=seekRange(ctx.project,start,end,t);
      fit(span.start,span.end);
    }
  };
  const reverse=btn(controls,'◀',()=>{
    const p=ctx.project;
    ctx.setRate(ctx.rate()<0?0:-Number(get('rate').value),ctx.time()<=p.start?p.end:ctx.time());
  });
  reverse.title='Play backward';controls.prepend(reverse);
  reverse.setAttribute('aria-label','Play backward');
  for(const option of get('rate').options){
    option.value=option.value;
    option.textContent=option.value+'×';
  }
  const setRateChoice=rateChoices(get('rate'));
  const step=el(controls,'input');step.type='number';step.value=5;step.min=.001;step.step='any';
  step.setAttribute('aria-label','Time step in seconds');
  const skip=direction=>{
    if(!step.reportValidity())return;
    seek(Math.max(ctx.project.start,Math.min(ctx.project.end,ctx.time()+direction*Math.round(step.valueAsNumber*1000))));
  };
  const back=btn(controls,'−',()=>skip(-1));back.title='Step backward';
  const forward=btn(controls,'+',()=>skip(1));forward.title='Step forward';
  back.setAttribute('aria-label',back.title);
  forward.setAttribute('aria-label',forward.title);
  step.title='Time per step in seconds';
  const validStep=()=>step.validity.valid&&step.valueAsNumber>=.001&&Number.isSafeInteger(Math.round(1000*step.valueAsNumber));
  step.onchange=()=>{if(validStep())mark();else{step.value='5';say('Use a positive step of at least one millisecond.',true);}};
  const more=btn(controls,'Timeline',()=>{visible=!visible;draw();mark();});more.id='sd-toggle-time';
  const left=el(bar,'span');
  btn(bar,'Previous event',()=>jump(-1));
  btn(bar,'Next event',()=>jump(1));
  btn(bar,'−',()=>zoom(2)).title='Zoom out';
  btn(bar,'+',()=>zoom(.5)).title='Zoom in';
  btn(bar,'‹',()=>pan(-1)).title='Pan earlier';
  btn(bar,'›',()=>pan(1)).title='Pan later';
  btn(bar,'Fit',()=>fit(ctx.project.start,ctx.project.end));
  function fitEvents(rows=lanes.values(),quiet=false){
    let first=Infinity,last=-Infinity;
    for(const lane of rows)for(const interval of lane.data?.yes??[]){
      first=Math.min(first,interval.start);last=Math.max(last,interval.end);
    }
    if(!Number.isFinite(first))return quiet?undefined:say('No computed events to fit.');
    const pad=Math.max(500,(last-first)*.15);
    fit(first-pad,last+pad);
  }
  btn(bar,'Fit events',()=>fitEvents()).title='Zoom to events on all pinned lanes';
  btn(bar,'Export events…',()=>lanes.size?ctx.dataTools('timeline'):say('Pin an interval or condition to the timeline first.')).id='dt-timeline';
  btn(bar,'Show script',()=>{
    if(!validStep())throw Error('Enter a valid step before reviewing the timeline.');
    const ids=[...lanes.keys()];
    const controls=[...(ids.length?[{action:'pin',ids}]:[]),{action:'seek',time:ctx.time()},
      {action:'playback',rate:Number(get('rate').value),stepSeconds:step.valueAsNumber,transport:'pause'}];
    reviewCommands(ctx,{version:1,commands:[{action:'configureWorkspace',spec:{controls}}]},'Timeline',
      'Add the current event lanes and pause at this UTC instant with the selected rate and step. Existing lanes remain in place.');
  }).id='sd-time-script';
  const right=el(bar,'span');
  let start,end,visible=false,selected=null,track,tracking,fullStart,fullEnd;
  function zoom(factor){
    const span=Math.max(1000,Math.round((end-start)*factor)),t=ctx.time();
    const middle=t>=start&&t<=end?t:(start+end)/2;
    fit(middle-span/2,middle+span/2);
  }
  function pan(direction){
    const dt=(end-start)*direction*.35;fit(start+dt,end+dt);
  }
  function fit(a,b){
    const p=ctx.project;
    const span=Math.min(p.end-p.start,Math.max(1000,Math.round(b-a)));
    start=Math.max(p.start,Math.min(Math.round(a),p.end-span));end=start+span;
    draw();mark();
  }
  function jump(direction){
    const now=ctx.time();
    let stamp;
    for(const lane of lanes.values()){
      if(!lane.data||selected&&lane.id!==selected)continue;
      const candidate=nextBoundary(lane.data.yes,now,direction);
      if(candidate!=null&&(stamp==null||direction*(candidate-stamp)<0))stamp=candidate;
    }
    if(stamp==null)return say('No further boundaries in this direction.');
    seek(stamp);
    if(stamp<start||stamp>end)fit(stamp-(end-start)/2,stamp+(end-start)/2);
  }
  function setTrack(id){
    ctx.track(null);track?.dispose();tracking=id;
    const rows=lanes.get(id)?.data?.yes;
    track=rows&&intervalTrack(ctx.project,ctx.graph,id,rows);
    if(track)ctx.track(track);
    else if(rows)say('Choose an interval with a spacecraft input for an orbit highlight.');
  }
  function draw(){
    body.replaceChildren();pane.hidden=!visible;
    more.setAttribute('aria-pressed',String(visible));
    more.textContent='Timeline'+(lanes.size?' · '+lanes.size:'');
    if(!visible||!ctx.project)return;
    left.textContent=iso(start);right.textContent=iso(end)+' UTC';
    if(!lanes.size)el(body,'p','Pin a condition or interval from the Object Browser or Access manager.');
    for(const lane of lanes.values()){
      const {data,id}=lane;
      const row=el(body,'div','','sd-lane');
      const name=ctx.graph.items.get(id)?.name??id;
      // Navigation scope can survive a workspace restore while a report
      // owns the inspector. Clicking a lane must still focus its source.
      const b=btn(row,name,()=>{selected=selected===id?null:id;draw();pick(id);});
      b.title=name+' · Event search '+lane.eventStep+' s · '+(selected===id?'Click to navigate all lanes':'Click to navigate this lane');
      b.setAttribute('aria-pressed',String(id===selected));
      const chart=el(row,'div','','sd-range');
      const pos=t=>Math.max(0,Math.min(100,(t-start)/(end-start)*100));
      const span=(r,cls,key)=>{
        if(r.end<start||r.start>end)return;
        const seg=key==null?el(chart,'i'):btn(chart,'',()=>{selected=id;seek(r.start);draw();});
        seg.className=cls;seg.style.left=pos(r.start)+'%';seg.style.width=(pos(r.end)-pos(r.start))+'%';
        if(key!=null){
          seg.title='Pass '+(key+1)+' · '+new Date(r.start).toISOString()+' – '+new Date(r.end).toISOString();
          seg.setAttribute('aria-label',seg.title);
          seg.oncontextmenu=e=>{e.preventDefault();const pad=(r.end-r.start)*.1;fit(r.start-pad,r.end+pad);};
        }
      };
      const pointer=e=>{
        const rect=chart.getBoundingClientRect();
        return Math.round(start+(e.clientX-rect.left)/rect.width*(end-start));
      };
      chart.onclick=e=>{if(e.target===chart)seek(pointer(e));};
      if(data){
        const first=nextIntervalIndex(data.yes,start),known=nextIntervalIndex(data.known,start);
        // Group only the rendering of dense spans. Navigation, inspection
        // and exports continue to use exact event boundaries at every zoom.
        if(data.yes[first+1024]?.start<end||data.known[known+1024]?.start<end){
          intervalStrip(chart,{start,end},[{rows:data.known,color:'#1b3045'},{rows:data.yes,color:'#67dcf9',edge:3}]);
          const hit=e=>{
            const t=pointer(e),pad=(end-start)/chart.clientWidth;
            const i=nextIntervalIndex(data.yes,t);
            const row=data.yes[i];
            if(row?.start<=t+pad)return row;
            const prev=data.yes[i-1];
            if(prev?.end>=t-pad)return prev;
          };
          chart.onpointermove=e=>{
            const r=hit(e);
            chart.title=r?utc(r.start)+' – '+utc(r.end)+' UTC · Right-click to zoom':'';
          };
          chart.onclick=e=>{const r=hit(e);selected=id;seek(r?.start??pointer(e));draw();};
          chart.oncontextmenu=e=>{
            const r=hit(e);
            if(r){e.preventDefault();const pad=(r.end-r.start)*.1;fit(r.start-pad,r.end+pad);}
          };
        }else{
          for(let i=known;i<data.known.length&&data.known[i].start<end;i++)span(data.known[i],'sd-known');
          for(let i=first;i<data.yes.length&&data.yes[i].start<end;i++)span(data.yes[i],'sd-event',i);
        }
        lane.cursor=el(chart,'i','','sd-cursor');
      }else el(chart,'span',lane.error??'Computing…');
      const arc=btn(row,'Orbit',()=>{setTrack(id===tracking?null:id);draw();mark();});
      arc.disabled=!data?.yes.length;arc.setAttribute('aria-pressed',String(id===tracking));arc.title='Highlight these segments on the 3D orbit';
      btn(row,'×',()=>remove(id)).title='Remove lane only';
    }
    sync(ctx.time());
  }
  function sync(t){
    if(!visible)return;
    for(const l of lanes.values())if(l.cursor){
      l.cursor.hidden=t<start||t>end;l.cursor.style.left=100*(t-start)/(end-start)+'%';
    }
  }
  function remove(id){
    if(selected===id)selected=null;
    if(tracking===id)setTrack(null);
    lanes.delete(id);draw();mark();
  }
  // pin() and update() draw once after queueing the entire set. Coalesce
  // jobs finishing in the same frame rather than rebuilding one lane at a time.
  let paint;
  async function request(id){
    const {eventStep}=calculationDefaults(ctx.project);
    const sig=ctx.graph.signature(id,eventStep);
    if(lanes.get(id)?.sig===sig)return;
    const lane={id,sig,eventStep};lanes.set(id,lane);
    if(tracking===id)setTrack(id);
    try{
      const data=await ctx.compute({id,mode:'intervals',stepSeconds:eventStep});
      if(lanes.get(id)!==lane)return;
      lane.data=data;
      if(tracking===id)setTrack(id);
    }catch(e){lane.error=e.message;lane.sig=null;}
    if(!paint&&lanes.get(id)===lane)paint=requestAnimationFrame(()=>{paint=null;draw();});
  }
  function pin(id,{focus=false}={}){
    const ids=Array.isArray(id)?[...new Set(id)]:[id];
    timelinePins(lanes.keys(),ids,k=>isEvent(ctx.graph.objects.get(k)));
    visible=true;selected=ids.length===1?ids[0]:null;
    const pending=ids.map(request);
    draw();mark();
    if(focus){
      const initial=[start,end],chosen=ids.map(key=>lanes.get(key));
      Promise.all(pending).then(()=>{
        if(!visible||initial[0]!==start||initial[1]!==end||chosen.some(lane=>lanes.get(lane.id)!==lane))return;
        fitEvents(chosen,true);
      }).catch(e=>say(e.message));
    }
  }
  function update(state){
    const p=ctx.project;
    if(!jumpForm.hidden)closeJump();
    if(state){
      clear();start=state.start??p.start;end=state.end??p.end;
      visible=state.visible??false;tracking=state.tracking;selected=state.activeLane??null;
      const {rate,stepSeconds,transport}=playbackSettings(state.playback);
      setRateChoice(rate);
      step.value=String(stepSeconds);
      if(transport)ctx.setRate(transport==='forward'?rate:transport==='reverse'?-rate:0,p.time);
    }
    if((!state&&start===fullStart&&end===fullEnd)||start<p.start||end>p.end||!(start<end)){start=p.start;end=p.end;}
    fullStart=p.start;fullEnd=p.end;
    for(const id of state?.lanes??[...lanes.keys()]){
      if(isEvent(ctx.graph.objects.get(id)))void request(id);else remove(id);
    }
    draw();
  }
  function clear(){lanes.clear();setTrack(null);visible=false;selected=null;draw();}
  return {pin,sync,update,clear,exportState:()=>({lanes:[...lanes.values()],start,end}),
    // Never restart playback just because an ordinary saved project reopens.
    save:()=>({lanes:[...lanes.keys()],start,end,visible,tracking,...(selected&&{activeLane:selected}),playback:{
      rate:Number(get('rate').value),stepSeconds:validStep()?step.valueAsNumber:5}})};
}
