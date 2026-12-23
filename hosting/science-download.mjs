// Maintainer-only bootstrap. The checked-in binary pack is sufficient offline.
// npm pack pyodide@314.0.8 --ignore-scripts --pack-destination .orbital-cache/science-python
// Run from the repo root. No scripts from downloaded packages run here.
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';

const version='314.0.8';
const root='.orbital-cache/science-python/';
const archive=root+'pyodide-'+version+'.tgz';
const checksum='74Wq1kXOC+CCEzAfxuRAO701nAcCMLjf8NrwvWpu8S41dVMXwXmLQ05dYB+F4e46AdnGo0oq7YHSVUpHsoarLQ==';
if(createHash('sha512').update(await readFile(archive)).digest('base64')!==checksum)throw Error('Unexpected npm archive');
await mkdir(root,{recursive:true});
execFileSync('tar',['-xzf',archive,'-C',root]);
const {packages}=JSON.parse(await readFile(root+'package/pyodide-lock.json'));
async function asset(name,urls,expected){
  if(!/^[A-Za-z0-9_.+-]+$/.test(name))throw Error('Unexpected package name');
  const local=root+name;
  const valid=b=>b.length>200&&(!expected||createHash('sha256').update(b).digest('hex')===expected);
  const cached=await readFile(local).catch(()=>null);
  if(cached&&valid(cached))return;
  for(const url of urls){
    try{
      const res=await fetch(url,{signal:AbortSignal.timeout(65000)});
      if(!res.ok)throw Error(String(res.status));
      const bytes=Buffer.from(await res.arrayBuffer());
      if(!valid(bytes))throw Error('Check failed');
      await writeFile(local,bytes);
      console.log(name,bytes.length);
      return;
    }catch(e){console.warn(url,e.message,e.cause?.code??'')}
  }
  throw Error('Unavailable '+name);
}
const keys=new Set(['numpy','scipy','pandas']);
for(const k of keys){
  const file=packages[k],name=file.file_name;
  file.depends.forEach(key=>keys.add(key));
  await asset(name,['https://cdn.jsdelivr.net/pyodide/v'+version+'/full/'+name,
    'https://fastly.jsdelivr.net/pyodide/v'+version+'/full/'+name],file.sha256);
}
await asset('MPL.txt',['https://raw.githubusercontent.com/pyodide/pyodide/'+version+'/LICENSE',
  'https://www.mozilla.org/media/MPL/2.0/index.815ca599c9df.txt'],
  '1f256ecad192880510e84ad60474eab7589218784b9a50bc7ceee34c2b91f1d5');
await asset('python-license.txt',['https://raw.githubusercontent.com/python/cpython/v3.14.2/LICENSE'],
  'b0e25a78cffb43f4d92de8b61ccfa1f1f98ecbc22330b54b5251e7b6ba010231');
