import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as satellite from 'satellite.js';
import { parseElements, catalogElements, catalogInputs, catalogIdentity } from '../elements.mjs';
import { catalogRecords } from '../catalog-records.mjs';
import { combineLabels } from '../build-metadata.mjs';
import { publicActive } from '../hosting/active.mjs';
import { catalogDelta } from '../hosting/catalog.mjs';
import { applyDelta } from '../public/catalog-delivery.mjs';
import { catalogLayers } from '../public/orbit-catalog.mjs';

const parse = text => parseElements(text, { strict: true });
const omm = {
  NORAD_CAT_ID: '00001', OBJECT_NAME: 'Orbiter', EPOCH: '2026-03-20T12:00:00.000Z',
  MEAN_MOTION: 15.5, ECCENTRICITY: 0.0001, INCLINATION: 0.1,
  RA_OF_ASC_NODE: 50, ARG_OF_PERICENTER: 0, MEAN_ANOMALY: 70,
};
function check(line) {
  assert.equal(line.length, 68);
  return line + Array.from(line, c => c === '-' ? 1 : Number(c) || 0).reduce((x,y) => x+y,0) % 10;
}
const tle = (epoch = '26079.50000000', id = '00001') => [
  check('1 '+id+'U 26001A   '+epoch+'  .00000000  00000-0  00000-0 0  000'),
  check('2 '+id+'   0.1000  50.0000 0001000   0.0000  70.0000 15.5000000000000')
];

test('identity lookup combines GP, SATCAT and classifications without changing rows or leaking a catalog to the UI',()=>{
  const full=catalogElements(JSON.stringify({...omm,cospar:'2001-001A',launchDate:'2001-01-01',countryCode:'US',apiKey:'secret'}));
  const active=catalogElements(JSON.stringify({...omm,EPOCH:'2026-03-21',OBJECT_ID:'2001-001A'}));
  const satcat=catalogIdentity({OBJECT_ID:'2001-001A',OPS_STATUS_CODE:'+',SITE:'AFETR'});
  const labels={owners:{US:'United States'},objects:combineLabels({'1':['US','payload',null,satcat]},[['1',['Science']]])};
  const sources={full,active,push:{elements:[]}};
  const first=catalogRecords(sources,labels,true,1);
  const layers=catalogLayers(satellite);
  layers.refresh(first);
  assert.equal(layers.record('1').length,16);
  assert.deepEqual(layers.record('1').slice(0,12),active.elements[0]);
  assert.deepEqual(layers.record('1')[15],['Science']);
  assert.deepEqual(layers.identity('1'),{launchDate:'2001-01-01',designator:'2001-001A',status:'+',site:'AFETR'});
  assert.doesNotMatch(JSON.stringify([full,first,layers.metadata]),/secret/);
  assert.doesNotMatch(JSON.stringify(layers.metadata),/2001-001A|AFETR/);
  labels.objects['1'][3]=catalogIdentity({OBJECT_ID:'2001-001A',OPS_STATUS_CODE:'-'});
  const next=catalogRecords(sources,labels,true,2);
  const patch=catalogDelta(first,next);
  assert.equal(patch.changed.length,0);
  layers.refresh(applyDelta(first,patch));
  assert.equal(layers.identity('1').status,'-');
  assert.equal(layers.identity('1').site,undefined);
  const pushed={...omm,OBJECT_ID:'2002-123A',LAUNCH_DATE:'2002-07-05',EPOCH:'2026-03-22'};
  sources.push=catalogElements(JSON.stringify({...pushed,MEAN_MOTION:35}));
  layers.refresh(catalogRecords(sources,labels,true,3));
  assert.equal(layers.metadata.rejectedPushes,1);
  assert.equal(layers.identity('1').launchDate,'2001-01-01');
  sources.push=catalogElements(JSON.stringify(pushed));
  layers.refresh(catalogRecords(sources,labels,true,4));
  assert.deepEqual(layers.identity('1'),{designator:'2002-123A',launchDate:'2002-07-05'});
});

test('older local and hosted snapshots can use bundled launch dates only for matching designators',()=>{
  const labels={owners:{},objects:{}};
  const sources={full:{elements:[]},active:catalogElements(JSON.stringify({...omm,OBJECT_ID:'2001-001A'})),push:{elements:[]}};
  const layers=catalogLayers(satellite);
  const fallback={'1':'2001-001A|2001-01-05||'};
  layers.refresh(catalogRecords(sources,labels,false,1,fallback));
  assert.equal(layers.identity('1').launchDate,'2001-01-05');
  layers.refresh(catalogRecords(sources,labels,false,2));
  assert.deepEqual(layers.identity('1'),{designator:'2001-001A'});
  assert.equal(layers.identity('1',fallback['1']).launchDate,'2001-01-05');
  assert.equal(layers.identity('1','2002-111C|2002-01-05||').launchDate,undefined);
  assert.deepEqual(layers.identity('999'),{});
  assert.equal(catalogIdentity({OBJECT_ID:'invalid',LAUNCH_DATE:'2001-02-29',SITE:'bad/path',OPS_STATUS_CODE:'UNK'}),'');
  const published=publicActive({...sources.active,publishedAt:omm.EPOCH,fetchedAt:omm.EPOCH,identities:{1:'private',2:'2002-111C|||'}});
  assert.equal(published.identities,undefined);
});

test('catalog ingestion is independent of all propagation libraries', () => {
  const source = readFileSync(new URL('../elements.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source, /(?:from|import)\s*[(]?\s*['"][^'"]*(?:satellite\.js|astro\.mjs|sgp4)/);
  const csv = Object.keys(omm).join(',')+'\r\n'+Object.values(omm).join(',');
  assert.deepEqual(parse(csv), parse(JSON.stringify(omm)));
  const [input] = parse(JSON.stringify([{...omm,EPOCH:'2026-03-20T08:00:00.123456-04:00'}]));
  assert.equal(input[2], Date.UTC(2026,2,20,12,0,0,123));
  for (const invalid of [{ EPOCH: '2025-02-29T00:00:00' }, { EPOCH: 'invalid' }, { MEAN_MOTION: -1 },
    { ECCENTRICITY: 1 }, { INCLINATION: 181 }, { ARG_OF_PERICENTER: 402 }, { BSTAR: [] }, { MEAN_ANOMALY: '0xff' }]) {
    const mixed = JSON.stringify([omm,{...omm,...invalid}]);
    assert.throws(() => parse(mixed), /invalid elements/);
    assert.equal(parseElements(mixed).length,1);
  }
});

test('TLE epochs keep the legacy pivot, leap days, Alpha-5, checksums and subsecond precision', () => {
  for(const [stamp,epoch] of [
    ['57001.00000000',Date.UTC(1957,0,1)],['56366.50000000',Date.UTC(2056,11,31,12)],
    ['00060.12500000',Date.UTC(2000,1,29,3)],['26000.25000000',Date.UTC(2025,11,31,6)],
    ['26079.12345678',Date.UTC(2026,2,20)+10666666],
  ]) {
    const pair=tle(stamp,'A0001');
    const [row]=parse(['0 Example',...pair].join('\r\n'));
    assert.deepEqual(row,['100001','Example',epoch,...pair]);
    const reference=satellite.twoline2satrec(...pair);
    assert.ok(Math.abs((reference.jdsatepoch-2440587.5)*86400000-row[2])<0.55);
  }
  const [one,two]=tle();
  for(const bad of [tle('26366.00000000'),tle('2607X.00000000'),[one,tle(undefined,'00002')[1]],
    [one.replace('26079','26078'),two],[one,check(two.slice(0,-1).replace('0.1000','X.1000'))],
    [check(one.slice(0,-1).replace('00000-0','000XX-0')),two]]) {
    assert.throws(()=>parse(bad.join('\n')),/Invalid/);
  }
});

test('browser checks pushed epochs, preserves a healthy public or previously displayed fix, and skips bad new objects', () => {
  const [base]=parse(JSON.stringify(omm));
  const newer=[...base];newer[1]='Update';newer[2]+=2000;
  const invalid=[...newer];invalid[2]+=1000;invalid[3]=35; // fails SGP4 initialization
  const extra=[...invalid];extra[0]='3';
  let checks=0;
  const layers=catalogLayers({...satellite,sgp4(...args){checks++;return satellite.sgp4(...args);}});
  const old=[...base];old[2]-=1000;
  const first=catalogInputs([old],[base],[invalid,extra]);
  layers.refresh(first);
  assert.equal(layers.record('1',true)[1],'Orbiter');
  assert.equal(layers.record('3',true),null);
  assert.equal(layers.metadata.rejectedPushes,2);
  assert.ok(!('pushFallbacks' in layers.metadata));
  layers.refresh(catalogInputs([base],[],[newer]));
  assert.equal(checks,1);
  assert.equal(layers.record('1',true)[1],'Update');
  layers.refresh(first);
  assert.equal(layers.record('1',true)[1],'Update');
  layers.refresh(catalogInputs([base],[],[old]));
  assert.equal(layers.record('1',true)[1],'Orbiter');
  assert.equal(checks,1);
  assert.deepEqual(catalogInputs([old],[base],[]),{elements:[base]});
  const failed=catalogLayers({...satellite,sgp4:()=>({position:{x:1,y:2,z:3},velocity:{x:1,y:2,z:NaN}})});
  failed.refresh(catalogInputs([base],[],[newer]));
  assert.equal(failed.record('1',true)[1],'Orbiter');
});
