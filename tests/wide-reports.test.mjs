import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {shellRecords} from '../public/trades.mjs';
import {createScenario,importScenario,exportScenario} from '../public/scenarios.mjs';
import {fieldsFor,materialize,providerIndex} from '../public/studio-catalog.mjs';
import {buildGraph,newEngine,reportCSV,reportBlocks} from '../public/lab-engine.mjs';
import {addStep,draftFor,finishDraft} from '../public/calculation-draft.mjs';
import {extractTool,instantiateTool} from '../public/calculation-library.mjs';
import {reportBudget,sampleSchedule} from '../public/studio-time.mjs';

function shell(count=72){
  const epoch=Date.UTC(2026,10,1);
  const records=shellRecords({planes:count/12,perPlane:12,phase:5,inclination:53,altitudeKm:550,propagator:'two-body'},epoch,lib,new Set(),count);
  return createScenario({start:epoch,end:epoch+3600000,records,selectedId:records[0][0]});
}

test('wide report round-trips, reuses bound providers and keeps ordered columns in charts and exports',()=>{
  const project=shell(),g=buildGraph(project),lab=g.lab,channels=[];
  const index=providerIndex(lab);
  for(const [id] of project.records){
    const field=fieldsFor(g,'sat:'+id,'',{only:'field:altitude',components:false,index})[0];
    const channel=materialize(lab,field,g,index);
    assert.equal(materialize(lab,field,g,index),channel);
    channels.push(channel);
  }
  assert.equal(lab.nodes.length,72);
  lab.reports.push({id:'fleet',name:'Fleet heights',channels,stepSeconds:30});
  const saved=importScenario(exportScenario({...project,lab},{includePrivate:true}));
  const savedGraph=buildGraph(saved);
  assert.deepEqual(savedGraph.items.get('fleet').channels,channels);
  const engine=newEngine(lib);
  const result=engine.run(saved,{id:'fleet'});
  assert.equal(result.times.length,121);
  assert.equal(result.series.length,72);
  assert.ok(result.series.every(s=>s.values.every(v=>v>500&&v<600)));
  const rows=reportCSV(result).trim().split('\r\n');
  assert.equal(rows.length,122);
  assert.equal(rows[0].split(',').length,73);
  const output=extractTool(savedGraph,'fleet');
  assert.equal(output.outputs.length,72);
  const bindings=Object.fromEntries(output.inputs.map((item,i)=>[item.id,'sat:'+project.records[i][0]]));
  const copy=instantiateTool(savedGraph,output,bindings);
  assert.equal(copy.channels.length,72);
  const edited=draftFor(saved,savedGraph,{edit:'fleet'});
  assert.deepEqual(finishDraft(saved,edited).lab.reports[0].channels,channels);
  saved.lab.reports[0].channels.push(channels[0]);
  assert.throws(()=>buildGraph(saved),/distinct report channels/);
  saved.lab.reports[0].channels=[];
  assert.throws(()=>buildGraph(saved),/distinct report channels/);
});

test('adding a new calculation no longer silently leaves it out after channel sixteen',()=>{
  const project=shell(),g=buildGraph(project);
  const draft=draftFor(project,g);
  for(const [id] of project.records)addStep(g,draft,'altitude',{source:'sat:'+id});
  assert.equal(draft.channels.length,72);
  assert.equal(finishDraft(project,draft).lab.reports[0].channels.length,72);
});

test('wide sample estimate uses vector storage costs without blocking full runs or filtered domains',()=>{
  const channels=512,scalar=reportBudget(channels),vectors=reportBudget(channels,channels);
  assert.ok(scalar.maxRows>2881);
  assert.ok(vectors.maxRows<scalar.maxRows);
  const project={start:0,end:86400000};
  assert.equal(sampleSchedule(project,null,null,30000,channels).times.length,2881);
  assert.equal(sampleSchedule(project,null,null,30000,channels,channels).times.length,2881);
  const span=[{start:60000,end:120000}];
  assert.deepEqual(sampleSchedule(project,null,{yes:span,known:span},30000,channels,channels).times,[60000,90000,120000]);
});

test('a fleet can contribute more than 4,096 independent provider nodes to one report',()=>{
  const p=shell(12);
  const nodes=Array.from({length:4480},(_,i)=>({
    id:'signal-'+i,name:'Signal '+i,type:'scalar',op:'altitude',params:{},refs:{satellite:'sat:'+p.records[i%12][0]}
  }));
  const channels=nodes.map(n=>n.id);
  const g=buildGraph({...p,lab:{nodes,reports:[{id:'sweep',name:'Output',channels,stepSeconds:60}]}});
  assert.equal(g.items.get('sweep').channels.length,4480);
});

import {eventGroups} from '../public/studio-time.mjs';
test('block assembly reproduces full sample order for non-integral pass lengths and sparse explicit rows',()=>{
  const p={start:0,end:1e7},yes=[{start:23,end:78},{start:123,end:215},{start:320,end:321}];
  for(const selection of [{},{edges:'both'},{edges:'entry'},{edges:'exit'},{instants:[25,57,80,130,201,211,240,321]}]){
    const schedule=block=>sampleSchedule(p,selection,{yes,known:yes},20,1,0,block);
    const full=schedule(),parts=[];
    for(let offset=0;offset<full.times.length;offset+=3){
      const next=schedule({count:3,offset});
      assert.equal(next.block.total,full.times.length);
      parts.push(...next.times);
    }
    assert.deepEqual(parts,full.times);
  }
  assert.equal(sampleSchedule(p,null,null,1,1,0,{offset:9999999,count:8}).times.length,2);
  const events=Array.from({length:10000},(_,i)=>({start:i*1000,end:i*1000+100}));
  const grouped=eventGroups({...p,passes:events},events.map(e=>e.start),[{id:'on',name:'On',intervals:events,known:[p]}]);
  assert.equal(grouped.length,10000);
  assert.ok(grouped.every(g=>g.selected===.1&&g.events[0].known===1&&g.events[0].seconds===.1));
});
test('cached blocks stay separate from each other and the full report',()=>{
  const project=shell(12),g=buildGraph(project),lab=g.lab;
  const field=fieldsFor(g,'sat:'+project.records[0][0],'',{only:'field:altitude',components:false})[0];
  const id=materialize(lab,field,g,providerIndex(lab));
  const engine=newEngine(lib);
  const run=block=>engine.run({...project,lab},{id,stepSeconds:30,block});
  const head=run({offset:0,count:60}),tail=run({offset:60,count:61}),full=run();
  assert.deepEqual(head.series[0].values.concat(tail.series[0].values),full.series[0].values);
  assert.equal(run({offset:0,count:60}).stats.reused,1);
  const blocks=reportBlocks(engine,{...project,lab},{id,stepSeconds:30},{count:29});
  assert.deepEqual(Array.from(blocks,b=>b.times).flat(),full.times);
  const stop=new AbortController();
  const replay=reportBlocks(engine,{...project,lab},{id,stepSeconds:30},{count:40,offset:60,signal:stop.signal});
  assert.deepEqual(replay.next().value.times,tail.times.slice(0,40));
  stop.abort();
  assert.throws(()=>replay.next(),/abort/i);
});
