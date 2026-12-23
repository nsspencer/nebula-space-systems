import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,mkdir,readFile,writeFile,rm,copyFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {agentPolicy} from '../public/agent-policy.mjs';
import {offlinePolicy,policies,caddy} from '../hosting/disconnected.mjs';
import {archivedTables,copyData,index,indexTiles,tableSummary,tileKey} from '../hosting/disconnected-pack.mjs';
import sharp from 'sharp';
import {parseEnvironment} from '../public/force-editor.mjs';
import {cloudReadout} from '../public/orbit-imagery.mjs';
import {preview} from '../hosting/preview.mjs';

async function temporary(t){
  const dir=await mkdtemp(join(tmpdir(),'nss-disconnected-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test('AI policy defaults to no other origins, rejects unknown fields and public destinations',()=>{
  const p=offlinePolicy();
  assert.equal(p.offline,true);
  assert.deepEqual(p.allowedOrigins,[]);
  assert.deepEqual(p.providers,['webmcp']);
  assert.equal(agentPolicy(p).allows('bridge'),false);
  for(const input of [{token:'private'},{offline:false},{allowedOrigins:null},{role:'admin'},{maxGrants:['system']},
    ...['https://example.com','http://ollama.internal:11434','https://127.0.0.1/path','https://10.0.0.1.example.com',
      'https://172.32.0.12','https://192.168.2.3:9000/?token=secret','https://user@local','*','data:text/plain,hi'].map(origin=>({allowedOrigins:[origin]}))])
    assert.throws(()=>offlinePolicy(input),/Invalid offline/);
});

test('AI access requires matching origin, protocol and approval. Workers never inherit LAN access',async()=>{
  const input=offlinePolicy({allowedOrigins:['https://ollama.internal:8443','https://10.1.2.3','https://172.24.0.3',
    'https://ai','https://192.168.2.3','http://127.0.0.1:4174'],role:'observer',requireToken:true});
  const p=agentPolicy(input);
  assert.deepEqual(p.grants,['read']);
  const request={url:'https://ollama.internal:8443/api/chat',provider:'ollama'};
  assert.throws(()=>p.authorize(request),/token/);
  const fetcher=p.authorize({...request,token:'fixture'});
  assert.throws(()=>fetcher('https://ai/model'),/outside/);
  assert.throws(()=>fetcher('https://public.example.com'),/origin/);
  const html=await readFile('public/index.html','utf8');
  const acl=policies(html,input);
  assert.match(acl.document,/wss:\/\/ollama\.internal:8443/);
  assert.match(acl.document,/ws:\/\/127\.0\.0\.1:4174/);
  assert.match(acl.document,/sha256-/);
  assert.doesNotMatch(acl.document,/'unsafe-eval'/);
  assert.doesNotMatch(acl.worker,/ollama|https?:|wss?:/);
  assert.match(acl.sandbox,/connect-src 'none'/);
  assert.equal(policies(html.replaceAll('\r\n','\n'),input).document,acl.document);
  assert.match(caddy(acl),/tls internal/);
});

test('historical tables round-trip through the same browser parser, including previous-day F10.7',async t=>{
  const dir=await temporary(t);
  await mkdir(join(dir,'feeds'));
  await archivedTables(dir);
  const space=await readFile(join(dir,'feeds/space.csv'),'utf8');
  const eop=await readFile(join(dir,'feeds/eop.csv'),'utf8');
  assert.deepEqual(tableSummary(space,'space'),{start:'2024-03-02',end:'2024-04-03',lastObserved:'2024-04-03'});
  const epoch=Date.UTC(2024,2,18);
  const weather=JSON.parse(await readFile('validation/inputs/realized-weather.json','utf8'));
  const observed=JSON.parse(await readFile('validation/inputs/truth-environment.json','utf8'));
  for(const row of parseEnvironment(space,'weather',epoch,40))assert.deepEqual(row,weather.find(r=>r[0]===row[0]));
  for(const row of parseEnvironment(eop,'eop',epoch,15)){
    const r=observed.find(v=>v.ms===row[0]);
    assert.deepEqual(row,[r.ms,r.ut1,r.x,r.y,'OBS',r.dpsi,r.deps]);
  }
  assert.throws(()=>tableSummary(space.replace('2024-03-02','2024-03-03'),'space'),/nonconsecutive/);
  assert.throws(()=>parseEnvironment(space,'weather',Date.UTC(2030,1,1)),/does not cover/);
});

test('only explicit data files transfer, with a trusted whole-tree hash and no silent replacements',async t=>{
  const src=await temporary(t),dst=await temporary(t);
  await mkdir(join(src,'feeds'));
  await archivedTables(src);
  const receipt=await index(src);
  assert.deepEqual(await index(src,true,receipt.sha256),receipt);
  await assert.rejects(index(src,true,'0'.repeat(64)),/Checksum mismatch/);
  await writeFile(join(src,'agent-settings.mjs'),'export const bad=true;');
  await assert.rejects(index(src,true,receipt.sha256),/Checksum mismatch/);
  await assert.rejects(copyData(src,dst,{override:true}),/Unknown pack entry/);
});

test('tile address validation, sparse offline tile loading and no provider fallback',async t=>{
  for(const bad of ['tiles/day/4/0/20.jpg','tiles/day/4/0/1.png','tiles/night/4/0/0.jpg','tiles/day/4/0/01.jpg',
    'tiles/cloud/4/0/1.png','tiles/../app.mjs','tiles/surface/8/0/512.jpg'])assert.equal(tileKey(bad),undefined);
  assert.equal(tileKey('tiles/surface/8/0/511.jpg'),'surface/8/0/511');
  const root=await temporary(t);
  await mkdir(join(root,'tiles/day/4/1'),{recursive:true});
  const pixel=await sharp({create:{width:512,height:512,channels:3,background:'#254866'}}).jpeg().toBuffer();
  for(const x of [2,3,14])await writeFile(join(root,'tiles/day/4/1/'+x+'.jpg'),pixel);
  const {count,tileRows}=await indexTiles(root);
  assert.equal(count,3);
  assert.deepEqual(tileRows,{'day/4/1':[2,3,14,14]});
  const source=await readFile('public/site-mode.mjs','utf8');
  await writeFile(join(root,'site-mode.mjs'),source.replace('DISCONNECTED = false','DISCONNECTED = true'));
  for(const file of ['orbit-imagery.mjs','earth-tiles.mjs'])await copyFile('public/'+file,join(root,file));
  const {configureTiles,tilePresent,createTileQueue}=await import(pathToFileURL(join(root,'earth-tiles.mjs')));
  configureTiles('direct',tileRows);
  assert.equal(tilePresent('day/4/1/14'),true);
  assert.equal(tilePresent('day/4/1/7'),false);
  const calls=[];
  const loader=createTileQueue(async url=>{
    calls.push(url);
    return new Response(new Uint8Array(200),{headers:{'Content-Type':'image/jpeg'}});
  });
  const {signal}=new AbortController();
  await loader('day/4/1/2',signal);
  await assert.rejects(loader('day/4/1/1',signal),/Invalid tile/);
  assert.deepEqual(calls,['/tiles/day/4/1/2.jpg']);
  const note=cloudReadout({offline:true,observations:{Snapshot:Date.UTC(2025,2,4)}},performance.now());
  assert.equal(note.short,'2025-03-04');
  assert.equal(note.status,'cached');
});

test('preview sends separate worker policies including strict project inspection',async t=>{
  const dir=await temporary(t);
  for(const file of ['index.html','worker.mjs','extension-worker.mjs','inspection-worker.mjs'])await writeFile(join(dir,file),'');
  const acl=policies(await readFile('public/index.html','utf8'),offlinePolicy());
  const app=await preview(0,dir,acl);
  t.after(app.close);
  for(const [path,mode] of [['/','document'],['/worker.mjs','worker'],['/extension-worker.mjs','sandbox'],['/inspection-worker.mjs','sandbox']]){
    const res=await fetch(app.url+path,{method:'HEAD'});
    assert.equal(res.status,200);
    assert.equal(res.headers.get('content-security-policy'),acl[mode]);
    assert.equal(res.headers.get('x-dns-prefetch-control'),'off');
  }
});
