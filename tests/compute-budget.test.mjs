import test from 'node:test';
import assert from 'node:assert/strict';
import * as sat from 'satellite.js';
import {createScenario,makeNode,solveLabTrade} from '../analysis.mjs';
import {scenarioEnvelope,importEnvelope} from '../public/scenarios.mjs';
import {packProject,unpackProject} from '../public/portable-project.mjs';
import {deviceBudget,TaskQueue,currentJobs} from '../public/compute-queue.mjs';
import {computeSettings,scheduleJob} from '../public/compute-settings.mjs';
import {checkpointSignature,validateCheckpoint} from '../public/studio-jobs.mjs';

test('automatic reservations and overrides remain independent of scenario data',()=>{
  assert.deepEqual(deviceBudget({}, {hardwareConcurrency:1,deviceMemory:0.5}),{slots:1,memoryMiB:128});
  assert.deepEqual(deviceBudget({}, {hardwareConcurrency:8,deviceMemory:8}),{slots:7,memoryMiB:2048});
  assert.deepEqual(deviceBudget(computeSettings({totalWorkers:12,memoryMiB:4096})),{slots:12,memoryMiB:4096});
});
test('pooled tasks shrink to fit and leave a lane open for interaction',()=>{
  const q=new TaskQueue(),events=[];
  const submit=(id,interactive=false)=>q.add(id,{interactive,desired:4,baseMiB:0,workerMiB:20,
    limits:{slots:4,memoryMiB:100}},n=>events.push([id,n]));
  submit('grid');submit('batch');submit('click',true);submit('inspect',true);
  assert.deepEqual(events,[['grid',3],['click',1]]);
  q.remove('click');q.remove('grid');
  assert.deepEqual(events.slice(2),[['inspect',1],['batch',3]]);
});
test('queue cancellation, memory backpressure and single-worker overcommit do not drop work',async()=>{
  const q=new TaskQueue(),events=[];
  const submit=(id,workerMiB)=>q.add(id,{desired:4,workerMiB,baseMiB:4,limits:{slots:6,memoryMiB:96}},
    n=>events.push([id,n]));
  submit('grid',45);submit('oversize',600);submit('cancel',1);
  q.remove('cancel');q.remove('grid');submit('tiny',1);q.remove('oversize');
  assert.deepEqual(events,[['grid',2],['oversize',1],['tiny',4]]);
  let calls=0;
  const hold=scheduleJob({label:'hold',workerMiB:1e8});
  const waiting=scheduleJob({label:'wait',cancel:()=>calls++});
  assert.equal(await hold.ready,1);assert.equal(currentJobs().length,2);
  waiting.stop();waiting.stop();hold.release();hold.release();
  assert.equal(await waiting.ready,0);assert.equal(calls,1);assert.equal(currentJobs().length,0);
});

const start=Date.UTC(2026,7,1),project=createScenario({start,end:start+60000,
  records:[{kind:'ideal',epoch:start,name:'Polar',perigeeKm:550,inclination:53}],
  targets:[{name:'North',latitude:50,longitude:0}],
  lab:{nodes:[makeNode('a','constant',{params:{value:1}}),makeNode('b','elapsed'),
    makeNode('cost','expression',{refs:{a:'a',b:'b'},params:{formula:'b+(a-2.3)^2'}})]}});
function run(method='latin'){
  const input={method,samples:20,dimensions:[{node:'a',key:'value',min:0,max:5}],
    metrics:[{node:'cost',stat:'mean',direction:'min'}]};
  const rows=[];
  const result=solveLabTrade(project,input,sat,null,{onCase:r=>rows.push(r)});
  const {recipe,baseline}=result;
  return {result,state:{mode:'checkpoint',signature:checkpointSignature(project),recipe,recipeSignature:JSON.stringify(recipe),
    count:input.samples,baseline,rows,complete:true}};
}
test('portable checkpoint round trips through a new id, JSON and private package with exact results',async()=>{
  for(const method of ['latin','optimize']){
    const {state,result}=run(method);
    const restored=importEnvelope(JSON.parse(JSON.stringify(scenarioEnvelope(project,{includePrivate:true}))));
    assert.notEqual(restored.id,project.id);
    const checked=await validateCheckpoint(restored,JSON.parse(JSON.stringify(state)));
    assert.deepEqual(checked.rows,state.rows);
    const partial={...state,complete:false,rows:state.rows.slice(0,7)};
    const {blob}=await packProject(project,{includePrivate:true,checkpoint:partial});
    const loaded=await unpackProject(blob);
    const job=await validateCheckpoint(loaded.project,loaded.checkpoint);
    let fresh=0;
    const resumed=solveLabTrade(loaded.project,job.recipe,sat,null,{prior:job.rows,priorBaseline:job.baseline,onCase:()=>fresh++});
    assert.equal(fresh,state.rows.length-7);
    assert.deepEqual(resumed,result);
  }
});
test('checkpoint staleness, wrong samples, altered controls and corrupted rows are rejected',async()=>{
  const {state}=run();
  await assert.rejects(validateCheckpoint({...project,end:project.end+1},state),/stale/);
  for(const edit of [s=>s.rows[1].index=0,s=>s.rows[1].parameters.p0=4,s=>s.rows[1].m0='invalid',
    s=>s.recipe.metrics[0].direction='max',s=>s.rows.pop(),s=>delete s.baseline]){
    const copy=structuredClone(state);edit(copy);
    await assert.rejects(validateCheckpoint(project,copy),/checkpoint/);
  }
  const search=run('optimize').state;
  search.rows[1].parameters.p0=search.rows[0].parameters.p0;
  await assert.rejects(validateCheckpoint(project,search),/search trajectory/);
});
