// Deterministic JSON identity for analysis definitions, input schemas and
// manifests. Data pages use raw byte hashes. Neither digest authenticates an
// author. Keep this module importable by the scenario validator and SDKs.
import {incrementalSha256} from './local-sha256.mjs';

const text=new TextEncoder();
export function scienceDigest(value){
  const digest=incrementalSha256(),seen=new Set();
  let pending='';
  function write(part){
    pending+=part;
    if(pending.length>=16384){
      digest.update(text.encode(pending));pending='';
    }
  }
  function visit(item){
    if(item===null||typeof item==='string'||typeof item==='boolean'||Number.isFinite(item)){
      write(JSON.stringify(item));
      return;
    }
    if(typeof item!=='object'||!Array.isArray(item)&&![Object.prototype,null].includes(Object.getPrototypeOf(item)))
      throw Error('A scientific content digest requires finite JSON values.');
    if(seen.has(item))throw Error('Circular reference in scientific content.');
    seen.add(item);
    if(Array.isArray(item)){
      write('[');
      for(let i=0;i<item.length;i++){
        if(i)write(',');
        visit(item[i]??null);
      }
      write(']');
    }else{
      write('{');
      let comma=false;
      for(const key of Object.keys(item).sort()){
        const child=item[key];
        if(child===undefined)continue;
        if(comma)write(',');
        write(JSON.stringify(key));write(':');visit(child);
        comma=true;
      }
      write('}');
    }
    seen.delete(item);
  }
  visit(value);
  return digest.update(text.encode(pending)).digest();
}
