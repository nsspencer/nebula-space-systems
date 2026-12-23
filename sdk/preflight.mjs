// Headless runs must use this checkout's client and engines, including lazy
// worker imports. No imports from server.mjs or browser launch in this check.
import {lstat,readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';

const builtIn=['catalog-records.mjs','elements.mjs','lightning.mjs','cloud-motion.mjs'];
// These are the four local build substitutions in hosting/static.mjs.
const replacements=new Map([
  ['site-mode.mjs',['staticSite = false','staticSite = true']],
  ['elements.mjs',["'csv-parse/sync'","'./vendor/csv/sync.js'"]],
  ['lightning.mjs',["'h5wasm'","'./vendor/h5/hdf5_hl.js'"]],
  ['weather-tracker.mjs',["'../cloud-motion.mjs'","'./cloud-motion.mjs'"]]
]);

export async function checkStatic(root){
  const dir=join(root,'.orbital-static'),src=join(root,'public');
  const outdated=name=>Error('Missing or outdated static Studio ('+name+'). Run npm run build:static from the checkout with ORBIT_FEED_ORIGIN unset.');
  if(!(await lstat(dir).catch(()=>null))?.isDirectory())throw outdated('.orbital-static');
  const names=(await readdir(src)).filter(n=>/\.(?:mjs|wasm)$/.test(n));
  const files=new Set([...builtIn,...names,'index.html','site-mode.mjs','weather-tracker.mjs']);
  for(const entry of await readdir(dir,{recursive:true,withFileTypes:true})){
    if(entry.isSymbolicLink())throw Error('Refusing a symlink in the static Studio export.');
    if(entry.parentPath===dir && /\.(?:mjs|wasm)$/.test(entry.name)&&!files.has(entry.name))
      throw outdated(entry.name);
  }
  for(const name of files){
    const path=join(dir,name);
    const info=await lstat(path).catch(()=>null);
    if(!info?.isFile())throw outdated(name);
    let expected=await readFile(join(builtIn.includes(name)?root:src,name));
    const edit=replacements.get(name);
    if(edit){
      if(!expected.includes(edit[0]))throw outdated(name);
      let text=expected.toString().replace(...edit);
      if(name==='site-mode.mjs')text=text.replace("feedOrigin = ''",'feedOrigin = ""');
      expected=Buffer.from(text);
    }
    if(info.size!==expected.length||!(await readFile(path)).equals(expected))throw outdated(name);
  }
  return dir;
}

const endpoints=new Set(['/pair','/poll','/reply','/progress','/close']);
export function allowedRequest(requestUrl,method,origin,port){
  const url=new URL(requestUrl);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password)return false;
  if(url.origin===origin)return method==='GET'||method==='HEAD';
  return url.origin==='http://127.0.0.1:'+port && endpoints.has(url.pathname) &&
    !url.search && (method==='POST'||method==='OPTIONS');
}
