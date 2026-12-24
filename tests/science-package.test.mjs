import assert from 'node:assert/strict';
import test from 'node:test';
import {validateLibrary,matchingTests,effectiveChecks} from '../public/science-package.mjs';
import {definitionOf,valuesFor,calculationKey} from '../public/science-model.mjs';
import {checksFor,assessment} from '../public/science-validation.mjs';
import {freezeDataset} from '../public/science-data.mjs';

const digest='af'.repeat(32);
const check=expected=>({output:'power',column:'w',expected,atol:1e-8});
function example(){
  return {version:1,id:'payload',name:'Power budget',engine:'python',packages:['pandas'],
    source:'from nebula_package import bus\ndef analyze(inputs,parameters): return {"power": bus.watts(parameters)}',
    parameters:[
      {id:'count',type:'integer',value:2,min:0,max:10},
      {id:'phase',type:'string',value:'normal',options:['normal','peak']},
      {id:'on',type:'boolean',value:true}
    ],
    outputs:[{id:'power',kind:'scalar',columns:[{id:'w',unit:'W'}]}],
    checks:[{...check(0),atol:100}],
    library:{
      id:'budget-platform',version:'1.0.0',documentation:'Compute the power needed for each active payload.',
      modules:[
        {id:'bus',source:'from . import scale\ndef watts(p): return scale.multiple(p["phase"]) * p["count"] if p["on"] else 0'},
        {id:'scale',source:'def multiple(phase): return 10 if phase == "peak" else 5'}
      ],
      lock:{id:'pyodide-314.0.8',digest,python:'3.14.2',
        packages:{pandas:'3.0.2',numpy:'2.4.6','python-dateutil':'2.9.0.post0',pytz:'2026.1.post1',six:'1.17.0'}},
      examples:[{id:'nominal',name:'Two payloads',parameters:{}},{id:'idle',name:'Idle',parameters:{on:false}}],
      tests:[
        {id:'nominal',name:'Default power',parameters:{},checks:[check(10)]},
        {id:'same',name:'Two active',parameters:{count:2},checks:[{...check(10),row:0,rtol:1e-6}]},
        {id:'peak',name:'Peak load',parameters:{phase:'peak'},checks:[check(20)]},
        {id:'idle',name:'Disabled',parameters:{on:false,count:0},checks:[check(0)]}
      ],
      references:[{title:'Test vectors',citation:'Example engineering note, table 1',sha256:digest}],
      templates:[{id:'overview',name:'Power',output:'power',settings:{}}]
    }};
}
const invalid=edit=>{
  const d=example();edit(d.library,d);
  assert.throws(()=>definitionOf(d),{code:'INVALID_PACKAGE'},String(edit));
};

test('a package is inert data with explicit source, examples, typed controls, locks, tests, references and templates',()=>{
  const raw=example();
  // Neither reading a definition nor discovering its tests may import Python.
  raw.library.modules[0].source='raise RuntimeError("invoked on open")';
  const d=definitionOf(raw);
  assert.deepEqual(d.library,raw.library);
  assert.notEqual(d.library.modules,raw.library.modules);
  raw.library.modules[0].source='changed';
  assert.match(d.library.modules[0].source,/invoked on open/);
  const overrides=[],checks=[];
  validateLibrary(d,{
    valuesFor:(definition,parameters)=>{assert.equal(definition,d);overrides.push(parameters)},
    validateChecks:(definition,items)=>{assert.equal(definition,d);checks.push(items)}
  });
  assert.deepEqual(overrides,[...d.library.examples,...d.library.tests].map(e=>e.parameters));
  assert.deepEqual(checks,d.library.tests.map(t=>t.checks));
  delete raw.library;
  const legacy=definitionOf(raw);
  validateLibrary(legacy);
  assert.deepEqual(effectiveChecks(legacy),legacy.checks);
  assert.deepEqual(matchingTests(legacy),[]);
});

test('SemVer releases, prereleases and build metadata preserve exact spelling and reject malformed versions',()=>{
  for(const version of ['0.0.0','1.2.3-rc.2+build.001','12.91.4-alpha-3.0','10.0.0+123','1.0.0-01a']){
    const d=example();d.library.version=version;
    assert.equal(definitionOf(d).library.version,version);
  }
  for(const version of [0,'','1','1.0','v1.2.3','1.02.3','1.0.0-001','1.0.0-alpha.','1.0.0+','1.0.0+b+c',
    '1.0.0.0','1.0.0-?',' 1.2.3','1.0.0-β'])invalid(p=>p.version=version);
});

test('closed library schema and environment pins reject missing, duplicate, mutable and unknown details',()=>{
  for(const key of Object.keys(example().library))invalid(p=>delete p[key]);
  for(const list of ['modules','examples','tests','templates']){
    invalid(p=>p[list].push(structuredClone(p[list][0])));
    invalid(p=>p[list][0].extra='side channel');
  }
  for(const change of [
    p=>p.id='../../x',p=>p.id='constructor',p=>p.documentation=' ',p=>p.approved=true,
    p=>p.lock.id='https://example.invalid',p=>p.lock.digest='123',p=>p.lock.downloadBytes=12,
    p=>p.lock.packages=null,p=>p.lock.packages.pandas='>=2',p=>p.lock.packages['../x']='1',
    p=>p.lock.python='latest',p=>p.references=null,p=>p.references[0].citation=' ',
    p=>p.references[0].sha256='bad',p=>p.references[0].approval=true,
    p=>p.templates[0].settings=[],p=>p.templates[0].output='unknown',p=>p.templates[0].name='',
    p=>p.examples[0].parameters.count=-1,p=>p.examples[0].parameters.count=1.1,
    p=>p.examples[0].parameters.phase='standby',p=>p.tests[0].parameters.on=1,
    p=>p.tests[0].parameters.unknown=1,p=>p.tests[0].checks=[],
    p=>p.tests[0].checks[0].column='unknown',p=>p.tests[0].checks[0].output='unknown',
    p=>p.tests[0].checks[0].row=-1,p=>p.tests[0].checks[0].rtol=-1,p=>p.tests[0].checks[0].testId='forged'
  ])invalid(change);
});

test('only safe Python module identifiers are allowed and transform packages must have no modules',()=>{
  for(const value of ['bad-name','__hidden','../x','class','True','1start','async','constructor','my.file','π'])
    invalid(p=>p.modules[0].id=value);
  for(const value of ['','  ',null,'a\0b','\ud800'])invalid(p=>p.modules[0].source=value);
  const keyword=example();keyword.library.modules[0].id='from';
  assert.throws(()=>definitionOf(keyword),{code:'INVALID_PACKAGE',path:'library.modules[0].id'});
  invalid((p,d)=>{d.engine='external';p.modules=[]});
  const d=example();d.engine='transform';d.spec={version:1};d.inputs=[{id:'data',dataset:'observations'}];
  delete d.source;delete d.packages;
  d.library.lock={id:'report-transform-v1',digest};
  assert.throws(()=>definitionOf(d),{code:'INVALID_PACKAGE'});
  d.library.modules=[];
  assert.deepEqual(definitionOf(d).library,d.library);
  for(const key of ['examples','tests','templates','references'])d.library[key]=[];
  assert.deepEqual(definitionOf(d).library,d.library);
});

test('test overrides select exactly the declared values, retain false and zero, and inherit defaults for every other field',()=>{
  const d=definitionOf(example());
  const ids=overrides=>matchingTests(d,overrides).map(t=>t.id);
  assert.deepEqual(ids({}),['nominal','same']);
  assert.deepEqual(ids(valuesFor(d)),['nominal','same']);
  assert.deepEqual(ids({phase:'peak'}),['peak']);
  assert.deepEqual(ids({phase:'peak',count:3}),[]);
  assert.deepEqual(ids({on:false}),[]);
  assert.deepEqual(ids({on:false,count:0}),['idle']);
  assert.deepEqual(ids({on:0,count:0}),[]);
  assert.deepEqual(ids({on:false,count:0,phase:'peak'}),[]);
  const checks=effectiveChecks(d,{phase:'peak'});
  assert.deepEqual(checks,[d.checks[0],{...check(20),testId:'peak'}]);
  checks[0].expected=-1;checks[1].expected=-1;
  assert.equal(d.checks[0].expected,0);
  assert.equal(d.library.tests[2].checks[0].expected,20);
});

test('test edits recheck retained bytes, preserving historical results and numerical reuse until code or lock changes',async()=>{
  const first=definitionOf(example()),parameters=valuesFor(first,{phase:'peak'});
  const file=await freezeDataset({kind:'scalar',columns:first.outputs[0].columns,rows:[[20]]});
  const outputs=[{id:'power',digest:file.sha256}],files={[file.sha256]:file};
  const checks=await checksFor(first,outputs,files,undefined,parameters);
  assert.deepEqual(checks.map(c=>[c.testId,c.passed]),[[undefined,true],['peak',true]]);
  const saved={definition:first,parameters,outputs,checks};
  const d=structuredClone(first);
  d.library.tests[2].checks[0].expected=30;
  d.library.documentation='Revised evidence';
  d.library.templates[0].name='Power in watts';
  assert.equal(calculationKey(d),calculationKey(first));
  const result=await assessment(d,saved,files,new Map());
  assert.equal(result.rechecked,true);
  assert.equal(result.archived,'checks-passed');
  assert.equal(result.validation,'checks-failed');
  assert.deepEqual([result.checks[1].actual,result.checks[1].testId],[20,'peak']);
  assert.equal(saved.checks[1].passed,true);
  for(const change of [p=>p.modules[0].source+='\n# edit',p=>p.lock.digest='b'.repeat(64),p=>p.version='1.1.0']){
    const edited=structuredClone(first);change(edited.library);
    assert.notEqual(calculationKey(edited),calculationKey(first));
  }
});
