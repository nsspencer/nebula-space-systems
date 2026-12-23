import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAutomationSession} from '../public/automation-session.mjs';
import {chunkFor,readChunks} from '../public/automation-reports.mjs';
import {summarize} from '../public/automation-query.mjs';
import {automationTools} from '../public/automation-tools.mjs';
import {webBridge} from '../hosting/mcp-download.mjs';
import {plotSeries} from '../public/agent-render.mjs';
import {renderPlan} from '../public/agent-camera.mjs';
import {screenOrbit} from '../public/automation-physics.mjs';
import * as lib from 'satellite.js';
import {unitCatalog} from '../public/command-catalog.mjs';
import {checkArguments,definition} from '../public/automation-tools.mjs';

const grants=['read','write','run'];
test('J2 arcs flag incomplete times and never pass Kepler-only conservation gates',()=>{
  const start=Date.UTC(2026,11,13),record=['3000000701','Test',start,15,.001,53,0,0,0];
  record[16]={kind:'ideal',propagator:'j2',start,end:start+30000};
  const result=screenOrbit({record,start,end:start+60000,stepMs:15000,args:{vehicle:'sat:'+record[0]}},lib);
  assert.equal(result.sampledStates,5);
  assert.equal(result.valid,3);
  assert.deepEqual(result.checks.map(c=>c.state),['fail','fail','unavailable','unavailable','unavailable']);
});
test('engineering metadata preserves electrical dimensions, fields and reusable command inputs',async()=>{
  assert.deepEqual(unitCatalog().find(x=>x.unit==='nT').dimensions,{kg:1,s:-2,A:-1});
  checkArguments(definition('of_commands'),{mode:'preview',document:{version:1,commands:[],request:null}});
  checkArguments(definition('of_commands'),{mode:'preview',document:{version:1,commands:[],args:{time:10},request:{id:'el',time:{$param:'time'}}}});
  const s=createAutomationSession({grants,worker:async()=>({total:0,table:{columns:[{id:'v',unit:'km/s',frame:'GCRF'}]}})});
  const job=(await s.call('of_run',{request:{id:'test'}})).data.id;
  await s.call('of_wait',{job});
  const field=(await s.call('of_results',{job})).data.summary.table.columns[0];
  assert.deepEqual(field,{id:'v',unit:'km/s',frame:'GCRF',dimensions:{m:1,s:-1},baseScale:1000});
  s.close();
});
test('a timed-out run stays addressable, cancelled waits detach, and the remaining waiter gets the right page',async()=>{
  let release;
  const s=createAutomationSession({grants,worker:async(data,signal,send)=>{
    await new Promise(resolve=>{release=resolve});
    signal.throwIfAborted();
    send({chunk:{blob:new Blob([JSON.stringify([{v:10},{v:20}])]),offset:0,count:2},total:2,progress:1});
    return {total:2,table:{columns:[{id:'v',unit:'km/s'}]}};
  }});
  try{
    const first=await s.call('of_run',{request:{id:'test'},previewRows:1,timeoutMs:0});
    assert.equal(first.data.state,'running');
    assert.equal(first.data.preview,undefined);
    const job=first.data.id,owner=new AbortController();
    const wait=s.call('of_wait',{job,previewRows:1},{signal:owner.signal});
    const other=s.call('of_wait',{job,previewRows:1});
    owner.abort();
    assert.equal((await wait).ok,false);
    assert.equal((await s.call('of_status',{compact:true})).data.jobs[0].state,'running');
    release();
    const {data}=await other;
    assert.equal(data.state,'complete');
    assert.deepEqual(data.preview.rows,[{v:10}]);
    assert.equal(data.preview.next,1);
    assert.equal(data.preview.summary.table.columns[0].unit,'km/s');
    assert.deepEqual((await s.call('of_results',{job,offset:data.preview.next})).data.rows,[{v:20}]);
  }finally{s.close()}
});
test('an aborted request cannot leave an undelivered background job running',async()=>{
  const owner=new AbortController();
  const s=createAutomationSession({grants,worker:async(data,signal)=>{
    owner.abort();
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
    signal.throwIfAborted();
  }});
  try{
    const response=await s.call('of_run',{request:{id:'discarded'}},{signal:owner.signal});
    assert.equal(response.ok,false);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal((await s.call('of_status')).data.jobs[0].state,'cancelled');
  }finally{s.close()}
});
test('standalone contains the current generated result schemas and no local import',async()=>{
  const download=await webBridge();
  assert.ok(download.includes(JSON.stringify(automationTools())));
  assert.doesNotMatch(download,/^import .*from ['"]\.\//m);
  for(const t of automationTools()){
    assert.equal(t.outputSchema.type,'object');
    assert.equal(t.outputSchema.oneOf[0].properties.ok.const,true);
    assert.ok(t.outputSchema.oneOf[1].properties.error.properties.hint);
  }
});
test('operator pause, branch context, duplicate prevention and recovery without permission inheritance',async()=>{
  const s=createAutomationSession({grants}),status=await s.call('of_status');
  const options={requestKey:'case-1'},input={name:'Recovery',revision:status.revision,start:1000,end:101000};
  assert.ok((await s.call('of_new',input,options)).ok);
  assert.equal((await s.call('of_new',input,options)).error.code,'ALREADY_APPLIED');
  assert.equal((await s.call('of_new',{...input,name:'other'},options)).error.code,'KEY_CONFLICT');
  const {revision,retries}=s.inspectLocal();
  assert.equal(s.inspectLocal(false).retries,undefined);
  s.setPaused(true);
  const edit={revision,objective:'Determine coverage',assumptions:['Fixed attitude']};
  assert.equal((await s.call('of_session',edit)).error.code,'PAUSED');
  s.setPaused(false);
  assert.ok((await s.call('of_session',edit)).ok);
  const {context}= (await s.call('of_status')).data;
  assert.equal(context.objective,edit.objective);
  const initial=s.snapshot();
  s.close();
  const r=createAutomationSession({initial,context,retries,restoredRevision:revision});
  assert.equal((await r.call('of_session',edit)).error.code,'DENIED');
  assert.equal((await r.call('of_new',input,options)).error.code,'DENIED');
  assert.equal((await r.call('of_status')).revision,revision);
  r.close();
  const same=createAutomationSession({initial,context,retries,restoredRevision:revision,grants});
  assert.equal((await same.call('of_new',input,options)).error.code,'ALREADY_APPLIED');
  same.close();
});
const input={table:{time:'t',columns:[{id:'t',type:'time'},{id:'v',type:'number',unit:'km',frame:'ITRF'},{id:'ref',type:'number',unit:'km',frame:'ITRF'}]},
  total:6,chunks:[chunkFor([[1,2,2],[1001,99,99],[2001,5,5]],0,[{},{v:'excluded'},{}]),
    chunkFor([{t:3001,v:null,ref:6},{t:4001,v:10,ref:10},{t:7001,v:4,ref:3}],3)]};
test('plot bins respect quality flags, gaps and export permissions',async()=>{
  const series=await plotSeries(input,{column:'v'},5,{start:1,end:7001});
  assert.equal(series.high,10);
  assert.equal(series.missing,2);
  assert.equal(series.bins[0].first,0);
  assert.equal(series.bins.at(-1).last,2);
  const session=createAutomationSession({grants});
  assert.equal((await session.call('of_render',{mode:'start'})).error.code,'DENIED');
  assert.throws(()=>renderPlan(session.snapshot(),{views:[{projection:'plot'}]}),/job/);
  session.close();
});
test('exact statistics honor quality, downsampling preserves extrema and flags incomplete reference evidence',async()=>{
  const args={column:'v',percentiles:[0,50,95,100],buckets:2,reference:'ref',tolerance:2,minimum:1,maximum:10,sigma:.1,maxStepSeconds:2,unit:'km',frame:'TEME'};
  const chunks=[],request={source:input,args,compute:{scratchMiB:1},validate:true};
  const {stats,checks}=await summarize(request,msg=>{if(msg.chunk)chunks.push(msg.chunk)});
  assert.deepEqual(stats.percentiles.map(x=>x.value),[2,4.5,9.25,10]);
  assert.equal(stats.mean,5.25);assert.equal(stats.excluded,1);assert.equal(stats.missing,1);
  assert.deepEqual(checks.map(c=>c.state),['fail','pass','fail','pass','fail','fail','unavailable']);
  const rows=[];
  for await(const page of readChunks({chunks}))rows.push(...page.rows);
  assert.deepEqual(rows.map(r=>r.index),[0,2,4,5]);
  await assert.rejects(summarize({...request,compute:{scratchMiB:0}}),/scratchMiB/);
  await assert.rejects(summarize({...request,args:{...args,reference:'v'}}),/distinct/);
});
test('partial results and native wait progress preserve running job ownership',async()=>{
  let release;
  const s=createAutomationSession({grants,worker:async(data,signal,send)=>{
    send({progress:.5,chunk:chunkFor([[4]],0),total:2});
    await new Promise(resolve=>{release=resolve});
    send({progress:1,chunk:chunkFor([[5]],1),total:2});
    return {total:2};
  }});
  const job=(await s.call('of_run',{request:{id:'synthetic'}})).data.id;
  const partial=await s.call('of_results',{job,partial:true});
  assert.deepEqual(partial.data.rows,[[4]]);assert.equal(partial.data.partial,true);
  const progress=[];
  const waited=await s.call('of_wait',{job,timeoutMs:1000},{onProgress:m=>{progress.push(m.progress);release()}});
  assert.equal(waited.data.state,'complete');
  assert.deepEqual(progress,[.5]);
  assert.equal((await s.call('of_results',{job})).data.total,2);s.close();
});
