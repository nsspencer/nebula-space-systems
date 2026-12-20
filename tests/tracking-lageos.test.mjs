import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from 'satellite.js';
import {estimateTracking} from '../public/tracking-estimation.mjs';
import {f,request,score,requireAcceptance} from './tracking-lageos-case.mjs';

test('Independent LAGEOS 2 station-to-prediction geometry agrees within 5 mm',()=>{
  const input=request();
  // Effectively pin the seed without changing the measurement model.
  Object.assign(input.options,{positionM:1e-8,velocityMps:1e-15,noise:0,biasScale:0,reject:0,mask:-90});
  const r=estimateTracking(input,lib);
  const peakM=Math.max(...r.rows.map(v=>Math.abs(v.prediction-v.bias-f.comparison[v.index].rangeM)));
  const peakDeg=Math.max(...r.rows.map(v=>Math.abs(v.elevation-f.comparison[v.index].elevationDeg)));
  console.log('Orekit common geometry',JSON.stringify({peakM,peakDeg,count:r.rows.length}));
  assert.ok(peakM<.005);
});
test('Three-station laser normal points with two independent held-out Hawaii passes',()=>{
  const input=request(),result=estimateTracking(input,lib);
  const q=score(result);console.log('Station holdout',JSON.stringify(q));
  requireAcceptance(q);
  assert.ok(Math.abs(result.byKind.range.rms-q.heldRmsM)<1e-10);
  assert.ok(Math.abs(result.byKind.range.seedRms-q.baselineRmsM)<.005);
  for(const v of input.product.measurements)if(v.utc>f.cutoff)v.value+=5000;
  const corrupt=estimateTracking(input,lib);
  assert.deepEqual(corrupt.fitted,result.fitted);
  assert.deepEqual(corrupt.final,result.final);
  assert.equal(corrupt.prediction.contained,0);
});
