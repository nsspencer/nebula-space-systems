import assert from 'node:assert/strict';
import test from 'node:test';
import * as satellite from 'satellite.js';
import {buildGraph,newEngine} from '../public/lab-engine.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {extractTool,instantiateTool,validateTool,parseTool,saveTool,readTools} from '../public/calculation-library.mjs';

const start=Date.UTC(2026,2,5);
function project(id) {
  return {
    records:[[id,'Sample '+id,start,15.5,.0001,51,5,2,8,0,0,0]],
    targets:[{id:'receiver'+id,label:'Private station',latitude:25.1234567,longitude:-120,heightKm:0}],
    start,time:start,end:start+120000,lab:{nodes:[]},
  };
}
const source=project('15677');
const from='point:receiver15677',to='sat:15677';
source.lab.nodes=[
  makeNode('length','range',{refs:{from,to}}),
  makeNode('offset','constant',{name:'Calibration',params:{unit:'km',value:2.5}}),
  makeNode('clock','elapsed'),
  makeNode('derived','calculate',{name:'Adjusted distance',refs:{length:'length',bias:'offset',seconds:'clock'},
    params:{formula:'length + bias - seconds / 10',unit:'km'}}),
  makeNode('ok','threshold',{refs:{value:'derived'},params:{threshold:500}}),
  makeNode('angle','elevation',{refs:{from,to}}),
  makeNode('sunDirection','vector',{refs:{from:to,to:'sun'}}),
  makeNode('unused','latitude',{refs:{satellite:to}}),
];
source.lab.reports=[{id:'result',name:'Station metrics',channels:['derived','ok','angle','sunDirection'],stepSeconds:2}];
const g=buildGraph(source);

test('save a report as a closed, reusable calculation with no source orbit, location or implicit IDs',()=>{
  const tool=extractTool(g,'result',{labels:{[to]:'Spacecraft',[from]:'Site'}});
  assert.equal(tool.name,'Station metrics');
  assert.deepEqual(tool.inputs.map(x=>x.name),['Site','Spacecraft']);
  assert.deepEqual(tool.nodes.map(n=>n.op),['range','constant','elapsed','calculate','threshold','elevation','vector']);
  assert.equal(tool.nodes.at(-1).refs.to,'sun');
  const json=JSON.stringify(tool);
  assert.doesNotMatch(json,/receiver15677|15677|Private station|25\.1234567|unused|Sample/);
  assert.deepEqual(parseTool(json),tool);
  const next=project('99887');
  const other=buildGraph(next);
  const roles={input1:'point:receiver99887',input2:'sat:99887'};
  const copy=instantiateTool(other,tool,roles);
  assert.equal(copy.reports[0].stepSeconds,2);
  assert.deepEqual(copy.reports[0].channels,copy.outputs);
  assert.equal(copy.nodes[3].refs.length,copy.nodes[0].id);
  assert.equal(copy.nodes[4].refs.value,copy.nodes[3].id);
  assert.equal(copy.nodes[0].refs.from,roles.input1);
  assert.equal(copy.nodes[5].refs.from,roles.input1);
  assert.equal(copy.nodes[6].refs.from,roles.input2);
  assert.equal(copy.nodes[6].refs.to,'sun');
  next.lab={nodes:copy.nodes,reports:copy.reports};
  const result=newEngine(satellite).run(next,{id:copy.id});
  const baseline=newEngine(satellite).run(source,{id:'result'});
  assert.deepEqual(result.series.map(s=>s.values),baseline.series.map(s=>s.values));
  const again=instantiateTool(buildGraph(next),tool,roles,{step2:{value:82}});
  assert.notEqual(copy.id,again.id);
  assert.notEqual(copy.nodes[0].name,again.nodes[0].name);
  assert.notEqual(copy.reports[0].name,again.reports[0].name);
  assert.equal(tool.nodes[1].params.value,2.5);
  assert.equal(again.nodes[1].params.value,82);
  assert.doesNotThrow(()=>buildGraph({...next,lab:{nodes:[...copy.nodes,...again.nodes],reports:[...copy.reports,...again.reports]}}));
});

test('replace a branch with a typed value from another scenario and preserve names inside a custom formula',()=>{
  const tool=extractTool(g,['derived'],{expose:['length','clock'],labels:{length:'Distance',clock:'Time'}});
  assert.deepEqual(tool.inputs.map(n=>[n.type,n.name,n.unit]),[['scalar','Distance','km'],['scalar','Time','s']]);
  assert.deepEqual(tool.nodes.map(n=>n.op),['constant','calculate']);
  const p={...project('98765'),records:[],targets:[],lab:{nodes:[
    makeNode('dist','constant',{params:{value:17,unit:'km'}}),makeNode('time','elapsed')
  ]}};
  const next=buildGraph(p);
  assert.throws(()=>instantiateTool(next,tool,{input1:'time',input2:'dist'}),/compatible/);
  const copy=instantiateTool(next,tool,{input1:'dist',input2:'time'});
  assert.equal(copy.id,copy.outputs[0]);
  assert.equal(copy.reports.length,0);
  assert.deepEqual(copy.nodes[1].refs,{length:'dist',seconds:'time',bias:copy.nodes[0].id});
  p.lab.nodes.push(...copy.nodes);
  assert.equal(newEngine(satellite).run(p,{id:copy.id,mode:'at',time:start+5000}).value,19);
});

test('a zero-input tool can use a fixed body and user parameters, with independent edit validation',()=>{
  const graph=buildGraph({...source,lab:{nodes:[makeNode('fixed','fixedVector',{refs:{object:'earth'},params:{frame:'TEME',x:2}})]}});
  const tool=extractTool(graph,'fixed');
  assert.deepEqual(tool.inputs,[]);
  assert.equal(instantiateTool(graph,tool).nodes[0].refs.object,'earth');
  assert.throws(()=>instantiateTool(graph,tool,{},{step1:{x:NaN}}),/Check X/);
});

test('local storage preserves tools across reads and refuses an implicit overwrite',()=>{
  let stored;
  const storage={getItem:()=>stored,setItem:(_,t)=>{stored=t;}};
  const tool=extractTool(g,'derived');
  saveTool(tool,storage);
  assert.deepEqual(readTools(storage),[tool]);
  assert.throws(()=>saveTool({...tool,name:tool.name.toUpperCase()},storage),/already exists/);
  assert.throws(()=>saveTool(tool,{getItem:()=>null,setItem:()=>{throw new Error();}}),/storage is full/);
  assert.deepEqual(readTools(storage),[tool]);
});

test('reject extra data, mismatched bindings, cycles, invalid expressions and corrupt imports before inserting',()=>{
  const tool=extractTool(g,'derived');
  const bad=mutate=>{const obj=structuredClone(tool);mutate(obj);assert.throws(()=>validateTool(obj));};
  bad(t=>{t.version=22;});
  bad(t=>{t.record=source.records[0];});
  bad(t=>{t.nodes[0].refs.from=t.nodes[0].id;});
  bad(t=>{t.inputs[0].name=t.inputs[1].name;});
  bad(t=>{t.nodes.at(-1).params.formula='document.cookie';});
  bad(t=>{t.nodes.at(-1).refs.script='evil';});
  bad(t=>{t.nodes[0].op='constructor';});
  bad(t=>{t.nodes[0].params=JSON.parse('{"__proto__":{}}');});
  bad(t=>{t.outputs=['step1'];});
  assert.throws(()=>parseTool('{'),/valid JSON/);
  assert.throws(()=>parseTool(' '.repeat(1024*1024+1)),/1 MB/);
  assert.throws(()=>instantiateTool(g,tool,{input1:to,input2:from}),/compatible/);
  assert.throws(()=>extractTool(g,'earth'),/calculations/);
  assert.throws(()=>extractTool(g,['derived','derived']),/different outputs/);
});
