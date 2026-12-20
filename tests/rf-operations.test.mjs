import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {rfPaths} from '../public/rf-paths.mjs';
import {downlinkReader} from '../public/studio-link-pass.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
import {normalizeRFOperations,allocate,runOperations,complexPreview,estimateSamples,selectReceiverPaths,rfOperationsCost} from '../public/rf-operations-model.mjs';
const path=(id,f=100,to='sat:1')=>({id,to,name:id,from:'source',profile:{service:'passive',rxMHz:f,bandwidthMHz:.1}});
const channels=[path('a'),path('b',102)];
const settings=(q={})=>normalizeRFOperations({ids:['a','b'],start:0,end:10000,...q});
const ready=(start,end,code='ready',rate=0)=>({visible:true,code,start,end,rate});
const cols=r=>r.stats.map(s=>s.allocatedS);
const near=(x,y,limit=1e-7)=>assert.ok(Math.abs(x-y)<limit,x+' vs '+y);

test('Receiver groups include all paths, alternatives and channels with calibration optional',()=>{
  const paths=Array.from({length:35},(_,i)=>path('p'+i));
  const {chosen,defaults}=selectReceiverPaths(paths,'p34',null,()=>null);
  assert.equal(chosen.length,35);
  chosen.pop();assert.equal(defaults.length,35);
  const c=settings({ids:paths.map(p=>p.id),channels:35,levels:Array.from({length:13},(_,i)=>i+1),draws:2,
    observationMode:'none',noiseSigma:0,pathSigma:0,sharedSigma:0});
  const estimate=rfOperationsCost(paths,c,true);
  assert.equal(estimate.cases,14);assert.equal(estimate.observations,0);
  const r=runOperations(paths,c,paths.map(()=>()=>({visible:true,qualified:true})),{trades:true});
  assert.equal(r.trade.rows.length,14);assert.equal(r.observations,null);
  assert.equal(r.trade.rows[0].median,10);
  assert.ok(r.trade.rows.slice(1).every(row=>row.median===0));
  assert.throws(()=>settings({levels:[1,1]}),/distinct/);
});
test('Receiver search handles more than 80,000 half-steps and 4.5 million paired evaluations',()=>{
  const paths=[channels[0]],read=()=>({visible:true,qualified:true});
  const base=settings({ids:['a'],sampleS:1,step:.01,end:405000,noiseSigma:0,pathSigma:0,sharedSigma:0,observationMode:'none'});
  assert.ok(rfOperationsCost(paths,base).large);
  assert.equal(runOperations(paths,base,[read]).allocation.unionS,405);
  const c={...base,end:20000,draws:1125};
  assert.ok(rfOperationsCost(paths,c,true).evaluations>4500000);
  const r=runOperations(paths,c,[read],{trades:true});
  assert.equal(r.trade.rows[0].median,20);
  assert.equal(r.trade.rows[0].shortest.length,1125);
});
test('Receiver observation retention follows requested products through 120,001 epochs',()=>{
  const paths=[channels[0]],read=()=>({visible:true,qualified:true});
  const c=settings({ids:['a'],sampleS:.001,end:120001,missingPct:100,observationMode:'single'});
  const o=runOperations(paths,c,[read]).observations;
  assert.equal(o.series[0].records.length,120001);assert.equal(o.series[0].counts.missing,120001);
  assert.equal(o.pairs.length,0);
});

test('Per-path hop windows split allocation at exact UTC offsets, separately from the common schedule',()=>{
  const full=[[ready(0,10000)],[ready(0,10000)]];
  const gates=[[{start:0,end:4530},{start:7000,end:9000}],[{start:5300,end:7900}]];
  const trial=allocate(channels,full,settings({legConstraints:true,channels:2}),[{start:3000,end:8000}],true,gates);
  const [a,b]=cols(trial);near(a,2.53);near(b,2.6);
  assert.deepEqual(trial.stats.map(s=>s.qualifiedS),[10,10]);
  near(trial.stats[0].reason['Hop constraint'],2.47);
  assert.deepEqual(cols(allocate(channels,full,settings(),null,true,[[],[]])),[0,0]);
});

test('Receiver capacity accounts for overlap, availability, retuning, power, storage and shared bandwidth',()=>{
  const full=[[ready(0,5000)],[ready(1000,10000)]];
  assert.deepEqual(cols(allocate(channels,full,settings())),[5,5]);
  const pair=allocate(channels,full,settings({channels:2,spanMHz:2.1}));
  assert.deepEqual(cols(pair),[5,9]);near(pair.unionS,10);
  assert.deepEqual(cols(allocate(channels,full,settings({channels:2,spanMHz:1}))),[5,5]);
  assert.deepEqual(cols(allocate(channels,full,settings({channels:2,tuneHigh:101}))),[5,0]);
  const constrained=allocate(channels,full,settings({retune:1,acquire:.5,loadW:36,recordMbps:8,storageMB:6}));
  assert.deepEqual(cols(constrained),[4.5,1.5]);
  near(constrained.stats[1].reason.Retuning,1);
  near(constrained.stats[0].energyWh,.05);
  near(constrained.stats[1].recordedMB,1.5);
  near(constrained.stats[1].deliveredMB,0);
  const available=allocate(channels,full,settings({loadW:36,energyWh:.025}),[{start:1000,end:9000}]);
  assert.deepEqual(cols(available),[2.5,0]);
  const decoded=allocate([{...channels[0],profile:{...channels[0].profile,service:'data'}}],[[ready(0,1000,'ready',8),ready(1000,2000,'ready',16)]],settings({acquire:.25}));
  near(decoded.stats[0].deliveredMB,2.75);
});

test('Overload recovery scope and receiver resource ownership change availability without double booking',()=>{
  const history=[[ready(0,2000,'overload'),ready(2000,10000)],[ready(0,10000)]];
  assert.deepEqual(cols(allocate(channels,history,settings({channels:2,recover:2}))),[6,10]);
  assert.deepEqual(cols(allocate(channels,history,settings({channels:2,recover:2,overloadScope:'pool'}))),[6,6]);
  const receivers=channels.map((q,i)=>({...q,receiverId:'receiver'+i}));
  assert.deepEqual(cols(allocate(receivers,history,settings({recover:2}))),[6,10]);
  assert.deepEqual(cols(allocate(receivers,history,settings({pool:'platform',recover:2}))),[0,10]);
});

test('Hardware selection and resource grouping follow the assigned receiver after reassignment',()=>{
  const group=[...channels,...['c','d','e'].map(id=>path(id))].map((q,i)=>({...q,receiverId:['rxA','rxA','rxB','rxB'][i]}));
  const lookup=id=>['rxA','rxB'].includes(id)?{hardware:{},refs:{device:'front-'+id}}:undefined;
  const pick=(id,ids=['a','b'])=>selectReceiverPaths(group,id,{ids},lookup).chosen.map(p=>p.id);
  assert.deepEqual(pick('rxB'),['c','d']);
  assert.deepEqual(pick('front-rxB'),['c','d']);
  assert.deepEqual(pick('c'),['c','d']);
  assert.deepEqual(pick('e'),['e']);
  assert.deepEqual(pick(undefined,['e','a','b']),['e','a','b']);
  group[1].receiverId='rxB';
  assert.deepEqual(pick('rxA'),['a']);
  assert.deepEqual(pick('rxB'),['b','c','d']);
});

test('Full-width band edges and sub-step out-of-band saturation work during quiet intervals',()=>{
  const full=channels.map(()=>[ready(0,10000)]);
  assert.deepEqual(cols(allocate(channels,full,settings({channels:2,tuneLow:99.96,tuneHigh:102.05}))),[0,10]);
  const paths=channels.map((p,i)=>i?p:{...p,interferers:[{profile:{start:1200,end:1285}}]});
  const c=settings({step:2,overloadScope:'pool',recover:1,sampleS:20});
  const quiet=t=>({qualified:0,active:false,visible:false,overloadDb:t>=1200&&t<1285?-3:3});
  const clear=t=>({qualified:1,active:true,visible:true,overloadDb:10});
  const result=runOperations(paths,c,[quiet,clear]);
  near(result.allocation.stats[0].reason['Receiver saturation'],.085);
  near(result.allocation.stats[1].allocatedS,8.915);
});

test('Synthetic observations use shared timing jitter, separate truth, missing data, and deterministic I/Q',()=>{
  const paths=[path('a'),path('b',100,'other')];
  const read=t=>({qualified:1,mode:'In band',visible:true,rxAz:7,rxOff:20,delayS:.001,groupDelayNs:250,dopplerHz:100+t/1000,sinrDb:12});
  const c=settings({commonPct:100,clockUs:3,driftPpm:.1,frequencySigma:0,offsetHz:1,dutyPct:50,falsePct:100,angleSigma:0});
  const result=runOperations(paths,c,[read,read]);
  const {pairs,series}=result.observations,r=series[0];
  assert.equal(r.counts.detected,5);
  assert.equal(r.counts.falseAlarm,5);
  assert.equal(pairs[0].matches.length,5);
  assert.ok(pairs[0].matches.every(x=>x.err[0]===0));
  assert.equal(r.records[0].truth[0],1000.25);
  near(r.metrics[1].bias,1);
  near(r.records[1].fit[1].value,102);
  assert.equal(r.records[7].fit,null);
  const withheld=r.records.map(({truth,...record})=>({...record,truth:[1e9,99999,-90]}));
  assert.deepEqual(estimateSamples(withheld,1,c),r.records[1].fit);
  const missing=runOperations(paths,{...c,missingPct:100},[read,read]);
  assert.equal(missing.observations.pairs[0].matches.length,0);
  assert.equal(missing.observations.series[0].metrics[0].rms,null);
  assert.deepEqual(complexPreview(c,10),complexPreview(c,10));
  assert.throws(()=>settings({iqTone:50}),/tone/);
  assert.throws(()=>settings({channels:1.5}),/whole number/);
  assert.throws(()=>settings({ids:['a','a']}),/distinct/);
});

test('Separate synthetic calibration pass reports conditional rates, residual scale and failed fits',t=>{
  const c=settings({ids:['a'],end:1200000,step:2,sampleS:.05,dutyPct:55,detectPct:85,falsePct:3,missingPct:4,
    fitCount:9,angleSigma:.2,delaySigma:.4,frequencySigma:3,seed:7191});
  const read=t=>({visible:true,qualified:1,delayS:.01+1e-10*t,dopplerHz:17-1e-3*t,rxOff:45,rxAz:179+1e-4*t});
  const {metrics,counts}=runOperations([channels[0]],c,[read]).observations.series[0];
  const detection=counts.detected/(counts.detected+counts.missed),falseAlarm=counts.falseAlarm/(counts.falseAlarm+counts.quiet);
  near(detection,.85,.02);near(falseAlarm,.03,.01);near(counts.missing/24000,.04,.01);
  for(const [i,sigma] of [.4,3,.2].entries()){
    const q=metrics[i];
    near(q.bias,0,.04*sigma);near(q.rms,sigma,.04*sigma);
    assert.ok(q.fitRms<q.rms&&q.within>.93&&q.within<.985&&q.fitted<counts.detected);
  }
  t.diagnostic(JSON.stringify({detection,falseAlarm,counts,metrics}));
});

test('Receiver rotations, tuning drift and weather enter the budget and reuse the same draw',()=>{
  const updates=[];
  const c=settings({ids:['a'],end:3000,step:2,draws:1,noiseSigma:0,pathSigma:0,sharedSigma:0,
    attitudeSigma:.5,weatherSigma:20,oscillatorSigma:250,driftSigma:5});
  const raw={visible:true,qualified:1,delayS:.1,rxAz:0,rxOff:0,dopplerHz:0,rainDb:2,cloudDb:1};
  const read=t=>({...raw,replay:(signalDb,noise,geometry)=>{
    updates.push({t,signalDb,geometry});
    return raw;
  }});
  const r=runOperations([channels[0]],c,[read],{trades:true});
  const factors=r.trade.factors[0];
  assert.equal(updates.length,4);
  for(const {t,signalDb,geometry} of updates){
    near(signalDb,-3*factors.weather/100);
    near(geometry.receiverOffsetHz,factors.offset+t*factors.drift/1000);
    assert.ok(geometry.rxOff>0&&Math.abs(geometry.rxAz)<=180);
    near(geometry.rxOff,updates[0].geometry.rxOff);
  }
});

test('Sable nominal lock windows, scenario settings, common draws and zero-uncertainty limit',()=>{
  const project=importScenario(readFileSync(new URL('../output/Sable/Sable-study.json',import.meta.url),'utf8'));
  const paths=rfPaths(project);
  const readers=paths.map(path=>downlinkReader(path.profile,{...path,lib,includeReplay:true},'receive'));
  const c=normalizeRFOperations({ids:paths.map(p=>p.id),start:project.start,end:project.end,draws:4,channels:3,levels:[1,2],
    sharedSigma:0,pathSigma:0,noiseSigma:0});
  const calc=config=>runOperations(paths,config,readers,{trades:true});
  const r=calc(c);
  const deviated=calc({...c,attitudeSigma:1.5,weatherSigma:20,driftSigma:10,oscillatorSigma:1e8}).trade;
  assert.ok(deviated.factors.every(q=>q.rotation>0&&q.weather&&q.offset&&q.drift));
  assert.equal(deviated.rows[0].probability,0);
  assert.deepEqual(deviated.rows[0].nominal,r.trade.rows[0].nominal);
  for(const [i,s] of r.allocation.stats.entries())near(s.allocatedS,[45.954,51.542,41.526][i]);
  near(r.allocation.unionS,128.458);
  for(const row of r.trade.rows){
    near(row.probability,1);
    near(row.median,Math.min(...row.nominal));
  }
  project.workspace.rfOperations=c;
  assert.deepEqual(importScenario(exportScenario(project,{includePrivate:true})).workspace.rfOperations,c);
  const alt={...c,sharedSigma:.4,pathSigma:.3,noiseSigma:.2,pointingSigma:.5,fadeSigma:.3,seed:221,axis:'lossDb',levels:[.2,1]};
  const a=calc(alt).trade,b=calc({...alt,levels:[1,.2]}).trade;
  assert.deepEqual(a.factors,b.factors);
  assert.deepEqual(a.rows[1].shortest,b.rows[2].shortest);
  assert.ok(a.rows[2].shortest.every((n,i)=>n<=a.rows[1].shortest[i]+.001));
  near(a.rows.reduce((s,r)=>s+r.winShare,0),1);
});
