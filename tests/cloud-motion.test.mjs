import assert from 'node:assert/strict';
import test from 'node:test';
import { motionGrid, trackSector } from '../cloud-motion.mjs';
import { createCloudTracker } from '../public/weather-tracker.mjs';
import { cloudOffsets, sampleChannel } from '../public/map-surface.mjs';
import { CLOUD_CYCLE_HOURS, cloudReadout, cloudShadowView, movingCloudView, setCloudClock } from '../public/orbit-imagery.mjs';
import { Vector4 } from 'three';

const minute = 60000, now = 1720000000000;
const width = 200, height = 200;
const image = (dx, dy) => {
  const pixels = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const a = x - dx, b = y - dy;
    pixels[y * width + x] = Math.round(125 + 36 * Math.sin(0.43 * a + b * 0.17)
      + 36 * Math.cos(0.23 * b - a * 0.1) + 39 * Math.sin(0.003 * a * b));
  }
  return pixels;
};
const scan = { name: 'test', time: now, west: -5, width, data: image(4, -2) };
const prior = { time: now - 15 * minute, data: image(0, 0) };

test('browser tracker preserves native motion, caches matched sectors and retries incomplete pairs', async () => {
  const pair = { name: scan.name, time: now, width, west: scan.west, from: prior.time, current:'a'.repeat(24), prior:'b'.repeat(24) };
  const other = { ...pair, name:'unavailable', prior:'c'.repeat(24), current:'d'.repeat(24), west:40 };
  const raster = data => {
    const values = new Uint8Array(width * 3200);
    values.set(data,width * 1500);
    return values;
  };
  const current = raster(scan.data), previous = raster(prior.data);
  const expected = motionGrid([trackSector({...scan,data:current},{...prior,data:previous})],now);
  const bytes = new Map([[pair.current,current],[pair.prior,previous]]);
  const reads = [];
  const track = createCloudTracker(async id => {
    reads.push(id);
    if(!bytes.has(id))throw Error('Missing image');
    return bytes.get(id);
  });
  const manifest = {revision:'one',epoch:now,pairs:[pair,other]};
  const first = await track(manifest);
  assert.equal(first.missing,true);
  assert.deepEqual(first.grid,expected);
  assert.deepEqual(first.motion.from,{test:prior.time});
  assert.deepEqual(reads,[pair.prior,pair.current,other.prior]);
  reads.length = 0;
  bytes.set(other.prior,previous);
  bytes.set(other.current,current);
  const next = await track(manifest);
  assert.deepEqual(reads,[other.prior,other.current]);
  assert.equal(next.missing,false);
  assert.deepEqual(next.motion.from,{test:prior.time,unavailable:prior.time});
  reads.length = 0;
  const repeat = await track(manifest);
  assert.deepEqual(repeat.grid,next.grid);
  assert.equal(reads.length,0);
  const empty = await track({...manifest,pairs:[{...pair,from:now},{...other,prior:'invalid'}]});
  assert.equal(empty.motion,null);
  assert.equal(reads.length,0);
});

test('shadow finder chooses sun-facing edges, including a cloud across the date line', () => {
  const width=1440,height=720;
  const image={width,height,data:new Uint8Array(width*height)};
  const sun={x:-.32,y:Math.sqrt(1-.32**2),z:0};
  assert.equal(cloudShadowView(image,null,sun),null);
  for(let row=354;row<=366;row++) image.data.fill(240,(row+1)*width-5,(row+1)*width);
  const shot=cloudShadowView(image,null,sun);
  assert.ok(shot && Math.abs(shot.yaw)===Math.PI && Math.abs(shot.pitch)<.06);
  assert.equal(cloudShadowView(image,null,{x:1,y:0,z:0}),null);
  image.data.fill(255);
  assert.equal(cloudShadowView(image,null,sun),null);
});

test('tracks an eastward and northward translation in the source raster with the right units and sign', () => {
  const field = trackSector(scan, prior);
  assert.ok(field.tracked.length > 28);
  const flow = motionGrid([field], now + 10 * minute);
  // A 4px, -2px displacement at 20 samples/degree in 15 min is 0.8°E, 0.4°N per hour.
  const k = (90 * 360 + 180) * 4;
  assert.ok(Math.abs((flow[k] - 128) / 16 - 0.8) < 0.1);
  assert.ok(Math.abs((flow[k + 1] - 128) / 16 - 0.4) < 0.1);
  assert.equal(flow[k + 2], 10);
  const displacement = cloudOffsets(flow, 20, 1);
  assert.ok(Math.abs(displacement[k / 2] - 0.4) < 0.05);
  assert.ok(Math.abs(displacement[k / 2 + 1] - 0.2) < 0.05);
  assert.deepEqual(cloudOffsets(flow, 60, 1), cloudOffsets(flow, 300, 1));
  assert.equal(cloudOffsets(flow, 30, 0)[k / 2], 0);
});

test('tracking rejects stale, repeated, reversed, incomplete and featureless scans', () => {
  for (const dt of [60, 0, -10]) assert.equal(trackSector(scan, { ...prior, time: now - dt * minute }), null);
  assert.equal(trackSector(scan, { ...prior, data: Buffer.alloc(9) }), null);
  const flat = trackSector({ ...scan, data: Buffer.alloc(width * height, 160) }, prior);
  assert.equal(flat.tracked.length, 0);
  assert.equal(motionGrid([flat], now), null);
});

test('eastward drift crosses the date line on the north-up map without wrapping at a pole', () => {
  const pixels = new Uint8Array(360 * 180);
  pixels[90 * 360 + 359] = 200;
  const shift = new Float32Array(360 * 180 * 2);
  for (let i = 0; i < shift.length; i += 2) shift[i] = 1;
  const tile = sampleChannel({ data: pixels, width: 360, height: 180 }, { x: 0, y: 0 }, 2, 180, shift);
  assert.equal(tile[89 * 180], 200);
  assert.equal(tile[90 * 180], 0);
});

test('the weather readout distinguishes an observation, an estimate and an animated estimate', () => {
  const data = { observations: { East: now - 28 * minute }, status: 'partial', serverTime: now,
    receivedAt: 0, motion: { from: { East: now - 38 * minute } } };
  assert.match(cloudReadout(data, 0).label, /estimate .*28m old/);
  assert.match(cloudReadout({ ...data, cloudMode: 'replay' }, 0).label, /loop/);
  assert.match(cloudReadout({ ...data, cloudMode: 'observed' }, 0).label, /Partial clouds/);
  assert.match(cloudReadout(data, 40 * minute).note, /stop moving/);
});

test('the cloud estimate follows 24× and 360× time while scan ages and explicit modes stay on wall time', () => {
  const weather = { observations: { East: now - 28 * minute }, status: 'partial', serverTime: now,
    receivedAt: 0, motion: { from: { East: now - 38 * minute }, epoch: now - 28 * minute } };
  const clock = new Vector4();
  const elapsed = 2000;
  for (const rate of [24, 360]) {
    const lead = elapsed * (rate - 1);
    setCloudClock(clock, weather, elapsed, 0, lead);
    assert.ok(Math.abs(clock.x * minute + clock.z * 3600000 - (28 * minute + rate * elapsed)) < 1e-5);
    assert.equal(clock.w, 0);
    assert.equal(clock.y, 1);
    const readout = cloudReadout(weather, elapsed, rate);
    assert.match(readout.label, /Simulated drift/);
    assert.match(readout.note, /28 min old/);
    setCloudClock(clock, { ...weather, cloudMode: 'observed' }, elapsed, 0, lead);
    assert.deepEqual(clock.toArray().slice(1), [0, 0, 0]);
    setCloudClock(clock, { ...weather, cloudMode: 'replay' }, 9000, 0, lead);
    assert.deepEqual(clock.toArray().slice(1), [0.5, 0, 0]);
  }
  setCloudClock(clock, weather, elapsed, 0, 0);
  assert.deepEqual(clock.toArray().slice(1), [1, 0, 0]);
  setCloudClock(clock, { ...weather, motion: null }, elapsed, 0, 800000);
  assert.deepEqual(clock.toArray(), [0, 0, 0, 0]);
});

test('both passes move forward and meet continuously even after hours of playback', () => {
  const weather = { serverTime: now, receivedAt: 0, motion: { epoch: now - 45 * minute } };
  const flow = new Uint8Array(360 * 180 * 4);
  for (let i = 0; i < flow.length; i += 4) { flow[i] = 144; flow[i + 1] = 128; }
  const sample = lead => {
    const clock = new Vector4();
    setCloudClock(clock, weather, 0, 0, lead);
    const shift = extra => cloudOffsets(flow, clock.x, clock.y, clock.z + extra)[0];
    return [shift(0), shift(-CLOUD_CYCLE_HOURS), clock.w];
  };
  const cycle = CLOUD_CYCLE_HOURS * 60 * minute;
  const start = cycle * 20;
  // A steady wind must carry the deck past the former 45-minute reset.
  assert.equal(sample(start + 90 * minute)[0] - sample(start)[0], 1.5);
  const a = sample(start + cycle - 12 * minute);
  const b = sample(start + cycle - 11 * minute);
  assert.ok(b[0] > a[0] && b[1] > a[1] && b[2] > a[2]);
  const at = start + cycle;
  const before = sample(at - 1), after = sample(at);
  assert.ok(before[2] > 0.99999 && after[2] === 0);
  assert.ok(Math.abs(before[1] - after[0]) < 0.000001);
});

test('the cloud finder favors a moving sunlit edge and skips uniform or untracked regions', () => {
  const sun = { x: 1, y: 0, z: 0 };
  const clouds = { width: 360, height: 180, data: new Uint8Array(360 * 180) };
  const flow = new Uint8Array(360 * 180 * 4).fill(128);
  assert.equal(movingCloudView(flow, clouds, sun), null);
  for (let y = 80; y < 100; y++) for (let x = 0; x < 360; x++) {
    const i = y * 360 + x;
    clouds.data[i] = x % 2 ? 200 : 10;
    if (x < 20) flow[4 * i] = 180;
  }
  assert.equal(movingCloudView(flow, clouds, sun), null);
  for (let y = 80; y < 100; y++) for (let x = 170; x < 190; x++) flow[4 * (y * 360 + x)] = 144;
  const view = movingCloudView(flow, clouds, sun);
  assert.ok(Math.abs(view.yaw) < 0.1 && Math.abs(view.pitch) < 0.1);
});
