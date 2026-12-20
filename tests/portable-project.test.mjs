import assert from 'node:assert/strict';
import test from 'node:test';
import {createScenario,exportScenario,importScenario} from '../public/scenarios.mjs';
import {packProject,inspectProject,unpackProject} from '../public/portable-project.mjs';
import {enc,digest,prefix} from '../public/portable-index.mjs';
import {createVehicle} from '../public/vehicles.mjs';
import * as satellite from 'satellite.js';
const start=Date.UTC(2026,4,15);
const target={label:'Private hill',latitude:40.12345,longitude:27.7,heightKm:0.12,
  environment:{source:'Private weather',start,end:start+3600000,cloudPct:22}};
const build=options=>createScenario({name:'Transit',start,targets:[target],...options});
const full={includePrivate:true};
// Simulate an inconsistent producer that emitted a valid index checksum.
async function reindex({blob,manifest},modify){
  const header=new Uint8Array(await blob.slice(0,prefix).arrayBuffer());
  const view=new DataView(header.buffer),payload=blob.slice(prefix+view.getUint32(4));
  const changed=structuredClone(manifest);
  modify(changed);
  const data=enc.encode(JSON.stringify(changed));
  view.setUint32(4,data.byteLength);header.set(enc.encode(await digest(data)),8);
  return new Blob([header,data,payload]);
}

test('portable projects page long reports, deduplicate UTF-8 chunks and keep large JSON readable',async()=>{
  const data='🌗'.repeat(9*1024*1024)+'end';
  const source=build({reports:Array.from({length:516},(_,i)=>({id:i})),runs:[data]});
  const {manifest,blob}=await packProject(source,full);
  assert.ok(manifest.expandedBytes>32*1024*1024);
  assert.ok(blob.size<4*1024*1024);
  const {project}=await unpackProject(blob,{expectedBytes:manifest.expandedBytes});
  assert.notEqual(project.id,source.id);
  assert.equal(project.runs[0],data);
  assert.deepEqual(project.reports,source.reports);
  assert.deepEqual(project.targets,source.targets);
  assert.ok(manifest.parts.some(p=>p.path[0]==='environment'));
  const large=build({reports:['a'.repeat(33*1024*1024)]});
  assert.equal(importScenario(exportScenario(large,full)).reports[0].length,33*1024*1024);
});
test('state vectors are binary little endian pages with hashes independent of the label',async()=>{
  const samples=Array.from({length:17000},(_,i)=>[start+i*1000,7000,i/10,0,0,7.15,1]);
  const source=build({records:[['3000000001','Transit A',start,12,0,0,0,0,0,0,0,0,'payload','','LEO',[],
    {frame:'TEME',timeScale:'UTC',kind:'ephemeris',color:'#1289ff',samples}]]});
  const {blob}=await packProject(source,full);
  const {manifest,ranges}=await inspectProject(blob);
  const hashes=m=>m.parts.filter(p=>p.path[0]==='samples').flatMap(p=>p.hashes);
  assert.equal(hashes(manifest).length,2);
  const [a,b]=ranges.get(hashes(manifest)[0]);
  assert.equal(b-a,16384*56);
  assert.equal(new DataView(await blob.slice(a,a+8).arrayBuffer()).getFloat64(0,true),start);
  assert.deepEqual((await unpackProject(blob)).project.records,source.records);
  source.records[0][1]='Transit B';
  assert.deepEqual(hashes((await packProject(source,full)).manifest),hashes(manifest));
  assert.equal((await packProject(source)).manifest.spacecraft,0);
});
test('orbit-only sharing excludes location, weather, checkpoint and analyses by default',async()=>{
  const source=build({runs:[{label:'Private report'}]});
  const checkpoint={signature:'test',rows:[{note:'Private checkpoint'}]};
  const {blob,manifest}=await packProject(source,{checkpoint});
  assert.equal(manifest.checkpoint,false);
  assert.equal(manifest.locations,0);
  assert.doesNotMatch(await blob.text(),/Private|40\.12345/);
  const {project}=await unpackProject(blob);
  assert.deepEqual(project.targets,[]);
  assert.equal(project.runs,undefined);
  const recovery=await packProject(source,{...full,checkpoint});
  assert.deepEqual((await unpackProject(recovery.blob)).checkpoint,checkpoint);
});
test('index tampering, post-preview changes, truncation and chunk corruption fail closed',async()=>{
  const {blob}=await packProject(build({}),full);
  const flip=async i=>new Blob([blob.slice(0,i),new Uint8Array([new Uint8Array(await blob.slice(i,i+1).arrayBuffer())[0]^1]),blob.slice(i+1)]);
  await assert.rejects(inspectProject(await flip(82)),/checksum/);
  await assert.rejects(inspectProject(blob.slice(0,-1)),/Missing/);
  await assert.rejects(unpackProject(await flip(blob.size-1)),/Changed binary chunk/);
  await assert.rejects(unpackProject(blob,{expectedBytes:123}),/changed after preview/);
  const {manifest,indexSha256}=await inspectProject(blob);
  const replacement=await packProject(build({name:'Passage'}),full);
  assert.equal(replacement.manifest.expandedBytes,manifest.expandedBytes);
  await assert.rejects(unpackProject(replacement.blob,{expectedBytes:manifest.expandedBytes,expectedIndexSha256:indexSha256}),/index changed after preview/);
  assert.equal((await unpackProject(blob,{expectedIndexSha256:indexSha256})).project.name,'Transit');
});
test('portable index catches contradictory privacy and incomplete sections before preview',async()=>{
  const archive=await packProject(build({}),full);
  const reject=async(change,reason)=>assert.rejects(inspectProject(await reindex(archive,change)),reason);
  await reject(m=>{m.scope='orbit';},/private data/);
  await reject(m=>{m.spacecraft=-1;},/Invalid project index/);
  await reject(m=>{m.checkpoint=true;},/Checkpoint disagrees/);
  await reject(m=>{m.parts.find(p=>p.path[0]==='schema').path=['something'];},/Missing project section schema/);
  await reject(m=>{m.parts.find(p=>p.path[0]==='environment').path[1]='1';},/Missing owner/);
  await reject(m=>{m.parts.find(p=>p.path[0]==='name').path=['id'];},/Duplicate project section/);
  const report=await packProject(build({targets:[],reports:['private data']}),full);
  await assert.rejects(inspectProject(await reindex(report,m=>{m.scope='orbit';})),/private section/);
});
test('a missing advanced force stream must not silently substitute a default model',async()=>{
  const craft=createVehicle({kind:'ideal',epoch:start,name:'Polar',perigeeKm:600,inclination:40,
    propagator:'advanced',forces:{gravity:0,sun:false,moon:false,srp:false,massKg:199}},satellite);
  const source=build({records:[craft]});
  for(const options of [{},full]){
    const archive=await packProject(source,options);
    const restored=await unpackProject(archive.blob);
    assert.deepEqual(restored.project.records[0][16].forces,craft[16].forces);
    if(options.includePrivate){
      // Simulate a writer placing the payload under a different section.
      const broken=await reindex(archive,m=>{m.parts.find(p=>p.path[0]==='forces').path=['unused'];});
      await assert.rejects(unpackProject(broken),/Missing force settings/);
    }
  }
});
