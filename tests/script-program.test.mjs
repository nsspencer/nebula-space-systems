import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createScenario,applyActions} from '../analysis.mjs';
import {expandScript,scriptRecording,recordedEdit,recordedDigest,applyRecorded} from '../public/script-program.mjs';

const start=Date.UTC(2024,3,14),end=start+3600000;
const fresh=()=>createScenario({name:'Science day',start,end});
const doc=(...commands)=>({version:1,commands});
const insert=(kind,id,spec)=>({action:'insert',kind,id,spec});
const param=k=>({$param:k});
const call=(name,args)=>({call:name,with:args});
const point={label:'Survey station',latitude:24,longitude:-100,heightKm:.4};
const station='point:site';
const site=insert('point',station,point);
const satellite='sat:3000000701';
const orbit=insert('vehicle',satellite,{name:'Survey',kind:'ideal',epoch:start,perigeeKm:550,inclination:52,raan:110,anomaly:0});
const access=insert('access','contact',{name:'Downlink',from:station,to:satellite,seconds:8,mask:10});
const report=insert('report','passes',{name:'Survey windows',channels:['contact'],stepSeconds:60});
const batch={
  version:1,
  args:{first:point,second:{...point,label:'Survey 2'},target:station,epoch:start},
  functions:{
    insertSite:{params:['key','location'],commands:[insert('point',param('key'),param('location'))]},
    register:{params:['key','location'],commands:[call('insertSite',{key:param('key'),location:param('location')}),{action:'describe',id:param('key')}]}
  },
  commands:[call('register',{key:param('target'),location:param('first')}),call('register',{key:'point:second',location:param('second')})],
  request:{mode:'at',time:param('epoch'),id:param('target')}
};

test('typed functions nest, preserve data types and produce executable v1 commands',()=>{
  const baseline=structuredClone(batch);
  const expanded=expandScript(batch);
  assert.deepEqual(expanded,JSON.parse(JSON.stringify(expanded)));
  assert.deepEqual(expanded.commands[0],site);
  assert.equal(expanded.request.time,start);
  assert.equal(expanded.commands.length,4);
  const result=applyActions(fresh(),expanded);
  assert.equal(result.project.targets.length,2);
  assert.equal(result.responses[3].name,'Survey 2');
  assert.equal(result.changed,true);
  expanded.commands[0].spec.label='Local only';
  assert.deepEqual(batch,baseline);
  const raw=doc(site);
  assert.equal(expandScript(raw),raw);
});

test('missing arguments, typos, recursion, unsafe keys and expansion amplification fail before dispatch',()=>{
  const fail=(op,pattern)=>{
    const candidate=structuredClone(batch);op(candidate);
    assert.throws(()=>expandScript(candidate),pattern);
  };
  fail(b=>b.commands[0].call='unknown',/unknown function/);
  fail(b=>delete b.commands[0].with.key,/must pass key/);
  fail(b=>b.commands[0].with.extra=true,/Unknown Argument/);
  fail(b=>delete b.args.target,/needs a value for target/);
  fail(b=>b.functions.insertSite.commands=[call('register',{key:1,location:2})],/Recursive/);
  fail(b=>b.commands[0].with.key.extra=true,/Parameter reference/);
  fail(b=>b.args.foo=JSON.parse('{"__proto__":{"poisoned":true}}'),/Invalid scenario property/);
  assert.equal({}.poisoned,undefined);
  assert.throws(()=>expandScript(batch,{maxBytes:100}),/memory estimate/);
  assert.equal(expandScript(batch,{maxBytes:1_000_000}).commands.length,4);
});

test('GUI transactions replay in sequence, retain results and preserve independent scenario state',()=>{
  const p=fresh(),recorder=scriptRecording();
  recorder.start(p);
  const q=applyActions(p,doc(orbit,site,access,report)).project;
  recorder.observe(q);
  const r=applyActions(q,doc({action:'set',id:station,values:{longitude:5}},{action:'constraints',id:station,values:{mask:15}})).project;
  recorder.observe(r);
  recorder.observe({...r,time:end,workspace:{...r.workspace,desk:{styles:[]}}});
  assert.equal(recorder.count,2);
  recorder.stop();
  const data=recorder.document();
  assert.deepEqual(data,doc(recordedEdit(p,q),recordedEdit(q,r)));
  assert.doesNotMatch(JSON.stringify(data),/"camera"|"desk"|"updatedAt"/);
  const base={...fresh(),time:start+10,workspace:{timeScale:'GPS'}};
  const replay=applyActions(base,JSON.parse(JSON.stringify(data)));
  assert.equal(replay.project.id,base.id);
  assert.equal(replay.project.time,base.time);
  assert.equal(replay.project.workspace.timeScale,'GPS');
  assert.deepEqual(replay.project.records,r.records);
  assert.deepEqual(replay.project.targets,r.targets);
  assert.deepEqual(replay.project.workspace.constraints,r.workspace.constraints);
  assert.deepEqual(replay.project.lab,r.lab);
  assert.deepEqual(replay.responses.map(k=>k.action),['replayEdit','replayEdit']);
  const reversed=applyActions(replay.project,doc(recordedEdit(r,p))).project;
  assert.equal(reversed.records.length,0);
  assert.equal(reversed.targetIndex,-1);
  assert.deepEqual(reversed.lab.nodes,[]);
  assert.equal(recordedEdit(p,reversed),null);
  recorder.observe({...p,id:'new-id'});
  assert.equal(recorder.count,0);
});

test('guarded replay rejects conflicts, missing objects and invalid atomic operations without partial writes',()=>{
  const p=fresh();
  const q=applyActions(p,doc(orbit,site,access)).project;
  const target={...q,name:'New name',targets:q.targets.map(s=>({...s,latitude:35}))};
  const edit=recordedEdit(q,target);
  assert.equal(recordedDigest({x:2,b:1}),createHash('sha256').update('{"b":1,"x":2}').digest('hex'));
  const clone=structuredClone(q);
  assert.throws(()=>applyActions(p,doc(edit)),/Conflict on targets/);
  assert.throws(()=>applyActions(target,doc(edit)),/Conflict on scenario/);
  const wrong=structuredClone(edit);
  wrong.changes.find(c=>c.scope==='targets').after.latitude=1000;
  assert.throws(()=>applyRecorded(q,wrong));
  assert.deepEqual(clone,q);
  const orphan=structuredClone(edit);
  orphan.changes.find(c=>c.scope==='targets').after=null;
  assert.throws(()=>applyRecorded(q,orphan));
  assert.deepEqual(clone,q);
  assert.equal(applyRecorded(q,edit).project.targets[0].latitude,35);
});

test('replayEdit changes only the explicit allowlist of scene data',()=>{
  const p=fresh();
  const add={scope:'targets',id:'demo-station',before:null,after:{id:'demo-station',label:'Demo station',latitude:12,longitude:23,heightKm:0}};
  const replay=(...changes)=>applyActions(p,doc({action:'replayEdit',changes}));
  assert.equal(replay(add).project.targets[0].latitude,12);
  assert.throws(()=>replay(add,add),/Duplicate change/);
  for(const [scope,id] of [['workspace','desk'],['scenario','id'],['study','views'],['study','__proto__'],['records','constructor'],['../','id']])
    assert.throws(()=>replay({...add,scope,id}),/Invalid edit|Unknown .*setting/);
  assert.throws(()=>replay({...add,id:'different'}),/Keep the recorded/);
  assert.throws(()=>replay({...add,before:'123'}),/SHA-256/);
  assert.throws(()=>replay({...add,after:JSON.parse('{"prototype":3}')}),/Invalid scenario/);
});
