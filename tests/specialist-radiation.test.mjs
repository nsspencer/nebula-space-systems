import test from 'node:test';
import assert from 'node:assert/strict';
import {applyActions,buildGraph,createScenario,exportScenario,importScenario} from '../analysis.mjs';
import {studyConfigCatalog} from '../public/specialist-config.mjs';
import {refreshQuantity,specialistPlan} from '../public/specialist-state.mjs';
import {bindSpecialist,refreshSpecialists,specialistStatus} from '../public/specialist-bindings.mjs';
import {radiationBatches} from '../public/specialist-radiation.mjs';
import {studyFields} from '../public/study-outputs.mjs';

const {scenario,setup,example,request}=studyConfigCatalog().find(r=>r.domain==='radiation');
const [primary,a,b]=['3000000701','3000000702','3000000703'];
const edit=(p,...commands)=>applyActions(p,{version:1,commands}).project;
const change=spec=>({...example,mode:'update',spec});
const vehicle=id=>({...setup[0],id:'sat:'+id,spec:{...setup[0].spec,name:'Duplicate label'}});
const node=p=>p.lab.nodes.find(n=>n.id==='dose');
const status=p=>specialistStatus(p)[0];
const quantity='dose-'+a+'-max/total';
const renamed=(p,key)=>{
  const n=node(p);
  n.origin.quantity=n.specialist.quantity=key;
  return p;
};
async function bound(){
  const p=edit(createScenario(scenario),...setup,vehicle(a),vehicle(b),{...example,spec:{model:'both',compare:[a,b]}});
  const plan=specialistPlan(p,buildGraph(p),request);
  // Results can arrive in any order. The two comparisons have identical labels.
  const runs=[b,a,primary].flatMap((id,i)=>['max','min'].map((model,j)=>({
    id,model,name:'Duplicate label',source:'Synthetic dose',focus:{total:i*10+j},history:[]
  })));
  const fields=studyFields(plan.run,radiationBatches({runs},plan));
  const {project}=await bindSpecialist(p,{request,id:'dose',quantity},{result:{run:plan.run,fields}});
  assert.equal(node(project).params.value,10);
  return project;
}

test('current keys survive reordering and a narrower model but refuse a missing spacecraft or phase',async()=>{
  const p=await bound();
  assert.equal(status(p).state,'current');
  for(const spec of [{compare:[b,a]},{model:'max'},{compare:[b,a],model:'max'}]){
    const q=edit(p,change(spec));
    assert.equal(status(q).state,'stale');
    assert.equal(refreshQuantity(buildGraph(q).items.get('dose')),quantity);
  }
  for(const spec of [{compare:[b]},{model:'min'},{model:'worst'}]){
    const q=edit(p,change(spec));
    assert.equal(status(q).state,'unavailable');
    await assert.rejects(refreshSpecialists(q),/3000000702-max is unavailable/);
    assert.equal(node(q).params.value,10);
  }
  await assert.rejects(bindSpecialist(p,{request,id:'unsafe',quantity:'dose-3/total'}),/positional radiation/);
});

test('legacy ordinals resolve from the original minimum-then-maximum receipt even after comparison edits',async()=>{
  const p=renamed(await bound(),'dose-3/total');
  const round=importScenario(exportScenario(p,{includePrivate:true}));
  const q=edit(round,change({compare:[b,a],model:'max'}));
  for(const project of [p,round,q]){
    assert.equal(status(project).state,'stale');
    assert.ok(status(project).reason.includes(quantity));
    assert.equal(refreshQuantity(buildGraph(project).items.get('dose')),quantity);
    assert.equal(node(project).specialist.quantity,'dose-3/total');
  }
  const lost=edit(round,change({model:'min'}));
  await assert.rejects(refreshSpecialists(lost),/3000000702-max is unavailable/);
});

test('legacy migration refuses ambiguous, inconsistent and out-of-range evidence before starting a worker',async()=>{
  const p=renamed(await bound(),'dose-3/total');
  for(const corrupt of [
    (r,d)=>{d.records[1]=d.records[2];d.settings.compare=[b,b];},
    (r,d)=>{d.settings.compare.reverse();},
    (r,d)=>{delete d.settings.model;},
    (r,d)=>{d.records.reverse();},
    (r,d)=>{d.records[1][1]='Unrecorded change';},
    r=>{r.dependencies.pop();},
    r=>{r.settings.model='max';},
    (r,d,q)=>{renamed(q,'dose-6/total');},
    (r,d,q)=>{renamed(q,'dose-03/total');}
  ]){
    const q=structuredClone(p),run=q.lab.publications[node(q).origin.revision];
    const data=JSON.parse(run.inputs);
    corrupt(run,data,q);
    run.inputs=JSON.stringify(data);
    const before=structuredClone(q);
    assert.equal(status(q).state,'unavailable');
    await assert.rejects(refreshSpecialists(q),/Ambiguous legacy radiation case/);
    assert.deepEqual(q,before);
  }
});
