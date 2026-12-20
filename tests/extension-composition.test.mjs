import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as sat from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {compileExtension,applyActions,createScenario,newEngine,solveLabTrade,exportScenario,importScenario} from '../analysis.mjs';
import {validateCommands} from '../public/command-catalog.mjs';
import {extensionContract} from '../public/extension-contract.mjs';
import {inspectScenario} from '../public/scenario-inspect.mjs';

const {example,studyExample}=extensionContract();
const {from:start,until:end}=example;
const fresh=()=>createScenario({start,end});
const at=(p,id,time)=>newEngine(sat,astronomy).run(p,{mode:'at',id,time}).value;

test('v2 composition installs as native editable objects, with matching forecast and objective values on replay',()=>{
  const input=JSON.parse(readFileSync(new URL('../examples/power-reserve.extension.json',import.meta.url)));
  assert.deepEqual(input,example);
  const compiled=compileExtension(input,{previewTime:start+300000});
  assert.deepEqual(compiled,compileExtension(JSON.stringify(input),{previewTime:start+300000}));
  assert.match(compiled.packageSha256,/^[a-f0-9]{64}$/);
  assert.deepEqual(validateCommands(compiled.document),[]);
  const {project}=applyActions(fresh(),compiled.document);
  assert.deepEqual(compiled.reports,['reserveChart']);
  assert.equal(project.lab.reports[0].chart.columns.reserve.color,'#5bcdc0');
  assert.equal(project.lab.reports[0].chart.threshold,0);
  const reopened=importScenario(exportScenario(project,{includePrivate:true}));
  for(const {id,value} of compiled.preview)assert.equal(at(reopened,id,start+300000),value,id);
  assert.equal(at(reopened,'reserve',start),60);
  assert.equal(at(reopened,'sufficient',start+300000),false);
  const checked=newEngine(sat,astronomy).run(reopened,{mode:'intervals',id:'sufficient',stepSeconds:1});
  assert.equal(checked.yes.length,2);
  assert.ok(Math.abs(checked.yes[0].end-start-200000)<=1);
  assert.ok(Math.abs(checked.yes[1].start-start-400000)<=1);
  const run=solveLabTrade(reopened,{...studyExample,metrics:compiled.objectives},sat,astronomy);
  const rows=run.rows.sort((a,b)=>a.index-b.index);
  assert.deepEqual(rows.map(r=>r.m0),[-54,-30,18]);
  assert.deepEqual(rows.map(r=>r.feasible),[false,false,true]);
  for(const [i,coverage] of [40,200/3,100].entries())assert.ok(Math.abs(rows[i].m1-coverage)<=.0002);
  const update=structuredClone(example);update.parameters[0].value=180;update.revision='1.1';
  const edited=compileExtension(update,{action:'replace'});
  assert.notEqual(compiled.sha256,edited.sha256);
  const p=applyActions(reopened,edited.document).project;
  assert.equal(at(p,'reserve',start+300000),18);
  assert.equal(at(reopened,'reserve',start+300000),-30);
});

test('input slots verify dimensions, resolve aliases, retain unknown samples, and preserve the original scenario on failure',()=>{
  const {example:pkg}=extensionContract();
  pkg.parameters.shift();
  pkg.inputs={primary:{type:'scalar',unit:'W',frame:'Scalar'}};
  pkg.visualizations[0].channels.unshift('primary');
  pkg.visualizations[0].x='primary';
  pkg.visualizations[0].styles.primary={label:'Source'};
  const compiled=compileExtension(pkg,{bindings:{primary:'arrayRating'}});
  assert.deepEqual(compiled.unbound.map(p=>p.target),['arrayRating']);
  assert.equal(compiled.preview.find(x=>x.id==='mainBus').value,null);
  const destination=fresh(),original=structuredClone(destination);
  assert.throws(()=>applyActions(destination,compiled.document),/Unknown object arrayRating/);
  assert.deepEqual(destination,original);
  const insert=unit=>applyActions(destination,{version:1,commands:[
    {action:'insert',kind:'component',id:'arrayRating',spec:{op:'constant',params:{value:.12,unit}}},
    ...compiled.document.commands
  ]}).project;
  assert.throws(()=>insert('km'),/differ/);
  const scenario=insert('kW');
  assert.equal(at(scenario,'reserve',start),60);
  assert.equal(scenario.lab.reports[0].chart.x,'arrayRating');
  assert.equal(scenario.lab.reports[0].chart.columns.arrayRating.label,'Source');
  assert.throws(()=>compileExtension(pkg,{bindings:{primary:'reserveChart'}}),/binding/);
  assert.throws(()=>compileExtension(pkg,{bindings:{missing:'other'}}),/Undeclared/);
});

test('unsupported providers remain inspectable and cannot execute',()=>{
  const {project}=applyActions(fresh(),compileExtension(example).document);
  const archive=JSON.parse(exportScenario(project,{includePrivate:true}));
  const node=archive.project.lab.nodes.find(n=>n.id==='mainBus');
  node.external.version=987;
  const text=JSON.stringify(archive);
  assert.match(inspectScenario(text).warnings.join(' '),/mainBus.*Viewing data only/);
  assert.throws(()=>importScenario(text),/Unsupported provider/);
});

test('a package cannot load remote code, write arbitrary objects or register broken graphs, metrics or styles',()=>{
  function rejected(change,pattern){
    const {example:pkg}=extensionContract();
    change(pkg);
    assert.throws(()=>compileExtension(pkg),pattern);
  }
  rejected(p=>p.version=93,/Unsupported/);
  rejected(p=>p.url='https://example.invalid/model',/Unknown field/);
  rejected(p=>p.models[0].formula='fetch("bad")',/expression|token|symbol|function|formula|variable|character|operation|expected/i);
  rejected(p=>p.models[0].script='return 7',/Unknown field/);
  rejected(p=>p.instances[0].model='missing',/Unknown model/);
  rejected(p=>p.instances[0].refs.p='gone',/Missing scalar/);
  rejected(p=>delete p.instances[0].refs.p,/Missing/);
  rejected(p=>p.instances[0].refs.p='mainBus',/Circular/);
  rejected(p=>p.instances[0].refs.p='efficiency',/differ/);
  rejected(p=>p.constraints[0].unit='kg',/differ/);
  rejected(p=>p.objectives[0].stat='duration',/statistic/);
  rejected(p=>delete p.objectives[0].threshold,/threshold/);
  rejected(p=>p.objectives[0].node='missing',/package output/);
  rejected(p=>p.visualizations[0].channels.push('missing'),/report channel/);
  rejected(p=>p.visualizations[0].styles.load.color='url(http://example.invalid)',/Invalid string/);
  rejected(p=>p.visualizations[0].styles.load.scale=[3,1],/increasing/);
  rejected(p=>p.visualizations[0].action='remove',/Unknown field/);
  rejected(p=>p.parameters[0].id='constructor',/Invalid string/);
});
