import {budgetWorker} from './compute-settings.mjs';
import {clockLibrary,newStudy,platforms,pntWorkspace,interval,ready,pntAvailabilityCeiling} from './pnt-settings.mjs';
import {installationChoices,installationNode,installationLabel,installedClock} from './rf-installation.mjs';
import {holdover,normalizeClock} from './pnt-clock.mjs';
import {newId} from './scenario-contract.mjs';
import {fmt,stamp} from './radiation-plots.mjs';
import {studyFields,offerStudyFields} from './study-outputs.mjs';
import {renderResults,publishPnt} from './pnt-results.mjs';
import {pntBatches} from './specialist-fields.mjs';
import {studyRun} from './run-manifest.mjs';
import {mountEditor} from './pnt-mount-ui.mjs';

const sources={gnss:'GNSS · coast between fixes',transfer:'Transfer · relative to reference',free:'Free-running · scenario time'};
const blanks=()=>({version:1,clocks:clockLibrary(),studies:[],active:''});
const options=items=>Object.fromEntries(items.map(x=>[x.id,x.name]));
const describe=x=>x==null?'Unbounded':fmt(x)+' s';
const key=()=>newId().replace(/[^a-zA-Z0-9_-]/g,'');
export function openPnt(ctx,recovered,studyId,clockId){
  const {el,btn,input,select}=ctx,p=ctx.project,g=ctx.graph,objects=platforms(p);
  const w=ctx.windowFor('pnt','Positioning, navigation & timing','wide'),host=w.body;
  if(!objects.size){
    el(host,'p','Add a fixed site, moving route or spacecraft to host a receiver.');
    btn(host,'Insert spacecraft…',()=>{w.close();ctx.ui.vehicle();},'primary');return;
  }
  const bank=structuredClone(recovered?.data?.bank??p.workspace.pnt??blanks());
  for(const c of bank.studies)if(!c.hardware){
    const defaults=newStudy(p,c.receiver);
    Object.assign(c,{hardware:{...defaults.hardware,enabled:false},pose:defaults.pose,calibration:'full'});
  }
  const picked=objects.has(ctx.selected)?ctx.selected:null;
  let s=bank.studies.find(c=>c.id===bank.active);
  if(!recovered&&picked&&s?.receiver!==picked)s=bank.studies.find(c=>c.receiver===picked);
  if(studyId)s=bank.studies.find(c=>c.id===studyId);
  if(clockId)s=bank.studies.find(c=>c.local===clockId||c.reference===clockId)??s;
  if(!s){
    s=newStudy(p,picked??objects.keys().next().value,key());s.name=objects.get(s.receiver).name.slice(0,70)+' · PNT';
    bank.studies.push(s);
    if(!bank.clocks.some(v=>v.id===s.local))s.local=bank.clocks[0].id;
    if(!bank.clocks.some(v=>v.id===s.reference))s.reference=bank.clocks.at(-1).id;
  }
  bank.active=s.id;
  const labels=Object.fromEntries(Array.from(objects,([id,v])=>[id,(v.record?'Orbit · ':v.point.geometry?.kind==='route'?'Route · ':'Site · ')+v.name]));
  const nav=el(host,'nav','','rd-nav'),body=el(host,'div','','pnt-body');
  const footer=el(w.shell,'div','','rd-controls');w.shell.insertBefore(footer,w.notice);
  const note=(text,bad=false)=>{w.notice.textContent=text;w.notice.classList.toggle('sd-warning',bad);};
  const guard=fn=>async()=>{try{await fn();}catch(e){note(e.message,true);}};
  const fresh=()=>{if(g!==ctx.graph)throw Error('The scenario changed. Reopen PNT to read the latest trajectories.');};
  const run=btn(footer,'Run study',guard(launch),'primary'),stop=btn(footer,'Cancel run',()=>{cancel();note('Run cancelled.');});
  const pause=btn(footer,'Pause',guard(()=>{
    if(!worker||pause.disabled)return;
    pause.disabled=true;note('Finishing the current receiver block…');
    worker.postMessage({pause:true});
  }));
  const resume=btn(footer,'Resume',guard(()=>{
    if(held)launch(held.compare,held.checkpoint,held.manifest);
  }),'primary');
  resume.title='Restore the paused study in this window. Editing inputs, closing or reloading discards it.';
  const compare=btn(footer,'Compare studies',guard(()=>launch(true)));
  const save=btn(footer,'Apply to scenario',guard(()=>apply()));
  btn(footer,'Show script',guard(()=>ctx.reviewEdit(preparedStudy(),'Apply navigation and timing studies')));
  const size=el(footer,'small');
  const outage=el(host,'p','','rd-hint rd-warn pnt-outage-warning');
  outage.setAttribute('role','status');
  let tab='study',role='local',worker,result,inspect,disposed=false,pane='overview',sample=0,collect,largeRun=false,held;
  const tabs=new Map();
  const draft=ctx.recovery.track('pnt',()=> 'PNT · '+s.name,body,()=>({bank}),recovered);
  const title=(parent,text)=>el(parent,'h3',text);
  const hint=(parent,text)=>el(parent,'p',text,'rd-hint');
  const grid=(parent=body,n=3)=>el(parent,'div','','rd-grid'+(n===2?' rd-two':''));
  const row=(parent=body)=>el(parent,'div','','rd-flex');
  function cancel(){
    if(collect){collect.resolve(null);collect=null;}
    held=null;pause.hidden=resume.hidden=true;
    worker?.terminate();worker=null;inspect=null;result=null;stop.hidden=true;run.disabled=save.disabled=compare.disabled=false;
    if(tabs.has('results'))tabs.get('results').disabled=true;
  }
  w.dispose=()=>{disposed=true;cancel();draft.detach();};
  function matches(c){
    return c.receiver===s.receiver&&c.offsetS===s.offsetS&&c.durationS===s.durationS&&c.stepS===s.stepS&&c.source!=='off';
  }
  function updateSize(){
    const n=bank.studies.filter(matches).length;
    compare.hidden=n<2||s.source==='off';
    compare.title='Compare trial 1 for '+n+' studies with the same receiver, start, duration and step.';
    outage.hidden=true;
    try{
      const {count,start,end}=interval(p,s);
      size.textContent=(s.trials>1?s.trials+' × ':'')+count.toLocaleString()+' epochs · '+fmt((end-start)/36e5)+' h · in browser';
      size.title=stamp(start)+' – '+stamp(end);
      const {missing,percent}=pntAvailabilityCeiling(p,s);
      if(s.source!=='off'&&missing&&percent<s.limits.availability&&tab!=='results'){
        outage.textContent='The planned GNSS outage removes '+missing+' of '+count+' epochs. At most '+fmt(percent)+
          '% can have a fix, below the '+s.limits.availability+'% requirement. Timing can still coast through the gap.';
        outage.hidden=false;
        const anchor=body.querySelector('[name=outageDurationS],[name=limit_availability],[name=durationS]');
        if(anchor)anchor.closest('.rd-grid').after(outage);else body.prepend(outage);
      }
    }catch{size.textContent='Check run interval';}
  }
  function edited(){
    largeRun=false;run.textContent='Run study';compare.textContent='Compare studies';
    const outdated=worker||result||held;cancel();draft.touch();updateSize();
    if(outdated)note('Inputs changed. Run the study to refresh results.');
    if(tab==='limits')preview();
  }
  function control(parent,label,obj,k,choices,refresh=false,prefix=''){
    const name=prefix+k;
    const f=choices?select(parent,label,name,choices,obj[k],true):input(parent,label,name,obj[k]??'',
      k==='name'?'text':'number',k==='name'?{maxLength:90}:{});
    const set=()=>{
      obj[k]=f.type==='number'?(Number.isFinite(f.valueAsNumber)?f.valueAsNumber:null):f.value;
      if(k==='source'&&s.source==='off'&&s.timing==='gnss')s.timing='free';
      if(k==='peer')delete s.missingPeer;
      if(k==='receiver'){
        if(s.peer===s.receiver){s.peer='';s.missingPeer=true;}
        if(s.guide===s.receiver)s.guide='';
        s.transmitters=s.transmitters.filter(id=>id!==s.receiver);
      }
      edited();
      if(refresh)display(tab);
    };
    f.addEventListener(choices?'change':'input',set);
    return f;
  }
  function fields(parent,obj,list,prefix=''){
    for(const [k,label] of Object.entries(list))control(parent,label,obj,k,null,false,prefix);
  }
  function chooseStudy(id){
    s=bank.studies.find(x=>x.id===id);bank.active=id;role='local';pane='overview';sample=0;edited();display('study');
    note('Configure the receiver, review its clock limits or run this study.');
  }
  function installed(parent){
    const available=installationChoices(p,s.receiver,s.installationId);
    if(Object.keys(available).length===1){
      if(s.receiver.startsWith('sat:'))hint(parent,'To share a mount, create an RF antenna on this spacecraft and enable Shared installation & oscillator.');
      return;
    }
    const picker=select(parent,'Receiver installation','installationId',available,s.installationId??'');
    picker.onchange=()=>{if(picker.value)s.installationId=picker.value;else delete s.installationId;edited();display(tab);};
    if(!s.installationId)return;
    try{
      const n=installationNode(p,s.installationId,s.receiver);
      hint(parent,installationLabel(n,p.start+s.offsetS*1000));
      hint(parent,'The shared antenna, fixed LVLH attitude and oscillator replace the local layout, pose and receiver clock. Local lock limits, obstructions, feed loss and GNSS carrier remain active. Timing corrections affect GNSS measurements. Time transfer has separate delays.');
    }catch(e){hint(parent,e.message);}
  }
  function study(){
    const top=row();
    const pick=select(top,'Study','study',options(bank.studies),s.id,true);
    pick.onchange=()=>chooseStudy(pick.value);pick.parentNode.classList.add('pnt-grow');
    btn(top,'Duplicate',()=>{
      const copy=structuredClone(s);copy.id=key();copy.name=s.name.slice(0,81)+' · copy';
      bank.studies.push(copy);chooseStudy(copy.id);
    });
    const remove=btn(top,'Remove study',()=>{
      if(remove.textContent!=='Confirm removal'){remove.textContent='Confirm removal';return;}
      bank.studies.splice(bank.studies.indexOf(s),1);chooseStudy(bank.studies[0].id);
    });remove.disabled=bank.studies.length<2;
    const a=grid(body,2);
    control(a,'Study name',s,'name');control(a,'Receiver',s,'receiver',labels,true);
    installed(body);
    const mount=row();
    btn(mount,'Antenna settings',()=>display('antennas'));
    const hw=s.hardware,active=hw.antennas.filter(a=>a.enabled),platform=objects.get(s.receiver);
    const mode=s.pose.mode==='studio'?platform?.record?.[16]?.attitude??(platform?.record?'LVLH':'Local'):s.pose.mode;
    el(mount,'small',s.installationId?'Shared installation':hw.enabled?active.length+' active · '+(mode==='auto'?'LVLH':mode.toUpperCase())+' · '+s.calibration+' calibration':'Geometry only · antenna and body effects off');
    if(bank.studies.filter(matches).length>1)hint(body,'Compare studies runs the first trial of each matching receiver and interval. Duplicate a study to test a different installation.');
    title(body,'Analysis interval');
    const b=grid();
    fields(b,s,{offsetS:'From scenario start · s',durationS:'Duration · s  (0 to end)',stepS:'Sample interval · s'});
    const trials=row();fields(trials,s,{trials:'Monte Carlo trials'});
    el(trials,'small','Trial 1 drives plots. Repeat to vary clock, GNSS and transfer noise.');
    hint(body,'UTC start '+stamp(p.start)+'   /   '+fmt((p.end-p.start)/36e5)+' h available. Clock initialization and outage offsets begin at the first sample.');
    title(body,'Clock and guidance architecture');
    const d=grid(body,2);
    if(!s.installationId)control(d,'Receiver clock',s,'local',options(bank.clocks));
    control(d,'Evaluate timing using',s,'timing',sources);
    peerPicker(d);
    control(d,'Pointing reference',s,'guide',peers('None · track direction only'));
    context();
    hint(body,'Pointing guidance computes the sightline, slew vector and range rate to a known object above the limb. Track guidance follows the receiver’s Earth-fixed velocity.');
  }
  function peers(none){
    const a={'':none,...labels};delete a[s.receiver];return a;
  }
  function peerPicker(parent){
    const controlField=control(parent,'Reference endpoint',s,'peer',peers('Bench · co-located comparison'),true);
    if(s.missingPeer)controlField.selectedIndex=-1;
  }
  function context(){
    const box=el(body,'div','','rd-check');
    if(s.missingPeer)el(box,'strong','Reference changed. Choose an endpoint in Time transfer.','rd-warn');
    if(s.source==='scenario'&&s.transmitters.length<4)el(box,'strong','Fewer than four navigation transmitters. No position fixes are possible.','rd-warn');
    if(s.fitS>0&&s.fitS<s.stepS*2)el(box,'strong','The rate fit needs three epochs. Increase its window or shorten the sample interval.','rd-warn');
    if(s.stepS>s.link.intervalS)el(box,'span','Exchange cadence is limited by the sample interval. Reduce the step to capture more exchanges.','rd-warn');
    const name=s.source==='nominal'?'Nominal GPS · 24 slots':s.source==='off'?'GNSS off':s.transmitters.length+' scenario transmitters';
    el(box,'span',name+'   /   '+s.link.mode+' every '+s.link.intervalS+' s   /   '+(s.peer?objects.get(s.peer)?.name:'bench'));
    const outages=[];
    for(const [n,c] of [['GNSS',s],['Transfer',s.link]])if(c.outageDurationS>0)outages.push(n+' '+fmt(c.outageStartS)+'–'+fmt(c.outageStartS+c.outageDurationS)+' s');
    if(outages.length)el(box,'span','Scheduled gaps   /   '+outages.join('   ·   '));
  }
  function clocks(){
    const r=row();
    for(const [k,n] of [['local','Receiver'],['reference','Reference']]){
      const b=btn(r,n,()=>{role=k;display(tab);});b.setAttribute('aria-pressed',String(k===role));
    }
    if(s.installationId&&role==='local'){
      installed(body);hint(body,'Edit the oscillator under RF antenna properties. Select Local equipment to use a clock from the study library.');return;
    }
    const c=bank.clocks.find(v=>v.id===s[role]);
    const a=grid(body,2);
    control(a,'Assigned profile',s,role,options(bank.clocks),true);
    control(a,'Profile name',c,'name',null,false,'clock_');
    const line=row();
    btn(line,'Duplicate as new profile',()=>{
      const d={...c,id:key(),name:c.name.slice(0,81)+' · copy'};
      bank.clocks.push(d);s[role]=d.id;edited();display(tab);
    });
    const inUse=bank.studies.filter(v=>v.local===c.id||v.reference===c.id);
    el(line,'small','Edits affect '+inUse.length+' '+(inUse.length===1?'study':'studies')+'. Duplicate first for an independent design.');
    title(body,'Calibration at initialization');
    fields(grid(),c,{biasNs:'Time offset · ns',offsetPpb:'Frequency offset · ppb',agingPpbDay:'Aging · ppb/day',
      phaseSigmaNs:'Initial time σ · ns',frequencySigmaPpb:'Initial frequency σ · ppb',seed:'Realization seed'},'clock_');
    title(body,'Oscillator noise');
    fields(grid(body,2),c,{whitePpb:'White FM Allan deviation · ppb',walkPpb:'Random walk FM Allan deviation · ppb',
      tauS:'Allan reference τ · s',gateS:'Frequency readout gate · s'},'clock_');
    hint(body,'Each noise term is specified at the same τ. One ppb is 10⁻⁹ fractional frequency. Profiles are illustrative. Replace them with measured parameters. Identical profiles use independent noise for the two devices.');
  }
  function navigation(){
    const a=grid();
    control(a,'Navigation signals',s,'source',{nominal:'Nominal GPS · 24 slots',scenario:'Scenario spacecraft',off:'Clock study only'},true);
    if(s.source==='off'){hint(body,'The direct transfer link and oscillator comparisons remain available. Select a matching timing source under Study.');return;}
    control(a,'Elevation mask · °',s.gnss,'maskDeg');control(a,'Signal carrier · MHz',s.gnss,'carrierMHz');
    if(s.source==='scenario'){
      const line=row(),search=input(line,'Filter','filter','','search',{required:false});
      const list=el(body,'div','','rd-fleet');
      const pool=Array.from(objects).filter(([id,v])=>v.record&&id!==s.receiver);
      const choices=new Set(s.transmitters),count=el(line,'small');
      const shown=()=>pool.filter(([id,v])=>(v.name+' '+id).toLowerCase().includes(search.value.toLowerCase()));
      const changed=()=>{s.transmitters=[...choices];count.textContent=choices.size+' selected';edited();};
      const draw=()=>{
        list.replaceChildren();
        for(const [id,v] of shown()){
          const label=el(list,'label'),f=el(label,'input');f.type='checkbox';f.checked=choices.has(id);
          label.append(v.name);f.onchange=()=>{if(f.checked)choices.add(id);else choices.delete(id);changed();};
        }
        count.textContent=choices.size+' selected';
      };
      btn(line,'Add shown',()=>{for(const [id] of shown())choices.add(id);changed();draw();});
      btn(line,'Clear',()=>{choices.clear();changed();draw();});search.oninput=draw;draw();
      hint(body,'Select four or more visible navigation spacecraft. Transmit times can precede the first sample. Imported trajectories need a short lead-in.');
    }else hint(body,'Synthetic GPS geometry varies with UTC. Spaceborne receivers may use a negative mask. The Earth still blocks occulted signals.');
    fields(grid(body,2),s.gnss,{minSignals:'Minimum tracked signals',maxPdop:'Maximum PDOP · 0 disables'});
    hint(body,'A weak geometry can produce large errors even with four signals. Set a PDOP ceiling to reject those fixes. The clock coasts until a fix is accepted.');
    title(body,'Residual errors · 1σ per observation');
    fields(grid(),s.gnss,{codeSigmaM:'Code tracking · m',rateSigmaMps:'Range rate · m/s',orbitSigmaM:'Orbit along sightline · m',
      txClockSigmaNs:'Transmitter time · ns',txDriftSigmaPpt:'Transmitter rate · ppt',atmosphereSigmaM:'Atmosphere · m',multipathSigmaM:'Multipath · m'});
    const r=row(),l=el(r,'label'),n=el(l,'input');n.type='checkbox';n.name='noise';n.checked=s.gnss.noise;l.append('Simulate measurement noise');
    n.onchange=()=>{s.gnss.noise=n.checked;edited();};
    hint(body,'Atmosphere and multipath are zenith residuals. Use zero for a clear space link. Disabling noise preserves formal uncertainties.');
    title(body,'Clock coasting through a GNSS outage');
    fields(grid(body,2),s,{seed:'Navigation seed',fitS:'Rate fit window · s (0 uses Doppler)',outageStartS:'Outage start · s',outageDurationS:'Outage duration · s'});
    hint(body,'A positive window estimates rate from a line fitted to consecutive clock offsets. Until three fixes are available it uses Doppler. The last corrected rate is held through the gap.');
  }
  function transfer(){
    const a=grid();
    peerPicker(a);
    control(a,'Reference clock',s,'reference',options(bank.clocks));
    control(a,'Exchange',s.link,'mode',{'one-way':'One-way','two-way':'Two-way'},true,'link_');
    fields(grid(),s.link,{intervalS:'Exchange interval · s',turnaroundMs:'Turnaround · ms',minElevationDeg:'Ground mask · °'},'link_');
    body.querySelector('[name=link_turnaroundMs]').disabled=s.link.mode==='one-way';
    body.querySelector('[name=link_minElevationDeg]').disabled=!s.peer;
    title(body,'Timestamp and propagation errors');
    fields(grid(),s.link,{timestampSigmaNs:'Timestamp σ · ns',pathBiasNs:'Common bias · ns',pathSigmaNs:'Common uncertainty · ns',
      asymmetryNs:'Forward − reverse · ns',asymmetrySigmaNs:'Asymmetry σ · ns',seed:'Exchange seed'},'link_');
    title(body,'Loss of synchronization');
    const r=grid();
    fields(r,s.link,{outageStartS:'Outage start · s',outageDurationS:'Outage duration · s'},'link_');
    btn(r,'Match GNSS outage',()=>{for(const k of ['outageStartS','outageDurationS'])s.link[k]=s[k];edited();display(tab);});
    hint(body,'The filter coasts when the link is blocked or interrupted. Updates occur at the first sample on or after each due time. Two-way comparison removes common path bias. Timing is relative to the reference clock.');
    context();
  }
  let previewBox;
  function requirements(){
    const a=grid();
    if(s.installationId)installed(body);else control(a,'Receiver profile',s,'local',options(bank.clocks));
    fields(a,s.limits,{durationS:'Required holdover · s',k:'Design margin · σ',timeLimitNs:'Time limit · ns',frequencyLimitPpb:'Frequency limit · ppb'},'limit_');
    control(a,'Timing basis for run',s,'timing',sources);
    previewBox=el(body,'div');preview();
    title(body,'Mission limits · absolute sample p95');
    fields(grid(),s.limits,{positionM:'3D position · m',velocityMps:'3D velocity · m/s',pointingArcsec:'Sightline · arcsec',availability:'Minimum fixes · %',timingAvailability:'Timing availability · %'},'limit_');
    hint(body,'Zero disables an individual error limit. Keep time or frequency enabled. Mission percentiles use available samples only. Review outages separately.');
  }
  function preview(){
    if(!previewBox)return;
    previewBox.replaceChildren();
    try{
      const c=s.installationId?installedClock(installationNode(p,s.installationId,s.receiver).antenna.installation,p.start+1000*s.offsetS):
        bank.clocks.find(x=>x.id===s.local),b=holdover(normalizeClock(c),s.limits);
      const line=el(previewBox,'div','','rd-check');
      el(line,'strong',(b.meets?'Meets':'Outside')+' holdover limits   /   '+describe(b.maxHoldS)+' maximum   /   '+fmt(b.timeBoundNs)+' ns   /   '+fmt(b.frequencyBoundPpb)+' ppb',b.meets?'rd-ok':'rd-warn');
      el(line,'span','Free oscillator from calibration · absolute systematic terms plus '+s.limits.k+'σ at each instant.');
      const d=el(previewBox,'div','','pnt-caps');
      for(const [label,k,prop] of [['Initial frequency σ','maxInitialPpb','frequencySigmaPpb'],['White FM at τ','maxWhitePpb','whitePpb'],['Random walk FM at τ','maxWalkPpb','walkPpb']]){
        const cap=b[k],cell=el(d,'div');el(cell,'small',label);
        const value=el(cell,'strong',cap==null?'Infeasible':fmt(cap)+' ppb');
        if(cap!=null)value.title=String(cap)+' ppb';
        el(cell,'small','Current '+fmt(c[prop])+' ppb');
        if(!s.installationId&&!b.meets&&cap!=null&&cap<c[prop]){
          const create=btn(cell,'Copy at 95% of max',()=>{
            const copy={...c,id:key(),name:c.name.slice(0,68)+' · sized '+(bank.clocks.length+1),[prop]:cap*.95};
            bank.clocks.push(copy);s.local=copy.id;role='local';edited();display('limits');
            note('Assigned '+copy.name+' with '+label+' of '+fmt(copy[prop])+' ppb. Original profile preserved.');
          });
          create.name='size-'+prop;
          create.title='Assign a new receiver profile with '+label+' set to '+(cap*.95)+' ppb';
        }
      }
      hint(previewBox,'Maximum allowed for each parameter if only that parameter changes. Infeasible means the other terms already consume the budget. Compare all profiles under Results.');
    }catch(e){hint(previewBox,e.message);}
  }
  const renderers={study,clocks,navigation,antennas:()=>mountEditor({ctx,body,study:s,objects,edited,redraw:()=>display('antennas'),note}),transfer,limits:requirements,results:()=>{
    inspect=renderResults(ctx,body,result,{pane,sample,navigate:display,guard,note,chooseStudy,
      choose:key=>{pane=key;display('results');},request:i=>{sample=i;worker.postMessage({inspect:i});},
      publish:keys=>apply(keys),bank:result.workspace,state:()=>g===ctx.graph?'current':'stale',signals:(which=true)=>new Promise((resolve,reject)=>{
        if(collect)return reject(Error('The observation export is already being prepared.'));
        collect={resolve,rows:[]};
        note('Reconstructing observations locally…');worker.postMessage({signals:which});
      })});
  }};
  function display(k){
    tab=k;inspect=null;body.replaceChildren();host.scrollTop=0;
    for(const [id,b] of tabs)b.setAttribute('aria-pressed',String(id===tab));
    if(k==='antennas'&&s.installationId)installed(body);
    renderers[k]();updateSize();
  }
  for(const [id,label] of Object.entries({study:'Study',clocks:'Clocks',navigation:'GNSS',antennas:'Antennas',transfer:'Time transfer',limits:'Requirements',results:'Results'})){
    const b=btn(nav,label,()=>display(id));b.dataset.tab=id;tabs.set(id,b);
  }
  function read(){
    fresh();const data=pntWorkspace(p,bank);
    if(!data.studies.some(d=>d.id===bank.active))throw Error('Choose a valid receiver for this study.');
    return data;
  }
  function launch(comparing=false,checkpoint,priorManifest){
    const workspace=read(),c=workspace.studies.find(x=>x.id===workspace.active);
    workspace.studies=comparing?workspace.studies.filter(matches):[c];
    const wanted=new Set();
    for(const test of workspace.studies){
      try{ready(test);}catch(e){throw Error(test.name+' · '+e.message);}
      for(const id of [test.receiver,test.peer,test.guide,...(test.source==='scenario'?test.transmitters:[])])wanted.add(id);
    }
    const {count}=interval(p,c),solves=count*(c.trials+workspace.studies.length-1);
    const trigger=comparing?compare:run;
    if(!checkpoint&&largeRun!==trigger&&(count>=50000||solves>=1000000)){
      largeRun=trigger;trigger.textContent='Run anyway';
      note(solves.toLocaleString()+' epoch solves. Allow roughly '+Math.ceil(count*5/1024)+' MB for histories plus trajectory and export data. This can take a while.',true);
      return;
    }
    largeRun=false;run.textContent='Run study';compare.textContent='Compare studies';
    if(tab==='results')display('study');
    cancel();note('Computing locally…');sample=0;
    const project={start:p.start,end:p.end,targets:[],records:[]};
    const linked=workspace.studies.filter(s=>s.installationId).map(s=>installationNode(p,s.installationId,s.receiver));
    if(linked.length)project.lab={nodes:[...new Set(linked)]};
    // Only the selected endpoints and enabled navigation sources are required.
    for(const [id,obj] of objects)if(wanted.has(id)){
      if(obj.point)project.targets.push({...obj.point,id:id.slice(6)});
      else project.records.push(obj.record);
    }
    const manifest=priorManifest??studyRun(p,'pnt','@pnt:'+c.id,{project,workspace,compare:comparing},
      [...wanted,...workspace.studies.flatMap(s=>[s.installationId||'@clock:'+s.local,'@clock:'+s.reference])],
      {model:'PNT v2',comparison:comparing,referenceOrbit:'Scenario trajectories'});
    const client=worker=budgetWorker(new URL('./pnt-worker.mjs',import.meta.url),'PNT',{workerMiB:96,
      control:v=>v.pause,final:v=>v.error||v.done||v.paused||'epoch' in v||'result' in v});
    stop.hidden=pause.hidden=pause.disabled=false;run.disabled=save.disabled=compare.disabled=true;
    if(checkpoint)note('Restoring '+checkpoint.partial.rows.length.toLocaleString()+' receiver epochs…');
    client.onerror=client.onmessageerror=e=>{if(client!==worker)return;cancel();note(e.message||'PNT worker failed to load.',true);};
    client.onmessage=({data})=>{
      if(client!==worker||disposed)return;
      if(data.error){cancel();note(data.error,true);return;}
      if(data.paused){
        held={checkpoint:data.checkpoint,compare:comparing,manifest};
        client.terminate();worker=null;pause.hidden=true;resume.hidden=false;
        const part=data.part==='base'?'trial 1':data.part;
        note('Paused · '+part+' · '+data.i.toLocaleString()+' of '+data.count.toLocaleString()+
          ' epochs. Resume here before editing, closing or reloading.');
        return;
      }
      if(data.comparison){note('Comparing studies in this browser · '+data.comparison);return;}
      if(data.chunk){
        if(!collect)return;
        for(const row of data.chunk)collect.rows.push(row);
        note(collect.rows.length.toLocaleString()+' observations '+(data.done?'ready for export.':'prepared…'));
        if(data.done){collect.resolve(collect.rows);collect=null;}
        return;
      }
      if(data.epoch){if(data.epoch.i===sample)inspect?.(data.epoch);return;}
      if(data.result){
        result=data.result;result.manifest=manifest;result.workspace=workspace;
        offerStudyFields(ctx,w,studyFields(manifest,pntBatches(result,c)),footer);
        tabs.get('results').disabled=false;stop.hidden=pause.hidden=true;run.disabled=save.disabled=compare.disabled=false;
        const fraction=result.summary.fixes;
        note(result.name+'   /   '+result.local.name+'   /   '+sources[s.timing]+'   /   '+result.rows.length.toLocaleString()+' samples');
        if(!fraction&&s.source!=='off')note('No fixes. Check antenna lock, elevation mask and transmitter geometry.',true);
        pane=data.result.comparisons?'comparison':'overview';display('results');return;
      }
      if(!pause.disabled)note(data.trials?'Monte Carlo · trial '+(data.i+1)+' of '+data.count:'Computing in this browser · '+Math.floor(100*data.i/data.count)+'%');
    };
    try{client.postMessage({project,workspace,compare:comparing,checkpoint});}catch(e){cancel();throw e;}
  }
  function preparedStudy(){
    const project=ctx.snapshot();project.workspace.pnt=read();
    return project;
  }
  async function apply(keys){
    const project=preparedStudy();
    const focus=keys?publishPnt(g,project,result,keys):s.receiver;
    await ctx.change(project,focus,keys?'Published sampled PNT history':'Applied navigation and timing studies');
    draft.clear();w.close();
    if(keys)await ctx.run({id:focus});
  }
  if(clockId){
    tab='clocks';
    if(s.reference===clockId)role='reference';
  }
  cancel();display(tab);
  note(clockId&&s[role]!==clockId?'This profile is unassigned. Choose it in Assigned profile to use it in the current study.':
    'Calculations run in this browser. Apply to keep studies and profiles in the scenario.');
}
