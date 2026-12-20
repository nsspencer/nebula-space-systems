import {transitionEditor,transitionPreview} from './attitude-transition-editor.mjs';
import {attitudeLinks} from './attitude-program.mjs';
import {strategies,protections,groundLight,eventSources} from './attitude-schedule.mjs';
const iso=t=>new Date(t).toISOString();
const utc=t=>t==null?'':iso(t).slice(0,-1);
const time=n=>n.value?Date.parse(n.value+'Z'):undefined;
const sec=t=>Math.round(t)/1000;
const colors=['#64dbc6','#ffbf79','#8dc5ff','#deabff','#ffc7cf','#a9da7d'];
const tint=i=>colors[i%colors.length];
function parseWindowRows(text){
  const rows=[];
  for(const [i,line] of text.split(/\r?\n/).entries()){
    if(!line.trim()||line.trim().startsWith('#'))continue;
    if(!rows.length&&/^start(?:_utc)?,/i.test(line.trim()))continue;
    const cells=line.split(',').map(c=>c.trim().replace(/^"|"$/g,''));
    const [start,end]=cells.map(s=>/Z$/i.test(s)?Date.parse(s):NaN);
    if(cells.length!==2||!(end>start))throw Error('Check UTC start and end on interval row '+(i+1)+'.');
    rows.push({start,end});
  }
  return rows;
}
function csv(result){
  const clean=v=>String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""');
  const lines=['series,rule,name,start_utc,end_utc,duration_s,reason,tracked_s,longest_s,required_s,preparation_shortfall_s,turn_deg,peak_rate_deg_s,min_clearance_deg,delay_s'];
  for(const k of ['contacts','preparations','selected','rejections','tracked','decisions','safety','executed','transitions','blocked','violations'])for(const w of result[k]??[]){
    const name=clean(w.label??(k==='safety'?result.protectionNames:result.labels)[w.rule]);
    const reason=clean((w.reason??'')+(w.shed?' · payload off':''));
    lines.push([k,w.rule+1,'"'+name+'"',w.start==null?'':iso(w.start),w.end==null?'':iso(w.end),
      w.end==null?'':sec(w.end-w.start),/[,"\n\r]/.test(reason)?'"'+reason+'"':reason,...[w.totalMs,w.longestMs,w.requiredMs,w.shortfallMs].map(v=>v==null?'':sec(v)),
      w.distance??'',w.peakRate??'',w.clearance??'',w.delayMs==null?'':sec(w.delayMs)].join(','));
  }
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/csv'}));
  link.download='pointing-schedule.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
export function scheduleEditor(ctx,form,p,origin,owner,rows){
  const {el,select,input,btn,project}=ctx,s=p.schedule??{};
  const conditions={'':'Always eligible'},scalars={'':'No threshold'};
  for(const [id,n] of ctx.graph.objects){
    if(['condition','interval'].includes(n.type))conditions[id]=n.name;
    if(n.type==='scalar')scalars[id]=n.name+(ctx.graph.unit(id)?' · '+ctx.graph.unit(id):'');
  }
  const pair=parent=>el(parent,'div','','sd-pair');
  const date=(host,key,title,t,required=true)=>input(host,title,key,utc(t),'datetime-local',{step:.001,required});
  const mode=select(form,'Command selection','planMode',{instant:'Instant · highest priority',...strategies},s.mode??(p.schedule?'priority':'instant'));
  const box=el(form,'div','','ap-plan'),window=pair(box),options=pair(box);
  const start=date(window,'planStart','Plan start · UTC',s.start??project.start);
  const end=date(window,'planEnd','Plan stop · UTC',s.end??project.end);
  const step=input(options,'Event search step · s','planStep',s.step??10,'number',{min:.001});
  const gap=input(options,'Separation · s','planGap',s.gap??0,'number',{min:0});
  const analysis=select(box,'Tracking check','planAssessment',{off:'Commands only',on:'Compare with realized attitude'},s.assess?'on':'off');
  const tracking=pair(box);
  const tol=input(tracking,'Attitude tolerance · °','planTolerance',s.assess?.tolerance??1,'number',{min:0,max:180});
  const wait=input(tracking,'Settle in tolerance · s','planSettle',s.assess?.settle??0,'number',{min:0});
  const verify=input(tracking,'Tracking search step · s','planVerify',s.assess?.step??1,'number',{min:.001});
  const transit=transitionEditor(ctx,box,s.slew,()=>form.dispatchEvent(new Event('input',{bubbles:true})));
  const hint=el(box,'p');
  const buttons=el(box,'div','','sd-actions');
  let job,readProgram;
  const run=btn(buttons,'Resolve schedule',preview),stop=btn(buttons,'Cancel computation',()=>clear('Cancelled'));
  const status=el(box,'p','','ap-status'),output=el(box,'div','','ap-output');
  status.setAttribute('role','status');
  const enabled=()=>mode.value!=='instant',priority=()=>mode.value==='priority';
  function clear(message=''){
    job?.terminate();job=null;watch.disconnect();stop.hidden=true;run.disabled=false;
    output.replaceChildren();status.textContent=message;
  }
  const set=(control,on)=>{control.disabled=!on;control.parentElement.hidden=!on;};
  function update(){
    box.hidden=!enabled();transit.update(enabled(),!priority());
    for(const n of [start,end,step,analysis])n.disabled=!enabled();
    tracking.hidden=!enabled()||analysis.value!=='on';
    for(const n of [tol,wait,verify])n.disabled=tracking.hidden;
    set(gap,enabled()&&!priority());
    const samples=Math.ceil((time(end)-time(start))/(1000*step.valueAsNumber));
    const compare=!transit.optimize.disabled&&transit.optimize.value==='on';
    hint.textContent=(compare?'Compare reachable contacts by value'+(mode.value==='duration'?' × credited seconds':'')+'. Overlapping requests compete.':priority()?'Higher priorities win. Ties follow list order. Dwell protects a contact while it stays eligible.':
      'Select complete contacts by value'+(mode.value==='duration'?' × seconds':'')+'. Priority is ignored.')+
      (compare?' Includes slew, braking and settling time. Search may test every pair.':transit.enabled()?' Route feasibility is checked after selection.':' Gaps fall back to the mission profile.')+
      ' The plan ends at the stop time. '+(samples>0?('About '+samples.toLocaleString()+' search steps per dynamic condition. '):'')+
      'Reduce the step for short passes. The preview uses the saved orbit with these draft rules.';
    for(const row of rows)row.refreshPlan();
  }
  function controls(card,r,fields){
    const host=el(card,'div','','ap-options'),a=pair(host);
    const use=select(a,'Window times','program_window',{seconds:'Seconds from epoch',absolute:'UTC'},r.startUtc!=null||r.stopUtc!=null?'absolute':'seconds');
    const absolute=pair(host);
    const startUtc=date(absolute,'program_startUtc','Start · UTC',r.startUtc,false),stopUtc=date(absolute,'program_stopUtc','Stop · UTC',r.stopUtc,false);
    const details=el(host,'details');el(details,'summary','Scheduling & eligibility');
    const ctrl={};
    const num=(host,k,label,value,min=0)=>{
      const n=input(host,label,'program_'+k,r[k]??value,'number',{required:false,min});
      ctrl[k]=n;return n;
    };
    const event=select(details,'Event / intervals','program_event',eventSources,r.event??'any');
    const live=el(details,'div');
    el(live,'p','Live Workbench inputs update with the scenario. All selected tests must pass. Missing samples close the window.');
    ctrl.conditionId=select(live,'Condition or interval','program_conditionId',conditions,r.conditionId??'',true);
    ctrl.scalarId=select(live,'Scalar or formula','program_scalarId',scalars,r.scalarId??'',true);
    ctrl.scalarId.required=ctrl.conditionId.required=false;
    const limit=pair(live);
    ctrl.relation=select(limit,'Enter when','program_relation',{above:'At or above',below:'At or below'},r.relation??'above');
    ctrl.threshold=input(limit,'Threshold','program_threshold',r.threshold??0,'number');
    num(limit,'deadband','Release band',0);
    const release=el(live,'p');
    release.setAttribute('aria-live','polite');
    const offset=pair(details);
    num(offset,'openOffset','Start offset · s',0);
    num(offset,'closeOffset','End offset · s',0);
    const imported=el(details,'div');
    const stamp=el(imported,'input');
    stamp.type='hidden';stamp.name='program_intervalSource';stamp.value=r.intervalSource??'';
    const note=el(imported,'p',stamp.value);
    stamp.addEventListener('change',()=>{note.textContent=stamp.value;});
    const label=el(imported,'label','UTC start, end · one pair per line','field');
    const list=el(label,'textarea');list.name='program_intervals';list.rows=4;list.placeholder='2026-01-01T10:00:00Z,2026-01-01T10:05:00Z';
    list.value=(r.intervals??[]).map(w=>iso(w.start)+','+iso(w.end)).join('\n');
    const upload=el(imported,'input');upload.type='file';upload.accept='.csv,.txt';
    upload.setAttribute('aria-label','Import UTC intervals');
    let gate;
    function setWindows(windows,source){
      if(!windows.length){note.textContent='No valid intervals found. Existing list kept.';return;}
      list.value=windows.map(w=>iso(w.start)+','+iso(w.end)).join('\n');
      stamp.value=source;note.textContent=source+' · '+windows.length+' intervals';
      form.dispatchEvent(new Event('input',{bubbles:true}));
    }
    list.oninput=()=>{stamp.value='';note.textContent='Edited intervals';};
    upload.onchange=async()=>{
      const file=upload.files[0];if(!file)return;
      try{setWindows(parseWindowRows(await file.text()),file.name);}catch(e){note.textContent=e.message;}
      upload.value='';
    };
    function addGate(){
      if(gate)return;
      const choices={};
      for(const [id,node] of ctx.graph.objects)if(['condition','interval'].includes(node.type))choices[id]=node.name;
      if(!Object.keys(choices).length){gate=true;el(imported,'p','Create a Workbench condition or interval to capture it here.');return;}
      el(imported,'p','Capture a snapshot from the saved scenario. Run again after changing the condition, its inputs or the project dates.');
      gate=select(imported,'Workbench source','program_gate',choices,undefined,true);
      const capture=btn(imported,'Capture intervals',()=>{
        if(!Number.isFinite(step.valueAsNumber)||step.valueAsNumber<.001){note.textContent='Check event step.';return;}
        clear();
        const worker=job=new Worker(new URL('./attitude-schedule-worker.mjs',import.meta.url),{type:'module'});
        watch.observe(form.ownerDocument.body,{childList:true,subtree:true});
        note.textContent='Evaluating condition…';cancel.hidden=false;
        worker.onerror=e=>{if(job===worker){clear();note.textContent=e.message;cancel.hidden=true;}};
        worker.onmessage=({data})=>{
          if(job!==worker)return;
          clear();cancel.hidden=true;
          if(data.error)note.textContent=data.error;
          else setWindows(data.windows,data.source);
        };
        worker.postMessage({gate:{project:ctx.project,id:gate.value,step:step.valueAsNumber}});
      });
      const cancel=btn(imported,'Cancel capture',()=>{clear();cancel.hidden=true;note.textContent='Cancelled';});
      cancel.hidden=true;
    }
    const intervals=pair(details);
    num(intervals,'repeat','Repeat every · s','');num(intervals,'count','Occurrences · blank for all','',1).step=1;
    const holds=pair(details);
    num(holds,'prepare','Prepare in free time · s',0);
    num(holds,'delay','Acquisition delay · s',0);num(holds,'dwell','Minimum dwell · s',0);
    num(holds,'maxDwell','Maximum dwell · s · 0 unlimited',0);num(holds,'cooldown','Reacquire after · s',0);
    ctrl.protection=select(holds,'Preemption','program_protection',protections,r.protection??'dwell');
    num(holds,'weight','Contact value',1);
    const env=pair(details);
    num(env,'betaMin','Minimum beta · °','',-90).max=90;num(env,'betaMax','Maximum beta · °','',-90).max=90;
    num(env,'lead','Before umbra · s',0);num(env,'recovery','After umbra · s',0);
    num(env,'hysteresis','Release below mask by · °',0);
    ctrl.ground=select(env,'Ground illumination','program_ground',groundLight,r.ground??'any');
    num(env,'sunElevation','Ground Sun threshold · °',0,-90).max=90;
    function refresh(){
      const on=enabled(),abs=on&&use.value==='absolute',site=fields.kind.value==='target'&&fields.target?.value.startsWith('point:');
      host.hidden=!on;use.disabled=!on;absolute.hidden=!abs;
      event.disabled=!on;
      release.hidden=!on||!ctrl.scalarId.value;
      if(!release.hidden){
        const above=ctrl.relation.value==='above',unit=ctx.graph.unit(ctrl.scalarId.value);
        const releaseAt=ctrl.threshold.valueAsNumber+(above?-1:1)*(ctrl.deadband.valueAsNumber||0);
        release.textContent=Number.isFinite(releaseAt)?'Release '+(above?'below ':'above ')+Number(releaseAt.toPrecision(12))+' '+unit:'Enter a threshold.';
      }
      imported.hidden=!on||event.value!=='intervals';
      if(!imported.hidden)addGate();
      if(gate&&gate!==true)gate.disabled=imported.hidden;
      startUtc.disabled=stopUtc.disabled=!abs;
      set(fields.start,!abs);set(fields.stop,!abs);set(fields.priority,!on||priority());
      for(const [k,n] of Object.entries(ctrl)){
        let show=on;
        if(['threshold','relation','deadband'].includes(k))show&&=!!ctrl.scalarId.value;
        if(['maxDwell','cooldown','protection'].includes(k))show&&=priority();
        if(k==='weight')show&&=!priority();
        if(k==='prepare')show&&=!transit.enabled();
        if(k==='openOffset'||k==='closeOffset')show&&=event.value!=='any';
        if(k==='lead'||k==='recovery')show&&=fields.light.value==='eclipse';
        if(k==='hysteresis')show&&=site&&fields.access?.value!=='always';
        if(k==='ground'||k==='sunElevation')show&&=site;
        if(k==='sunElevation')show&&=ctrl.ground.value!=='any';
        set(n,show);
      }
    }
    use.addEventListener('change',()=>{
      const epoch=time(origin);
      if(!Number.isFinite(epoch))return;
      for(const [rel,abs] of [[fields.start,startUtc],[fields.stop,stopUtc]]){
        if(use.value==='absolute')abs.value=rel.value===''?'':utc(epoch+Math.round(1000*rel.valueAsNumber));
        else rel.value=abs.value===''?'':sec(time(abs)-epoch);
      }
    });
    function read(){
      const data={};
      if(!enabled())return data;
      if(event.value!=='any')data.event=event.value;
      if(event.value==='intervals'){
        data.intervals=parseWindowRows(list.value);
        if(stamp.value)data.intervalSource=stamp.value;
      }
      if(use.value==='absolute'){
        if(startUtc.value)data.startUtc=time(startUtc);
        if(stopUtc.value)data.stopUtc=time(stopUtc);
      }
      for(const [k,n] of Object.entries(ctrl))if(!n.disabled&&n.value!=='')data[k]=n.type==='number'?n.valueAsNumber:n.value;
      return data;
    }
    function writeRange(a,b){
      if(use.value==='absolute'){startUtc.value=utc(a);stopUtc.value=utc(b);}
      else{fields.start.value=sec(a-time(origin));fields.stop.value=sec(b-time(origin));}
      fields.start.dispatchEvent(new Event('input',{bubbles:true}));
    }
    return {refreshPlan:refresh,read,writeRange};
  }
  function preview(){
    clear();
    try{
      const program=readProgram();
      if(!program?.rules?.length&&!program?.dynamics)throw Error('Add a rule first.');
      const wanted=new Set(program.rules.map(r=>r.target));
      const records=[project.records.find(r=>'sat:'+r[0]===owner),...project.records.filter(r=>wanted.has('sat:'+r[0])&&'sat:'+r[0]!==owner)];
      const targets=project.targets.map((r,i)=>r.id?r:{...r,id:'target-'+i}).filter(p=>wanted.has('point:'+p.id));
      watch.observe(form.ownerDocument.body,{childList:true,subtree:true});
      const worker=job=new Worker(new URL('./attitude-schedule-worker.mjs',import.meta.url),{type:'module'});
      run.disabled=true;stop.hidden=false;status.textContent='Computing contacts…';
      worker.onerror=e=>{if(job===worker)clear(e.message||'Could not run the schedule worker.');};
      worker.onmessage=({data})=>{
        if(worker!==job)return;
        if(data.error)clear(data.error);
        else if(data.result){
          if(!data.result.transitions?.length)clear();
          else {stop.hidden=true;run.disabled=false;}
          display(data.result,program.schedule?.slew,worker);
        }
        else status.textContent='Computing contacts · '+data.percent+'%';
      };
      const live=!attitudeLinks(program).next().done;
      worker.postMessage({records,targets,program,...(live&&{project})});
    }catch(e){clear(e.message);}
  }
  function display(result,slew,worker){
    const {start:a,end:b,labels,selected,contacts,rejections}=result;
    if(b<=a){status.textContent='Plan does not overlap the trajectory.';return;}
    const seconds=selected.reduce((v,w)=>v+w.end-w.start,0)/1000;
    const secondsLabel=result.executed?seconds.toLocaleString()+' s planned · '+sec(result.executed.reduce((n,r)=>n+r.end-r.start,0)).toLocaleString()+' s commanded':seconds.toLocaleString()+' s commanded';
    status.textContent=selected.length+(selected.length===1?' assignment · ':' assignments · ')+secondsLabel+(result.score==null?'':' · score '+Number(result.score.toFixed(3)).toLocaleString());
    if(result.transitions){
      if(result.routesChecked!=null)status.textContent+=' · '+result.routesChecked.toLocaleString()+' routes checked · '+Number(result.selectionScore.toFixed(3)).toLocaleString()+' before motion limits';
      const n=result.transitions.filter(w=>w.legs.length>1).length;
      const count=(v,label)=>v+' '+label+(v===1?'':'s');
      const note=el(output,'p',[count(result.transitions.length,'slew'),count(n,'detour'),result.blocked.length+' skipped',
        count(result.violations.length,'realized constraint event')].join(' · '));
      note.style.color=result.blocked.length||result.violations.length?'#ffbf79':'#64dbc6';
    }
    if(result.decisions){
      const ok=result.decisions.filter(w=>w.met).length;
      const total=result.decisions.reduce((v,w)=>v+w.totalMs,0);
      const summary=el(output,'p',ok+' of '+selected.length+' assignments met dwell · '+sec(total).toLocaleString()+' s tracked after settling');
      summary.style.color=ok<selected.length?'#ffbf79':'#64dbc6';
    }
    const lanes=el(output,'div','','ap-lanes');
    const timeLabel=t=>iso(t).slice(11,19);
    const legend=el(lanes,'div','','ap-line');
    el(legend,'small','UTC');
    const ticks=el(legend,'div','','ap-ticks');
    for(const f of [0,.5,1])el(ticks,'small',timeLabel(a+(b-a)*f));
    const detail=el(output,'output','','ap-detail');
    detail.textContent='Hover for UTC times. Drag a new window on a rule lane. The top lane shows planned assignments before protection and slew response.';
    const info=w=>(w.label??(w.shed!=null?result.protectionNames[w.rule]:labels[w.rule]))+' · '+iso(w.start)+' → '+iso(w.end)+' · '+sec(w.end-w.start)+' s'+(w.reason?' · '+w.reason:'')+(w.shed?' · payload off':'')+(w.longestMs==null?'':' · longest '+sec(w.longestMs)+' s of '+sec(w.requiredMs)+' s required')+(w.legs?' · '+w.distance.toFixed(2)+'° · peak '+w.peakRate.toFixed(2)+'°/s'+(w.clearance==null?'':' · clearance '+w.clearance.toFixed(2)+'°'):'')+(w.delayMs?' · delayed '+sec(w.delayMs)+' s':'')+(w.shortfallMs?' · short by '+sec(w.shortfallMs)+' s':'');
    let inspect;
    function lane(i,items){
      const line=el(lanes,'div','','ap-line');
      const label=i<0?el(line,'strong',i===-1?'Assigned':i===-2?'Tracking':i===-4?'Protection':i===-5?'Commanded':i===-6?'Slews':i===-7?'Skipped':i===-8?'Violations':'Prepare'):btn(line,labels[i],()=>{rows[i].card.open=true;rows[i].card.scrollIntoView({block:'nearest'});});
      if(i>=0)label.style.color=tint(i);
      const bar=el(line,'div','','ap-bar');
      const pos=e=>Math.max(0,Math.min(1,(e.clientX-bar.getBoundingClientRect().left)/bar.clientWidth));
      const when=e=>Math.round(a+(b-a)*pos(e));
      for(const w of items){
        const block=el(bar,'i');block.style.left=100*(w.start-a)/(b-a)+'%';block.style.width=100*(w.end-w.start)/(b-a)+'%';
        block.style.background=i===-4||i===-8?'#ff937a':i===-7?'#ffbf79':i===-6?'#94baff':tint(w.rule);block.title=info(w);
      }
      let from;
      bar.onpointermove=e=>{
        const t=when(e),w=items.find(w=>t>=w.start&&t<w.end);
        detail.textContent=from!=null?'New window · '+iso(Math.min(t,from))+' → '+iso(Math.max(t,from)):w?info(w):iso(t)+' · No assignment';
      };
      if(i===-6)bar.onclick=e=>{
        const t=when(e),idx=items.findIndex(w=>w.start<=t&&t<w.end);
        if(idx>=0)inspect?.(idx,t);
      };
      if(i>=0){
        bar.onpointerdown=e=>{bar.setPointerCapture(e.pointerId);from=when(e);};
        bar.onpointercancel=()=>{from=null;};
        bar.onpointerup=e=>{
          const t=when(e),v=from;from=null;
          if(v!=null&&Math.abs(t-v)>=(b-a)*3/bar.clientWidth)rows[i].writeRange(Math.min(v,t),Math.max(v,t));
        };
      }
    }
    lane(-1,selected);
    if(result.transitions){
      lane(-6,result.transitions);
      if(result.blocked.length)lane(-7,result.blocked);
      if(result.violations.length)lane(-8,result.violations);
    }
    if(result.safety){
      lane(-4,result.safety);
      lane(-5,result.executed);
      const total=result.safety.reduce((n,r)=>n+r.end-r.start,0);
      el(output,'p','Protection · '+sec(total).toLocaleString()+' s overriding nominal commands. Dynamics available '+iso(result.modelStart)+' → '+iso(result.modelEnd)+'.');
    }
    if(result.tracked)lane(-2,result.tracked);
    if(result.preparations.length)lane(-3,result.preparations);
    const groups=labels.map(()=>[]);
    for(const w of contacts)groups[w.rule].push(w);
    groups.forEach((g,i)=>lane(i,g));
    if(result.command)el(output,'p','Command file time is reserved and excluded from these assignments.');
    if(result.transitions?.length)inspect=transitionPreview(ctx,output,result,slew,worker,lanes,detail);
    const notes=el(output,'details');
    el(notes,'summary','Decisions · '+rejections.length+(rejections.length===1?' unused window':' unused windows'));
    if(result.blocked?.length||result.violations?.length)notes.open=true;
    const log=el(notes,'div','','ap-log');
    const list=[...(result.violations??[]),...(result.transitions??[]),...(result.safety??[]),...(result.decisions??[]).filter(w=>!w.met),...rejections,...selected,...(result.decisions??[]).filter(w=>w.met)];
    let idx=0;
    function more(){
      const end=Math.min(list.length,idx+40);
      for(;idx<end;idx++){const w=list[idx];el(log,'p',w.start==null?labels[w.rule]+' · '+w.reason:info(w));}
      next.hidden=idx>=list.length;
    }
    const next=btn(notes,'Show more',more);more();
    btn(output,'Export schedule CSV',()=>csv(result));
  }
  const watch=new MutationObserver(()=>{if(!form.isConnected){clear();watch.disconnect();}});
  form.addEventListener('input',()=>{if(job||output.childElementCount)clear('Changed · resolve again');});
  for(const n of [mode,step,start,end,analysis,transit.mode,transit.handoff,transit.optimize])n.addEventListener('input',update);
  clear();update();
  return {controls,enabled,update,connect:fn=>{readProgram=fn;},read:()=>enabled()?{...transit.read(),mode:mode.value,start:time(start),end:time(end),step:step.valueAsNumber,...(analysis.value==='on'&&{assess:{tolerance:tol.valueAsNumber,settle:wait.valueAsNumber,step:verify.valueAsNumber}}),...(!priority()&&{gap:gap.valueAsNumber})}:undefined};
}
