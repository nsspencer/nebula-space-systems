import {inspectProject,portableInput,portableWorkerMiB,portableBudget} from './portable-project.mjs';
import {budgetWorker,getCompute} from './compute-settings.mjs';
import {deviceBudget} from './compute-queue.mjs';

const amount=n=>n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(2)+' MiB';
export async function portableDialog(ctx,{file,full=false,resultsOnly=false}={}){
  const {el,btn}=ctx;
  const limits=portableBudget(deviceBudget(getCompute()).memoryMiB);
  const box=el(document.body,'dialog');
  box.id='st-portable-dialog';
  box.setAttribute('aria-labelledby','ofp-heading');
  el(box,'h2',file?'Open portable project':resultsOnly?'Share selected results':'Portable project').id='ofp-heading';
  const summary=el(box,'section'),scope=el(box,'p'),detail=el(box,'p');
  const options=el(box,'label'),include=el(options,'input');
  include.type='checkbox';options.hidden=true;
  el(options,'span',file?' Restore the included study checkpoint':' Include the current study checkpoint');
  const warning=el(box,'p');
  const picks=[],choices=resultsOnly?el(box,'fieldset'):null;
  const status=el(box,'p');status.setAttribute('role','status');
  const actions=el(box,'footer');
  const close=btn(actions,'Cancel',()=>box.close());
  const go=btn(actions,'Prepare',act,'primary');
  let job,source,worker,prepared,incoming,indexSha256,verifiedCopy,committing=false;
  box.oncancel=e=>{if(committing)e.preventDefault();};
  box.onclose=()=>{worker?.terminate();box.remove();};
  box.showModal();
  go.disabled=true;
  function describe(m,size){
    summary.replaceChildren();
    el(summary,'strong',m.name);
    el(summary,'div',m.spacecraft+' spacecraft · '+m.locations+(m.locations===1?' location':' locations')+' · '+(m.checkpoint?'With checkpoint':'No checkpoint'));
    el(summary,'div',amount(size)+' file · '+amount(m.expandedBytes)+' expanded · '+m.chunks.length+' unique chunks');
    scope.textContent=m.scope==='full'?'Full scenario · anyone with this file can read private locations, observations, scripts, input snapshots, analysis history and views.':
      m.scope==='results'?(file?'Index declares results only. Verify before opening.':'Selected outputs only. The recipient gets a blank scenario with named datasets.'):
      file?'Index declares orbit only · names, orbit inputs and force settings are visible. File contents still need verification.':
      'Orbit only · names, orbit inputs and force settings remain visible. Locations, sampled paths, analysis definitions and views are omitted.';
    detail.textContent=m.scope==='results'?'No source, inputs or run history. Open Custom Analysis to inspect the datasets.':
      'The file carries embedded scenario data. Live feeds, map tiles, external reference sets, local drafts and browser caches stay separate.'+
      (m.scope==='full'?' Opening a copy does not execute scripts or grant access. Reruns require a compatible environment.':'');
  }
  function chooseResults(){
    const {runs,files}=source.science;
    el(choices,'legend','Choose saved outputs');
    warning.textContent='Includes all valid values, field IDs, units, frames, timestamps and quality flags in each selected output. These can reveal private information. Excluded and missing values are blank. Scripts, inputs, run labels and the rest of the scenario stay private.';
    const selected=()=>{
      let count=0;
      for(const p of picks)p.name.textContent=p.box.checked?'Result '+(++count)+' · ':'';
      go.disabled=!count;
      status.textContent=count?count+' selected · The numbered names shown here will appear in the copy.':'Choose at least one output.';
    };
    for(const run of runs.slice().reverse())for(const output of run.outputs){
      const file=files[output.digest],row=el(choices,'label'),pick=el(row,'input');
      pick.type='checkbox';pick.onchange=selected;
      const label=el(row,'span'),name=el(label,'strong');
      el(label,'strong',run.definition.name+' · '+output.id);
      el(label,'small',new Date(run.created).toLocaleString()+' · '+run.id+' · '+file.total+' rows');
      el(label,'small',file.table.columns.map(c=>c.id+(c.unit?' ('+c.unit+')':'')).join(' · '));
      picks.push({box:pick,name,item:{run:run.id,output:output.id}});
    }
    go.textContent='Calculate size';selected();
  }
  function fail(err){
    worker?.terminate();worker=null;
    status.textContent=err.message||'Could not read this project.';
    status.className='error';
    close.disabled=false;close.textContent='Close';
    go.disabled=true;
  }
  async function openCopy(project,jobs,checkpoint){
    if(!box.open)return;
    committing=true;close.disabled=true;go.disabled=true;
    status.className='';status.textContent='Opening verified copy…';
    try{
      await ctx.openProject(project,true);
      if(jobs){
        try{await jobs.restoreCheckpoint(project,checkpoint);}
        catch(err){ctx.say('Project opened. Checkpoint was not restored · '+err.message);}
      }
      box.close();
    }catch(err){committing=false;fail(err);}
  }
  function act(){
    if(verifiedCopy)return openCopy(verifiedCopy);
    if(prepared){
      const link=document.createElement('a');
      const url=URL.createObjectURL(prepared.blob);
      link.download=(prepared.manifest.name.replace(/[^a-z0-9_-]+/gi,'-')||'Scenario')+'-'+prepared.manifest.scope+'.ofp';
      link.href=url;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
      box.close();return;
    }
    go.disabled=true;include.disabled=true;
    status.textContent=file?'Checking every chunk…':'Preparing a snapshot…';
    try{
      if(choices)choices.disabled=true;
      const results=choices?picks.filter(p=>p.box.checked).map(p=>p.item):undefined;
      const input=file?undefined:portableInput(source,{includePrivate:full,results});
      worker=budgetWorker(new URL('./portable-project.mjs',import.meta.url),'Portable project',{
        workerMiB:portableWorkerMiB(input,incoming?.expandedBytes,limits)});
      worker.onerror=fail;
      worker.onmessage=async({data})=>{
        if(!box.open)return;
        if(data.progress){
          status.textContent=(file?'Checking ':'Packing ')+data.progress.section+' · '+amount(data.progress.bytes);return;
        }
        worker.terminate();worker=null;
        if(data.error){fail(Error(data.error));return;}
        try{
          if(file){
            const {project,checkpoint}=data.result;
            let jobs;
            if(include.checked){
              try{
                jobs=await import('./studio-jobs.mjs');
                await jobs.validateCheckpoint(project,checkpoint);
              }catch(err){
                // The worker already verified all bytes and the scenario.
                // Only the optional study failed. Wait for explicit consent.
                if(!box.open)return;
                verifiedCopy=project;include.checked=false;options.hidden=true;
                status.textContent='The scenario passed verification. '+err.message+' You can open a copy without restoring the study.';
                status.className='error';
                go.textContent='Open without checkpoint';go.disabled=false;
                return;
              }
            }
            await openCopy(project,jobs,checkpoint);
          }else{
            prepared=data.result;
            describe(prepared.manifest,prepared.blob.size);
            status.textContent='Ready · SHA-256 checksums included. This file is unencrypted.';
            go.textContent='Download .ofp';go.disabled=false;
          }
        }catch(err){committing=false;fail(err);}
      };
      worker.postMessage(file?{file,limits,expectedBytes:incoming.expandedBytes,expectedIndexSha256:indexSha256}:{source:input,limits,full,results,checkpoint:include.checked?job:undefined});
    }catch(err){fail(err);}
  }
  try{
    if(file){
      status.textContent='Verifying index and locating chunks…';
      ({manifest:incoming,indexSha256}=await inspectProject(file,limits));
      if(!box.open)return;
      describe(incoming,file.size);
      options.hidden=!incoming.checkpoint;
      status.textContent='Index and file length verified. Check all data before opening a new copy. Save to keep it in this browser.';
      go.textContent='Verify & open copy';go.disabled=false;
    }else{
      source=ctx.snapshot();
      if(resultsOnly)return chooseResults();
      if(full){
        try{job=await (await import('./studio-jobs.mjs')).checkpoint(source);}
        catch{warning.textContent='Local checkpoint storage unavailable. Only the scenario will be packaged.';}
      }
      if(!box.open)return;
      if(job?.signature&&!job.stale){
        options.hidden=false;go.disabled=false;
        status.textContent='Study checkpoint available · '+job.rows.length+' cases. Include only if you intend to share those results.';
        go.textContent='Calculate size';
      }else act();
    }
  }catch(err){fail(err);}
}
