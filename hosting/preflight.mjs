import {decode,validateManifest} from '../public/published-feeds.mjs';
import {validateTable} from './feeds.mjs';

export async function preflight(origin,site,{local=false}={}){
  for(const value of [origin,site]){
    const url=new URL(value);
    if(value!==url.origin||!(url.protocol==='https:'||local&&url.hostname==='127.0.0.1'&&url.protocol==='http:'))
      throw Error('Expected a bare HTTPS origin');
  }
  if(origin===site)throw Error('Separate site and feed domains required');
  async function get(path){
    const response=await fetch(origin+'/feeds/'+path,{headers:{Origin:site},redirect:'error',signal:AbortSignal.timeout(30000)});
    if(response.status!==200||!['*',site].includes(response.headers.get('access-control-allow-origin')))
      throw Error('Check the data Pages domain, read access and CORS for '+path);
    return response;
  }
  const revision=await get('revision.json');
  if(!/no-store/.test(revision.headers.get('cache-control')))throw Error('Disable caching of revision.json');
  const head=validateManifest(await revision.json());
  for(const key of ['catalog','sites','space','eop','provenance']){
    const entry=head.files[key];
    const response=await get('blobs/'+entry.sha256+'.gz');
    const value=await decode(key,await response.arrayBuffer(),entry);
    if(key==='space'||key==='eop')validateTable(value,key);
    if(key==='catalog'&&[value.full,value.active].some(s=>Date.now()-Date.parse(s.publishedAt)>86400000))
      console.warn('::warning::Catalog includes a source over 24 hours old');
  }
  return head.sequence;
}
if(import.meta.main)console.log('Verified public revision',await preflight(process.env.ORBIT_FEED_ORIGIN,process.env.ORBIT_SITE_ORIGIN));
