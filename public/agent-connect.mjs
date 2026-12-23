import {policy} from './agent-policy.mjs';
import {listProviders,verifyProvider} from './ai-providers.mjs';
import {connectSite,siteAvailable} from './agent-site.mjs';
import {pairingAvailable,pairAutomation,webOrigin} from './automation-client.mjs';
import {codexConfig,suggestedCode} from './codex-vscode.mjs';
import {staticSite} from './site-mode.mjs';

const choices=[
  {id:'webmcp',label:'ChatGPT / Codex · Site tools'},
  {id:'vscode',label:'Codex in VS Code · Local MCP',transport:'bridge'},
  {id:'relay',label:'Claude, Codex & other MCP clients'},
  ...listProviders(),
  {id:'bridge',label:'Advanced · Local MCP bridge'}
];

export function connector({form,scenario,privacy}){
  const q=s=>form.querySelector(s),f=form.elements;
  const main=document.createElement('div');
  main.innerHTML=`
    <label>Connection<select name="provider"></select></label>
    <div class="ai-check">
      <strong data-capability></strong><p data-hint></p>
      <div data-site-help hidden>
        <a data-launch hidden>Open in the ChatGPT desktop app ↗</a>
        <button type="button" data-copy-prompt>Copy a starting prompt</button>
        <small data-copy-fallback hidden></small>
      </div>
      <div data-network hidden>
        <label><span data-url-label>Service URL</span><input type="url" name="endpoint" autocomplete="off" spellcheck="false" required></label>
        <label data-model>Model<input name="model" autocomplete="off" list="ai-models" placeholder="Discover automatically"></label>
        <datalist id="ai-models"></datalist>
        <label><span data-auth></span><input type="password" name="token" autocomplete="off" spellcheck="false"></label>
        <button type="button" data-verify>Test connection</button>
        <div data-relay hidden>
          <label>Agent<select name="agent"><option>Claude Code</option><option>Codex</option><option>Claude</option><option>Other MCP client</option></select></label>
          <pre data-instructions></pre>
        </div>
      </div>
      <p data-diagnostics aria-live="polite"></p>
    </div>
    <label>Working mode<select name="collaboration">
      <option value="live">Collaborate Live</option>
      <option value="observe">Observe</option>
      <option value="independent">Independent Study</option>
    </select></label>
    <p data-mode-info></p>
    <label data-follow-option><input type="checkbox" name="follow" checked> Follow the agent’s selections and camera</label>
    <label data-review-option><input type="checkbox" name="review"> Approve each mission edit</label>`;
  const access=document.createElement('div');
  access.className='ai-grants';
  const modeStart=main.querySelector('[name=collaboration]').parentElement;
  while(modeStart.nextSibling)access.append(modeStart.nextSibling);
  access.prepend(modeStart);
  main.append(q('[data-bridge]'));
  access.append(...form.children);
  form.append(main,access);
  const controls=choices.filter(c=>policy.allows(c.transport??c.id));
  for(const c of controls)f.provider.add(new Option(c.label,c.id));
  const help=q('[data-diagnostics]'),button=q('button[type=submit]');
  const is=id=>f.provider.value===id;
  const localBridge=()=>is('bridge')||is('vscode');
  const files=q('[data-bridge-files]'),home=files.parentNode,afterFiles=files.nextSibling;
  const origin=location.origin===webOrigin?undefined:location.origin;
  const packaged=staticSite||!origin;
  const setup=q('[data-vscode]'),snippet=q('[data-vs-config]'),copy=q('[data-vs-copy]');
  const platform=navigator.userAgentData?.platform||navigator.platform||'';
  const script=packaged?'nebula-mcp.mjs':'bridge.mjs';
  if(!packaged)q('[data-vs-save]').textContent='1 · Locate bridge.mjs at the root of your Nebula checkout on the computer running VS Code.';
  f.vsBridge.placeholder=/^Win/i.test(platform)?'D:/Nebula/'+script:'/path/to/'+script;
  let suggested='';
  function updateSnippet(suggest=true){
    q('[data-vs-status]').textContent='';
    const error=q('[data-vs-error]');
    error.textContent=snippet.textContent='';
    copy.disabled=snippet.hidden=true;
    try{
      if(suggest&&(!f.vsExecutable.value||f.vsExecutable.value===suggested)){
        suggested=suggestedCode(f.vsBridge.value,platform);
        f.vsExecutable.value=suggested;
      }
      if(!f.vsBridge.value)return;
      snippet.textContent=codexConfig({bridge:f.vsBridge.value,executable:f.vsExecutable.value,origin,offline:policy.offline});
      copy.disabled=snippet.hidden=false;
    }catch(e){error.textContent=e.message}
  }
  f.vsBridge.oninput=()=>updateSnippet();
  f.vsExecutable.oninput=()=>updateSnippet(false);
  const skip=q('[data-vs-skip]');
  skip.onclick=()=>{setup.open=false;q('[data-vs-prompt]').focus()};
  setup.ontoggle=()=>{skip.hidden=setup.hidden||!setup.open};
  copy.onclick=async()=>{
    const status=q('[data-vs-status]');
    try{await navigator.clipboard.writeText(snippet.textContent);status.textContent='Copied. Paste into your Codex config.toml.'}
    catch{status.textContent='Select and copy the configuration above.'}
  };
  q('[data-vs-prompt]').onclick=async()=>{
    const text='Use the nebula MCP server to call orbital_pairing. Show me the origin, port and single-use code here. Wait for me to connect in Studio, then call of_status and of_live to confirm the mission and permissions.';
    const feedback=q('[data-vs-feedback]');
    try{await navigator.clipboard.writeText(text);feedback.textContent='Copied. Paste into a local Codex chat in VS Code.'}
    catch{feedback.textContent=text}
  };
  const preferred=controls.find(c=>policy.preset(c.id));
  const requested=new URLSearchParams(location.search).get('client');
  if(requested==='codex'&&policy.allows('webmcp')&&!policy.offline)f.provider.value='webmcp';
  else if(requested==='vscode'&&policy.allows('bridge'))f.provider.value='vscode';
  else if(preferred)f.provider.value=preferred.id;
  else if((policy.personal||!siteAvailable())&&policy.allows('ollama'))f.provider.value='ollama';
  if(!policy.grants.includes('write'))f.collaboration.value='observe';
  const task='Use Nebula’s site tools in this tab. Wait for my approval in Connect AI. Check of_status and of_live, then use of_catalog section guides to plan the analysis. Ask for my objective, preview edits, validate results and show the requested charts in Studio. Export only what I request.';
  const prompt='Open '+location.origin+'/?mode=analysis&tool=agent&client=codex in the built-in browser. '+task;
  q('[data-launch]').href='codex://new?prompt='+encodeURIComponent(prompt);
  q('[data-copy-prompt]').onclick=async()=>{
    const text=siteAvailable()?task:prompt;
    try{await navigator.clipboard.writeText(text);help.textContent='Copied. Paste into your agent and add your analysis request.'}
    catch{const out=q('[data-copy-fallback]');out.hidden=false;out.textContent=text}
  };
  function relayHelp(){
    if(!is('relay'))return;
    let endpoint='https://your-relay/mcp/room';
    try{
      const u=policy.endpoint(f.endpoint.value);
      if(/^[a-zA-Z0-9.:[\]-]+$/.test(u.host)&&/^\/mcp\/[a-zA-Z0-9_-]{1,64}$/.test(u.pathname))endpoint=u.href;
    }catch{}
    q('[data-instructions]').textContent={
      'Claude Code':'claude mcp add --transport http nebula '+endpoint+'\nUse /mcp to authorize, or configure the separate agent bearer header.',
      Codex:'codex mcp add nebula --url '+endpoint+' --bearer-token-env-var NEBULA_AGENT_TOKEN\nSet the agent token in your agent environment. For OAuth omit the bearer option and use codex mcp login nebula.',
      Claude:'Add a custom connector with '+endpoint+' and authorize through the configured OAuth service. Hosted Claude needs a publicly reachable relay.',
      'Other MCP client':'Select Streamable HTTP, enter '+endpoint+' and authorize with the agent credential.'
    }[f.agent.value];
  }
  function mode(reset=false){
    const live=f.collaboration.value==='live',study=f.collaboration.value==='independent';
    const project=scenario();
    q('[data-independent]').hidden=!study;
    q('[data-follow-option]').hidden=q('[data-review-option]').hidden=!live;
    if(!study)f.source.value='empty';
    q('[data-mode-info]').textContent=study?'Edit a private branch. Review and merge later.':
      (live?'Changes appear immediately in ':'Read-only access to ')+(project?project.name:'a new, empty workspace')+'.';
    for(const name of ['write','run','export']){
      const field=f[name];
      field.disabled=(!live&&!study)||!policy.grants.includes(name);
      if(field.disabled||reset)field.checked=!field.disabled&&live&&name!=='export';
    }
    privacy();
  }
  let verifying;
  const clear=()=>{verifying?.abort();verifying=null;help.textContent='';q('#ai-models').replaceChildren()};
  function configure(){
    clear();
    const c=controls.find(c=>is(c.id)),site=is('webmcp'),bridge=localBridge(),relay=is('relay'),network=!(site||bridge);
    f.token.value='';f.code.value='';f.endpoint.value=policy.preset(c?.id)||c?.url||'';f.model.value=c?.model??'';
    q('[data-site-help]').hidden=!site;
    q('[data-copy-fallback]').hidden=true;
    q('[data-copy-prompt]').hidden=policy.offline&&!siteAvailable();
    q('[data-launch]').hidden=!site||policy.offline||siteAvailable();
    q('[data-network]').hidden=!network;
    q('[data-bridge]').hidden=!bridge;
    setup.hidden=q('[data-vs-pair]').hidden=!is('vscode');
    skip.hidden=setup.hidden||!setup.open;
    q('[data-setup]').hidden=is('vscode');
    if(is('vscode')){
      if(packaged)q('[data-vs-links]').append(files);
      updateSnippet();
    }else if(files.parentNode!==home)home.insertBefore(files,afterFiles);
    q('[data-vs-feedback]').textContent='';
    f.port.disabled=f.code.disabled=!bridge;
    f.endpoint.disabled=f.token.disabled=!network;
    f.token.required=network&&(policy.requireToken||relay);
    q('[data-relay]').hidden=!relay;
    q('[data-model]').hidden=relay||is('a2a');
    q('[data-verify]').hidden=relay;
    q('[data-auth]').textContent=relay?'Private tab token':policy.requireToken?'Service token':'Service token · optional';
    q('[data-url-label]').textContent=relay?'Relay URL':is('a2a')?'Agent Card URL':'Service URL';
    f.endpoint.placeholder=relay?'https://relay.internal/mcp/room':'https://models.internal/v1';
    let reason='';
    if(!c)reason='No services enabled by your administrator.';
    else if(window.top!==window||!isSecureContext)reason='Open Studio directly over trusted HTTPS or on loopback.';
    else if(site&&!siteAvailable())reason='WebMCP unavailable in this browser.';
    else if(!site&&!policy.network)reason='No network services authorized by your administrator.';
    else if(bridge&&!pairingAvailable())reason='Bridge requires the public site or HTTP on 127.0.0.1.';
    button.disabled=q('[data-verify]').disabled=!!reason;
    button.textContent=bridge?'Connect locally':site?'Allow site tools':relay?'Authorize this tab':'Connect & open chat';
    q('[data-capability]').textContent=reason||(site?'WebMCP available':bridge?'Local bridge':relay?'Streamable HTTP · optional relay':is('a2a')?'Network agent':'Local or network model');
    q('[data-hint]').textContent=(site?(siteAvailable()?
      'Choose permissions and allow site tools below. Ask your agent to use this tab. For downloadable charts and files, include Export.':
      policy.offline?'Use a WebMCP-capable browser or select an internal model.':
      'Open this site in the ChatGPT desktop app’s built-in browser with Site tools enabled. No bridge or Node.js required. The link starts a new chat and does not transfer your current mission.'):
      is('vscode')?'Use the Codex extension and this browser on the same computer. VS Code runs one local bridge file. No ChatGPT desktop app or separate Node.js installation is required on supported builds.':
      bridge?'Pair an existing stdio client using its one-time code.':relay?'Get a room URL and tab token from the administrator. Use a separate credential in the agent.':c?.description??'')+
      (policy.personal&&network?' · Offline. Use a local default or the service you chose in Start Nebula.':
        policy.offline?' · Disconnected site. Use only approved internal services.':'');
    relayHelp();
  }
  function config(){
    if(window.top!==window||!isSecureContext)throw Error('Open Studio directly over trusted HTTPS or on loopback.');
    const provider=localBridge()?'bridge':f.provider.value;
    return {provider,url:localBridge()?'http://127.0.0.1:'+f.port.value:f.endpoint.value.trim(),
      model:f.model.value.trim(),token:f.token.value.trim(),mode:f.collaboration.value};
  }
  function explain(error){
    return error instanceof TypeError?'No response. Check the URL, trusted certificate, browser network permission and CORS for '+location.origin+'.':error.message;
  }
  q('[data-verify]').onclick=async()=>{
    clear();
    const controller=verifying=new AbortController();
    help.textContent='Checking service…';
    try{
      const options=config();
      const verified=await verifyProvider({...options,model:'',fetch:policy.authorize(options),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
      if(verifying!==controller)return;
      q('#ai-models').replaceChildren(...verified.models.map(m=>new Option(m,m)));
      if(!f.model.value)f.model.value=verified.model;
      help.textContent=verified.name+' · '+verified.details;
    }catch(e){if(verifying===controller)help.textContent=explain(e)}
  };
  f.provider.onchange=configure;f.collaboration.onchange=()=>{
    f.follow.checked=f.collaboration.value==='live';
    mode(true);
  };
  f.endpoint.oninput=()=>{clear();f.token.value='';relayHelp()};
  f.agent.onchange=relayHelp;
  async function connect({session,signal,onDisconnect,onStatus,options,port,code}){
    const fetch=policy.authorize({...options,requested:session.grants});
    const common={session,signal,onDisconnect,onStatus};
    if(options.provider==='bridge')return pairAutomation({...common,port,code});
    if(is('webmcp'))return connectSite(common);
    if(is('relay')){
      const {connectRelay}=await import('./agent-relay.mjs');
      return connectRelay({...options,...common,fetch});
    }
    const config={...options,fetch,...common};
    const verified=await verifyProvider({...config,signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])}).catch(e=>{throw Error(explain(e))});
    const {mountChat}=await import('./ai-chat.mjs');
    signal.throwIfAborted();
    const host=document.createElement('aside');
    document.body.append(host);
    try{
      const chat=mountChat({...config,verified,host,model:verified.model,onDisconnect:()=>onDisconnect()});
      return {chat,verified,close(){chat.close();host.remove();session.close()}};
    }catch(e){host.remove();throw e}
  }
  configure();mode(true);
  return {mode,config,connect,configure,clear};
}
