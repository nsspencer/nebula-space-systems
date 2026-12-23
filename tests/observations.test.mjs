import assert from 'node:assert/strict';
import test from 'node:test';
import { exactScan, meteosatTime, nasaTimes, validCoverage, packChannels, observationManifest } from '../cloud-mosaic.mjs';
import { cloudStatus, createWeather } from '../weather.mjs';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { cloudReadout } from '../public/orbit-imagery.mjs';

const now = Date.UTC(2026, 11, 14, 0, 23);
const ago = minutes => now - minutes * 60000;

test('sensor cache preserves raw MSG channels and hands off current and prior inputs without a solved field',async t=>{
  const root=await mkdtemp(join(tmpdir(),'orbital-inputs-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'weather');await mkdir(dir);
  const pixels=20*3200;
  const ir=Buffer.alloc(pixels*4),mask=Buffer.alloc(pixels*4);
  ir.set([36,0,0,255,76,0,0,0,255,1,2,255]);
  mask.set([70,42,0,0,5,220,0,255,255,255,255,255]);
  const data=packChannels(ir,mask);
  assert.deepEqual([...data.subarray(0,3)],[36,76,255]);
  assert.deepEqual([...data.subarray(pixels,pixels+3)],[42,5,255]);
  assert.deepEqual([...data.subarray(2*pixels,2*pixels+3)],[1,2,3]);
  const scan={name:'Meteosat',width:20,west:0,id:'msg_fes',msg:true,time:now,data,history:join(dir,'older')};
  const initial=await observationManifest(dir,[scan]);
  assert.equal(initial.large.tracking.pairs[0].prior,undefined);
  const older=Buffer.alloc(data.length+8);older.writeDoubleLE(ago(15));older[8]=50;
  await writeFile(scan.history,older);
  const saved=await observationManifest(dir,[scan]);
  await writeFile(join(dir,'current.json'),JSON.stringify(saved));
  const stored=await createWeather(root,true,()=>assert.fail('unexpected provider write'));
  const entry=await stored.latest('small');
  assert.ok(entry.native&&entry.tracking.native);
  assert.equal(entry.motion,undefined);
  const pair=entry.tracking.pairs[0];
  assert.equal(pair.from,ago(15));
  assert.deepEqual(gunzipSync(await stored.image('scan',pair.current)),data);
  assert.deepEqual(gunzipSync(await stored.image('scan',pair.prior)),older.subarray(8));
});

test('NASA scan selection honours gaps and never advances beyond observed data', () => {
  const xml = '<Domain>2026-12-13T23:30:00Z/2026-12-13T23:50:00Z/PT10M,2026-12-14T00:10:00Z,2026-12-14T00:30:00Z</Domain>';
  assert.deepEqual(nasaTimes(xml, now), [ago(13), ago(33), ago(43), ago(53)]);
  assert.deepEqual(nasaTimes('<error/>', now), []);
});

test('a missing or silently substituted tile timestamp is rejected', () => {
  assert.ok(exactScan('2026-12-14T00:10:00Z', ago(13)));
  assert.ok(!exactScan(null, ago(13)));
  assert.ok(!exactScan('2026-12-14T00:00:00Z', ago(13)));
});

test('a Meteosat scan needs both infrared and classification imagery', () => {
  const layer = (product, t) => '<Layer><Name>msg_fes:' + product + '</Name><Dimension name="time" default="' + new Date(t).toISOString() + '"/></Layer>';
  const ir = layer('ir108', ago(8));
  assert.ok(Number.isNaN(meteosatTime(ir, 'msg_fes')));
  assert.equal(meteosatTime(ir + layer('clm', ago(23)), 'msg_fes'), ago(23));
});

test('transparent, constant and missing central imagery cannot replace good coverage', () => {
  const a = Buffer.alloc(128 * 128 * 4);
  assert.equal(validCoverage(a, 128, 128), false);
  a.fill(255);
  assert.equal(validCoverage(a, 128, 128), false);
  for (let i = 0; i < a.length; i += 4) a[i] = (i >>> 2) % 256;
  assert.equal(validCoverage(a, 128, 128), true);
  a.fill(0, a.length / 2);
  assert.equal(validCoverage(a, 128, 128), false);
});

test('cloud age spans the actual scans, rolls over at UTC midnight and ages during outages', () => {
  const observations = { East: ago(13), West: ago(33), Europe: ago(23), Indian: ago(23), Pacific: ago(23) };
  const weather = { status: cloudStatus(observations, now, false), observations, serverTime: now, receivedAt: 2400, checkedAt: now };
  assert.equal(weather.status, 'live');
  const fresh = cloudReadout(weather, 2400);
  assert.equal(fresh.label, 'Clouds · 13–33 min old');
  assert.match(fresh.note, /12-13 23:50 UTC/);
  assert.match(fresh.note, /12-14 00:10 UTC/);
  const old = cloudReadout(weather, 2400 + 31 * 60000);
  assert.equal(old.status, 'cached');
  assert.equal(old.label, 'Cached clouds · 44–64 min old');
  assert.equal(cloudStatus(observations, now, true), 'cached');
  assert.equal(cloudStatus({ East: ago(15) }, now, false), 'partial');
  assert.equal(cloudStatus({ East: ago(100) }, now, false), 'cached');
  assert.equal(cloudStatus(undefined, now, false), 'cached');
});

test('a missing sector is distinguished from observations at reduced resolution',()=>{
  const observations={'GOES West':now,'GOES East':now,Himawari:now,Meteosat:now};
  const readout=cloudReadout({observations,previews:['Meteosat'],serverTime:now,receivedAt:0,status:'partial'},0);
  assert.match(readout.note,/No observations for Indian Ocean/);
  assert.match(readout.note,/Reduced resolution for Meteosat/);
  assert.match(readout.note,/does not mean clear skies/);
});

test('polar dates and measured area remain separate from the GEO clock',()=>{
  const sample={observations:{Meteosat:ago(10)},receivedAt:0,serverTime:now,status:'partial',
    polar:{north:['2026-12-14','2026-12-13'],south:[]},
    footprint:{north:99.98,south:0,geo:95.5,combined:99.9967}};
  const readout=cloudReadout(sample,0);
  assert.match(readout.label,/GEO 10m · Polar daily/);
  assert.match(readout.note,/99.997% of Earth/);
  assert.match(readout.note,/Arctic · 2026-12-14 \/ 2026-12-13 UTC/);
  assert.match(readout.note,/Antarctic · unavailable/);
});
