const hour=3600000;
// Allow one missed network poll only with a complete, recent fallback.
// Daily sources need room for two daily checks plus scheduler drift.
const grace={active:8*hour,space:8*hour,full:24*hour,eop:52*hour,owners:52*hour};
const sources={celestrak:['active','space','eop','owners'],spacetrack:['full']};
const iso=ms=>new Date(ms).toISOString();

// Keep incident identities independent of request timestamps, retry counts
// and "previous attempt" text. Only the private publisher stores them.
export function feedHealth({state,prior,attempted,deferred,now}){
  const issues=[],warnings=[],incidents={};
  // Older publishers failed every run during a provider pause. Migrate
  // only the already held sources, never a fresh attempt or a cold start.
  const legacyHeld=new Set();
  if(!state.alerted&&prior&&state.sequence===prior.sequence){
    for(const provider of Object.keys(state.paused)){
      const keys=sources[provider]??[];
      if(keys.some(key=>attempted.has(key)))continue;
      legacyHeld.add('pause-'+provider);
      for(const key of keys)legacyHeld.add(key);
    }
  }
  function incident(key,reason,message,renew=false){
    incidents[key]=reason;
    if(prior&&!renew&&(state.alerted?.[key]===reason||legacyHeld.has(key)))
      warnings.push('Ongoing · '+message);
    else issues.push(message);
  }
  if(deferred.length){
    const details='CelesTrak unreachable. Deferred until next run without polling: '+deferred.join(', ');
    if(prior)warnings.push(details);
    else issues.push(details);
  }
  for(const [name,error] of Object.entries(state.failures)){
    const polled=attempted.has(name);
    const misses=state.transient[name]??(!polled&&error==='fetch failed'?1:0);
    const catalog=name==='active'||name==='full';
    const last=catalog?Date.parse(prior?.[name]):state.checked[name]??state.changed[name];
    const age=now-last;
    const recent=age>=0&&age<grace[name];
    const next=name==='active'?state.poll?.next:state.next[name];
    const details=name+': '+error+(polled?'':' (previous attempt)')+
      (next>now?'. Next eligible '+iso(next):'');
    if(prior&&state.inputs[name]&&misses===1&&recent){
      warnings.push(details+'. Using verified '+(catalog?'publication':'table last checked')+' from '+iso(last));
    }else{
      // Escalate a previously reported transport outage once more when
      // its last good snapshot exceeds the source-specific grace period.
      const expired=misses>0&&grace[name]!==undefined&&!recent;
      incident(name,(expired?'expired:':'')+error,
        details+(expired?' · fallback outside freshness budget':''));
    }
  }
  for(const [provider,error] of Object.entries(state.paused)){
    // A reviewed resume followed by another refusal is a new incident.
    const refusedAgain=sources[provider]?.some(key=>attempted.has(key));
    incident('pause-'+provider,error,provider+' paused for review: '+error,refusedAgain);
  }
  return {issues,warnings,incidents};
}
