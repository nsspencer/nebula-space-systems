import test from 'node:test';
import assert from 'node:assert/strict';
import * as sat from 'satellite.js';
import {groundDefaults,screenStations} from '../public/engineering-ground.mjs';
import {meridianStudy} from '../public/engineering-meridian.mjs';
import {createMission,runMission} from '../public/engineering-mission.mjs';

const origin=Date.UTC(2026,0,31);
const hosts=['A','B','C'].map((id,i)=>({site:{id,extraUsageUsdPerMin:0},row:{leaseCostUsd:[100,150,75][i]}}));
const n={stationSetupS:5,groundProcessingS:1};
const prod=(id,requestedS,deadlineS,status='delivered')=>({id,requestedS,deadlineS,status});
const offer=(station,rate=1,start=0,delay=.01)=>({station,start,rate,delay});
const slice=(t,links,station='A')=>({station,t,dt:2,links});
const packet=(id,tS,mb=1,station='A')=>({id,tS,endS:tS+2,station,mb});

test('require a continuous replacement across the whole episode with enough setup, rate and deadline slack',()=>{
  const tx=[packet(1,10),packet(2,10),packet(2,14),packet(3,22)];
  const products=[prod(1,0,13.011),prod(2,0,20),prod(3,0,30),prod(4,86400,86500,'missed')];
  const intervals=[slice(10,[offer('A'),offer('B'),offer('C')]),
    slice(14,[offer('A'),offer('B'),offer('C')]),slice(22,[offer('A'),offer('C')])];
  const run=()=>screenStations(intervals,products,tx,hosts,n,60,origin);
  const r=run();
  assert.equal(r.hostAlternatives.length,2);
  assert.equal(r.hostAlternatives[0].timelyProducts,2);
  assert.equal(r.hostAlternatives[0].alternatives,'B,C');
  assert.equal(r.subsets[0].usageCostUsd,6);
  assert.equal(r.subsets[0].onTimePct,75);
  assert.equal(r.subsets[0].worstMonthPct,0);
  assert.equal(r.stationInfluence[0].lostWithout,0);
  assert.equal(r.subsets.at(-1).includeIds,'C');
  for(const candidate of [offer('B',.99),offer('B',1,5.001),offer('B',1,0,.02)]){
    intervals[0].links[1]=candidate;
    assert.equal(run().hostAlternatives[0].alternatives,'C');
  }
  intervals[1].links[2]=offer('C',1,11);
  assert.equal(run().hostAlternatives[0].alternatives,'');
  assert.equal(run().stationInfluence[0].lostWithout,2);
  intervals[1].links[2]=offer('C',1,5);
  assert.equal(run().hostAlternatives[0].alternatives,'C');
});
test('a product split across stations fails if either fragment is unserved and is counted only once',()=>{
  const intervals=[slice(10,[offer('A')]),slice(18,[offer('B')],'B')];
  const products=[prod(1,0,30)],tx=[packet(1,10),packet(1,18,1,'B')];
  const r=screenStations(intervals,products,tx,hosts,n,3,origin);
  assert.deepEqual(r.stationInfluence.map(x=>x.lostWithout),[1,1,0]);
  assert.deepEqual(r.subsets.map(x=>x.lost),[0,0,1]);
  assert.throws(()=>screenStations(intervals.slice(0,1),products,tx,hosts,n,3,origin),/complete direct/);
  assert.throws(()=>screenStations([{...intervals[0],links:[offer('B')]}],products,tx,hosts,n,3,origin),/Serving station/);
});
test('a single station has a removal impact but no empty candidate that would mean all sites',()=>{
  const r=screenStations([slice(10,[offer('A')])],[prod(1,0,30)],[packet(1,10)],hosts.slice(0,1),n,0,origin);
  assert.equal(r.stationInfluence[0].lostWithout,1);
  assert.deepEqual(r.subsets.map(x=>x.includeIds),['A']);
  const empty=screenStations([],[],[],hosts.slice(0,1),n,0,origin);
  assert.equal(empty.subsets[0].onTimePct,null);
  assert.equal(empty.subsets[0].worstDayPct,null);
  assert.equal(empty.subsets[0].worstMonthPct,null);
});
test('the optional screen preserves baseline metrics and recovers full evidence from sparse checkpoints',()=>{
  const p=meridianStudy(),c=p.workspace.engineering;
  c.operations.conditions={...groundDefaults(),weather:false,outages:false,leaseUsdPerDay:10,usageUsdPerMin:2};
  const normal=runMission(p,c,sat,{compact:true});
  assert.ok(normal.metrics.delivered);
  assert.equal(normal.operationsReport.subsets,undefined);
  c.operations.conditions.screenNetwork=true;
  const full=runMission(p,c,sat,{compact:true});
  assert.deepEqual(full.metrics,normal.metrics);
  assert.deepEqual(full.products,normal.products);
  assert.deepEqual(full.transfers,normal.transfers);
  assert.equal(full.operationsReport.subsets[0].retained,normal.metrics.delivered);
  assert.ok(Math.abs(full.operationsReport.subsets[0].groundCostUsd-normal.metrics.groundCostUsd)<1e-7);
  c.operations.timing.keepEvery=101;
  const session=createMission(p,c,sat);
  session.advance(800);
  const resumed=createMission(p,c,sat,session.checkpoint());
  while(resumed.advance()<1){}
  assert.deepEqual(resumed.finish({compact:true}).operationsReport,full.operationsReport);
  c.operations.network.relayMbps=1;
  assert.throws(()=>createMission(p,c,sat),/direct ground/);
});
