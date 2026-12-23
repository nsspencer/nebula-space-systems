// Explicit production acceptance only. Reuse the stdio reference client with
// the shipped bridge in a disposable directory. No Codex profile or account.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rmdir,unlink,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {webBridge} from '../hosting/mcp-download.mjs';

const url='https://www.nebulaspacesystems.com';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function download(name,limit){
  const response=await fetch(url+'/'+name,{redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(15000)});
  assert.equal(response.status,200,'Unexpected response for '+name);
  const bytes=Buffer.alloc(limit);
  let offset=0;
  for await(const part of response.body){
    assert.ok(offset+part.byteLength<=limit,'Unexpected size for '+name);
    bytes.set(part,offset);offset+=part.byteLength;
  }
  return bytes.subarray(0,offset);
}
export async function productionBridge(){
  assert.equal(process.env.NEBULA_SCIENCE_LIVE,'yes','Live science verification is opt-in');
  const expected=Buffer.from(await webBridge());
  const digest=hash(expected);
  const published=await download('nebula-mcp.sha256',128);
  assert.equal(published.toString('utf8').trim(),digest+'  nebula-mcp.mjs','Published checksum differs from this checkout');
  const bridge=await download('nebula-mcp.mjs',expected.length);
  assert.equal(hash(bridge),digest,'Download differs from this checkout');
  assert.ok(expected.equals(bridge),'Bridge byte mismatch');
  const cache=resolve('.orbital-cache');
  await mkdir(cache,{recursive:true});
  const temp=await mkdtemp(join(cache,'science-mcp-'));
  // agent-client starts its sibling bridge.mjs as a process on an unused port.
  const entry=join(temp,'agent-client.mjs'),file=join(temp,'bridge.mjs');
  const close=async()=>{
    for(const path of [entry,file])await unlink(path).catch(e=>{if(e.code!=='ENOENT')throw e});
    await rmdir(temp);
  };
  try{
    const options={flag:'wx',mode:0o600};
    await writeFile(file,bridge,options);
    await writeFile(entry,await readFile(new URL('../agent-client.mjs',import.meta.url)),options);
    const {openAutomation}=await import(pathToFileURL(entry).href);
    console.log('Verified production bridge',url,digest);
    return {url,openAutomation,close};
  }catch(e){await close();throw e}
}
