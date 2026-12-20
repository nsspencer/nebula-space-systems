import test from 'node:test';
import assert from 'node:assert/strict';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {clockOutputs, clockParameters, operations} from '../public/component-catalog.mjs';
import {componentUnit, createEvaluator, validateComponent} from '../public/components.mjs';
import {clockStats, holdover, stability} from '../public/pnt-clock.mjs';
import {clockLibrary, newStudy} from '../public/pnt-settings.mjs';
import {runPnt} from '../public/pnt-model.mjs';
import {publishPnt} from '../public/pnt-results.mjs';
import {createScenario, exportScenario, importScenario} from '../public/scenarios.mjs';
import {makeNode} from '../public/studio-script.mjs';
import {buildGraph, newEngine} from '../public/lab-engine.mjs';
import {labTradeOptions, solveLabTrade, labTradeProject} from '../public/lab-trade.mjs';

const start=Date.UTC(2026,0,1), end=start+1800000;
const oven=clockLibrary().find(c=>c.id==='oven');
function near(actual, expected, tolerance=1e-10) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual-expected)<=tolerance, `${actual} vs ${expected}`);
}
function graph(nodes) {
  const objects=new Map(nodes.map(node=>[node.id,node]));
  const evaluator=createEvaluator({project:{start,end},objects,library});
  return {...evaluator,objects};
}

test('editable analytical channels reproduce clock moments, Allan deviation and both holdover bounds',()=>{
  const profile={...oven,biasNs:-7,offsetPpb:0.04,agingPpbDay:-0.1,tauS:30,gateS:1.5};
  const offsetS=10.125, k=2.6, t=153.25;
  const nodes=Object.keys(clockOutputs).map(quantity=>makeNode(quantity,'pntClock',{
    params:clockParameters(profile,quantity,offsetS,k)
  }));
  const e=graph(nodes), stats=clockStats(profile,t);
  const budget=holdover(profile,{durationS:t,timeLimitNs:100,k});
  const expected={
    sigmaNs:stats.sigmaS*1e9, sigmaPpb:stats.sigmaY*1e9, meanNs:stats.meanS*1e9, meanPpb:stats.meanY*1e9,
    boundNs:budget.timeBoundNs, boundPpb:budget.frequencyBoundPpb,
    adev:stability(profile,t), adevTau:stability(profile,profile.tauS)
  };
  profile.biasNs=450;
  assert.deepEqual(Object.keys(operations.pntClock.params[0].options),Object.keys(clockOutputs));
  const calibration=start+offsetS*1000, sample=calibration+t*1000;
  for(const {id,params} of nodes){
    assert.equal('seed' in params,false);
    assert.equal('name' in params,false);
    assert.equal(componentUnit(id,e.objects),clockOutputs[id][1]);
    near(e.at(id,sample)/expected[id],1);
    assert.equal(e.at(id,calibration-1),null);
    assert.equal(e.at(id,calibration)===null,id==='adev');
    assert.equal(e.explain(id,sample)[0].value,t);
  }
  const parts=e.explain('sigmaNs',sample).slice(1,5);
  near(Math.hypot(...parts.map(row=>row.value)),expected.sigmaNs);
  const rateParts=e.explain('sigmaPpb',sample).slice(1,4);
  near(Math.hypot(...rateParts.map(row=>row.value)),expected.sigmaPpb);
  near(e.at('adev',calibration+1)/stability(profile,0.001),1);
  near(e.at('adevTau',calibration)/expected.adevTau,1);
  const prior=graph([makeNode('early','pntClock',{params:clockParameters(oven,'sigmaNs',-100)})]);
  near(prior.at('early',start),clockStats(oven,100).sigmaS*1e9);
});

test('timing threshold interval starts at calibration and ends at the analytic budget crossing',()=>{
  const clock=makeNode('clock','pntClock',{params:clockParameters(oven,'boundNs',4.125)});
  const condition=makeNode('valid','threshold',{refs:{value:'clock'},params:{relation:'lte',threshold:100}});
  const e=graph([clock,condition]);
  const windows=e.intervals('valid');
  assert.equal(windows.length,1);
  assert.equal(windows[0].start,start+4125);
  near((windows[0].end-windows[0].start)/1000,1545.557697548,0.001);
  assert.equal(e.at('valid',start),null);
  assert.equal(e.at('valid',windows[0].start),true);
  assert.equal(e.at('valid',end),false);
});

test('clock outputs work in checked formulas with unit-aware inputs and invalid data gaps',()=>{
  const signal=makeNode('prior','constant',{params:{value:0.025,unit:'ppb'}});
  const clock=makeNode('rate','pntClock',{params:clockParameters(oven,'sigmaPpb'),
    refs:{'parameter-frequencySigmaPpb':'prior'}});
  const read=makeNode('read','modelInput',{refs:{producer:'rate'},params:{key:'frequencySigmaPpb'}});
  const scale=makeNode('oscillator','constant',{params:{value:10,unit:'MHz'}});
  const formula=makeNode('hz','calculate',{refs:{a:'rate',b:'oscillator'},
    params:{formula:'a*b',unit:'Hz',unitPolicy:'checked'}});
  const nodes=[signal,clock,read,scale,formula], e=graph(nodes);
  near(e.at('read',end),0.025);
  assert.equal(componentUnit('read',e.objects),'ppb');
  near(e.at('hz',end),clockStats({...oven,frequencySigmaPpb:0.025},1800).sigmaY*1e7);
  signal.params.value=-0.01;
  assert.equal(graph(nodes).at('hz',end),null);
  signal.params.unit='ns';
  assert.throws(()=>validateComponent(clock,e.objects),/requires a source in ppb/i);
  for(const changes of [{tauS:0},{gateS:0},{k:0},{phaseSigmaNs:-1},{quantity:'unknown'}]){
    const node=makeNode('bad','pntClock',{params:changes});
    assert.throws(()=>validateComponent(node,new Map()),/check|choose/i);
  }
});

test('Workbench runs a two-case timing trade, saves an improved design, then replays its report',()=>{
  const node=makeNode('clock','pntClock',{name:'Holdover margin',params:clockParameters(oven,'boundNs')});
  const project=createScenario({start,end,lab:{nodes:[node],reports:[
    {id:'report',name:'Timing budget',channels:['clock'],stepSeconds:900}
  ]}});
  const model=buildGraph(project), choices=labTradeOptions(model);
  assert.equal(choices.inputs.find(i=>i.node==='clock'&&i.key==='frequencySigmaPpb').unit,'ppb');
  assert.equal(choices.inputs.some(i=>i.node==='clock'&&i.key==='quantity'),false);
  assert.equal(choices.outputs.find(i=>i.node==='clock').unit,'ns');
  const recipe={stepSeconds:30,dimensions:[{node:'clock',key:'frequencySigmaPpb',values:[0.015,0.02]}],
    metrics:[{node:'clock',stat:'final',direction:'min',relation:'lte',threshold:100}]};
  const result=solveLabTrade(project,recipe,library,astronomy);
  assert.equal(result.rows.length,2);
  const better=result.rows.find(r=>r.feasible);
  near(better.m0,93.51498791219);
  near(result.rows.find(r=>!r.feasible).m0,117.71630497989);
  const improved=labTradeProject(project,recipe,better.index,library);
  const saved=importScenario(exportScenario(improved,{includePrivate:true}));
  const engine=newEngine(library,astronomy);
  const report=p=>engine.run(p,{id:'report'}).series[0];
  assert.equal(report(saved).unit,'ns');
  near(report(saved).values.at(-1),better.m0);
  near(report(project).values.at(-1),117.71630497989);
  assert.notEqual(buildGraph(saved).signature('clock'),model.signature('clock'));
});

test('published clock models follow the study start while the saved realization stays frozen',()=>{
  const p=createScenario({start,end,targets:[{id:'clock',label:'Lab',latitude:0,longitude:0}]});
  const c={...newStudy(p,'point:clock'),source:'off',timing:'free',offsetS:2.375,durationS:180,stepS:60};
  const bank={version:1,active:c.id,studies:[c],clocks:clockLibrary()};
  const {result}=runPnt(p,bank,library);
  const report=publishPnt(buildGraph(p),p,result,['model.sigmaNs','model.adev','phaseNs']);
  const engine=newEngine(library,astronomy), read=()=>engine.run(p,{id:report}).series;
  const [sigma,adev,frozen]=read();
  assert.deepEqual(sigma.values,result.rows.map(r=>r.phaseSigmaNs));
  assert.deepEqual(adev.values,result.rows.map(r=>r.t?stability(oven,r.t):null));
  assert.deepEqual(frozen.values,result.rows.map(r=>r.phaseNs));
  p.lab.nodes.find(n=>n.id===sigma.id).params.phaseSigmaNs=9;
  const [changed,unchanged,history]=read();
  near(changed.values[0],9);
  assert.deepEqual(unchanged.values,adev.values);
  assert.deepEqual(history.values,frozen.values);
  assert.equal(result.local.phaseSigmaNs,oven.phaseSigmaNs);
});
