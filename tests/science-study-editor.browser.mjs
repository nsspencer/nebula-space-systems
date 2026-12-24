import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {fitData} from '../public/science-contract.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
const editor=page.locator('#sd-science');
const click=name=>editor.getByRole('button',{name,exact:true}).click();
const status=message=>editor.locator('.sd-notice').filter({hasText:message}).waitFor();
const select=(name,value)=>editor.locator('select[name="'+name+'"]').selectOption(value);
const fill=(name,value)=>editor.locator('input[name="'+name+'"]').fill(String(value));
const json=(name,value)=>editor.locator('textarea[aria-label="'+name+'"]').fill(JSON.stringify(value));
async function reveal(name){
  const summary=editor.locator('summary').filter({hasText:name});
  if(await summary.locator('..').getAttribute('open')===null)await summary.click();
}
let revision;
async function call(name,args){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
try{
  page.setDefaultTimeout(12000);
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  const start=Date.UTC(2026,0,1);
  await call('of_new',{revision,start,end:start+600000,epoch:start,name:'Sample selection'});
  await call('of_custom',{revision,commit:true,mode:'capture',id:'sample',dataset:fitData()});

  // Begin with a blank project and an observation table. Author the entire
  // definition, search plan, score, constraints and diagnostics in Studio.
  await page.locator('[data-menu="Analysis"]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/Custom Analysis/}).click();
  await click('Definition');
  await select('Engine','transform');
  await fill('Name','Sample selection');await fill('ID','measurement');
  await select('Available source','d:sample');await click('Bind input');
  await reveal('Parameters');await reveal('Edit parameter definitions');
  await json('Parameter definitions',[{id:'threshold',value:0,min:0,max:4}]);
  await click('Build controls');
  await json('Transform specification',{version:1,filters:[{column:'seconds',op:'ge',value:{$parameter:'threshold'}}],
    aggregates:[{id:'accepted',op:'count'}]});
  await reveal('Output schema');
  await json('Output schema',[{id:'counts',kind:'scalar',columns:[{id:'accepted',unit:'1'}]}]);
  await reveal('Trade & uncertainty studies');await click('Design study');
  await select('Study method','pattern');await fill('Evaluation budget',8);
  await select('Statistics','yes');await reveal('Solver settings');await fill('Initial radius','.5');
  await select('Primary source','expression');
  await json('Primary expression',{$call:'score',args:[{$ref:'parameters.threshold'}]});
  await reveal('Reusable functions');
  await json('Study functions',{score:{params:['x'],formula:'(x-2)*(x-2)'}});
  await click('Add objective');await select('Objective 2 direction','max');
  await click('Add constraint');await fill('Constraint 1 lower bound',2);
  await fill('Checkpoint every',3);
  await click('Estimate study');await status('Estimate ready');
  assert.equal((await call('of_custom',{mode:'list'})).runs.length,0);
  await click('Save & run study');await status('Retained 1 run');
  await editor.locator('summary').filter({hasText:/Study diagnostics.*Pareto efficient/}).waitFor();
  await editor.getByText(/Best objective 0/).waitFor();
  const {runs,definitions}=await call('of_custom',{mode:'list'});
  assert.equal(definitions[0].defaults.study.solver.initialStep,.5);
  assert.equal(definitions[0].defaults.checkpointEvery,3);
  assert.equal(runs.length,1);
  const {best,statistics}=runs[0];
  assert.equal(best.value,0);assert.equal(best.parameters.threshold,2);
  assert.ok(statistics.evaluations>1&&statistics.evaluations<=8);
  assert.ok(statistics.paretoCount>=2);
  assert.ok(statistics.termination.reason);
  assert.equal(await page.locator('.science-consent').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Guided pattern optimization · threshold 2 · '+statistics.evaluations+' evaluations · '+statistics.paretoCount+' Pareto efficient');
}catch(error){
  console.error('Science editor',await editor.locator('.sd-notice').textContent({timeout:1000}).catch(()=>''),errors.slice(0,3));
  throw error;
}finally{await close()}
