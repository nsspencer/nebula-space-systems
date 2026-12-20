import {runSession} from './estimation-session.mjs';
import {commands,epoch,end,pnt,systems,site} from './specialist-fixture.mjs';
import assert from 'node:assert/strict';
await runSession({name:'Study binding',epoch,end:new Date(end).toISOString().slice(0,16),commands,openEstimation:false,area:'Study-outputs'},async({page,menu,snap})=>{
  const w=page.locator('#sd-specialist'),btn=name=>w.getByRole('button',{name,exact:true});
  const input=name=>w.locator('[name="'+name+'"]'),note=w.locator('.sd-notice');
  const status=async pattern=>{
    await note.filter({hasText:pattern}).or(w.locator('.sd-notice.error')).waitFor();
    assert.match(await note.innerText(),pattern);
  };
  await menu('Analysis',/^Study outputs/);
  async function run({id,source}){
    await input('studySource').selectOption(id+'/'+source);
    await btn('Run study').click();
    await status(/available outputs/);
  }
  async function bind(quantity,id,behavior){
    await input('studyQuantity').selectOption(quantity);
    await input('studyBehavior').selectOption(behavior);
    await input('studyId').fill(id);
    await btn('Bind output').click();
    await status(/Bound /);
  }
  await run(pnt);
  await input('studyQuantity').selectOption('history/timingNs');
  await btn('Report Designer…').click();
  const designer=page.locator('#sd-designer');
  await designer.getByRole('button',{name:'Run design',exact:true}).click();
  await designer.locator('tbody tr').first().waitFor();
  assert.match(await designer.locator('thead').innerText(),/Time error/);
  await designer.getByLabel('Close Report Designer').click();
  await bind('history/timingNs','pnt-live','live');
  await bind('history/timingNs','pnt-frozen','frozen');
  await run(systems);
  await bind('state/charge','power-live','live');
  assert.equal(await w.locator('[data-binding]').count(),2);
  await snap('applied.png');
  await page.locator('#st-list [data-key="'+site+'"]').first().click();
  await page.locator('#st-edit-location').click();
  const form=page.locator('#st-location-form');
  await form.locator('[name=latitude]').fill('46');
  await form.locator('[type=submit]').click();
  await page.locator('#st-edit-location').waitFor();
  const channel=id=>w.locator('[data-binding="'+id+'"]');
  await channel('pnt-live').filter({hasText:/stale/}).waitFor();
  assert.match(await channel('power-live').innerText(),/current/);
  await snap('stale.png');
  await btn('Refresh stale').click();
  await status(/Refreshed 1/);
  assert.match(await channel('pnt-live').innerText(),/current/);
  await snap('current.png');
});
