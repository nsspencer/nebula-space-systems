import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {shellRecords} from '../public/trades.mjs';
import {computeCoverage,coverageDiagnostics,coverageReceiver} from '../public/coverage.mjs';
import {streamCoverage} from '../public/coverage-stream.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {createScenario} from '../public/scenarios.mjs';
import {createReport,importReport,exportReport} from '../public/reports.mjs';
import {attachDevice} from '../public/studio-devices.mjs';
import {fleet} from '../examples/tidewatch-fleet.mjs';

const start=Date.UTC(2026,3,1),end=start+3600000;
const shell=(planes=1,perPlane=2)=>shellRecords({planes,perPlane,altitudeKm:600,inclination:53,
  phase:10,propagator:'two-body'},start,lib,new Set(),256);
function scenario(){
  const p=createScenario({start,end,records:shell(),targets:[{id:'site',latitude:10,longitude:-40,label:'Site'}],
    coverageDefinitions:[{id:'coast'}]});
  const ids=[0,0,1].map((bus,i)=>{
    const {lab,id}=attachDevice(p,{target:'point:site',kind:'sensor',law:'nadir',name:'Camera '+i,
      parent:'sat:'+p.records[bus][0],halfCone:30+5*i});
    p.lab=lab;
    return id;
  });
  p.coverageDefinitions[0].settings={assets:ids.map(id=>({id})),countBy:'sensor',mask:5,requiredCount:1,
    grid:{mode:'sampled',spacing:15,streamed:true},stepSeconds:30};
  return {p,ids};
}

test('combined sensor tiling keeps exact contributor identities and mount diagnostics',async()=>{
  const {p}=scenario();
  p.coverageDefinitions[0].settings.grid.spacing=2;
  const input=coverageInputs(p,'coast');
  const receiver=coverageReceiver(input);
  const result=await streamCoverage(input,lib,{store:null,onPacket:packet=>receiver.append(structuredClone(packet))});
  assert.equal(receiver.count,16200);
  result.cells=receiver.cells;
  assert.ok(result.cells.some(c=>c.assetContacts.length));
  assert.deepEqual(result,computeCoverage(input,lib));
});
function localStore(){
  const map=new Map();
  return {map,async load(keys){return keys.map(key=>map.get(key));},
    async commit(entries){for(const entry of entries)map.set(entry.key,structuredClone(entry));}};
}
test('streaming reassembles exact rows for active members, inactive cells, multiple resolutions and replay',async()=>{
  const {p}=scenario(),store=localStore();
  for(const mode of ['refined','sampled']){
    p.coverageDefinitions[0].settings.grid.mode=mode;
    p.coverageDefinitions[0].settings.sensitivity=true;
    const input=coverageInputs(p);
    const preview=[];
    const stream=await streamCoverage(input,lib,{store,tileSize:17,onTile:t=>{if(t.cells)preview.push(...t.cells);}});
    assert.deepEqual(preview.map(v=>v.coveragePct),stream.cells.map(c=>c.coveragePct));
    assert.deepEqual(stream,computeCoverage(input,lib));
    const replay=importReport(exportReport(createReport('Coast',input,stream,p.coverageDefinitions[0]),{includePrivate:true}));
    const empty=replay.result.cells.find(c=>!c.assetContacts.length);
    assert.ok(empty);
    assert.equal(coverageDiagnostics(empty,replay.result.settings,start,replay.result.satellites).rows.length,3);
  }
});
test('cancel, resume, change votes, modify one sensor and invalidate only its tiles',async()=>{
  const {p,ids}=scenario(),store=localStore(),aborter=new AbortController();
  const input=coverageInputs(p);
  await assert.rejects(streamCoverage(input,lib,{store,tileSize:16,signal:aborter.signal,onTile:()=>aborter.abort()}),{name:'AbortError'});
  assert.equal(store.map.size,3);
  const events=[];
  async function replay(){
    events.length=0;
    const job=coverageInputs(p);
    const actual=await streamCoverage(job,lib,{store,tileSize:16,onTile:t=>events.push(t)});
    assert.deepEqual(actual,computeCoverage(job,lib));
  }
  await replay();
  assert.equal(events.at(-1).reused,48);
  const settings=p.coverageDefinitions[0].settings;
  settings.countBy='spacecraft';settings.requiredCount=2;settings.assets[1].required=true;
  await replay();
  assert.equal(events.at(-1).reused,events.at(-1).total);
  p.lab.nodes.find(n=>n.id===ids[1]+'-cone').params.halfCone=18;
  await replay();
  assert.ok(events.every(t=>t.source===(t.assetId===ids[1]?'compute':'cache')));
  settings.mask=9;
  await replay();
  assert.equal(events.at(-1).reused,0);
  for(const saved of store.map.values())saved.signature='invalid';
  await replay();
  assert.equal(events.at(-1).reused,0);
});
test('16,200 cells, 64 spacecraft and 150 locations work without an opt-in size flag',async()=>{
  const base={records:shell(1,1),start,end:start+300000,targets:[],stepSeconds:30};
  const grid={spacing:2,streamed:true};
  const large=await streamCoverage({...base,grid},lib,{store:null});
  assert.equal(large.cells.length,16200);
  const ordinary=computeCoverage({...base,grid:{spacing:2}},lib);
  assert.equal(ordinary.cells.length,large.cells.length);
  assert.equal(ordinary.meanCoveragePct,large.meanCoveragePct);
  const bulk=await streamCoverage({...base,grid:{spacing:45},records:shell(8,8)},lib,{store:null});
  assert.equal(bulk.satellites.length,64);
  const targets=Array.from({length:150},(_,i)=>({label:'Target '+i,latitude:0,longitude:i}));
  const point=await streamCoverage({...base,targets},lib,{store:null});
  assert.equal(point.targets.length,150);
});
test('a local database failure does not change the solver result',async()=>{
  const {p}=scenario(),input=coverageInputs(p);
  const full={async load(){return [];},async commit(){throw Error('Quota exceeded');}};
  const actual=await streamCoverage(input,lib,{store:full});
  assert.deepEqual(actual,computeCoverage(input,lib));
});

test('session replay keeps the advanced fleet delivery ledger, route geometry and area-bound grid',async()=>{
  const p=fleet(),d=p.coverageDefinitions[0],store=localStore();
  d.window={start:Date.parse('2026-12-15T18:00:00Z'),end:Date.parse('2026-12-15T18:36:00Z')};
  const input=coverageInputs(p,d);
  const run=await streamCoverage(input,lib,{store,tileSize:6});
  assert.deepEqual(run,computeCoverage(input,lib));
  assert.ok(run.delivery.observations.some(r=>r.arrival));
  const replay=await streamCoverage(input,lib,{store,tileSize:6});
  assert.deepEqual(replay.delivery,run.delivery);
  const project=createScenario({start,end,records:shell(1,1),targets:[
    {id:'area',label:'Area',longitude:0,latitude:0,geometry:{kind:'area',vertices:[[-2,-2],[2,-2],[2,2],[-2,2]]}},
    {id:'vessel',label:'Vessel',longitude:0,latitude:0,geometry:{kind:'route',vertices:[[-2,0,0,start],[2,0,0,end]]}}
  ],coverageDefinitions:[{id:'survey',targetIds:['vessel'],settings:{grid:{regionId:'area',mode:'refined',spacing:1}}}]});
  const area=coverageInputs(project);
  const result=await streamCoverage(area,lib,{store,tileSize:3});
  assert.deepEqual(result,computeCoverage(area,lib));
  assert.equal(result.settings.regionTarget.id,'area');
  assert.equal(result.targets[0].geometry.kind,'route');
});
