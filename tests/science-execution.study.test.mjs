import test from 'node:test';
import assert from 'node:assert/strict';
import {computeAnalysis,evaluateChain,freshness} from '../public/science-execution.mjs';
import {currentRuns,freshScience,withDataset,withDefinition,validateScience,definitionOf} from '../public/science-model.mjs';
import {freezeDataset,scriptDataset} from '../public/science-data.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';

const first={version:1,id:'pass',name:'Telemetry',engine:'transform',inputs:[{id:'raw',dataset:'sensor'}],
  spec:{version:1},outputs:[{id:'data'}]};
const second={version:1,id:'screen',name:'Keep quality measurements',engine:'transform',inputs:[{id:'raw',analysis:'pass',output:'data'}],
  spec:{version:1,filters:[{column:'n',op:'ge',value:{$parameter:'threshold'}}],aggregates:[{id:'accepted',op:'count'}]},
  parameters:[{id:'threshold',unit:'s',value:2,min:0,max:5}],outputs:[{id:'counts',kind:'scalar',columns:[{id:'accepted',unit:'1'}]}]};
const study={mode:'grid',variables:[{id:'threshold',values:[0,2,4]}],objective:{output:'counts',column:'accepted',direction:'max'},
  constraints:[{output:'counts',column:'accepted',max:3}]};
async function samples(){
  const file=await freezeDataset({version:1,name:'Sensor',columns:[{id:'n',unit:'s'}],rows:[[0],[1],[2],[3],[4]]});
  return withDefinition(withDefinition(withDataset(freshScience(),'sensor','Sample',file),first),second);
}
function context(extra={}){
  return {revision:3,signal:new AbortController().signal,progress(){},guard(){},study,keys:freshness(()=>null),
    limits:{timeoutMs:15000,outputBytes:8192,bufferBytes:131072},
    async transform(sources,spec){
      const chunks=[];
      const out=await analyzeTables({type:'transform',sources,spec},packet=>{if(packet.chunk)chunks.push(packet.chunk)});
      return {...out,chunks};
    },...extra};
}

test('only the target is swept and the retained report replays with its original source',async()=>{
  const model=await samples(),ctx=context();
  const {model:next,run,results}=await evaluateChain(model,'screen',ctx);
  assert.equal(model.runs.length,0);
  assert.equal(results.length,2);
  assert.equal(results[0].run.study,undefined);
  assert.deepEqual(run.study,study);
  assert.deepEqual(run.best,{id:'case2',parameters:{threshold:2},value:3});
  assert.equal(run.feasible,2);
  assert.deepEqual(run.outputs.map(o=>o.id),['study']);
  const report=await scriptDataset(next.files[run.outputs[0].digest]);
  assert.deepEqual(report.rows,[
    ['case1',0,5,5,false,false],['case2',2,3,3,true,true],['case3',4,1,1,true,false]
  ]);
  const fresh=currentRuns(next,ctx.keys);
  assert.equal(fresh.get('pass').id,results[0].run.id);
  assert.equal(fresh.has('screen'),false);
  const saved=validateScience(JSON.parse(JSON.stringify(next)),{deep:true});
  const replay=context({replay:saved.runs[1],study:undefined});
  const replayed=await evaluateChain(saved,'screen',replay);
  assert.equal(replayed.results.length,1);
  assert.equal(replayed.run.replayOf,run.id);
  assert.deepEqual(replayed.run.study,study);
  assert.deepEqual(replayed.run.outputs,run.outputs);
  await assert.rejects(evaluateChain(saved,'screen',{...replay,study:{...study,constraints:[]}}),{code:'STALE'});
});

test('partial studies cannot survive cancellation, stale inputs or resource exhaustion',async()=>{
  const model=await samples();
  const ctx=context(),control=new AbortController();
  let calls=0;
  const transform=async (...args)=>{
    const result=await ctx.transform(...args);
    if(++calls===2)control.abort();
    return result;
  };
  await assert.rejects(evaluateChain(model,'screen',{...ctx,signal:control.signal,transform}),{name:'AbortError'});
  assert.equal(calls,2);
  await assert.rejects(evaluateChain(model,'screen',{...ctx,limits:{...ctx.limits,outputBytes:1}}),{code:'DATASET_BUDGET'});
  await assert.rejects(evaluateChain(model,'screen',{...ctx,overrides:{threshold:1}}),/fixed parameters/);
  assert.equal(model.runs.length,0);
});

test('Python sweep requests one manifest consent and still requires a browser',async()=>{
  const model=await samples();
  const d=definitionOf({...second,inputs:first.inputs,spec:undefined,engine:'python',
    source:'def analyze(inputs, parameters): return {"counts": 0}'});
  const plans=[];
  const ctx=context({authorize:plan=>{plans.push(plan);return false}});
  await assert.rejects(computeAnalysis(model,d,ctx),{code:'DENIED'});
  assert.equal(plans.length,1);
  assert.equal(plans[0].count,3);
  assert.equal(plans[0].sweep.count,3);
  assert.equal(plans[0].sweep.variables[0].id,'threshold');
  assert.equal(plans[0].inputs[0].snapshot,model.datasets[0].digest);
  await assert.rejects(computeAnalysis(model,d,{...ctx,authorize:()=>true}),{code:'PYTHON_SANDBOX'});
});

test('native transforms account for all projected inputs and the requested output limit',async()=>{
  const model=await samples(),ctx=context({study:undefined});
  const file=model.files[model.datasets[0].digest];
  const paired=definitionOf({...first,inputs:[...first.inputs,{id:'other',dataset:'sensor'}]});
  let started=false;
  await assert.rejects(computeAnalysis(model,paired,{...ctx,
    limits:{...ctx.limits,bufferBytes:file.bytes*2-1},transform(){started=true}}),{code:'DATASET_BUDGET'});
  assert.equal(started,false);
  await assert.rejects(computeAnalysis(model,definitionOf(first),{...ctx,
    limits:{...ctx.limits,outputBytes:file.bytes-1}}),{code:'DATASET_BUDGET'});
});
