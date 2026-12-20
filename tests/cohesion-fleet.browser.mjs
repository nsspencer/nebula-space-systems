import assert from 'node:assert/strict';
import {session} from './cohesion-session.mjs';

await session(import.meta.url,'fleet',async({blank,record,finish,menu,fill,choose,click,button,l,project,snap,save,page})=>{
  await blank('Crosswind redundancy','2026-11-01T00:00','2026-11-01T06:00');
  await project('blank.json');await record();await menu('Insert',/^Constellation/);
  const box='#sd-constellation',gm='#sd-graphics';
  await fill(box,{name:'Crosswind',altitudeKm:650,planes:3,perPlane:4,inclination:53,phase:10});
  await button(box,'Insert group');await l(box).waitFor({state:'hidden'});
  const sats=l('#st-list [data-key^="sat:"]');
  await sats.first().waitFor();assert.equal(await sats.count(),12);
  const ids=await sats.evaluateAll(nodes=>nodes.slice(0,3).map(n=>n.dataset.key));
  const graphics=()=>l('.sd-inspect-nav select').selectOption({label:'Graphics manager'});
  const action=async name=>{
    await click('.sd-inspect-nav [aria-haspopup=menu]');
    await l('.sd-popup').getByRole('menuitem',{name}).click();
  };
  await sats.first().click();await graphics();
  await l(gm).getByRole('button',{name:/^Minimize/}).click();
  await sats.nth(2).click({modifiers:['Shift']});
  await l('.sd-selection-note').filter({hasText:'3 selected'}).waitFor();
  await graphics();
  await l(gm+' .gm-row').first().waitFor();
  assert.equal(await l(gm+' .gm-row input:checked').count(),3);
  await choose(gm,'sizeMode','set');await fill(gm,{size:13});
  await snap('size');await button(gm,'Show script');
  const dialog='dialog.se-preview';
  await button(dialog,'Check');
  await l(dialog+' [role=status]').filter({hasText:'Checked 1 command'}).waitFor();
  const program=JSON.parse(await l(dialog+' textarea').inputValue());
  assert.deepEqual(Object.keys(program.commands[0].spec),['graphics']);
  await save('graphics.json',program);await snap('preview');
  await page.keyboard.press('Escape');await button(gm,'Apply graphics');
  await l(gm).waitFor({state:'hidden'});
  for(const name of [/Hide in this window/,/Show in this window/]){
    await l('.sd-selection-note').filter({hasText:'3 selected'}).waitFor();
    await action(name);
  }
  await snap('selection');await menu('Edit',/^Delete/);
  await l('#sd-delete').waitFor();await snap('dependency');
  assert.ok(await l('#sd-delete').getByRole('button',{name:'Delete',exact:true}).isDisabled());
  await button('#sd-delete','Cancel');
  await sats.first().click();await menu('Edit',/^Duplicate/);await button('#sd-duplicate','Duplicate');
  await l('#sd-properties [name=name]:visible').first().fill('Reserve 01');
  await button('#sd-properties','OK');await sats.filter({hasText:'Reserve 01'}).waitFor();
  await menu('Edit',/^Delete/);await button('#sd-delete','Delete');
  const reserve=sats.filter({hasText:'Reserve 01'});
  await reserve.waitFor({state:'detached'});assert.equal(await sats.count(),12);
  await menu('Edit',/^Undo/);await reserve.waitFor();assert.equal(await sats.count(),13);
  await menu('Edit',/^Redo/);await reserve.waitFor({state:'detached'});assert.equal(await sats.count(),12);
  const rec=await finish();
  assert.ok(rec.commands.some(c=>JSON.stringify(c)===JSON.stringify(program.commands[0])));
  const p=await project('project.json');
  assert.deepEqual(Object.keys(p.workspace.graphics).filter(k=>p.workspace.graphics[k].size===13).sort(),ids.sort());
  console.log('Graphics preview, selection, dependency checks, duplicate and undo passed',ids);
});

