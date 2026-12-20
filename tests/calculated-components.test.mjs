import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import { compileScalar, componentSlots, createEvaluator, formulaFunctions, validateVariables } from '../public/components.mjs';
import { createScenario, exportScenario, importScenario } from '../public/scenarios.mjs';
import { buildGraph, newEngine, reportCSV } from '../public/lab-engine.mjs';
import { compileRecipe, makeNode } from '../public/studio-script.mjs';

const start=Date.UTC(2026,2,20),end=start+60000;
const formula=(id,refs,text,unit='')=>makeNode(id,'calculate',{refs,params:{formula:text,unit}});
const scalar=(id,value,unit)=>makeNode(id,'constant',{params:{value,unit}});
const runAt=(project,id,time=start)=>newEngine(satellite).run(project,{id,time,mode:'at'}).value;

test('named formulas support zero to sixteen typed inputs with stable references and a clock',()=>{
  const numbers=Array.from({length:16},(_,i)=>scalar('n'+i,i+1,'km'));
  const refs=Object.fromEntries(numbers.map((n,i)=>['Term_'+i,n.id]));
  const sum=formula('sum',refs,Object.keys(refs).join(' + '),'km');
  assert.deepEqual(componentSlots(sum).map(s=>[s.key,s.types]),Object.keys(refs).map(k=>[k,['scalar']]));
  const nodes=[...numbers,sum,formula('wave',{},'cos(360*t/60)'),
    formula('delta',{from:'sum',to:'wave'},'from - to')];
  const project=createScenario({start,end,lab:{nodes}});
  assert.equal(runAt(project,'sum'),136);
  assert.equal(runAt(project,'delta',start+30000),137);
  const graph=buildGraph(project);
  assert.deepEqual(graph.inputs.get('sum'),numbers.map(n=>n.id));
  assert.deepEqual(graph.users.get('wave'),['delta']);
  assert.equal(graph.unit('sum'),'km');
  assert.equal(graph.walk('delta').size,19);
});

test('conditional expressions, degree trig, comparisons and guarded singularities work without source evaluation',()=>{
  const f=compileScalar('if(span <= 0, 0, clamp((x - min_x) / span, 0, 1))',['span','x','min_x']);
  assert.equal(f({span:0,x:8,min_x:8}),0);
  assert.equal(f({span:20,x:8,min_x:3}),.25);
  assert.equal(f({span:1,x:8,min_x:3}),1);
  assert.equal(compileScalar('if(t == 2, hypot(3,4), sqrt(-1))',[])({t:2}),5);
  assert.equal(compileScalar('if(sqrt(-1) >= 0, 10, 11)',[])({}),null);
  assert.equal(compileScalar('1 / (1 / 0)',[])({}),null);
  assert.equal(compileScalar('sqrt(-1)^0',[])({}),null);
  assert.equal(compileScalar('if(t != 0, 1 / t, -1)',[])({t:0}),-1);
  assert.equal(compileScalar('mod(-10,360) + floor(3.1) + round(2.5) + ceil(0.1)',[])({}),357);
  assert.equal(compileScalar('deg(pi) + atan(1) + rad(180) - pi',[])({}),225);
  assert.equal(compileScalar('2^3^2 + -2^2 + 2^-2',[])({}),508.25);
  assert.equal(compileScalar('sin(30) * 2 >= .99',[])({}),1);
  for(const [name,arity] of Object.entries(formulaFunctions)) {
    const args=Array(arity).fill('1').join(',');
    assert.ok(Number.isFinite(compileScalar(name+'('+args+')',[])({})),name);
  }
});

test('invalid input names, references, cycles and unsupported expressions fail before sampling',()=>{
  for(const name of ['a-b','1x','x'.repeat(33),'__proto__','constructor','prototype','toString','t','pi','if','sin','abs']) {
    assert.throws(()=>validateVariables([name]),/name|reserved/);
  }
  assert.throws(()=>validateVariables(['height','height']),/distinct/);
  const inputs=Array.from({length:300},(_,i)=>'input'+i);
  const values=Object.fromEntries(inputs.map((name,i)=>[name,i+1]));
  assert.equal(compileScalar(inputs.join('+'),inputs)(values),45150);
  assert.equal(compileScalar('1+'.repeat(20000)+'2',[] )({}),20002);
  assert.throws(()=>compileScalar('missing+1',[]),/missing/);
  assert.throws(()=>compileScalar('sqrt(1,2)',[]),/expects 1/);
  assert.throws(()=>compileScalar('if(t=0,2,3)',[]));
  assert.throws(()=>compileScalar('0 < t < 50',[]),/comparison/);
  for(const expr of ['2'.repeat(513),'+'.repeat(300)+'0','k.constructor','this[0]','Math.sqrt(1)','constructor(1)','k;alert(1)','k++','1e999']) {
    assert.throws(()=>compileScalar(expr,['k']));
  }
  const graphWith=nodes=>buildGraph({start,end,targets:[],records:[],lab:{nodes}});
  const wrongType=makeNode('vec','position',{refs:{object:'earth'}});
  assert.throws(()=>graphWith([wrongType,formula('f',{path:'vec'},'path')]),/scalar/);
  assert.throws(()=>graphWith([formula('f',{x:'earth'},'x')]),/scalar/);
  assert.throws(()=>graphWith([formula('f',{x:'f'},'x')]),/Circular/);
  assert.throws(()=>graphWith([formula('f',{x:'gone'},'x')]),/gone/);
  assert.throws(()=>graphWith([scalar('x',1,'km'),formula('f',{pi:'x'},'pi')]),/reserved/);
  assert.throws(()=>compileScalar('b',false),/Unknown input/);
});

test('a formula feeds conditions, reports and downstream formulas, including after save, rebind and replay',()=>{
  const {project}=compileRecipe(createScenario({start,end}),[
    'add initial constant {"params":{"value":20}}',
    'add loss constant {"params":{"value":2}}',
    'add margin constant {"params":{"value":4}}',
    'add reserve calculate {"name":"Remaining","refs":{"capacity":"initial","drain":"loss","reserve":"margin"},"params":{"formula":"capacity - drain * t - reserve","unit":"J"}}',
    'add positive threshold {"refs":{"value":"reserve"},"params":{"threshold":0}}',
    'add usable calculate {"refs":{"remaining":"reserve"},"params":{"formula":"max(0,remaining)","unit":"J"}}',
    'report check 2 reserve positive usable initial',
  ].join('\n'));
  const engine=newEngine(satellite);
  const report=engine.run(project,{id:'check'});
  assert.deepEqual(report.series[0].values.slice(0,6),[16,12,8,4,0,-4]);
  assert.deepEqual(report.series[1].intervals,[{start,end:start+8001}]);
  assert.equal(report.series[2].values[5],0);
  assert.match(reportCSV(report),/Remaining J/);
  const restored=importScenario(exportScenario(project,{includePrivate:true}));
  assert.deepEqual(engine.run(restored,{id:'check'}).stats,{calculated:0,reused:4});
  const changed=compileRecipe(restored,'set reserve {"refs":{"drain":"margin"}}').project;
  const again=engine.run(changed,{id:'check'});
  assert.deepEqual(again.stats,{calculated:3,reused:1});
  assert.equal(again.series[0].values[1],8);
  assert.deepEqual(again.series[1].intervals,[{start,end:start+4001}]);
});

test('map cells reuse compiled expressions but each receiver has its own geometry and time history',()=>{
  const point={id:'sample',label:'Sample',latitude:0,longitude:0};
  const nodes=[
    makeNode('distance','range',{refs:{from:'point:sample',to:'earth'}}),
    formula('height',{radius:'distance'},'round(radius - 6378.137)','km'),
    makeNode('total','integral',{refs:{value:'height'},params:{stepSeconds:5}}),
    formula('estimate',{area:'total',measured:'height'},'if(t>0, area/t, measured)','km'),
  ];
  const base={component:'estimate',pointId:'point:sample',north:0,south:0,west:0,east:5,heights:[0,1,10],spacing:5,stepSeconds:10};
  const grids=['instant','mean'].map(stat=>({...base,id:stat,name:stat,stat}));
  const project=createScenario({start,end,targets:[point],lab:{nodes,grids}});
  const engine=newEngine(satellite);
  for(const id of ['instant','mean']){
    const grid=engine.run(project,{id,time:start+40000});
    for(const site of grid.sites)assert.equal(site.value,site.heightKm);
  }
  assert.equal(runAt(project,'estimate',end),0);
});

test('three measurements in a custom map share one propagation per spacecraft per epoch',()=>{
  const project=createScenario({start,end,targets:[{id:'point',label:'Observer',latitude:0,longitude:0}],
    records:[['1','Object',start,15.5,.001,41,10,15,120,0,0,0]]});
  const refs={from:'point:point',to:'sat:1'};
  const nodes=[
    ...['elevation','range','rangeRate'].map(op=>makeNode(op,op,{refs})),
    formula('metric',{el:'elevation',km:'range',rate:'rangeRate'},'if(el>0, sin(el)*km/(1+abs(rate)), 0)'),
  ];
  let calls=0;
  const library={...satellite,sgp4(...args){calls++;return satellite.sgp4(...args);}};
  const evaluator=createEvaluator({project,library,objects:buildGraph({...project,lab:{nodes}}).objects});
  const sites=Array.from({length:288},(_,i)=>({latitude:Math.floor(i/24)*15-90,longitude:i%24*15-180}));
  for(let i=0;i<3;i++) {
    const values=evaluator.grid('metric',refs.from,sites,start+i*10000);
    assert.ok(values.some(v=>v>0)&&values.some(v=>v===0));
    assert.equal(calls,i+1);
  }
});
