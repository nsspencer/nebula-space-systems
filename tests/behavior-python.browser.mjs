import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {behaviorLibrary} from '../public/behavior-library.mjs';
import {behaviorHistory,compileBehavior} from '../public/behavior.mjs';
guardGraphics(import.meta.url);

const liveScience=process.env.NEBULA_SCIENCE_LIVE==='yes';
const {page,client,connect,errors,close}=await automationFixture({agentOnly:true,liveScience,softwareGraphics:true});
const start=Date.UTC(2026,0,1);
let revision;
async function call(name,args={}){
  const r=await client.call(name,args,{signal:AbortSignal.timeout(60000)});
  assert.ok(r.ok,name+' '+JSON.stringify(r.error));
  revision=r.revision;
  return r.data;
}
const custom=args=>call('of_custom',{...args,revision});
const editor=page.locator('#sd-behavior'),dialog=page.locator('dialog.science-consent');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const decide=name=>dialog.getByRole('button',{name,exact:true}).click();
const done=job=>call('of_wait',{job,timeoutMs:40000});
const inspect=async(id,t)=>(await call('of_commands',{mode:'inspect',document:{version:1,commands:[],request:{id,mode:'explain',time:start+t*1000}}})).answer.rows[0];
try{
  await connect(['write','run'],'live');
  await page.locator('#of-pair [data-hide]').click();
  // Separate guarded sessions keep peak memory low and start each mission
  // with a blank tab rather than replacing an operator's active scenario.
  if(process.env.NEBULA_CONTROLLER_UI!=='yes'){
  const guide=(await call('of_catalog',{section:'guides',id:'python-controller'})).rows[0];
  await call('of_new',{name:'Python attitude experiment',revision,start,end:start+600000,epoch:start});
  // An agent writes its own policy and binds a Workbench interval to a Python input.
  const document=guide.example,root=document.commands[0],program=JSON.parse(root.spec.params.program);
  document.commands.unshift({action:'insert',kind:'component',id:'cal',spec:{op:'window',params:{startSeconds:60,endSeconds:65},name:'Calibration'}});
  root.spec.refs={gate:'cal'};
  program.python.source=program.python.source.replace('    return {','    if sample["inputs"]["gate"]:\n        locked = False\n    return {');
  root.spec.params.program=JSON.stringify(program);
  await call('of_commands',{mode:'preview',document,revision});
  await call('of_commands',{mode:'commit',document,revision});
  assert.equal((await inspect('control',0)).value,null);
  const plan=await custom({mode:'controllerPlan',id:'control'});
  assert.equal(plan.ticks,12001);
  assert.equal(await dialog.count(),0);
  const denied=await custom({mode:'controllerRun',id:'control'});
  await decide('Decline');
  assert.equal((await done(denied.id)).error.code,'DENIED');
  const {id:job}=await custom({mode:'controllerRun',id:'control'});
  await dialog.waitFor();
  assert.match(await dialog.innerText(),/gate/);
  await decide('Allow this run');
  const result=await done(job);
  assert.equal(result.state,'complete',JSON.stringify(result.error));
  const first=await call('of_results',{job,count:2});
  const meta=first.summary;
  assert.equal(first.total,12001);
  assert.equal(meta.missing,0);
  assert.ok(Math.abs(first.rows[0][meta.columns.indexOf('errorDeg')]-30)<1e-10);
  assert.ok(first.rows[1][meta.columns.indexOf('wy')]<0);
  // Independent runtime comparison across page boundaries, including the
  // overridden mode. The injected gate does not alter the torque law.
  const native=behaviorLibrary().find(p=>p.id==='quaternion');
  const oracle=behaviorHistory(compileBehavior({stepSeconds:.05,program:JSON.stringify(native.program),engine:'wasm'}),0);
  let worst=0;
  for(const tick of [1,105,plan.pageSize-1,plan.pageSize,1205,3000,12000]){
    const {rows}=await call('of_results',{job,offset:tick,count:1});
    const expected=oracle(tick*50).values;
    for(const k of ['qx','qy','qz','qw','wx','wy','wz'])
      worst=Math.max(worst,Math.abs(expected[k]-rows[0][meta.columns.indexOf(k)]));
  }
  assert.ok(worst<1e-11);
  await custom({mode:'controllerApply',job});
  assert.equal((await inspect('control',55)).value,null);
  await custom({mode:'controllerApply',job,commit:true});
  assert.equal((await inspect('control',55)).value,2);
  assert.equal((await inspect('control',62)).value,1);
  assert.equal((await inspect('control',70)).value,2);
  const {id:report}=await call('of_run',{request:{id:'control-log'}});
  const replay=await done(report);
  assert.equal(replay.state,'complete',JSON.stringify(replay.error));
  assert.equal((await call('of_results',{job:report,count:1})).total,6001);
  await call('of_view',{window:'properties',objectId:'control'});
  await page.locator('#st-inspect').getByRole('button',{name:'Edit controller…'}).click();
  await editor.locator('[name=seconds]').fill('55');
  await click('Inspect');
  await editor.locator('.bw-result').filter({hasText:'Locked'}).waitFor();
  assert.equal(await dialog.count(),0);
  console.log({liveScience,ticks:meta.ticks,pages:meta.pages,worst,simulationMs:meta.simulationMs,elapsedMs:meta.elapsedMs,
    replayMs:replay.elapsedMs,estimatedMiB:plan.estimate.memoryMiB});
  assert.deepEqual(errors,[]);
  }else{
  await call('of_status');
  await call('of_new',{name:'Editable Python',revision,start,end:start+60000,epoch:start});
  await page.locator('[data-menu="Analysis"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:'Behavior Workbench…'}).click();
  await editor.locator('[name=template]').selectOption('python');
  await click('Load template');
  await editor.locator('[name=id]').fill('servo');
  await editor.locator('[name=seconds]').fill('55');
  await click('Estimate');
  await editor.locator('.bw-result').filter({hasText:'estimated'}).waitFor();
  const area=editor.locator('[name=pythonSource]');
  await area.fill((await area.inputValue()).replace('import math','import math\nprint("Operator trial")'));
  await click('Run Python');
  await decide('Allow this run');
  await editor.locator('.bw-result').filter({hasText:'Locked'}).waitFor({timeout:45000});
  assert.match(await editor.locator('.bw-trace').innerText(),/Operator trial/);
  if(!liveScience)await editor.screenshot({path:'output/agent-platform/python-control.png'});
  await click('Next tick');
  await editor.locator('.bw-result').filter({hasText:'+55.05 s'}).waitFor();
  await click('Create controller');
  await editor.waitFor({state:'hidden'});
  assert.equal((await inspect('servo',55)).value,2);
  assert.equal(await dialog.count(),0);
  assert.deepEqual(errors,[]);
  console.log('GUI approval, replay, save and MCP inspection passed.');
  }
} catch(e){
  console.log('Editor',await editor.locator('.bw-result').allTextContents(),errors.slice(0,3));
  throw e;
} finally{await close();}
