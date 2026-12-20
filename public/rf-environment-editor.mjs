import {normalizeEnvironment,environmentOptions,environmentFields,checkEnvironmentUse} from './rf-environment.mjs';

const css='.rf-env .rf-env-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(138px,100%),1fr));gap:3px 8px}.rf-env .rf-env-grid label{min-width:0}.rf-env [hidden]{display:none!important}.rf-env .rf-env-switch{display:flex!important;align-items:center;gap:8px;cursor:pointer;padding:4px 0}.rf-env .rf-env-switch input[type=checkbox]{width:auto!important;margin:0;accent-color:#82d7de;flex:none}.rf-env .rf-env-switch b{font-size:12px!important;color:#9ce3e7}.rf-env textarea{min-height:60px;resize:vertical;width:100%;font:inherit}.rf-env .rf-env-source{color:#8adce0;line-height:1.6}';
function el(parent,tag,message,cls){
  const n=document.createElement(tag);
  if(message)n.textContent=message;
  if(cls)n.className=cls;
  parent.append(n);
  return n;
}
function rows(value,utc){
  return value.trim().split(/\r?\n/).filter(row=>row.trim()).map(row=>row.split(',').map((x,i)=>{
    const v=x.trim();
    if(!v)return NaN;
    if(i||!utc)return Number(v);
    if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?Z?$/.test(v))return NaN;
    const stamp=Date.parse(v.endsWith('Z')?v:v+'Z');
    if(!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,10)!==v.slice(0,10))return NaN;
    return stamp;
  }));
}

// The same editor is mounted in an RF link or on a shared path environment.
// This function does not touch the active scenario until its caller applies the form.
export function mountEnvironment(form,p={}){
  const config=normalizeEnvironment(p.rfEnvironment)??{};
  const box=el(form,'details',null,'rf-env');
  el(box,'style',css);
  const summary=el(box,'summary');
  el(box,'p','Ground paths only. Existing weather, clear-sky tables and antenna temperatures remain active. Enter only residual losses and temperatures there to avoid counting them twice.','sd-source');
  const refs={},sections={};
  function field(host,key,label,type='number',def='',lo,hi){
    const wrapper=el(host,'label',label,'field');
    const f=refs[key]=el(wrapper,type==='textarea'?type:'input');
    f.name='env-'+key;
    if(type!=='textarea')f.type=type;
    if(type==='number'){
      f.min=lo;f.max=hi;f.step='any';f.required=true;
    }
    f.value=config[key]??def;
    return f;
  }
  function collection(host,key,label,sample,utc=false){
    const ta=field(host,key,label,'textarea');
    ta.placeholder=sample;ta.rows=4;ta.spellcheck=false;
    ta.value=config[key]?.map(row=>row.map((x,i)=>utc&&!i?new Date(x).toISOString():x).join(',')).join('\n')??'';
    const fileLabel=el(host,'label','Load CSV','field');
    const file=el(fileLabel,'input');file.type='file';file.accept='.csv,.txt';file.name='env-'+key+'-file';
    const status=el(host,'p','','sd-source');
    file.onchange=async()=>{
      const item=file.files[0];
      if(!item)return;
      try{
        if(item.size>2*1024*1024)throw Error('Choose a CSV file up to 2 MB.');
        const value=(await item.text()).trim().replace(/^(?:utc|time|azimuth|az)[^\r\n]*\r?\n/i,'');
        const data=rows(value,utc);
        normalizeEnvironment(utc?{cloud:true,history:data}:{terrain:true,horizon:data});
        if(!data.length)throw Error('No data in the file.');
        ta.value=value;status.textContent=data.length+' rows loaded';
        ta.dispatchEvent(new Event('input',{bubbles:true}));
      }catch(e){status.textContent=e.message;}
    };
    return ta;
  }
  for(const [key,[title,min,max,description]] of Object.entries(environmentOptions)){
    const label=el(box,'label','','rf-env-switch');
    const check=refs[key]=el(label,'input');
    check.type='checkbox';check.name='env-'+key;check.checked=!!config[key];
    el(label,'b',title);
    const section=sections[key]=el(box,'div');
    const grid=el(section,'div','','rf-env-grid');
    for(const [name,[caption,def,lo,hi]] of Object.entries(environmentFields[key]??{})){
      field(grid,name,caption,'number',def,lo,hi);
    }
    el(section,'p',(min?min+'–'+max+' GHz. ':'')+description,'sd-source');
    if(key==='terrain')collection(section,'horizon','Azimuth °, minimum elevation °','0,5\n60,14\n180,7\n300,3');
    check.addEventListener('input',update);
  }
  const extra=el(box,'div');
  const history=el(extra,'details');
  el(history,'summary','Optional path time series');
  collection(history,'history','UTC, liquid water kg/m², vertical TECU','2026-10-20T02:00:00Z,0.1,12\n2026-10-20T02:20:00Z,0.3,18',true);
  el(history,'p','Overrides constant liquid water and electron content. Times interpolate linearly and hold the nearest row outside the table.','sd-source');
  const src=field(extra,'provenance','Data source or assumption','text','Scenario assumptions');
  src.maxLength=240;
  const status=el(extra,'p','','rf-env-source');
  status.setAttribute('aria-live','polite');
  const frequency=form.querySelector('[name="frequencyMHz"]');
  const rainRate=form.querySelector('[name="rainRate"]');
  const weather=form.querySelector('[name="environment"]');
  const zenith=form.querySelector('[name="zenithDb"]');
  const clear=el(extra,'button','Set residual zenith loss to zero');
  clear.type='button';
  clear.onclick=()=>{
    zenith.value=0;
    zenith.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const usage=()=>({
    frequencyMHz:frequency?.valueAsNumber,rainRate:rainRate?.valueAsNumber,
    environment:weather?.value.trim().split(/\r?\n/).map(row=>[null,Number(row.split(',')[1])])
  });
  function toggle(section,on){
    section.hidden=!on;
    for(const n of section.querySelectorAll('input,textarea'))n.disabled=!on;
  }
  function update(){
    let count=0;
    for(const [key,section] of Object.entries(sections)){
      toggle(section,refs[key].checked);
      if(refs[key].checked)count++;
    }
    toggle(extra,count>0);
    toggle(history,refs.cloud.checked||refs.ionosphere.checked);
    summary.textContent='Path environment'+(count?' · '+count+' active':'');
    let warning='';
    try{checkEnvironmentUse(Object.fromEntries(Object.keys(sections).map(key=>[key,refs[key].checked])),usage());}
    catch(e){warning=e.message;}
    const residual=(refs.gas.checked||refs.cloud.checked)&&zenith?.valueAsNumber>0;
    clear.hidden=!residual||zenith.disabled;
    status.textContent=[
      warning,
      residual?'Your existing '+zenith.value+' dB zenith loss still applies outside weather samples. Keep it only for additional losses.':'',
      refs.cloud.checked||refs.scintillation.checked?'Reception below 5° is excluded when these models are active.':'',
      refs.rain.checked||refs.scintillation.checked?'Percentiles represent assumed fade margins. Combined terms do not define a joint availability percentile.':''
    ].filter(Boolean).join(' ');
    status.style.color=warning||residual?'#ffcd91':'';
  }
  for(const field of [frequency,rainRate,weather,zenith])field?.addEventListener('input',update);
  update();
  const read=()=>{
    const out={provenance:src.value};
    for(const key of Object.keys(environmentOptions))if(refs[key].checked){
      out[key]=true;
      for(const name of Object.keys(environmentFields[key]??{}))out[name]=refs[name].valueAsNumber;
    }
    if(out.terrain)out.horizon=rows(refs.horizon.value,false);
    if(!history.hidden&&refs.history.value.trim())out.history=rows(refs.history.value,true);
    const config=normalizeEnvironment(out);
    checkEnvironmentUse(config,usage());
    return config;
  };
  return read;
}
