import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from 'satellite.js';
import {studioExample,makeNode} from '../public/studio-script.mjs';
import {registry} from '../public/studio-registry.mjs';
import {analysisDraft,publishAnalysis} from '../public/studio-fields.mjs';
import {describeSamples,distribution,sampleSummary,normalizeExplorations} from '../public/studio-views.mjs';
import {newEngine,buildGraph} from '../public/lab-engine.mjs';
import {exportScenario,importScenario,validateScenario} from '../public/scenarios.mjs';
import {solveLabTrade} from '../public/lab-trade.mjs';
const seed=await studioExample(),engine=newEngine(lib);
function setup(){
  const p=validateScenario({...structuredClone(seed),workspace:{}}),r=registry(p);
  const field=(id,key='component:'+id)=>r.quantities(id).find(f=>f.key===key);
  function create(y,opts={},x){
    const draft=analysisDraft(p,r.graph),prepared=draft.view({kind:'line',name:'Test',step:60,...opts},y,x);
    const sample=()=>engine.run(prepared.transient,{id:prepared.report.id});
    const publish=(key,values)=>publishAnalysis(draft,prepared,key,values);
    return {prepared,sample,publish};
  }
  return {p,r,field,create};
}
test('Every object has a schema and reverse dependencies, including outputs, viewers, duplicate names and linked hardware',()=>{
  const p=importScenario(readFileSync('output/Kestrel/Kestrel.json','utf8'));
  p.records[0][1]=p.targets[0].label;
  const dict=registry(p);
  assert.notEqual(dict.label('sat:'+p.records[0][0]),dict.label('point:'+p.targets[0].id));
  for(const item of dict.items.values()){
    const row=dict.describe(item.id);
    assert.equal(item.name,row.name);
    for(const input of row.inputs)assert.ok(dict.links(input,true).includes(item.id));
    assert.ok(Array.isArray(dict.quantities(item.id)));
  }
  assert.ok(dict.describe('@rfOperations').properties.some(q=>q.path==='channels'));
  assert.ok(dict.describe([...dict.items.values()].find(n=>n.op==='rfFrontEnd').id).properties.some(q=>q.path==='noiseFigureDb'&&q.unit==='dB'));
});
test('Live model inputs update in place, honor parameter drivers and cannot reference a nonexistent key',()=>{
  const {p,field,create}=setup(),original=p.lab.nodes.length;
  const {sample,prepared}=create(field('panel-watts','input:areaM2'));
  assert.equal(p.lab.nodes.length,original);
  assert.equal(sample().series[0].unit,'m²');
  assert.equal(sample().series[0].values[0],1);
  const panel=prepared.transient.lab.nodes.find(n=>n.id==='panel-watts');
  panel.params.areaM2=2;
  assert.equal(sample().series[0].values[0],2);
  prepared.transient.lab.nodes.push(makeNode('area','constant',{params:{value:4,unit:'m²'}}));
  panel.refs['parameter-areaM2']='area';
  assert.equal(sample().series[0].values[0],4);
  prepared.transient.lab.nodes.find(n=>n.op==='modelInput').params.key='missing';
  assert.throws(sample,/numeric input/);
});
test('Vector projections, conditions and dimensionally checked formula use the ordinary evaluator',()=>{
  const {field,create}=setup();
  const scalar=create(field('direction'),{part:'x'}).sample();
  const raw=engine.run(seed,{id:'direction',stepSeconds:60});
  assert.deepEqual(scalar.series[0].values,raw.series[0].values.map(v=>v[0]));
  const flag=create(field('contact')).sample();
  assert.deepEqual(flag.series[0].values,engine.run(seed,{id:'contact',stepSeconds:60}).series[0].values);
  const {publish}=create(field('panel-watts','input:areaM2'),{},field('panel-watts','input:areaM2'));
  const result=publish('formula',{formula:'a+b',outputUnit:'m²'});
  assert.equal(engine.run(result.project,{id:result.id,mode:'at'}).value,2);
});
test('Distribution statistics, right endpoint, explicit bounds, ties and missing data',()=>{
  const a=[0,0,1,2,NaN,null];
  const stats=describeSamples(a,50);
  assert.equal(stats.mean,.75);assert.equal(stats.percentile,.5);assert.equal(stats.missing,2);
  assert.deepEqual(distribution(a,{bins:2,scale:'percent'}),[[0,1,2,50],[1,2,2,50]]);
  assert.deepEqual(distribution(a,{kind:'cdf'}),[[0,50,2],[1,75,1],[2,100,1]]);
  assert.equal(distribution(a,{bins:2,low:1,high:2,scale:'density'}).reduce((s,r)=>s+(r[1]-r[0])*r[3],0),.5);
  assert.equal(distribution([3,3,3]).length,1);
  assert.deepEqual(distribution([]),[]);
  assert.throws(()=>normalizeExplorations([{id:'x',y:'test',kind:'line',name:'test',bins:1.1}]),/integer/);
});
test('Saved analysis links survive full import, are omitted from public exports, and protect their sources',()=>{
  const {field,create}=setup();
  const {publish,prepared,sample}=create(field('elevation'),{kind:'scatter',unit:'rad',step:12},field('panel-watts'));
  const result=sampleSummary(sample(),prepared.definition);
  assert.ok(result.eligible.length>50);assert.equal(result.y.unit,'rad');
  const {project}=publish('save');
  const full=importScenario(exportScenario(project,{includePrivate:true})),view=full.workspace.explorations[0];
  assert.equal(view.kind,'scatter');
  assert.ok(!JSON.parse(exportScenario(project)).project.workspace);
  const g=buildGraph(full);
  assert.ok(g.objects.has(view.y)&&g.objects.has(view.x));
  full.lab.nodes=full.lab.nodes.filter(n=>n.id!==view.y);
  assert.throws(()=>buildGraph(full),/saved analysis/);
});
test('A linked model input remains live through a three-case objective and constraint',()=>{
  const {r,field,create}=setup();
  const axis=r.study().inputs.find(f=>f.node==='panel-watts'&&f.key==='areaM2');
  const {publish}=create(field('panel-watts','input:areaM2'));
  const {recipe,project}=publish('trade',{axis,levels:[1,2,3],stat:'max',direction:'max',relation:'lte',limit:2});
  const results=solveLabTrade(project,recipe,lib);
  assert.equal(results.rows.length,3);assert.equal(results.rows[0].m0,2);assert.equal(results.stats.feasible,2);
});
