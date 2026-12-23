import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {sciencePack,scienceDigest,scienceFrameHash,scienceFiles} from '../public/science-python-lock.mjs';
import {boundPythonMemory,estimatePython,runPython,runPythonStream,scienceEnvironment} from '../public/science-python.mjs';
import {localSha256} from '../public/local-sha256.mjs';
import {policies} from '../hosting/disconnected.mjs';
import {relay} from '../hosting/science-frame.mjs';
import {currentJobs,reserveJob} from '../public/compute-queue.mjs';
const dir='data/science-python/';
const hash=(bytes,format='hex')=>createHash('sha256').update(bytes).digest(format);
const source='def analyze(inputs, parameters): return {"value": 7}';

test('every prebuilt asset is immutable, available offline and has a matching package record',async()=>{
  assert.deepEqual((await readdir(dir)).sort(),scienceFiles.slice().sort());
  assert.equal(hash(JSON.stringify(sciencePack)),scienceDigest);
  const notices=await readFile(dir+'LICENSE.txt','utf8');
  assert.match(notices,/Mozilla Public License Version 2/);
  assert.match(notices,/PYTHON SOFTWARE FOUNDATION LICENSE/);
  for(const [label,entry] of Object.entries(sciencePack.files)){
    const bytes=await readFile(dir+entry.name);
    assert.equal(bytes.length,entry.size);
    assert.ok(bytes.length<25*1048576);
    assert.equal(hash(bytes),entry.sha256,label);
    assert.equal(entry.name,entry.sha256+'.bin');
    if(label.endsWith('.whl'))assert.ok(bytes.includes('.dist-info/licenses/LICENSE')||bytes.includes('.dist-info/LICENSE'),
      label+' retains a license in its ZIP directory');
    if(label==='pyodide.mjs')assert.equal(localSha256(bytes),entry.sha256,'LAN HTTP fallback');
  }
  const lock=JSON.parse(await readFile(dir+sciencePack.files['pyodide-lock.json'].name));
  for(const [name,entry] of Object.entries(sciencePack.packages)){
    assert.equal(lock.packages[name].version,entry.version);
    assert.equal(lock.packages[name].sha256,sciencePack.files[entry.file].sha256);
    assert.ok(notices.includes(name+' '+entry.version));
    assert.ok(notices.includes(sciencePack.files[entry.file].name));
  }
});

test('the loaded relay matches the trusted generator, its script hash and the offline CSP',async()=>{
  const html=(await readFile('public/science-python-frame.html','utf8')).replaceAll('\r\n','\n');
  const code=html.match(/<script>([\s\S]+?)<\/script>/)[1];
  assert.equal(code,'('+relay.toString().replaceAll('\r\n','\n')+')()');
  assert.equal('sha256-'+hash(code,'base64'),scienceFrameHash);
  assert.ok(html.includes("script-src '"+scienceFrameHash+"' 'wasm-unsafe-eval'"));
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(html.includes("worker-src blob:; connect-src 'none'"));
  const policy=policies(await readFile('public/index.html','utf8'),{allowSharing:false});
  assert.ok(policy.document.includes("'"+scienceFrameHash+"'"));
  assert.ok(policy.document.includes("frame-src 'self'"));
});

test('Wasm maximum is bounded and a changed layout fails closed',async()=>{
  const bytes=await readFile(dir+sciencePack.files['pyodide.asm.wasm'].name);
  const binary=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length);
  assert.throws(()=>boundPythonMemory(binary,29),{code:'PYTHON_MEMORY'});
  boundPythonMemory(binary,196);
  const memory=new Uint8Array(binary,37477,3);
  assert.equal((memory[0]&127)+((memory[1]&127)<<7)+(memory[2]<<14),196*16);
  assert.ok(WebAssembly.validate(binary));
  assert.throws(()=>boundPythonMemory(binary,200),{code:'PYTHON_MEMORY'});
  assert.throws(()=>boundPythonMemory(new ArrayBuffer(0),200),{code:'PYTHON_MEMORY'});
  assert.throws(()=>boundPythonMemory(binary,4097),{code:'INVALID_PYTHON'});
});

test('environment discovery and estimates work before a browser or worker exists',()=>{
  const minimal=scienceEnvironment([]);
  const all=scienceEnvironment(['pandas','scipy']);
  assert.equal(all.downloadBytes,35450034);
  assert.deepEqual(all,scienceEnvironment(['numpy','pandas','scipy','pandas']));
  assert.ok(minimal.downloadBytes<scienceEnvironment().downloadBytes);
  assert.ok(scienceEnvironment().downloadBytes<all.downloadBytes);
  assert.deepEqual(minimal.packages,{});
  assert.deepEqual(Object.keys(scienceEnvironment(['scipy']).packages),['numpy','scipy']);
  assert.equal(all.python,sciencePack.python);
  assert.notEqual(minimal.digest,all.digest);
  assert.notEqual(scienceEnvironment().digest,all.digest);
  assert.match(all.digest,/^[0-9a-f]{64}$/);
  assert.throws(()=>scienceEnvironment(['arbitrary.whl']),{code:'UNSUPPORTED_DEPENDENCY'});
  assert.throws(()=>scienceEnvironment(['__proto__']),{code:'UNSUPPORTED_DEPENDENCY'});
  const base=estimatePython({source});
  const full=estimatePython({source,count:3,packages:['scipy','pandas'],inputBytes:24});
  assert.ok(full.memoryMiB>base.memoryMiB);
  assert.equal(base.outputBytes,8*1048576);
  assert.equal(base.timeoutMs,60000);
  assert.equal(base.budgetMiB,base.memoryMiB);
  assert.equal(estimatePython({source,memoryMiB:768,automaticMemory:true}).budgetMiB,base.memoryMiB+32);
  assert.equal(estimatePython({source,memoryMiB:300,automaticMemory:true}).budgetMiB,300);
  assert.equal(estimatePython({source,memoryMiB:768}).budgetMiB,768);
  assert.ok(base.wasmMiB<base.budgetMiB);
  for(const bad of [{source:' '},{inputs:{series:[NaN]}},{parameters:{power:Infinity}},{seed:-1},{seed:2**32},
    {timeoutMs:2147483648},{outputBytes:0},{memoryMiB:-1},{timeoutMs:0}])
    assert.throws(()=>estimatePython({source,...bad}),{code:'INVALID_PYTHON'});
});

test('no implicit authorization or fallback to native Python and no unapproved stream reads',async()=>{
  await assert.rejects(runPython({source}),{code:'DENIED'});
  await assert.rejects(runPython({source},{authorize:async()=>1}),{code:'DENIED'});
  await assert.rejects(runPython({source},{authorize:()=>true}),{code:'PYTHON_SANDBOX'});
  await assert.rejects(runPython({source,memoryMiB:1},{authorize:()=>assert.fail()}),{code:'PYTHON_MEMORY'});
  await assert.rejects(runPython({source},{signal:AbortSignal.abort()}),{name:'AbortError'});
  await assert.rejects(runPythonStream({source},[],{count:0,onBatch(){}}),{code:'INVALID_PYTHON'});
  const options={count:2,onBatch:()=>assert.fail(),authorize:()=>assert.fail()};
  await assert.rejects(runPythonStream({source},[],options),{code:'DENIED'});
  await assert.rejects(runPythonStream({source},[{inputs:{},source:'changed'}],options),{code:'DENIED'});
  let closed=false,called=0;
  async function* batches(){
    try{
      yield {inputs:{n:0},parameters:{gain:1}};
      assert.fail('A second page was requested after denial');
    }finally{closed=true}
  }
  await assert.rejects(runPythonStream({source},batches(),{...options,authorize:plan=>{
    called++;
    assert.equal(plan.batchIndex,0);
    assert.equal(plan.count,2);
    assert.equal(plan.parameters.gain,1);
    assert.equal(plan.inputs.n,0);
    return false;
  }}),{code:'DENIED'});
  assert.equal(called,1);
  assert.equal(closed,true);
});

test('queue Stop holds active Python reservations through teardown and releases waiting ones',async()=>{
  let calls=0;
  const submit=(label,cancel=()=>{calls++})=>reserveJob({label,cancel,releaseAfterTeardown:true,workerMiB:200},
    {slots:2,memoryMiB:200});
  const owner=submit('Python'),queued=submit('Queued'),later=submit('Next');
  assert.equal(await owner.ready,1);
  queued.stop();
  assert.equal(await queued.ready,0);
  owner.stop();owner.stop();
  assert.equal(calls,2);
  assert.deepEqual(currentJobs().map(job=>job.slots),[1,0]);
  owner.release();
  assert.equal(await later.ready,1);
  later.release();
  const broken=submit('Exception',()=>{throw Error('cancel failed')});
  assert.equal(await broken.ready,1);
  assert.throws(()=>broken.stop(),/cancel failed/);
  assert.equal(currentJobs().length,0);
});
