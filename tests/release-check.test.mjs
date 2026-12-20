import test from 'node:test';
import assert from 'node:assert/strict';
import {timingSummary,gateStatus} from '../validation/release-metrics.mjs';
import {namedChoice} from './release-support.mjs';

test('nearest rank counts missing navigation samples separately',()=>{
  const rows=Array.from({length:20},(_,i)=>({readyMs:20-i}));
  rows.push({error:'timeout'},{domMs:400});
  assert.deepEqual(timingSummary(rows),{n:20,failed:2,p50ms:10,p95ms:19,maxMs:20});
  assert.deepEqual(timingSummary([]),{n:0,failed:0,p50ms:null,p95ms:null,maxMs:null});
});
test('diagnostic retry remains a failed release, timing is a separate signal',()=>{
  const gate=code=>({category:'gate',code});
  const timing={category:'timing',code:1};
  assert.equal(gateStatus([timing]),'not run');
  assert.equal(gateStatus([gate(0),timing]),'pass');
  assert.equal(gateStatus([gate(1),gate(0)]),'fail');
  assert.equal(gateStatus([gate(null)]),'fail');
});
test('trade field diagnostics identify renamed, inaccessible and ambiguous choices',async()=>{
  const fake=(count,label)=>({
    getByRole:()=>({count:async()=>count,innerText:async()=>label,allInnerTexts:async()=>[label]})
  });
  for(const [n,text] of [[0,'Mean anomaly'],[2,'Mean anomaly'],[1,'Anomaly']]){
    await assert.rejects(namedChoice(fake(n,text),/^Mean anomaly$/,'tide anomaly'),
      /Accessible trade field for "tide anomaly".*Visible choices/);
  }
  assert.ok(await namedChoice(fake(1,'Mean anomaly'),/^Mean anomaly$/,'tide anomaly'));
});
