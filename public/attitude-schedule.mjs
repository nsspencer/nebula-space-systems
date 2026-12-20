// All resolved intervals are half-open integer UTC milliseconds. Build once,
// then use binary search for deterministic random access from every consumer.
import {routeWindows} from './geography.mjs';

export const eventSources={any:'Whole requested window',ascending:'Ascending node',descending:'Descending node',perigee:'Perigee',apogee:'Apogee',burn:'Maneuvers',coast:'Coast segments',intervals:'Imported / Workbench intervals'};
export const strategies={priority:'Priority & dwell',value:'Maximum total value',duration:'Maximum weighted time'};
export const protections={immediate:'Allow interruption',dwell:'Protect minimum dwell',window:'Protect entire contact'};
export const groundLight={any:'Any ground lighting',day:'Sun above threshold',night:'Sun below threshold'};
const ms=s=>Math.round((s??0)*1000);
const check=(v,msg)=>{if(!v)throw Error('Pointing schedule · '+msg);};
export function validateSchedule(p){
  const s=p.schedule;
  if(s!=null){
    check(Number.isSafeInteger(s.start)&&Number.isSafeInteger(s.end)&&s.end>s.start&&Math.max(Math.abs(s.start),Math.abs(s.end))<=864e13,'Choose increasing UTC bounds.');
    check(Object.hasOwn(strategies,s.mode??'priority'),'Unknown selection method.');
    check(Number.isSafeInteger(ms(s.step??10))&&ms(s.step??10)>=1,'Search step must be at least 1 ms.');
    if(s.assess!=null){
      check(Number.isFinite(s.assess.tolerance)&&s.assess.tolerance>=0&&s.assess.tolerance<=180,'Specify an angular tolerance from 0 to 180 degrees.');
      check(Number.isFinite(s.assess.step)&&ms(s.assess.step)>0,'Use a positive assessment step.');
      check(Number.isFinite(s.assess.settle??0)&&(s.assess.settle??0)>=0,'Use a nonnegative settling time.');
    }
    check(Number.isFinite(s.gap??0)&&(s.gap??0)>=0,'Use a nonnegative separation.');
  }
  for(const r of p.rules??[]){
    if(r.startUtc!=null||r.stopUtc!=null)check(r.start==null&&r.stop==null,'Use one time basis per rule.');
    const configured=['repeat','count','dwell','maxDwell','delay','cooldown','hysteresis','lead','recovery','betaMin','betaMax','startUtc','stopUtc','weight','protection','ground','prepare','sunElevation','event','intervals','conditionId','scalarId','threshold','relation','deadband','openOffset','closeOffset'].some(k=>r[k]!=null);
    if(!s){check(!configured,'Choose a planning window for scheduling controls.');continue;}
    for(const k of ['dwell','maxDwell','delay','cooldown','repeat','lead','recovery','prepare','hysteresis'])
      check(r[k]==null||Number.isFinite(r[k])&&r[k]>=0&&(k==='hysteresis'||r[k]===0||ms(r[k])>=1),'Check '+k+'. Use nonnegative values and millisecond or coarser timing.');
    for(const k of ['conditionId','scalarId'])if(r[k]!=null)check(typeof r[k]==='string'&&r[k].trim(),'Choose a Workbench source.');
    if(r.scalarId){
      check(Number.isFinite(r.threshold)&&['above','below'].includes(r.relation??'above'),'Choose a threshold and comparison.');
      check(Number.isFinite(r.deadband??0)&&(r.deadband??0)>=0,'Release band must be nonnegative.');
    }else check(r.threshold==null&&r.relation==null&&r.deadband==null,'Choose a scalar for the threshold.');
    check(!r.maxDwell||ms(r.maxDwell)>=ms(r.dwell),'Maximum dwell is shorter than minimum dwell.');
    check(Object.hasOwn(eventSources,r.event??'any'),'Unknown event selection.');
    check(Number.isFinite(r.openOffset??0)&&Number.isFinite(r.closeOffset??0),'Check event offsets.');
    if(['ascending','descending','perigee','apogee'].includes(r.event))
      check(ms(r.openOffset)<ms(r.closeOffset),'End offset must be after start offset for a crossing.');
    if(r.event==='intervals')check(Array.isArray(r.intervals)&&r.intervals.length&&r.intervals.every(w=>Number.isSafeInteger(w?.start)&&Number.isSafeInteger(w.end)&&w.start<w.end),'Provide increasing UTC start and stop times for each interval.');
    check(Object.hasOwn(protections,r.protection??'dwell'),'Invalid interruption policy.');
    check(Number.isFinite(r.weight??1)&&(r.weight??1)>=0,'Value must be nonnegative.');
    check(Object.hasOwn(groundLight,r.ground??'any')&&(!r.ground||r.ground==='any'||r.kind==='target'&&r.target.startsWith('point:')),'Ground lighting requires a geographic target.');
    for(const k of ['betaMin','betaMax','sunElevation'])check(r[k]==null||Number.isFinite(r[k])&&Math.abs(r[k])<=90,'Check '+k+' within ±90°.');
    check((r.betaMin??-90)<=(r.betaMax??90),'Check the solar beta range.');
    check(!(r.lead||r.recovery)||r.light==='eclipse','Preparation and recovery require an umbra rule.');
    check(!r.hysteresis||r.kind==='target'&&r.target.startsWith('point:')&&r.access!=='always','Elevation hysteresis requires a visible geographic target.');
    for(const k of ['start','stop'])check(r[k+'Utc']==null||Number.isSafeInteger(r[k+'Utc'])&&r[k]==null,'Choose either relative or absolute '+k+'.');
    const [a,b]=limits(r,p.epoch??s.start);
    check(b>a,'The requested interval is empty.');
    check(!r.repeat||Number.isFinite(b-a)&&ms(r.repeat)>=b-a,'Repeat needs a bounded window no longer than the period.');
    check(r.count==null||r.repeat&&Number.isSafeInteger(r.count)&&r.count>0,'Repeat count needs a positive period and integer count.');
    if((s.mode??'priority')!=='priority')check(!r.cooldown&&!r.maxDwell,'Whole-window optimization uses a shared separation instead of cooldown or maximum dwell.');
  }
}
function limits(r,epoch){
  return [r.startUtc??(r.start==null?-Infinity:epoch+ms(r.start)),r.stopUtc??(r.stop==null?Infinity:epoch+ms(r.stop))];
}
function requested(r,epoch,start,end){
  const [a,b]=limits(r,epoch),period=ms(r.repeat);
  if(!period)return b>start&&a<end?[{start:Math.max(a,start),end:Math.min(b,end)}]:[];
  const out=[];
  const first=Math.max(0,Math.floor((start-b)/period)+1);
  for(let i=first;i<(r.count??Infinity)&&a+i*period<end;i++){
    check(Number.isSafeInteger(i),'Repetition index exceeds millisecond precision.');
    out.push({start:Math.max(start,a+i*period),end:Math.min(end,b+i*period)});
  }
  return out;
}
function overlap(left,right){
  const out=[];
  for(let i=0,j=0;i<left.length&&j<right.length;){
    const a=left[i],b=right[j],start=Math.max(a.start,b.start),end=Math.min(a.end,b.end);
    if(start<end)out.push({start,end});
    if(a.end<=b.end)i++;else j++;
  }
  return out;
}
function difference(windows,block){
  const out=[];
  for(const w of windows){
    if(!block||block.start>=w.end||block.end<=w.start){out.push(w);continue;}
    if(w.start<block.start)out.push({start:w.start,end:block.start});
    if(w.end>block.end)out.push({start:block.end,end:w.end});
  }
  return out;
}
function merge(windows){
  const out=[];
  for(const w of windows){
    const last=out.at(-1);
    if(last&&w.start<=last.end)last.end=Math.max(w.end,last.end);
    else out.push({...w});
  }
  return out;
}

// Signed margins permit checking extrema between like-signed samples. A
// coarse step can still miss multiple extrema inside one sampling interval.
export function marginWindows(start,end,step,margin,hysteresis=0){
  check(Number.isSafeInteger(step)&&step>0,'Invalid event spacing.');
  if(start>=end)return [];
  const out=[];
  let active=false,opened,prior;
  function accept(t,v){
    if(prior&&t<=prior.t)return;
    const threshold=active?-hysteresis:0;
    if((v>=threshold)!==active){
      let lo=prior?.t??t,hi=t;
      while(hi-lo>1){
        const mid=lo+Math.floor((hi-lo)/2);
        if((margin(mid)>=threshold)===active)lo=mid;else hi=mid;
      }
      if(active)out.push({start:opened,end:hi});else opened=hi;
      active=!active;
    }
    prior={t,v};
  }
  const point=t=>({t,v:margin(t)});
  function peak(a,b,c){
    if(![a.v,b.v,c.v].every(Number.isFinite))return null;
    const sign=b.v>=a.v&&b.v>=c.v&&b.v<0?1:b.v<=a.v&&b.v<=c.v&&b.v>=-hysteresis?-1:0;
    if(!sign||a.v===b.v&&b.v===c.v)return null;
    let lo=a.t,hi=c.t;
    while(hi-lo>3){
      const d=Math.floor((hi-lo)/3);
      if(sign*margin(lo+d)<sign*margin(hi-d))lo+=d;else hi-=d;
    }
    let best=b;
    for(let t=lo;t<=hi;t++){const x=point(t);if(sign*x.v>sign*best.v)best=x;}
    return best;
  }
  // Delay accepting the centre sample until its two neighbours are known.
  let a=point(start);
  accept(a.t,a.v);
  const stride=Math.min(step,Math.max(1,Math.floor((end-start)/4)));
  let b=point(Math.min(end-1,start+stride));
  // Include both end slopes. A grazing pass may peak entirely between a
  // boundary and the closest ordinary interior sample.
  if(b.t-start>2){
    const first=point(start+1),extreme=peak(a,first,b);
    accept(first.t,first.v);
    if(extreme)accept(extreme.t,extreme.v);
  }
  while(b.t<end-1){
    const c=point(Math.min(end-1,b.t+stride)),extreme=peak(a,b,c);
    if(extreme&&extreme.t<b.t)accept(extreme.t,extreme.v);
    accept(b.t,b.v);
    if(extreme&&extreme.t>b.t)accept(extreme.t,extreme.v);
    a=b;b=c;
  }
  if(b.t-a.t>2){
    const last=point(b.t-1),extreme=peak(a,last,b);
    if(extreme)accept(extreme.t,extreme.v);
    accept(last.t,last.v);
  }
  accept(b.t,b.v);
  if(active)out.push({start:opened,end});
  return out;
}

export function optimizeContacts(contacts,mode='value',gapMs=0){
  // Exact weighted interval scheduling. Each candidate is an indivisible
  // contact and a fixed separation is required between selected contacts.
  const rows=contacts.slice().sort((a,b)=>a.end-b.end||a.start-b.start||a.rule-b.rule);
  const best=[0],take=[];
  for(let i=0;i<rows.length;i++){
    const r=rows[i];
    let lo=0,hi=i;
    while(lo<hi){
      const mid=Math.floor((lo+hi)/2);
      if(rows[mid].end<=r.start-gapMs)lo=mid+1;else hi=mid;
    }
    const value=best[lo]+(r.weight??1)*(mode==='duration'?(r.end-r.start)/1000:1);
    take.push(value>best[i]?lo:-1);
    best.push(Math.max(value,best[i]));
  }
  const selected=[];
  for(let i=rows.length-1;i>=0;){
    if(take[i]===-1){i--;continue;}
    selected.push({...rows[i],reason:'Optimal whole window'});
    i=take[i]-1;
  }
  return {selected:selected.reverse(),score:best.at(-1)};
}

export function priorityContacts(contacts,rules){
  const queue=contacts.slice().sort((a,b)=>a.start-b.start||a.rule-b.rule);
  const selected=[],active=new Set(),release=new Map();
  let i=0,current,entered,t=queue[0]?.start;
  const better=(a,b)=>!b||(rules[a.rule].priority??0)>(rules[b.rule].priority??0)||
    (rules[a.rule].priority??0)===(rules[b.rule].priority??0)&&a.rule<b.rule;
  while(Number.isFinite(t)){
    while(queue[i]?.start<=t)active.add(queue[i++]);
    for(const a of active)if(a.end<=t)active.delete(a);
    let next=queue[i]?.start??Infinity;
    let winner,reason;
    if(current){
      const r=rules[current.rule],min=entered+ms(r.dwell),max=r.maxDwell?entered+ms(r.maxDwell):Infinity;
      if(current.end<=t)reason='Eligibility ended';
      else if(t>=max){
        reason='Maximum dwell';
        if(!r.cooldown)active.delete(current);
      }else{
        winner=current;
        const until=r.protection==='window'?current.end:r.protection==='immediate'?t:min;
        if(until>t)next=Math.min(next,until);
        next=Math.min(next,current.end,max);
      }
    }
    if(reason)release.set(current.rule,t+ms(rules[current.rule].cooldown));
    const locked=winner&&(rules[winner.rule].protection==='window'||
      rules[winner.rule].protection!=='immediate'&&t<entered+ms(rules[winner.rule].dwell));
    if(!locked)for(const a of active){
      if(a===current)continue;
      const ready=release.get(a.rule)??-Infinity;
      if(t<ready){next=Math.min(next,ready);continue;}
      if(a.end-t>=ms(rules[a.rule].dwell)&&better(a,winner))winner=a;
    }
    if(winner!==current){
      if(current){
        selected.push({...current,start:entered,end:t,reason:reason??'Preempted'});
        release.set(current.rule,t+ms(rules[current.rule].cooldown));
      }
      current=winner;
      entered=t;
      if(winner)next=Math.min(next,winner.end,rules[winner.rule].maxDwell?t+ms(rules[winner.rule].maxDwell):Infinity);
      if(reason==='Maximum dwell'&&release.get(selected.at(-1).rule)>t)next=Math.min(next,release.get(selected.at(-1).rule));
    }
    check(next>t,'A schedule transition made no time progress.');
    t=next;
  }
  return {selected,score:null};
}

function eventWindows(r,start,end,step,bounds,state,segments){
  const open=ms(r.openOffset),close=ms(r.closeOffset);
  let intervals;
  if(r.event==='intervals')intervals=r.intervals;
  else if(r.event==='burn'||r.event==='coast'){
    check(segments?.length,'A maneuver or coast rule needs a mission sequence.');
    intervals=segments.filter(row=>(row.type==='coast')===(r.event==='coast'));
  }else{
    const a=Math.max(Math.ceil(bounds?.analysisStart??-Infinity),start-close-1);
    const b=Math.min(Math.floor(bounds?.end??Infinity),end-open+1);
    const rising=r.event==='ascending'||r.event==='perigee';
    function sign(t){
      const v=state(t);
      if(!v?.velocity)return -Infinity;
      const {x,y,z}=v.position,u=v.inertialVelocity??v.velocity;
      if(r.event==='ascending'||r.event==='descending')return z;
      const rate=(x*u.x+y*u.y+z*u.z)/Math.hypot(x,y,z);
      return Math.abs(rate)<1e-12?0:rate;
    }
    intervals=[];
    for(const arc of marginWindows(a,b,step,sign)){
      const t=rising?arc.start:arc.end;
      if(t<=a||t>=b)continue;
      // Exclude gaps in sampled ephemerides and undefined events on a
      // perfectly equatorial/circular orbit.
      const left=sign(t-1),right=sign(t);
      if(!Number.isFinite(left+right))continue;
      intervals.push({start:t,end:t});
    }
  }
  return merge(intervals.map(w=>({start:Math.round(w.start)+open,end:Math.round(w.end)+close}))
    .filter(w=>w.start<w.end).sort((a,b)=>a.start-b.start));
}

export function planPointing(p,{epoch,bindings,command,bounds,solar,inputs,contact,state,segments,progress=()=>{}}){
  const s=p.schedule,step=ms(s.step??10),mode=s.mode??'priority';
  const start=Math.max(s.start,Math.ceil(bounds?.analysisStart??-Infinity)),end=Math.min(s.end,Math.floor(bounds?.end??Infinity));
  const contacts=[],rejections=[],rules=p.rules??[];
  const block=command&&{start:command.rows[0].t,end:command.rows.at(-1).t+1};
  const cache=new Map();
  function phase(key){
    if(!cache.has(key)){
      const arcs=marginWindows(start,end,step,t=>solar(t)?.[key]??-Infinity);
      cache.set(key,arcs);
    }
    return cache.get(key);
  }
  const filter=(windows,f,h)=>windows.flatMap(w=>marginWindows(w.start,w.end,step,f,h));
  for(const [i,r] of rules.entries()){
    progress(i/rules.length);
    if(end<=start)break;
    let windows=requested(r,epoch,start,end);
    if(r.event&&r.event!=='any')windows=overlap(windows,eventWindows(r,start,end,step,bounds,state,segments));
    if(r.conditionId){
      const key='condition:'+r.conditionId;
      if(!cache.has(key))cache.set(key,inputs.intervals(r.conditionId,start,end,step/1000)
        .map(w=>({start:Math.round(w.start),end:Math.round(w.end)})).filter(w=>w.start<w.end));
      windows=overlap(windows,cache.get(key));
    }
    if(r.scalarId){
      const sign=r.relation==='below'?-1:1;
      windows=filter(windows,t=>{
        const value=inputs.at(r.scalarId,t);
        return Number.isFinite(value)?sign*(value-r.threshold):-Infinity;
      },r.deadband??0);
    }
    if(r.light&&r.light!=='any'){
      let mask;
      if(r.light==='penumbra')mask=overlap(phase('outsideCore'),phase('inShadow'));
      else if(r.light==='eclipse'&&(r.lead||r.recovery)){
        // Search across the planning boundary, but never invent eclipses
        // beyond the available trajectory.
        const lead=ms(r.lead),lag=ms(r.recovery);
        const a=Math.max(start-lag,Math.ceil(bounds?.analysisStart??-Infinity));
        const b=Math.min(end+lead,Math.floor(bounds?.end??Infinity));
        mask=merge(marginWindows(a,b,step,t=>solar(t)?.eclipse??-Infinity)
          .map(w=>({start:w.start-lead,end:w.end+lag})));
      }else mask=phase(r.light);
      windows=overlap(windows,mask);
    }
    if(r.betaMin!=null||r.betaMax!=null)windows=filter(windows,t=>{
      const env=solar(t);
      return env?Math.min(env.beta-(r.betaMin??-90),(r.betaMax??90)-env.beta):-Infinity;
    });
    if(r.kind==='target'){
      const geometry=bindings?.[r.target]?.geometry;
      if(geometry?.kind==='route')windows=overlap(windows,routeWindows(geometry,start,end));
      windows=filter(windows,t=>contact(r,t),r.hysteresis??0);
    }
    windows=difference(windows,block);
    if(!windows.length)rejections.push({rule:i,reason:'No eligible window'});
    for(const w of windows){
      const ready=w.start+ms(r.delay);
      if(ready>=w.end||w.end-ready<ms(r.dwell)){
        rejections.push({...w,rule:i,reason:'Too short for delay and dwell'});continue;
      }
      contacts.push({start:ready,end:w.end,eligible:w.start,rule:i,weight:r.weight??1});
    }
  }
  const result=mode==='priority'?priorityContacts(contacts,rules):optimizeContacts(contacts,mode,ms(s.gap));
  const {selected}=result;
  const used=new Set(selected.map(row=>row.rule+'/'+row.eligible));
  if(!s.slew?.optimize)for(const c of contacts)if(!used.has(c.rule+'/'+c.eligible))rejections.push({...c,reason:mode==='priority'?'Priority, lock or cooldown':'Lower objective or separation'});
  const preparations=[];
  let previous=start;
  for(const row of selected){
    const requestedMs=ms(rules[row.rule].prepare);
    if(requestedMs){
      const from=Math.max(previous,row.start-requestedMs,block&&block.end<=row.start?block.end:-Infinity);
      if(from<row.start)preparations.push({start:from,end:row.start,rule:row.rule,reason:'Hold entry orientation'});
      row.preparationMs=row.start-from;
      row.shortfallMs=requestedMs-row.preparationMs;
    }
    previous=row.end;
  }
  const labels=rules.map(r=>r.name||r.target||r.kind);
  progress(1);
  return {...result,mode,start,end,labels,contacts,rejections,preparations,command:block??null};
}

export function selectedAt(rows,t){
  let a=0,b=rows.length;
  while(a<b){const i=Math.floor((a+b)/2);if(rows[i].start<=t)a=i+1;else b=i;}
  const w=rows[a-1];
  return w&&t<w.end?w:null;
}

// Both inputs are ordered and disjoint within each series. Split precisely
// at protection edges even when an entire interruption fits between samples.
export function applyProtection(plan,windows,settings,names){
  const modelStart=settings.start,modelEnd=settings.end;
  const safety=windows.map(w=>({...w,start:Math.max(plan.start,w.start),end:Math.min(plan.end,w.end)})).filter(w=>w.end>w.start);
  const executed=[];
  let j=0;
  for(const [assignment,w] of plan.selected.entries()){
    let start=Math.max(modelStart,w.start);
    const end=Math.min(modelEnd,w.end);
    const emit=stop=>{if(start<stop)executed.push({start,end:stop,rule:w.rule,assignment,reason:'Nominal command'});};
    while(j<safety.length&&safety[j].end<=start)j++;
    for(let k=j;k<safety.length&&safety[k].start<end;k++){
      emit(safety[k].start);
      start=Math.max(start,safety[k].end);
    }
    emit(end);
  }
  return {...plan,safety,executed,modelStart,modelEnd,protectionNames:names};
}

// Evaluate tracking on the actual history. A continuous interval earns dwell
// only after settling. Never add disjoint fragments to satisfy a request.
export function assessPointing(plan,p,sample,progress=()=>{}){
  const {tolerance,step,settle}=p.schedule.assess;
  const tracked=[],decisions=[];
  const spans=plan.executed&&plan.selected.map(()=>[]);
  for(const w of plan.executed??[])spans[w.assignment].push(w);
  let firstViolation=0;
  const violations=plan.violations??[];
  for(const [i,w] of plan.selected.entries()){
    progress(i/plan.selected.length);
    const r=p.rules[w.rule],required=ms(r.dwell),wait=ms(settle);
    let seen=false;
    let pieces=spans?spans[i]:[w];
    while(firstViolation<violations.length&&violations[firstViolation].end<=w.start)firstViolation++;
    const affected=violations[firstViolation]?.start<w.end;
    for(let k=firstViolation;k<violations.length&&violations[k].start<w.end;k++)pieces=difference(pieces,violations[k]);
    const good=pieces.flatMap(v=>marginWindows(v.start,v.end,ms(step),t=>{
      const s=sample(t);
      if(s.segment!==w.rule||s.error==null||!Number.isFinite(s.error))return -Infinity;
      seen=true;
      return tolerance-s.error;
    }));
    let longest=0,total=0;
    for(const arc of good){
      const start=arc.start+wait;
      if(start>=arc.end)continue;
      total+=arc.end-start;longest=Math.max(longest,arc.end-start);
      tracked.push({start,end:arc.end,rule:w.rule,reason:arc.end-start>=required?'Dwell met':'Short fragment'});
    }
    const met=longest>0&&longest>=required;
    const reason=met?'Dwell met':!pieces.length&&affected?'Pointing constraint':!pieces.length&&w.end>plan.modelStart&&w.start<plan.modelEnd?'Protection active':!seen?'No valid tracking data':!good.length?'Outside tolerance':!longest?'Insufficient settling time':'Insufficient continuous dwell';
    decisions.push({...w,met,reason,totalMs:total,longestMs:longest,requiredMs:required});
  }
  progress(1);
  return {...plan,tracked,decisions};
}
