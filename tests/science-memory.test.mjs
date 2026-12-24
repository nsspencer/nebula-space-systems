import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {freezeDataset,scriptDataset,scriptPages} from '../public/science-data.mjs';
import {definitionOf,freshScience,withDefinition,withDataset} from '../public/science-model.mjs';
import {planStudy} from '../public/science-study.mjs';
import {estimatePython,runPython,scienceEnvironment} from '../public/science-python.mjs';
import {pythonMemoryPlan,pythonInputEstimate,pythonCases,binaryPageSink,
  vectorPage,checkRowExpansion} from '../public/science-memory.mjs';
import {python} from '../public/science-execution.mjs';

const MiB=1048576;
const d=definitionOf({version:1,id:'fit',name:'Calibration fit',engine:'python',seed:41,vectorBatch:2,
  source:'def analyze(inputs, parameters): return {"power": [x**2 for x in parameters["gain"]]}',
  parameters:[{id:'gain',value:1,min:0,max:4},{id:'enabled',type:'boolean',value:true}],
  outputs:[{id:'power',kind:'scalar',columns:[{id:'x',unit:'W'}]}]});
const spec={mode:'grid',variables:[{id:'gain',values:[0,1,2,3,4]}],objective:{output:'power',column:'x',direction:'max'}};
const sweep=planStudy(d,spec);
const source={name:'Power',columns:d.outputs[0].columns};
const limits={bufferBytes:MiB,outputBytes:8192,memoryMiB:768,automaticMemory:true};
const params={gain:1,enabled:true};
function context(override={}){
  return {limits,signal:new AbortController().signal,guard(){},progress(){},authorize:()=>true,...override};
}
const env=scienceEnvironment(d.packages);

test('each group has aligned lists, a common seed, and stable global indices after resume',()=>{
  const groups=[...pythonCases(d,params,sweep)];
  assert.deepEqual(groups.map(g=>g.ids),[['case1','case2'],['case3','case4'],['case5']]);
  assert.deepEqual(groups.map(g=>g.parameters.gain),[[0,1],[2,3],[4]]);
  assert.deepEqual(groups[1].parameters,{gain:[2,3],enabled:[true,true],__caseIndices:[2,3],__caseSeeds:[41,41]});
  assert.deepEqual([...pythonCases(d,params,{...sweep,offset:2,count:3,cases:[...sweep.cases].slice(2)})],groups.slice(1));
  assert.deepEqual([...pythonCases(d,params)][0].parameters,{gain:[1],enabled:[true],__caseIndices:[0],__caseSeeds:[41]});
  assert.throws(()=>[...pythonCases(d,params,{...sweep,offset:1,count:4})],{code:'STALE'});
  assert.throws(()=>[...pythonCases(d,params,{...sweep,cases:[...sweep.cases].reverse()})],{code:'STALE'});
  assert.throws(()=>[...pythonCases(d,params,{...sweep,cases:[...sweep.cases].slice(0,3)})],{code:'STALE'});
  assert.throws(()=>[...pythonCases(d,{gain:9})],/maximum/);
  assert.throws(()=>[...pythonCases({...d,mode:'stream'},params)],/batch/);
});

test('no broadcasting, ambiguous flattening, partial quality masks or excess JS row expansion',()=>{
  const port=d.outputs[0];
  assert.deepEqual(vectorPage(port,[0,2],2),{rows:[[0],[2]]});
  for(const input of [1,null,[1],[[1],[2]],[[1,2]],{rows:[[1],[2]],quality:[{}]},{rows:[[1],[2]],extra:1}])
    assert.throws(()=>vectorPage(port,input,2));
  const multi={id:'dual',columns:[...port.columns,{id:'status',type:'text'}]};
  const pair={rows:[[0,'ok'],[null,'no data']],quality:[{},{x:'missing'}]};
  assert.equal(vectorPage(multi,pair,2),pair);
  assert.throws(()=>vectorPage(multi,[1,2],2));
  assert.throws(()=>checkRowExpansion(d,{power:[0,1]},128),{code:'PYTHON_MEMORY'});
  assert.throws(()=>checkRowExpansion(d,{power:{rows:[[0],[1]]}},128),{code:'PYTHON_MEMORY'});
  assert.throws(()=>pythonMemoryPlan({definition:{...d,outputs:[{...port,shape:[2]}]},limits}),/one declared row/);
});

test('preview includes coordinates, labels, encoded pages, expanded data and retained summary',async()=>{
  const file=await freezeDataset({...source,rows:[[0],[null],[9]],quality:[{},{x:'missing'},{x:'excluded'}]},
    {axes:[{id:'years',values:[2030,2031,2032]}],pageRows:2});
  const port={id:'p',dataset:'data',includeAxes:true};
  const definition={...d,inputs:[port]};
  const estimate=pythonMemoryPlan({definition,inputs:[{id:'p',file}],sweep:sweep.summary,limits});
  const projected=pythonInputEstimate(port,file);
  assert.deepEqual(estimate,pythonMemoryPlan({definition,inputs:[projected],sweep:sweep.summary,limits}));
  assert.equal(estimate.admissible,true);
  assert.equal(estimate.count,3);
  assert.equal(estimate.cases,5);
  assert.equal(estimate.summaryBytes,sweep.summary.estimatedBytes);
  assert.ok(estimate.axisBytes>0);
  assert.equal(estimate.inputBytes,file.bytes+projected.axisBytes);
  assert.ok(estimate.retainedBytes>=Math.ceil(file.bytes/3)*4);
  assert.ok(estimate.expandedBytes>file.bytes*2);
  assert.ok(estimate.peakBytes>estimate.hostBytes);
  assert.equal(estimate.peakBytes/MiB,estimate.memoryMiB);
  assert.equal(estimate.budgetMiB,estimate.memoryMiB+32);
  const noAxes=pythonMemoryPlan({definition:{...definition,inputs:[{...port,includeAxes:false}]},inputs:[{id:'p',file}],limits});
  assert.equal(noAxes.axisBytes,0);
  assert.ok(noAxes.hostBytes<estimate.hostBytes);
  const tiny=pythonMemoryPlan({definition:d,sweep:sweep.summary,limits:{...limits,memoryMiB:64,outputBytes:1}});
  assert.equal(tiny.admissible,false);
  assert.equal(tiny.limitBytes,64*MiB);
  assert.match(tiny.issues.join(' '),/aggregate output/);
});

test('a small first packet cannot shrink the reserve for a later escaped text page',async()=>{
  const file=await freezeDataset({name:'Notes',columns:[{id:'label',type:'text'}],rows:[['x'],['\0'.repeat(2048)]]},{pageRows:1});
  const p={id:'p',dataset:'data'};
  const definition=definitionOf({...d,mode:'stream',vectorBatch:undefined,inputs:[p]});
  const estimate=pythonMemoryPlan({definition,inputs:[{id:'p',file}],limits});
  const args={...limits,source:d.source,parameters:params,packages:d.packages,seed:d.seed,
    capacityBytes:estimate.capacityBytes,hostBytes:estimate.hostBytes};
  let count=0;
  for await(const page of scriptPages(file)){
    const actual=estimatePython({...args,inputs:{p:page}});
    assert.equal(actual.budgetMiB,estimate.budgetMiB);
    assert.ok(actual.inputBytes<estimate.capacityBytes);
    count++;
  }
  assert.equal(count,2);
  assert.equal(estimate.inputBytes,file.pages[1].bytes);
  await assert.rejects(runPython({...args,capacityBytes:2},{authorize:()=>assert.fail()}),{code:'PYTHON_MEMORY'});
});

test('operator sees one bounded plan before any interpreter launch, including a resumed vector sweep',async()=>{
  const remaining={...sweep,offset:2,count:3,cases:[...sweep.cases].slice(2)};
  const plans=[];
  const ctx=context({authorize:plan=>{plans.push(plan);return false}});
  await assert.rejects(python(d,{},params,env,ctx,{},remaining),{code:'DENIED'});
  assert.equal(plans.length,1);
  assert.deepEqual([plans[0].count,plans[0].cases,plans[0].offset,plans[0].sweep.count],[2,3,2,5]);
  assert.equal(plans[0].estimate.width,2);
  await assert.rejects(python(d,{},params,env,{...ctx,limits:{...limits,memoryMiB:1}},{}),{code:'PYTHON_MEMORY'});
  assert.equal(plans.length,1);
  await assert.rejects(python(d,{},params,env,context(),{},remaining),{code:'PYTHON_SANDBOX'});
  await assert.rejects(python(d,{},params,env,context(),{}),{code:'PYTHON_SANDBOX'});
});

test('binary sink applies backpressure and never retains mutable JS input rows',async()=>{
  const written=[];
  const store={async putPage(hash,raw){written.push([hash,raw.length])}};
  const sink=binaryPageSink(source,{store,pageRows:2});
  const first={rows:[[1],[2]]};
  await sink.write(first);
  assert.equal(written.length,1);
  first.rows[0][0]=99;
  await sink.write({rows:[[0],[null]],quality:[{},{x:'missing'}]});
  assert.equal(written.length,2);
  const file=await sink.close();
  assert.deepEqual(written,file.pages.map(p=>[p.sha256,p.bytes]));
  const data=await scriptDataset(file);
  assert.deepEqual(data.rows,[[1],[2],[0],[null]]);
  assert.equal(data.quality[3].x,'missing');
  await assert.rejects(sink.write(first),/closed/);
  const bad=binaryPageSink(source,{});
  await assert.rejects(bad.write({rows:[['x']]}),/finite/);
  await assert.rejects(bad.close(),/finite/);
  const early=binaryPageSink({...source,columns:[]},{});
  await assert.rejects(early.write(first));
  await assert.rejects(early.close());
  const control=new AbortController();
  const stopped=binaryPageSink(source,{signal:control.signal});
  await stopped.write(first);
  control.abort();
  await assert.rejects(stopped.write(first),{name:'AbortError'});
  await assert.rejects(stopped.close(),{name:'AbortError'});
});

// Replace only the interpreter boundary. The real planner, consent checks,
// binary codecs, cache, checkpoint order and study reducer remain in use.
test('end-to-end dispatch validates every group before reducing and preserves stream state',async()=>{
  let respond;
  const packets=[];
  globalThis.testScienceBroker=async(args,{count=1,caseSize=1,onBatch,authorize},batches=[args])=>{
    let i=0,last;
    for await(const packet of batches){
      const estimate=estimatePython({...args,count,cases:count/caseSize,inputs:packet.inputs,parameters:packet.parameters});
      assert.equal(await authorize({...args,...packet,count,caseSize,batchIndex:i,environment:env,estimate}),true);
      packets.push(packet);
      last={outputs:respond(packet,i),warnings:[],log:''};
      if(onBatch)await onBatch(last,i);
      i++;
    }
    assert.equal(count,i);
    return last;
  };
  const replacement='export const runPython=(a,h)=>globalThis.testScienceBroker(a,h);'+
    'export const runPythonStream=(a,b,h)=>globalThis.testScienceBroker(a,h,b)';
  const hooks=registerHooks({resolve(id,ctx,next){
    if(id==='./science-python.mjs'&&ctx.parentURL.endsWith('?memory-test'))
      return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(replacement)};
    return next(id,ctx);
  }});
  try{
    const {evaluateChain,computeAnalysis,freshness}=await import('../public/science-execution.mjs?memory-test');
    const model=withDefinition(freshScience(),d);
    const grants=[];
    const ctx=context({keys:freshness(()=>null),revision:1,authorize:plan=>{grants.push(plan);return true}});
    respond=({parameters:p})=>({power:p.gain.map(v=>v*v)});
    const one=await computeAnalysis(model,d,ctx);
    assert.deepEqual((await scriptDataset(one.files[one.run.outputs[0].digest])).rows,[[1]]);
    const result=await evaluateChain(model,d.id,{...ctx,study:spec});
    assert.equal(result.run.best.value,16);
    assert.equal(result.run.feasible,5);
    assert.equal(grants.length,2);
    assert.deepEqual(packets.map(p=>p.parameters.__caseIndices),[[0],[0,1],[2,3],[4]]);
    respond=()=>({power:[1]});
    await assert.rejects(evaluateChain(model,d.id,{...ctx,study:spec}),/single-column array/);
    respond=()=>({power:[1,'bad']});
    await assert.rejects(evaluateChain(model,d.id,{...ctx,study:spec}),/finite/);
    assert.equal(model.runs.length,0);
    const stream=definitionOf({...d,mode:'stream',vectorBatch:undefined,inputs:[{id:'x',dataset:'obs'}],
      outputs:[{...d.outputs[0],kind:'table'}]});
    const file=await freezeDataset({...source,rows:[[1],[3],[7]]},{pageRows:1});
    let sum=0;
    respond=packet=>({power:sum+=packet.inputs.x.rows[0][0]});
    const result2=await computeAnalysis(withDataset(freshScience(),'obs','Power',file),stream,ctx);
    assert.deepEqual((await scriptDataset(result2.files[result2.run.outputs[0].digest])).rows,[[1],[4],[11]]);
  }finally{
    hooks.deregister();
    delete globalThis.testScienceBroker;
  }
});
