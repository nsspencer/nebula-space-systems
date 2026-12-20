import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {downloadCursor,writeReport,resultCsv} from '../public/report-download.mjs';
const job=(input={})=>({controller:new AbortController(),input});
const makeCursor=(n=107,k=11)=>downloadCursor({total:n,id:'abc',revision:'v1'},'csv',k,{type:'report'});
const page=async(owner,{offset,count})=>{
  const size=Math.min(count,owner.total-offset);
  return {offset,next:offset+size<owner.total?offset+size:null,total:owner.total,summary:{keys:['i','note']},
    rows:Array.from({length:size},(_,i)=>({i:i+offset,note:'a'.repeat(18000)}))};
};
const encode=record=>new TextEncoder().encode(resultCsv(record));
test('streaming applies backpressure and resumes at the next unread record with a verified multi-Blob digest',async()=>{
  let outstanding=0,peak=0,closed=0;
  const offsets=[],cursor=makeCursor();
  const read=(owner,p)=>{outstanding++;peak=Math.max(peak,outstanding);offsets.push(p.offset);return page(owner,p)};
  const formatter=()=>({async encode(r){await Promise.resolve();outstanding--;return encode(r)},close(){closed++}});
  const left=job({pauseAfter:21}),right=job();
  assert.deepEqual(await writeReport(left,cursor,read,undefined,formatter),{paused:true});
  assert.equal(left.cursor.next,22);
  const ready=await writeReport(right,left.cursor,read,undefined,formatter);
  assert.equal(peak,1);assert.equal(closed,2);
  assert.deepEqual(offsets,[0,11,22,33,44,55,66,77,88,99]);
  const expected=encode({...await page(cursor.owner,{offset:0,count:107}),job:cursor.header});
  assert.equal(ready.sha256,createHash('sha256').update(expected).digest('hex'));
  assert.equal(ready.bytes,expected.length);
  assert.equal(right.artifact.blob.size,expected.length);
  assert.ok(Buffer.from(await right.artifact.blob.arrayBuffer()).equals(expected));
});
test('invalid continuations and cancelled reads close the formatter without publishing partial files',async()=>{
  for(const mutate of [p=>({...p,next:3}),p=>({...p,total:0}),p=>({...p,rows:[],next:0}),p=>({...p,offset:1}),p=>({...p,next:null}),null]){
    const j=job();let closed=false;
    await assert.rejects(writeReport(j,makeCursor(),async(...args)=>{
      const r=await page(...args);
      if(mutate)return mutate(r);
      j.controller.abort();return r;
    },undefined,()=>({encode,close(){closed=true}})),/changed|abort/i);
    assert.ok(closed);assert.equal(j.artifact,undefined);assert.equal(j.cursor,undefined);
  }
});
test('CSV respects typed column order, protects formula-like text and emits empty headers once',()=>{
  const base={summary:{table:{columns:[{id:'n'},{id:'note'}]}},job:{type:'data'}};
  assert.equal(resultCsv({...base,offset:0,rows:[]}),'"n","note"\r\n');
  assert.equal(resultCsv({...base,offset:1,rows:[{note:'=1+3',n:-5}]}),'-5,"\'=1+3"\r\n');
  assert.equal(resultCsv({...base,offset:1,rows:[[null,'a"b']]}),',"a""b"\r\n');
});
