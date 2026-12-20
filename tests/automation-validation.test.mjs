import test from 'node:test';
import assert from 'node:assert/strict';
import {executeControls} from '../public/automation-controls.mjs';
import {defaults} from '../public/validation-store.mjs';

const problem=(code,message,path)=>Object.assign(Error(message),{code,path});
const signal=new AbortController().signal;
const context={problem,signal,checkRevision(){},lookup(){return {}},completed(){return {}}};
const turn=()=>new Promise(resolve=>setImmediate(resolve));

test('profiles validate against the reference release and cannot silently schedule a check',async()=>{
  const input={...defaults(),selected:['frames'],auto:'repeat',minutes:120,keep:2};
  const saved=await executeControls({mode:'profile',profile:input},context);
  assert.deepEqual(saved,{...input,auto:'off'});
  for(const args of [
    {mode:'plan',profile:input,runs:3},
    {mode:'profile',profile:{...input,reference:'unknown'}},
    {mode:'plan',options:{keep:0}},{mode:'plan',options:{keep:31}},
    {mode:'plan',options:{auto:'repeat',minutes:10081},runs:2},
    {mode:'plan',options:{auto:'repeat',minutes:5.5},runs:2},
    {mode:'plan',options:{selected:['frames','frames']}},
    {mode:'plan',options:{limits:{'geometry.shape':1}}},
    {mode:'validation',options:{auto:'repeat'}},
    {mode:'gmat',baseline:'unrelated'},{mode:'history',job:'unrelated'},
    {mode:'profile',options:{selected:['frames'],limits:{'frames.typo':1}}}
  ])await assert.rejects(executeControls(args,context),{code:'INVALID_ARGUMENT'});
});

test('each repeat waits for the previous worker, skips hidden intervals and releases queued work on abort',async t=>{
  // The worker double exercises timing and retention only. The browser
  // harness checks the actual reference data and engine against Studio.
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1700000000000});
  const workers=[];
  const previous={document:globalThis.document,Worker:globalThis.Worker};
  const studio={hidden:false};
  globalThis.document={hidden:false,getElementById:key=>key==='studio'?studio:null};
  globalThis.Worker=class{
    postMessage(){workers.push(this)}
    terminate(){this.terminated=true}
    finish(){
      const row={id:'frames.position',suite:'frames',kind:'model',limit:1,unit:'m',peak:0,count:1,
        rms:0,median:0,points:[['fixture',1,1,0]]};
      this.onmessage({data:{kind:'result',rows:[row],suite:'frames',ms:2}});
      this.onmessage({data:{kind:'done'}});
    }
  };
  t.after(()=>{
    for(const [k,v] of Object.entries(previous))if(v===undefined)delete globalThis[k];else globalThis[k]=v;
  });
  const ctx={...context,begin(type,source,input,task,estimate,fields){
    const job={input,completed:0,chunks:[],controller:new AbortController(),...fields};
    job.done=task(job);
    return job;
  }};
  const job=await executeControls({mode:'plan',runs:3,
    options:{selected:['frames'],auto:'repeat',minutes:5,keep:1}},ctx);
  const interval=300000;
  t.mock.timers.tick(interval*2);
  await turn();
  assert.equal(workers.length,1);
  workers[0].finish();
  await turn();
  assert.equal(workers[0].terminated,true);
  assert.equal(job.validation.nextUTC,Date.now()+interval);
  globalThis.document.hidden=true;
  t.mock.timers.tick(interval);
  globalThis.document.hidden=false;
  studio.hidden=true;
  t.mock.timers.tick(interval);
  studio.hidden=false;
  t.mock.timers.tick(interval-1);
  await turn();
  assert.equal(workers.length,1);
  assert.equal(job.validation.skipped,2);
  t.mock.timers.tick(1);
  await turn();
  assert.equal(workers.length,2);
  workers[1].finish();
  await turn();
  assert.equal(job.validation.completed,2);
  assert.equal(job.validation.history.length,1);
  const abort=assert.rejects(job.done,{name:'AbortError'});
  job.controller.abort();
  await abort;
  t.mock.timers.tick(interval*4);
  await turn();
  assert.equal(workers.length,2);
  assert.equal(job.validation.nextUTC,null);
});
