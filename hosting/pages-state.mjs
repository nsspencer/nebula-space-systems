import {appendFile} from 'node:fs/promises';
import {validateManifest} from '../public/published-feeds.mjs';

// Distinguish an empty project from an unreachable or misconfigured host.
// Never pass the Pages API token to a public hostname.
export async function currentRelease(env,request=fetch){
  const {PROJECT:name,CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token}=env;
  if(!/^[a-z0-9][a-z0-9-]+$/.test(name??'')||!/^[a-f0-9]{32}$/.test(account??'')||!token)
    throw Error('Invalid Pages configuration');
  const options=()=>({redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
  const r=await request('https://api.cloudflare.com/client/v4/accounts/'+account+'/pages/projects/'+name,
    {...options(),headers:{Authorization:'Bearer '+token}});
  if(!r.ok)throw Error('Pages project lookup failed');
  const {success,result:p}=await r.json();
  if(!success||p?.name!==name||p.production_branch!=='main'||p.source||p.subdomain!==name+'.pages.dev')
    throw Error('Expected a dedicated Direct Upload data project on main');
  if(!p.canonical_deployment){
    if(p.latest_deployment)throw Error('Review incomplete initial deployment');
    return 'empty';
  }
  const res=await request('https://'+p.subdomain+'/feeds/revision.json',options());
  if(res.status!==200)throw Error('Cannot verify the current public data release');
  return JSON.stringify(validateManifest(await res.json()));
}
if(import.meta.main){
  const release=await currentRelease(process.env);
  await appendFile(process.env.GITHUB_OUTPUT,'release='+release+'\n');
}
