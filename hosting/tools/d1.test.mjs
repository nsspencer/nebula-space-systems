import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fixture} from './fixture.mjs';
import {d1Stores,remoteQuery} from './d1.mjs';
import {exportFeeds} from '../feed-pages.mjs';
import {refreshSummary} from '../publish.mjs';

const env={CLOUDFLARE_ACCOUNT_ID:'0'.repeat(32),ORBIT_D1_ID:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',ORBIT_D1_TOKEN:'test-only'};
function local(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const api={db,calls:0};
  const query=remoteQuery(env,async(url,opts)=>{
    assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+env.CLOUDFLARE_ACCOUNT_ID+'/d1/database/'+env.ORBIT_D1_ID+'/query');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.Authorization,'Bearer test-only');
    assert.equal(opts.method,'POST');
    const {sql,params}=JSON.parse(opts.body);
    assert.ok(params.length<=100&&params.every(v=>typeof v==='string'&&v.length<2000000));
    api.calls++;
    if(api.fail?.(sql,params))return new Response('private error',{status:429});
    const results=db.prepare(sql).all(...params);
    return Response.json({success:true,result:[{success:true,results}]});
  });
  api.open=()=>d1Stores(query);
  return api;
}
test('private D1 handles multi-row real seed, interrupted uploads, conditional writers and quota failures',async t=>{
  const api=local(t),a=await api.open(),b=await api.open();
  const key='publisher/state.json',body=Buffer.from('test');
  const tag=await a.privateStore.put(key,body,{match:null});
  await assert.rejects(b.privateStore.put(key,body,{match:null}),/running/);
  await a.privateStore.put(key,body,{match:tag});
  await assert.rejects(b.privateStore.put(key,body,{match:tag}),/checkpoint/);
  await assert.rejects(a.publicStore.get(key),/Unexpected/);
  const seed=await readFile('data/full-seed.csv.gz');
  const path='publisher/inputs/'+createHash('sha256').update(seed).digest('hex')+'.gz';
  api.fail=(sql,p)=>sql.includes('REPLACE')&&p[1]==='2';
  await assert.rejects(a.privateStore.put(path,seed),/D1 HTTP 429/);
  assert.equal(await b.privateStore.get(path),null);
  api.fail=null;
  await b.privateStore.put(path,seed);
  assert.ok((await a.privateStore.get(path)).body.equals(seed));
  await assert.rejects(a.privateStore.put(path,body),/hash/);
  assert.ok(a.usage().calls<30);
});

test('D1 refresh survives restart, failed publication and stale inputs with bounded storage',async t=>{
  const api=local(t),f=fixture();
  const run=async()=>f.run(await api.open());
  const parent=await mkdtemp(join(tmpdir(),'of-data-'));
  t.after(()=>rm(parent,{recursive:true,force:true}));
  assert.equal((await run()).sequence,1);
  const stores=await api.open();
  const path=await exportFeeds({parent,site:'https://www.example.org',...stores});
  const previous=JSON.parse(await readFile(join(path,'feeds/revision.json')));
  f.advance(3);f.epoch=f.time;
  api.fail=(sql,p)=>sql.startsWith('UPDATE')&&p.includes('feeds/revision.json');
  await assert.rejects(run(),/429/);
  assert.equal(JSON.parse((await stores.publicStore.get('feeds/revision.json')).body).sequence,1);
  api.fail=null;
  f.requests.length=0;
  assert.equal((await run()).sequence,2);
  assert.equal(f.requests.length,0);
  assert.ok(await exportFeeds({parent,site:'https://www.example.org',previous,...stores}));
  for(let i=0;i<8;i++){
    f.advance(3);f.epoch=f.time;
    assert.equal((await run()).sequence,i+3);
  }
  assert.equal(await stores.publicStore.get('feeds/blobs/'+previous.files.catalog.sha256+'.gz'),null);
  const count=api.db.prepare('SELECT count(distinct path) AS n FROM of_chunks').get().n;
  assert.ok(count<=7+3*5);
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM of_control').get().n,2);
  assert.ok(api.calls<1000);
});

test('D1 competing publishers cannot double poll or lose a provider pause',async t=>{
  const api=local(t),f=fixture();
  const run=async()=>f.run(await api.open());
  f.respond=url=>url.includes('gp.php')?new Response(null,{status:403}):null;
  const result=await Promise.allSettled([run(),run()]);
  assert.equal(result.filter(x=>x.status==='rejected').length,1);
  f.advance(4);
  assert.match((await run()).issues.join(),/paused/);
  assert.equal(f.requests.filter(url=>url.includes('gp.php')).length,1);
});

test('a directory refusal survives 35 scheduled restarts with one alert and independent catalog updates',async t=>{
  const api=local(t),f=fixture();
  const run=async options=>f.run({...await api.open(),...options});
  await run();
  f.advance(2);
  f.respond=url=>url.includes('jsonDir')?new Response('private details',{status:403}):null;
  const refusal=await run();
  assert.match(refusal.issues.join(),/paused.*403/);
  assert.match(refreshSummary(refusal),/Action required.*celestrak is paused/s);
  f.requests.length=0;
  for(let i=0;i<35;i++){
    f.advance(2);f.epoch=f.time;f.version='next-'+i;
    const held=await run();
    assert.deepEqual(held.issues,[]);
    assert.match(held.warnings.join(),/Ongoing.*paused.*403/);
    assert.match(refreshSummary(held),/Degraded.*celestrak is paused/s);
    assert.equal(held.active,refusal.active);
    assert.equal(held.full,new Date(f.time).toISOString());
    assert.equal(held.changed,true);
    assert.doesNotMatch(JSON.stringify(held),/private details/);
  }
  assert.ok(!f.requests.some(url=>url.includes('celestrak.org')));
  const blockedAgain=await run({resume:'celestrak'});
  assert.match(blockedAgain.issues.join(),/paused.*403/);
  assert.equal(f.requests.filter(url=>url.includes('celestrak.org')).length,1);
  const refusalResponse=f.respond;
  f.advance(2);f.epoch=f.time;f.respond=null;
  const recovered=await run({resume:'celestrak'});
  assert.deepEqual(recovered.issues,[]);assert.deepEqual(recovered.warnings,[]);
  assert.equal(recovered.active,new Date(f.time).toISOString());
  assert.equal(recovered.checked.owners,f.time);
  assert.equal(recovered.checked.eop,f.time);
  f.advance(2);f.respond=refusalResponse;
  assert.match((await run()).issues.join(),/paused.*403/);
});
