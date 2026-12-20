import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import { createVehicle, withIllustrativeDeparture, launchAlignment } from '../public/vehicles.mjs';
import { createScenario, exportScenario, importScenario } from '../public/scenarios.mjs';
import { satelliteRecord, stateAt } from '../public/astro.mjs';
import { computeOrbitAnalysis, sampleDraftOrbit } from '../public/orbit-analysis.mjs';

const epoch = Date.UTC(2026, 2, 20, 12);
const options = { name: 'Test', kind: 'ideal', epoch, perigeeKm: 500, inclination: 51.6, raan: 20, argument: 10, anomaly: 0 };
const create = extras => createVehicle({ ...options, ...extras }, satellite);
const state = (record, time) => stateAt(satelliteRecord(record, satellite), time, satellite);
const height = ({ position: p }) => Math.hypot(p.x, p.y, p.z) - 6378.137;
const site = { label: 'Private observer', latitude: 35.125, longitude: -80.357, heightKm: .1 };
const project = record => createScenario({ start: epoch, records: [record], selectedId: record[0] });
const omm = { EPOCH: '2026-03-20T12:00:00.000000', NORAD_CAT_ID: '100', MEAN_MOTION: '15.5', ECCENTRICITY: .0001,
  INCLINATION: 51.6, RA_OF_ASC_NODE: '50', ARG_OF_PERICENTER: 0, MEAN_ANOMALY: 70, REF_FRAME: 'TEME', TIME_SYSTEM: 'UTC' };

test('draft preview uses the insertion state, closes in inertial space and rotates beneath it',()=>{
  const record=create({inclination:0,raan:0,argument:0,insertion:epoch+300000});
  const before=structuredClone(record);
  const {start,end,points,partial}=sampleDraftOrbit(record,satellite);
  assert.equal(start,epoch+300000);assert.equal(partial,false);
  const first=points[0],last=points.at(-1);
  assert.ok(Math.abs((end-start)-86400000/record[3])<.001);
  assert.ok(Math.abs(first.height-500)<1e-6);
  assert.ok(Math.hypot(last.x-first.x,last.y-first.y,last.z-first.z)<.00001);
  assert.ok(Math.abs(((last.lon-first.lon+540)%360-180)+(end-start)*360/86164090.5)<.00001);
  assert.deepEqual(record,before);
});

test('draft geosynchronous trace stays over its ground point and polar samples stay ordered',()=>{
  const geo=create({perigeeKm:35786.03262408613,inclination:0});
  const {points}=sampleDraftOrbit(geo,satellite);
  assert.ok(points.every(p=>Math.abs(p.lat)<1e-7&&Math.abs(p.lon-points[0].lon)<1e-4));
  const polar=sampleDraftOrbit(create({inclination:90}),satellite);
  assert.ok(polar.points.some(p=>p.lat>89.999));
  assert.ok(polar.points.every((p,i)=>Number.isFinite(p.spin+p.lon+p.height)&&(!i||p.time>polar.points[i-1].time)));
});

test('draft preview follows each configured propagation model and the ground coordinates at the same UTC',()=>{
  for(const record of [create({propagator:'j2'}),create({propagator:'j3'}),create({propagator:'advanced'}),
    create({kind:'omm',source:JSON.stringify(omm)}),create({apogeeKm:39700,argument:270})]){
    const {points}=sampleDraftOrbit(record,satellite);
    const p=points[Math.floor(points.length*.37)],reference=state(record,p.time).position;
    assert.ok(Math.hypot(p.x-reference.x,p.y-reference.y,p.z-reference.z)<1e-4);
    const ground=satellite.eciToGeodetic(reference,satellite.gstime(p.time/86400000+2440587.5));
    assert.ok(Math.abs(ground.latitude*180/Math.PI-p.lat)<.001);
    assert.ok(Math.abs(ground.longitude*180/Math.PI-p.lon)<.001);
  }
});

test('ideal circular and elliptical vehicles retain units and synthetic identities', () => {
  const record = create({ color: '#ff9231', model: 'cubesat-1u', attitude: 'lvlh',
    launch: 'orbit', insertion: new Date(epoch + 600000).toISOString(), ascent: 'unused' });
  assert.equal(record[16].insertion, undefined);
  assert.match(record[0], /^3\d{9}$/);
  assert.equal(record[16].color, '#ff9231');
  assert.equal(record[16].model, 'cubesat-1u');
  assert.equal(record[16].attitude, 'lvlh');
  assert.equal(record[4], 0);
  assert.ok(Math.abs(86400 / record[3] - 5676.98) < .05);
  assert.ok(Math.abs(height(state(record, epoch)) - 500) < 1e-8);
  assert.equal(state(record, epoch - 1), null);
  const ellipse = create({ id: record[0], apogeeKm: 1500 });
  assert.equal(ellipse[0], record[0]);
  assert.ok(Math.abs(height(state(ellipse, epoch)) - 500) < 1e-8);
  assert.ok(Math.abs(height(state(ellipse, epoch + 43200000 / ellipse[3])) - 1500) < 1e-6);
  const restored = importScenario(exportScenario(project(ellipse))).records[0];
  assert.deepEqual(state(restored, epoch + 150000), state(ellipse, epoch + 150000));
});

test('OMM and TLE inputs produce SGP4 positions without adopting an existing NORAD ID', () => {
  const record = create({ kind: 'omm', source: JSON.stringify([omm]) });
  assert.equal(record[2], epoch);
  assert.notEqual(record[0], omm.NORAD_CAT_ID);
  assert.equal(record[16].kind, 'omm');
  const reference = satellite.json2satrec({ ...omm, EPOCH: new Date(epoch).toISOString(), BSTAR: 0, MEAN_MOTION_DOT: 0, MEAN_MOTION_DDOT: 0 });
  assert.deepEqual(state(record, epoch).position, satellite.sgp4(reference, 0).position);
  const checked = line => line + Array.from(line, char => char === '-' ? 1 : Number(char) || 0).reduce((a, b) => a + b, 0) % 10;
  const lines = [checked('1 00001U 26001A   26079.50000000  .00000000  00000-0  00000-0 0  000'),
    checked('2 00001   0.1000  50.0000 0001000   0.0000  70.0000 15.5000000000000')];
  const tle = create({ kind: 'tle', source: ['0 Example', ...lines].join('\n') });
  assert.equal(sampleDraftOrbit(tle,satellite).points[0].x,state(tle,epoch).position.x);
  assert.equal(tle[2], epoch);
  assert.deepEqual(tle.slice(3, 5), lines);
  assert.deepEqual(state(tle, epoch).position, satellite.sgp4(satellite.twoline2satrec(...lines), 0).position);
  assert.throws(() => create({ kind: 'tle', source: lines.join('\n').replace('26079', '26080') }), /checksum/);
});

test('ephemeris CSV and JSON agree and never extrapolate through missing data', () => {
  const samples = [[epoch, 7000, 0, 0, 0, 7, 0], [epoch + 1000, 7000, 7, 0, 0, 7, 0]];
  const csv = ['time,x,y,z,vx,vy,vz', ...samples.map(([t, ...rest]) => [new Date(t).toISOString(), ...rest].join(','))].join('\n');
  const record = create({ kind: 'ephemeris', source: csv });
  const arc=sampleDraftOrbit(record,satellite);
  assert.ok(arc.partial);assert.equal(arc.points.at(-1).time,epoch+1000);
  assert.equal(arc.points.at(-1).y,7);
  const json = create({ kind: 'ephemeris', source: JSON.stringify({ frame: 'TEME', timeScale: 'UTC', samples }) });
  assert.deepEqual(state(record, epoch + 500), state(json, epoch + 500));
  assert.equal(state(record, epoch + 500).position.y, 3.5);
  assert.equal(state(record, epoch + 1001), null);
  assert.equal(state(record, epoch - 1), null);
  assert.deepEqual(importScenario(exportScenario(project(record))).records, []);
  assert.throws(() => create({ kind: 'ephemeris', source: JSON.stringify(samples.reverse()) }));
  assert.throws(() => create({ kind: 'ephemeris', source: csv.replace('x,y,z', 'z,x,y') }), /CSV/);
});

test('illustration and recorded ascent are isolated from analysis and public exports', () => {
  const original = create({});
  const departure = epoch - 600000;
  const animation = withIllustrativeDeparture(original, site, departure, epoch, satellite);
  assert.equal(original[16].samples, undefined);
  assert.equal(animation[16].illustrative, true);
  assert.equal(state(animation, departure - 1), null);
  const start = satellite.eciToGeodetic(state(animation, departure).position, satellite.gstime(new Date(departure)));
  assert.ok(Math.abs(start.latitude * 180 / Math.PI - site.latitude) < 1e-6);
  assert.ok(Math.abs(start.longitude * 180 / Math.PI - site.longitude) < 1e-6);
  const ascent = JSON.stringify(animation[16].samples);
  const recorded = create({ ascent, insertion: epoch });
  assert.equal(recorded[16].joinOffsetKm, 0);
  for (const record of [animation, recorded]) {
    assert.deepEqual(state(record, epoch), state(original, epoch));
    assert.throws(() => computeOrbitAnalysis(record, site, departure, 0, satellite, epoch), /insertion/);
    assert.equal(computeOrbitAnalysis(record, site, departure, 0, satellite, epoch + 60000).start, epoch);
    const safe = exportScenario(project(record));
    assert.ok(!safe.includes(site.label));
    assert.equal(importScenario(safe).selectedId, null);
    assert.deepEqual(importScenario(exportScenario(project(record), { includePrivate: true })).records[0], record);
  }
  assert.throws(() => create({ ascent, insertion: epoch + 1 }), /insertion/);
});

test('incompatible frames, invalid elements and malformed samples fail before creating a vehicle', () => {
  for (const input of [{ perigeeKm: 0 }, { apogeeKm: 400 }, { epoch: '2026-02-31T00:00:00Z' }, { inclination: 181 },
    { argument: -1 }, { id: '25544' }, { frame: 'ECEF' }, { timeScale: 'TAI' }, { model: '../file' }, { color: 'invalid' },
    { kind: 'omm', source: JSON.stringify({ ...omm, REF_FRAME: 'J2000' }) },
    { kind: 'omm', source: JSON.stringify({ ...omm, MEAN_MOTION: -1 }) },
    { kind: 'ephemeris', source: JSON.stringify([[epoch, 1, 2, 3], [epoch, 4, 5, 6]]) }]) {
    assert.throws(() => create(input));
  }
});

test('preview includes repeated impulses, subsecond finite burns, exact events and post-burn orbit',()=>{
  const sequence={massKg:100,propellantKg:25,ispSeconds:300,segments:[
    {type:'impulse',name:'Kick',ricMps:[0,12,0],uid:1},
    {type:'coast',name:'Drift',stop:'duration',seconds:100,uid:2},
    {type:'finite',name:'Trim',thrustN:30,seconds:.125,direction:[0,1,0],uid:3}
  ],repeats:[{first:1,last:2,count:2}]};
  const record=create({sequence}),orbit=satelliteRecord(record,satellite);
  const {phases,points,deltaV,end,finish}=sampleDraftOrbit(record,satellite);
  assert.deepEqual(phases.map(p=>p.type),['impulse','coast','impulse','coast','finite','final']);
  assert.ok(end>finish&&finish===epoch+200125);
  assert.equal(deltaV,orbit.mission.segments.at(-1).cumulativeDeltaVMps);
  assert.ok(phases[4].last-phases[4].first>=32);
  for(const q of phases){
    assert.equal(points[q.first].time,q.start);assert.equal(points[q.last].time,q.end);
    const {x,y,z}=stateAt(orbit,q.end,satellite).position,p=points[q.last];
    assert.ok(Math.hypot(x-p.x,y-p.y,z-p.z)<1e-7);
  }
});

test('aligned launch rotates with the pad, pitches over and meets insertion position and velocity',()=>{
  for(const south of [false,true]){
    const start=epoch-600000;
    const alignment=launchAlignment(create({}),site,start,epoch,south,satellite);
    const orbit=create(alignment),ascent=withIllustrativeDeparture(orbit,site,start,epoch,satellite);
    const samples=ascent[16].samples,last=samples.at(-1),s=state(orbit,epoch);
    for(const [i,k] of ['x','y','z'].entries()){
      assert.ok(Math.abs(last[i+1]-s.position[k])<1e-8);
      assert.ok(Math.abs(last[i+4]-s.velocity[k])<1e-8);
    }
    const first=samples[0],spin=7.292115e-5;
    assert.ok(Math.hypot(first[4]+first[2]*spin,first[5]-first[1]*spin,first[6])<1e-8);
    const arc=sampleDraftOrbit(ascent,satellite);
    assert.equal(arc.phases[0].type,'launch');
    const launch=arc.points.slice(0,arc.phases[0].last+1);
    assert.ok(launch.every(p=>p.height>=-.001));
    assert.ok(launch.every((p,i)=>!i||p.height>=launch[i-1].height-.02));
    assert.equal(launch.at(-1).lat<site.latitude,south);
    assert.ok(samples.every(row=>Math.hypot(...row.slice(4))<8));
    const v=state(ascent,epoch-1).velocity;
    assert.ok(Math.hypot(v.x-s.velocity.x,v.y-s.velocity.y,v.z-s.velocity.z)<.0001);
  }
});
