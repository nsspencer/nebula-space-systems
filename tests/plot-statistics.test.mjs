import test from 'node:test';
import assert from 'node:assert/strict';
import {boxSummary,histogramGroups} from '../public/plot-statistics.mjs';

test('type 7 quartiles, actual whisker observations and missing cells',()=>{
  const sample=Object.freeze([100,0,1,2,3,4,null,NaN,Infinity,undefined,'6',false]);
  assert.deepEqual(boxSummary(sample),{five:[0,1.25,2.5,3.75,4],outliers:[100],count:6});
  assert.deepEqual(boxSummary(sample,{whiskers:'extent'}),{five:[0,1.25,2.5,3.75,100],outliers:[],count:6});
  assert.deepEqual(boxSummary(new Float64Array([2,NaN,4])).five,[2,2.5,3,3.5,4]);
  assert.equal(boxSummary([null,NaN,Infinity]),null);
  assert.deepEqual(boxSummary([0]),{five:[0,0,0,0,0],outliers:[],count:1});
});

test('inclusive fences, zero IQR and short whiskers',()=>{
  assert.deepEqual(boxSummary([-3,0,1,2,5]),{five:[-3,0,1,2,5],outliers:[],count:5});
  assert.deepEqual(boxSummary([-3,0,1,2,5],{iqrFactor:1}),{five:[0,0,1,2,2],outliers:[-3,5],count:5});
  assert.deepEqual(boxSummary([9,3,4,3,3,3,3,3,3,1,1]),{five:[3,3,3,3,3],outliers:[1,1,4,9],count:11});
  assert.deepEqual(boxSummary([0,10],{iqrFactor:0}),{five:[2.5,2.5,5,7.5,7.5],outliers:[0,10],count:2});
  assert.throws(()=>boxSummary([],{whiskers:'invalid'}),/whiskers/);
  for(const iqrFactor of [-1,NaN,Infinity])assert.throws(()=>boxSummary([1],{iqrFactor}),/IQR/);
});

test('box quartiles and fences survive extreme finite data',()=>{
  const m=Number.MAX_VALUE;
  const box=boxSummary([-m,m]);
  assert.equal(box.five[2],0);
  assert.ok(box.five.every(Number.isFinite));
  assert.deepEqual(box.outliers,[]);
  assert.deepEqual(boxSummary([-m,5e307,7e307,m,m]).outliers,[-m]);
  assert.deepEqual(boxSummary([-m,-m,0,m,m],{iqrFactor:0}).five,[-m,-m,0,m,m]);
});

test('histograms share identical edges, include rightmost endpoint and account for every input',()=>{
  const sample=Object.freeze([-1,0,1,1,2,3,4,5,undefined,null,NaN,false,Infinity,'0']);
  const groups=[sample,new Float64Array([0,1.5,2,4]),[]];
  assert.deepEqual(histogramGroups(groups,{bins:4,range:[0,4]}),{
    edges:[0,1,2,3,4],values:[[1,2,1,2],[1,1,1,1],[0,0,0,0]],counts:[6,4,0],excluded:[8,0,0]
  });
  const common=histogramGroups([[0,8],[2,4,6,1,3,5]]);
  assert.deepEqual(common.edges,[0,2,4,6,8]);
  assert.deepEqual(common.values,[[1,0,0,1],[1,2,2,1]]);
  const generated=histogramGroups([[0,1]],{bins:10});
  assert.deepEqual(histogramGroups([generated.edges],{bins:10,range:[0,1]}).values[0],[1,1,1,1,1,1,1,1,1,2]);
});

test('explicit unequal bins support within-group density, probability and percent',()=>{
  const groups=[[0,1,2,3,4,7,9],[null,4.5,5],[NaN]],bins=Object.freeze([0,1,4,6]);
  for(const [normalize,expected] of [
    ['count',[[1,3,1],[0,0,2],[0,0,0]]],
    ['probability',[[.2,.6,.2],[0,0,1],[0,0,0]]],
    ['percent',[[20,60,20],[0,0,100],[0,0,0]]]
  ]){
    const {edges,values,counts,excluded}=histogramGroups(groups,{bins,normalize});
    assert.deepEqual(edges,bins);assert.notEqual(edges,bins);
    assert.deepEqual(values,expected);assert.deepEqual(counts,[5,2,0]);assert.deepEqual(excluded,[2,1,1]);
  }
  const {values}=histogramGroups(groups,{bins,normalize:'density'});
  assert.deepEqual(values.map(row=>row.reduce((s,y,i)=>s+y*(bins[i+1]-bins[i]),0)),[1,1,0]);
  assert.ok(Math.abs(values[0][1]-.2)<1e-14);
  assert.equal(values[1][2],.5);
});

test('empty, constant and extreme ranges avoid spurious zeroes and invalid numbers',()=>{
  assert.deepEqual(histogramGroups([[],[null]]),{edges:[],values:[[],[]],counts:[0,0],excluded:[0,1]});
  assert.deepEqual(histogramGroups([[],[null]],{range:[1,2]}),{edges:[1,2],values:[[0],[0]],counts:[0,0],excluded:[0,1]});
  const m=Number.MAX_VALUE;
  for(const x of [0,42,-2,m,-m]){
    const h=histogramGroups([[x,x]]);
    assert.deepEqual(h.values,[[2]]);
    assert.ok(h.edges.every(Number.isFinite)&&h.edges[0]<=x&&x<=h.edges[1]&&h.edges[1]>h.edges[0]);
  }
  const h=histogramGroups([[-m,0,m]],{bins:2});
  assert.deepEqual(h.edges,[-m,0,m]);assert.deepEqual(h.values,[[1,2]]);
  assert.ok(histogramGroups([[0]],{bins:[-m,m],normalize:'density'}).values[0][0]>0);
  assert.throws(()=>histogramGroups([[0]],{bins:[0,Number.MIN_VALUE],normalize:'density'}),/precision/);
  assert.throws(()=>histogramGroups([[0]],{bins:2,range:[1,1+Number.EPSILON]}),/precision/);
});

test('bad options and excessive allocations fail before creating a bin matrix',()=>{
  for(const bins of [0,NaN,Infinity,1.5,-3,[],[0],[1,1],[0,2,1],[0,Infinity],[0,'1']]){
    assert.throws(()=>histogramGroups([[1]],{bins}),{code:'INVALID_ARGUMENT',path:'bins'});
  }
  for(const range of [[0,0],[2,1],[0,NaN],[0],[-Infinity,Infinity]]){
    assert.throws(()=>histogramGroups([[0]],{range}),{code:'INVALID_ARGUMENT',path:'range'});
  }
  assert.throws(()=>histogramGroups([[1]],{bins:[0,2],range:[0,2]}),/edges/);
  assert.throws(()=>histogramGroups([[1]],{normalize:'unknown'}),/density/);
  assert.throws(()=>histogramGroups([[1]],{bins:Number.MAX_SAFE_INTEGER}),/budget/);
  assert.throws(()=>histogramGroups([[1],[2],[3]],{bins:64,budgetBytes:1024}),/budget/);
  assert.throws(()=>histogramGroups([[1]],{bins:1,budgetBytes:NaN}),/budget/);
});
