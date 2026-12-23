import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {createStaticWeather} from '../public/static-weather.mjs';
import {sectors} from '../public/cloud-sources.mjs';

const minute=60000, epoch=Date.UTC(2026,2,1,12);
const scanTime=epoch-10*minute;

// Synthetic classified buffers keep this test independent of network, image
// decoders and the full-sized global cloud texture.
function feed(overrides) {
  let now=epoch, passes=0;
  const scans=[];
  const source={
    async capabilities(){passes++;return '';},
    async latestRegionalTime(){return null;},
    async candidates(){return [scanTime];},
    async observe(s,time,scale){
      const id=sectors.indexOf(s).toString(16)+scale+time.toString(16).padStart(22,'0');
      const scan={time,scale,id,data:Uint8Array.of(scans.length)};
      scans.push(scan);
      return scan;
    },
  };
  return {
    ...createStaticWeather({...source,...overrides},()=>now),
    scans,passes:()=>passes,advance:ms=>{now+=ms;},
  };
}

async function immediate(promise) {
  const result=await Promise.race([promise,nextTurn()]);
  assert.ok(result,'snapshot blocked on an unrelated provider');
  return result;
}

test('the first valid scan wakes a cold request while pending polls share one provider pass',async()=>{
  const west=Promise.withResolvers(), other=Promise.withResolvers(), detail=Promise.withResolvers();
  const {staticWeather,readStaticScan,passes,scans}=feed({
    async candidates(s){return s.name==='GOES West'?west.promise:other.promise;},
    async latestRegionalTime(){return detail.promise;},
  });
  const cold=staticWeather();
  const checking=await immediate(staticWeather());
  assert.equal(checking.status,'checking');
  assert.equal(checking.acquisitionPending,true);
  west.resolve([scanTime]);
  const first=await immediate(cold);
  assert.equal(first.acquisitionPending,true);
  assert.equal(first.status,'partial');
  assert.deepEqual(first.observations,{'GOES West':scanTime});
  assert.equal(first.tracking.pairs[0].coverage,true);
  assert.equal(await readStaticScan(first.revision),scans[0].data);
  assert.deepEqual(await immediate(staticWeather()),first);
  assert.equal(scans.length,1);

  other.resolve([scanTime]);
  await nextTurn();
  const full=await immediate(staticWeather());
  assert.equal(full.status,'live');
  assert.equal(full.acquisitionPending,true);
  assert.deepEqual(full.tracking.pairs.map(s=>s.name),sectors.map(s=>s.name));
  assert.deepEqual(full.previews,['Meteosat','Indian Ocean']);
  assert.equal(await readStaticScan(first.revision),scans[0].data);
  detail.resolve(new Date(scanTime).toISOString());
  await nextTurn();
  const done=await staticWeather();
  assert.equal(done.acquisitionPending,false);
  assert.equal(done.refreshing,true);
  assert.equal(full.revision,done.revision);
  assert.equal(full.tracking.revision,done.tracking.revision);
  assert.deepEqual(full.regions,{});
  assert.equal(Object.keys(done.regions).length,3);
  assert.equal(passes(),1);
  assert.equal(scans.length,5);
});

test('only preview transfers overlap, and a slow Atlantic transfer cannot delay the Indian Ocean',async()=>{
  const atlantic=Promise.withResolvers(), ocean=Promise.withResolvers();
  const requested=[],decoding=[];
  const {staticWeather}=feed({
    parallelPreviews:true,
    async candidates(s){return s.msg?[scanTime]:[];},
    async observe(s,time,scale,decode){
      requested.push([s.name,scale]);
      if(s.name==='Meteosat')await atlantic.promise;
      return decode(async()=>{
        decoding.push(s.name);
        if(s.name==='Indian Ocean')await ocean.promise;
        return {time,scale,id:s.id,data:Uint8Array.of(1)};
      });
    },
  });
  const cold=staticWeather();
  await nextTurn();
  assert.deepEqual(requested,[['Meteosat',4],['Indian Ocean',4]]);
  assert.deepEqual(decoding,['Indian Ocean']);
  atlantic.resolve();
  await nextTurn();
  assert.deepEqual(decoding,['Indian Ocean'],'preview buffers must not expand at the same time');
  ocean.resolve();
  await immediate(cold);
  await nextTurn();
  assert.deepEqual(decoding,['Indian Ocean','Meteosat']);
  assert.deepEqual((await staticWeather()).previews,['Meteosat','Indian Ocean']);
});

test('upgrades keep the published preview readable and motion-only backfill preserves the mask revision',async()=>{
  const upgrade=Promise.withResolvers();
  const priorTime=scanTime-15*minute;
  const {staticWeather,readStaticScan,passes,scans,advance}=feed({
    async candidates(s){
      if(s.name!=='Meteosat')return [];
      if(passes()===1)return [scanTime];
      return passes()===2?upgrade.promise:[scanTime,priorTime];
    },
  });
  const preview=await immediate(staticWeather());
  await nextTurn();
  advance(8000);
  const waiting=await immediate(staticWeather());
  assert.equal(waiting.acquisitionPending,true);
  assert.equal(waiting.revision,preview.revision);
  upgrade.resolve([scanTime]);
  await nextTurn();
  assert.equal(await readStaticScan(preview.revision),scans[0].data);
  const native=await staticWeather();
  assert.equal(native.acquisitionPending,false);
  assert.equal(native.refreshing,false);
  assert.deepEqual(native.previews,[]);
  assert.notEqual(native.revision,preview.revision);
  assert.equal(await readStaticScan(native.revision),scans[1].data);
  await assert.rejects(readStaticScan(preview.revision),/Expired/);

  advance(5*minute);
  const unchanged=await immediate(staticWeather());
  assert.equal(unchanged.revision,native.revision);
  await nextTurn();
  const tracking=await staticWeather();
  assert.equal(tracking.revision,native.revision);
  assert.notEqual(tracking.tracking.revision,native.tracking.revision);
  const pair=tracking.tracking.pairs[0];
  assert.equal(pair.from,priorTime);
  assert.equal(pair.priorCoverage,true);
  assert.equal(await readStaticScan(pair.prior),scans[2].data);
  assert.equal(passes(),3);
  assert.equal(scans.length,3);
});

test('a failed provider leaves the previous observation available until its normal expiry',async()=>{
  const {staticWeather,readStaticScan,passes,scans,advance}=feed({
    async latestRegionalTime(){
      if(passes()>1)throw Error('offline');
      return new Date(scanTime).toISOString().replace('.000','');
    },
    async candidates(s){
      if(passes()>1)throw Error('offline');
      return s.name==='Himawari'?[scanTime]:[];
    },
  });
  const first=await immediate(staticWeather());
  await nextTurn();
  advance(8000);
  await immediate(staticWeather());
  await nextTurn();
  const fallback=await staticWeather();
  assert.equal(fallback.acquisitionPending,false);
  assert.equal(fallback.revision,first.revision);
  assert.equal(Object.keys(fallback.regions).length,3);
  assert.deepEqual(fallback.regions,first.regions);
  assert.equal(await readStaticScan(first.revision),scans[0].data);
  advance(50*minute);
  await immediate(staticWeather());
  await nextTurn();
  const infraredOnly=await staticWeather();
  assert.equal(infraredOnly.revision,first.revision);
  assert.deepEqual(infraredOnly.regions,{});
  advance(30*minute);
  const expired=await immediate(staticWeather());
  assert.equal(expired.revision,undefined);
  assert.equal(expired.status,'checking');
  await nextTurn();
  const unavailable=await staticWeather();
  assert.equal(unavailable.status,'reference');
  assert.equal(unavailable.acquisitionPending,false);
  await assert.rejects(readStaticScan(first.revision),/Expired/);
  assert.equal(scans.length,1);
});
