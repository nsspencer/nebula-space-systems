import assert from 'node:assert/strict';
import test from 'node:test';
import {createScenario,applyActions,buildGraph} from '../analysis.mjs';
import {editSchedule,prepareSchedule,planSchedule,runSchedule,executeScheduleEdit} from '../public/studio-schedule.mjs';
import {scheduleBatches} from '../public/schedule-state.mjs';
import {bindSpecialist} from '../public/specialist-bindings.mjs';
import {studyFields} from '../public/study-outputs.mjs';
import {parseMeasurements,measurementAt} from '../public/measurement-data.mjs';
import {registry} from '../public/studio-registry.mjs';

const source='@schedule:ops',request={id:'resource-schedule',source};
const edit=(p,...commands)=>applyActions(p,{version:1,commands}).project;
const start=1797292800000,end=start+120000;
const window={action:'insert',kind:'component',id:'pass',spec:{op:'window',name:'Pass',params:{startSeconds:0,endSeconds:120}}};
const input=()=>edit(createScenario({name:'Test',start,end,epoch:start}),window);
const save=(p,tasks)=>editSchedule(p,{source,name:'Pool',recipe:{budget:{stepS:5,chargeW:0,guardS:1},tasks}});
const tasks=[{name:'Load',id:'load',event:'pass',powerW:36,rateMBs:1,durationS:60,priority:9},
  {name:'Transmit',event:'pass',powerW:10,rateMBs:-1,durationS:60,priority:5}];
const plan=p=>prepareSchedule(p,buildGraph(p),p.workspace.schedules[0].recipe,source);
function result(p){
  const {recipe,manifest:run}=plan(p);
  const availability=new Map([['pass',{yes:[{start,end}],known:[{start,end}]}]]);
  const data=planSchedule({start,end,...recipe,availability});
  const fields=studyFields(run,scheduleBatches(data));
  return {run,fields};
}
test('Offered time includes rejected tasks. Activity is half-open, reservation includes guards and inactive periods stay zero',()=>{
  const {project,saved}=save(input(),tasks);
  const {fields}=result(project);
  const read=k=>fields.find(f=>f.study.metadata.quantity===k).study.resolve().params;
  assert.equal(read('pool/pool/offered').value,240);
  assert.equal(read('pool/pool/duration').value,60);
  assert.equal(read('task/'+saved.recipe.tasks[1].id+'/offered').value,120);
  assert.equal(read('task/'+saved.recipe.tasks[1].id+'/duration').value,0);
  const values=k=>{
    const params=read('task/load/'+k),samples=parseMeasurements(params.csv);
    return [0,59999,60000,60999,61000,119999,120000].map(t=>measurementAt(samples,start+t,params));
  };
  assert.deepEqual(values('active'),[1,1,0,0,0,0,null]);
  assert.deepEqual(values('reserved'),[1,1,1,1,0,0,null]);
  assert.equal(read('pool/pool/energyWh').value,.6);
  assert.deepEqual(registry(project).links(source),['pass']);
});
test('Task identity is independent of row position. Duplicate or ambiguous identity is refused',()=>{
  const {project,saved}=save(input(),tasks);
  const reversed=save(project,[...tasks].reverse());
  assert.equal(reversed.saved.recipe.tasks[0].id,saved.recipe.tasks[1].id);
  assert.throws(()=>save(project,[tasks[0],tasks[0]]),/distinct stable/);
  assert.throws(()=>save(project,[tasks[1],tasks[1]]),/Ambiguous/);
  assert.throws(()=>save(project,[{...tasks[1],event:'missing'}]),/Missing availability/);
});
test('A live schedule cannot depend on its own output. A frozen schedule survives deletion of its source',async()=>{
  const {project}=save(input(),tasks);
  const binding={request,id:'live',quantity:'task/load/active'};
  const live=(await bindSpecialist(project,binding,{result:result(project)})).project;
  const dependent=edit(live,{action:'insert',kind:'component',id:'gate',
    spec:{op:'threshold',name:'Allocated',refs:{value:'live'},params:{threshold:.5}}});
  assert.throws(()=>save(dependent,[{...tasks[0],event:'gate'}]),/Circular schedule/);
  assert.throws(()=>save(live,[tasks[1]]),/live binding/);
  assert.throws(()=>editSchedule(live,{source},true),/Remove live/);
  const frozen=(await bindSpecialist(project,{...binding,behavior:'frozen'},{result:result(project)})).project;
  const removed=editSchedule(frozen,{source},true);
  assert.equal(removed.project.workspace.schedules.length,0);
  assert.ok(buildGraph(removed.project).items.get('live').origin.revision);
});
test('Cancellation before worker launch or mutation leaves the project unchanged',async()=>{
  const {project}=save(input(),tasks);
  const controller=new AbortController();controller.abort();
  const {signal}=controller;
  await assert.rejects(runSchedule(project,plan(project),{signal}),{name:'AbortError'});
  await assert.rejects(executeScheduleEdit({mode:'remove',source},{source:project,signal}),{name:'AbortError'});
  assert.equal(project.workspace.schedules.length,1);
});
