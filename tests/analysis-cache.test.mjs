import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeOrbit } from '../public/orbit-analysis.mjs';

test('timeline and analysis can reuse a complete solution without sharing mutable output or stale inputs', async t => {
  const original = globalThis.Worker;
  let workers=0;
  globalThis.Worker = class {
    constructor(){ workers++; }
    postMessage(){ this.onmessage({data:{result:{access:[{start:10}]}}}); }
    terminate(){}
  };
  t.after(()=>{ if (original) globalThis.Worker=original; else delete globalThis.Worker; });
  const record=['1','Survey',0,14];
  const site={latitude:0,longitude:10,heightKm:0};
  const call = (mask=5,signal)=>analyzeOrbit(record,site,0,{end:3600000,minElevation:mask,signal});
  (await call()).access[0].start=50;
  assert.equal((await call()).access[0].start,10);
  assert.equal(workers,1);
  await assert.rejects(call(5,AbortSignal.abort()),{name:'AbortError'});
  record[3]=15;
  await call();
  site.heightKm=.25;
  await call();
  await call(10);
  assert.equal(workers,4);
  record[16]={samples:Array(513)};
  await call(); await call();
  assert.equal(workers,6);
});
