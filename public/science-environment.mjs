// Synchronous environment identity, shared between execution and Workbench
// freshness checks. Reading it performs no downloads, scheduling or execution.
// Preserve the exact bootstrap function source when moving these definitions.
import {localSha256} from './local-sha256.mjs';
import {scienceDigest} from './science-digest.mjs';
import {sciencePack,scienceDigest as packDigest,scienceFrameHash} from './science-python-lock.mjs';
import {pythonWorker} from './science-python-worker.mjs';
import {validateModules} from './science-modules.mjs';

const encode=new TextEncoder();
const source=pythonWorker.toString().replaceAll('\r\n','\n');
const bootstrap=localSha256(encode.encode([packDigest,scienceFrameHash,source,boundPythonMemory.toString(),moduleBlob.toString()]
  .join('\n').replaceAll('\r\n','\n')));
export const invalid=(message,code='INVALID_PYTHON')=>Object.assign(Error(message),{code});
export function positive(x,name,max=Number.MAX_SAFE_INTEGER){
  if(!Number.isSafeInteger(x)||x<=0||x>max)throw invalid('Invalid '+name);
  return x;
}
export function selected(packages){
  return Object.entries(sciencePack.files).filter(([key])=>!key.endsWith('.whl')||
    Object.keys(packages).some(name=>sciencePack.packages[name].file===key));
}
export function scienceEnvironment(packages=['numpy']){
  if(!Array.isArray(packages))throw invalid('Choose an array of package names.');
  const names=new Set(packages);
  for(const name of names){
    if(typeof name!=='string'||!Object.hasOwn(sciencePack.packages,name)){
      throw invalid('Unsupported Python dependency '+String(name).slice(0,120)+'. Available packages: '+
        Object.keys(sciencePack.packages).join(', ')+'.','UNSUPPORTED_DEPENDENCY');
    }
    for(const dep of sciencePack.packages[name].depends)names.add(dep);
  }
  const versions=Object.fromEntries([...names].sort().map(k=>[k,sciencePack.packages[k].version]));
  const downloadBytes=selected(versions).reduce((sum,[,f])=>sum+f.size,0);
  const digest=localSha256(encode.encode(bootstrap+'\n'+JSON.stringify(versions)));
  return {id:'pyodide-'+sciencePack.pyodide,python:sciencePack.python,packages:versions,digest,downloadBytes};
}

// Pin the maximum of Pyodide's *own* WebAssembly.Memory before instantiation.
// The shipped 314.0.8 binary declares one private memory of 480..65536 pages.
// Fail closed on a changed layout. JS heap and browser overhead are estimates.
export function boundPythonMemory(buffer,mib){
  positive(mib,'Wasm memory budget',4096);
  const bytes=new Uint8Array(buffer);
  const descriptor=[5,7,1,1,224,3,128,128,4];
  if(mib<30||descriptor.some((n,i)=>bytes[37471+i]!==n))
    throw invalid('Unsupported Wasm memory layout or insufficient memory.','PYTHON_MEMORY');
  const pages=mib*16;
  // A three-byte unsigned LEB128 preserves the section and relocation offsets.
  bytes.set([128|(pages&127),128|((pages>>>7)&127),pages>>>14],37477);
}
export function moduleBlob(files){
  const decode=new TextDecoder('utf-8',{fatal:true});
  const js=decode.decode(files['pyodide.mjs']),asm=decode.decode(files['pyodide.asm.mjs']);
  delete files['pyodide.mjs'];delete files['pyodide.asm.mjs'];
  const loader=js.match(/export\{(\w+) as loadPyodide,/);
  const factory=asm.match(/export default (\w+);/);
  if(!loader||!factory)throw invalid('Unsupported Python boot module.','PYTHON_ASSET');
  // No user text, inputs or parameters enter this module.
  // A classic Blob worker also works in opaque frames where a module fetch
  // of the same Blob requires a non-opaque CORS origin.
  return new Blob(['(()=>{\n',asm.replaceAll('import.meta.url','location.href').replace(/export default \w+;/,''),
    '\n',js.slice(0,loader.index),'\n;(',source,')(',loader[1],',',factory[1],');\n})();'],{type:'text/javascript'});
}

const native=Object.freeze({id:'report-transform-v1',digest:scienceDigest('report-transform-v1')});
export function environmentFor(d){
  if(!['transform','python'].includes(d.engine))
    throw Object.assign(Error('External definitions run only through the authorized local SDK.'),{code:'EXTERNAL_REQUIRED'});
  const environment=d.engine==='transform'?native:scienceEnvironment(d.packages);
  if(d.library!==undefined){
    validateModules(d);
    const lock=d.library?.lock,versions=lock?.packages;
    const same=lock?.id===environment.id&&lock?.digest===environment.digest;
    const resolved=d.engine==='transform'||lock?.python===environment.python&&versions&&
      typeof versions==='object'&&!Array.isArray(versions)&&
      Object.keys(versions).length===Object.keys(environment.packages).length&&
      Object.entries(environment.packages).every(([id,v])=>Object.hasOwn(versions,id)&&versions[id]===v);
    if(!same||!resolved)throw Object.assign(invalid('The library runtime or package versions differ from this Studio.',
      'ENVIRONMENT_MISMATCH'),{path:'library.lock',hint:'Open saved results or review a new package version with a compatible environment lock.'});
  }
  return environment;
}
export function freshness(key){
  return {requestKey:r=>{
    const k=key(r);
    return k?scienceDigest(k):null;
  },environmentKey:d=>{
    try{return environmentFor(d).digest}catch{return null}
  }};
}
