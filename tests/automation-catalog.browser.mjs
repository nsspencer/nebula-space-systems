import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {automationFixture} from './automation-fixture.mjs';

const [older,newer]=JSON.parse(await readFile(new URL('./live-elements.json',import.meta.url)));
const {connect,disconnect,errors,close,page,client}=await automationFixture();
const folder=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/catalog';
const feed=(sample,extra={})=>({...sample.metadata,elements:[sample.record],objects:{25544:['ISS','payload',['Science'],'LEO']},
  observer:{label:'PRIVATE INPUT'},...extra});
let active=feed(older),revision,requests=0;
const start=Date.parse('2026-12-16T00:00Z'),id='sat:25544';
const call=async(name,args={})=>{
  const reply=await client.call(name,args);
  assert.ok(reply.ok,JSON.stringify({name,error:reply.error??reply}).slice(0,800));
  assert.doesNotMatch(JSON.stringify(reply),/PRIVATE INPUT/);
  revision=reply.revision;
  return reply.data;
};
const search=(args={})=>call('of_satellites',{mode:'search',query:'25544',...args});
const preview=(snapshot,args={})=>call('of_satellites',{mode:'preview',snapshot,id,revision,...args});
const commit=({snapshot,proposal})=>call('of_satellites',{mode:'commit',snapshot,proposal,revision});
const mission=async()=>JSON.parse((await call('of_export',{kind:'project',private:true})).text).project;
const fail=async(args,code)=>{
  const reply=await client.call('of_satellites',args);
  assert.equal(reply.ok,false,JSON.stringify(reply).slice(0,380));
  assert.equal(reply.error.code,code,JSON.stringify(reply.error));
};
try{
  await connect([]);
  await page.route('**/api/catalog',async r=>{
    assert.equal(r.request().method(),'GET');
    assert.equal(new URL(r.request().url()).search,'');
    requests++;
    await r.fulfill({json:active});
  });
  const info=await search();
  assert.equal(info.items[0]?.id,id);
  const initial=await preview(info.snapshot);
  assert.equal(initial.propagationAllowed,false);
  assert.equal(initial.change,'new');
  await fail({mode:'commit',revision,snapshot:info.snapshot,proposal:initial.proposal},'DENIED');
  await disconnect();
  await connect();
  await call('of_status');
  await fail({mode:'preview',revision,snapshot:info.snapshot,id},'STALE_CATALOG');
  await call('of_new',{name:'Frozen catalog',start,end:start+86400000,revision});
  const first=await search({type:'payload',purpose:'Science',orbit:'LEO',owner:'ISS'});
  const {snapshot}=first;
  const priorRevision=revision,firstRequests=requests;
  assert.equal(first.items[0].epoch,older.record[2]);
  active=feed(newer);
  const policy={asOf:older.record[2]+30000,maxAgeHours:1};
  const original=await preview(snapshot,{policy});
  assert.equal(revision,priorRevision);
  assert.equal(original.record[2],older.record[2]);
  assert.equal((await mission()).records.length,0);
  assert.equal(requests,firstRequests);
  const pinned=await commit(original);
  assert.equal(pinned.change,'new');
  assert.equal(pinned.catalogSha256,first.catalog.sha256);
  await fail({mode:'commit',snapshot,proposal:original.proposal,revision:priorRevision},'STALE');
  await fail({mode:'commit',snapshot,proposal:original.proposal,revision},'STALE_PROPOSAL');
  const retained=await mission();
  assert.equal(retained.catalogPins['25544'].elementEpoch,older.record[2]);
  assert.equal((await search({snapshot})).items[0].epoch,older.record[2]);
  assert.equal(requests,firstRequests);
  const same=await preview(snapshot,{replace:true});
  assert.equal(same.change,'unchanged');
  const next=await search({mode:'refresh'});
  assert.equal(requests,firstRequests+1);
  assert.notEqual(next.snapshot,snapshot);
  await fail({mode:'commit',revision,snapshot,proposal:same.proposal},'STALE_PROPOSAL');
  await fail({mode:'preview',revision,snapshot,id},'STALE_CATALOG');
  assert.deepEqual((await mission()).records,retained.records);
  const proposed=await preview(next.snapshot);
  assert.equal(proposed.change,'newer');
  assert.equal(proposed.proposal,null);
  assert.deepEqual(proposed.requirements,['replace']);
  assert.equal(proposed.propagationAllowed,true);
  const km=proposed.comparisons[0].delta.km;
  assert.ok(Math.abs(km-1.114825865)<1e-7);
  await fail({mode:'preview',revision,snapshot:next.snapshot,id,policy},'STALE_ELEMENTS');
  const replace=await preview(next.snapshot,{replace:true});
  const updated=await commit(replace);
  assert.equal(updated.evidence.previous.epoch,older.record[2]);
  const refreshed=await mission();
  assert.equal(refreshed.records[0][2],newer.record[2]);
  await call('of_history',{direction:'undo',revision});
  assert.deepEqual((await mission()).records,retained.records);
  await call('of_history',{direction:'redo',revision});
  assert.deepEqual((await mission()).records,refreshed.records);
  active=feed(older,{offline:true,sources:[{label:'Cached',error:'PRIVATE INPUT'}]});
  const stale=await search({mode:'refresh'});
  assert.equal(stale.catalog.feeds[0].cached,true);
  await fail({mode:'preview',revision,snapshot:stale.snapshot,id,policy:{requireOnline:true}},'CATALOG_OFFLINE');
  const downgrade=await preview(stale.snapshot,{replace:true});
  assert.deepEqual(downgrade.requirements,['allowOlder']);
  const rollback=await preview(stale.snapshot,{replace:true,allowOlder:true});
  assert.equal((await commit(rollback)).change,'older');
  assert.equal((await mission()).records[0][2],older.record[2]);
  await call('of_satellites',{mode:'close'});
  await fail({mode:'preview',revision,snapshot:stale.snapshot,id},'STALE_CATALOG');
  assert.deepEqual(errors,[]);
  const evidence={id,catalogRequests:requests,oldEpoch:older.record[2],newEpoch:newer.record[2],
    oldRevision:retained.catalogPins['25544'].revision,newRevision:refreshed.catalogPins['25544'].revision,
    at:start,comparisonKm:km,previousPreserved:true,undoRedo:true,
    denied:['write without grant','stale proposal','stale revision','stale snapshot','outside epoch window','offline feed'],
    errors};
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'verified.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log('Browser catalog snapshots verified.',JSON.stringify(evidence));
}finally{await close();}
