import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {start,end,config,initial,relayId,policy,earthCase,compareEarth} from './lunar-case.mjs';
import {createScenario,applyActions} from '../analysis.mjs';
import {lunarTool,planLunar,lunarTables,executeLunar} from '../public/automation-lunar.mjs';
import {analyzeLunar} from '../public/lunar-study.mjs';

const settings={name:'API variant',id:'variant',orbit:config.orbit,station:config.station,mask:config.mask,
  stepSeconds:config.stepSeconds,searchSeconds:config.searchSeconds,newRelay:{...policy.relay,id:relayId,name:'Relay'}};
const context=source=>({source,check(){},signal:new AbortController().signal});
async function compute(cfg){
  const packets=[],progress=[],pages={};
  const result=await lunarTables({cfg,revision:'fixed'},lib,d=>typeof d==='number'?progress.push(d):packets.push(d));
  for(const {table,chunk} of packets){
    const page=pages[table]??=[];
    assert.equal(chunk.offset,page.length);
    const rows=JSON.parse(await chunk.blob.text());
    assert.equal(chunk.count,rows.length);
    assert.ok(rows.length<=512);
    page.push(...rows);
  }
  for(const table of result.tables){
    const rows=pages[table.id]??=[];
    assert.equal(rows.length,table.total);
    if(table.total)assert.deepEqual(Object.keys(rows[0]),table.columns.map(c=>c.id));
  }
  assert.equal(progress.at(-1),100);
  return {...result,...pages};
}
test('native schema, current relay and Workbench document are reusable without implicit edits',async()=>{
  const p=createScenario({start,end});
  assert.equal(lunarTool().scope,'run');
  const catalog=await executeLunar({mode:'catalog'},context(p));
  assert.equal(catalog.example.settings.orbit.axisKm,1837.4);
  const {document}=await executeLunar({mode:'recipe',settings},context(p));
  assert.equal(p.records.length,0);
  const saved=applyActions(p,document).project;
  const available=await executeLunar({mode:'catalog'},context(saved));
  assert.deepEqual(available.saved,['variant']);
  const from={from:'variant',station:{longitudeDeg:45}};
  const {cfg}=await planLunar(saved,from);
  assert.equal(cfg.relayId,relayId);
  assert.equal(cfg.mask,8);
  assert.equal(cfg.station.longitudeDeg,45);
  assert.equal(cfg.station.latitudeDeg,config.station.latitudeDeg);
  const alt=await executeLunar({mode:'recipe',settings:from},context(saved));
  assert.equal(alt.reportId,'variant-variant-report');
  assert.ok(alt.document.commands.every(c=>c.kind!=='vehicle'));
  assert.equal(applyActions(saved,alt.document).project.records.length,1);
});
test('typed 512-row sample and vector pages include the exact partial-window endpoints',async()=>{
  const p=initial();
  const {cfg,estimate}=await planLunar(p,{...config,start:start+900000,end:start+1445011,stepSeconds:1});
  assert.equal(estimate.previewSubset,true);
  const result=await compute(cfg);
  assert.equal(result.samples.length,estimate.rows);
  assert.equal(result.samples[0].time,cfg.start);
  assert.equal(result.samples.at(-1).time,cfg.end);
  assert.equal(result.vectors.length,estimate.rows);
  const direct=analyzeLunar(cfg,lib);
  assert.ok(result.contacts.some(row=>row.start===cfg.start));
  assert.ok(result.contacts.every(row=>row.start>=cfg.start&&row.end<=cfg.end&&row.revision==='fixed'));
  for(const [i,row] of result.samples.entries()){
    const [t,expected]=direct.samples[i];
    assert.equal(t,row.time);
    assert.equal(result.vectors[i].earthTemeX,expected.earthTeme[0]);
    assert.equal(row.clearanceKm,expected.clearanceKm);
    assert.equal(row.station,expected.stationElevationDeg>=cfg.mask);
    assert.equal(row.chain,row.station&&row.relay);
  }
});
test('independent Earth transit geometry preserves all Earth penumbra and umbra edges',async()=>{
  const epoch=Date.parse(earthCase.epoch),stop=epoch+earthCase.hours*3600000;
  const {cfg}=await planLunar(createScenario({start:epoch,end:stop}),settings);
  const {samples,edges}=await compute(cfg);
  const events=Object.fromEntries(['earthShadow','earthUmbra'].map(k=>[k,
    edges.filter(r=>r.kind===k).map(r=>[r.offsetS,r.entered])]));
  const score=compareEarth({start:epoch,samples:samples.map(row=>[row.time,row]),events});
  assert.equal(score.contacts,8);
});
test('bounded event and epoch validation plus separate native report cadence checks',async()=>{
  const p=createScenario({start,end});
  await assert.rejects(planLunar(p,{...settings,end:end+1}),/inside the scenario/);
  await assert.rejects(planLunar(p,{...settings,relayId}),/Select an existing relay/);
  await assert.rejects(planLunar(initial(),settings),/relay ID exists/);
  await assert.rejects(planLunar(p,{...settings,orbit:{axisKm:1800,eccentricity:.2}}),/Periapsis/);
  await assert.rejects(planLunar(p,{...settings,station:{latitudeDeg:-93}}),/latitude/);
  await assert.rejects(planLunar(p,{...settings,from:'missing'}),/saved lunar prefix/);
  const fine={...settings,searchSeconds:.001,stepSeconds:.01};
  const {estimate}=await planLunar(p,fine);
  assert.equal(estimate.workbenchCadence,false);
  assert.equal(estimate.brackets,43200000);
  await assert.rejects(executeLunar({mode:'recipe',settings:fine},context(p)),/cadence/);
  await assert.rejects(executeLunar({mode:'estimate',settings,table:'samples'},context(p)),/Remove table/);
  const future=Date.parse('2160-01-01T00:00:00Z');
  await assert.rejects(planLunar(createScenario({start:future,end:future+60000}),settings),/DE440/);
});
