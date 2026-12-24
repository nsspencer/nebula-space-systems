// OFP1: magic, big-endian manifest length, ASCII SHA-256, UTF-8 index,
// then binary chunks in index order. All file offsets count bytes.
import {localSha256} from './local-sha256.mjs';

const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const magic='OFP1',prefix=72,block=1024*1024;
const verify=(ok,reason)=>{if(!ok)throw Error(reason);};
async function digest(bytes){
  if(!globalThis.crypto?.subtle)return localSha256(bytes);
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
const bytes=async(blob,a,b)=>new Uint8Array(await blob.slice(a,b).arrayBuffer());
const safe=k=>typeof k==='string'&&!['__proto__','constructor','prototype'].includes(k);
const sections=['workspace','lab','science'];
const streams=['samples','environment','forces'];
const scienceFields=['version','definitions','datasets','files','runs','views'];
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const required=['schema','id','name','start','end','time','mask','provenance','selectedId','records','targets','targetIndex'];
// Match the orbit-only envelope. The payload verifier also checks actual values
// such as camera=null, the empty target array and each spacecraft definition.
const publicFields=new Set([...required,'camera','epoch','extended','forces']);
const resultFields=new Set([...required,'camera','extended','science','scienceData']);
const count=n=>Number.isSafeInteger(n)&&n>=0;
export function scienceVolume(size,limit=Infinity){
  verify(Number.isSafeInteger(size)&&size>=0&&size<=limit,
    'Scientific data would exceed the working memory allowance. Select fewer results or increase Studio’s memory budget.');
}
export async function inspectProject(blob,{maxIndexBytes=Infinity,maxScienceBytes}={}){
  const head=await bytes(blob,0,prefix);
  verify(head.length===prefix&&dec.decode(head.subarray(0,4))===magic,'Choose a portable Nebula Space Systems project.');
  const start=prefix+new DataView(head.buffer).getUint32(4);
  verify(start<=blob.size,'Incomplete project index.');
  verify(start-prefix<=maxIndexBytes,'Project index exceeds the working memory allowance.');
  const data=await bytes(blob,prefix,start);
  const indexSha256=await digest(data);
  verify(indexSha256===dec.decode(head.subarray(8)),'Project index checksum mismatch.');
  const manifest=JSON.parse(dec.decode(data));
  verify(['full','orbit','results'].includes(manifest.scope)&&Array.isArray(manifest.parts)&&Array.isArray(manifest.chunks)
    &&typeof manifest.name==='string'&&typeof manifest.checkpoint==='boolean'
    &&count(manifest.spacecraft)&&count(manifest.locations),'Invalid project index.');
  const orbit=manifest.scope==='orbit',results=manifest.scope==='results';
  verify(!Object.hasOwn(manifest,'coordinates')||results&&manifest.coordinates===true,
    'Only a selected results package may declare shared coordinates.');
  verify(!orbit||!manifest.locations&&!manifest.checkpoint,'Unexpected private data in an orbit-only index.');
  verify(!results||!manifest.spacecraft&&!manifest.locations&&!manifest.checkpoint,'Unexpected private data in a results-only index.');
  const ranges=new Map();
  let offset=start;
  for(const [hash,size] of manifest.chunks){
    verify(sha(hash)&&!ranges.has(hash)&&Number.isInteger(size)&&size>0&&size<=block,
      'Invalid binary chunk index.');
    ranges.set(hash,[offset,offset+size]);offset+=size;
  }
  verify(offset===blob.size,'Missing or unexpected project bytes.');
  const used=new Set(),fields=new Map(),roots=new Set();
  let length=0,scienceBytes=0;
  for(const {path,hashes,append} of manifest.parts){
    verify(Array.isArray(path)&&path.every(safe)&&(path.length===1&&path[0]!=='scienceData'&&!streams.includes(path[0])&&!sections.includes(path[0])||path.length===2&&
      (sections.includes(path[0])||path[0]==='scienceData'&&sha(path[1])||streams.includes(path[0])&&/^(0|[1-9]\d*)$/.test(path[1])))&&
      Array.isArray(hashes)&&hashes.length&&typeof append==='boolean','Invalid project section.');
    const [root,owner]=path,key=JSON.stringify(path);
    verify(!orbit||publicFields.has(root),'Unexpected private section in an orbit-only index.');
    verify(!results||resultFields.has(root),'Unexpected private section in a results-only index.');
    if(root==='science')verify(scienceFields.includes(owner)&&(!append||!['version','files'].includes(owner)),
      'Invalid scientific project section.');
    if(root==='scienceData')verify(append&&hashes.length===1&&fields.has('["science","files"]'),
      'Expected a single binary page after the scientific file descriptors.');
    if(streams.includes(root))verify(Number(owner)<(root==='environment'?manifest.locations:manifest.spacecraft),
      'Missing owner for '+root+'.');
    verify(!fields.has(key)||append&&fields.get(key),'Duplicate project section.');
    verify(!append||!['schema','checkpoint'].includes(root),'Invalid project page.');
    fields.set(key,append);roots.add(root);
    for(const hash of hashes){
      verify(ranges.has(hash),'Missing binary chunk for '+path.join('.')+'.');
      const [a,b]=ranges.get(hash);length+=b-a;used.add(hash);
      if(root==='science'||root==='scienceData'){
        scienceBytes+=b-a;
        scienceVolume(scienceBytes,maxScienceBytes);
      }
      if(root==='samples')verify(append&&(b-a)%56===0,'Invalid binary state vector.');
    }
  }
  for(const root of required)verify(roots.has(root),'Missing project section '+root+'.');
  if(results||roots.has('science'))for(const field of scienceFields)
    verify(fields.has(JSON.stringify(['science',field])),'Missing scientific project section '+field+'.');
  verify(roots.has('checkpoint')===manifest.checkpoint,'Checkpoint disagrees with project index.');
  verify(used.size===ranges.size&&Number.isSafeInteger(length)&&manifest.expandedBytes===length,'Inconsistent binary chunk index.');
  return {manifest,ranges,indexSha256};
}

export {enc,magic,prefix,block,verify,digest,bytes,sections,streams};
