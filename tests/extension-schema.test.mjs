import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import * as sat from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {applyActions,createScenario,compileExtension,readExtension,newEngine,buildGraph,commandFor,
  exportScenario,importScenario} from '../analysis.mjs';
import {inspectScenario} from '../public/scenario-inspect.mjs';

const raw=readFileSync(new URL('../examples/cryocooler.extension.json',import.meta.url),'utf8');
const {from:start,until:end}=JSON.parse(raw);
const fresh=()=>createScenario({start:start-60000,end:end+60000});
const run=(p,id,t)=>newEngine(sat,astronomy).run(p,{id,mode:'at',time:t}).value;
const bind=doc=>applyActions(fresh(),doc).project;

test('a domain extension registers in dependency order and survives file and script replay',()=>{
  const r=compileExtension(raw,{scenarioStart:start-60000,previewTime:start+600000});
  assert.deepEqual(r,compileExtension(raw,{scenarioStart:start-60000,previewTime:start+600000}));
  assert.deepEqual(r.preview.map(v=>v.value),[120,600,true]);
  assert.match(r.sha256,/^[a-f0-9]{64}$/);
  const p=bind(r.document);
  assert.equal(run(p,'cold-demand',start-1),null);assert.equal(run(p,'cold-demand',end+1),null);
  assert.equal(run(p,'cold-demand',end),false);
  assert.equal(run(p,'cold-power',start+600000),600);
  const q=importScenario(exportScenario(p,{includePrivate:true}));
  const intervals=newEngine(sat,astronomy).run(q,{id:'cold-demand',mode:'intervals',stepSeconds:5});
  assert.deepEqual(intervals.known,[{start,end}]);assert.equal(intervals.yes.length,1);
  assert.ok(Math.abs(intervals.yes[0].start-start-300000)<=1);
  assert.ok(Math.abs(intervals.yes[0].end-start-900000)<=1);
  const g=buildGraph(q);
  const commands=r.preview.flatMap(({id})=>commandFor(g.items.get(id)).commands);
  assert.deepEqual(commands,r.document.commands);
  assert.equal(run(bind({version:1,commands}),'cold-demand',start+600000),true);
});
test('binding a scenario scalar uses checked units, frame and target validity',()=>{
  const whole=compileExtension(raw);
  const packageData=JSON.parse(raw);packageData.providers.pop();
  packageData.inputs={'cold-heat':{type:'scalar',unit:'W'}};
  const prepared=compileExtension(packageData,{bindings:{'cold-heat':'existing'}});
  assert.equal(prepared.preview[0].value,null);
  const source={...whole.document.commands[0],id:'existing'};
  const p=bind({version:1,commands:[source,...prepared.document.commands]});
  assert.equal(run(p,'cold-power',start+600000),600);
  assert.throws(()=>bind({version:1,commands:[{...source,spec:{...source.spec,unit:'m'}},...prepared.document.commands]}),/differ/);
  const use=JSON.parse(raw);
  use.providers[0].frame='GCRF';use.providers[1].frame='ITRF';
  assert.throws(()=>compileExtension(use),/frames differ/);
});
test('unsupported providers are inspectable without running code, dropped validity never becomes a false event',()=>{
  const d=JSON.parse(raw);d.providers[2].gapSeconds=30;
  const q=compileExtension(d,{previewTime:start+300000});
  assert.deepEqual(q.preview.map(r=>r.value),[null,null,null]);
  const p=bind(q.document);assert.equal(run(p,'cold-demand',start+300000),null);
  const saved=JSON.parse(exportScenario(p,{includePrivate:true}));saved.project.lab.nodes[0].external.version=44;
  assert.match(inspectScenario(saved).warnings.join(' '),/unavailable/);
  assert.throws(()=>importScenario(JSON.stringify(saved)),/Unsupported provider/);
});
test('invalid units, missing sources, conflicting validity and arbitrary code are blocked before registration',()=>{
  const change=(i,values)=>{const d=JSON.parse(raw);Object.assign(d.providers[i],values);return d};
  assert.throws(()=>readExtension({...JSON.parse(raw),url:'https://example.invalid'}),/Unsupported package/);
  assert.throws(()=>compileExtension(change(1,{unit:'Hz'})),/incompatible/);
  assert.throws(()=>compileExtension(change(0,{unit:'kg'})),/differ/);
  assert.throws(()=>compileExtension(change(1,{refs:{q:'unknown'}})),/Unknown/);
  assert.throws(()=>compileExtension(change(1,{formula:'fetch("no")'})));
  assert.throws(()=>compileExtension(change(1,{from:end+1})),/validity/);
  assert.throws(()=>compileExtension(change(1,{refs:{q:'cold-power'}})),/Circular/);
  assert.throws(()=>compileExtension(change(1,{revision:'override'})),/revision/);
});
test('generated commands reproduce ordinary GUI point, vehicle, formula, threshold and report edits',()=>{
  const doc={version:1,commands:[
    {action:'insert',id:'point:green',kind:'point',spec:{label:'Green',latitude:36,longitude:-12,heightKm:.1}},
    {action:'insert',id:'sat:3000000765',kind:'vehicle',spec:{kind:'ideal',name:'Test relay',epoch:start,perigeeKm:926,inclination:55,raan:21}},
    {action:'insert',id:'efficiency',kind:'component',spec:{op:'constant',params:{value:.8,unit:'1'}}},
    {action:'insert',id:'use',kind:'component',spec:{op:'calculate',refs:{e:'efficiency'},params:{formula:'e*0.9',unit:'1',unitPolicy:'checked'}}},
    {action:'insert',id:'low',kind:'component',spec:{op:'threshold',refs:{value:'use'},params:{relation:'lte',threshold:.85}}},
    {action:'insert',id:'table',kind:'report',spec:{name:'Budget',channels:['use','low'],stepSeconds:30}}
  ]};
  const source=bind(doc),g=buildGraph(source);
  const commands=doc.commands.flatMap(({id})=>commandFor(g.items.get(id)).commands);
  const again=bind({version:1,commands});
  assert.deepEqual(again.targets,source.targets);
  assert.deepEqual(again.records,source.records);
  assert.equal(run(again,'low',start),true);
  assert.deepEqual(again.lab.reports,source.lab.reports);
});
