import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {automationFixture} from './automation-fixture.mjs';
const dir=process.env.ORBITAL_TEST_OUTPUT??'output/Automation/study-charts';
await mkdir(dir,{recursive:true});
const {client,page,connect,errors,close}=await automationFixture();
let revision;
const call=async(tool,args={})=>{
  const r=await client.call(tool,args);
  assert.ok(r.ok,JSON.stringify(r.error));revision=r.revision;return r.data;
};
async function solve(tool,args){
  let s=await call(tool,args);
  const deadline=Date.now()+45000;
  while(s.state==='running'){
    assert.ok(Date.now()<deadline);await page.waitForTimeout(45);
    s=await call('of_job',{job:s.id});
  }
  assert.equal(s.state,'complete',JSON.stringify(s.error));
  return call('of_results',{job:s.id,count:1000});
}
try{
  await connect();
  const {scenario,document}=(await call('of_catalog',{section:'examples'})).rows.find(r=>r.title==='Look angle report');
  await call('of_new',{revision,...scenario,name:'Task occupancy'});
  const event={action:'insert',kind:'component',id:'available',spec:{op:'window',name:'Visibility',params:{startSeconds:600,endSeconds:720}}};
  await call('of_commands',{revision,mode:'commit',document:{version:1,commands:[...document.commands,event]}});
  const source='@schedule:pass';
  const recipe={budget:{guardS:5,stepS:1},tasks:[{id:'record',name:'Recorder',event:'available',durationS:45,powerW:6}]};
  await call('of_schedule',{mode:'save',source,recipe,name:'Pass',revision});
  const analysis=await solve('of_analysis',{request:{id:'resource-schedule',source}});
  const quantities=['task/record/offered','task/record/active','task/record/reserved'];
  const typed=await solve('of_quantity',{job:analysis.job.id,quantities});
  assert.ok(typed.rows.length>=4&&typed.rows.every(r=>r[quantities[0]]===120));
  const busy=typed.rows.find(row=>row.time===scenario.start+645000);
  assert.equal(busy[quantities[1]],0);assert.equal(busy[quantities[2]],1);
  await page.locator('#of-pair [data-open]').click();
  await page.locator('[data-menu="Analysis"]').click();
  await page.getByRole('menuitem',{name:/Resource schedule/}).click();
  const panel=page.locator('#sd-schedule'),btn=name=>panel.getByRole('button',{name,exact:true});
  await panel.locator('[name=savedSchedule]').selectOption('pass');
  await btn('Load saved').click();
  await btn('Build schedule').click();
  await panel.locator('[data-study-design]').click();
  const picker=panel.getByLabel('Study columns');
  const selected=await picker.locator('option').evaluateAll((options,paths)=>paths.map(p=>options.find(o=>o.text.endsWith(' · '+p))?.value),quantities);
  assert.ok(selected.every(s=>s!==undefined),JSON.stringify(selected));
  await picker.selectOption(selected);
  await btn('Open selection').click();
  const designer=page.locator('#sd-designer'),button=name=>designer.getByRole('button',{name,exact:true});
  await button('Run design').click();
  await designer.locator('tbody tr').first().waitFor();
  const [dl]=await Promise.all([page.waitForEvent('download'),button('JSONL').click()]);
  const results=JSON.parse((await readFile(await dl.path(),'utf8')).trim());
  assert.deepEqual(results.rows,typed.rows);
  await button('Graph').click();
  await designer.locator('canvas').first().waitFor();
  const [svg]=await Promise.all([page.waitForEvent('download'),button('Plot SVG').click()]);
  const doc=await readFile(await svg.path(),'utf8');
  assert.match(doc,/H[0-9.]+V[0-9.]+/);
  await writeFile(dir+'/schedule.svg',doc);
  await designer.screenshot({path:dir+'/design.png'});
  assert.deepEqual(errors,[]);
  await writeFile(dir+'/verified.json',JSON.stringify({source,quantities,clock:'UTC',rows:results.rows,matched:true,errors},null,2));
  console.log('Same scheduled time, active and guard states in three channels, GUI and API, including the exclusive end.');
}catch(e){await page.screenshot({path:dir+'/problem.png'});throw e}finally{await close()}
