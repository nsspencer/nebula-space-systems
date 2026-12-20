import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {createScenario} from '../public/scenarios.mjs';
import {pinProposal} from '../public/catalog-freeze.mjs';
import {createCatalogReader,satelliteCatalogTool} from '../public/automation-catalog.mjs';
const [older,newer]=JSON.parse(readFileSync(new URL('./live-elements.json',import.meta.url)));
const start=Date.parse('2026-12-16T00:00Z');
const scenario=createScenario({name:'Snapshot isolation',start,workspace:{},time:start+3600000});
const feed=(sample,extra={})=>Buffer.from(JSON.stringify({...sample.metadata,elements:[sample.record],
  objects:{'25544':['ISS','payload',['Science'],'LEO']},...extra}));
const preview=(snapshot,policy)=>({mode:'preview',snapshot,id:'sat:25544',revision:'r1',policy});
test('search captures only public fields and the ISS pin is stable as a new feed arrives',async()=>{
  assert.equal(satelliteCatalogTool().name,'of_satellites');
  const bytes=feed(older,{observer:{label:'PRIVATE'},ignored:'PRIVATE',owners:{ISS:'PRIVATE'}});
  let active=bytes,hits=0;
  const read=await createCatalogReader(lib,{load:()=>{hits++;return active},now:()=>start});
  const result=await read({mode:'search',query:'ISS',type:'payload',orbit:'LEO',purpose:'Science',owner:'ISS'});
  assert.equal(result.items[0].id,'sat:25544');
  assert.equal(result.catalog.sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|satrec/);
  active=feed(newer);
  const prior=await read(preview(result.snapshot),scenario);
  assert.equal(hits,1);
  assert.equal(prior.candidate.evidence.elementEpoch,older.record[2]);
  const original=pinProposal(scenario,prior.candidate);
  const second=await read({mode:'refresh'});
  assert.notEqual(result.snapshot,second.snapshot);
  assert.equal(hits,2);
  assert.equal(second.items[0].epoch,newer.record[2]);
  await assert.rejects(read(preview(result.snapshot),original),{code:'STALE_CATALOG'});
  const next=await read(preview(second.snapshot),original);
  assert.equal(next.candidate.state,'newer');
  assert.equal(next.candidate.comparisons.length,3);
  assert.ok(Math.abs(next.candidate.comparisons[0].delta.km-1.114825865)<1e-7);
  assert.equal(original.records[0][2],older.record[2]);
});
test('epoch and snapshot checks are independent, inclusive and enforce the same limits in proposals',async()=>{
  const epoch=older.record[2];
  let t=epoch+3600000;
  const read=await createCatalogReader(lib,{load:()=>feed(older),now:()=>t});
  const policy={maxAgeHours:1,allowFuture:false,epochFrom:epoch,epochTo:epoch,maxSnapshotHours:1};
  const {snapshot,items}=await read({mode:'search',policy});
  assert.equal(items[0].ageHours,1);
  t+=3600000;
  const fresh=await read(preview(snapshot,policy),scenario);
  assert.equal(fresh.item.ageHours,1);
  for(const rule of [{maxAgeHours:.99},{asOf:epoch-1,allowFuture:false},{epochFrom:epoch+1},{epochTo:epoch-1}]){
    assert.equal((await read({mode:'search',policy:rule})).total,0);
    await assert.rejects(read(preview(snapshot,rule),scenario),{code:'STALE_ELEMENTS'});
  }
  assert.equal((await read({mode:'search',policy:{asOf:epoch-1,allowFuture:true}})).total,1);
  t++;
  await assert.rejects(read(preview(snapshot,policy),scenario),{code:'STALE_CATALOG'});
  await assert.rejects(read({mode:'search',policy:{epochFrom:2,epochTo:1}}),{code:'INVALID_ARGUMENT'});
});
test('browser never sends cached diagnostics, private feed fields, custom spacecraft, or saved overlays',async()=>{
  const data=feed(older,{sources:[{key:'active',label:'Active',error:'PRIVATE SECRET'}],observer:{address:'PRIVATE'},
    elements:[older.record,[...older.record,'payload','ISS','LEO',[],{kind:'ideal',notes:'PRIVATE'}]]});
  const read=await createCatalogReader(lib,{load:()=>data});
  const info=await read({mode:'search'});
  assert.equal(info.catalog.feeds[0].cached,true);
  assert.equal(info.total,1);
  const proposal=await read(preview(info.snapshot),scenario);
  assert.doesNotMatch(JSON.stringify({info,proposal}),/SECRET|PRIVATE/);
  await assert.rejects(read({mode:'search',policy:{requireOnline:true}}),{code:'CATALOG_OFFLINE'});
  await assert.rejects(read({...preview(info.snapshot),id:'sat:3000000044'},scenario),{code:'INVALID_ARGUMENT'});
  await assert.rejects(read({...preview(info.snapshot),id:'sat:3'},scenario),{code:'UNKNOWN_SATELLITE'});
});
test('Studio exact-ID ordering, aliases, filters and all pages preserve catalog membership',async()=>{
  const elements=Array.from({length:60},(_,i)=>[String(i+1),'Sample '+i,...older.record.slice(2)]);
  const data=feed(older,{elements});
  const read=await createCatalogReader(lib,{load:()=>data});
  const first=await read({mode:'search'}),snapshot=first.snapshot;
  assert.equal(first.total,60);
  assert.equal(first.items.length,24);
  const second=await read({mode:'search',snapshot,page:first.next});
  const third=await read({mode:'search',snapshot,page:second.next});
  assert.equal(third.next,null);
  assert.equal(new Set([...first.items,...second.items,...third.items].map(x=>x.id)).size,60);
  assert.equal((await read({mode:'search',query:'5'})).items[0].id,'sat:5');
  assert.equal((await read({mode:'search',query:'solrad-1'})).items[0].id,'sat:46');
  await assert.rejects(read({mode:'search',page:1}),{code:'INVALID_ARGUMENT'});
  await assert.rejects(read({mode:'search',url:'https://example.invalid'}),{code:'INVALID_ARGUMENT'});
});
test('catalog errors do not wipe committed rows or expose raw failure details',async()=>{
  let failed=false;
  const read=await createCatalogReader(lib,{load:()=>{if(failed)throw Error('SECRET');return feed(older)}});
  const {snapshot}=await read({mode:'search'});failed=true;
  await assert.rejects(read({mode:'refresh'}),e=>e.code==='CATALOG_UNAVAILABLE'&&!e.message.includes('SECRET'));
  assert.equal((await read(preview(snapshot),scenario)).candidate.state,'new');
});
