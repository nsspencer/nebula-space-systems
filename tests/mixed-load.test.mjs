import test from 'node:test';
import assert from 'node:assert/strict';
import {frameStats,runMixed,simultaneousStats} from '../public/mixed-load.mjs';

test('estimated missed refreshes honor the selected display rate',()=>{
  const frames=[0,16.65,33.4,83.4,100];
  assert.deepEqual(frameStats(frames,60,[]),{frames:5,estimatedMissed:2,inputs:0,p95InputMs:null});
  assert.equal(frameStats(frames,120,[]).estimatedMissed,8);
});
test('input delay uses nearest rank, leaves raw samples intact',()=>{
  const events=[500,...Array.from({length:19},(_,i)=>i+0.01)];
  assert.equal(frameStats([],60,events).p95InputMs,18);
  assert.equal(events[0],500);
});
test('concurrency uses worker intervals and event creation across delayed delivery',()=>{
  const grid={startedAt:5,finishedAt:30},arc={startedAt:12,finishedAt:70};
  const events=[{at:11,lag:4},{at:12,lag:1},{at:29,lag:94},{at:30,lag:200}];
  const heaps=[{at:11,bytes:9*1048576},{at:18,bytes:2*1048576},{at:30,bytes:8*1048576}];
  assert.deepEqual(simultaneousStats(grid,arc,events,heaps),{
    overlap:true,overlapMs:18,concurrentInputs:2,concurrentP95InputMs:94,concurrentPeakPageHeapMiB:2});
  // Adjacent worker tasks can have both completion messages in the queue
  // without any concurrent calculation.
  assert.deepEqual(simultaneousStats({...grid,finishedAt:12},arc,events,heaps),{
    overlap:false,overlapMs:0,concurrentInputs:0,concurrentP95InputMs:null,concurrentPeakPageHeapMiB:null});
});
test('bad parameters, missing view and already aborted runs create no worker',async()=>{
  await assert.rejects(runMixed({days:0}),/positive/);
  await assert.rejects(runMixed({scenes:{panes:[{paused:true}]}}),/comparison/);
  await assert.rejects(runMixed({scenes:{panes:[{}]},signal:AbortSignal.abort()}),{name:'AbortError'});
});
