// One optional inspector across the live viewer. The main Earth and ride
// readouts use the state that was just drawn. Only a sky selection or a
// second spacecraft needs an additional, single-object sampler.
const get=id=>document.getElementById(id);
const put=(node,value)=>{if(node.textContent!==value)node.textContent=value};
const angle=(v,p,n)=>Math.abs(v).toFixed(3)+'° '+(v<0?n:p);
const utc=time=>new Date(time).toISOString().replace('T',' ').slice(0,19);
function makeRows(node,rows){
  const group=document.createDocumentFragment();
  for(const [key,value] of rows){
    const row=document.createElement('div'),label=document.createElement('dt'),reading=document.createElement('dd');
    label.textContent=key;reading.textContent=value;
    if(value==='Unknown')reading.className='sat-muted';
    row.append(label,reading);group.append(row);
  }
  node.replaceChildren(group);
}

export function createSatellitePanel({panels,lookup,owners,timeNow,isLive,rate}){
  const panel=get('satellite-panel'),close=get('sat-detail-close'),content=panel.querySelector('.sat-content');
  const buttons=[...document.querySelectorAll('[data-sat-details]')];
  const sky='sky',orbit='orbit',target='target';
  const subjects={[sky]:null,[orbit]:null,[target]:null};
  const vitals=['sat-height','sat-speed','sat-lat','sat-lon'].map(get);
  const note=get('sat-note'),clock=get('sat-clock'),status=get('sat-clock-mode');
  let active,trigger,version=0,facts,age,sample,drawn,drawnTime,skyTime;
  function expanded(){
    for(const b of buttons){
      const source=b.dataset.satDetails;
      b.hidden=!subjects[source];
      b.setAttribute('aria-expanded',String(source===active&&!panel.dataset.nssState));
    }
  }
  function hide(focus=false){
    if(!active)return;
    const restore=trigger;
    ++version;
    active=trigger=facts=age=sample=null;
    panel.hidden=true;
    expanded();
    if(focus&&restore&&!restore.hidden)restore.focus({preventScroll:true});
  }
  function paint(){
    if(!active||panel.dataset.nssState)return;
    const time=(active===sky?skyTime:drawnTime)??timeNow();
    const mode=isLive()?'Live':rate()===0?'Paused':'Simulation';
    put(status,mode);
    if(status.dataset.mode!==mode)status.dataset.mode=mode;
    const stamp=utc(time)+' UTC';
    if(clock.textContent!==stamp){clock.textContent=stamp;clock.dateTime=new Date(time).toISOString()}
    if(age&&facts)put(get('sat-age'),age(facts.epoch,time));
    const state=active===orbit?drawn:sample?.(time);
    const valid=state&&[state.altitude,state.speed,state.latitude,state.longitude].every(Number.isFinite);
    const values=valid?[state.altitude.toFixed(2)+' km',state.speed.toFixed(3)+' km/s',
      angle(state.latitude,'N','S'),angle(state.longitude,'E','W')]:['—','—','—','—'];
    vitals.forEach((el,i)=>put(el,values[i]));
    const spec=subjects[active]?.[16];
    const reason=!valid?(active!==orbit&&!sample?'Reading trajectory…':'No position at this time'):
      spec?.insertion>time?(spec.illustrative?'Illustrative departure':'Recorded ascent'):'';
    if(note.textContent!==reason)note.hidden=!reason;
    put(note,reason);
  }
  async function populate(record){
    const ticket=++version;
    sample=facts=age=null;
    const project=!!record[16];
    const source=get('sat-detail-source'),id=(project?'Project ':'NORAD ')+record[0];
    put(source,id);
    const name=get('sat-detail-name');
    put(name,record[1]||id);name.title=name.textContent;
    put(get('sat-age'),'—');put(get('sat-epoch'),'—');
    get('sat-identity').replaceChildren();get('sat-elements').replaceChildren();
    const lines=get('sat-lines');
    lines.hidden=true;lines.open=false;lines.querySelector('pre').textContent='';
    content.scrollTop=0;
    paint();
    // The worker resolves catalog metadata for one ID. A slow reply from
    // a previous selection may never update the new object's card.
    const metadata=project?null:lookup(record[0]).catch(()=>null);
    const library=active===orbit?null:import('/assets/satellite.mjs').catch(()=>null);
    try{
      const model=await import('./satellite-telemetry.mjs');
      if(ticket!==version)return;
      const describe=extra=>model.satelliteTelemetry(record,{owners:owners(),metadata:extra});
      facts=describe(null);age=model.elementAge;
      const elements=facts.kind==='tle'||facts.kind==='omm';
      put(source,(project?facts.source+' · '+record[0]:id+' · '+facts.source));
      put(get('sat-age-label'),elements?'Element age':'From epoch');
      put(get('sat-epoch'),Number.isFinite(facts.epoch)?utc(facts.epoch):'Unknown');
      put(get('sat-orbit').querySelector('summary'),elements?'Mean elements':'Trajectory');
      makeRows(get('sat-identity'),facts.identity);
      makeRows(get('sat-elements'),facts.orbit);
      if(facts.lines){
        lines.querySelector('pre').textContent=facts.lines.join('\n');
        lines.hidden=false;
      }
      paint();
      if(metadata)metadata.then(extra=>{
        if(ticket===version&&extra)makeRows(get('sat-identity'),describe(extra).identity);
      });
      if(library){
        const lib=await library;
        if(ticket!==version)return;
        sample=lib?model.createTelemetrySampler(record,lib):()=>null;
        paint();
      }
    }catch{
      if(ticket===version)put(source,id+' · Element details unavailable');
    }
  }
  function select(key,record){
    if(subjects[key]===record)return;
    subjects[key]=record??null;
    if(key===orbit)drawn=null;
    if(key===sky)skyTime=null;
    if(active===key){
      if(!record)hide();
      else void populate(record);
    }
    expanded();
  }
  for(const button of buttons)button.addEventListener('click',()=>{
    const key=button.dataset.satDetails;
    if(!subjects[key])return;
    const restored=panels.show('panel:satellite');
    if(!restored&&active===key){hide();return}
    trigger=button;active=key;
    panel.hidden=false;
    panel.dataset.subject=key;
    expanded();
    void populate(subjects[key]);
    close.focus({preventScroll:true});
  });
  close.addEventListener('click',()=>hide(true));
  panel.addEventListener('keydown',e=>{
    if(e.key.startsWith('Arrow')||['Home','End','PageUp','PageDown',' '].includes(e.key))e.stopPropagation();
  });
  document.addEventListener('keydown',e=>{
    if(!active||e.key!=='Escape'||panel.dataset.nssState||document.querySelector('dialog[open],:popover-open,#nss-arrange:not([hidden])'))return;
    e.preventDefault();e.stopImmediatePropagation();hide(true);
  },true);
  // Respect the viewer's saved hide/minimize and placement controls.
  new MutationObserver(()=>{expanded();paint()}).observe(panel,{attributeFilter:['data-nss-state']});
  new MutationObserver(()=>{
    if(document.body.matches('.wall,.studio-open')||get('orbit-view').classList.contains('picking'))hide();
  }).observe(document.body,{attributeFilter:['class']});
  return {
    select,hide,
    sky(time){skyTime=time;if(active===sky)paint()},
    orbit(time,state){drawnTime=time;drawn=state;if(active===orbit||active===target)paint()},
    closeView(key){if(active===key)hide()}
  };
}
