import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {supplement,refreshBroad} from '../broad-catalog.mjs';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {fixture} from './fixture.mjs';
import {refreshSummary} from '../publish.mjs';
import {preflight} from '../preflight.mjs';
import {remoteQuery} from './d1.mjs';

const asset=(f,key)=>JSON.parse(gunzipSync(f.files.get('/public-data/feeds/blobs/'+f.head().files[key].sha256+'.gz').body));
const state='/private-data/publisher/state.json';
const calls=(f,path)=>f.requests.filter(url=>url.includes(path)).length;
const first=async f=>assert.deepEqual((await f.run()).issues,[]);

const network=code=>new TypeError('fetch failed',{cause:Object.assign(Error('private address'),{code})});
test('an unreachable directory defers other CelesTrak files without spending their reservations',async()=>{
  const f=fixture();
  await first(f);
  const before=f.ledger();
  f.advance(24);f.epoch=f.time;f.version='v2';f.requests.length=0;
  f.respond=(url,options)=>{
    if(url.includes('jsonDir')){
      assert.match(options.headers['User-Agent'],/NebulaSpaceSystems/);
      throw network('UND_ERR_CONNECT_TIMEOUT');
    }
  };
  const failed=await f.run({sleep:async()=>{}});
  assert.equal(calls(f,'celestrak.org'),2);
  assert.equal(failed.full,new Date(f.time).toISOString());
  assert.match(failed.issues.join(),/GP directory.*outside freshness/);
  assert.match(failed.warnings.join(),/Deferred.*space, eop, owners/);
  for(const key of ['space','eop','owners']){
    assert.equal(f.ledger().next[key],before.next[key]);
    assert.equal(f.ledger().checked[key],before.checked[key]);
  }
  f.respond=null;f.advance(2);f.epoch=f.time;
  const good=await f.run();
  assert.deepEqual(good.issues,[]);assert.deepEqual(good.warnings,[]);
  assert.equal(calls(f,'Last5Years'),2);assert.equal(calls(f,'satcat.csv'),1);
  assert.equal(good.checked.eop,f.time);
});

test('daily timeouts retain checked tables through one miss, then escalate once and recover',async()=>{
  const f=fixture();await first(f);
  const previous=f.head();
  f.advance(25);f.epoch=f.time;f.version='v2';f.requests.length=0;
  f.respond=url=>{
    if(url.includes('EOP-')||url.endsWith('/satcat.csv'))throw network('ECONNRESET');
  };
  const missed=await f.run();
  assert.deepEqual(missed.issues,[]);
  assert.match(missed.warnings.join(),/Earth orientation.*SATCAT/);
  assert.equal(calls(f,'satcat.csv'),1);
  assert.equal(f.head().files.eop.sha256,previous.files.eop.sha256);
  assert.equal(f.ledger().changed.owners,missed.checked.owners);
  f.advance(2);f.epoch=f.time;f.version='v3';
  assert.deepEqual((await f.run()).issues,[]);
  assert.equal(calls(f,'satcat.csv'),1);
  f.advance(22);f.epoch=f.time;f.version='v4';
  assert.equal((await f.run()).issues.length,2);
  const held=await f.run();
  assert.equal(held.issues.length,0);assert.equal(held.warnings.length,2);
  assert.match(held.warnings.join(),/Ongoing.*previous attempt/);
  f.advance(4);f.epoch=f.time;f.version='v5';
  assert.match((await f.run()).issues.join(),/outside freshness/);
  assert.equal((await f.run()).issues.length,0);
  f.advance(22);f.epoch=f.time;f.version='v6';f.respond=null;
  const ok=await f.run();
  assert.deepEqual(ok.issues,[]);assert.deepEqual(ok.warnings,[]);
  assert.equal(ok.checked.eop,f.time); // 304 also renews the successful check.
  assert.equal(ok.checked.owners,f.time);
  assert.deepEqual(f.ledger().alerted,{});
});

test('an aging pair of orbital catalogs escalates once even with no provider error',async()=>{
  const f=fixture();await first(f);
  f.advance(23);await first(f);
  f.advance(1.5);
  const stale=await f.run();
  assert.equal(stale.issues.length,1);
  assert.match(stale.issues.join(),/Both orbital publications/);
  const held=await f.run();
  assert.deepEqual(held.issues,[]);
  assert.match(held.warnings.join(),/Ongoing.*Both orbital publications/);
  f.advance(3);f.epoch=f.time;f.version='v2';f.respond=null;
  assert.match(refreshSummary(await f.run()),/Healthy/);
  assert.deepEqual(f.ledger().alerted,{});
});

test('one pre-connect retry uses the original reservation, timeout and validators',async()=>{
  const f=fixture();
  await first(f);
  f.requests.length=0;
  f.advance(4);f.epoch=f.time;
  const attempts=new Map();
  let delays=0;
  f.respond=(url,options)=>{
    if(!url.includes('gp.php')&&!url.includes('SW-'))return;
    assert.equal(options.redirect,'manual');
    if(url.includes('SW-'))assert.equal(options.headers['If-None-Match'],'"daily"');
    const next=url.includes('gp.php')?f.ledger().poll.next:f.ledger().next.space;
    assert.ok(next>f.time);
    if(!attempts.has(url)){
      attempts.set(url,{signal:options.signal,next});
      throw network(url.includes('gp.php')?'UND_ERR_CONNECT_TIMEOUT':'EAI_AGAIN');
    }
    assert.equal(next,attempts.get(url).next);
    assert.equal(options.signal,attempts.get(url).signal);
  };
  const result=await f.run({sleep:async()=>{delays++}});
  assert.deepEqual(result.issues,[]);assert.deepEqual(result.warnings,[]);
  assert.equal(delays,2);assert.equal(result.notices.length,2);
  assert.equal(calls(f,'jsonDir'),1);assert.equal(calls(f,'gp.php'),2);assert.equal(calls(f,'SW-'),2);
  assert.equal(f.ledger().spaceChecked,f.time);
  assert.equal(result.active,new Date(f.time).toISOString());
});

test('a missed eligible poll is warned once per run, escalates on a second miss and clears on recovery',async()=>{
  const f=fixture();
  await first(f);
  const old=f.head();
  f.advance(4);f.epoch=f.time;f.version='v2';f.requests.length=0;
  f.respond=url=>{
    if(url.includes('gp.php'))throw network('ECONNRESET');
    if(url.includes('SW-'))throw network('UND_ERR_CONNECT_TIMEOUT');
  };
  const run=()=>f.run({sleep:async()=>{}});
  const missed=await run();
  assert.deepEqual(missed.issues,[]);
  assert.equal(missed.changed,true);
  assert.equal(missed.active,old.active);
  assert.equal(missed.full,new Date(f.time).toISOString());
  assert.equal(missed.warnings.length,2);
  assert.match(missed.warnings[0],/Active CSV.*ECONNRESET/);
  assert.match(missed.warnings[1],/Space weather.*after one connection retry/);
  assert.doesNotMatch(JSON.stringify([missed,f.ledger()]),/private address/);
  assert.equal(calls(f,'gp.php'),1);assert.equal(calls(f,'SW-'),2);
  f.advance(1);f.requests.length=0;
  const held=await run();
  assert.equal(held.changed,false);assert.deepEqual(held.issues,[]);
  assert.ok(held.warnings.every(w=>w.includes('previous attempt')));
  assert.equal(f.requests.length,0);
  f.advance(2);
  const repeated=await run();
  assert.equal(repeated.issues.length,2);assert.deepEqual(repeated.warnings,[]);
  f.advance(3);f.respond=null;f.epoch=f.time;
  const recovered=await run();
  assert.deepEqual(recovered.issues,[]);assert.deepEqual(recovered.warnings,[]);
  assert.deepEqual(f.ledger().transient,{});
});

test('bootstrap, stale data, certificate and mixed errors stay hard failures and are never retried blindly',async()=>{
  const f=fixture();
  f.respond=url=>{if(url.includes('jsonDir'))throw network('UND_ERR_SOCKET')};
  const firstTry=await f.run();
  assert.equal(firstTry.sequence,undefined);
  assert.match(firstTry.issues.join(),/GP directory.*UND_ERR_SOCKET/);
  f.advance(2);f.respond=null;f.epoch=f.time;
  await first(f);
  f.requests.length=0;f.advance(8);f.epoch=f.time;
  f.respond=url=>{
    if(url.includes('jsonDir'))throw network('UND_ERR_SOCKET');
    if(url.includes('SW-'))throw network('ERR_TLS_CERT_ALTNAME_INVALID');
  };
  const expired=await f.run();
  assert.equal(expired.issues.length,2);assert.deepEqual(expired.warnings,[]);
  assert.equal(calls(f,'jsonDir'),1);assert.equal(calls(f,'SW-'),1);
  f.advance(4);f.epoch=f.time;f.requests.length=0;
  f.respond=url=>{
    if(url.includes('gp.php'))throw new TypeError('fetch failed',{cause:new AggregateError([
      network('ENETUNREACH').cause,network('ECONNRESET').cause])});
  };
  assert.match((await f.run()).issues.join(),/ENETUNREACH, ECONNRESET/);
  assert.equal(calls(f,'gp.php'),1);
});

test('a recent legacy fetch failure stays visible until its reservation expires',async()=>{
  const f=fixture();await first(f);
  const row=f.files.get(state),ledger=f.ledger();
  delete ledger.transient;
  ledger.failures.active='fetch failed';ledger.poll.next=f.time+3600000;
  row.body=Buffer.from(JSON.stringify(ledger));
  f.requests.length=0;
  const held=await f.run();
  assert.deepEqual(held.issues,[]);
  assert.match(held.warnings.join(),/active: fetch failed \(previous attempt\).*Next eligible/);
  assert.deepEqual(f.requests,[]);
  f.advance(2);f.epoch=f.time;
  assert.deepEqual((await f.run()).warnings,[]);
});

test('a pre-upgrade pause retains old warnings and cannot suppress a fresh failure on another source',async()=>{
  const f=fixture();await first(f);
  const row=f.files.get(state),ledger=f.ledger();
  delete ledger.checked;delete ledger.alerted;
  ledger.paused.celestrak=ledger.poll.paused='CelesTrak GP directory returned HTTP 403';
  ledger.failures={active:ledger.poll.paused,eop:'Earth orientation timeout',owners:'fetch failed'};
  row.body=Buffer.from(JSON.stringify(ledger));
  f.requests.length=0;
  f.advance(70);f.epoch=f.time;f.version='v2';
  const held=await f.run();
  assert.deepEqual(held.issues,[]);
  assert.equal(held.checked.space,ledger.spaceChecked);
  assert.match(held.warnings.join(),/Ongoing.*eop:.*owners:.*paused.*403/);
  assert.equal(calls(f,'celestrak.org'),0);
  f.advance(2);
  f.respond=url=>url.endsWith('manifest.json')?new Response('temporary',{status:503}):null;
  const firstMiss=await f.run();
  assert.deepEqual(firstMiss.issues,[]);
  assert.match(firstMiss.warnings.join(),/full: HTTP 503/);
  f.advance(2);
  const repeated=await f.run();
  assert.equal(repeated.issues.length,1);
  assert.match(repeated.issues[0],/full: HTTP 503/);
  f.respond=null;f.advance(2);f.version='v3';f.epoch=f.time;
  const recovered=await f.run({resume:'celestrak'});
  assert.deepEqual(recovered.issues,[]);assert.deepEqual(recovered.warnings,[]);
});

test('only reviewed, explicitly enabled main jobs can write, no data publish on push',()=>{
  const workflow=name=>parse(readFileSync('.github/workflows/'+name+'.yml','utf8'));
  const feeds=workflow('feeds'),app=workflow('production');
  assert.deepEqual(Object.keys(feeds.on),['schedule','workflow_dispatch']);
  assert.equal(feeds.on.schedule[0].cron,'17 */2 * * *');
  for(const w of [feeds,app]){
    assert.deepEqual(w.permissions,{contents:'read'});
    assert.equal(w.concurrency['cancel-in-progress'],false);
  }
  const node=app.jobs.verify.steps.at(-1),pages=app.jobs.pages,data=feeds.jobs.publish;
  for(const [job,flag] of [[data,'PUBLISH'],[pages,'PAGES'],[node,'DEPLOY']]){
    assert.ok(job.if.includes("vars.ORBIT_"+flag+" == 'enabled'"));
    assert.match(job.if,/vars.ORBIT_DATA_REVIEWED == 'yes'/);
    assert.match(job.if,/github.ref == 'refs\/heads\/main'/);
    if(job!==data)assert.ok(job.if.includes("!contains(github.event.head_commit.message, '[no deploy]')"));
  }
  assert.equal(pages.needs,'verify');
  assert.equal(data['timeout-minutes'],4);
  assert.match(data.if,/vars.ORBIT_DATA_MODE == 'scheduled'/);
  const build=pages.steps.at(-2).run;
  assert.match(build,/standalone\)\s+\[\[ "\$ORBIT_PUBLISH" == disabled \]\]\s+unset ORBIT_FEED_ORIGIN/);
  assert.match(build,/scheduled\) node hosting\/preflight.mjs/);
  for(const job of [app.jobs.verify,pages]){
    assert.doesNotMatch(JSON.stringify(job.steps.slice(0,-1)),/secrets\./);
  }
  assert.doesNotMatch(JSON.stringify(data.steps.slice(0,-4)),/secrets\./);
  assert.doesNotMatch(JSON.stringify(data.steps.at(-4)),/ORBIT_D1_TOKEN|SPACE_TRACK/);
  assert.doesNotMatch(JSON.stringify(data.steps.at(-3)),/CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(JSON.stringify(data.steps.at(-2)),/ORBIT_D1_TOKEN|SPACE_TRACK/);
  assert.match(data.if,/ORBIT_FEED_PROJECT != vars.ORBIT_PAGES_PROJECT/);
  assert.match(data.if,/ORBIT_D1_FREE_CONFIRMED == 'yes'/);
  assert.doesNotMatch(JSON.stringify(feeds),/R2_/);
  assert.throws(()=>remoteQuery({}),/configuration/);
});

test('conditional publication, source schedules across runners, 304, no unchanged uploads and previous release retention',async()=>{
  const f=fixture();
  await first(f);
  assert.equal(f.head().sequence,1);
  assert.deepEqual(asset(f,'catalog').labels.objects[25544],['US','payload',['Science']]);
  assert.equal(asset(f,'sites').features[0].properties.attempts,1);
  assert.equal(asset(f,'provenance').version,'v1');
  const old='/public-data/feeds/blobs/'+f.head().files.catalog.sha256+'.gz';
  for(const k of f.files.keys())assert.match(k,/^\/(public-data\/feeds\/|private-data\/publisher\/)/);
  assert.equal(f.files.get(old).headers['cache-control'],'immutable');
  f.requests.length=0;f.operations.length=0;
  assert.equal((await f.run()).changed,false);
  assert.equal(f.requests.length,0);
  assert.ok(!f.operations.some(([op,k])=>k.startsWith('/public-data')&&op!=='GET'));
  f.advance(2);
  await first(f);
  assert.equal(calls(f,'gp.php'),0);
  assert.equal(calls(f,'manifest.json'),1);
  assert.equal(calls(f,'Last5Years'),0);
  f.advance(1);f.epoch=f.time;
  await first(f);
  assert.equal(calls(f,'Last5Years'),1);
  assert.equal(f.head().sequence,2);
  assert.ok(f.files.has(old));
  f.advance(24*7);
  // The fixture leaves its primary publication frozen for a week.
  f.respond=url=>url.endsWith('/SHA256SUMS')?new Response('unavailable',{status:503}):null;
  assert.match((await f.run()).issues.join(),/HTTP 503/);
  assert.ok(f.files.has(old));
  assert.equal(calls(f,'launch.tsv'),0);
  assert.equal(calls(f,'active.tsv'),1);
  assert.equal(calls(f,'EOP-'),1);
  assert.equal(f.head().sequence,2);
});

test('broad supplement checks both hashes, epochs, coverage and preserves OMM-only IDs',async()=>{
  const now=Date.UTC(2026,11,23),old=now-20*86400000;
  const elements=Array.from({length:10},(_,i)=>[String(i?i:270449),'Stored',i===2?now:old]);
  const rows=elements.slice(1).map(([id])=>[id,'New',now-1000]);
  const merged=supplement({elements},rows,now);
  assert.equal(merged.unmatched,1);
  assert.equal(merged.updated,8);
  assert.equal(merged.elements[0],elements[0]);
  assert.equal(merged.elements[2],elements[2]);
  assert.throws(()=>supplement({elements},rows.slice(1),now),/Partial/);
  assert.throws(()=>supplement({elements},rows.concat(rows[0]),now),/identifier/);
  assert.throws(()=>supplement({elements},rows.map(r=>[r[0],r[1],old]),now),/stale/);
  const previous={elements:[['5','VANGUARD 1',old]],publishedAt:new Date(old).toISOString(),version:'original'};
  const raw='VANGUARD 1\n1 00005U 58002B   26355.98907906  .00000243  00000+0  28172-3 0  9990\n2 00005  34.2590  94.6087 1840747 265.4056  73.5130 10.86120035463708\n';
  const files={'catalog.tle':raw,'updated.txt':'2026-12-22T21:31:37Z\n'};
  files.SHA256SUMS=Object.entries(files).map(([k,v])=>createHash('sha256').update(v).digest('hex')+'  '+k).join('\n');
  const read=async url=>new Response(files[url.split('/').pop()]);
  const refresh=p=>refreshBroad(p,async()=>null,read,now);
  const fresh=await refresh(previous);
  assert.equal(fresh.manifest.primary.version,'original');
  assert.equal(fresh.manifest.mirror.updated,1);
  assert.equal(await refresh(fresh),null);
  files['catalog.tle']+='x';
  await assert.rejects(refresh(previous),/checksum/);
  files['updated.txt']+='x';
  await assert.rejects(refresh(previous),/checksum/);
  const restored={...previous,publishedAt:new Date(now).toISOString()};
  assert.equal(await refreshBroad(fresh,async()=>restored,read,now),restored);
});

test('CelesTrak refusal is durable, never leaks the body, manual resume respects the prior reservation',async()=>{
  const f=fixture();
  f.respond=url=>url.includes('gp.php')?new Response('private diagnostic',{status:403}):null;
  assert.match((await f.run()).issues.join(),/paused.*403/);
  assert.doesNotMatch(JSON.stringify(f.ledger()),/private diagnostic/);
  assert.equal(calls(f,'Last5Years'),0);
  f.advance(4);f.respond=null;
  assert.ok((await f.run()).issues.length);
  assert.equal(calls(f,'gp.php'),1);
  assert.equal((await f.run({resume:'celestrak'})).changed,true);
  assert.equal(calls(f,'gp.php'),2);
  f.advance(2);f.epoch=f.time;
  f.respond=url=>url.includes('gp.php')?new Response(null,{status:403}):null;
  await f.run();
  await f.run({resume:'celestrak'});
  assert.equal(calls(f,'gp.php'),3);
  assert.equal(f.head().sequence,1);
});

test('a weather refusal reports only safe diagnostic categories and stops all remaining provider requests',async()=>{
  const f=fixture();await first(f);
  f.advance(24);f.epoch=f.time;f.version='v2';f.requests.length=0;
  f.respond=url=>url.includes('SW-')?new Response('192.0.2.12 temporarily blocked for private details',
    {status:403,headers:{'Retry-After':'3600'}}):null;
  const refused=await f.run();
  assert.match(refused.issues.join(),/Space weather.*403.*temporary block indicated.*Retry-After 3600 s/);
  assert.doesNotMatch(JSON.stringify([refused,f.ledger()]),/192\.0\.2|private details/);
  assert.equal(calls(f,'SW-'),1);
  assert.equal(calls(f,'EOP-'),0);
  assert.equal(calls(f,'satcat.csv'),0);
  f.advance(4);f.requests.length=0;
  const held=await f.run();
  assert.equal(calls(f,'celestrak.org'),0);
  assert.deepEqual(held.issues,[]);
  assert.match(held.warnings.join(),/paused.*403/);
});

test('partial or bad initial downloads cannot become a release on retry',async()=>{
  const f=fixture();
  f.respond=url=>url.includes('SW-')?new Response('invalid'):null;
  assert.match((await f.run()).issues.join(),/columns/);
  assert.equal((await f.run()).changed,false);
  assert.equal(f.files.has('/public-data/feeds/revision.json'),false);
  f.advance(3);f.respond=null;
  await first(f);
  f.advance(2);f.epoch=f.time;
  f.respond=url=>url.includes('gp.php')?new Response('invalid'):null;
  assert.ok((await f.run()).issues.length);
  assert.equal(f.head().sequence,1);
});

test('failed head write preserves old release, staged snapshots recover without duplicate fetch',async()=>{
  const f=fixture();
  await first(f);
  f.advance(2);f.epoch=f.time;
  f.fail=(method,key)=>method==='PUT'&&key.endsWith('revision.json');
  await assert.rejects(f.run(),/503/);
  assert.equal(f.head().sequence,1);
  f.requests.length=0;f.fail=null;
  await first(f);
  assert.equal(f.head().sequence,2);
  assert.equal(f.requests.length,0);
  f.files.delete(state);
  for(let i=0;i<2;i++)await assert.rejects(f.run(),/ledger/);
  assert.equal(f.requests.length,0);
});

test('two concurrent cold starts permit only one writer and one Active request',async()=>{
  const f=fixture();
  const results=await Promise.allSettled([f.run(),f.run()]);
  const failures=results.filter(r=>r.status==='rejected');
  assert.equal(failures.length,1);
  assert.match(failures[0].reason.message,/412|already running/);
  assert.equal(calls(f,'gp.php'),1);
});

test('optional direct Space-Track login is private and never redirects or falls back on refusal',async()=>{
  const f=fixture();
  const credentials={identity:'fake-login',password:'fake-secret'};
  f.respond=(url,o)=>{
    if(o.body){
      assert.equal(url,'https://www.space-track.org/ajaxauth/login');
      assert.equal(o.redirect,'manual');
      assert.equal(o.body.get('password'),credentials.password);
    }
  };
  assert.deepEqual((await f.run({credentials})).issues,[]);
  assert.equal(asset(f,'catalog').full.provider,'space-track');
  for(const [key,obj] of f.files)assert.doesNotMatch((key.endsWith('.gz')?gunzipSync(obj.body):obj.body).toString(),/fake-login|fake-secret/);
  f.advance(2);
  f.respond=url=>url.endsWith('/login')?new Response(null,{status:302}):null;
  assert.match((await f.run({credentials})).issues.join(),/paused/);
  assert.equal(calls(f,'aboveus.space'),0);
});

test('public preflight checks actual cross-origin headers and every blob, including provenance',async()=>{
  const f=fixture();
  await first(f);
  const server=await f.serve();
  const check=()=>preflight(server.url,'https://app.example.org',{local:true});
  try{
    assert.equal(await check(),1);
    f.cors='https://wrong.example.org';
    await assert.rejects(check(),/CORS/);
    f.cors='*';f.corrupt=true;
    await assert.rejects(check(),/integrity/);
    await assert.rejects(preflight(server.url,'https://app.example.org'),/HTTPS/);
  }finally{await server.close();}
});
