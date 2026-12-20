import {DIGEST,suites,all,checkInventory} from './validation-store.mjs';
import {measureSuite} from './validation-compute.mjs';

import {localSha256} from './local-sha256.mjs';
export {localSha256};

export async function readReferences(text){
  const canonical=text.trim(),bytes=new TextEncoder().encode(canonical);
  const digest=globalThis.crypto?.subtle?
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join(''):
    localSha256(bytes);
  if(digest!==DIGEST)throw Error('Reference checksum mismatch. Reload the dashboard and its published reference bundle together.');
  return JSON.parse(canonical);
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=async({data:{selected}})=>{
    try{
      if(!selected?.length||selected.some(k=>!all.includes(k)))throw Error('Invalid suite selection.');
      const [lib,astro,response]=await Promise.all([import('/assets/satellite.mjs'),import('/assets/astronomy.mjs'),
        fetch(new URL('validation-bundle.json',import.meta.url),{cache:'no-cache'})]);
      if(!response.ok)throw Error('Reference data unavailable. Reload from the application host.');
      const data=await readReferences(await response.text());
      self.postMessage({kind:'source',sources:data.hashes});
      for(const [i,suite] of selected.entries()){
        const label=(i+1)+' of '+selected.length+' · '+suites[suite].name;
        const progress=(message='',j=0,n=0)=>self.postMessage({kind:'progress',
          text:label+(message?' · '+message+' ('+(j+1)+'/'+n+')':'')});
        progress();
        const before=performance.now();
        try{
          const rows=await measureSuite(suite,data,lib,astro,progress);
          checkInventory(suite,rows);
          self.postMessage({kind:'result',suite,rows,ms:performance.now()-before});
        }catch(e){self.postMessage({kind:'error',suite,message:e.message});}
      }
    }catch(e){self.postMessage({kind:'error',suite:'worker',message:e.message});}
    self.postMessage({kind:'done'});
  };
}
