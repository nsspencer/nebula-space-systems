import {mkdtemp,mkdir,writeFile,appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {validateManifest,decode} from '../public/published-feeds.mjs';
import {validateTable} from './feeds.mjs';
import {checkPublicFile} from './release-privacy.mjs';

const keys=['catalog','sites','space','eop','provenance'];
const revision='feeds/revision.json';

export function feedHeaders(site){
  const url=new URL(site);
  if(url.protocol!=='https:'||url.origin!==site)throw Error('Require HTTPS site origin');
  return '/feeds/*\n  Access-Control-Allow-Origin: '+site+
    '\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n'+
    '/feeds/revision.json\n  Cache-Control: no-store\n'+
    '/feeds/blobs/*\n  Cache-Control: public, max-age=31536000, immutable, no-transform\n  Content-Type: application/gzip\n';
}

// Build an isolated release. Only validated, named public assets are copied.
// No user requests ever reach object storage. The last published set remains
// available across a rollout to readers that just fetched its manifest.
export async function exportFeeds({publicStore,site,parent,previous=null}){
  const current=await publicStore.get(revision);
  if(!current)throw Error('Missing validated revision');
  const head=validateManifest(JSON.parse(current.body));
  if(previous){
    validateManifest(previous);
    if(previous.sequence>head.sequence)throw Error('Refusing to replace a newer Pages revision');
    if(previous.sequence===head.sequence){
      if(!isDeepStrictEqual(previous.files,head.files))throw Error('Conflicting public revisions');
      return null;
    }
  }
  const headers=feedHeaders(site);
  const dir=await mkdtemp(join(parent,'orbital-feeds-'));
  await mkdir(join(dir,'feeds/blobs'),{recursive:true});
  const written=new Set();
  for(const release of [head,previous].filter(Boolean)){
    for(const name of keys){
      const entry=release.files[name];
      if(entry.size>25*1024*1024)throw Error('Pages file too large');
      const path='feeds/blobs/'+entry.sha256+'.gz';
      if(written.has(path))continue;
      const item=await publicStore.get(path);
      if(!item&&release===previous)continue; // Old release beyond R2 retention.
      if(!item)throw Error('Missing '+name+' snapshot');
      const value=await decode(name,item.body,entry);
      if(name==='space'||name==='eop')validateTable(value,name);
      checkPublicFile(path,typeof value==='string'?value:JSON.stringify(value));
      await writeFile(join(dir,path),item.body,{flag:'wx'});
      written.add(path);
    }
  }
  const files=Object.fromEntries(keys.map(key=>{
    const {sha256,size,raw}=head.files[key];
    return [key,{sha256,size,raw}];
  }));
  const {schema,sequence,publishedAt,active,full}=head;
  if(![active,full].every(v=>typeof v==='string'&&Number.isFinite(Date.parse(v))))throw Error('Missing source times');
  await writeFile(join(dir,revision),JSON.stringify({schema,sequence,publishedAt,files,active,full}));
  await writeFile(join(dir,'_headers'),headers);
  await writeFile(join(dir,'404.html'),'<!doctype html><title>Missing data</title>');
  return dir;
}

export async function prepareDelivery(env,publicStore,result){
  const origin=new URL(env.ORBIT_FEED_ORIGIN);
  if(origin.protocol!=='https:'||origin.origin!==env.ORBIT_FEED_ORIGIN||origin.origin===env.ORBIT_SITE_ORIGIN)
    throw Error('Require a dedicated HTTPS data origin');
  if(!result.sequence)throw Error('No deliverable data');
  // Read only the live public pointer. A failed upload is retried on the
  // next scheduled job even if all providers have returned unchanged data.
  let previous=null;
  if(result.sequence!==1||!result.changed){
    const r=await fetch(new URL('/'+revision,origin),{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
    if(r.status===200)previous=validateManifest(await r.json());
    else if(r.status!==404)throw Error('Cannot verify current Pages release');
  }
  const dir=await exportFeeds({publicStore,site:env.ORBIT_SITE_ORIGIN,parent:env.RUNNER_TEMP,previous});
  if(dir)await appendFile(env.GITHUB_OUTPUT,'directory='+dir+'\n');
  if(result.issues.length)await appendFile(env.GITHUB_OUTPUT,'issues=yes\n');
}
