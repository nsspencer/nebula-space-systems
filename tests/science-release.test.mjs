import assert from 'node:assert/strict';
import test from 'node:test';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';
import {fitData} from '../public/science-contract.mjs';
import {calculationKey} from '../public/science-model.mjs';
import {scienceDigest} from '../public/science-digest.mjs';

const id='measurements',raw={version:1,id,name:'Measurements',engine:'transform',
  spec:{version:1,filters:[{column:'seconds',op:'ge',value:{$parameter:'minimum'}}],aggregates:[{id:'accepted',op:'count'}]},
  parameters:[{id:'minimum',value:0,unit:'s',min:0,max:4}],inputs:[{id:'x',dataset:'raw'}],
  outputs:[{id:'counts',kind:'scalar',columns:[{id:'accepted',unit:'1'}]}],
  library:{id:'telemetry',version:'1.0.0',documentation:'Count observations after an inclusive time threshold.',
    modules:[],examples:[{id:'window',name:'Late',parameters:{minimum:2}}],
    tests:[{id:'after',name:'Inclusive',parameters:{minimum:2},checks:[{output:'counts',column:'accepted',expected:3}]},
      {id:'every',name:'Baseline',parameters:{},checks:[{output:'counts',column:'accepted',expected:5}]}],
    references:[{title:'Control',citation:'Hand count at 2, 3, 4 s'}],
    templates:[{id:'color',name:'Amber',output:'counts',settings:{color:'#ffaa33'}}]}};
function setup(t,initial){
  let count=0;
  const s=createAutomationSession({initial,grants:['read','run','write','export'],
    worker:(input,signal,receive)=>{count++;return analyzeTables(input,receive)}});
  t.after(()=>s.close());
  const call=async(args,name='of_custom')=>{
    const reply=await s.call(name,args);
    assert.ok(reply.ok,JSON.stringify(reply.error));return reply.data;
  };
  const commit=args=>call({...args,revision:s.inspectLocal(false).revision,commit:true});
  const run=async extra=>{
    const {id:job}=await call({mode:'run',id,...extra});
    const status=await call({job},'of_wait');
    assert.equal(status.state,'complete',JSON.stringify(status.error));
    const runId=(await commit({mode:'retain',job})).preview.runs[0].id;
    return call({mode:'inspect',runId});
  };
  return {s,call,commit,run,count:()=>count};
}
test('portable package lock, examples, current vs saved test history and no execution on open',async t=>{
  const {s,call,commit,run,count}=setup(t);
  const {package:pkg}=await call({mode:'package',definition:raw});
  assert.ok(pkg.compatible);
  assert.equal(pkg.digest,scienceDigest(pkg.definition));
  assert.deepEqual(pkg.history,[]);
  assert.equal((await call({mode:'list'})).definitions.length,0);
  await commit({mode:'batch',edits:[{mode:'capture',id:'raw',dataset:fitData()},{mode:'define',definition:pkg.definition}]});
  const {plan}=await call({mode:'plan',id,testId:'after'});
  assert.equal(plan.valid,true);
  const a=await run({testId:'after'}),b=await run({exampleId:'window'}),c=await run({});
  assert.deepEqual(a.run.checks,b.run.checks);
  assert.deepEqual(a.run.checks.map(x=>[x.testId,x.actual,x.passed]),[['after',3,true]]);
  assert.deepEqual(c.run.checks.map(x=>[x.testId,x.actual,x.passed]),[['every',5,true]]);
  await commit({mode:'patch',id,changes:[{op:'set',path:'library.documentation',value:'Updated docs.'},
    {op:'set',path:'library.tests.every.checks.0.expected',value:6}]});
  const result=await call({mode:'inspect',runId:c.run.id});
  assert.equal(result.assessment.validation,'checks-failed');
  assert.equal(result.assessment.archived,'checks-passed');
  assert.equal(result.assessment.rechecked,true);
  assert.equal(count(),3);
  const {package:updated}=await call({mode:'package',id});
  assert.equal(updated.history.length,3);
  assert.ok(updated.history.every(r=>!r.current&&r.validation==='checks-passed'));
  assert.equal(calculationKey(updated.definition),calculationKey(pkg.definition));
  const {project}=await unpackProject((await packProject(s.snapshot(),{includePrivate:true})).blob);
  const reopened=setup(t,project);
  assert.deepEqual((await reopened.call({mode:'package',id})).package,updated);
  assert.equal((await reopened.call({mode:'package',runId:c.run.id})).package.digest,pkg.digest);
  assert.equal(reopened.count(),0);
  assert.equal((await reopened.run({testId:'every'})).run.checks[0].passed,false);
});
test('runtime mismatch, malformed styles, ambiguous overrides and non-browser code fail closed',async t=>{
  const {s,call,commit,count}=setup(t);
  const {package:{definition}}=await call({mode:'package',definition:raw});
  await commit({mode:'capture',id:'raw',dataset:fitData()});
  await commit({mode:'define',definition});
  const mismatch=structuredClone(definition);
  mismatch.library.lock.digest='0'.repeat(64);
  assert.equal((await call({mode:'package',definition:mismatch})).package.compatible,false);
  const invalid=structuredClone(definition);
  invalid.library.templates[0].settings.color='red-ish';
  for(const args of [{mode:'define',definition:mismatch},{mode:'define',definition:invalid},
    {mode:'run',id,testId:'after',parameters:{minimum:1}},{mode:'run',id,testId:'after',exampleId:'window'},
    {mode:'package',definition:{...raw,engine:'external'}}]){
    const reply=await s.call('of_custom',args);
    assert.equal(reply.ok,false,JSON.stringify(args));
  }
  assert.equal(count(),0);
});
test('changed modules invalidate numerics while changing a chart template preserves the calculation key',async t=>{
  const {call,count}=setup(t);
  const python={...raw,engine:'python',packages:['numpy'],source:'raise RuntimeError("must never execute on open")',
    library:{...raw.library,modules:[{id:'offset',source:'bias = 2'},{id:'scale',source:'from nebula_package.offset import bias'}]}};
  delete python.spec;
  const {package:{definition}}=await call({mode:'package',definition:python});
  assert.ok(definition.library.lock.packages.numpy);
  const key=calculationKey(definition);
  definition.library.templates[0].settings.color='#997722';
  assert.equal(calculationKey(definition),key);
  definition.library.modules[0].source='bias = 3';
  assert.notEqual(calculationKey(definition),key);
  delete python.packages;
  const bare=(await call({mode:'package',definition:python})).package;
  assert.ok(bare.compatible);
  assert.deepEqual(bare.definition.library.lock.packages,{});
  assert.equal(count(),0);
});
