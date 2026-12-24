import test from 'node:test';
import assert from 'node:assert/strict';
import {freezeDataset} from '../public/science-data.mjs';
import {evaluateRule} from '../public/science-evidence.mjs';

const near=(a,b,tolerance=1e-12)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=tolerance,a+' vs '+b);
const rule=(kind,fields={})=>({id:'quality',kind,output:'result',column:'x',unit:'m',atol:0,...fields});
const series=metric=>rule('series',{metric});
const statistic=(metric,expected)=>rule('statistic',{metric,expected});
const invariant=expected=>rule('invariant',{expected});
const convergence=options=>rule('convergence',options);
const uncertainty=(expected,options={})=>rule('uncertainty',{expected,multiplier:2,sigma:'u',...options});
function file(values,{unit='m',frame='GCRF',time=0,sigma,sigmaUnit=unit,sigmaFrame=frame,flags={},pageRows=2}={}){
  const columns=[{id:'t',type:'time'},{id:'x',unit,frame}];
  if(sigma)columns.push({id:'u',unit:sigmaUnit,frame:sigmaFrame});
  return freezeDataset({kind:'series',time:'t',epoch:0,columns,
    rows:values.map((v,i)=>[time+i*1000,v,...(sigma?[sigma[i]]:[])]),
    quality:values.map((_,i)=>flags[i]??{})},{pageRows});
}

test('series discrepancy uses observed minus reference, exact row alignment and first worst discrepancy',async()=>{
  const reference=await file([10,10,10,10],{pageRows:3});
  const observed=await file([10,12,7,10],{pageRows:1});
  for(const [metric,want] of Object.entries({bias:-.25,maxAbs:3,mae:1.25,rmse:Math.sqrt(13/4)})){
    const spec={...series(metric),atol:Math.abs(want)};
    const result=await evaluateRule(spec,observed,{reference});
    assert.equal(result.passed,true);
    near(result.actual,want);
    assert.equal(result.expected,0);
    assert.equal(result.details.valid,4);
    assert.equal(result.details.coverage,1);
    assert.deepEqual(result.details.worst,{row:2,time:2000,actual:7,expected:10,delta:-3});
    const strict=await evaluateRule({...spec,atol:0,rtol:1e6},observed,{reference});
    assert.equal(strict.passed,false);
    assert.match(strict.details.reason,/tolerance/);
  }
});

test('pair coverage excludes masked rows on either side, and mask rejection never exposes the hidden value',async()=>{
  const reference=await file([1,null,999999,4],{flags:{2:{x:'excluded'}}});
  const observed=await file([1,812345,3,4],{flags:{1:{x:'excluded'}}});
  const masked=await evaluateRule(series('maxAbs'),observed,{reference});
  assert.equal(masked.passed,false);
  assert.equal(masked.actual,0);
  assert.equal(masked.details.coverage,.5);
  assert.deepEqual(masked.details.reference,{valid:2,missing:1,excluded:1});
  assert.deepEqual(masked.details.observed,{valid:3,missing:0,excluded:1});
  assert.match(masked.details.reason,/coverage/);
  assert.doesNotMatch(JSON.stringify(masked),/999999|812345/);
  assert.equal((await evaluateRule({...series('maxAbs'),minCoverage:.5},observed,{reference})).passed,true);
});

test('series requires a compatible reference clock, dimensions, frame and unit',async()=>{
  const values=[1,2,3],observed=await file(values);
  for(const [code,reference] of [
    ['MISSING_REFERENCE',undefined],['COMPARE_TIME',await file(values,{time:.5})],
    ['COMPARE_UNIT',await file(values,{unit:'km'})],['COMPARE_FRAME',await file(values,{frame:'ITRF'})],
    ['COMPARE_SHAPE',await file([1,2])]
  ])await assert.rejects(evaluateRule(series('bias'),observed,{reference}),{code});
  const grid=values=>freezeDataset({kind:'grid',shape:[2,2],
    axes:[{id:'t',type:'time',values:[0,1000]},{id:'xAxis',values}],
    columns:[{id:'x',unit:'m'}],rows:[[0],[0],[0],[9]]});
  const raster=await grid([-1,1]);
  await assert.rejects(evaluateRule(series('maxAbs'),raster,{reference:await grid([1,-1])}),{code:'COMPARE_AXES'});
  const {details}=await evaluateRule(invariant(0),raster);
  assert.equal(details.worst.row,3);
  assert.equal(details.worst.time,1000);
});

test('statistics retain numeric zero, use sample deviation and never pass undefined metrics',async()=>{
  const data=await file([0,3,6,null,-9999],{flags:{4:{x:'excluded'}}});
  for(const [metric,value] of Object.entries({mean:3,sd:3,rms:Math.sqrt(15),min:0,max:6})){
    const result=await evaluateRule({...statistic(metric,value),minCoverage:.6,atol:1e-12},data);
    assert.equal(result.passed,true);
    near(result.actual,value);
    assert.equal(result.details.missing,1);
    assert.equal(result.details.excluded,1);
    assert.equal(result.details.coverage,.6);
  }
  const single=await evaluateRule(statistic('sd',0),await file([0]));
  assert.equal(single.actual,null);
  assert.equal(single.passed,false);
  for(const values of [[],[null,null]]){
    const masked=await file(values,{sigma:values});
    for(const spec of [statistic('mean',0),invariant(0),convergence(),uncertainty(0),series('mae')]){
      const result=await evaluateRule({...spec,minCoverage:0},masked,{reference:masked});
      assert.equal(result.actual,null);
      assert.equal(result.passed,false);
      assert.equal(result.details.coverage,0);
      assert.ok(result.details.reason);
    }
  }
});

test('invariants evaluate every valid point, include equality at tolerance and preserve first worst row',async()=>{
  const data=await file([9,10,12,8,99999],{flags:{4:{x:'excluded'}}});
  const spec={...invariant(10),atol:1,rtol:.1,minCoverage:.8};
  const good=await evaluateRule(spec,data);
  assert.equal(good.passed,true);
  assert.equal(good.actual,12);
  assert.equal(good.details.tolerance,2);
  assert.equal(good.details.violations,0);
  assert.deepEqual(good.details.worst,{row:2,time:2000,actual:12,expected:10,delta:2});
  const bad=await evaluateRule({...spec,rtol:0},data);
  assert.equal(bad.passed,false);
  assert.equal(bad.details.violations,2);
  assert.equal(bad.details.maxAbs,2);
  assert.equal(bad.details.coverage,.8);
  const negative=await evaluateRule({...invariant(-10),rtol:.1},await file([-11,-10]));
  assert.equal(negative.passed,true);
});

test('convergence uses adjacent final levels across pages and keeps the ratio test separate from absolute tolerance',async()=>{
  const spec=convergence({atol:.5,rtol:.25,ratio:.25});
  const input=await file([100,-2,2,3],{pageRows:1});
  const good=await evaluateRule(spec,input);
  assert.equal(good.passed,true);
  assert.equal(good.expected,2);
  assert.equal(good.actual,3);
  assert.equal(good.details.lastDelta,1);
  assert.equal(good.details.previousDelta,4);
  assert.equal(good.details.ratio,.25);
  const bad=await evaluateRule({...spec,ratio:.24},input);
  assert.equal(bad.passed,false);
  assert.equal(bad.details.ratioPassed,false);
  const plateau=await evaluateRule(convergence({ratio:0}),await file([4,4,4]));
  assert.equal(plateau.passed,true);
  assert.equal(plateau.details.stationary,true);
  assert.equal(plateau.details.ratio,null);
  const diverged=await evaluateRule(convergence({ratio:1,atol:5}),await file([4,4,5]));
  assert.equal(diverged.passed,false);
  assert.equal(diverged.details.ratio,null);
  assert.equal((await evaluateRule(convergence(),await file([2,2]))).passed,true);
  for(const values of [[2],[2,2],[0,2,null,2],[0,2,2,null],[0,null,2,2]]){
    const result=await evaluateRule({...spec,minCoverage:0},await file(values));
    assert.equal(result.passed,false);
    assert.match(result.details.reason,/adjacent/);
  }
  const prior=await evaluateRule(convergence({minCoverage:0}),await file([2,12345,2],{flags:{1:{x:'excluded'}}}));
  assert.equal(prior.expected,null);
  assert.equal(prior.actual,null);
  assert.equal(prior.passed,false);
  assert.doesNotMatch(JSON.stringify(prior),/12345/);
});

test('uncertainty reports calibrated fraction and RMS over paired valid rows and rejects invalid scales',async()=>{
  const values=[0,2,-6,4,1,null],sigma=[1,1,2,4,0,1];
  const data=await file(values,{sigma,flags:{4:{u:'excluded'}}});
  const result=await evaluateRule(uncertainty(.75,{minCoverage:2/3}),data);
  assert.equal(result.passed,true);
  assert.equal(result.actual,.75);
  const {details}=result;
  assert.equal(details.valid,4);
  assert.equal(details.missing,1);
  assert.equal(details.excluded,1);
  assert.equal(details.inside,3);
  assert.equal(details.outside,1);
  assert.equal(details.unit,'1');
  assert.equal(details.sourceUnit,'m');
  near(details.normalizedRms,Math.sqrt(14/4));
  assert.deepEqual(details.worst,{row:2,time:2000,actual:-6,expected:0,delta:-6,sigma:2,normalized:-3});
  assert.equal((await evaluateRule(uncertainty(.75),data)).passed,false);
  const huge=await evaluateRule(uncertainty(0),await file([1e260,-1e260],{sigma:[1,1]}));
  assert.equal(huge.details.normalizedRms,1e260);
  for(const invalid of [0,-1])
    await assert.rejects(evaluateRule(uncertainty(0),await file([0],{sigma:[invalid]})),{code:'INVALID_SIGMA'});
  await assert.rejects(evaluateRule(uncertainty(0),await file([0],{sigma:[1],sigmaUnit:'km'})),{code:'COMPARE_UNIT'});
  await assert.rejects(evaluateRule(uncertainty(0),await file([0],{sigma:[1],sigmaFrame:'ITRF'})),{code:'COMPARE_FRAME'});
});

test('bad metrics, nonnumeric cells, budget, cancellation and corrupt final pages fail closed',async()=>{
  const input=await file([0,1,2,3],{pageRows:1});
  for(const spec of [invariant(null),convergence({ratio:-1}),statistic('mode',1),series('bad'),
    uncertainty(.5,{multiplier:0}),uncertainty(2),{...invariant(0),atol:-1},{...invariant(0),minCoverage:2}])
    await assert.rejects(evaluateRule(spec,input),{code:'INVALID_EVIDENCE'});
  await assert.rejects(evaluateRule({...invariant(0),column:'t',unit:'ms'},input),{code:'COMPARE_TYPE'});
  await assert.rejects(evaluateRule({...invariant(0),unit:'km'},input),{code:'COMPARE_UNIT'});
  await assert.rejects(evaluateRule({...invariant(0),column:'noColumn'},input),{code:'COMPARE_COLUMNS'});
  await assert.rejects(evaluateRule(invariant(0),input,{maxBytes:32}),{code:'MEMORY'});
  const changed=structuredClone(input);
  changed.pages[3].data=changed.pages[0].data;
  await assert.rejects(evaluateRule(invariant(0),changed),{code:'DATASET_INTEGRITY'});
  const controller=new AbortController();
  const pending=evaluateRule(convergence(),input,{signal:controller.signal});
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
});
