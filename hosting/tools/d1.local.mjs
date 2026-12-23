// Isolated Cloudflare workerd test. No account, credentials or provider traffic.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {d1Stores} from './d1.mjs';
import {fixture} from './fixture.mjs';
import {bundled} from '../feeds.mjs';
import {exportFeeds} from '../feed-pages.mjs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const parent=await mkdtemp(join(tmpdir(),'of-d1-'));
const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,workers:[{name:'publisher',modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',
  compatibilityDate:'2025-06-01',d1Databases:['DB']}]}));
try{
  const db=await mf.getD1Database('DB','publisher');
  const open=()=>d1Stores(async(sql,params=[])=>{
    const result=await db.prepare(sql).bind(...params).all();
    assert.ok(result.success);
    return result.results;
  });
  const f=fixture();
  const base=await bundled();
  // Stage the real packaged catalogs plus deterministic small weather fixtures.
  const stores=await open();
  assert.equal((await f.run(stores)).sequence,1);
  const {privateStore}=stores;
  const control=await privateStore.get('publisher/state.json');
  const state=JSON.parse(control.body);
  const {createHash}=await import('node:crypto');
  const {gzipSync}=await import('node:zlib');
  for(const [name,item] of Object.entries({active:base.active,full:{...base.full,manifest:base.manifest}})){
    const buf=gzipSync(JSON.stringify(item));
    const hash=createHash('sha256').update(buf).digest('hex');
    await privateStore.put('publisher/inputs/'+hash+'.gz',buf);
    state.inputs[name]=hash;
  }
  await privateStore.put('publisher/state.json',Buffer.from(JSON.stringify(state)),{match:control.etag});
  f.requests.length=0;
  const next=await open();
  assert.equal((await f.run(next)).sequence,2);
  const dir=await exportFeeds({parent,site:'https://www.example.org',...next});
  const head=JSON.parse(await readFile(join(dir,'feeds/revision.json')));
  assert.ok(head.files.catalog.size>2000000);
  assert.equal((await f.run(await open())).changed,false);
  assert.equal(f.requests.length,0);
  console.log('Local Cloudflare D1 restart and Pages export passed',head.files.catalog.size,next.usage());
}finally{
  await mf.dispose();
  await rm(parent,{recursive:true,force:true});
}
