// This is the only main document entry in a LAN bundle. Validate the static
// host before importing the app, which constructs its first worker at import.
import {expected} from './offline-policy.mjs';
import {DISCONNECTED,staticSite,feedOrigin} from './site-mode.mjs';
import {agentSettings} from './agent-settings.mjs';

const local=async (url,method='GET')=>{
  const res=await fetch(url,{method,mode:'same-origin',redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw Error('Missing offline resource '+url);
  return res;
};
async function verify(path,policy){
  const response=await local(path,'HEAD');
  if(response.headers.get('content-security-policy')!==policy)
    throw Error('Missing or inconsistent Content-Security-Policy for '+path+'. Use the supplied server configuration.');
}
function freshness(pack){
  const days=utc=>Math.floor((Date.now()-Date.parse(utc))/86400000);
  const date=utc=>utc.slice(0,16).replace('T',' ')+' UTC';
  const age=utc=>days(utc)<0?'check local clock':days(utc)?days(utc)+' d old':'under 1 day old';
  const source=document.createElement('section');
  source.id='offline-sources';
  const line=(title,detail)=>{
    const p=document.createElement('p'),name=document.createElement('strong');
    name.textContent=title;
    p.append(name,document.createElement('br'),detail);
    source.append(p);
  };
  const stale=[pack.full,pack.active].some(s=>days(s.utc)!==0);
  line('Offline data · '+(stale?'Check element ages':'Local snapshot'),
    'Built '+date(pack.createdAt)+'. The clock advances using saved elements. Reopen the site after updating this pack.');
  for(const [name,data] of [['Full catalog',pack.full],['Active catalog',pack.active]]){
    line(name+' · '+data.count.toLocaleString(),date(data.utc)+' · '+age(data.utc));
  }
  for(const [name,data] of [['Earth orientation',pack.eop],['Space weather',pack.space]]){
    line(name,data.start+' – '+data.end+' UTC · '+(data.lastObserved?'observations through '+data.lastObserved:'no observed rows'));
  }
  line('Imagery · '+pack.tiles.toLocaleString()+' detail tiles','Global base maps and elevation. '+(pack.cloud?'Cloud snapshot '+date(pack.cloud):'Reference clouds only.')+' No live lightning.');
  line('AI connections',agentSettings.allowSharing&&agentSettings.allowedOrigins.length?
    'Approved service origins · '+agentSettings.allowedOrigins.join(' · '):'No additional network origins enabled.');
  const link=document.createElement('a');
  link.href='/feeds/pack.json';link.download='nebula-pack-info.json';link.textContent='Save snapshot details ↓';
  source.append(link);
  document.getElementById('orbit-sources').prepend(source);
  const sky=link.cloneNode();
  sky.textContent='Offline'+(stale?' · Check ages':'');
  sky.title=source.innerText;
  sky.className='projection';sky.id='offline-summary';
  document.querySelector('.source > span').prepend(sky,' · ');
  document.documentElement.dataset.pack=pack.pack;
}

try{
  if(!DISCONNECTED||!staticSite||feedOrigin||agentSettings.offline!==true)throw Error('Mixed online and offline build files.');
  if(!isSecureContext)throw Error('Use Start Nebula on this computer or open the site over trusted internal HTTPS.');
  await Promise.all([verify('/',expected.document),verify('/worker.mjs',expected.worker),
    verify('/extension-worker.mjs',expected.sandbox),verify('/inspection-worker.mjs',expected.sandbox)]);
  const pack=await (await local('/feeds/pack.json')).json();
  if(pack.schema!==1)throw Error('Unsupported data pack version.');
  // CSP covers subresources. Ordinary outbound navigations need a separate
  // guard for links dynamically built in Studio (such as reference papers).
  const navigate=event=>{
    const a=event.composedPath().find(n=>n instanceof HTMLAnchorElement);
    if(!a?.href||a.protocol==='blob:'||a.origin===location.origin)return;
    event.preventDefault();event.stopImmediatePropagation();
    a.title='External link disabled in disconnected mode';
  };
  for(const name of ['click','auxclick'])document.addEventListener(name,navigate,true);
  freshness(pack);
  await import('./app.mjs');
}catch(error){
  const el=document.getElementById('startup');
  el.replaceChildren('Offline checks failed',document.createElement('small'));
  el.lastChild.textContent=error.message;
  el.dataset.offlineError='true';
  console.error(error);
}
