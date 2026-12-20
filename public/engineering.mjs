import {engineeringWorker} from './compute-settings.mjs';
import {studyRun,publishChannel} from './run-manifest.mjs';
import {runEngineeringRadiation,radiationChoices,radiationMatches} from './engineering-radiation.mjs';
import {createBatch,engineeringInputs} from './engineering-batch.mjs';
import {annualExampleForName} from './meridian-examples.mjs';
import {lifetimeDefaults,lifetimeChoices} from './engineering-lifetime.mjs';
import {showInvestigation,detachedTrace,incidentIndex,pairDays,checkedProducts,checkedTransfers,productMilestones} from './engineering-dashboard.mjs';
import {planningDefaults,planningChoices} from './engineering-service.mjs';
import {groundDefaults,stationArchive,terminalDefaults,matchesArchiveSite} from './engineering-ground.mjs';
import {exampleResponseCsv,validateResponseCsv,calibrationChoices} from './engineering-calibration.mjs';
import {studyFields,offerStudyFields} from './study-outputs.mjs';
import {assembledVehicle,designChoices,channelUnits,fillDefinition} from './engineering-design.mjs';
import {trajectoryChoices,campaignSettings} from './engineering-orbit.mjs';
export {meridianStudy as integratedExample} from './engineering-meridian.mjs';
import {createVehicle} from './vehicles.mjs';
import {fleetChoices} from './engineering-fleet.mjs';
import {parseTelemetry} from './engineering-avionics.mjs';
import {navigationChoices} from './engineering-navigation.mjs';
import {newEngineering,engineeringFixture,checkEngineering,matchSequenceMass,installedSignals} from './engineering-mission.mjs';
import {installationNode,installationLabel,installationChoices} from './rf-installation.mjs';
import {engineeringOrigin,missionPoints,assignMissionPoint} from './engineering-settings.mjs';
import {operationChoices,engineeringWorkspace,telemetryUnit} from './engineering-settings.mjs';
import {qualificationChoices} from './engineering-qualification.mjs';
import {vehicleChoices} from './engineering-vehicle.mjs';
import {programChoices,reviewPackage,inspectReviewPackage,mergeProgram} from './engineering-program.mjs';
import {signalChoices,signalArchive,validateCalibrationCsv} from './engineering-signals.mjs';
import {tradeChoices,designCases,engineeringDesign,engineeringChanges,engineeringExperiment,promoteEngineeringDesign} from './engineering-trades.mjs';
import {makeNode} from './studio-script.mjs';
import {newId} from './scenario-contract.mjs';
import {openExport} from './studio-export.mjs';
import {download} from './studio-plot.mjs';
import {localSha256} from './local-sha256.mjs';
import {effectiveLimits,pathLimits} from './station-horizon.mjs';


const sections={
  mission:['Mission',['operations.timing','operations.orbit','operations.campaign','operations.requests','exposure','calculations','audit','operations.protection','operations.behavior','operations.environment','operations.structure']],
  vehicle:['Spacecraft',['vehicle.components','vehicle.geometry','vehicle.dynamics','vehicle.patch','vehicle.rails','vehicle.battery','vehicle.panel','vehicle.thermalNodes','vehicle.thermalLinks','vehicle.attitude','vehicle.propulsion','vehicle.environment']],
  qualification:['Integration',[]],
  ops:['Operations',['operations.modes','operations.scheduler','operations.commands','operations.burns','operations.faults','operations.beacons','operations.stations','operations.network','operations.conditions','operations.processing','operations.instrument']],
  fleet:['Fleet',['fleet.settings','fleet.members','fleet.terminals']],
  avionics:['Flight software',['avionics.computer','avionics.tasks','avionics.rules','avionics.monitors','avionics.checkpoints','avionics.reference']],
  payload:['PNT & signals',['signals.navigation','signals.clock','signals.receiver','signals.lab']],
  review:['Requirements',['program.requirements','program.budgets','program.gates','program.failureModes','program.reviews']],
  life:['Program & life',['program.cost','program.work','program.risks','program.life','lifetime','program.encounters','program.lunar']],
  trade:['Trade studies',['study','study.alternatives','study.variables','study.uncertainties','study.criteria']]
};
const explain={
  conditions:'Replay hourly station weather and seeded maintenance and repair intervals in elapsed time. Set the fixed weather loss in Network to zero to use only the archive. Use the first N stations, or enter comma-separated IDs to override the count. Zero selects all. Survey first defers routine downlinks during observation opportunities.',
  settings:'In coupled mode each terminal allocates service at the chosen interval. Losing access changes pointing, consumption, timing and recorder state. Replay leaves the original histories fixed. Coupled mode supports direct stations.',
  exposure:'Compute shielded trapped-particle silicon dose along the Studio reference trajectory. Extra engineering burns are excluded. A short interval can be unrepresentative of the mission. Annualize explicitly to apply a constant rate, or use a saved mission fluence.',
  patch:'Optional physical GNSS patches. Each additional patch follows its mount and adds mass, cost, power and heat. First included assumes the receiver already includes one patch.',
  dynamics:'Enable three axes for inertial quaternion dynamics, three wheels, gyro and tracker. Set roll, pitch and yaw targets per mode or command. Check wheel saturation, tracking error and momentum in Results.',
  orbit:'Studio follows the selected orbit and integrates extra thrust with differential central gravity. Integrated starts from its initial state and advances the full force model. Spacecraft uses its advanced settings. Mission uses the fields below. Integrated can use attitude-dependent projected areas. Campaign advances the planned and achieved trajectories under the same force model with constant effective areas. Configure feedback and errors in Campaign.',
  campaign:'Select Campaign under Orbit. Exact ignition integrates to each burn start and avoids carrying interpolation error into the next coast. Leave it off for historical replay. The controller compares a near-circular estimate with the uncommanded reference and can request a limited along-track burn. Error inputs are one sigma. Zero disables that error source.',
  scheduler:'Mode order uses your existing contact rules. The other policies request contact only for ready data. Look ahead estimates time to drain the current queue at the available rate and weighs delivery, capture, recorder fill and charge. Pass planning forecasts the current site’s horizon and reservations, then tests when to pause transmission to fit an exposure. It uses current throughput and replans after each step. Commands and protection remain in force.',
  lifetime:'Screen a completed run over a longer life using resampled blocks of request days, seasonal energy, aging, radiation, failures and disposal. Each populated month and day is tested. This projection is separate from the full mission verification. Continuation controls the stationkeeping rate beyond the flight. Higher rate uses the larger of achieved Δv per year and the program allowance. Enter additional Wh, m², kg and spare counts as comma-separated options.',
  stations:'Limits, bookings and costs are specific to each station. Horizon uses azimuth:elevation in degrees, e.g. 0:6,90:9,180:7. Bookings are blocked intervals in elapsed seconds, e.g. 120-260,1800-2050. A shared region enables common outages. Set the GHz band and track/slew rates from equipment data.',
  calculations:'Use telemetry names, t in seconds and earlier calc_ID channels in a formula. Checked expressions use SI and degrees. Pick a reduction for a trade objective. Missing data withholds the summary.',
  audit:'Compare independent reruns with the finest step. Check the two selected summary metrics, decision changes and agreement after reducing the display history.',
  processing:'Ceiling % limits payload processing. Housekeeping and flight tasks get priority. CPU % records the busy peak. CPU mean % includes idle fractions.',
  gates:'Installation, procedure and traceability checks apply before Pareto ranking. Review failed, missing, waived and stale evidence separately.',
  failureModes:'Link an installed part to its requirement and risk. Detection and recovery reduce the residual probability under the configured lifetime assumptions.',
  distribution:'Distribute a shared clock through distinct timing paths. Specify nominal and calibrated delays in ns. Jitter and thermal sensitivity apply per branch.',
  integrity:'Test GNSS residual consistency. Monitor flags an anomaly, Reject withholds the solution and Exclude attempts a single-channel correction. Fault injection is synthetic.',
  response:'Use an analytic response, the built-in example, or a calibrated lab table. Held-out test rows are excluded from the fit. Inspect response and timing evidence in Results.',
  members:'The primary is automatic. In coupled mode set individual battery, recorder and processing capacity. Zero inherits the primary value. Priority, downlink rate and request offsets apply in both modes.',
  terminals:'Override one station at a time. Use zero channels to close a station. Set the number of ground processors to zero for unlimited parallel service.',
  filter:'A sequential ECEF filter uses only fresh GNSS observations. The optional maneuver feed assumes perfect impulse telemetry. Smoothing runs after flight and cannot command the vehicle.',
  computer:'Run a simulated flight computer. The watchdog acts on sustained task overload or excess RAM. Experimental timing checks use the previous completed interval.',
  tasks:'Rows set fixed priority, highest first. Enabled tasks consume CPU capacity. Preemption and RAM checks apply to the active mode. Leave In mode empty for all modes.',
  rules:'An onboard rule can request a timed action after a persistent threshold crossing. Protection and operator commands take priority. Release the trigger before rearming.',
  monitors:'Monitor any telemetry quantity. Alerts and recovery commands are recorded under Results.',
  checkpoints:'Define an expected event or threshold at completed interval times. The first matching observation passes the check. A missing quantity remains unknown.',
  reference:'Compare telemetry at interval end against local test values. Import a CSV with columns elapsedS,metric,expected,tolerance. Imported sample times split the integration steps.',
  sweep:'Check panel travel and clearance against the spacecraft and obstacles. Apply shadow uses the moving panel and a sampled physical shadow to change generated power.',
  radiation:'Use the constant rate under Mission or supply a dose history covering the design life. Edit the shielding response curve to match the assumed material and spectrum.',
  classifier:'Test synthetic or imported labeled sample windows. Training and held-out windows stay separate. Inspect false alarms and missed classes under Results.',
  timing:'Recovery % sets the spacing of automatic browser checkpoints during a single mission. Use 0 to turn it off. Reopen the same definition and choose Resume to recover. Keep every N reduces displayed and exported history. Verification and decision gates evaluate every interval.',
  requests:'One request per period when a reference site is in view. A missed or late request counts against the on-time fraction. A zero stop means run to the end.',
  protection:'Flight software enters protection on low charge or high payload temperature. Hardware battery protection remains independent. Use separate thresholds for recovery.',
  behavior:'Observations use the physical GNSS receiver, shared clock, panel and RF payload. Timing updates require a powered direct link after the requested latency.',
  components:'One row per physical installation. Rail and node assign electrical and thermal connections. Duplicate a supported load to install a cold spare. Lower priority numbers are served first.',
  geometry:'Metres in the body frame. +X points forward, +Y along the orbit normal and +Z toward zenith at zero pitch. The hinge is at the panel component.',
  attitude:'The pitch controller and wheel, gyro and tracker settings apply to both models. Dynamics adds roll and yaw, vector estimation and actuator limits.',
  environment:'Use measured or separately computed dose and exposure inputs. Zero represents a zero exposure assumption. The entered degradation applies at the selected service age.',
  modes:'First eligible row wins. Move rows to change priority. Minimum dwell applies unless protection or a timed command overrides it. End 0 means open-ended.',
  faults:'Enable individual events. Use a component ID, rail ID, gyro, tracker or hinge. Contact takes a station name or *. Clock step is in ns, cloud in %. Reset and clock step fire once.',
  commands:'Timed commands override the rule list. Protection has highest priority. To apply a burn, also define a burn window.',
  burns:'These windows add thrust to the reference trajectory. Additional motion uses differential central gravity. Avoid repeating an existing Studio maneuver.',
  beacons:'Simulated calibration sites or science targets. Assign a scenario location or moving route to follow its coordinates.',
  instrument:'Image and science alternatives use the same resources, pointing, processing and delivery ledger. Optical quality uses a simplified blur and noise model.',
  requirements:'Link a limit to a summary metric or sampled channel. The result includes revision, margin, issue, parent and evidence. A zero end is open-ended. Copy the revision from verification to acknowledge external evidence.',
  budgets:'Reserve and uncertainty consume available margin. Use the same unit as the underlying quantity. A sample statistic can be scoped to a mode or time range.',
  risks:'Series and parallel assumptions use the listed component IDs and their MTBF. Enter probability directly for assumed risks.',
  life:'Screening calculation with user-supplied drag and reserves. The mission environment sets the design life. Review range warnings before using estimates.',
  encounters:'Illustrative encounter plane with declared covariance. Screening only. Missing covariance leaves probability unavailable.',
  lunar:'Optional circular lunar screening case, calculated independently of the Earth mission.',
  lab:'The virtual receiver array uses the strongest detected epoch for clock and signal conditions. Its local geometry is independent of the spacecraft orbit. No detection runs a standalone test only.',
  navigation:'Mounts rotate with the achieved attitude. GNSS and the radio share one oscillator. The moving panel can block signals.',
  study:'Compare designs on paired draws. Legacy reproduces earlier studies. Choose SHA-256 and a fresh seed for independent validation. Freeze the design first. Confidence intervals depend on the assumed uncertainties.',
  variables:'Choose Grid or Latin hypercube in Design search to compare bounded numeric inputs alongside manual alternatives. Grid checks every combination up to your design budget. Each result can become a new editable reference.',
  alternatives:'Group several edits by giving them the same design name. Select an existing input and enter its new value. Boolean values are true or false.',
  uncertainties:'Uniform uses low and high. Normal uses mean and standard deviation. Lognormal uses log mean and log standard deviation. Rho loads each variable onto a shared normal factor within its group.',
  criteria:'Use a summary metric for each feasibility test. Ranking uses joint success first, then the selected objective.'
};
const pathGet=(o,path)=>path.split('.').reduce((a,k)=>a?.[k],o);
const textKey=k=>String(k).replace(/([a-z0-9])([A-Z])/g,'$1 $2').replaceAll('_',' ').replace(/^./,s=>s.toUpperCase())
  .replace(/ Pct\b/g,' %').replace(/ Mps\b/g,' m/s').replace(/ Ns\b/g,' ns').replace(/ Deg\b/g,' °').replace(/ Kg\b/g,' kg').replace(/ S\b/g,' s').replace(/ Usd\b/g,' USD');
const fmt=x=>x==null?'—':typeof x==='object'?JSON.stringify(x):typeof x!=='number'?String(x):
  !Number.isFinite(x)?'—':Math.abs(x)<.001&&x!==0?x.toExponential(2):x.toLocaleString('en-US',{maximumFractionDigits:3});
const pairs=o=>Object.entries(o??{}).map(([quantity,value])=>({quantity,value}));
const opt=arr=>Object.fromEntries(arr.map(x=>[x,textKey(x)]));
const listKeys=(v,path='')=>v&&typeof v==='object'?Object.entries(v).flatMap(([k,x])=>listKeys(x,path?path+'.'+k:k)):[path];
const clock=t=>new Date(t).toISOString().slice(11,19);
function channelLabel(key,config){
  const unit=channelUnits(config,key);
  let name=textKey(key);
  if(unit==='1')return name;
  if(key==='impulseNs')return 'Impulse · N·s';
  if(name.toLowerCase().endsWith(' '+unit.toLowerCase()))name=name.slice(0,-unit.length-1);
  return name+' · '+unit;
}
const tableData=(rows,keys,origin)=>({header:[...keys,'Mission source'],count:rows.length,rowAt:i=>keys.map(k=>{
  const v=rows[i][k];return v==null?null:typeof v==='object'?JSON.stringify(v):v;
}).concat(origin)});
const digest=value=>localSha256(new TextEncoder().encode(JSON.stringify(value)));
function database(key,value){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('orbital-engineering',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('checkpoints');
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('checkpoints',value===undefined?'readonly':'readwrite'),s=tx.objectStore('checkpoints');
      const request=value===undefined?s.get(key):value===null?s.delete(key):s.put(value,key);
      tx.oncomplete=()=>{resolve(request.result);db.close();};
      tx.onabort=()=>{reject(tx.error);db.close();};
    };
  });
}
export function openEngineering(ctx,recovered){
  const {el,btn,input,select}=ctx,p=ctx.project,g=ctx.graph;
  const w=ctx.windowFor('engineering','Mission engineering','wide'),host=w.body;
  if(!p.records.length){btn(host,'Insert a spacecraft…',()=>{w.close();ctx.ui.vehicle();},'primary');return;}
  const selected=p.records.find(r=>'sat:'+r[0]===ctx.selected)?.[0]??p.selectedId??p.records[0][0];
  const selectedSite=g.items.get(ctx.selected)?.point?.id;
  const original=engineeringFixture(p,selected);
  // Do not silently add Meridian's demonstration impulse to other scenarios.
  for(const burn of original.operations.burns)burn.enabled=false;
  const restoreDefinition=data=>fillDefinition(data,data.setup?newEngineering(p,selected,data.setup.origin):original);
  const saved=recovered?.data?.definition??p.workspace.engineering;
  let c=saved?restoreDefinition(saved):newEngineering(p,selected);
  if(!c.spacecraft&&!c.setup)c.spacecraft=selected;
  const draft=ctx.recovery.track('engineering',()=>p.name+' · Mission engineering',host,()=>({definition:c}),recovered);
  host.classList.add('en-desk');
  const header=el(host,'div','','en-header'),trail=el(header,'nav','','en-trail'),provenance=el(header,'div','','en-source');
  const narrow=el(header,'div','','en-narrow');
  const workspace=el(host,'div','','en-workspace'),top=el(workspace,'nav','','en-tabs'),body=el(workspace,'div','','en-content'),footer=el(w.shell,'div','','en-controls');
  trail.setAttribute('aria-label','Engineering location');top.setAttribute('aria-label','Engineering properties');
  w.shell.insertBefore(footer,w.notice);
  const note=(message,bad=false)=>{w.notice.textContent=message;w.notice.classList.toggle('sd-warning',bad);};
  const guard=fn=>async(...args)=>{try{return await fn(...args);}catch(e){note(e.message,true);}};
  const button=(h,name,fn,cls)=>btn(h,name,guard(fn),cls);
  const group=h=>el(h,'div','','en-row');
  const hint=(h,msg)=>el(h,'p',msg,'en-hint');
  const title=(h,s)=>el(h,'h3',s);
  let lifeStudy=null,lifeSource=null,comparisonFlight=null,incident=null,productFocus=null;
  let savedProducts=null,savedTransfers=null,exampleId=null,requestDay=null;
  const networkState={};
  function clearLedger(){
    savedProducts=savedTransfers=exampleId=incident=productFocus=requestDay=null;
    delete networkState.active;
  }
  let tab='mission',result=null,study=null,audit=null,batch=null,worker=null,idx=0,chosen='batteryPct',view='Overview',currentExport,disposed=false,revision=0;
  let doseJob=null,dosePreview=null,savedPaths={},expanded={},page=0,search='',conflicts=[],quantityKeys=[],pointKeys=[];
  const run=button(footer,'Run mission',()=>start(),'primary');
  const trade=button(footer,'Compare designs',()=>start(true));
  const pause=button(footer,'Checkpoint',async()=>{
    if(!batch){worker?.postMessage({checkpoint:true});return;}
    const state=batch.snapshot(),hash=digest([project(),c]),key=checkpointKey();
    cancel();await database(key,{hash,state});note('Checkpoint saved · '+state.completed+' of '+state.total+' completed. Resume reruns unfinished trials.');
  });
  const resume=button(footer,'Resume',()=>start(false,true));
  const stop=button(footer,'Cancel',()=>{cancel();note('Run cancelled.');});
  const save=button(footer,'Apply to scenario',()=>apply());
  button(footer,'Show script',()=>ctx.reviewEdit(preparedDesign(true),'Apply engineering design'));
  const exp=button(footer,'Export…',()=>currentExport?.());
  const finder=button(footer,'Find setting…',()=>findSetting());
  const status=el(footer,'small');
  const tabs={},paths=el(top,'div','','en-groups');
  paths.setAttribute('role','group');paths.id='engineering-pages';
  const backStack=[],forwardStack=[];
  let current=null;
  const goBack=button(trail,'←',()=>navigate(backStack,forwardStack),'en-link');
  const goForward=button(trail,'→',()=>navigate(forwardStack,backStack),'en-link');
  const toCraft=button(trail,'Spacecraft',()=>locate('sat:'+c.spacecraft),'en-link');
  const crumb=el(trail,'span');crumb.tabIndex=-1;
  const findShortcut=button(trail,'Search properties',()=>findSetting(),'en-link');
  findShortcut.title='Find an engineering setting (Ctrl+F)';
  for(const [b,title] of [[goBack,'Previous property'],[goForward,'Next property']]){
    b.title=title;b.setAttribute('aria-label',title);
  }
  function locate(id){
    fresh();
    if(!g.items.has(id))throw Error('The referenced object is unavailable.');
    ctx.toggle('tree',true);ctx.pick(id);
    note(g.items.get(id).name+' selected in the object browser.');
  }
  function navigate(from,to){
    while(from.length){
      const target=from.pop();
      if(tabs[target.tab].disabled)continue;
      to.push(current);current=null;
      if(target.tab==='results')view=target.path;
      else{
        savedPaths[target.tab]=target.path;
        // Follow the item itself across Up/Down edits. A removed row falls
        // back to its prior index (or the new last item).
        for(const [path,index] of Object.entries(target.indices)){
          const rows=pathGet(c,path);
          const moved=Array.isArray(rows)?rows.indexOf(target.items[path]):-1;
          expanded[path]=moved<0?index:moved;
        }
      }
      show(target.tab);
      const control=body.querySelector('input:not([disabled]),select,button:not([disabled])');
      control?.focus({preventScroll:true});return;
    }
    from===backStack?goBack.disabled=true:goForward.disabled=true;
  }
  w.shell.addEventListener('keydown',e=>{
    if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();e.stopPropagation();
      (e.key==='ArrowLeft'?goBack:goForward).click();
    }else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){
      e.preventDefault();e.stopPropagation();findSetting();
    }
  },true);
  for(const [key,[label]] of Object.entries({...sections,results:['Results']})){
    const family={mission:'Define',ops:'Operate',review:'Evaluate'}[key];
    if(family)el(top,'small',family);
    tabs[key]=button(top,label,()=>show(key));tabs[key].dataset.section=key;
  }
  top.addEventListener('keydown',e=>{
    if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
    const buttons=[...top.querySelectorAll('button:enabled')],i=buttons.indexOf(e.target);
    if(i<0)return;
    e.preventDefault();e.stopPropagation();
    buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length].focus();
  });
  function busy(active,comparing=false){
    for(const item of [run,trade,save,resume])item.disabled=active;
    stop.hidden=!active;pause.hidden=!active||comparing==='audit'||comparing==='life';
    tabs.results.disabled=!result&&!study&&!audit&&!lifeStudy&&!lifeSource;
    const mobileResults=narrow.querySelector('option[value="results"]');
    if(mobileResults)mobileResults.disabled=tabs.results.disabled;
    exp.hidden=!currentExport||active;
    for(const f of body.querySelectorAll('[data-life-control]'))f.disabled=active;
    const project=body.querySelector('[data-life-run]');
    if(project)project.disabled=active||!sourceForLife();
  }
  // Keep one warm engine per open tool. Retire the computation state after
  // each result, without fetching the module graph again for every trial.
  let standby=null;
  function newEngine(){
    const engine=engineeringWorker();
    host.dataset.engineeringCompute='loading';
    engine.addEventListener('message',({data})=>{
      if(data.ready)host.dataset.engineeringCompute='ready';
    },{once:true});
    engine.onerror=e=>{
      if(engine===standby){standby=null;engine.terminate();}
      else if(engine===worker)cancel();
      else return;
      host.dataset.engineeringCompute='error';
      note(e.message||'Local engine unavailable. Reconnect and try again.',true);
    };
    return engine;
  }
  function cancel(reuse=false){
    if(doseJob){doseJob.abort();doseJob=null;}
    if(batch){batch.cancel();batch=null;worker=null;host.dataset.engineeringCompute='idle';}
    if(worker){
      worker.onmessage=null;
      if(reuse)standby=worker;
      else {worker.terminate();host.dataset.engineeringCompute='idle';}
      worker=null;
    }
    busy(false);status.textContent='';
  }
  function fresh(){if(g!==ctx.graph)throw Error('Scenario changed. Reopen the mission to use the current trajectory.');}
  function edited(){
    const stale=!!(result||study||worker||audit);
    revision++;cancel();result=null;study=null;audit=null;lifeStudy=null;lifeSource=null;clearLedger();currentExport=null;busy(false);
    refreshSource();draft.touch();if(stale)note('The configuration changed. Recalculate for current evidence.');
  }
  w.dispose=()=>{disposed=true;cancel();standby?.terminate();standby=null;draft.detach();};
  const checkpointKey=()=>p.id+' · '+c.spacecraft;
  const project=()=>engineeringInputs(p,c);
  async function start(comparing=false,restore=false){
    fresh();checkEngineering(p,c);if(comparing===true)designCases(c,{preview:true});
    const source=project(),tag=revision;
    const auto=c.operations.timing.recoveryPct,digestKey=restore||auto?digest([source,c]):null;
    const previous=restore?await database(checkpointKey()):null;
    const data=restore&&previous?.hash!==digestKey&&auto?await database('auto-'+digestKey):previous;
    if(restore&&(!data||data.hash!==digest([source,c])))throw Error('No matching checkpoint. Reopen the same scenario and inputs.');
    if(tag!==revision||disposed)return;
    cancel();const active=worker=standby??newEngine();standby=null;
    if(data?.state?.kind==='engineering-study')comparing=true;
    // A completed trade or convergence audit is its own run. The flight
    // results pane may still contain a different, earlier calculation.
    const submitted=comparing?{source,settings:structuredClone(c)}:null;
    busy(true,comparing);note('Computing locally in this browser…');
    const receive=guard(async({data:d})=>{
      if(d.ready||disposed||worker!==active||tag!==revision)return;
      if(d.error){cancel(true);note(d.error,true);return;}
      if(d.saved){note('Automatic recovery saved at '+Math.round(d.progress*100)+'% · Resume with the same inputs.');return;}
      if(d.recoveryError){note('Automatic recovery unavailable · '+d.recoveryError,true);return;}
      if(d.checkpoint){
        const key=checkpointKey();cancel(true);await database(key,{hash:digest([source,c]),state:d.checkpoint});
        if(tag===revision)note('Checkpoint saved locally. Resume continues with this configuration.');return;
      }
      if(d.audit){
        manifests.set(d.audit,comparisonRun(submitted,'audit'));
        cancel(true);audit=d.audit;view='Resolution audit';show('results');
        const issues=audit.filter(r=>!r.pass).length;
        note(issues?issues+' audit conditions failed. Inspect the deltas and verdicts.':'Selected metrics and decisions agree within the chosen tolerances.');
        return;
      }
      if(d.result||d.study){
        cancel(true);
        if(d.result){
          clearLedger();result=d.result;lifeStudy=null;lifeSource=null;idx=0;view='Overview';quantityKeys=Object.keys(result.metrics);
          pointKeys=Object.keys(result.samples[0]).filter(k=>result.samples.some(s=>Number.isFinite(s[k])||typeof s[k]==='boolean'));
          const defs=keys=>Object.fromEntries(keys.filter(k=>k!=='time').map(k=>[k,[textKey(k),channelUnits(result.inputs,k),'hold']]));
          const timing=result.inputs.operations.timing;
          offerStudyFields(ctx,w,studyFields(missionRun(result),[
            {id:'flight',title:'Mission telemetry',rows:result.samples,columns:defs(pointKeys),gapSeconds:timing.stepS*timing.keepEvery},
            {id:'metrics',title:'Mission summary',summary:result.metrics,columns:defs(quantityKeys)}
          ]),footer);
          note(result.metrics.steps.toLocaleString()+' integration steps · '+result.review.manifest.inputSha256.slice(0,12)+' · computed in this browser');
        }else{
          manifests.set(d.study,comparisonRun(submitted,'design',d.study.experiment));
          study=d.study;view='Comparison';
          const bad=study.trials.filter(t=>t.objective==null);
          note(study.trials.length+' trials · '+(bad.length?bad.length+' unavailable · '+bad[0].reason:'paired draws · computed in this browser'),!!bad.length);
        }
        busy(false);show('results');return;
      }
      status.textContent=(d.name??'Flight')+' · '+Math.round(d.progress*100)+'%';
    });
    if(comparing===true){
      batch=createBatch({project:source,config:c,restore:data?.state,engine:worker,
        progress:data=>receive({data}),done:study=>{batch=null;receive({data:{study}});},
        fail:error=>{cancel();note(error.message,true);}});
    }else{
      worker.onmessage=receive;
      worker.postMessage({config:c,project:source,audit:comparing==='audit',restore:data?.state,autoKey:auto?digestKey:null});
    }
  }
  const selectors={...radiationChoices,...trajectoryChoices,...designChoices,...calibrationChoices,...vehicleChoices,...operationChoices,...programChoices,...tradeChoices,...signalChoices,...qualificationChoices,...navigationChoices,...fleetChoices};
  function list(parent,field,values){
    const node=el(parent,'datalist');node.id='en-'+newId();field.setAttribute('list',node.id);
    for(const name of new Set(values)){const opt=el(node,'option');opt.value=name;}
  }
  function file(host,label,accept,fn){
    const f=el(host,'input');f.type='file';f.accept=accept;f.hidden=true;
    f.onchange=guard(async()=>{const file=f.files[0];if(file){f.value='';await fn(await file.text());}});
    button(host,label,()=>f.click());
  }
  function editor(parent,path,key,val,obj){
    let choices=(path==='operations.scheduler'?planningChoices:path==='lifetime'?lifetimeChoices:selectors)[key],f;
    const name=path+'.'+key,label=textKey(key);
    if(key==='station')choices=[...c.operations.stations.map(x=>x.id),'Relay'];
    if(key==='part'&&path==='program.failureModes')choices=assembledVehicle(c.vehicle,c.signals).components.map(x=>x.id);
    if(key==='requirementId')choices=c.program.requirements.map(x=>x.id);
    if(key==='riskId')choices=['',...c.program.risks.map(x=>x.id)];
    if(key==='rail')choices=c.vehicle.rails.map(x=>x.id);
    if(['part','source','victim'].includes(key)&&path.startsWith('qualification.'))choices=c.vehicle.components.map(x=>x.id);
    if(['node','from','to'].includes(key))choices=c.vehicle.thermalNodes.map(x=>x.id);
    if(typeof val==='boolean'){
      const l=el(parent,'label','','en-switch');
      f=el(l,'input');f.type='checkbox';f.name=name;f.checked=val;el(l,'span',label);
    }else if(key==='spacecraft'){
      const options={'':'Next spacecraft',...Object.fromEntries(p.records.filter(r=>r[0]!==c.spacecraft).map(r=>[r[0],r[1]]))};
      f=select(parent,label,name,options,val);
    }else if(key==='sourceId'){
      const entries={'':'Use local coordinates',...Object.fromEntries(missionPoints(p).map(t=>[t.id,t.label]))};
      if(val&&!entries[val])entries[val]='Missing · '+val;
      f=select(parent,'Studio point',name,entries,val);
    }else if(key==='responseCsv'){
      const block=el(parent,'div','','en-full'),bar=group(block);
      hint(block,val?'Imported · '+val.trim().split('\n').length+' lines':'Response table · split, signalMHz, angleDeg, gainDbi, delayNs, sigmaNs');
      file(bar,'Load response CSV…','.csv',text=>{validateResponseCsv(text);obj[key]=text;obj.responseModel='Imported';edited();show(tab);});
      button(bar,'Example response',()=>download(exampleResponseCsv(),'meridian-response.csv','text/csv'));
      button(bar,'Clear response',()=>{obj[key]='';obj.responseModel='Analytic';edited();show(tab);});
      return;
    }else if(key==='calibrationCsv'){
      const block=el(parent,'div','','en-full');
      hint(block,val?'Loaded · '+val.split('\n').length+' lines':'Optional labeled windows · window, split, label, i, q');
      const bar=group(block);
      file(bar,'Load calibration CSV…','.csv',async text=>{validateCalibrationCsv(text,c.signals.classifier.windowSamples);obj[key]=text;edited();show(tab);});
      button(bar,'Clear calibration',()=>{obj[key]='';edited();show(tab);});
      button(bar,'Example CSV',async()=>{const m=await import('./engineering-signals.mjs');download(m.exampleCalibrationCsv(c.signals),'meridian-lab.csv','text/csv');});
      return;
    }else if(Array.isArray(choices)&&typeof val==='string'){
      const entries=opt(choices);
      if(!Object.hasOwn(entries,val))entries[val]=val||'None';
      f=select(parent,label,name,entries,val);
    }else{
      f=input(parent,label,name,val??'',typeof val==='number'?'number':'text');
      f.required=false;
      if(key==='path'||key==='limitFrom'){
        const options=listKeys({vehicle:c.vehicle,operations:c.operations,program:c.program,signals:c.signals,qualification:c.qualification,avionics:c.avionics,fleet:c.fleet});
        list(parent,f,options.filter(x=>!/(calibrationCsv|responseCsv)$/.test(x)&&(!path.startsWith('study.')||!/^program\.(requirements|gates|budgets|reviews)\./.test(x))));
      }
      if(['metric','objective','secondary'].includes(key)){
        list(parent,f,metricNames());
        const pick=button(f.parentElement,'Browse metrics…',()=>findSetting(f),'en-link');
        pick.setAttribute('aria-label','Browse metrics for '+label);
      }
      if(key==='mode'||key==='inMode')list(parent,f,c.operations.modes.map(x=>x.name));
      if(key==='parent')list(parent,f,c.program.requirements.map(x=>x.id));
      if(key==='target')list(parent,f,['*',...c.operations.stations.map(x=>x.id),...c.vehicle.components.map(x=>x.id),'gyro','hinge','tracker','wheelX','wheelY','wheelZ']);
    }
    f.title=name;
    if(path==='operations.campaign'&&key==='exactIgnition'&&sequencePlan()){
      f.disabled=true;f.title='This trajectory uses the maneuver sequence integrator.';
    }
    if(path==='operations.orbit'&&sequencePlan()){
      const mode=c.operations.orbit.propagation;
      if(key!=='propagation'&&(mode!=='Campaign'||key!=='forceSource'&&c.operations.orbit.forceSource==='Spacecraft'&&key!=='projectedAreas')){
        f.disabled=true;f.title='This value is set by the spacecraft trajectory.';
      }
    }
    if(obj.sourceId&&['latDeg','lonDeg','heightKm'].includes(key)){
      const point=p.targets.find(v=>v.id===obj.sourceId);
      f.value=point?.[{latDeg:'latitude',lonDeg:'longitude',heightKm:'heightKm'}[key]]??'';
      f.disabled=true;f.title='Position follows the Studio point. Choose local coordinates to edit.';
    }
    if(path==='lifetime'){f.dataset.lifeControl='';f.disabled=!!worker;}
    f.addEventListener(f.tagName==='SELECT'||f.type==='checkbox'?'change':'input',()=>{
      obj[key]=f.type==='checkbox'?f.checked:f.type==='number'?(Number.isFinite(f.valueAsNumber)?f.valueAsNumber:null):f.value;
      if(path==='lifetime'){
        lifeStudy=null;draft.touch();body.querySelector('[data-life-save]')?.remove();
        if(view.startsWith('Life · '))view=result?'Overview':'Flight metrics';
      }
      else edited();
      if(path==='operations.orbit'&&['propagation','forceSource'].includes(key)&&sequencePlan())show(tab);
      if(key==='sourceId'){
        const point=p.targets.find(v=>v.id===obj.sourceId);
        if(point)Object.assign(obj,{latDeg:point.latitude,lonDeg:point.longitude,heightKm:point.heightKm??0});
        show(tab);
      }
    });
  }
  function properties(parent,path,obj){
    const grid=el(parent,'div','','en-grid');
    const flat=Array.isArray(obj);
    const extra=path==='lifetime'?lifetimeDefaults():path==='vehicle.panel'?{sunPositiveDeg:180,sunNegativeDeg:180}:path==='operations.conditions'?groundDefaults():/^operations\.stations\.\d+$/.test(path)?terminalDefaults():null;
    const terminal=path.startsWith('operations.stations.');
    const appendExtra=()=>{if(extra)for(const [k,v] of Object.entries(extra))if(!Object.hasOwn(obj,k))editor(grid,path,k,v,obj);};
    if(!terminal)appendExtra();
    if(path==='operations.timing'&&obj.recoveryPct===undefined)editor(grid,path,'recoveryPct',0,obj);
    if(path==='operations.campaign'&&obj.exactIgnition===undefined)editor(grid,path,'exactIgnition',false,obj);
    // Existing studies keep their exact definition and reference hashes until changed.
    if(path==='study'&&obj.sampler===undefined)editor(grid,path,'sampler','Legacy',obj);
    for(const [k,v] of Object.entries(obj)){
      if(v&&typeof v==='object'){
        if(path==='study')continue;
        const sub=el(parent,'div','','en-sub');title(sub,textKey(k));
        if(Array.isArray(v)&&typeof (v[0]??pathGet(original,path+'.'+k)?.[0])==='object')items(sub,path+'.'+k,v);
        else properties(sub,path+'.'+k,v);
      }else editor(grid,path,k,v,obj);
    }
    if(terminal)appendExtra();
  }
  function displayName(v,i){return [String(i+1).padStart(2,'0'),v.name||v.id||v.kind||v.action||v.axis||v.path||v.metric||v.subject||v.from&&v.from+' → '+v.to||'Item'].join('   ');}
  function editMatrix(parent,path,rows,selected){
    // Restrict bulk edits to shared scalar fields with a single interpretation.
    // References, identifiers, free text and mixed-unit verification limits stay
    // in the individual property editor.
    if(rows.length<2)return;
    const defaults=path==='operations.stations'?terminalDefaults():{};
    const get=(row,key)=>Object.hasOwn(row,key)?row[key]:defaults[key];
    const keys=Object.keys({...rows[0],...defaults}).filter(k=>{
      const type=typeof get(rows[0],k);
      if(!['boolean','number'].includes(type)||['latDeg','lonDeg','heightKm','evidenceValue'].includes(k))return false;
      if(['limit','uncertainty','reserve'].includes(k)&&!rows.every(r=>r.metric===rows[0].metric&&r.units===rows[0].units))return false;
      if(['low','high'].includes(k)&&!rows.every(r=>r.path===rows[0].path))return false;
      return rows.every(r=>typeof get(r,k)===type);
    });
    if(!keys.length)return;
    const box=el(parent,'details','','en-matrix');
    el(box,'summary','Edit multiple items · '+rows.length);
    const selectedRows=new Set([selected]),toolbar=group(box),valueHost=el(toolbar,'span');
    const choice=select(toolbar,'Property','matrix-property',opt(keys),keys[0]);
    toolbar.append(valueHost);
    let offset=0;
    const controls=group(box),state=el(controls,'small');
    button(controls,'Select all',()=>{rows.forEach((_,i)=>selectedRows.add(i));draw();});
    button(controls,'Clear selection',()=>{selectedRows.clear();draw();});
    const prev=button(controls,'Earlier items',()=>{offset-=40;draw();}),next=button(controls,'Later items',()=>{offset+=40;draw();});
    const list=el(box,'div','','en-matrix-list');
    const apply=button(toolbar,'Apply to selection',()=>{
      const k=choice.value,f=valueHost.querySelector('input');
      const v=f.type==='checkbox'?f.checked:f.valueAsNumber;
      if(typeof v==='number'&&!Number.isFinite(v))throw Error('Enter a finite value.');
      for(const i of selectedRows)rows[i][k]=v;
      edited();show(tab);note('Updated '+textKey(k)+' on '+selectedRows.size+' items in the draft. Review the values before applying.');
    });
    function count(){
      state.textContent=selectedRows.size+' selected · '+(offset+1)+'–'+Math.min(rows.length,offset+40)+' of '+rows.length;
      apply.disabled=!selectedRows.size;
      prev.hidden=next.hidden=rows.length<=40;
      prev.disabled=!offset;next.disabled=offset+40>=rows.length;
    }
    function draw(){
      list.replaceChildren();
      for(const [j,item] of rows.slice(offset,offset+40).entries()){
        const i=offset+j,label=el(list,'label'),check=el(label,'input');
        check.type='checkbox';check.checked=selectedRows.has(i);
        check.onchange=()=>{if(check.checked)selectedRows.add(i);else selectedRows.delete(i);count();};
        el(label,'span',displayName(item,i));el(label,'small',String(get(item,choice.value)));
      }
      count();
    }
    function update(){
      const v=get(rows[selected],choice.value);
      valueHost.replaceChildren();
      const label=el(valueHost,'label','New value'),f=el(label,'input');
      f.name='matrix-value';f.type=typeof v==='boolean'?'checkbox':'number';
      if(f.type==='checkbox')f.checked=v;
      else{f.step='any';f.value=v;}
      draw();
    }
    choice.onchange=update;
    box.ontoggle=()=>{if(box.open)update();};
  }
  function siteInspector(parent,path,site){
    const box=el(parent,'div','','en-limits'),bar=group(box);
    parent.insertBefore(box,parent.querySelector(':scope > .en-grid'));
    const key=site.sourceId?'point:'+site.sourceId:'';
    const point=key?missionPoints(p).find(t=>t.id===site.sourceId):null;
    el(bar,'strong',point?.label??(key?'Unresolved point':'Local coordinates'));
    if(point)button(bar,'Locate in tree',()=>locate(key),'en-link');
    const effective=el(box,'p'),sources=el(box,'small');
    const draw=()=>{
      const mask=site.maskDeg,limits=effectiveLimits(p,key?[key]:[],mask??0);
      const inherited=limits.endpoints[0]??{};
      const profile=limits.profiles[0];
      const conditions=path==='operations.stations'&&c.operations.conditions;
      const options=conditions?.enabled?conditions:null;
      const ids=options?.includeIds?.split(',').map(v=>v.trim()).filter(Boolean);
      const excluded=ids?.length?!ids.includes(site.id):options?.stationCount&&c.operations.stations.indexOf(site)>=options.stationCount;
      const warning=key&&!point?'Select an existing Studio point.':excluded?'Excluded by the active station list in Conditions.':
        !Number.isFinite(mask)||mask<0||mask>90?'Check the engineering mask.':'';
      const range=limits.maxRangeKm?fmt(limits.maxRangeKm)+' km':'Unrestricted';
      const local=site.horizon?.trim();
      effective.textContent=warning||'Effective minimum '+fmt(limits.mask)+'°'+(profile||local&&options||options?.terrainMask?' plus horizon limits':'')+'   ·   Range '+range;
      const notes=['Engineering '+fmt(mask)+'°'];
      if(point?.geometry)notes.push('Moving route · '+point.geometry.vertices.length+' waypoints · '+(point.geometry.gaps?.length??0)+' gaps · coordinates below show start only');
      if(point)notes.push('Point '+fmt(inherited.mask??0)+'°',profile?
        profile.source+' · '+(profile.builtUTC||'No build date')+' · lift '+fmt(profile.liftDeg)+'°':'No point horizon');
      if(point){
        const applied=pathLimits(p,[key],{point,mask});
        notes.push('Local floor '+applied.local.elevation+' · point floor '+applied.endpoints[0].elevation+
          ' · range '+applied.endpoints[0].range+' · profile '+applied.endpoints[0].horizon,...applied.unsupported);
      }
      notes.push('Availability evaluated at engineering integration ticks.');
      if(local)notes.push(options?'Terminal horizon also applied':'Terminal horizon inactive until Conditions is enabled');
      if(options?.terrainMask||options?.weather){
        const record=c.groundArchive?.stations?.find(r=>r.id===site.id);
        const resolved=point?{id:site.id,latDeg:point.latitude,lonDeg:point.longitude,heightKm:point.heightKm??0}:site;
        if(options.weather)notes.push(matchesArchiveSite(record,resolved)?'Weather site matches':'Missing or displaced weather site');
        if(options.terrainMask)notes.push(record?.terrain&&matchesArchiveSite(record,resolved,true)?'Archive terrain matched':'Missing or displaced terrain');
      }
      sources.textContent=notes.join('   ·   ');
    };
    draw();
    parent.querySelectorAll('input').forEach(f=>f.addEventListener('input',draw));
  }
  function items(parent,path,rows){
    if(path==='operations.stations'||path==='operations.beacons')sitePicker(parent,path.slice(11));
    const bar=group(parent),i=Math.max(0,Math.min(expanded[path]??0,rows.length-1)),obj=rows[i];
    const change=j=>{expanded[path]=j;show(tab);};
    if(rows.length){
      const s=select(bar,'Item','item-'+path,Object.fromEntries(rows.map((row,j)=>[j,displayName(row,j)])),i,rows.length>14);
      s.onchange=()=>change(Number(s.value));
    }
    const template=pathGet(original,path)?.[0];
    function addItem(v,duplicate=false){
      const next=structuredClone(v);
      if(next.id){
        let n=rows.length+1;
        const base=path==='vehicle.components'?'part':'item';
        while(rows.some(x=>x.id===base+n))n++;
        next.id=base+n;
      }
      if(duplicate&&next.name)next.name+=' copy';
      rows.push(next);edited();change(rows.length-1);
    }
    if(template)button(bar,'Add',()=>{
      const defaults={
        'vehicle.components':{type:'auxiliary',massKg:0,idleW:0,activeW:0,costUsd:0},
        'operations.stations':{latDeg:0,lonDeg:0,maskDeg:0},
        'operations.beacons':{latDeg:0,lonDeg:0,maskDeg:0},
        'program.requirements':{name:'',metric:'',units:'',limit:0},
        'program.budgets':{name:'',metric:'',units:'',limit:0,growthPct:0,reserve:0},
        'study.criteria':{metric:'',limit:0},
        'study.alternatives':{name:'',path:'',value:''}
      };
      addItem({...template,...defaults[path]});
    });
    if(obj){
      button(bar,'Duplicate',()=>addItem(obj,true));
      for(const [name,j] of [['↑',i-1],['↓',i+1]])button(bar,name,()=>{[rows[i],rows[j]]=[rows[j],rows[i]];edited();change(j);}).disabled=j<0||j>=rows.length;
      button(bar,'Remove',()=>{rows.splice(i,1);edited();change(Math.max(0,i-1));});
      editMatrix(parent,path,rows,i);
      properties(parent,path+'.'+i,obj);
      if(path==='operations.stations'||path==='operations.beacons')siteInspector(parent,path,obj);
    }else hint(parent,'No entries. Choose Add to define one.');
  }
  function geometry(parent,sample){
    const host=el(parent,'div','','en-geometry');
    const sampleAt=sample?{...sample,deviceW:Object.fromEntries(c.vehicle.components.map(x=>[x.id,sample['deviceW_'+x.id]])),
      nodeK:Object.fromEntries(c.vehicle.thermalNodes.map(x=>[x.id,sample['nodeK_'+x.id]]))}:{};
    import('./engineering-geometry.mjs').then(mod=>{
      if(!host.isConnected)return;
      const signals=installedSignals(p,c);
      mod.showGeometry(host,assembledVehicle(c.vehicle,signals),signals,sampleAt,{qualification:c.qualification,harnessKg:c.operations.structure.harnessKg});
    })
      .catch(err=>{host.textContent='Check geometry settings · '+err.message;});
  }
  function sectionPaths(key){
    return key==='payload'?Object.keys(c.signals).map(k=>'signals.'+k):
      key==='qualification'?Object.keys(c.qualification).map(k=>'qualification.'+k):sections[key][1];
  }
  function metricNames(){
    const keys=[...quantityKeys,...c.calculations.filter(r=>r.enabled).map(r=>'calc_'+r.id),'peakCpuPct','meanCpuPct','worstDayPct','worstMonthPct','groundCostUsd','terminalBlockedS','competitionBlockedS','regionalOutages','stationkeepingDeltaVMps','navIntegrityPct','navAvailabilityPct','activeStations','outageBlockedS','weatherBlockedS','wetLinkS','unresolvedProducts','minStressMarginMpa','peakPowerW','fleetEnergyWh','fleetMinBatteryPct',...pointKeys,...c.program.requirements.map(x=>x.metric),
        'onTimePct','clockP95Ns','minBatteryPct','peakTemperatureK','storageMB','active','powerW','labP95M','temperatureK','peakStorageMB','programCostUsd','fixOutageS','protectedS','payloadOn','thermalMarginK'];
    return [...new Set(keys.filter(Boolean))];
  }
  function metricLabel(id){
    return textKey(id).replace(/\bMin\b/ig,'Minimum').replace(/\bMax\b/ig,'Maximum');
  }
  function findSetting(target){
    if(host.querySelector('.en-finder'))return host.querySelector('.en-finder input').focus();
    const card=el(host,'div','','en-finder');host.insertBefore(card,workspace);
    const bar=group(card),query=el(bar,'input'),rows=el(card,'div','','en-matches');
    query.type='search';query.placeholder='Find a setting, part, requirement or unit';
    query.setAttribute('aria-label','Find engineering setting');
    if(target){
      query.placeholder='Search by metric name or identifier';
      query.setAttribute('aria-label','Find engineering metric');
    }
    const close=()=>{card.remove();(target??finder).focus();};
    button(bar,'Close search',close);
    const options=[];
    if(!target)for(const [key,[label]] of Object.entries(sections))for(const path of sectionPaths(key)){
      const root=pathGet(c,path);
      const title=pageTitle(path);
      options.push({key,path,indices:{},full:'',desc:label,title,value:'Open page',index:(label+' '+title+' '+path).toLowerCase()});
      if(!root)continue;
      function walk(obj,id,desc,indices){
        const terminal=/^operations\.stations\.\d+$/.test(id);
        for(const [k,v] of Object.entries(terminal?{...terminalDefaults(),...obj}:obj)){
          if(id==='study'&&typeof v==='object')continue;
          const full=id+'.'+k;
          if(v&&typeof v==='object'){
            const array=Array.isArray(obj);
            walk(v,full,desc+'  ›  '+(array?displayName(v,+k):textKey(k)),array?{...indices,[id]:+k}:indices);
          }else{
            const title=textKey(k),value=String(v??'').slice(0,46);
            const synonyms=({maskDeg:'elevation angle minimum',sourceId:'scenario location point',durationS:'mission length time span',
              horizon:'terrain obstruction',limit:'target threshold',peakMbps:'downlink throughput'})[k]??'';
            options.push({key,path,indices,full,desc,title,value,index:(full+' '+desc+' '+title+' '+value+' '+synonyms).toLowerCase()});
          }
        }
      }
      walk(root,path,label+'  ›  '+textKey(path.split('.').at(-1)),{});
    }
    for(const id of metricNames()){
      const title=metricLabel(id),value=result?.metrics?.[id],desc=id;
      const source=quantityKeys.includes(id)?'Run summary':pointKeys.includes(id)?'Sample channel':'Metric';
      options.push({metric:id,desc,title,value:value==null?source:fmt(value),
        index:[id,title,source,'requirement'].join(' ').toLowerCase()});
    }
    function paint(offset=0){
      rows.replaceChildren();rows.scrollTop=0;
      const terms=query.value.toLowerCase().trim().split(/\s+/);
      const found=options.filter(o=>terms.every(t=>o.index.includes(t)));
      el(rows,'small',found.length+(target?' matching metrics':' matching properties or metrics')+(found.length>40?' · '+(offset+1)+'–'+Math.min(offset+40,found.length):''));
      for(const o of found.slice(offset,offset+40)){
        const b=button(rows,o.title,()=>{
          if(o.metric){
            close();
            if(target){
              target.value=o.metric;
              target.dispatchEvent(new Event('input',{bubbles:true}));
              target.focus();
              return;
            }
            savedPaths.review='program.requirements';
            const existing=c.program.requirements.findIndex(r=>r.metric===o.metric);
            if(existing!==-1)expanded['program.requirements']=existing;
            show('review');
            note(o.title+' · '+o.metric+(existing===-1?' · Add a requirement and select this metric in Browse metrics.':' · Opened the first matching requirement.'));
            return;
          }
          Object.assign(expanded,o.indices);savedPaths[o.key]=o.path;close();show(o.key);
          const field=[...body.querySelectorAll('[name]')].find(n=>n.name===o.full)??body.querySelector('input,select,button');
          field?.scrollIntoView({block:'center'});field?.focus();
        });
        el(b,'small',o.desc);el(b,'span',o.value);
      }
      if(offset>0)button(rows,'Previous matches',()=>{paint(offset-40);query.focus();});
      if(offset+40<found.length)button(rows,'More matches',()=>{paint(offset+40);query.focus();});
    }
    query.oninput=()=>paint();
    card.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape')close();if(e.key==='Enter'&&e.target===query){e.preventDefault();rows.querySelector('button')?.click();}};
    paint();host.scrollTop=0;query.focus();
  }
  function refreshSource(){
    const def=tab==='results'&&lifeSource&&!result?lifeSource.inputs:c;
    const craft=def.context?.record??p.records.find(r=>r[0]===def.spacecraft);
    const timing=def.operations.timing;
    const source=engineeringOrigin(def);
    toCraft.textContent=craft?.[1]??'Select spacecraft';
    toCraft.disabled=!craft;toCraft.title='Locate this spacecraft in the object browser';
    provenance.classList.toggle('en-assumption',/example|hardware required|verify legacy/i.test(source));
    const count=(n,kind)=>n+' '+kind+(n===1?'':'s');
    const seconds=timing.durationS;
    const duration=seconds>=3600?fmt(seconds/3600)+' h':seconds>=60?fmt(seconds/60)+' min':fmt(seconds)+' s';
    provenance.textContent=[source,'Run '+duration,
      count(def.operations.stations.length,'station'),count(def.program.requirements.length,'requirement')].join('   ·   ');
  }
  function sitePicker(parent,role){
    const rows=c.operations[role],stations=role==='stations',kind=stations?'station':'target';
    const assigned=new Set(rows.map(s=>s.sourceId));
    const available=missionPoints(p).filter(t=>!assigned.has(t.id));
    const bar=group(parent);
    if(available.length){
      const options=Object.fromEntries(available.map(t=>[t.id,t.label+' · '+fmt(t.latitude)+'°, '+fmt(t.longitude)+'°']));
      const candidate=Object.hasOwn(options,selectedSite)?selectedSite:available[0].id;
      const point=select(bar,rows.length?'Add another '+kind+' from scenario':'Scenario point','assign-'+role,options,candidate,true);
      button(bar,'Assign '+kind,()=>{
        assignMissionPoint(p,c,role,point.value);
        expanded['operations.'+role]=rows.length-1;edited();show(tab);
        note('Assigned '+rows.at(-1).id+' by reference. '+(stations?'Review the terminal mask in Operations.':'Review its settings in Operations.'));
      });
    }else if(!rows.length)el(bar,'small','Insert a location or moving route in Studio or add a local '+kind+' under Operations.');
    if(rows.length){
      const label=rows.slice(0,3).map(s=>s.id).join(', ')+(rows.length>3?' +'+(rows.length-3):'');
      if(tab==='mission')button(bar,'Edit '+kind+'s · '+label,()=>{savedPaths.ops='operations.'+role;show('ops');});
    }
    if(tab==='ops')hint(parent,'Position follows the assigned point. The stricter point and terminal limits apply. Limits on named access relationships are separate.');
  }
  function missionSetup(){
    const source=group(body),confirmation=group(body);
    confirmation.hidden=true;
    el(source,'small','New definition');
    for(const [origin,name] of [['scenario','Use scenario'],['empty','Empty analysis'],['example','Example']]){
      button(source,name,()=>{
        function reset(){
          c=newEngineering(p,selected,origin);
          savedPaths={};expanded={};conflicts=[];dosePreview=null;comparisonFlight=null;quantityKeys=[];pointKeys=[];
          backStack.length=forwardStack.length=0;current=null;
          edited();show('mission');
          note(origin==='example'?'Example · fictional sites, hardware and survey requirements.':'Set up your hardware and assign any sites needed for this analysis.');
        }
        if(!saved&&!revision&&!worker&&!result&&!lifeSource&&origin!=='example'){reset();return;}
        confirmation.replaceChildren();confirmation.hidden=false;
        el(confirmation,'small',origin==='example'?'Replace this draft with a four-hour survey example using fictional sites and requirements?':'Replace the current draft and its results?');
        button(confirmation,'Replace draft',reset);
        button(confirmation,'Keep draft',()=>{confirmation.hidden=true;});
      });
    }
    if(c.setup){
      const equipment=group(body);
      const model=select(equipment,'Equipment','equipment-model',{
        unassigned:'Choose hardware…',reference:'Example 6U hardware',custom:'I reviewed the hardware inputs'
      },c.setup.hardware);
      model.onchange=()=>{c.setup.hardware=model.value;edited();show(tab);
        note(model.value==='unassigned'?'Choose a hardware model before running.':'Current hardware inputs will be used for this flight.');};
      button(equipment,'Review hardware',()=>{savedPaths.vehicle='vehicle.components';show('vehicle');});
      if(c.setup.hardware==='unassigned')hint(body,'Hardware required. The editable components start with illustrative 6U values. Review your design or explicitly use the example equipment before computing.');
      if(c.setup.origin==='empty'&&!c.operations.modes.length)hint(body,'No operating modes. The spacecraft will coast unless commanded. Add rules under Operations → Modes.');
    }
    sitePicker(body,'stations');
    if(!c.program.requirements.length)hint(body,'No mission requirements. Hardware checks still apply. Add criteria in Requirements and observation targets in Operations → Beacons.');
  }
  const sequencePlan=()=>p.records.find(r=>r[0]===c.spacecraft)?.[16]?.sequence;
  function previewSequence(plan){
    const o=c.operations.orbit;
    const details=el(body,'details');
    el(details,'summary',plan.segments.length+' authored commands · '+fmt(plan.massKg)+' kg wet · '+fmt(plan.propellantKg)+' kg propellant · '+fmt(plan.ispSeconds)+' s Isp');
    for(const s of plan.segments)el(details,'p','#'+s.uid+'  '+s.name+' · '+s.type+(s.stop?' · '+s.stop:'')+(s.seconds?' · '+fmt(s.seconds)+' s':''),'en-hint');
    hint(body,'Studio replays the spacecraft trajectory with separate equipment mass. Matched Campaign follows the resolved command timeline and drives equipment mass and propellant. Both exclude additional burns, thruster power and steering. Engineering modes control attitude.');
    if(o.propagation!=='Campaign')return;
    hint(body,o.forceSource==='Spacecraft'?'Spacecraft forces preserve the original model and event times.':'Mission forces recompute the sequence with advanced dynamics. Events and final states can change.');
    try{
      const {diff}=matchSequenceMass(p,c);
      if(diff.length){
        const changes=diff.map(d=>(d.field==='massKg'?'Bus mass kg':textKey(d.field))+' '+fmt(d.before)+' → '+fmt(d.after)).join('    ·    ');
        hint(body,'Proposed equipment changes · '+changes+'. The bus absorbs the dry mass difference. Tank volume increases only if required, with 20% headroom over liquid volume. Check the design assumptions before use.');
        button(group(body),'Match sequence mass',()=>{
          fresh();c=matchSequenceMass(p,c).config;edited();show(tab);
          note('Matched the equipment draft. The spacecraft sequence is unchanged.');
        });
      }else hint(body,'Mass, propellant and specific impulse agree with the spacecraft sequence.');
    }catch(e){hint(body,e.message);}
  }
  function pageTitle(path){return path==='study'?'Design search':textKey(path.split('.').at(-1));}
  function groups(){
    if(tab==='mission'){
      const bar=group(body);
      const entries=Object.fromEntries(p.records.map(r=>[r[0],r[1]]));
      if(!Object.hasOwn(entries,c.spacecraft))entries[c.spacecraft]=c.spacecraft?'Missing · '+c.spacecraft:'Choose a spacecraft';
      const sc=select(bar,'Spacecraft','spacecraft',entries,c.spacecraft,true);
      sc.onchange=()=>{c.spacecraft=sc.value;edited();show(tab);};
      el(bar,'small','Scenario span · '+fmt((p.end-p.start)/36e5)+' h from '+new Date(p.start).toISOString().slice(0,16).replace('T',' ')+' UTC');
      if((savedPaths.mission??'operations.timing')==='operations.timing')missionSetup();
    }
    const path=savedPaths[tab]??sectionPaths(tab)[0];
    const key=path.split('.').at(-1),obj=pathGet(c,path);
    if(path==='signals.clock'||path==='signals.navigation'){
      const owner='sat:'+c.spacecraft,choices=installationChoices(p,owner,c.installationId);
      if(Object.keys(choices).length>1){
        const bar=group(body);
        const field=select(bar,'Receiver installation','installationId',choices,c.installationId??'');
        field.onchange=()=>{if(field.value)c.installationId=field.value;else delete c.installationId;edited();show(tab);};
        if(c.installationId)try{
          const source=installationNode(p,c.installationId,owner);
          button(bar,'Locate in tree',()=>locate(source.id));
          hint(body,installationLabel(source,p.start+c.operations.timing.offsetS*1000));
          hint(body,'The installation replaces layout, mount offsets and oscillator inputs. The mission applies the shared mount to its simulated body attitude. Discipline, thermal drift, GNSS receiver limits and payload settings remain local.');
        }catch(e){hint(body,e.message);}
      }else hint(body,'Enable Shared installation & oscillator on an RF antenna for this spacecraft to reuse its mount and timing in this mission.');
    }
    const sequence=sequencePlan();
    if(sequence&&path==='operations.burns')hint(body,'The spacecraft sequence owns thrust. Disable extra burns here and inspect the sequence under Mission → Orbit.');
    else if(sequence&&path==='operations.campaign')hint(body,'The sequence uses ideal commands. Stationkeeping and campaign errors must be off.');
    else if(explain[key]&&!(sequence&&path==='operations.orbit'))hint(body,explain[key]);
    if(['operations.scheduler','operations.campaign','lifetime'].includes(path)&&!obj){
      const setup=()=>{if(path==='lifetime'){c.lifetime=lifetimeDefaults();draft.touch();}
        else{c.operations[key]=key==='campaign'?campaignSettings():planningDefaults();edited();}
        show(tab);
      };
      button(body,'Configure '+textKey(key).toLowerCase(),setup,'primary');return;
    }
    if(path==='lifetime')lifetimeTools();
    if(path==='vehicle.panel')hint(body,'Sun positive and Sun negative are command limits, measured in degrees from neutral on each side. Use 180 for unrestricted tracking within mechanical travel. These settings preserve the physical deployment envelope. Review power, temperature and antenna blockage after changing them.');
    if(path==='signals.filter')hint(body,'Fix availability tracks the receiver. Filter availability and integrity measure whether the onboard estimator can use those fixes. For high-order dynamics, compare J2 against two body and review innovation rejections.');
    if(path==='operations.orbit'){
      const board=group(body);
      button(board,'Use matched campaign',()=>{
        obj.propagation='Campaign';obj.projectedAreas=false;
        if(sequence)obj.forceSource='Spacecraft';
        c.operations.campaign??=campaignSettings();edited();show(tab);
      });
      if(sequence){
        button(board,'Use Studio replay',()=>{obj.propagation='Studio';edited();show(tab);});
        previewSequence(sequence);
      }else if(obj.propagation==='Campaign')hint(body,'Campaign uses the chosen constant areas, including when projected areas are enabled for Integrated.');
    }
    if(path==='operations.conditions'){
      const controls=group(body);
      if(c.operations.stations.length)file(controls,'Attach station archive…','.json',text=>{
        const next=JSON.parse(text);
        stationArchive(next);
        if(!c.operations.stations.some(s=>next.stations.some(v=>v.id===s.id)))throw Error('No station IDs match. Check the archive or import its station list.');
        c.groundArchive=next;
        c.operations.conditions={...groundDefaults(),...obj,enabled:true,weather:true,archiveOffsetS:0};
        edited();show(tab);note('Station list preserved. Review site matches under Operations → Stations.');
      });
      file(controls,'Import station archive…','.json',text=>{
        const next=JSON.parse(text),stations=stationArchive(next);
        c.groundArchive=next;c.operations.stations=stations;
        c.operations.conditions={...groundDefaults(),...obj,enabled:true,stationCount:0,includeIds:'',archiveOffsetS:0};
        edited();show(tab);
      });
      hint(body,'Use zero repeat hours for strict historical coverage. Set a cycle only for synthetic repeats. A stepped adaptive rate uses range and fade. Disable elevation scaling in Network to avoid a second loss model. Lease and usage charges add to life-cycle costs, so exclude these charges from the annual operations budget.');
      if(!obj)button(controls,'Configure outages',()=>{c.operations.conditions={...groundDefaults(),weather:false};edited();show(tab);});
      const data=c.groundArchive;
      if(data){
        button(controls,'Export station archive',()=>download(JSON.stringify(data),'station-weather.json','application/json'));
        if(data.stations.some(s=>s.terrain))hint(body,'Terrain · Copernicus DEM via Open-Meteo · sampled profiles only. Local obstructions at the antenna may differ.');
        if(String(data.source).includes('open-meteo.com'))hint(body,'Hourly weather from Open-Meteo and contributors · CC BY 4.0 · replay from the archive start, independent of the scenario year.');
        hint(body,data.count+' hours from '+data.startUtc+' · '+data.stations.length+' sites · '+data.stations.map(x=>x.id).join(', '));
      }
      hint(body,'Attach preserves the existing station list and uses matching station IDs and coordinates. Import replaces the list. Hourly rain drives circular-polarization attenuation over a uniform layer. Rain and wind can close a link. Outages are synthetic. Add observed interruptions in Faults. Archive offset in seconds aligns the first sample with the run start.');
      if(!obj)return;
    }
    if(Array.isArray(obj))items(body,path,obj);else properties(body,path,obj);
    if(c.installationId&&(path==='signals.clock'||path==='signals.navigation')){
      try{
        const effective=installedSignals(p,c);
        const keys=path==='signals.navigation'?['layout','shiftXM','mountHeightM','phaseCenterMm']:Object.keys(effective.installed.oscillator);
        for(const k of keys){
          const input=body.querySelector('[name="'+path+'.'+k+'"]');
          if(!input)continue;
          input.disabled=true;input.title='Controlled by the shared installation';
          if(path==='signals.clock')input.value=effective.clock[k];
          else input.parentElement.hidden=true;
        }
      }catch{}
    }
    if(path==='operations.conditions'&&obj){
      const picker=el(body,'details'),summary=el(picker,'summary'),buttons=group(picker),choices=el(picker,'div','','en-grid');
      const ids=c.operations.stations.map(s=>s.id),list=body.querySelector('[name="operations.conditions.includeIds"]');
      const count=body.querySelector('[name="operations.conditions.stationCount"]');
      const read=()=>obj.includeIds.trim()?obj.includeIds.split(',').map(v=>v.trim()).filter(Boolean):ids.slice(0,obj.stationCount||ids.length);
      const controls=ids.map(id=>{
        const line=el(choices,'label','','en-switch'),f=el(line,'input');f.type='checkbox';
        el(line,'span',id);
        f.onchange=()=>{
          const selected=ids.filter((_,i)=>controls[i].checked);
          if(!selected.length){f.checked=true;note('Select at least one station.',true);return;}
          list.value=selected.join(',');list.dispatchEvent(new Event('input'));
        };
        return f;
      });
      function paint(){
        const names=read();
        for(const [i,f] of controls.entries())f.checked=names.includes(ids[i]);
        summary.textContent='Select stations · '+controls.filter(x=>x.checked).length+' of '+ids.length+' active';
      }
      list.addEventListener('input',paint);count.addEventListener('input',paint);
      button(buttons,'Use station count',()=>{list.value='';list.dispatchEvent(new Event('input'));});
      button(buttons,'Select all stations',()=>{count.value=0;count.dispatchEvent(new Event('input'));list.value='';list.dispatchEvent(new Event('input'));});
      paint();
    }
    if(path==='operations.timing'){
      if(sequence)button(group(body),'Inspect maneuver sequence',()=>{savedPaths.mission='operations.orbit';show(tab);});
      button(group(body),'Match scenario span',()=>{
        Object.assign(c.operations.timing,{offsetS:0,durationS:(p.end-p.start)/1000});
        edited();show(tab);
      });
      const annualId=annualExampleForName(p.name);
      if(annualId){
        const tools=group(body);
        const access=button(tools,'Inspect completed year',async()=>{
          access.disabled=true;
          try{
            const tag=revision;
            const r=await fetch('/'+annualId+'-flight.json');
            if(!r.ok)throw Error('The saved year is unavailable on this host. Import a flight under Lifetime or run the mission.');
            const flight=readFlight(await r.text());
            if(disposed||tag!==revision||worker)return;
            const {context,...saved}=flight.inputs;
            const {baseline,lifetime,...candidate}=c;
            const {lifetime:projection,...original}=saved;
            if(digest(original)!==digest(candidate)||context.epoch!==p.start+Math.round(c.operations.timing.offsetS*1000)||
              digest(context.record)!==digest(p.records.find(r=>r[0]===c.spacecraft)))throw Error('The saved flight uses different inputs. Reopen the annual example or run this revision.');
            clearLedger();exampleId=annualId;lifeSource=flight;lifeStudy=null;view='Investigation';busy(false);show('results');
            note('Saved flight · '+flight.review.manifest.metricSha256.slice(0,12)+' · annual evidence from a completed browser run');
          }finally{access.disabled=false;}
        });
        access.disabled=!!worker;
        const link=el(tools,'a','Annual report ↗');link.href='/meridian-year.html';link.target='_blank';link.rel='noopener';
        hint(body,'Open the completed year to inspect daily service, engineering checks and lifetime projections. Run mission computes a new trajectory in this browser.');
      }
      const duration=c.operations.timing.durationS,step=c.operations.timing.stepS;
      const bar=el(body,'div','','en-context');
      for(const [label,value] of [
        ['Orbit',c.operations.orbit.propagation],['Pointing',c.vehicle.dynamics.threeAxis?'Three axes':'Pitch'],
        ['Ground',c.fleet.settings.enabled?c.fleet.settings.coupled?'Coupled':'Replay':'Individual'],
        ['Intervals',step>0?'≥ '+Math.ceil(duration/step).toLocaleString('en-US'):'—']]){
        const cell=el(bar,'div');el(cell,'small',label);el(cell,'strong',value);
      }
      const count=bar.lastElementChild.lastElementChild;
      bar.parentNode.querySelectorAll('input').forEach(f=>f.addEventListener('input',()=>{
        const t=c.operations.timing;count.textContent=t.stepS>0?'≥ '+Math.ceil(t.durationS/t.stepS).toLocaleString('en-US'):'—';
      }));
    }
    if(path==='exposure'){
      const controls=group(body);
      if(c.appliedDose){
        button(controls,'Detach dose',()=>{
          Object.assign(c.operations.environment,c.appliedDose.environment);
          Object.assign(c.qualification.radiation,c.appliedDose.shielding);
          delete c.appliedDose;edited();show(tab);
        });
        hint(body,'Applied to this spacecraft. Detaching restores the original dose and shielding factors.');
      }else{
        button(controls,'Calculate dose',async()=>{
          cancel();const job=doseJob=new AbortController();
          busy(true,'audit');
          try{
            const data=await runEngineeringRadiation(p,c.spacecraft,c.exposure,{signal:job.signal,
              progress:(value,label)=>{status.textContent=(label??'Dose')+' · '+Math.round(value*100)+'%';}});
            if(!job.signal.aborted){dosePreview=data;show(tab);note(data.validation,!data.validated);}
          }catch(e){if(!job.signal.aborted)throw e;}
          finally{if(doseJob===job){doseJob=null;busy(false);status.textContent='';}}
        },'primary');
      }
      const record=c.appliedDose?.result??dosePreview;
      if(record){
        const valid=radiationMatches(p,c.spacecraft,c.exposure,record);
        if(!valid)hint(body,'Stale result. Recalculate with current inputs.');
        if(valid&&record.validated&&Number.isFinite(record.doseKradPerYear)&&!c.appliedDose){
          button(controls,'Apply shielded rate',()=>{
            if(!radiationMatches(p,c.spacecraft,c.exposure,record))throw Error('Recalculate this exposure first.');
            const e=c.operations.environment,h=c.qualification.radiation;
            if(c.fleet.settings.enabled)throw Error('Use an individual spacecraft for this dose.');
            if(record.lifeYears!=null&&record.lifeYears!==e.designYears)throw Error('Set the design years to the exposure life first.');
            c.appliedDose={result:record,environment:{doseKradPerYear:e.doseKradPerYear,shieldFactor:e.shieldFactor},
              shielding:{doseSource:h.doseSource,shieldModel:h.shieldModel,doseFactor:h.doseFactor}};
            Object.assign(e,{doseKradPerYear:record.doseKradPerYear,shieldFactor:1});
            Object.assign(h,{doseSource:'constant',shieldModel:'bulk',doseFactor:1});edited();show(tab);
          });
          hint(body,'Apply uses the shielded rate and sets the bulk and dose factors to one to avoid counting shielding twice.');
        }
        if(record.warnings)hint(body,record.warnings);
        table(body,pairs(record),'Exposure evidence');
      }
    }
    if(path==='audit'){
      button(group(body),'Run resolution audit',()=>start('audit'),'primary');
      hint(body,'The finest interval is the comparison point. Passing an audit checks numerical consistency. Hardware and physical assumptions require separate validation.');
    }
    if(path==='calculations'&&c.calculations.length){
      const i=Math.min(expanded[path]??0,c.calculations.length-1),target=body.querySelector('[name="calculations.'+i+'.formula"]');
      if(target){
        const options=[...new Set(['solarW','powerW','batteryPct','cpuPct','storageMB','clockNs','temperatureK','navAvailable','t',
          ...c.calculations.slice(0,i).map(x=>'calc_'+x.id),...pointKeys.filter(k=>!k.startsWith('calc_'))])];
        const box=group(body),pick=select(box,'Insert quantity','engineering-insert',Object.fromEntries(options.map(k=>[k,k+' · '+(k==='t'?'s':channelUnits(c,k))])),options[0],true);
        button(box,'Insert at cursor',()=>{target.setRangeText(pick.value,target.selectionStart,target.selectionEnd,'end');target.dispatchEvent(new Event('input'));target.focus();});
      }
    }
    if(path==='vehicle.patch'){
      const installed=assembledVehicle(c.vehicle,c.signals);
      const patches=installed.components.slice(c.vehicle.components.length);
      hint(body,patches.length?patches.map(x=>x.id+' · '+fmt(x.massKg)+' kg · '+fmt(x.activeW)+' W · '+fmt(x.costUsd)+' USD').join('  /  '):'No additional patches installed.');
    }
    if(path==='avionics.reference'){
      const bar=group(body);
      file(bar,'Load telemetry CSV…','.csv',text=>{c.avionics.reference=parseTelemetry(text);edited();show(tab);});
      button(bar,'Example CSV',()=>download('elapsedS,metric,expected,tolerance\n10,batteryPct,85,2\n600,clockNs,0,10','telemetry.csv','text/csv'));
    }
    if(tab==='vehicle'){
      const box=el(body,'details');box.open=key==='geometry';
      el(box,'summary','3D installation · inspect mounts and articulation');
      const preview=()=>{box.querySelector('.en-geometry')?.remove();if(box.open)geometry(box,result?.samples[idx]);};
      box.ontoggle=preview;
      button(box,'Refresh installation',preview);
    }
    if(tab==='mission'){
      const files=group(body);
      button(files,'Save definition',()=>download(JSON.stringify(c,null,2),'mission-definition.json','application/json'));
      file(files,'Load definition…','.json',text=>{const def=restoreDefinition(engineeringWorkspace(JSON.parse(text)));checkEngineering(p,def,{draft:true});c=def;edited();show('mission');});
      button(files,'Use selected spacecraft',()=>{c.spacecraft=selected;edited();show('mission');});
      if(c.baseline){
        button(files,'Restore baseline settings',()=>{
          const {context,...saved}=c.baseline.inputs;
          // Clone the editable subtree separately so future edits cannot alter the evidence.
          const prior=restoreDefinition(engineeringWorkspace(saved));
          prior.baseline=c.baseline;
          checkEngineering(p,prior);
          c=prior;edited();show('mission');
          note('Restored the frozen inputs. Run again using the current scenario orbit and locations.');
        });
        button(files,'Release baseline',()=>{delete c.baseline;edited();show('mission');});
      }
      hint(body,'Definitions include private locations and hardware. A checkpoint saves the current worker state in this browser. Resume requires identical settings and orbit.');
    }
    if(tab==='review'){
      const tools=group(body);
      file(tools,'Import baseline…','.json',text=>{
        const incoming=inspectReviewPackage(text);
        if(incoming.redacted)throw Error('Use a full review as the baseline.');
        c.baseline={inputs:incoming.inputs,review:incoming.review};edited();show(tab);
      });
      if(c.baseline){
        file(tools,'Merge review…','.json',text=>{
          const inc=inspectReviewPackage(text);if(inc.redacted)throw Error('Full review required.');
          const next=mergeProgram(c.baseline.inputs.program,c.program,inc.inputs.program);
          c.program=next.program;conflicts=next.conflicts;edited();show(tab);
          note('Merged program fields · '+conflicts.length+' conflicts kept local.',!!conflicts.length);
        });
        hint(body,'Baseline · '+c.baseline.review.manifest.inputSha256.slice(0,16));
      }
      if(conflicts.length)table(body,conflicts,'Review conflicts');
    }
    if(tab==='trade'){
      hint(body,'Each design uses the reference settings plus its edits. Repeat the same name to bundle changes. Common failures samples independent component lifetimes with paired seeds across designs.');
      try{
        const {estimate,revision}=engineeringExperiment(c);
        el(body,'small',estimate.count+' designs · '+estimate.evaluations+' mission runs · ~'+Math.ceil(estimate.summaryMiB)+
          ' MiB before telemetry and verification details · '+revision.slice(0,12));
      }catch(e){hint(body,e.message);}
    }
    if(tab==='life')hint(body,'Screening assumptions are editable. Lifetime, encounter and lunar cases need independent mission data before use in operational decisions.');
  }
  function columnNames(rows,preferred=[]){
    const names=new Set();
    for(const row of rows)for(const key of Object.keys(row))names.add(key);
    return [...new Set([...preferred.filter(k=>names.has(k)),...names])];
  }
  const manifests=new WeakMap();
  function comparisonRun(submitted,kind,experiment){
    const {settings}=submitted;
    return studyRun(p,'engineering','@engineering:'+kind,{...submitted,experiment},
      ['sat:'+settings.spacecraft,settings.installationId],{referenceOrbit:kind==='audit'?'Resolution audit':'Design cases',
        inputSha256:experiment?.inputRevision??digest(submitted),experiment:experiment?.revision});
  }
  const runState=frozen=>frozen?'frozen':g===ctx.graph?'current':'stale';
  function missionRun(source){
    if(!source?.review?.manifest||!source.inputs)return;
    if(!manifests.has(source)){
      const input=source.inputs,o=input.operations??{},refs=['sat:'+input.context.record[0],input.installationId];
      for(const role of ['stations','beacons'])for(const v of o[role]??[])if(v.sourceId)refs.push('point:'+v.sourceId);
      const start=input.context.epoch;
      const context=source===result?p:{name:input.name??'Archived flight',epoch:start,start,end:start+Math.round(source.metrics.durationS*1000)};
      manifests.set(source,studyRun(context,'engineering','@engineering',input,refs,{inputSha256:source.review.manifest.inputSha256,
        referenceOrbit:'Executed mission',epoch:input.context.epoch,stepSeconds:o.timing?.stepS}));
    }
    return manifests.get(source);
  }
  function setExport(rows,title,keys){
    keys??=columnNames(rows);
    const source=engineeringOrigin(result?.inputs??lifeSource?.inputs??c),example=/example/i.test(source);
    const trade=study&&['Comparison','Trials','Sensitivity','Paired differences','Convergence','Trial gates'].includes(view);
    const derived=trade?study:view==='Resolution audit'?audit:view.startsWith('Life · ')?lifeStudy:null;
    const config=tab!=='results';
    let run=config?studyRun(p,'engineering','@engineering:configuration',{title,settings:c,rows},
      ['sat:'+c.spacecraft,c.installationId],{referenceOrbit:'Draft inputs'}):
      derived?manifests.get(derived):missionRun(result??lifeSource);
    const frozen=config||!!(derived&&derived===lifeStudy?lifeSource:!derived&&!result);
    if(title==='Daily comparison'&&comparisonFlight&&run){
      const other=missionRun(comparisonFlight);
      const input=q=>({revision:q.revision,inputs:q.inputs,epoch:q.epoch,start:q.start,end:q.end});
      run=studyRun({...run,name:run.scenario},'engineering','@engineering:daily',{primary:input(run),comparison:input(other)},
        [...run.dependencies,...other.dependencies].map(r=>r.id),{referenceOrbit:'Daily comparison',
          inputSha256:run.settings.inputSha256,comparisonSha256:other.settings.inputSha256});
    }
    const selection={view,title,filter:search};
    currentExport=run?()=>openExport({title:source+' · '+title,rows:tableData(rows,keys,source),
      filename:(example?'example-':'')+'mission-'+title.toLowerCase().replace(/[^a-z0-9]+/g,'-'),
      metadata:{source,selection,revision:run.settings.inputSha256,run:{...run,state:runState(frozen)}}}):null;
  }
  function seek(tS){
    if(!Number.isFinite(tS)||!result)return;
    idx=result.samples.findLastIndex(s=>s.tS<=tS+.0001);idx=Math.max(0,idx);ctx.seek(result.inputs.context.epoch+tS*1000);
  }
  function table(host,rows,name,preferred=[]){
    if(!rows?.length){
      hint(host,'No rows for this selection.');
      setExport([],name,preferred);exp.hidden=!currentExport||!!worker;
      return;
    }
    const fields=columnNames(rows,preferred);
    const bar=group(host),filter=el(bar,'input');filter.type='search';filter.placeholder='Filter rows';filter.value=search;
    const prev=button(bar,'‹',()=>{page--;paint();}),next=button(bar,'›',()=>{page++;paint();}),label=el(bar,'small');
    const scroll=el(host,'div','','en-scroll'),t=el(scroll,'table'),head=el(el(t,'thead'),'tr'),out=el(t,'tbody');
    let order='',asc=1;
    for(const k of fields){
      const th=el(head,'th',textKey(k));th.title='Sort by '+k;th.tabIndex=0;
      th.onclick=()=>{asc=order===k?-asc:1;order=k;page=0;paint();};th.onkeydown=e=>{if(e.key==='Enter')th.click();};
    }
    function paint(){
      let filtered=search?rows.filter(row=>Object.values(row).some(x=>String(x??'').toLowerCase().includes(search.toLowerCase()))):[...rows];
      if(order)filtered.sort((a,b)=>asc*(typeof a[order]==='number'?a[order]-b[order]:String(a[order]??'').localeCompare(String(b[order]??''))));
      setExport(filtered,name,fields);exp.hidden=!currentExport||!!worker;
      out.replaceChildren();const take=50;
      page=Math.min(page,Math.max(0,Math.ceil(filtered.length/take)-1));
      const i=page*take;label.textContent=filtered.length?(i+1)+'–'+Math.min(i+take,filtered.length)+' of '+filtered.length:'No matches';
      prev.disabled=page===0;next.disabled=i+take>=filtered.length;
      for(const row of filtered.slice(i,i+take)){
        const tr=el(out,'tr');
        for(const k of fields){
          const td=el(tr,'td'),v=row[k];
          const jump=!!result&&['tS','requestedS','receiptS','captureS','processedS'].includes(k)&&Number.isFinite(v)&&v>=0&&v<=result.metrics.durationS;
          const editorPath={Verification:'program.requirements','Failed requirements':'program.requirements',Budgets:'program.budgets',Gates:'program.gates','Failure modes':'program.failureModes'}[name];
          if(k==='id'&&editorPath&&pathGet(c,editorPath).some(x=>x.id===v))button(td,v,()=>{
            savedPaths.review=editorPath;expanded[editorPath]=pathGet(c,editorPath).findIndex(x=>x.id===v);show('review');
          },'en-link');
          else if((name==='Products'&&k==='id')||(name==='Failure groups'&&k==='firstId'))button(td,v,()=>{
            productFocus=v;view='Product history';show('results');
          },'en-link');
          else if(result&&k==='includeIds'&&name==='Network subsets')button(td,'Test '+row.hosts+' sites',()=>{
            c.operations.conditions.includeIds=v;edited();savedPaths.ops='operations.conditions';show('ops');
            note('Candidate loaded. Run the full mission to verify the modified schedule.');
          },'en-link');
          else if(result&&name==='Executed segments'&&(k==='startUtc'||k==='endUtc')){
            const ms=k==='startUtc'?row.startMs:row.endMs;
            if(ms>=p.start&&ms<=p.end)button(td,v,()=>ctx.seek(Math.ceil(ms)),'en-link');
            else td.textContent=v;
          }
          else if(k==='commandId')td.textContent=String(v);
          else if(jump)button(td,fmt(v),()=>seek(v),'en-link');
          else if(k==='pareto'&&typeof v==='boolean'){td.textContent=v?'Yes':'—';if(v)td.className='en-ok';}
          else if(k==='design'&&name==='Comparison'){
            button(td,v,()=>{
              c=engineeringDesign(c,v).config;edited();show('mission');note('Opened '+v+' in the draft. Run to inspect the case.');
            },'en-link');
            if(study?.experiment){
              const review=el(td,'details');el(review,'summary','Review changes');
              review.ontoggle=()=>{
                if(!review.open||review.childElementCount>1)return;
                const changes=engineeringChanges(study.experiment,c,engineeringDesign(c,v));
                if(!changes.length)el(review,'p','No changed inputs.');
                for(const change of changes)el(review,'p',change.label+' · '+change.before+' → '+change.after);
                button(review,'Open as new scenario',async()=>{
                  fresh();
                  await ctx.openProject(promoteEngineeringDesign(ctx.snapshot(),c,v),true);
                });
              };
            }
          }
          else{td.textContent=fmt(v);td.title=String(v??'');}
          if(['pass','delivered','closed'].includes(v)||k==='pass'&&v===true)td.className='en-ok';
          if(['fail','missed','late','expired','unknown','stale'].includes(v)||k==='pass'&&v===false)td.className='en-bad';
        }
      }
    }
    filter.oninput=()=>{search=filter.value;page=0;paint();};paint();
  }
  function cards(host,items){
    const box=el(host,'div','','en-cards');
    for(const [name,value,unit=''] of items){
      const item=el(box,'div');el(item,'small',name);el(item,'strong',fmt(value)+(value!=null?unit:''));
    }
  }
  function timeline(parent){
    const {samples,metrics:m}=result,s=samples[idx],bar=group(parent);
    const f=select(bar,'Quantity','engineering-channel',Object.fromEntries(pointKeys.map(k=>[k,channelLabel(k,c)])),chosen,true);
    f.onchange=()=>{chosen=f.value;show('results');};
    button(bar,'Detach plot',()=>{
      const label=channelLabel(chosen,c)+' · '+engineeringOrigin(result.inputs),trace=detachedTrace(ctx,result,chosen,label,'flight-'+newId().slice(0,12));
      trace.pane.sync=trace.update;trace.update(ctx.time());
    });
    button(bar,'Publish to Workbench',()=>apply(chosen));
    button(bar,'Insert achieved orbit',()=>apply('achieved'));
    const canvas=el(parent,'canvas','','en-plot');canvas.width=1600;canvas.height=388;
    const cx=canvas.getContext('2d');cx.scale(2,2);
    const vals=samples.map(r=>r[chosen]).filter(x=>x!=null).map(Number).filter(Number.isFinite);
    let lo=Infinity,hi=-Infinity;for(const v of vals){lo=Math.min(lo,v);hi=Math.max(hi,v);}
    if(!vals.length){lo=0;hi=1;}
    if(hi===lo){hi+=1;lo-=1;}
    const x=t=>104+680*t/m.durationS,y=v=>91-72*(v-lo)/(hi-lo);
    const strips=[['Sunlight',r=>r.sunlightPct>1,'#eab86f'],['Navigation',r=>r.fix,'#64ccbd'],['Observing',r=>r.payloadOn,'#9bbcf8'],
      ['Contact',r=>r.station,'#69d2e4'],['Protection',r=>r.safe||r.fault,'#f58f79']];
    const read=el(parent,'div','','en-read');
    function draw(){
      const current=samples[idx];
      cx.fillStyle='#071724';cx.fillRect(0,0,800,194);cx.font='11px monospace';cx.textBaseline='middle';
      for(let j=0;j<=4;j++){
        const t=m.durationS*j/4;cx.fillStyle='#1e3549';cx.fillRect(x(t),10,1,158);
        cx.fillStyle='#b2c9df';cx.fillText(m.durationS>=172800?fmt(t/86400)+'d':Math.round(t/60)+'m',x(t)-(j===4?28:0),182);
      }
      for(const v of [lo,(lo+hi)/2,hi]){cx.fillStyle='#abc5dc';cx.fillText(fmt(v),10,y(v));}
      cx.lineWidth=1.5;cx.strokeStyle='#78ded0';cx.beginPath();let first=true;
      for(const r of samples){
        if(r[chosen]==null||!Number.isFinite(Number(r[chosen]))){first=true;continue;}
        cx[first?'moveTo':'lineTo'](x(r.tS),y(Number(r[chosen])));first=false;
      }
      cx.stroke();
      strips.forEach(([title,fn,color],i)=>{
        const h=101+i*14;cx.fillStyle='#b7cfe2';cx.fillText(title,10,h+4);cx.fillStyle='#162e41';cx.fillRect(104,h,680,8);
        cx.fillStyle=color;
        for(let j=0;j<samples.length;j++)if(fn(samples[j])){
          const row=samples[j];cx.fillRect(x(row.tS),h,Math.max(.7,x(samples[j+1]?.tS??m.durationS)-x(row.tS)),8);
        }
      });
      cx.fillStyle='#fff';cx.fillRect(x(current.tS),10,1,158);
      read.textContent=(m.durationS>=86400?new Date(current.time).toISOString().slice(0,10)+' ':'')+clock(current.time)+' UTC   ·   '+current.mode+'   ·   '+textKey(chosen)+'  '+fmt(current[chosen])+
        '   ·   '+(current.station||current.beacon||'No contact');
    }
    draw();canvas.hidden=view==='Geometry';
    const range=el(parent,'input','','en-range');range.type='range';range.min=0;range.max=samples.length-1;range.value=idx;range.setAttribute('aria-label','Epoch');
    const preview=el(parent,'div');
    const change=()=>{idx=Number(range.value);ctx.seek(samples[idx].time);draw();if(view==='Geometry'){preview.replaceChildren();geometry(preview,samples[idx]);}};
    range.oninput=change;
    canvas.onclick=e=>{const t=Math.min(1,Math.max(0,(800*e.offsetX/canvas.clientWidth-104)/680))*m.durationS;
      range.value=Math.max(0,samples.findLastIndex(row=>row.tS<=t));change();};
    if(view==='Geometry')geometry(preview,s);
    setExport(samples,'Telemetry',Array.from(new Set(['time','tS',chosen,...Object.keys(s)])));
  }
  function sourceForLife(){
    if(lifeSource)return lifeSource;
    if(!result)return null;
    const {metrics,installation,inputs,operationsReport,review,finalState}=result;
    return {metrics,installation,inputs,operationsReport,review,finalState};
  }
  function saveFlight(){
    const flight=sourceForLife(),payload={format:'Meridian flight evidence 1',flight};
    download(JSON.stringify({...payload,sha256:digest(payload)}),'flight-evidence.json','application/json');
  }
  function readFlight(text){
    const {sha256,...packet}=JSON.parse(text);
    if(packet.format!=='Meridian flight evidence 1'||digest(packet)!==sha256||!packet.flight?.review?.manifest?.metricSha256)
      throw Error('Choose a complete saved flight evidence file. Its digest must match.');
    return packet.flight;
  }
  function lifetimeTools(){
    const bar=group(body),data=sourceForLife();
    const open=button(bar,'Project lifetime',()=>{
      if(worker)throw Error('Finish the active run first.');
      if(!data)throw Error('Run the mission or import flight evidence first.');
      const settings=structuredClone(c.lifetime),parent=missionRun(lifeSource??result);
      const captured=studyRun({...parent,name:parent.scenario},'engineering','@engineering:life',
        {settings,flightInputs:data.inputs,source:data.review.manifest,metrics:data.metrics},
        parent.dependencies.map(d=>d.id),{parentRevision:parent.revision,inputSha256:parent.settings.inputSha256,referenceOrbit:'Lifetime projection'});
      const active=worker=standby??newEngine();standby=null;busy(true,'life');
      status.textContent='Projecting life…';
      active.onmessage=guard(({data:d})=>{
        if(d.ready||disposed||worker!==active)return;
        cancel(true);
        if(d.error){note(d.error,true);return;}
        lifeStudy=d.lifeStudy;manifests.set(lifeStudy,captured);view='Life · Summary';busy(false);show('results');
        note('Projection complete · '+c.lifetime.draws+' draws per design · '+c.lifetime.years+' years · flight '+data.review.manifest.metricSha256.slice(0,12));
      });
      active.postMessage({lifetime:true,flight:data,settings});
    },'primary');
    open.dataset.lifeRun='';open.disabled=!data||!!worker;
    file(bar,'Load flight evidence…','.json',text=>{
      const packet={flight:readFlight(text)};
      if(worker)throw Error('Finish the active run first.');
      if(result&&result.review.manifest.metricSha256!==packet.flight.review.manifest.metricSha256)
        throw Error('Use a fresh window to project a different flight.');
      clearLedger();lifeSource=packet.flight;lifeStudy=null;view=result?'Overview':'Flight metrics';busy(false);show(tab);
    });
    if(data?.operationsReport?.daily?.length)button(bar,'Inspect flight',()=>{view='Investigation';show('results');});
    if(data)hint(body,(lifeSource?'Imported flight':'Current flight')+' · '+data.review.manifest.metricSha256.slice(0,12)+' · '+fmt(data.metrics.durationS/86400)+' days · '+fmt(data.metrics.onTimePct)+'% on time. Changing projection settings keeps this flight.');
    else hint(body,'Choose Run mission or load a saved flight. Save flight evidence is available under Results after a run.');
    if(lifeStudy)button(bar,'Save projection',saveProjection).dataset.lifeSave='';
  }
  function saveProjection(){
    const run=manifests.get(lifeStudy);
    const {source,settings}=JSON.parse(run.inputs);
    download(JSON.stringify({source,settings,results:lifeStudy,run:{...run,state:runState(!!lifeSource)}}),
      'lifetime-results-'+run.revision+'.json','application/json');
  }
  function reports(){
    const rr=result?.review,lab=result?.lab;
    const failed=rr?.requirements.filter(r=>r.status==='fail')??[];
    const pages=result?{Overview:null,Geometry:null,Verification:rr.requirements,Budgets:rr.budgets,Products:result.products,Transfers:result.transfers,
      Events:result.events,Telemetry:result.samples,Metrics:pairs(result.metrics),...(lab?{'RF bench':pairs(lab.summary),'Beacon measurements':lab.measurements,
      'Position estimate':pairs(lab.estimate),'Position trials':lab.trials,'I/Q samples':lab.samples,'Class matrix':lab.classMatrix,'Class events':lab.classEvents,
      'Timing paths':lab.timingEvidence,'Antenna response':lab.responseEvidence}:{}),Calculations:result.calculations,Installation:result.installation,
      Gates:rr.gates,'Failure modes':rr.failureModes,'Hardware margins':rr.hardware,Traceability:rr.trace,
      'Navigation filter':result.navigation.rows,'Procedure checks':result.avionics.tests,
      'Autonomy':result.avionics.actions,'Alarms':result.avionics.alerts,
      Risks:rr.risks,Schedule:rr.schedule,Lifecycle:rr.lifecycle,Encounters:rr.encounters,Reviews:rr.reviews,Changes:rr.changes,Manifest:pairs(rr.manifest)}:{};
    if(failed.length)pages['Failed requirements']=failed;
    for(const [k,v] of Object.entries(result?.fleet??{}))if(Array.isArray(v))pages['Fleet · '+textKey(k)]=v;
    for(const [k,v] of Object.entries(result?.qualification??{}))if(Array.isArray(v))pages['Fit · '+textKey(k)]=v;
    const source=result??sourceForLife();
    const sequence=result?.timeline??source?.review.timeline;
    if(sequence)Object.assign(pages,{'Mission commands':sequence.commands,'Executed segments':sequence.events,'Sequence fidelity':pairs(sequence.fidelity)});
    if(!result&&source)Object.assign(pages,{'Flight metrics':pairs(source.metrics),'Flight verification':source.review.requirements,'Flight gates':source.review.gates,'Flight budgets':source.review.budgets,'Flight manifest':pairs(source.review.manifest)});
    if(source?.operationsReport){
      const {daily,rows,metrics,windows,stationInfluence,subsets,hostAlternatives}=source.operationsReport;
      if(daily.length)pages.Investigation=null;
      if(stationInfluence)Object.assign(pages,{'Station influence':stationInfluence,'Network subsets':subsets,'Host alternatives':hostAlternatives});
      if(!result&&savedProducts)pages.Products=savedProducts;
      if(!result&&savedTransfers)pages.Transfers=savedTransfers;
      if(pages.Products)pages['Failure groups']=(incident??=incidentIndex(pages.Products,source.inputs.context.epoch,windows)).issues;
      Object.assign(pages,{'Daily delivery':daily,'Monthly delivery':source.operationsReport.months,'Ground summary':pairs(metrics),'Station usage':rows,'Station outages':windows});
    }
    if(lifeStudy)for(const [key,rows] of Object.entries(lifeStudy))if(Array.isArray(rows))pages['Life · '+textKey(key)]=rows;
    if(c.appliedDose)pages['Applied exposure']=pairs(c.appliedDose.result);
    if(audit)pages['Resolution audit']=audit;
    if(study){
      // One run is a deterministic outcome, not an empirical success probability.
      let comparison=study.summary;
      if(c.study.draws===1){
        const byName=new Map(study.trials.map(t=>[t.design,t]));
        comparison=study.summary.map(({design,pareto,status,reason})=>{
          const t=byName.get(design);
          return {design,engineering:status,pareto,criteria:t.objective==null?'unknown':t.criteriaPass?'pass':'fail',
            ...(c.fleet.settings.enabled||t.fleetSize?{
              ...(['fleetOnTimePct','onTimePct'].includes(c.study.objective)?{}:{objective:t.objective}),
              fleetOnTimePct:t.fleetOnTimePct,fleetDelivered:t.fleetDelivered,fleetRequested:t.fleetRequested,
              ...(t.fleetMinBatteryPct==null?{}:{fleetMinBatteryPct:t.fleetMinBatteryPct}),primaryOnTimePct:t.onTimePct,primaryDelivered:t.delivered,primaryRequested:t.requested
            }:{...(c.study.objective==='onTimePct'?{}:{objective:t.objective}),onTimePct:t.onTimePct,delivered:t.delivered,requested:t.requested}),
            ...(t.activeStations?{sites:t.activeStations,worstDayPct:t.worstDayPct,worstMonthPct:t.worstMonthPct,groundCostUsd:t.groundCostUsd,captured:t.captured}:{}),
            budgetFailures:t.budgetFailures,requirementsPassed:t.passed,minStressMarginMpa:t.minStressMarginMpa,clockP95Ns:t.clockP95Ns,minBatteryPct:t.minBatteryPct,
            programCostUsd:t.programCostUsd,reason:reason||t.reason};
        });
      }
      Object.assign(pages,{Comparison:comparison,Trials:study.trials,Sensitivity:study.sensitivity,'Paired differences':study.paired,Convergence:study.convergence,'Trial gates':study.gates});
    }
    if(pages.Products&&productFocus!=null)pages['Product history']=null;
    if(!Object.hasOwn(pages,view))view=Object.keys(pages)[0];
    const bar=group(body),out=select(bar,'Results','engineering-result',Object.fromEntries(Object.keys(pages).map(k=>[k,k])),view,true);
    out.onchange=()=>{view=out.value;show('results');};
    if(result){
      button(bar,'Freeze baseline',()=>{
        c.baseline=structuredClone({inputs:result.inputs,metrics:result.metrics,review:result.review});draft.touch();
        note('Baseline pinned. Run an edited design and inspect Changes or Verification.');
      });
      button(bar,'Full review',()=>download(reviewPackage(result.inputs,rr),'mission-review.json','application/json'));
      button(bar,'Save flight evidence',()=>saveFlight());
      button(bar,'Counts only',()=>download(reviewPackage(result.inputs,rr,{redacted:true}),'mission-counts.json','application/json'));
    }
    if(!result&&source)hint(body,'Saved flight · '+new Date(source.inputs.context.epoch).toISOString().slice(0,10)+' · '+source.review.manifest.metricSha256.slice(0,12)+' · '+source.review.decision.status+'. Flight tables reflect the imported configuration.');
    if(view==='Investigation'){
      const op=source.operationsReport;
      if(!result&&!savedTransfers&&op.rows.length){
        const attach=data=>{
          if(disposed||lifeSource!==source||result)return;
          savedTransfers=checkedTransfers(data,source);view='Investigation';show('results');
          note(savedTransfers.length.toLocaleString()+' transfers loaded. Station totals match the flight.');
        };
        if(exampleId){
          const pick=button(bar,'Load transfers',async()=>{
            pick.disabled=true;
            try{
              const r=await fetch('/'+exampleId+'-transfers.json');
              if(!r.ok)throw Error('Transfer log unavailable. Import the Transfers JSON export.');
              const rows=await r.json();if(pick.isConnected)attach(rows);
            }finally{pick.disabled=false;}
          });
        }
        file(bar,'Import transfers…','.json',text=>attach(JSON.parse(text)));
      }
      if(!result&&!savedProducts){
        const attach=products=>{
          if(disposed||lifeSource!==source||result)return;
          savedProducts=checkedProducts(products.rows??products,source);incident=null;view='Investigation';show('results');
          note(savedProducts.length.toLocaleString()+' requests loaded. Daily counts match the flight. Select a product number to inspect its timing.');
        };
        if(exampleId){
          const pick=button(bar,'Load products',async()=>{
            pick.disabled=true;
            try{
              const r=await fetch('/'+exampleId+'-products.json');
              if(!r.ok)throw Error('Products are unavailable. Import the Products JSON export.');
              const products=await r.json();if(pick.isConnected)attach(products);
            }finally{pick.disabled=false;}
          });
        }
        file(bar,'Import products…','.json',text=>attach(JSON.parse(text)));
      }
      file(bar,'Compare saved flight…','.json',text=>{
        const next=readFlight(text);
        if(!next.operationsReport?.daily?.some(d=>op.daily.some(r=>r.startUtc===d.startUtc)))
          throw Error('This flight has no matching UTC request days. Choose a flight covering the same dates.');
        comparisonFlight=next;show('results');
      });
      if(comparisonFlight)button(bar,'Clear overlay',()=>{comparisonFlight=null;show('results');});
      const rows=pairDays(op.daily,comparisonFlight?.operationsReport?.daily);
      const model=incident??incidentIndex([],source.inputs.context.epoch,op.windows);
      showInvestigation(body,{rows,incidents:model,goal:c.lifetime?.dailyGoalPct??80,reference:source.review.manifest.metricSha256,
        network:{source,transfers:result?.transfers??savedTransfers,state:networkState,
          seek:t=>{
            const ms=source.inputs.context.epoch+t*1000;
            if(ms>=p.start&&ms<=p.end)ctx.seek(ms);
            else note('Outage selected in a saved flight outside the scenario clock.',true);
          },
          exportRows:items=>openExport({title:'Station service · '+items[0].startUtc,filename:'station-service',
            rows:[Object.keys(items[0]),...items.map(row=>Object.values(row))],
            metadata:{run:{...missionRun(source),state:runState(!result)},startUtc:items[0].startUtc,
              endUtc:items[0].endUtc,transferLog:items[0].sentMB==null?'unavailable':'prorated by duration'}})},
        prev:comparisonFlight?.review.manifest.metricSha256,compare:!!comparisonFlight,initialDay:requestDay,onDay:value=>{requestDay=value;},
        save:guard(async value=>{await database('delivery-view',value);note('Saved this view in the current browser.');}),
        load:guard(async()=>{const value=await database('delivery-view');if(!value)note('Choose Save view to create a preset.');return value;}),
        onJump:(t,id)=>{
          if(!result){
            const ms=source.inputs.context.epoch+1000*t;
            if(ms>=p.start&&ms<=p.end)ctx.seek(ms);else note('This saved flight falls outside the active scenario.',true);
            if(id!=null){productFocus=id;view='Product history';show('results');}
            return;
          }
          seek(t);productFocus=id??null;view=id?'Product history':'Overview';show('results');
        }});
      hint(body,'Use the chart or slider to investigate a day. A site outage can overlap service by other stations. The chart goal is a display control and leaves the requirements unchanged.');
      setExport(rows,'Daily comparison');return;
    }
    if(view==='Product history'&&pages.Products&&productFocus!=null){
      const job=pages.Products.find(x=>x.id===productFocus);
      const records=result?result.events.filter(x=>x.product===productFocus||!x.product&&x.tS>=job.requestedS&&x.tS<=job.deadlineS):productMilestones(job);
      button(bar,'Back to investigation',()=>{view='Investigation';show('results');});
      hint(body,'#'+job.id+' · '+job.source+' · '+job.reason+' · '+new Date(source.inputs.context.epoch+1000*job.requestedS).toISOString()+(result?'. Showing the product and spacecraft events through its deadline.':'. Archived product milestones. Run the mission to inspect spacecraft events.'));
      table(body,records,'Product history');return;
    }
    if(view==='Network subsets')hint(body,'These estimates hold transfer timing fixed. Open a candidate and rerun the mission to test scheduling, power, resource use and cost.');
    if(view==='Overview'||view==='Geometry'){
      const m=result.metrics;
      if(view==='Overview'){
        cards(body,m.fleetSize?[
          ['Fleet on time',m.fleetOnTimePct,'%'],['Fleet delivered',m.fleetDelivered,' / '+m.fleetRequested],
          m.fleetMinBatteryPct==null?['Spacecraft',m.fleetSize]:['Fleet battery floor',m.fleetMinBatteryPct,'%'],
          ['Primary delivered',m.delivered,' / '+m.requested]
        ]:[...(m.requested?[['On time',m.onTimePct,'%'],['Delivered',m.delivered,' / '+m.requested]]:
          [['Flight duration',m.durationS/3600,' h'],['Energy used',m.energyUsedWh,' Wh']]),['Battery floor',m.minBatteryPct,'%'],['Clock p95',m.clockP95Ns,' ns']]);
        const summary=group(body);
        if(sequence){
          button(summary,'Executed segments',()=>{view='Executed segments';show('results');});
          button(summary,sequence.fidelity.mode,()=>{view='Sequence fidelity';show('results');});
          hint(body,sequence.fidelity.mass+' '+sequence.fidelity.actuation);
        }
        if(!rr.requirements.length)hint(body,'No mission requirements defined. Checks cover equipment and configured limits only.');
        if(!rr.decision.feasible&&rr.decision.reason)hint(body,'Overall decision · '+rr.decision.reason);
        button(summary,(!rr.requirements.length?'Checks':m.fleetSize?(result.fleet?.checks?'Fleet':'Primary'):'Overall')+' · '+rr.decision.status,
          ()=>{view=result.fleet?.checks?'Fleet · Checks':'Gates';show('results');},rr.decision.feasible?'en-ok':'en-bad');
        if(failed.length)button(summary,'Failed requirements · '+failed.length,()=>{view='Failed requirements';show('results');},'en-bad');
        if(result.operationsReport?.daily.length)button(summary,'Investigate service',()=>{view='Investigation';show('results');});
        if(result.operationsReport)button(summary,'Daily delivery',()=>{view='Daily delivery';show('results');});
        if(m.fleetSize)button(summary,'Fleet members',()=>{view='Fleet · Members';show('results');});
        for(const [key,label] of Object.entries({...(rr.requirements.length?{Verification:'Requirements · '+m.passed+' of '+rr.requirements.length+' passed'}:{}),
          ...(rr.budgets.length?{Budgets:m.budgetFailures+' budget violation'+(m.budgetFailures===1?'':'s')}:{}),
          ...(m.requested?{Products:(m.fleetSize?'Primary · ':'')+m.missed+' missed'}:{}),Events:'Events',Geometry:'3D installation'}))
          button(summary,label,()=>{view=key;show('results');});
        for(const [metric,label,unit,page] of [
          ['minStressMarginMpa','Mount margin','MPa','Components'],['minLaunchMarginG','Load margin','g','Modes'],
          ['clearanceMarginMm','Clearance','mm','Deployment'],['minEmcMarginDb','EMC margin','dB','Interfaces'],
          ['minDoseMarginKrad','Dose margin','krad','Exposure']]){
          const margin=m[metric];
          if(Number.isFinite(margin)&&(margin<0||metric==='clearanceMarginMm'&&margin===0))
            button(summary,label+' '+fmt(margin)+' '+unit,()=>{view='Fit · '+page;show('results');},'en-bad');
        }
      }
      timeline(body);
      if(view==='Overview'){
        if(m.navAvailabilityPct!=null&&m.availabilityPct-m.navAvailabilityPct>1){
          const alert=group(body);
          button(alert,'Review filter',()=>{savedPaths.payload='signals.filter';show('payload');},'en-bad');
          el(alert,'span','GNSS fixes '+fmt(m.availabilityPct)+'% · usable filter '+fmt(m.navAvailabilityPct)+'% · integrity '+fmt(m.navIntegrityPct)+'% · '+fmt(m.navRejections)+' rejected updates','en-hint');
        }
        const problems=[...rr.requirements,...rr.budgets,...rr.gates].filter(x=>x.status!=='pass');
        for(const row of problems.slice(0,4)){
          const line=el(body,'div','','en-problem');
          button(line,row.id+' · '+row.name,()=>{view=rr.requirements.includes(row)?'Verification':rr.gates.includes(row)?'Gates':'Budgets';show('results');},'en-link');
          if(Number.isFinite(row.tS)&&pointKeys.includes(row.metric))button(line,'Trace +'+fmt(row.tS)+' s',()=>{
            chosen=row.metric;seek(row.tS);view='Overview';show('results');
            if(result.samples[idx].tS!==row.tS)note('Evidence at +'+fmt(row.tS)+' s. Showing the preceding retained sample. Set Keep every to 1 for a detailed plot.');
          },'en-link');
          el(line,'span',row.issue||fmt(row.value)+' '+row.units+' · margin '+fmt(row.margin),'en-bad');
        }
        hint(body,'Select an epoch to seek the Studio reference orbit. Geometry shows the achieved attitude and installation. Telemetry uses interval starts for geometry, measurements and commands, and end states for the plant.');
      }
      return;
    }
    if(view==='Comparison'){
      const limits=c.study.criteria.map(v=>textKey(v.metric)+(v.operator==='atLeast'?' ≥ ':' ≤ ')+fmt(v.limit));
      if(c.study.requireCompliance)limits.push('verification and budgets');
      hint(body,'Select a design to edit it. Objective · '+textKey(c.study.objective)+'. '+(limits.length?'Study criteria require '+limits.join(' and ')+'. ':'')+
        (c.study.draws===1?'One run per design. Pareto ranking requires verified feasibility.':(c.study.sampler??'Legacy')+' · seed '+c.study.seed+' · '+c.study.draws+' draws per design · '+fmt(c.study.confidencePct)+'% Wilson intervals for the pass rate.'));
    }
    if(view==='Navigation filter')hint(body,'The filter is causal. Smoothed estimates and comparison with simulated truth are computed after the run.');
    if(view.startsWith('Life · ')){
      hint(body,'Reduced-order lifetime screening from '+sourceForLife().review.manifest.metricSha256.slice(0,12)+'. Use Program & life → Lifetime to rerun or change distributions.');
      button(bar,'Save projection',saveProjection);
    }
    if(view==='Daily delivery')hint(body,'Each 24-hour cohort starts at the run epoch. A product belongs to its request day even if received later. Unfinished products count against delivery.');
    if(view==='Station outages')hint(body,'Generated maintenance and repair windows. Visible seconds measure overlap with geometric access, including times when another station served the spacecraft.');
    if(view==='Fleet · Checks')hint(body,'Each member is evaluated after shared ground processing. Filter by a vehicle, requirement ID or status to compare decisions.');
    if(view==='Gates')hint(body,rr.decision.reason||'All configured requirements, budgets and engineering gates passed.');
    if(view==='Resolution audit')hint(body,'Pass compares changes in verdicts and the selected metrics to the finest run. Sparse retention also requires exact evidence agreement at the same integration step.');
    if(view==='Executed segments')hint(body,'Every resolved occurrence has a stable command ID and occurrence number. Values are full-segment results even when the flight window cuts a segment. Fractional UTC milliseconds are preserved in the numeric time fields.');
    if(view==='Verification')hint(body,'Availability % measures GNSS fixes. For the navigation solution, verify navAvailabilityPct and navIntegrityPct separately. Verification uses every integration interval. Display retention only affects plotted and exported samples. Missing values can produce Unknown. Full review includes the input configuration.');
    if(view==='RF bench'||view==='I/Q samples'||view==='Position trials'){
      hint(body,'Synthetic local calibration array · '+(result.labEpochS==null?'standalone test only, no mission observation':'clock and noise at +'+fmt(result.labEpochS)+' s')+'. Geometry is defined in the bench settings.');
      if(lab.samples.length)button(bar,'SigMF archive',()=>{
        const run=missionRun(result);
        download(signalArchive(lab,{run,sampleS:result.labEpochS}),'bench-'+run.revision+'.sigmf','application/x-tar');
      });
    }
    if(view==='Changes'&&!c.baseline)hint(body,'Freeze a baseline, edit an input, then run again to compare revisions.');
    if(view==='Sensitivity')hint(body,'Enable uncertain quantities and use several draws to estimate input correlations with the objective.');
    table(body,pages[view],view,view==='Products'?['id','status','reason','requestedS','receiptS','source','latencyS']:[]);
  }
  function show(key){
    const replaceFocus=body.contains(document.activeElement)||narrow.contains(document.activeElement);
    host.querySelector('.en-finder')?.remove();
    tab=key;refreshSource();body.replaceChildren();currentExport=null;page=0;search='';
    const choices=tab==='results'?[]:sectionPaths(tab);
    const path=choices.includes(savedPaths[tab])?savedPaths[tab]:choices[0];
    if(path)savedPaths[tab]=path;
    const focused=paths.contains(document.activeElement);
    paths.replaceChildren();paths.hidden=!path;
    tabs[tab].after(paths);
    for(const [k,b] of Object.entries(tabs)){
      b.setAttribute('aria-pressed',String(k===tab));
      if(k!=='results')b.setAttribute('aria-expanded',String(k===tab));
    }
    for(const v of choices){
      const b=button(paths,pageTitle(v),()=>{savedPaths[tab]=v;show(tab);});
      b.dataset.group=v;
      if(path===v){b.setAttribute('aria-current','page');if(focused)b.focus({preventScroll:true});}
    }
    narrow.replaceChildren();
    const section=select(narrow,'Section','engineering-section',Object.fromEntries(Object.entries(tabs).map(([k,v])=>[k,v.textContent])),tab);
    section.querySelector('[value=results]').disabled=tabs.results.disabled;
    section.onchange=()=>show(section.value);
    if(path){
      const prop=select(narrow,'Property','engineering-page',Object.fromEntries(choices.map(k=>[k,pageTitle(k)])),path);
      prop.onchange=()=>{savedPaths[tab]=prop.value;show(tab);};
    }
    if(tab==='results')reports();else groups();
    const selection=body.querySelector('[name^="item-"]')?.selectedOptions[0]?.textContent;
    const name=path?pageTitle(path):view;
    crumb.textContent='› '+tabs[tab].textContent+'  ›  '+name+(selection?'  ›  '+selection:'');
    crumb.title=crumb.textContent;
    if(replaceFocus)crumb.focus({preventScroll:true});
    const indices={},items={};
    for(const field of body.querySelectorAll('select[name^="item-"]')){
      const key=field.name.slice(5),index=Number(field.value);
      indices[key]=index;items[key]=pathGet(c,key)?.[index];
    }
    const state={tab,path:path??view,indices,items};
    if(current&&(current.tab!==tab||current.path!==state.path||Object.keys(items).some(k=>items[k]!==current.items[k]))){
      backStack.push(current);forwardStack.length=0;
    }
    current=state;
    goBack.disabled=!backStack.some(x=>!tabs[x.tab].disabled);goForward.disabled=!forwardStack.some(x=>!tabs[x.tab].disabled);
    const active=paths.querySelector('[aria-current]')??tabs[tab];
    const frame=top.getBoundingClientRect(),rect=active.getBoundingClientRect();
    if(rect.top<frame.top||rect.bottom>frame.bottom)top.scrollTop+=rect.top-frame.top-frame.height/3;
    exp.hidden=!currentExport||!!worker;body.scrollTop=0;host.scrollTop=0;
  }
  function preparedDesign(draft){
    fresh();checkEngineering(p,c,{draft});
    const project=ctx.snapshot();project.workspace.engineering=structuredClone(c);
    return project;
  }
  async function apply(channel){
    const project=preparedDesign(!channel);
    let focus='sat:'+c.spacecraft;
    if(channel==='achieved'){
      const data=result.samples.map(r=>[r.time,r.xKm,r.yKm,r.zKm,r.vxKms,r.vyKms,r.vzKms]);
      data.push(result.finalState);
      const record=createVehicle({kind:'ephemeris',name:(result.inputs.context.record[1].slice(0,48)+' · Achieved'),color:'#ffa766',
        source:JSON.stringify(data),model:result.inputs.context.record[16]?.model??'auto'});
      project.records.push(record);project.selectedId=record[0];
      await ctx.change(project,'sat:'+record[0],'Inserted achieved mission trajectory');
      draft.clear();w.close();return;
    }
    if(channel){
      const rows=result.samples.filter(r=>r[channel]!=null&&Number.isFinite(Number(r[channel])));
      if(!rows.length)throw Error('Select a channel with valid samples.');
      const lab=project.lab=structuredClone(g.lab),id='eng-'+newId().slice(0,12);
      const unit=channelUnits(c,channel);
      const step=c.operations.timing.stepS*c.operations.timing.keepEvery;
      publishChannel(lab,makeNode(id,'measurements',{name:textKey(channel)+' · mission',params:{interpolation:'hold',gapSeconds:step,
        outside:'missing',unit,source:'Frozen mission · '+engineeringOrigin(result.inputs)+' · '+result.review.manifest.inputSha256.slice(0,16),frame:'Engineering',
        csv:result.samples.map(r=>new Date(r.time).toISOString()+','+(r[channel]!=null&&Number.isFinite(Number(r[channel]))?Number(r[channel]):'NA')).join('\n')}}),missionRun(result),channel);
      focus='eng-'+newId().slice(0,12);
      lab.reports.push({id:focus,name:'Flight · '+textKey(channel),channels:[id],stepSeconds:Math.max(.1,Math.min(86400,step)),
        selection:{start:result.samples[0].time,end:result.inputs.context.epoch+Math.round(result.metrics.durationS*1000)}});
    }
    await ctx.change(project,focus,channel?'Published mission telemetry':'Applied mission engineering definition');
    draft.clear();w.close();if(channel)await ctx.run({id:focus});
  }
  standby=newEngine();
  busy(false);show(tab);note('Browser simulation · configure a subsystem or run the shared mission.');
}
