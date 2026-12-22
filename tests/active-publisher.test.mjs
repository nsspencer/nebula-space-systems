import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {refreshActive,publicActive} from '../hosting/active.mjs';

const hour=3600000;
const start=Date.UTC(2026,11,22,13);
const version='2026-12-22 12:31:25 UTC';
const directory=()=>Response.json([{FILE_NAME:'gp-data.csv',FILE_MTIME:version}]);
const rows='OBJECT_NAME,NORAD_CAT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY\nISS,25544,2026-12-22T12:00:00Z,15.5,.001,51,40,0,0';
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'of-active-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}
test('static and live publishers share one GP download per publication, even after a restart',async t=>{
  const root=await fixture(t);
  let dirs=0,downloads=0,time=start;
  const request=async url=>{
    if(url.endsWith('/jsonDir.php')){dirs++;return directory();}
    assert.ok(url.endsWith('/gp.php?GROUP=active&FORMAT=csv'));
    downloads++;return new Response(rows);
  };
  const check=()=>refreshActive(root,{},request,{now:()=>time});
  const first=await check();
  assert.equal(first.source.elements[0][0],'25544');
  time+=hour;
  assert.equal((await check()).source.version,version);
  assert.equal(dirs,1);
  time+=hour;
  await check();
  assert.equal(dirs,2);
  assert.equal(downloads,1);
  const clean=publicActive({...first.source,private:'private',next:123});
  assert.deepEqual(Object.keys(clean).sort(),['elements','fetchedAt','publishedAt','version']);
  assert.throws(()=>publicActive({...clean,elements:[['1','user']] }));
});
test('a previous LAN poll takes precedence over a stale seed without contacting the provider',async t=>{
  const root=await fixture(t);
  await writeFile(join(root,'active-poll.json'),JSON.stringify({next:start+hour}));
  const seed={fetchedAt:'2026-12-13T12:00:00Z',publishedAt:'2026-12-13T12:00:00Z'};
  const out=await refreshActive(root,seed,()=>assert.fail('duplicate poll'),{now:()=>start});
  assert.equal(out.source,seed);
});
test('duplicate 403 preserves prior elements and pauses across restarts without echoing the response',async t=>{
  const root=await fixture(t);
  const old=JSON.stringify({publishedAt:'2026-12-13T12:00:00Z',fetchedAt:'2026-12-13T12:00:00Z'});
  await writeFile(join(root,'active.json'),old);
  const request=async url=>url.endsWith('/jsonDir.php')?directory():new Response(
    'GP data has not updated since your last successful\ndownload of GROUP=active at 2026-12-22 12:38:00 UTC. <b>redacted</b>',{status:403});
  await assert.rejects(refreshActive(root,{},request,{now:()=>start}),/HTTP 403.*already downloaded at 2026-12-22 12:38:00 UTC/);
  assert.equal(await readFile(join(root,'active.json'),'utf8'),old);
  assert.doesNotMatch(await readFile(join(root,'active-poll.json'),'utf8'),/redacted/);
  await assert.rejects(refreshActive(root,{},()=>assert.fail('retry'),{now:()=>start+12*hour}),/HTTP 403/);
});
test('overlapping publishers cannot race the directory check',async t=>{
  const root=await fixture(t);
  const request=async url=>{
    if(url.endsWith('/jsonDir.php')){
      await assert.rejects(refreshActive(root,{},()=>assert.fail('race')),/publisher busy/);
      return directory();
    }
    return new Response(rows);
  };
  await refreshActive(root,{},request,{now:()=>start});
});
