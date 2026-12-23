import {budgetWorker} from './compute-settings.mjs';
import {normalizeRadiation,defaults,modes,geometries,referenceGeometries,solarModes,check,radiationInterval,shieldPlan} from './radiation-settings.mjs';
import {curves,paged,rowsFor,stamp,fmt,doseTrack,loadCoastlines,trackPeak,rateComponents} from './radiation-plots.mjs';
import {makeNode} from './studio-script.mjs';
import {studyRun,publishChannel} from './run-manifest.mjs';
import {newId} from './scenario-contract.mjs';
import {openExport} from './studio-export.mjs';
import {trajectoryBounds} from './trajectory.mjs';

const align=(q,c)=>q.history.map(b=>[(b.time-q.interval.start)/3600000,c(b),b.time]);
const daysLabel=x=>fmt(x)+(Math.abs(x-1)<1e-7?' day':' days');
const short=id=>'rad-'+id+'-'+newId().slice(0,12);
const descriptions={shield:'Dose vs shielding',environment:'Spectrum comparison',trades:'Orbit comparison',matrix:'All cases × depths',map:'Ground track dose',rate:'Rate along orbit',cumulative:'Accumulated dose',
  spectrum:'Incident fluence',effects:'Damage & events',sectors:'Shield sectors',reference:'Reference check'};
import {studyFields,offerStudyFields} from './study-outputs.mjs';
import {radiationBatches} from './specialist-radiation.mjs';
export function openRadiation(ctx,recovered){
  const {el,btn,input,select}=ctx,p=ctx.project,g=ctx.graph;
  const w=ctx.windowFor('radiation','Radiation environment','wide'),host=w.body;
  const byId=new Map(p.records.map(r=>[r[0],r]));
  if(!byId.size){
    el(host,'p','Insert a spacecraft or import an ephemeris to start a radiation study.');
    btn(host,'Insert spacecraft…',()=>{w.close();ctx.ui.vehicle();},'primary');return;
  }
  const selected=ctx.multiple().map(id=>g.items.get(id)?.record?.[0]).filter(Boolean);
  const first=recovered?.data?.id??g.items.get(ctx.selected)?.record?.[0]??selected[0]??p.selectedId??p.records[0][0];
  if(!byId.has(first))throw Error('The original radiation study spacecraft was removed.');
  const initial=byId.get(first),saved=p.workspace.radiation?.[first];
  const bounds=trajectoryBounds(initial);
  const start=Math.max(p.start,bounds.analysisStart),end=Math.min(p.end,bounds.end);
  const raw={...defaults,offset:Math.max(0,start-p.start)/1000,duration:end<p.end?Math.max(0,end-start)/1000:0,...saved,
    ...(selected.length>1?{compare:selected.filter(id=>id!==first)}:{}),...recovered?.data?.settings};
  let job,result,draft,runIndex=0,disposed=false,binding=raw.binding;
  let preferredCase,preferredPane=raw.reference.trim()?'reference':'shield',showComponents=false,mapRate='total';
  const logByPane=new Map();
  const note=(s,warn=false)=>{w.notice.textContent=s;w.notice.classList.toggle('sd-warning',warn);};
  const guard=f=>async()=>{try{await f();}catch(e){note(e.message,true);}};
  function fresh(){check(g===ctx.graph,'Scenario changed. Reopen Radiation to use the latest objects.');}
  const nav=el(host,'nav','','rd-nav'),pages=new Map(),tabs=new Map();
  function display(k){
    for(const [i,v] of pages){v.hidden=k!==i;tabs.get(i).setAttribute('aria-pressed',String(i===k));}
    host.scrollTop=0;
  }
  function page(k,title){
    const b=btn(nav,title,()=>display(k));tabs.set(k,b);b.dataset.tab=k;
    const area=el(host,'section','','rd-page-body');pages.set(k,area);return area;
  }
  const mission=page('mission','Mission'),shield=page('shield','Shielding'),spectra=page('spectra','Particle sources');
  const parts=page('parts','Device response'),results=page('results','Results');
  const verification=page('methods','Methods');
  tabs.get('results').disabled=true;
  const fields={};
  const hint=(parent,text)=>el(parent,'p',text,'rd-hint');
  el(verification,'h3','Environment and dose');
  hint(verification,'Orbit integration uses WGS84 positions at time-bin midpoints. Historic AE8 and AP8 provide 64 differential energies per species. Electron coverage is 0.05–7 MeV and proton coverage is 0.1–300 MeV. Missing populations contribute zero. AE8 MAX with AP8 MIN is a mixed design case, not a percentile or a simultaneous solar phase.');
  hint(verification,'Shield response is tabulated from IRBEM SHIELDOSE-2, silicon detector, nuclear setting 3. A full sphere receives twice the one-hemisphere center result. Compare the same angular convention and dose units. Short arc projections repeat their mean exposure without orbit decay or solar cycle evolution.');
  hint(verification,'Trapped dose along the arc uses local spectra. Mission dose folds the integrated spectrum. The local fold difference measures their numerical disagreement. Repeat at a finer time step and compare longer arcs before interpreting small design differences.');
  el(verification,'h3','Independent numerical checks');
  paged(ctx,verification,[['Reference','Cases','Largest relative difference'],
    ['Native IRBEM · daily integrated flux',26,'0.251%'],['Native IRBEM · orbit to silicon TID',55,'0.2041%'],
    ['Native SHIELDOSE-2 · incident spectra',336,'1.132%'],['SpacePy AE9 replay · electron TID',20,'0.154%']]);
  hint(verification,'These comparisons test implementation agreement using shared physics. Published mission estimates can differ by factors of several across models. The browser does not run AE9/AP9. For uncertainty analysis import matched external spectra for each case and record the version, statistic, period and shield geometry.');
  el(verification,'h3','Limits for design use');
  hint(verification,'No CAD material transport, detector package model, GCR generation or storm prediction. DDD uses proton stopping and NIEL in Si or GaAs. SEE probabilities use supplied cross sections, spectra and Poisson counting. Confirm device-specific bias, temperature, annealing and test margins independently.');
  el(verification,'h3','Published mission comparison');
  hint(verification,'IRENE 1.20 called its 2π hemisphere output “spherical”. Release 1.56 added 4π. For Table 3 of Soria-Santacruz Pich et al., compare AE8 MAX + AP8 MIN at 100 mil (2.54 mm) using 2π. Leave a full-sphere design at 4π and choose 2π for the independent reference on Shielding.');
  paged(ctx,verification,[['Case','Days','2π krad(Si)','Table 3','Delta','4π krad(Si)'],
    ['SMAP',150,.40454,.42,'−3.68%',.80908],['Jason-3',730,14.683,15.63,'−6.06%',29.366],
    ['GPS',730,473.72,481,'−1.51%',947.43],['TDRS-M',731,72.334,89.58,'−19.25%',144.67]]);
  hint(verification,'Nominal orbits only. The article uses different magnetic fields. Exact initial states and GEO longitude are unknown. The largest difference occurs at GEO, where the incident peak electron flux also differs before shielding.');
  const docs=el(verification,'div','','rd-flex');
  const example=el(docs,'a','Open 150-day reference study ↗');example.href='/?studio=polar-reference';example.target='_blank';example.rel='noopener';
  for(const [label,url] of [['IRBEM geometry','https://prbem.github.io/IRBEM/api/radiation_models.html'],
    ['NASA assessment','https://ntrs.nasa.gov/citations/20240012725'],['AE9/AP9','https://www.vdl.afrl.af.mil/programs/ae9ap9/'],
    ['Published mission comparison','https://doi.org/10.1002/2017SW001612'],
    ['IRENE 2π and 4π','https://www.vdl.afrl.af.mil/programs/ae9ap9/files/package/IRENE_V1_56_002_ReleaseNotes.pdf#page=4']]){
    const a=el(docs,'a',label+' ↗');a.href=url;a.target='_blank';a.rel='noopener noreferrer';
  }
  const grid=parent=>el(parent,'div','','rd-grid');
  const row=parent=>el(parent,'div','','rd-flex');
  function number(parent,label,key,min=0,max){
    return fields[key]=input(parent,label,key,raw[key],'number',{min,...(max!=null?{max}:{})});
  }
  const choice=(parent,label,key,options)=>fields[key]=select(parent,label,key,options,raw[key]);
  function area(parent,label,key,placeholder,lines=3){
    const wrap=el(parent,'div','','rd-area'),caption=row(wrap);
    const title=el(caption,'label',label);
    const field=fields[key]=el(wrap,'textarea');field.name=key;field.id='rad-'+key;
    title.htmlFor=field.id;field.setAttribute('spellcheck','false');field.rows=lines;field.value=raw[key]??'';field.placeholder=placeholder;
    const file=el(caption,'input');file.hidden=true;file.type='file';file.accept='.csv,.txt,.dat,.tsv';
    btn(caption,'Load file…',()=>file.click()).setAttribute('aria-label','Load '+label);
    const irene=key==='proton'||key==='electron';
    file.onchange=guard(async()=>{
      const f=file.files[0];if(!f)return;
      file.value='';
      if(irene&&binding)throw Error('Detach the paired source before loading an individual file.');
      let text;
      if(irene&&/^\s*#\s*(?:(?:Ae9Ap9|Irene)\s+(?:Model output file|Software Version)|Model type|Flux (?:type|direction))\s*:/im.test(await f.slice(0,8192).text())){
        const normalized=await importSpectrum(f,key);
        if(!normalized)return;
        text=normalized.csv;
        const src=fields.source;
        const old=src.value.split(' + ').filter(s=>!s.startsWith(key==='electron'?'AE9 v':'AP9 v'));
        src.value=[...old,normalized.source].filter(Boolean).join(' + ');
      }else{
        check(f.size<=8000000,'Use a two-column spectrum up to 8 MB or a supported IRENE export.');
        text=await f.text();
      }
      field.value=text;field.dispatchEvent(new Event('input',{bubbles:true}));
      note('Loaded '+f.name+'. Check the energy range, units and exposure before running.');
    });
    return field;
  }
  const local=el(mission,'div','Loading browser model data…','rd-local');
  local.setAttribute('role','status');
  const a=grid(mission);
  const choices=Object.fromEntries(p.records.map(r=>[r[0],r[1]]));
  const primary=select(a,'Spacecraft','spacecraft',choices,first,true);
  primary.closest('.field').classList.add('rd-wide');
  const model=choice(a,'Trapped particles','model',modes);
  let imported=model.value==='import';
  const lifetime={builtin:imported?0:raw.life,external:imported?raw.life:0};
  const arc=el(mission,'div');
  const t=grid(arc);
  number(t,'Start offset · s','offset');
  number(t,'Span · s  (0 to stop)','duration');
  number(t,'Sample every · s','step',.01,86400);
  const interval=hint(arc,'');
  const lifeRow=grid(mission);
  number(lifeRow,'Design life · years','life');
  const engine=choice(lifeRow,'Catalog solver','engine',{auto:'Automatic',wasm:'WASM if available',js:'JavaScript SGP4'});
  const savedBtn=btn(lifeRow,'Load saved settings',()=>openRadiation(ctx,{data:{id:primary.value,settings:p.workspace.radiation?.[primary.value]}}));
  savedBtn.title='Replace the current inputs with the settings applied to this spacecraft';
  const lifeHelp=hint(mission,'');
  const transfer=row(mission);
  const prepare=btn(transfer,'Prepare IRENE files',()=>launch(false,true));
  const goImport=btn(transfer,'Import AE9 / AP9…',()=>{model.value='import';edited();display('spectra');});
  const transferNote=hint(mission,'');
  const comparison=el(mission,'div');
  const compare=new Set(raw.compare.filter(id=>byId.has(id)&&id!==first));
  const compTitle=el(comparison,'h3');
  const tools=row(comparison);
  const query=el(tools,'input');query.type='search';query.placeholder='Filter spacecraft';query.setAttribute('aria-label',query.placeholder);
  let list=[],offset=0;
  const add=btn(tools,'Add matches',()=>{for(const id of list)compare.add(id);draw();edited();});
  btn(tools,'Clear',()=>{compare.clear();draw();edited();});
  const previous=btn(tools,'‹',()=>{offset=Math.max(0,offset-30);draw();});
  const next=btn(tools,'›',()=>{offset+=30;draw();});
  const box=el(comparison,'div','','rd-fleet');
  function draw(){
    box.replaceChildren();
    compTitle.textContent='Compare orbits · '+compare.size+' additional';
    previous.hidden=next.hidden=list.length<=30;previous.disabled=offset<=0;next.disabled=offset+30>=list.length;
    add.textContent='Add matches ('+list.length+')';add.disabled=!list.length;
    for(const id of list.slice(offset,offset+30)){
      const l=el(box,'label'),n=el(l,'input');n.type='checkbox';n.checked=compare.has(id);
      l.append(document.createTextNode(choices[id]));l.title=choices[id]+' · '+id;
      n.onchange=()=>{if(n.checked)compare.add(id);else compare.delete(id);
        compTitle.textContent='Compare orbits · '+compare.size+' additional';edited();};
    }
  }
  function search(){
    const terms=query.value.toLowerCase().trim().split(/\s+/);
    list=p.records.filter(r=>r[0]!==primary.value&&terms.every(s=>(r[1]+' '+r[0]).toLowerCase().includes(s))).map(r=>r[0]);
    offset=0;draw();
  }
  query.oninput=search;search();
  primary.onchange=()=>{compare.delete(primary.value);search();update();};
  hint(comparison,'Every selected trajectory uses the same inputs. Changing spacecraft keeps your current assumptions for comparison.');
  const layer=grid(shield);
  const geometry=choice(layer,'TID geometry','geometry',geometries);
  geometry.parentElement.classList.add('rd-wide');
  number(layer,'Reference Al · mm','depth',.05,50);
  const layerHelp=hint(shield,'');
  fields.depths=input(shield,'Shield sweep · mm Al','depths',raw.depths,'text');fields.depths.required=false;
  const limits=grid(shield);
  number(limits,'Part tolerance · krad(Si)','limit',1e-10);
  number(limits,'Required design factor','factor',1);
  number(limits,'Covered area · m²','area');
  hint(shield,'Tolerance and factor are editable study assumptions. The dose budget is tolerance divided by factor. Aluminum mass uses 2.70 g/cm³ and the entered area.');
  area(shield,'Optional sectors · mm Al, percent of 4π','sectors','1, 20\n3, 50\n6, 30');
  hint(shield,'For a full sphere, use solid-angle fractions summing to 100%. Sectors are evaluated separately and then combined. This approximation excludes material interfaces and scattering between sectors.');
  el(shield,'h3','Independent reference');
  const comparisonInputs=grid(shield);
  choice(comparisonInputs,'Reference geometry','referenceGeometry',referenceGeometries);
  choice(comparisonInputs,'Reference depth unit','referenceUnit',{mm:'mm Al',mil:'mil Al · 100 mil = 2.54 mm'});
  number(comparisonInputs,'Exposure · days (0 unknown)','referenceDays');
  area(shield,'Optional reference curve · Al depth, krad(Si)','reference','Depth, TID_kradSi',2);
  hint(shield,'For legacy IRENE spherical output select 2π. Studio recomputes at the reference depths and geometry. Your design stays unchanged. Match the exposure, environment and detector before interpreting differences.');
  const builtIn=hint(spectra,'The integrated AE8/AP8 maps describe historical trapped particles. They exclude storm confidence levels and galactic cosmic rays. Choose External mission fluence on Mission to use an independently computed spectrum.');
  const ext=el(spectra,'div');
  const choosePair=row(ext),files=el(choosePair,'input');
  files.type='file';files.accept='.txt,.csv,.dat';files.multiple=true;files.hidden=true;
  btn(choosePair,'Load AE9 + AP9 pair…',()=>files.click());
  el(choosePair,'small','Checks version, statistic, times and positions');
  fields.toleranceKm=input(ext,'Trajectory match tolerance · km','toleranceKm',raw.toleranceKm??.1,'number',{min:0});
  const bindingPanel=el(ext,'div','','rd-binding'),bindingInfo=el(bindingPanel,'span');
  btn(bindingPanel,'Detach pair',()=>{
    binding=null;edited();note('Detached. These editable spectra are now independent of the selected spacecraft.',true);
  });
  files.onchange=guard(async()=>{
    const pair=Array.from(files.files);files.value='';
    if(!pair.length)return;
    const data=await importSpectrum(null,null,pair);
    if(!data)return;
    check(!data.id||data.id===primary.value,'These files were prepared for spacecraft '+data.id+'. Select the matching spacecraft first.');
    binding=data.binding;
    for(const k of ['source','electron','proton'])fields[k].value=data[k];
    // Discard any projection carried over from the built-in study. Only a
    // Studio-generated pair has known endpoint sampling for this setting.
    fields.life.value=data.id&&data.seconds>0?Number((data.seconds/31557600).toPrecision(12)):0;
    edited();note('Loaded matched AE9 and AP9 spectra. Verify the exposure and source before running.');
  });
  fields.source=input(ext,'Source, version, duration and statistic','source',raw.source,'text');
  hint(ext,'Use omnidirectional differential mission fluence in particles/cm²/MeV, in ascending energy order. Exclude per-steradian rates, integral spectra and any separately supplied solar component. Load a supported native IRENE export or paste a two-column table.');
  const pair=grid(ext);pair.classList.add('rd-two');
  area(pair,'Electron · 0.01–10 MeV','electron','MeV, differential_fluence',5);
  area(pair,'Proton · 0.1–1,000 MeV','proton','MeV, differential_fluence',5);
  const comparisonInput=el(spectra,'details');
  el(comparisonInput,'summary','Compare independent incident spectra');
  hint(comparisonInput,'Supply mission-integrated omnidirectional differential fluence in cm⁻² MeV⁻¹ on the same trajectory and interval. Match solar phase, model statistic and species. The comparison does not replace the spectrum used for shielding.');
  fields.spectrumReferenceSource=input(comparisonInput,'Reference model, trajectory and interval','spectrumReferenceSource',raw.spectrumReferenceSource??'','text',{required:false});
  const references=grid(comparisonInput);references.classList.add('rd-two');
  area(references,'Electron reference','electronReference','MeV, differential_fluence',4);
  area(references,'Proton reference','protonReference','MeV, differential_fluence',4);
  const s=grid(spectra);
  const solar=choice(s,'Solar proton exposure','solar',solarModes);
  solar.parentElement.classList.add('rd-wide');
  const events=number(s,'Events per mission','events',1);
  const eventHelp=hint(spectra,'');
  const solarFile=area(spectra,'Solar protons · MeV, particles/cm²/MeV','solarSpectrum','MeV, differential_fluence');
  const part=grid(parts);
  choice(part,'Proton displacement','material',{Si:'Silicon',GaAs:'Gallium arsenide'});
  number(part,'Devices exposed','count',1);
  hint(parts,'For full spherical Al, the model estimates proton displacement damage and equivalent neutron fluence. TID always uses a silicon detector. Optional event rates require measured device data for the same failure mode.');
  area(parts,'Proton cross section · MeV, cm²/device','protonCrossSection','Energy_MeV, cross_section_cm2');
  const ions=grid(parts);ions.classList.add('rd-two');
  area(ions,'Ion response · LET, cm²/device','ionCrossSection','LET, cross_section_cm2');
  area(ions,'At-device ions · LET, cm⁻² per LET','ionSpectrum','LET, differential_fluence');
  hint(parts,'Use direction-averaged device cross sections. LET is in MeV·cm²/mg. At-device ion fluence covers the full mission and remains fixed across depths. Supply a new spectrum for each actual shield design.');
  const footer=el(w.shell,'div','','rd-controls');w.shell.insertBefore(footer,w.notice);
  const run=btn(footer,'Run study',()=>launch(false),'primary');run.id='rd-run';
  const refine=btn(footer,'Run + half-step',()=>launch(true));
  const stop=btn(footer,'Stop',()=>{idle();note('Stopped.');});stop.hidden=true;
  const apply=btn(footer,'Apply settings',guard(()=>commit(false)));
  btn(footer,'Show script',guard(()=>ctx.reviewEdit(preparedSettings().project,'Apply radiation settings')));
  const meta=el(footer,'small');
  function value(){
    const fieldsOut={compare:[...compare],...(binding&&{binding})};
    for(const [k,f] of Object.entries(fields))fieldsOut[k]=f.type==='number'?f.valueAsNumber:f.value;
    return fieldsOut;
  }
  function update(){
    const extMode=model.value==='import';
    bindingPanel.hidden=!binding;
    if(binding)bindingInfo.textContent='Bound to '+binding.id+' · '+binding.count+' position'+(binding.count===1?'':'s')+
      ' checked · max '+fmt(1000*binding.maxErrorKm)+' m · '+(binding.matchedName?'trajectory fingerprint matched':'legacy filename')+'. Detach to edit the spectrum.';
    for(const k of ['source','electron','proton'])fields[k].readOnly=!!binding;
    fields.life.readOnly=extMode&&!!binding;
    builtIn.hidden=extMode;ext.hidden=!extMode;arc.hidden=comparison.hidden=extMode;
    events.parentElement.hidden=solar.value!=='king';
    solarFile.closest('.rd-area').hidden=solar.value!=='csv';
    eventHelp.textContent=solar.value==='king'?'August 1972 stress case, 30–200 MeV only. Applies the specified count once over the design life with no geomagnetic cutoff. It is not an occurrence forecast.':
      solar.value==='off'?'The dose excludes solar events. A trapped-only result is incomplete for many missions.':'Enter the mission-integrated solar proton spectrum at the spacecraft, after any geomagnetic transmission calculation.';
    engine.parentElement.hidden=extMode;
    prepare.hidden=extMode;prepare.disabled=!!job;
    goImport.textContent=extMode?'Open particle sources':'Import AE9 / AP9…';
    transferNote.textContent=extMode?'The browser computes shielding and device effects from your files. AE9/AP9 flux generation requires the separate AFRL solver.':
      'Optional AE9/AP9 exchange · The ZIP contains the primary trajectory and two inputs for the external AFRL solver. Built-in studies need no external software.';
    savedBtn.disabled=!p.workspace.radiation?.[primary.value]||!!job;
    layerHelp.textContent=geometry.value==='sphere'?'Full sphere uses both hemispheres, twice the native IRBEM center column. Select one hemisphere to reproduce the native convention.':
      'This geometry reports TID only. Select full sphere to include sectors, displacement damage and device events.';
    lifeHelp.textContent=extMode?'Supply spectra on Particle sources. Life is descriptive only. Imported mission fluence is never multiplied by years.':
      'Use 0 for the sampled interval. A positive life scales mean trapped exposure only. Check orbit evolution and solar-phase sensitivity.';
    refine.hidden=extMode;
    try{
      const c=normalizeRadiation(value()),period=radiationInterval(p,c);
      interval.textContent=stamp(period.start).slice(0,19)+' – '+stamp(period.end).slice(0,19)+' UTC · '+daysLabel(period.seconds/86400)+
        (c.life?' · mean trapped rate projected ×'+fmt(period.scale):' · actual arc only');
      if(!extMode&&c.step>10)transferNote.textContent+=' AFRL recommends 10 s for low Earth orbits.';
      const cases=(extMode?1:1+compare.size)*(c.model==='both'?2:1);
      meta.textContent=extMode?'External spectra':cases+' case'+(cases===1?'':'s')+' · '+(cases*Math.ceil(period.seconds/c.step)).toLocaleString()+' samples';
    }catch{meta.textContent='Check inputs';}
  }
  const read=()=>{
    fresh();
    const v=value();
    if(v.model==='import'){v.compare=[];v.offset=v.duration=0;v.step=defaults.step;}
    const c=normalizeRadiation(v);shieldPlan(c);radiationInterval(p,c);
    return c;
  };
  function edited(){
    if(imported!==(model.value==='import')){
      lifetime[imported?'external':'builtin']=fields.life.value;
      imported=!imported;
      fields.life.value=lifetime[imported?'external':'builtin'];
    }
    if(job)idle();
    if(result){result=null;results.replaceChildren();tabs.get('results').disabled=true;}
    draft?.touch();note('Edited · Run to update the results.');update();
  }
  // A single pane owns the worker. Messages are tagged so a late response
  // from a stopped run can never replace a newer result or a file import.
  let worker,serial=0;
  const coasts=loadCoastlines();
  function startWorker(){
    if(worker)return worker;
    const client=worker=budgetWorker('/radiation-worker.mjs','Radiation',{workerMiB:96,options:{type:'module',name:'Radiation analysis'}});
    local.dataset.status='loading';local.textContent='Loading browser model data…';
    client.onerror=e=>{
      if(disposed||client!==worker)return;
      client.terminate();worker=null;
      local.dataset.status='failed';local.textContent='Browser engine unavailable · Run to retry';
      const problem=Error(e.message||'Could not load the local solver.');
      if(job)finish(null,problem);else note(problem.message,true);
    };
    client.onmessage=({data})=>{
      if(disposed||client!==worker)return;
      if(data.ready){
        coasts.then(()=>{
          if(disposed||client!==worker)return;
          local.dataset.status=data.maps?'ready':'partial';
          local.textContent=data.maps?'Browser ready · AE8/AP8 and dose'+(data.sgp?' · WASM SGP4':' · JS SGP4'):
            'Browser ready for imports · Belt maps unavailable';
        });
        return;
      }
      if(!job||data.id!==job.id)return;
      if(data.progress!=null){note(Math.round(data.progress*100)+'% · '+data.label);return;}
      finish(data,data.error?Error(data.error):null);
    };
    return client;
  }
  function finish(data,error){
    const op=job;job=null;
    if(!disposed){
      run.disabled=refine.disabled=apply.disabled=false;stop.hidden=true;update();
    }
    if(error)op?.reject(error);else op?.resolve(data);
  }
  function idle(){
    if(!job)return;
    worker?.postMessage({cancel:true,id:job.id});
    finish(null);
  }
  function submit(payload,label){
    idle();
    const client=startWorker();
    const id=++serial;
    return new Promise((resolve,reject)=>{
      job={id,resolve,reject};
      stop.hidden=false;prepare.disabled=run.disabled=refine.disabled=apply.disabled=savedBtn.disabled=true;
      note(label);
      try{client.postMessage({id,...payload});}catch(e){finish(null,e);}
    });
  }
  draft=ctx.recovery.track('radiation',()=> 'Radiation · '+choices[primary.value],mission,
    ()=>({id:primary.value,settings:value()}),recovered);
  for(const f of [...Object.values(fields),primary])f.addEventListener('input',edited);
  w.dispose=()=>{disposed=true;worker?.terminate();finish(null);draft.detach();};
  async function importSpectrum(file,species,pair){
    if(binding&&!pair)throw Error('Detach the paired source before loading an individual file.');
    const data=await submit({file,species,pair,records:[byId.get(primary.value)],settings:{toleranceKm:fields.toleranceKm.valueAsNumber}},'Reading spectra in this browser…');
    return data?.spectrum;
  }
  async function launch(verify,exportOrbit=false){
    try{
      fresh();
      const settings=exportOrbit?normalizeRadiation({offset:fields.offset.valueAsNumber,duration:fields.duration.valueAsNumber,step:fields.step.valueAsNumber,engine:engine.value}):read();
      const records=[primary.value,...settings.compare].map(id=>byId.get(id));
      const data=await submit({project:{start:p.start,end:p.end},records,settings,refine:verify,exportOrbit},
        exportOrbit?'Sampling the primary trajectory for IRENE…':'Calculating in this browser…');
      if(!data||disposed)return;
      if(data.archive){
        const a=el(host,'a'),{blob,filename,count}=data.archive;
        a.href=URL.createObjectURL(blob);a.download=filename;a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(a.href),60000);
        note('Prepared '+count.toLocaleString()+' positions. Extract the ZIP and follow README.txt with the AFRL solver.');
        return;
      }
      result=data.result;
      result.manifest=studyRun(p,'radiation','@radiation:'+records[0][0],{settings,records,refine:verify},
        records.map(r=>'sat:'+r[0]),{model:'Silicon · trapped radiation',referenceOrbit:'Scenario trajectories',
          pedigree:data.result.runs.map(q=>q.pedigree)});
      offerStudyFields(ctx,w,studyFields(result.manifest,radiationBatches(result,{input:{settings}})),footer);
      showResults();
    }catch(e){if(!disposed)note(e.message,true);}
  }
  function preparedSettings(){
    fresh();
    const settings=read(),id=primary.value;
    const project=ctx.snapshot();
    project.workspace.radiation={...project.workspace.radiation,[id]:settings};
    return {project,settings,id};
  }
  async function commit(publish){
    const {project,settings,id}=preparedSettings();
    let focus='sat:'+id;
    if(publish){
      const q=result.runs[runIndex];
      const stepSeconds=Math.min(86400,Math.max(.1,settings.step*q.stats.bins));
      const lab=project.lab=structuredClone(g.lab),channels=[];
      const series=[['rate','Belt dose rate','rad(Si)/h','hold',q.history.map(b=>[b.start,b.rate*3600]).concat([[q.interval.end,q.history.at(-1).rate*3600]])],
        ['tid','Belt dose','rad(Si)','linear',[[q.interval.start,0],...q.history.map(b=>[b.end,b.cumulative])]]];
      const label=q.name.slice(0,34)+' · '+settings.depth+' mm · '+q.source;
      for(const [k,name,unit,interpolation,values] of series){
        const key=short(k);channels.push(key);
        publishChannel(lab,makeNode(key,'measurements',{name:(name+' · '+label).slice(0,90),params:{
          unit,interpolation,source:('Frozen · '+q.source+' · '+q.id+' · '+settings.depth+' mm Al · '+settings.geometry).slice(0,110),
          frame:'Silicon · sampled trapped particles',csv:values.map(([t,y])=>stamp(t)+','+y).join('\n')}}),result.manifest,'belt-'+q.id+'-'+q.model+'/'+k);
      }
      focus=short('report');
      lab.reports.push({id:focus,name:('Radiation history · '+label).slice(0,95),channels,stepSeconds,
        selection:{start:q.interval.start,end:q.interval.end}});
    }
    await ctx.change(project,focus,publish?'Published frozen radiation history':'Applied radiation settings');
    draft.clear();w.close();
    if(publish)await ctx.run({id:focus});
    else openRadiation(ctx,{data:{id,settings}});
  }
  function showResults(){
    results.replaceChildren();display('results');tabs.get('results').disabled=false;
    const {runs,settings:c}=result;
    const controls=grid(results);
    const selectedIndex=Math.max(0,runs.findIndex(q=>q.id+'-'+q.model===preferredCase));
    const cases=select(controls,'Case','case',Object.fromEntries(runs.map((r,i)=>[i,r.name+' · '+r.source])),selectedIndex,true);
    cases.closest('.field').classList.add('rd-wide');
    const pane=select(controls,'Result','output',descriptions,preferredPane);
    const panel=el(results,'div');
    runIndex=0;
    function switchCase(){
      runIndex=+cases.value;
      const q=runs[runIndex];
      for(const option of pane.options){
        option.disabled=({environment:!q.comparisons.length,map:!q.history.length,rate:!q.history.length,cumulative:!q.history.length,reference:!q.reference.length,
          sectors:!q.sector,effects:!q.focus.effects,trades:runs.length<2,matrix:runs.length<2})[option.value]??false;
      }
      if(pane.selectedOptions[0]?.disabled)pane.value='shield';
      render();
    }
    function render(){
      const q=runs[runIndex],key=pane.value,weighted=key==='sectors',v=weighted?q.sector:q.focus;
      preferredCase=q.id+'-'+q.model;preferredPane=key;
      panel.replaceChildren();
      const summary=el(panel,'div','','rd-summary');
      const metric=(k,x,unit='')=>{
        const item=el(summary,'div');el(item,'small',k);el(item,'strong',fmt(x));el(item,'small',unit);
      };
      metric(weighted?'Sector TID':'Mission TID',v.total/1000,weighted?'krad(Si) · weighted':'krad(Si) · '+v.depth+' mm Al');
      metric('Required rating',v.requiredKrad,'krad(Si) · factor '+fmt(c.factor));
      if(c.model==='import')metric('Budget headroom',v.headroomKrad,'krad(Si) · supplied fluence');
      else metric('TID budget life',v.lifeYears,'years · fixed events');
      if(weighted)metric('Mean shielding',v.meanDepth,'mm Al · by solid angle');
      else metric('First within budget',q.firstMeets,'mm · tested depths');
      const what=el(panel,'div','','rd-context');
      const partial=!q.spectra.proton||!q.spectra.electron;
      const label=v.total===0?'Check flux coverage':partial?'Partial spectrum · '+(v.meets?'inside budget':'over budget'):v.meets?'Inside TID budget':'Over TID budget';
      el(what,'strong',label,!partial&&v.total&&v.meets?'rd-ok':'rd-warn');
      const span=q.days==null?'':q.days<365?' · '+daysLabel(q.days):' · '+fmt(q.interval.years)+' y';
      el(what,'span',geometries[c.geometry]+span+' · '+q.stats.engine);
      const {environment:e,shielding:d,unmet}=q.pedigree;
      const details=el(panel,'details');
      el(details,'summary','Environment & shielding · '+e.origin+' · '+unmet.length+' review items');
      hint(details,e.source+' · '+e.statistic+(e.percentile!=null?' · '+e.percentile+'th fluence percentile':' · no dose percentile'));
      hint(details,(e.startUTC?e.startUTC+' – '+e.endUTC:'Exposure dates unverified')+' · '+e.validity);
      if(e.binding)hint(details,(e.binding.matchedName?'Trajectory fingerprint matched':'Legacy file')+' · '+e.binding.count+' position'+(e.binding.count===1?'':'s')+' checked · maximum error '+fmt(1000*e.binding.maxErrorKm)+' m.');
      hint(details,d.response+' · '+d.material+' · '+d.geometry+' · '+d.dose);
      hint(details,d.interpolation);
      hint(details,e.fluenceUnit+' · '+Object.entries(e.species).map(([k,[a,b,n]])=>k+' '+a+'–'+b+' MeV ('+n+' channels)').join(' · '));
      if(e.comparisonSource)hint(details,'Independent fluence source · '+e.comparisonSource);
      for(const issue of unmet)el(details,'p',issue,'rd-hint rd-warn');
      if(q.comparisons.length){
        const worst=q.comparisons.filter(r=>r.percent!=null).reduce((a,r)=>!a||Math.abs(r.percent)>Math.abs(a.percent)?r:a,null);
        const note=worst?'Largest relative incident difference '+fmt(worst.percent)+'% at '+worst.energy+' MeV · '+worst.species:'No nonzero incident reference values in range';
        if(key==='environment')hint(panel,note+'. Native nodes match directly. Intermediate energies use log interpolation. Unsupported energies have no residual.');
        else btn(what,'Compare spectra',()=>{pane.value='environment';render();}).title=note;
      }
      if(key==='reference'){
        const info=el(panel,'div','','rd-check');
        const delta=q.reference.reduce((a,b)=>Math.abs(a.percent)>Math.abs(b.percent)?a:b);
        const stampDays=n=>n?fmt(n)+' d':'unknown';
        el(info,'strong',q.comparable?(q.reference.length>1?'Largest difference ':'Difference ')+fmt(delta.percent)+'% at '+fmt(delta.depth)+' mm · '+fmt(delta.estimate)+' vs '+fmt(delta.ref)+' krad(Si)':'Exposure mismatch · comparison withheld',q.comparable?'':'rd-warn');
        el(info,'span','Reference · '+geometries[q.refGeometry]+' · '+stampDays(c.referenceDays)+'   /   Study · '+stampDays(q.days));
        if(!c.referenceDays)el(info,'span','Duration unchecked. Enter reference days under Shielding.','rd-warn');
        if(q.refGeometry!==c.geometry)el(info,'span','Studio recalculated at the reference geometry. The summary above uses your design geometry.');
      }else if(!weighted&&q.history.length&&Math.abs(q.interval.scale-1)>.000001){
        const history=['rate','map','cumulative'].includes(key);
        el(panel,'div',history?'Chart shows the '+fmt(q.interval.seconds/86400)+' day arc only. Summary includes the projected life.':
          'Projected from '+daysLabel(q.interval.seconds/86400)+' · trapped exposure ×'+fmt(q.interval.scale)+' · no orbit evolution beyond that arc','rd-scope');
      }
      const bar=row(panel);
      if(key==='map'){
        const rate=select(bar,'Dose rate','mapRate',rateComponents,mapRate);
        rate.onchange=()=>{mapRate=rate.value;render();};
      }
      const data=key==='environment'?[['Species','MeV','Fluence / cm² / MeV','Reference','Difference','Difference %','Sampling'],
        ...q.comparisons.map(r=>[r.species,r.energy,r.value,r.expected,r.residual,r.percent,r.method])]:rowsFor(q,key,runs,c,mapRate);
      let graphic;
      const group=el(panel,'div');
      const opts=choice=>{graphic=curves(ctx,group,choice);};
      const attr=(title,k,scale=1)=>({title,points:q.curve.map(r=>[r.depth,r[k]*scale])});
      const log=el(bar,'label'),logCheck=el(log,'input');logCheck.type='checkbox';
      logCheck.checked=logByPane.get(key)??(key!=='rate'&&key!=='cumulative');log.append(' Log Y');
      const all=el(bar,'label'),components=el(all,'input');components.type='checkbox';all.append(' Components');all.hidden=key!=='shield';
      components.checked=showComponents;
      components.onchange=()=>{showComponents=components.checked;graph();};
      function graph(){
        group.replaceChildren();graphic=null;
        const base={xTitle:'Al thickness · mm',yTitle:'TID · krad(Si)',logX:true,logY:logCheck.checked,mark:c.depth};
        if(key==='map'){log.hidden=true;graphic=doseTrack(ctx,group,q,mapRate);}
        else if(key==='shield')opts({...base,lines:[attr('Total','total',.001),...(components.checked?[attr('Electrons','electron',.001),attr('Brems','brems',.001),
          attr('Trapped protons','proton',.001),attr('Solar','solar',.001)]:[]),
          {title:'Budget',dashed:true,points:q.curve.map(r=>[r.depth,c.limit/c.factor])}]});
        else if(key==='rate'||key==='cumulative'){
          const rate=key==='rate';
          opts({xTitle:'Hours since arc start',yTitle:rate?'Trapped dose rate · rad(Si)/h':'Trapped TID · rad(Si)',logY:logCheck.checked,
            lines:[{title:rate?'Bin mean':'Cumulative',points:rate?align(q,b=>b.rate*3600):
              [[0,0,q.interval.start],...q.history.map(b=>[(b.end-q.interval.start)/3600000,b.cumulative,b.end])]}],seek:ctx.seek});
        }else if(key==='environment'){
          const lines=['electron','proton'].flatMap(species=>{
            const reference=q.comparisons.filter(r=>r.species===species),s=q.spectra[species];
            if(!reference.length)return [];
            return [...(s?[{title:species,points:Array.from(s.energy,(x,i)=>[x,s.fluence[i]])}]:[]),
              {title:species+' reference',points:reference.map(r=>[r.energy,r.expected]),markers:true}];
          });
          opts({xTitle:'Energy · MeV',yTitle:'Fluence · cm⁻² MeV⁻¹',logX:true,logY:logCheck.checked,lines});
        }else if(key==='spectrum')opts({xTitle:'Energy · MeV',yTitle:'Fluence · cm⁻² MeV⁻¹',logX:true,logY:logCheck.checked,
          lines:Object.entries(q.spectra).map(([title,s])=>({title,points:Array.from(s.energy,(x,i)=>[x,s.fluence[i]])}))});
        else if(key==='effects')opts({...base,yTitle:'Proton DDD in '+c.material+' · MeV/g',
          lines:[{title:'Protons',points:q.curve.map(r=>[r.depth,r.effects.ddd])}]});
        else if(key==='reference'&&q.comparable){
          const points=key=>q.reference.map(r=>[r.depth,r[key]]).sort((a,b)=>a[0]-b[0]);
          const curve=[...new Map([...q.referenceCurve,...points('estimate')])].sort((a,b)=>a[0]-b[0]);
          opts({...base,lines:[{title:'Studio at reference geometry',points:curve},
            {title:'Reference',points:points('ref'),markers:true}]});
        }else if(key==='trades')opts({...base,lines:[q,...runs.filter(r=>r!==q).slice(0,11)].map((r,i)=>({title:(i===0?'Selected · ':'')+r.name+(c.model==='both'?' · '+r.model.toUpperCase():''),points:r.curve.map(v=>[v.depth,v.total/1000])}))});
        else log.hidden=true;
      }
      logCheck.onchange=()=>{logByPane.set(key,logCheck.checked);graph();};graph();
      const comparison=['trades','matrix'].includes(key),included=comparison?runs:[q],manifest=result.manifest;
      const exportCases=included.map(r=>({record:r.id,name:r.name,model:r.model,environment:r.source,interval:r.interval,
        pedigree:r.pedigree,sampling:r.stats,warnings:r.warnings}));
      const title=comparison?runs.length+' orbit and environment cases':q.name;
      btn(bar,'Export…',guard(()=>openExport({title:title+' · '+descriptions[key],filename:'radiation-'+(comparison?'comparison':q.id)+'-'+key,
        rows:data,visual:graphic,metadata:{run:{...manifest,state:g===ctx.graph?'current':'stale'},
          settings:c,cases:exportCases,scope:comparison?'All cases':'Selected case',...(key==='map'&&{rateComponent:mapRate}),
          selectedCase:{record:q.id,environment:q.source},environment:q.source,record:q.id,interval:q.interval,
          pedigree:q.pedigree,model:'IRBEM SHIELDOSE-2 response · Si · INUC 3',warnings:comparison?
            [...new Set(included.flatMap(r=>r.warnings))]:q.warnings}})));
      if(q.history.length){
        const top=key==='map'?trackPeak(q,mapRate):q.peak.rate>0?q.peak:null;
        if(top)btn(bar,'Go to peak',()=>ctx.seek(top.time));
        btn(bar,'Publish history',guard(()=>commit(true))).title='Add frozen trapped-particle rate and accumulated dose to Workbench and open a report';
      }
      if(q.refined)hint(panel,'Half-step '+q.refined.step+' s · '+fmt(q.refined.total/1000)+' krad(Si) · change relative to fine result '+fmt(q.refined.percent)+'% · trapped only '+fmt(q.refined.trappedPercent)+'%.');
      if(key==='shield')hint(panel,'TID budget '+fmt(c.limit/c.factor)+' krad(Si). Check each tested depth. Slowing protons can increase dose locally. Lifetime uses the sampled mean and a fixed solar event allowance.');
      if(key==='trades')hint(panel,'Table at '+c.depth+' mm Al. '+(runs.length>12?'The graph shows the selected case and the first 11 others. The table and export include every case.':'Select an orbit in the table to inspect its dose curve.'));
      if(key==='matrix')hint(panel,'Every orbit, environment and shield depth is included. Click a heading to sort. Export includes every page.');
      if(key==='effects')hint(panel,'At '+c.depth+' mm · DDD '+fmt(v.effects.ddd)+' MeV/g in '+c.material+' · P(≥1 event) '+fmt(v.effects.probability)+' for '+c.count+' devices. Missing device data is shown as —.');
      if(key==='sectors')hint(panel,'The weighted row combines solid angles. Peak and history actions use the uniform reference shield.');
      if(q.history.length)hint(panel,'Peak incident flux · electrons >1 MeV  '+fmt(q.stats.ePeak)+' · protons >50 MeV  '+fmt(q.stats.pPeak)+' cm⁻² s⁻¹ · independent of shielding');
      if(key==='map'){
        hint(panel,'Color shows the peak rate at spacecraft altitude in each time bin. Each component uses its own logarithmic scale. Gray slashes mark omitted samples. Dim dots mark modeled zero. Total includes available species only.');
        if(q.stats.minimum>12000&&q.focus.electron>q.focus.proton)
          hint(panel,'Electrons dominate this high orbit. Outer-belt exposure follows magnetic latitude across many longitudes. To see the South Atlantic Anomaly, compare trapped protons in low Earth orbit.');
      }
      if(q.history.length)hint(panel,fmt(q.stats.count)+' samples · Total peak '+fmt(q.peak.rate*3600)+' rad(Si)/h · arc '+fmt(q.arcDose)+' rad(Si) · local fold difference '+fmt(q.foldError==null?null:100*q.foldError)+'%. History excludes solar events and lifetime scaling.');
      if(q.warnings.length)el(panel,'p',q.warnings.join(' '),'rd-hint rd-warn');
      const inspectCase=r=>{
        const item=runs.findIndex(v=>v.id===r[19]&&v.source===r[1]);
        if(item>=0){cases.value=String(item);pane.value='shield';switchCase();host.scrollTop=0;}
      };
      paged(ctx,panel,data,['map','rate','cumulative'].includes(key)?r=>ctx.seek(Date.parse(r[0])):
        ['trades','matrix'].includes(key)?inspectCase:null);
      note(runs.length+' case'+(runs.length===1?'':'s')+' · '+descriptions[key]+' · Browser calculation · Screening estimate · '+(c.solar==='off'?'Solar events excluded':'Includes solar protons'));
    }
    pane.onchange=render;cases.onchange=switchCase;switchCase();
  }
  update();display('mission');
  note('AE8/AP8 climatology · SHIELDOSE-2 response · Check external spectra and geometry for design use.');
  startWorker();
}
