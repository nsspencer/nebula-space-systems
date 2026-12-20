import assert from 'node:assert/strict';
import test from 'node:test';
import {Worker as Thread} from 'node:worker_threads';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {engineeringFixture} from '../public/engineering-mission.mjs';
import {runComparison} from '../public/engineering-trades.mjs';
import {createBatch} from '../public/engineering-batch.mjs';

// Exercise the browser worker entry in independent JS threads. Only the
// browser message surface and the satellite asset URL are adapted here.
const entry=new URL('../public/engineering-worker.mjs',import.meta.url).href;
const adapter=`
  const {parentPort,workerData}=require('node:worker_threads');
  const {registerHooks}=require('node:module');
  registerHooks({resolve(specifier,ctx,next){
    if(specifier==='/assets/satellite.mjs')return {shortCircuit:true,url:workerData.satellite};
    return next(specifier,ctx);
  }});
  global.self={postMessage:data=>parentPort.postMessage(data)};
  import(workerData.entry).then(()=>parentPort.on('message',data=>self.onmessage({data})));
`;
class BrowserWorker {
  static all=[];
  constructor(path='/engineering-worker.mjs',opts={type:'module'}){
    assert.equal(path,'/engineering-worker.mjs');assert.equal(opts.type,'module');
    this.sent=[];this.stopped=false;
    BrowserWorker.all.push(this);
    this.thread=new Thread(adapter,{eval:true,workerData:{entry,satellite:import.meta.resolve('satellite.js')}});
    this.thread.on('message',data=>this.onmessage?.({data}));
    this.thread.on('error',e=>this.onerror?.(e));
  }
  postMessage(data){
    if('batchIndex' in data)this.sent.push(data.batchIndex);
    this.thread.postMessage(data);
  }
  terminate(){this.stopped=true;this.thread.terminate();}
}
function install(t){
  const original=globalThis.Worker;
  globalThis.Worker=BrowserWorker;BrowserWorker.all=[];
  t.after(()=>{
    for(const w of BrowserWorker.all)if(!w.stopped)w.terminate();
    if(original==null)delete globalThis.Worker;else globalThis.Worker=original;
  });
}
function study(parallelism=2){
  const project=pntExample(),config=engineeringFixture(project);
  config.operations.timing.durationS=150;
  config.study.alternatives=config.study.alternatives.slice(0,2);
  config.study.uncertainties[0].enabled=true;
  config.study.objective='clockP95Ns';
  Object.assign(config.study,{parallelism,draws:3});
  return {project,config};
}
function run(options){
  return new Promise((resolve,reject)=>{
    const batch=createBatch({...options,done:data=>resolve({data,batch}),fail:reject});
  });
}
test('Sequential, warm and concurrent Meridian batches reproduce the synchronous paired draw order',{timeout:30000},async t=>{
  install(t);
  for(const n of [1,3]){
    const opts=study(n),serial=runComparison(opts.project,opts.config,lib);
    const warm=new BrowserWorker(),prior=warm.onerror=()=>{},events=[];
    const {data,batch}=await run({...opts,engine:warm,progress:x=>events.push(x)});
    assert.deepEqual(data,serial);assert.equal(events.length,9);
    assert.deepEqual(events.map(p=>p.progress),Array.from({length:9},(_,i)=>(i+1)/9));
    assert.equal(warm.stopped,false);assert.equal(warm.onmessage,null);assert.equal(warm.onerror,prior);
    assert.ok(BrowserWorker.all.every(w=>w===warm||w.stopped));
    assert.equal(batch.snapshot().completed,9);
    const again=await run({...opts,engine:warm});
    assert.deepEqual(again.data,serial);warm.terminate();
  }
});
test('Interrupted trials resume once per missing index and a complete snapshot starts no new workers',{timeout:30000},async t=>{
  install(t);
  const opts=study(),serial=runComparison(opts.project,opts.config,lib);
  const restore=await new Promise((resolve,reject)=>{
    const batch=createBatch({...opts,progress:p=>{
      if(p.completed!==3)return;
      batch.cancel();batch.cancel();
      const saved=batch.snapshot(),ref=batch.snapshot();
      saved.rows[0].trial.pass=!saved.rows[0].trial.pass;
      assert.notDeepEqual(saved,ref);
      resolve(structuredClone(ref));
    },done:()=>reject(Error('Batch finished despite cancellation.')),fail:reject});
  });
  assert.ok(BrowserWorker.all.every(w=>w.stopped));assert.equal(restore.rows.length,3);
  BrowserWorker.all=[];
  // Reverse the completed subset to simulate arbitrary completion order.
  restore.rows.reverse();
  const {data,batch}=await run({...opts,restore});
  assert.deepEqual(data,serial);
  const sent=BrowserWorker.all.flatMap(w=>w.sent);
  assert.equal(sent.length,6);assert.equal(new Set(sent).size,6);
  assert.ok(restore.rows.every(r=>!sent.includes(r.index)));
  const size=BrowserWorker.all.length;
  assert.deepEqual((await run({...opts,restore:batch.snapshot()})).data,serial);
  assert.equal(BrowserWorker.all.length,size);
});
test('Duplicate, altered and incompatible checkpoints fail before work is dispatched',{timeout:30000},async t=>{
  install(t);
  const opts=study(),{batch}=await run(opts),size=BrowserWorker.all.length;
  const bad=batch.snapshot();bad.rows[0]=bad.rows[1];
  await assert.rejects(run({...opts,restore:bad}),/Duplicate/);
  const wrong=batch.snapshot();wrong.rows[0].trial.design='Unrelated';
  await assert.rejects(run({...opts,restore:wrong}),/Mismatched/);
  opts.config.signals.clock.seed++;
  await assert.rejects(run({...opts,restore:batch.snapshot()}),/does not match/);
  opts.config.study.parallelism=1.5;
  await assert.rejects(run(opts),/positive whole/);
  assert.equal(BrowserWorker.all.length,size);
});
test('Worker faults and malformed messages retire the pool, retaining earlier completed trials',async()=>{
  for(const msg of [{error:'failure'},{index:52},{index:0}]){
    const opts=study(1);
    const engine={
      postMessage(data){
        if(!('batchIndex' in data))return;
        const answer=data.batchIndex?msg:{index:0,trial:{design:'Reference',trial:1,objective:10,pass:true}};
        queueMicrotask(()=>this.onmessage({data:answer}));
      },
      terminate(){this.stopped=true;}
    };
    await new Promise((resolve,reject)=>{
      const b=createBatch({...opts,engine,done:reject,fail:e=>{
        assert.match(e.message,/failure|Unexpected/);assert.ok(engine.stopped);
        assert.equal(b.snapshot().completed,1);resolve();
      }});
    });
  }
});
