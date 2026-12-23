import {webOrigin} from './automation-client.mjs';
import {connector} from './agent-connect.mjs';
import {policy} from './agent-policy.mjs';
import {bindLive} from './agent-live.mjs';
import {createAutomationSession} from './automation-session.mjs';
import {newId} from './scenarios.mjs';
import {listBranches,readBranch,deleteBranch,recoveryWriter,sessionBranch,recoveryInputs} from './automation-recovery.mjs';
import {optionText,reviewPane} from './automation-review-ui.mjs';

export function createPairPanel({scenario,openProject,openReport,host}){
  const dialog=document.createElement('dialog');
  dialog.id='of-pair';
  dialog.setAttribute('aria-labelledby','of-pair-title');
  dialog.innerHTML=`
    <header><div><small>NEBULA SPACE SYSTEMS &nbsp; / &nbsp; STUDIO</small><h2 id="of-pair-title">Connect AI</h2></div>
      <button type="button" aria-label="Close session window" data-hide>×</button></header>
    <form>
      <div data-bridge>
      <button type="button" data-vs-skip hidden>Already configured? Go to pairing ↓</button>
      <details data-vscode hidden open>
        <summary>Set up the Codex extension in VS Code</summary>
        <p data-vs-save><b>1 · Save the bridge</b> in a permanent folder on the computer running VS Code. Check the file against its SHA-256 before use.</p>
        <div data-vs-links></div>
        <p><b>2 · Paste the full file path.</b> Check the suggested VS Code executable. These paths stay in this tab.</p>
        <label>Saved bridge<input name="vsBridge" autocomplete="off" spellcheck="false"></label>
        <label>VS Code executable<input name="vsExecutable" autocomplete="off" spellcheck="false"></label>
        <p data-vs-error aria-live="polite"></p>
        <p><b>3 · Open Codex settings → config.toml</b> in VS Code. Append this block or replace the existing <code>[mcp_servers.nebula]</code> section. Save, reload the VS Code window and start a new local Codex chat.</p>
        <pre data-vs-config hidden></pre>
        <button type="button" data-vs-copy disabled>Copy configuration</button>
        <p data-vs-status aria-live="polite"></p>
        <p>Use the application executable. If your build disables the bundled runtime, enter <code>node</code> with Node.js 22.18+ installed. For a remote workspace, use the shared MCP relay.</p>
      </details>
      <details data-setup>
        <summary>Set up Codex or another MCP client</summary>
        <div data-hosted hidden>
          <p>On this computer, use Node.js 22.18 or newer. Save the bridge in a permanent folder. It needs no npm packages. Review the file before running it.</p>
          <div class="pair-links" data-bridge-files><a href="/nebula-mcp.mjs" download="nebula-mcp.mjs">Download MCP bridge ↓</a>
            <a href="/nebula-mcp.sha256" download="nebula-mcp.sha256">SHA-256</a></div>
          <p>Optional Codex skill · Verify the archive, then extract its folder into <code>~/.codex/skills/</code>.</p>
          <div class="pair-links"><a href="/nebula-mission-analysis.zip" download="nebula-mission-analysis.zip">Mission analysis skill ↓</a>
            <a href="/nebula-mission-analysis.sha256" download="nebula-mission-analysis.sha256">SHA-256</a></div>
        </div>
        <p>Run this once in your terminal, replacing the quoted filename with its full path.</p>
        <pre data-command></pre>
        <button type="button" data-copy>Copy command</button>
        <p>For other clients, choose stdio with the same Node command and arguments. Start a new agent session. Keep this tab open and allow local network access if your browser asks.</p>
      </details>
      <p>Ask your agent to call <code>orbital_pairing</code>. Check that it shows <strong data-origin></strong> and enter the port and one-time code below.</p>
      <div data-vs-pair hidden>
        <button type="button" data-vs-prompt>Copy pairing prompt</button>
        <p data-vs-feedback aria-live="polite"></p>
        <p>Keep this tab and chat open. Allow local network access if your browser asks.</p>
      </div>
      <div class="pair-connection"><label>Port<input name="port" type="number" min="1" max="65535" step="1" value="4174" required></label>
        <label>Pairing code<input name="code" type="password" autocomplete="off" placeholder="24 characters" required></label></div>
      </div>
      <div data-independent>
      <label>Workspace<select name="source"><option value="empty">New, empty scenario</option><option value="copy">Copy of open scenario</option></select></label>
      <div class="pair-actions"><button type="button" data-list>Recover local work</button>
        <button type="button" data-delete hidden>Delete selected version</button></div>
      <p data-version hidden></p>
      </div>
      <label>Branch name<input name="branch" maxlength="100" placeholder="Main"></label>
      <label><input type="checkbox" name="keep"> Checkpoint this branch in this browser</label>
      <p data-retention hidden>Stores the full mission, assumptions, recent activity and resumable work locally, including private inputs. Only enable on a trusted device. Delete saved branches from Recover local work.</p>
      <fieldset><legend>Allow this client to</legend>
        <label><input disabled checked type="checkbox"> Inspect the workspace and its inputs</label>
        <label><input name="write" type="checkbox"> Create and edit scenarios in the workspace</label>
        <label><input name="run" type="checkbox"> Run analyses and read their results</label>
        <label><input name="export" type="checkbox"> Export files, including private inputs</label>
      </fieldset>
      <p data-privacy></p>
      <button class="accept" type="submit">Connect locally</button>
    </form>
    <section hidden>
      <strong data-title></strong><p data-scope></p>
      <p data-connection-state></p>
      <label data-follow-row><input type="checkbox" data-follow> Follow agent in Studio</label>
      <button data-chat hidden>Show mission chat</button>
      <div class="pair-actions"><button class="accept" data-open>Open copy in Studio</button><button data-hold>Pause requests</button><button data-revoke>Disconnect</button></div>
      <p data-session-note></p>
      <fieldset><legend data-branch>Agent branch</legend>
        <p data-objective></p>
        <div data-update-context hidden>
          <label>Objective<textarea rows="2" data-goal></textarea></label>
          <label>Assumptions, one per line<textarea rows="3" data-assumptions></textarea></label>
          <button data-apply-goal>Share with agent</button>
        </div>
        <button data-edit-goal>Edit objective</button>
        <button data-undo>Undo</button><button data-redo>Redo</button>
        <div data-jobs></div>
      </fieldset>
      <fieldset data-recovery hidden><legend>Local recovery</legend>
        <p data-saved></p>
        <label>Version name<input data-version-name placeholder="Before trade study" maxlength="100"></label>
        <button data-checkpoint>Save version</button>
      </fieldset>
      <fieldset data-review-panel><legend>Review changes</legend>
        <div class="pair-actions"><button data-review-copy>Review into new copy</button>
          <button data-review-send hidden>Share Studio edits…</button></div>
        <div data-merge hidden>
          <label>Local branches and versions<select data-peer></select></label>
          <div class="pair-actions"><button data-merge-compare>Compare branches</button><button data-refresh-peers>Refresh list</button></div>
        </div>
        <div data-review-diff></div>
      </fieldset>
      <fieldset data-tables hidden>
        <legend>Completed results</legend>
        <label>Source mission and table<select data-source></select></label>
        <p data-report-note></p>
        <button data-design>Open in Report Designer</button>
      </fieldset>
      <fieldset data-files hidden>
        <legend>Rendered views and exports</legend>
        <label>Completed file<select data-file></select></label>
        <div class="pair-actions"><button data-preview-file>Preview image</button><button data-download-file>Download verified file</button></div>
        <p data-file-status></p>
        <img data-preview hidden alt="Current agent render">
        <video data-movie hidden controls playsinline preload="metadata" aria-label="Current agent animation"></video>
      </fieldset>
      <div data-packaging hidden>
        <button data-options>Save mission package…</button>
        <fieldset data-package hidden><legend>Portable project</legend>
          <label><input type="checkbox" data-private> Include the full mission, locations and private inputs</label>
          <label><input type="checkbox" data-study disabled> Include the current parameter study checkpoint</label>
          <p>Save an OFP1 file for Studio. The default orbit-only export removes private fields. Pairing credentials and session history stay out.</p>
          <button data-package-download>Download package</button>
          <p data-package-status></p>
        </fieldset>
      </div>
      <h3>Activity</h3><ol></ol>
    </section>
    <p role="status"></p>`;
  const badge=document.createElement('button');
  badge.id='of-connected';badge.type='button';badge.textContent='● AI connected';badge.hidden=true;
  document.body.append(dialog,badge);
  const q=s=>dialog.querySelector(s);
  const form=q('form'),fields=form.elements,events=q('ol'),status=q('[role=status]'),active=q('section');
  const hosted=location.origin===webOrigin;
  q('[data-hosted]').hidden=!hosted;
  q('[data-origin]').textContent=location.origin;
  const command='codex mcp add nebula -- node "'+(hosted?'nebula-mcp.mjs':'bridge.mjs')+'" --port 0'+
    (hosted?'':' --origin '+location.origin);
  q('[data-command]').textContent=command;
  q('[data-copy]').onclick=async()=>{
    try{await navigator.clipboard.writeText(command);status.textContent='Copied. Replace the filename with its full path before running.';}
    catch{status.textContent='Select and copy the command above.';}
  };
  let handle,session,controller,sourceName,review,writer,timer,context,activity=[],branches=[];
  const message=text=>{status.textContent=text};
  const report=error=>message(error.message);
  let previewURL,reading=false;
  const clearPreview=()=>{
    const image=q('[data-preview]');
    image.hidden=true;image.removeAttribute('src');
    const movie=q('[data-movie]');
    if(movie.hasAttribute('src')){movie.pause();movie.removeAttribute('src');movie.load()}
    movie.hidden=true;
    if(previewURL){URL.revokeObjectURL(previewURL);previewURL=null}
    q('[data-file-status]').textContent='';
  };
  function fileControls(){
    const format=q('[data-file]').selectedOptions[0]?.dataset.format;
    q('[data-preview-file]').hidden=!['png','apng','webm','svg'].includes(format);
    q('[data-preview-file]').textContent=format==='webm'?'Preview video':'Preview image';
    q('[data-preview-file]').disabled=q('[data-download-file]').disabled=reading;
  }
  q('[data-file]').onchange=()=>{clearPreview();fileControls()};
  q('[data-options]').onclick=()=>{q('[data-package]').hidden=!q('[data-package]').hidden};
  q('[data-private]').onchange=()=>{
    const study=q('[data-study]');
    study.disabled=!q('[data-private]').checked;
    if(study.disabled)study.checked=false;
  };
  async function file(preview,pack=false){
    const client=session,job=q('[data-file]').value;
    if(!client||(!pack&&!job)||reading)return;
    const current=()=>client===session&&dialog.open&&(pack||q('[data-file]').value===job);
    const info=q(pack?'[data-package-status]':'[data-file-status]');
    clearPreview();reading=true;fileControls();
    q('[data-package-download]').disabled=true;
    info.textContent=pack?'Preparing package…':'Checking file integrity…';
    let descriptor;
    try{
      const reply=pack?await client.call('of_portable',{action:'pack',private:q('[data-private]').checked,checkpoint:q('[data-study]').checked}):
        await client.call('of_stream',{mode:'file',job});
      if(!reply.ok)throw Error(reply.error.message);
      descriptor=reply.data;
      const data=await client.download(descriptor);
      if(!current())return;
      if(preview){
        if(!['png','apng','webm','svg'].includes(descriptor.kind))throw Error('Choose a PNG, SVG, animated PNG or WebM render.');
        const video=descriptor.kind==='webm';
        previewURL=URL.createObjectURL(data.slice(0,data.size,video?'video/webm':descriptor.kind==='svg'?'image/svg+xml':'image/png'));
        const image=q(video?'[data-movie]':'[data-preview]');
        image.src=previewURL;image.hidden=false;
      }else{
        const link=document.createElement('a'),url=URL.createObjectURL(data);
        link.href=url;link.download=descriptor.name;link.click();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      }
      info.textContent='SHA-256 verified · '+descriptor.bytes.toLocaleString()+' bytes · '+descriptor.sha256;
    }catch(error){if(current())info.textContent=error.message}
    finally{
      if(descriptor&&session===client)await client.call('of_transfer',{action:'drop',transfer:descriptor.transfer});
      reading=false;fileControls();
      q('[data-package-download]').disabled=false;
    }
  }
  q('[data-preview-file]').onclick=()=>file(true);
  q('[data-download-file]').onclick=()=>file(false);
  q('[data-package-download]').onclick=()=>file(false,true);
  const selected=()=>branches.find(row=>row.id===fields.source.value);
  const connect=connector({form,scenario,privacy});
  form.addEventListener('input',()=>message(''));
  let live;
  async function refreshBranches(){
    const rows=await listBranches();
    if(controller)return;
    branches=rows;
    const previous=fields.source.value;
    fields.source.length=2;
    for(const row of rows)fields.source.add(new Option(optionText(row),row.id));
    fields.source.value=rows.some(r=>r.id===previous)||previous==='copy'?previous:'empty';
    privacy();
    message(rows.length?'Select a saved branch under Workspace. Reconnecting creates an independent fork.':'No saved branches on this browser.');
  }
  q('[data-list]').onclick=()=>refreshBranches().catch(report);
  q('[data-delete]').onclick=async()=>{
    const row=selected();
    if(!row||controller||!confirm('Delete this local checkpoint permanently? Other versions stay available.\n'+optionText(row)))return;
    try{await deleteBranch(row);await refreshBranches()}catch(error){report(error)}
  };
  q('[data-checkpoint]').onclick=async()=>{
    const current=writer,button=q('[data-checkpoint]');
    const label=q('[data-version-name]').value.trim();
    if(!label)return message('Name this version before saving.');
    button.disabled=true;
    try{
      const row=await current.pin(label);
      if(current!==writer)return;
      q('[data-version-name]').value='';
      message('Saved '+optionText(row));
      review?.refresh();
    }catch(error){if(current===writer)report(error)}
    finally{button.disabled=false}
  };
  const renderContext=()=>{
    q('[data-objective]').textContent=[context.objective||'No objective set.',...context.assumptions.map(x=>'• '+x)].join('\n');
  };
  for(const direction of ['undo','redo']){
    q('[data-'+direction+']').onclick=async()=>{
      const client=session;
      const answer=await client.call('of_history',{revision:client.inspectLocal(false).revision,direction});
      if(session!==client)return;
      message(answer.ok?'Updated the agent branch. Revision '+answer.revision.slice(0,8)+'.':answer.error.message);
    };
  }
  let beforeEdit;
  q('[data-edit-goal]').onclick=()=>{
    const edit=q('[data-update-context]');
    edit.hidden=!edit.hidden;
    if(!edit.hidden){
      beforeEdit=JSON.stringify(context);
      q('[data-goal]').value=context.objective;
      q('[data-assumptions]').value=context.assumptions.join('\n');
    }
    q('[data-edit-goal]').textContent=edit.hidden?'Edit objective':'Discard draft';
  };
  q('[data-apply-goal]').onclick=async()=>{
    const client=session;
    if(beforeEdit!==JSON.stringify(context))return message('The agent changed the objective. Reopen the editor to see its update.');
    const answer=await client.call('of_session',{revision:client.inspectLocal(false).revision,objective:q('[data-goal]').value,
      assumptions:q('[data-assumptions]').value.split(/\n/).map(x=>x.trim()).filter(Boolean)});
    if(client!==session)return;
    if(!answer.ok)return message(answer.error.message);
    q('[data-edit-goal]').click();
    message('Objective and assumptions updated. The agent can read them in of_status.');
  };
  function activityLine(item){
    const li=document.createElement('li');
    li.textContent=item.text;li.classList.toggle('error',!item.ok);
    events.prepend(li);
    if(events.childElementCount>60)events.lastChild.remove();
  }
  function track(entry){
    if(!session)return;
    const changed=entry.revision&&entry.revision!==sourceName;
    const name=entry.name??'Workflow';
    const line={text:(entry.utc??new Date().toISOString()).slice(11,19)+' UTC  '+name+'  '+(entry.code??entry.state??'OK'),ok:entry.ok!==false};
    if(policy.auditLimit){
      activity.push(line);
      if(activity.length>Math.min(policy.auditLimit,60))activity.shift();
      activityLine(line);
      if(events.childElementCount>policy.auditLimit)events.lastChild.remove();
    }
    if(name==='of_session')renderContext();
    if(changed||name.endsWith('.complete')||name==='of_job'&&!entry.job)refreshTables();
    if(changed){
      const current=session.inspectLocal(false).revision;
      if(current!==sourceName){
        sourceName=current;
        q('[data-title]').textContent=session.inspectLocal(false).name+' · '+sourceName.slice(0,8);
        writer?.mark();
      }
    }
    if(name==='of_session'||(entry.workflow&&!['running','pausing'].includes(entry.workflow.state))||
      name.endsWith('.paused')||name.endsWith('.complete'))writer?.mark();
    if(!timer)timer=setTimeout(jobs,100);
  }
  let lastSave=0;
  function jobs(){
    clearTimeout(timer);timer=null;
    if(!session||!handle)return;
    const {jobs:tasks,workflowStatus,paused}=session.inspectLocal(false);
    const list=q('[data-jobs]');
    const activeJobs=tasks.filter(j=>j.state==='running');
    const flows=workflowStatus.filter(j=>['running','pausing','paused'].includes(j.state));
    const running=flows.filter(j=>j.state!=='paused').length;
    const count=activeJobs.length+running;
    badge.textContent=(paused?'Ⅱ AI requests paused':handle.count?'● Site tools ready':'● AI connected')+(count?' · '+count+' running':'');
    q('[data-hold]').textContent=paused?'Resume requests':'Pause requests';
    const client=session;
    const parts=[];
    for(const job of [...flows,...activeJobs]){
      const label=document.createElement('p'),progress=document.createElement('progress');
      const name=(job.type??job.name??'Workflow')+' · '+job.id.slice(0,6);
      label.textContent=name+' · '+(job.stage??job.state)+(job.total!=null?' · '+job.completed+' / '+job.total:'');
      progress.setAttribute('aria-label',name);
      if(Number.isFinite(job.progress))progress.value=job.progress;
      else if(job.total>0)progress.value=job.completed/job.total;
      parts.push(label,progress);
      if(activeJobs.includes(job)){
        for(const action of ['pause','cancel']){
          if(action==='pause'&&!['study','download','tradeSweep'].includes(job.type))continue;
          const button=document.createElement('button');
          button.textContent=action==='pause'?'Pause job':'Stop job';
          button.onclick=async()=>{
            const answer=await client.call('of_job',{job:job.id,action});
            if(client===session)message(answer.ok?'Requested '+action+' for '+name:answer.error.message);
          };
          parts.push(button);
        }
      }else{
        for(const mode of [job.state==='paused'?'resume':'pause','cancel']){
          if(mode==='pause'&&job.state==='pausing')continue;
          const button=document.createElement('button');
          button.textContent=mode==='resume'?'Resume workflow':mode==='pause'?'Pause workflow':'Stop workflow';
          button.disabled=paused;
          button.onclick=async()=>{
            const answer=await client.call('of_workflow',{mode,id:job.id});
            if(client===session)message(answer.ok?'Requested '+mode+' for '+name:answer.error.message);
          };
          parts.push(button);
        }
      }
    }
    list.replaceChildren(...parts);
    if(count){
      if(Date.now()-lastSave>5000&&(running||activeJobs.some(j=>j.type==='study'))){writer?.mark();lastSave=Date.now()}
      timer=setTimeout(jobs,900);
    }
  }
  q('[data-hold]').onclick=()=>{
    const paused=!session.inspectLocal(false).paused;
    session.setPaused(paused);
    if(paused)handle?.chat?.cancel();
    message(paused?'New requests paused. Active jobs keep running until paused or stopped separately.':'Agent requests resumed.');
    jobs();
  };
  function refreshTables(){
    if(!session||!fields.run.checked||!fields.export.checked)return;
    const files=q('[data-file]'),current=files.value;
    const outputs=session.inspectLocal(false).jobs.filter(j=>j.type==='download'&&j.state==='complete').reverse();
    q('[data-files]').hidden=!outputs.length;
    files.replaceChildren(...outputs.map(job=>{
      const option=new Option((job.format??'File').toUpperCase()+' · '+job.id.slice(0,6)+' · '+
        new Date(job.created).toLocaleTimeString()+(job.current?'':' · historical'),job.id);
      option.dataset.format=job.format;
      return option;
    }));
    if(outputs.some(job=>job.id===current))files.value=current;
    else clearPreview();
    fileControls();
    if(!openReport)return;
    const options=q('[data-source]'),selected=options.value,rows=session.tables();
    q('[data-tables]').hidden=!rows.length;
    options.replaceChildren(...rows.map(r=>new Option(r.mission+' · '+r.label+' · '+r.rows.toLocaleString()+' rows · '+r.id.slice(0,6)+(r.current?'':' · historical'),r.id)));
    if(rows.some(r=>r.id===selected))options.value=selected;
  }
  function reset(message){
    live?.close();live=null;
    fields.token.value='';q('[data-connection-state]').textContent='';
    clearTimeout(timer);timer=null;
    review?.dispose();review=writer=context=beforeEdit=null;
    events.replaceChildren();activity=[];branches=[];fields.source.length=2;
    q('[data-jobs]').replaceChildren();
    q('[data-update-context]').hidden=true;
    q('[data-edit-goal]').textContent='Edit objective';
    for(const key of ['objective','branch','saved','title','scope'])q('[data-'+key+']').textContent='';
    for(const key of ['goal','assumptions','version-name'])q('[data-'+key+']').value='';
    q('[data-tables]').hidden=true;
    q('[data-files]').hidden=true;
    q('[data-file]').replaceChildren();clearPreview();
    q('[data-package]').hidden=true;
    q('[data-package-status]').textContent='';
    q('[data-private]').checked=false;q('[data-private]').onchange();
    q('[data-source]').replaceChildren();
    handle=null;controller=null;session=null;active.hidden=badge.hidden=true;form.hidden=false;
    fields.code.value='';status.textContent=message;
    fields.source.value='empty';fields.keep.checked=false;fields.branch.value='';
    fields.follow.checked=fields.review.checked=false;
    for(const k of ['write','run','export'])fields[k].checked=false;
    privacy();
    connect.configure();
  }
  function privacy(){
    const row=selected();
    q('[data-delete]').hidden=q('[data-version]').hidden=!row;
    q('[data-version]').textContent=row?'Restore '+optionText(row)+' as a new fork.'+(row.study!==undefined?' Saved study rows · '+row.study:'')+
      ' Choose permissions again. Jobs do not restart automatically.':'';
    fields.branch.placeholder=row?'Fork of '+row.label:'Main';
    q('[data-retention]').hidden=!fields.keep.checked;
    q('[data-privacy]').textContent='Only connect services you trust. Tool responses may include private locations, recordings and mission inputs. '+
      (fields.collaboration?.value==='independent'?'The original Studio scenario stays separate.':'Access ends when you disconnect or leave Studio.');
  }
  function display(){
    if(!session&&!controller){
      const p=scenario();
      fields.source.options[1].disabled=!p;
      fields.source.options[1].textContent=p?'Copy of '+p.name:'No open scenario';
      fields.source.value='empty';
      connect.mode(true);form.hidden=false;status.textContent='';
    }
    if(!dialog.open)dialog.showModal();
    review?.refresh();
  }
  fields.source.onchange=privacy;
  fields.keep.onchange=privacy;
  form.onsubmit=async e=>{
    e.preventDefault();
    if(handle||controller)return;
    connect.clear();
    let options;
    try{options=connect.config()}catch(e){message(e.message);return}
    const shared=options.mode!=='independent';
    const source=shared||fields.source.value==='copy'?scenario():undefined;
    if(fields.source.value==='copy'&&!source){status.textContent='Open a scenario to share a copy.';return}
    const grants=['read',...['write','run','export'].filter(k=>fields[k].checked)];
    const row=shared?null:selected(),keep=fields.keep.checked,branchName=fields.branch.value.trim()||fields.branch.placeholder;
    const port=fields.port.valueAsNumber;
    const code=fields.code.value.trim();
    fields.code.value=fields.token.value='';
    const pairing=controller=new AbortController();
    form.inert=true;q('[type=submit]').disabled=true;status.textContent='Checking connection…';
    events.replaceChildren();
    try{
      policy.authorize({...options,requested:grants});
      const restored=row?await readBranch(row.id):null;
      pairing.signal.throwIfAborted();
      if(row&&row.serial!==restored.serial)throw Error('That checkpoint changed. Refresh local work and check the version before connecting.');
      context={objective:restored?.context.objective??'',assumptions:restored?.context.assumptions??[],branch:branchName};
      activity=policy.auditLimit?(restored?.activity??[]).slice(-policy.auditLimit):[];
      activity.forEach(activityLine);
      const resume=recoveryInputs(restored,grants);
      q('[data-follow]').checked=fields.follow.checked;
      q('[data-follow-row]').hidden=options.mode!=='live';
      q('[data-review-panel]').hidden=q('[data-open]').hidden=shared;
      q('[data-report-note]').textContent=shared?'Inspect the frozen result in this mission.':'Open a copy of the mission at the time of the run. Its results stay frozen.';
      live=shared?bindLive({host,mode:options.mode,follow:()=>q('[data-follow]').checked,review:()=>fields.review.checked,signal:pairing.signal}):null;
      const client=session=createAutomationSession({initial:restored?.project??source,grants,context,live,auditLimit:policy.auditLimit,
        restoredRevision:restored?.revision,retries:restored?.retries,workflows:resume.workflows,
        notify:entry=>{if(session===client)track(entry)}});
      if(resume.study)await client.restoreLocal(resume.study);
      pairing.signal.throwIfAborted();
      const initial=client.snapshot(),branch=sessionBranch({project:initial,restored,context});
      const info=client.inspectLocal(false);
      sourceName=info.revision;
      q('[data-title]').textContent=initial.name+' · '+sourceName.slice(0,8);
      q('[data-recovery]').hidden=!keep;
      q('[data-packaging]').hidden=!(grants.includes('run')&&grants.includes('export'));
      for(const key of ['edit-goal','undo','redo'])q('[data-'+key+']').hidden=!grants.includes('write');
      q('[data-branch]').textContent=branchName+' · '+branch.id.slice(0,6);
      renderContext();
      q('[data-session-note]').textContent='Only this branch is shared. Disconnect stops active jobs. '+
        (keep?'Local recovery includes private inputs. Export completed reports separately.':'Disconnect discards unsaved edits.')+
        (resume.study?' Recovered study. Use of_study resume to continue.':'')+
        (resume.withheld?' Workflows kept on the original branch. Recovery requires matching permissions and a compatible version.':'');
      if(shared)q('[data-session-note]').textContent=options.mode==='observe'?'The agent can inspect this mission. Editing is disabled.':
        'Edits appear in Studio. Your edits invalidate earlier previews and reset agent undo. Switching missions ends access.';
      let recorder,reply=info.revision;
      const paired={
        grants:client.grants,
        inspectLocal:client.inspectLocal,
        async call(name,args,options={}){
          const result=await client.call(name,args,options);
          const workflowChange=name==='of_workflow'&&['start','pause','resume','cancel','checkpoint','forget'].includes(args.mode);
          if(recorder&&result.ok&&(options.requestKey||name==='of_session'||workflowChange||result.revision!==reply)){
            reply=result.revision;
            recorder.mark();
            await recorder.flush().catch(()=>{});
          }
          return result;
        },
        close(){
          recorder?.end().catch(error=>{
            if(!session)message('Access revoked. Final checkpoint failed · '+error.message);
          });
          client.close();
        }
      };
      const onStatus=text=>{if(controller===pairing)q('[data-connection-state]').textContent=text};
      const connected=await connect.connect({port,code,options,session:paired,signal:pairing.signal,onStatus,
        onDisconnect:error=>{if(controller===pairing)disconnect(error?.message)}});
      if(pairing.signal.aborted||session!==client){connected?.close();return}
      handle=connected;
      if(keep){
        writer=recorder=recoveryWriter({session:client,branch,activity:()=>activity,changed:(saved,error)=>{
          if(session!==client)return;
          q('[data-saved]').textContent=error?'Could not checkpoint · '+error.message:
            'Saved at '+new Date(saved.saved).toLocaleTimeString()+' · '+saved.revision.slice(0,8)+
            (saved.study!==undefined?' · '+saved.study+' study rows':'')+(saved.workflows?' · '+saved.workflows+' workflows':'');
          q('[data-saved]').classList.toggle('error',!!error);
        }});
        writer.mark();
      }
      form.hidden=true;active.hidden=badge.hidden=false;
      q('[data-scope]').textContent=fields.collaboration.selectedOptions[0].text+' · '+policy.role+' · '+grants.join(' / ')+
        (options.provider==='bridge'?' · Bridge '+(handle.bridgeVersion??'legacy')+
        (handle.schemaDrift!==false?' · Schemas may differ. Update the bridge and restart your agent.':' · Schemas match'):'');
      if(handle.count)onStatus(handle.count+' site tools ready. Ask your agent to call of_status in this tab.');
      if(handle.expiresAt)onStatus('Relay connected · expires '+new Date(handle.expiresAt).toLocaleTimeString()+'. Verify with of_status in the client.');
      if(handle.chat)onStatus(handle.verified.name+' · '+(handle.verified.model||handle.verified.details));
      q('[data-chat]').hidden=!handle.chat;
      q('[data-chat]').onclick=()=>{dialog.close();handle?.chat?.show()};
      if(!shared)review=reviewPane({box:active,session:client,branch,studio:scenario,write:grants.includes('write'),
        initialStudio:source,openCopy:project=>open(null,project),collaborate:keep||!!restored,message});
      if(resume.workflows?.runs?.length){
        const loaded=await client.call('of_workflow',{mode:'list'});
        if(client!==session)return;
        if(!loaded.ok||loaded.data.incompatible)q('[data-session-note]').textContent+=' Workflows unavailable. Restore with matching permissions in the original browser version.';
      }
      jobs();
      status.textContent='Close this panel to continue working. Use the status button to pause or disconnect.';
      if(handle.chat){dialog.close();handle.chat.focus()}
    }catch(e){
      if(controller===pairing)disconnect(e.message);
    }finally{form.inert=false}
  };
  function disconnect(reason){
    if(!controller&&!session&&!handle)return;
    const current=controller;
    controller=null;
    current?.abort();handle?.close();session?.close();
    reset(typeof reason==='string'?reason:'Disconnected. Access revoked.');
  }
  q('[data-hide]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    clearPreview();
    if(!handle){
      disconnect();
      connect.clear();fields.token.value=fields.code.value='';fields.keep.checked=false;fields.branch.value='';privacy();
    }
  });
  q('[data-revoke]').onclick=disconnect;
  const open=async (id,reviewed)=>{
    const client=session;
    q('[data-open]').disabled=q('[data-design]').disabled=true;
    try{
      const input=id?await client.capture(id):null;
      if(!client||client!==session)return;
      if(input&&live){
        if(!scenario())throw Error('Open a mission first.');
        await openReport(input);
        dialog.close();return;
      }
      const copy=reviewed??(id?client.reportProject(id):client.snapshot());
      copy.id=newId();delete copy.updatedAt;
      await openProject(copy,true);
      if(!id&&client===session)review?.linkedCopy(copy,copy);
      if(input&&client===session)await openReport(input);
      dialog.close();
    }catch(e){if(session===client)status.textContent=e.message}
    finally{q('[data-open]').disabled=q('[data-design]').disabled=false}
  };
  q('[data-open]').onclick=()=>open();
  q('[data-design]').onclick=()=>open(q('[data-source]').value);
  badge.onclick=display;
  window.addEventListener('pagehide',disconnect);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&writer){writer.mark();writer.flush().catch(()=>{})}
  });
  return {display,disconnect};
}
