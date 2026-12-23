// Prepare the synthetic full OFP using NEBULA_HANDOFF_FIXTURE=yes python -B sdk/smoke.py.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);
const folder='.orbital-cache/sdk-handoff/';
const readings=JSON.parse(await readFile(folder+'rows.json','utf8'));
const {client,page,connect,errors,close}=await automationFixture({agentOnly:true});
const call=async (name,args)=>{
  const res=await client.call(name,args);
  assert.ok(res.ok,JSON.stringify(res.error));
  return res.data;
};
try{
  const panel=page.locator('#of-pair');
  await panel.locator('[data-hide]').first().click();
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-open-portable').click()]);
  await chooser.setFiles(folder+'tracking.ofp');
  const dialog=page.locator('#st-portable-dialog');
  await dialog.getByRole('button',{name:'Verify & open copy'}).click();
  await dialog.waitFor({state:'detached'});
  await page.locator('#st-scenario').filter({hasText:'Look angle report'}).waitFor();
  await page.locator('#st-script').click();
  await page.locator('#st-automation').click();
  await panel.locator('[name=collaboration]').selectOption('independent');
  await panel.locator('[name=source]').selectOption('copy');
  await connect(['run']);
  const list=await call('of_reports',{action:'list'});
  const snapshot=list.rows.find(r=>r.name==='Python SDK sample');
  assert.equal(snapshot.count,121);
  const saved=await call('of_reports',{action:'read',id:snapshot.id});
  const fresh=await call('of_run',{request:{id:'angles',stepSeconds:30}});
  for(const {id:job} of [fresh,saved]){
    assert.equal((await call('of_wait',{job})).state,'complete');
    const {rows}=await call('of_results',{job,count:121});
    assert.equal(rows.length,121);
    for(const [i,row] of rows.entries()){
      const [time,el]=Array.isArray(row)?row:[row.time,row.el];
      const [expected,value]=readings[i];
      assert.equal(typeof time==='string'?Date.parse(time):time,Date.parse(expected));
      assert.ok(Math.abs(el-value)<1e-10,'Elevation mismatch at sample '+i);
    }
  }
  assert.deepEqual(errors,[]);
  console.log('Imported SDK package via Studio, froze and recomputed 121 identical UTC and elevation pairs.');
}finally{await close()}
