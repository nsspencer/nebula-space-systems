import assert from 'node:assert/strict';
import test from 'node:test';
import {debugDefinition} from '../public/science-debug.mjs';
import {scienceEnvironment,environmentFor} from '../public/science-environment.mjs';
import {definitionOf,freshScience,withDefinition} from '../public/science-model.mjs';
import {editorAction} from '../public/science-tools.mjs';
import {python} from '../public/science-execution.mjs';
import {scriptDataset,freezeDataset} from '../public/science-data.mjs';

const check={output:'answer',column:'value',expected:3};
const base={version:1,id:'sample',name:'Inspect me',engine:'python',seed:312,packages:['numpy'],
  inputs:[{id:'raw',dataset:'sensor',columns:['x']}],
  parameters:[{id:'gain',value:3,min:0,max:8}],
  outputs:[{id:'answer',kind:'scalar',columns:[{id:'value',unit:'1'}]}],
  source:'from __future__ import annotations\ndef analyze(inputs, parameters):\n    return {"answer":parameters["gain"]}',
  checks:[check],defaults:{limits:{timeoutMs:1000},study:{mode:'grid'}}};
const {id,digest,python:version,packages}=scienceEnvironment(base.packages);
const library={id:'meter',version:'1.0.0',documentation:'Synthetic test calculation',modules:[{id:'gain',source:'x = 1'}],
  templates:[{id:'plot',name:'Value',output:'answer',settings:{}}],references:[],
  tests:[{id:'normal',name:'Check',parameters:{gain:3},checks:[check]}],
  examples:[{id:'example',name:'Example',parameters:{gain:3}}],lock:{id,digest,python:version,packages}};
const limits={outputBytes:8192,timeoutMs:10000,bufferBytes:1048576,automaticMemory:true};
const issued=d=>d.source.split('join([\n')[1].split('\n    ])')[0].split(',\n').map(line=>JSON.parse(line));

test('a debug definition preserves data authorization and runtime but never carries solver work or checks',async()=>{
  const original=definitionOf({...base,library});
  const copy=structuredClone(original);
  const trace=debugDefinition(original);
  assert.deepEqual(original,copy);
  for(const key of ['version','id','seed','packages','inputs','parameters'])assert.deepEqual(trace[key],original[key]);
  assert.deepEqual(trace.library.lock,library.lock);
  assert.deepEqual(trace.library.modules,library.modules);
  for(const key of ['examples','tests','templates'])assert.deepEqual(trace.library[key],[]);
  assert.deepEqual(trace.checks,[]);
  assert.equal(trace.defaults,undefined);
  assert.equal(trace.rules,undefined);
  assert.deepEqual(environmentFor(trace),environmentFor(original));
  assert.equal(trace.outputs.length,1);
  const [output]=trace.outputs;
  assert.equal(output.id,'trace');
  assert.equal(output.kind,'table');
  assert.deepEqual(output.columns.map(c=>c.id),['line','event','name','variables','message','file']);
  const rows=[[3,'breakpoint','analyze','{"gain":3}','','<analysis>']];
  const file=await freezeDataset({...output,rows});
  assert.deepEqual((await scriptDataset(file)).rows,rows);
  assert.deepEqual(issued(trace),base.source.split('\n'));
  assert.match(trace.source,/offset, count = 0, 12/);
  assert.match(trace.source,/max_events = 80/);
});

test('cell prefixes include exact lines only, with user strings quoted independently of debugger code',()=>{
  const rows=['x = parameters["gain"]',String.raw`y = "Ω\\\\path"`,'# " ; x = 19','raise Exception("HIDDEN_CELL")'];
  const trace=debugDefinition({...base,source:rows.join('\r\n')},{through:3,watches:['y','x','y'],breakpoints:[2,2],
    offset:0,count:1,maxEvents:5},limits);
  assert.deepEqual(issued(trace),rows.slice(0,3));
  assert.ok(!trace.source.includes('HIDDEN_CELL'));
  assert.ok(trace.source.includes('through = 3'));
  assert.ok(trace.source.includes('watches = set(["y","x"])'));
  assert.ok(trace.source.includes('breakpoints = set([2])'));
  assert.ok(trace.source.includes('available = 8192 - 128'));
  assert.ok(trace.source.includes('offset, count = 0, 1'));
  assert.ok(trace.source.includes('max_events = 5'));
});

test('debugger rejects alternate engines, ambiguous packet modes and non-identifiers before execution',()=>{
  for(const overrides of [{engine:'external'},{engine:'transform'},{mode:'stream'},{vectorBatch:2},{source:' '}])
    assert.throws(()=>debugDefinition({...base,...overrides}),{code:'INVALID_DEBUG'});
  const bad=[null,{through:0},{through:4},{through:1.5},{offset:-1},{count:0},{maxEvents:0},{breakpoints:[0]},
    {count:Infinity},{watches:'x'},{watches:['__builtins__']},{watches:['obj.attr']},{watches:['print(x)']},
    {watches:['x[0]']},{watches:['x\ny']},{watches:['prototype']},{eval:'x'}];
  for(const options of bad)assert.throws(()=>debugDefinition(base,options),{code:'INVALID_DEBUG'});
  assert.throws(()=>debugDefinition(base,{},{outputBytes:0}),{code:'INVALID_DEBUG'});
});

test('debugger goes through the same pre-download human decision with exact program and package source',async()=>{
  const trace=debugDefinition({...base,inputs:[],library},{through:1},limits);
  const decisions=[];
  const ctx={signal:new AbortController().signal,guard(){},progress(){},limits,
    authorize:p=>{decisions.push(p);return false}};
  await assert.rejects(python(trace,{}, {gain:3},environmentFor(trace),ctx,{}),{code:'DENIED'});
  assert.equal(decisions.length,1);
  assert.equal(decisions[0].definition.source,trace.source);
  assert.ok(decisions[0].program.source.includes('nebula_package.gain'));
  assert.deepEqual(decisions[0].definition.library.lock,library.lock);
  assert.equal(decisions[0].sweep,undefined);
});

test('debug action creates a private identity, detects edits and cannot retain a trace as the original run',async()=>{
  const original=definitionOf({...base,inputs:[],editor:{watches:['gain'],maxEvents:6}});
  const source={science:withDefinition(freshScience(),original)};
  const before=structuredClone(source);
  const ctx={source,expected:'r1',guard(){},jobProject:()=>source,
    begin:async(type,project,args,task)=>{
      assert.equal(type,'customDebug');
      assert.equal(project,source);
      const job={};
      await task(job);
      assert.equal(job.science,undefined);
      assert.equal(job.matches(source),true);
      const changed=structuredClone(source);
      changed.science.definitions[0].source='new_source';
      assert.throws(()=>job.matches(changed),{code:'STALE'});
      return {id:'temporary'};
    }};
  const result=await editorAction({mode:'debug',id:'sample',debug:{maxEvents:2},parameters:{gain:1}},ctx,limits,
    async(args,attached)=>{
      assert.equal(args.mode,'run');
      assert.deepEqual(args.parameters,{gain:1});
      assert.notEqual(args.id,original.id);
      const definitions=attached.source.science.definitions;
      assert.equal(definitions.length,2);
      const trace=definitions.at(-1);
      assert.equal(trace.id,args.id);
      assert.ok(trace.source.includes('max_events = 2'));
      assert.ok(trace.source.includes('watches = set(["gain"])'));
      return attached.begin('custom',attached.source,args,job=>{
        job.science={};
        job.matches=project=>project.science.definitions.at(-1).id===trace.id;
      });
    });
  assert.equal(result.id,'temporary');
  assert.deepEqual(source,before);
});
