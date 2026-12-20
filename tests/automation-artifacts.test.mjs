import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as lib from 'satellite.js';
import {createScenario,applyActions,readOrbitFile,orbitOem,orbitCzml} from '../analysis.mjs';
import {orbitExportPlan,orbitExportBlocks} from '../public/analysis-api.mjs';
import {orbitFileLines} from '../public/orbit-exchange.mjs';
import {orbitExportMetadata} from '../public/frame-metadata.mjs';
import {artifactTools,artifactEdit,createArtifacts} from '../public/automation-artifacts.mjs';
import {artifactBuilder,createTransfers} from '../public/automation-transfer.mjs';
import {uploadArtifact,downloadArtifact} from '../agent-client.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const start=Date.UTC(2026,11,15),end=start+3600000;
const id='sat:3000000701';
const spec={name:'Orbit exchange',kind:'ideal',epoch:start,perigeeKm:550,inclination:53,raan:140,anomaly:12};
const fresh=()=>applyActions(createScenario({start,end}),{version:1,commands:[{action:'insert',kind:'vehicle',id,spec}]}).project;
const defaults={objectId:'2026-301A',created:start};
const check=()=>{};
test('source digest ignores object insertion order and preserves sample order, values and historical file imports',()=>{
  const p=fresh(),base=structuredClone(p.records[0]);
  base[16].samples=Array.from({length:4000},(_,i)=>[start+i,7000+i/10,0,0,0,7,0]);
  const reordered=structuredClone(base);
  reordered[16]=Object.fromEntries(Object.entries(reordered[16]).reverse());
  reordered[16].definition=Object.fromEntries(Object.entries(reordered[16].definition).reverse());
  const digest=record=>JSON.parse(orbitExportMetadata(p,record,{...defaults,start,end,frame:'TEME',stepSeconds:60}).run.inputs).recordSha256;
  const sorted=value=>Array.isArray(value)?value.map(sorted):value&&typeof value==='object'?
    Object.fromEntries(Object.keys(value).sort().map(k=>[k,sorted(value[k])])):value;
  assert.equal(digest(base),sha(JSON.stringify(sorted(base))));
  assert.equal(digest(reordered),digest(base));
  reordered[16].samples.reverse();
  assert.notEqual(digest(reordered),digest(base));
  const archived=orbitOem(p,id,defaults).replace(/Source record SHA-256 [a-f0-9]+/,'Source record SHA-256 '+sha(JSON.stringify(p.records[0])));
  assert.equal(readOrbitFile(archived)[0].rows.length,61);
});
const transport=store=>({async call(name,args,{signal}){
  assert.equal(name,'of_transfer');
  return {ok:true,data:await store.request(args,signal)};
}});

test('artifact schema discovery and authorization do not load DOM components',async()=>{
  const names=artifactTools().map(t=>t.name);
  assert.deepEqual(names,['of_portable','of_arc','of_templates']);
  assert.ok(artifactEdit('of_templates',{action:'save'}));
  assert.ok(artifactEdit('of_portable',{action:'open'}));
  assert.ok(!artifactEdit('of_portable',{action:'verify'}));
  const api=createArtifacts({check(scope){if(scope!=='read')throw Error('Denied '+scope);}});
  const context={signal:new AbortController().signal};
  const items=await api.execute('of_templates',{action:'list'},context);
  assert.equal(items.total,0);
  await assert.rejects(api.execute('of_templates',{action:'save'},context),/Denied write/);
  await assert.rejects(api.execute('of_portable',{action:'pack'},context),/Denied run/);
  api.close();
  await assert.rejects(api.execute('of_portable',{action:'history'},context),/ended/);
});

test('portable archives preserve binary data and are distinct from UTF-8 uploads',async()=>{
  const project=fresh();
  const {blob}=await packProject(project,{includePrivate:true});
  const bytes=new Uint8Array(await blob.arrayBuffer());
  const receive=createTransfers({check}),client=transport(receive);
  await assert.rejects(uploadArtifact(client,'portable','OFP1'),/binary OFP1/);
  const t=await uploadArtifact(client,'portable',bytes);
  assert.equal(t.sha256,sha(bytes));
  await assert.rejects(receive.text(t.transfer,'portable'),/of_portable/);
  assert.throws(()=>receive.uploaded(t.transfer,'project'),/project upload/);
  const input=receive.uploaded(t.transfer,'portable');
  assert.deepEqual((await unpackProject(input.blob)).project.records,project.records);
  const d=receive.downloadBlob({blob,sha256:t.sha256},'portable');
  const chunks=[];
  await downloadArtifact(client,d,chunk=>chunks.push(chunk));
  assert.deepEqual(Buffer.concat(chunks),Buffer.from(bytes));
  receive.close();
  assert.throws(()=>receive.uploaded(t.transfer,'portable'),/closed/);
});

test('OEM blocks exceed 50,000 steps and preserve each exact millisecond, both endpoints, metadata and digest',()=>{
  const p=fresh(),opts={...defaults,stepSeconds:.07};
  const plan=orbitExportPlan(p,id,opts);
  assert.ok(plan.samples>50001);
  const file=artifactBuilder();
  let count=0,header=true,last,blocks=0;
  for(const block of orbitExportBlocks(p,id,opts,lib)){
    file.append(new TextEncoder().encode(block));
    blocks++;
    const lines=block.trimEnd().split('\n');
    assert.ok(lines.length<=1024);
    for(const line of lines){
      if(header){if(line==='META_STOP')header=false;continue;}
      const epoch=Date.parse(line.split(' ')[0]+'Z');
      assert.equal(epoch,start+Math.round(count*(end-start)/plan.steps));
      if(count)assert.ok(epoch>last);
      last=epoch;
      count++;
    }
  }
  assert.ok(blocks>49);
  assert.equal(count,plan.samples);
  assert.equal(last,end);
  const archived=file.finish();
  const expected=orbitOem(p,id,{...opts,maxSamples:null});
  assert.equal(archived.blob.size,Buffer.byteLength(expected));
  assert.equal(archived.sha256,sha(expected));
  assert.match(expected,new RegExp('samples '+plan.samples));
});

test('CZML and OEM streams contain identical Earth-fixed states at every block boundary',()=>{
  const p=fresh();
  const opts={...defaults,stepSeconds:1.5,frame:'ITRF'};
  const oem=Array.from(orbitExportBlocks(p,id,opts,lib)).join('');
  const czml=Array.from(orbitExportBlocks(p,id,opts,lib,'CZML')).join('');
  assert.equal(orbitCzml(p,id,opts),czml);
  const [arc]=readOrbitFile(oem);
  const [,target]=JSON.parse(czml);
  const rows=target.position.cartesianVelocity;
  assert.equal(target.position.referenceFrame,'FIXED');
  assert.equal(arc.frame,'ITRF');
  assert.equal(rows.length,7*arc.rows.length);
  for(const [i,row] of arc.rows.entries()){
    assert.equal(rows[7*i],new Date(row[0]).toISOString());
    for(let j=1;j<7;j++)assert.equal(rows[7*i+j],row[j]*1000);
  }
});

test('malformed and truncated streams are rejected rather than advertised as complete',()=>{
  const p=fresh();
  assert.throws(()=>orbitExportPlan(p,id,{start:end,end:start}),/interval/);
  assert.throws(()=>orbitExportPlan(p,id,{stepSeconds:.0005}),/step/);
  assert.throws(()=>orbitExportPlan(p,id,{frame:'UNKNOWN'}),/frame/);
  const stream={type:'OEM',frame:'TEME',name:'test',start,end,rows:(function*(){yield [start,7000,0,0,0,8,0];})()};
  assert.throws(()=>Array.from(orbitFileLines([stream],defaults)),/stop/);
});
