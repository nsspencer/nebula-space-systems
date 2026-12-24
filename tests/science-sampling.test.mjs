import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {sampleDesign,sampleRows,sensitivity,SOBOL_DIMENSIONS} from '../public/science-sampling.mjs';
import {planStudy,summarizeStudy} from '../public/science-study.mjs';

const digest=raw=>createHash('sha256').update(raw).digest('hex');
const near=(got,want,tolerance=1e-12)=>assert.ok(Number.isFinite(got)&&Math.abs(got-want)<=tolerance,
  got+' differs from '+want+' by more than '+tolerance);
const list=(design,options)=>[...sampleRows(design,options)];

test('32-bit Sobol direction recurrence and 1024 complete rows match independent SciPy 1.18.1 fixtures',()=>{
  // Little-endian raw matrices from scipy.stats.qmc.Sobol(64,scramble=False,bits=32).
  // The direction matrix is recovered through ordinary public coordinate
  // requests. At Gray index 2^(bit+1)-1, only that direction is present.
  assert.equal(SOBOL_DIMENSIONS,64);
  const plan=sampleDesign('sobol',64,2**32);
  const direction=Buffer.alloc(4*64*32);
  for(let bit=0;bit<32;bit++){
    const offset=2**(bit+1)-1;
    const row=sampleRows(plan,{offset}).next().value;
    row.forEach((x,j)=>direction.writeUInt32LE(x*2**32,(32*j+bit)*4));
  }
  assert.equal(digest(direction),'e7859e3870546b11d8387d204847023bd369691e746411bf304c8dd58411698d');
  const values=Buffer.alloc(8*64*1024);
  let i=0;
  for(const row of sampleRows(sampleDesign('sobol',64,1024)))
    for(const x of row)values.writeDoubleLE(x,8*i++);
  assert.equal(i,64*1024);
  assert.equal(digest(values),'f84047f5f836fda303cf9fa92fc95e3564eb9fd90a6d584b6aff7292a6f21c61');
});

test('Latin random permutations and shifted Sobol draws stratify every dimension, replay exactly and support offsets',()=>{
  for(const [mode,n] of [['latin',37],['latin',1],['sobol',64]]){
    const plan=sampleDesign(mode,4,n,17);
    const rows=list(plan);
    assert.equal(rows.length,n);
    assert.deepEqual(rows,list(structuredClone(plan)));
    assert.notDeepEqual(rows,list(sampleDesign(mode,4,n,18)));
    assert.deepEqual(rows.slice(n-1),list(plan,{offset:n-1}));
    assert.deepEqual(list(plan,{offset:n}),[]);
    for(let i=0;i<4;i++){
      const strata=rows.map(row=>Math.floor(row[i]*n)).sort((a,b)=>a-b);
      assert.deepEqual(strata,Array.from({length:n},(_,j)=>j));
    }
  }
});

test('face-centered design uses all corners, axial points and configurable center runs within the requested cube',()=>{
  const plan=sampleDesign('centralComposite',2,2,12);
  assert.equal(plan.count,10);
  assert.deepEqual(list(plan),[[0,0],[0,1],[1,0],[1,1],[0,.5],[1,.5],[.5,0],[.5,1],[.5,.5],[.5,.5]]);
  assert.deepEqual(list(plan,{offset:4}),list(plan).slice(4));
  assert.equal(sampleDesign('centralComposite',3).count,15);
  // No signed 32-bit truncation when inspecting a late point of a large plan.
  assert.deepEqual(sampleRows(sampleDesign('centralComposite',33),{offset:2**32}).next().value,[1,...Array(32).fill(0)]);
});

test('Jansen groups change exactly one factor and recover known additive contributions',()=>{
  const plan=sampleDesign('sensitivity',3,4096,17);
  assert.equal(plan.count,5*4096);
  const [a,b,ab0,ab1,ab2]=sampleRows(plan);
  assert.deepEqual(ab0,[b[0],a[1],a[2]]);
  assert.deepEqual(ab1,[a[0],b[1],a[2]]);
  assert.deepEqual(ab2,[a[0],a[1],b[2]]);
  assert.equal(list(plan,{offset:plan.count-2}).length,2);
  const [partial]=sampleRows(plan,{offset:3});
  assert.deepEqual(partial,ab1);
  function* outputs(){
    for(const [x,y,z] of sampleRows(plan))yield x+2*y+4*z;
  }
  const result=sensitivity(plan,outputs(),['x','y','z']);
  assert.equal(result.valid,4096);
  assert.equal(result.omitted,0);
  near(result.variance,21/12,.0005);
  for(const [i,effect] of result.indices.entries()){
    near(effect.first,4**i/21,.0005);
    near(effect.total,4**i/21,.0005);
  }
});

test('Ishigami interaction distinguishes first-order from total effects including a negligible first-order variable',()=>{
  const plan=sampleDesign('sensitivity',3,4096,17);
  const values=Float64Array.from(sampleRows(plan),row=>{
    const [x,y,z]=row.map(u=>Math.PI*(2*u-1));
    return Math.sin(x)+7*Math.sin(y)**2+.1*z**4*Math.sin(x);
  });
  const result=sensitivity(plan,values,['x','y','z']);
  const vx=(1+.1*Math.PI**4/5)**2/2,vy=49/8,vxz=.1**2*Math.PI**8*(1/9-1/25)/2;
  const variance=vx+vy+vxz;
  near(result.variance,variance,.01);
  for(const [j,effect] of result.indices.entries()){
    near(effect.first,[vx,vy,0][j]/variance,.002);
    near(effect.total,[vx+vxz,vy,vxz][j]/variance,.002);
  }
});

test('use complete groups for all indices, retain zeros and expose sampling noise without clipping',()=>{
  const plan=sampleDesign('sensitivity',1,4);
  const inputs=[{value:0,status:'valid'},1,1, 1,0,0, 10,8,{value:8,status:'excluded'}, null,8,8];
  const result=sensitivity(plan,inputs,['x']);
  assert.equal(result.valid,2);
  assert.equal(result.omitted,2);
  assert.match(result.warning,/incomplete/);
  near(result.variance,1/3);
  assert.deepEqual(result.indices,[{id:'x',first:1,total:1.5}]);
  for(const unit of [1e-200,1e200]){
    const scaled=sensitivity(plan,[0,unit,unit,unit,0,0,...inputs.slice(6)],['x']);
    assert.equal(scaled.variance,null);
    near(scaled.indices[0].total,1.5);
  }
  for(const value of [null,0]){
    const absent=sensitivity(plan,Array(plan.count).fill(value),['x']);
    assert.equal(absent.variance,value);
    assert.equal(absent.indices[0].first,null);
    assert.equal(absent.indices[0].total,null);
    assert.ok(absent.warning);
  }
});

test('invalid dimensions, non-power counts, altered plans, unsafe workspaces and cancellation fail closed',()=>{
  for(const args of [['sobol',65,8],['sensitivity',33,8],['sobol',2,6],['sensitivity',2,1],
    ['sobol',2,2**33],['centralComposite',53,1],['latin',1,0],['latin',2,9,-1],['bad',2,4]])
    assert.throws(()=>sampleDesign(...args),{code:'INVALID_STUDY'});
  const plan=sampleDesign('sensitivity',2,4);
  assert.throws(()=>list({...plan,count:3}),/changed/);
  assert.throws(()=>list(plan,{offset:-1}),/offset/);
  assert.throws(()=>sampleRows(sampleDesign('latin',100,1e7)).next(),{code:'MEMORY'});
  assert.throws(()=>sensitivity(plan,[1,2],['x','y']),/Incomplete/);
  assert.throws(()=>sensitivity(plan,[NaN],['x','y']),/finite/);
  assert.throws(()=>sensitivity(plan,[1,2],['x','x']),/Name/);
  assert.throws(()=>sensitivity(plan,Array(17).fill(0),['x','y']),/Too many/);
  const controller=new AbortController(),{signal}=controller;
  const it=sampleRows(plan,{signal});
  it.next();
  controller.abort();
  assert.throws(()=>it.next(),{name:'AbortError'});
  assert.throws(()=>sensitivity(plan,[],['x','y'],{signal}),{name:'AbortError'});
});

test('study integration rescales designs and excludes only the incomplete sensitivity group, independently of feasibility',async()=>{
  const definition={version:1,id:'budget',name:'Power',engine:'python',
    source:'def analyze(inputs, parameters): return {"score": parameters["x"] + parameters["y"]}',
    parameters:[{id:'x',unit:'W',value:0,min:0,max:2},{id:'y',unit:'W',value:2,min:2,max:6}],
    outputs:[{id:'score',kind:'scalar',columns:[{id:'watts',unit:'W'}]}]};
  const variables=[{id:'x',min:0,max:2},{id:'y',min:2,max:6}];
  const ref={output:'score',column:'watts'};
  for(const [mode,count,total] of [['centralComposite',2,10],['latin',15,15],['sobol',16,16],['sensitivity',16,64]]){
    const plan=planStudy(definition,{mode,count,seed:17,variables,objective:{...ref,direction:'min'},
      constraints:[{...ref,max:5}]});
    assert.equal(plan.count,total);
    assert.equal(plan.summary.design.baseCount,count);
    const cases=[...plan.cases];
    assert.deepEqual(cases.map(({parameters})=>parameters),list(sampleDesign(mode,2,count,17)).map(([x,y])=>({x:2*x,y:2+4*y})));
    const results=cases.map(({id,parameters:{x,y}},i)=>({id,outputs:{score:i===2?
      {rows:[[x+y]],quality:[{watts:'excluded'}]}:x+y}}));
    const {table,statistics,feasible}=await summarizeStudy(plan,results);
    assert.ok(feasible>0&&feasible<total-1);
    assert.equal(table.quality[2].objective,'excluded');
    assert.equal(statistics.evaluations,total);
    if(mode==='sensitivity'){
      assert.equal(statistics.sensitivity.valid,15);
      assert.equal(statistics.sensitivity.omitted,1);
      assert.deepEqual(statistics.sensitivity.indices.map(i=>i.id),['x','y']);
    }else assert.equal(statistics.sensitivity,undefined);
  }
});
