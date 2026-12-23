import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import * as local from '../public/site-mode.mjs';
import {published} from '../public/published-feeds.mjs';

const source=await readFile(new URL('../public/site-mode.mjs',import.meta.url),'utf8');
const bundled='/orbit-assets/spaceports/sites.geojson';
const origin='https://data.example.org';
function fileMode(feedOrigin='',disconnected=false){
  // Exercise release substitutions in memory. Only the protocol leaf can be
  // resolved here, so a dependency back through published-feeds cannot hide.
  const code=source.replace('staticSite = false','staticSite = true')
    .replace('DISCONNECTED = false','DISCONNECTED = '+disconnected)
    .replace("feedOrigin = ''",'feedOrigin = '+JSON.stringify(feedOrigin))
    .replace('./feed-reader.mjs',new URL('../public/feed-reader.mjs',import.meta.url).href);
  return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
}

test('local, file-only and disconnected modes use packaged sites without feed access',async t=>{
  assert.equal(published,local.published);
  assert.equal(local.staticSite,false);
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    return Response.json({name:'bundled'});
  });
  for(const mode of [local,await fileMode(),await fileMode('',true),await fileMode(origin,true)]){
    assert.equal(await mode.published('sites',{origin}),undefined);
    assert.deepEqual(await mode.launchSites(),{name:'bundled'});
  }
  assert.deepEqual(calls,Array(4).fill(bundled));
});

test('hosted site requests share the reviewed origin and fall back on failed integrity',async t=>{
  const mode=await fileMode(origin);
  const value={features:[{properties:{model:'pad.glb'},geometry:{coordinates:[0,0]}}]};
  const raw=Buffer.from(JSON.stringify(value)),blob=gzipSync(raw);
  const entry={sha256:createHash('sha256').update(blob).digest('hex'),size:blob.length,raw:raw.length};
  const files=Object.fromEntries(['catalog','sites','eop','space','provenance'].map(key=>[key,entry]));
  const calls=[];
  let corrupt=false;
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    calls.push({url,opts});
    if(url===bundled)return Response.json({name:'bundled'});
    if(url===origin+'/feeds/revision.json')return Response.json({schema:1,sequence:1,publishedAt:1,files});
    return new Response(corrupt?Buffer.alloc(blob.length):blob);
  });
  assert.equal(await mode.published('sites',{localOnly:true}),undefined);
  assert.equal(await mode.published('invalid'),undefined);
  assert.equal(calls.length,0);
  assert.deepEqual((await mode.published('sites',{origin:'https://untrusted.example.org'})).value,value);
  assert.deepEqual(await mode.launchSites(),value);
  corrupt=true;
  assert.deepEqual(await mode.launchSites(),{name:'bundled'});
  assert.equal(calls.pop().url,bundled);
  assert.deepEqual(calls.map(c=>c.url),Array(3).fill([origin+'/feeds/revision.json',origin+'/feeds/blobs/'+entry.sha256+'.gz']).flat());
  for(const {opts} of calls){
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.referrerPolicy,'no-referrer');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.mode,'cors');
  }
});
