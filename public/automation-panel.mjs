import {pairAutomation} from './automation-client.mjs';
import {createAutomationSession} from './automation-session.mjs';
import {newId} from './scenarios.mjs';

export function createPairPanel({scenario,openProject,openReport}){
  const dialog=document.createElement('dialog');
  dialog.id='of-pair';
  dialog.setAttribute('aria-labelledby','of-pair-title');
  dialog.innerHTML=`
    <header><div><small>NEBULA SPACE SYSTEMS &nbsp; / &nbsp; LOCAL MCP</small><h2 id="of-pair-title">AI session</h2></div>
      <button type="button" aria-label="Close session window" data-hide>×</button></header>
    <form>
      <p>Start <code>node bridge.mjs</code> with your local MCP client and call <code>orbital_pairing</code>. Enter its one-time code here.</p>
      <div class="pair-connection"><label>Port<input name="port" type="number" min="1" max="65535" step="1" value="4174" required></label>
        <label>Pairing code<input name="code" type="password" autocomplete="off" placeholder="24 characters" required></label></div>
      <label>Workspace<select name="source"><option value="empty">New, empty scenario</option><option value="copy">Copy of open scenario</option></select></label>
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
      <p>Edits stay in this tab. Open a separate copy to review or save the mission in Studio. Disconnecting discards unsaved session edits and stops active jobs.</p>
      <div class="pair-actions"><button class="accept" data-open>Open copy in Studio</button><button data-revoke>Disconnect</button></div>
      <fieldset data-tables hidden>
        <legend>Completed results</legend>
        <label>Source mission and table<select data-source></select></label>
        <p>Open a copy of the mission at the time of the run. Its results stay frozen.</p>
        <button data-design>Open in Report Designer</button>
      </fieldset>
      <h3>Activity</h3><ol></ol>
    </section>
    <p role="status"></p>`;
  const badge=document.createElement('button');
  badge.id='of-connected';badge.type='button';badge.textContent='● AI connected';badge.hidden=true;
  document.body.append(dialog,badge);
  const q=s=>dialog.querySelector(s);
  const form=q('form'),fields=form.elements,events=q('ol'),status=q('[role=status]'),active=q('section');
  let handle,session,controller,sourceName;
  function refreshTables(){
    if(!openReport||!session||!fields.run.checked||!fields.export.checked)return;
    const options=q('[data-source]'),selected=options.value,rows=session.tables();
    q('[data-tables]').hidden=!rows.length;
    options.replaceChildren(...rows.map(r=>new Option(r.mission+' · '+r.label+' · '+r.rows.toLocaleString()+' rows · '+r.id.slice(0,6)+(r.current?'':' · historical'),r.id)));
    if(rows.some(r=>r.id===selected))options.value=selected;
  }
  function reset(message){
    q('[data-tables]').hidden=true;
    q('[data-source]').replaceChildren();
    handle=null;controller=null;session=null;active.hidden=badge.hidden=true;form.hidden=false;
    fields.code.value='';status.textContent=message;
    q('[type=submit]').disabled=false;
  }
  function privacy(){
    q('[data-privacy]').textContent=(fields.source.value==='copy'?'The copy can include private locations, recordings and stored results. ':'')+
      'Only connect a client you trust. Its AI provider may receive tool responses. The original Studio scenario stays separate.';
  }
  function display(){
    if(!session&&!controller){
      const p=scenario();
      fields.source.options[1].disabled=!p;
      fields.source.options[1].textContent=p?'Copy of '+p.name:'No open scenario';
      fields.source.value='empty';
      for(const k of ['write','run','export'])fields[k].checked=false;
      privacy();
      status.textContent=location.hostname==='127.0.0.1'?'':'Open http://127.0.0.1:4173/?mode=analysis on the bridge computer to pair.';
    }
    if(!dialog.open)dialog.showModal();
  }
  fields.source.onchange=privacy;
  form.onsubmit=async e=>{
    e.preventDefault();
    if(handle||controller)return;
    const source=fields.source.value==='copy'?scenario():undefined;
    if(fields.source.value==='copy'&&!source){status.textContent='Open a scenario to share a copy.';return}
    const grants=['read',...['write','run','export'].filter(k=>fields[k].checked)];
    const code=fields.code.value.trim();
    fields.code.value='';
    const pairing=controller=new AbortController();
    q('[type=submit]').disabled=true;status.textContent='Connecting to this computer…';
    events.replaceChildren();
    try{
      const client=session=createAutomationSession({initial:source,grants,notify:entry=>{
        if(!session)return;
        const li=document.createElement('li');
        li.textContent=entry.utc.slice(11,19)+' UTC  '+entry.name+'  '+(entry.code??'OK');
        li.classList.toggle('error',!entry.ok);
        events.prepend(li);
        if(events.childElementCount>60)events.lastChild.remove();
        if(entry.revision!==sourceName||entry.name.endsWith('.complete')||entry.name==='of_job'&&!entry.job)refreshTables();
        if(entry.revision!==sourceName){
          sourceName=entry.revision;
          q('[data-title]').textContent=session.snapshot().name+' · '+entry.revision.slice(0,8);
        }
      }});
      sourceName=null;
      handle=await pairAutomation({port:fields.port.valueAsNumber,code,session:client,signal:pairing.signal,
        onDisconnect:error=>reset(error?.message??'Disconnected. Access revoked.')});
      if(pairing.signal.aborted||!session){handle?.close();return}
      form.hidden=true;active.hidden=badge.hidden=false;
      q('[data-scope]').textContent='Permissions · '+grants.join(' / ');
      q('[data-title]').textContent=client.snapshot().name;
      status.textContent='Connected on this computer. Close this window to continue working.';
    }catch(e){
      session?.close();reset(e.message);
    }
  };
  const disconnect=()=>{controller?.abort();handle?.close()};
  q('[data-hide]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{if(!handle)disconnect()});
  q('[data-revoke]').onclick=disconnect;
  const open=async id=>{
    const client=session;
    q('[data-open]').disabled=q('[data-design]').disabled=true;
    try{
      const input=id?await client.capture(id):null;
      if(!client||client!==session)return;
      const copy=id?client.reportProject(id):client.snapshot();
      copy.id=newId();delete copy.updatedAt;
      await openProject(copy,true);
      if(input&&client===session)await openReport(input);
      dialog.close();
    }catch(e){if(session===client)status.textContent=e.message}
    finally{q('[data-open]').disabled=q('[data-design]').disabled=false}
  };
  q('[data-open]').onclick=()=>open();
  q('[data-design]').onclick=()=>open(q('[data-source]').value);
  badge.onclick=display;
  window.addEventListener('pagehide',disconnect);
  return {display,disconnect};
}
