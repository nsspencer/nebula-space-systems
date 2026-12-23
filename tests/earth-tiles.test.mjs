import test from 'node:test';
import assert from 'node:assert/strict';
import { createTileQueue, tileBudget } from '../public/earth-tiles.mjs';
import { creditLandImage, tileArgs, tileSource } from '../public/orbit-imagery.mjs';

test('cloud detail credits survive bitmap export independently of land imagery',()=>{
  function credits(dataset){
    const lines=[];
    const context={save(){},restore(){},setTransform(){},fillRect(){},
      measureText:s=>({width:s.length*7}),fillText:s=>lines.push(s)};
    creditLandImage({width:1024,height:512,getContext:()=>context},{dataset});
    return lines.join(' ');
  }
  assert.equal(credits({}),'');
  assert.match(credits({geoColor:'1'}),/CIRA\/NOAA GeoColor/);
  assert.doesNotMatch(credits({himawari:'1'}),/GeoColor|EOx/);
  assert.match(credits({eox:'2016',geoColor:'1',himawari:'1'}),/EOxCloudless.*CC BY 4.0.*NASA GIBS.*CIRA\/NOAA.*JMA Himawari/);
});

test('both transports address native EOX, NASA and timestamped weather grids', () => {
  const source = key => tileSource(...tileArgs(key))?.url;
  assert.equal(source('surface/13/8191/16383'),
    'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless/default/WGS84/13/8191/16383.jpg');
  assert.match(source('day/4/2/3'), /BlueMarble_NextGeneration\/default\/500m\/4\/2\/3.jpg$/);
  assert.match(source('night/7/12/45'), /VIIRS_Night_Lights\/default\/2016-01-01\/500m\/7\/12\/45.png$/);
  const key = 'cloud/6/20/19?observed=2026-12-13T14%3A20%3A00Z';
  assert.match(source(key), /GOES-East_ABI_GeoColor\/default\/2026-12-13T14:20:00Z\/1km\/6\/20\/19.png$/);
  assert.notEqual(source(key), source(key.replace('14%', '13%')));
  assert.equal(source('cloud/6/20/42'), undefined);
  for (const invalid of ['day/8/2/3', 'surface/13/8192/0', 'cloud/6/1/2?observed=../', 'night/4/0/20']) {
    assert.equal(tileArgs(invalid), null);
  }
});

function fixture(limit) {
  const calls = [];
  const load = createTileQueue((url, options) => new Promise((resolve, reject) => {
    const finish = () => resolve(new Response(new Blob([new Uint8Array(256)], {type:'image/png'})));
    options.signal.addEventListener('abort', () => reject(options.signal.reason));
    calls.push({url, options, finish});
  }), () => limit);
  return {load, calls};
}

test('views share a request, cancellation releases only the last subscriber', async () => {
  const {load, calls} = fixture(2);
  const a = new AbortController(), b = new AbortController();
  const first = load('night/4/2/3', a.signal);
  const second = load('night/4/2/3', b.signal);
  a.abort();
  await assert.rejects(first, {name: 'AbortError'});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.signal.aborted, false);
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.referrerPolicy, 'no-referrer');
  calls[0].finish();
  assert.equal((await second).size, 256);
  const last = load('day/4/2/3', b.signal);
  b.abort();
  await assert.rejects(last, {name:'AbortError'});
  assert.equal(calls[1].options.signal.aborted, true);
});

test('visible work overtakes forecasts and stale queued jobs never hit providers', async () => {
  const {load, calls} = fixture(1);
  const active = new AbortController(), stale = new AbortController();
  const first = load('day/4/2/1', active.signal);
  const forecast = load('day/4/2/2', active.signal, true);
  const cancelled = load('day/4/2/3', stale.signal);
  const visible = load('day/4/2/4', active.signal);
  stale.abort();
  await assert.rejects(cancelled, {name:'AbortError'});
  assert.equal(calls.length, 1);
  calls[0].finish();
  await first;
  assert.match(calls[1].url, /4.jpg$/);
  calls[1].finish();
  await visible;
  assert.equal(calls[2].options.priority, 'low');
  calls[2].finish();
  await forecast;
  assert.equal(calls.length, 3);
  assert.equal(tileBudget({saveData:true}), 2);
  assert.ok(tileBudget({effectiveType:'3g'}) < tileBudget({effectiveType:'4g'}));
});

test('provider limits leave capacity for another origin and reject invalid responses', async () => {
  const {load, calls} = fixture(10);
  const controller = new AbortController();
  const jobs = Array.from({length:8}, (_, x) => load('surface/8/5/'+x, controller.signal));
  jobs.push(load('night/4/2/1', controller.signal));
  assert.equal(calls.length, 7);
  assert.match(calls.at(-1).url, /VIIRS/);
  controller.abort();
  await Promise.allSettled(jobs);
  const invalid = createTileQueue(async () => new Response('bad', {headers:{'Content-Type':'text/html'}}));
  await assert.rejects(invalid('day/4/1/0', new AbortController().signal), /unavailable/);
});
