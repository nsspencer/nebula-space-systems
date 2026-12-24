import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createAutomationSession} from '../public/automation-session.mjs';
import {analyzeTables} from '../public/automation-reports.mjs';
import {compareMissions} from '../public/automation-review.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';

const id='orbitProduct';
const measure={id:'xAgreement',kind:'series',output:'track',column:'x',unit:'km',metric:'maxAbs',atol:.0005};
const definition={version:1,id,name:'Orbit measurements',engine:'transform',spec:{version:1},
  inputs:[{id:'track',dataset:'observed'}],outputs:[{id:'track',kind:'series'}]};
const capture=(id,dataset)=>({mode:'capture',kind:'series',id,dataset});
async function bench(t,initial){
  let dispatches=0;
  const s=createAutomationSession({initial,grants:['read','write','run','export'],
    worker:(input,signal,emit)=>{dispatches++;return analyzeTables(input,emit)}});
  t.after(()=>s.close());
  const call=async(args,tool='of_custom')=>{
    const r=await s.call(tool,args);
    assert.ok(r.ok,JSON.stringify(r.error));
    return r.data;
  };
  const commit=a=>call({...a,commit:true,revision:s.inspectLocal(false).revision});
  const run=async()=>{
    const {id:job}=await call({mode:'run',id});
    const status=await call({job},'of_wait');
    assert.equal(status.state,'complete',JSON.stringify(status.error));
    return (await commit({mode:'retain',job})).preview.runs.at(-1).id;
  };
  const controls=(await call({mode:'controls'})).controls;
  const blue=controls.find(d=>d.id==='orekit-blue');
  const {blue:{pv:rows}}=JSON.parse(await readFile(new URL('../validation/orekit-reference.json',import.meta.url),'utf8'));
  const dataset={version:1,name:'Measurement',columns:blue.table.columns,time:'time',rows};
  return {call,commit,run,s,dataset,blue,count:()=>dispatches};
}
test('independent orbital control detects a 1 m error and rechecks the same output at a changed tolerance',async t=>{
  const {call,commit,run,blue,dataset,count}=await bench(t);
  dataset.rows[8][1]+=.001;
  const rules=[{...measure,reference:{control:blue.id}}];
  await commit({mode:'batch',edits:[capture('observed',dataset),{mode:'define',definition:{...definition,rules}}]});
  const runId=await run(),verify=async()=>(await call({mode:'verify',runId})).assessment;
  const a=await verify(),c=a.checks[0];
  assert.ok((await call({mode:'plan',id})).plan.dependencies.includes('control:orekit-blue'));
  assert.equal(c.origin,'independent-reference');
  assert.equal(c.passed,false);
  assert.ok(Math.abs(c.actual-.001)<1e-11,JSON.stringify(c.details));
  assert.equal(c.details.worst.row,8);
  assert.equal(c.provenance.reference,blue.digest);
  assert.equal(c.details.valid,97);
  await commit({mode:'patch',id,changes:[{op:'set',path:'rules.xAgreement.atol',value:.002}]});
  const b=await verify();
  assert.equal(b.validation,'checks-passed');
  assert.equal(b.archived,'checks-failed');
  assert.equal(a.runDigest,b.runDigest);
  assert.notEqual(a.rulesDigest,b.rulesDigest);
  assert.equal(count(),1);
  const stored=(await call({mode:'inspect',runId})).run.checks[0];
  assert.equal(stored.atol,.0005);
  assert.equal(stored.passed,false);
});
test('user-pinned references remain distinct from independent controls, survive replacement and require review',async t=>{
  const {s,commit,call,run,dataset}=await bench(t);
  const base=s.snapshot();
  const ref=structuredClone(dataset);
  ref.rows[2][1]+=.002;
  const digest=(await commit(capture('ref',ref))).preview.digest;
  const rule={...measure,reference:{digest,citation:'Operator estimate'}};
  await commit(capture('observed',dataset));
  await commit({mode:'define',definition:{...definition,rules:[rule]}});
  const runId=await run();
  await commit(capture('ref',dataset));
  const {changes,apply}=compareMissions(base,base,s.snapshot());
  const reference=changes.find(c=>c.path.startsWith('Validation reference'));
  assert.ok(reference);
  assert.throws(()=>apply(changes.filter(c=>c!==reference).map(c=>c.index)),/reference/i);
  const accepted=apply(changes.map(c=>c.index));
  assert.ok(accepted.science.files[digest]);
  await commit({mode:'remove',id});
  await commit({mode:'reclaim'});
  const {project}=await unpackProject((await packProject(s.snapshot(),{includePrivate:true})).blob);
  const reopened=await bench(t,project);
  const {assessment}=await reopened.call({mode:'verify',runId});
  assert.equal(assessment.current,false);
  assert.equal(assessment.checks[0].origin,'user-reference');
  assert.equal(assessment.checks[0].provenance.reference,digest);
  assert.equal(assessment.checks[0].details.worst.row,2);
  assert.equal(reopened.count(),0);
  assert.ok((await call({mode:'list'})).storage.historyOnlyFiles>0);
});
test('incompatible clocks fail visibly, malformed labels and forged reference status fail preflight',async t=>{
  const {s,commit,call,run,dataset}=await bench(t);
  dataset.rows[1][0]+=1;
  const rule={...measure,reference:{control:'orekit-blue'}};
  await commit(capture('observed',dataset));
  const define=rule=>({mode:'define',definition:{...definition,rules:[rule]}});
  for(const props of [{origin:'independent-reference'},{reference:{control:'unknown'}},{atol:-1},{metric:'guess'},{minCoverage:1.5}]){
    const response=await s.call('of_custom',define({...rule,...props}));
    assert.equal(response.ok,false);
  }
  await commit(define(rule));
  const runId=await run();
  const c=(await call({mode:'verify',runId})).assessment.checks[0];
  assert.equal(c.passed,false);
  assert.equal(c.details.code,'COMPARE_TIME');
});
