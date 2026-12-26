import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fixture} from './fixture.mjs';

import {exportFeeds,feedHeaders,prepareDelivery} from '../feed-pages.mjs';
import {currentRelease} from '../pages-state.mjs';
import {preflight} from '../preflight.mjs';

const site='https://www.example.org';
test('empty Pages bootstrap, authenticated project check, retry and ledger reset protection',async t=>{
  const f=fixture(),parent=await workspace(t);
  const env={PROJECT:'test-feeds',CLOUDFLARE_ACCOUNT_ID:'0'.repeat(32),CLOUDFLARE_API_TOKEN:'sample',
    ORBIT_FEED_ORIGIN:'https://data.example.org',ORBIT_SITE_ORIGIN:site,RUNNER_TEMP:parent,GITHUB_OUTPUT:join(parent,'results')};
  const project={name:env.PROJECT,production_branch:'main',subdomain:'test-feeds.pages.dev'};
  let down=false;
  const lookup=async(url,options)=>{
    assert.equal(options.redirect,'error');
    if(new URL(url).hostname==='api.cloudflare.com'){
      assert.equal(options.headers.Authorization,'Bearer sample');
      return Response.json({success:true,result:project});
    }
    assert.equal(options.headers,undefined);
    assert.equal(url,'https://test-feeds.pages.dev/feeds/revision.json');
    return down?new Response(null,{status:404}):Response.json(f.head());
  };
  assert.equal(await currentRelease(env,lookup),'empty');
  const first=await f.run();
  await prepareDelivery(env,f.stores().publicStore,first,null);
  assert.match(await readFile(env.GITHUB_OUTPUT,'utf8'),/^directory=/);
  project.canonical_deployment={id:'first'};
  const live=JSON.parse(await currentRelease(env,lookup));
  const fresh=fixture();
  await assert.rejects(fresh.run({live}),/ledger/);
  assert.equal(fresh.requests.length,0);
  env.GITHUB_OUTPUT=join(parent,'unchanged');
  await prepareDelivery(env,f.stores().publicStore,await f.run({live}),live);
  await assert.rejects(readFile(env.GITHUB_OUTPUT),{code:'ENOENT'});
  down=true;
  await assert.rejects(currentRelease(env,lookup),/Cannot verify/);
});
const workspace=async t=>{
  const dir=await mkdtemp(join(tmpdir(),'orbital-feeds-test-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  return dir;
};
test('only a fresh, isolated transport miss can leave the Actions error flag unset',async t=>{
  const f=fixture(),parent=await workspace(t),{publicStore}=f.stores();
  const env={ORBIT_SITE_ORIGIN:site,ORBIT_FEED_ORIGIN:'https://data.example.org',
    RUNNER_TEMP:parent,GITHUB_OUTPUT:join(parent,'out')};
  await f.run();
  f.advance(2);f.epoch=f.time;f.version='v2';
  f.respond=url=>{if(url.includes('gp.php'))throw new TypeError('fetch failed',{cause:{code:'ECONNRESET'}})};
  const prior=f.head();
  const first=await f.run();
  await prepareDelivery(env,publicStore,first,prior);
  assert.equal(first.warnings.length,1);
  const flags=await readFile(env.GITHUB_OUTPUT,'utf8');
  assert.match(flags,/directory=/);
  assert.doesNotMatch(flags,/issues=yes/);
  f.advance(2);f.epoch=f.time;
  const current=f.head();
  const second=await f.run();
  await prepareDelivery(env,publicStore,second,current);
  assert.match(await readFile(env.GITHUB_OUTPUT,'utf8'),/issues=yes/);
});
test('cached public snapshots survive outages, failed delivery, traffic and integrity errors with no database reads per visitor',async t=>{
  const f=fixture(),parent=await workspace(t);
  const stores=f.stores();
  const args={...stores,site,parent};
  assert.deepEqual((await f.run(stores)).issues,[]);
  const first=await exportFeeds(args);
  const previous=JSON.parse(await readFile(join(first,'feeds/revision.json')));
  assert.equal(await exportFeeds({...args,previous}),null);
  f.advance(3);f.epoch=f.time;
  assert.equal((await f.run(stores)).sequence,2);
  const next=await exportFeeds({...args,previous});
  const retry=await exportFeeds({...args,previous});
  assert.ok(retry&&next!==retry);
  await assert.rejects(exportFeeds({...args,previous:{...previous,sequence:3}}),/newer/);
  const paths=(await readdir(next,{recursive:true})).map(p=>p.replaceAll('\\','/'));
  assert.ok(paths.every(k=>/^(?:404\.html|_headers|feeds|feeds\/revision.json|feeds\/blobs(?:\/[a-f0-9]{64}\.gz)?)$/.test(k)));
  assert.ok(paths.includes('feeds/blobs/'+previous.files.catalog.sha256+'.gz'));
  const headers=await readFile(join(next,'_headers'),'utf8');
  assert.ok(headers.includes('Access-Control-Allow-Origin: '+site));
  assert.match(headers,/no-store/);
  assert.match(headers,/immutable, no-transform/);
  assert.throws(()=>feedHeaders('https://www.example.org/\nX: value'));
  const files=new Map();
  for(const k of paths.filter(p=>/\.(json|gz)$/.test(p))){
    files.set('/'+k,{body:await readFile(join(next,k)),headers:{'cache-control':k.endsWith('.json')?'no-store':'immutable'}});
  }
  const data=await f.serve(files);
  t.after(()=>data.close());
  const n=f.operations.length;
  f.fail=()=>true;
  assert.equal(await preflight(data.url,site,{local:true}),2);
  for(let i=0;i<100;i++){
    const response=await fetch(data.url+'/feeds/revision.json');
    assert.equal((await response.json()).sequence,2);
  }
  assert.equal(f.operations.length,n);
  assert.equal(f.publicReads.length,106);
  f.fail=null;
  const path='/public-data/feeds/blobs/'+f.head().files.catalog.sha256+'.gz';
  f.files.get(path).body=Buffer.from('damage');
  await assert.rejects(exportFeeds(args),/integrity/);
  assert.equal(await preflight(data.url,site,{local:true}),2);

});
