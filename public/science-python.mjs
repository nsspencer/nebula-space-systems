// The studio owns all authorization, input projection, jobs and persistence.
// The broker isolates each explicitly approved run, including its ordered pages.
import {incrementalSha256,localSha256} from './local-sha256.mjs';
import {deviceBudget} from './compute-queue.mjs';
import {scheduleJob,getCompute} from './compute-settings.mjs';
import {sciencePack,scienceDigest,scienceFrameHash} from './science-python-lock.mjs';
import {pythonWorker} from './science-python-worker.mjs';

const MiB=1024*1024,encode=new TextEncoder();
const source=pythonWorker.toString().replaceAll('\r\n','\n');
const bootstrap=localSha256(encode.encode([scienceDigest,scienceFrameHash,source,boundPythonMemory.toString(),moduleBlob.toString()]
  .join('\n').replaceAll('\r\n','\n')));
const invalid=(message,code='INVALID_PYTHON')=>Object.assign(Error(message),{code});
function positive(x,name,max=Number.MAX_SAFE_INTEGER){
  if(!Number.isSafeInteger(x)||x<=0||x>max)throw invalid('Invalid '+name);
  return x;
}
function selected(packages){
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
function prepare({source,packages,inputs={},parameters={},seed=0,outputBytes=8*MiB,timeoutMs=60000,memoryMiB,
  automaticMemory=false},stream=false,projectedBytes=0,retainPack=false){
  if(typeof source!=='string'||!source.trim())throw invalid('Provide Python source defining analyze(inputs, parameters).');
  if(!Number.isSafeInteger(seed)||seed<0||seed>4294967295)throw invalid('Seed must be an unsigned 32-bit integer.');
  positive(timeoutMs,'timeout in milliseconds',2147483647);
  positive(outputBytes,'output byte budget');
  const environment=scienceEnvironment(packages);
  const payload=JSON.stringify({source,inputs,parameters,seed,packages:Object.keys(environment.packages)},(key,value)=>{
    if(typeof value==='number'&&!Number.isFinite(value))throw invalid('Use explicit missing or excluded quality flags.');
    return value;
  });
  const inputBytes=encode.encode(payload).byteLength+projectedBytes;
  const wheels=environment.downloadBytes;
  // Reserve some headroom for differently sized pages before the worker starts.
  const capacity=stream?Math.max(MiB,inputBytes*2):inputBytes;
  const native=96+Math.ceil((wheels*2+capacity*8+outputBytes*6)/MiB);
  const overhead=64+Math.ceil((wheels*(retainPack?3:2)+capacity*4+outputBytes*3)/MiB);
  const required=native+overhead;
  const settings=getCompute(),available=deviceBudget(settings).memoryMiB;
  const requested=automaticMemory?required+settings.scratchMiB:memoryMiB??required;
  const budget=Math.min(available,requested,positive(memoryMiB??requested,'memory allowance in MiB'));
  const estimate={memoryMiB:required,availableMiB:available,budgetMiB:budget,wasmMiB:Math.min(4096,budget-overhead),
    inputBytes,downloadBytes:wheels,outputBytes,timeoutMs};
  return {environment,payload,estimate,native,overhead,seed};
}
// For the consent prompt approximate JSON transfer size from binary pages.
// Admission repeats this check using actual serialized inputs before startup.
export function estimatePython(args){return prepare(args,args.count>1,(args.inputBytes??0)*3,args.cases>1).estimate}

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
async function loadAsset({name,size,sha256},signal){
  const url=new URL('./science-python/'+name,import.meta.url);
  const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',mode:'same-origin',
    redirect:'error',cache:'force-cache',signal});
  if(!response.ok)throw invalid('Missing pinned Python asset '+name+'.','PYTHON_ASSET');
  const value=new Uint8Array(size);
  let i=0;
  const reader=response.body.getReader();
  try{
    for(;;){
      const part=await reader.read();
      if(part.done)break;
      if(i+part.value.byteLength>size)throw invalid('Oversized Python asset.','PYTHON_ASSET');
      value.set(part.value,i);i+=part.value.byteLength;
    }
  }finally{await reader.cancel().catch(()=>{})}
  let actual;
  if(globalThis.crypto?.subtle){
    actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',value)),b=>b.toString(16).padStart(2,'0')).join('');
  }else{
    // HTTP on a trusted disconnected LAN may lack SubtleCrypto.
    const hash=incrementalSha256();
    let last=performance.now();
    for(let start=0;start<size;start+=262144){
      signal.throwIfAborted();
      hash.update(value.subarray(start,start+262144));
      if(performance.now()-last>8){
        await new Promise(resolve=>setTimeout(resolve,0));
        last=performance.now();
      }
    }
    actual=hash.digest();
  }
  if(i!==size||actual!==sha256)throw invalid('Failed Python asset integrity check.','PYTHON_ASSET');
  return value.buffer;
}
function moduleBlob(files){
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
function isolate(request,signal,progress,count,advance){
  signal.throwIfAborted();
  const frame=document.createElement('iframe'),{port1,port2}=new MessageChannel();
  frame.hidden=true;
  frame.setAttribute('sandbox','allow-scripts');
  frame.title='Isolated scientific calculation';
  frame.referrerPolicy='no-referrer';
  frame.src='/science-python-frame';
  return new Promise((resolve,reject)=>{
    let state='ready',remaining=request.limit,waiting=count,stopped=false;
    const close=()=>{
      stopped=true;
      signal.removeEventListener('abort',stop);
      port1.close();port2.close();frame.remove();
    };
    const fail=reason=>{
      if(stopped)return;
      stopped=true;
      const finish=()=>{close();reject(reason)};
      if(state==='ready'||waiting===0){finish();return}
      // Keep the compute reservation while the relay terminates its worker.
      // A stalled frame has a short deadline before forced teardown.
      const timeout=setTimeout(finish,300);
      port1.onmessage=({data})=>{
        if(data?.error||data?.data instanceof ArrayBuffer&&--waiting===0){
          clearTimeout(timeout);finish();
        }
      };
      port1.postMessage('stop');
    };
    const stop=()=>fail(signal.reason);
    signal.addEventListener('abort',stop,{once:true});
    frame.onerror=()=>fail(invalid('Python frame blocked. Check the offline bundle and CSP.','PYTHON_SANDBOX'));
    frame.onload=()=>{
      if(!frame.isConnected)return;
      frame.contentWindow.postMessage('nebula-science-1','*',[port2]);
    };
    port1.onmessageerror=()=>fail(invalid('Invalid sandbox response.','PYTHON_SANDBOX'));
    port1.onmessage=async({data})=>{
      try{
        signal.throwIfAborted();
        if(data===state&&state==='ready'){
          state='isolated';
          const module=moduleBlob(request.files);
          port1.postMessage({request,module,count,limit:request.limit},Object.values(request.files));
        }else if(data===state&&state==='isolated'){
          state='computing';progress(.52,'Starting Python');
        }else if(data===state&&state==='computing'){
          state='done';progress(.78,'Running analysis');
        }else if(typeof data?.error==='string'){
          waiting=0;
          throw invalid(data.error,state==='ready'?'PYTHON_SANDBOX':'PYTHON_EXECUTION');
        }
        else if(state==='done'&&data?.data instanceof ArrayBuffer&&data.data.byteLength<=remaining){
          waiting--;
          state='between';
          remaining-=data.data.byteLength;
          const raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.data),(key,value)=>{
            if(['__proto__','constructor','prototype'].includes(key)||typeof value==='number'&&!Number.isFinite(value))
              throw invalid('Unsupported Python output field.','PYTHON_OUTPUT');
            return value;
          });
          if(!raw?.outputs||typeof raw.outputs!=='object'||Array.isArray(raw.outputs)||
            typeof raw.log!=='string'||!Array.isArray(raw.warnings)||!raw.warnings.every(w=>typeof w==='string'))
            throw invalid('Invalid Python result envelope.','PYTHON_OUTPUT');
          const result={outputs:raw.outputs,log:raw.log,warnings:raw.warnings};
          if(advance){
            const payload=await advance(result,remaining);
            signal.throwIfAborted();
            if(stopped)return;
            if(payload!==null){
              state='done';
              port1.postMessage({payload,limit:remaining});
              return;
            }
          }
          close();resolve(advance?{count}:result);
        }else throw invalid('Unexpected Python worker event.','PYTHON_SANDBOX');
      }catch(e){fail(e)}
    };
    document.body.append(frame);
  });
}

let active=false;
export async function runPython(args,hooks={}){
  hooks.signal?.throwIfAborted();
  return executePython(prepare(args),hooks);
}

// Authorize every projected page against one human-reviewed manifest in the
// caller. A sweep may supply parameters per page. Nothing else can vary.
// The consumer must stage results privately until this promise succeeds.
export async function runPythonStream(args,batches,{count,caseSize=count,onBatch,...hooks}={}){
  positive(count,'batch count');
  positive(caseSize,'batches per independent case',count);
  if(count%caseSize)throw invalid('Incomplete Python case.');
  if(typeof onBatch!=='function')throw invalid('Streaming requires a batch consumer.');
  hooks.signal?.throwIfAborted();
  const base={source:args.source,packages:structuredClone(args.packages),parameters:structuredClone(args.parameters),
    seed:args.seed,timeoutMs:args.timeoutMs,outputBytes:args.outputBytes,memoryMiB:args.memoryMiB,
    automaticMemory:args.automaticMemory};
  const iterator=(async function*(){yield* batches})();
  const read=async index=>{
    const {value,done}=await iterator.next();
    if(done!==(index===count))throw invalid('The approved batch count changed.','DENIED');
    if(done)return null;
    if(!value?.inputs||Object.keys(value).some(k=>!['inputs','parameters'].includes(k)))
      throw invalid('Supply only approved inputs and parameters per batch.','DENIED');
    return prepare({...base,inputs:value.inputs,parameters:value.parameters??base.parameters},index===0&&count>1,0,count>caseSize);
  };
  try{
    return await executePython(await read(0),hooks,{count,caseSize,onBatch,read});
  }finally{await iterator.return()}
}

async function executePython(first,{authorize,signal,onProgress},stream){
  signal?.throwIfAborted();
  const {environment,payload,estimate,seed}=first;
  const count=stream?.count??1,caseSize=stream?.caseSize??1;
  const {budgetMiB,wasmMiB,timeoutMs,outputBytes}=estimate;
  if(estimate.memoryMiB>budgetMiB||wasmMiB<30)
    throw invalid('Python needs an estimated '+estimate.memoryMiB+' MiB. Available budget '+budgetMiB+' MiB. Reduce the batch or increase the approved allowance.','PYTHON_MEMORY');
  const approve=async(page,batchIndex,signal)=>{
    signal?.throwIfAborted();
    const ok=typeof authorize==='function'&&await authorize({...JSON.parse(page.payload),environment:structuredClone(environment),
      estimate:{...estimate,inputBytes:page.estimate.inputBytes},timeoutMs,outputBytes,memoryMiB:budgetMiB,batchIndex,count,caseSize});
    signal?.throwIfAborted();
    if(ok!==true)throw invalid('Running custom Python requires explicit approval.','DENIED');
  };
  await approve(first,0,signal);
  if(typeof document==='undefined'||!document.body||typeof MessageChannel!=='function'||typeof WebAssembly!=='object')
    throw invalid('This browser cannot isolate Python. Open saved results or use an authorized SDK.','PYTHON_SANDBOX');
  const controller=new AbortController();
  const cancel=()=>controller.abort(signal?.reason??new DOMException('Analysis cancelled.','AbortError'));
  signal?.addEventListener('abort',cancel,{once:true});
  const own=controller.signal;
  const execute=async()=>{
    own.throwIfAborted();
    if(active)throw invalid('A Python job is already running in this tab.','BUSY');
    const reservation=scheduleJob({label:'Scientific Python',desired:1,workerMiB:budgetMiB,cancel,releaseAfterTeardown:true});
    active=true;
    const progress=(fraction,stage)=>{reservation.progress(fraction);onProgress?.(fraction,stage)};
    const free=()=>reservation.release();
    own.addEventListener('abort',free,{once:true});
    let timer;
    try{
      progress(0,'Waiting for memory');
      await reservation.ready;
      own.removeEventListener('abort',free);
      own.throwIfAborted();
      timer=setTimeout(()=>controller.abort(invalid('Python exceeded the approved time budget.','PYTHON_TIMEOUT')),timeoutMs);
      const files={},names=selected(environment.packages);
      for(const [key,file] of names){
        progress(.03+.42*Object.keys(files).length/names.length,'Verifying '+key);
        files[key]=await loadAsset(file,own);
      }
      boundPythonMemory(files['pyodide.asm.wasm'],wasmMiB);
      let index=0,pending=payload,limit=outputBytes;
      const report=(f,label)=>count===caseSize?progress(f,label):
        progress(.45+.54*(index+f)/count,'Case '+(1+Math.floor(index/caseSize))+' of '+(count/caseSize)+' · '+label);
      const advance=stream&&async function(result,remaining){
        await stream.onBatch(result,index);
        own.throwIfAborted();
        index++;
        if(index<count&&remaining<=0)throw invalid('Combined Python output exceeds the approved byte budget.','OUTPUT_LIMIT');
        const next=await stream.read(index);
        own.throwIfAborted();
        if(!next){pending=null;return null}
        if(next.native>wasmMiB||next.overhead+wasmMiB>budgetMiB)
          throw invalid('This page exceeds the reserved memory. Use smaller pages.','PYTHON_MEMORY');
        await approve(next,index,own);
        if(index%caseSize===0){
          // Start a clean interpreter and PRNG state even if earlier code
          // changed Python builtins or native libraries. Never share user
          // memory across cases. The authenticated static pack stays here.
          pending=next.payload;
          limit=remaining;
          return null;
        }
        report(.78+.21*(index%caseSize)/caseSize,'Running batch '+(index+1)+' of '+count);
        return next.payload;
      };
      let result;
      do{
        const assets=index+caseSize===count?files:structuredClone(files);
        result=await isolate({files:assets,payload:pending,packages:Object.keys(environment.packages),seed,limit},
          own,report,caseSize,advance);
      }while(stream&&pending!==null);
      own.throwIfAborted();
      progress(1,'Python complete');
      return {...result,environment,...(stream&&{count})};
    }finally{
      active=false;clearTimeout(timer);
      own.removeEventListener('abort',free);free();
    }
  };
  try{
    if(globalThis.navigator?.locks)return await navigator.locks.request('nebula-science-runtime',{signal:own},execute);
    return await execute();
  }finally{signal?.removeEventListener('abort',cancel)}
}
