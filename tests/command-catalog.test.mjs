import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as library from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {applyActions,createScenario,newEngine,analysisRecipe} from '../analysis.mjs';
import {commandCatalog,validateCommands,operationCatalog,unitCatalog} from '../public/command-catalog.mjs';
import {operations} from '../public/component-catalog.mjs';
import {canBind} from '../public/studio-data.mjs';
import {FORCE_DEFAULTS} from '../public/forces.mjs';
import {conversionFactor} from '../public/unit-catalog.mjs';
import {transferFixture} from './published-fixture.mjs';
import {commands as lageos} from './tracking-lageos-case.mjs';
import {plan,fixture} from './tracking-case.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const catalog=commandCatalog(), {commands,kinds,exampleScenario,examples}=catalog;
const fresh=()=>createScenario(exampleScenario);
const doc=(...commands)=>({version:1,commands});
const json=value=>JSON.parse(JSON.stringify(value));
const apply=(p,document)=>{
  const copy=json(document);
  assert.deepEqual(validateCommands(copy),[]);
  return applyActions(p,copy);
};

test('v1 action and kind schemas track the real command dispatch, with no duplicate or hidden rows',()=>{
  const source=read('public/analysis-api.mjs');
  const dispatched=pattern=>[...new Set([...source.matchAll(pattern)].map(m=>m[1]))].sort();
  assert.deepEqual(commands.map(c=>c.action).sort(),dispatched(/\baction\s*===\s*['"](\w+)['"]/g));
  assert.deepEqual(kinds.map(k=>k.kind).sort(),dispatched(/\bcase\s+['"](\w+)['"]\s*:/g));
  for(const {action,inputSchema} of commands){
    assert.equal(inputSchema.properties.action.const,action);
    if(action==='insert'||action==='replace')assert.deepEqual(inputSchema.oneOf.map(s=>s.properties.kind.const),
      kinds.filter(k=>action==='insert'||k.replaceable).map(k=>k.kind));
  }
  const fields=kinds.find(k=>k.kind==='vehicle').inputSchema.properties.forces.properties;
  assert.deepEqual(Object.keys(FORCE_DEFAULTS).filter(k=>!Object.hasOwn(fields,k)),[]);
  assert.equal(catalog.documentSchema.properties.commands.items.oneOf.length,commands.length);
  assert.deepEqual(json(catalog),catalog);
  const copy=commandCatalog();
  copy.commands[0].inputSchema.properties.action.const='modified';
  assert.deepEqual(commandCatalog(),catalog);
});

test('run each example against a fresh project and verify its declared write semantics',()=>{
  for(const row of commands){
    const {project}=apply(fresh(),doc(...row.setup));
    const before=structuredClone(project);
    const {changed,responses}=apply(project,doc(row.example));
    assert.equal(changed,row.mutates,row.action);
    assert.deepEqual(project,before,row.action);
    assert.equal(responses.length,1,row.action);
    const [result]=responses;
    if(row.action==='recipe')assert.deepEqual(validateCommands(result.document),[]);
    if(row.action==='tracking')assert.deepEqual(result.rows.map(r=>r.status),['accepted','holdout']);
    if(row.action==='fitPriorForces'){
      assert.ok(Math.abs(result.changes.densityScale-1.03074658)<1e-6);
      assert.ok(result.fittedRmsM<result.initialRmsM);
    }
  }
});

test('every insert kind has an executable example and matches its replace contract',()=>{
  for(const {kind,setup,example,replaceable} of kinds){
    const {project,selected}=apply(fresh(),doc(...setup,example));
    assert.equal(selected,example.id,kind);
    const replacement=doc({...example,action:'replace'});
    if(replaceable)assert.equal(apply(project,replacement).selected,example.id,kind);
    else{
      assert.equal(validateCommands(replacement)[0].code,'UNKNOWN_KIND');
      assert.throws(()=>applyActions(project,replacement),/Replacement|modify an existing constellation/);
    }
  }
});

test('each template mode accepts its own fields and rejects accidental edits',()=>{
  const {setup,example}=commands.find(c=>c.action==='template');
  const member={...setup[0],id:'point:secondary'};
  const base={action:'template',templateId:example.templateId};
  const one={...base,ids:[member.id]};
  const steps=[{...one,mode:'assign'},{...base,mode:'update',values:{heightKm:.3}},
    {...one,mode:'override',values:{heightKm:.7}},{...one,mode:'reset',keys:['heightKm']},
    {...one,mode:'detach',ids:[example.id,member.id]},{...base,mode:'remove'}];
  const {project}=apply(fresh(),doc(...setup,member,example,...steps));
  assert.equal(project.targets.find(p=>p.id==='secondary').heightKm,.3);
  assert.equal(validateCommands(doc({...one,mode:'remove'}))[0].code,'UNKNOWN_FIELD');
  assert.equal(validateCommands(doc({...one,mode:'override'}))[0].path,'commands[0].values');
});

test('catalog examples return the published values, report pages and event bounds',()=>{
  const results={};
  for(const {document} of examples){
    const {project,request}=apply(fresh(),document);
    results[request.mode==='run'?request.id:request.mode]=newEngine(library,astronomy).run(project,request);
  }
  const {epoch}=exampleScenario;
  assert.ok(Math.abs(results.at.value-85.19339454)<1e-6);
  assert.equal(results.at.unit,'°');
  assert.deepEqual(results.angles.times,[0,1,2,3,4].map(i=>epoch+10000*i));
  const series=id=>results.pointing.series.find(s=>s.id===id).values;
  assert.deepEqual(series('camera-rule'),[1,1,1,1,1,0,0,0,0,0]);
  assert.ok(series('camera-command-error')[5]>60);
  assert.ok(series('camera-mount-rate')[9]>2.9);
  assert.equal(results.explain.rows[0].value,30);
  assert.equal(results.explain.rows[0].unit,'W');
  assert.deepEqual(results.intervals.yes,[{start:epoch+30000,end:epoch+60000}]);
  assert.deepEqual(results.intervals.known,[{start:epoch,end:epoch+60000}]);
});

test('existing commands, a transferable recipe and complete tracking products still pass',()=>{
  const {p,delay}=transferFixture();
  const tracking={action:'tracking',id:plan().commands[0].id,cutoff:fixture.cutoff,product:fixture.product};
  const fence=String.fromCharCode(96).repeat(3);
  const docs=read('ANALYSIS-API.md').split(fence+'json').slice(1).map(s=>JSON.parse(s.split(fence)[0]));
  assert.ok(docs.length>=3);
  docs.push(JSON.parse(read('examples/tidewatch-commands.json')),analysisRecipe(p,delay).document,
    doc(...lageos),doc(...plan().commands,tracking));
  for(const document of docs)assert.deepEqual(validateCommands(document),[]);
});

test('invalid inputs have actionable field-level diagnostics before worker dispatch',()=>{
  const provider=kinds.find(k=>k.kind==='provider').example;
  const edit=commands.find(c=>c.action==='replayEdit').example;
  const withPower=patch=>doc({...provider,spec:{...provider.spec,...patch}});
  for(const [document,path,code] of [
    [null,'$','INVALID_TYPE'],[{version:0,commands:[]},'version','INVALID_VALUE'],
    [doc({action:'unknown'}),'commands[0].action','UNKNOWN_ACTION'],
    [doc({...provider,kind:'missing'}),'commands[0].kind','UNKNOWN_KIND'],
    [doc({action:'inspect'}),'commands[0].id','REQUIRED'],
    [doc({action:'list',owner:'site'}),'commands[0].owner','UNKNOWN_FIELD'],
    [doc({action:'set',id:'test',values:{x:NaN}}),'commands[0].values.x','NON_JSON'],
    [doc({action:'insert',kind:'vehicle',id:'wrong',spec:{}}),'commands[0].id','INVALID_VALUE'],
    [doc({action:'set',id:'test',values:JSON.parse('{"__proto__":1}')}),'commands[0].values.__proto__','RESERVED_KEY'],
    [doc({...edit,changes:[...edit.changes,...edit.changes]}),'commands[0].changes[1]','DUPLICATE_CHANGE'],
    [withPower({id:'nested'}),'commands[0].spec.id','MISPLACED_ID'],
    [withPower({unit:'unsupported'}),'commands[0].spec.unit','UNKNOWN_UNIT'],
    [withPower({frame:'fictional'}),'commands[0].spec.frame','UNKNOWN_FRAME'],
    [withPower({until:0}),'commands[0].spec.until','INVALID_SPAN'],
    [withPower({samples:[[0,null]]}),'commands[0].spec.samples','NO_OVERLAP'],
    [withPower({samples:[[0,1],[0,2]]}),'commands[0].spec.samples[1][0]','INVALID_ORDER'],
    [withPower({samples:[[0,'bad']]}),'commands[0].spec.samples[0][1]','INVALID_TYPE'],
    [{...doc(),request:{id:'angles',block:{offset:-1,count:0}}},'request.block.offset','INVALID_VALUE']
  ]){
    const issues=validateCommands(document);
    assert.ok(issues.some(e=>e.path===path&&e.code===code),path+' '+JSON.stringify(issues));
    assert.ok(issues.every(e=>e.message&&e.hint));
  }
  const dangling=doc({action:'inspect',id:'point:lost'});
  assert.deepEqual(validateCommands(dangling),[]);
  assert.throws(()=>applyActions(fresh(),dangling),/Unknown|missing/i);
});

test('operation and unit discovery agree with the GUI bind rules and numerical conversion service',()=>{
  const rows=operationCatalog(operations,canBind),units=unitCatalog();
  assert.deepEqual(rows.map(r=>r.op),Object.keys(operations).filter(k=>!operations[k].internal));
  assert.deepEqual(json(rows),rows);
  for(const {op,type,params,slots,inputSchema} of rows){
    const {refs,params:parameters}=inputSchema.properties;
    assert.deepEqual(refs.required,slots.filter(s=>!s.optional).map(s=>s.key));
    for(const field of params){
      assert.deepEqual(parameters.properties[field.key].default,field.default);
      assert.equal(Object.hasOwn(refs.properties,'parameter-'+field.key),!!canBind({op,type},field));
    }
  }
  assert.equal(new Set(units.map(r=>r.unit)).size,units.length);
  assert.deepEqual(json(units),units);
  for(const {unit,baseUnit,scale,example} of units){
    assert.equal(example.convertedValue,scale);
    assert.equal(conversionFactor(unit,baseUnit),scale);
  }
  assert.equal(units.find(r=>r.unit==='km').scale,1000);
  assert.equal(units.find(r=>r.unit==='rad(Si)').scale,.01);
});
