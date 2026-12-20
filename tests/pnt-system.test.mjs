import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {pntExample} from '../public/pnt-example.mjs';
import {runPnt,runEnsemble} from '../public/pnt-model.mjs';
import {runOperations} from '../public/rf-operations-model.mjs';
import {clockLibrary} from '../public/pnt-settings.mjs';

const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t,a+' ≠ '+b);
test('Rolling GNSS drift fits are causal, survive blackout and reinitialize after the next fix',()=>{
  const p=pntExample(),bank=p.workspace.pnt,c=bank.studies[0];c.fitS=600;
  const {rows,summary}=runPnt(p,bank,lib).result;
  assert.equal(summary.longest,1800);
  assert.equal(summary.fixes,421);
  const prev=rows.slice(99,120);
  const x=prev.map(r=>r.t-prev[10].t);
  const slope=prev.reduce((s,r,i)=>s+x[i]*r.clockEstimateNs,0)/x.reduce((s,a)=>s+a*a,0);
  for(let i=119;i<=179;i++){
    near(rows[i].coastRatePpb,slope,1e-11);
    near(rows[i].gnssNs,rows[i].phaseNs-prev.at(-1).clockEstimateNs-slope*(rows[i].t-prev.at(-1).t));
  }
  for(const i of [180,181])near(rows[i].coastRatePpb,rows[i].frequencyEstimatePpb,1e-14);
  assert.equal(rows[180].gnssAgeS,0);
  assert.equal(rows[179].positionM,undefined);
});
test('Replaying an ensemble keeps trial 1 exact and identifies availability failures separately',()=>{
  const p=pntExample(),bank=p.workspace.pnt,c=bank.studies[0];c.trials=5;c.fitS=600;
  const run=()=>runEnsemble(p,bank,lib).result;
  const r=run();assert.equal(r.ensemble.length,5);
  assert.deepEqual(run().ensemble,r.ensemble);
  assert.equal(r.ensemble[0].peak,r.summary.stats.timingNs.max);
  assert.equal(new Set(r.ensemble.map(d=>d.peak)).size,5);
  assert.ok(r.ensemble.every(d=>d.failures.includes('availability')));
  c.trials=1;assert.deepEqual(run().rows,r.rows);
  c.source='off';c.timing='transfer';c.link.outageStartS=0;c.link.outageDurationS=900;
  const pre=run();
  assert.equal(pre.rows[0].timingNs,null);
  assert.ok(pre.ensemble[0].failures.includes('timingAvailability'));
});
test('RF receiver clock snapshots shift time and carrier with one physical realization per pool',()=>{
  const paths=[100,200,100].map((rxMHz,i)=>({id:'path'+i,to:i<2?'same':'other',from:'source',profile:{service:'passive',rxMHz,bandwidthMHz:.1}}));
  const read=()=>({qualified:1,mode:'In band',visible:true,rxAz:7,rxOff:20,delayS:.001,dopplerHz:100,sinrDb:12});
  const config={start:0,end:10000,ids:paths.map(p=>p.id),channels:3,delaySigma:0,frequencySigma:0,angleSigma:0};
  const samples=oscillator=>runOperations(paths,{...config,oscillator},paths.map(()=>read)).observations.series.map(s=>s.records);
  const ideal=clockLibrary().find(c=>c.id==='ideal');
  const [a,b]=samples({...ideal,biasNs:200,offsetPpb:10});
  for(let i=0;i<a.length;i++){
    near(a[i].observed[0],1000+.2+.01*i);near(a[i].observed[1],99);near(b[i].observed[1],98);
    near(a[i].truth[1],100);
  }
  const [x,y,z]=samples(clockLibrary()[1]);
  assert.deepEqual(x.map(r=>r.receiverTimeNs),y.map(r=>r.receiverTimeNs));
  assert.notDeepEqual(x.map(r=>r.receiverTimeNs),z.map(r=>r.receiverTimeNs));
  assert.equal(samples(undefined)[0][0].receiverTimeNs,undefined);
});
