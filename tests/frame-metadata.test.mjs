import assert from 'node:assert/strict';
import test from 'node:test';
import {createScenario,applyActions,orbitOem,readOrbitFile,stationFile,importStation,exportScenario,importScenario,
  frameProvenance,frameSummary} from '../analysis.mjs';
import {utcFromScale,scaleFromUtc} from '../public/orbit-exchange.mjs';
import {ttMillis,taiMinusUtc} from '../public/iau.mjs';

const start=Date.UTC(2016,11,31,23,59,30),end=start+60000;
const apply=(project,...commands)=>applyActions(project,{version:1,commands});
const sat='sat:3000000311',ref='sat:3000000312';
const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const fresh=()=>apply(createScenario({start,end}),insert('vehicle',sat,{kind:'ideal',name:'Leap relay',epoch:start,perigeeKm:902,inclination:56,raan:92})).project;
const eop=[[Date.UTC(2016,11,31),-.408,.08,.25,'OBS'],[Date.UTC(2017,0,1),.592,.08,.25,'OBS']];

test('last UTC leap is shared by TT and calendar conversion and explicitly unrepresentable',()=>{
  const t=start+30000;
  assert.equal(taiMinusUtc(t-1),36);assert.equal(taiMinusUtc(t),37);
  assert.equal(ttMillis(t)-ttMillis(t-1),1001);
  for(const [clock,offset] of Object.entries({TAI:37000,GPS:18000,TT:69184})){
    assert.equal(scaleFromUtc(t,clock),t+offset);
    assert.equal(scaleFromUtc(t-1,clock),t+offset-1001);
    assert.equal(utcFromScale(t+offset,clock),t);
    assert.throws(()=>utcFromScale(t+offset-1,clock),/leap second/);
  }
  const m=frameProvenance({start,end,frame:'GCRF'});
  assert.equal(m.leaps[0],new Date(t).toISOString());
  assert.match(frameSummary(m),/36 → 37 s/);
});

test('ITRF stations retain WGS84 XYZ through commands, serialized project and file, including poles',()=>{
  const p=fresh();
  for(const latitude of [0,-40,38,89.9999,-90]){
    const point={label:'Test station',latitude,longitude:-78.52,heightKm:.987};
    const data=stationFile(point,start),id='point:station';
    const q=apply(p,insert('point',id,{station:JSON.parse(JSON.stringify(data))})).project;
    const out=apply(importScenario(exportScenario(q,{includePrivate:true})),{action:'frames',id}).responses[0];
    assert.ok(Math.hypot(...out.position.map((x,i)=>x-data.position[i]))<1e-8);
    assert.ok(Math.abs(q.targets[0].heightKm-point.heightKm)<1e-8);
    assert.throws(()=>importStation({...data,units:'m'}),/ITRF/);
  }
});
test('GCRF, EME2000, ITRF and ECEF states survive script and OEM, velocity included',()=>{
  const project=fresh(),opt={objectId:'2016-001A',created:start,stepSeconds:10};
  const [truth]=readOrbitFile(orbitOem(project,sat,opt));
  for(const frame of ['GCRF','EME2000','ITRF','ECEF']){
    const forces={eop};
    const text=orbitOem(project,sat,{...opt,frame,forces});
    const p=apply(project,insert('ephemeris',ref,{text,forces})).project;
    const archived=importScenario(exportScenario(p,{includePrivate:true}));
    const m=apply(archived,{action:'frames',id:ref}).responses[0].source.provenance;
    assert.equal(m.frame,frame);assert.equal(m.eop.sha256.length,64);
    for(const [k,row] of archived.records[1][16].samples.entries()){
      const diff=row.map((x,i)=>x-truth.rows[k][i]);
      assert.ok(Math.hypot(...diff.slice(1,4))<1e-7,frame+' position');
      assert.ok(Math.hypot(...diff.slice(4))<1e-8,frame+' velocity');
    }
  }
});
test('missing EOP is explicit, pinned spans block extrapolation',()=>{
  const p=fresh(),frame='ITRF';
  const m=apply(p,{action:'frames',frame,id:sat}).responses[0].output;
  assert.match(frameSummary(m),/Missing EOP/);
  assert.match(orbitOem(p,sat,{frame,objectId:'2016-001A'}),/Missing EOP/);
  const forces={eop:eop.slice(0,1)};
  assert.equal(frameProvenance({frame,start,end},forces).eop.covered,false);
  assert.throws(()=>orbitOem(p,sat,{frame,forces,objectId:'2016-001A'}),/Outside the pinned/);
});
