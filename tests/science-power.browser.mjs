// Independent of the Python acceptance fixture. Quantities pass through the
// live MCP bridge and a human reuses the stored report after disconnecting.
import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
const {client,page,connect,disconnect,errors,close}=await automationFixture({agentOnly:true});
let revision,runtime=0;
const call=async(name,args={})=>{
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;return reply.data;
};
const custom=args=>call('of_custom',args);
const edit=args=>custom({...args,commit:true,revision});
const finish=async(tool,args)=>{
  const {id:job}=await call(tool,args);
  const status=await call('of_wait',{job,timeoutMs:15000});
  assert.equal(status.state,'complete',JSON.stringify(status.error));
  return {job,...await call('of_results',{job}),jobId:job};
};
const q=s=>page.locator(s);
const pane=q('#sd-science');
const click=name=>pane.getByRole('button',{name,exact:true}).click();
page.on('request',req=>{if(req.url().includes('/science-python/'))runtime++});
try{
  await page.setViewportSize({width:1180,height:790});
  await connect(['write','run','export'],'live');
  await q('#of-pair [data-hide]').click();
  const power=(await call('of_catalog',{section:'examples'})).rows.find(s=>s.title==='Checked calculation and event');
  const {start}=power.scenario;
  await call('of_new',{...power.scenario,end:start+60000,name:'Bus power characterization',revision});
  await call('of_commands',{document:power.document,mode:'commit',revision});
  const source=await finish('of_run',{request:{id:'power',stepSeconds:10}});
  const col=source.summary.table.columns.find(c=>c.unit==='W');
  assert.ok(col);
  await edit({mode:'capture',job:source.jobId,id:'telemetry'});
  const definition={id:'arrayLoss',version:1,name:'Array derating',engine:'transform',inputs:[{id:'data',dataset:'telemetry'}],
    spec:{version:1,derive:[{id:'net',formula:'0.8*x',refs:{x:col.id},unit:'W'}]},outputs:[{id:'corrected'}],
    checks:[{output:'corrected',column:'net',row:0,expected:16,atol:1e-10}]};
  await edit({mode:'define',definition});
  const output=await finish('of_custom',{mode:'run',id:'arrayLoss'});
  assert.equal(output.summary.checks[0].state,'pass');
  assert.ok(output.summary.table.time);
  await edit({mode:'retain',job:output.jobId});
  await edit({mode:'style',id:'output/arrayLoss/corrected',settings:{series:['net'],color:'#22ffee',weight:2}});
  const {jobId}=await finish('of_custom',{mode:'open',runId:output.summary.runId});
  await call('of_publish',{job:jobId,revision,id:'measured',name:'Calibrated power',mode:'commit',column:'net',interpolation:'linear',gapSeconds:10});
  const measured=await finish('of_run',{request:{id:'measured',mode:'at',time:start+30000}});
  assert.ok(Object.values(measured.rows[0]).includes(24),JSON.stringify(measured.rows[0]));
  await disconnect();
  if(await q('#of-pair').isVisible())await q('#of-pair [data-hide]').click();
  await q('[data-menu="Analysis"]').click();
  await q('.sd-popup').getByRole('menuitem',{name:/Custom Analysis/}).click();
  await click('Validate');
  await pane.locator('.sd-notice').filter({hasText:'Definition valid'}).waitFor();
  await click('Save template');await click('Library');
  await pane.locator('.sci-main summary').filter({hasText:'Array derating'}).waitFor();
  await click('Results');
  await pane.locator('table td').first().waitFor();
  await pane.getByText('Publish a quantity to Analysis Workbench',{exact:true}).click();
  await pane.locator('select[name="Column"]').selectOption('net');
  await pane.locator('input[name="Quantity ID"]').fill('guiPower');
  await click('Publish quantity');
  await pane.locator('.sd-notice').filter({hasText:'Published guiPower'}).waitFor({timeout:6000});
  await pane.getByText('Dashboard defaults',{exact:true}).click();
  assert.equal(await pane.locator('input[type=color]').inputValue(),'#22ffee');
  await pane.locator('input[type=color]').fill('#ffaa55');
  await click('Save defaults');
  await pane.locator('.sd-notice').filter({hasText:'Dashboard defaults saved'}).waitFor();
  await click('Charts, maps & exports');
  const designer=q('#sd-designer');
  await designer.getByRole('button',{name:'Run design',exact:true}).click();
  await designer.locator('tbody tr').first().waitFor();
  await designer.getByRole('button',{name:'Graph',exact:true}).click();
  await designer.locator('canvas').first().waitFor();
  assert.equal(runtime,0);assert.deepEqual(errors,[]);
  console.log('Bus power at 30 s = 24 W. MCP to Workbench, library, retained styles, Report Designer and chart passed with zero Python requests.');
}catch(e){
  console.error((await pane.allTextContents()).join('').slice(-260),(await q('#sd-designer .sd-notice').allTextContents()),errors.slice(0,3));
  await page.screenshot({path:'.orbital-cache/science-power.jpg',quality:83});
  throw e;
}finally{await close()}
