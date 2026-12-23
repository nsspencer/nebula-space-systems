import {agentSettings} from './agent-settings.mjs';

const roles={observer:['read'],operator:['read','run','write'],analyst:['read','run','write','export']};
const services=['webmcp','relay','bridge','ollama','lmstudio','vllm','openai','a2a'];
export function agentPolicy(settings=agentSettings){
  const {role,maxGrants,allowedOrigins,providers,offline,requireToken,allowSharing,auditLimit}=settings;
  const personal=offline===true&&settings.personalLauncher===true;
  const grants=Object.hasOwn(roles,role)&&Array.isArray(maxGrants)?roles[role].filter(x=>maxGrants.includes(x)):[];
  const allows=id=>allowSharing===true&&grants.includes('read')&&services.includes(id)&&
    (providers===null||Array.isArray(providers)&&providers.includes(id))&&(!requireToken||!['webmcp','bridge'].includes(id));
  function endpoint(raw){
    let u;
    try{u=new URL(raw)}catch{throw Error('Enter the full service URL, including https://.')}
    if(u.username||u.password||u.hash||u.search)throw Error('Use a clean service URL. Put credentials in the token field.');
    if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))
      throw Error('Use trusted HTTPS for network services. HTTP is permitted only on loopback.');
    if(!(allowedOrigins===null&&!offline)&&!(Array.isArray(allowedOrigins)&&allowedOrigins.includes(u.origin)))
      throw Error('Your site policy does not allow this origin.'+(personal?
        ' Save your work and close this tab. In Start Nebula, stop hosting, choose the service and enter its URL before reopening Studio.':''));
    return u;
  }
  function authorize({provider,url,token,requested=['read'],mode}){
    if(!allows(provider))throw Error('This connection is disabled by site policy.');
    if(requireToken&&!token?.trim())throw Error('Your administrator requires a service token.');
    if(!requested.includes('read')||requested.some(g=>!grants.includes(g)||mode==='observe'&&g!=='read'))
      throw Error('Permission exceeds the approved role or session mode.');
    if(provider==='webmcp')return;
    const origin=endpoint(url).origin;
    return (target,init={})=>{
      const u=endpoint(target);
      if(u.origin!==origin)throw Error('Blocked a request outside the approved service origin.');
      return fetch(u.href,{...init,mode:'cors',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
    };
  }
  function preset(id){
    const raw=settings.serviceUrls?.[id];
    if(raw&&allows(id))return endpoint(raw).href.replace(/\/$/,'');
    return '';
  }
  return {role,offline,personal,grants,allows,authorize,endpoint,requireToken,preset,network:allowedOrigins===null?!offline:!!allowedOrigins?.length,
    auditLimit:Number.isSafeInteger(auditLimit)&&auditLimit>=0?auditLimit:0};
}
export const policy=agentPolicy();
