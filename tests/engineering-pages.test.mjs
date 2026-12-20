import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import * as lib from 'satellite.js';
import {applyActions,createScenario} from '../analysis.mjs';
import {studyConfigCatalog} from '../public/specialist-config.mjs';
import {engineeringInputs,createBatch} from '../public/engineering-batch.mjs';
import {designCases,engineeringExperiment,summarizeStudy,runTrial} from '../public/engineering-trades.mjs';
import {engineeringTables} from '../public/automation-engineering.mjs';
import {createEngineeringPages,engineeringCheckpoint,readEngineeringCheckpoint} from '../public/engineering-pages.mjs';
import {channelUnits} from '../public/engineering-design.mjs';
import {setupCampaign} from './engineering-automation-case.mjs';

const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const json=x=>JSON.parse(JSON.stringify(x));
function fixture(draws){
  const {commands,scenario}=setupCampaign(studyConfigCatalog(),draws);
  const source=applyActions(createScenario({...scenario,lab:{},workspace:{}}),{version:1,commands}).project;
  const config=source.workspace.engineering,project=engineeringInputs(source,config);
  const designs=designCases(config),raw=[];
  for(let i=0;i<draws;i++)for(const d of designs)raw.push(runTrial(project,config,lib,d,i));
  const meta={kind:'engineering-study',version:1,hash:sha([project,config]),total:raw.length,completed:raw.length};
  const state=json({...meta,rows:raw.map((trial,index)=>({index,trial}))});
  return {config,project,raw,meta,state};
}
const envelope=state=>({schema:'orbital-field/engineering-checkpoint/1',state,sha256:sha(state)});
const batch=options=>new Promise((resolve,reject)=>createBatch({...options,done:resolve,fail:reject}));
async function materialize(tables){
  return Promise.all(tables.map(async({id,columns,rows,packed})=>{
    if(packed){
      rows=[];
      for(const {blob,count,offset} of packed.chunks){
        const page=JSON.parse(await blob.text());
        assert.equal(offset,rows.length);
        assert.equal(count,page.length);
        rows.push(...page);
      }
      assert.equal(rows.length,packed.total);
    }
    return {id,columns,rows};
  }));
}
test('Out-of-order trial completions preserve all seven native tables including typed dynamic fields',async()=>{
  const {config,project,raw}=fixture(9);
  // Include a failed draw with a null objective, missing gates and a
  // first-seen null custom channel. The full native path is the reference.
  for(const scenario of [raw,[{design:'Reference',trial:1,objective:null,status:'invalid',pass:false,
    feasible:false,reason:'Invalid observation',custom:null},...raw.slice(1).map(t=>({...t,custom:'sample'}))]]){
    const sink=createEngineeringPages(config.study),compact=[];
    for(let i=scenario.length-1;i>=0;i--)compact[i]=sink.accept(i,scenario[i]);
    assert.ok(compact.every(r=>!('_gates' in r)));
    const {tables,paging}=await sink.pack();
    const asTables=(rows,pages)=>engineeringTables({...summarizeStudy(config.study,rows),
      experiment:engineeringExperiment(config,project)},config,channelUnits,pages);
    const expected=asTables(scenario);
    assert.equal(expected.length,7);
    assert.deepEqual(json(await materialize(asTables(compact,tables))),json(expected));
    assert.equal(paging.raw.rows,scenario.length);
    assert.ok(paging.rankingBytes*10<paging.raw.bytes);
    assert.ok(paging.gates.pages>1);
  }
});

test('Paged checkpoints are byte-compatible with GUI snapshots and old one-line V1 files in both directions',async()=>{
  const {config,project,raw,meta,state}=fixture(5),sink=createEngineeringPages(config.study);
  for(const [index,r] of raw.entries())sink.accept(index,r);
  const exported=await engineeringCheckpoint(sink.snapshot(meta));
  const old=JSON.stringify(envelope(state));
  assert.equal(await exported.file.blob.text(),old);
  assert.equal(exported.sha256,sha(state));
  const gui=await batch({config,project,restore:JSON.parse(old).state});
  const read=await readEngineeringCheckpoint(new Blob([old]));
  const pages=createEngineeringPages(config.study,read.restore);
  const restored=await batch({config,project,restore:read.restore,sink:pages});
  assert.equal(read.sha256,exported.sha256);
  const {tables}=await pages.pack();
  const actual=await materialize(engineeringTables(restored,config,channelUnits,tables));
  assert.deepEqual(json(actual),json(engineeringTables(gui,config,channelUnits)));
  assert.equal((await engineeringCheckpoint(read.restore)).sha256,exported.sha256);
});

test('Streaming reader tolerates split UTF-8, quoted braces and sparse draws and rejects corrupted indices and hashes',async()=>{
  const {state}=fixture(2);
  state.rows.splice(1,1);state.completed--;
  state.rows[0].trial.reason=' 🛰️\n[}] "x" \\, {"index":8,"trial":{}},'.repeat(4700);
  const file=JSON.stringify(envelope(state));
  const read=await readEngineeringCheckpoint(new Blob([file]));
  const emitted=await engineeringCheckpoint(read.restore);
  assert.equal(await emitted.file.blob.text(),file);
  const invalid=json(state);
  invalid.rows[1].index=invalid.rows[0].index;
  for(const data of [JSON.stringify(envelope(invalid)),file.slice(0,-20),file.replace('Reference','Mismatch'),
    file.replace(']},"sha256"','],"unexpected":9},"sha256"'),
    file.replace(',"sha256"',',"extra":2,"sha256"').replace('"version":1','"version":2')]){
    await assert.rejects(readEngineeringCheckpoint(new Blob([data])));
  }
  await assert.rejects(readEngineeringCheckpoint(new Blob([file]),AbortSignal.abort()),{name:'AbortError'});
  await assert.rejects(engineeringCheckpoint(read.restore,AbortSignal.abort()),{name:'AbortError'});
});

test('Bounded page counters hold for 2,048 replayed native-width records and 22,528 verification rows',async()=>{
  const {config,raw}=fixture(1),sink=createEngineeringPages(config.study);
  const n=2048;
  for(let j=0;j<n;j++){
    const i=j^1;
    const result=sink.accept(i,{...raw[i%2],trial:Math.floor(i/2)+1});
    assert.ok(!('_gates' in result));
  }
  const {tables,paging}=await sink.pack();
  assert.equal(paging.raw.rows,n);
  assert.equal(paging.trials.rows,n);
  assert.equal(paging.gates.rows,n*11);
  for(const stats of [paging.raw,paging.trials,paging.gates]){
    assert.ok(stats.peakPageRows<=paging.pageRows);
    assert.ok(stats.peakPageBytes<=paging.pageBytes);
    assert.ok(stats.pages>=n/paging.pageRows);
  }
  for(const [key,{packed}] of Object.entries(tables)){
    assert.equal(packed.total,paging[key].rows);
    assert.equal(packed.chunks.reduce((n,p)=>n+p.blob.size,0),paging[key].bytes);
  }
  assert.ok(paging.rankingBytes*10<paging.raw.bytes);
  console.log('Engineering page counters',JSON.stringify(paging));
});

test('An oversized row occupies one standalone page without reducing the number of trials',async()=>{
  const {config,raw}=fixture(1),sink=createEngineeringPages(config.study);
  sink.accept(0,{...raw[0],detail:'x'.repeat(700000)});
  sink.accept(1,raw[1]);
  const {tables,paging}=await sink.pack();
  for(const stats of [paging.raw,paging.trials]){
    assert.equal(stats.rows,2);
    assert.equal(stats.pages,2);
    assert.equal(stats.peakPageRows,1);
    assert.ok(stats.peakPageBytes<=stats.largestRowBytes+2);
  }
  assert.equal(tables.trials.packed.total,2);
});

test('Pausing while an imported batch is restoring preserves every completed trial',async()=>{
  const {config,project,state}=fixture(2);
  const {restore,sha256}=await readEngineeringCheckpoint(new Blob([JSON.stringify(envelope(state))]));
  const sink=createEngineeringPages(config.study,restore);
  const handle=createBatch({config,project,restore,sink,done:assert.fail,fail:assert.fail});
  await Promise.resolve();
  const saved=handle.snapshot();
  handle.cancel();
  assert.equal(saved.completed,state.completed);
  assert.equal((await engineeringCheckpoint(saved)).sha256,sha256);
});
