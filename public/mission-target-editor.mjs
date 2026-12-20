import {budgetWorker} from './compute-settings.mjs';
import {studyRun} from './run-manifest.mjs';
import {correctMission,goalFields,goalValue,normalizeTargeting,targetControls,rendezvousProfile,correctionSize} from './mission-targeting.mjs';
import {missionSummary} from './trajectory.mjs';
import {angle,compose} from './component-math.mjs';
import {satelliteRecord,busSolution} from './astro.mjs';

// Run on the preview worker. Use the same orbit for the table and for
// attitude evaluation so even a large repeat program is propagated once.
export function previewMountedSequence(record,library,progress=()=>{}){
  const orbit=satelliteRecord(record,library,f=>progress(.75*f));
  const {mission}=orbit,rows=mission.segments;
  let missing;
  for(const row of rows){
    if(!row.thrustAxis)continue;
    if(!missing)try{
      const active=mission.burning(row.start),solution=busSolution(orbit,row.start,library,active?.state);
      for(const key of ['commanded','realized','estimated']){
        const axes=solution?.[key]?.axes;
        if(axes&&active)row[key+'IgnitionErrorDeg']=angle(compose(axes,row.thrustAxis),active.direction);
      }
      if(solution?.reason)row.ignitionNote=solution.reason;
    }catch(e){missing=e.message;}
    if(missing)row.ignitionNote=missing;
    if(row.index%Math.ceil(rows.length/200)===0)progress(.75+.25*row.index/rows.length);
  }
  return rows;
}

function el(host,tag,text,cls){
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  host.append(node);return node;
}
function button(host,title,click){
  const b=el(host,'button',title);b.type='button';b.onclick=click;return b;
}
function number(host,title,value,save){
  const c=el(el(host,'label',title),'input');c.type='number';c.step='any';c.value=value;
  c.oninput=()=>save(c.valueAsNumber);return c;
}
function choice(host,title,options,selected,save){
  const control=el(el(host,'label',title),'select');
  for(const [key,name] of options)control.add(new Option(name,key));
  control.value=String(selected??'');control.onchange=()=>save(control.value);
  return control;
}
const fmt=v=>Number.isFinite(v)?String(+v.toPrecision(9)):'—';
const unitTitle=key=>goalFields[key][0]+' · '+goalFields[key][1];
function exportJSON(value,name){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  link.download=name+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
export function createTargetEditor(host,{build,apply,previous,project}){
  let fields,rows,seed,worker,watch,buildingSeed,settings=structuredClone(previous);
  const bar=el(host,'div',null,'sequence-actions');
  const open=button(bar,settings?'Edit goals…':'Set goals…',prepare);
  const clear=button(bar,'Remove goals',()=>{settings=null;panel.hidden=true;cancel();refresh();status.textContent='';results.replaceChildren();});
  const panel=el(host,'div',null,'target-panel');panel.hidden=true;
  const status=el(host,'div',null,'target-summary');status.setAttribute('role','status');
  const results=el(host,'div',null,'target-results');
  function refresh(){
    open.textContent=settings?'Edit goals…':'Set goals…';clear.hidden=!settings;
  }
  function cancel(){worker?.terminate();worker=null;watch?.disconnect();watch=null;}
  function stale(){
    cancel();results.replaceChildren();status.textContent='';
    for(const b of panel.querySelectorAll('[data-solve]'))b.disabled=false;
  }
  function error(message){status.textContent=message;status.dataset.error='true';}
  function buildSeed(){
    buildingSeed=true;
    try{return build();}finally{buildingSeed=false;}
  }
  function control(key){
    const {min,max,step}=fields.find(f=>f.key===key);
    return {key,min,max,step};
  }
  function goal(key,uid){
    const g={key,uid,tolerance:goalFields[key][2]};
    try{g.target=+goalValue(seed,rows,g).toPrecision(10);}catch{g.target=0;}
    return g;
  }
  function prepare(){
    stale();
    try{
      seed=buildSeed();rows=missionSummary(seed);
      fields=targetControls(seed);
      if(!fields.length)throw Error('Choose an editable orbit or maneuver before setting controls.');
      const defaults=[...new Set([fields[0].key,'inclination','raan'])].filter(k=>fields.some(f=>f.key===k));
      settings??={controls:defaults.map(control),goals:['altitudeKm','inclination','ltan'].map(k=>goal(k)),iterations:12};
      refresh();panel.hidden=false;render();
    }catch(err){error(err.message);}
  }
  function render(){
    stale();panel.replaceChildren();
    el(panel,'h4','Differential correction');
    const min=seed[16].propagator==='advanced'?150:120;
    el(panel,'p','Bound Earth orbits · minimum osculating perigee '+min+' km · maximum apogee radius 150,000 km. Segment goals use the last execution. Initial values refer to this design.','mission-help');
    const links=el(panel,'div',null,'target-links');
    const label=el(links,'label','Profile name'),name=el(label,'input');
    name.type='text';name.placeholder='Untitled';name.value=settings.name??'';name.oninput=()=>settings.name=name.value;
    const sources=project.records.filter(r=>r[0]!==seed[0]);
    const references=[['','None'],...sources.map(r=>[r[0],r[1]])];
    if(settings.referenceId&&!sources.some(r=>r[0]===settings.referenceId))references.push([settings.referenceId,'Missing reference · select another']);
    choice(links,'Reference spacecraft',references,settings.referenceId,id=>{settings.referenceId=id;render();});
    const tools=el(panel,'div',null,'sequence-actions');
    button(tools,'Rendezvous profile',()=>{
      try{
        seed=buildSeed();fields=targetControls(seed);rows=missionSummary(seed);
        settings=rendezvousProfile(seed,settings.referenceId);render();
      }catch(e){error(e.message);}
    }).disabled=!sources.some(r=>r[0]===settings.referenceId);
    button(tools,'Export profile',()=>{
      try{exportJSON(normalizeTargeting(settings),'mission-profile');}catch(e){error(e.message);}
    });
    const picker=el(tools,'input');picker.type='file';picker.accept='.json';picker.hidden=true;
    button(tools,'Import profile…',()=>picker.click());
    picker.onchange=async()=>{
      const file=picker.files[0];
      if(file)try{
        const data=JSON.parse(await file.text());
        settings=normalizeTargeting(data.profile??data);render();
      }catch(e){error(e.message);}finally{picker.value='';}
    };
    el(panel,'p','Rendezvous replaces these settings with six relative TEME goals and varies the first and final impulses. Add an impulse, a coast and a final impulse first. Choose the reference from this scenario.','mission-help');
    const segments=seed[16].sequence.segments;
    const options=[['','End of sequence'],...segments.map((s,i)=>[String(s.uid),(i+1)+' · '+s.name])];
    const boundaryOptions=uid=>uid&&!segments.some(s=>s.uid===uid)?[...options,[String(uid),'Missing segment']]:options;
    const controls=el(panel,'div',null,'sequence-actions');
    el(controls,'strong','Controls');
    button(controls,'+ Control',()=>{
      const next=fields.find(f=>!settings.controls.some(c=>c.key===f.key));
      if(next){settings.controls.push(control(next.key));render();}
    }).disabled=settings.controls.length>=fields.length;
    for(const [index,c] of settings.controls.entries()){
      const box=el(panel,'div',null,'target-control');
      const opts=fields.map(f=>[f.key,f.title+' · '+f.unit+'　('+fmt(f.value)+')']);
      if(!fields.some(f=>f.key===c.key))opts.unshift([c.key,'Unavailable · '+c.key]);
      const header=el(box,'div',null,'sequence-actions');
      choice(header,'Control '+(index+1),opts,c.key,key=>{settings.controls[index]=control(key);render();});
      const remove=button(header,'×',()=>{settings.controls.splice(index,1);render();});
      remove.setAttribute('aria-label','Remove control '+(index+1));remove.disabled=settings.controls.length===1;
      const values=el(box,'div',null,'sequence-fields');
      for(const [key,title] of [['min','Minimum'],['max','Maximum'],['step','Perturbation']])number(values,title,c[key],v=>c[key]=v);
    }
    const goals=el(panel,'div',null,'sequence-actions');
    el(goals,'strong','Goals');
    button(goals,'+ Goal',()=>{settings.goals.push(goal('altitudeKm'));render();});
    for(const [index,g] of settings.goals.entries()){
      const box=el(panel,'div',null,'target-goal');
      const header=el(box,'div',null,'sequence-actions');
      choice(header,'Goal '+(index+1),Object.keys(goalFields).map(k=>[k,unitTitle(k)]),g.key,key=>{
        settings.goals[index]=goal(key,g.uid);render();
      });
      const remove=button(header,'×',()=>{settings.goals.splice(index,1);render();});
      remove.setAttribute('aria-label','Remove goal '+(index+1));remove.disabled=settings.goals.length===1;
      const values=el(box,'div',null,'sequence-fields');
      choice(values,'Evaluate after',boundaryOptions(g.uid),g.uid,uid=>{g.uid=uid?Number(uid):undefined;});
      number(values,'Target',g.target,v=>g.target=v);
      number(values,'Tolerance',g.tolerance,v=>g.tolerance=v);
    }
    const paths=el(panel,'div',null,'sequence-actions');
    el(paths,'strong','Path constraints');
    button(paths,'+ Constraint',()=>{
      (settings.paths??=[]).push({key:'altitudeKm',relation:'min',limit:min,tolerance:.001,stepSeconds:60});render();
    });
    for(const [i,path] of (settings.paths??[]).entries()){
      const box=el(panel,'div',null,'target-path');
      const h=el(box,'div',null,'sequence-actions');
      const metrics=Object.keys(goalFields).filter(k=>!goalFields[k][3]).map(k=>[k,unitTitle(k)]);
      choice(h,'Measurement '+(i+1),metrics,path.key,k=>{path.key=k;path.tolerance=goalFields[k][2];render();});
      choice(h,'Evaluate over',[['','Entire sequence'],...boundaryOptions(path.uid).slice(1)],path.uid,id=>path.uid=id?Number(id):undefined);
      const remove=button(h,'×',()=>{settings.paths.splice(i,1);render();});
      remove.setAttribute('aria-label','Remove constraint '+(i+1));
      const v=el(box,'div',null,'sequence-fields');
      choice(v,'Bound',[['min','Minimum'],['max','Maximum']],path.relation,r=>path.relation=r);
      number(v,'Limit',path.limit,x=>path.limit=x);
      number(v,'Allowed excess',path.tolerance,x=>path.tolerance=x);
      number(v,'Sample step · s',path.stepSeconds,x=>path.stepSeconds=x);
    }
    if(settings.paths?.length)el(panel,'p','Constraints sample each segment endpoint and the selected time spacing, including every repeat. Short violations can fall between samples. Check convergence at a finer step.','mission-help');
    const join=el(panel,'div',null,'sequence-actions');
    el(join,'strong','Multiple shooting');
    const seams=settings.shooting?.uids??[];
    const available=segments.slice(0,-1);
    button(join,'+ Boundary',()=>{
      const uid=available.find(s=>!seams.includes(s.uid)).uid;
      (settings.shooting??={uids:[],positionKm:.0001,velocityKmS:1e-7}).uids.push(uid);render();
    }).disabled=available.every(s=>seams.includes(s.uid));
    if(seams.length){
      for(const [i,id] of seams.entries()){
        const h=el(panel,'div',null,'sequence-actions');
        choice(h,'Restart after '+(i+1),boundaryOptions(id).slice(1).filter(([k])=>available.some(s=>s.uid===+k)||id===+k),id,k=>seams[i]=Number(k));
        button(h,'Remove boundary',()=>{seams.splice(i,1);if(!seams.length)delete settings.shooting;render();});
      }
      const v=el(panel,'div',null,'sequence-fields');
      number(v,'Join position · km',settings.shooting.positionKm,x=>settings.shooting.positionKm=x);
      number(v,'Join velocity · km/s',settings.shooting.velocityKmS,x=>settings.shooting.velocityKmS=x);
      el(panel,'p','Each interior boundary adds six independent state variables and six continuity equations. Tolerances apply per component. The final trajectory is replayed continuously.','mission-help');
    }
    el(panel,'p','Radial altitude uses a 6,378.137 km Earth radius. Node solar time uses the geometric Sun and instantaneous orbital plane in TEME. Enter hours from 0 to under 24.','mission-help');
    const size=correctionSize(settings);
    el(panel,'p',size.variables+' variables · '+size.residuals+' residuals · up to '+size.evaluationsPerIteration+' trials per iteration · '+Math.ceil(size.matrixBytes/1024).toLocaleString()+' KiB of matrix values plus trajectory and worker memory.','mission-help');
    const actions=el(panel,'div',null,'sequence-actions');
    number(actions,'Iteration limit',settings.iterations,v=>settings.iterations=v);
    const solve=button(actions,'Solve goals',()=>run(solve));
    solve.dataset.solve='';solve.className='mission-primary';
    button(actions,'Stop',()=>{if(worker){stale();status.textContent='Stopped. Design unchanged.';}});
    button(actions,'Hide',()=>panel.hidden=true);
  }
  panel.oninput=event=>{event.stopPropagation();stale();};
  function run(solve){
    stale();
    try{
      const record=build(),profile=normalizeTargeting(settings);
      const reference=project.records.find(r=>r[0]===profile.referenceId);
      if(profile.referenceId&&!reference)throw Error('Choose a reference spacecraft in this scenario.');
      const run={...studyRun(project,'sequence','@mission:correction',{record,profile,reference},
        ['sat:'+record[0],reference&&'sat:'+reference[0]],{frame:'TEME',epoch:record[2],referenceEpoch:reference?.[2]}),state:'frozen'};
      status.dataset.error='false';status.textContent='Solving on this device…';
      worker=budgetWorker(new URL('./mission-target-editor.mjs',import.meta.url),'Mission targeting');
      solve.disabled=true;
      watch=new MutationObserver(()=>{if(!host.isConnected)cancel();});
      watch.observe(document.body,{childList:true,subtree:true});
      worker.onmessage=({data})=>{
        if(data.progress){
          status.textContent='Iteration '+data.progress.iteration+' · '+data.progress.evaluations+' evaluations · scaled error '+fmt(data.progress.norm);
          return;
        }
        cancel();solve.disabled=false;
        if(data.error)return error(data.error);
        const answer=data.result;
        status.textContent=answer.reason+' '+(answer.history.length-1)+' iterations · '+answer.evaluations+' evaluations.';
        status.dataset.error=String(!answer.success);
        if(answer.reference)el(results,'p','Continuous replay relative to '+answer.reference.name+' · TEME axes at each boundary.','mission-help');
        for(const [i,g] of profile.goals.entries()){
          const line=el(results,'p',unitTitle(g.key)+'　'+fmt(answer.measured[i])+' / '+fmt(g.target)+'　Residual '+fmt(answer.residuals[i])+'　±'+fmt(g.tolerance));
          line.dataset.met=String(Math.abs(answer.scaled[i])<=1);
        }
        for(const p of answer.paths){
          const line=el(results,'p',unitTitle(p.key)+' · '+p.relation+' '+fmt(p.limit)+' · worst '+fmt(p.value)+' · excess '+fmt(p.violation)+' over '+p.samples+' samples at '+new Date(p.time).toISOString());
          line.dataset.met=String(p.pass);
        }
        for(const n of answer.continuity){
          const i=record[16].sequence.segments.findIndex(s=>s.uid===n.uid);
          el(results,'p','Join after '+(i+1)+' · '+record[16].sequence.segments[i].name+' · '+fmt(1000*n.positionKm)+' m · '+fmt(1000*n.velocityKmS)+' m/s').dataset.met=String(n.pass);
        }
        const m=answer.mass;
        el(results,'p','Mass '+fmt(m.initialKg)+' → '+fmt(m.finalKg)+' kg · used '+fmt(m.consumedKg)+' kg · remaining '+fmt(m.remainingKg)+' kg · Δv '+fmt(m.deltaVMps)+' m/s · mass closure '+fmt(m.balanceErrorKg)+' kg');
        const detail=el(results,'details');
        el(detail,'summary',answer.diagnostics.length?'Controls and scaling · rank '+answer.rank+' / '+answer.diagnostics.length:'Controls · no correction required');
        for(const [i,c] of profile.controls.entries())el(detail,'p',c.key+'　'+fmt(answer.history[0].x[i])+' → '+fmt(answer.x[i]),'mission-help');
        if(answer.diagnostics.length)el(detail,'p','Last linearization · predicted change in tolerance units per perturbation. Low or dependent responses can indicate redundant controls.','mission-help');
        for(const d of answer.diagnostics)el(detail,'p',d.key+' · '+fmt(d.response)+(d.independent?'':' · insensitive or dependent'));
        if(answer.bounds.length)el(detail,'p',answer.bounds.join(' · '));
        const actions=el(results,'div',null,'sequence-actions');
        button(actions,'Apply solution',()=>{
          const next=answer.record;
          next[16].sequence.targeting=profile;
          apply(next);status.textContent='Solution applied to the design. Save the spacecraft to keep it.';
        }).disabled=!answer.success;
        button(actions,'Export correction',()=>{
          const {record,...trace}=answer;
          exportJSON({profile,...trace,run},'mission-correction-'+run.revision);
        }).title='Include the initial spacecraft, reference orbit and correction settings.';
      };
      worker.onerror=()=>{cancel();solve.disabled=false;error('Could not start the mission solver.');};
      worker.postMessage({record,profile,reference});
    }catch(err){cancel();solve.disabled=false;error(err.message);}
  }
  refresh();
  return {read:()=>!buildingSeed&&settings?normalizeTargeting(settings):undefined,stale,reset(profile){
    stale();settings=structuredClone(profile);panel.hidden=true;refresh();
  }};
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope&&self.location.pathname.endsWith('/mission-target-editor.mjs')){
  self.onmessage=async({data:{record,profile,reference,sequencePreview}})=>{
    try{
      if(sequencePreview){
        const report=progress=>self.postMessage({progress});
        const segments=record[16].sequence.segments.some(s=>s.thrustAxis)?
          previewMountedSequence(record,await import('/assets/satellite.mjs'),report):missionSummary(record,report);
        self.postMessage({segments});
        return;
      }
      const library=await import('/assets/satellite.mjs');
      const result=await correctMission(record,profile,library,progress=>self.postMessage({progress}),{records:reference?[reference]:[]});
      self.postMessage({result});
    }catch(error){self.postMessage({error:error.message});}
  };
}
